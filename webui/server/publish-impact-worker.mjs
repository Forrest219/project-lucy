// One read-only workbench job. The parent resolves the project and content root.
// Never load server/index.ts, access credentials, or open a listener here.
import { register } from "tsx/esm/api";
import { isDeepStrictEqual } from "node:util";

process.once("disconnect", () => process.exit(1));
process.once("message", async ({ parentPid, input, maxBytes }) => {
  if (process.ppid !== parentPid) process.exit(1);
  register();
  const { buildPublishImpact } = await import("./publish-impact.ts");
  const { readPublishPendingSnapshot } = await import("./publish-workbench-state.ts");
  const { SemanticIdentityError } = await import("./semantic-identity.ts");
  const { resolveContentPaths } = await import("./paths.ts");
  const { projectRoot, snapshot } = input;
  const paths = await resolveContentPaths(projectRoot);
  function finish(message) {
    if (!process.connected || process.ppid !== parentPid) process.exit(1);
    process.send(message, error => process.exit(error ? 1 : 0));
  }

  let impact;
  try {
    impact = await buildPublishImpact({ projectRoot, snapshot });
  } catch (error) {
    // Only a domain failure may degrade to an explicitly incomplete impact.
    // The original exception can contain absolute paths and file contents.
    if (!(error instanceof SemanticIdentityError)) throw error;
    impact = {
      pendingDigest: snapshot.pendingDigest,
      complete: false,
      counts: { files: snapshot.changes.length, tables: 0, manifests: 0, wikiPages: 0 },
      tables: [], wikiChanges: [], schemaChanges: [], relatedScope: [], otherChanges: [],
      unresolved: [{ filePath: "", reason: "影响范围解析失败，请检查语义清单后重试。", blocking: true }]
    };
  }

  // This second, cache-bypassing read is only a drift check. It must never
  // replace the request snapshot or silently turn a conflict into success.
  const current = await readPublishPendingSnapshot(projectRoot, paths, { bypassCache: true });
  if (!isDeepStrictEqual(current, snapshot)) return finish({ status: "CHANGED" });
  const message = { status: "ok", impact };
  if (Buffer.byteLength(JSON.stringify(message)) > maxBytes) return finish({ status: "LIMIT" });
  finish(message);
});
