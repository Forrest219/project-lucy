import { randomUUID } from "node:crypto";
import { normalizeSourceRef } from "../source-name-registry.js";
import { GUARD_SCHEMA_VERSION, putNarrowingGuard, releaseNarrowingGuard,
  type NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import { awaitAffectedOldStreamsDrained, closeRequestsCoveredByGuard, fenceCommittedGuard } from "./authorization-barrier.js";
import { canonicalSourceKeyDisplay, captureCommittedAclPreparation, hasLocalBusinessCatalog,
  loadSourceMap, scheduleCoalescedPolicyCompile } from "./acl.js";

// Single-process ktx.yaml writer. Keep the affected tuples fenced through
// persistence, policy replacement AND execution reload. Never release a guard
// just because the HTTP request ended or an earlier reload returned.
export async function beginBusinessCatalogCutoff(id: string, before: string[], after: string[],
  executionReady: () => Promise<boolean>) {
  if (!hasLocalBusinessCatalog()) return;
  const previous = captureCommittedAclPreparation();
  if (!previous) throw new Error("全启用表授权尚未确认，请待权限恢复后重试");
  const connection = normalizeSourceRef(id);
  const oldTables = new Set(before.map(normalizeSourceRef));
  const newTables = new Set(after.map(normalizeSourceRef));
  const changed = new Set([...oldTables, ...newTables].filter(t => oldTables.has(t) !== newTables.has(t)));
  if (!changed.size) return;
  const keys = new Set<string>();
  for (const state of [previous.sourceMap, await loadSourceMap({ fresh: true })]) {
    for (const entry of state.forward.values()) {
      if (entry.connectionId === connection && changed.has(entry.physicalTable)) keys.add(canonicalSourceKeyDisplay(entry));
    }
  }
  if (!keys.size) return;
  const guard: NarrowingGuard = {
    schemaVersion: GUARD_SCHEMA_VERSION, operationId: randomUUID(), writerGeneration: 1,
    versionRef: previous.enabledTablesDigest, policyRef: previous.policyVersion,
    effect: "revoke", affected: [], catalogSourceKeys: [...keys]
  };
  putNarrowingGuard(guard);
  const release = () => releaseNarrowingGuard(guard.operationId, guard.writerGeneration);
  try {
    closeRequestsCoveredByGuard(guard);
    if (!await awaitAffectedOldStreamsDrained(guard)) throw new Error("授权撤销尚未完成，未写入启用表");
  } catch (error) {
    release();
    throw error;
  }

  function finish(policyVersion: string, acknowledged: boolean) {
    if (acknowledged && policyVersion && captureCommittedAclPreparation()?.policyVersion === policyVersion) {
      fenceCommittedGuard(guard);
      release();
      return;
    }
    // Reconcile the authoritative current head, including an uncertain write
    // or a later change to the same connection. No replay of the mutation.
    setTimeout(async () => {
      try {
        const status = await scheduleCoalescedPolicyCompile();
        finish(status.policyVersion, !status.degradedGlobal && await executionReady());
      } catch {
        finish("", false);
      }
    }, 15_000).unref();
  }
  return finish;
}
