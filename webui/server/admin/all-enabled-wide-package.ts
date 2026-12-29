/**
 * REQ-0170 SC-06／SC-15 — 全启用表／等价全启用表宽包高危发权判定。
 *
 * 宽包＝有效数据范围覆盖当前全部**业务**已启用连接上的目录绑定（或 `lucy_admin`
 * 模板／`connections: ["*"]`），或用手工 `tableSelectors` 覆盖全部业务已启用表
 * （S3／REQ-0177：非 `catalog_bound` 的手工选择器等价包）。不含运维问数连接
 * `lucy-ops`。任意多表但未盖全业务连接的 catalog_bound 或 tableSelectors
 * **不**自动升为宽包。
 */

import { OPS_EVIDENCE_CONNECTION_ID } from "../ops-evidence/contract.js";
import { isCatalogExplorerRoleId, isTelemetryConnectionId } from "../../src/lib/builtinIds.js";

export const ALL_ENABLED_WIDE_PACKAGE_OWNER_MESSAGE =
  "仅所有者可创建／复制／绑定全启用表或等价全启用表宽包，或为其 Agent 签发／续期／吊销 Token";

export interface WidePackageSelectorLike {
  connection?: unknown;
  schema?: unknown;
  prefix?: unknown;
  names?: unknown;
  [key: string]: unknown;
}

export interface WidePackageRoleAllow {
  connections?: string[];
  source_scope?: "catalog_bound" | string;
  tableSelectors?: unknown[];
}

export interface WidePackageRoleView {
  allow?: WidePackageRoleAllow;
}

/** Normalized connection id → raw `enabled_tables` entries from ktx.yaml. */
export type WidePackageEnabledTables =
  | ReadonlyMap<string, readonly string[]>
  | Readonly<Record<string, readonly string[]>>;

export interface WidePackageDetectOptions {
  /** Configured business connection ids (exclude lucy-ops). */
  businessConnectionIds?: readonly string[];
  /**
   * Enabled tables per connection (raw ktx.yaml `enabled_tables` entries).
   * Required to detect a manual `tableSelectors` package that covers every
   * business enabled table; absent ⇒ only structural / catalog_bound wides.
   */
  enabledTablesByConnection?: WidePackageEnabledTables;
  /**
   * Configured schemas per connection (from `ktx.yaml` `schemas`). Used when
   * `enabled_tables` entries are bare names without schema prefixes (e.g. SQLite/DuckDB).
   */
  schemasByConnection?: WidePackageEnabledTables;
}

/** Same normalization as ACL `normalizeRef` (trim, strip quotes, lower-case). */
function normalizeWideRef(value: string): string {
  return value.trim().replace(/[`"']/g, "").toLowerCase();
}

/** Drop the ops-evidence connection from a connection id list. */
export function businessConnectionIds(connectionIds: readonly string[]): string[] {
  return connectionIds.filter((id) => !isTelemetryConnectionId(id) && id !== OPS_EVIDENCE_CONNECTION_ID);
}

/**
 * REQ-0170 SC-06 — 加载业务连接集供等价宽包判定。
 * 发现失败返回 `{ ok: false }`（调用方须 fail-closed），**不得**落成空数组再当成功。
 */
export async function resolveWidePackageBusinessConnectionIds(
  loadConnectionIds: () => Promise<readonly string[]>
): Promise<{ ok: true; businessConnectionIds: string[] } | { ok: false }> {
  try {
    return {
      ok: true,
      businessConnectionIds: businessConnectionIds(await loadConnectionIds())
    };
  } catch {
    return { ok: false };
  }
}

export interface WidePackageConnectionInput {
  id: string;
  enabledTables?: readonly string[];
  schemas?: readonly string[];
}

/** Build detect options from configured connections (business ids + enabled tables). */
export function widePackageOptionsFromConnections(
  connections: readonly WidePackageConnectionInput[]
): WidePackageDetectOptions & {
  businessConnectionIds: string[];
  enabledTablesByConnection: Record<string, readonly string[]>;
  schemasByConnection: Record<string, readonly string[]>;
} {
  const configured = businessConnectionIds(connections.map((connection) => connection.id));
  const allowed = new Set(configured.map(normalizeWideRef));
  const enabledTablesByConnection: Record<string, readonly string[]> = {};
  const schemasByConnection: Record<string, readonly string[]> = {};
  for (const connection of connections) {
    const key = normalizeWideRef(connection.id);
    if (!allowed.has(key)) continue;
    enabledTablesByConnection[key] = Array.isArray(connection.enabledTables) ? connection.enabledTables : [];
    if (Array.isArray(connection.schemas) && connection.schemas.length > 0) {
      schemasByConnection[key] = connection.schemas;
    }
  }
  return { businessConnectionIds: configured, enabledTablesByConnection, schemasByConnection };
}

/**
 * REQ-0177 S3 — 加载业务连接集与启用表供等价宽包判定（含手工 tableSelectors）。
 * 发现失败返回 `{ ok: false }`（调用方须 fail-closed）。
 */
export async function resolveWidePackageOptions(
  loadConnections: () => Promise<readonly WidePackageConnectionInput[]>
): Promise<{ ok: true; options: WidePackageDetectOptions } | { ok: false }> {
  try {
    return { ok: true, options: widePackageOptionsFromConnections(await loadConnections()) };
  } catch {
    return { ok: false };
  }
}

function normalizedMapByConnection(
  input: WidePackageEnabledTables | undefined
): Map<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  if (!input) return out;
  if (input instanceof Map) {
    for (const [connectionId, entries] of input.entries()) {
      out.set(normalizeWideRef(String(connectionId)), Array.isArray(entries) ? entries : []);
    }
    return out;
  }
  for (const [connectionId, entries] of Object.entries(input)) {
    out.set(normalizeWideRef(connectionId), Array.isArray(entries) ? entries : []);
  }
  return out;
}

/**
 * Whether one `tableSelectors` entry could match an enabled table identity.
 * Mirrors ACL `compileSelectorMatcher` on the parts available without a SourceMap:
 * connection / schema / prefix (sourceName approximation = table leaf) / names
 * (physical `schema.table` or leaf name ≈ sourceName).
 */
function selectorCoversEnabledTable(
  selector: unknown,
  connectionId: string,
  normalizedTable: string,
  configuredSchemas?: readonly string[]
): boolean {
  if (!selector || typeof selector !== "object" || Array.isArray(selector)) return false;
  const raw = selector as WidePackageSelectorLike;
  if (typeof raw.connection === "string" && normalizeWideRef(raw.connection) !== connectionId) {
    return false;
  }
  const parts = normalizedTable.split(".");
  const schema = parts.length >= 2 ? parts[parts.length - 2] : undefined;
  const leadingDatabase = parts.length >= 3 ? parts[0] : undefined;
  const leaf = parts[parts.length - 1] ?? normalizedTable;
  if (typeof raw.schema === "string") {
    const selectorSchema = normalizeWideRef(raw.schema);
    if (schema !== undefined) {
      if (selectorSchema !== schema && selectorSchema !== leadingDatabase) return false;
    } else if (configuredSchemas && configuredSchemas.length > 0) {
      if (!configuredSchemas.some((item) => normalizeWideRef(item) === selectorSchema)) {
        return false;
      }
    }
  }
  if (typeof raw.prefix === "string" && raw.prefix) {
    const prefix = normalizeWideRef(raw.prefix);
    return leaf.startsWith(prefix) || normalizedTable.startsWith(prefix);
  }
  if (Array.isArray(raw.names)) {
    const names = new Set(
      raw.names.filter((name): name is string => typeof name === "string").map(normalizeWideRef)
    );
    return names.has(normalizedTable) || names.has(leaf);
  }
  return false;
}

/**
 * REQ-0177 S3 — 手工 `tableSelectors` 是否覆盖当前全部业务已启用表。
 *
 * Empty enabled-table set / unreadable options never count as wide (same
 * fail-closed stance as empty `businessConnectionIds`). `lucy-ops` is excluded
 * regardless of what the caller passes.
 */
export function roleTableSelectorsCoverAllBusinessEnabledTables(
  allow: WidePackageRoleAllow | undefined,
  options: Pick<WidePackageDetectOptions, "businessConnectionIds" | "enabledTablesByConnection" | "schemasByConnection"> = {}
): boolean {
  if (!Array.isArray(allow?.tableSelectors) || allow.tableSelectors.length === 0) return false;
  const enabledByConnection = normalizedMapByConnection(options.enabledTablesByConnection);
  const schemasByConnection = normalizedMapByConnection(options.schemasByConnection);
  if (enabledByConnection.size === 0) return false;
  const declaredRaw = Array.isArray(allow.connections) ? allow.connections : [];
  const declared = new Set(
    declaredRaw.filter((id): id is string => typeof id === "string").map(normalizeWideRef)
  );
  if (declared.size === 0) return false;

  const configuredBusiness = options.businessConnectionIds
    ? businessConnectionIds(options.businessConnectionIds).map(normalizeWideRef)
    : [...enabledByConnection.keys()].filter((id) => id !== normalizeWideRef(OPS_EVIDENCE_CONNECTION_ID));
  const business = configuredBusiness.filter(
    (id) => id !== normalizeWideRef(OPS_EVIDENCE_CONNECTION_ID)
  );
  if (business.length === 0) return false;

  let tableCount = 0;
  for (const connectionId of business) {
    const tables = enabledByConnection.get(connectionId);
    if (!tables || tables.length === 0) continue;
    if (!declared.has(connectionId)) return false;
    const configuredSchemas = schemasByConnection.get(connectionId);
    for (const rawTable of tables) {
      if (typeof rawTable !== "string") return false;
      const table = normalizeWideRef(rawTable);
      if (!table) continue;
      tableCount += 1;
      const covered = allow.tableSelectors.some((selector) =>
        selectorCoversEnabledTable(selector, connectionId, table, configuredSchemas)
      );
      if (!covered) return false;
    }
  }
  return tableCount > 0;
}

/**
 * Whether a Role is an all-enabled / equivalent wide data package under the
 * given connection context.
 */
export function roleIsAllEnabledWidePackage(
  roleId: string,
  role: WidePackageRoleView | undefined,
  options: WidePackageDetectOptions = {}
): boolean {
  if (isCatalogExplorerRoleId(roleId)) return true;
  const allow = role?.allow;
  if (!allow) return false;
  if (allow.source_scope === "all_business_catalog") return true;
  if (allow.source_scope === "catalog_bound") {
    const connections = Array.isArray(allow.connections) ? allow.connections : [];
    if (connections.includes("*")) return true;
    const required = options.businessConnectionIds;
    if (!required || required.length === 0) {
      // Without a live connection set, only `*` / lucy_admin are structural wides.
      return false;
    }
    const granted = new Set(connections.map((id) => String(id)));
    return required.every((id) => granted.has(id));
  }
  return roleTableSelectorsCoverAllBusinessEnabledTables(allow, options);
}

/** Any of the given role ids resolves to a wide package in `roles`. */
export function rolesTouchAllEnabledWidePackage(
  roles: Record<string, WidePackageRoleView> | undefined,
  roleIds: readonly string[],
  options: WidePackageDetectOptions = {}
): boolean {
  if (!roles || roleIds.length === 0) return false;
  return roleIds.some((roleId) => roleIsAllEnabledWidePackage(roleId, roles[roleId], options));
}

/**
 * Agent whose bound roles are non-empty and **only** wide packages (SC-06：
 * 停用／删除仅承载该类宽包的 Agent).
 */
export function agentOnlyCarriesAllEnabledWidePackage(
  roles: Record<string, WidePackageRoleView> | undefined,
  roleIds: readonly string[],
  options: WidePackageDetectOptions = {}
): boolean {
  if (!roles || roleIds.length === 0) return false;
  return roleIds.every((roleId) => roleIsAllEnabledWidePackage(roleId, roles[roleId], options));
}

/** Structural-only check usable inside WAL (no live connection list). */
export function roleIsStructurallyAllEnabledWidePackage(
  roleId: string,
  role: WidePackageRoleView | undefined
): boolean {
  return roleIsAllEnabledWidePackage(roleId, role, {});
}
