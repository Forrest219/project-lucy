import { recipients, taskCheck, type DutyMigrationTask } from "../../../shared/duty-migration";
import { metricActionNames, metricActions, metricActionTuple } from "../../../shared/metric-actions";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { apiGet, apiPost } from "../../lib/apiClient";
import type { McpToolsResponse } from "../../lib/types";
import { buildToolNameIndex, groupToolsByCapability, type ToolNameIndex } from "../../lib/mcpToolNames";
import { AsyncRegion } from "../AsyncRegion";
import { Button, requestConfirm } from "../ui";

import { blankLimit, buildLimits, list, writeTasks, type Limits } from "../../lib/delegationLimits";
import { DelegationLimits } from "./DelegationLimits";

type Tuple = { capability_id: string; action: string; view: string };
type Scope = Limits & { instance_read?: true; object_keys?: string[];
  role_ids?: string[]; agent_ids?: string[]; allowed_row_policy_templates?: string[] };
type Grant = { grant_id: string; revision: number; subject_account_uid: string; capabilities: Tuple[]; scope: Scope };
type Delegation = { delegation_id: string; revision: number; delegate_agent_id: string; capabilities: Tuple[];
  scope: Scope; status: string; expires_at: string; subject_account_uid?: string };
type Policy = {
  migration_tasks: DutyMigrationTask[];
  agents: { id: string; enabled: boolean; roles:string[]; direct_tools:string[]; direct_connections:string[] }[];
  unavailable_routes: string[];
  unavailable_digest: string;
  activation?: { phase: string; operation_id: string; target_generation: number; digest: string };
  mode: "legacy" | "enforced"; generation: number;
  accounts: { id: string; account_uid: string; enabled: boolean; role:string }[];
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
  ["受托核对 · 凭证状态", "gov_token_read", "read", "metadata", "agent"],
  ["系统运维 · 主动检查连接", "system.runtime", "canary", "change", "runtime"],
  ["系统运维 · 重载执行层（仅所有者）", "system.runtime", "reload", "change", "runtime"],
  ["系统运维 · 查看界面使用统计", "webui.admin.ui-usage.overview", "get", "full", "instance"],
  ["系统运维 · 查看目录导航统计", "webui.admin.ui-usage.catalog-navigation", "get", "full", "instance"],
  ["知识治理 · 查看版本", "wiki.content", "versions", "history", "wiki"],
  ["数据治理 · 查看实例连接清单", "webui.connections", "get", "full", "instance"],
  ["数据治理 · 查看连接表清单", "webui.connections.:connId.tables", "get", "full", "connection"],
  ["数据治理 · 查看表语义", "webui.sources.:conn.:schema.:table", "get", "full", "connection"],
  ["受托变更 · 发布语义批次", "semantic.publish", "consume", "change", "batch"],
  ...writeTasks
] as const;
/**
 * REQ-0378 — display-only direct tool list for the owner's duty panel.
 * Canonical primary names sit beside the original config keys; unmapped keys
 * are tagged and never dropped. Without server projection the raw keys stay.
 */
function formatDirectTools(tools: string[], index: ToolNameIndex): string {
  if (tools.length === 0) return "无";
  if (!index.hasCapabilityMetadata) return tools.join("、");
  const groups = groupToolsByCapability(tools, index);
  return groups.map((group) => {
    const aliasKeys = group.recordedKeys.filter((key) => key !== group.primaryName);
    const details = [
      aliasKeys.length > 0 ? `原键 ${aliasKeys.join("、")}` : null,
      group.configItemCount > 1 ? `${group.configItemCount} 个配置项` : null,
      group.isUnmapped ? "未映射" : null
    ].filter(Boolean);
    if (details.length === 0) return group.primaryName;
    return `${group.primaryName}（${details.join(" · ")}）`;
  }).join("、");
}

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
    scope.allowed_sources?.map(r => [r.connection_id, r.source, r.capability].join(" / ")).join("、"),
    scope.allowed_constraints?.map(r => [r.connection_id, r.source, r.column, r.allowed_values.join("、")].join(" / ")).join("，"),
    scope.allowed_row_policy_templates?.length && "行策略模板 " + scope.allowed_row_policy_templates.join("、")
  ];
  return parts.filter(Boolean).join(" · ");
}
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
  const mcpToolsQuery = useQuery({
    queryKey: ["admin", "mcp-tools"],
    queryFn: () => apiGet<McpToolsResponse>("/api/admin/mcp-tools"),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });
  const toolIndex = useMemo(
    () =>
      buildToolNameIndex(mcpToolsQuery.data?.tools ?? [], mcpToolsQuery.data?.capabilities, {
        mappingVersion: mcpToolsQuery.data?.mappingVersion ?? null,
        supportedToolModes: mcpToolsQuery.data?.supportedToolModes
      }),
    [mcpToolsQuery.data]
  );
  const [choice, setChoice] = useState(0);
  const [uid, setUid] = useState("");
  const [scopeText, setScope] = useState("");
  const [connection, setConnection] = useState("");
  const [roleText, setRoles] = useState("");
  const [agentText, setAgents] = useState("");
  const [rows, setRows] = useState(() => [blankLimit()]);
  const [templates, setTemplates] = useState("");
  const [agent, setAgent] = useState("");
  const [expiry, setExpiry] = useState("");
  const [relationship, setRelationship] = useState("");
  const [reviewed,setReviewed] = useState<string[]>([]);
  const firstActivation = policy.mode === "legacy";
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
  const writing = mcp && view === "change";
  const roleWrite = writing && kind === "role";
  const limits = roleWrite || action === "constraints" ? buildLimits(rows, action === "constraints") : {};
  const needsTemplate = capability_id === "gov_row_policy_apply";
  const scope: Scope = kind === "batch" ? { object_keys: target, connection_ids: list(connection) }
    : kind === "instance" ? { instance_read: true }
    : kind === "runtime" ? { object_keys:["mcp-runtime"], connection_ids:target }
    : kind === "connection" ? { connection_ids:target } : {
    object_keys: target,
    ...(kind === "source" ? { connection_ids: list(connection) } : {}),
    ...(mcp ? {
      ...limits,
      role_ids: kind === "role" ? [...new Set([...target, ...roles])] : roles, agent_ids: kind === "agent" ? target : agents,
      allowed_row_policy_templates: list(templates)
    } : {})
  };
  const capabilities = [{ capability_id, action, view }];
  const scopeReady = kind === "instance" || (target.length > 0 && (kind !== "source" || (list(connection).length === 1 && target.every(key=>{
      const parts = key.split("|");
      return parts.length === 4 && parts.every(Boolean) && parts[0] === connection.trim();
    })))
    && (kind !== "batch" || (target.length === 1 && /^val_[A-Za-z0-9_-]+:[a-f0-9]{64}$/.test(target[0]) &&
        list(connection).length > 0 && !connection.includes("*")))
    && (kind !== "agent" || roles.length > 0) && limits !== null
    && (!needsTemplate || list(templates).length > 0));
  const edit = (next: Grant[]) => {
    setDraft({ generation: draft?.generation ?? policy.generation, grants: next });
    setStopped([]);
    setReviewed([]);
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
      if (plan.path === "duty-policy") { setDraft(null); setStopped([]); setReviewed([]); }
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
  const tasks = policy.migration_tasks.filter(t => !t.prior_grant_id || !grants.some(g=>g.grant_id === t.prior_grant_id));
  const taskRows = tasks.map(t => {
    const prior = policy.duty_grants.find(g=>g.grant_id === t.prior_grant_id);
    const retained = recipients(t,grants);
    const title = prior ? "原职责 · "+describeGrant(prior) : t.title;
    const decision = retained.length ? "保留以下接手范围，其余停止" : "停止此项工作";
    return { ...t,title,decision,retained };
  });
  const confirmed = tasks.every(t=>reviewed.includes(t.task_id)) && uncovered.every(a=>stopped.includes(a.account_uid));
  const save = () => review("duty-policy", {
    expected_generation: draft?.generation ?? policy.generation,
    ...(firstActivation ? { acknowledged_unavailable_digest: policy.unavailable_digest } : {}),
    task_checks:tasks.map(t=>taskCheck(t,grants)),
    mode: "enforced", duty_grants: grants, stopped_account_uids: stopped
  }, [
    policy.mode === "legacy" ? "启用后无法直接关闭。所有账户将停止清单内的操作，未明确授予的普通任务也将不可用。" : "更新当前职责范围",
    ...grants.map(g => (policy.duty_grants.some(old => old.grant_id === g.grant_id) ? "保留 " : "新增 ") + describeGrant(g)),
    ...policy.duty_grants.filter(g => !grants.some(next => next.grant_id === g.grant_id)).map(g => "移除 " + describeGrant(g)),
    ...stopped.map(key => "停止原工作 " + account(key)),
    ...taskRows.map(t=>t.title+" · "+t.decision+(t.retained.length ? " · "+t.retained.map(describeGrant).join("、") : ""))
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
    <p>{awaiting ? "目标版本尚未生效。受影响的工作暂时冻结。" : firstActivation ? "尚未启用职责隔离。分配后请预检，再决定是否启用。" : "职责隔离已启用"} · 当前版本 {policy.generation}</p>
    {firstActivation && <div className="grid gap-2">
      <p>启用后无法直接关闭。所有登录账户（含所有者）都将无法上传或恢复知识文档、新建连接、发布语义资产等。仍需这些操作时，请保留现状。</p>
      <details><summary>查看将停用的全部操作（{policy.unavailable_routes.length}）</summary>
        <ul className="max-h-48 overflow-auto" translate="no">{policy.unavailable_routes.map(route => <li key={route}>{route}</li>)}</ul>
      </details>
      <details><summary>核对现有助手及问数职责（{policy.agents.length}）</summary>
        <p>本次保留原有助手授权。请到角色权限页核对实际范围，站点停工不会吊销凭证。</p>
        {policy.agents.length === 0
          ? <p>当前接入配置尚未登记助手，暂无可核对的助手。</p>
          : policy.agents.map(a=><p key={a.id} className="notranslate" translate="no">{a.id} · {a.enabled ? "启用" : "已停用"} · 角色 {a.roles.join("、") || "无"} · 直接工具 {formatDirectTools(a.direct_tools, toolIndex)} · 直接连接 {a.direct_connections.join("、") || "无"}</p>)}
      </details>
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
          setRows([blankLimit()]); setRelationship(""); setExpiry(""); setAgent("");
        }}>{choices.map(([text], i) => <option key={text} value={i}>{text}</option>)}</select></label>
      </div>
      {kind === "runtime" && <p>填写连接标识，另授同一账户查看运行状态即可在调试台操作。重载会影响整个执行层，仅可交给所有者。</p>}
      {kind === "batch" && <div className="grid gap-2">
        <p>请让建批人在发布工作台核对整批变更，提供交接标识和全部受影响连接。先核对助手的发布权限，再限定本次委托。校验报告不能用于发布。</p>
        <label>批次交接标识<input translate="no" className="pl-input" value={scopeText} onChange={e => setScope(e.target.value)} /></label>
        <label>完整影响连接（逗号分隔）<input translate="no" className="pl-input" value={connection} onChange={e => setConnection(e.target.value)} /></label>
        {scopeText && !scopeReady && <p role="status">请核对批次交接标识和完整连接清单。</p>}
      </div>}
      {kind !== "instance" && kind !== "batch" && <label>目标范围（逗号分隔）
        <input className="pl-input" translate="no" value={scopeText} onChange={e => setScope(e.target.value)}
          placeholder={kind === "runtime" || kind === "connection" ? "连接标识" : kind === "wiki" ? "wiki/finance/" : kind === "metric" ? "sales/ 或 sales/revenue" : kind === "source" ? "sqlite-demo|main|orders|orders" : kind === "agent" ? "目标助手标识" : "目标授权角色标识"} />
      </label>}
      {kind === "source" && <p>从实际来源选择规范来源键，按 <span className="notranslate" translate="no">连接|Schema|来源名称|物理表</span> 填写。每次只选一个连接，键的第一项须与下方连接一致。同一条授权同时限定连接和来源，列出与查看需分别授予。</p>}
      {kind === "source" && <label>来源连接<input className="pl-input" value={connection} onChange={e => setConnection(e.target.value)} /></label>}
      {mcp && <div className="grid gap-2">
        {writing && <p>先到<Link className="underline" to="/admin/roles">角色权限</Link>核对受托助手已获的工具和动作。此处仅限定可代办的范围，不能授予助手管理自身的权限。</p>}
        {action === "issue" && <p>签发前须核实接收人和私有通道。普通会话不交付凭证明文。</p>}
        {kind === "agent" ? <label>{writing ? "全部现有及候选授权角色标识" : "允许核对的完整授权角色集合"}<input translate="no" className="pl-input" value={roleText} onChange={e => setRoles(e.target.value)} /></label>
          : <label>{writing ? "全部受影响的助手标识" : "允许查看影响的助手标识"}<input translate="no" className="pl-input" value={agentText} onChange={e => setAgents(e.target.value)} /></label>}
        {roleWrite && <label>其他关联授权角色标识（含复制来源及受影响助手的其他角色）<input translate="no" className="pl-input" value={roleText} onChange={e => setRoles(e.target.value)} /></label>}
        {(needsTemplate || capability_id === "gov_row_policy_read" || roleWrite) && <label>{writing ? "允许使用的行策略模板" : "可查看的行策略模板"}<input translate="no" className="pl-input" value={templates} onChange={e => setTemplates(e.target.value)} /></label>}
        {(roleWrite || action === "constraints") && <DelegationLimits personal={action === "constraints"} rows={rows} onChange={setRows} />}
        {limits === null && <p role="status">请填写每行的全部字段，同一组合只填一次。</p>}
        {needsTemplate && !list(templates).length && <p>请指定行策略模板。</p>}
        <p>如助手绑定了登录账户，先将对应任务加入账户职责并保存。无绑定时可直接展开下方的委托助手。</p>
      </div>}
      <div><Button disabled={!current || !scopeReady || (action === "reload" && current.role !== "owner")} onClick={() => edit([...grants, {
        grant_id: crypto.randomUUID(), revision: 1, subject_account_uid: uid, scope, capabilities
      }])}>加入职责草稿</Button></div>
      {firstActivation && !draft && grants.length===0 && <div><Button onClick={()=>edit([])}>准备空职责方案</Button> 仅保留原所有者治理入口，普通工作须逐项确认停止。</div>}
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
      {draft && taskRows.length>0 && <section className="grid gap-2" aria-label="逐项交接">
        <h3 className="font-medium">核对接手人和停工范围 · {taskRows.filter(t=>reviewed.includes(t.task_id)).length}/{taskRows.length}</h3>
        <p>只保留下列已分配的动作和对象。仍需其他工作时请先补授，无法补授请放弃草稿。修改草稿后需重新核对。</p>
        {taskRows.map(t=><div key={t.task_id} className="border-t border-line pt-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={reviewed.includes(t.task_id)}
              onChange={e=>setReviewed(e.target.checked ? [...reviewed,t.task_id] : reviewed.filter(id=>id!==t.task_id))} />
            <span className="break-all" translate="no">{t.title} · {t.decision}</span>
          </label>
          {t.retained.map(g=><p key={g.grant_id} translate="no" className="ml-5 break-all">{describeGrant(g)}</p>)}
          {!!t.routes.length && <details className="ml-5"><summary>涉及的接口（{t.routes.length}）</summary>
            <ul translate="no">{t.routes.map(r=><li key={r}>{r}</li>)}</ul></details>}
        </div>)}
      </section>}
      <div className="flex gap-2">
        <Button variant="primary" disabled={!draft || !confirmed} onClick={() => void save()}>预检职责变更</Button>
        <Button disabled={!draft} onClick={() => { setDraft(null); setStopped([]); setReviewed([]); setMessage(""); void reload(); }}>放弃草稿</Button>
      </div>
      <details>
        <summary className="cursor-pointer font-medium">委托助手 · 按任务和范围授权</summary>
        <p>先选择上方的受托核对或受托变更任务。到<Link className="underline" to="/admin/agents">助手管理</Link>核对实际身份和已授工具。同一绑定可分别授予多项任务。更换绑定前须撤销全部原委托。</p>
        {(mcp || kind === "batch") && <div className="grid gap-2">
          <p translate="no" className="break-all">{title} · {scopeReady ? describeScope(scope) : "请先补全任务范围"}</p>
          {writing && kind === "agent" && target.includes(agent.trim()) && <p role="alert">受托助手不能变更自身，请另选助手。</p>}
          <label>受托助手标识<input translate="no" className="pl-input" list="enabled-delegates" value={agent} onChange={e => { setAgent(e.target.value); setRelationship(""); }} />
            <datalist id="enabled-delegates">
              {policy.agents.filter(a => a.enabled && !(writing && kind === "agent" && target.includes(a.id)))
                .map(a => <option key={a.id} value={a.id} translate="no" />)}
            </datalist></label>
          <label>核验受托关系<select className="pl-input" value={relationship} onChange={e => setRelationship(e.target.value)}>
            <option value="">尚未核验</option>
            <option value="bound">已核验绑定到上方所选登录账户</option>
            <option value="unbound">已核验该助手无绑定登录账户</option>
          </select></label>
          <label>有效期至（本地时间）<input type="datetime-local" className="pl-input" value={expiry} onChange={e => setExpiry(e.target.value)} /></label>
          <div><Button disabled={!agent.trim() || (writing && kind === "agent" && target.includes(agent.trim())) || !relationship || (relationship === "bound" && !current) || !scopeReady || !expiry || !!draft}
            onClick={() => void review("mcp-delegations/create", {
              expected_policy_generation: policy.generation, delegate_agent_id: agent.trim(), relationship,
              ...(relationship === "bound" ? { subject_account_uid: uid } : {}), capabilities, scope, expires_at: new Date(expiry).toISOString()
            }, [agent.trim(), relationship === "bound" ? account(uid) : "已核验无绑定", title, describeScope(scope), "到期 " + expiry])}>预演委托</Button></div>
        </div>}
        {policy.mcp_delegations.filter(d => d.status === "active").map(d => <div key={d.delegation_id} className="flex flex-wrap items-center justify-between gap-2">
          <span translate="no" className="break-all">{d.delegate_agent_id} · {d.subject_account_uid ? account(d.subject_account_uid) : "无绑定"} · {d.capabilities.map(describe).join("、")} · {describeScope(d.scope)} · {d.expires_at}</span>
          <Button variant="danger-ghost" disabled={!!draft} onClick={() => void review("mcp-delegations/revoke", {
            expected_policy_generation: policy.generation, delegation_id: d.delegation_id, expected_revision: d.revision
          }, [d.delegate_agent_id, d.capabilities.map(describe).join("、"), describeScope(d.scope), "撤销后不能继续代办此项工作。"])}>撤销委托</Button>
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
