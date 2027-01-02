import { useRolesAgentDraftGuard } from "../../lib/useRolesAgentDraftGuard";
import { AccessWriteRecoveryPanel } from "../../components/admin/AccessWriteRecoveryPanel";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Button,
  DataGridShell,
  ModalDialog,
  SortableTh,
  StatusPill,
  requestConfirm,
  sortByDataGridState,
  useDataGridSortState
} from "../../components/ui";
import {
  buildRacsWriteBody, classifyRolesAgentWriteError, extractRacsPreviewBinding, isConfirmedAccessWriteStatus,
  MSG_PUBLISH_BUSY, newRolesAgentOperationId, pendingAccessActivation, pollAccessRuntimeActivation,
  pollAccessWriteStatusBounded, type AccessWriteStatusResult, type DryRunRacsFields
} from "../../lib/rolesAgentAccessWrite";
import { apiGet, apiPost } from "../../lib/apiClient";
import { adminAssignableRolesQueryOptions } from "../../lib/adminGovernanceListQueries";
import type {
  AccessWriteAck,
  Agent,
  AgentsResponseSummary,
  AgentRosterSummaryRow,
  AgentStats,
  CreateAgentBody,
  EffectivePermissionsPreview,
  McpToolsResponse
} from "../../lib/types";
import { buildToolNameIndex } from "../../lib/mcpToolNames";
import { buildMcpConfig, clientServerName } from "../../lib/mcpEndpoint";
import { AgentRoleCapability, AgentRoleField, agentRoleIds, roleSelectionSavable } from "../../components/AgentRoleField";
import { PageHeader } from "../../components/PageHeader";
import { AsyncRegion, asyncStatus } from "../../components/AsyncRegion";
import { DisplayDegradedNotice, displayRefreshing } from "../../components/DisplayDegradedNotice";
import { DisplayRefreshNotice } from "../../components/DisplayRefreshNotice";
import { CapacityBusyNotice } from "../../components/CapacityBusyNotice";
import { MetricCard } from "../../components/MetricCard";
import { PolicyDegradeMetric } from "../../components/PolicyDegradeMetric";
import { clearObjectDetailSearch, mergeObjectDetailSearch } from "../../lib/objectDetail";
import { useAuthOptional } from "../../lib/auth";
import {
  agentListIdentity,
  AGENT_LIST_SOURCE_STATE_KEY,
  captureAgentListSourceFromActive,
  consumeAgentListSourceSnapshot,
  isUnmodifiedPrimaryClick,
  readAgentListReturnReason,
  readAgentListReturnSnapshot,
  registerAgentListSourceProvider,
  type AgentListActivityFilter,
  type AgentListEnabledFilter,
  type AgentListReturnReason,
  type AgentListSourceFilters,
  type AgentListSourceSnapshot,
  type AgentListSourceSort,
  type AgentListSourceTrigger
} from "../../lib/agentListSourceSnapshot";
import { RowMoreMenu } from "../../components/RowMoreMenu";
import { isLucyAdminDataPlaneRole } from "../../lib/lucyAdminRole";
import { LucyAdminRoleWarning } from "../../lib/LucyAdminRoleWarning";
import { OPS_EVIDENCE_ROLE_ID, OPS_EVIDENCE_ROLE_WARNING } from "../../lib/opsEvidence";
import { isCatalogExplorerRoleId, isUsageAnalystRoleId } from "../../lib/builtinIds";
import {
  DISPLAY_REGION_PATHS,
  formatListLoadError
} from "../../lib/displayQueryOptions";
import { agentToRosterSummaryRow, rosterConfigurationSummary } from "../../lib/agentRosterSummary";
import { AdminListPagination } from "../../components/AdminListPagination";
import { parseAdminListPageParam } from "../../lib/adminListPagination";
import { adminAgentsListPageQueryOptions } from "../../lib/adminGovernanceListQueries";
import { useDebouncedSearchValue, useStablePage } from "../../lib/useDebouncedSearchValue";
import { queryKeys } from "../../lib/queryKeys";
import { cancelAndInvalidateQueries } from "../../lib/queryInvalidation";
import { SearchSlashHint, useSlashFocusSearch } from "../../lib/slashFocusSearch";
import { useUrlMirroredField } from "../../lib/useUrlMirroredField";
import {
  AGENT_STATS_RANGE_HOURS,
  AGENT_STATS_RANGES,
  agentStatsRangeLabel,
  parseAgentStatsRange,
  type AgentStatsRange
} from "../../lib/agentStatsRange";


/**
 * Placeholder token marker used in the safe .mcp.json template.
 * Replaced by the user with their real LUCY_AGENT_TOKEN; we never embed
 * a real token or hash in the safe template.
 */
export const SAFE_MCP_TOKEN_PLACEHOLDER = "${LUCY_AGENT_TOKEN}";

/**
 * Format a lastSeen timestamp as a relative label (e.g. "10 分钟前").
 * The full ISO/local timestamp is returned as `title` for hover tooltip
 * and accessibility consumers that need the absolute time.
 */
export function formatLastSeen(lastSeen?: string | null): { label: string; title: string | undefined } {
  if (!lastSeen) {
    return { label: "未访问", title: undefined };
  }
  const date = new Date(lastSeen);
  if (Number.isNaN(date.getTime())) {
    return { label: "未访问", title: undefined };
  }
  const diffMs = Date.now() - date.getTime();
  const future = diffMs < 0;
  const absMs = Math.abs(diffMs);
  const sec = Math.floor(absMs / 1000);
  const min = Math.floor(sec / 60);
  const hr = Math.floor(min / 60);
  const day = Math.floor(hr / 24);

  let label: string;
  if (sec < 45) label = future ? "即将" : "刚刚";
  else if (min < 60) label = `${min} 分钟前`;
  else if (hr < 24) label = `${hr} 小时前`;
  else if (day < 30) label = `${day} 天前`;
  else label = date.toLocaleDateString("zh-CN");

  if (future && min >= 1) label = `${min} 分钟后`;

  return {
    label,
    title: date.toLocaleString("zh-CN")
  };
}

/**
 * Build a safe .mcp.json snippet for a given endpoint.
 * The snippet uses ${LUCY_AGENT_TOKEN} as a placeholder and never
 * embeds a real token or hash, so it can be safely shared.
 */
export function buildSafeMcpConfig(endpoint: string, brandSlug?: string): string {
  return buildMcpConfig(endpoint, SAFE_MCP_TOKEN_PLACEHOLDER, clientServerName(brandSlug));
}

/**
 * Configuration-side token count for an agent: tokens still present
 * in `access.yaml`, regardless of expiry. Mirrors `Agent.tokens.length`
 * and is also surfaced via `AgentStats.configuredTokens` from M55+.
 */
export function configuredTokenCount(agent: Pick<Agent, "tokens">): number {
  return agent.tokens.length;
}

/** REQ-0145 v1.1 — 列表行是 summary 行（无 tokens）时的令牌计数回退。 */
export function configuredTokenCountForRosterRow(
  agent: { tokens?: Agent["tokens"] } & Partial<Pick<AgentRosterSummaryRow, "credentialSummary">>
): number {
  return agent.credentialSummary?.configured ?? agent.tokens?.length ?? 0;
}

/**
 * Whether a token's `last_used` timestamp falls inside the look-back
 * window relative to `now`. Used as a fallback when the backend does
 * not yet emit `stats.activeTokensLast7d` (older Lucy deployments).
 */
export function isTokenRecentlyActive(
  token: Agent["tokens"][number],
  now: Date = new Date(),
  range: AgentStatsRange = "7d"
): boolean {
  if (!token.last_used) return false;
  const ts = new Date(token.last_used);
  if (Number.isNaN(ts.getTime())) return false;
  const diff = now.getTime() - ts.getTime();
  return diff >= 0 && diff <= AGENT_STATS_RANGE_HOURS[range] * 60 * 60 * 1000;
}

/**
 * Number of distinct, recently active tokens belonging to an agent.
 *
 * Prefers the backend-supplied `stats.activeTokensLast7d` (a denormalized
 * `COUNT(DISTINCT token_hash_prefix)` against `access_log` for the last
 * 7 days, scoped to this user_id). Falls back to `last_used` based
 * counting for backends that pre-date M55 and do not emit the metric.
 *
 * The `now` parameter exists so tests can inject a deterministic clock
 * without reaching into `Date.now` directly.
 */
export function activeTokenCount(agent: Agent, now: Date = new Date(), range: AgentStatsRange = "7d"): number {
  const backend = agent.stats?.usedCredentialsLast7d ?? agent.stats?.activeTokensLast7d;
  // null means unavailable; undefined means legacy backend (pre-M55) — use fallback
  if (typeof backend === "number") return backend;
  if (backend === null) return 0; // unavailable; caller checks metricsState separately
  return agent.tokens.filter((token) => isTokenRecentlyActive(token, now, range)).length;
}

/** REQ-0145 v1.1 — summary 行（无 tokens）的活动令牌计数：优先 stats，行内凭据摘要兜底。 */
export function activeTokenCountForRosterRow(
  agent: { tokens?: Agent["tokens"] } & Partial<Pick<AgentRosterSummaryRow, "credentialSummary">> & { stats?: AgentStats },
  now: Date = new Date(),
  range: AgentStatsRange = "7d"
): number {
  const backend = agent.stats?.usedCredentialsLast7d ?? agent.stats?.activeTokensLast7d;
  if (typeof backend === "number") return backend;
  if (backend === null) return 0;
  if (!Array.isArray(agent.tokens)) return agent.credentialSummary?.available ?? 0;
  return activeTokenCount(agent as Agent, now, range);
}

/**
 * 名册活动分档 —— Agent 名册 Spec §6。
 *
 * 分类只在页面派生，不新增接口字段。窗口只用本响应的
 * `summary.windowStart` / `summary.windowEnd`，半开区间 [windowStart, windowEnd)。
 * 缺 summary 或缺任一端时时间条款不成立；协议请求量大于 0 仍可标仅连接。
 */
export type AgentActivityBucket = "business" | "connect_only" | "idle" | "unknown";

export type AgentActivityWindow = {
  windowStart?: string;
  windowEnd?: string;
};

function parseTimestamp(value?: string | null): number | null {
  if (!value) return null;
  const ts = new Date(value).getTime();
  return Number.isNaN(ts) ? null : ts;
}

/**
 * 把一个 Agent 分到 business / connect_only / idle / unknown 四档。
 *
 * - unknown：指标不可用，或近 7 天业务调用量缺失 / 为 null。不是 0，也不是闲置。
 * - business：近 7 天业务调用量大于 0。
 * - connect_only：协议请求量大于 0，或最近 MCP 访问落在窗口内而最近业务使用为空或早于窗口。
 * - idle：其余。近 7 天没有业务调用，且不是仅连接。
 */
export function classifyAgentActivity(
  agent: Pick<Agent, "stats">,
  window: AgentActivityWindow = {}
): AgentActivityBucket {
  const stats = agent.stats;
  const calls = stats?.usageCallsLast7d;
  if (stats?.metricsState === "unavailable" || calls === undefined || calls === null) {
    return "unknown";
  }
  if (calls > 0) return "business";
  const protocol = stats?.protocolCallsLast7d ?? 0;
  const windowStart = parseTimestamp(window.windowStart);
  const windowEnd = parseTimestamp(window.windowEnd);
  const lastSeen = parseTimestamp(stats?.lastSeen);
  const lastBusinessSeen = parseTimestamp(stats?.lastBusinessSeen);
  const mcpInWindow =
    windowStart !== null &&
    windowEnd !== null &&
    lastSeen !== null &&
    lastSeen >= windowStart &&
    lastSeen < windowEnd;
  const businessOutside =
    lastBusinessSeen === null ||
    (windowStart !== null && windowEnd !== null && lastBusinessSeen < windowStart);
  return protocol > 0 || (mcpInWindow && businessOutside) ? "connect_only" : "idle";
}

/**
 * Aggregate metrics for the AgentList page. Mirrors the optional
 * `summary` field returned by `GET /api/admin/agents` and also acts
 * as the client-side fallback when the backend has not yet shipped
 * the field. Exposed for tests.
 */
export function summarizeAgents(
  agents: Array<Agent & Partial<Pick<AgentRosterSummaryRow, "credentialSummary">>>,
  now: Date = new Date()
): AgentsResponseSummary {
  let enabledAgentCount = 0;
  let activeAgentCountLast7d = 0;
  let configuredTokens = 0;
  let activeTokenCountLast7d = 0;
  let callsLast7d = 0;
  let businessCallsLast7d = 0;
  let protocolCallsLast7d = 0;
  let usageCallsLast7d = 0;
  let evalProbeCallsLast7d = 0;
  let usageActiveAgentCountLast7d = 0;
  let availableTokens = 0;
  let deniedLast7d = 0;
  let anyUnavailable = false;
  // Spec 189 §5.2 — a legacy response (no `usage*` fields) must not be
  // back-filled from `callsLast7d` / `businessCallsLast7d`: those carry a
  // different record layer and would silently present a wrong number. The
  // summary reports the usage layer as unavailable instead.
  let usageMetricsAvailable = true;
  let businessMetricsAvailable = true;
  for (const agent of agents) {
    if (agent.enabled) enabledAgentCount += 1;
    // REQ-0145 v1.1 — 行可能是 summary 行（无 tokens），走兼容计数回退。
    configuredTokens += configuredTokenCountForRosterRow(agent);
    availableTokens += agent.stats?.availableTokens
      ?? agent.credentialSummary?.available
      ?? (agent.enabled ? configuredTokenCountForRosterRow(agent) : 0);
    if (agent.stats?.metricsState === "unavailable") {
      anyUnavailable = true;
      continue;
    }
    const businessCalls = agent.stats?.businessCallsLast7d;
    if (businessCalls === undefined || businessCalls === null) {
      // No Raw Business figure → the legacy business-derived metrics are
      // unavailable, not zero.
      businessMetricsAvailable = false;
    } else {
      if (businessCalls > 0) activeAgentCountLast7d += 1;
      businessCallsLast7d += businessCalls;
    }
    const usageCalls = agent.stats?.usageCallsLast7d;
    if (usageCalls === undefined || usageCalls === null) {
      usageMetricsAvailable = false;
    } else {
      usageCallsLast7d += usageCalls;
      if (usageCalls > 0) usageActiveAgentCountLast7d += 1;
    }
    const evalProbeCalls = agent.stats?.evalProbeCallsLast7d;
    if (evalProbeCalls === undefined || evalProbeCalls === null) {
      usageMetricsAvailable = false;
    } else {
      evalProbeCallsLast7d += evalProbeCalls;
    }
    activeTokenCountLast7d += activeTokenCountForRosterRow(agent, now);
    callsLast7d += agent.stats?.callsLast7d ?? 0;
    protocolCallsLast7d += agent.stats?.protocolCallsLast7d ?? 0;
    deniedLast7d += agent.stats?.deniedLast7d ?? 0;
  }
  if (anyUnavailable) {
    return {
      agentCount: agents.length,
      enabledAgentCount,
      activeAgentCountLast7d: null,
      businessActiveAgentCountLast7d: null,
      configuredTokenCount: configuredTokens,
      availableTokenCount: availableTokens,
      activeTokenCountLast7d: null,
      usedCredentialCountLast7d: null,
      usedCredentialState: "unavailable",
      callsLast7d: null,
      businessCallsLast7d: null,
      protocolCallsLast7d: null,
      usageCallsLast7d: null,
      evalProbeCallsLast7d: null,
      usageActiveAgentCountLast7d: null,
      deniedLast7d: null,
      metricsState: "unavailable"
    };
  }
  return {
    agentCount: agents.length,
    enabledAgentCount,
    activeAgentCountLast7d: businessMetricsAvailable ? activeAgentCountLast7d : null,
    businessActiveAgentCountLast7d: businessMetricsAvailable ? activeAgentCountLast7d : null,
    configuredTokenCount: configuredTokens,
    availableTokenCount: availableTokens,
    activeTokenCountLast7d,
    usedCredentialCountLast7d: activeTokenCountLast7d,
    usedCredentialState: "ok",
    callsLast7d,
    businessCallsLast7d: businessMetricsAvailable ? businessCallsLast7d : null,
    protocolCallsLast7d,
    // Spec 189 §5.2 — null (not 0) when the response carries no usage layer.
    usageCallsLast7d: usageMetricsAvailable ? usageCallsLast7d : null,
    evalProbeCallsLast7d: usageMetricsAvailable ? evalProbeCallsLast7d : null,
    usageActiveAgentCountLast7d: usageMetricsAvailable ? usageActiveAgentCountLast7d : null,
    deniedLast7d,
    metricsState: "ok"
  };
}


function LastSeen({
  lastSeen,
  unavailable = false,
  emptyLabel = "未访问",
  ariaPrefix = "最近访问"
}: {
  lastSeen?: string | null;
  unavailable?: boolean;
  emptyLabel?: string;
  ariaPrefix?: string;
}) {
  if (unavailable) {
    return <span className="text-fg-muted" title="审计数据不可用">—</span>;
  }
  const { label, title } = formatLastSeen(lastSeen);
  if (!title) {
    return <span className="text-fg-muted">{label === "未访问" ? emptyLabel : label}</span>;
  }
  return (
    <span title={title} aria-label={`${ariaPrefix}：${title}`}>
      {label}
    </span>
  );
}

function NewAgentModal({
  onClose,
  onCreated
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const roleQuery = useQuery(adminAssignableRolesQueryOptions());
  const rolesLoading = roleQuery.isPending || (roleQuery.isError && roleQuery.isFetching);
  const formalRoles = (roleQuery.data?.roles ?? []).filter((item) => item.source !== "template");
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [preview, setPreview] = useState<({ diff: string; proposedYaml: string } & DryRunRacsFields) | null>(null);
  const [step, setStep] = useState<"form" | "diff">("form");
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const inflightOperation = useRef<string | null>(null);
  const [pendingOperation, setPendingOperation] = useState<{ operationId: string; status?: AccessWriteStatusResult; checking?: boolean } | null>(null);
  const hasDraft = Boolean(id || name || note || selectedRoles.length || pendingOperation);
  useRolesAgentDraftGuard(hasDraft, Boolean(pendingOperation));
  async function closeCreation() {
    if (!hasDraft) {
      onClose();
      return;
    }
    const ok = await requestConfirm({
      title: "确认离开",
      description: pendingOperation
        ? "保存结果仍待确认，离开后请使用请求编号继续核对。确认离开？"
        : "您有未保存的修改，离开后将丢失。确认离开？",
      confirmLabel: "确认离开",
      tone: "warning"
    });
    if (ok) onClose();
  }
  async function recheckCreation(operationId: string) {
    const previous = pendingOperation?.operationId === operationId ? pendingOperation.status : undefined;
    setPendingOperation({ operationId, checking: true, status: previous });
    const status = previous?.persisted === true && previous.runtimeAck === false
      ? await pollAccessRuntimeActivation(previous) : await pollAccessWriteStatusBounded(operationId);
    setPendingOperation({ operationId, checking: false, status });
    if (isConfirmedAccessWriteStatus(status)) { toast.success("Agent 已创建"); onCreated(status.objectId ?? id.trim()); }
  }

  const previewMutation = useMutation({
    mutationFn: (body: { dryRun: boolean; agent: CreateAgentBody }) => apiPost<{ diff: string; proposedYaml: string } & DryRunRacsFields>("/api/admin/agents", body),
    onSuccess: (data) => {
      setPreview(data);
      setStep("diff");
    },
    onError: (err: Error) => {
      const classified = classifyRolesAgentWriteError(err);
      setSaveNotice(classified.userMessage);
      toast.error(classified.userMessage);
    }
  });

  const saveMutation = useMutation({
    mutationFn: (body: { dryRun: boolean; agent: CreateAgentBody }) => {
      const binding = preview ? extractRacsPreviewBinding(preview) : undefined;
      const operationId = binding ? newRolesAgentOperationId() : undefined;
      inflightOperation.current = operationId ?? null;
      return apiPost<AccessWriteAck & { agent?: Agent }>("/api/admin/agents",
        binding && operationId ? buildRacsWriteBody(binding, operationId, body) : body);
    },
    onSuccess: async (data) => {
      const pending = pendingAccessActivation(data);
      let createdId = data.agent?.id;
      if (pending) {
        setPendingOperation({ operationId: pending.operationId, checking: true, status: pending });
        const status = await pollAccessRuntimeActivation(pending);
        setPendingOperation({ operationId: pending.operationId, checking: false, status });
        if (!isConfirmedAccessWriteStatus(status)) return;
        createdId = status.objectId ?? createdId ?? id.trim();
      }
      if (!createdId) return;
      toast.success(`Agent ${data.agent?.name ?? createdId} 已创建`);
      onCreated(createdId);
    },
    onError: (err: Error) => {
      const classified = classifyRolesAgentWriteError(err);
      if (classified.kind === "transport_uncertain" && inflightOperation.current) {
        void recheckCreation(inflightOperation.current);
        setSaveNotice(classified.userMessage); return;
      }
      setSaveNotice(classified.kind === "publish_busy" ? MSG_PUBLISH_BUSY : classified.userMessage);
      toast.error(classified.userMessage);
    }
  });

  function buildAgent(): CreateAgentBody {
    return {
      id: id.trim(),
      name: name.trim(),
      note: note.trim() || undefined,
      roles: selectedRoles
    };
  }

  const canSubmit =
    roleQuery.isSuccess
    && !!id.trim()
    && !!name.trim()
    && roleSelectionSavable(selectedRoles, formalRoles, false);
  const capabilityQuery = useQuery({
    queryKey: ["admin", "agent-create-capability", id.trim(), selectedRoles.join("\n")],
    enabled: canSubmit && /^[A-Za-z0-9_-]{1,32}$/.test(id.trim()),
    queryFn: () => apiPost<{ effectivePermissions?: EffectivePermissionsPreview }>("/api/admin/agents", {
      dryRun: true,
      agent: buildAgent()
    })
  });
  // REQ-0378 — display-only tool-name projection; failure falls back to raw.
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

  function handlePreview() {
    if (!canSubmit) {
      toast.error("请先填写用户 ID、显示名，并选择一个有效角色");
      return;
    }
    previewMutation.mutate({ dryRun: true, agent: buildAgent() });
  }

  function handleSave() {
    if (!canSubmit) return;
    saveMutation.mutate({ dryRun: false, agent: buildAgent() });
  }

  const showLucyAdminWarning = selectedRoles.some((roleId) => isLucyAdminDataPlaneRole(formalRoles.find((item) => item.id === roleId)) || isCatalogExplorerRoleId(roleId));
  // Spec 149 §6 / SC-23 — 绑定运维问数角色时的警示。
  const showOpsEvidenceWarning = selectedRoles.some((roleId) => roleId === OPS_EVIDENCE_ROLE_ID || isUsageAnalystRoleId(roleId));

  const submitting = saveMutation.isPending || previewMutation.isPending;
  const footer = step === "form" ? (
    <>
      <button type="button" className="pl-btn pl-btn--ghost" onClick={closeCreation}>取消</button>
      <button type="button" className="pl-btn pl-btn--primary" onClick={handlePreview} disabled={!canSubmit || previewMutation.isPending}>
        {previewMutation.isPending ? "生成中…" : "下一步：预览配置"}
      </button>
    </>
  ) : (
    <>
      <button type="button" className="pl-btn pl-btn--ghost" onClick={() => setStep("form")}>返回编辑</button>
      <button type="button" className="pl-btn pl-btn--primary" onClick={handleSave} disabled={!canSubmit || saveMutation.isPending || Boolean(pendingOperation)}>
        {saveMutation.isPending ? "保存中…" : "确认创建"}
      </button>
    </>
  );

  return (
    <ModalDialog
      open
      onClose={() => void closeCreation()}
      closeDisabled={submitting || Boolean(pendingOperation)}
      size="lg"
      title={<>新建 <span className="notranslate" translate="no">Agent</span></>}
      data-testid="new-agent-modal"
      footer={footer}
    >
      {saveNotice ? (
        <p className="mb-3 rounded-md border border-warning-strong bg-warning-soft p-2 text-sm text-warning-strong" role="alert" data-testid="agent-create-save-notice">
          {saveNotice}
        </p>
      ) : null}
      {step === "form" ? (
        <>
            <div className="grid min-h-0 gap-4">
              <div className="pl-agent-create-basics" data-testid="new-agent-basics-row">
                <label className="grid gap-1">
                  <span className="text-sm font-medium">用户 ID <span className="text-danger-strong">*</span></span>
                  <input className="pl-input notranslate" translate="no" placeholder="例：wangwu" value={id} onChange={(e) => setId(e.target.value)} />
                  <span className="text-xs text-fg-muted">1-32 位，仅 A-Z a-z 0-9 _ -</span>
                </label>
                <label className="grid gap-1">
                  <span className="text-sm font-medium">显示名 <span className="text-danger-strong">*</span></span>
                  <input className="pl-input notranslate" translate="no" placeholder="例：王五" value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label className="grid gap-1">
                  <span className="text-sm font-medium">备注</span>
                  <input className="pl-input" placeholder="可选" value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
              </div>
              {rolesLoading ? (
                <span className="text-xs text-fg-muted" data-testid="agent-roles-loading">
                  正在加载角色…
                </span>
              ) : roleQuery.isError ? (
                <div className="grid gap-2" data-testid="agent-roles-error" role="alert">
                  <p className="text-xs text-danger-strong">角色列表加载失败。{formatListLoadError(roleQuery.error)}</p>
                  <Button variant="secondary" className="justify-self-start text-xs" onClick={() => void roleQuery.refetch()}>
                    重试
                  </Button>
                </div>
              ) : (
                <AgentRoleField
                  roles={formalRoles}
                  selected={selectedRoles}
                  onChange={setSelectedRoles}
                  required
                  header={
                    <Link to="/admin/roles" className="pl-text-action" aria-label="管理角色">
                      管理角色 →
                    </Link>
                  }
                />
              )}
              {roleQuery.isSuccess && formalRoles.length === 0 && (
                <span className="text-xs text-warning-strong">
                  还没有可用角色。请先创建角色。
                  <Link to="/admin/roles/new" className="ml-2 pl-btn pl-btn--secondary text-xs">
                    创建角色
                  </Link>
                </span>
              )}
              {showLucyAdminWarning && <LucyAdminRoleWarning />}
              {showOpsEvidenceWarning && (
                <div
                  className="rounded-md border border-warning-strong bg-warning-soft p-3 text-sm text-warning-strong"
                  data-testid="agent-ops-evidence-role-warning"
                >
                  {OPS_EVIDENCE_ROLE_WARNING}
                </div>
              )}
              {roleQuery.isSuccess && formalRoles.length > 0 && selectedRoles.length === 0 && (
                <span className="text-xs text-fg-muted" data-testid="agent-role-selection-hint">
                  尚未选择角色，请选择至少 1 个有效角色后显示数据能力。
                </span>
              )}
              {selectedRoles.length > 0 && canSubmit && (
                <AgentRoleCapability
                  loading={capabilityQuery.isFetching}
                  error={capabilityQuery.error ? (capabilityQuery.error as Error).message : undefined}
                  permissions={capabilityQuery.data?.effectivePermissions}
                  toolIndex={toolIndex}
                />
              )}
              {selectedRoles.length > 0 && !canSubmit && (
                <span className="text-xs text-warning-strong">至少选择 1 个有效角色，并填写用户 ID 和显示名后显示数据能力</span>
              )}
            </div>
        </>
      ) : (
        <>
            <div className="grid min-h-0 gap-4">
              <p className="text-sm text-fg-muted notranslate" translate="no">以下改动将写入 access.yaml：</p>
              <AccessWriteRecoveryPanel pending={pendingOperation}
                onRecheckStatus={() => { if (pendingOperation) void recheckCreation(pendingOperation.operationId); }}
                onRepreview={() => { setPendingOperation(null); setStep("form"); }} />
              {!canSubmit && (
                <p className="text-xs text-danger-strong" role="alert">请返回编辑，核对所选角色后再预览配置。</p>
              )}
              <pre className="pl-diff-viewer text-xs max-h-64 overflow-auto">
                {preview?.diff}
              </pre>
            </div>
        </>
      )}
    </ModalDialog>
  );
}

type LiveAgentListSourceState = {
  range: AgentStatsRange;
  page: number;
  search: string;
  sourceSearch: string;
  filters: AgentListSourceFilters;
  sort: AgentListSourceSort;
  agents: Array<{ id: string; name: string }>;
};

function findAgentListRow(root: ParentNode | null, agentId: string): HTMLElement | null {
  if (!root) return null;
  const rows = Array.from(root.querySelectorAll<HTMLElement>("tr[data-testid]"));
  return rows.find((row) => row.getAttribute("data-testid") === `agent-row-${agentId}`) ?? null;
}

function findAgentListTrigger(
  root: ParentNode | null,
  agentId: string,
  trigger: AgentListSourceTrigger
): HTMLElement | null {
  const row = findAgentListRow(root, agentId);
  if (!row) return null;
  const configured = row.querySelector<HTMLElement>(`a[data-agent-list-trigger="${trigger}"]`);
  if (configured) return configured;
  return row.querySelector<HTMLElement>("a[data-agent-list-trigger]");
}

function describeAgentListReturnMismatch(
  snapshot: Pick<AgentListSourceSnapshot, "agentId" | "agentName" | "search" | "filters" | "page" | "range">,
  options: { targetInPage: boolean; reason: AgentListReturnReason | null }
): string {
  const label = snapshot.agentName && snapshot.agentName !== snapshot.agentId
    ? `${snapshot.agentName}（${snapshot.agentId}）`
    : snapshot.agentId;
  const hasPreservedConditions =
    snapshot.search !== ""
    || snapshot.filters.enabled !== "all"
    || snapshot.filters.role !== "all"
    || snapshot.filters.activity !== "all"
    || snapshot.page > 1
    || snapshot.range !== "30d";
  if (options.targetInPage) {
    return `Agent ${label} 不再符合当前本页筛选条件，已保留原搜索、筛选、页码与时间窗条件。`;
  }
  if (options.reason === "deleted") {
    return `Agent ${label} 已删除，无法在当前结果中定位；已保留原搜索、筛选、页码与时间窗条件。`;
  }
  if (options.reason === "not_found") {
    return `未在当前名册中找到 Agent ${label}：该对象不存在或已被删除，已保留原搜索、筛选、页码与时间窗条件。`;
  }
  if (hasPreservedConditions) {
    return `未在当前结果中找到 Agent ${label}：它可能已被删除、已更名，或不再符合当前搜索与筛选条件。已保留原搜索、筛选、页码与时间窗条件。`;
  }
  return `未在当前名册中找到 Agent ${label}：它可能已被删除或已更名。`;
}

/** Roster and statistics are the independently degradable Agent list regions. */
const AGENT_DEGRADED_PATHS = [DISPLAY_REGION_PATHS.agents, DISPLAY_REGION_PATHS.agentStatistics] as const;

export function AgentList() {
  const navigate = useNavigate();
  const location = useLocation();
  const auth = useAuthOptional();
  const identity = agentListIdentity(auth?.status);
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const range = parseAgentStatsRange(searchParams.get("range"));
  const rangeLabel = agentStatsRangeLabel(range);
  const page = parseAdminListPageParam(searchParams.get("page"));
  const search = searchParams.get("search") ?? "";
  const [returnSnapshot] = useState<AgentListSourceSnapshot | null>(() =>
    readAgentListReturnSnapshot(location.state, identity)
  );
  const [returnReason] = useState<AgentListReturnReason | null>(() =>
    readAgentListReturnReason(location.state)
  );
  const debouncedSearch = useDebouncedSearchValue(search);
  const searchPending = search !== debouncedSearch;
  const queryPage = useStablePage(page, searchPending);
  const [showNew, setShowNew] = useState(() => searchParams.get("new") === "1");
  const searchMirror = useUrlMirroredField({
    read: (sp) => sp.get("search") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("search", raw);
      else next.delete("search");
      next.delete("page");
      return next;
    },
    history: "push"
  });
  const [filterEnabled, setFilterEnabled] = useState<AgentListEnabledFilter>(
    () => returnSnapshot?.filters.enabled ?? "all"
  );
  const [filterRole, setFilterRole] = useState<string>(
    () => returnSnapshot?.filters.role ?? "all"
  );
  const [filterActivity, setFilterActivity] = useState<AgentListActivityFilter>(
    () => returnSnapshot?.filters.activity ?? "all"
  );
  const [returnNotice, setReturnNotice] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const restoredReturnTokenRef = useRef<string | null>(null);
  const liveSourceRef = useRef<LiveAgentListSourceState>({
    range,
    page,
    search,
    sourceSearch: "",
    filters: { enabled: "all", role: "all", activity: "all" },
    sort: null,
    agents: []
  });
  useSlashFocusSearch(searchInputRef);

  // REQ-0123 Batch D: CommandPalette "新建 Agent" lands on ?new=1.
  useEffect(() => {
    if (searchParams.get("new") !== "1") return;
    setShowNew(true);
    const next = new URLSearchParams(searchParams);
    next.delete("new");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const listQuery = useQuery({
    ...adminAgentsListPageQueryOptions({ range, page: queryPage, search: debouncedSearch }),
    placeholderData: keepPreviousData
  });
  const listData = listQuery.data;
  const listPage = listData?.page;

  function setRange(next: AgentStatsRange) {
    setReturnNotice(null);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("range", next);
    nextParams.delete("page");
    setSearchParams(nextParams, { replace: true });
  }

  function setPage(nextPage: number) {
    setReturnNotice(null);
    const nextParams = new URLSearchParams(searchParams);
    if (nextPage <= 1) nextParams.delete("page");
    else nextParams.set("page", String(nextPage));
    setSearchParams(nextParams, { replace: true });
  }

  function refreshAgents() {
    void listQuery.refetch();
  }

  const agents = useMemo<Array<AgentRosterSummaryRow & { stats?: AgentStats }>>(() => {
    const observedAt = listData?.meta?.statisticsAsOf ?? listData?.meta?.generatedAt;
    // REQ-0145 v1.1 — 列表响应行已是 roster-summary 行（credentialSummary/permissionSummary
    // 由服务端 agentToListRow 产出），直接透传；兼容旧全量 envelope（行内含 tokens、
    // 无 summary 字段）时仍经 agentToRosterSummaryRow 归一化。
    return (listData?.agents ?? []).map((row) =>
      row.credentialSummary && row.permissionSummary
        ? { ...row, stats: row.stats }
        : { ...agentToRosterSummaryRow(row as unknown as Agent, observedAt), stats: row.stats }
    );
  }, [listData]);

  const rosterError = listQuery.error;
  // 全名册前三项摘要只读响应 summary；缺 summary 时不得用本页行推算。
  const rosterSummary = listData?.summary ?? null;
  const summary = rosterSummary ?? rosterConfigurationSummary(agents);
  const statisticsAsOf = listData?.meta?.statisticsAsOf ?? summary.windowEnd;
  const statisticsState =
    listQuery.isPending && !listData
      ? "loading"
      : !rosterSummary || rosterSummary.metricsState === "unavailable"
        ? "unavailable"
        : "ok";
  // 名册窗口只读本响应的 summary。缺 summary 或缺任一端时按缺窗口处理，
  // 不在页面自造 7 天（Agent 名册 Spec D12）。
  const activityWindow: AgentActivityWindow = {
    windowStart: summary.windowStart,
    windowEnd: summary.windowEnd
  };
  const statsFiltersUsable = statisticsState === "ok" && rosterSummary !== null
    && rosterSummary.metricsState !== "unavailable"
    && rosterSummary.usageCallsLast7d != null && rosterSummary.usageActiveAgentCountLast7d != null;
  // Spec 189 §5.2 — the business-active count and the business call volume
  // read the **usage** layer. `usage*` is null when the response carries no
  // usage layer (legacy backend) — the UI then shows "—", never a 0 or a
  // number borrowed from a different record layer.
  const activeAgentCountLast7d = rosterSummary?.usageActiveAgentCountLast7d ?? null;
  const businessCallsLast7dTotal = rosterSummary?.usageCallsLast7d ?? null;
  // Spec 189 §5.2 / §8 — a missing usage layer is "unavailable", not 0. The
  // card must render "—" instead of a fabricated zero.
  const usageMetricsState: "ok" | "unavailable" =
    businessCallsLast7dTotal === null || activeAgentCountLast7d === null
      ? "unavailable"
      : "ok";
  const isFilterActive =
    search !== "" || filterEnabled !== "all" || filterRole !== "all" || filterActivity !== "all";
  const rosterUnconfigured = listPage?.total === 0 && !isFilterActive && !listQuery.isPlaceholderData;
  function clearFilters() {
    setReturnNotice(null);
    searchMirror.reset("");
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("search");
    nextParams.delete("page");
    setSearchParams(nextParams, { replace: true });
    setFilterEnabled("all");
    setFilterRole("all");
    setFilterActivity("all");
  }

  const roleOptions = Array.from(
    new Set(agents.flatMap((agent) => agentRoleIds(agent)))
  ).sort((a, b) => a.localeCompare(b, "zh-CN"));
  const filtered = agents.filter((a) => {
    const matchEnabled =
      filterEnabled === "all" ||
      (filterEnabled === "enabled" && a.enabled) ||
      (filterEnabled === "disabled" && !a.enabled);
    const roleIds = agentRoleIds(a);
    const matchRole =
      filterRole === "all" ||
      (filterRole === "unbound" ? roleIds.length === 0 && !a.roleResolutionError : roleIds.includes(filterRole));
    // Agent 名册 Spec §5.4 —— 四档筛选：全部、有业务调用、仅连接、闲置。
    // 指标不可用的行落在 unknown，只留在「全部」；四档都不改变行的先后。
    const bucket = classifyAgentActivity(a, activityWindow);
    const matchActivity =
      !statsFiltersUsable
        ? filterActivity === "all" || bucket === "unknown"
        : filterActivity === "all" || bucket === filterActivity;
    return matchEnabled && matchRole && matchActivity;
  });

  const [sortState, setSortState] = useDataGridSortState(
    undefined,
    undefined,
    returnSnapshot?.sort ?? null
  );
  const sortedFiltered = useMemo(
    () =>
      sortByDataGridState(filtered, sortState, (agent, columnId) => {
        if (columnId === "name") return agent.name;
        if (columnId === "usageCallsLast7d") return agent.stats?.usageCallsLast7d ?? null;
        if (columnId === "lastBusinessSeen") return agent.stats?.lastBusinessSeen ?? null;
        return null;
      }),
    [filtered, sortState]
  );

  liveSourceRef.current = {
    range,
    page,
    search,
    sourceSearch: clearObjectDetailSearch(location.search),
    filters: {
      enabled: filterEnabled,
      role: filterRole,
      activity: filterActivity
    },
    sort: sortState,
    agents: agents.map((agent) => ({ id: agent.id, name: agent.name }))
  };

  useEffect(() => {
    return registerAgentListSourceProvider(identity, (agentId) => {
      const live = liveSourceRef.current;
      const scrollEl = rootRef.current?.querySelector<HTMLElement>(
        '[data-testid="agent-list-grid-scroll"]'
      );
      const agent = live.agents.find((item) => item.id === agentId);
      return {
        agentName: agent?.name ?? agentId,
        context: {
          sourceSearch: live.sourceSearch,
          range: live.range,
          page: live.page,
          search: live.search,
          filters: live.filters,
          sort: live.sort,
          documentTop: document.scrollingElement?.scrollTop,
          scrollTop: scrollEl?.scrollTop ?? 0,
          scrollLeft: scrollEl?.scrollLeft ?? 0
        }
      };
    });
  }, [identity]);

  useEffect(() => {
    const snapshot = returnSnapshot;
    if (!snapshot) return;
    if (restoredReturnTokenRef.current === snapshot.token) return;
    if (snapshot.identity !== identity) {
      restoredReturnTokenRef.current = snapshot.token;
      consumeAgentListSourceSnapshot(snapshot.token);
      return;
    }
    // Wait for the restored roster response to settle before positioning/focusing.
    // A stale cached page must not drive restoration before this mount refreshes it.
    if (!listData || listQuery.isFetching) return;
    const restoredDataReady =
      !listQuery.isStale || listQuery.isFetchedAfterMount || listQuery.isError;
    if (!restoredDataReady) return;
    restoredReturnTokenRef.current = snapshot.token;

    const root = rootRef.current;
    const targetVisible = sortedFiltered.some((agent) => agent.id === snapshot.agentId);
    const targetInPage = agents.some((agent) => agent.id === snapshot.agentId);
    if (targetVisible) {
      const scrollEl = root?.querySelector<HTMLElement>('[data-testid="agent-list-grid-scroll"]');
      if (scrollEl) {
        scrollEl.scrollTop = snapshot.scrollTop;
        scrollEl.scrollLeft = snapshot.scrollLeft;
      }
      if (document.scrollingElement && snapshot.documentTop != null) {
        document.scrollingElement.scrollTop = snapshot.documentTop;
      }
      const trigger = findAgentListTrigger(root, snapshot.agentId, snapshot.trigger);
      const focusTarget = trigger ?? findAgentListRow(root, snapshot.agentId);
      if (focusTarget) {
        const box = focusTarget.getBoundingClientRect();
        focusTarget.focus({ preventScroll: box.top >= 0 && box.bottom <= window.innerHeight });
      }
      else searchInputRef.current?.focus();
    } else {
      setReturnNotice(
        describeAgentListReturnMismatch(snapshot, {
          targetInPage,
          reason: returnReason
        })
      );
      searchInputRef.current?.focus();
    }
    consumeAgentListSourceSnapshot(snapshot.token);
  }, [
    returnSnapshot,
    returnReason,
    identity,
    listData,
    listQuery.isFetching,
    listQuery.isStale,
    listQuery.isFetchedAfterMount,
    listQuery.isError,
    sortedFiltered,
    agents
  ]);

  if (!listData && listQuery.isPending) {
    return (
      <div className="pl-page-stack">
        <PageHeader
          title={<span className="notranslate" translate="no">Agent</span>}
          description={
            <>
              管理 <span className="notranslate" translate="no">Agent</span> 身份、角色、<span className="notranslate" translate="no">Token</span> 及数据访问边界。
            </>
          }
        />
        <DisplayDegradedNotice
          paths={AGENT_DEGRADED_PATHS}
          queryKeys={[queryKeys.adminAgents]}
          onRefresh={() => listQuery.refetch()}
          refreshing={displayRefreshing(listQuery)}
          testId="agent-display-degraded-notice"
        />
        <CapacityBusyNotice query={listQuery} />
        <AsyncRegion
          status={asyncStatus(listQuery)}
          label="Agent 名册"
          error={rosterError ? new Error(formatListLoadError(rosterError)) : undefined}
          onRetry={() => void listQuery.refetch()}
          minHeight={480}
        />
      </div>
    );
  }

  if (!listData && rosterError) {
    return (
      <div className="pl-page-stack">
        <PageHeader
          title={<span className="notranslate" translate="no">Agent</span>}
          description={
            <>
              管理 <span className="notranslate" translate="no">Agent</span> 身份、角色、<span className="notranslate" translate="no">Token</span> 及数据访问边界。
            </>
          }
        />
        <AsyncRegion
          status="error"
          label="Agent 名册"
          error={new Error(formatListLoadError(rosterError))}
          onRetry={() => void listQuery.refetch()}
          minHeight={480}
        />
      </div>
    );
  }

  return (
    <div className="pl-page-stack pl-agent-roster" ref={rootRef}>
      <PageHeader
        title={<span className="notranslate" translate="no">Agent</span>}
        actions={
          <div className="flex flex-wrap items-center gap-2 pl-agent-roster__head-actions">
            <div className="pl-agent-roster__range" role="group" aria-label="统计范围">
              <div
                className="pl-segmented-control pl-segmented-control--cols-3"
                role="tablist"
                aria-label="统计时间窗"
              >
                {AGENT_STATS_RANGES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="tab"
                    className={
                      range === option
                        ? "pl-segmented-control-item pl-segmented-control-item--active"
                        : "pl-segmented-control-item"
                    }
                    aria-selected={range === option}
                    data-testid={`agent-stats-range-${option}`}
                    onClick={() => setRange(option)}
                  >
                    {agentStatsRangeLabel(option)}
                  </button>
                ))}
              </div>
            </div>
            {statisticsState === "loading" ? (
              <div className="pl-agent-roster__statistics-loading" data-testid="agent-statistics-loading">
                <AsyncRegion status="pending" label="统计" minHeight={24} />
              </div>
            ) : null}
            {statisticsState === "unavailable" ? (
              <div className="pl-notice pl-agent-roster__statistics-error" role="alert" data-testid="agent-statistics-error">
                统计暂时不可用。
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost ml-2"
                  onClick={refreshAgents}
                  data-testid="agent-statistics-retry"
                >
                  重试
                </button>
              </div>
            ) : null}
            {statisticsAsOf ? (
              <span className="text-xs text-fg-muted pl-agent-roster__as-of" data-testid="agent-statistics-as-of">
                统计时间：{new Date(statisticsAsOf).toLocaleString("zh-CN")}
              </span>
            ) : null}
            {listData?.meta?.runtimeConsistency === "unconfirmed" ? (
              <span className="pl-notice pl-agent-roster__runtime-unconfirmed" role="status" data-testid="agent-runtime-unconfirmed">
                权限生效状态待确认
              </span>
            ) : null}
            <div className="flex items-center gap-2 pl-agent-roster__head-buttons">
              <button
                type="button"
                className="pl-btn pl-btn--secondary"
                onClick={refreshAgents}
                disabled={listQuery.isFetching}
                data-testid="agent-refresh"
              >
                刷新
              </button>
              {!rosterUnconfigured ? (
                <button type="button" className="pl-btn pl-btn--primary notranslate" translate="no" onClick={() => setShowNew(true)}>新建 Agent</button>
              ) : null}
            </div>
          </div>
        }
      />

      {returnNotice ? (
        <div className="pl-notice pl-agent-roster__notice notranslate" translate="no" role="status" data-agent-list-return-notice="mismatch">
          {returnNotice}
        </div>
      ) : null}

      <DisplayDegradedNotice
        paths={AGENT_DEGRADED_PATHS}
        queryKeys={[queryKeys.adminAgents]}
        onRefresh={refreshAgents}
        refreshing={displayRefreshing(listQuery)}
        className="pl-agent-roster__notice"
        testId="agent-display-degraded-notice"
      />

      {listData && listQuery.isFetching ? (
        <p className="pl-notice pl-agent-roster__notice" role="status" data-testid="agent-list-refreshing">
          正在更新 <span className="notranslate" translate="no">Agent</span> 列表，已显示的内容保持不变。
        </p>
      ) : null}

      <CapacityBusyNotice query={listQuery} className="pl-agent-roster__notice" />
      <DisplayRefreshNotice query={listQuery} className="pl-agent-roster__notice" />

      {summary.auditCompleteness?.state === "partial" ? (
        <div className="pl-notice pl-agent-roster__notice" data-testid="agent-audit-partial-notice">
          当前进程观测到 {summary.auditCompleteness.pendingWrites} 条审计写入尚未完成、{summary.auditCompleteness.failedWrites} 条失败；近窗统计可能不完整。
        </div>
      ) : null}

      <div className="pl-metric-grid pl-agent-roster__metrics" data-testid="agent-metric-grid">
        {/* D1: config-class — reads the response summary; missing summary is unavailable, not page-derived */}
        <MetricCard
          label={<span><span className="notranslate" translate="no">Agent</span> 总数</span>}
          labelText="Agent 总数"
          value={rosterSummary?.agentCount ?? "—"}
          state={rosterSummary?.agentCount == null ? "unavailable" : "ok"}
          help="全名册已配置的 Agent 数量，含未启用的实例。"
          helpId="agent-count"
          testId="metric-agent-count"
        />
        <MetricCard
          label={<span>{rangeLabel}活跃 <span className="notranslate" translate="no">Agent</span></span>}
          labelText={`${rangeLabel}活跃 Agent`}
          value={activeAgentCountLast7d}
          help={`${rangeLabel}全名册中至少有一次业务调用的 Agent 数，排除协议事件与评测探针。`}
          state={usageMetricsState}
          helpId="active-agent-count"
          testId="metric-active-agent-count"
        />
        <MetricCard
          label={`${rangeLabel}业务调用量`}
          value={businessCallsLast7dTotal}
          help={`${rangeLabel}全名册的业务调用次数，排除协议事件与评测探针。`}
          state={usageMetricsState}
          helpId="business-calls"
          testId="metric-business-calls"
        />
        <PolicyDegradeMetric
          rosterAgentIds={agents.map((agent) => agent.id)}
          agentNames={Object.fromEntries(agents.map((agent) => [agent.id, agent.name]))}
        />
      </div>

      <section className="pl-panel pl-agent-roster__filter-panel">
        <div className="pl-whitelist-toolbar pl-agent-roster__toolbar" role="toolbar" aria-label="列表筛选">
          <div className="pl-whitelist-filter-area">
            <label className="grid pl-whitelist-search">
              <span>搜索</span>
              <span className="pl-search-with-slash-hint">
                <input
                  ref={searchInputRef}
                  className="pl-input pl-whitelist-search-input"
                  data-testid="agents-search-input"
                  placeholder="搜索显示名或用户 ID"
                  value={searchMirror.value}
                  onChange={(e) => {
                    setReturnNotice(null);
                    searchMirror.onChange(e.target.value);
                  }}
                  aria-label="搜索显示名或用户 ID"
                />
                <SearchSlashHint />
              </span>
            </label>
            <label className="grid pl-agent-roster__filter-field">
              <span>本页状态</span>
              <select
                className="pl-input pl-catalog-filter-select"
                value={filterEnabled}
                onChange={(e) => {
                  setReturnNotice(null);
                  setFilterEnabled(e.target.value as "all" | "enabled" | "disabled");
                }}
                aria-label="当前状态"
              >
                <option value="all">全部状态</option>
                <option value="enabled">已启用</option>
                <option value="disabled">已禁用</option>
              </select>
            </label>
            <label className="grid pl-agent-roster__filter-field">
              <span>本页角色</span>
              <select
                className="pl-input pl-catalog-filter-select"
                value={filterRole}
                onChange={(e) => {
                  setReturnNotice(null);
                  setFilterRole(e.target.value);
                }}
                aria-label="角色"
              >
                <option value="all">全部角色</option>
                <option value="unbound">未绑定角色</option>
                {roleOptions.map((role) => (
                  <option key={role} value={role} className="notranslate" translate="no">
                    {role}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid pl-agent-roster__filter-field">
              <span>本页{rangeLabel}活跃</span>
              <select
                className="pl-input pl-catalog-filter-select"
                value={filterActivity}
                onChange={(e) => {
                  setReturnNotice(null);
                  setFilterActivity(e.target.value as "all" | "business" | "connect_only" | "idle");
                }}
                aria-label={`${rangeLabel}活跃`}
                disabled={!statsFiltersUsable}
                title={!statsFiltersUsable ? "统计不可用或尚未就绪时，活跃筛选仅保留「全部」" : undefined}
                data-testid="agent-activity-filter"
              >
                <option value="all">全部</option>
                <option value="business">有业务调用</option>
                <option value="connect_only">仅连接</option>
                <option value="idle">闲置</option>
              </select>
            </label>
          </div>
          <div className="pl-whitelist-toolbar-actions">
            {isFilterActive && filtered.length > 0 && (
              <button
                type="button"
                className="pl-btn pl-btn--ghost"
                onClick={clearFilters}
                data-testid="clear-filters-btn"
              >
                清除筛选
              </button>
            )}
            <span className="pl-catalog-result-count" data-testid="agent-list-result-count">
              {listQuery.isPlaceholderData || searchPending ? "正在更新结果…" : (
                <>
                  {listPage?.total != null ? `${search ? "搜索共" : "名册共"} ${listPage.total} 条，` : ""}
                  本页匹配 {filtered.length} 条
                </>
              )}
            </span>
          </div>
        </div>
      </section>

      {filtered.length === 0 ? (
        <div className="pl-notice pl-agent-roster__empty" data-testid="agent-list-empty">
          {rosterUnconfigured ? (
            <div className="text-center py-8">
              <p className="text-fg-muted mb-4">还没有任何 <span className="notranslate" translate="no">Agent</span>。创建第一个 <span className="notranslate" translate="no">Agent</span> 以开始管理访问权限。</p>
              <button type="button" className="pl-btn pl-btn--primary notranslate" translate="no" onClick={() => setShowNew(true)}>新建 <span className="notranslate" translate="no">Agent</span></button>
            </div>
          ) : (
            <div className="text-center py-8">
              <p className="text-fg-muted mb-4">未找到符合条件的 <span className="notranslate" translate="no">Agent</span></p>
              <button type="button" className="pl-btn pl-btn--ghost" onClick={clearFilters} data-testid="clear-filters-btn-empty">清除筛选</button>
            </div>
          )}
        </div>
      ) : (
        <DataGridShell
          stickyHeader
          data-testid="agent-list-section"
          scrollTestId="agent-list-grid-scroll"
          aria-label="名册列表，可滚动"
        >
            <table
              className="pl-data-grid pl-data-table pl-agent-list-table"
              data-testid="agent-list-table"
            >
              <thead>
                <tr>
                  <SortableTh
                    columnId="name"
                    sortState={sortState}
                    onSortChange={(next) => {
                      setReturnNotice(null);
                      setSortState(next);
                    }}
                  >
                    显示名/用户 ID
                  </SortableTh>
                  <th scope="col">角色</th>
                  <th scope="col" className="notranslate" translate="no">Token</th>
                  <SortableTh
                    columnId="usageCallsLast7d"
                    sortState={sortState}
                    onSortChange={(next) => {
                      setReturnNotice(null);
                      setSortState(next);
                    }}
                    numeric
                  >
                    {`${rangeLabel}业务调用量`}
                  </SortableTh>
                  <SortableTh
                    columnId="lastBusinessSeen"
                    sortState={sortState}
                    onSortChange={(next) => {
                      setReturnNotice(null);
                      setSortState(next);
                    }}
                    numeric
                  >
                    最近业务使用
                  </SortableTh>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {sortedFiltered.map((agent) => {
                  const legacyWildcard =
                    agent.legacyWildcard;
                  const metricsUnavailable = agent.stats?.metricsState === "unavailable";
                  // Spec 189 §6 — the table reads the Default Usage layer.
                  const callsLast7d = agent.stats?.usageCallsLast7d;
                  // Agent 名册 Spec §6 —— 分档在页面派生，窗口只读响应里的 summary。
                  const bucket = classifyAgentActivity(agent, activityWindow);
                  const configuredTokens = agent.credentialSummary.configured;
                  const availableTokens = agent.credentialSummary.available;
                  const noAvailableToken = availableTokens === 0 && configuredTokens !== null && configuredTokens > 0;

                  return (
                    <tr key={agent.id} data-testid={`agent-row-${agent.id}`}>
                      <td>
                        <div className="pl-agent-list-table-name">
                          <div className="flex items-center gap-1.5">
                            <Link
                              to={`?${mergeObjectDetailSearch(searchParams, { kind: "agent", agentId: agent.id }).toString()}`}
                              className="font-medium pl-agent-list-table-name-link notranslate"
                              translate="no"
                              aria-label={`查看 ${agent.name} 的对象详情`}
                              data-testid={`agent-name-link-${agent.id}`}
                              data-agent-list-trigger="name"
                            >
                              {agent.name}
                            </Link>
                            {/* Agent 名册 Spec D4 —— 已启用不放任何状态标记；未启用只标「已禁用」。 */}
                            {!agent.enabled ? (
                              <StatusPill tone="neutral" variant="soft" size="sm">
                                已禁用
                              </StatusPill>
                            ) : null}
                          </div>
                          <span className="pl-agent-list-table-meta notranslate" translate="no">
                            {agent.id}
                          </span>
                        </div>
                      </td>
                      <td data-testid={`agent-role-line-${agent.id}`}>
                        {agent.roleResolutionError ? <span className="text-warning-strong">角色声明冲突</span> : agentRoleIds(agent).length > 0 ? (
                          <span className="inline-flex flex-wrap gap-2">
                            {agentRoleIds(agent).map((roleId) => (
                              <Link
                                key={roleId}
                                to={`/admin/roles/${encodeURIComponent(roleId)}`}
                                className="pl-agent-list-table-name-link notranslate"
                                translate="no"
                                aria-label={`查看角色 ${roleId}`}
                                data-testid={
                                  agentRoleIds(agent).length === 1
                                    ? `agent-role-link-${agent.id}`
                                    : `agent-role-link-${agent.id}-${roleId}`
                                }
                              >
                                {roleId}
                              </Link>
                            ))}
                          </span>
                        ) : (
                          <span className="text-fg-muted notranslate" translate="no">旧 ACL</span>
                        )}
                        {legacyWildcard && agentRoleIds(agent).length === 0 && (
                          <span className="pl-agent-list-table-meta notranslate" translate="no">legacy wildcard</span>
                        )}
                      </td>
                      <td data-testid={`agent-active-tokens-${agent.id}`}>
                        <div className="pl-agent-list-table-name">
                          {noAvailableToken ? (
                            <span className="text-warning-strong">
                              无可用 <span className="notranslate" translate="no">Token</span>
                            </span>
                          ) : (
                            <span className="pl-agent-list-table-num">可用 {availableTokens??"—"}</span>
                          )}
                          <span className="pl-agent-list-table-meta">配置 {configuredTokens??"—"}</span>
                        </div>
                      </td>
                      <td data-testid={`agent-calls-7d-${agent.id}`}>
                        <div className="pl-agent-list-table-name">
                          <span className="pl-agent-list-table-num">
                            {bucket === "unknown" ? "—" : callsLast7d}
                          </span>
                          {metricsUnavailable ? (
                            <span className="pl-agent-list-table-meta" data-testid={`agent-metrics-unavailable-${agent.id}`}>数据不可用</span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        {bucket === "unknown" ? (
                          <span className="text-fg-muted">—</span>
                        ) : (
                          <>
                            <LastSeen
                              lastSeen={agent.stats?.lastBusinessSeen}
                              emptyLabel="未使用"
                              ariaPrefix="最近业务使用"
                            />
                            {/* Agent 名册 Spec D6 —— 仅连接是次级文字，不上 warning 色。 */}
                            {bucket === "connect_only" ? (
                              <span className="text-fg-muted"> · 仅连接</span>
                            ) : null}
                          </>
                        )}
                      </td>
                      <td>
                        <div className="pl-agent-list-row-actions">
                          <Link
                            to={`/admin/agents/${agent.id}`}
                            className="pl-row-action-link"
                            data-agent-list-trigger="edit"
                            onClick={(event) => {
                              if (!isUnmodifiedPrimaryClick(event)) return;
                              const source = captureAgentListSourceFromActive(identity, agent.id, "edit");
                              if (!source) return;
                              event.preventDefault();
                              navigate(`/admin/agents/${encodeURIComponent(agent.id)}`, {
                                state: { [AGENT_LIST_SOURCE_STATE_KEY]: source.token }
                              });
                            }}
                          >
                            编辑
                          </Link>
                          <RowMoreMenu
                            ariaLabel={`${agent.name} 更多操作`}
                            items={[
                              {
                                kind: "link",
                                label: "查看权限",
                                href: `/admin/agents/${encodeURIComponent(agent.id)}?tab=permissions`,
                                testId: `agent-permissions-link-${agent.id}`
                              },
                              {
                                kind: "action",
                                label: "查看日志",
                                onSelect: () => navigate(`/admin/audit?user=${agent.id}`)
                              }
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
        </DataGridShell>
      )}
      {listData ? (
        <AdminListPagination
          page={listPage}
          onPageChange={setPage}
          testId="agent-list-pagination"
          busy={listQuery.isFetching || searchPending}
        />
      ) : null}

      {showNew && (
        <NewAgentModal
          onClose={() => setShowNew(false)}
          onCreated={(id) => {
            setShowNew(false);
            void cancelAndInvalidateQueries(queryClient, queryKeys.adminAgents);
            void cancelAndInvalidateQueries(queryClient, ["admin", "roles", "list-page"]);
            navigate(`/admin/agents/${id}?tab=tokens`);
          }}
        />
      )}
    </div>
  );
}
