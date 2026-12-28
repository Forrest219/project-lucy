import { useQuery } from "@tanstack/react-query";
import { ApiError, apiGet } from "../lib/apiClient";

export type ModelingFreshnessState = "fresh" | "stale_warn" | "stale_error" | "unknown";

export type ModelingLifecycleStage =
  | "draft"
  | "building"
  | "in_review"
  | "scheduled_paused"
  | "prod_ready"
  | "degraded"
  | "blocked";

export type ModelingSyncState = "not_pushed" | "staged" | "published" | "push_failed";

export interface ModelingProductStatusItem {
  product_id: string;
  product_name?: string;
  status: ModelingLifecycleStage;
  handoff_id: string | null;
  last_prod_run_at: string | null;
  next_scheduled_at: string | null;
  freshness_state: ModelingFreshnessState;
  sync_state: ModelingSyncState;
  data_as_of: string | null;
  sla_warning?: string;
  batch_id?: string | null;
  updated_at: string;
}

export interface ModelingStatusListResponse {
  enabled: true;
  engineUnavailable: boolean;
  engineMessage?: string;
  totalCount: number;
  items: ModelingProductStatusItem[];
}

export interface DataModelingStatusSlotProps {
  /**
   * Optional explicit switch override (used in tests or when parent already resolved module state).
   * When `false`, renders zero DOM and issues zero network requests (SC-04).
   */
  enabled?: boolean;
  /**
   * Callback invoked when the administrator clicks the one-click jump action on a `staged` entry (SC-08).
   */
  onJumpToStagedBatch?: (batchId: string | null, productId: string) => void;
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

function stageLabel(stage: ModelingLifecycleStage): string {
  switch (stage) {
    case "draft":
      return "草稿";
    case "building":
      return "构建中";
    case "in_review":
      return "待审批";
    case "scheduled_paused":
      return "调度已暂停";
    case "prod_ready":
      return "生产就绪";
    case "degraded":
      return "降级";
    case "blocked":
      return "已阻断";
    default:
      return stage;
  }
}

function freshnessLabel(state: ModelingFreshnessState): string {
  switch (state) {
    case "fresh":
      return "新鲜";
    case "stale_warn":
      return "延迟告警";
    case "stale_error":
      return "超 SLA 滞后";
    case "unknown":
    default:
      return "未知";
  }
}

function syncStateLabel(state: ModelingSyncState): string {
  switch (state) {
    case "not_pushed":
      return "未推送";
    case "staged":
      return "待审暂存";
    case "published":
      return "已发布上线";
    case "push_failed":
      return "推送失败";
    default:
      return state;
  }
}

export function DataModelingStatusSlot({
  enabled,
  onJumpToStagedBatch
}: DataModelingStatusSlotProps) {
  const statusQuery = useQuery({
    queryKey: ["data-modeling", "status", "list"],
    queryFn: () => apiGet<ModelingStatusListResponse>("/api/admin/data-modeling/status"),
    enabled: enabled !== false,
    retry: false
  });

  // SC-04: Zero DOM rendering when module is disabled.
  if (enabled === false) {
    return null;
  }
  if (statusQuery.isError && isModuleDisabledError(statusQuery.error)) {
    return null;
  }
  if (enabled === undefined && statusQuery.isLoading) {
    return null;
  }

  const items = statusQuery.data?.items ?? [];
  const totalCount = statusQuery.data?.totalCount ?? items.length;
  const engineUnavailable = statusQuery.data?.engineUnavailable === true;

  return (
    <section
      className="grid gap-3 pt-2"
      data-testid="data-modeling-status-slot"
      aria-label="外部加工异步状态"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="pl-panel-title mb-0">外部加工异步状态</p>
          <p className="text-xs text-fg-muted">
            加工血缘与物理新鲜度只读追踪（当前 <span data-testid="modeling-status-total-count">{totalCount}</span> 条）
          </p>
        </div>
        <button
          type="button"
          className="pl-btn pl-btn--ghost text-xs"
          onClick={() => void statusQuery.refetch()}
          disabled={statusQuery.isFetching}
          data-testid="modeling-status-refresh-btn"
        >
          {statusQuery.isRefetching ? (
            <span role="status" data-testid="modeling-status-loading-state">正在刷新状态…</span>
          ) : "刷新状态"}
        </button>
      </div>

      {statusQuery.isLoading ? (
        <div className="pl-notice text-xs" data-testid="modeling-status-loading-state">
          正在加载外部加工异步状态快照…
        </div>
      ) : statusQuery.isError ? (
        <div
          className="pl-validation-banner pl-validation-banner--danger grid gap-2"
          data-testid={
            isPermissionDeniedError(statusQuery.error)
              ? "modeling-status-permission-denied-state"
              : "modeling-status-error-state"
          }
          role="alert"
        >
          <p className="text-xs font-medium">
            {isPermissionDeniedError(statusQuery.error)
              ? "无权限查看外部加工异步状态（Permission Denied）。请确认当前账号具备管理员权限。"
              : `加工引擎状态暂不可用：${
                  statusQuery.error instanceof Error ? statusQuery.error.message : "未知错误"
                }`}
          </p>
          <div>
            <button
              type="button"
              className="pl-btn pl-btn--secondary text-xs"
              onClick={() => void statusQuery.refetch()}
            >
              重试
            </button>
          </div>
        </div>
      ) : (
        <>
          {engineUnavailable ? (
            <div
              className="pl-validation-banner pl-validation-banner--danger text-xs"
              data-testid="modeling-status-engine-unavailable"
              role="alert"
            >
              {statusQuery.data?.engineMessage || "部分加工状态暂不可用"}。请以本地批次记录为准。
            </div>
          ) : null}

          {items.length === 0 ? (
            <div className="pl-notice text-xs" data-testid="modeling-status-empty-state">
              当前暂无在途外部加工追踪记录（0 条）。通过受控流程提交的外部加工任务会在此处展示只读进度与物理新鲜度水位。
            </div>
          ) : (
            <div className="grid gap-2" data-testid="modeling-status-list">
              {items.map((item) => (
                <div
                  key={item.product_id}
                  className="pl-validation-row grid gap-2"
                  data-testid={`modeling-status-card-${item.product_id}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="grid gap-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <strong>{item.product_name || item.product_id}</strong>
                        <span className="notranslate text-fg-muted" translate="no">
                          {item.product_id}
                        </span>
                        {item.handoff_id ? (
                          <span className="text-fg-muted">
                            交接单{" "}
                            <span className="notranslate" translate="no">
                              {item.handoff_id}
                            </span>
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                        <span>
                          阶段：{stageLabel(item.status)}（
                          <span className="notranslate" translate="no">
                            {item.status}
                          </span>
                          ）
                        </span>
                        <span>
                          物理新鲜度：{freshnessLabel(item.freshness_state)}（
                          <span className="notranslate" translate="no">
                            {item.freshness_state}
                          </span>
                          ）
                        </span>
                        <span>
                          同步状态：{syncStateLabel(item.sync_state)}（
                          <span className="notranslate" translate="no">
                            {item.sync_state}
                          </span>
                          ）
                        </span>
                        {item.next_scheduled_at && Date.parse(item.next_scheduled_at) > Date.now() ? (
                          <span data-testid="modeling-next-run">
                            下次调度（北京时间）
                            <time className="notranslate" translate="no" dateTime={item.next_scheduled_at}>
                              {new Date(item.next_scheduled_at).toLocaleString("zh-CN", {
                                timeZone: "Asia/Shanghai", hour12: false
                              })}
                            </time>
                          </span>
                        ) : null}
                        {item.data_as_of ? (
                          <span>
                            数据水位：
                            <span className="notranslate" translate="no">
                              {item.data_as_of}
                            </span>
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {item.sync_state === "staged" && onJumpToStagedBatch ? (
                      <button
                        type="button"
                        className="pl-btn pl-btn--secondary text-xs"
                        onClick={() => onJumpToStagedBatch(item.batch_id ?? null, item.product_id)}
                        data-testid={`modeling-status-jump-${item.product_id}`}
                      >
                        前往待审批次
                      </button>
                    ) : null}
                  </div>

                  {item.freshness_state === "stale_error" ? (
                    <div
                      className="pl-validation-banner pl-validation-banner--danger text-xs"
                      data-testid={`modeling-status-stale-warning-${item.product_id}`}
                      role="alert"
                    >
                      {item.sla_warning || "该加工表物理新鲜度已超出 SLA 阈值，口径可能滞后。"}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
