/**
 * REQ-0170 SC-06／SC-15 — 全启用表／等价全启用表宽包高危发权判定。
 *
 * 宽包＝有效数据范围覆盖当前全部**业务**已启用连接上的目录绑定（或 `lucy_admin`
 * 模板／`connections: ["*"]`）。不含运维问数连接 `lucy-ops`。任意多表但未盖全
 * 业务连接的 catalog_bound **不**自动升为宽包。
 */

import { OPS_EVIDENCE_CONNECTION_ID } from "../ops-evidence/contract.js";
import { isCatalogExplorerRoleId, isTelemetryConnectionId } from "../../src/lib/builtinIds.js";

export const ALL_ENABLED_WIDE_PACKAGE_OWNER_MESSAGE =
  "仅所有者可创建／复制／绑定全启用表或等价全启用表宽包，或为其 Agent 签发／续期／吊销 Token";

export interface WidePackageRoleAllow {
  connections?: string[];
  source_scope?: "catalog_bound" | string;
  tableSelectors?: unknown[];
}

export interface WidePackageRoleView {
  allow?: WidePackageRoleAllow;
}

export interface WidePackageDetectOptions {
  /** Configured business connection ids (exclude lucy-ops). */
  businessConnectionIds?: readonly string[];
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
  if (allow.source_scope !== "catalog_bound") return false;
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
