/**
 * REQ-0212 · PG effective-progress zone on PublishWorkbench.
 *
 * Spec: docs/specs/lucy-20261214-detail-publication-guidance-spec.md
 * - Always request guidanceVersion=2; tolerate legacy payloads without it.
 * - Status is read-only: never write, never auto-sync, never clear GR files.
 * - Display alone must not replace permission or activity write gates.
 * - Workbench write CTAs share this query + related-active batch gate (fail-closed).
 */

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiGet } from "../../lib/apiClient";
import { queryKeys } from "../../lib/queryKeys";

export const DETAIL_PUBLICATION_GUIDANCE_VERSION = 2 as const;

export const DETAIL_PUBLICATION_GUIDANCE_PATH =
  `/api/semantic-assets/publish-authority?guidanceVersion=${DETAIL_PUBLICATION_GUIDANCE_VERSION}` as const;

export type DetailPublicationGuidanceAction = "run_sync_index" | "check_release_status";

export type DetailPublicationGuidanceRelated = {
  status: "none" | "active" | "uncertain" | "terminal_unproven";
  releaseId?: string;
  phase?: string;
  reason?: string;
  recoveryOpen?: boolean;
};

export type DetailPublicationGuidancePayload =
  | {
      state: "proven";
      generation: number;
      guidanceVersion?: number;
    }
  | {
      state: "unavailable";
      reason: string;
      hint: string;
      observedGeneration?: number;
      action?: DetailPublicationGuidanceAction;
      guidanceVersion?: number;
      related?: DetailPublicationGuidanceRelated;
    };

/** Module-scoped so Workbench + panel consumers share one in-flight sequence. */
let guidanceRequestSeq = 0;
let guidanceAppliedData: DetailPublicationGuidancePayload | null = null;

export type GuidancePresentationKind =
  | "proven"
  | "waiting"
  | "advise_sync"
  | "handoff"
  | "verify"
  | "legacy_unavailable";

export type GuidancePresentation = {
  kind: GuidancePresentationKind;
  title: string;
  body: string;
  /** True only when the negotiated payload explicitly advises manual sync. */
  showsSyncAdvice: boolean;
  /** True when the UI must forbid "再次同步" wording. */
  forbidsResync: boolean;
  generation?: number;
  releaseId?: string;
  phase?: string;
  reason?: string;
  guidanceVersion?: number;
};

/** True when a response sequence is still the latest in-flight read. */
export function shouldApplyGuidanceResponse(responseSeq: number, latestSeq: number): boolean {
  return responseSeq === latestSeq;
}

/** Pure classifier — unit-tested without React. */
export function presentDetailPublicationGuidance(
  data: DetailPublicationGuidancePayload | null | undefined
): GuidancePresentation | null {
  if (!data) return null;

  if (data.state === "proven") {
    return {
      kind: "proven",
      title: "当前已生效",
      body: "生效证明成立。请重试原明细请求；另有发布批次时其进度单独列出，不统一拦截合法查询。",
      showsSyncAdvice: false,
      forbidsResync: true,
      generation: data.generation,
      guidanceVersion: data.guidanceVersion
    };
  }

  const releaseId = data.related?.releaseId;
  const phase = data.related?.phase;
  const reason = data.reason;
  const guidanceVersion = data.guidanceVersion;

  if (data.action === "check_release_status") {
    return {
      kind: "waiting",
      title: "正在发布",
      body: data.hint || "正在发布，请查看进度，无需再次同步。",
      showsSyncAdvice: false,
      forbidsResync: true,
      releaseId,
      phase,
      reason,
      guidanceVersion
    };
  }

  if (data.action === "run_sync_index") {
    return {
      kind: "advise_sync",
      title: "需要确认后同步",
      body:
        data.hint ||
        "生效证据链未闭合。请先核对待发布变更，再由有权限人员在本栏既有「同步索引」入口确认执行；本区不会自动写入。",
      showsSyncAdvice: true,
      forbidsResync: false,
      releaseId,
      phase,
      reason,
      guidanceVersion
    };
  }

  // Legacy dialect omits action while a related release is active; still forbid resync.
  if (!data.action && /正在发布|无需再次同步/.test(data.hint)) {
    return {
      kind: "waiting",
      title: "正在发布",
      body: data.hint,
      showsSyncAdvice: false,
      forbidsResync: true,
      releaseId,
      phase,
      reason,
      guidanceVersion
    };
  }

  const relatedStatus = data.related?.status;
  if (
    relatedStatus === "terminal_unproven" ||
    data.related?.recoveryOpen === true ||
    /recovery|terminal|handoff|ops/i.test(data.hint)
  ) {
    return {
      kind: "handoff",
      title: "需交运维核验",
      body: data.hint || "发布结束后仍缺生效证明或存在未决写入，请交运维核验后处理；系统不会自动恢复。",
      showsSyncAdvice: false,
      forbidsResync: true,
      releaseId,
      phase,
      reason,
      guidanceVersion
    };
  }

  if (
    relatedStatus === "uncertain" ||
    !data.action ||
    /无法确认|核验|刷新后/i.test(data.hint)
  ) {
    return {
      kind: guidanceVersion === 2 ? "verify" : "legacy_unavailable",
      title: "状态待核验",
      body: data.hint || "当前无法确认发布状态，请刷新后核验；暂不建议写入或再次同步。",
      showsSyncAdvice: false,
      forbidsResync: true,
      releaseId,
      phase,
      reason,
      guidanceVersion
    };
  }

  return {
    kind: "legacy_unavailable",
    title: "生效证明不可用",
    body: data.hint || "生效证据链未闭合，明细查询按保护策略暂不可用。",
    showsSyncAdvice: false,
    forbidsResync: true,
    releaseId,
    phase,
    reason,
    guidanceVersion
  };
}

/**
 * Shared write gate for sync-index / confirm-submit / full rebuild / GR republish.
 * Fail-closed: missing, loading, read error, waiting, conflict, or handoff blocks writes.
 * Proven and explicit run_sync_index remain writable; unrelated releases do not expand this.
 */
export type PublicationWriteGateReason =
  | "proven"
  | "advise_sync"
  | "loading"
  | "read_error"
  | "waiting"
  | "verify"
  | "handoff"
  | "unavailable"
  | "local_inflight";

export type PublicationWriteGate =
  | { allowed: true; reason: "proven" | "advise_sync" }
  | { allowed: false; reason: Exclude<PublicationWriteGateReason, "proven" | "advise_sync"> };

/** True when guidance names a related in-flight release batch (not any recent release). */
export function hasRelatedActivePublicationBatch(
  data: DetailPublicationGuidancePayload | null | undefined
): boolean {
  if (!data || data.state === "proven") return false;
  return data.related?.status === "active";
}

export function resolvePublicationWriteGate(input: {
  data: DetailPublicationGuidancePayload | null | undefined;
  isPending: boolean;
  isFetching?: boolean;
  isError: boolean;
  localWritePending?: boolean;
}): PublicationWriteGate {
  if (input.localWritePending) {
    return { allowed: false, reason: "local_inflight" };
  }
  // Stale cache must not keep writes open after a read failure (PG-E4 / CR).
  if (input.isError) {
    return { allowed: false, reason: "read_error" };
  }
  // Fail closed while any read is in flight — including refetch with proven/advise cache.
  if (input.isPending || input.isFetching) {
    return { allowed: false, reason: "loading" };
  }
  if (!input.data) {
    return { allowed: false, reason: "unavailable" };
  }

  if (hasRelatedActivePublicationBatch(input.data)) {
    return { allowed: false, reason: "waiting" };
  }

  const presentation = presentDetailPublicationGuidance(input.data);
  if (!presentation) {
    return { allowed: false, reason: "unavailable" };
  }
  if (presentation.kind === "proven") {
    return { allowed: true, reason: "proven" };
  }
  if (presentation.kind === "advise_sync" && presentation.showsSyncAdvice) {
    return { allowed: true, reason: "advise_sync" };
  }
  if (presentation.kind === "waiting") {
    return { allowed: false, reason: "waiting" };
  }
  if (presentation.kind === "verify") {
    return { allowed: false, reason: "verify" };
  }
  if (presentation.kind === "handoff") {
    return { allowed: false, reason: "handoff" };
  }
  return { allowed: false, reason: "unavailable" };
}

export function publicationWriteBlockedCopy(reason: PublicationWriteGate["reason"] | undefined): string {
  switch (reason) {
    case "loading":
      return "正在读取生效状态，暂不能同步或重建。";
    case "read_error":
      return "生效状态读取失败，请刷新后再试；暂不能同步或重建。";
    case "waiting":
      return "相关发布仍在进行，请查看进度，无需再次同步。";
    case "verify":
      return "发布状态待核验，暂不能同步或重建。";
    case "handoff":
      return "需交运维核验后处理，暂不能在此同步或重建。";
    case "local_inflight":
      return "写入进行中，请等待完成。";
    case "unavailable":
    default:
      return "当前不能确认可安全同步，暂不能同步或重建。";
  }
}

export async function fetchDetailPublicationGuidance(): Promise<DetailPublicationGuidancePayload> {
  const seq = ++guidanceRequestSeq;
  const data = await apiGet<DetailPublicationGuidancePayload>(DETAIL_PUBLICATION_GUIDANCE_PATH);
  // Ignore out-of-order completions so a slow older read cannot overwrite a newer terminal.
  if (shouldApplyGuidanceResponse(seq, guidanceRequestSeq)) {
    guidanceAppliedData = data;
    return data;
  }
  return guidanceAppliedData ?? data;
}

export function useDetailPublicationGuidanceQuery(): UseQueryResult<DetailPublicationGuidancePayload> {
  return useQuery({
    queryKey: queryKeys.detailPublicationGuidance,
    queryFn: fetchDetailPublicationGuidance,
    staleTime: 0,
    refetchOnWindowFocus: false,
    // Manual refresh only — avoid silent retry loops on disconnect (PG-E4).
    retry: false
  });
}

export type DetailPublicationGuidancePanelProps = {
  /** Optional focus scope — never steals focus from the GR upload zone. */
  suppressAutoFocus?: boolean;
};

export function DetailPublicationGuidancePanel(_props: DetailPublicationGuidancePanelProps) {
  const guidanceQuery = useDetailPublicationGuidanceQuery();

  const isLoading = guidanceQuery.isFetching || guidanceQuery.isPending;
  const loadFailed = Boolean(guidanceQuery.error);
  // Never surface stale proven/advise copy while loading or after a failed refresh.
  const presentation =
    !isLoading && !loadFailed
      ? presentDetailPublicationGuidance(guidanceQuery.data ?? null)
      : null;

  return (
    <section
      className="grid gap-2 rounded-md border border-border-default bg-bg-subtle p-3 text-sm"
      data-testid="detail-publication-guidance"
      aria-label="生效进度"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="pl-panel-title mb-0 text-sm">生效进度</p>
        <button
          type="button"
          className="pl-btn pl-btn--ghost pl-btn--sm"
          onClick={() => {
            void guidanceQuery.refetch();
          }}
          disabled={guidanceQuery.isFetching}
          data-testid="detail-publication-guidance-refresh"
        >
          {guidanceQuery.isFetching ? "刷新中…" : "刷新进度"}
        </button>
      </div>

      {isLoading ? (
        <p className="text-xs text-fg-muted" data-testid="detail-publication-guidance-loading">
          正在读取生效状态…加载期间不显示同步建议，也不开启写入。
        </p>
      ) : null}

      {loadFailed && !isLoading ? (
        <div
          className="rounded-md border border-danger bg-danger-soft p-2 text-xs"
          data-testid="detail-publication-guidance-error"
          role="status"
        >
          <p className="font-medium text-danger-strong mb-1">生效状态读取失败</p>
          <p className="text-fg-muted">
            请刷新进度后重试；读取异常时不能同步或重建。待发布文件与校验结果仍保留在左侧上传区。
          </p>
        </div>
      ) : null}

      {presentation ? (
        <div
          className="grid gap-1 text-xs"
          data-testid="detail-publication-guidance-body"
          data-kind={presentation.kind}
          data-forbids-resync={presentation.forbidsResync ? "true" : "false"}
          data-shows-sync-advice={presentation.showsSyncAdvice ? "true" : "false"}
        >
          <p className="font-medium text-fg-default">{presentation.title}</p>
          <p className="text-fg-muted" data-testid="detail-publication-guidance-hint">
            {presentation.body}
          </p>
          {presentation.kind === "waiting" || presentation.kind === "verify" ? (
            <p className="text-fg-muted" data-testid="detail-publication-guidance-no-resync">
              无需再次同步；本区只读刷新，不触发写入。
            </p>
          ) : null}
          {presentation.kind === "handoff" ? (
            <p className="text-fg-muted" data-testid="detail-publication-guidance-handoff">
              请交运维核验；本区不提供同步或重建入口。
            </p>
          ) : null}
          {presentation.kind === "advise_sync" && !presentation.generation ? (
            <p className="text-fg-muted" data-testid="detail-publication-guidance-no-baseline">
              当前没有可用的生效基线；确认变更后，由有权限人员执行一次同步索引。
            </p>
          ) : null}
          {presentation.showsSyncAdvice ? (
            <p className="text-fg-muted" data-testid="detail-publication-guidance-sync-pointer">
              写入仍走本栏既有「同步索引」门禁与确认；本区展示不能代替权限或活动写保护。
            </p>
          ) : null}
          <dl className="grid gap-1 m-0" data-testid="detail-publication-guidance-facts">
            {presentation.generation !== undefined ? (
              <div className="flex flex-wrap gap-1">
                <dt className="text-fg-muted">证明代次</dt>
                <dd className="m-0 notranslate font-mono" translate="no">
                  {presentation.generation}
                </dd>
              </div>
            ) : null}
            {presentation.reason ? (
              <div className="flex flex-wrap gap-1">
                <dt className="text-fg-muted">原因</dt>
                <dd className="m-0 notranslate font-mono" translate="no">
                  {presentation.reason}
                </dd>
              </div>
            ) : null}
            {presentation.releaseId ? (
              <div className="flex flex-wrap gap-1">
                <dt className="text-fg-muted">批次</dt>
                <dd className="m-0 notranslate font-mono" translate="no">
                  {presentation.releaseId}
                </dd>
              </div>
            ) : null}
            {presentation.phase ? (
              <div className="flex flex-wrap gap-1">
                <dt className="text-fg-muted">阶段</dt>
                <dd className="m-0 notranslate font-mono" translate="no">
                  {presentation.phase}
                </dd>
              </div>
            ) : null}
            {presentation.guidanceVersion !== undefined ? (
              <div className="flex flex-wrap gap-1">
                <dt className="text-fg-muted">指引版本</dt>
                <dd className="m-0 notranslate font-mono" translate="no">
                  {presentation.guidanceVersion}
                </dd>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1" data-testid="detail-publication-guidance-legacy">
                <dt className="text-fg-muted">指引版本</dt>
                <dd className="m-0 text-fg-muted">未协商（兼容旧回包）</dd>
              </div>
            )}
          </dl>
        </div>
      ) : null}
    </section>
  );
}
