import { useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "../../lib/apiClient";
import { publishSemanticAssets } from "../../lib/semantic-assets";
import { queryKeys } from "../../lib/queryKeys";
import type { QueryBindRisk, SemanticAssetReleaseRecord } from "../../lib/types";
import { QueryBindRiskPanel } from "./QueryBindRiskPanel";
import {
  mergeQueryBindRisks,
  parsePublishGatePayload,
  validationHasQueryBindExposure
} from "./query-bind-utils";

/**
 * REQ-0126 / SC-12 — workbench 深链 validationId（非维护包 batch）时的确认面。
 * 风险在首次 publish 409 或 validate 留存里披露；勾选后重试成交。
 */
export type PublishSnapshotConfirmPanelProps = {
  validationId: string;
  onPublished?: (release: SemanticAssetReleaseRecord) => void;
};

export function PublishSnapshotConfirmPanel(props: PublishSnapshotConfirmPanelProps) {
  const { validationId, onPublished } = props;
  const queryClient = useQueryClient();
  const [acknowledgeQueryBindRisk, setAcknowledgeQueryBindRisk] = useState(false);
  const [allowManifestShadow, setAllowManifestShadow] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [queryBindRisks, setQueryBindRisks] = useState<QueryBindRisk[]>([]);
  const [pendingConfirmations, setPendingConfirmations] = useState<string[]>([]);
  const [nextSteps, setNextSteps] = useState<string[]>([]);
  const [gateMessage, setGateMessage] = useState<string | null>(null);
  const idempotencyKeyRef = useRef(`idem_snapshot_${validationId}_${Math.random().toString(36).slice(2, 10)}`);

  const needsQueryBindAck =
    pendingConfirmations.includes("acknowledgeQueryBindRisk") ||
    validationHasQueryBindExposure(null, queryBindRisks);
  const needsShadowAck = pendingConfirmations.includes("allowManifestShadow");
  const needsOverwriteAck = pendingConfirmations.includes("confirmOverwrite");

  const publishMutation = useMutation({
    mutationFn: () =>
      publishSemanticAssets({
        validationId,
        acknowledgeQueryBindRisk: acknowledgeQueryBindRisk || undefined,
        allowManifestShadow: allowManifestShadow || undefined,
        confirmOverwrite: confirmOverwrite || undefined,
        idempotencyKey: idempotencyKeyRef.current
      }),
    onSuccess: (data) => {
      setGateMessage(null);
      toast.success(`发布已受理 ${data.release.id}，索引同步中。`, { id: "workbench-snapshot-publish" });
      onPublished?.(data.release);
      void queryClient.invalidateQueries({ queryKey: queryKeys.semanticAssetReleases });
    },
    onError: (err) => {
      const apiError = err instanceof ApiError ? err : null;
      if (!apiError) {
        toast.error(`发布失败：${err instanceof Error ? err.message : "未知错误"}`);
        return;
      }
      const gate = parsePublishGatePayload(apiError.data);
      if (gate.queryBindRisks?.length) {
        setQueryBindRisks((prev) => mergeQueryBindRisks(null, [...prev, ...gate.queryBindRisks!]));
      }
      if (gate.pendingConfirmations?.length) setPendingConfirmations(gate.pendingConfirmations);
      if (gate.nextSteps?.length) setNextSteps(gate.nextSteps);
      setGateMessage(apiError.message);
      if (
        apiError.code === "QUERY_BIND_ACK_REQUIRED" ||
        apiError.code === "OVERLAY_MANIFEST_CONFLICT" ||
        apiError.code === "VALIDATION_GATE_FAILED"
      ) {
        toast.error(apiError.message, { id: "workbench-snapshot-publish" });
        return;
      }
      if (apiError.code === "PUBLISH_IN_PROGRESS") {
        toast.error("已有发布批次正在进行，请等待当前批次完成。");
        return;
      }
      toast.error(`发布失败：${apiError.message}`);
    }
  });

  const canPublish = useMemo(() => {
    if (publishMutation.isPending) return false;
    if (needsQueryBindAck && !acknowledgeQueryBindRisk) return false;
    if (needsShadowAck && !allowManifestShadow) return false;
    if (needsOverwriteAck && !confirmOverwrite) return false;
    return true;
  }, [
    publishMutation.isPending,
    needsQueryBindAck,
    acknowledgeQueryBindRisk,
    needsShadowAck,
    allowManifestShadow,
    needsOverwriteAck,
    confirmOverwrite
  ]);

  return (
    <section
      className="pl-panel mt-4"
      data-testid="workbench-snapshot-confirm"
      aria-label="单文件校验发布确认"
    >
      <p className="pl-panel-title mb-1">校验快照发布确认</p>
      <p className="pl-notice text-xs">
        该批次来自普通校验（非维护包计划）。确认项以服务端返回的 pendingConfirmations 为准；发布前请逐项勾选。
      </p>
      <p className="text-xs text-fg-muted notranslate mt-1" translate="no">
        validationId: {validationId}
      </p>

      <QueryBindRiskPanel
        risks={queryBindRisks}
        showAcknowledgement={needsQueryBindAck}
        acknowledgeQueryBindRisk={acknowledgeQueryBindRisk}
        onAcknowledgeChange={setAcknowledgeQueryBindRisk}
      />

      {needsShadowAck ? (
        <label className="mt-2 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={allowManifestShadow}
            onChange={(event) => setAllowManifestShadow(event.target.checked)}
            data-testid="semantic-asset-publish-ack-manifest-shadow"
          />
          <span>确认以 standalone shadow 覆盖与 <span className="notranslate" translate="no">Schema Manifest</span> 同名的 source 定义。</span>
        </label>
      ) : null}

      {needsOverwriteAck ? (
        <label className="mt-2 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={confirmOverwrite}
            onChange={(event) => setConfirmOverwrite(event.target.checked)}
            data-testid="semantic-asset-publish-confirm-overwrite"
          />
          <span>确认覆盖已有语义资产文件。</span>
        </label>
      ) : null}

      {gateMessage ? (
        <div className="pl-drawer-error mt-2" role="alert" data-testid="workbench-snapshot-publish-blocked">
          <strong>发布待确认</strong>
          <p className="text-xs">{gateMessage}</p>
          {nextSteps.length > 0 ? (
            <ul className="list-disc pl-4 text-xs text-fg-muted mt-1" data-testid="workbench-snapshot-next-steps">
              {nextSteps.map((step) => (
                <li key={step} className="notranslate" translate="no">
                  {step}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 mt-3">
        <button
          type="button"
          className="pl-btn pl-btn--primary"
          disabled={!canPublish}
          onClick={() => publishMutation.mutate()}
          data-testid="workbench-snapshot-publish-submit"
        >
          {publishMutation.isPending ? "发布中…" : "确认并发布"}
        </button>
      </div>
    </section>
  );
}