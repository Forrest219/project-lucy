import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAuditDbForTests } from "../admin/audit.js";
import {
  beginPublishConsumptionEvidence,
  commitPublishConsumptionEvidence,
  readSemanticAssetRelease,
  updateReleaseRecord,
  type SemanticAssetReleaseRecord
} from "../semantic-assets.js";
import { capturePublishConsumption, sha256 } from "../publish-workbench-state.js";
import { readPublishAuthority, readCommittedExecutionInput } from "../publish-authority.js";
import {
  settleSemanticExecution,
  armSemanticExecutionStale,
  readStaleFileStrict,
  resetSemanticExecutionGateForTests
} from "../semantic-execution-settle.js";
import {
  atomicState,
  digest,
  prepareExecutionView,
  readView,
  type CommittedInput
} from "../semantic-execution-root.js";
import {
  prepareIndexReconfirmation,
  unchangedIndexReceipt,
  executionRevision,
  readSettlement,
  recheckAfterRestart,
  settleCommitted,
  stageExecutionChange
} from "../semantic-execution-proof.js";
import {
  recoverSemanticExecution,
  recoveryObligations
} from "../semantic-execution-recover.js";
import { resetConfigReloadCoalescerForTests } from "../runtime/config-reload-coalescer.js";
import {
  acquireMcpReloadWindow,
  beginSharedIndexSwitch,
  currentMcpReloadGeneration,
  resetMcpReloadWorkForTests
} from "../runtime/mcp-process-work.js";
import { recordExecutionRuntimeObservation, resetExecutionRuntimeObservationsForTests } from "../mcp-runtime-state.js";
import * as runtime from "../admin/mcp-runtime-reload.js";
import * as worker from "../semantic-proof-worker.js";
import * as acl from "../proxy/acl.js";

const KEY = "customer-db/orders";
const MANIFEST_REL = "semantic-layer/customer-db/_schema/dw.yaml";
const OVERLAY_REL = "semantic-layer/customer-db/orders.yaml";
const STALE_REL = ".ktx-ui/semantic-execution-stale.json";
const SETTLEMENT_REL = ".ktx-ui/execution-settlement.json";
const SERVING_REL = ".ktx-ui/field-exposure/serving-generation.json";
const SIDECAR_REL = ".ktx-ui/semantic-asset-releases.json";
const CONFIG = "connections: {}\n";
const MANIFEST = "tables:\n  orders:\n    table: dw.orders\n";
const OVERLAY = [
  "name: orders",
  "grain:",
  "  - order_id",
  "measures:",
  "  - name: total",
  "    expr: sum(amount)",
  ""
].join("\n");

const ENV_KEYS = [
  "LUCY_EXECUTION_VIEWS",
  "LUCY_CONTENT_ROOT",
  "LUCY_BUNDLED_KTX_VERSION",
  "LUCY_AUDIT_DB"
] as const;

let root = "";
let savedEnv: Record<string, string | undefined>;
let releaseSequence = 0;

async function writeRaw(relPath: string, content: string): Promise<void> {
  const abs = path.resolve(root, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

async function appendSidecar(record: SemanticAssetReleaseRecord): Promise<void> {
  const abs = path.resolve(root, SIDECAR_REL);
  let records: SemanticAssetReleaseRecord[] = [];
  try {
    const parsed = JSON.parse(await readFile(abs, "utf8")) as {
      records?: SemanticAssetReleaseRecord[];
    };
    if (Array.isArray(parsed.records)) records = parsed.records;
  } catch {
    // First release in this fixture.
  }
  await writeRaw(
    SIDECAR_REL,
    `${JSON.stringify(
      { version: 1, records: [...records.filter((item) => item.id !== record.id), record] },
      null,
      2
    )}\n`
  );
}

async function writeServingGeneration(releaseId: string): Promise<void> {
  const generationId = `gen-${releaseId}`;
  await writeRaw(
    SERVING_REL,
    `${JSON.stringify(
      {
        generationId,
        upstreamExecutionGenerationId: generationId,
        activatedAt: "2026-12-30T00:00:00.000Z",
        admissionMode: "OPEN",
        expectedSetRequired: false,
        semanticDefinitionDigest: "sha256:fixture-definition",
        indexConsumptionDigest: "sha256:fixture-index",
        ledgers: {}
      },
      null,
      2
    )}\n`
  );
}

async function publish(patch?: Partial<SemanticAssetReleaseRecord>): Promise<{
  attemptId: string;
  releaseId: string;
  capture: NonNullable<Awaited<ReturnType<typeof beginPublishConsumptionEvidence>>>;
}> {
  const attemptId = `att_${randomUUID()}`;
  releaseSequence += 1;
  const releaseId = `rel_20261230_000000_000_${releaseSequence.toString(16).padStart(8, "0")}`;
  const capture = await beginPublishConsumptionEvidence(root, attemptId, releaseId);
  if (!capture) throw new Error("publish consumption snapshot unavailable");
  const committed = await commitPublishConsumptionEvidence(root, attemptId, releaseId, capture);
  expect(committed).toMatchObject({ advanced: true, drift: [] });
  const record: SemanticAssetReleaseRecord = {
    id: releaseId,
    createdAt: "2026-12-30T00:00:00.000Z",
    actor: "tester",
    status: "published",
    trigger: "webui_publish",
    connectionIds: ["customer-db"],
    files: Object.entries(capture.files)
      .filter(([logicalPath]) => logicalPath.startsWith("semantic-layer/"))
      .map(([logicalPath, hash]) => ({
        targetPath: logicalPath,
        kind: logicalPath.includes("/_schema/") ? "schemaManifest" : "semanticSource",
        sha256: hash ?? sha256(""),
        overwritten: false
      })),
    changedSources: [{ connectionId: "customer-db", sourceName: "orders" }],
    validation: { ok: true, results: [] },
    reindex: { ok: true, exitCode: 0 },
    recoveryRequired: false,
    activationStatus: "confirmed",
    attemptId,
    terminalAuditPending: false,
    semanticExecutionStatus: "confirmed",
    ...patch
  };
  await appendSidecar(record);
  await writeServingGeneration(releaseId);
  return { attemptId, releaseId, capture };
}

async function committedInput(): Promise<CommittedInput> {
  const input = await readCommittedExecutionInput(root);
  if (input.state !== "committed") throw new Error(`not committed: ${input.reason}`);
  return input as unknown as CommittedInput;
}

async function writeSettlement(journal: Record<string, unknown>): Promise<void> {
  await atomicState(root, "execution-settlement.json", {
    body: journal,
    checksum: digest(JSON.stringify(journal))
  });
}

async function writeStale(
  sources: Record<string, { releaseId: string; armedAt: string }>
): Promise<string> {
  const body = JSON.stringify({ version: 1, sources }, null, 2);
  await writeRaw(STALE_REL, body);
  return body;
}

beforeEach(async () => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  resetSemanticExecutionGateForTests();
  resetConfigReloadCoalescerForTests();
  resetMcpReloadWorkForTests();
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0363-interruption-"));
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_EXECUTION_VIEWS = "1";
  process.env.LUCY_BUNDLED_KTX_VERSION = "0.16.0";
  process.env.LUCY_AUDIT_DB = path.join(root, "audit.sqlite");
  resetAuditDbForTests();
  await writeRaw("ktx.yaml", CONFIG);
  await writeRaw(MANIFEST_REL, MANIFEST);
  await writeRaw(OVERLAY_REL, OVERLAY);
});

afterEach(async () => {
  vi.restoreAllMocks();
  resetExecutionRuntimeObservationsForTests();
  resetSemanticExecutionGateForTests();
  resetConfigReloadCoalescerForTests();
  resetMcpReloadWorkForTests();
  resetAuditDbForTests();
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("REQ-0363 SC-08/SC-10 managed execution persistence", () => {
  it("keeps an interrupted pending journal durable, carries obligations forward, and fails closed when the journal is corrupt", async () => {
    const { releaseId } = await publish({
      semanticExecutionStatus: "failed",
      semanticExecution: {
        revision: "rev-old",
        changedSources: [KEY],
        describedSources: [],
        describedTotal: 0,
        lastAttemptAt: "2026-12-01T00:00:00.000Z"
      }
    });
    await prepareExecutionView(root, "boot");
    const input = await committedInput();
    const pending = await readSettlement(root);
    expect(pending).toMatchObject({ phase: "pending", releaseId, results: {} });
    expect(pending?.targets).toContain(KEY);
    expect(pending?.revision).toBeTruthy();
    expect(
      (await readdir(path.join(root, ".ktx-ui"))).filter((name) =>
        name.startsWith("execution-settlement.json.")
      )
    ).toEqual([]);
    // A pending journal must never be mistaken for a settled execution proof.
    expect(await executionRevision(root, input)).toBeNull();
    const projected = await recoveryObligations(root);
    expect(projected.unreadable).toBe(false);
    expect(projected.sources[KEY]).toMatchObject({ releaseId });

    // Simulate a second attempt after the first was interrupted: even with no
    // content diff, the pending targets must be carried into the next journal.
    const capture = await capturePublishConsumption(root);
    await stageExecutionChange(root, "rel_20261230_000000_000_0000ffff", capture);
    const carried = await readSettlement(root);
    expect(carried?.sequence).toBe((pending?.sequence ?? 0) + 1);
    expect(carried?.phase).toBe("pending");
    expect(new Set(carried?.targets)).toEqual(new Set(pending?.targets));
    expect(carried?.revision).not.toBe(pending?.revision);

    const settlementPath = path.join(root, SETTLEMENT_REL);
    const corrupt = JSON.stringify({ body: carried, checksum: "0".repeat(64) });
    await writeFile(settlementPath, corrupt, "utf8");
    await expect(
      stageExecutionChange(root, "rel_20261230_000000_000_0000fffe", capture)
    ).rejects.toThrow("settlement_invalid");
    expect(await readFile(settlementPath, "utf8")).toBe(corrupt);
    await expect(executionRevision(root, input)).rejects.toThrow("settlement_invalid");
    expect((await recoveryObligations(root)).unreadable).toBe(true);
  });

  it("rejects implicit recovery when the historical release record is missing, then reconstructs obligations from complete current evidence", async () => {
    const { releaseId } = await publish({
      semanticExecutionStatus: "failed",
      semanticExecution: {
        revision: "rev-old",
        changedSources: [KEY],
        describedSources: [],
        describedTotal: 0,
        lastAttemptAt: "2026-12-01T00:00:00.000Z"
      }
    });
    await prepareExecutionView(root, "boot");
    const missingOwner = "rel_20260101_000000_000_00c0ffee";
    const staleBody = await writeStale({
      [KEY]: { releaseId: missingOwner, armedAt: "2026-12-01T00:00:00.000Z" }
    });
    const beforeJournal = await readSettlement(root);

    await expect(recoverSemanticExecution(root, "owner", { mode: "reverify" })).rejects.toMatchObject({
      statusCode: 409,
      code: "EXECUTION_OWNER_MISSING"
    });
    expect(await readFile(path.join(root, STALE_REL), "utf8")).toBe(staleBody);
    expect((await readSettlement(root))?.revision).toBe(beforeJournal?.revision);
    expect(await readSemanticAssetRelease(root, missingOwner)).toBeNull();

    // Positive: the old journal is gone, but the committed chain and current
    // execution view are complete, so the repair target is still projected.
    await writeStale({});
    await rm(path.join(root, SETTLEMENT_REL), { force: true });
    await updateReleaseRecord(root, releaseId, {
      semanticExecutionStatus: "failed",
      semanticExecution: {
        revision: "rev-current",
        changedSources: [KEY],
        describedSources: [],
        describedTotal: 0,
        lastAttemptAt: "2026-12-20T00:00:00.000Z"
      }
    });
    const obligations = await recoveryObligations(root);
    expect(obligations.unreadable).toBe(false);
    expect(obligations.sources[KEY]).toEqual({
      releaseId,
      armedAt: "2026-12-20T00:00:00.000Z"
    });
  });

  it("allows an explicit current-definition recheck after a missing old record but keeps the gate on failed settlement", async () => {
    const { releaseId } = await publish({
      semanticExecutionStatus: "failed",
      semanticExecution: {
        revision: "rev-old",
        changedSources: [KEY],
        describedSources: [],
        describedTotal: 0,
        lastAttemptAt: "2026-12-01T00:00:00.000Z"
      }
    });
    await prepareExecutionView(root, "boot");
    const missingOwner = "rel_20260101_000000_000_00c0ffee";
    await writeStale({
      [KEY]: { releaseId: missingOwner, armedAt: "2026-12-01T00:00:00.000Z" }
    });

    const recovered = await recoverSemanticExecution(root, "owner", {
      mode: "reverify",
      sources: [KEY]
    });
    expect(recovered.mode).toBe("reverify");
    expect(recovered.results.length).toBe(1);
    expect(recovered.results[0]).toMatchObject({ sourceKey: KEY, outcome: "still_gated" });
    const gate = JSON.parse(await readFile(path.join(root, STALE_REL), "utf8")) as {
      sources: Record<string, { releaseId: string }>;
    };
    expect(gate.sources[KEY]).toMatchObject({ releaseId: missingOwner });
    expect(await readSettlement(root)).toMatchObject({ phase: "pending", results: {} });
    expect((await readSemanticAssetRelease(root, releaseId))?.semanticExecutionStatus).toBe("failed");
  });

  it("refuses an old generation attempt once a newer committed baseline exists and leaves the gate untouched", async () => {
    const first = await publish({
      semanticExecutionStatus: "failed",
      semanticExecution: {
        revision: "rev-first",
        changedSources: [KEY],
        describedSources: [],
        describedTotal: 0,
        lastAttemptAt: "2026-12-01T00:00:00.000Z"
      }
    });
    await prepareExecutionView(root, "boot");
    const staleBody = await writeStale({
      [KEY]: { releaseId: first.releaseId, armedAt: "2026-12-01T00:00:00.000Z" }
    });
    await writeRaw(OVERLAY_REL, OVERLAY.replace("total", "gross"));
    const second = await publish({ semanticExecutionStatus: "confirmed" });
    const newerJournal = await readSettlement(root);
    expect(newerJournal?.releaseId).toBe(second.releaseId);

    await expect(
      settleCommitted({
        projectRoot: root,
        releaseId: first.releaseId,
        actor: "owner",
        trigger: "manual_reindex",
        changed: [KEY],
        acceptedBySource: {},
        described: [],
        describedTotal: 0,
        updateReleaseRecord
      })
    ).rejects.toThrow("execution_baseline_changed");
    expect(await readFile(path.join(root, STALE_REL), "utf8")).toBe(staleBody);
    expect((await readSettlement(root))?.revision).toBe(newerJournal?.revision);
    expect((await readSemanticAssetRelease(root, second.releaseId))?.semanticExecutionStatus).toBe(
      "confirmed"
    );
  });

  it("prevents an in-flight attempt from clearing a gate whose owner was taken over by a newer generation", async () => {
    const { releaseId } = await publish({
      semanticExecutionStatus: "failed",
      semanticExecution: {
        revision: "rev-old",
        changedSources: [KEY],
        describedSources: [],
        describedTotal: 0,
        lastAttemptAt: "2026-12-01T00:00:00.000Z"
      }
    });
    await prepareExecutionView(root, "boot");
    await writeStale({
      [KEY]: { releaseId, armedAt: "2026-12-01T00:00:00.000Z" }
    });

    let updates = 0;
    await expect(
      settleCommitted({
        projectRoot: root,
        releaseId,
        actor: "owner",
        trigger: "retry",
        changed: [KEY],
        acceptedBySource: {},
        described: [],
        describedTotal: 0,
        updateReleaseRecord: async (projectRoot, id, patch) => {
          const updated = await updateReleaseRecord(projectRoot, id, patch);
          updates += 1;
          if (updates === 1) {
            await armSemanticExecutionStale(projectRoot, "rel_new_owner", [KEY]);
          }
          return updated;
        }
      })
    ).rejects.toThrow("execution_owner_changed");

    const gate = JSON.parse(await readFile(path.join(root, STALE_REL), "utf8")) as {
      sources: Record<string, { releaseId: string }>;
    };
    expect(gate.sources[KEY].releaseId).toBe("rel_new_owner");
    expect(
      (await readdir(path.join(root, ".ktx-ui"))).filter((name) =>
        name.startsWith("execution-attempt-")
      )
    ).toEqual([]);
    expect((await readSemanticAssetRelease(root, releaseId))?.semanticExecutionStatus).toBe(
      "unconfirmed"
    );
  });

  it("invalidates settled execution proof after a boot change and projects restart obligations without writing the gate", async () => {
    const { releaseId } = await publish({
      semanticExecutionStatus: "confirmed",
      semanticExecution: {
        revision: "rev-restart",
        changedSources: [KEY],
        describedSources: [],
        describedTotal: 0,
        lastAttemptAt: "2026-12-20T00:00:00.000Z"
      }
    });
    await prepareExecutionView(root, "boot-1");
    const input = await committedInput();
    const view = await readView(root);
    await writeSettlement({
      version: 1,
      releaseId,
      generation: input.generation,
      revision: "rev-restart",
      sequence: 2,
      startedAt: "2026-12-20T00:00:00.000Z",
      manifest: input.attempt.consumedDigest,
      targets: [KEY],
      retired: [],
      results: { [KEY]: { status: "confirmed", definition: digest(OVERLAY), dependencies: [KEY] } },
      phase: "settled",
      view
    });
    expect(await executionRevision(root, input)).toBe(`rev-restart:${view.boot}`);
    expect(await executionRevision(root, input, KEY)).toBe(`rev-restart:${view.boot}`);
    const proven = await readPublishAuthority(root, {
      executionSource: { connectionId: "customer-db", sourceName: "orders" }
    });
    expect(proven.state).toBe("proven");
    if (proven.state === "proven") {
      expect(proven.executionRevision).toBe(`rev-restart:${view.boot}`);
    }

    await prepareExecutionView(root, "restart");
    expect((await readView(root)).boot).not.toBe(view.boot);
    expect(await executionRevision(root, input)).toBeNull();
    expect(await executionRevision(root, input, KEY)).toBeNull();
    expect(
      await readPublishAuthority(root, {
        executionSource: { connectionId: "customer-db", sourceName: "orders" }
      })
    ).toMatchObject({ state: "unavailable", reason: "execution_view_unconfirmed" });

    const obligations = await recoveryObligations(root);
    expect(obligations.unreadable).toBe(false);
    expect(obligations.sources[KEY]).toEqual({
      releaseId,
      armedAt: "2026-12-20T00:00:00.000Z"
    });
    expect((await readStaleFileStrict(root)).sources).toEqual({});
  });

  it("does not promote pending or superseded evidence through restart recheck", async () => {
    const { releaseId } = await publish({
      semanticExecutionStatus: "failed",
      semanticExecution: {
        revision: "rev-old",
        changedSources: [KEY],
        describedSources: [],
        describedTotal: 0,
        lastAttemptAt: "2026-12-01T00:00:00.000Z"
      }
    });
    await prepareExecutionView(root, "boot-pending");
    const gateBody = await writeStale({
      [KEY]: { releaseId, armedAt: "2026-12-01T00:00:00.000Z" }
    });
    const settlementPath = path.join(root, SETTLEMENT_REL);
    const pendingRaw = await readFile(settlementPath, "utf8");

    await recheckAfterRestart(root);
    expect(await readFile(settlementPath, "utf8")).toBe(pendingRaw);
    expect(await readFile(path.join(root, STALE_REL), "utf8")).toBe(gateBody);

    const input = await committedInput();
    const view = await readView(root);
    await writeSettlement({
      version: 1,
      releaseId,
      generation: input.generation,
      revision: "rev-previous",
      sequence: 3,
      startedAt: "2026-12-02T00:00:00.000Z",
      manifest: input.attempt.consumedDigest,
      targets: [KEY],
      retired: [],
      results: { [KEY]: { status: "confirmed", definition: digest(OVERLAY), dependencies: [KEY] } },
      phase: "settled",
      view
    });
    await updateReleaseRecord(root, releaseId, {
      semanticExecutionStatus: "confirmed",
      semanticExecution: {
        revision: "rev-current",
        changedSources: [KEY],
        describedSources: [],
        describedTotal: 0,
        lastAttemptAt: "2026-12-03T00:00:00.000Z"
      }
    });
    const settledRaw = await readFile(settlementPath, "utf8");
    const gateRaw = await readFile(path.join(root, STALE_REL), "utf8");

    await recheckAfterRestart(root);
    expect(await readFile(settlementPath, "utf8")).toBe(settledRaw);
    expect(await readFile(path.join(root, STALE_REL), "utf8")).toBe(gateRaw);
  });
});

describe("REQ-0310 RS-13 managed zero-change index reconfirmation", () => {
  async function serving() {
    const revision = randomUUID();
    const { releaseId } = await publish({
      semanticExecution: { revision, changedSources: [], describedSources: [], describedTotal: 0 }
    });
    await prepareExecutionView(root, "boot");
    const active = await committedInput();
    const view = await readView(root);
    await writeSettlement({
      version: 1, releaseId, generation: active.generation, revision, sequence: 2,
      startedAt: new Date().toISOString(), manifest: active.attempt.consumedDigest,
      targets: [KEY], retired: [], phase: "settled", view,
      results: { [KEY]: { status: "confirmed", definition: digest(OVERLAY), dependencies: [KEY] } }
    });
    vi.spyOn(worker, "loadProofProjection").mockResolvedValue([{ name: "orders", yaml: OVERLAY }]);
    const read = vi.spyOn(runtime, "callUpstreamTool").mockResolvedValue({
      ok: true, payload: { sourceName: "orders", yaml: OVERLAY }
    });
    const reload = vi.spyOn(runtime, "reloadExecutionRuntime").mockRejectedValue(new Error("unexpected_reload"));
    const policy = vi.spyOn(acl, "confirmExecutionPolicy").mockResolvedValue(undefined);
    return { read, reload, policy, view, first: active.generation };
  }

  const stdout = "reindex\tscopes=3\tscanned=16\tupdated=0\tdeleted=0\tembeddings=-\tduration_ms=59\n";
  const receipt = { stdout, exitCode: 0, stderr: "" };

  it("allows only a single complete successful KTX incremental no-change summary", () => {
    expect(unchangedIndexReceipt(receipt)).toBe(true);
    expect(unchangedIndexReceipt({ ...receipt, exitCode: 1 })).toBe(false);
    for (const text of [
      "", "done", "updated=0 deleted=0", stdout.replace("deleted=0", ""),
      stdout.replace("updated=0", "rebuilt=0"), stdout.replace("updated=0", "updated=0x1"),
      stdout.replace("updated=0", "updated=1"), stdout.replace("deleted=0", "deleted=2"),
      stdout.replace("scanned=16", "scanned=0"), stdout.replace("embeddings=-", "embeddings=1"),
      stdout.replace("deleted=0", "deleted=0\tdeleted=1"), stdout.replace("\n", "\tfailed=1\n"),
      stdout + stdout, stdout + stdout.replace("updated=0", "updated=1")
    ]) expect(unchangedIndexReceipt({ ...receipt, stdout: text })).toBe(false);
  });

  async function reconfirm(afterCommit?: () => Promise<void>, output = stdout) {
    const capture = await capturePublishConsumption(root);
    const reconfirmation = await prepareIndexReconfirmation(root, capture, false);
    expect(reconfirmation).toBeDefined();
    const barrier = beginSharedIndexSwitch();
    try {
      const { releaseId } = await publish({ semanticExecutionStatus: "unconfirmed" });
      await afterCommit?.();
      const outcome = await settleSemanticExecution({
        projectRoot: root, actor: "test", releaseId, managedAtLock: true, trigger: "manual_reindex",
        changed: [], acceptedBySource: {}, described: [], describedTotal: 0,
        reconfirmation: { ...reconfirmation!, receipt: { ...receipt, stdout: output } }, updateReleaseRecord
      });
      barrier.finish(outcome.status === "confirmed" ? "ready" : "failed");
      return outcome;
    } finally {
      barrier.finish("failed");
    }
  }

  it("advances twice on one immutable boot with fresh live reads, policy, and generation proofs", async () => {
    const { read, reload, policy, view, first } = await serving();
    for (const offset of [1, 2]) {
      expect(await reconfirm()).toMatchObject({ status: "confirmed", reloadScheduled: false });
      expect(await readView(root)).toEqual(view);
      expect(await readPublishAuthority(root)).toMatchObject({ state: "proven", generation: first + offset });
      expect(await readSettlement(root)).toMatchObject({
        generation: first + offset, phase: "settled", view, results: { [KEY]: { status: "confirmed" } }
      });
      expect(read).toHaveBeenCalledTimes(offset);
      expect(policy).toHaveBeenCalledWith(root, view.boot);
      expect(reload).not.toHaveBeenCalled();
      expect(currentMcpReloadGeneration()).toBe(0);
    }
  });

  it("does not reuse a view on force, missing capture, real drift, pending gates, or changed config", async () => {
    const { read } = await serving();
    const capture = await capturePublishConsumption(root);
    expect(await prepareIndexReconfirmation(root, capture, true)).toBeUndefined();
    expect(await prepareIndexReconfirmation(root, null, false)).toBeUndefined();
    await writeRaw(OVERLAY_REL, OVERLAY + "# changed");
    expect(await prepareIndexReconfirmation(root, await capturePublishConsumption(root), false)).toBeUndefined();
    await writeRaw(OVERLAY_REL, OVERLAY);
    await writeRaw("ktx.yaml", CONFIG + "# drift");
    expect(await prepareIndexReconfirmation(root, capture, false)).toBeUndefined();
    await writeRaw("ktx.yaml", CONFIG);
    await armSemanticExecutionStale(root, "another-owner", [KEY]);
    expect(await prepareIndexReconfirmation(root, capture, false)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it("retains the failed source when the daemon cannot read back the identical definition", async () => {
    const { read } = await serving();
    read.mockResolvedValueOnce({ ok: false, kind: "error", detail: "no reply" });
    expect(await reconfirm()).toMatchObject({ status: "failed", reloadScheduled: false });
    expect((await readStaleFileStrict(root)).sources[KEY]).toBeDefined();
    expect((await readPublishAuthority(root)).state).toBe("unavailable");
  });

  function staleConnection() {
    recordExecutionRuntimeObservation({
      configDigest: digest(CONFIG), connectionId: "customer-db", status: "stale",
      checkedAt: new Date().toISOString()
    });
  }

  it.each(["stale", "reload_required"])("rejects same-digest %s before readback", async (signal) => {
    const { read } = await serving();
    if (signal === "stale") staleConnection();
    else await runtime.persistReloadState(root, { activation: "reload_required", activationDigest: digest(CONFIG) });
    expect(await prepareIndexReconfirmation(root, await capturePublishConsumption(root), false)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it("discards an expired pre-read when indexing outlasts the proof deadline", async () => {
    const { reload } = await serving();
    await reconfirm(async () => {
      const afterDeadline = Date.now() + 60_001;
      vi.spyOn(Date, "now").mockReturnValue(afterDeadline);
    });
    expect(reload).toHaveBeenCalledTimes(1);
    expect((await readPublishAuthority(root)).state).toBe("unavailable");
  });

  it.each(["stale", "reload_required", "missing receipt", "conflicting receipt"])(
    "uses the normal reload when %s appears between readback and settlement", async (signal) => {
      const { reload } = await serving();
      await reconfirm(async () => {
        if (signal === "stale") staleConnection();
        if (signal === "reload_required")
          await runtime.persistReloadState(root, { activation: "reload_required", activationDigest: digest(CONFIG) });
      }, signal === "missing receipt" ? "" : signal === "conflicting receipt" ? stdout + "updated=1" : stdout);
      expect(reload).toHaveBeenCalledTimes(1);
      expect((await readPublishAuthority(root)).state).toBe("unavailable");
    }
  );

  async function expectRecoverable() {
    const current = await committedInput();
    const release = current.release;
    expect(await readSettlement(root)).toMatchObject({ phase: "pending", targets: [KEY], results: {} });
    expect((await recoveryObligations(root)).sources[KEY]?.releaseId).toBe(release.id);
    expect(release.semanticExecutionStatus).toBe("failed");
    await updateReleaseRecord(root, release.id, {
      semanticExecution: { ...release.semanticExecution!, lastAttemptAt: "2026-01-01T00:00:00.000Z" }
    });
    vi.mocked(runtime.reloadExecutionRuntime).mockImplementationOnce(async () => {
      const requestId = randomUUID();
      await prepareExecutionView(root, requestId);
      return { requestId, reloadStatus: "succeeded", configVerification: "verified",
        requestedDigest: digest(CONFIG), startedAt: new Date().toISOString() };
    });
    const recovery = await recoverSemanticExecution(root, "owner", { mode: "reverify" });
    expect(recovery.results).toMatchObject([{ sourceKey: KEY, outcome: "cleared" }]);
    expect((await readPublishAuthority(root)).state).toBe("proven");
  }

  it("leaves only recoverable candidates when interrupted immediately after CAS", async () => {
    await serving();
    const { releaseId } = await publish({ semanticExecutionStatus: "unconfirmed" });
    expect(await readSettlement(root)).toMatchObject({ phase: "pending", targets: [KEY], results: {} });
    expect((await recoveryObligations(root)).sources[KEY]?.releaseId).toBe(releaseId);
  });

  it("fails closed and supports re-verification when the runtime generation changes before lease acquisition", async () => {
    await serving();
    expect(await reconfirm(async () => {
      acquireMcpReloadWindow("competing-reload", Date.now() + 60_000).release();
    })).toMatchObject({ status: "failed" });
    expect((await readPublishAuthority(root)).state).toBe("unavailable");
    await expectRecoverable();
  });

  it("does not accept a replacement boot between readback and settlement", async () => {
    await serving();
    expect(await reconfirm(async () => { await prepareExecutionView(root, "new-boot"); }))
      .toMatchObject({ status: "failed" });
    expect((await readPublishAuthority(root)).state).toBe("unavailable");
    await expectRecoverable();
  });

  it("does not accept tree changes after readback", async () => {
    const { view, policy } = await serving();
    policy.mockImplementationOnce(async () => {
      await writeRaw(".ktx-ui/execution-" + view.boot + "/" + OVERLAY_REL, OVERLAY + "# drift");
    });
    expect(await reconfirm()).toMatchObject({ status: "failed" });
    expect((await readPublishAuthority(root)).state).toBe("unavailable");
    await expectRecoverable();
  });

  it("preserves a late stale owner and refuses to issue a successful proof", async () => {
    const { policy } = await serving();
    policy.mockImplementationOnce(async () => {
      await armSemanticExecutionStale(root, "late-owner", [KEY]);
    });
    await expect(reconfirm()).rejects.toThrow("execution_owner_changed");
    expect((await readStaleFileStrict(root)).sources[KEY]?.releaseId).toBe("late-owner");
    expect((await readPublishAuthority(root)).state).toBe("unavailable");
  });
});
