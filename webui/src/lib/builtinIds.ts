/**
 * REQ-0262 Wave P0-A — frozen built-in role / telemetry connection ID map.
 *
 * Single source of truth shared by backend runtime, admin UI and the
 * access.yaml v2 → v3 migration tooling. Legacy spellings stay accepted for
 * the whole compatibility window; canonical neutral IDs are the target.
 */

export const BUILTIN_ID_SCHEMA_VERSION = 3 as const;
export const LEGACY_BUILTIN_ID_SCHEMA_VERSION = 2 as const;

/** Canonical built-in role IDs (v3). */
export const SYSTEM_CATALOG_EXPLORER_ROLE_ID = "system_catalog_explorer";
export const SYSTEM_USAGE_ANALYST_ROLE_ID = "system_usage_analyst";
export const TEMPLATE_CONFIG_OPERATOR_ROLE_ID = "template_config_operator";
export const TEMPLATE_OPS_OBSERVER_ROLE_ID = "template_ops_observer";

/** Legacy (v2) built-in role IDs still accepted during the compatibility window. */
export const LUCY_ADMIN_ROLE_ID_LEGACY = "lucy_admin";
export const LUCY_OPS_READER_ROLE_ID_LEGACY = "lucy_ops_reader";
export const LUCY_CONFIG_ROLE_ID_LEGACY = "lucy_config";
export const LUCY_OPS_PROBE_READER_ROLE_ID_LEGACY = "lucy_ops_probe_reader";

/** Frozen legacy → canonical role map. */
export const BUILTIN_ROLE_ID_MAP: Readonly<Record<string, string>> = Object.freeze({
  lucy_admin: SYSTEM_CATALOG_EXPLORER_ROLE_ID,
  lucy_ops_reader: SYSTEM_USAGE_ANALYST_ROLE_ID,
  lucy_config: TEMPLATE_CONFIG_OPERATOR_ROLE_ID,
  lucy_ops_probe_reader: TEMPLATE_OPS_OBSERVER_ROLE_ID
});

/** Frozen canonical → legacy role map (used by the audited v3→v2 rollback). */
export const BUILTIN_ROLE_ID_REVERSE_MAP: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(BUILTIN_ROLE_ID_MAP).map(([legacy, canonical]) => [canonical, legacy]))
);

/** Canonical telemetry / ops-evidence connection ID (v3). */
export const PLATFORM_TELEMETRY_CONNECTION_ID = "platform-telemetry";
/** Legacy telemetry / ops-evidence connection ID (v2). */
export const LUCY_OPS_CONNECTION_ID_LEGACY = "lucy-ops";

/** Frozen legacy → canonical connection map. */
export const BUILTIN_CONNECTION_ID_MAP: Readonly<Record<string, string>> = Object.freeze({
  "lucy-ops": PLATFORM_TELEMETRY_CONNECTION_ID
});

export const BUILTIN_CONNECTION_ID_REVERSE_MAP: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(BUILTIN_CONNECTION_ID_MAP).map(([legacy, canonical]) => [canonical, legacy]))
);

/** Combined frozen map (roles + connection) for migration/audit tooling. */
export const FROZEN_BUILTIN_ID_MAP: Readonly<Record<string, string>> = Object.freeze({
  ...BUILTIN_ROLE_ID_MAP,
  ...BUILTIN_CONNECTION_ID_MAP
});

export const CANONICAL_BUILTIN_ROLE_IDS: readonly string[] = Object.freeze([
  SYSTEM_CATALOG_EXPLORER_ROLE_ID,
  SYSTEM_USAGE_ANALYST_ROLE_ID,
  TEMPLATE_CONFIG_OPERATOR_ROLE_ID,
  TEMPLATE_OPS_OBSERVER_ROLE_ID
]);

export const LEGACY_BUILTIN_ROLE_IDS: readonly string[] = Object.freeze([
  LUCY_ADMIN_ROLE_ID_LEGACY,
  LUCY_OPS_READER_ROLE_ID_LEGACY,
  LUCY_CONFIG_ROLE_ID_LEGACY,
  LUCY_OPS_PROBE_READER_ROLE_ID_LEGACY
]);

export function canonicalBuiltinRoleId(roleId: string): string {
  return BUILTIN_ROLE_ID_MAP[roleId] ?? roleId;
}

export function legacyBuiltinRoleId(roleId: string): string {
  return BUILTIN_ROLE_ID_REVERSE_MAP[roleId] ?? roleId;
}

export function canonicalBuiltinConnectionId(connectionId: string): string {
  return BUILTIN_CONNECTION_ID_MAP[connectionId] ?? connectionId;
}

export function legacyBuiltinConnectionId(connectionId: string): string {
  return BUILTIN_CONNECTION_ID_REVERSE_MAP[connectionId] ?? connectionId;
}

/** Both spellings of a built-in role ID (legacy first, then canonical). */
export function builtinRoleIdAliases(roleId: string): string[] {
  const canonical = canonicalBuiltinRoleId(roleId);
  return canonical === roleId ? [roleId] : [roleId, canonical];
}

/** Whether a role ID is any built-in role (legacy or canonical). */
export function isBuiltinRoleId(roleId: string | null | undefined): boolean {
  return typeof roleId === "string" && (roleId in BUILTIN_ROLE_ID_MAP || roleId in BUILTIN_ROLE_ID_REVERSE_MAP);
}

export function isCatalogExplorerRoleId(roleId: string | null | undefined): boolean {
  return roleId === SYSTEM_CATALOG_EXPLORER_ROLE_ID || roleId === LUCY_ADMIN_ROLE_ID_LEGACY;
}

export function isUsageAnalystRoleId(roleId: string | null | undefined): boolean {
  return roleId === SYSTEM_USAGE_ANALYST_ROLE_ID || roleId === LUCY_OPS_READER_ROLE_ID_LEGACY;
}

export function isTemplateConfigOperatorRoleId(roleId: string | null | undefined): boolean {
  return roleId === TEMPLATE_CONFIG_OPERATOR_ROLE_ID || roleId === LUCY_CONFIG_ROLE_ID_LEGACY;
}

export function isTemplateOpsObserverRoleId(roleId: string | null | undefined): boolean {
  return roleId === TEMPLATE_OPS_OBSERVER_ROLE_ID || roleId === LUCY_OPS_PROBE_READER_ROLE_ID_LEGACY;
}

export function isTelemetryConnectionId(connectionId: string | null | undefined): boolean {
  return connectionId === PLATFORM_TELEMETRY_CONNECTION_ID || connectionId === LUCY_OPS_CONNECTION_ID_LEGACY;
}

/** Two connection IDs are equivalent when identical or both spellings of telemetry. */
export function connectionIdsEquivalent(left: string, right: string): boolean {
  return left === right || (isTelemetryConnectionId(left) && isTelemetryConnectionId(right));
}

/** Root-level schema generation of an access document (absent = v2). */
export function builtinIdSchemaVersionOf(doc: unknown): 2 | 3 | null {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return null;
  const raw = (doc as Record<string, unknown>).builtin_id_schema_version;
  if (raw === undefined || raw === null) return LEGACY_BUILTIN_ID_SCHEMA_VERSION;
  if (raw === LEGACY_BUILTIN_ID_SCHEMA_VERSION || raw === BUILTIN_ID_SCHEMA_VERSION) return raw;
  return null;
}
