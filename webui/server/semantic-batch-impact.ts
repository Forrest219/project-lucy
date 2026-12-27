import { createHash } from "node:crypto";
import {
  readPublishPendingSnapshot,
  scanPublishContent,
  type PublishPendingSnapshot
} from "./publish-workbench-state.js";

export class BatchImpactUnavailable extends Error {
  constructor() {
    super("无法核对完整待发布清单，请先在发布工作台核对基线和未解析的文件。");
  }
}

/** Use the same authority for Git worktrees, content volumes, preview and commit.
 * A first verification includes ALL unverified files. An incomplete scan is
 * never evidence that there is nothing else to activate. */
export async function readBatchImpact(projectRoot: string, bypassCache: boolean) {
  const scan = await scanPublishContent(projectRoot, undefined, { bypassCache });
  const pending = await readPublishPendingSnapshot(projectRoot, undefined, { scan });
  if (!pending.complete || scan.excluded.some(e =>
    e.reason === "symlink" && e.logicalPath.startsWith("semantic-layer/"))) {
    throw new BatchImpactUnavailable();
  }
  return pending;
}

/** Bind both sides of every pending change. Include the baseline generation
 * and unchanged files, since those include read-only validation dependencies.
 * Only the promoted candidates are allowed to change during the index. */
export function batchImpactDigest(
  pending: PublishPendingSnapshot, candidates: readonly { targetPath: string }[]
): string {
  const replaced = new Set(candidates.map(file => file.targetPath));
  const rest = (item: { logicalPath: string }) => !replaced.has(item.logicalPath);
  return createHash("sha256").update(JSON.stringify({
    generation: pending.baselineGeneration,
    state: pending.baselineState,
    files: pending.currentFiles.filter(rest).map(file => [file.logicalPath, file.digest]),
    changes: pending.changes.filter(rest).map(change => [
      change.logicalPath, change.kind, change.baselineDigest, change.currentDigest
    ])
  })).digest("hex");
}
