import type { Role } from "./types";
import {
  isCatalogExplorerRoleId,
  LUCY_ADMIN_ROLE_ID_LEGACY,
  SYSTEM_CATALOG_EXPLORER_ROLE_ID
} from "./builtinIds";

/**
 * Spec 131 / REQ-0170 — All Enabled Tables access-role id (not site Admin).
 * REQ-0262 Wave P0-A — canonical v3 ID is `system_catalog_explorer`; the
 * legacy `lucy_admin` spelling stays accepted during the compatibility window.
 */
export const LUCY_ADMIN_ROLE_ID = LUCY_ADMIN_ROLE_ID_LEGACY;
export const LUCY_ADMIN_ROLE_ID_CANONICAL = SYSTEM_CATALOG_EXPLORER_ROLE_ID;

/** Outward primary name (REQ-0170 SC-08); machine id remains lucy_admin. */
export const ALL_ENABLED_TABLES_ROLE_LABEL = "全启用表";

/** Agent binding high-privilege warning (Spec 2026-11-01 + REQ-0170 SC-08). */
export const LUCY_ADMIN_WARNING_PRIMARY =
  "全启用表可访问已声明连接下的全部业务已启用表，权限很大；不是站点 Admin。";
export const LUCY_ADMIN_WARNING_SECONDARY =
  "属 MCP 数据面授权角色，与 WebUI 登录／站点角色无关。";

/** Personal constraints context helpers (Spec 2026-11-01). */
export const PERSONAL_CONSTRAINT_DEFAULT_HELP =
  "在已绑定角色的行级策略之上再收窄；未设置则不追加。";
export const PERSONAL_CONSTRAINT_CATALOG_BOUND_HELP =
  "当前绑定含目录全表角色，角色侧无行级策略；个人行限制是此人唯一的行级收窄。未设置则不追加。";
export const PERSONAL_CONSTRAINT_CAVEAT =
  "配置成功只表示编译通过，不表示行级取数已生效。";

/** Formal yaml Role with this id must not be deleted via Admin UI (新旧 ID 同权). */
export function isDeleteProtectedRole(roleId: string | null | undefined): boolean {
  return isCatalogExplorerRoleId(roleId);
}

/** Spec 131 — high-privilege ops data-plane Role (not WebUI login admin). */
export function isLucyAdminDataPlaneRole(
  role: Pick<Role, "id" | "source_scope"> | null | undefined
): boolean {
  if (!role) return false;
  return isCatalogExplorerRoleId(role.id) || role.source_scope === "catalog_bound";
}
