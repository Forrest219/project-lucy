import path from "node:path";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, unlink } from "node:fs/promises";
import { computePolicyDigest as digest, sha256Hex } from "./config-digest.js";
import type { OperationStore, SharedOperation } from "./shared-operations.js";
import {
  bumpMetricCatalogGeneration, fsyncDirectory, readMetricCatalogGeneration, resolveMetricsDir,
  resolveSafeDomainFilePath, withMetricDomainLock, writeFileDurableAtomic
} from "./metric-store.js";

export type MetricImage = { domain: string; before: string | null; after: string };
type WriteSet = { version: 2; operation_id: string; groups: { domain: string; before_digest: string | null; after_digest: string }[] };
export type FailurePoint = "before_domain_write" | "after_domain_rename" | "after_claim" | "after_first_write" | "after_generation" | "after_persisted";
export type FaultProbe = (point: FailurePoint, domain?:string) => void;

function paths(root: string, dir: string, id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("INVALID_OPERATION_ID");
  return { stage: path.join(root, ".ktx-ui/metric-intents", id), journal: path.join(dir, ".metric-move-shared-" + id + ".json") };
}
export async function readImage(file: string) {
  return readFile(file, "utf8").catch(error => { if (error.code !== "ENOENT") throw error; return null; });
}
export function metricIntent(id: string, files: MetricImage[]): WriteSet {
  return { version: 2, operation_id: id, groups: files.map(f => ({ domain: f.domain,
    before_digest: f.before === null ? null : sha256Hex(f.before), after_digest: sha256Hex(f.after) })) };
}

async function cleanup(root: string, dir: string, id: string) {
  const { stage, journal } = paths(root, dir, id);
  await rm(journal, { force: true });
  await fsyncDirectory(dir);
  await rm(stage, { recursive:true, force:true });
}

async function publish(root: string, store: OperationStore, intent: WriteSet, groups: string[], commit: boolean, probe?: FaultProbe) {
  const id = intent.operation_id;
  const snap = await readMetricCatalogGeneration(root);
  if (snap.in_flight_operation_id === id || (commit && snap.lastOperationId !== id))
    await bumpMetricCatalogGeneration(root, { operationId: id });
  probe?.("after_generation");
  if (commit) await store.mark(id, "persisted", groups);
  probe?.("after_persisted");
  await store.mark(id, commit ? "completed" : "not_applied", groups);
  await cleanup(root, await resolveMetricsDir(root), id);
}

/** Caller holds the operation lock and ordered domain locks; a durable claim precedes all effects. */
export async function applyMetricIntent(root: string, store: OperationStore, id: string, images: MetricImage[], probe?: FaultProbe) {
  const dir = await resolveMetricsDir(root);
  const { stage, journal } = paths(root, dir, id);
  const intent = metricIntent(id, images);
  const completed: string[] = [];
  let attempted: MetricImage | undefined;
  try {
    probe?.("after_claim");
    await mkdir(dir, {recursive:true});
    await mkdir(stage, {recursive:true, mode:0o700});
    for (const [i, file] of images.entries()) {
      if (file.before !== null) await writeFileDurableAtomic(path.join(stage, i + ".before"), file.before);
      await writeFileDurableAtomic(path.join(stage, i + ".after"), file.after);
    }
    await writeFileDurableAtomic(journal, JSON.stringify(intent));
    await bumpMetricCatalogGeneration(root, { begin: id, journalDigest:digest(intent) });
    for (const [i, file] of images.entries()) {
      const target = await resolveSafeDomainFilePath(dir, file.domain);
      if (await readImage(target) !== file.before) throw new Error("METRIC_FILE_CHANGED");
      attempted = file;
      probe?.("before_domain_write", file.domain);
      await writeFileDurableAtomic(target, file.after, { mode:0o644 });
      probe?.("after_domain_rename", file.domain);
      if (await readImage(target) !== file.after) throw new Error("METRIC_FILE_VERIFY_FAILED");
      completed.push(file.domain);
      attempted = undefined;
      await store.mark(id, "claimed", completed);
      if (i === 0) probe?.("after_first_write");
    }
    await publish(root, store, intent, completed, true, probe);
  } catch {
    // A failed fsync or lost ACK may follow a successful rename. Only report failed
    // when disk still contains the preimage. Unverifiable groups stay pending.
    let failed: string | null = null;
    if (attempted) {
      try {
        const disk = await readImage(await resolveSafeDomainFilePath(dir,attempted.domain));
        if (disk === attempted.after) completed.push(attempted.domain);
        else if (disk === attempted.before) failed = attempted.domain;
      } catch { /* unknown; the recovery pass will recheck */ }
    }
    if (store.get(id)?.status !== "completed") await store.mark(id, "recovery_required", completed, failed);
  }
}

/** Advancing only the receipt is safe when every postimage is already present. Mixed effects need an authorized direction. */
export async function reconcileMetricIntent(root: string, store: OperationStore, op: SharedOperation, review?: {
  action: "inspect" | "complete" | "rollback";
  authorize: () => Promise<void>;
}) {
  const intent = JSON.parse(op.intent!) as WriteSet;
  const id = op.operation_id;
  if (intent.version !== 2 || id !== intent.operation_id) throw new Error("INVALID_METRIC_INTENT");
  const dir = await resolveMetricsDir(root);
  const { stage, journal } = paths(root, dir, id);
  const domains = intent.groups.map(g => g.domain);
  if (review) await checkJournals(root, dir, store, false, path.basename(journal));
  return withMetricDomainLock(domains, async () => {
    const observed = await Promise.all(intent.groups.map(async g => {
      const bytes = await readImage(await resolveSafeDomainFilePath(dir, g.domain));
      const hash = bytes === null ? null : sha256Hex(bytes);
      return hash === g.after_digest ? "after" : hash === g.before_digest ? "before" : "unknown";
    }));
    const written = () => domains.filter((_,i) => observed[i] === "after");
    const failed = op.failed_group && observed[domains.indexOf(op.failed_group)] === "before" ? op.failed_group : null;
    if (!review) await store.mark(id,"recovery_required",written(),failed);
    const journalBytes = await readImage(journal);
    const marker = await readMetricCatalogGeneration(root);
    let verified = false;
    try { verified = journalBytes !== null && digest(JSON.parse(journalBytes)) === digest(intent); }
    catch { /* A corrupt journal alone never authorizes a file effect. */ }
    const isolated = review && await readImage(journal + ".corrupt") !== null;
    if (review) {
      // A handoff must still refer to this exact, unresolved mixed write. A preview's
      // expiry only governs its initial claim. It cannot orphan a durable intent.
      if ((!verified && !isolated && journalBytes === null) || marker.in_flight_operation_id !== id || marker.in_flight_journal_digest !== digest(intent)
          || observed.includes("unknown") || !observed.includes("after") || !observed.includes("before")
          || new Set(domains).size !== domains.length) return false;
      // Check every required image before changing even the first file.
      for (const [i, group] of intent.groups.entries()) {
        const side = observed[i] === "before" ? "after" : "before";
        const expected = side === "before" ? group.before_digest : group.after_digest;
        if (expected === null) continue;
        const bytes = await readImage(path.join(stage, i + "." + side));
        if (bytes === null || sha256Hex(bytes) !== expected) return false;
      }
      const current = store.get(id);
      if (!current || current.status !== op.status || current.intent !== op.intent || current.plan !== op.plan
          || current.original_actor_namespace !== op.original_actor_namespace) return false;
      await review.authorize();
      if (review.action === "inspect") return true;
      // Only a matching catalog marker and ledger can reconstruct this exact
      // journal. Retain the damaged bytes and restore the reader fence before
      // resuming. A crash here still leaves either the old or rebuilt fence.
      if (!verified) {
        if (journalBytes !== null)
          await writeFileDurableAtomic(journal + "." + randomUUID() + ".isolated",journalBytes);
        await writeFileDurableAtomic(journal, JSON.stringify(intent));
        verified = true;
      }
      if (isolated) {
        await rename(journal + ".corrupt",journal + "." + randomUUID() + ".isolated");
        await fsyncDirectory(dir);
      }
    }
    if (observed.includes("unknown") || (!verified && (journalBytes !== null || marker.in_flight_operation_id === id)))
      throw new Error("METRIC_UNVERIFIED_INTENT");
    if (verified && observed.every(v => v === "after")) return publish(root, store, intent, domains, true);
    if (observed.every(v => v === "before")) return publish(root, store, intent, [], false);
    const direction = review?.action;
    if (!direction || !verified || marker.in_flight_operation_id !== id) throw new Error("METRIC_MIXED_EFFECT");
    const desired = direction === "complete" ? "after" : "before";
    for (const [i, g] of intent.groups.entries()) {
      if (observed[i] === desired) continue;
      const file = await resolveSafeDomainFilePath(dir, g.domain);
      const expected = desired === "after" ? g.after_digest : g.before_digest;
      if (expected === null) { await unlink(file); await fsyncDirectory(dir); }
      else {
        const bytes = await readFile(path.join(stage, i + "." + desired), "utf8");
        if (sha256Hex(bytes) !== expected) throw new Error("METRIC_STAGE_MISMATCH");
        await writeFileDurableAtomic(file, bytes, { mode:0o644 });
      }
      const actual = await readImage(file);
      if ((actual === null ? null : sha256Hex(actual)) !== expected) throw new Error("METRIC_RECOVERY_VERIFY_FAILED");
      observed[i] = desired;
      await store.mark(id,"recovery_required",written());
    }
    await publish(root, store, intent, direction === "complete" ? domains : [], direction === "complete");
    return true;
  }, {projectRoot:root});
}

async function checkJournals(root: string, dir: string, store: OperationStore, cleanFinished: boolean, reviewing?: string) {
  const entries = await readdir(dir).catch(error => { if (error.code !== "ENOENT") throw error; return [] as string[]; });
  for (const name of entries) {
    if (reviewing && name === reviewing + ".corrupt") continue;
    if (/^\.metric-move-.*\.corrupt$/.test(name)) throw new Error("METRIC_CORRUPT_JOURNAL");
    if (!name.startsWith(".metric-move-shared-") || !name.endsWith(".json")) continue;
    const id = name.slice(".metric-move-shared-".length, -5);
    const op = store.get(id);
    if (!op?.intent) throw new Error("METRIC_ORPHAN_JOURNAL");
    if (cleanFinished && (op.status === "completed" || op.status === "not_applied")) await cleanup(root, dir, id);
  }
}

export async function reconcileMetricIntents(root: string, store: OperationStore) {
  await checkJournals(root, await resolveMetricsDir(root), store, true);
  for (const op of store.unresolved()) {
    try { await reconcileMetricIntent(root, store, op); }
    catch {
      const progress = store.get(op.operation_id);
      if (progress && !["completed","not_applied"].includes(progress.status))
        await store.mark(op.operation_id, "recovery_required", JSON.parse(progress.completed_groups ?? "[]"));
    }
  }
  return store.unresolved().length === 0;
}
