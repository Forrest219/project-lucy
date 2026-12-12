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
  clearSemanticExecutionStale,
  readStaleFileStrict,
  retrySemanticExecution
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

/** Serialize every gate-file read-modify-write in this process. */
let staleStoreQueue: Promise<unknown> = Promise.resolve();
function withStaleStoreMutex<T>(fn: () => Promise<T>): Promise<T> {
  const run = staleStoreQueue.then(fn, fn);
  staleStoreQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function uniqueReleaseIds(sources: Record<string, { releaseId: string }>, sourceKeys: string[]): string[] {
  return [...new Set(sourceKeys.map((key) => sources[key]?.releaseId).filter((id): id is string => Boolean(id)))];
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

  return withStaleStoreMutex(async () => {
    const stale = await readStaleFileStrict(projectRoot);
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
      await clearSemanticExecutionStale(projectRoot, clearable);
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

/** Test-only: drop the in-process mutex and its pending chain. */
export function resetSemanticExecutionRecoverForTests(): void {
  staleStoreQueue = Promise.resolve();
}

export { uniqueReleaseIds };
