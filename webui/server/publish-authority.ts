import { managedExecution } from "./semantic-execution-root.js";
/**
 * REQ-0172 B-2 / REQ-0173 T01 — publish authority proof (read/compare provider).
 *
 * Contracts:
 *   - REQ-0172 §「快路径权威代次（B-2）」(`docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md`)
 *   - REQ-0173 §「MCP 目录权威来源」「发布证明的就绪条件」(`docs/specs/lucy-20261202-runtime-work-deduplication-spec.md`)
 *
 * WHY BARE `baseline.json` IS NEVER PROOF
 * ---------------------------------------
 * Inspected facts that make the workbench baseline unusable as an authority
 * token on its own:
 *
 *   1. POINTER-FIRST COMMIT. `commitPublishConsumptionEvidence`
 *      (`semantic-assets.ts`) advances `baseline.json` BEFORE writing the
 *      `committed` attempt. A crash in between leaves a baseline whose
 *      generation/attemptId point at an attempt that never reached a durable
 *      terminal state.
 *   2. HOST-EDITABLE STATE. `.ktx-ui/**` sits inside the project root, which
 *      in the Docker/demo deployment is a host-visible volume. Every durable
 *      read here is therefore hardened: attempt/release ids are validated
 *      against the real producer naming BEFORE they are allowed near a path,
 *      the resolved path must stay inside its expected private directory, and
 *      lstat rejects symlinked or non-regular state files. Any I/O failure,
 *      invalid state, or unexpected throw degrades to a typed `unavailable`
 *      verdict — never a leaked path, never a thrown fs error.
 *   3. ACTIVATION GAP. The startup reconciliation
 *      (`reconcilePublishWorkbenchAttempts`) advances the baseline on
 *      `published + reindex.ok` alone. A durably-committed-but-never-activated
 *      publish must not enable a fast hit (REQ-0173 SC-01), so activation is
 *      verified here independently of the publish flow's own write order.
 *
 * EVIDENCE CHAIN (what is verified, in order)
 * -------------------------------------------
 *   baseline.json → strict parse, exact project/content-root identity
 *   (re-hashed from the CURRENT root resolution, never a cache)
 *   → attempt id validated against producer naming
 *   (`att_<uuid>` publish; `att_manual_<uuid>` manual reindex, both written
 *   under the private attempts dir via `attemptPath` only)
 *   → attempt is durably `committed` with finishedAt, advanced from exactly
 *   generation-1, same attempt/release ids
 *   → the attempt's covered input map is EXACTLY the baseline's map
 *   (including `null` proven-absent markers) and hashes to the recorded
 *   manifest digest
 *   → release sidecar read as a whole: exactly ONE record with the release
 *   id (duplicates are host tampering), and any record claiming the same
 *   attempt id must be that same single record ("bind current activation
 *   identity vs old same-attempt records")
 *   → release evidence by producer family:
 *       `rel_<ts>_<hex8>` (publish): status published, reindex.ok,
 *       terminalAuditPending !== true (the terminal audit lands inside the
 *       same critical section with idempotency key
 *       `releaseId:attemptId:terminal`; the audit store exposes no read API —
 *       recorded gap below), attemptId triple-bound,
 *       recoveryRequired === false (legacy `unknown` never counts),
 *       activationStatus === "confirmed".
 *       `idx_<ts>_<hex8>` (manual reindex): the producer writes no
 *       activationStatus/recovery/attemptId fields; the attempt record's
 *       OWN releaseId cross-binds it, and the durable serving generation
 *       below carries the activation evidence for both families.
 *   → serving generation (`<projectRoot>/.ktx-ui/field-exposure/serving-generation.json`,
 *     the REQ-030-012/SC-26 Strat-B admission record): durable file exists,
 *     `generationId === gen-<releaseId>`, `upstreamExecutionGenerationId ===
 *     generationId`, `admissionMode === "OPEN"`. Both baseline-advancing
 *     flows align this generation BEFORE the baseline CAS, so a proven
 *     baseline always has a co-terminal serving marker; a reconcile-advanced
 *     baseline whose original run died before alignment has none and is
 *     honestly unavailable.
 *   → REQ-0148 execution read view: a release that touched `semantic-layer/`
 *     must show `semanticExecutionStatus === "confirmed"` (the internal
 *     readback on the direct upstream channel); no SEMANTIC_EXECUTION_STALE
 *     gate may be armed (the stale store is read fresh, never through the
 *     hot-path module cache).
 *   → the baseline did not change while the chain was being read.
 *
 * THE IMMUTABLE-ROOT QUESTION (REQ-0148 / KTX activation check)
 * -------------------------------------------------------------
 * The concrete durable contract that can bind execution and directory today
 * is the serving-generation record above: activation is persisted as
 * `gen-<releaseId>` with admission forced closed (`STOP_ADMISSION`) whenever
 * upstream ≠ serving, and both producers persist it before the baseline CAS.
 * It binds the EXECUTION ADMISSION GENERATION to the release identity;
 * combined with this module's release→attempt→covered-bytes chain, the
 * directory proof and the execution generation point at the same release.
 * What it does NOT prove — recorded as the exact remaining gap:
 *   - it binds release identity, not content bytes (content bytes are bound
 *     only on the publish side by the manifest digest);
 *   - the AUTHOR content root stays host-mutable — no durable artifact makes
 *     it immutable, so cross-request reuse additionally requires the fence
 *     verifier seam below and stays disabled by default;
 *   - `pinServingGeneration` / `loadServingGeneration`'s module cache are
 *     in-process guards and are never consumed here; only the durable file
 *     counts.
 * No readiness is fabricated: when any of this is absent or ambiguous, the
 * verdict is `unavailable` and the caller keeps the strict legal path.
 *
 * INSPECTED BOUNDARIES (B-2's other legs — NOT implemented here)
 * -------------------------------------------------------------
 *   - Connection capability: still resolved by LIVE probing
 *     (`resolveServerCatalogCapability` → `row-policy-capability.ts`); there
 *     is no durable per-connection capability snapshot version/digest yet ⇒
 *     that B-2 leg is unprovable today. Real producer/interface gaps recorded
 *     here explicitly: (a) no durable capability snapshot store exists;
 *     (b) the semantic audit store exposes no read API for the terminal
 *     idempotency key, so closure is taken from the producer's own
 *     `terminalAuditPending === false` marker;
 *     (c) WAL `policyRev`/`catalogRev` confirmed revisions live in the
 *     access-store authority metadata (`wal-revision-commit.ts`) — binding
 *     them to this proof is the consumer's job; the proof key
 *     ({generation, attemptId, releaseId, manifestDigest}) is carrier-agnostic.
 *
 * This module is read-only: it takes no lock, writes nothing, and never
 * mutates roles, preview-proof lifecycles, query guards, or semantic
 * identity state. Legacy normal/strict paths stay fully usable — an
 * `unavailable` verdict always routes to the existing strict revalidation.
 */

import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import {
  attemptPath,
  PUBLISH_ATTEMPTS_DIR_REL,
  PUBLISH_BASELINE_REL,
  parseBaseline,
  readPublishBlob,
  sha256,
  type PublishAttempt,
  type PublishBaseline
} from "./publish-workbench-state.js";
import { isExposureLedgerRelPath } from "./content-mirror.js";
import { resolveContentPaths, type ContentPaths } from "./paths.js";
import {
  readAllSemanticAssetReleaseRecords,
  type SemanticAssetReleaseRecord
} from "./semantic-assets.js";
import { parseStaleStoreText } from "./semantic-execution-stale-store.js";

/**
 * Fresh-read of the REQ-0148 stale-gate store — never via
 * `semantic-execution-settle`'s in-process cache (a hot-path local guard).
 */
const SEMANTIC_EXECUTION_STALE_FILE_REL = ".ktx-ui/semantic-execution-stale.json";

/**
 * Durable Strat-B admission record — mirrors `FIELD_EXPOSURE_UI_DIR` /
 * `SERVING_GENERATION_FILENAME` in `proxy/field-exposure.ts` (kept local: the
 * proxy module's cached readers are runtime guards, not evidence readers).
 */
const SERVING_GENERATION_FILE_REL = ".ktx-ui/field-exposure/serving-generation.json";

/** Real producer naming: `openPromotingContentRelease` and the manual reindex route. */
const ATTEMPT_ID_RE = /^att_(?:manual_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Real producer naming: `newReleaseId` (publish) and `newManualReindexId` (manual reindex). */
const RELEASE_ID_RE = /^(?:rel|idx)_[0-9]{8}_[0-9]{6}_[0-9]{3}_[0-9a-f]{8}$/;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export type PublishAuthorityUnavailableReason =
  | "baseline_missing"
  | "baseline_unreadable"
  | "identity_mismatch"
  | "attempt_reference_missing"
  | "attempt_reference_invalid"
  | "release_reference_missing"
  | "release_reference_invalid"
  | "attempt_missing"
  | "attempt_unreadable"
  | "attempt_not_terminal"
  | "attempt_generation_mismatch"
  | "attempt_release_mismatch"
  | "covered_input_mismatch"
  | "manifest_digest_mismatch"
  | "release_missing"
  | "release_ambiguous"
  | "release_attempt_ambiguous"
  | "release_unpublished"
  | "release_attempt_mismatch"
  | "recovery_open"
  | "activation_unconfirmed"
  | "serving_view_missing"
  | "serving_view_unreadable"
  | "serving_generation_mismatch"
  | "serving_view_not_open"
  | "execution_view_unconfirmed"
  | "execution_gate_armed"
  | "execution_gate_unreadable"
  | "baseline_changed_during_read"
  | "state_file_invalid"
  | "state_io_error";

/** The verified authority record. This is the whole proof, nothing more. */
export interface PublishAuthorityProof {
  state: "proven";
  /** Optional single-source execution proof. Never admissible for a whole-catalog shared hit. */
  executionRevision?: string;
  executionScope?: string;
  /** Current baseline generation (CAS key of the evidence chain). */
  generation: number;
  /** Hashed project-root identity (never a raw path). */
  instanceId: string;
  /** Hashed content-root identity (never a raw path). */
  contentRootId: string;
  /** The durable committed attempt that produced this generation. */
  attemptId: string;
  /** The published release that activated this generation. */
  releaseId: string;
  /**
   * sha256 of the canonical covered-input map — the manifest digest the
   * committed attempt recorded.
   */
  manifestDigest: string;
  /** Durable admission generation `gen-<releaseId>` the data plane serves OPEN. */
  servingGenerationId: string;
  /**
   * The complete covered input: logical path -> digest of the proven bytes,
   * `null` = proven absent. Exactly matches the committed attempt.
   */
  coveredFiles: Readonly<Record<string, string | null>>;
  /** When the baseline recorded this generation. */
  confirmedAt: string;
}

export interface PublishAuthorityUnavailable {
  state: "unavailable";
  reason: PublishAuthorityUnavailableReason;
  /** Best-effort generation observed while reading; never a proof token. */
  observedGeneration?: number;
}

export type PublishAuthorityVerdict = PublishAuthorityProof | PublishAuthorityUnavailable;

export interface PublishAuthorityReadOptions {
  /** REQ-0183: keep an unrelated source's stale gate from closing a healthy row query. */
  executionSource?: { connectionId: string; sourceName: string };
  /**
   * Exact content-root resolution to verify identities against. Defaults to a
   * FRESH `resolveContentPaths(projectRoot)` (the cached loader is never
   * used). Fence-owning callers pass their own resolved paths so the proof is
   * bound to the exact root they manage.
   */
  contentPaths?: ContentPaths;
}

// ─── hardened state-file IO (fail closed, no path leakage) ──────────────────

type OwnedStateFileRead =
  | { state: "ok"; raw: string }
  | { state: "missing" }
  /** Symlinked or non-regular entry at the expected location. */
  | { state: "invalid" }
  | { state: "io_error" };

/**
 * Read a Lucy-private state file. Anything that is not a regular, directly
 * owned file — symlinks, directories, sockets — is refused; I/O failures are
 * typed, never thrown. Error payloads never carry paths.
 */
async function readOwnedStateFile(absolutePath: string): Promise<OwnedStateFileRead> {
  let info;
  try {
    info = await lstat(absolutePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { state: "missing" };
    return { state: "io_error" };
  }
  if (info.isSymbolicLink() || !info.isFile()) return { state: "invalid" };
  try {
    return { state: "ok", raw: await readFile(absolutePath, "utf8") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { state: "missing" };
    return { state: "io_error" };
  }
}

/**
 * Resolve the attempt state path. The id must match the REAL producer naming
 * before it is allowed near the filesystem, and the resolved path must stay
 * inside the private attempts directory — `baseline.json` is host-editable,
 * so its references are attacker-controlled by default.
 */
function resolveAttemptStatePath(projectRoot: string, attemptId: string): string | null {
  if (!ATTEMPT_ID_RE.test(attemptId)) return null;
  const resolved = attemptPath(projectRoot, attemptId);
  const attemptsDir = path.resolve(projectRoot, PUBLISH_ATTEMPTS_DIR_REL);
  if (path.dirname(resolved) !== attemptsDir) return null;
  return resolved;
}

// ─── small strict helpers (fail-closed: anything odd => unavailable) ───────

function hashedIdentity(value: string): string {
  return sha256(path.resolve(value));
}

/**
 * Canonical digest of a covered-input map. Must mirror
 * `capturePublishConsumption` in `publish-workbench-state.ts` exactly
 * (sorted `[logicalPath, digest|null]` pairs, JSON-encoded); the positive
 * unit fixture exercises the real commit path and anchors this equality.
 */
function canonicalCoveredInputDigest(files: Record<string, string | null>): string {
  const canonical = JSON.stringify(
    Object.entries(files)
      .map(([key, value]) => [key, value])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  );
  return sha256(canonical);
}

function sameCoveredInput(
  a: Record<string, string | null>,
  b: Record<string, string | null>
): boolean {
  const aKeys = Object.keys(a).sort((x, y) => x.localeCompare(y));
  const bKeys = Object.keys(b).sort((x, y) => x.localeCompare(y));
  if (aKeys.length !== bKeys.length) return false;
  for (let index = 0; index < aKeys.length; index += 1) {
    if (aKeys[index] !== bKeys[index]) return false;
  }
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

function strictParseCoveredFiles(raw: unknown): Record<string, string | null> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const files: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === null) {
      files[key] = null;
      continue;
    }
    if (typeof value !== "string" || !SHA256_HEX_RE.test(value)) return null;
    files[key] = value;
  }
  return files;
}

/**
 * Strict attempt validation — deliberately NOT the lenient
 * `readPublishAttempt` reader (which only checks the format version for the
 * workbench UI). An authority decision requires every binding field.
 */
function strictParseAttempt(raw: string): PublishAttempt | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.version !== 1) return null;
  if (typeof record.attemptId !== "string" || !ATTEMPT_ID_RE.test(record.attemptId)) return null;
  if (
    record.status !== "prepared" &&
    record.status !== "committed" &&
    record.status !== "failed" &&
    record.status !== "uncertain"
  ) {
    return null;
  }
  if (
    typeof record.expectedBaselineGeneration !== "number" ||
    !Number.isSafeInteger(record.expectedBaselineGeneration) ||
    record.expectedBaselineGeneration < 0
  ) {
    return null;
  }
  if (typeof record.consumedDigest !== "string" || !SHA256_HEX_RE.test(record.consumedDigest)) {
    return null;
  }
  const consumedFiles = strictParseCoveredFiles(record.consumedFiles);
  if (consumedFiles === null) return null;
  if (record.releaseId !== undefined && !RELEASE_ID_RE.test(String(record.releaseId))) return null;
  return {
    version: 1,
    attemptId: record.attemptId,
    startedAt: typeof record.startedAt === "string" ? record.startedAt : "",
    ...(typeof record.finishedAt === "string" ? { finishedAt: record.finishedAt } : {}),
    status: record.status,
    expectedBaselineGeneration: record.expectedBaselineGeneration,
    consumedDigest: record.consumedDigest,
    consumedFiles,
    ...(typeof record.releaseId === "string" ? { releaseId: record.releaseId } : {})
  };
}

function releaseTouchedSemanticLayer(record: SemanticAssetReleaseRecord): boolean {
  return (record.files ?? []).some(
    (file) => typeof file.targetPath === "string"
      && file.targetPath.startsWith("semantic-layer/")
      // REQ-0183 D-G8 / P1-26 — exposure ledgers are WebUI-serving state, not
      // semantic content: they carry no execution-settlement obligation.
      && !isExposureLedgerRelPath(file.targetPath)
  );
}

/** Manual reindex records (`idx_…`) carry no L25-11 §7.1 activation fields. */
function isManualReindexReleaseId(releaseId: string): boolean {
  return releaseId.startsWith("idx_");
}

// ─── the authority read ─────────────────────────────────────────────────────

function unavailable(
  reason: PublishAuthorityUnavailableReason,
  observedGeneration?: number
): PublishAuthorityUnavailable {
  return {
    state: "unavailable",
    reason,
    ...(observedGeneration !== undefined ? { observedGeneration } : {})
  };
}

/**
 * Read and independently verify the current publish authority.
 *
 * This never manufactures proof: no env flag, mtime, watcher, TTL,
 * `sourceMapVersion`, permission revision, in-process cache, or fence-local
 * boolean participates in the verdict. The answer is strictly derived from
 * the durable evidence chain re-read on every call, and every failure —
 * including I/O errors and invalid state — degrades to a typed `unavailable`
 * so the strict legal fallback always holds.
 */
export async function readPublishAuthority(
  projectRoot: string,
  options?: PublishAuthorityReadOptions
): Promise<PublishAuthorityVerdict> {
  try {
    return await readPublishAuthorityChain(projectRoot, options);
  } catch {
    // Last-resort fail-closed: an unexpected error is never proof.
    return unavailable("state_io_error");
  }
}

/** Steps 1–7 alone identify the committed input for recovery. This is never a query proof. */
export async function readCommittedExecutionInput(projectRoot: string, options?: PublishAuthorityReadOptions) {
  // 1. Fresh raw baseline read; the SAME raw string is re-verified at the end.
  const baselineRead = await readOwnedStateFile(path.resolve(projectRoot, PUBLISH_BASELINE_REL));
  if (baselineRead.state === "missing") return unavailable("baseline_missing");
  if (baselineRead.state === "invalid") return unavailable("state_file_invalid");
  if (baselineRead.state === "io_error") return unavailable("state_io_error");
  const baseline: PublishBaseline | null = parseBaseline(baselineRead.raw);
  if (!baseline) return unavailable("baseline_unreadable");
  if (!Number.isSafeInteger(baseline.generation) || baseline.generation < 1) {
    return unavailable("baseline_unreadable");
  }
  const generation = baseline.generation;

  // 2. Exact project/content-root identity, resolved NOW (never a cache).
  let paths: ContentPaths;
  try {
    paths = options?.contentPaths ?? (await resolveContentPaths(projectRoot));
  } catch {
    return unavailable("state_io_error", generation);
  }
  if (
    baseline.instanceId !== hashedIdentity(projectRoot) ||
    baseline.contentRootId !== hashedIdentity(paths.configDir)
  ) {
    return unavailable("identity_mismatch", generation);
  }

  // 3. References must exist AND match the real producer naming before any
  // path is derived from them (baseline.json is host-editable input).
  if (typeof baseline.attemptId !== "string" || baseline.attemptId.length === 0) {
    return unavailable("attempt_reference_missing", generation);
  }
  if (typeof baseline.releaseId !== "string" || baseline.releaseId.length === 0) {
    return unavailable("release_reference_missing", generation);
  }
  if (!ATTEMPT_ID_RE.test(baseline.attemptId)) {
    return unavailable("attempt_reference_invalid", generation);
  }
  if (!RELEASE_ID_RE.test(baseline.releaseId)) {
    return unavailable("release_reference_invalid", generation);
  }

  // 4. Exact durable COMMITTED attempt from the private attempts dir only.
  const attemptAbs = resolveAttemptStatePath(projectRoot, baseline.attemptId);
  if (attemptAbs === null) return unavailable("attempt_reference_invalid", generation);
  const attemptRead = await readOwnedStateFile(attemptAbs);
  if (attemptRead.state === "missing") return unavailable("attempt_missing", generation);
  if (attemptRead.state === "invalid") return unavailable("state_file_invalid", generation);
  if (attemptRead.state === "io_error") return unavailable("state_io_error", generation);
  const attempt = strictParseAttempt(attemptRead.raw);
  if (!attempt) return unavailable("attempt_unreadable", generation);
  if (attempt.attemptId !== baseline.attemptId) return unavailable("attempt_unreadable", generation);
  // The pointer-first crash window: baseline advanced, terminal attempt write
  // never landed. Only a durable `committed` status (with its finishedAt) is
  // accepted; prepared/uncertain/failed are not proof.
  if (attempt.status !== "committed" || typeof attempt.finishedAt !== "string") {
    return unavailable("attempt_not_terminal", generation);
  }
  if (attempt.expectedBaselineGeneration !== generation - 1) {
    return unavailable("attempt_generation_mismatch", generation);
  }
  if (attempt.releaseId !== baseline.releaseId) {
    return unavailable("attempt_release_mismatch", generation);
  }

  // 5. Complete covered input: the committed attempt's map is EXACTLY the
  // baseline's map (including proven-absent markers) and hashes to the
  // recorded manifest digest.
  if (!sameCoveredInput(attempt.consumedFiles, baseline.files)) {
    return unavailable("covered_input_mismatch", generation);
  }
  if (canonicalCoveredInputDigest(attempt.consumedFiles) !== attempt.consumedDigest) {
    return unavailable("manifest_digest_mismatch", generation);
  }

  // 6. Release records: read the whole sidecar once, then bind identity
  // strictly. Exactly one record may carry this release id, and any record
  // claiming the same attempt id must be that same record — otherwise a
  // host edit could point the baseline at a fabricated or stale activation.
  let records: SemanticAssetReleaseRecord[];
  try {
    records = await readAllSemanticAssetReleaseRecords(projectRoot);
  } catch {
    return unavailable("state_io_error", generation);
  }
  const releaseMatches = records.filter((record) => record?.id === baseline.releaseId);
  if (releaseMatches.length === 0) return unavailable("release_missing", generation);
  if (releaseMatches.length > 1) return unavailable("release_ambiguous", generation);
  const release = releaseMatches[0];
  if (release.status !== "published" || release.reindex?.ok !== true) {
    return unavailable("release_unpublished", generation);
  }
  const sameAttemptRecords = records.filter(
    (record) => typeof record?.attemptId === "string" && record.attemptId === baseline.attemptId
  );
  if (
    sameAttemptRecords.length > 0 &&
    (sameAttemptRecords.length !== 1 || sameAttemptRecords[0].id !== release.id)
  ) {
    return unavailable("release_attempt_ambiguous", generation);
  }
  if (!isManualReindexReleaseId(baseline.releaseId)) {
    // rel_ family (L25-11 §7.1/§7.2): full terminal + activation evidence.
    if (release.terminalAuditPending === true) return unavailable("release_unpublished", generation);
    if (release.attemptId !== baseline.attemptId) {
      return unavailable("release_attempt_mismatch", generation);
    }
    if (release.recoveryRequired !== false) return unavailable("recovery_open", generation);
    if (release.activationStatus !== "confirmed") {
      return unavailable("activation_unconfirmed", generation);
    }
  }

  // 7. Serving generation: the durable Strat-B admission record must bind
  // THIS release (`gen-<releaseId>`, upstream aligned, OPEN). Producers
  // persist it before the baseline CAS; anything else — missing, stale,
  // stopped — means the data plane's activated view is not proven.
  const servingRead = await readOwnedStateFile(path.resolve(projectRoot, SERVING_GENERATION_FILE_REL));
  if (servingRead.state === "missing") return unavailable("serving_view_missing", generation);
  if (servingRead.state === "invalid") return unavailable("state_file_invalid", generation);
  if (servingRead.state === "io_error") return unavailable("state_io_error", generation);
  let serving: { generationId?: unknown; upstreamExecutionGenerationId?: unknown; admissionMode?: unknown };
  try {
    serving = JSON.parse(servingRead.raw) as typeof serving;
  } catch {
    return unavailable("serving_view_unreadable", generation);
  }
  if (
    !serving ||
    typeof serving.generationId !== "string" ||
    typeof serving.upstreamExecutionGenerationId !== "string" ||
    (serving.admissionMode !== "OPEN" &&
      serving.admissionMode !== "STOP_ADMISSION" &&
      serving.admissionMode !== "DRAINING")
  ) {
    return unavailable("serving_view_unreadable", generation);
  }
  const expectedServingGeneration = `gen-${baseline.releaseId}`;
  if (
    serving.generationId !== expectedServingGeneration ||
    serving.upstreamExecutionGenerationId !== serving.generationId
  ) {
    return unavailable("serving_generation_mismatch", generation);
  }
  if (serving.admissionMode !== "OPEN") return unavailable("serving_view_not_open", generation);

  return { state: "committed" as const, baselineRead, baseline: { ...baseline, attemptId: baseline.attemptId,
    releaseId: baseline.releaseId }, generation, attempt, expectedServingGeneration, release };
}

async function readPublishAuthorityChain(
  projectRoot: string,
  options?: PublishAuthorityReadOptions
): Promise<PublishAuthorityVerdict> {
  const input = await readCommittedExecutionInput(projectRoot, options);
  if (input.state === "unavailable") return input;
  const { baselineRead, baseline, generation, attempt, expectedServingGeneration, release } = input;
  let executionRevision:string|undefined;
  if (managedExecution()) {
    const {executionRevision: verify}=await import("./semantic-execution-proof.js");
    const scoped=options?.executionSource;
    const key=scoped ? scoped.connectionId+"/"+scoped.sourceName : undefined;
    executionRevision=await verify(projectRoot,input,key) ?? undefined;
    if (!executionRevision) return unavailable("execution_view_unconfirmed",generation);
  }
  // 8. REQ-0148 execution read view (data-plane coverage of the activation).
  // A defined settlement status is only accepted as "confirmed". A
  // semantic-touching release with no settlement status is indistinguishable
  // from a crash before the settlement ⇒ unproven. (Non-transitive boundary:
  // releases without semantic-layer targets carry no settlement obligation.)
  if (
    release.semanticExecutionStatus !== undefined &&
    release.semanticExecutionStatus !== "confirmed" &&
    !(release.semanticExecutionStatus==="failed" && executionRevision && options?.executionSource)
  ) {
    return unavailable("execution_view_unconfirmed", generation);
  }
  if (release.semanticExecutionStatus === undefined && releaseTouchedSemanticLayer(release)) {
    return unavailable("execution_view_unconfirmed", generation);
  }

  // 9. No armed execution gate: a source under SEMANTIC_EXECUTION_STALE is
  // proven NOT to be served from the activated view.
  const gateRead = await readOwnedStateFile(
    path.resolve(projectRoot, SEMANTIC_EXECUTION_STALE_FILE_REL)
  );
  if (gateRead.state === "invalid") return unavailable("state_file_invalid", generation);
  if (gateRead.state === "io_error") return unavailable("execution_gate_unreadable", generation);
  if (gateRead.state === "ok") {
    // REQ-0292 — share the exact structural rules with semantic-execution-settle:
    // a malformed entry (including the new waitingDigest/waitingGeneration
    // fields) fails closed here just like in the diagnostic reader.
    const parsedGate = parseStaleStoreText(gateRead.raw);
    if (!parsedGate.ok) {
      return unavailable("execution_gate_unreadable", generation);
    }
    const gate = parsedGate.store;
    const scope = options?.executionSource;
    if (scope) {
      if (!scope.connectionId || !scope.sourceName || scope.connectionId.includes("/") || scope.sourceName.includes("/")) {
        return unavailable("execution_gate_unreadable", generation);
      }
      const key = `${scope.connectionId}/${scope.sourceName}`;
      if (executionRevision && Object.keys(gate.sources).length) {
        const { readSettlement } = await import("./semantic-execution-proof.js");
        const deps = (await readSettlement(projectRoot))?.results[key]?.dependencies;
        if (!deps || deps.some(ref => Object.hasOwn(gate.sources, ref))) {
          return unavailable("execution_gate_armed", generation);
        }
      }
      if (Object.prototype.hasOwnProperty.call(gate.sources, key)) {
        return unavailable("execution_gate_armed", generation);
      }
    } else if (Object.keys(gate.sources).length > 0) return unavailable("execution_gate_armed", generation);
  }

  // 10. The baseline must not have moved while the chain was being verified.
  const baselineReRead = await readOwnedStateFile(path.resolve(projectRoot, PUBLISH_BASELINE_REL));
  if (baselineReRead.state !== "ok" || baselineReRead.raw !== baselineRead.raw) {
    return unavailable("baseline_changed_during_read", generation);
  }

  if (executionRevision) {
    const {readView}=await import("./semantic-execution-root.js");
    const {readSettlement}=await import("./semantic-execution-proof.js");
    const live=await readSettlement(projectRoot);
    if (live?.phase!=="settled" || live.revision+":"+(await readView(projectRoot)).boot!==executionRevision)
      return unavailable("execution_view_unconfirmed",generation);
  }
  const files = strictParseCoveredFiles(baseline.files);
  if (files === null) return unavailable("baseline_unreadable", generation);
  return {
    state: "proven",
    ...(executionRevision ? {executionRevision} : {}),
    ...(options?.executionSource ? {
      executionScope: `${options.executionSource.connectionId}/${options.executionSource.sourceName}`
    } : {}),
    generation,
    instanceId: baseline.instanceId,
    contentRootId: baseline.contentRootId,
    attemptId: baseline.attemptId,
    releaseId: baseline.releaseId,
    manifestDigest: attempt.consumedDigest,
    servingGenerationId: expectedServingGeneration,
    coveredFiles: Object.freeze({ ...files }),
    confirmedAt: baseline.confirmedAt
  };
}

// ─── read/compare: expectation classification ───────────────────────────────

/**
 * The durable identity token a consumer pins at capture/confirm time
 * REQ-0173 共享键绑定项目、内容根、发布代次与清单摘要。
 */
export interface PublishAuthorityExpectation {
  executionRevision?: string;
  executionScope?: string;
  instanceId: string;
  contentRootId: string;
  generation: number;
  manifestDigest: string;
}

export function expectationFromProof(proof: PublishAuthorityProof): PublishAuthorityExpectation {
  const { instanceId, contentRootId, generation, manifestDigest } = proof;
  return { instanceId, contentRootId, generation, manifestDigest,
    ...(proof.executionRevision ? {executionRevision:proof.executionRevision} : {}),
    ...(proof.executionScope ? { executionScope: proof.executionScope } : {}) };
}

/**
 * Classify a freshly-read verdict against a pinned expectation.
 *
 * - "match"   — the expectation IS the current authority; a fast confirm is
 *               allowed to consult it (the consumer's other legs still apply).
 * - "changed" — PROVEN drift: the authority moved to a different generation
 *               or covered input. Callers reject/re-preview or rebuild.
 * - "unavailable" — nothing proven; fall back to the strict path.
 */
export type PublishAuthorityComparison = "match" | "changed" | "unavailable";

export function comparePublishAuthority(
  verdict: PublishAuthorityVerdict,
  expectation: PublishAuthorityExpectation
): PublishAuthorityComparison {
  if (verdict.state !== "proven") return "unavailable";
  if (verdict.executionRevision!==expectation.executionRevision) return "changed";
  if (verdict.executionScope !== expectation.executionScope) return "changed";
  if (verdict.instanceId !== expectation.instanceId || verdict.contentRootId !== expectation.contentRootId) {
    return "changed";
  }
  if (verdict.generation !== expectation.generation) return "changed";
  if (verdict.manifestDigest !== expectation.manifestDigest) return "changed";
  return "match";
}

// ─── covered bytes (typed hand-off for the catalog/PSI consumers) ──────────

export type PublishCoveredBytesResult =
  | { state: "ok"; bytes: Buffer }
  | { state: "absent" }
  | { state: "unknown_path" }
  | {
      state: "unavailable";
      reason: "covered_blob_missing" | "covered_blob_bytes_mismatch" | "covered_blob_unreadable";
    };

/**
 * Read one covered path from the baseline's digest-addressed blob store and
 * validate the bytes against the proven digest. This is the ONLY sanctioned
 * way to consume covered input: bytes are never trusted without hashing, an
 * absent marker never becomes bytes, a path outside the proven manifest
 * never falls through to the mutable content root, and every read failure is
 * a typed `unavailable` (never a thrown fs error) so the strict fallback
 * holds.
 */
export async function readVerifiedCoveredBytes(
  projectRoot: string,
  proof: PublishAuthorityProof,
  logicalPath: string
): Promise<PublishCoveredBytesResult> {
  if (!Object.prototype.hasOwnProperty.call(proof.coveredFiles, logicalPath)) {
    return { state: "unknown_path" };
  }
  const digest = proof.coveredFiles[logicalPath];
  if (digest === null) return { state: "absent" };
  let bytes: Buffer | null;
  try {
    bytes = await readPublishBlob(projectRoot, digest);
  } catch {
    return { state: "unavailable", reason: "covered_blob_unreadable" };
  }
  if (bytes === null) return { state: "unavailable", reason: "covered_blob_missing" };
  if (sha256(bytes) !== digest) {
    return { state: "unavailable", reason: "covered_blob_bytes_mismatch" };
  }
  return { state: "ok", bytes };
}

// ─── reuse enablement (never manufactured) ─────────────────────────────────

/**
 * Hand-off seam for the fence owner (e.g. the future domain-lock / PSI
 * integration): prove that the covered content root is EXCLUSIVELY managed by
 * the publish fence for the lifetime of this proof. The verifier receives the
 * verified proof; it must base its answer on real fence state, not on env
 * flags, mtimes, watchers, TTLs, or in-process locks.
 */
export type PublishFenceManagementVerifier = (context: {
  projectRoot: string;
  proof: PublishAuthorityProof;
}) => Promise<"managed" | "not_managed" | "unknown">;

export type PublishReuseDisableReason =
  | "authority_unavailable"
  | "content_fence_not_verified"
  | "content_fence_unmanaged"
  | "content_fence_verifier_error";

export interface PublishReuseAssessment {
  verdict: PublishAuthorityVerdict;
  reuse: { enabled: true } | { enabled: false; reason: PublishReuseDisableReason };
}

/**
 * Assess whether the current authority may back CROSS-REQUEST reuse.
 *
 * Enablement requires BOTH a fully verified publish proof (which itself
 * requires the producer/snapshot activation covering the data plane) AND a
 * positive, evidence-based fence-management answer. Absence of a verifier,
 * "unknown", "not_managed", or a verifier failure all keep reuse disabled —
 * under a mutable content root the consumer falls back to the strict path,
 * which stays fully usable.
 */
export async function assessPublishReuse(
  projectRoot: string,
  options?: PublishAuthorityReadOptions & {
    verifyManagedContentFence?: PublishFenceManagementVerifier;
  }
): Promise<PublishReuseAssessment> {
  const verdict = await readPublishAuthority(projectRoot, options);
  if (verdict.state !== "proven" || verdict.executionScope !== undefined) {
    return { verdict, reuse: { enabled: false, reason: "authority_unavailable" } };
  }
  if (!options?.verifyManagedContentFence) {
    return { verdict, reuse: { enabled: false, reason: "content_fence_not_verified" } };
  }
  let fence: "managed" | "not_managed" | "unknown";
  try {
    fence = await options.verifyManagedContentFence({ projectRoot, proof: verdict });
  } catch {
    return { verdict, reuse: { enabled: false, reason: "content_fence_verifier_error" } };
  }
  if (fence !== "managed") {
    return { verdict, reuse: { enabled: false, reason: "content_fence_unmanaged" } };
  }
  return { verdict, reuse: { enabled: true } };
}
