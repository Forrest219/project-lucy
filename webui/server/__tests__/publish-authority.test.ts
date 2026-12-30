// REQ-0172 B-2 / REQ-0173 T01 — publish authority proof.
//
// The permitted variant in this suite is built from REAL production evidence:
// `beginPublishConsumptionEvidence` + `commitPublishConsumptionEvidence` run
// the real scan/capture/CAS/commit path against a real content root with
// REAL producer id shapes (`att_<uuid>` / `att_manual_<uuid>` attempts,
// `rel_<ts>_<hex8>` / `idx_<ts>_<hex8>` releases), the release sidecar record
// is the shape the publish flow persists, and the Strat-B serving-generation
// record is the shape `persistServingGeneration` writes.
//
// Negative classes (mirror of the task's hazard list + the Codex hardening
// review):
//   - pending / pointer-first: baseline advanced, attempt still `prepared`.
//   - wrong roots: state copied to another project root / content root moved.
//   - wrong attempt / release / status: every binding field tampered.
//   - references: ids that fail real producer naming, traversal namespaces.
//   - I/O / invalid state: symlink, non-regular entry, unreadable files,
//     corrupt sidecar.
//   - authority absent, host-mutated ("outside writes") evidence.
//   - generation change between expectation and verdict.
//   - serving-generation missing / stale / stopped (execution+directory not
//     provably co-activated).
//   - covered blob bytes mismatch / missing / unreadable; partial unknown.
//   - execution gate armed / unreadable; settlement unconfirmed or missing
//     for a semantic-touching release; durable-commit-but-not-activated.
//   - safe fallback: verifier throw and every failure degrade to typed
//     unavailable, never a throw and never fabricated readiness.

import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile, cp } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advancePublishBaseline,
  attemptPath,
  capturePublishConsumption,
  PUBLISH_BASELINE_REL,
  PUBLISH_BLOBS_DIR_REL,
  readPublishAttempt,
  sha256,
  writePublishAttempt,
  type PublishConsumptionSnapshot
} from "../publish-workbench-state";
import {
  beginPublishConsumptionEvidence,
  commitPublishConsumptionEvidence,
  type SemanticAssetReleaseRecord
} from "../semantic-assets";
import {
  assessPublishReuse,
  comparePublishAuthority,
  expectationFromProof,
  readPublishAuthority,
  readVerifiedCoveredBytes,
  type PublishAuthorityProof,
  type PublishAuthorityUnavailableReason
} from "../publish-authority";

let projectRoot: string;
let previousContentRoot: string | undefined;
let idSequence = 0;

const SIDECAR_RELEASES_REL = ".ktx-ui/semantic-asset-releases.json";
const SERVING_GENERATION_REL = ".ktx-ui/field-exposure/serving-generation.json";

const MANIFEST = `tables:
  orders:
    table: chatbi.orders
    columns:
      - name: order_id
        type: string
`;

const OVERLAY = `name: orders
grain:
  - order_id
measures:
  - name: total
    expr: sum(amount)
`;

const WIKI = `# 口径说明

订单口径初版。
`;

const MANIFEST_REL = "semantic-layer/customer-db/_schema/chatbi.yaml";
const OVERLAY_REL = "semantic-layer/customer-db/orders.yaml";
const WIKI_REL = "wiki/intro.md";

/** Real producer naming: `newReleaseId()` / `newManualReindexId()`. */
function nextReleaseId(kind: "rel" | "idx" = "rel"): string {
  idSequence += 1;
  return `${kind}_20261203_000000_000_${idSequence.toString(16).padStart(8, "0")}`;
}

async function writeContent(relPath: string, content: string): Promise<void> {
  const abs = path.join(projectRoot, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

async function writeRawState(relPath: string, content: string): Promise<void> {
  const abs = path.resolve(projectRoot, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

function releaseFiles(): SemanticAssetReleaseRecord["files"] {
  return [
    {
      targetPath: MANIFEST_REL,
      kind: "schemaManifest",
      sha256: sha256(MANIFEST),
      overwritten: false
    },
    {
      targetPath: OVERLAY_REL,
      kind: "semanticSource",
      sha256: sha256(OVERLAY),
      overwritten: false
    },
    { targetPath: WIKI_REL, kind: "wiki", sha256: sha256(WIKI), overwritten: false }
  ];
}

function releaseRecord(
  releaseId: string,
  attemptId: string,
  patch?: Partial<SemanticAssetReleaseRecord>
): SemanticAssetReleaseRecord {
  return {
    id: releaseId,
    createdAt: "2026-12-03T00:00:00.000Z",
    actor: "tester",
    status: "published",
    trigger: "webui_publish",
    connectionIds: ["customer-db"],
    files: releaseFiles(),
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
}

/** The shape `persistServingGeneration` writes after a Strat-B activation. */
function servingGenerationRecord(
  releaseId: string,
  patch?: Record<string, unknown>
): Record<string, unknown> {
  const generationId = `gen-${releaseId}`;
  return {
    generationId,
    upstreamExecutionGenerationId: generationId,
    activatedAt: "2026-12-03T00:00:00.000Z",
    admissionMode: "OPEN",
    expectedSetRequired: false,
    semanticDefinitionDigest: "sha256:empty-def",
    indexConsumptionDigest: "sha256:empty-idx",
    ledgers: {},
    ...patch
  };
}

async function writeServingGeneration(
  releaseId: string,
  patch?: Record<string, unknown>
): Promise<void> {
  await writeRawState(
    SERVING_GENERATION_REL,
    `${JSON.stringify(servingGenerationRecord(releaseId, patch), null, 2)}\n`
  );
}

async function writeSidecar(records: SemanticAssetReleaseRecord[]): Promise<void> {
  await writeRawState(
    SIDECAR_RELEASES_REL,
    `${JSON.stringify({ version: 1, records }, null, 2)}\n`
  );
}

async function appendSidecar(record: SemanticAssetReleaseRecord): Promise<void> {
  const abs = path.resolve(projectRoot, SIDECAR_RELEASES_REL);
  let records: SemanticAssetReleaseRecord[] = [];
  try {
    const parsed = JSON.parse(await readFile(abs, "utf8")) as {
      records?: SemanticAssetReleaseRecord[];
    };
    if (Array.isArray(parsed.records)) records = parsed.records;
  } catch {
    // First publish of the fixture — no sidecar yet.
  }
  await writeSidecar([...records, record]);
}

/**
 * Run the REAL production evidence chain (scan → capture → CAS advance →
 * committed attempt) and persist the release + serving records the publish
 * flow would have produced. Never stubs, env flags, or fabricated digests.
 */
async function runRealPublish(input?: {
  releasePatch?: Partial<SemanticAssetReleaseRecord>;
  serveServingRecord?: boolean;
}): Promise<{
  capture: PublishConsumptionSnapshot;
  attemptId: string;
  releaseId: string;
}> {
  const attemptId = `att_${randomUUID()}`;
  const releaseId = nextReleaseId("rel");
  const capture = await beginPublishConsumptionEvidence(projectRoot, attemptId, releaseId);
  expect(capture).not.toBeNull();
  const committed = await commitPublishConsumptionEvidence(projectRoot, attemptId, releaseId, capture);
  expect(committed.advanced).toBe(true);
  expect(committed.drift).toEqual([]);
  await appendSidecar(releaseRecord(releaseId, attemptId, input?.releasePatch));
  if (input?.serveServingRecord !== false) await writeServingGeneration(releaseId);
  return { capture: capture as PublishConsumptionSnapshot, attemptId, releaseId };
}

/**
 * The manual-reindex producer family: `att_manual_<uuid>` attempt, `idx_…`
 * release record WITHOUT the L25-11 activation fields; the execution-layer
 * settlement still patches `semanticExecutionStatus` when it ran.
 */
async function runRealManualReindex(input?: {
  releasePatch?: Partial<SemanticAssetReleaseRecord>;
}): Promise<{ attemptId: string; releaseId: string }> {
  const attemptId = `att_manual_${randomUUID()}`;
  const releaseId = nextReleaseId("idx");
  // The producer writes the prepared attempt with releaseId "pending" first.
  const capture = await beginPublishConsumptionEvidence(projectRoot, attemptId, "pending");
  expect(capture).not.toBeNull();
  const committed = await commitPublishConsumptionEvidence(projectRoot, attemptId, releaseId, capture);
  expect(committed.advanced).toBe(true);
  await appendSidecar(
    releaseRecord(releaseId, "", {
      trigger: "webui_manual_reindex",
      activationStatus: undefined,
      recoveryRequired: undefined,
      terminalAuditPending: undefined,
      attemptId: undefined,
      ...input?.releasePatch
    })
  );
  await writeServingGeneration(releaseId);
  return { attemptId, releaseId };
}

function proven(verdict: unknown): PublishAuthorityProof {
  expect((verdict as { state?: string } | null)?.state).toBe("proven");
  return verdict as PublishAuthorityProof;
}

it("REQ-0183 scopes execution staleness to the planned source without enabling catalog reuse", async () => {
  await runRealPublish();
  await writeRawState(".ktx-ui/semantic-execution-stale.json", JSON.stringify({
    version: 1, sources: { "customer-db/other": { releaseId: "old", armedAt: "2026-12-04T00:00:00.000Z" } }
  }));
  expect(await readPublishAuthority(projectRoot)).toMatchObject({ state: "unavailable", reason: "execution_gate_armed" });
  const executionSource = { connectionId: "customer-db", sourceName: "orders" };
  const scoped = proven(await readPublishAuthority(projectRoot, { executionSource }));
  expect(scoped.executionScope).toBe("customer-db/orders");
  expect(await readPublishAuthority(projectRoot, { executionSource: { ...executionSource, sourceName: "other" } }))
    .toMatchObject({ state: "unavailable", reason: "execution_gate_armed" });
  expect(comparePublishAuthority(scoped, { ...expectationFromProof(scoped), executionScope: undefined })).toBe("changed");
  expect((await assessPublishReuse(projectRoot, {
    executionSource, verifyManagedContentFence: async () => "managed"
  })).reuse.enabled).toBe(false);
});

async function expectUnavailable(
  expected: PublishAuthorityUnavailableReason
): Promise<void> {
  const verdict = await readPublishAuthority(projectRoot);
  expect(verdict.state).toBe("unavailable");
  if (verdict.state === "unavailable") expect(verdict.reason).toBe(expected);
}

async function tamperBaseline(
  patch: (draft: Record<string, unknown>) => void
): Promise<void> {
  const abs = path.resolve(projectRoot, PUBLISH_BASELINE_REL);
  const draft = JSON.parse(await readFile(abs, "utf8")) as Record<string, unknown>;
  patch(draft);
  await writeFile(abs, `${JSON.stringify(draft, null, 2)}\n`, "utf8");
}

beforeEach(async () => {
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-pub-authority-"));
  process.env.LUCY_CONTENT_ROOT = ".";
  await mkdir(path.join(projectRoot, "semantic-layer", "customer-db", "_schema"), {
    recursive: true
  });
  await mkdir(path.join(projectRoot, "wiki"), { recursive: true });
  await writeContent(MANIFEST_REL, MANIFEST);
  await writeContent(OVERLAY_REL, OVERLAY);
  await writeContent(WIKI_REL, WIKI);
});

afterEach(async () => {
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe("publish authority — permitted variant (real verified evidence)", () => {
  it("proves the current generation from the real commit chain and verifies covered bytes", async () => {
    const { capture, attemptId, releaseId } = await runRealPublish();

    const proof = proven(await readPublishAuthority(projectRoot));
    expect(proof.generation).toBe(1);
    expect(proof.attemptId).toBe(attemptId);
    expect(proof.releaseId).toBe(releaseId);
    expect(proof.servingGenerationId).toBe(`gen-${releaseId}`);
    expect(proof.manifestDigest).toBe(capture.digest);
    expect(Object.keys(proof.coveredFiles).sort()).toEqual(
      [MANIFEST_REL, OVERLAY_REL, WIKI_REL].sort()
    );
    expect(proof.coveredFiles[OVERLAY_REL]).toBe(capture.files[OVERLAY_REL]);

    // Compared against itself, the authority matches; anything else is a
    // PROVEN change, never an ambiguity.
    const expectation = expectationFromProof(proof);
    expect(comparePublishAuthority(proof, expectation)).toBe("match");
    expect(
      comparePublishAuthority(proof, { ...expectation, generation: 2 })
    ).toBe("changed");
    expect(
      comparePublishAuthority(proof, { ...expectation, manifestDigest: sha256("forged") })
    ).toBe("changed");
    expect(
      comparePublishAuthority(proof, { ...expectation, instanceId: sha256("another-project") })
    ).toBe("changed");
    expect(
      comparePublishAuthority(proof, { ...expectation, contentRootId: sha256("another-content-root") })
    ).toBe("changed");
    expect(comparePublishAuthority({ state: "unavailable", reason: "baseline_missing" }, expectation)).toBe(
      "unavailable"
    );

    // Covered bytes resolve to exactly the authored content (digest-verified).
    const bytesResults = await Promise.all(
      [MANIFEST_REL, OVERLAY_REL, WIKI_REL].map((logicalPath) =>
        readVerifiedCoveredBytes(projectRoot, proof, logicalPath)
      )
    );
    for (const result of bytesResults) expect(result.state).toBe("ok");
    const overlay = bytesResults[1];
    if (overlay.state !== "ok") throw new Error("unreachable");
    expect(overlay.bytes.toString("utf8")).toBe(OVERLAY);
  });

  it("carries proven-absent markers through a second real generation and reports the move as changed", async () => {
    await runRealPublish();
    const gen1 = proven(await readPublishAuthority(projectRoot));
    const gen1Expectation = expectationFromProof(gen1);

    await rm(path.join(projectRoot, WIKI_REL), { force: true });
    await writeContent(OVERLAY_REL, `${OVERLAY}# touched\n`);
    // A wiki-only release: no semantic-layer target, no settlement obligation.
    const { attemptId, releaseId } = await runRealPublish({
      releasePatch: {
        files: [{ targetPath: WIKI_REL, kind: "wiki", sha256: sha256(WIKI), overwritten: false }],
        changedSources: [],
        semanticExecutionStatus: undefined
      }
    });

    const proof = proven(await readPublishAuthority(projectRoot));
    expect(proof.generation).toBe(2);
    expect(proof.attemptId).toBe(attemptId);
    expect(proof.releaseId).toBe(releaseId);
    expect(proof.coveredFiles[WIKI_REL]).toBeNull();
    expect(proof.coveredFiles[MANIFEST_REL]).toBe(gen1.coveredFiles[MANIFEST_REL]);

    expect(comparePublishAuthority(proof, gen1Expectation)).toBe("changed");
    expect(comparePublishAuthority(proof, expectationFromProof(proof))).toBe("match");

    // Partial reads: known path resolves, absent marker stays absent, an
    // unknown path is exactly "unknown_path" — three states, no conflation.
    const [manifest, absent, unknown] = await Promise.all([
      readVerifiedCoveredBytes(projectRoot, proof, MANIFEST_REL),
      readVerifiedCoveredBytes(projectRoot, proof, WIKI_REL),
      readVerifiedCoveredBytes(projectRoot, proof, "semantic-layer/nope.yaml")
    ]);
    expect(manifest.state).toBe("ok");
    expect(absent.state).toBe("absent");
    expect(unknown.state).toBe("unknown_path");
  });

  it("proves the manual-reindex producer family (idx_ release without L25 activation fields)", async () => {
    const { attemptId, releaseId } = await runRealManualReindex();
    const proof = proven(await readPublishAuthority(projectRoot));
    expect(proof.attemptId).toBe(attemptId);
    expect(proof.releaseId).toBe(releaseId);
    expect(proof.servingGenerationId).toBe(`gen-${releaseId}`);
  });
});

describe("publish authority — absent or candidate-only evidence", () => {
  it("reports baseline_missing when nothing was ever published", async () => {
    const verdict = await readPublishAuthority(projectRoot);
    expect(verdict).toEqual({ state: "unavailable", reason: "baseline_missing" });
  });

  it("reports baseline_unreadable for a damaged baseline file", async () => {
    await writeRawState(PUBLISH_BASELINE_REL, "{ broken json");
    await expectUnavailable("baseline_unreadable");
  });

  it("treats baseline.json + complete flag as a candidate only: attempt/release references are mandatory", async () => {
    // Mirrors the old workbench helper shape: a baseline that was advanced
    // WITHOUT attempt/release bindings is not an authority (Spec REQ-0173:
    // 读取 baseline.json 及其 complete 标志只取得候选).
    const capture = await capturePublishConsumption(projectRoot);
    await advancePublishBaseline(projectRoot, { expectedGeneration: 0, files: capture.files });

    const verdict = await readPublishAuthority(projectRoot);
    expect(verdict.state).toBe("unavailable");
    if (verdict.state === "unavailable") {
      expect(verdict.reason).toBe("attempt_reference_missing");
      expect(verdict.observedGeneration).toBe(1);
    }
  });
});

describe("publish authority — reference naming & namespace", () => {
  it("rejects attempt ids that do not match real producer naming before touching the filesystem", async () => {
    const { attemptId } = await runRealPublish();
    for (const bad of [
      "../baseline",
      "att_../../etc/passwd",
      `att_  ${"x".repeat(40)}`,
      "att_NOT_A_UUID",
      `${"a".repeat(80)}`,
      "att_"
    ]) {
      await tamperBaseline((draft) => {
        draft.attemptId = bad;
      });
      await expectUnavailable("attempt_reference_invalid");
      await tamperBaseline((draft) => {
        draft.attemptId = undefined;
      });
      await expectUnavailable("attempt_reference_missing");
    }
    await tamperBaseline((draft) => {
      draft.attemptId = attemptId;
    });
    expect((await readPublishAuthority(projectRoot)).state).toBe("proven");
  });

  it("rejects release ids that do not match real producer naming", async () => {
    await runRealPublish();
    for (const bad of ["../release", "rel_", "rel_20261203", "idx_../x", "REL_20261203_000000_000_00000000"]) {
      await tamperBaseline((draft) => {
        draft.releaseId = bad;
      });
      await expectUnavailable("release_reference_invalid");
    }
    await tamperBaseline((draft) => {
      draft.releaseId = "";
    });
    await expectUnavailable("release_reference_missing");
  });
});

describe("publish authority — hardened state-file IO", () => {
  it("refuses symlinked or non-regular attempt state without leaking paths", async () => {
    const { attemptId } = await runRealPublish();
    const attemptAbs = attemptPath(projectRoot, attemptId);

    // Symlink leaf → invalid (never followed).
    await rm(attemptAbs, { force: true });
    await symlink(path.resolve(projectRoot, PUBLISH_BASELINE_REL), attemptAbs);
    await expectUnavailable("state_file_invalid");

    // Directory at the attempt position → invalid.
    await rm(attemptAbs, { force: true });
    await mkdir(attemptAbs);
    await expectUnavailable("state_file_invalid");
  });

  it("fails closed on attempt I/O errors as a typed unavailable", async () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return; // root bypasses mode bits
    const { attemptId } = await runRealPublish();
    const attemptAbs = attemptPath(projectRoot, attemptId);
    await chmod(attemptAbs, 0o000);
    try {
      await expectUnavailable("state_io_error");
    } finally {
      await chmod(attemptAbs, 0o600).catch(() => undefined);
    }
  });

  it("refuses a symlinked baseline.json", async () => {
    await runRealPublish();
    const baselineAbs = path.resolve(projectRoot, PUBLISH_BASELINE_REL);
    const body = await readFile(baselineAbs, "utf8");
    await rm(baselineAbs, { force: true });
    const decoy = path.resolve(projectRoot, ".ktx-ui/publish-workbench/decoy-baseline.json");
    await writeFile(decoy, body, "utf8");
    await symlink(decoy, baselineAbs);
    await expectUnavailable("state_file_invalid");
  });

  it("refuses a corrupt release sidecar as a typed I/O-class failure", async () => {
    await runRealPublish();
    await writeRawState(SIDECAR_RELEASES_REL, "{ nope");
    await expectUnavailable("state_io_error");
  });

  it("binds the release id and the attempt id to exactly one sidecar record each", async () => {
    const { attemptId, releaseId } = await runRealPublish();
    const good = releaseRecord(releaseId, attemptId);

    // Two records claiming the same release id (host-forged shadow record).
    await writeSidecar([good, { ...good, activationStatus: "unconfirmed" }]);
    await expectUnavailable("release_ambiguous");

    // An old record claiming the SAME attempt id with a different release id.
    await writeSidecar([
      good,
      releaseRecord(nextReleaseId("rel"), attemptId, { id: "rel_20261203_000000_000_ffffffff" })
    ]);
    await expectUnavailable("release_attempt_ambiguous");

    await writeSidecar([good]);
    expect((await readPublishAuthority(projectRoot)).state).toBe("proven");
  });
});

describe("publish authority — serving generation (execution + shared index binding)", () => {
  it("refuses when the durable serving record is missing, corrupt, stale or stopped", async () => {
    const { releaseId } = await runRealPublish();
    const servingAbs = path.resolve(projectRoot, SERVING_GENERATION_REL);

    await rm(servingAbs, { force: true });
    await expectUnavailable("serving_view_missing");

    await writeRawState(SERVING_GENERATION_REL, "{ corrupt serving");
    await expectUnavailable("serving_view_unreadable");

    // Old generation still serving (baseline advanced, admission never aligned).
    await writeRawState(
      SERVING_GENERATION_REL,
      JSON.stringify(servingGenerationRecord("rel_20261202_235959_999_00000000"))
    );
    await expectUnavailable("serving_generation_mismatch");

    // Upstream index advanced without alignment (durable upstream ≠ serving).
    await writeServingGeneration(releaseId, { upstreamExecutionGenerationId: "gen-index-advanced" });
    await expectUnavailable("serving_generation_mismatch");

    // Admission held STOP (e.g. settlement kept the barrier up).
    await writeServingGeneration(releaseId, { admissionMode: "STOP_ADMISSION" });
    await expectUnavailable("serving_view_not_open");

    await writeServingGeneration(releaseId, { admissionMode: "DRAINING" });
    await expectUnavailable("serving_view_not_open");

    // Back to the producer shape → proven again.
    await writeServingGeneration(releaseId);
    expect((await readPublishAuthority(projectRoot)).state).toBe("proven");
  });

  it("refuses a symlinked serving-generation record", async () => {
    const { releaseId } = await runRealPublish();
    const servingAbs = path.resolve(projectRoot, SERVING_GENERATION_REL);
    const decoy = path.resolve(projectRoot, ".ktx-ui/field-exposure/decoy.json");
    await rm(servingAbs, { force: true });
    await writeFile(decoy, JSON.stringify(servingGenerationRecord(releaseId)), "utf8");
    await symlink(decoy, servingAbs);
    await expectUnavailable("state_file_invalid");
  });

  it("a manual-reindex generation without serving alignment is unavailable (strict fallback)", async () => {
    await runRealManualReindex();
    await rm(path.resolve(projectRoot, SERVING_GENERATION_REL), { force: true });
    await expectUnavailable("serving_view_missing");
  });
});

describe("publish authority — pending / pointer-first and attempt negatives", () => {
  it("refuses a baseline whose attempt never reached the committed terminal (pointer-first crash window)", async () => {
    const { attemptId } = await runRealPublish();
    const attempt = await readPublishAttempt(projectRoot, attemptId);
    expect(attempt?.status).toBe("committed");
    // Simulate the crash between advancePublishBaseline and the terminal
    // attempt write in commitPublishConsumptionEvidence.
    await writePublishAttempt(projectRoot, { ...attempt!, status: "prepared" });
    await expectUnavailable("attempt_not_terminal");

    // A "committed" claim without its durable finishedAt is equally refused.
    const raw = JSON.parse(await readFile(attemptPath(projectRoot, attemptId), "utf8")) as Record<
      string,
      unknown
    >;
    delete raw.finishedAt;
    await writeFile(attemptPath(projectRoot, attemptId), `${JSON.stringify(raw, null, 2)}\n`, "utf8");
    await expectUnavailable("attempt_not_terminal");
  });

  it("refuses uncertain/failed attempts, missing and unreadable attempt records", async () => {
    const { attemptId } = await runRealPublish();
    const attempt = (await readPublishAttempt(projectRoot, attemptId))!;

    for (const status of ["uncertain", "failed"] as const) {
      await writePublishAttempt(projectRoot, { ...attempt, status });
      await expectUnavailable("attempt_not_terminal");
      await writePublishAttempt(projectRoot, { ...attempt, status: "committed" });
    }

    await rm(attemptPath(projectRoot, attemptId), { force: true });
    await expectUnavailable("attempt_missing");

    await writeFile(attemptPath(projectRoot, attemptId), "not json", "utf8");
    await expectUnavailable("attempt_unreadable");
  });

  it("refuses generation, release and covered-input tampering of the attempt (host outside writes)", async () => {
    const { attemptId } = await runRealPublish();
    const attempt = (await readPublishAttempt(projectRoot, attemptId))!;

    const tamper = async (
      patch: (draft: Record<string, unknown>) => void,
      expected: PublishAuthorityUnavailableReason
    ): Promise<void> => {
      const draft = JSON.parse(
        await readFile(attemptPath(projectRoot, attemptId), "utf8")
      ) as Record<string, unknown>;
      patch(draft);
      await writeFile(attemptPath(projectRoot, attemptId), `${JSON.stringify(draft, null, 2)}\n`, "utf8");
      await expectUnavailable(expected);
      await writePublishAttempt(projectRoot, { ...attempt });
      expect((await readPublishAuthority(projectRoot)).state).toBe("proven");
    };

    await tamper((draft) => {
      draft.expectedBaselineGeneration = 9;
    }, "attempt_generation_mismatch");

    await tamper((draft) => {
      draft.releaseId = nextReleaseId("rel");
    }, "attempt_release_mismatch");

    await tamper((draft) => {
      const files = { ...(draft.consumedFiles as Record<string, string | null>) };
      delete files[WIKI_REL];
      draft.consumedFiles = files;
    }, "covered_input_mismatch");

    await tamper((draft) => {
      draft.consumedDigest = sha256("not the covered input");
    }, "manifest_digest_mismatch");

    await tamper((draft) => {
      draft.consumedFiles = "semantic-layer hacked by host";
    }, "attempt_unreadable");

    // Host edits ONLY the baseline's covered map (adds a path the attempt
    // never consumed): the chain no longer agrees with itself.
    await tamperBaseline((draft) => {
      (draft.files as Record<string, string | null>)["semantic-layer/customer-db/injected.yaml"] =
        sha256("host injected");
    });
    await expectUnavailable("covered_input_mismatch");
  });
});

describe("publish authority — wrong roots / copied state", () => {
  it("refuses state copied to another project root (exact instance identity)", async () => {
    await runRealPublish();
    const otherRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-pub-authority-copy-"));
    try {
      await cp(projectRoot, otherRoot, { recursive: true });
      const verdict = await readPublishAuthority(otherRoot);
      expect(verdict.state).toBe("unavailable");
      if (verdict.state === "unavailable") expect(verdict.reason).toBe("identity_mismatch");
      // ...while the ORIGINAL root still proves (the copy changed nothing there).
      expect((await readPublishAuthority(projectRoot)).state).toBe("proven");
    } finally {
      await rm(otherRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it("refuses when the content root binding moved (exact content-root identity)", async () => {
    await runRealPublish();
    process.env.LUCY_CONTENT_ROOT = "config";
    await expectUnavailable("identity_mismatch");
  });
});

describe("publish authority — release & activation negatives", () => {
  it("refuses every non-activated, recovering, legacy or mismatched release state", async () => {
    const { attemptId, releaseId } = await runRealPublish();
    const good = releaseRecord(releaseId, attemptId);

    const cases: Array<[Partial<SemanticAssetReleaseRecord> | "drop", PublishAuthorityUnavailableReason]> = [
      ["drop", "release_missing"],
      [{ status: "reindex_failed" }, "release_unpublished"],
      [{ reindex: { ok: false, exitCode: 1 } }, "release_unpublished"],
      [{ status: "promoting" }, "release_unpublished"],
      [{ terminalAuditPending: true }, "release_unpublished"],
      [{ attemptId: `att_${randomUUID()}` }, "release_attempt_mismatch"],
      [{ recoveryRequired: true }, "recovery_open"],
      [{ recoveryRequired: undefined }, "recovery_open"], // legacy record: unknown, never confirmed
      [{ activationStatus: "unconfirmed" }, "activation_unconfirmed"],
      [{ activationStatus: undefined }, "activation_unconfirmed"],
      [{ semanticExecutionStatus: "failed" }, "execution_view_unconfirmed"],
      [{ semanticExecutionStatus: "unconfirmed" }, "execution_view_unconfirmed"],
      // 持久提交但尚未激活：semantic-touching release without settlement proof.
      [{ semanticExecutionStatus: undefined }, "execution_view_unconfirmed"]
    ];

    for (const [patch, expected] of cases) {
      if (patch === "drop") {
        await writeSidecar([]);
      } else {
        await writeSidecar([{ ...good, ...patch }]);
      }
      await expectUnavailable(expected);
      await writeSidecar([good]);
      expect((await readPublishAuthority(projectRoot)).state).toBe("proven");
    }
  });

  it("refuses while the semantic execution gate is armed or its store is unreadable", async () => {
    await runRealPublish();
    const gateAbs = path.resolve(projectRoot, ".ktx-ui/semantic-execution-stale.json");
    await writeRawState(
      ".ktx-ui/semantic-execution-stale.json",
      JSON.stringify({
        version: 1,
        sources: { "customer-db/orders": { releaseId: "rel_20261202_000000_000_00000000", armedAt: "2026-12-02T00:00:00.000Z" } }
      })
    );
    await expectUnavailable("execution_gate_armed");

    await writeRawState(".ktx-ui/semantic-execution-stale.json", JSON.stringify({
      version: 1,
      sources: { "customer-db/orders": { releaseId: "rel_20261202_000000_000_00000000", armedAt: "2026-12-02T00:00:00.000Z" } }
    }));
    await expectUnavailable("execution_gate_armed");

    await writeRawState(".ktx-ui/semantic-execution-stale.json", JSON.stringify({
      version: 1,
      sources: { "customer-db/orders": { releaseId: "rel_20261202_000000_000_00000000", armedAt: "2026-12-02T00:00:00.000Z", waitingDigest: "sha256:x", waitingGeneration: "gen-x" } }
    }));
    await expectUnavailable("execution_gate_armed");

    await writeRawState(".ktx-ui/semantic-execution-stale.json", JSON.stringify({
      version: 1,
      sources: { "customer-db/orders": { releaseId: "rel_20261202_000000_000_00000000", armedAt: "2026-12-02T00:00:00.000Z", waitingDigest: 42 } }
    }));
    await expectUnavailable("execution_gate_unreadable");

    await writeRawState(".ktx-ui/semantic-execution-stale.json", "not json");
    await expectUnavailable("execution_gate_unreadable");

    await rm(gateAbs, { force: true });
    expect((await readPublishAuthority(projectRoot)).state).toBe("proven");
  });
});

describe("publish authority — covered blob durability", () => {
  it("detects tampered, missing or unreadable covered bytes at consumption time", async () => {
    const { capture } = await runRealPublish();
    const proof = proven(await readPublishAuthority(projectRoot));
    const digest = capture.files[OVERLAY_REL];
    expect(typeof digest).toBe("string");
    const blobAbs = path.resolve(projectRoot, PUBLISH_BLOBS_DIR_REL, digest as string);

    await writeFile(blobAbs, Buffer.from("host rewrote the blob bytes"));
    expect(await readVerifiedCoveredBytes(projectRoot, proof, OVERLAY_REL)).toEqual({
      state: "unavailable",
      reason: "covered_blob_bytes_mismatch"
    });

    await rm(blobAbs, { force: true });
    expect(await readVerifiedCoveredBytes(projectRoot, proof, OVERLAY_REL)).toEqual({
      state: "unavailable",
      reason: "covered_blob_missing"
    });

    // A directory at the blob position makes the read throw — typed fallback.
    await mkdir(blobAbs);
    expect(await readVerifiedCoveredBytes(projectRoot, proof, OVERLAY_REL)).toEqual({
      state: "unavailable",
      reason: "covered_blob_unreadable"
    });
  });
});

describe("publish authority — reuse enablement", () => {
  it("never enables cross-request reuse without a verified managed fence", async () => {
    await runRealPublish();

    const noVerifier = await assessPublishReuse(projectRoot);
    expect(noVerifier.verdict.state).toBe("proven");
    expect(noVerifier.reuse).toEqual({ enabled: false, reason: "content_fence_not_verified" });

    for (const answer of ["not_managed", "unknown"] as const) {
      const assessed = await assessPublishReuse(projectRoot, {
        verifyManagedContentFence: async () => answer
      });
      expect(assessed.reuse).toEqual({ enabled: false, reason: "content_fence_unmanaged" });
    }

    const managed = await assessPublishReuse(projectRoot, {
      verifyManagedContentFence: async ({ proof }) => {
        expect(proof.generation).toBe(1);
        expect(proof.servingGenerationId).toMatch(/^gen-rel_/);
        return "managed";
      }
    });
    expect(managed.verdict.state).toBe("proven");
    expect(managed.reuse).toEqual({ enabled: true });
  });

  it("a throwing fence verifier degrades to typed disabled, never a throw", async () => {
    await runRealPublish();
    const assessed = await assessPublishReuse(projectRoot, {
      verifyManagedContentFence: async () => {
        throw new Error("fence store unreachable");
      }
    });
    expect(assessed.verdict.state).toBe("proven");
    expect(assessed.reuse).toEqual({ enabled: false, reason: "content_fence_verifier_error" });
  });

  it("keeps reuse disabled when the authority itself is unavailable, even with a managed fence", async () => {
    // Nothing published at all; the fence answer must not manufacture proof.
    const assessed = await assessPublishReuse(projectRoot, {
      verifyManagedContentFence: async () => "managed"
    });
    expect(assessed.reuse).toEqual({ enabled: false, reason: "authority_unavailable" });
    expect(assessed.verdict).toEqual({ state: "unavailable", reason: "baseline_missing" });
  });

  it("pins enablement to the exact verdict read inside the assessment", async () => {
    await runRealPublish();
    const first = await assessPublishReuse(projectRoot, {
      verifyManagedContentFence: async () => "managed"
    });
    expect(first.reuse).toEqual({ enabled: true });
    const firstProof = proven(first.verdict);

    // A real second publish moves the generation: the previously enabled
    // expectation is now PROVEN changed, and a fresh assessment re-enables
    // only against the new proof.
    await writeContent(WIKI_REL, `${WIKI}\nsecond generation.\n`);
    await runRealPublish();
    const second = await assessPublishReuse(projectRoot, {
      verifyManagedContentFence: async () => "managed"
    });
    const secondProof = proven(second.verdict);
    expect(secondProof.generation).toBe(2);
    expect(second.reuse).toEqual({ enabled: true });
    expect(comparePublishAuthority(secondProof, expectationFromProof(firstProof))).toBe("changed");
    expect(comparePublishAuthority(secondProof, expectationFromProof(secondProof))).toBe("match");
  });
});

describe("REQ-0363 committed execution view", () => {
  it.each([".", "config"])("isolates draft changes at %s and rejects a changed execution tree",async (contentRoot)=>{
    const {prepareExecutionView,verifyExecutionView}=await import("../semantic-execution-root.js");
    const {readCommittedExecutionInput}=await import("../publish-authority.js");
    const version=process.env.LUCY_BUNDLED_KTX_VERSION;
    process.env.LUCY_BUNDLED_KTX_VERSION="0.16.0";
    try {
      process.env.LUCY_CONTENT_ROOT=contentRoot;
      await writeContent("ktx.yaml","connections: {}");
      if (contentRoot!==".") {
        await writeContent("config/"+MANIFEST_REL,MANIFEST);
        await writeContent("config/"+OVERLAY_REL,OVERLAY);
      }
      await runRealPublish({releasePatch:{semanticExecutionStatus:"failed"}});
      const input=await readCommittedExecutionInput(projectRoot);
      if (input.state!=="committed") throw new Error(input.reason);
      await writeContent(path.join(contentRoot,OVERLAY_REL),OVERLAY.replace("total","draft"));
      const one=await prepareExecutionView(projectRoot,"first");
      const two=await prepareExecutionView(projectRoot,"second");
      expect(one).not.toEqual(two);
      for(const root of [one,two]) expect(await readFile(path.join(root,OVERLAY_REL),"utf8")).toBe(OVERLAY);
      await expect(verifyExecutionView(projectRoot,input,"first")).rejects.toThrow("generation_mismatch");
      await verifyExecutionView(projectRoot,input,"second");
      await symlink(path.join(projectRoot,OVERLAY_REL),path.join(two,"semantic-layer/extra.yaml"));
      await expect(verifyExecutionView(projectRoot,input)).rejects.toThrow("input_invalid");
      await rm(path.join(projectRoot,PUBLISH_BLOBS_DIR_REL,sha256(OVERLAY)));
      await expect(prepareExecutionView(projectRoot,"third")).rejects.toThrow();
      const {startExecutionView,readView,readTree}=await import("../semantic-execution-root.js");
      const recovery=await startExecutionView(projectRoot,"restart");
      expect((await readView(projectRoot)).generation).toBe(-1);
      expect((await readTree(recovery)).size).toBe(0);
      await expect(verifyExecutionView(projectRoot,input)).rejects.toThrow("generation_mismatch");
      expect(await readFile(path.join(projectRoot,contentRoot,OVERLAY_REL),"utf8")).toContain("draft");
    } finally {
      if (version===undefined) delete process.env.LUCY_BUNDLED_KTX_VERSION;
      else process.env.LUCY_BUNDLED_KTX_VERSION=version;
    }
  });
});

it("REQ-0363 rejects a dependency gate or a replacement daemon before response delivery", async () => {
  const { execFileSync } = await import("node:child_process");
  const { prepareExecutionView, readView, atomicState, digest } = await import("../semantic-execution-root.js");
  const { currentExecutionGuard, pinExecution, withExecutionPins } = await import("../proxy/execution-pin.js");
  const { readCommittedExecutionInput } = await import("../publish-authority.js");
  const revision = randomUUID();
  const key = "customer-db/orders";
  const dependency = "customer-db/related";
  const executionSource = { connectionId: "customer-db", sourceName: "orders" };
  await writeContent("ktx.yaml", "connections: {}");
  const { releaseId } = await runRealPublish({
    releasePatch: {
      semanticExecutionStatus: "failed",
      semanticExecution: { revision, changedSources: [key], describedSources: [], describedTotal: 0 }
    }
  });
  const saved = { mode: process.env.LUCY_EXECUTION_VIEWS, version: process.env.LUCY_BUNDLED_KTX_VERSION };
  try {
    process.env.LUCY_EXECUTION_VIEWS = "1";
    process.env.LUCY_BUNDLED_KTX_VERSION = "0.16.0";
    await prepareExecutionView(projectRoot, "boot");
    const view = await readView(projectRoot);
    const input = await readCommittedExecutionInput(projectRoot);
    if (input.state !== "committed") throw new Error(input.reason);
    const body = {
      version: 1, revision, sequence: 1, releaseId, view, phase: "settled",
      generation: input.generation, manifest: input.attempt.consumedDigest, targets: [key], retired: [],
      results: {
        [key]: { status: "confirmed", definition: digest(OVERLAY), dependencies: [key, dependency] },
        [dependency]: { status: "confirmed", definition: digest(MANIFEST), dependencies: [dependency] },
        "customer-db/other": { status: "failed" }
      }
    };
    await atomicState(projectRoot, "execution-settlement.json", { body, checksum: digest(JSON.stringify(body)) });
    const proof = proven(await readPublishAuthority(projectRoot, { executionSource }));
    expect((await readPublishAuthority(projectRoot)).state).toBe("unavailable");
    await withExecutionPins(async () => {
      pinExecution(projectRoot, executionSource.connectionId, executionSource.sourceName, proof);
      const guard = currentExecutionGuard();
      expect(await guard?.()).toBe(true);
      const gate = ".ktx-ui/semantic-execution-stale.json";
      await writeRawState(gate, JSON.stringify({ version: 1, sources: {
        [dependency]: { releaseId, armedAt: new Date().toISOString() }
      }}));
      expect(await guard?.()).toBe(false);
      await writeRawState(gate, JSON.stringify({ version: 1, sources: {} }));
      expect(await guard?.()).toBe(true);
      execFileSync(process.execPath, ["-e", [
        'const fs = require("node:fs");',
        'const file = ".ktx-ui/execution-view.json";',
        'const view = JSON.parse(fs.readFileSync(file));',
        'view.boot = require("node:crypto").randomUUID();',
        'fs.writeFileSync(file, JSON.stringify(view));'
      ].join("\n")], { cwd: projectRoot });
      expect(await guard?.()).toBe(false);
    });
    await atomicState(projectRoot, "execution-view.json", view);
    await atomicState(projectRoot, "execution-settlement.json", { body, checksum: "invalid" });
    expect((await readPublishAuthority(projectRoot, { executionSource })).state).toBe("unavailable");
  } finally {
    if (saved.mode === undefined) delete process.env.LUCY_EXECUTION_VIEWS;
    else process.env.LUCY_EXECUTION_VIEWS = saved.mode;
    if (saved.version === undefined) delete process.env.LUCY_BUNDLED_KTX_VERSION;
    else process.env.LUCY_BUNDLED_KTX_VERSION = saved.version;
  }
});
