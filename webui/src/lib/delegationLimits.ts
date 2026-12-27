// Each row grants exactly one source / capability pair or one column's value set.
// Never combine a list of sources with an independent list of capabilities.
export const writeTasks = [
  ["受托变更 · 新建或复制授权角色", "gov_role_apply", "create", "change", "role"],
  ["受托变更 · 修改授权角色", "gov_role_apply", "update", "change", "role"],
  ["受托变更 · 绑定行策略", "gov_row_policy_apply", "bind", "change", "role"],
  ["受托变更 · 解除行策略绑定", "gov_row_policy_apply", "unbind", "change", "role"],
  ["受托变更 · 调整助手角色", "gov_agent_apply", "bind", "change", "agent"],
  ["受托变更 · 停用或启用助手", "gov_agent_apply", "toggle", "change", "agent"],
  ["受托变更 · 收窄个人行限制", "gov_agent_apply", "constraints", "change", "agent"],
  ["受托变更 · 签发凭证", "gov_token_apply", "issue", "change", "agent"],
  ["受托变更 · 延长凭证有效期", "gov_token_apply", "renew", "change", "agent"],
  ["受托变更 · 吊销凭证", "gov_token_apply", "revoke", "change", "agent"]
] as const;

export type LimitRow = { connection: string; source: string; field: string; values: string };
export const blankLimit = (): LimitRow => ({ connection: "", source: "", field: "", values: "" });
export const list = (text: string) => [...new Set(text.split(/[,，]/).map(item => item.trim()).filter(Boolean))];
export type Limits = {
  allowed_sources?: { connection_id: string; source: string; capability: string }[];
  allowed_constraints?: { connection_id: string; source: string; column: string; allowed_values: string[] }[];
  connection_ids?: string[];
};
export function buildLimits(rows: LimitRow[], personal: boolean): Limits | null {
  if (!rows.length) return null;
  const pairs = rows.map(row => ({
    connection_id: row.connection.trim(), source: row.source.trim(), field: row.field.trim(),
    allowed_values: list(row.values)
  }));
  if (pairs.some(r => !r.connection_id || !r.source || !r.field || (personal && !r.allowed_values.length))) return null;
  const keys = pairs.map(r => JSON.stringify([r.connection_id, r.source, r.field]));
  if (new Set(keys).size !== keys.length) return null;
  const connection_ids = [...new Set(pairs.map(r => r.connection_id))];
  return personal
    ? { connection_ids, allowed_constraints: pairs.map(({field, ...pair}) => ({ ...pair, column: field })) }
    : { connection_ids, allowed_sources: pairs.map(({connection_id, source, field}) => ({ connection_id, source, capability: field })) };
}
