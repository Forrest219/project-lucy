import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Search, Upload } from "lucide-react";
import type {
  MetricBindingStatus,
  MetricGovernanceStatus,
  MetricItem
} from "../../shared/metric-schema";
import {
  createMetricApi,
  deleteMetricApi,
  fetchMetricBindingOptions,
  fetchMetricHealth,
  fetchMetrics,
  updateMetricApi,
  type MetricBindingOptions,
  type MetricHealthIssue,
  type MetricHealthReport,
  type MetricListResponse,
  type MetricUpsertPayload
} from "../lib/metrics-api";
import { userFacingApiErrorMessage } from "../lib/apiClient";
import { useAuthOptional } from "../lib/auth";
import { MetricDrawer } from "../components/metrics/MetricDrawer";
import { MetricImportModal } from "../components/metrics/MetricImportModal";
import { AsyncRegion, Button, EmptyState, PageHeader, StatusPill } from "../components/ui";

const GOVERNANCE_META: Record<
  MetricGovernanceStatus,
  { label: string; tone: "neutral" | "success" | "warning" }
> = {
  draft: { label: "草稿", tone: "neutral" },
  certified: { label: "已认证", tone: "success" },
  deprecated: { label: "已废弃", tone: "warning" }
};

const BINDING_META: Record<
  MetricBindingStatus,
  { label: string; tone: "neutral" | "info" | "success" }
> = {
  unbound: { label: "未绑表", tone: "neutral" },
  partial: { label: "部分绑定", tone: "info" },
  bound: { label: "已绑表", tone: "success" }
};

export function Metrics() {
  const auth = useAuthOptional();
  // Spec 02 O2 = A: Admin (owner or open mode) read/write; Ops (operator) read-only browse.
  const canEdit =
    !auth?.status || auth.status.mode === "open" || auth.status.me?.role === "owner";

  const [data, setData] = useState<MetricListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bindingOptions, setBindingOptions] = useState<MetricBindingOptions | null>(null);
  const [health, setHealth] = useState<MetricHealthReport | null>(null);

  // Local filter draft state (IME-safe, avoids URL-driven input lag)
  const [domainFilter, setDomainFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<MetricGovernanceStatus | "">("");
  const [bindingFilter, setBindingFilter] = useState<MetricBindingStatus | "">("");
  const [searchDraft, setSearchDraft] = useState("");

  // Drawer & Import modal state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"create" | "edit">("create");
  const [activeMetric, setActiveMetric] = useState<MetricItem | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, bindRes, healthRes] = await Promise.all([
        fetchMetrics(),
        fetchMetricBindingOptions().catch(() => ({
          connections: [],
          degraded: true,
          message: "语义层候选项暂不可用，仍可保存纯口径草稿。"
        })),
        fetchMetricHealth().catch(() => null)
      ]);
      setData(listRes);
      setBindingOptions(bindRes);
      setHealth(healthRes);
    } catch (err) {
      setError(userFacingApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredItems = useMemo(() => {
    if (!data) return [];
    const q = searchDraft.trim().toLowerCase();
    return data.items.filter((item) => {
      if (domainFilter && item.domain !== domainFilter) return false;
      if (statusFilter && item.governance.status !== statusFilter) return false;
      if (bindingFilter && item.binding.status !== bindingFilter) return false;
      if (q) {
        const fields = [
          item.id,
          item.name,
          item.display_name,
          item.domain,
          item.description,
          item.business_formula ?? "",
          item.governance.owner,
          ...item.synonyms
        ];
        if (!fields.some((f) => f.toLowerCase().includes(q))) return false;
      }
      return true;
    });
  }, [data, domainFilter, statusFilter, bindingFilter, searchDraft]);

  const hasActiveFilters = Boolean(
    domainFilter || statusFilter || bindingFilter || searchDraft.trim()
  );

  const clearFilters = () => {
    setDomainFilter("");
    setStatusFilter("");
    setBindingFilter("");
    setSearchDraft("");
  };

  const openCreateDrawer = () => {
    setDrawerMode("create");
    setActiveMetric(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = (metric: MetricItem) => {
    setDrawerMode("edit");
    setActiveMetric(metric);
    setDrawerOpen(true);
  };

  const handleSave = async (payload: MetricUpsertPayload, currentId?: string) => {
    if (currentId) {
      await updateMetricApi(currentId, payload);
    } else {
      await createMetricApi(payload);
    }
    await loadData();
  };

  const handleDelete = async (id: string) => {
    await deleteMetricApi(id);
    await loadData();
  };

  const domainNameMap = useMemo(
    () => new Map((data?.domains ?? []).map((d) => [d.domain, d.display_name])),
    [data]
  );

  const issuesByMetricId = useMemo(() => {
    const map = new Map<string, MetricHealthIssue[]>();
    for (const issue of health?.issues ?? []) {
      const list = map.get(issue.metricId) ?? [];
      list.push(issue);
      map.set(issue.metricId, list);
    }
    return map;
  }, [health]);

  const regionStatus: "pending" | "error" | "success" =
    loading && !data ? "pending" : error && !data ? "error" : "success";

  return (
    <div className="pl-page" data-testid="metrics-page">
      <PageHeader
        title="指标清单"
        breadcrumbs={["业务上下文", "指标清单"]}
        description="统一登记业务指标口径、同义词、负责人与语义层绑定关系，替代零散表格维护。"
        badges={
          data ? (
            <>
              <StatusPill tone="neutral" data-testid="metrics-count-total">
                共 {data.counts.total} 条
              </StatusPill>
              <StatusPill tone="success" data-testid="metrics-count-certified">
                已认证 {data.counts.certified} 条
              </StatusPill>
              <StatusPill tone="info" data-testid="metrics-count-bound">
                已绑表 {data.counts.bound} 条
              </StatusPill>
              {health && health.issues.length > 0 ? (
                <StatusPill tone="warning" data-testid="metrics-health-warnings">
                  引用健康告警 {health.issues.length} 项
                </StatusPill>
              ) : null}
            </>
          ) : undefined
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              loading={loading && Boolean(data)}
              onClick={() => void loadData()}
              data-testid="metrics-refresh-btn"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </Button>
            {canEdit ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setImportOpen(true)}
                  data-testid="metrics-import-btn"
                >
                  <Upload className="h-3.5 w-3.5" />
                  批量导入 CSV
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={openCreateDrawer}
                  data-testid="metrics-create-btn"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建指标
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      {/* Partial-error banner (E7) */}
      {data && data.errors.length > 0 ? (
        <div
          role="status"
          className="mb-4 rounded-lg border border-warning-strong/40 bg-warning-soft px-4 py-3 text-sm text-warning-strong"
          data-testid="metrics-partial-errors"
        >
          <div className="font-medium">
            有 {data.errors.length} 个指标域文件加载异常（已跳过异常文件，其余指标可正常查看与编辑）：
          </div>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {data.errors.map((err) => (
              <li key={err.file}>
                <code className="font-mono" translate="no">
                  {err.file}
                </code>
                ：{err.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Filter toolbar */}
      {data && data.items.length > 0 ? (
        <div
          className="mb-4 flex flex-wrap items-center gap-2.5 rounded-lg border border-border-default bg-bg-surface p-3"
          data-testid="metrics-filter-bar"
        >
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
            <input
              type="search"
              className="pl-input w-full pl-8 text-sm"
              value={searchDraft}
              placeholder="搜索指标名称、英文标识、同义词或负责人…"
              onChange={(e) => setSearchDraft(e.target.value)}
              data-testid="metrics-search-input"
            />
          </div>

          <select
            className="pl-input w-40 text-sm"
            aria-label="按业务域筛选"
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            data-testid="metrics-filter-domain"
          >
            <option value="">全部业务域</option>
            {data.domains.map((d) => (
              <option key={d.domain} value={d.domain}>
                {d.display_name} ({d.count})
              </option>
            ))}
          </select>

          <select
            className="pl-input w-36 text-sm"
            aria-label="按治理状态筛选"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as MetricGovernanceStatus | "")}
            data-testid="metrics-filter-status"
          >
            <option value="">全部状态</option>
            <option value="certified">已认证</option>
            <option value="draft">草稿</option>
            <option value="deprecated">已废弃</option>
          </select>

          <select
            className="pl-input w-36 text-sm"
            aria-label="按绑定状态筛选"
            value={bindingFilter}
            onChange={(e) => setBindingFilter(e.target.value as MetricBindingStatus | "")}
            data-testid="metrics-filter-binding"
          >
            <option value="">全部绑定</option>
            <option value="bound">已绑表</option>
            <option value="partial">部分绑定</option>
            <option value="unbound">未绑表</option>
          </select>

          {hasActiveFilters ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              清除筛选
            </Button>
          ) : null}
        </div>
      ) : null}

      <AsyncRegion
        status={regionStatus}
        label="指标清单"
        error={error ? new Error(error) : undefined}
        onRetry={() => void loadData()}
      >
        {data && data.items.length === 0 ? (
          <EmptyState
            kind="no-data"
            data-testid="metrics-empty-no-data"
            title="还没有登记业务指标"
            description="可以先新建一条纯业务口径草稿，或直接通过 CSV 模板批量导入现有指标字典。"
            action={
              canEdit ? (
                <div className="flex items-center justify-center gap-2">
                  <Button variant="primary" size="sm" onClick={openCreateDrawer}>
                    <Plus className="h-3.5 w-3.5" />
                    新建第一个指标
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
                    <Upload className="h-3.5 w-3.5" />
                    批量导入 CSV
                  </Button>
                </div>
              ) : undefined
            }
          />
        ) : filteredItems.length === 0 ? (
          <EmptyState
            kind="no-match"
            data-testid="metrics-empty-no-match"
            title="没有匹配的指标"
            description="尝试调整搜索关键词或放宽业务域、状态筛选条件。"
            action={
              <Button variant="secondary" size="sm" onClick={clearFilters}>
                清除筛选
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border-default bg-bg-surface">
            <table className="pl-data-grid w-full text-left text-sm" data-testid="metrics-table">
              <thead className="border-b border-border-default bg-bg-muted/50 text-xs font-medium text-fg-muted">
                <tr>
                  <th className="px-4 py-2.5">指标名称 / 标识</th>
                  <th className="px-4 py-2.5">业务域</th>
                  <th className="px-4 py-2.5">治理状态</th>
                  <th className="px-4 py-2.5">语义绑定</th>
                  <th className="px-4 py-2.5">负责人</th>
                  <th className="px-4 py-2.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {filteredItems.map((item) => {
                  const gov = GOVERNANCE_META[item.governance.status];
                  const bind = BINDING_META[item.binding.status];
                  const rowIssues = issuesByMetricId.get(item.id) ?? [];
                  const hasBrokenLink = rowIssues.some((i) => i.code !== "METRIC_SYNONYM_CONFLICT");
                  const hasSynonymConflict = rowIssues.some((i) => i.code === "METRIC_SYNONYM_CONFLICT");
                  return (
                    <tr
                      key={item.id}
                      className="cursor-pointer transition-colors hover:bg-bg-muted/40"
                      onClick={() => openEditDrawer(item)}
                      data-testid={`metric-row-${item.id}`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-fg-default">{item.display_name}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-fg-muted">
                          <code className="font-mono" translate="no">
                            {item.id}
                          </code>
                          {item.synonyms.slice(0, 3).map((syn) => (
                            <span
                              key={syn}
                              className="rounded-pill bg-bg-muted px-1.5 py-0.5 text-[11px]"
                            >
                              {syn}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-fg-default">
                        <div>{domainNameMap.get(item.domain) ?? item.domain}</div>
                        <div className="font-mono text-fg-muted" translate="no">
                          {item.domain}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill tone={gov.tone} size="xs">
                          {gov.label}
                        </StatusPill>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusPill tone={bind.tone} size="xs">
                              {bind.label}
                            </StatusPill>
                            {hasBrokenLink ? (
                              <StatusPill
                                tone="warning"
                                size="xs"
                                title={rowIssues
                                  .filter((i) => i.code !== "METRIC_SYNONYM_CONFLICT")
                                  .map((i) => i.message)
                                  .join("；")}
                                data-testid={`metric-broken-link-${item.id}`}
                              >
                                引用异常
                              </StatusPill>
                            ) : null}
                            {hasSynonymConflict ? (
                              <StatusPill
                                tone="warning"
                                size="xs"
                                title={rowIssues
                                  .filter((i) => i.code === "METRIC_SYNONYM_CONFLICT")
                                  .map((i) => i.message)
                                  .join("；")}
                                data-testid={`metric-synonym-conflict-${item.id}`}
                              >
                                同义词冲突
                              </StatusPill>
                            ) : null}
                          </div>
                          {item.binding.source ? (
                            <span className="font-mono text-xs text-fg-muted" translate="no">
                              {item.binding.source}
                              {item.binding.measure_ref ? ` · ${item.binding.measure_ref}` : ""}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-fg-default">{item.governance.owner}</td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditDrawer(item);
                          }}
                        >
                          {canEdit ? "编辑" : "查看"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </AsyncRegion>

      <MetricDrawer
        open={drawerOpen}
        mode={drawerMode}
        metric={activeMetric}
        domains={data?.domains ?? []}
        bindingOptions={bindingOptions}
        readOnly={!canEdit}
        onClose={() => setDrawerOpen(false)}
        onSave={handleSave}
        onDelete={canEdit ? handleDelete : undefined}
      />

      {canEdit ? (
        <MetricImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onImported={loadData}
        />
      ) : null}
    </div>
  );
}
