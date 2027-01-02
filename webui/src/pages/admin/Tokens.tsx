import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CapacityBusyNotice } from "../../components/CapacityBusyNotice";
import { toast } from "sonner";
import { apiGet, apiDelete } from "../../lib/apiClient";
import { useUrlMirroredField } from "../../lib/useUrlMirroredField";
import { SearchSlashHint, useSlashFocusSearch } from "../../lib/slashFocusSearch";
import type { TokensResponse, TokenInventoryItem } from "../../lib/types";
import { PageHeader } from "../../components/PageHeader";
import { MetricCard } from "../../components/MetricCard";
import { RenewTokenDialog } from "../../components/admin/RenewTokenDialog";
import {
  AsyncRegion,
  asyncStatus,
  ConfirmDialog,
  DataGridShell,
  EmptyState,
  SortableTh,
  sortByDataGridState,
  useDataGridSortState
} from "../../components/ui";
import { formatLastSeen } from "./AgentList";
import { Trash2 } from "lucide-react";
import { queryKeys } from "../../lib/queryKeys";
import { cancelAndInvalidateQueries } from "../../lib/queryInvalidation";
import { AdminListPagination } from "../../components/AdminListPagination";
import { parseAdminListPageParam } from "../../lib/adminListPagination";
import { adminTokensListQueryOptions } from "../../lib/adminGovernanceListQueries";
import { useDebouncedSearchValue, useStablePage } from "../../lib/useDebouncedSearchValue";

export function Tokens() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const search = searchParams.get("search") ?? "";
  const filterAgent = searchParams.get("agent") ?? "all";
  const filterStatus = searchParams.get("status") ?? "all";
  const page = parseAdminListPageParam(searchParams.get("page"));
  const debouncedSearch = useDebouncedSearchValue(search);
  const searchPending = search !== debouncedSearch;
  const queryPage = useStablePage(page, searchPending);

  // ── 局部状态镜像（Spec §5.2／§5.3）──────────────────────────────────────
  // 搜索框的 `value` 由本地 state 驱动，URL 作为下游事实源跟随。
  //
  // ★ 搜索框**不复用** `updateParam` 里的 `value !== "all"` 清空哨兵——那个哨兵
  // 只适用于下拉框。文本 `all` 必须是普通文本：留在输入框里，也留在 `search`
  // 参数里（Spec §5.2 写入契约、SC-23）。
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

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  useSlashFocusSearch(searchInputRef);

  const [revokingToken, setRevokingToken] = useState<{
    userId: string;
    name: string;
    label: string;
    device: string;
  } | null>(null);
  const [renewingToken, setRenewingToken] = useState<{ userId: string; label: string } | null>(null);

  const tokensQuery = useQuery({
    ...adminTokensListQueryOptions({
      page: queryPage,
      search: debouncedSearch,
      agent: filterAgent,
      status: filterStatus
    }),
    placeholderData: (previous) => previous
  });
  const { data, error } = tokensQuery;

  const revokeMutation = useMutation({
    mutationFn: ({ userId, label }: { userId: string; label: string }) =>
      apiDelete<{ written: boolean; revokedAt: string }>(
        `/api/admin/agents/${encodeURIComponent(userId)}/tokens/${encodeURIComponent(label)}`
      ),
    onSuccess: () => {
      toast.success("Token 凭据已成功吊销");
      setRevokingToken(null);
      void cancelAndInvalidateQueries(queryClient, ["admin", "tokens"]);
      void cancelAndInvalidateQueries(queryClient, queryKeys.adminAgents);
    },
    onError: (err: Error) => {
      toast.error(`吊销失败：${err.message}`);
    }
  });

  const updateParam = (key: string, value: string) => {
    // 函数式更新：从 prev 拷贝后再改本字段，禁止闭包快照（Spec §5.2 写入契约）。
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value && value !== "all") {
        next.set(key, value);
      } else {
        next.delete(key);
      }
      next.delete("page");
      return next;
    });
  };

  const setPage = (nextPage: number) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextPage <= 1) next.delete("page");
      else next.set("page", String(nextPage));
      return next;
    });
  };

  const tokens = data?.tokens ?? [];
  const listPage = data?.page;
  const stats = data?.stats ?? {
    totalTokens: 0,
    availableTokens: 0,
    activeLast7dTokens: 0,
    expiringSoonTokens: 0,
    expiredTokens: 0
  };

  const [sortState, setSortState] = useDataGridSortState();
  const sortedTokens = useMemo(
    () =>
      sortByDataGridState(tokens, sortState, (token, columnId) => {
        if (columnId === "label") return token.label;
        if (columnId === "last_business_use") return token.last_business_use ?? null;
        if (columnId === "expires_at") return token.expires_at ?? null;
        return null;
      }),
    [tokens, sortState]
  );

  const agentOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tokens) {
      if (!map.has(t.agent.id)) {
        map.set(t.agent.id, t.agent.name || t.agent.id);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [tokens]);

  function getExpiryDisplay(expiresAt: string | null, status: TokenInventoryItem["status"]) {
    if (!expiresAt) {
      return { text: "存量永不过期，需轮换", badgeClass: "text-warning-strong font-medium", isExpired: false };
    }
    const ts = Date.parse(expiresAt);
    if (Number.isNaN(ts)) {
      return { text: expiresAt, badgeClass: "text-fg-muted", isExpired: false };
    }
    const now = Date.now();
    const diff = ts - now;
    const isExpired = diff <= 0;
    const daysLeft = Math.ceil(diff / (24 * 60 * 60 * 1000));

    if (isExpired || status === "expired") {
      return { text: `已过期 (${new Date(ts).toLocaleDateString("zh-CN")})`, badgeClass: "text-danger-strong font-medium", isExpired: true };
    }
    if (daysLeft <= 30) {
      return { text: `${daysLeft} 天后到期 (${new Date(ts).toLocaleDateString("zh-CN")})`, badgeClass: "text-warning-strong font-medium", isExpired: false };
    }
    return { text: new Date(ts).toLocaleDateString("zh-CN"), badgeClass: "text-fg-body", isExpired: false };
  }

  return (
    <div className="pl-page-stack">
      <PageHeader
        title={<><span className="notranslate" translate="no">Token</span> 凭据</>}
        breadcrumbs={["访问治理", "Token 凭据"]}
        description={
          <>
            全局查看、签发与定向吊销 <span className="notranslate" translate="no">Agent</span> 访问凭据。推荐一台客户端安装使用一个 <span className="notranslate" translate="no">Token</span>。
          </>
        }
        actions={
          <Link
            to="/admin/tokens/new"
            className="pl-btn pl-btn--primary"
            data-testid="create-token-btn"
          >
            签发新 <span className="notranslate" translate="no">Token</span>
          </Link>
        }
      />

      {/* KPI Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 notranslate" translate="no" data-testid="token-kpis">
        <MetricCard
          helpId="kpi-available-tokens"
          label={<span>可用 <span className="notranslate" translate="no">Token</span></span>}
          labelText="可用 Token"
          value={stats.availableTokens}
          help={<span>当前处于启用状态且尚未过期的 <span className="notranslate" translate="no">Token</span> 总数。</span>}
          subValue={`全系统共配置 ${stats.totalTokens} 个`}
        />
        <MetricCard
          helpId="kpi-active-tokens"
          label={<span>近 7 天业务活跃 <span className="notranslate" translate="no">Token</span></span>}
          labelText="近 7 天业务活跃 Token"
          value={stats.activeLast7dTokens}
          help={<span>最近 7 天内至少有一次默认用量业务调用的 <span className="notranslate" translate="no">Token</span> 数量；排除协议事件与默认视图排除的评测探针（<span className="notranslate" translate="no">Spec 189</span>）。</span>}
          subValue="按业务调用判定"
        />
        <MetricCard
          helpId="kpi-expiring-tokens"
          label={<span>30 天内到期</span>}
          labelText="30 天内到期"
          value={stats.expiringSoonTokens}
          help={<span>即将于 30 天内到期的可用 <span className="notranslate" translate="no">Token</span>，建议提前续期或换签。</span>}
          tone={stats.expiringSoonTokens > 0 ? "warning" : undefined}
          subValue={stats.expiringSoonTokens > 0 ? "需关注续期或换签" : "无近期到期"}
        />
        <MetricCard
          helpId="kpi-expired-tokens"
          label={<span>已过期 / 停用</span>}
          labelText="已过期 / 停用"
          value={stats.expiredTokens}
          help={<span>已过期的 <span className="notranslate" translate="no">Token</span> 可由管理员续期恢复；已吊销的不可续期。</span>}
          tone={stats.expiredTokens > 0 ? "danger" : undefined}
          subValue="可续期或吊销"
        />
      </div>

      {/* Search and Filters */}
      <div className="pl-card grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            <span className="pl-search-with-slash-hint">
              <input
                ref={searchInputRef}
                type="search"
                className="pl-input max-w-xs text-sm notranslate"
                translate="no"
                data-testid="tokens-search-input"
                placeholder="搜索 Token 标签、备注、Agent、客户端…"
                value={searchMirror.value}
                onChange={(e) => searchMirror.onChange(e.target.value)}
                aria-label="搜索 Token"
              />
              <SearchSlashHint />
            </span>
            {agentOptions.length > 0 && (
              <select
                className="pl-input max-w-[180px] text-sm notranslate"
                translate="no"
                value={filterAgent}
                onChange={(e) => updateParam("agent", e.target.value)}
                aria-label="按 Agent 筛选"
              >
                <option value="all" className="notranslate" translate="no">全部 Agent</option>
                {agentOptions.map((opt) => (
                  <option key={opt.id} value={opt.id} className="notranslate" translate="no">
                    {opt.name} ({opt.id})
                  </option>
                ))}
              </select>
            )}
            <select
              className="pl-input max-w-[150px] text-sm notranslate"
              translate="no"
              value={filterStatus}
              onChange={(e) => updateParam("status", e.target.value)}
              aria-label="按状态筛选"
            >
              <option value="all">全部状态</option>
              <option value="available">可用</option>
              <option value="expired">已过期</option>
              <option value="agent_disabled" className="notranslate" translate="no">Agent 已停用</option>
            </select>
          </div>
          <span className="text-xs text-fg-muted shrink-0" data-testid="tokens-list-total">
            筛选后共 {listPage?.total ?? tokens.length} 条凭据
          </span>
        </div>

        {/* High Density Token Inventory Table */}
        {data && tokensQuery.isFetching ? (
          <p className="pl-notice" role="status" data-testid="tokens-list-refreshing">
            正在更新 <span className="notranslate" translate="no">Token</span> 凭据，已显示的内容保持不变。
          </p>
        ) : null}
        <CapacityBusyNotice query={tokensQuery} />
        <AsyncRegion
          status={asyncStatus(tokensQuery)}
          label="Token 凭据"
          error={error}
          onRetry={() => void tokensQuery.refetch()}
          minHeight={280}
        >
        {sortedTokens.length === 0 ? (
          <EmptyState
            kind={search || filterAgent !== "all" || filterStatus !== "all" ? "no-match" : "no-data"}
            title={
              <>
                暂无匹配的 <span className="notranslate" translate="no">Token</span> 凭据
              </>
            }
            description={
              <>
                您可以为 <span className="notranslate" translate="no">Agent</span> 签发新的访问{" "}
                <span className="notranslate" translate="no">Token</span>
                ，用于各类 <span className="notranslate" translate="no">MCP</span> 客户端连接。
              </>
            }
            action={
              <Link to="/admin/tokens/new" className="pl-btn pl-btn--primary text-sm">
                签发 <span className="notranslate" translate="no">Token</span>
              </Link>
            }
            data-testid="tokens-empty"
          />
        ) : (
        <DataGridShell
          stickyHeader
          data-testid="tokens-grid-frame"
          scrollTestId="tokens-grid-scroll"
          aria-label="凭据表格，可滚动"
        >
          <table className="pl-data-grid pl-data-table w-full" data-testid="tokens-table">
            <thead>
              <tr>
                <SortableTh columnId="label" sortState={sortState} onSortChange={setSortState}>
                  <span className="notranslate" translate="no">Token</span> 标签 / 备注
                </SortableTh>
                <th scope="col">所属 <span className="notranslate" translate="no">Agent</span></th>
                <th scope="col">接入协议</th>
                <th scope="col"><span className="notranslate" translate="no">Token</span> 核对提示</th>
                <th scope="col">生效角色</th>
                <SortableTh
                  columnId="last_business_use"
                  sortState={sortState}
                  onSortChange={setSortState}
                  numeric
                >
                  最近业务使用
                </SortableTh>
                <SortableTh
                  columnId="expires_at"
                  sortState={sortState}
                  onSortChange={setSortState}
                  numeric
                >
                  过期时间
                </SortableTh>
                <th scope="col" className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {sortedTokens.map((token) => {
                  // Spec 189 §6 — the list's main time is 最近业务使用
                  // (Default Usage Call). 最近 MCP 访问 stays as the
                  // technical context line underneath.
                  const lastSeen = formatLastSeen(token.last_business_use);
                  const lastMcpAccess = formatLastSeen(token.last_used);
                  const expiry = getExpiryDisplay(token.expires_at, token.status);

                  return (
                    <tr
                      key={`${token.agent.id}-${token.label}`}
                      className="hover:bg-bg-muted/40 transition-colors"
                      data-testid={`token-row-${token.label}`}
                    >
                      {/* Name & Remark */}
                      <td className="py-3 px-3">
                        <div className="grid gap-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="font-medium text-fg-default notranslate break-all min-w-0" translate="no">
                              {token.label}
                            </span>
                            {token.status === "available" && (
                              <span className="pl-status-badge pl-status-done text-xs py-0 px-1.5 whitespace-nowrap shrink-0">
                                可用
                              </span>
                            )}
                            {token.status === "expired" && (
                              <span className="pl-status-badge pl-status-validation_failed text-xs py-0 px-1.5 whitespace-nowrap shrink-0">
                                已过期
                              </span>
                            )}
                            {token.status === "agent_disabled" && (
                              <span className="pl-status-badge pl-status-not_started text-xs py-0 px-1.5 whitespace-nowrap shrink-0">
                                <span className="notranslate" translate="no">Agent</span> 停用
                              </span>
                            )}
                          </div>
                          {token.device_name ? (
                            <span className="text-xs text-fg-muted notranslate" translate="no">
                              备注：{token.device_name}
                            </span>
                          ) : (
                            <span className="text-xs text-fg-muted">创建于 {token.created}</span>
                          )}
                        </div>
                      </td>

                      {/* Agent */}
                      <td className="py-3 px-3">
                        <div className="grid gap-0.5 min-w-0">
                          <Link
                            to={`/admin/agents/${encodeURIComponent(token.agent.id)}`}
                            className="pl-inline-link font-medium text-accent hover:underline notranslate break-all min-w-0"
                            translate="no"
                          >
                            {token.agent.name}
                          </Link>
                          <span className="text-xs text-fg-muted font-mono notranslate break-all min-w-0" translate="no">
                            {token.agent.id}
                          </span>
                        </div>
                      </td>

                      {/* Access Protocols (read-only, REQ-0198 E1/E6/E8/E33) */}
                      <td className="py-3 px-3" data-testid="token-protocols">
                        <div className="flex flex-wrap gap-1">
                          {token.protocols_corrupted ? (
                            <span className="pl-status-badge pl-status-validation_failed text-xs py-0 px-1.5 whitespace-nowrap shrink-0">
                              协议异常（已隔离）
                            </span>
                          ) : (
                            (token.protocols && token.protocols.length > 0 ? token.protocols : (["mcp"] as const)).map((proto) => (
                              <span
                                key={proto}
                                className="pl-badge text-xs whitespace-nowrap shrink-0"
                                data-testid={`token-protocol-badge-${proto}`}
                              >
                                {proto === "mcp" ? (
                                  <span className="notranslate" translate="no">MCP</span>
                                ) : (
                                  "语义数据 API"
                                )}
                              </span>
                            ))
                          )}
                        </div>
                      </td>

                      {/* Token Display Hint — Spec lucy-20261102-token-display-hint */}
                      <td className="py-3 px-3 max-w-[9rem]">
                        {token.tokenHint ? (
                          <code
                            className="text-xs font-mono bg-bg-muted px-1.5 py-0.5 rounded text-fg-muted notranslate break-all whitespace-normal inline-block max-w-full"
                            translate="no"
                            data-testid="token-display-hint"
                          >
                            {token.tokenHint}
                          </code>
                        ) : (
                          <span className="text-xs text-fg-muted" data-testid="token-display-hint-missing">
                            无核对提示
                          </span>
                        )}
                      </td>

                      {/* Scope / Roles */}
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap gap-1">
                          {token.agent.roles.length > 0 ? (
                            token.agent.roles.map((r) => (
                              <span
                                key={r}
                                className="pl-badge text-xs font-mono notranslate"
                                translate="no"
                              >
                                {r}
                              </span>
                            ))
                          ) : (
                            <span className="text-xs text-fg-muted">—</span>
                          )}
                        </div>
                      </td>

                      {/* Last Seen & Device Context */}
                      <td className="py-3 px-3">
                        <div className="grid gap-0.5">
                          <span className="text-xs font-medium text-fg-default" title={lastSeen.title}>
                            {lastSeen.label}
                          </span>
                          {token.last_business_use && token.last_used && token.last_used !== token.last_business_use && (
                            <span className="text-xs text-fg-muted truncate max-w-[160px]" title={lastMcpAccess.title}>
                              最近访问 {lastMcpAccess.label}
                            </span>
                          )}
                          {(token.last_client || token.last_device_name_seen) && (
                            <span className="text-xs text-fg-muted truncate max-w-[160px] notranslate" translate="no">
                              {token.last_client
                                ? `${token.last_client}${token.last_client_version ? ` ${token.last_client_version}` : ""}`
                                : token.last_device_name_seen}
                            </span>
                          )}
                          {token.last_ip && (
                            <span className="text-xs text-fg-muted font-mono notranslate" translate="no">
                              IP: {token.last_ip}
                              {token.distinct_ips_7d && token.distinct_ips_7d > 1 ? (
                                <span className="text-warning-strong ml-1">({token.distinct_ips_7d} IPs)</span>
                              ) : null}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Expiry */}
                      <td className="py-3 px-3">
                        <span className={`text-xs ${expiry.badgeClass} notranslate`} translate="no">
                          {expiry.text}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Link
                            to={`/admin/audit?view=calls&range=7d&user=${encodeURIComponent(token.agent.id)}&tokenHashPrefix=${encodeURIComponent(token.hashPrefix)}`}
                            className="pl-btn pl-btn--ghost min-h-6 min-w-6 text-xs px-2 py-1 notranslate"
                            translate="no"
                            title="查看调用流水"
                            aria-label={`查看 ${token.label} 审计日志`}
                          >
                            日志
                          </Link>
                          <button
                            type="button"
                            className="pl-btn pl-btn--ghost min-h-6 min-w-6 text-xs px-2 py-1"
                            data-testid={`token-renew-${token.label}`}
                            onClick={() => setRenewingToken({ userId: token.agent.id, label: token.label })}
                            aria-label={`续期 ${token.label}`}
                            title="续期"
                          >
                            续期
                          </button>
                          <button
                            type="button"
                            className="pl-icon-btn pl-btn pl-btn--ghost text-xs text-danger-strong p-1 notranslate ml-1 border-l border-border-default pl-2 shrink-0"
                            translate="no"
                            onClick={() => setRevokingToken({
                              userId: token.agent.id,
                              name: token.agent.name || token.agent.id,
                              label: token.label,
                              device: token.device_name || token.last_device_name_seen || "未记录"
                            })}
                            aria-label={`吊销 ${token.label}（${token.agent.id}）`}
                            title="定向吊销"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </DataGridShell>
        )}
        <AdminListPagination
          page={listPage}
          onPageChange={setPage}
          testId="tokens-list-pagination"
          busy={tokensQuery.isFetching || searchPending}
        />
        </AsyncRegion>
      </div>

      {/* Revoke Confirmation Modal — Radix dialog with focus trap / Esc / focus restore */}
      <ConfirmDialog
        open={Boolean(revokingToken)}
        translate="no"
        tone="danger"
        title={<>确认吊销 <span className="notranslate break-all" translate="no">{revokingToken?.label}</span>？</>}
        description={
          <>
            <span className="notranslate mb-2 block break-all" translate="no">
              Agent：{revokingToken?.name}（{revokingToken?.userId}）<br />
              设备：{revokingToken?.device}
            </span>
            吊销后，使用此 <span className="notranslate" translate="no">Token</span> 的客户端请求将立即被 <span className="notranslate" translate="no">MCP Proxy</span> 拒绝（返回 401）。此操作不可撤销。
          </>
        }
        confirmLabel="确认吊销"
        pending={revokeMutation.isPending}
        onConfirm={() => {
          if (revokingToken) revokeMutation.mutate(revokingToken);
        }}
        onOpenChange={(open) => {
          if (!open && !revokeMutation.isPending) setRevokingToken(null);
        }}
        data-testid="revoke-token-dialog"
      />

      {renewingToken && (
        <RenewTokenDialog
          userId={renewingToken.userId}
          label={renewingToken.label}
          onClose={() => setRenewingToken(null)}
          onSuccess={() => {
            void cancelAndInvalidateQueries(queryClient, ["admin", "tokens"]);
            void cancelAndInvalidateQueries(queryClient, queryKeys.adminAgents);
          }}
        />
      )}
    </div>
  );
}
