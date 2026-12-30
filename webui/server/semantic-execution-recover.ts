import { managedExecution } from "./semantic-execution-root.js";
/**
 * REQ-0149 D4 — Owner-only controlled recovery for the semantic execution gate.
 *
 * Two modes:
 * - `reverify`: re-run settlement for the releases that currently hold stale
 *   sources. Only a confirmed settlement clears the gate.
 * - `force_clear`: explicitly name sources, write an intent audit row, clear
 *   the gate atomically under a module-level mutex, then write the terminal
 *   audit status. An audit failure refuses the clear.
 */

import { recordConfigChange, updateConfigChangeStatus } from "./admin/audit.js";
import { readSemanticAssetRelease, updateReleaseRecord } from "./semantic-assets.js";
import {
  readStaleFileStrict,
  retrySemanticExecution,
  settleSemanticExecution,
  withSemanticExecutionStaleTransaction
} from "./semantic-execution-settle.js";
import { checkManifestHasOverlayFields } from "./semantic-execution-status.js";

export type SemanticExecutionRecoverMode = "reverify" | "force_clear";

export type SemanticExecutionRecoverOutcome =
  | "cleared"
  | "still_gated"
  | "release_missing"
  | "cooling_down"
  | "already_running"
  | "denied";

export type SemanticExecutionRecoverResult = {
  sourceKey: string;
  outcome: SemanticExecutionRecoverOutcome;
  detail?: string;
};

export type SemanticExecutionRecoverRequest = {
  mode?: SemanticExecutionRecoverMode;
  sources?: string[];
  reason?: string;
  acknowledgeRisk?: boolean;
};

export class SemanticExecutionRecoverError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "SemanticExecutionRecoverError";
  }
}

function uniqueReleaseIds(sources: Record<string, { releaseId: string }>, sourceKeys: string[]): string[] {
  return [...new Set(sourceKeys.map((key) => sources[key]?.releaseId).filter((id): id is string => Boolean(id)))];
}

/** Reconstruct even after an explicit force-clear or a process replacement.
 * This projection is only for recovery and diagnostics, never for serving. */
export async function recoveryObligations(projectRoot:string) {
  const stale=await readStaleFileStrict(projectRoot);
  if (stale.unreadable || !managedExecution()) return stale;
  try {
    const {readSettlement}=await import("./semantic-execution-proof.js");
    const {readView}=await import("./semantic-execution-root.js");
    const journal=await readSettlement(projectRoot);
    if (!journal) {
      const { readCommittedExecutionInput } = await import("./publish-authority.js");
      const active = await readCommittedExecutionInput(projectRoot);
      if (active.state === "committed") {
        const { buildSourceGraph } = await import("./semantic-source-graph.js");
        const { verifyExecutionView } = await import("./semantic-execution-root.js");
        const { files } = await verifyExecutionView(projectRoot, active);
        const last = active.release.semanticExecution;
        const keys = last?.revision || !Object.keys(stale.sources).length
          ? [...buildSourceGraph(files).sources.keys()] : [...last?.changedSources ?? [], ...last?.describedSources ?? []];
        for (const key of keys) stale.sources[key] ??= {
          releaseId: active.release.id, armedAt: last?.lastAttemptAt ?? active.release.createdAt
        };
      }
      return stale;
    }
    const restarted=(await readView(projectRoot)).boot!==journal.view?.boot;
    const keys=restarted ? [...journal.targets,...Object.keys(journal.results)] : journal.targets;
    for(const key of keys) {
      if (restarted || journal.phase==="pending" || !["confirmed","retired"].includes(journal.results[key]?.status)) {
        stale.sources[key]??={releaseId:journal.releaseId,armedAt:journal.startedAt};
      }
    }
  } catch {stale.unreadable=true;}
  return stale;
}
async function reverifyCurrent(projectRoot:string,actor:string,requested:string[]) {
  const {withPublishCoordinator}=await import("./publish-coordinator.js");
  const {readCommittedExecutionInput,readPublishAuthority}=await import("./publish-authority.js");
  return withPublishCoordinator("manual_reindex",async ():Promise<SemanticExecutionRecoverResult[]>=>{
    const active=await readCommittedExecutionInput(projectRoot);
    const stale=await recoveryObligations(projectRoot);
    const selected=[...new Set(requested.length?requested:Object.keys(stale.sources))];
    if (stale.unreadable || active.state!=="committed")
      throw new SemanticExecutionRecoverError(409,"EXECUTION_INPUT_UNAVAILABLE","请恢复一致备份或重新预览并发布受影响定义");
    const work=selected.filter(k=>Object.hasOwn(stale.sources,k));
    const elapsed=Date.now()-Date.parse(active.release.semanticExecution?.lastAttemptAt??"");
    if (work.length && elapsed>=0 && elapsed<60000) return selected.map(sourceKey=>({
      sourceKey,outcome:"cooling_down",detail:"请稍后重验"
    }));
    if (work.length && !requested.length) {
      for (const owner of new Set(work.map(k=>stale.sources[k].releaseId))) {
        if (owner!==active.release.id && !await readSemanticAssetRelease(projectRoot, owner))
          throw new SemanticExecutionRecoverError(409,"EXECUTION_OWNER_MISSING",
            "旧发布记录缺失，请核对当前定义并显式选择待修来源，无法确认时请恢复一致备份");
      }
    }
    if (work.length) {
      await settleSemanticExecution({projectRoot,actor,releaseId:active.release.id,trigger:"retry",changed:work,
        acceptedBySource:{},described:[],describedTotal:0,updateReleaseRecord});
    }
    const after=await recoveryObligations(projectRoot);
    const {readSettlement}=await import("./semantic-execution-proof.js");
    const journal=await readSettlement(projectRoot);
    return Promise.all(selected.map(async (sourceKey):Promise<SemanticExecutionRecoverResult>=>{
      const [connectionId,sourceName]=sourceKey.split("/");
      const result=journal?.results[sourceKey];
      const cleared=work.includes(sourceKey) && !after.unreadable && !after.sources[sourceKey] &&
        (result?.status==="retired" || (await readPublishAuthority(projectRoot,{executionSource:{connectionId,sourceName}})).state==="proven");
      return {sourceKey,outcome:cleared?"cleared":"still_gated",detail:result?.reason};
    }));
  },{projectRoot});
}

async function reverify(
  projectRoot: string,
  actor: string,
  sourceKeys: string[]
): Promise<SemanticExecutionRecoverResult[]> {
  const stale = await readStaleFileStrict(projectRoot);
  const results: SemanticExecutionRecoverResult[] = [];
  for (const sourceKey of sourceKeys) {
    const source = stale.sources[sourceKey];
    if (!source) {
      results.push({ sourceKey, outcome: "still_gated", detail: "source is not currently gated" });
      continue;
    }
    const release = await readSemanticAssetRelease(projectRoot, source.releaseId).catch(() => null);
    if (!release) {
      results.push({ sourceKey, outcome: "release_missing", detail: `release ${source.releaseId} not found` });
      continue;
    }
    try {
      const verdict = await retrySemanticExecution({
        projectRoot,
        release,
        actor,
        updateReleaseRecord
      });
      if (verdict.kind === "settled") {
        results.push({
          sourceKey,
          outcome: verdict.outcome.status === "confirmed" ? "cleared" : "still_gated",
          ...(verdict.outcome.detail ? { detail: verdict.outcome.detail } : {})
        });
      } else if (verdict.kind === "cooling_down") {
        results.push({ sourceKey, outcome: "cooling_down", detail: `retry after ${verdict.retryAfterSeconds}s` });
      } else if (verdict.kind === "already_running") {
        results.push({ sourceKey, outcome: "already_running" });
      } else {
        results.push({
          sourceKey,
          outcome: "still_gated",
          detail: "release is not in failed state; only force_clear can bypass"
        });
      }
    } catch (error) {
      results.push({
        sourceKey,
        outcome: "still_gated",
        detail: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return results;
}

async function forceClear(
  projectRoot: string,
  actor: string,
  request: SemanticExecutionRecoverRequest,
  sourceKeys: string[]
): Promise<SemanticExecutionRecoverResult[]> {
  const reason = request.reason?.trim() ?? "";
  if (sourceKeys.length === 0) {
    throw new SemanticExecutionRecoverError(400, "INVALID_RECOVER_REQUEST", "force_clear 必须显式指定 sources[]");
  }
  if (reason.length < 10) {
    throw new SemanticExecutionRecoverError(400, "INVALID_RECOVER_REQUEST", "force_clear 的 reason 至少 10 个字");
  }

  return withSemanticExecutionStaleTransaction(projectRoot, async (store) => {
    const stale = await store.read();
    const results: SemanticExecutionRecoverResult[] = [];
    const clearable: string[] = [];
    for (const sourceKey of sourceKeys) {
      const source = stale.sources[sourceKey];
      if (!source) {
        results.push({ sourceKey, outcome: "still_gated", detail: "source is not currently gated" });
        continue;
      }
      const separator = sourceKey.indexOf("/");
      const connection = separator > 0 ? sourceKey.slice(0, separator) : "";
      const sourceName = separator > 0 ? sourceKey.slice(separator + 1) : sourceKey;
      const manifestViolation = await checkManifestHasOverlayFields(projectRoot, connection, sourceName);
      if (manifestViolation && request.acknowledgeRisk !== true) {
        results.push({
          sourceKey,
          outcome: "denied",
          detail: "manifest_measure_unsupported requires acknowledgeRisk=true"
        });
        continue;
      }
      clearable.push(sourceKey);
      results.push({ sourceKey, outcome: "cleared" });
    }
    if (clearable.length === 0) return results;

    const beforeSnapshot = clearable.map((sourceKey) => ({ sourceKey, ...stale.sources[sourceKey] }));
    const auditId = await recordConfigChange({
      filePath: "semantic-layer/",
      changeType: "semantic_execution_force_clear",
      assetKind: "publish",
      actor,
      actorType: "ui_admin",
      source: "semantic_execution_recover",
      operation: "semantic_execution_force_clear",
      targetId: clearable.join(","),
      writeStatus: "pending",
      oldSummary: { sources: beforeSnapshot },
      newSummary: { sources: clearable, reason }
    });
    if (!auditId) {
      throw new Error("semantic_execution_force_clear audit id missing");
    }
    try {
      await store.clear(clearable);
    } catch (error) {
      await updateConfigChangeStatus({
        id: auditId,
        writeStatus: "failed",
        errorReason: error instanceof Error ? error.message : String(error),
        newSummary: { sources: clearable, reason, outcome: "failed" }
      });
      throw error;
    }
    await updateConfigChangeStatus({
      id: auditId,
      writeStatus: "committed",
      newSummary: { sources: clearable, reason, outcome: "cleared" }
    });
    return results;
  });
}

export async function recoverSemanticExecution(
  projectRoot: string,
  actor: string,
  request: SemanticExecutionRecoverRequest
): Promise<{ mode: SemanticExecutionRecoverMode; results: SemanticExecutionRecoverResult[] }> {
  const mode = request.mode ?? "reverify";
  if (mode !== "reverify" && mode !== "force_clear") {
    throw new SemanticExecutionRecoverError(400, "INVALID_RECOVER_MODE", "mode 只能是 reverify 或 force_clear");
  }
  const stale = await readStaleFileStrict(projectRoot);
  const requested = Array.isArray(request.sources) ? request.sources.filter(Boolean) : [];
  if (managedExecution() && mode==="reverify") return {mode,results:await reverifyCurrent(projectRoot,actor,requested)};
  if (mode === "force_clear" && requested.length === 0) {
    // Spec D4／SC-05: force_clear must name sources explicitly. Falling back to
    // "all gated sources" here would be a fail-open one-shot clear of the gate.
    throw new SemanticExecutionRecoverError(
      400,
      "INVALID_RECOVER_REQUEST",
      "force_clear 必须显式指定 sources[]"
    );
  }
  const sourceKeys = requested.length > 0 ? requested : Object.keys(stale.sources);
  if (mode === "reverify" && sourceKeys.length === 0) {
    return { mode, results: [] };
  }
  const results = mode === "force_clear"
    ? await forceClear(projectRoot, actor, request, sourceKeys)
    : await reverify(projectRoot, actor, sourceKeys);
  return { mode, results };
}

export { uniqueReleaseIds };
