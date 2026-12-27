import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, RefreshCw, Search, Upload } from "lucide-react";
import type {
  MetricBindingStatus,
  MetricGovernanceStatus
} from "../../shared/metric-schema";
import { metricActions } from "../../shared/metric-actions";
import {
  metricMutation,
  metricReceipt,
  type MetricReceipt,
  type MetricRow,
  type MetricMutation,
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
import { ApiError, userFacingApiErrorMessage } from "../lib/apiClient";
import { useAuthOptional } from "../lib/auth";
import { MetricDrawer } from "../components/metrics/MetricDrawer";
import { MetricImportModal } from "../components/metrics/MetricImportModal";
import { requestConfirm, AsyncRegion, Button, DataGridShell, EmptyState, PageHeader, StatusPill } from "../components/ui";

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

const updatedAtFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false
});

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? updatedAtFormat.format(date) : value;
}

export function Metrics() {
  const auth = useAuthOptional();
  // Spec 02 O2 = A: Admin (owner or open mode) read/write; Ops (operator) read-only browse.
  const canEditByRole =
    !auth?.status || auth.status.mode === "open" || auth.status.me?.role === "owner";

  const [data, setData] = useState<MetricListResponse | null>(null);
  const scoped = data?.duty_actions !== undefined;
  const canEdit = scoped ? !data?.duty_read_only : canEditByRole && !data?.duty_read_only;
  const canCreate = scoped ? data?.duty_actions?.includes("draft.create") : canEdit;
  const canImport = scoped ? data?.duty_actions?.includes("draft.import") : canEdit;
  const editable = (row:MetricRow) => scoped
    ? !!row.duty_actions?.some(a => !["draft.create","draft.import","receipt.read"].includes(a))
    : canEdit;
  const [operationId,setOperationId] = useState("");
  const [receipt,setReceipt] = useState<MetricReceipt | null>(null);
  const actorLabel = [auth?.status?.me?.displayName, data?.duty_actor_uid].filter(Boolean).join(" · ");
  const importProgress = receipt?.partial_io_receipt ?? receipt?.import_receipt;
  const [operationError,setOperationError] = useState("");
  const [checking,setChecking] = useState<"read" | "inspect" | "complete" | "rollback" | null>(null);
  const operationRequest = useRef(0);
  const selectOperation = (id: string) => {
    operationRequest.current++;
    setOperationId(id);
    setChecking(null);
    setReceipt(null);
    setOperationError("");
  };
  const pendingDraft = useRef<{ fingerprint:string; key:string } | null>(null);
  const bindingRequest = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bindingOptions, setBindingOptions] = useState<MetricBindingOptions | null>(null);
  const [health, setHealth] = useState<MetricHealthReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);
  const healthRequest = useRef(0);

  // Local filter draft state (IME-safe, avoids URL-driven input lag)
  const [domainFilter, setDomainFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<MetricGovernanceStatus | "">("");
  const [bindingFilter, setBindingFilter] = useState<MetricBindingStatus | "">("");
  const [searchDraft, setSearchDraft] = useState("");

  // Drawer & Import modal state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"create" | "edit">("create");
  const [activeMetric, setActiveMetric] = useState<MetricRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const loadHealth = useCallback(async () => {
    const request = ++healthRequest.current;
    setHealthLoading(true);
    setHealthError(null);
    setHealth(null);
    try {
      const report = await fetchMetricHealth();
      if (request === healthRequest.current) setHealth(report);
    } catch (err) {
      if (request === healthRequest.current) {
        setHealthError(userFacingApiErrorMessage(err));
      }
    } finally {
      if (request === healthRequest.current) setHealthLoading(false);
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    // Health is independently retryable and never delays the catalog's primary path.
    void loadHealth();
    try {
      const listRes = await fetchMetrics();
      const bindRes = listRes.duty_actions ? null : await fetchMetricBindingOptions().catch(() => ({
        connections: [], degraded:true, message:"语义层候选项暂不可用，仍可保存纯口径草稿。"
      }));
      setData(listRes);
      setBindingOptions(bindRes);
      return true;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 403 || err.status === 401 || err.code.startsWith("DUTY_"))) {
        setData(null);
        setBindingOptions(null);
        setDrawerOpen(false);
        setImportOpen(false);
      }
      setError(userFacingApiErrorMessage(err));
      return false;
    } finally {
      setLoading(false);
    }
  }, [loadHealth]);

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

  const loadBindingContext = useCallback((targetDomain:string,targetName:string,metricId?:string) => {
    const ticket = ++bindingRequest.current;
    setBindingOptions(null);
    if (!targetDomain || !targetName) return;
    void fetchMetricBindingOptions(metricId ? {metricId} : {targetDomain,targetName}).then(options => {
      if (bindingRequest.current === ticket) setBindingOptions(options);
    }).catch(() => {
      if (bindingRequest.current === ticket) setBindingOptions({ connections:[], degraded:true,
        message:"暂时无法提供该指标的来源候选，仍可保存纯口径草稿。" });
    });
  },[]);

  const checkOperation = async (action: "read" | "inspect" | "complete" | "rollback" = "read") => {
    const id = operationId.trim();
    if (!id || checking) return;
    const ticket = ++operationRequest.current;
    if (action === "complete" || action === "rollback") {
      if (receipt?.operation_id !== id || receipt.status !== "recovery_required") return;
      if (!receipt.recovery_actions?.includes(action)) return;
      const confirmed = await requestConfirm({
        title: action === "complete" ? "继续完成变更？" : "还原变更前的指标？",
        description: "请核对操作号和影响范围。接手他人的变更时，请先与交接人确认，此处不显示他人的指标明细。",
        impactItems: [id, ...receipt.targets],
        confirmLabel: action === "complete" ? "确认继续" : "确认还原"
      });
      if (!confirmed || ticket !== operationRequest.current) return;
    }
    setChecking(action);
    setReceipt(null);
    setOperationError("");
    try {
      const result = await metricReceipt(id, action === "read" ? undefined : action);
      if (ticket !== operationRequest.current) return;
      if (result.receipt.operation_id !== id) throw new Error("操作号未匹配，请重新核对。");
      setReceipt(result.receipt);
      if (["completed","not_applied"].includes(result.receipt.status)) await loadData();
    } catch (err) {
      if (ticket === operationRequest.current) setOperationError(userFacingApiErrorMessage(err));
    } finally {
      if (ticket === operationRequest.current) setChecking(null);
    }
  };

  const mutate = async (input:MetricMutation) => {
    const candidate = input.body;
    const ordinary = candidate && candidate.governance.status === "draft" &&
      (!activeMetric ? candidate.binding?.status === "unbound" :
        activeMetric.governance.status === "draft" && activeMetric.name === candidate.name && activeMetric.domain === candidate.domain &&
        (candidate.binding === undefined || JSON.stringify(candidate.binding) === JSON.stringify(activeMetric.binding)));
    if (ordinary) {
      const fingerprint = JSON.stringify(input);
      if (pendingDraft.current && pendingDraft.current.fingerprint !== fingerprint)
        throw new Error("上一条草稿结果未知。请先按原内容重试，核对清单后再修改。");
      const key = pendingDraft.current?.key ?? crypto.randomUUID();
      pendingDraft.current = {fingerprint,key};
      let response;
      try {
        response = await metricMutation(input,undefined,key);
      } catch (err) {
        if (err instanceof ApiError && err.httpStatus && err.httpStatus < 500) {
          pendingDraft.current = null;
          throw err;
        }
        throw new Error("草稿结果暂未确认。保留原内容再次保存可按同一操作核实结果。");
      }
      pendingDraft.current = null;
      if (response.receipt) {
        selectOperation(response.receipt.operation_id);
        setReceipt(response.receipt);
      }
      if (response.receipt?.status !== "completed")
        throw new Error("草稿尚未确认，请查回操作 " + (response.receipt?.operation_id ?? key));
      return;
    }
    const { preview } = await metricMutation(input);
    if (!preview) throw new Error("没有收到预演结果，请重新核对。");
    if (preview.impact.high && !await requestConfirm({
      title:"确认指标变更",
      description:"请核对操作人、变更范围和动作。指标字典变更不会自动发布语义资产。",
      impactItems:[actorLabel, ...preview.targets, preview.required_actions.map(a => metricActions[a]).join("、"), preview.operation_id],
      confirmLabel:"确认提交"
    })) throw new Error("已取消提交，编辑内容已保留。");
    selectOperation(preview.operation_id);
    const ticket = operationRequest.current;
    let result;
    try { result = await metricMutation(input,preview); }
    catch (err) {
      if (err instanceof ApiError && err.httpStatus && err.httpStatus < 500) throw err;
      try { result = await metricReceipt(preview.operation_id); }
      catch { throw new Error("未确认变更结果，请先查回操作 " + preview.operation_id + "，勿重复提交。"); }
    }
    if (result.receipt && ticket === operationRequest.current) setReceipt(result.receipt);
    if (result.receipt?.status !== "completed")
      throw new Error("操作尚未完成，请先核实回执。操作号 " + preview.operation_id);
  };

  const openCreateDrawer = () => {
    if (scoped) loadBindingContext("","");
    setDrawerMode("create");
    setActiveMetric(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = (metric: MetricRow) => {
    if (scoped) loadBindingContext(metric.domain,metric.name,metric.id);
    setDrawerMode("edit");
    setActiveMetric(metric);
    setDrawerOpen(true);
  };

  const handleSave = async (payload: MetricUpsertPayload, currentId?: string) => {
    if (scoped) {
      await mutate({ original:currentId, body:payload, revision:activeMetric?.base_revision });
    } else if (currentId) {
      await updateMetricApi(currentId, payload);
    } else {
      await createMetricApi(payload);
    }
    await loadData();
  };

  const handleDelete = async (id: string) => {
    if (scoped) await mutate({ original:id,revision:activeMetric?.base_revision });
    else await deleteMetricApi(id);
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
    <div className="pl-page-stack" data-testid="metrics-page">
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
              {healthError ? (
                <StatusPill tone="warning" data-testid="metrics-health-unknown">
                  引用健康未知
                </StatusPill>
              ) : health && health.issues.length > 0 ? (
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
              aria-label="刷新指标清单"
              title="刷新指标清单"
              data-testid="metrics-refresh-btn"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
            {canCreate || canImport ? (
              <>
                {canImport && <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setImportOpen(true)}
                  data-testid="metrics-import-btn"
                >
                  <Upload className="h-3.5 w-3.5" />
                  导入 Excel / CSV
                </Button>}
                {canCreate && <Button
                  variant="primary"
                  size="sm"
                  onClick={openCreateDrawer}
                  data-testid="metrics-create-btn"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建指标
                </Button>}
              </>
            ) : null}
          </div>
        }
      />

      {data && error ? (
        <div role="alert" className="pl-error mb-4" data-testid="metrics-refresh-error">
          <p>刷新指标清单失败，当前保留上次加载的内容：{error}</p>
          <Button variant="secondary" size="sm" onClick={() => void loadData()}>
            重试刷新
          </Button>
        </div>
      ) : null}

      {data && (healthLoading || healthError) ? (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-default bg-bg-subtle px-3 py-2 text-xs text-fg-muted"
          data-testid="metrics-health-status"
        >
          <div>
            <p>{healthLoading
              ? "正在检查引用健康度，指标清单仍可使用。"
              : "引用健康检查暂不可用，尚无法确认引用是否异常；指标清单仍可使用。"}</p>
            {healthError ? <p className="mt-1">{healthError}</p> : null}
          </div>
          {healthError ? (
            <Button variant="secondary" size="sm" loading={healthLoading} onClick={() => void loadHealth()}>
              重试引用检查
            </Button>
          ) : null}
        </div>
      ) : null}

      {scoped && <div className="mb-3 grid gap-1 text-sm text-fg-muted" data-testid="metric-duty-summary">
        <p>当前操作人 <span translate="no">{actorLabel}</span></p>
        <p>可浏览范围 <span translate="no">{data?.duty_scopes?.join("、")}</span></p>
        <p>获授动作 {data?.duty_actions?.map(action => metricActions[action]).join("、") || "仅浏览"}。每个指标按实际范围核对。</p>
      </div>}
      {(scoped || operationId || error) && <details className="mb-3 text-sm text-fg-muted" open={operationId ? true : undefined}>
        <summary className="cursor-pointer">核对指标变更回执</summary>
        <p id="metric-operation-help" className="mt-2">
          填写操作号查回本人的结果。处理未完成的变更前，请先核对恢复权限。接手他人的变更时只显示可执行的操作，核对不会修改指标。
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input aria-label="操作号" aria-describedby="metric-operation-help" className="pl-input max-w-sm"
            value={operationId} translate="no" placeholder="填写操作号" disabled={!!checking}
            onChange={e => selectOperation(e.target.value)} />
          <Button size="sm" variant="secondary" loading={checking === "read"} aria-describedby="metric-operation-help"
            disabled={!!checking || !operationId.trim()} onClick={() => void checkOperation()}>查回本人结果</Button>
          <Button size="sm" variant="secondary" loading={checking === "inspect"} aria-describedby="metric-operation-help"
            disabled={!!checking || !operationId.trim()} onClick={() => void checkOperation("inspect")}>核对恢复权限</Button>
          {receipt?.status === "recovery_required" && <>
            {receipt.recovery_actions?.includes("complete") &&
              <Button size="sm" disabled={!!checking} onClick={() => void checkOperation("complete")}>继续完成</Button>}
            {receipt.recovery_actions?.includes("rollback") &&
              <Button size="sm" variant="danger" disabled={!!checking} onClick={() => void checkOperation("rollback")}>还原变更</Button>}
          </>}
        </div>
        {checking && <p role="status" className="mt-2">{checking === "read" || checking === "inspect" ? "正在核对操作…" : "正在处理变更，请勿重复提交。"}</p>}
        {receipt && <p role="status" className="mt-2">{!importProgress && receipt.targets.length > 0 && <span translate="no">{receipt.targets.join("、")} · </span>}{receipt.required_actions?.length ? receipt.required_actions.map(a => metricActions[a]).join("、") + " · " : ""}{receipt.next}</p>}
        {importProgress && <div className="mt-2 max-h-56 overflow-auto">
          <table aria-label="指标导入分组回执" className="pl-data-grid">
            <thead><tr><th>业务域</th><th>源行</th><th>指标标识</th><th>实际结果</th></tr></thead>
            <tbody>{importProgress.rows.map((r,index) => <tr key={index}>
              <td translate="no">{r.domain || "—"}</td><td>{r.row}</td><td translate="no">{r.id || "—"}</td>
              <td>{{ written:"已写入",failed:"写入失败",pending:"待核实",not_written:"未写入" }[r.writeStatus ?? "not_written"]}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {operationError && <p role="alert" className="mt-2">{operationError}</p>}
      </details>}
      {/* Partial-error banner (E7) */}
      {data?.duty_read_only && <p className="text-sm text-fg-muted">仅显示已获授的指标。当前仅可查看，变更请联系所有者核对维护职责。</p>}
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
              aria-label="搜索指标"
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
            <option value="">全部治理状态</option>
            <option value="certified">已认证</option>
            <option value="draft">草稿</option>
            <option value="deprecated">已废弃</option>
          </select>

          <select
            className="pl-input w-36 text-sm"
            aria-label="按绑表进度筛选"
            value={bindingFilter}
            onChange={(e) => setBindingFilter(e.target.value as MetricBindingStatus | "")}
            data-testid="metrics-filter-binding"
          >
            <option value="">全部绑表进度</option>
            <option value="bound">已绑表</option>
            <option value="partial">部分绑定</option>
            <option value="unbound">未绑表</option>
          </select>

          {hasActiveFilters ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              清除筛选
            </Button>
          ) : null}
          <span className="text-xs text-fg-muted" role="status">
            {hasActiveFilters ? `显示 ${filteredItems.length} / ${data.items.length} 个指标` : `共 ${data.items.length} 个指标`}
          </span>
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
            title={scoped ? "获授范围内暂无指标" : "还没有登记业务指标"}
            description={scoped ? "请核对上方可浏览范围。需要其他业务域或维护权限时，请联系所有者分配职责。" : "可以先新建一条纯业务口径草稿，或通过 Excel / CSV 模板批量导入现有指标字典。"}
            action={
              canCreate || canImport ? (
                <div className="flex items-center justify-center gap-2">
                  {canCreate && <Button variant="primary" size="sm" onClick={openCreateDrawer}>
                    <Plus className="h-3.5 w-3.5" />
                    新建第一个指标
                  </Button>}
                  {canImport && <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
                    <Upload className="h-3.5 w-3.5" />
                    导入 Excel / CSV
                  </Button>}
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
          <DataGridShell aria-label="指标清单表格" scrollTestId="metrics-table-scroll">
            <table className="pl-data-grid" data-testid="metrics-table">
              <thead>
                <tr>
                  <th scope="col" className="min-w-64">指标名称 / 标识</th>
                  <th scope="col">业务域</th>
                  <th scope="col" className="whitespace-nowrap">治理状态</th>
                  <th scope="col" className="min-w-44">绑表进度</th>
                  <th scope="col" className="min-w-24 whitespace-nowrap">负责人</th>
                  <th scope="col" className="whitespace-nowrap">最近更新</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const gov = GOVERNANCE_META[item.governance.status];
                  const bind = "binding_restricted" in item
                    ? { ...BINDING_META[item.binding.status], label: "来源范围未获授" }
                    : BINDING_META[item.binding.status];
                  const rowIssues = issuesByMetricId.get(item.id) ?? [];
                  const hasBrokenLink = rowIssues.some((i) => i.code !== "METRIC_SYNONYM_CONFLICT" && i.code !== "METRIC_BINDING_UNVERIFIED");
                  const hasSynonymConflict = rowIssues.some((i) => i.code === "METRIC_SYNONYM_CONFLICT");
                  return (
                    <tr
                      key={item.id}
                      className="cursor-pointer"
                      onClick={() => openEditDrawer(item)}
                      data-testid={`metric-row-${item.id}`}
                    >
                      <td>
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
                          {item.synonyms.length > 3 ? (
                            <details onClick={(event) => event.stopPropagation()}>
                              <summary className="pl-inline-link cursor-pointer">
                                更多同义词（{item.synonyms.length - 3}）
                              </summary>
                              <div className="mt-1 flex max-w-72 flex-wrap gap-1.5">
                                {item.synonyms.slice(3).map((syn) => (
                                  <span key={syn} className="rounded-pill bg-bg-muted px-1.5 py-0.5 text-[11px]">
                                    {syn}
                                  </span>
                                ))}
                              </div>
                            </details>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <div>{domainNameMap.get(item.domain) ?? item.domain}</div>
                        <div className="font-mono text-fg-muted" translate="no">
                          {item.domain}
                        </div>
                      </td>
                      <td>
                        <StatusPill tone={gov.tone} size="xs">
                          {gov.label}
                        </StatusPill>
                      </td>
                      <td>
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
                                  .filter((i) => i.code !== "METRIC_SYNONYM_CONFLICT" && i.code !== "METRIC_BINDING_UNVERIFIED")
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
                          {rowIssues.length > 0 ? (
                            <details onClick={(event) => event.stopPropagation()}>
                              <summary className="pl-inline-link cursor-pointer">
                                查看引用问题（{rowIssues.length}）
                              </summary>
                              <ul className="mt-1 max-w-80 list-disc space-y-1 pl-4 text-xs text-fg-muted">
                                {rowIssues.map((issue, index) => (
                                  <li key={`${issue.code}-${index}`}>
                                    {issue.message}
                                    {issue.target ? <code className="ml-1 break-all font-mono" translate="no">{issue.target}</code> : null}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          ) : null}
                        </div>
                      </td>
                      <td className="min-w-24">{item.governance.owner}</td>
                      <td>
                        {item.updated_at ? (
                          <span className="whitespace-nowrap tabular-nums" title={item.updated_at} translate="no">
                            {formatUpdatedAt(item.updated_at)}
                          </span>
                        ) : <span className="text-fg-muted">未记录</span>}
                        {item.updated_by ? <div className="mt-0.5 text-fg-muted">{item.updated_by}</div> : null}
                      </td>
                      <td>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditDrawer(item);
                          }}
                        >
                          {editable(item) ? "编辑" : "查看"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </DataGridShell>
        )}
      </AsyncRegion>

      <MetricDrawer
        open={drawerOpen}
        mode={drawerMode}
        metric={activeMetric}
        actions={activeMetric?.duty_actions ?? data?.duty_actions}
        domains={data?.domains ?? []}
        bindingOptions={bindingOptions}
        readOnly={activeMetric ? !editable(activeMetric) : !canCreate}
        onContextChange={scoped ? loadBindingContext : undefined}
        onClose={() => setDrawerOpen(false)}
        onSave={handleSave}
        onDelete={(scoped ? activeMetric?.duty_actions?.includes("delete") : canEdit) ? handleDelete : undefined}
      />

      {canImport ? (
        <MetricImportModal
          open={importOpen}
          domains={data?.domains ?? []}
          onClose={() => setImportOpen(false)}
          onInterrupted={selectOperation}
          onImported={async () => {
            if (!(await loadData())) throw new Error("刷新指标清单失败，请关闭弹窗后重试。");
          }}
        />
      ) : null}
    </div>
  );
}
