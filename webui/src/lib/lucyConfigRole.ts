import type { RoleDetail, RoleOpsGrant } from "./types";
import {
  isTemplateConfigOperatorRoleId,
  LUCY_CONFIG_ROLE_ID_LEGACY,
  TEMPLATE_CONFIG_OPERATOR_ROLE_ID
} from "./builtinIds";

/** REQ-0161 §5.3 — 配置运维（控制面授权）正式 Role / 参考模板的 ID（新旧 ID 同权）。 */
export const LUCY_CONFIG_ROLE_ID = LUCY_CONFIG_ROLE_ID_LEGACY;
export const LUCY_CONFIG_ROLE_ID_CANONICAL = TEMPLATE_CONFIG_OPERATOR_ROLE_ID;

/**
 * 配置运维复制合同的固定授权面（前端镜像）。
 *
 * 唯一事实源在服务端：`role-templates` 的 lucy_config 参考模板 × 控制面工具
 * 登记表 `CONTROL_PLANE_TOOLS`（工具须登记为连接域写类，资产种类与该工具的
 * 托管种类逐一相等）。这里只用于只读呈现与复制载荷构造；服务端预览与提交都
 * 按同一份合同重新判定，是最终口径。
 */
export const LUCY_CONFIG_FIXED_GRANTS: ReadonlyArray<RoleOpsGrant> = [
  { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"] },
  { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"] }
];

export function isLucyConfigRoleId(roleId: string | null | undefined): boolean {
  return isTemplateConfigOperatorRoleId(roleId);
}

/**
 * 复制合同要求的可见限制口径：当前登录身份是否可发起控制面写复制。
 * open 模式（`LUCY_WEBUI_AUTH=off`）实例只有唯一管理者，视为所有者；
 * required 模式必须 `role === "owner"`。服务端仍是最终口径（403 OWNER_REQUIRED）。
 */
export function canCopyControlPlaneRole(
  status: { mode?: string; me?: { role?: string } | null } | null | undefined
): boolean {
  if (!status) return true;
  if (status.mode === "open") return true;
  return status.me?.role === "owner";
}

function fixedGrantKey(grant: Pick<RoleOpsGrant, "tools" | "asset_kinds">): string {
  return `${[...grant.tools].sort().join(",")} ${[...grant.asset_kinds].sort().join(",")}`;
}

/**
 * 复制源详情 → 固定授权面 grant（不含连接）。
 *
 * 复制源（正式 Role 或参考模板）必须严格等于 `LUCY_CONFIG_FIXED_GRANTS`：同 ID
 * 正式源携带域外注册工具、同一工具上多出资产种类、`instance_scope`（read_only
 * 实例范围）或 grant 畸形时，都不能被规范化成写授权——返回 null，调用侧进入
 * 本合同的专用恢复显示（先修复正式 Role 或改用参考模板），不落回通用复制。
 * 源 grant 自有的授权连接（已落盘正式 Role 的现状值）不参与判定，复制时授权
 * 连接一律由发起者重选。
 */
export function configCopyFixedGrants(detail: Pick<RoleDetail, "role"> | null | undefined): RoleOpsGrant[] | null {
  const ops = detail?.role.allow.ops;
  if (!Array.isArray(ops) || ops.length !== LUCY_CONFIG_FIXED_GRANTS.length) return null;
  const seen = new Set<string>();
  for (const grant of ops) {
    if (!grant || typeof grant !== "object"
      || !Array.isArray(grant.tools) || grant.tools.length === 0
      || !Array.isArray(grant.asset_kinds) || grant.asset_kinds.length === 0
      || grant.tools.some((tool) => typeof tool !== "string" || !tool)
      || grant.asset_kinds.some((kind) => typeof kind !== "string" || !kind)
      || grant.instance_scope !== undefined) {
      return null;
    }
    const key = fixedGrantKey(grant);
    if (seen.has(key)) return null;
    seen.add(key);
  }
  const expected = LUCY_CONFIG_FIXED_GRANTS.map(fixedGrantKey).sort();
  const actual = [...seen].sort();
  if (expected.some((key, index) => key !== actual[index])) return null;
  // 展示与载荷一律取固定授权面本身，不回回源字段——避免任何「来源长什么就复制什么」的归一化。
  return LUCY_CONFIG_FIXED_GRANTS.map((grant) => ({ tools: [...grant.tools], asset_kinds: [...grant.asset_kinds] }));
}

/**
 * 构造配置运维复制的写载荷：固定 grant ＋ 所有者选择的精确授权连接。
 * 线上形状对齐现有 copy API 的普通 Role 形状（`permission_model_version: 2`）；
 * 不携带数据面 `tools` / `connections`。
 */
export function buildConfigCopyRolePayload(
  description: string,
  grants: RoleOpsGrant[],
  connections: string[]
): { description?: string; permission_model_version: 2; allow: { ops: RoleOpsGrant[] } } {
  return {
    description: description.trim() || undefined,
    permission_model_version: 2,
    allow: {
      ops: grants.map((grant) => ({
        tools: [...grant.tools],
        asset_kinds: [...grant.asset_kinds],
        connections: [...connections]
      }))
    }
  };
}
