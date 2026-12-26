import { metricActionNames, metricActions, metricActionTuple } from "../../../shared/metric-actions";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { apiGet, apiPost } from "../../lib/apiClient";
import { AsyncRegion } from "../AsyncRegion";
import { Button, requestConfirm } from "../ui";

type Tuple = { capability_id: string; action: string; view: string };
type Scope = { instance_read?: true; connection_ids?: string[]; object_keys?: string[];
  role_ids?: string[]; agent_ids?: string[]; allowed_row_policy_templates?: string[] };
type Grant = { grant_id: string; revision: number; subject_account_uid: string; capabilities: Tuple[]; scope: Scope };
type Delegation = { delegation_id: string; revision: number; delegate_agent_id: string; capabilities: Tuple[];
  scope: Scope; status: string; expires_at: string; subject_account_uid?: string };
type Policy = {
  unavailable_routes: string[];
  unavailable_digest: string;
  activation?: { phase: string; operation_id: string; target_generation: number; digest: string };
  mode: "legacy" | "enforced"; generation: number;
  accounts: { id: string; account_uid: string; enabled: boolean }[];
  duty_grants: Grant[]; mcp_delegations: Delegation[];
};
type Draft = { path: string; body: Record<string, unknown>; summary: string[]; key: string };
type Preview = { plan_id: string; confirm_digest: string; uncovered_account_uids?: string[] };
type Result = { operation_id: string; runtimeAck?: boolean; phase?: string; generation: number };

const root = "/api/admin/admins/";
const choices = [
  ["系统运维 · 查看运行状态", "system.runtime", "status", "summary", "instance"],
  ["系统运维 · 查看诊断摘要", "system.diagnostics", "read", "summary", "instance"],
  ["知识治理 · 查看文档", "wiki.content", "read", "document", "wiki"],
  ["知识治理 · 更新正文", "wiki.content", "update", "change", "wiki"],
  ["指标治理 · 浏览字典", "metric.read", "list", "dictionary", "metric"],
  ["指标治理 · 查看详情", "metric.read", "get", "dictionary", "metric"],
  ["指标治理 · 查看健康", "metric.read", "health", "summary", "metric"],
  ...metricActionNames.map(key => {
    const tuple = metricActionTuple(key);
    return ["指标治理 · " + metricActions[key], tuple.capability_id, tuple.action, tuple.view, "metric"] as const;
  }),
  ["指标治理 · 列出候选来源", "source.metadata", "list", "metric_binding", "source"],
  ["指标治理 · 查看绑定来源", "source.metadata", "read", "metric_binding", "source"],
  ["受托核对 · 授权角色", "gov_role_read", "read", "metadata", "role"],
  ["受托核对 · 行策略", "gov_row_policy_read", "read", "metadata", "role"],
  ["受托核对 · 助手身份", "gov_agent_read", "read", "metadata", "agent"],
  ["受托核对 · 凭证状态", "gov_token_read", "read", "metadata", "agent"]
] as const;
function describe(t: Tuple) {
  return choices.find(([, c, a, v]) => c === t.capability_id && a === t.action && v === t.view)?.[0]
    ?? [t.capability_id, t.action, t.view].join(" / ");
}
function describeScope(scope: Scope) {
  const parts = [
    scope.instance_read && "本实例",
    scope.object_keys?.length && "对象 " + scope.object_keys.join("、"),
    scope.connection_ids?.length && "连接 " + scope.connection_ids.join("、"),
    scope.agent_ids?.length && "助手 " + scope.agent_ids.join("、"),
    scope.role_ids?.length && "授权角色 " + scope.role_ids.join("、"),
    scope.allowed_row_policy_templates?.length && "行策略模板 " + scope.allowed_row_policy_templates.join("、")
  ];
  return parts.filter(Boolean).join(" · ");
}
const list = (text: string) => [...new Set(text.split(/[,，]/).map(item => item.trim()).filter(Boolean))];

export function DutyPanel({ actor }: { actor: string }) {
  const query = useQuery({
    queryKey: ["duty-policy", actor],
    queryFn: () => apiGet<Policy>(root + "duty-policy"), retry: false, refetchOnWindowFocus: false
  });
  const policy = query.data;
  return <section className="pl-card grid gap-3 p-4 text-sm" aria-label="职责与委托">
    <h2 className="font-semibold">职责与委托</h2>
    <p className="text-fg-muted">先分配登录账户的工作范围，再按需委托助手。业务问数另在<Link className="underline" to="/admin/roles">角色权限</Link>中配置。</p>
    <AsyncRegion label="职责范围" status={query.status} error={query.error} onRetry={() => void query.refetch()} minHeight={64}>
      {policy?.accounts && <Editor actor={actor} policy={policy} reload={() => query.refetch()} />}
    </AsyncRegion>
  </section>;
}

function Editor({ actor, policy, reload }: { actor: string; policy: Policy; reload: () => Promise<unknown> }) {
  const [choice, setChoice] = useState(0);
  const [uid, setUid] = useState("");
  const [scopeText, setScope] = useState("");
  const [connection, setConnection] = useState("");
  const [roleText, setRoles] = useState("");
  const [agentText, setAgents] = useState("");
  const [templates, setTemplates] = useState("");
  const [agent, setAgent] = useState("");
  const [expiry, setExpiry] = useState("");
  const [relationship, setRelationship] = useState("");
  const [acknowledged, acknowledge] = useState("");
  const firstActivation = policy.mode === "legacy" && policy.unavailable_routes.length > 0;
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState<(Draft & Preview) | null>(null);
  const [filter, setFilter] = useState("");
  const [stopped, setStopped] = useState<string[]>([]);
  const [draft, setDraft] = useState<{ generation: number; grants: Grant[] } | null>(null);
  const grants = draft?.grants ?? policy.duty_grants;
  const names = new Map(policy.accounts.map(a => [a.account_uid, a.id]));
  const account = (key: string) => names.get(key) ?? "已失效账户";
  const current = policy.accounts.find(a => a.account_uid === uid && a.enabled);
  const visible = grants.filter(g => account(g.subject_account_uid).includes(filter.trim()));
  const uncovered = policy.accounts.filter(a => a.enabled && !grants.some(g => g.subject_account_uid === a.account_uid));
  const [title, capability_id, action, view, kind] = choices[choice];
  const target = list(scopeText);
  const roles = list(roleText);
  const agents = list(agentText);
  const mcp = kind === "role" || kind === "agent";
  const scope: Scope = kind === "instance" ? { instance_read: true } : {
    object_keys: target,
    ...(kind === "source" ? { connection_ids: list(connection) } : {}),
    ...(mcp ? {
      role_ids: kind === "role" ? target : roles, agent_ids: kind === "agent" ? target : agents,
      allowed_row_policy_templates: list(templates)
    } : {})
  };
  const capabilities = [{ capability_id, action, view }];
  const scopeReady = kind === "instance" || (target.length > 0 && (kind !== "source" || list(connection).length > 0)
    && (kind !== "agent" || roles.length > 0));
  const edit = (next: Grant[]) => {
    setDraft({ generation: draft?.generation ?? policy.generation, grants: next });
    setStopped([]);
    setMessage("草稿尚未保存。请核对所有账户的接手范围。");
  };
  const commit = async (plan: Draft & Preview) => {
    setPending(true);
    try {
      const result = await apiPost<Result>(root + plan.path + "/commit", {
        ...plan.body, plan_id: plan.plan_id, confirm_digest: plan.confirm_digest, idempotency_key: plan.key
      });
      setRetry(null);
      setMessage((result.runtimeAck === true || result.phase === "active" ? "已生效" :
        result.phase === "aborted" ? "已中止" : result.phase === "superseded" ? "已有后续变更" : "已保存，等待生效") +
        " · 操作号 " + result.operation_id + "。请用实际执行账户核对原任务。");
      if (plan.path === "duty-policy") { setDraft(null); setStopped([]); }
      await reload();
    } catch (e) {
      setRetry(plan);
      setMessage((e instanceof Error ? e.message : "提交结果未知") + "。请先核对原操作，勿重复创建。");
    } finally { setPending(false); }
  };
  const review = async (path: string, body: Draft["body"], summary: string[]) => {
    setPending(true);
    setMessage("");
    try {
      const preview = await apiPost<Preview>(root + path + "/preview", body);
      if (!preview.plan_id || !preview.confirm_digest) throw new Error("预演未返回完整确认信息");
      const missing = (preview.uncovered_account_uids ?? []).filter(key => !stopped.includes(key));
      if (missing.length) throw new Error("请先为以下账户补齐职责或确认停止原工作：" + missing.map(account).join("、"));
      const confirmed = await requestConfirm({
        title: path.endsWith("revoke") ? "确认撤销委托" : "确认职责范围",
        description: "操作人 " + actor + "。请核对职责与问数权限的区别。撤回委托不会注销独立业务凭证。",
        impactItems: summary, confirmLabel: "确认提交", tone: "danger"
      });
      if (confirmed) await commit({ ...preview, path, body, summary, key: crypto.randomUUID() });
    } catch (e) { setMessage((e instanceof Error ? e.message : "预演失败") + "。草稿已保留，请核对范围后重试。"); }
    finally { setPending(false); }
  };
  const describeGrant = (g: Grant) => [account(g.subject_account_uid), g.capabilities.map(describe).join("、"), describeScope(g.scope)].join(" · ");
  const save = () => review("duty-policy", {
    expected_generation: draft?.generation ?? policy.generation,
    ...(firstActivation ? { acknowledged_unavailable_digest: acknowledged } : {}),
    mode: "enforced", duty_grants: grants, stopped_account_uids: stopped
  }, [
    policy.mode === "legacy" ? "启用后无法直接关闭。所有账户将停止清单内的操作，未明确授予的普通任务也将不可用。" : "更新当前职责范围",
    ...grants.map(g => (policy.duty_grants.some(old => old.grant_id === g.grant_id) ? "保留 " : "新增 ") + describeGrant(g)),
    ...policy.duty_grants.filter(g => !grants.some(next => next.grant_id === g.grant_id)).map(g => "移除 " + describeGrant(g)),
    ...stopped.map(key => "停止原工作 " + account(key))
  ]);
  const activation = policy.activation;
  const awaiting = activation?.phase === "pending_runtime";
  const settle = async (decision: "abort" | "resume") => {
    if (!activation || !awaiting) return;
    const { operation_id, target_generation, digest } = activation;
    if (decision === "abort" && !(await requestConfirm({
      title: "中止等待生效的操作", description: "请先核对操作号和接手人，确认要中止这一版职责变更。",
      impactItems: [operation_id, "中止后必须重新核对实际生效的权限。"], confirmLabel: "确认中止", tone: "danger"
    }))) return;
    setPending(true);
    try {
      const result = await apiPost<Result>(root + "duty-policy/" + decision, { operation_id, target_generation, digest });
      setMessage(result.phase === "active" ? "已生效，请核对实际权限。" : "已中止，请核对当前范围。");
      await reload();
    } catch { setMessage("尚未确认结果，请刷新查看原操作。"); }
    finally { setPending(false); }
  };
  const enabled = policy.accounts.filter(a => a.enabled);
  return <>
    <p>{policy.mode === "legacy" ? "尚未启用职责隔离。分配后请预检，再决定是否启用。" : "职责隔离已启用"} · 当前版本 {policy.generation}</p>
    {firstActivation && <div className="grid gap-2">
      <p>启用后无法直接关闭。所有登录账户（含所有者）都将无法上传或恢复知识文档、新建连接、发布语义资产等。仍需这些操作时，请保留现状。</p>
      <details><summary>查看将停用的全部操作（{policy.unavailable_routes.length}）</summary>
        <ul className="max-h-48 overflow-auto" translate="no">{policy.unavailable_routes.map(route => <li key={route}>{route}</li>)}</ul>
      </details>
      <label><input type="checkbox" checked={acknowledged === policy.unavailable_digest}
        onChange={e => acknowledge(e.target.checked ? policy.unavailable_digest : "")} /> 已核对停用清单，确认所有账户均可停止这些操作</label>
    </div>}
    {awaiting && <div role="status">
      已保存，等待生效。操作号 <span translate="no">{activation.operation_id}</span>
      <Button disabled={pending} onClick={() => void settle("resume")}>复核并继续</Button>
      <Button disabled={pending} variant="danger-ghost" onClick={() => void settle("abort")}>中止本次变更</Button>
    </div>}
    <fieldset disabled={pending || !!retry || awaiting} className="grid gap-3">
      <div className="flex flex-wrap gap-3">
        <label>登录账户 <select className="pl-input" value={uid} onChange={e => { setUid(e.target.value); setRelationship(""); }}>
          <option value="">选择启用中的账户</option>
          {enabled.map(a => <option key={a.account_uid} value={a.account_uid} translate="no">{a.id}</option>)}
        </select></label>
        <label>工作任务 <select className="pl-input" value={choice} onChange={e => {
          setChoice(Number(e.target.value)); setScope(""); setConnection(""); setRoles(""); setAgents(""); setTemplates("");
        }}>{choices.map(([text], i) => <option key={text} value={i}>{text}</option>)}</select></label>
      </div>
      {kind !== "instance" && <label>目标范围（逗号分隔）
        <input className="pl-input" value={scopeText} onChange={e => setScope(e.target.value)}
          placeholder={kind === "wiki" ? "wiki/finance/" : kind === "metric" ? "sales/ 或 sales/revenue" : kind === "source" ? "sales.orders" : kind === "agent" ? "目标助手标识" : "目标授权角色标识"} />
      </label>}
      {kind === "source" && <label>来源连接<input className="pl-input" value={connection} onChange={e => setConnection(e.target.value)} /></label>}
      {mcp && <div className="grid gap-2">
        {kind === "agent" ? <label>允许核对的完整授权角色集合<input className="pl-input" value={roleText} onChange={e => setRoles(e.target.value)} /></label>
          : <label>允许查看影响的助手标识<input className="pl-input" value={agentText} onChange={e => setAgents(e.target.value)} /></label>}
        {capability_id === "gov_row_policy_read" && <label>可查看的行策略模板<input className="pl-input" value={templates} onChange={e => setTemplates(e.target.value)} /></label>}
      </div>}
      <div><Button disabled={!current || !scopeReady} onClick={() => edit([...grants, {
        grant_id: crypto.randomUUID(), revision: 1, subject_account_uid: uid, scope, capabilities
      }])}>加入职责草稿</Button></div>
      {grants.length > 0 && <label>筛选账户 <input className="pl-input" value={filter} onChange={e => setFilter(e.target.value)} /></label>}
      {grants.length === 0 ? <p>尚无明确职责，请选择账户与任务。</p> : !visible.length
        ? <p>没有匹配的账户。<Button variant="ghost" onClick={() => setFilter("")}>清空筛选</Button></p>
        : visible.map(g => <div key={g.grant_id} className="flex flex-wrap items-center justify-between gap-2">
          <span translate="no" className="break-all">{describeGrant(g)}</span>
          <Button variant="danger-ghost" size="sm" onClick={() => edit(grants.filter(item => item !== g))}>移除职责</Button>
        </div>)}
      {uncovered.map(a => <label key={a.account_uid}>
        <input type="checkbox" checked={stopped.includes(a.account_uid)} onChange={e => setStopped(e.target.checked ? [...stopped, a.account_uid] : stopped.filter(x => x !== a.account_uid))} />
        确认停止 <span translate="no">{a.id}</span> 未获授的原工作，保留所有者治理入口
      </label>)}
      <div className="flex gap-2">
        <Button variant="primary" disabled={!draft || (firstActivation && acknowledged !== policy.unavailable_digest)} onClick={() => void save()}>预检职责变更</Button>
        <Button disabled={!draft} onClick={() => { setDraft(null); setStopped([]); setMessage(""); void reload(); }}>放弃草稿</Button>
      </div>
      <details>
        <summary className="cursor-pointer font-medium">委托助手 · 仅核对获授对象</summary>
        <p>先选择上方的受托核对任务。到<Link className="underline" to="/admin/agents">助手管理</Link>核对实际身份和已授工具。同一绑定可分别授予多项任务。更换绑定前须撤销全部原委托。</p>
        {mcp && <div className="grid gap-2">
          <label>受托助手标识<input className="pl-input" value={agent} onChange={e => { setAgent(e.target.value); setRelationship(""); }} /></label>
          <label>核验受托关系<select className="pl-input" value={relationship} onChange={e => setRelationship(e.target.value)}>
            <option value="">尚未核验</option>
            <option value="bound">已核验绑定到上方所选登录账户</option>
            <option value="unbound">已核验该助手无绑定登录账户</option>
          </select></label>
          <label>有效期至（本地时间）<input type="datetime-local" className="pl-input" value={expiry} onChange={e => setExpiry(e.target.value)} /></label>
          <div><Button disabled={!agent.trim() || !relationship || (relationship === "bound" && !current) || !scopeReady || !expiry || !!draft}
            onClick={() => void review("mcp-delegations/create", {
              expected_policy_generation: policy.generation, delegate_agent_id: agent.trim(), relationship,
              ...(relationship === "bound" ? { subject_account_uid: uid } : {}), capabilities, scope, expires_at: new Date(expiry).toISOString()
            }, [agent.trim(), relationship === "bound" ? account(uid) : "已核验无绑定", title, describeScope(scope), "到期 " + expiry])}>预演委托</Button></div>
        </div>}
        {policy.mcp_delegations.filter(d => d.status === "active").map(d => <div key={d.delegation_id} className="flex flex-wrap items-center justify-between gap-2">
          <span translate="no" className="break-all">{d.delegate_agent_id} · {d.subject_account_uid ? account(d.subject_account_uid) : "无绑定"} · {d.capabilities.map(describe).join("、")} · {describeScope(d.scope)} · {d.expires_at}</span>
          <Button variant="danger-ghost" disabled={!!draft} onClick={() => void review("mcp-delegations/revoke", {
            expected_policy_generation: policy.generation, delegation_id: d.delegation_id, expected_revision: d.revision
          }, [d.delegate_agent_id, describeScope(d.scope), "撤销后不能继续代办此项工作。"])}>撤销委托</Button>
        </div>)}
      </details>
    </fieldset>
    {message && <p role="status" className="break-all">{message}</p>}
    {retry && <div className="flex gap-2">
      <Button loading={pending} onClick={() => void commit(retry)}>按原操作重试</Button>
      <Button disabled={pending} onClick={() => { setRetry(null); void reload(); }}>刷新并重新预演</Button>
    </div>}
  </>;
}
