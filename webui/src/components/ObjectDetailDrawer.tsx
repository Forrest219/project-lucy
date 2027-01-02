import { useMemo, useRef, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { agentRoleIds } from "./AgentRoleField";
import { PolicyDegradeRepairText } from "./PolicyDegradeBanner";
import { apiGet } from "../lib/apiClient";
import { useAuthOptional } from "../lib/auth";
import {
  agentListIdentity,
  AGENT_LIST_SOURCE_STATE_KEY,
  captureAgentListSourceFromActive,
  isUnmodifiedPrimaryClick
} from "../lib/agentListSourceSnapshot";
import { DecisionReasonCell } from "./DecisionReasonCell";
import {
  buildObjectDetailSearch,
  clearObjectDetailSearch,
  objectDetailTitle,
  parseObjectDetailSearch
} from "../lib/objectDetail";
import type {
  Agent,
  AuditLogEntry,
  AuditResponse,
  EvalRun,
  EvalRunWithResults,
  McpToolsResponse,
  RoleDetail as RoleDetailType,
  SourceSummary,
  SourcesResponse
} from "../lib/types";
import { adminAgentDrawerQueryOptions, formatListLoadError } from "../lib/displayQueryOptions";
import {
  buildToolNameIndex,
  formatToolDisplayProjection,
  formatToolNameLabel,
  groupToolsByCapability,
  type ToolNameIndex
} from "../lib/mcpToolNames";

/** REQ-0378 — read-only projection shared by the drawer bodies. */
function useMcpToolNameIndex(): ToolNameIndex {
  const query = useQuery({
    queryKey: ["admin", "mcp-tools"],
    queryFn: () => apiGet<McpToolsResponse>("/api/admin/mcp-tools"),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });
  return useMemo(
    () =>
      buildToolNameIndex(query.data?.tools ?? [], query.data?.capabilities, {
        mappingVersion: query.data?.mappingVersion ?? null,
        supportedToolModes: query.data?.supportedToolModes
      }),
    [query.data]
  );
}

function formatRoleToolsForDrawer(tools: readonly string[], index: ToolNameIndex): string {
  if (!index.hasCapabilityMetadata) return `${tools.length} 个 (${tools.join(", ")})`;
  const groups = groupToolsByCapability(tools, index);
  const labels = groups.map((group) => {
    const aliasKeys = group.recordedKeys.filter((key) => key !== group.primaryName);
    const annotation = [
      aliasKeys.length > 0 ? `原键 ${aliasKeys.join("、")}` : null,
      group.configItemCount > 1 ? `${group.configItemCount} 项` : null,
      group.isUnmapped ? "未映射" : null
    ].filter(Boolean).join(" · ");
    return annotation ? `${group.primaryName}（${annotation}）` : group.primaryName;
  });
  return `${groups.length} 个主项 / ${tools.length} 个配置项 (${labels.join(", ")})`;
}

function formatAuditToolForDrawer(entry: AuditLogEntry, index: ToolNameIndex): string {
  if (entry.toolDisplay) return formatToolDisplayProjection(entry.toolDisplay);
  if (!entry.tool) return "";
  return formatToolNameLabel(entry.tool, index);
}

type AgentsResponse = { agents: Agent[]; version?: string };

const TABLE_NOT_FOUND_TITLE = "未找到该表";
const AGENT_NOT_FOUND_TITLE = "未找到该 Agent";
const ROLE_NOT_FOUND_TITLE = "未找到该角色";
const RUN_NOT_FOUND_TITLE = "未找到该 Run";
const EVENT_NOT_FOUND_TITLE = "未找到该审计事件";

/**
 * M36 review follow-up: callers (notably the Audit page) can pass an
 * initial entry via `location.state` so the drawer renders immediately
 * without waiting for a re-fetch that may not contain the row (e.g. when
 * the user is on a paginated or filtered page). The state object lives
 * in history only — the URL Query is still the shareable truth.
 */
type DrawerLocationState = {
  initialAuditEntry?: AuditLogEntry;
};

function readLocationState(location: ReturnType<typeof useLocation>): DrawerLocationState {
  const state = location.state as DrawerLocationState | null;
  return state ?? {};
}

export function ObjectDetailDrawer() {
  const location = useLocation();
  const navigate = useNavigate();
  const target = parseObjectDetailSearch(location.search);
  const locationState = readLocationState(location);
  const auth = useAuthOptional();
  const identity = agentListIdentity(auth?.status);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  function close() {
    const nextSearch = clearObjectDetailSearch(location.search);
    navigate(nextSearch ? `${location.pathname}${nextSearch}` : location.pathname, { replace: true });
  }

  return (
    <Dialog.Root open={!!target} onOpenChange={(open) => { if (!open) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="pl-drawer-overlay" />
        <Dialog.Content
          className="pl-drawer-panel"
          data-testid="object-detail-drawer"
          aria-describedby="object-detail-description"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            closeButtonRef.current?.focus();
          }}
        >
          {target && (
            <>
              <header className="pl-drawer-header">
                <div className="grid gap-1 min-w-0">
                  <span className="pl-eyebrow">{drawerEyebrow(target.kind)}</span>
                  <Dialog.Title asChild>
                    <h2 className="pl-panel-title mb-0" data-testid="object-detail-title">
                      <span className="notranslate" translate="no">{objectDetailTitle(target)}</span>
                    </h2>
                  </Dialog.Title>
                  <Dialog.Description id="object-detail-description" className="sr-only">
                    {drawerEyebrow(target.kind)} 详情面板
                  </Dialog.Description>
                </div>
                <button
                  ref={closeButtonRef}
                  type="button"
                  className="pl-drawer-close"
                  onClick={close}
                  aria-label="关闭对象详情抽屉"
                  data-testid="object-detail-close"
                >
                  关闭
                </button>
              </header>
              <div className="pl-drawer-body">
                {target.kind === "table" ? (
                  <TableDetailBody target={target} />
                ) : target.kind === "agent" ? (
                  <AgentDetailBody target={target} />
                ) : target.kind === "role" ? (
                  <RoleDetailBody target={target} />
                ) : target.kind === "evalRun" ? (
                  <EvalRunDetailBody target={target} />
                ) : (
                  <AuditEventDetailBody target={target} initialEntry={locationState.initialAuditEntry} />
                )}
              </div>
              <footer className="pl-drawer-footer pl-drawer-footer-border-t">
                {target.kind === "auditEvent" ? (
                  <button
                    type="button"
                    className="pl-btn pl-btn--ghost text-sm"
                    data-testid="object-detail-return-audit"
                    onClick={close}
                  >
                    返回调用流水
                  </button>
                ) : (
                  <Link
                    className="pl-btn pl-btn--ghost text-sm"
                    to={deepLinkHref(target)}
                    onClick={
                      target.kind === "agent"
                        ? (event) => {
                            if (!isUnmodifiedPrimaryClick(event)) return;
                            const source = captureAgentListSourceFromActive(identity, target.agentId, "name");
                            if (!source) return;
                            event.preventDefault();
                            navigate(deepLinkHref(target), { state: { [AGENT_LIST_SOURCE_STATE_KEY]: source.token } });
                          }
                        : undefined
                    }
                    data-testid="object-detail-deep-link"
                  >
                    打开完整页面 →
                  </Link>
                )}
              </footer>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function drawerEyebrow(kind: "table" | "agent" | "role" | "evalRun" | "auditEvent"): string {
  switch (kind) {
    case "table":
      return "Table · 对象详情";
    case "agent":
      return "Agent · 对象详情";
    case "role":
      return "Role · 对象详情";
    case "evalRun":
      return "Eval Run · 对象详情";
    case "auditEvent":
      return "Audit Event · 对象详情";
  }
}

function deepLinkHref(target: NonNullable<ReturnType<typeof parseObjectDetailSearch>>): string {
  switch (target.kind) {
    case "table":
      return `/catalog/${encodeURIComponent(target.conn)}/${encodeURIComponent(target.schema)}/${encodeURIComponent(target.table)}`;
    case "agent":
      return `/admin/agents/${encodeURIComponent(target.agentId)}`;
    case "role":
      return `/admin/roles/${encodeURIComponent(target.roleId)}`;
    case "evalRun":
      return `/eval/runs/${target.runId}`;
    case "auditEvent":
      return `/admin/audit`;
  }
}

type TableTarget = Extract<NonNullable<ReturnType<typeof parseObjectDetailSearch>>, { kind: "table" }>;

function TableDetailBody({ target }: { target: TableTarget }) {
  const sourcesQuery = useQuery({
    queryKey: ["sources"],
    queryFn: () => apiGet<SourcesResponse>("/api/sources")
  });
  const tables = sourcesQuery.data?.tables ?? [];
  const match: SourceSummary | undefined = tables.find(
    (table) => table.conn === target.conn && table.schema === target.schema && table.table === target.table
  );
  if (sourcesQuery.isLoading) {
    return <p className="pl-notice">加载中…</p>;
  }
  if (!match) {
    return (
      <div className="pl-drawer-error" data-testid="object-detail-table-not-found">
        <strong>{TABLE_NOT_FOUND_TITLE}</strong>
        <p className="mt-2 notranslate" translate="no">
          未在 <code className="notranslate" translate="no">{target.schema}.{target.table}</code>{" "}
          找到对应的 semantic 资产。<span className="notranslate" translate="no">Catalog</span> 加载失败时也会触发该状态。
        </p>
        {sourcesQuery.error ? (
          <pre className="mt-2">
            {sourcesQuery.error instanceof Error ? sourcesQuery.error.message : "未知错误"}
          </pre>
        ) : null}
      </div>
    );
  }
  return (
    <div className="grid gap-3" data-testid="object-detail-table-body">
      <DetailRow label="Connection" value={match.conn} notranslate />
      <DetailRow label="Schema" value={match.schema} notranslate />
      <DetailRow label="Table" value={match.table} notranslate />
      <DetailRow label="字段数" value={`${match.columnCount}`} />
      <DetailRow label="指标" value={`${match.measureCount} 个`} />
      <DetailRow label="关联" value={`${match.joinCount} 个`} />
      <DetailRow label="业务 Wiki 引用" value={`${match.wikiRefCount} 处`} />
      <DetailRow label="完成度" value={match.completion} />
      <DetailRow label="最近修改" value={new Date(match.mtime).toLocaleString("zh-CN")} />
      <DetailRow label="文件路径" value={match.filePath} notranslate />
    </div>
  );
}

type AgentTarget = Extract<NonNullable<ReturnType<typeof parseObjectDetailSearch>>, { kind: "agent" }>;

function AgentDetailBody({ target }: { target: AgentTarget }) {
  const detailQuery = useQuery({...adminAgentDrawerQueryOptions(target.agentId)});
  const match = detailQuery.data?.agent?.id===target.agentId ? detailQuery.data.agent : undefined;
  if (detailQuery.isLoading) return <p className="pl-notice">加载中…</p>;
  const notFound = detailQuery.error && (detailQuery.error as {code?:string;httpStatus?:number}).code==="AGENT_NOT_FOUND"
    && (detailQuery.error as {httpStatus?:number}).httpStatus===404;
  if(detailQuery.error && !notFound) return <div className="pl-drawer-error" role="alert" data-testid="object-detail-agent-error">
    <p className="notranslate" translate="no">{formatListLoadError(detailQuery.error)}</p><button type="button" className="pl-btn pl-btn--secondary" onClick={()=>void detailQuery.refetch()}>重试</button></div>;
  if (notFound || !match) {
    return (
      <div className="pl-drawer-error" data-testid="object-detail-agent-not-found">
        <strong>{AGENT_NOT_FOUND_TITLE}</strong>
        <p className="mt-2 notranslate" translate="no">
          Agent <code className="notranslate" translate="no">{target.agentId}</code> 不在 <code className="notranslate" translate="no">access.yaml</code> 中。
        </p>
      </div>
    );
  }
  // Agent 名册 Spec §5.5 / D13 —— 先判断 metricsState，再判断字段是不是空。
  // 指标不可用时，五个审计派生值都是「—」；即使 usageCallsLast7d 为 0、
  // 或两个时间字段缺失，也不写「未使用」或「未访问」。
  const metricsUnavailable = match.stats?.metricsState === "unavailable";
  const usageCallsLast7d = match.stats?.usageCallsLast7d;
  const deniedLast7d = match.stats?.deniedLast7d;
  const protocolCallsLast7d = match.stats?.protocolCallsLast7d;
  const lastBusinessSeen = match.stats?.lastBusinessSeen;
  const lastSeen = match.stats?.lastSeen;
  return (
    <div className="grid gap-3" data-testid="object-detail-agent-body">
      <DetailRow label="显示名" value={match.name} />
      <DetailRow label="角色" value={agentRoleIds(match).join(", ") || (match.roleResolutionError ? "角色声明冲突" : "旧 ACL")} notranslate />
      <DetailRow label="状态" value={match.enabled ? "启用" : "禁用"} />
      <DetailRow label="Token 数" value={`${match.tokens.length}`} />
      {/* Spec 189 §6 — the drawer reads the Default Usage layer; the raw
          `callsLast7d` (which includes protocol traffic) must not be shown
          as business call volume. */}
      <DetailRow
        label="近 7 天业务调用量"
        value={
          metricsUnavailable || usageCallsLast7d === undefined || usageCallsLast7d === null
            ? "—"
            : `${usageCallsLast7d}`
        }
      />
      <DetailRow
        label="近 7 天拒绝"
        value={
          metricsUnavailable || deniedLast7d === undefined || deniedLast7d === null
            ? "—"
            : `${deniedLast7d}`
        }
      />
      {/* 协议请求量：null 或缺失写「—」，不写成 0。 */}
      <DetailRow
        label="近 7 天协议请求量"
        value={
          metricsUnavailable || protocolCallsLast7d === undefined || protocolCallsLast7d === null
            ? "—"
            : `${protocolCallsLast7d}`
        }
      />
      <DetailRow
        label="最近业务使用"
        value={
          metricsUnavailable
            ? "—"
            : lastBusinessSeen
              ? new Date(lastBusinessSeen).toLocaleString("zh-CN")
              : "未使用"
        }
      />
      <DetailRow
        label={
          <>
            最近 <span className="notranslate" translate="no">MCP</span> 访问
          </>
        }
        value={
          metricsUnavailable
            ? "—"
            : lastSeen
              ? new Date(lastSeen).toLocaleString("zh-CN")
              : "未访问"
        }
      />
      {match.createdAt ? (
        <DetailRow label="创建日期" value={new Date(match.createdAt).toLocaleString("zh-CN")} />
      ) : null}
      {match.configUpdatedAt ? (
        <DetailRow label="配置最后变更时间" value={new Date(match.configUpdatedAt).toLocaleString("zh-CN")} />
      ) : null}
      {match.note ? <DetailRow label="备注" value={match.note} /> : null}
      <div className="grid grid-cols-[120px_minmax(0,1fr)] items-baseline gap-3">
        <span className="text-xs font-semibold tracking-wider text-fg-muted uppercase">访问日志</span>
        <Link
          className="text-sm text-accent hover:underline notranslate"
          to={`/admin/audit?user=${encodeURIComponent(target.agentId)}`}
          data-testid="object-detail-agent-audit-link"
        >
          查看审计记录 →
        </Link>
      </div>
    </div>
  );
}

type RoleTarget = Extract<NonNullable<ReturnType<typeof parseObjectDetailSearch>>, { kind: "role" }>;

function isRoleDetail(value: unknown): value is RoleDetailType {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<RoleDetailType>;
  const isStringArray = (items: unknown): items is string[] =>
    Array.isArray(items) && items.every((item) => typeof item === "string");
  const hasValidUsers = Array.isArray(candidate.users) && candidate.users.every(
    (user) =>
      Boolean(user) &&
      typeof user === "object" &&
      typeof user.id === "string" &&
      typeof user.name === "string"
  );

  return typeof candidate.id === "string" && candidate.id.length > 0
    && isStringArray(candidate.connections)
    && isStringArray(candidate.tools)
    && isStringArray(candidate.sourceNames)
    && isStringArray(candidate.warnings)
    && typeof candidate.sourceCount === "number"
    && Number.isFinite(candidate.sourceCount)
    && typeof candidate.usageCount === "number"
    && Number.isFinite(candidate.usageCount)
    && hasValidUsers
    && Boolean(candidate.role)
    && typeof candidate.role === "object";
}

function RoleDetailBody({ target }: { target: RoleTarget }) {
  const toolIndex = useMcpToolNameIndex();
  const roleQuery = useQuery({
    queryKey: ["admin", "roles", target.roleId],
    queryFn: () => apiGet<RoleDetailType>(`/api/admin/roles/${encodeURIComponent(target.roleId)}`),
    retry: false
  });

  if (roleQuery.isLoading) {
    return <p className="pl-notice">加载中…</p>;
  }
  if (roleQuery.error) {
    return (
      <div className="pl-drawer-error" data-testid="object-detail-role-not-found">
        <strong>{ROLE_NOT_FOUND_TITLE}</strong>
        <p className="mt-2">
          Role <code className="notranslate" translate="no">{target.roleId}</code> 拉取失败。
        </p>
        <pre className="mt-2">
          {roleQuery.error instanceof Error ? roleQuery.error.message : "未知错误"}
        </pre>
      </div>
    );
  }
  const role = roleQuery.data;
  if (!role) {
    return (
      <div className="pl-drawer-error" data-testid="object-detail-role-not-found">
        <strong>{ROLE_NOT_FOUND_TITLE}</strong>
        <p className="mt-2">
          Role <code className="notranslate" translate="no">{target.roleId}</code> 不存在。
        </p>
      </div>
    );
  }
  if (!isRoleDetail(role)) {
    return (
      <div className="pl-drawer-error" data-testid="object-detail-role-invalid">
        <strong>角色详情数据不完整</strong>
        <p className="mt-2">
          Role <code className="notranslate" translate="no">{target.roleId}</code> 的返回数据缺少必要字段，请关闭后重试。
        </p>
      </div>
    );
  }

  const effective = role.effectivePermissions;
  const isTemplate = role.source === "template";

  return (
    <div className="grid gap-3" data-testid="object-detail-role-body">
      <DetailRow label="角色标识" value={role.id} notranslate />
      <DetailRow label="类型" value={isTemplate ? "参考模板" : "正式 Role"} />
      {role.description ? <DetailRow label="说明" value={role.description} /> : null}
      <DetailRow
        label="引用 Agent"
        value={`${role.usageCount ?? 0} 个 Agent 引用${(role.users?.length ?? 0) > 0 ? ` (${role.users!.map((u) => u.name || u.id).join(", ")})` : ""}`}
      />
      <DetailRow
        label="数据连接"
        value={role.connections.length > 0 ? role.connections.join(", ") : "无"}
        notranslate
      />
      <DetailRow
        label="MCP 工具"
        value={role.tools.length > 0 ? formatRoleToolsForDrawer(role.tools, toolIndex) : "无"}
        notranslate
      />
      <DetailRow
        label="生效数据源"
        value={`${effective?.sources?.length ?? role.sourceCount ?? 0} 个 source`}
      />
      {role.warnings.length > 0 ? (
        <div className="grid gap-1">
          <span className="pl-eyebrow">需要修改</span>
          <ul className="grid gap-2 text-xs text-fg-default">
            {role.warnings.map((warning) => (
              <li key={warning}>
                <PolicyDegradeRepairText reason={warning} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

type EvalRunTarget = Extract<NonNullable<ReturnType<typeof parseObjectDetailSearch>>, { kind: "evalRun" }>;

function EvalRunDetailBody({ target }: { target: EvalRunTarget }) {
  const runQuery = useQuery({
    queryKey: ["eval", "run", target.runId],
    queryFn: () => apiGet<EvalRunWithResults>(`/api/eval/runs/${target.runId}`),
    retry: false
  });
  if (runQuery.isLoading) {
    return <p className="pl-notice">加载中…</p>;
  }
  if (runQuery.error) {
    return (
      <div className="pl-drawer-error" data-testid="object-detail-run-not-found">
        <strong>{RUN_NOT_FOUND_TITLE}</strong>
        <p className="mt-2">
          Run <code className="notranslate" translate="no">#{target.runId}</code> 拉取失败。
        </p>
        <pre className="mt-2">
          {runQuery.error instanceof Error ? runQuery.error.message : "未知错误"}
        </pre>
      </div>
    );
  }
  const run = runQuery.data as EvalRun | undefined;
  if (!run) {
    return (
      <div className="pl-drawer-error" data-testid="object-detail-run-not-found">
        <strong>{RUN_NOT_FOUND_TITLE}</strong>
        <p className="mt-2">
          Run <code className="notranslate" translate="no">#{target.runId}</code> 不存在。
        </p>
      </div>
    );
  }
  const failed = (runQuery.data?.results ?? []).filter((r) => r.status === "FAIL").slice(0, 5);
  return (
    <div className="grid gap-3" data-testid="object-detail-run-body">
      <DetailRow label="评测域" value={run.domain} notranslate />
      <DetailRow label="状态" value={run.status} />
      <DetailRow label="通过率" value={`${run.passCount}/${run.totalCases}`} />
      <DetailRow label="触发原因" value={run.triggerReason ?? "—"} />
      <DetailRow label="开始时间" value={new Date(run.startedAt).toLocaleString("zh-CN")} />
      {run.finishedAt ? (
        <DetailRow label="结束时间" value={new Date(run.finishedAt).toLocaleString("zh-CN")} />
      ) : null}
      {failed.length > 0 ? (
        <div className="grid gap-1">
          <span className="pl-eyebrow">最近失败 Case</span>
          <ul className="grid gap-1 text-sm">
            {failed.map((item) => (
              <li key={item.caseId} className="notranslate" translate="no">
                {item.caseId} — {item.failedAssertions?.join(", ") ?? item.errorMessage ?? "未给出原因"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

type AuditEventTarget = Extract<NonNullable<ReturnType<typeof parseObjectDetailSearch>>, { kind: "auditEvent" }>;

function AuditEventDetailBody({
  target,
  initialEntry
}: {
  target: AuditEventTarget;
  initialEntry?: AuditLogEntry;
}) {
  const toolIndex = useMcpToolNameIndex();
  // We still attempt a fetch in case the entry is missing from the
  // current page slice — but we now prefer the caller-provided
  // `initialEntry` (M36 review follow-up) so the drawer does not flash
  // an "未找到" error when the user is on a paginated or filtered audit
  // page.
  // 精确 eventId 查找不受时间窗护栏限制（后端契约），
  // 避免 since/until 24h 窗口切掉历史事件（深链仍可用）。
  const auditQuery = useQuery({
    queryKey: ["admin", "audit", "drawer", target.eventId],
    queryFn: () =>
      apiGet<AuditResponse>(
        `/api/admin/audit?eventId=${encodeURIComponent(String(target.eventId))}&limit=1`
      ),
    retry: false,
    enabled: !initialEntry || initialEntry.id !== target.eventId
  });
  const fetchedEntry: AuditLogEntry | undefined = (auditQuery.data?.entries ?? []).find(
    (item) => item.id === target.eventId
  );
  const entry: AuditLogEntry | undefined = initialEntry && initialEntry.id === target.eventId
    ? initialEntry
    : fetchedEntry;
  if (!entry) {
    return (
      <div className="pl-drawer-error" data-testid="object-detail-audit-not-found">
        <strong>{EVENT_NOT_FOUND_TITLE}</strong>
        <p className="mt-2 notranslate" translate="no">
          审计事件 <code className="notranslate" translate="no">#{target.eventId}</code> 不在当前查询结果中。
        </p>
        {auditQuery.error ? (
          <pre className="mt-2">
            {auditQuery.error instanceof Error ? auditQuery.error.message : "未知错误"}
          </pre>
        ) : null}
      </div>
    );
  }
  return (
    <div className="grid gap-3" data-testid="object-detail-audit-body">
      <DetailRow label="时间" value={new Date(entry.ts).toLocaleString("zh-CN")} />
      <DetailRow label="用户" value={entry.userId ?? ""} notranslate />
      <DetailRow label="工具" value={formatAuditToolForDrawer(entry, toolIndex)} notranslate />
      <DetailRow label="状态" value={entry.outcome ?? ""} />
      <div className="grid grid-cols-[120px_minmax(0,1fr)] items-baseline gap-3">
        <span className="text-xs font-semibold tracking-wider text-fg-muted uppercase">裁决原因</span>
        <DecisionReasonCell code={entry.decisionReason} />
      </div>
      <DetailRow label="耗时" value={`${entry.durationMs}ms`} />
      <DetailRow label="关联表" value={entry.tables?.join(", ") ?? "—"} notranslate />
      <DetailRow label="请求 ID" value={String(entry.requestId)} notranslate />
    </div>
  );
}

function DetailRow({
  label,
  value,
  notranslate
}: {
  /** Accepts a node so mixed labels can keep translation defense on the English term. */
  label: ReactNode;
  value: string;
  notranslate?: boolean;
}) {
  return (
    <div className="grid grid-cols-[120px_minmax(0,1fr)] items-baseline gap-3">
      <span className="text-xs font-semibold tracking-wider text-fg-muted uppercase">{label}</span>
      <span className={notranslate ? "notranslate text-sm text-fg-default" : "text-sm text-fg-default"} translate={notranslate ? "no" : undefined}>
        {value}
      </span>
    </div>
  );
}

/**
 * Re-export the helpers that pages use to build drawer-opening links. The
 * drawer itself is mounted once in `AppFrame`; callers only need to
 * generate the search string.
 */
export { buildObjectDetailSearch };
