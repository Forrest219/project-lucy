/**
 * REQ-0149 D3 — after a verified execution-runtime reload, asynchronously
 * re-run settlement for every release that still holds stale sources.
 *
 * The reload response must not wait for a full settlement (60s deadline, 20s
 * drain, per-source readback). The linkage is therefore fire-and-forget with a
 * total catch; the status API is the polling surface.
 */

import { readSemanticAssetRelease, updateReleaseRecord } from "./semantic-assets.js";
import { readStaleFileStrict, retrySemanticExecution } from "./semantic-execution-settle.js";

export type SemanticExecutionLinkage = {
  triggered: boolean;
  releaseIds: string[];
  acceptedAt: string;
};

export async function triggerSemanticExecutionLinkage(
  projectRoot: string,
  result: {
    reloadStatus: string;
    configVerification: string;
    requestedDigest?: string;
    actualDigest?: string;
  },
  actor: string
): Promise<SemanticExecutionLinkage | undefined> {
  const verified =
    result.reloadStatus === "succeeded" &&
    result.configVerification === "verified" &&
    Boolean(result.requestedDigest) &&
    result.actualDigest === result.requestedDigest;
  if (!verified) return undefined;

  const stale = await readStaleFileStrict(projectRoot).catch(() => null);
  if (!stale || stale.unreadable) return undefined;
  const releaseIds = [...new Set(Object.values(stale.sources).map((source) => source.releaseId))];
  if (releaseIds.length === 0) return undefined;

  void (async () => {
    const {managedExecution}=await import("./semantic-execution-root.js");
    if (managedExecution()) {
      const {recoverSemanticExecution}=await import("./semantic-execution-recover.js");
      await recoverSemanticExecution(projectRoot,actor,{mode:"reverify"});
      return;
    }
    for (const releaseId of releaseIds) {
      const release = await readSemanticAssetRelease(projectRoot, releaseId).catch(() => null);
      if (!release) continue;
      await retrySemanticExecution({
        projectRoot,
        release,
        actor,
        updateReleaseRecord
      }).catch((error) => {
        console.error(
          `[lucy-semantic] reload linkage failed for release ${releaseId}:`,
          error instanceof Error ? error.message : error
        );
      });
    }
  })().catch((error) => {
    console.error(
      "[lucy-semantic] reload linkage task failed:",
      error instanceof Error ? error.message : error
    );
  });

  return { triggered: true, releaseIds, acceptedAt: new Date().toISOString() };
}
