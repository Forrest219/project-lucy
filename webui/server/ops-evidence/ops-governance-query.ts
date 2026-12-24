/**
 * REQ-0230 — lucy-ops 治理统计查询：连接／来源严格解析、字符串筛选单谓词、
 * 客户端 snapshot_id 拒绝、最终出站顶层合取断言、读源元数据隐藏。
 *
 * 不扫描字面值／非正式载体；不走全局唯一回退；不改 KTX 源码。
 */

import { randomUUID } from "node:crypto";
import {
  isOpsEvidenceGovernanceSource,
  isOpsEvidenceLegacySource,
  OPS_EVIDENCE_CONNECTION_ID
} from "./contract.js";

export const OPS_GOVERNANCE_SOURCE_UNRESOLVED = "ops_governance_source_unresolved";
export const OPS_GOVERNANCE_SOURCE_CONFLICT = "ops_governance_source_conflict";
export const OPS_GOVERNANCE_MULTI_SOURCE_UNSUPPORTED = "ops_governance_multi_source_unsupported";
export const OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN = "ops_governance_snapshot_filter_forbidden";

export const OPS_GOVERNANCE_REASON_CODES = [
  OPS_GOVERNANCE_SOURCE_UNRESOLVED,
  OPS_GOVERNANCE_SOURCE_CONFLICT,
  OPS_GOVERNANCE_MULTI_SOURCE_UNSUPPORTED,
  OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN
] as const;

const CONNECTION_ALIAS_KEYS = ["connectionId", "connection_id", "connection"] as const;
const SOURCE_ALIAS_KEYS = ["sourceName", "source_name", "source", "table"] as const;
const INFORMAL_CARRIER_KEYS = [
  "where",
  "filter",
  "joins",
  "join",
  "having",
  "groupBy",
  "group_by",
  "sort",
  "sorts"
] as const;

const BINARY_OPS = new Set(["=", "!=", "<>", ">", ">=", "<", "<=", "like"]);
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const QUALIFIED_FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;
const THREE_PART_RE = /^[A-Za-z0-9_-]+\.[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;

export type AliasCanonicalizeResult =
  | { ok: true; omitted: true }
  | { ok: true; omitted: false; value: string }
  | { ok: false; reason: "invalid" | "conflict" };

export type StrictFilterParse =
  | { ok: true; field: string; unqualified: boolean }
  | { ok: false; reason: string };

export type CollectedSourceRef = {
  raw: string;
  connectionId?: string;
  sourceName?: string;
  unresolved: boolean;
};

export type OpsGovernanceResolveOk =
  | { kind: "existing" }
  | { kind: "legacy"; sourceName: string; args: Record<string, unknown> }
  | {
      kind: "governance";
      sourceName: string;
      args: Record<string, unknown>;
    };

export type OpsGovernanceResolveErr = {
  kind: "error";
  code: string;
  category: "input";
  message: string;
};

export type OpsGovernanceResolveResult = OpsGovernanceResolveOk | OpsGovernanceResolveErr;

export type SourceKeyResolver = (
  connectionId: string,
  sourceName: string
) => Promise<{ connectionId: string; sourceName: string } | null>;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function canonicalizeAliasGroup(
  record: Record<string, unknown>,
  keys: readonly string[]
): AliasCanonicalizeResult {
  const present: string[] = [];
  for (const key of keys) {
    if (!hasOwn(record, key) || record[key] === undefined || record[key] === null) continue;
    const raw = record[key];
    if (typeof raw !== "string" || raw.trim().length === 0) {
      return { ok: false, reason: "invalid" };
    }
    present.push(raw.trim());
  }
  if (present.length === 0) return { ok: true, omitted: true };
  const unique = [...new Set(present)];
  if (unique.length > 1) return { ok: false, reason: "conflict" };
  return { ok: true, omitted: false, value: unique[0]! };
}

export function canonicalizeAllConnectionAliases(
  args: Record<string, unknown>
): AliasCanonicalizeResult {
  return canonicalizeAliasGroup(args, CONNECTION_ALIAS_KEYS);
}

export function inspectAllFourSourceAliases(
  args: Record<string, unknown>
): AliasCanonicalizeResult {
  return canonicalizeAliasGroup(args, SOURCE_ALIAS_KEYS);
}

export function connectionAliasesTouchLucyOps(args: Record<string, unknown>): boolean {
  for (const key of CONNECTION_ALIAS_KEYS) {
    if (!hasOwn(args, key)) continue;
    const raw = args[key];
    if (typeof raw === "string" && raw.trim() === OPS_EVIDENCE_CONNECTION_ID) return true;
  }
  return false;
}

function fieldColumn(field: string): string {
  const trimmed = field.trim();
  const dot = trimmed.lastIndexOf(".");
  return dot >= 0 ? trimmed.slice(dot + 1) : trimmed;
}

export function isSnapshotIdField(field: unknown): boolean {
  if (typeof field !== "string") return false;
  return fieldColumn(field).toLowerCase() === "snapshot_id";
}

function skipWs(text: string, index: number): number {
  let i = index;
  while (i < text.length && /\s/.test(text[i]!)) i += 1;
  return i;
}

function parseSqlStringLiteral(text: string, index: number): { value: string; next: number } | null {
  if (text[index] !== "'") return null;
  let i = index + 1;
  let value = "";
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "'") {
      if (text[i + 1] === "'") {
        value += "'";
        i += 2;
        continue;
      }
      return { value, next: i + 1 };
    }
    value += ch;
    i += 1;
  }
  return null;
}

function parseSingleLiteral(text: string, index: number): { next: number } | null {
  const i = skipWs(text, index);
  if (i >= text.length) return null;
  if (text[i] === "'") {
    const parsed = parseSqlStringLiteral(text, i);
    return parsed ? { next: parsed.next } : null;
  }
  if (text[i] === "-" || (text[i]! >= "0" && text[i]! <= "9")) {
    let j = i;
    if (text[j] === "-") j += 1;
    if (j >= text.length || text[j]! < "0" || text[j]! > "9") return null;
    while (j < text.length && text[j]! >= "0" && text[j]! <= "9") j += 1;
    if (text[j] === ".") {
      j += 1;
      if (j >= text.length || text[j]! < "0" || text[j]! > "9") return null;
      while (j < text.length && text[j]! >= "0" && text[j]! <= "9") j += 1;
    }
    return { next: j };
  }
  const rest = text.slice(i).toLowerCase();
  if (rest.startsWith("true") && !/[A-Za-z0-9_]/.test(text[i + 4] ?? "")) return { next: i + 4 };
  if (rest.startsWith("false") && !/[A-Za-z0-9_]/.test(text[i + 5] ?? "")) return { next: i + 5 };
  if (rest.startsWith("null") && !/[A-Za-z0-9_]/.test(text[i + 4] ?? "")) return { next: i + 4 };
  return null;
}

function parseFieldToken(text: string, index: number): { field: string; next: number } | null {
  const i = skipWs(text, index);
  const match = /^[A-Za-z0-9_-]+(?:\.[A-Za-z_][A-Za-z0-9_]*){1,2}|^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
  if (!match) return null;
  return { field: match[0], next: i + match[0].length };
}

function keywordAt(text: string, index: number, word: string): number | null {
  const i = skipWs(text, index);
  const slice = text.slice(i, i + word.length);
  if (slice.toLowerCase() !== word) return null;
  const after = text[i + word.length];
  if (after && /[A-Za-z0-9_]/.test(after)) return null;
  return i + word.length;
}

function looksLikeCompoundOrSql(text: string): boolean {
  if (/--|\/\*|\*\//.test(text)) return true;
  const stripped = text.replace(/'(?:''|[^'])*'/g, "''");
  if (/\b(or|and)\b/i.test(stripped)) return true;
  if (/\(\s*select\b/i.test(stripped)) return true;
  return false;
}

export function parseStrictSinglePredicateStringFilter(
  raw: string,
  explicitSource: string | null
): StrictFilterParse {
  const text = raw.trim();
  if (!text) return { ok: false, reason: "empty" };
  if (looksLikeCompoundOrSql(text)) return { ok: false, reason: "compound_or_sql" };
  if (text.startsWith("(") || text.includes(")")) {
    const inMatch = /\s(?:not\s+)?in\s*\(/i.exec(text);
    if (!inMatch) return { ok: false, reason: "boolean_or_subquery_paren" };
  }

  const fieldTok = parseFieldToken(text, 0);
  if (!fieldTok) return { ok: false, reason: "field" };
  const field = fieldTok.field;
  const qualified = field.includes(".");
  if (!qualified && !explicitSource) return { ok: false, reason: "unqualified_without_explicit_source" };
  if (qualified && !QUALIFIED_FIELD_RE.test(field)) return { ok: false, reason: "field" };
  if (!qualified && !IDENT_RE.test(field)) return { ok: false, reason: "field" };

  let i = skipWs(text, fieldTok.next);
  const isNotNull = keywordAt(text, i, "is not null");
  if (isNotNull !== null) {
    if (skipWs(text, isNotNull) !== text.length) return { ok: false, reason: "trailing" };
    return { ok: true, field, unqualified: !qualified };
  }
  const isNull = keywordAt(text, i, "is null");
  if (isNull !== null) {
    if (skipWs(text, isNull) !== text.length) return { ok: false, reason: "trailing" };
    return { ok: true, field, unqualified: !qualified };
  }

  const notIn = keywordAt(text, i, "not in");
  const inn = notIn ?? keywordAt(text, i, "in");
  if (inn !== null) {
    i = skipWs(text, inn);
    if (text[i] !== "(") return { ok: false, reason: "in_list" };
    i += 1;
    i = skipWs(text, i);
    if (text[i] === ")") return { ok: false, reason: "in_list_empty" };
    while (i < text.length) {
      const lit = parseSingleLiteral(text, i);
      if (!lit) return { ok: false, reason: "in_list_literal" };
      i = skipWs(text, lit.next);
      if (text[i] === ",") {
        i = skipWs(text, i + 1);
        continue;
      }
      if (text[i] === ")") {
        i += 1;
        break;
      }
      return { ok: false, reason: "in_list" };
    }
    if (skipWs(text, i) !== text.length) return { ok: false, reason: "trailing" };
    return { ok: true, field, unqualified: !qualified };
  }

  let op: string | null = null;
  for (const candidate of [">=", "<=", "!=", "<>", "=", ">", "<"]) {
    if (text.startsWith(candidate, i)) {
      op = candidate;
      i += candidate.length;
      break;
    }
  }
  if (!op) {
    const likeAt = keywordAt(text, i, "like");
    if (likeAt !== null) {
      op = "like";
      i = likeAt;
    }
  }
  if (!op || !BINARY_OPS.has(op)) return { ok: false, reason: "op" };
  const lit = parseSingleLiteral(text, i);
  if (!lit) return { ok: false, reason: "literal" };
  if (skipWs(text, lit.next) !== text.length) return { ok: false, reason: "trailing" };
  return { ok: true, field, unqualified: !qualified };
}

function measureExprAsField(expr: string): string | null {
  const trimmed = expr.trim();
  if (QUALIFIED_FIELD_RE.test(trimmed) || IDENT_RE.test(trimmed)) return trimmed;
  return null;
}

function pushFieldRef(out: string[], field: unknown): void {
  if (typeof field === "string" && field.trim()) out.push(field.trim());
}

function collectOrderFields(value: unknown, out: string[]): void {
  if (!Array.isArray(value)) return;
  for (const item of value) {
    if (isPlainRecord(item)) pushFieldRef(out, item.field);
  }
}

function collectDimensionFields(value: unknown, out: string[]): void {
  if (!Array.isArray(value)) return;
  for (const item of value) {
    if (typeof item === "string") pushFieldRef(out, item);
    else if (isPlainRecord(item)) pushFieldRef(out, item.field);
  }
}

export function clientSuppliedSnapshotIdAnywhere(args: Record<string, unknown>): boolean {
  if (Array.isArray(args.measures)) {
    for (const item of args.measures) {
      if (typeof item === "string" && isSnapshotIdField(item)) return true;
      if (isPlainRecord(item)) {
        if (isSnapshotIdField(item.name) || isSnapshotIdField(item.expr)) return true;
      }
    }
  }
  const dimFields: string[] = [];
  collectDimensionFields(args.dimensions, dimFields);
  if (dimFields.some(isSnapshotIdField)) return true;
  const orderFields: string[] = [];
  collectOrderFields(args.order_by, orderFields);
  collectOrderFields(args.orderBy, orderFields);
  if (orderFields.some(isSnapshotIdField)) return true;
  if (Array.isArray(args.segments)) {
    for (const item of args.segments) {
      if (typeof item === "string" && isSnapshotIdField(item)) return true;
    }
  }
  const filters = args.filters;
  const items = filters === undefined || filters === null ? [] : Array.isArray(filters) ? filters : [filters];
  for (const item of items) {
    if (typeof item === "string") {
      const parsed = parseStrictSinglePredicateStringFilter(item, "explicit");
      if (parsed.ok && isSnapshotIdField(parsed.field)) return true;
      const fieldTok = parseFieldToken(item, 0);
      if (fieldTok && isSnapshotIdField(fieldTok.field)) return true;
    } else if (isPlainRecord(item) && isSnapshotIdField(item.field)) {
      return true;
    }
  }
  return false;
}

function parseQualifiedSource(field: string): { connectionId?: string; sourceName: string } | null {
  const trimmed = field.trim();
  if (THREE_PART_RE.test(trimmed)) {
    const [connectionId, sourceName] = trimmed.split(".");
    return { connectionId, sourceName: sourceName! };
  }
  if (QUALIFIED_FIELD_RE.test(trimmed)) {
    return { sourceName: trimmed.split(".")[0]! };
  }
  return null;
}

export async function collectStrictSourceRefs(
  args: Record<string, unknown>,
  explicitSource: string | null,
  resolve: SourceKeyResolver
): Promise<{ refs: CollectedSourceRef[]; exprInvalid: boolean; filterInvalid: boolean }> {
  const rawFields: string[] = [];
  let exprInvalid = false;
  let filterInvalid = false;

  if (Array.isArray(args.measures)) {
    for (const item of args.measures) {
      if (typeof item === "string") rawFields.push(item.trim());
      else if (isPlainRecord(item)) {
        if (typeof item.expr === "string") {
          const field = measureExprAsField(item.expr);
          if (!field) exprInvalid = true;
          else rawFields.push(field);
        } else if (typeof item.name === "string") {
          rawFields.push(item.name.trim());
        }
      }
    }
  }
  collectDimensionFields(args.dimensions, rawFields);
  collectOrderFields(args.order_by, rawFields);
  collectOrderFields(args.orderBy, rawFields);
  // Spec D1.4：segments 只按既有 segment 名称语法处理，不作为来源位。

  const filters = args.filters;
  const items = filters === undefined || filters === null ? [] : Array.isArray(filters) ? filters : [filters];
  for (const item of items) {
    if (typeof item === "string") {
      const parsed = parseStrictSinglePredicateStringFilter(item, explicitSource);
      if (!parsed.ok) {
        filterInvalid = true;
        continue;
      }
      rawFields.push(parsed.unqualified && explicitSource ? `${explicitSource}.${parsed.field}` : parsed.field);
    } else if (isPlainRecord(item) && typeof item.field === "string") {
      rawFields.push(item.field.trim());
    }
  }

  const refs: CollectedSourceRef[] = [];
  for (const raw of rawFields) {
    if (!raw.includes(".")) {
      if (!explicitSource) {
        refs.push({ raw, unresolved: true });
        continue;
      }
      const resolved = await resolve(OPS_EVIDENCE_CONNECTION_ID, explicitSource);
      refs.push({
        raw,
        connectionId: resolved?.connectionId,
        sourceName: resolved?.sourceName ?? explicitSource,
        unresolved: !resolved
      });
      continue;
    }
    const qualified = parseQualifiedSource(raw);
    if (!qualified) {
      refs.push({ raw, unresolved: true });
      continue;
    }
    const connectionId = qualified.connectionId ?? OPS_EVIDENCE_CONNECTION_ID;
    const resolved = await resolve(connectionId, qualified.sourceName);
    refs.push({
      raw,
      connectionId: resolved?.connectionId ?? connectionId,
      sourceName: resolved?.sourceName,
      unresolved: !resolved
    });
  }
  return { refs, exprInvalid, filterInvalid };
}

function uniqueCanonicalSources(refs: CollectedSourceRef[]): Array<{ connectionId: string; sourceName: string }> {
  const map = new Map<string, { connectionId: string; sourceName: string }>();
  for (const ref of refs) {
    if (ref.unresolved || !ref.connectionId || !ref.sourceName) continue;
    map.set(`${ref.connectionId}\0${ref.sourceName}`, {
      connectionId: ref.connectionId,
      sourceName: ref.sourceName
    });
  }
  return [...map.values()];
}

export async function resolveOpsGovernanceQuery(input: {
  args: Record<string, unknown>;
  resolve: SourceKeyResolver;
}): Promise<OpsGovernanceResolveResult> {
  const sourceAliases = inspectAllFourSourceAliases(input.args);
  if (!sourceAliases.ok && sourceAliases.reason === "invalid") {
    return {
      kind: "error",
      code: "invalid_arguments",
      category: "input",
      message: "invalid_arguments:lucy_query:source_alias_invalid"
    };
  }
  if (!sourceAliases.ok && sourceAliases.reason === "conflict") {
    return {
      kind: "error",
      code: OPS_GOVERNANCE_SOURCE_CONFLICT,
      category: "input",
      message: OPS_GOVERNANCE_SOURCE_CONFLICT
    };
  }
  const explicitSource = sourceAliases.ok && !sourceAliases.omitted ? sourceAliases.value : null;

  const filters = input.args.filters;
  const items = filters === undefined || filters === null ? [] : Array.isArray(filters) ? filters : [filters];
  for (const item of items) {
    if (typeof item === "string") {
      const parsed = parseStrictSinglePredicateStringFilter(item, explicitSource);
      if (!parsed.ok) {
        return {
          kind: "error",
          code: "invalid_arguments",
          category: "input",
          message: "invalid_arguments:lucy_query:filters_string_predicate_invalid"
        };
      }
    }
  }

  const collected = await collectStrictSourceRefs(input.args, explicitSource, input.resolve);
  if (collected.exprInvalid) {
    return {
      kind: "error",
      code: "invalid_arguments",
      category: "input",
      message: "invalid_arguments:lucy_query:measures_expr_not_single_source_field"
    };
  }
  if (collected.filterInvalid) {
    return {
      kind: "error",
      code: "invalid_arguments",
      category: "input",
      message: "invalid_arguments:lucy_query:filters_string_predicate_invalid"
    };
  }

  let explicitResolved: { connectionId: string; sourceName: string } | null = null;
  if (explicitSource) {
    explicitResolved = await input.resolve(OPS_EVIDENCE_CONNECTION_ID, explicitSource);
    if (!explicitResolved) {
      return {
        kind: "error",
        code: OPS_GOVERNANCE_SOURCE_UNRESOLVED,
        category: "input",
        message: OPS_GOVERNANCE_SOURCE_UNRESOLVED
      };
    }
  }

  const refs = collected.refs;
  const allLegacy =
    (explicitResolved ? isOpsEvidenceLegacySource(explicitResolved.sourceName) : true) &&
    refs.every((ref) => !ref.unresolved && isOpsEvidenceLegacySource(ref.sourceName)) &&
    (explicitResolved !== null || refs.length > 0);
  if (allLegacy && (explicitResolved || refs.length > 0) && refs.every((ref) => !ref.unresolved)) {
    const names = new Set(
      [
        explicitResolved?.sourceName,
        ...refs.map((ref) => ref.sourceName)
      ].filter((name): name is string => Boolean(name))
    );
    const connections = new Set(
      [
        explicitResolved?.connectionId,
        ...refs.map((ref) => ref.connectionId)
      ].filter((id): id is string => Boolean(id))
    );
    if ([...connections].every((id) => id === OPS_EVIDENCE_CONNECTION_ID) && [...names].every(isOpsEvidenceLegacySource)) {
      return {
        kind: "legacy",
        sourceName: explicitResolved?.sourceName ?? [...names][0]!,
        args: input.args
      };
    }
  }

  if (refs.some((ref) => ref.unresolved) || (!explicitResolved && refs.length === 0)) {
    return {
      kind: "error",
      code: OPS_GOVERNANCE_SOURCE_UNRESOLVED,
      category: "input",
      message: OPS_GOVERNANCE_SOURCE_UNRESOLVED
    };
  }

  if (explicitResolved) {
    const mismatch = refs.some(
      (ref) =>
        !ref.unresolved &&
        (ref.sourceName !== explicitResolved!.sourceName || ref.connectionId !== explicitResolved!.connectionId)
    );
    if (mismatch) {
      return {
        kind: "error",
        code: OPS_GOVERNANCE_SOURCE_CONFLICT,
        category: "input",
        message: OPS_GOVERNANCE_SOURCE_CONFLICT
      };
    }
  }

  const union = uniqueCanonicalSources([
    ...refs,
    ...(explicitResolved
      ? [{
          raw: explicitResolved.sourceName,
          connectionId: explicitResolved.connectionId,
          sourceName: explicitResolved.sourceName,
          unresolved: false
        }]
      : [])
  ]);
  if (union.some((key) => key.connectionId !== OPS_EVIDENCE_CONNECTION_ID) || union.length !== 1) {
    return {
      kind: "error",
      code: OPS_GOVERNANCE_MULTI_SOURCE_UNSUPPORTED,
      category: "input",
      message: OPS_GOVERNANCE_MULTI_SOURCE_UNSUPPORTED
    };
  }

  const sourceName = union[0]!.sourceName;
  if (!isOpsEvidenceGovernanceSource(sourceName)) {
    if (isOpsEvidenceLegacySource(sourceName)) {
      return { kind: "legacy", sourceName, args: input.args };
    }
    return { kind: "existing" };
  }

  const next = { ...input.args, sourceName, connectionId: OPS_EVIDENCE_CONNECTION_ID };
  return { kind: "governance", sourceName, args: next };
}

export function makeGovernanceBindId(traceId: string): string {
  return `${traceId}:${randomUUID()}`;
}

function filterItems(filters: unknown): unknown[] {
  if (filters === undefined || filters === null) return [];
  return Array.isArray(filters) ? filters : [filters];
}

function snapshotPredicateSql(sourceName: string, materializationId: string): string {
  return `${sourceName}.snapshot_id = '${materializationId.replaceAll("'", "''")}'`;
}

function itemIsTopLevelSnapshotConjunct(
  item: unknown,
  sourceName: string,
  materializationId: string
): boolean {
  if (typeof item === "string") {
    const expected = snapshotPredicateSql(sourceName, materializationId);
    const normalized = item.trim().replace(/\s+/g, " ");
    if (normalized === expected) return true;
    if (/\sOR\s/i.test(normalized)) return false;
    return normalized.split(/\s+AND\s+/i).some((part) => part.trim() === expected);
  }
  if (!isPlainRecord(item)) return false;
  if (item.or !== undefined || item.OR !== undefined) return false;
  if (Array.isArray(item.and) || Array.isArray(item.AND)) {
    const children = (Array.isArray(item.and) ? item.and : item.AND) as unknown[];
    return children.some((child) => itemIsTopLevelSnapshotConjunct(child, sourceName, materializationId));
  }
  const field = typeof item.field === "string" ? item.field.trim() : "";
  const op = String(item.op ?? "=").trim().toLowerCase();
  const value = item.value;
  return (
    (field === `${sourceName}.snapshot_id` || field === "snapshot_id") &&
    (op === "=" || op === "eq" || op === "==") &&
    value === materializationId
  );
}

export function assertTopLevelSnapshotConjunct(
  args: Record<string, unknown>,
  sourceName: string,
  materializationId: string
): boolean {
  const items = filterItems(args.filters);
  if (items.length === 0) return false;
  const hasOrRoot = items.some((item) => isPlainRecord(item) && (item.or !== undefined || item.OR !== undefined));
  if (hasOrRoot && items.length === 1) return false;
  return items.some((item) => itemIsTopLevelSnapshotConjunct(item, sourceName, materializationId));
}

function stripSnapshotIdFromNameList(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.filter((item) => {
    if (typeof item === "string") return !isSnapshotIdField(item);
    if (isPlainRecord(item)) {
      const name = item.name ?? item.field ?? item.id;
      return !isSnapshotIdField(name);
    }
    return true;
  });
}

export function redactGovernanceSnapshotIdFromReadSource(payload: unknown): unknown {
  if (!payload || typeof payload !== "object") return payload;
  if (Array.isArray(payload)) return payload.map(redactGovernanceSnapshotIdFromReadSource);
  const record = payload as Record<string, unknown>;
  const next: Record<string, unknown> = { ...record };
  if (Array.isArray(next.grain)) {
    next.grain = next.grain.filter((item) => !isSnapshotIdField(item));
  }
  for (const key of ["columns", "dimensions", "measures", "segments"]) {
    if (key in next) next[key] = stripSnapshotIdFromNameList(next[key]);
  }
  if (next.result && typeof next.result === "object") {
    next.result = redactGovernanceSnapshotIdFromReadSource(next.result);
  }
  if (typeof next.content === "object" && Array.isArray(next.content)) {
    next.content = (next.content as unknown[]).map((entry) => {
      if (!isPlainRecord(entry) || typeof entry.text !== "string") return entry;
      try {
        const parsed = JSON.parse(entry.text);
        return { ...entry, text: JSON.stringify(redactGovernanceSnapshotIdFromReadSource(parsed)) };
      } catch {
        return entry;
      }
    });
  }
  if (next.structuredContent) {
    next.structuredContent = redactGovernanceSnapshotIdFromReadSource(next.structuredContent);
  }
  return next;
}

export function recoveryToolsForProfile(profile: "canonical" | "legacy"): {
  query: string;
  schema: string;
} {
  return profile === "legacy"
    ? { query: "lucy_query", schema: "lucy_read_source" }
    : { query: "data_query_run", schema: "data_schema_get" };
}

export function opsGovernanceRecoveryHint(
  code: string,
  profile: "canonical" | "legacy"
): string {
  const tools = recoveryToolsForProfile(profile);
  switch (code) {
    case OPS_GOVERNANCE_SOURCE_UNRESOLVED:
      return `无法确定治理统计来源。请用 ${tools.schema} 核对本身份可见的目标源，并使用明确 sourceName 与其真实字段，再调用 ${tools.query} 重试。`;
    case OPS_GOVERNANCE_SOURCE_CONFLICT:
      return `治理统计来源冲突。请保留一个目标源并统一字段前缀后，使用 ${tools.query} 重试。`;
    case OPS_GOVERNANCE_MULTI_SOURCE_UNSUPPORTED:
      return `请按单一来源分别查询并保留各自口径，不要自动合计。使用 ${tools.query} 分别重试。`;
    case OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN:
      return `请移除内部快照筛选后重试。删除 snapshot_id 引用并保留业务字段，再调用 ${tools.query}；当前快照由服务端绑定。`;
    default:
      return `请修正参数后调用 ${tools.query} 重试。`;
  }
}

export function informalCarrierKeysPresent(args: Record<string, unknown>): boolean {
  return INFORMAL_CARRIER_KEYS.some((key) => args[key] !== undefined && args[key] !== null);
}

export { OPS_EVIDENCE_CONNECTION_ID };
