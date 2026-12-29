import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiGet, apiPost } from "../lib/apiClient";

type StagingProduct = {
  id: string;
  name: string;
  owner?: string;
} & (
  | { revision_id: string; git_sha?: never }
  | { git_sha: string; revision_id?: never }
);

export interface StagingBatchSummary {
  batchId: string;
  publishId: string;
  idempotencyKey: string;
  status: "staged" | "approved_published" | "rejected";
  createdAt: string;
  updatedAt: string;
  submittedBy: string;
  approvedBy?: string;
  approvedAt?: string;
  product: StagingProduct;
  targetSchema: string;
  targetEngine: string;
  viewNames: string[];
  evidenceSummary: {
    check_result: string;
    row_policy_preservation: string;
    zero_leak: string;
    checked_at?: string;
    batch?: unknown;
  };
  requiresRowPolicyCount: number;
}

export interface StagingListResponse {
  enabled: true;
  pendingCount: number;
  batches: StagingBatchSummary[];
}

export interface StagingViewPrefill {
  viewName: string;
  schema: string;
  upstreamLineage: string[];
  requiresRowPolicy: boolean;
  preservedKeys: string[];
  inheritedFromTables: string[];
  waiver: { reason: string; approved_by: string; approved_at: string } | null;
  requiresHardGate: boolean;
  matchedUpstreamRoles: Array<{
    roleId: string;
    matchedTables: string[];
    rowAccess: "all" | "scoped" | "unspecified";
    templateName?: string;
    predicateFields: string[];
  }>;
  matchedTemplates: string[];
  suggestedRowPolicies: Array<{
    roleId: string;
    templateName?: string;
    preservedKeys: string[];
    suggestedSelector: {
      schema: string;
      names: string[];
      row_access: "scoped";
      row_policy: Record<string, unknown>;
    };
  }>;
}

export interface StagingBatchDetailResponse {
  managedLoaded?: boolean;
  managedReview?: {
    previousRoles?: string[];
    generation: number;
    roles: string[];
    preview?: { total: number; sample: number; truncated: boolean };
  };
  batch: {
    batchId: string;
    publishId: string;
    status: "staged" | "approved_published" | "rejected";
    submittedBy: string;
    approvedBy?: string;
    managedBatch?: {
      state: string;
      coverage: { start: string; end: string };
      warnings: string[];
      revision_id: string;
      run_id: string;
      generation: number;
    };
    approvedRoles?: string[];
    approvedAt?: string;
    settlement?: {
      publishedTables: string[];
      reloaded: boolean;
      settledAt: string;
    };
    bundle: {
      product: StagingProduct;
      evidence_summary: {
        checked_at?: string;
        check_result: string;
        row_policy_preservation: string;
        zero_leak: string;
      };
    };
  };
  prefill: {
    batchId: string;
    publishId: string;
    productId: string;
    hasRowPolicyAlert: boolean;
    views: StagingViewPrefill[];
  };
}

interface HardGateBlockedDetail {
  blockedViews?: Array<{
    viewName: string;
    missingPreservedKeys: string[];
    targetRoles: string[];
    blockReason?: "missing_row_policy_coverage" | "no_target_roles";
  }>;
}

export interface DataModelingStagingSlotProps {
  /**
   * Optional explicit switch override (used in tests or when parent already resolved module state).
   * When `false`, renders zero DOM and issues zero network requests.
   */
  enabled?: boolean;
  /**
   * Optional batchId (or productId fallback) focused via one-click jump from DataModelingStatusSlot (SC-08).
   */
  focusedBatch?: { batchId: string | null; productId: string } | null;
}

function isModuleDisabledError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === "DATA_MODELING_MODULE_DISABLED" || error.httpStatus === 404)
  );
}

function isPermissionDeniedError(error: unknown): boolean {
  return error instanceof ApiError && (error.httpStatus === 401 || error.httpStatus === 403);
}

export function DataModelingStagingSlot({ enabled, focusedBatch }: DataModelingStagingSlotProps) {
  const queryClient = useQueryClient();
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [roleSelection, setRoleSelection] = useState<{ batch: string; roles: string[]; noGrant: boolean } | null>(null);
  const [applyPrefillTemplates, setApplyPrefillTemplates] = useState(true);
  const [waiverConfirmed, setWaiverConfirmed] = useState(false);
  const [waiverReason, setWaiverReason] = useState("");
  const [hardGateBlock, setHardGateBlock] = useState<{
    message: string;
    blockedViews: Array<{
      viewName: string;
      missingPreservedKeys: string[];
      blockReason?: "missing_row_policy_coverage" | "no_target_roles";
    }>;
  } | null>(null);
  const [approvalSuccessMessage, setApprovalSuccessMessage] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ["data-modeling", "staging", "list"],
    queryFn: () => apiGet<StagingListResponse>("/api/admin/data-modeling/staging"),
    enabled: enabled !== false,
    retry: false
  });

  const detailQuery = useQuery({
    queryKey: ["data-modeling", "staging", "detail", selectedBatchId],
    queryFn: () =>
      apiGet<StagingBatchDetailResponse>(
        `/api/admin/data-modeling/staging/${encodeURIComponent(selectedBatchId!)}`
      ),
    enabled: enabled !== false && Boolean(selectedBatchId) && Boolean(listQuery.data?.enabled),
    retry: false
  });

  useEffect(() => {
    setRoleSelection(null);
    setHardGateBlock(null);
    setWaiverConfirmed(false);
    setWaiverReason("");
    setApprovalSuccessMessage(null);
  }, [selectedBatchId]);

  useEffect(() => {
    if (!focusedBatch) return;
    const target = listQuery.data?.batches.find(b =>
      b.status === "staged" && b.product.id === focusedBatch.productId &&
      (!focusedBatch.batchId || b.batchId === focusedBatch.batchId)
    );
    if (target) setSelectedBatchId(target.batchId);
  }, [focusedBatch, listQuery.data?.batches]);

  const views = detailQuery.data?.prefill.views ?? [];
  const managed = detailQuery.data?.batch.managedBatch;
  const review = detailQuery.data?.managedReview;
  const candidates = managed ? review?.roles ?? [] : [...new Set(views.flatMap(v => v.matchedUpstreamRoles.map(r => r.roleId)))].sort();
  const selection = roleSelection?.batch === selectedBatchId ? roleSelection : null;
  const targetRoles = selection?.roles ?? [];
  const noGrant = !managed && selection?.noGrant === true;
  const [filterText, setFilterText] = useState("");
  const ready = !detailQuery.isFetching && detailQuery.data?.batch.batchId === selectedBatchId &&
    (noGrant ? !views.some(v => v.requiresHardGate) && !targetRoles.length :
      targetRoles.length > 0 && targetRoles.every(id => candidates.includes(id)));

  const approveMutation = useMutation({
    mutationFn: async (batchId: string) => {
      const prefillViews = detailQuery.data?.prefill.views ?? [];
      if (!ready || batchId !== selectedBatchId) throw new Error("请重新核对授权范围");
      const rowPoliciesByView: Record<
        string,
        { template?: string; predicates?: Array<{ field: string; op: string; values: string[] }> }
      > = {};
      if (!managed && applyPrefillTemplates) {
        for (const view of prefillViews) {
          const templates = targetRoles.map(id =>
            view.suggestedRowPolicies.find(policy => policy.roleId === id)?.templateName);
          const first = templates[0];
          if (first && templates.every(template => template === first)) {
            rowPoliciesByView[view.viewName] = { template: first };
          }
        }
      }

      return apiPost<{ batch: StagingBatchDetailResponse["batch"]; waiverUsed: boolean }>(
        `/api/admin/data-modeling/staging/${encodeURIComponent(batchId)}/approve`,
        {
          targetRoles,
          ...(managed ? { expectedGeneration: review?.generation } : {}),
          rowPoliciesByView,
          waiverConfirmed,
          waiverReason: waiverReason.trim() || undefined
        }
      );
    },
    onSuccess: (data) => {
      setHardGateBlock(null);
      const reloaded = data.batch?.settlement?.reloaded === true;
      setApprovalSuccessMessage(
        data.batch?.managedBatch?.state === "active"
          ? "已切换到本次批准的版本，授权查询和拒绝检查均已通过。"
          : data.waiverUsed
          ? reloaded
            ? "已通过显式豁免审批并完成发布热重载，已写入配置审计日志。"
            : "已通过显式豁免审批并完成资产与权限落盘（执行层待重载生效），已写入配置审计日志。"
          : reloaded
            ? "已批准外部加工成品并完成发布热重载，已写入双主体配置审计日志。"
            : "已批准外部加工成品并完成资产与权限落盘（执行层待重载生效），已写入双主体配置审计日志。"
      );
      void queryClient.invalidateQueries({ queryKey: ["data-modeling", "staging"] });
      void queryClient.invalidateQueries({ queryKey: ["data-modeling", "status"] });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "row_policy_hard_gate_blocked") {
        const detail = (error.detail ?? {}) as HardGateBlockedDetail;
        setHardGateBlock({
          message: error.message,
          blockedViews: (detail.blockedViews ?? []).map((v) => ({
            viewName: v.viewName,
            missingPreservedKeys: v.missingPreservedKeys,
            ...(v.blockReason ? { blockReason: v.blockReason } : {})
          }))
        });
        return;
      }
      setHardGateBlock(null);
    }
  });

  // SC-13 / SC-14: Zero DOM rendering when module is disabled.
  if (enabled === false) {
    return null;
  }
  if (listQuery.isError && isModuleDisabledError(listQuery.error)) {
    return null;
  }
  // Avoid flashing external-modeling UI before confirming module enablement when `enabled` is not explicitly passed.
  if (enabled === undefined && listQuery.isLoading) {
    return null;
  }

  const batches = listQuery.data?.batches ?? [];
  const filter = filterText.trim().toLowerCase();
  const matches = batches.filter(item => [item.batchId, item.product.id, item.product.name]
    .some(value => value.toLowerCase().includes(filter)));
  const pendingCount = listQuery.data?.pendingCount ?? 0;

  return (
    <section
      className="grid gap-3 pt-2"
      data-testid="data-modeling-staging-slot"
      aria-label="外部加工成品暂存"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="pl-panel-title mb-0">外部加工成品暂存</p>
          <p className="text-xs text-fg-muted">
            血缘权限预填与防误放行审批（待审 <span data-testid="staging-pending-count">{pendingCount}</span> 条）
          </p>
        </div>
        <button
          type="button"
          className="pl-btn pl-btn--ghost text-xs"
          onClick={() => void listQuery.refetch()}
          disabled={listQuery.isFetching}
        >
          刷新暂存队列
        </button>
      </div>

      {listQuery.isLoading ? (
        <div className="pl-notice text-xs" data-testid="staging-loading-state">
          正在加载外部加工成品暂存队列…
        </div>
      ) : listQuery.isError ? (
        <div
          className="pl-validation-banner pl-validation-banner--danger grid gap-2"
          data-testid={
            isPermissionDeniedError(listQuery.error)
              ? "staging-permission-denied-state"
              : "staging-error-state"
          }
          role="alert"
        >
          <p className="text-xs font-medium">
            {isPermissionDeniedError(listQuery.error)
              ? "无权限访问外部加工成品暂存队列（Permission Denied）。请确认当前账号具备管理员权限。"
              : `外部加工成品暂存队列加载失败：${
                  listQuery.error instanceof Error ? listQuery.error.message : "未知错误"
                }`}
          </p>
          <div>
            <button
              type="button"
              className="pl-btn pl-btn--secondary text-xs"
              onClick={() => void listQuery.refetch()}
            >
              重试
            </button>
          </div>
        </div>
      ) : batches.length === 0 ? (
        <div className="pl-notice text-xs" data-testid="staging-empty-state">
          当前暂无待审外部加工成品暂存批次（0 条）。通过受控暂存通道提交的外部加工成品会默认隔离在此处，待管理员核对血缘权限预填后放行，不影响既有手动语义发布队列。
        </div>
      ) : (
        <div className="grid gap-2" data-testid="staging-batch-list">
          <label className="grid gap-1 text-xs">
            筛选批次
            <input className="pl-input" type="search" placeholder="产品名称、产品编号或批次编号"
              value={filterText} onChange={event => setFilterText(event.target.value)} />
          </label>
          {!matches.length ? (
            <div className="pl-notice text-xs" role="status">
              没有匹配的批次
              <button type="button" className="pl-btn pl-btn--secondary" onClick={() => setFilterText("")}>
                清除筛选
              </button>
            </div>
          ) : null}
          {matches.map((item) => {
            const isSelected = selectedBatchId === item.batchId;
            return (
              <div
                key={item.batchId}
                className="pl-validation-row grid gap-2"
                data-testid={`staging-batch-card-${item.batchId}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <strong>{item.product.name}</strong>
                      <span className="notranslate text-fg-muted" translate="no">
                        {item.product.id}
                      </span>
                      <span className="notranslate text-fg-muted" translate="no">
                        {item.publishId}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                      <span>
                        状态：{item.status === "approved_published" ? (item.evidenceSummary.batch ? "已审批，请核对加载状态" : "已批准发布") : item.status === "rejected" ? "已拒绝" : "待审暂存"}
                      </span>
                      <span>
                        校验门禁：
                        <span className="notranslate" translate="no">
                          {item.evidenceSummary.check_result}
                        </span>
                      </span>
                      <span>
                        行策略保留：
                        <span className="notranslate" translate="no">
                          {item.evidenceSummary.row_policy_preservation}
                        </span>
                      </span>
                      {item.requiresRowPolicyCount > 0 ? (
                        <span>需行策略保护：{item.requiresRowPolicyCount} 张表</span>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="pl-btn pl-btn--secondary text-xs"
                    onClick={() =>
                      setSelectedBatchId(isSelected ? null : item.batchId)
                    }
                    data-testid={`staging-inspect-${item.batchId}`}
                  >
                    {isSelected ? "收起血缘预填" : "核对血缘权限预填"}
                  </button>
                </div>

                {isSelected ? (
                  <div
                    className="grid gap-3 pt-2"
                    data-testid="staging-batch-detail"
                  >
                    {detailQuery.isLoading ? (
                      <p className="pl-notice text-xs" data-testid="staging-detail-loading">
                        正在计算上游血缘与行策略模板预填建议…
                      </p>
                    ) : detailQuery.isError ? (
                      <div className="pl-validation-banner pl-validation-banner--danger text-xs">
                        批次详情加载失败：
                        {detailQuery.error instanceof Error
                          ? detailQuery.error.message
                          : "未知错误"}
                      </div>
                    ) : detailQuery.data ? (
                      <>
                        {managed ? (
                          <div className="grid gap-1 text-xs" data-testid="managed-review">
                            <p>产品版本 <span className="notranslate break-all" translate="no">{managed.revision_id}</span></p>
                            <p>数据核验时间 <span className="notranslate" translate="no">{detailQuery.data.batch.bundle.evidence_summary.checked_at ?? "未知"}</span></p>
                            {managed.state === "active" ? (
                              detailQuery.data.managedLoaded && !detailQuery.isFetching
                                ? <p data-testid="managed-loaded">当前生效，发布代次 {managed.generation}</p>
                                : <p role="alert">加载状态待核实，请刷新后确认。</p>
                            ) : null}
                            {review ? (
                              <p>当前角色 <span className="notranslate" translate="no">{review.previousRoles?.join("、") || "无"}</span>
                                ，本次选择 <span className="notranslate" translate="no">{targetRoles.join("、") || "未选择"}</span>
                              </p>
                            ) : null}
                            {review?.preview ? (
                              <p data-testid="managed-preview-count">
                                共 {review.preview.total} 行，抽样 {review.preview.sample} 行
                                {review.preview.truncated ? "（已按预览上限截断）" : ""}
                              </p>
                            ) : null}
                            <p>数据覆盖 <span className="notranslate" translate="no">{managed.coverage.start} ～ {managed.coverage.end}</span></p>
                            <p>加工运行 <span className="notranslate break-all" translate="no">{managed.run_id}</span></p>
                            {managed.warnings.length > 0 ? (
                              <p className="pl-validation-banner pl-validation-banner--warning">
                                请先核对质量告警 <span className="notranslate" translate="no">{managed.warnings.join("、")}</span>
                              </p>
                            ) : null}
                            {managed.state === "superseded" ? <p>该版本已被替换。</p> : null}
                            {item.status === "staged" && !review ? (
                              <p role="alert">预览已隐藏，暂不能审批。请核对独立审核权限、批次证明和加载状态。</p>
                            ) : null}
                          </div>
                        ) : null}
                        {detailQuery.data.prefill.views.map((view) => (
                          <div
                            key={view.viewName}
                            className="grid gap-1 text-xs"
                            data-testid={`staging-view-prefill-${view.viewName}`}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <strong className="notranslate" translate="no">
                                {view.schema}.{view.viewName}
                              </strong>
                              {view.requiresHardGate ? (
                                <span data-testid={`staging-row-policy-alert-${view.viewName}`}>
                                  {managed ? "按已登记的隔离键限制可见行，审批时不能豁免。" : "受上游行策略保护（需配置行策略模板或显式豁免）"}
                                </span>
                              ) : null}
                            </div>
                            <p className="text-fg-muted">
                              上游血缘：
                              <span className="notranslate" translate="no">
                                {view.upstreamLineage.join(", ") || "无"}
                              </span>
                            </p>
                            {view.preservedKeys.length > 0 ? (
                              <p className="text-fg-muted">
                                继承行权限键：
                                <span className="notranslate" translate="no">
                                  {view.preservedKeys.join(", ")}
                                </span>
                              </p>
                            ) : null}
                            {view.suggestedRowPolicies.length > 0 ? (
                              <div className="grid gap-1" data-testid={`staging-prefill-suggestions-${view.viewName}`}>
                                <p className="font-medium">血缘权限预填建议：</p>
                                {view.suggestedRowPolicies.map((suggestion) => (
                                  <p key={`${view.viewName}-${suggestion.roleId}`} className="text-fg-muted">
                                    角色{" "}
                                    <span className="notranslate" translate="no">
                                      {suggestion.roleId}
                                    </span>{" "}
                                    →{" "}
                                    {suggestion.templateName ? (
                                      <>
                                        行策略模板{" "}
                                        <span className="notranslate" translate="no">
                                          {suggestion.templateName}
                                        </span>
                                      </>
                                    ) : (
                                      <>
                                        按{" "}
                                        <span className="notranslate" translate="no">
                                          {suggestion.preservedKeys.join(", ")}
                                        </span>{" "}
                                        配置行策略
                                      </>
                                    )}
                                  </p>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ))}

                        {item.status === "staged" ? (
                          <fieldset className="grid gap-2 text-xs" disabled={approveMutation.isPending}>
                            <legend className="font-medium">选择授权角色</legend>
                            <p className="text-fg-muted">{managed ? "只有勾选的角色可以查询新版本。切换前仍使用已生效版本。" : "勾选的角色将获得本批次所有视图的访问权限。未勾选的角色保留已有权限。"}</p>
                            {candidates.map(id => (
                              <label key={id} className="flex items-center gap-2">
                                <input type="checkbox" checked={targetRoles.includes(id)}
                                  data-testid={`staging-role-${id}`}
                                  onChange={e => setRoleSelection({ batch: item.batchId, noGrant: false,
                                    roles: e.target.checked ? [...targetRoles, id] : targetRoles.filter(r => r !== id) })} />
                                <span className="notranslate" translate="no">{id}</span>
                              </label>
                            ))}
                            {!managed && !views.some(v => v.requiresHardGate) ? (
                              <label className="flex items-center gap-2">
                                <input type="checkbox" checked={noGrant} data-testid="staging-no-grant"
                                  onChange={e => setRoleSelection({ batch: item.batchId, roles: [], noGrant: e.target.checked })} />
                                <span>仅发布，不新增角色授权（已有通配授权仍可能生效）</span>
                              </label>
                            ) : null}
                            {!candidates.length && views.some(v => v.requiresHardGate)
                              ? <p role="alert">未匹配到可授权角色，请先核对上游表权限。</p> : null}
                          </fieldset>
                        ) : detailQuery.data.batch.approvedRoles ? (
                          <p className="text-xs" data-testid="staging-approved-roles">本次授权角色：
                            <span className="notranslate" translate="no">{detailQuery.data.batch.approvedRoles.join(", ") || "无新增授权"}</span>
                          </p>
                        ) : null}

                        {hardGateBlock ? (
                          <div
                            className="pl-validation-banner pl-validation-banner--danger grid gap-2 text-xs"
                            data-testid="staging-hard-gate-banner"
                            role="alert"
                          >
                            <p className="font-medium">防误放行硬门闩已阻断审批</p>
                            <p>{hardGateBlock.message}</p>
                            {hardGateBlock.blockedViews.length > 0 ? (
                              <ul className="list-none p-0 m-0 grid gap-1">
                                {hardGateBlock.blockedViews.map((bv) => (
                                  <li key={bv.viewName}>
                                    视图{" "}
                                    <span className="notranslate" translate="no">
                                      {bv.viewName}
                                    </span>{" "}
                                    {bv.blockReason === "no_target_roles" ? (
                                      <span>未匹配到目标业务角色（targetRoles 为空），无法落实行策略</span>
                                    ) : (
                                      <>
                                        缺失行策略键：
                                        <span className="notranslate" translate="no">
                                          {bv.missingPreservedKeys.join(", ") || "全部行策略"}
                                        </span>
                                      </>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                            <label className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={waiverConfirmed}
                                onChange={(e) => setWaiverConfirmed(e.target.checked)}
                                data-testid="staging-waiver-checkbox"
                              />
                              <span>我已核实并确认豁免该批次的行策略继承检查（将记入配置审计日志）</span>
                            </label>
                            {waiverConfirmed ? (
                              <input
                                type="text"
                                className="pl-input text-xs"
                                placeholder="请填写显式豁免原因（必填）"
                                value={waiverReason}
                                onChange={(e) => setWaiverReason(e.target.value)}
                                data-testid="staging-waiver-reason"
                              />
                            ) : null}
                          </div>
                        ) : null}

                        {approveMutation.isError && approveMutation.variables === item.batchId && !hardGateBlock ? (
                          <p className="pl-validation-banner pl-validation-banner--danger text-xs" role="alert">
                            审批未确认，请核对批次状态和目标连接后重试。
                          </p>
                        ) : null}
                        {approvalSuccessMessage ? (
                          <div
                            className="pl-validation-banner pl-validation-banner--success text-xs"
                            data-testid="staging-approve-success"
                          >
                            {approvalSuccessMessage}
                          </div>
                        ) : null}

                        {item.status === "staged" ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            {!managed ? <label className="flex items-center gap-2 text-xs">
                              <input
                                type="checkbox"
                                checked={applyPrefillTemplates}
                                onChange={(e) => setApplyPrefillTemplates(e.target.checked)}
                                data-testid="staging-apply-prefill-checkbox"
                              />
                              <span>应用推荐的行策略模板预填</span>
                            </label> : null}
                            <button
                              type="button"
                              className="pl-btn pl-btn--secondary text-xs"
                              disabled={!ready || approveMutation.isPending}
                              onClick={() => approveMutation.mutate(item.batchId)}
                              data-testid={`staging-approve-btn-${item.batchId}`}
                            >
                              {approveMutation.isPending ? "正在审批并热重载…" : managed ? "批准并切换版本" : "批准并热重载上线"}
                            </button>
                          </div>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
