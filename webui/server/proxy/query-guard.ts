/**
 * REQ-0208 D1/D2 — large-table required-filter guard.
 *
 * Configuration lives in `ktx.yaml` under
 * `connections.<id>.query_guard` (connection default) and
 * `connections.<id>.query_guard.sources.<source>` (per-source override). The
 * guard only proves "a declared filter column is present"; it does not prove
 * the predicate is selective.
 */

import path from "node:path";
import { readCatalogYaml } from "../catalog-yaml-cache.js";
import { writeKtxYaml } from "../project.js";

export type QueryGuardMode = "off" | "warn" | "require";

export type QueryGuardConfig = {
  mode: QueryGuardMode;
  requiredFilterColumns: string[];
  recommendedWindowHint?: string;
};

export type QueryGuardSourceConfig = Partial<QueryGuardConfig>;

export type QueryGuardDocument = QueryGuardConfig & {
  sources?: Record<string, QueryGuardSourceConfig>;
};

export type QueryGuardWarning = {
  source: string;
  requiredFilterColumns: string[];
  recommendedWindowHint?: string;
};

export type QueryGuardDecision =
  | { action: "allow"; warning?: QueryGuardWarning }
  | {
      action: "deny";
      source: string;
      requiredFilterColumns: string[];
      recommendedWindowHint?: string;
    };

const FILTERABLE_OPS = new Set(["=", "!=", ">", ">=", "<", "<=", "in"]);
const MODES = new Set<QueryGuardMode>(["off", "warn", "require"]);

function normalizeOp(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const op = raw.trim().toLowerCase();
  if (op === "eq") return "=";
  if (op === "neq" || op === "ne") return "!=";
  if (op === "gt") return ">";
  if (op === "gte" || op === "ge") return ">=";
  if (op === "lt") return "<";
  if (op === "lte" || op === "le") return "<=";
  return op;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeColumn(field: string): string {
  const dot = field.lastIndexOf(".");
  return (dot >= 0 ? field.slice(dot + 1) : field).trim().toLowerCase();
}

/**
 * Returns the normalized columns that have a valid comparison predicate, or
 * `null` when the filter shape cannot be interpreted reliably. `null` must be
 * treated conservatively (deny in `require` mode, never silently pass).
 */
export function extractNormalizedFilterColumns(filters: unknown): Set<string> | null {
  if (filters === undefined || filters === null) return new Set();
  let value: unknown = filters;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return new Set();
    if (!text.startsWith("[") && !text.startsWith("{")) return null;
    try {
      value = JSON.parse(text);
    } catch {
      return null;
    }
  }
  const items = Array.isArray(value) ? value : [value];
  const columns = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    if (typeof record.field !== "string" || !record.field.trim()) return null;
    const op = normalizeOp(record.op);
    if (!op) return null;
    if (!FILTERABLE_OPS.has(op)) return null;
    if (op === "in") {
      const values = record.values ?? record.value;
      if (!Array.isArray(values) || values.length === 0) return null;
    }
    columns.add(normalizeColumn(record.field));
  }
  return columns;
}

function parseMode(raw: unknown): QueryGuardMode | null {
  if (typeof raw !== "string") return null;
  const mode = raw.trim().toLowerCase();
  return MODES.has(mode as QueryGuardMode) ? (mode as QueryGuardMode) : null;
}

function parseColumns(raw: unknown): { ok: true; columns: string[] } | { ok: false; reason: string } {
  if (raw === undefined) return { ok: true, columns: [] };
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string" || !item.trim())) {
    return { ok: false, reason: "required_filter_columns 必须是非空字符串数组" };
  }
  return { ok: true, columns: [...new Set(raw.map((item) => item.trim()))] };
}

function parsePartial(raw: unknown): { ok: true; config: QueryGuardSourceConfig } | { ok: false; reason: string } {
  if (raw === undefined) return { ok: true, config: {} };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "query_guard 必须是对象" };
  }
  const record = raw as Record<string, unknown>;
  const config: QueryGuardSourceConfig = {};
  if (record.mode !== undefined) {
    const mode = parseMode(record.mode);
    if (!mode) return { ok: false, reason: `query_guard.mode 非法：${String(record.mode)}` };
    config.mode = mode;
  }
  if (record.required_filter_columns !== undefined) {
    const columns = parseColumns(record.required_filter_columns);
    if (!columns.ok) return { ok: false, reason: columns.reason };
    config.requiredFilterColumns = columns.columns;
  }
  if (record.recommended_window_hint !== undefined) {
    if (typeof record.recommended_window_hint !== "string") {
      return { ok: false, reason: "recommended_window_hint 必须是字符串" };
    }
    config.recommendedWindowHint = record.recommended_window_hint;
  }
  return { ok: true, config };
}

export function parseQueryGuardDocument(
  raw: unknown
): { ok: true; config: QueryGuardDocument } | { ok: false; reason: string } {
  if (raw === undefined) {
    return { ok: true, config: { mode: "off", requiredFilterColumns: [] } };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "query_guard 必须是对象" };
  }
  const record = raw as Record<string, unknown>;
  const base = parsePartial(record);
  if (!base.ok) return base;
  const config: QueryGuardDocument = {
    mode: base.config.mode ?? "off",
    requiredFilterColumns: base.config.requiredFilterColumns ?? [],
    ...(base.config.recommendedWindowHint !== undefined
      ? { recommendedWindowHint: base.config.recommendedWindowHint }
      : {})
  };
  if (record.sources !== undefined) {
    if (!record.sources || typeof record.sources !== "object" || Array.isArray(record.sources)) {
      return { ok: false, reason: "query_guard.sources 必须是对象" };
    }
    const sources: Record<string, QueryGuardSourceConfig> = {};
    for (const [sourceName, sourceRaw] of Object.entries(record.sources as Record<string, unknown>)) {
      const parsed = parsePartial(sourceRaw);
      if (!parsed.ok) return parsed;
      sources[sourceName] = parsed.config;
    }
    config.sources = sources;
  }
  return { ok: true, config };
}

export async function readQueryGuardDocument(
  projectRoot: string,
  connectionId: string
): Promise<QueryGuardDocument> {
  const config = asRecord(await readCatalogYaml(path.join(projectRoot, "ktx.yaml")));
  const connection = asRecord(asRecord(config.connections)[connectionId]);
  const parsed = parseQueryGuardDocument(connection.query_guard);
  if (!parsed.ok) {
    console.warn(
      `[query-guard] connection ${connectionId} query_guard is invalid (${parsed.reason}); treating as off`
    );
    return { mode: "off", requiredFilterColumns: [] };
  }
  return parsed.config;
}

export async function setConnectionQueryGuard(
  projectRoot: string,
  connectionId: string,
  raw: unknown
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const parsed = parseQueryGuardDocument(raw);
  if (!parsed.ok) return parsed;
  const config = asRecord(await readCatalogYaml(path.join(projectRoot, "ktx.yaml")));
  const connections = asRecord(config.connections);
  if (!Object.prototype.hasOwnProperty.call(connections, connectionId)) {
    return { ok: false, reason: `connection ${connectionId} 不存在` };
  }
  try {
    await writeKtxYaml(projectRoot, (doc) => {
      const conns = doc.get("connections", true) as unknown as {
        get?: (key: string, keepScalar?: boolean) => unknown;
      };
      const node = conns?.get?.(connectionId, true) as unknown as {
        set?: (key: string, value: unknown) => void;
      };
      if (!node?.set) throw new Error(`connections.${connectionId} is not a map`);
      node.set("query_guard", parsed.config);
    });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  return { ok: true };
}

function resolveForSource(
  document: QueryGuardDocument,
  sourceName: string
): QueryGuardConfig {
  const override = document.sources?.[sourceName];
  return {
    mode: override?.mode ?? document.mode,
    requiredFilterColumns: override?.requiredFilterColumns ?? document.requiredFilterColumns,
    ...(override?.recommendedWindowHint ?? document.recommendedWindowHint
      ? { recommendedWindowHint: override?.recommendedWindowHint ?? document.recommendedWindowHint }
      : {})
  };
}

/**
 * REQ-0282 §3.2.3 — resolve one source's guard from an already-parsed
 * document (zero extra disk read for the coherent read-source bundle).
 */
export function resolveQueryGuardFromDocument(
  document: QueryGuardDocument,
  sourceName: string
): QueryGuardConfig {
  return resolveForSource(document, sourceName);
}

/**
 * REQ-0208 SC-01 — expose the resolved guard config on `lucy_read_source`.
 * Returns `null` when the source is `off` so unconfigured tables keep the
 * baseline response shape (no `queryGuard` field).
 */
export async function resolveQueryGuardForSource(
  projectRoot: string,
  connectionId: string,
  sourceName: string
): Promise<QueryGuardConfig | null> {
  if (!connectionId || !sourceName) return null;
  const document = await readQueryGuardDocument(projectRoot, connectionId);
  const guard = resolveForSource(document, sourceName);
  return guard.mode === "off" ? null : guard;
}

/**
 * Evaluate the guard for one `lucy_query`. First deny wins; otherwise the first
 * warning is returned. A guard with no required columns is `off` in practice.
 */
export async function evaluateQueryGuard(input: {
  projectRoot: string;
  refs: Array<{ connectionId?: string | null; sourceName?: string | null }>;
  filters: unknown;
}): Promise<QueryGuardDecision> {
  const present = extractNormalizedFilterColumns(input.filters);
  let warning: QueryGuardWarning | undefined;
  for (const ref of input.refs) {
    const connectionId = typeof ref.connectionId === "string" ? ref.connectionId.trim() : "";
    const sourceName = typeof ref.sourceName === "string" ? ref.sourceName.trim() : "";
    if (!connectionId || !sourceName) continue;
    const document = await readQueryGuardDocument(input.projectRoot, connectionId);
    const guard = resolveForSource(document, sourceName);
    if (guard.mode === "off" || guard.requiredFilterColumns.length === 0) continue;
    const satisfied =
      present !== null &&
      guard.requiredFilterColumns.some((column) => present.has(normalizeColumn(column)));
    if (satisfied) continue;
    if (guard.mode === "warn") {
      warning ??= {
        source: sourceName,
        requiredFilterColumns: guard.requiredFilterColumns,
        ...(guard.recommendedWindowHint ? { recommendedWindowHint: guard.recommendedWindowHint } : {})
      };
      continue;
    }
    return {
      action: "deny",
      source: sourceName,
      requiredFilterColumns: guard.requiredFilterColumns,
      ...(guard.recommendedWindowHint ? { recommendedWindowHint: guard.recommendedWindowHint } : {})
    };
  }
  return warning ? { action: "allow", warning } : { action: "allow" };
}
