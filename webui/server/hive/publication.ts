import { createHash, randomUUID } from "node:crypto";
import type { WalOpsDependencyRuntime } from "../runtime/wal-ops-dependency-runtime.js";

export type HivePublication = (change: {
  kind: "catalog" | "semantic";
  connectionId: string;
  relativePath: string;
  content: string;
}, effect: () => Promise<void>) => Promise<void>;

export function hivePublication(runtime: WalOpsDependencyRuntime | undefined, actorId: string): HivePublication | undefined {
  if (!runtime) return undefined;
  return async (change, effect) => {
    const result = await runtime.hookForInvocation({ userId: actorId, actorKind: "admin" }).runGuardedDependencyChange({
      kind: change.kind,
      executionId: randomUUID(),
      connections: [change.connectionId],
      files: [{ path: change.relativePath, sha256: createHash("sha256").update(change.content).digest("hex") }],
      ...(change.kind === "catalog" ? { narrowingTables: [{ connectionId: change.connectionId, schema: "", table: "" }] } : {})
    }, effect);
    if (result !== true) {
      throw Object.assign(new Error("Hive 配置代次尚未确认，请稍后重试"), {
        statusCode: 503, code: "ACCESS_GUARD_SYNC_UNAVAILABLE"
      });
    }
  };
}
