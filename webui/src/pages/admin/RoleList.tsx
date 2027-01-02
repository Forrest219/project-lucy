import { useMemo, useState, type ReactNode } from "react";
import { useUrlMirroredField } from "../../lib/useUrlMirroredField";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { DISPLAY_REGION_PATHS, formatListLoadError } from "../../lib/displayQueryOptions";
import { AdminListPagination } from "../../components/AdminListPagination";
import { parseAdminListPageParam } from "../../lib/adminListPagination";
import { adminRolesListQueryOptions, type RolesListPageResponse } from "../../lib/adminGovernanceListQueries";
import { useDebouncedStringTuple, useStablePage } from "../../lib/useDebouncedSearchValue";
import { DisplayDegradedNotice, displayRefreshing } from "../../components/DisplayDegradedNotice";
import { apiGet } from "../../lib/apiClient";
import type { McpToolsResponse, Role } from "../../lib/types";
import {
  buildToolNameIndex,
  groupToolsByCapability,
  listToolFilterOptions,
  matchesCapabilityFilter,
} from "../../lib/mcpToolNames";
import { PageHeader } from "../../components/PageHeader";
import { AsyncRegion, asyncStatus } from "../../components/ui";
import { CapacityBusyNotice } from "../../components/CapacityBusyNotice";
import { MetricCard } from "../../components/MetricCard";
import { RoleDeleteBlockedNotice } from "../../components/RoleDeleteBlockedNotice";
import { buildObjectDetailSearch } from "../../lib/objectDetail";
import { isDeleteProtectedRole } from "../../lib/lucyAdminRole";
import { canCopyControlPlaneRole } from "../../lib/lucyConfigRole";
import { useAuthOptional } from "../../lib/auth";
import { roleDeleteBlockedMessage } from "../../lib/roleDeleteBlock";
import { RowMoreMenu } from "../../components/RowMoreMenu";

type RolesResponse = RolesListPageResponse;

type SourceFilter = "formal" | "in-use" | "needs-repair" | "unused" | "templates";

const FILTER_OPTIONS: Array<{ value: SourceFilter; label: string }> = [
  { value: "formal", label: "全部正式 Role" },
  { value: "in-use", label: "使用中" },
  { value: "needs-repair", label: "待修复" },
  { value: "unused", label: "未引用" },
  { value: "templates", label: "参考模板" }
];

const METRIC_ITEMS: Array<{
  label: string;
  help: ReactNode;
  hint: string;
  valueKey: keyof RoleSummary;
  testId: string;
  helpId: string;
}> = [
  {
    label: "Role 总数",
    help: <>统计正式 <span className="notranslate" translate="no">Role</span>（写入 access 配置、非参考模板）的数量。</>,
    hint: "正式 Role（不含参考模板）",
    valueKey: "formalCount",
    testId: "metric-role-count",
    helpId: "role-count"
  },
  {
    label: "使用中",
    help: <>至少被 1 个 <span className="notranslate" translate="no">Agent</span> 引用的正式 <span className="notranslate" translate="no">Role</span> 数量。</>,
    hint: "至少 1 个 Agent 引用",
    valueKey: "inUseCount",
    testId: "metric-in-use",
    helpId: "in-use"
  },
  {
    label: "未引用",
    help: <>正式 <span className="notranslate" translate="no">Role</span> 中尚未绑定任何 <span className="notranslate" translate="no">Agent</span> 的数量。</>,
    hint: "正式 Role 暂无 Agent 绑定",
    valueKey: "unusedFormalCount",
    testId: "metric-unused",
    helpId: "unused"
  },
  {
    label: "解析异常",
    help: <>正式 <span className="notranslate" translate="no">Role</span> 权限解析失败的数量；请用筛选「待修复」查看，不在此卡点击筛选。</>,
    hint: "正式 Role 权限解析失败",
    valueKey: "needsRepairCount",
    testId: "metric-invalid",
    helpId: "invalid"
  }
];

function formatConfigUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    hourCycle: "h23"
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")} ${value("hour")}:${value("minute")}`;
}

// ─── Role status terminology helpers (M57 / Spec 76) ──────────────────────────
//
// 这些 helper 把 API 暴露的英文/技术字段映射为产品级中文术语，保证列表页里
// 不会出现裸「template / invalid / in use」，也不会把 invalid 误译为
// 「已停用」或「禁用」。要新增状态时必须走这里，禁止在 JSX 里直接写字面量。

export function roleStatusBadges(role: Role): Array<{ key: string; label: string; tone: string; testId?: string }> {
  const badges: Array<{ key: string; label: string; tone: string; testId?: string }> = [];
  if (role.source === "template") {
    badges.push({ key: "source-template", label: "参考模板", tone: "neutral" });
  } else {
    badges.push({ key: "source-yaml", label: "正式", tone: "done" });
  }
  // REQ-0161 — 携带控制面授权（allow.ops）的行可辨认；复制该类 Role 仅所有者可用。
  if (role.carriesOps) {
    badges.push({ key: "carries-ops", label: "控制面授权", tone: "neutral", testId: `role-status-${role.id}-ops` });
  }
  if (role.invalid) {
    badges.push({
      key: "invalid",
      label: "待修复",
      tone: "danger",
      testId: `role-status-${role.id}-invalid`
    });
  }
  if (role.source === "yaml" && (role.usageCount ?? 0) > 0) {
    badges.push({
      key: "in-use",
      label: "使用中",
      tone: "included",
      testId: `role-status-${role.id}-in-use`
    });
  }
  return badges;
}

export type RoleSummary = {
  formalCount: number;
  inUseCount: number;
  needsRepairCount: number;
  unusedFormalCount: number;
  templateCount: number;
};

export function summarizeRoles(roles: Role[]): RoleSummary {
  let formalCount = 0;
  let inUseCount = 0;
  let needsRepairCount = 0;
  let unusedFormalCount = 0;
  let templateCount = 0;
  for (const role of roles) {
    if (role.source === "template") {
      templateCount += 1;
      continue;
    }
    // Formal (yaml) only — Spec 76 hard rule
    formalCount += 1;
    const inUse = (role.usageCount ?? 0) > 0;
    if (inUse) inUseCount += 1;
    if (role.invalid) {
      needsRepairCount += 1;
    } else if (!inUse) {
      unusedFormalCount += 1;
    }
  }
  return { formalCount, inUseCount, needsRepairCount, unusedFormalCount, templateCount };
}

function badgeClass(tone: string): string {
  switch (tone) {
    case "done":
      return "pl-status-done";
    case "included":
      return "pl-status-included";
    case "danger":
      return "pl-status-validation_failed";
    case "neutral":
    default:
      return "pl-status-partial";
  }
}

export function RoleList() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const auth = useAuthOptional();
  // REQ-0161 §5.3 — 运维无法发起控制面写复制（服务端仍是最终口径：403 OWNER_REQUIRED）。
  // 会话身份未就绪前同样视为受限。
  const controlPlaneCopyRestricted = auth ? (auth.loading || !canCopyControlPlaneRole(auth.status)) : false;
  const page = parseAdminListPageParam(searchParams.get("page"));
  const search = searchParams.get("search") ?? "";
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
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("formal");
  const [connectionFilter, setConnectionFilter] = useState("");
  const [toolFilter, setToolFilter] = useState("");
  const [tableFilter, setTableFilter] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const includeTemplates = sourceFilter === "templates";
  // REQ-0145 v1.1 — table filtering is resolved server-side: list rows no
  // longer carry sourceNames, so the client cannot match on them.
  const tableQuery = tableFilter.trim();
  const [debouncedSearch, debouncedTableQuery] = useDebouncedStringTuple([
    search,
    tableQuery
  ] as const);
  const listPending = search !== debouncedSearch || tableQuery !== debouncedTableQuery;
  const queryPage = useStablePage(page, listPending);
  const rolesQuery = useQuery({
    ...adminRolesListQueryOptions({
      page: queryPage,
      includeTemplates,
      search: debouncedSearch,
      table: debouncedTableQuery
    }),
    placeholderData: (previous) => previous
  });
  const { data, isFetching, failureCount, error, refetch } = rolesQuery;
  // REQ-0378 — read-only tool-name projection from the server. Failure keeps
  // the raw names and never blocks the list or any save path.
  const mcpToolsQuery = useQuery({
    queryKey: ["admin", "mcp-tools"],
    queryFn: () => apiGet<McpToolsResponse>("/api/admin/mcp-tools"),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const toolIndex = useMemo(
    () =>
      buildToolNameIndex(mcpToolsQuery.data?.tools ?? [], mcpToolsQuery.data?.capabilities, {
        mappingVersion: mcpToolsQuery.data?.mappingVersion ?? null,
        supportedToolModes: mcpToolsQuery.data?.supportedToolModes
      }),
    [mcpToolsQuery.data]
  );

  const roles = data?.roles ?? [];
  const listPage = data?.page;
  const summary = useMemo(() => summarizeRoles(roles), [roles]);

  const setPage = (nextPage: number) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextPage <= 1) next.delete("page");
      else next.set("page", String(nextPage));
      return next;
    });
  };

  const resetListPage = () => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("page");
      return next;
    });
  };

  const connectionOptions = useMemo(
    () => [...new Set(roles.flatMap((role) => role.connections))].sort(),
    [roles]
  );
  const toolOptions = useMemo(
    () => listToolFilterOptions(roles.flatMap((role) => role.tools), toolIndex),
    [roles, toolIndex]
  );

  const filtered = useMemo(() => {
    // REQ-0145 v1.1 — table filtering moved server-side via the `table`
    // query param; remaining filters stay client-side on this page.
    return roles.filter((role) => {
      if (connectionFilter && !role.connections.includes(connectionFilter)) return false;
      if (toolFilter && !matchesCapabilityFilter(role.tools, toolFilter, toolIndex)) return false;
      switch (sourceFilter) {
        case "in-use":
          return role.source === "yaml" && (role.usageCount ?? 0) > 0;
        case "needs-repair":
          return role.source === "yaml" && role.invalid;
        case "unused":
          return role.source === "yaml" && !role.invalid && (role.usageCount ?? 0) === 0;
        case "templates":
          return role.source === "template";
        case "formal":
        default:
          return role.source === "yaml";
      }
    });
  }, [roles, sourceFilter, connectionFilter, toolFilter, toolIndex]);

  const filterLabel = FILTER_OPTIONS.find((opt) => opt.value === sourceFilter)?.label ?? sourceFilter;
  const capabilityActive = Boolean(connectionFilter || toolFilter || tableQuery);
  const hasActiveFilters = Boolean(search.trim() || sourceFilter !== "formal" || capabilityActive);
  const advancedFilterCount =
    Number(Boolean(connectionFilter)) +
    Number(Boolean(toolFilter)) +
    Number(Boolean(tableQuery));
  // REQ-0145 v1.1 — table 筛选在服务端完成，未解析 sourceNames 的 Role 不会进入
  // 按表筛选结果，客户端不再推断「部分 Role 无法解析表范围」。

  const degradedNotice = (
    <DisplayDegradedNotice
      paths={[DISPLAY_REGION_PATHS.roles]}
      queryKeys={[["admin", "roles"]]}
      onRefresh={() => refetch()}
      refreshing={displayRefreshing({ isFetching, failureCount })}
      testId="role-list-display-degraded-notice"
    />
  );

  if (!data) {
    return (
      <div className="pl-page-stack">
        <PageHeader
          title="角色权限"
          description={
            <>
              管理授权角色（给{" "}
              <span className="notranslate" translate="no">
                Agent
              </span>{" "}
              的权限包）、连接授权与工具边界。
            </>
          }
        />
        {degradedNotice}
        <CapacityBusyNotice query={rolesQuery} />
        <AsyncRegion
          status={asyncStatus(rolesQuery)}
          label="角色列表"
          error={error ? new Error(formatListLoadError(error)) : undefined}
          onRetry={() => void refetch()}
          minHeight={320}
        />
      </div>
    );
  }

  function handleDelete(role: Role) {
    navigate(`/admin/roles/${encodeURIComponent(role.id)}?mode=delete`);
  }

  function clearFilters() {
    // One URL write (same shape as AgentList): avoid a second setSearchParams
    // from resetListPage racing and leaving `search` stuck in the query string.
    searchMirror.reset("");
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("search");
    nextParams.delete("page");
    setSearchParams(nextParams, { replace: true });
    setSourceFilter("formal");
    setConnectionFilter("");
    setToolFilter("");
    setTableFilter("");
    setAdvancedOpen(false);
  }

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="角色权限"
        description={
          <>
            管理<strong>授权角色</strong>（给{" "}
            <span className="notranslate" translate="no">
              Agent
            </span>{" "}
            的权限包）：数据库连接、数据表与{" "}
            <span className="notranslate" translate="no">MCP</span> 工具授权范围。站点角色（
            <span className="notranslate" translate="no">
              Admin
            </span>
            ／
            <span className="notranslate" translate="no">
              Ops
            </span>
            ）在登录账户页配置，二者不是同一概念。
          </>
        }
        actions={
          <Link to="/admin/roles/new" className="pl-btn pl-btn--primary text-sm">
            新建 Role
          </Link>
        }
      />

      {degradedNotice}

      {data && isFetching ? (
        <p className="pl-notice" role="status" data-testid="role-list-refreshing">
          正在更新角色列表，已显示的内容保持不变。
        </p>
      ) : null}

      <div className="pl-metric-grid" data-testid="role-metric-grid">
        {METRIC_ITEMS.map((metric) => (
          <MetricCard
            key={metric.label}
            label={metric.label}
            value={summary[metric.valueKey]}
            help={metric.help}
            subValue={metric.hint}
            helpId={metric.helpId}
            testId={metric.testId}
          />
        ))}
      </div>

      {summary.needsRepairCount > 0 ? (
        <p className="text-xs text-fg-muted" data-testid="role-invalid-notice">
          有 {summary.needsRepairCount} 个正式 Role 解析异常，可通过筛选「待修复」查看。
        </p>
      ) : null}

      <div className="pl-admin-filterbar flex flex-wrap gap-2">
        <input
          className="pl-input flex-1 min-w-[12rem]"
          placeholder="按标识 / 说明 / 连接 / 工具 / 表名搜索"
          value={searchMirror.value}
          onChange={(e) => searchMirror.onChange(e.target.value)}
          aria-label="搜索 role"
        />
        <select
          className="pl-input w-40"
          value={sourceFilter}
          onChange={(e) => {
            setSourceFilter(e.target.value as SourceFilter);
            resetListPage();
          }}
          aria-label="筛选角色范围"
        >
          {FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="pl-btn pl-btn--ghost text-sm"
          aria-expanded={advancedOpen}
          aria-controls="role-advanced-filters"
          data-testid="role-advanced-filters-toggle"
          onClick={() => setAdvancedOpen((open) => !open)}
        >
          {advancedOpen
            ? advancedFilterCount > 0
              ? `收起高级（${advancedFilterCount}）`
              : "收起高级"
            : advancedFilterCount > 0
              ? `高级筛选（${advancedFilterCount}）`
              : "高级筛选"}
        </button>
        {hasActiveFilters ? (
          <button
            type="button"
            className="pl-btn pl-btn--ghost text-sm"
            data-testid="role-clear-filters"
            onClick={clearFilters}
          >
            清除筛选
          </button>
        ) : null}
      </div>

      {advancedOpen ? (
        <div
          id="role-advanced-filters"
          className="pl-admin-filterbar flex flex-wrap gap-2"
          role="group"
          aria-label="高级筛选"
          data-testid="role-advanced-filters"
        >
          <select
            className="pl-input w-44"
            value={connectionFilter}
            onChange={(e) => setConnectionFilter(e.target.value)}
            aria-label="按连接筛选"
            data-testid="role-filter-connection"
          >
            <option value="">全部连接</option>
            {connectionOptions.map((id) => (
              <option key={id} value={id} className="notranslate" translate="no">
                {id}
              </option>
            ))}
          </select>
          <select
            className="pl-input w-48 notranslate"
            translate="no"
            value={toolFilter}
            onChange={(e) => setToolFilter(e.target.value)}
            aria-label="按 MCP 工具筛选"
            data-testid="role-filter-tool"
          >
            <option value="" className="notranslate" translate="no">
              全部 MCP 工具
            </option>
            {toolOptions.map((option) => (
              <option key={option.value} value={option.value} title={option.recordedKeys.join(", ")}>
                {option.label}
              </option>
            ))}
          </select>
          <input
            className="pl-input w-44"
            placeholder="按表名筛选"
            value={tableFilter}
            onChange={(e) => setTableFilter(e.target.value)}
            aria-label="按表筛选"
            data-testid="role-filter-table"
          />
        </div>
      ) : null}

      {hasActiveFilters && (
        <div className="text-xs text-fg-muted" data-testid="role-current-filter">
          当前筛选：{filterLabel}
          {search.trim() ? ` · 搜索 ${search.trim()}` : ""}
          {connectionFilter ? ` · 连接 ${connectionFilter}` : ""}
          {toolFilter ? (
            <>
              {" · 工具 "}
              <span className="notranslate" translate="no">{toolFilter}</span>
            </>
          ) : null}
          {tableQuery ? ` · 表 ${tableQuery}` : ""}
          （本页 {filtered.length} / 筛选后共 {listPage?.total ?? filtered.length}
          {connectionFilter || toolFilter || tableQuery ? "；高级筛选仅作用于本页" : ""}）
          {sourceFilter === "needs-repair" && filtered.length === 0 && !search.trim() && !capabilityActive
            ? " · 没有正式 Role 待修复"
            : null}
          {filtered.length === 0 && tableQuery
            ? " · 没有匹配当前表条件的 Role"
            : null}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="pl-notice">
          {roles.length === 0 && !hasActiveFilters ? (
            <div className="text-center py-8">
              <p className="text-fg-muted mb-4">
                还没有任何 role。创建第一个 role 以开始管理{" "}
                <span className="notranslate" translate="no">Agent</span> 权限边界。
              </p>
              <Link to="/admin/roles/new" className="pl-btn pl-btn--primary text-sm">
                新建第一个 Role
              </Link>
            </div>
          ) : (
            <div className="text-center py-8">
              <p className="text-fg-muted mb-4">
                {sourceFilter === "needs-repair" && !search.trim() && !capabilityActive
                  ? "没有正式 Role 待修复"
                  : tableQuery
                    ? "没有匹配当前表条件的 Role"
                    : "没有匹配的 Role"}
              </p>
              {hasActiveFilters ? (
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost text-sm"
                  data-testid="role-clear-filters-empty"
                  onClick={clearFilters}
                >
                  清除筛选
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : (
        <>
          <section className="pl-data-grid-frame" data-testid="role-list-section">
            <div className="pl-data-grid-scroll">
              <table className="pl-data-grid pl-data-table pl-role-list-table" data-testid="role-list-table">
                <thead>
                  <tr>
                    <th scope="col">序号</th>
                    <th scope="col">角色 ID / 说明</th>
                    <th scope="col">状态 / 来源</th>
                    <th scope="col">数据范围</th>
                    <th scope="col">
                      <span className="notranslate" translate="no">MCP</span> 工具
                    </th>
                    <th scope="col">
                      引用 <span className="notranslate" translate="no">Agent</span>
                    </th>
                    <th scope="col">配置写入时间</th>
                    <th scope="col">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((role, index) => {
                    const isTemplate = role.source === "template";
                    const deleteProtected = isDeleteProtectedRole(role.id);
                    const inUse = (role.usageCount ?? 0) > 0;
                    const badges = roleStatusBadges(role);
                    const connectionsCount = role.connections?.length ?? 0;
                    const toolsCount = role.tools?.length ?? 0;
                    const toolGroups = groupToolsByCapability(role.tools ?? [], toolIndex);
                    const mappedToolCount = toolGroups.filter((group) => group.capabilityId !== null).length;
                    const unmappedToolCount = toolGroups.filter((group) => group.capabilityId === null).length;

                    return (
                      <tr key={role.id} data-testid={`role-row-${role.id}`}>
                        <td className="pl-agent-list-table-num" data-testid={`role-row-index-${role.id}`}>
                          {index + 1}
                        </td>
                        <td>
                          <div className="grid gap-0.5 min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <Link
                                to={buildObjectDetailSearch({ kind: "role", roleId: role.id })}
                                className="font-medium text-accent hover:underline notranslate break-all min-w-0"
                                translate="no"
                                data-testid={`role-id-link-${role.id}`}
                              >
                                {role.id}
                              </Link>
                            </div>
                            {role.description ? (
                              <span className="text-xs text-fg-muted line-clamp-1 break-all">{role.description}</span>
                            ) : null}
                          </div>
                        </td>
                        <td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {badges.map((badge) => (
                              <span
                                key={badge.key}
                                className={`pl-status-badge whitespace-nowrap shrink-0 ${badgeClass(badge.tone)}`}
                                data-testid={badge.testId}
                              >
                                {badge.label}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="text-xs text-fg-muted">
                          {role.sourceCount} 个 source · {connectionsCount} 个 conn
                        </td>
                        <td className="text-xs">
                          <div className="grid gap-1">
                            <span
                              className="notranslate"
                              translate="no"
                              data-testid={`role-allowed-tools-count-${role.id}`}
                            >
                              {toolIndex.hasCapabilityMetadata
                                ? `${mappedToolCount} 个能力 · ${toolsCount} 个配置项${unmappedToolCount > 0 ? ` · ${unmappedToolCount} 个未映射` : ""}`
                                : `${toolsCount} 个`}
                            </span>
                            {toolIndex.hasCapabilityMetadata && toolGroups.length > 0 ? (
                              <div
                                className="flex flex-wrap gap-1"
                                data-testid={`role-tool-chips-${role.id}`}
                              >
                                {toolGroups.map((group) => (
                                  <span
                                    key={group.key}
                                    className="notranslate rounded border border-border-default px-1 py-0.5 font-mono text-[11px] text-fg-muted"
                                    translate="no"
                                    title={group.recordedKeys.join(", ")}
                                    data-config-keys={group.recordedKeys.join(",")}
                                  >
                                    {group.primaryName}
                                    {group.configItemCount > 1 ? ` ×${group.configItemCount}` : ""}
                                    {group.isUnmapped ? "（未映射）" : ""}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </td>
                        <td className="text-xs">
                          <span className="notranslate" translate="no">
                            {role.usageCount ?? 0} 个
                          </span>
                          {inUse && (role.users?.length ?? 0) > 0 ? (
                            <span className="text-fg-muted ml-1 notranslate" translate="no">
                              ({role.users!.map((u) => u.name || u.id).slice(0, 2).join(", ")}
                              {role.users!.length > 2 ? `...` : ""})
                            </span>
                          ) : null}
                        </td>
                        <td className="text-xs text-fg-muted notranslate" translate="no">
                          {isTemplate ? "内置模板" : role.configUpdatedAt ? formatConfigUpdatedAt(role.configUpdatedAt) : "—"}
                        </td>
                        <td>
                          <div className="flex items-center gap-1">
                            <Link
                              to={`/admin/roles/${encodeURIComponent(role.id)}`}
                              className="pl-btn pl-btn--ghost text-xs"
                            >
                              {isTemplate ? "查看" : "编辑"}
                            </Link>
                            <RowMoreMenu
                              ariaLabel={`${role.id} 的更多操作`}
                              items={[
                                // REQ-0161 §5.3 — 携带控制面授权的行：运维可辨认但
                                // 不能发起写复制；其余行沿用既有复制入口。
                                controlPlaneCopyRestricted && role.carriesOps === true
                                  ? {
                                      kind: "action" as const,
                                      label: "基于此新建",
                                      testId: `role-menu-copy-${role.id}`,
                                      disabled: true,
                                      disabledReason: "需所有者",
                                      onSelect: () => undefined,
                                      onBlocked: () => {
                                        toast.message("该 Role 携带控制面授权，仅所有者可发起复制。可请所有者复制为正式配置运维 Role。");
                                      }
                                    }
                                  : {
                                      kind: "link" as const,
                                      label: "基于此新建",
                                      href: `/admin/roles/${encodeURIComponent(role.id)}?mode=copy`,
                                      testId: `role-menu-copy-${role.id}`
                                    },
                                ...(isTemplate || deleteProtected
                                  ? []
                                  : [
                                      {
                                        kind: "action" as const,
                                        label: "删除",
                                        testId: `role-menu-delete-${role.id}`,
                                        disabled: inUse,
                                        disabledReason: inUse ? roleDeleteBlockedMessage(role.users) : undefined,
                                        onBlocked: inUse
                                          ? () => {
                                              toast.message(
                                                <RoleDeleteBlockedNotice users={role.users} className="text-sm leading-5 text-fg-default" />
                                              );
                                            }
                                          : undefined,
                                        onSelect: () => handleDelete(role)
                                      }
                                    ])
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
          <AdminListPagination
            page={listPage}
            onPageChange={setPage}
            testId="role-list-pagination"
            busy={isFetching || listPending}
          />
          {!hasActiveFilters ? (
            <p className="text-xs text-fg-muted" data-testid="role-list-total">
              筛选后共 {listPage?.total ?? filtered.length} 个 Role；页头指标基于本页数据。
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
