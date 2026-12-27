import { createHash } from "node:crypto";
import { parseHiveExpression, parseHiveSql, unwrapHiveExpr, type HiveExpr } from "./hive/ast-check.js";
import type { JoinCandidate } from "./joins-sidecar.js";
import type { JoinEvidence, JoinSuggestion } from "../shared/join-suggestions.js";

export const PENDING_JOINS_KEY = "x_lucy_pending_joins";
export type JoinScope = { conn: string; schema: string; table: string };
type Column = { name: string; type: string; primary: boolean; sampledUnique: boolean };
export type JoinTable = JoinScope & {
  physical: string;
  columns: Map<string, Column>;
  foreignKeys: unknown[];
  joins: { to: string; on: string }[];
};
export type AuditEdge = { from: string; key: string; to: string; other: string; schema?: string; toSchema?: string };

// REQ-0199 D6. Readers must be cache-only. Raw samples have no place in the graph.
export type JoinProfileReader = (scope: JoinScope, version: string) => {
  version: string;
  exposedColumns: readonly { name: string; nullRate: number; approxDistinct: number; isUniqueCandidate: boolean }[];
} | undefined;

export function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export const fold = (s: string) => s.trim().toLowerCase();
const nameOk = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(value);
const record = (v: unknown) => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const array = (v: unknown) => Array.isArray(v) ? v.map(record) : [];

export function toJoinTable(
  scope: JoinScope,
  raw: unknown,
  excluded: ReadonlySet<string>,
  version: string,
  readProfile?: JoinProfileReader
): JoinTable | undefined {
  const row = record(raw);
  if (!nameOk(scope.table) || !nameOk(scope.schema)) return;
  const parts = typeof row.table === "string" ? row.table.split(".") : [scope.schema, scope.table];
  if (parts.length !== 2 || !parts.every(nameOk) || fold(parts[0]) !== fold(scope.schema)) return;
  const all = array(row.columns);
  const primary = all.filter(c => c.pk === true);
  const composite = primary.length > 1;
  const profile = readProfile?.(scope, version);
  const samples = profile?.version === version
    ? new Map(profile.exposedColumns.map(c => [fold(c.name), c])) : undefined;
  const columns = new Map<string, Column>();
  const seen = new Set<string>();
  for (const c of all) {
    if (!nameOk(c.name) || typeof c.type !== "string" || !c.type.trim()) continue;
    const key = fold(c.name);
    if (seen.has(key)) return; // ambiguous after normalization
    seen.add(key);
    if (excluded.has(key) || (composite && c.pk === true) || c.visibility === "hidden") continue;
    const sample = samples?.get(key);
    if (samples && !sample) continue;
    columns.set(key, {
      name: c.name, type: fold(c.type), primary: c.pk === true,
      sampledUnique: !!sample && sample.isUniqueCandidate === true && sample.nullRate === 0 && sample.approxDistinct > 0
    });
  }
  const joins = [...array(row.joins), ...array(row[PENDING_JOINS_KEY])].flatMap(j => typeof j.to === "string" && typeof j.on === "string" ? [{ to: j.to, on: j.on }] : []);
  return { ...scope, physical: parts[1], columns, joins, foreignKeys: array(row.foreignKeys ?? row.foreign_keys) };
}

function equality(input: HiveExpr): [string[], string[]] | undefined {
  const expr = unwrapHiveExpr(input);
  if (expr.kind !== "binary" || expr.operator !== "=") return;
  const left = unwrapHiveExpr(expr.left);
  const right = unwrapHiveExpr(expr.right);
  if (left.kind !== "column" || right.kind !== "column" || left.parts.length !== 2 || right.parts.length !== 2) return;
  if (!left.parts.every(nameOk) || !right.parts.every(nameOk)) return;
  return [left.parts.map(fold), right.parts.map(fold)];
}

// Accept a complete, unambiguous tree only. Never search raw SQL for JOIN-shaped substrings.
export function parseAuditEdge(sql: string): AuditEdge | undefined {
  if (sql.length > 8192 || !/\bjoin\b/i.test(sql) || /--|\/\*|#|;/.test(sql)) return;
  const parsed = parseHiveSql(sql);
  if (!parsed.ok) return;
  const { from, joins, ctes } = parsed.statement.query;
  if (ctes.length || from.kind !== "table" || joins.length !== 1) return;
  const { ref, on } = joins[0];
  if (ref.kind !== "table" || !on || !nameOk(from.table) || !nameOk(ref.table)) return;
  const pair = equality(on);
  if (!pair) return;
  const a = fold(from.alias ?? from.table);
  const b = fold(ref.alias ?? ref.table);
  if (a === b) return;
  const left = pair.find(p => p[0] === a);
  const right = pair.find(p => p[0] === b);
  if (!left || !right) return;
  return { from: from.table, schema: from.database, key: left[1], to: ref.table, toSchema: ref.database, other: right[1] };
}

export function joinColumnPair(raw: string, from: string, to: string): [string, string] | undefined {
  if (raw.length > 1024) return;
  const parsed = parseHiveExpression(raw);
  const pair = parsed.ok && equality(parsed.expr);
  if (!pair) return;
  const a = pair.find(part => part[0] === fold(from));
  const b = pair.find(part => part[0] === fold(to));
  return a && b ? [a[1], b[1]] : undefined;
}

// A manual update of unrelated fields must preserve drafts without making any
// of them executable, including via an equivalent reversed equality.
export function overlapsPendingJoin(table: string, pending: unknown, formal: unknown): boolean {
  const edge = (item: Record<string, unknown>) => {
    if (typeof item.to !== "string" || typeof item.on !== "string" || item.source === "candidate") return;
    const pair = joinColumnPair(item.on, table, item.to);
    if (pair) return JSON.stringify([fold(item.to), ...pair]);
  };
  const drafts = new Set(array(pending).map(edge).filter(Boolean));
  return drafts.size > 0 && array(formal).some(item => drafts.has(edge(item)));
}

const priority: JoinEvidence[] = ["foreign_key", "audit_sql", "naming", "stored"];

type StoredJoin = Omit<JoinCandidate, "join"> & {
  targetSchema?: string;
  join: Pick<JoinCandidate["join"], "to" | "on">;
};

export function inferJoinSuggestions(
  scope: JoinScope,
  inventory: JoinTable[],
  audit: AuditEdge[],
  stored: StoredJoin[],
  ignored: ReadonlySet<string>
): JoinSuggestion[] {
  const tables = inventory.filter(t => t.conn === scope.conn);
  const byName = new Map<string, JoinTable | null>();
  const byPhysical = new Map<string, JoinTable | null>();
  for (const t of tables) {
    for (const [map, key] of [[byName, t.table], [byPhysical, t.physical]] as const) {
      map.set(fold(key), map.has(fold(key)) ? null : t);
    }
  }
  const source = byName.get(fold(scope.table));
  if (!source || source.table !== scope.table || source.schema !== scope.schema || !byPhysical.get(fold(source.physical))) return [];
  const candidates = new Map<string, JoinSuggestion>();
  const rejected = new Set(ignored);
  const referenced = new Set<string>();
  const auditCount = new Map<string, number>();
  function add(target: JoinTable | null | undefined, key: string, other: string, reason: JoinEvidence | "rejected", targetIsReference = false) {
    if (!target || target === source || !source || !byName.get(fold(target.table)) || !byPhysical.get(fold(target.physical))) return;
    const a = source.columns.get(fold(key));
    const b = target.columns.get(fold(other));
    if (!a || !b || a.type !== b.type) return;
    const id = digest([scope.conn, scope.schema, scope.table, a.name, target.schema, target.table, b.name]);
    if (reason === "rejected") { rejected.add(id); return; }
    if (rejected.has(id)) return;
    if (reason === "audit_sql") {
      auditCount.set(id, (auditCount.get(id) ?? 0) + 1);
      if (auditCount.get(id)! < 2) return;
    }
    const current = candidates.get(id);
    const evidence = current?.evidence ?? [];
    if (!evidence.includes(reason)) evidence.push(reason);
    const fromUnique = a.primary || a.sampledUnique;
    if (targetIsReference) referenced.add(id);
    const toConstraint = b.primary || referenced.has(id);
    const toUnique = toConstraint || b.sampledUnique;
    candidates.set(id, {
      id, target: target.table, targetSchema: target.schema,
      sourceColumn: a.name, targetColumn: b.name,
      relationship: fromUnique ? (toUnique ? "one_to_one" : "one_to_many") : toUnique ? "many_to_one" : null,
      sampleBased: (fromUnique && !a.primary) || (toUnique && !toConstraint),
      fanOutRisk: !toConstraint, evidence
    });
  }

  // A single column of a composite key is unsafe even if naming, a stored
  // candidate or a past query would independently suggest that same column.
  for (const t of tables) {
    const groups = new Map<string, ReturnType<typeof record>[]>();
    for (const k of t.foreignKeys.map(record)) {
      if (!nameOk(k.toTable) || k.toCatalog != null || (k.connectionId != null && k.connectionId !== scope.conn)) continue;
      const name = typeof k.constraintName === "string" ? fold(k.constraintName) : "";
      const group = name ? "key:" + name : "target:" + fold(k.toTable);
      const entries = groups.get(group) ?? [];
      entries.push(k);
      groups.set(group, entries);
    }
    for (const keys of groups.values()) {
      for (const k of keys) {
        if (!nameOk(k.fromColumn) || !nameOk(k.toTable) || !nameOk(k.toColumn)) continue;
        const to = byPhysical.get(fold(k.toTable));
        if (!to || (k.toDb != null && k.toDb !== to.schema)) continue;
        const evidence = keys.length > 1 ? "rejected" : "foreign_key";
        if (t === source) add(to, k.fromColumn, k.toColumn, evidence, true);
        if (to === source && (keys.length > 1 || source.columns.get(fold(k.toColumn))?.primary)) {
          add(t, k.toColumn, k.fromColumn, evidence);
        }
      }
    }
  }
  for (const join of source.joins) {
    const target = byName.get(fold(join.to));
    const pair = joinColumnPair(join.on, source.table, join.to);
    if (pair) add(target, ...pair, "rejected");
  }
  for (const item of stored) {
    if (item.conn !== scope.conn || item.schema !== scope.schema || item.fromTable !== scope.table) continue;
    if (typeof item.join?.to !== "string" || typeof item.join.on !== "string") continue;
    const target = byName.get(fold(item.join.to));
    if (item.targetSchema !== undefined && item.targetSchema !== target?.schema) continue;
    const pair = joinColumnPair(item.join.on, source.table, item.join.to);
    if (pair) add(target, ...pair, item.confidence === "rejected" ? "rejected" : "stored");
  }
  for (const edge of audit) {
    const a = byPhysical.get(fold(edge.from));
    const b = byPhysical.get(fold(edge.to));
    if (!a || !b || (edge.schema && fold(edge.schema) !== fold(a.schema)) ||
      (edge.toSchema && fold(edge.toSchema) !== fold(b.schema))) continue;
    if (a === source) add(b, edge.key, edge.other, "audit_sql");
    if (b === source) add(a, edge.other, edge.key, "audit_sql");
  }
  for (const key of source.columns.keys()) {
    if (!key.endsWith("_id")) continue;
    const stem = key.slice(0, -3);
    for (const name of [stem, stem + "s"]) {
      const target = byName.get(name);
      if (!target) continue;
      for (const [other, column] of target.columns) {
        if (column.primary && (other === key || other === "id")) add(target, key, other, "naming");
      }
    }
  }
  const rank = (item: JoinSuggestion) => priority.indexOf(item.evidence[0]);
  const visible = [...candidates.values()].filter(c => !rejected.has(c.id));
  for (const c of visible) c.evidence.sort((a, b) => priority.indexOf(a) - priority.indexOf(b));
  return visible.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)).slice(0, 20);
}
