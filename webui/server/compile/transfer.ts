/**
 * REQ-0377 — role export / import compile redaction rules.
 *
 * - Ordinary export NEVER includes `compileDisclosure` bindings, preview
 *   tokens, or raw preview scope values; roles that carry `data_query_compile`
 *   are annotated as requiring re-confirmation.
 * - Ordinary import rejects payloads carrying `data_query_compile` or
 *   `compileDisclosure`; legacy/old writers that omit them can never overwrite
 *   existing bindings (the write path preserves stored bindings verbatim).
 */
import { DATA_QUERY_COMPILE_TOOL } from "./constants.js";

const COMPILE_VOLATILE_KEYS = new Set([
  "compileDisclosure",
  "compilePreview",
  "compileIntent",
  "compileConfirmation",
  "compilePreviewToken",
  "previewToken",
  "compileInputsDigest",
  "disclosableRowPredicate",
  "visibleColumns",
  "physicalMapping",
  "definitionDigest",
  "formulas"
]);

export interface RoleExportRedactionResult<T = Record<string, unknown>> {
  role: T;
  requiresReconfirmation: boolean;
  notices: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stripVolatileKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripVolatileKeys);
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    // Keep row_policy inner `template` etc.; only drop compile volatile keys.
    if (COMPILE_VOLATILE_KEYS.has(key)) continue;
    out[key] = stripVolatileKeys(item);
  }
  return out;
}

/** Redact one role for ordinary export. */
export function redactRoleForExport<T extends Record<string, unknown>>(
  role: T
): RoleExportRedactionResult<T> {
  const redacted = stripVolatileKeys(role) as T;
  const allow = isRecord(redacted.allow) ? redacted.allow : undefined;
  const tools = Array.isArray(allow?.tools) ? (allow!.tools as unknown[]) : [];
  const carriesCompile = tools.includes(DATA_QUERY_COMPILE_TOOL);
  return {
    role: redacted,
    requiresReconfirmation: carriesCompile,
    notices: carriesCompile
      ? ["导出不含 SQL 编译披露绑定与预览令牌；导入后须重新完成披露确认才能发权。"]
      : []
  };
}

/** Redact a whole access-config export (all roles). */
export function redactAccessConfigForExport<T extends Record<string, unknown>>(
  config: T
): { config: T; notices: string[]; requiresReconfirmationRoleIds: string[] } {
  const roles = isRecord(config.roles) ? config.roles : undefined;
  if (!roles) return { config: stripVolatileKeys(config) as T, notices: [], requiresReconfirmationRoleIds: [] };
  const nextRoles: Record<string, unknown> = {};
  const notices = new Set<string>();
  const requiresReconfirmationRoleIds: string[] = [];
  for (const [roleId, role] of Object.entries(roles)) {
    if (!isRecord(role)) {
      nextRoles[roleId] = stripVolatileKeys(role);
      continue;
    }
    const redacted = redactRoleForExport(role);
    nextRoles[roleId] = redacted.role;
    if (redacted.requiresReconfirmation) requiresReconfirmationRoleIds.push(roleId);
    for (const notice of redacted.notices) notices.add(notice);
  }
  return {
    config: stripVolatileKeys({ ...config, roles: nextRoles }) as T,
    notices: [...notices],
    requiresReconfirmationRoleIds: requiresReconfirmationRoleIds.sort()
  };
}

export interface CompileImportRejection {
  ok: false;
  code: "COMPILE_IMPORT_FORBIDDEN";
  message: string;
  detail: { roleIds: string[]; reason: "compile_tool_present" | "compile_disclosure_present" };
}

function roleImportViolation(role: unknown): "compile_tool_present" | "compile_disclosure_present" | null {
  if (!isRecord(role)) return null;
  if (Object.prototype.hasOwnProperty.call(role, "compileDisclosure") && role.compileDisclosure !== undefined && role.compileDisclosure !== null) {
    return "compile_disclosure_present";
  }
  const allow = isRecord(role.allow) ? role.allow : undefined;
  if (Array.isArray(allow?.tools) && allow!.tools.some((tool) => tool === DATA_QUERY_COMPILE_TOOL)) {
    return "compile_tool_present";
  }
  return null;
}

/**
 * Ordinary import guard: a payload carrying `data_query_compile` or
 * `compileDisclosure` (in a single role or a config's roles map) is rejected.
 */
export function assertCompileImportAllowed(payload: unknown): { ok: true } | CompileImportRejection {
  if (!isRecord(payload)) return { ok: true };
  const violations: Array<{ roleId: string; reason: "compile_tool_present" | "compile_disclosure_present" }> = [];
  if (isRecord(payload.roles)) {
    for (const [roleId, role] of Object.entries(payload.roles)) {
      const reason = roleImportViolation(role);
      if (reason) violations.push({ roleId, reason });
    }
  } else {
    const reason = roleImportViolation(payload.role ?? payload);
    if (reason) violations.push({ roleId: typeof payload.roleId === "string" ? payload.roleId : "role", reason });
  }
  if (violations.length === 0) return { ok: true };
  return {
    ok: false,
    code: "COMPILE_IMPORT_FORBIDDEN",
    message: "普通导入不接受携带 SQL 编译工具或披露绑定的角色；请在导入后通过管理端重新授权并确认披露。",
    detail: { roleIds: violations.map((item) => item.roleId), reason: violations[0]!.reason }
  };
}

/**
 * Old writers (e.g. legacy migration import, older admin binaries) must never
 * overwrite existing bindings: reject role records that carry compile surface.
 */
export function rejectCompileInMigrationRoleRecord(role: unknown): boolean {
  return roleImportViolation(role) !== null;
}
