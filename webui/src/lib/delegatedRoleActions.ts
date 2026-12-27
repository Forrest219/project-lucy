import { writeTasks } from "./delegationLimits";
import type { RoleOpsGrant } from "./types";

export const assistantTasks = [
  ["受托核对 · 授权角色", "gov_role_read", "read"],
  ["受托核对 · 行策略", "gov_row_policy_read", "read"],
  ["受托核对 · 助手身份", "gov_agent_read", "read"],
  ["受托核对 · 凭证状态", "gov_token_read", "read"],
  ...writeTasks
].map(([label, tool, action]) => ({ label, tool, action, id: tool + "/" + action }));

// Only replace exact governance rows. Never collapse a connection-limited or
// combined grant into an unscoped one, including when changing another task.
export function editableActions(grant: RoleOpsGrant): string[] | null {
  if (grant.tools.length !== 1 || grant.asset_kinds.length !== 1 || grant.asset_kinds[0] !== "governance" ||
      Object.keys(grant).some(k => !["tools","actions","asset_kinds"].includes(k))) return null;
  const codes = (grant.actions ?? ["read"]).map(a => grant.tools[0] + "/" + a);
  return codes.length && codes.every(id => assistantTasks.some(t => t.id === id)) ? codes : null;
}

export function applyRoleActions(original: RoleOpsGrant[], selected: string[]) {
  const keep = original.filter(g => !editableActions(g));
  const added = assistantTasks.filter(t => selected.includes(t.id)).map(t => ({
    tools: [t.tool], asset_kinds: ["governance"], actions: [t.action]
  }));
  if (added.length !== selected.length) throw new Error("请重新核对助手任务");
  return [...keep, ...added];
}

// The editor owns only single-tool, exact-connection publication grants.
export function publicationScope(grant: RoleOpsGrant): string[] | null {
  if (grant.tools.length !== 1 || !["gov_semantic_publish", "lucy_ops_semantic_publish"].includes(grant.tools[0]) ||
      grant.asset_kinds.length !== 2 || !grant.asset_kinds.includes("publish") || !grant.asset_kinds.includes("semantic") ||
      Object.keys(grant).some(k => !["tools", "asset_kinds", "connections"].includes(k)) ||
      !grant.connections?.length || grant.connections.some(id => !id.trim() || id.includes("*"))) return null;
  return grant.connections;
}

export function withPublicationScope(original: RoleOpsGrant[], connections: string[]): RoleOpsGrant[] {
  if (connections.some(id => !id.trim() || id.includes("*"))) throw new Error("请选择明确的发布连接");
  const keep = original.filter(g => !publicationScope(g));
  return connections.length ? [...keep, {tools:["gov_semantic_publish"], asset_kinds:["semantic","publish"],
    connections:[...new Set(connections)].sort()}] : keep;
}
