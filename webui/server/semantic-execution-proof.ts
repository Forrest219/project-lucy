import { randomUUID } from "node:crypto";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  atomicState,
  digest,
  expectedHash,
  readView,
  regular,
  statePath,
  verifyExecutionView,
  verifyPinnedTree,
  type CommittedInput,
  type ExecutionView
} from "./semantic-execution-root.js";
import { buildProofGraph, loadProofProjection } from "./semantic-proof-worker.js";
import { nodeHash, strictYaml } from "./semantic-source-graph.js";
import type { SemanticExecutionSettleInput, SettlementOutcome } from "./semantic-execution-settle.js";
import {
  acquireIndexReconfirmation,
  acquireMcpReloadWindow,
  currentMcpReloadGeneration,
  currentMcpReloadWindow,
  reloadInflightGraceMs
} from "./runtime/mcp-process-work.js";
import { listExecutionRuntimeObservations } from "./mcp-runtime-state.js";
import { callUpstreamTool, readReloadState, reloadExecutionRuntime } from "./admin/mcp-runtime-reload.js";
import { readPublishBaseline, type PublishConsumptionSnapshot } from "./publish-workbench-state.js";

type Result = {
  status: "confirmed" | "pending" | "failed" | "retired";
  reason?: string;
  definition?: string;
  dependencies?: string[];
};
type Journal = {
  version: 1;
  releaseId: string;
  generation: number;
  revision: string;
  sequence: number;
  startedAt: string;
  manifest: string;
  targets: string[];
  // A pre-CAS interruption must leave recoverable keys even on a no-op.
  // These are candidates for a fresh proof, never evidence of confirmation.
  recheckOnly?: boolean;
  retired: string[];
  results: Record<string, Result>;
  phase: "pending" | "settled";
  view?: ExecutionView;
  owners?: Record<string, unknown>;
};
const journalFile = "execution-settlement.json";
export async function readSettlement(root: string): Promise<Journal | null> {
  try {
    const envelope = JSON.parse((await regular(statePath(root, journalFile))).toString());
    const data = envelope.body;
    if (
      data?.version !== 1 ||
      !Array.isArray(data.targets) ||
      !Array.isArray(data.retired) ||
      !data.revision ||
      !Number.isSafeInteger(data.sequence) ||
      !data.results ||
      envelope.checksum !== digest(JSON.stringify(data))
    )
      throw new Error("settlement_invalid");
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
async function save(root: string, journal: Journal) {
  await atomicState(root, journalFile, { body: journal, checksum: digest(JSON.stringify(journal)) });
}

async function graphFor(root: string, files: Record<string, string | null>) {
  const bytes = new Map<string, Buffer>();
  for (const [key, hash] of Object.entries(files)) {
    if (!hash || !key.startsWith("semantic-layer/")) continue;
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("invalid_blob");
    const value = await regular(statePath(root, "publish-workbench/blobs/" + hash));
    if (digest(value) !== hash) throw new Error("invalid_blob");
    bytes.set(key, value);
  }
  return buildProofGraph(bytes);
}

/** Journal the preimage before baseline CAS and blob pruning. A previously
 * orphaned overlay counts as a member even if KTX could not read it. */
export async function stageExecutionChange(
  root: string,
  releaseId: string,
  capture: PublishConsumptionSnapshot
) {
  const old = await readPublishBaseline(root);
  const previous = await readSettlement(root);
  const before = await graphFor(root, old?.files ?? {});
  // Identical blob maps have one graph. Still verify all committed blobs and
  // carry forward pending targets and existing stale owners below.
  const after = old && isDeepStrictEqual(old.files, capture.files) ? before : await graphFor(root, capture.files);
  const targets = new Set<string>();
  const retired = new Set(previous?.retired ?? []);
  for (const key of new Set([...before.sources.keys(), ...after.sources.keys()])) {
    const a = before.sources.get(key),
      b = after.sources.get(key);
    if (a && b && nodeHash(a) === nodeHash(b)) continue;
    targets.add(key);
    if (b) retired.delete(key);
    else if (
      a &&
      !before.invalid.has(key.split("/")[0]) &&
      a.paths.every(
        (file) =>
          Object.hasOwn(capture.files, file) &&
          capture.files[file] !== old?.files[file] &&
          (file.includes("/_schema/") || path.basename(file).replace(/\.ya?ml$/i, "") === key.split("/")[1])
      )
    )
      retired.add(key);
  }
  for (const key of after.sources.keys())
    if (after.closure(key).some((k) => targets.has(k))) targets.add(key);
  for (const key of previous?.targets ?? [])
    if (
      previous?.phase === "pending" ||
      !["confirmed", "retired"].includes(previous?.results[key]?.status ?? "")
    )
      targets.add(key);
  const { readStaleFileStrict } = await import("./semantic-execution-settle.js");
  const stale = await readStaleFileStrict(root);
  if (stale.unreadable) throw new Error("stale_store_unreadable");
  for (const key of Object.keys(stale.sources)) targets.add(key);
  const recheckOnly = !targets.size && previous?.phase === "settled" &&
    previous.manifest === capture.digest && previous.generation === capture.baselineGeneration;
  if (recheckOnly) for (const key of Object.keys(previous.results)) targets.add(key);
  const revision = randomUUID();
  await save(root, {
    version: 1,
    revision,
    sequence: (previous?.sequence ?? 0) + 1,
    phase: "pending",
    generation: capture.baselineGeneration + 1,
    manifest: capture.digest,
    releaseId,
    startedAt: new Date().toISOString(),
    targets: [...targets],
    ...(recheckOnly ? { recheckOnly } : {}),
    retired: [...retired],
    results: {},
    owners: stale.sources
  });
}

export async function executionRevision(root: string, input: CommittedInput, scope?: string) {
  const journal = await readSettlement(root);
  const view = await readView(root);
  if (
    !journal ||
    journal.phase !== "settled" ||
    !journal.view ||
    journal.generation !== input.generation ||
    journal.releaseId !== input.baseline.releaseId ||
    journal.manifest !== input.attempt.consumedDigest ||
    !isDeepStrictEqual(journal.view, view) ||
    view.tree !== expectedHash(input) ||
    input.release.semanticExecution?.revision !== journal.revision ||
    digest(await regular(path.join(root, "ktx.yaml"))) !== view.config
  )
    return null;
  if (scope) {
    const result = journal.results[scope];
    if (
      result?.status !== "confirmed" ||
      !result.definition ||
      !result.dependencies?.includes(scope) ||
      result.dependencies.some((k) => journal.results[k]?.status !== "confirmed")
    )
      return null;
  } else if (Object.values(journal.results).some((r) => r.status !== "confirmed" && r.status !== "retired"))
    return null;
  return journal.revision + ":" + view.boot;
}

type LocalProjection = (
  project: unknown,
  input: { connectionId: string }
) => Promise<{ name: string; yaml: string }[]>;
export async function verifySources(
  files: Map<string, Buffer>,
  keys: string[],
  retired: string[],
  deadline: number,
  load: LocalProjection | undefined,
  read: typeof callUpstreamTool,
  check: () => void
) {
  const graph = await buildProofGraph(files, deadline);
  const projected = new Map<string, string>();
  const results: Record<string, Result> = {};
  const project = {
    fileStore: {
      async listFiles(dir: string) {
        return { files: [...files.keys()].filter((k) => k.startsWith(dir + "/")) };
      },
      async readFile(k: string) {
        return { content: files.get(k)!.toString() };
      }
    }
  };
  const ordered = [...new Set([...keys, ...graph.sources.keys()])];
  const connections = new Set(ordered.map(key => key.split("/")[0]));
  // A malformed file can be the only evidence of a connection. If there
  // is no key to hold, an empty results object must not prove success.
  for (const id of graph.invalid) {
    if (!connections.has(id)) throw new Error("execution_unattributed_connection");
  }
  for (const connectionId of connections) {
    if (Date.now() >= deadline) break;
    try {
      const records = load
        ? await load(project, { connectionId })
        : await loadProofProjection(files, connectionId, deadline);
      for (const record of records) projected.set(connectionId + "/" + record.name, record.yaml);
    } catch {
      graph.invalid.add(connectionId);
    }
  }
  const missing = new Set<string>();
  async function verify(key: string) {
    check();
    const [connectionId, sourceName] = key.split("/");
    const node = graph.sources.get(key);
    const yaml = projected.get(key);
    const result: Result = (results[key] = { status: "pending", reason: "未取得完整读回" } as Result);
    if (Date.now() >= deadline) return;
    if (graph.invalid.has(connectionId) || node?.issue) {
      result.status = "failed";
      result.reason = node?.issue ?? "连接语义无法完整加载";
      return;
    }
    if (!yaml && (!retired.includes(key) || node)) {
      result.reason = "缺少明确退役依据";
      return;
    }
    const call = await read("sl_read_source", { connectionId, sourceName }, deadline);
    if (!call.ok) {
      if (call.missingCandidate && !yaml) missing.add(key);
      else if (call.missingCandidate) {
        result.status = "failed";
        result.reason = "执行层缺少预期定义";
      }
      return;
    }
    const value = call.payload as { sourceName?: string; yaml?: string; truncated?: boolean } | null;
    try {
      if (
        !yaml ||
        value?.sourceName !== sourceName ||
        !value.yaml ||
        value.truncated ||
        !isDeepStrictEqual(strictYaml(yaml), strictYaml(value.yaml))
      )
        throw new Error();
      results[key] = { status: "confirmed", definition: digest(yaml), dependencies: graph.closure(key) };
    } catch {
      result.status = "failed";
      result.reason = "执行层定义不符或仍有残留";
    }
  }
  // Keep small releases sequential. For large manifests, allow the local
  // adapter to snapshot concurrent requests together. Never advance the
  // lease or check dependencies while a dispatched read is outstanding.
  const width = ordered.length >= 96 ? 96 : 1;
  for (let i = 0; i < ordered.length; i += width) {
    const batch = await Promise.allSettled(ordered.slice(i, i + width).map(verify));
    const error = batch.find(entry => entry.status === "rejected");
    if (error) throw error.reason;
  }
  for (const result of Object.values(results)) {
    if (result.dependencies?.some((ref) => results[ref]?.status !== "confirmed")) {
      result.status = "failed";
      result.reason = "关联源未确认";
    }
  }
  for (const key of missing) {
    if (ordered.some((k) => k.startsWith(key.split("/")[0] + "/") && results[k].status === "confirmed"))
      results[key] = { status: "retired" };
  }
  return results;
}

async function readback(
  root: string, files: Map<string, Buffer>, keys: string[], retired: string[], deadline: number, check: () => void
) {
  const { forcedReadbackFromFault } = await import("./semantic-execution-settle.js");
  // Fault fixtures may be consumed once. Preserve deterministic selection
  // order without serializing the actual upstream reads.
  let previousFaultCheck = Promise.resolve();
  return verifySources(
    files,
    keys,
    retired,
    deadline,
    undefined,
    async (tool, args, end) => {
      const checking = previousFaultCheck.then(() =>
        forcedReadbackFromFault(root, args.connectionId + "/" + args.sourceName)
      );
      previousFaultCheck = checking.then(() => {}, () => {});
      const fault = await checking;
      check();
      if (fault !== undefined) return { ok: false, kind: "error", detail: "readback_unavailable" };
      return callUpstreamTool(tool, args, end);
    },
    check
  );
}

export type IndexReconfirmation = {
  generation: number;
  manifest: string;
  sequence: number;
  view: ExecutionView;
  results: Journal["results"];
  runtimeGeneration: number;
  deadline: number;
};

// Only KTX renderReindexPlain's single, successful incremental summary
// qualifies. The UI parser deliberately supplies defaults for missing fields.
export function unchangedIndexReceipt(receipt: import("./ktx.js").IngestResult): boolean {
  if (receipt?.exitCode !== 0 || typeof receipt.stdout !== "string") return false;
  const summary = /^reindex\tscopes=([1-9]\d*)\tscanned=([1-9]\d*)\tupdated=0\tdeleted=0\tembeddings=(?:0|-)\tduration_ms=(0|[1-9]\d*)\r?\n?$/.exec(receipt.stdout);
  return !!summary && summary.slice(1).every(value => Number.isSafeInteger(Number(value)));
}

async function requiresReload(root: string, config: string) {
  const state = await readReloadState(root, config);
  return state.activation === "reload_required" ||
    listExecutionRuntimeObservations(config).some(observation => observation.status === "stale");
}

export async function canReconfirmIndex(
  root: string, candidate: NonNullable<SemanticExecutionSettleInput["reconfirmation"]>
) {
  return unchangedIndexReceipt(candidate.receipt) && !(await requiresReload(root, candidate.view.config)) &&
    Date.now() < candidate.deadline;
}

/** While the publisher is serialized but BEFORE stopping admission, read
 * back every source from the still-serving immutable daemon. Only identical
 * committed bytes can use this result, and only once, for the next index
 * generation. No partial proof, forced rebuild or outstanding repair qualifies. */
export async function prepareIndexReconfirmation(
  root: string, capture: PublishConsumptionSnapshot | null, force: boolean
): Promise<IndexReconfirmation | undefined> {
  if (force || !capture || currentMcpReloadWindow()) return;
  const runtimeGeneration = currentMcpReloadGeneration();
  const { readPublishAuthority } = await import("./publish-authority.js");
  const proof = await readPublishAuthority(root);
  if (proof.state !== "proven" || !proof.executionRevision ||
      proof.generation !== capture.baselineGeneration || proof.manifestDigest !== capture.digest ||
      !isDeepStrictEqual(proof.coveredFiles, capture.files)) return;
  const prior = await readSettlement(root);
  if (!prior?.view || prior.phase !== "settled" || !Object.keys(prior.results).length ||
      prior.revision + ":" + prior.view.boot !== proof.executionRevision ||
      prior.manifest !== capture.digest || prior.generation !== proof.generation ||
      prior.releaseId !== proof.releaseId) return;
  const deadline = Date.now() + 60_000;
  const check = () => {
    if (Date.now() >= deadline || currentMcpReloadWindow() || currentMcpReloadGeneration() !== runtimeGeneration)
      throw new Error("reconfirmation_interrupted");
  };
  // A missing or damaged daemon tree requires normal reconstruction.
  const pinned = await verifyPinnedTree(root, prior.view).catch(() => null);
  if (!pinned || await requiresReload(root, prior.view.config)) return;
  const results = await readback(root, pinned.files, Object.keys(prior.results), prior.retired, deadline, check);
  check();
  if (!isDeepStrictEqual(prior.view, await readView(root)) || !isDeepStrictEqual(proof, await readPublishAuthority(root)))
    throw new Error("reconfirmation_superseded");
  return {
    generation: prior.generation, manifest: prior.manifest, sequence: prior.sequence,
    view: prior.view, results, runtimeGeneration, deadline
  };
}

/** Publish lock -> reload lease -> short stale-store transaction. An interrupted
 * attempt always leaves a pending journal; a late writer never clears a new owner. */
export async function settleCommitted(input: SemanticExecutionSettleInput): Promise<SettlementOutcome> {
  const { projectRoot: root, releaseId } = input;
  const { readCommittedExecutionInput } = await import("./publish-authority.js");
  const {
    armSemanticExecutionStale,
    readStaleFileStrict,
    withSemanticExecutionStaleTransaction
  } = await import("./semantic-execution-settle.js");
  const current = await readCommittedExecutionInput(root);
  if (current.state !== "committed" || current.baseline.releaseId !== releaseId)
    throw new Error("execution_baseline_changed");
  const previous = await readSettlement(root);
  const stale = await readStaleFileStrict(root);
  if (stale.unreadable) throw new Error("stale_store_unreadable");
  const revision = randomUUID();
  const startedAt = new Date().toISOString();
  const last = current.release.semanticExecution;
  const reconfirm = input.reconfirmation;
  const selected = new Set([...input.changed, ...input.described]);
  const obligations = new Set([...Object.keys(stale.sources), ...selected]);
  if (previous && !(reconfirm && previous.recheckOnly === true && previous.phase === "pending"))
    for (const k of previous.targets) {
      if (previous.phase === "pending" || !["retired", "confirmed"].includes(previous.results[k]?.status))
        obligations.add(k);
    }
  if (!previous && current.release.semanticExecutionStatus !== "confirmed") {
    for (const k of [...(last?.changedSources ?? []), ...(last?.describedSources ?? [])]) obligations.add(k);
  }
  if (input.trigger !== "retry") for (const k of obligations) selected.add(k);
  const targets = [...obligations];
  const journal: Journal = {
    version: 1,
    releaseId,
    generation: current.generation,
    revision,
    sequence: (previous?.sequence ?? 0) + 1,
    startedAt,
    manifest: current.attempt.consumedDigest,
    phase: "pending",
    targets: reconfirm
      ? [...new Set([...targets, ...(previous?.targets ?? []), ...Object.keys(reconfirm.results)])]
      : targets,
    retired: previous?.retired ?? [],
    results: {},
    owners: stale.sources
  };
  const deadline = reconfirm?.deadline ?? Date.now() + 60_000;
  const reloadRequestId = (reconfirm ? "recheck-" : "ser-") + revision;
  let lease = reconfirm ? undefined : acquireMcpReloadWindow(reloadRequestId, deadline);
  let status: SettlementOutcome["status"] = "failed";
  let detail = "执行输入未确认，请恢复一致的发布记录及内容后重验";
  let finishedAt = startedAt;
  try {
    await save(root, journal);
    await armSemanticExecutionStale(
      root,
      releaseId,
      targets.filter((k) => !stale.sources[k])
    );
    const armed = await readStaleFileStrict(root);
    if (armed.unreadable) throw new Error("stale_store_unreadable");
    journal.owners = armed.sources;
    await save(root, journal);
    const facts = {
      changedSources: targets,
      describedSources: input.described,
      describedTotal: input.describedTotal,
      revision,
      ...(reconfirm ? {} : { reloadRequestId }),
      windowStartedAt: startedAt,
      lastAttemptAt: startedAt
    };
    await input.updateReleaseRecord(root, releaseId, {
      semanticExecutionStatus: "unconfirmed",
      semanticExecution: facts
    });
    try {
      if (reconfirm) lease = acquireIndexReconfirmation(reloadRequestId, deadline, reconfirm.runtimeGeneration);
      if (!lease) throw new Error("execution_lease_missing");
      if (!(await lease.waitForIdle(Math.min(20000, reloadInflightGraceMs()))))
        throw new Error("drain_failed");
      lease.assertCanProceed();
      let request: string | undefined;
      if (reconfirm) {
        // A fresh pending journal was staged before CAS. Re-check the exact
        // input after CAS, including the empty obligation set and daemon.
        if (input.trigger !== "manual_reindex" || !previous || previous.phase !== "pending" ||
            previous.sequence !== reconfirm.sequence + 1 || previous.releaseId !== releaseId ||
            previous.generation !== current.generation || current.generation !== reconfirm.generation + 1 ||
            previous.manifest !== reconfirm.manifest || current.attempt.consumedDigest !== reconfirm.manifest ||
            previous.recheckOnly !== true || previous.targets.some(key => !Object.hasOwn(reconfirm.results, key)) ||
            targets.length || Object.keys(armed.sources).length || !Object.keys(reconfirm.results).length ||
            !(await canReconfirmIndex(root, reconfirm)) ||
            expectedHash(current) !== reconfirm.view.tree || !isDeepStrictEqual(await readView(root), reconfirm.view))
          throw new Error("reconfirmation_superseded");
        journal.view = reconfirm.view;
        journal.results = reconfirm.results;
      } else {
        const reload = await reloadExecutionRuntime({
          projectRoot: root,
          deadlineAt: deadline,
          leaseOverride: lease
        });
        if (
          reload.reloadStatus !== "succeeded" ||
          reload.configVerification !== "verified" ||
          (reload.activation ?? "current") !== "current"
        )
          throw new Error("reload_not_verified");
        request = reload.requestId;
        const { view, files } = await verifyExecutionView(root, current, request);
        journal.view = view;
        journal.results = await readback(root, files, [...selected, ...targets], journal.retired, deadline, lease.assertCanProceed);
      }
      for (const key of targets)
        if (!selected.has(key)) journal.results[key] = { status: "pending", reason: "未选择重验" };
      for (const result of Object.values(journal.results)) {
        if (result.dependencies?.some((k) => journal.results[k]?.status !== "confirmed")) {
          result.status = "failed";
          result.reason = "依赖尚未确认";
        }
      }
      lease.assertCanProceed();
      const { confirmExecutionPolicy } = await import("./proxy/acl.js");
      await confirmExecutionPolicy(root, journal.view.boot);
      const verified = reconfirm
        ? await verifyPinnedTree(root, reconfirm.view)
        : await verifyExecutionView(root, current, request);
      if (!isDeepStrictEqual(journal.view, verified.view)) throw new Error("execution_process_changed");
      if (reconfirm && await requiresReload(root, reconfirm.view.config))
        throw new Error("execution_config_stale");
      lease.assertCanProceed();
      journal.targets = targets;
      journal.phase = "settled";
    } catch (error) {
      console.warn(
        "[semantic-execution] verification failed",
        error instanceof Error ? error.message : "unknown"
      );
      journal.phase = "pending";
      journal.results = {};
    }
    const final = await readCommittedExecutionInput(root);
    if (
      final.state !== "committed" ||
      final.baselineRead.raw !== current.baselineRead.raw ||
      (await readSettlement(root))?.revision !== revision
    )
      throw new Error("execution_attempt_superseded");
    finishedAt = new Date().toISOString();
    const failures = Object.keys(journal.results).filter(
      (k) => !["retired", "confirmed"].includes(journal.results[k].status)
    );
    if (journal.phase === "settled") {
      detail = failures.length ? "部分来源的执行定义尚未确认，请核对主定义和业务文件后重验" : "";
      await armSemanticExecutionStale(
        root,
        releaseId,
        failures.filter((k) => !armed.sources[k])
      );
      for (const key of failures) if (!obligations.has(key)) targets.push(key);
    }
    const success = journal.phase === "settled" && failures.length === 0;
    await withSemanticExecutionStaleTransaction(root, async (tx) => {
      const live = await tx.read();
      if (
        live.unreadable ||
        (reconfirm && success && Object.keys(live.sources).length !== 0) ||
        Object.keys(armed.sources).some((key) => !isDeepStrictEqual(armed.sources[key], live.sources[key])) ||
        (await readSettlement(root))?.revision !== revision
      )
        throw new Error("execution_owner_changed");
      await save(root, journal);
      await atomicState(root, "execution-attempt-" + revision + ".json", journal);
      await input.updateReleaseRecord(root, releaseId, {
        semanticExecutionStatus: success ? "confirmed" : "failed",
        semanticExecution: { ...facts, windowFinishedAt: finishedAt, detail, results: journal.results }
      });
      if (journal.phase === "settled")
        await tx.clear(
          [...selected].filter((k) => ["retired", "confirmed"].includes(journal.results[k]?.status))
        );
    });
    status = success ? "confirmed" : "failed";
    const { recordConfigChange } = await import("./admin/audit.js");
    await recordConfigChange({
      filePath: "semantic-layer/",
      changeType: "semantic_execution_settlement",
      assetKind: "publish",
      actor: input.actor,
      actorType: "ui_admin",
      source: "semantic_publish_settlement",
      targetId: releaseId,
      operation: input.trigger === "retry" ? "semantic_execution_retry" : "semantic_execution_settle",
      oldSummary: { releaseId },
      newSummary: {
        releaseId,
        revision,
        semanticExecutionStatus: status,
        trigger: input.trigger,
        ...(reconfirm ? { reconfirmedBoot: reconfirm.view.boot } : { reloadRequestId }),
        changedSourceCount: targets.length,
        windowStartedAt: startedAt,
        windowFinishedAt: finishedAt
      }
    });
    return { status, detail, reloadRequestId, windowStartedAt: startedAt, windowFinishedAt: finishedAt };
  } finally {
    lease?.release(status === "confirmed" ? "ok" : "failed");
  }
}

/** A daemon restart invalidates every old readback. Recheck only a previously
 * settled generation, never promote a failure or clear a stale owner at boot. */
export async function recheckAfterRestart(root: string) {
  const journal = await readSettlement(root);

  const { readCommittedExecutionInput } = await import("./publish-authority.js");
  const active = await readCommittedExecutionInput(root);
  if (active.state !== "committed") return;
  // A pre-upgrade release has no revision. Never synthesize evidence
  // for a missing journal of a release that already used the new format.
  if (
    !journal &&
    !active.release.semanticExecution?.revision &&
    (active.release.semanticExecutionStatus === "confirmed" ||
      active.release.semanticExecutionStatus === "failed")
  ) {
    const { readStaleFileStrict } = await import("./semantic-execution-settle.js");
    const { withPublishCoordinator } = await import("./publish-coordinator.js");
    const { updateReleaseRecord } = await import("./semantic-assets.js");
    const { view, files } = await verifyExecutionView(root, active);
    const stale = await readStaleFileStrict(root);
    if (stale.unreadable) return;
    const held = new Set(Object.keys(stale.sources));
    if (active.release.semanticExecutionStatus === "failed") {
      for (const key of [
        ...(active.release.semanticExecution?.changedSources ?? []),
        ...(active.release.semanticExecution?.describedSources ?? [])
      ])
        held.add(key);
      if (!held.size) return;
    }
    const results = await verifySources(
      files,
      [],
      [],
      Date.now() + 30000,
      undefined,
      callUpstreamTool,
      () => {}
    );
    // Old obligations always need explicit re-verification. Only independently
    // verified, unrelated sources may resume during the old cooldown window.
    for (const key of held) results[key] = { status: "pending", reason: "旧版装载待重验" };
    for (const result of Object.values(results)) {
      if (result.dependencies?.some((ref) => held.has(ref))) {
        result.status = "pending";
        result.reason = "旧版关联源待重验";
      }
    }
    if (
      !held.size &&
      (Object.values(results).some((r) => r.status !== "confirmed") || (await buildProofGraph(files)).invalid.size)
    )
      return;
    await withPublishCoordinator(
      "manual_reindex",
      async () => {
        const input = await readCommittedExecutionInput(root);
        const live = await readStaleFileStrict(root);
        if (
          live.unreadable ||
          !isDeepStrictEqual(live.sources, stale.sources) ||
          (await readSettlement(root)) ||
          input.state !== "committed" ||
          input.baselineRead.raw !== active.baselineRead.raw ||
          input.release.semanticExecutionStatus !== active.release.semanticExecutionStatus ||
          input.release.semanticExecution?.revision ||
          !isDeepStrictEqual(view, (await verifyExecutionView(root, input)).view)
        )
          throw new Error("upgrade_superseded");
        const revision = randomUUID();
        const releaseId = active.release.id;
        await save(root, {
          version: 1,
          releaseId,
          generation: active.generation,
          sequence: 1,
          revision,
          startedAt: new Date().toISOString(),
          manifest: active.attempt.consumedDigest,
          phase: "settled",
          owners: stale.sources,
          targets: Object.keys(results),
          retired: [],
          view,
          results
        });
        await updateReleaseRecord(root, releaseId, {
          semanticExecutionStatus: held.size ? "failed" : "confirmed",
          semanticExecution: {
            changedSources: [],
            describedSources: [],
            describedTotal: 0,
            ...active.release.semanticExecution,
            revision,
            results
          }
        });
      },
      { projectRoot: root }
    );
    return;
  }
  if (!journal?.view || journal.phase !== "settled") return;
  if (
    active.release.semanticExecution?.revision !== journal.revision ||
    active.attempt.consumedDigest !== journal.manifest
  )
    return;
  const { view, files } = await verifyExecutionView(root, active);
  if (journal.view.tree !== view.tree || journal.view.boot === view.boot) return;
  const results = await verifySources(
    files,
    Object.keys(journal.results),
    journal.retired,
    Date.now() + 30000,
    undefined,
    callUpstreamTool,
    () => {}
  );
  for (const [key, previous] of Object.entries(journal.results)) {
    if (
      (previous.status === "confirmed" || previous.status === "retired") &&
      !isDeepStrictEqual(results[key], previous)
    )
      throw new Error("restart_verification_failed");
  }
  const { withPublishCoordinator } = await import("./publish-coordinator.js");
  await withPublishCoordinator(
    "manual_reindex",
    async () => {
      const input = await readCommittedExecutionInput(root);
      if (
        input.state !== "committed" ||
        input.baselineRead.raw !== active.baselineRead.raw ||
        (await readSettlement(root))?.revision !== journal.revision ||
        !isDeepStrictEqual(view, (await verifyExecutionView(root, input)).view)
      )
        throw new Error("restart_superseded");
      await save(root, { ...journal, view, sequence: journal.sequence + 1 });
    },
    { projectRoot: root }
  );
}
