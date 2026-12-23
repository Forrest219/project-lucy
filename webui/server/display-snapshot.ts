/**
 * Spec 174 §3.2 / §7 and Spec 195 §5 / §6 — versioned display snapshots.
 *
 * Only display-derived data is cached here (catalog summaries, Agent list
 * permission previews). Runtime authorization, save validation, dryRun and
 * previews never read it. Payloads are stored pre-serialized, so consumers
 * cannot mutate a published snapshot.
 *
 * Snapshots are only served while the reconciler for the current project
 * verifies them: fs.watch triggers + 1 s metadata reconciliation + 30 s
 * full-content digest. Without that (stopped / failed reconciler, overdue
 * digest, other project root) requests are served per P1-75 v1.4 §2.5.1: a
 * same-generation committed view as `grace`/`stale`, else a data-free `pending`
 * after a bounded wait (never a 503). Only a pending write (B class, retryable
 * DISPLAY_SNAPSHOT_BUSY) and a `reconcile_failed` lasting past D_max (C class,
 * DISPLAY_RECONCILIATION_FAILED) still answer 503.
 *
 * Spec 195: both reconciliations consume ONE file revision ledger, so a
 * confirmed change invalidates its derived scopes exactly once; verification
 * health is tracked per dependency scope, so a broken overlay cannot take the
 * Agent permission display down with it.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { SemanticDirectoryWatches } from "./semantic-directory-watches";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { getAccessRecoveryStateSync } from "./access-recovery";
import {
  countEntryPerf,
  markDisplayBuild,
  markDisplayCache,
  markDisplayDegraded,
  type DisplayDegradeMark,
  type DisplayDegradeState
} from "./entry-performance-timing";
import { createSharedPriorityScheduler } from "./runtime/shared-priority-scheduler";
import { recordCausalDiagnostic } from "./runtime/causal-diagnostics";
import { eventLoopDelaySnapshot } from "./runtime/event-loop-delay";
import { notePublicEntryHeavyWork } from "./public-entry-surface";
import {
  bumpDisplayGeneration,
  canonicalFileId,
  currentScopeContext,
  DISPLAY_SCOPES,
  generationKey,
  displayGenerations,
  hasPendingDisplayWrite,
  isIgnoredSemanticPath,
  onDisplayGenerationChange,
  scopesForPath,
  waitForDisplayWritesSettled,
  type DisplayScope,
  type DisplayWriteToken,
  type ScopeContext
} from "./display-generation";
import {
  currentRevisionLedger,
  ensureRevisionLedger,
  errorMessage,
  markScopeDigestError,
  markScopeDigestOk,
  markScopeMetadataError,
  markScopeMetadataOk,
  MISSING,
  metaSignature,
  readStableRevision,
  resetRevisionLedger,
  sanitizeDiagnosticMessage,
  scopeContextId,
  scopeHealthSnapshot,
  type RevisionCandidate,
  type RevisionLedger
} from "./display-revisions";

export const DISPLAY_SNAPSHOT_BUSY = "DISPLAY_SNAPSHOT_BUSY";
export const MAX_CONCURRENT_DISPLAY_BUILDS = 4;
export const DISPLAY_BUILD_FAILURE_BACKOFF_MS = 1000;
/** Spec 195 §6 — the whole request gets at most three attempts. */
export const MAX_DISPLAY_ATTEMPTS = 3;
/** Spec 195 §6 — the total recovery wait of one request (shared, never reset). */
export const DISPLAY_RECOVERY_WAIT_BUDGET_MS = 1500;
/**
 * P1-75 §2.4 / §2.5.1 (v1.4) — a request waits for a build or verification for at most this long,
 * then answers 200 `stale` / `pending` instead of a retryable 503 (v1.2 used 4 s).
 */
export const DISPLAY_BUILD_WAIT_BUDGET_MS = 10_000;
/** P1-75 §2.5.1 boundary 5 — continuous degradation limit D_max (aligned with P1-81 T_B). */
export const DISPLAY_DEGRADE_MAX_MS = 180_000;
export const DISPLAY_RECONCILIATION_FAILED = "DISPLAY_RECONCILIATION_FAILED";
/** Spec 195 §6 — file I/O starts with two concurrent workers. */
export const DISPLAY_FILE_IO_CONCURRENCY = 2;

/** REQ-0132 §2.2: event-driven — no 1 s metadata polling; the reconciler reacts to generation
 *  bumps (write commits, watcher events) and keeps a low-frequency full-digest fallback. */
const FULL_DIGEST_INTERVAL_MS = 600_000;
// 已冻结（2026-12-01 委托人终裁，见 docs/reviews/2026-12-01-s3-wave1-coder-review.md D1）：630s/750s/810s 与 watcher 30s/35s，依据 docs/reviews/2026-12-01-req0141-param-freeze-record.md 参数一。
/** Aligned with the 10 min event-driven full-digest fallback (+ 30 s jitter margin). */
export const FULL_DIGEST_FRESH_MS = FULL_DIGEST_INTERVAL_MS + 30_000;
export const METADATA_FRESH_MS = FULL_DIGEST_FRESH_MS;
/** RSR-03 §4: bounded re-verification cadence when a runtime fs.watch fails. */
export const WATCHER_DEGRADED_RECONCILE_INTERVAL_MS = 30_000;
export const WATCHER_DEGRADED_FRESH_MS = WATCHER_DEGRADED_RECONCILE_INTERVAL_MS + 5_000;
/** P0-1 — bounded degraded read: serve the committed slot while only the freshness window has lapsed. */
export const METADATA_GRACE_MS = FULL_DIGEST_FRESH_MS + 120_000;
export const FULL_DIGEST_GRACE_MS = FULL_DIGEST_FRESH_MS + 180_000;

/** Scopes a display snapshot may depend on. `sources` needs D+P+C, Agent permissions need P+C. */
export const SOURCES_SCOPES: readonly DisplayScope[] = ["D", "P", "C"];
export const AGENT_PERMISSION_SCOPES: readonly DisplayScope[] = ["P", "C"];

export type DisplayBusyReason =
  | "metadata_overdue"
  | "digest_overdue"
  | "reconcile_failed"
  | "write_pending"
  | "build_capacity"
  | "build_wait_timeout"
  | "generation_changed"
  | "context_mismatch";

export class DisplaySnapshotBusyError extends Error {
  code = DISPLAY_SNAPSHOT_BUSY;
  statusCode = 503;
  retryAfterSeconds = 1;
  reason: DisplayBusyReason;

  constructor(reason: DisplayBusyReason = "metadata_overdue") {
    super("页面数据暂时无法完成刷新，请稍后重试。");
    this.name = "DisplaySnapshotBusyError";
    this.reason = reason;
  }
}

/**
 * Identity a degraded view may be served to (P1-75 §2.5.1 condition 2): the account scope plus the
 * permission version it was last served fresh to. Unscoped callers share the empty identity.
 */
export type DisplayPrincipal = { scope: string; permissionVersion?: string };

/** Caller hook run right before a degraded view is written out; `false` abandons the degradation. */
export type DisplayAuthorize = () => boolean | Promise<boolean>;

/**
 * All busy reasons on the display read path are answered as 200 degraded reads (REQ-0132:
 * `write_pending` no longer produces a retryable 503 from the primary path; this is the safety net).
 */
export function isDisplayClassAReason(reason: DisplayBusyReason): boolean {
  return reason !== "write_pending";
}

/**
 * P1-75 §2.5.1 `pending`: no servable same-generation view within the request wait. The HTTP layer
 * answers 200 with {@link DisplayDegradeMark} and NO business data fields.
 */
export class DisplaySnapshotPendingError extends Error {
  readonly display: DisplayDegradeMark;
  readonly reason: DisplayBusyReason;

  constructor(reason: DisplayBusyReason, display: DisplayDegradeMark) {
    super("页面数据正在加载。");
    this.name = "DisplaySnapshotPendingError";
    this.reason = reason;
    this.display = display;
  }
}

/** P1-75 Appendix A, C class — one scope has been in `reconcile_failed` for longer than D_max. */
export class DisplayReconciliationFailedError extends Error {
  code = DISPLAY_RECONCILIATION_FAILED;
  statusCode = 503;
  readonly reason: DisplayBusyReason = "reconcile_failed";
  readonly failingForMs: number;

  constructor(failingForMs: number) {
    super("页面数据核验持续失败，请联系管理员检查服务状态。");
    this.name = "DisplayReconciliationFailedError";
    this.failingForMs = failingForMs;
  }
}

type Slot = {
  key: string;
  extraKey: string;
  payload: string;
  sidecar?: string;
  version: string;
  builtAt: number;
  incarnation: symbol;
  /** Identities this exact view has been served to fresh (built or verified hit). */
  principals: Set<string>;
};
type BuildOutcome = { slot: Slot; context: ScopeContext } | { reason: DisplayBusyReason } | { error: unknown };
type BuildTask = { readers: Set<(outcome: BuildOutcome) => void> };
type Entry = { current?: Slot; inflight: Map<string, BuildTask>; failure?: { key: string; until: number; error: unknown } };

const entries = new Map<string, Entry>();
let inflightBuilds = 0;
const emptyStats = () => ({ builds: 0, hits: 0, misses: 0, busy: 0, graceServes: 0, staleServes: 0, pendingServes: 0, prolongedServes: 0, reconciliationFailed: 0 });
let stats = emptyStats();
const busyByReason = new Map<DisplayBusyReason, number>();
/** Spec 195 §7 — request correlation for the diagnostics (no payload, no secrets). */
let lastRequest: { name: string; scopes: DisplayScope[]; attempts: number; reason?: DisplayBusyReason } | null = null;

/**
 * 现场取证：最近 N 次忙碌（503）事件的内存记录，随 `/api/health` 一并导出，
 * 不依赖容器日志是否保留。只含页面名、原因码、时间、核对年龄和运行态读数，无 payload、路径或密钥。
 */
const BUSY_EVENT_LIMIT = 30;
const busyEvents: Array<Record<string, unknown>> = [];
function recordBusyEvent(fields: Record<string, unknown>): void {
  busyEvents.push({
    at: new Date().toISOString(),
    uptimeS: Math.round(process.uptime()),
    inflightBuilds,
    eventLoopMaxMs: eventLoopDelaySnapshot().maxMs,
    ...fields
  });
  if (busyEvents.length > BUSY_EVENT_LIMIT) busyEvents.shift();
}

/** `/api/health` 用：忙碌累计、按原因分布、宽限服务次数与最近事件。 */
export function displayBusySummary(): {
  busy: number;
  graceServes: number;
  staleServes: number;
  pendingServes: number;
  prolongedServes: number;
  reconciliationFailed: number;
  byReason: Record<string, number>;
  recent: Array<Record<string, unknown>>;
} {
  return {
    busy: stats.busy,
    graceServes: stats.graceServes,
    staleServes: stats.staleServes,
    pendingServes: stats.pendingServes,
    prolongedServes: stats.prolongedServes,
    reconciliationFailed: stats.reconciliationFailed,
    byReason: Object.fromEntries(busyByReason),
    recent: busyEvents.map((event) => ({ ...event }))
  };
}

export type DisplaySnapshotResult = {
  payload: string;
  sidecar?: string;
  version: string;
  cache: "hit" | "miss";
  incarnation: symbol;
  /** Set when the view is a degraded read (`grace` / `stale`); absent for `fresh`. */
  degraded?: DisplayDegradeMark;
};
/**
 * A build returns the serialized payload, optionally with a small serialized
 * sidecar (e.g. compile inputs) the handler evaluates per response.
 */
export type DisplayBuild = (version: string) => Promise<string | { payload: string; sidecar: string }>;

/** Compare the slot instance, not its key-derived version (same-key rebuilds keep that version). */
export function evictDisplaySnapshotSlot(name: string, incarnation: symbol): boolean {
  const entry = entries.get(name);
  if (!entry?.current || entry.current.incarnation !== incarnation) return false;
  entry.current = undefined;
  entry.failure = undefined;
  return true;
}


/**
 * Spec 195 §6 — one request budget: at most three attempts in total and one
 * shared recovery wait. The route layer and the snapshot layer draw from the
 * same budget, so nested retries cannot multiply.
 */
export type DisplayRequestBudget = {
  attemptsLeft: number;
  deadline: number;
  buildDeadline: number;
  /** Identity of the requester (P1-75 §2.5.1 condition 2); set by the HTTP layer. */
  principal?: DisplayPrincipal;
  /** Runs right before a degraded view is written out; `false` abandons the degradation. */
  authorize?: DisplayAuthorize;
};

export function createDisplayRequestBudget(
  attempts: number = MAX_DISPLAY_ATTEMPTS,
  waitBudgetMs: number = DISPLAY_RECOVERY_WAIT_BUDGET_MS,
  buildWaitBudgetMs: number = DISPLAY_BUILD_WAIT_BUDGET_MS
): DisplayRequestBudget {
  return { attemptsLeft: attempts, deadline: Date.now() + waitBudgetMs, buildDeadline: performance.now() + buildWaitBudgetMs };
}

function entryFor(name: string): Entry {
  let entry = entries.get(name);
  if (!entry) {
    entry = { inflight: new Map() };
    entries.set(name, entry);
  }
  return entry;
}

function keyFor(name: string, scopes: readonly DisplayScope[], context: ScopeContext, extraKey: string): string {
  return [name, context.projectRoot, context.semanticLayer, context.accessPaths.join(","), generationKey(scopes), extraKey].join("\u0000");
}

function versionOf(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

async function buildSlot(key: string, extraKey: string, build: DisplayBuild): Promise<Slot> {
  stats.builds += 1;
  countEntryPerf("displayBuilds");
  markDisplayBuild();
  // Lab-only: named build hold (08-B3／09-B). Active only when set via UAT IPC.
  await applyDisplayUatHold("build");
  const version = versionOf(key);
  const built = await build(version);
  const incarnation = Symbol("display-slot");
  return typeof built === "string"
    ? { key, extraKey, payload: built, version, builtAt: Date.now(), incarnation, principals: new Set() }
    : { key, extraKey, payload: built.payload, sidecar: built.sidecar, version, builtAt: Date.now(), incarnation, principals: new Set() };
}

function sameContext(a: ScopeContext, b: ScopeContext): boolean {
  return a.projectRoot === b.projectRoot && a.semanticLayer === b.semanticLayer && a.accessPaths.join("\u0000") === b.accessPaths.join("\u0000");
}

// ─── reconciler ─────────────────────────────────────────────────────────────

type ReconcilerState = {
  context: ScopeContext;
  contextId: string;
  ledger: RevisionLedger;
  running: boolean;
  fullRunning: boolean;
  error?: string;
  watchers: FSWatcher[];
  semanticWatches?: SemanticDirectoryWatches;
  watchersHealthy: boolean;
  /** Set when a runtime watcher errors; scopes must complete a full re-verification before returning fresh. */
  watcherLostAt?: number;
  watcherReverifyPending?: boolean;
  watcherFallbackTimer?: NodeJS.Timeout;
  timers: NodeJS.Timeout[];
  scheduled?: NodeJS.Timeout;
  metadataTask?: Promise<void>;
  fullTask?: Promise<void>;
};

let reconciler: ReconcilerState | null = null;

/**
 * Spec 195 §6 — the metadata scan and the full digest scan share ONE bounded
 * file-I/O scheduler. It starts with two concurrent workers; the metadata scan
 * and the known changed paths have priority over the digest fallback.
 */
/**
 * P1-81 — metadata keeps priority, but at most this many metadata jobs run back-to-back while the
 * digest pass is waiting. Without it the digest watermark never advanced (f5e4b14d) and display
 * reads stayed 503 until restart.
 */
export const DISPLAY_FILE_IO_MAX_CONSECUTIVE_HIGH = 2;
const fileIoScheduler = createSharedPriorityScheduler({
  concurrency: DISPLAY_FILE_IO_CONCURRENCY,
  maxConsecutiveHigh: DISPLAY_FILE_IO_MAX_CONSECUTIVE_HIGH
});

function withFileIoSlot<T>(fn: () => Promise<T>, priority: "high" | "normal"): Promise<T> {
  return fileIoScheduler.run(fn, priority);
}

/** Bounded executor over the shared file-I/O scheduler. */
async function runBounded<T, R>(
  items: readonly T[],
  worker: (item: T) => Promise<R>,
  priority: "high" | "normal" = "high"
): Promise<R[]> {
  const results = new Array<R>(items.length);
  if (items.length === 0) return results;
  let cursor = 0;
  const runners = Array.from({ length: Math.min(DISPLAY_FILE_IO_CONCURRENCY, items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await withFileIoSlot(() => worker(items[index]), priority);
    }
  });
  await Promise.all(runners);
  return results;
}

/** P0-1 measurement — one structured line per notable event; no payloads, no secrets. */
function probeLog(event: string, fields: Record<string, unknown>): void {
  console.warn(`[display-probe] ${JSON.stringify({ event, t: Date.now(), ...fields })}`);
}
let lastGraceRefusal = "none";
/** Only passes slower than this are logged. */
const PROBE_SLOW_PASS_MS = 1000;

function isEnoent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}

async function walkSemanticLayer(dir: string, out: string[], scan?: ReturnType<SemanticDirectoryWatches["beginScan"]>, root = dir): Promise<void> {
  if (scan) await scan.visit(dir);
  let items;
  try {
    items = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isEnoent(error)) return;
    throw error;
  }
  for (const item of items) {
    if (item.name.startsWith(".")) continue;
    const abs = path.join(dir, item.name);
    if (item.isDirectory()) await walkSemanticLayer(abs, out, scan, root);
    else if (item.isFile() && !isIgnoredSemanticPath(path.relative(root, abs))) out.push(abs);
  }
}

type Discovery = { files: string[]; enumerationError?: string };

/**
 * The watched file set. A semantic layer that cannot be enumerated means the
 * set may hide a Manifest, so D and P cannot be considered covered.
 *
 * Every file is keyed by its canonical id, so the reconciler and the write
 * path agree on one spelling of the same file.
 */
async function discoverWatchedFiles(context: ScopeContext, watches?: SemanticDirectoryWatches): Promise<Discovery> {
  const files: string[] = [];
  let enumerationError: string | undefined;
  try {
    const scan = watches?.beginScan();
    await walkSemanticLayer(context.semanticLayer, files, scan);
    scan?.complete();
  } catch (error) {
    enumerationError = errorMessage(error);
  }
  files.push(path.join(context.projectRoot, "ktx.yaml"), ...context.accessPaths);
  const canonical = [...new Set(files.map((file) => canonicalFileId(file)))].sort();
  return { files: canonical, enumerationError };
}

function membershipOf(files: readonly string[]): string {
  return files.join("\n");
}

/** The watched set plus the accepted files that are no longer on disk. */
function watchedWithDeletions(files: readonly string[], ledger: RevisionLedger): string[] {
  const known = new Set(files);
  const deleted = ledger.fileIds().filter((file) => !known.has(file));
  return deleted.length === 0 ? [...files] : [...files, ...deleted];
}

type FileProbe = { file: string; meta?: string; error?: string };

/** Which scopes a failure of this file affects. */
function scopesOf(file: string, context: ScopeContext): DisplayScope[] {
  return scopesForPath(file, context);
}

/**
 * Commit guards (Spec 195 §5.2.3): the context, the scope generations, the
 * pending write barrier and the directory membership must all still match the
 * values captured when the pass started.
 *
 * `stable` means the watched file set did not change during the pass — only
 * then may a completion time be advanced. `notify` means nothing else moved,
 * so the observed batch may be committed and invalidate the derived scopes.
 */
type CommitGuard = { stable: boolean; notify: boolean; reason?: DisplayBusyReason };

async function commitGuards(state: ReconcilerState, generation: string, membership: string): Promise<CommitGuard> {
  const current = await currentScopeContext();
  if (scopeContextId(current) !== state.contextId) return { stable: false, notify: false, reason: "context_mismatch" };
  const after = await discoverWatchedFiles(state.context);
  if (after.enumerationError) return { stable: false, notify: false, reason: "reconcile_failed" };
  if (membershipOf(after.files) !== membership) return { stable: false, notify: false, reason: "generation_changed" };
  if (generationKey(DISPLAY_SCOPES) !== generation) return { stable: true, notify: false, reason: "generation_changed" };
  if (hasPendingDisplayWrite(DISPLAY_SCOPES)) return { stable: true, notify: false, reason: "write_pending" };
  return { stable: true, notify: true };
}

/** Scopes whose file set could not be enumerated: a hidden Manifest is possible. */
const ENUMERATION_SENSITIVE: readonly DisplayScope[] = ["D", "P"];

async function runMetadataPass(state: ReconcilerState): Promise<void> {
  // Lab-only: metadata verification hold (08-B1／09-B D-scope).
  await applyDisplayUatHold("metadata");
  const context = state.context;
  const ledger = state.ledger;
  const generation = generationKey(DISPLAY_SCOPES);
  const discovery = await discoverWatchedFiles(context, state.semanticWatches);
  const membership = membershipOf(discovery.files);
  // Files the ledger already accepted but that are no longer on disk are
  // deletions — they must be observed as a missing version, not dropped.
  const watched = watchedWithDeletions(discovery.files, state.ledger);

  const probes = await runBounded<string, FileProbe>(watched, async (file) => {
    try {
      return { file, meta: metaSignature(await stat(file)) };
    } catch (error) {
      if (isEnoent(error)) return { file, meta: MISSING };
      return { file, error: errorMessage(error) };
    }
  }, "high");

  const metaFailures = new Map<DisplayScope, string>();
  const digestFailures = new Map<DisplayScope, string>();
  for (const probe of probes) {
    const scopes = scopesOf(probe.file, context);
    if (probe.error) {
      for (const scope of scopes) metaFailures.set(scope, probe.error);
    }
  }
  if (discovery.enumerationError) {
    for (const scope of ENUMERATION_SENSITIVE) metaFailures.set(scope, discovery.enumerationError);
  }

  // Only files whose metadata signature moved (or that were never accepted)
  // need their content read again. Known changed paths are read first.
  const needsDigest: FileProbe[] = [];
  for (const probe of probes) {
    if (probe.error || probe.meta === undefined || probe.meta === MISSING) continue;
    const accepted = ledger.get(probe.file);
    if (!accepted || accepted.meta !== probe.meta) needsDigest.push(probe);
  }

  const reads = await runBounded<FileProbe, FileProbe & { digest?: string }>(needsDigest, async (probe) => {
    try {
      const read = await readStableRevision(probe.file);
      return { file: probe.file, meta: read.meta, digest: read.digest };
    } catch (error) {
      return { file: probe.file, error: errorMessage(error) };
    }
  }, "high");

  const candidates: RevisionCandidate[] = [];
  for (const probe of probes) {
    if (probe.error || probe.meta === undefined || probe.meta !== MISSING) continue;
    const accepted = ledger.get(probe.file);
    if (accepted && accepted.meta !== MISSING) {
      candidates.push({ fileId: probe.file, meta: MISSING, digest: MISSING, sequence: ledger.nextSequence() });
    }
  }
  for (const read of reads) {
    if (read.error || read.meta === undefined) {
      for (const scope of scopesOf(read.file, context)) digestFailures.set(scope, read.error ?? "read failed");
      continue;
    }
    candidates.push({
      fileId: read.file,
      meta: read.meta,
      digest: read.digest ?? MISSING,
      sequence: ledger.nextSequence()
    });
  }

  const guard = await commitGuards(state, generation, membership);

  // The health of a scope records what this pass could observe. A broken file
  // always marks its scopes unverified, even when the batch is dropped.
  for (const scope of DISPLAY_SCOPES) {
    const failure = metaFailures.get(scope);
    if (failure) markScopeMetadataError(scope, failure);
  }
  for (const scope of DISPLAY_SCOPES) {
    const failure = digestFailures.get(scope);
    if (failure) markScopeDigestError(scope, failure);
  }
  noteReconcileFailures([...metaFailures.keys(), ...digestFailures.keys()]);

  if (!guard.stable) {
    // The file set moved during the pass: the coverage claim is incomplete,
    // so no completion time advances. A re-check is coalesced.
    scheduleReconcile(state);
    return;
  }

  const now = Date.now();
  for (const scope of DISPLAY_SCOPES) {
    if (!metaFailures.has(scope)) markScopeMetadataOk(scope, now);
  }

  if (!guard.notify) {
    // Something else moved meanwhile (a write barrier advanced a generation).
    // The barrier already invalidated the derived data and the write's own
    // final confirmation records the version, so this batch is dropped and a
    // re-check converges the ledger.
    scheduleReconcile(state);
    return;
  }

  const commit = ledger.commit(candidates);
  if (commit.changedScopes.length > 0) {
    probeLog("generation_bump", { pass: "metadata", scopes: commit.changedScopes, candidates: candidates.length });
    bumpDisplayGeneration(commit.changedScopes);
  }
  state.error = undefined;
  // A scope whose digest coverage failed only recovers through a full digest
  // pass — run one now instead of waiting for the 30 s fallback.
  if ([...digestFailures.keys()].length > 0) void sharedFullDigestPass(state);
}

async function runFullDigestPass(state: ReconcilerState): Promise<void> {
  // Lab-only: full-digest verification hold (08-B2／09-B P/C-scope).
  await applyDisplayUatHold("digest");
  const context = state.context;
  const ledger = state.ledger;
  const generation = generationKey(DISPLAY_SCOPES);
  const discovery = await discoverWatchedFiles(context, state.semanticWatches);
  const membership = membershipOf(discovery.files);

  const reads = await runBounded<string, FileProbe & { digest?: string }>(watchedWithDeletions(discovery.files, ledger), async (file) => {
    try {
      const read = await readStableRevision(file);
      return { file, meta: read.meta, digest: read.digest };
    } catch (error) {
      return { file, error: errorMessage(error) };
    }
  }, "normal");

  const candidates: RevisionCandidate[] = [];
  const digestFailures = new Map<DisplayScope, string>();
  for (const read of reads) {
    if (read.error || read.meta === undefined) {
      for (const scope of scopesOf(read.file, context)) digestFailures.set(scope, read.error ?? "read failed");
      continue;
    }
    candidates.push({ fileId: read.file, meta: read.meta, digest: read.digest ?? MISSING, sequence: ledger.nextSequence() });
  }
  if (discovery.enumerationError) {
    for (const scope of ENUMERATION_SENSITIVE) digestFailures.set(scope, discovery.enumerationError);
  }

  const guard = await commitGuards(state, generation, membership);

  for (const scope of DISPLAY_SCOPES) {
    const failure = digestFailures.get(scope);
    if (failure) markScopeDigestError(scope, failure);
  }
  noteReconcileFailures(digestFailures.keys());
  if (!guard.stable) {
    // The file set moved during the pass: the full coverage claim is
    // incomplete, so no completion time advances.
    scheduleReconcile(state);
    return;
  }
  const now = Date.now();
  for (const scope of DISPLAY_SCOPES) {
    if (!digestFailures.has(scope)) {
      markScopeDigestOk(scope, now);
      markScopeMetadataOk(scope, now);
    }
  }
  if (digestFailures.size === 0) state.watcherReverifyPending = false;
  if (!guard.notify) {
    scheduleReconcile(state);
    return;
  }

  const commit = ledger.commit(candidates);
  if (commit.changedScopes.length > 0) {
    probeLog("generation_bump", { pass: "digest", scopes: commit.changedScopes, candidates: candidates.length });
    bumpDisplayGeneration(commit.changedScopes);
  }
  state.error = undefined;
}

/** One shared metadata pass — concurrent readers attach to the same task. */
function sharedMetadataPass(state: ReconcilerState): Promise<void> {
  if (!state.metadataTask) {
    const startedAt = Date.now();
    const task = runMetadataPass(state)
      .catch((error) => {
        state.error = errorMessage(error);
        noteReconcileFailures(DISPLAY_SCOPES);
      })
      .finally(() => {
        if (Date.now() - startedAt >= PROBE_SLOW_PASS_MS) probeLog("pass", { pass: "metadata", ms: Date.now() - startedAt, files: state.ledger.size, error: state.error ? true : false });
        if (state.metadataTask === task) state.metadataTask = undefined;
      });
    state.metadataTask = task;
  }
  return state.metadataTask;
}

/** One shared full digest pass — concurrent readers attach to the same task. */
function sharedFullDigestPass(state: ReconcilerState): Promise<void> {
  if (!state.fullTask) {
    const startedAt = Date.now();
    const task = runFullDigestPass(state)
      .catch((error) => {
        state.error = errorMessage(error);
        noteReconcileFailures(DISPLAY_SCOPES);
      })
      .finally(() => {
        if (Date.now() - startedAt >= PROBE_SLOW_PASS_MS) probeLog("pass", { pass: "digest", ms: Date.now() - startedAt, files: state.ledger.size, error: state.error ? true : false });
        if (state.fullTask === task) state.fullTask = undefined;
      });
    state.fullTask = task;
  }
  return state.fullTask;
}

/**
 * Spec 195 §6 — verification health per dependency scope. A metadata success
 * never clears a digest error, and a scope with no evidence is not verified.
 */
export function displayCacheVerified(
  scopes: readonly DisplayScope[] = SOURCES_SCOPES,
  now: number = Date.now()
): boolean {
  if (!reconciler) return false;
  if (reconciler.watcherReverifyPending) return false;
  const watcherLostAt = reconciler.watcherLostAt;
  const metaFreshMs = watcherLostAt !== undefined ? WATCHER_DEGRADED_FRESH_MS : METADATA_FRESH_MS;
  const digestFreshMs = watcherLostAt !== undefined ? WATCHER_DEGRADED_FRESH_MS : FULL_DIGEST_FRESH_MS;
  const health = scopeHealthSnapshot();
  for (const scope of scopes) {
    const entry = health[scope];
    if (!entry) return false;
    if (entry.metadataError) return false;
    if (now - entry.metadataCompletedAt >= metaFreshMs) return false;
    if (entry.digestError) return false;
    if (now - entry.digestCompletedAt >= digestFreshMs) return false;
  }
  return true;
}

function busyReasonFor(scopes: readonly DisplayScope[]): DisplayBusyReason {
  if (!reconciler) return "reconcile_failed";
  if (reconciler.error) return "reconcile_failed";
  const health = scopeHealthSnapshot();
  for (const scope of scopes) {
    const entry = health[scope];
    if (!entry) return "metadata_overdue";
    if (entry.metadataError || entry.digestError) return "reconcile_failed";
  }
  for (const scope of scopes) {
    const entry = health[scope];
    if (!entry) continue;
    if (Date.now() - entry.metadataCompletedAt >= METADATA_FRESH_MS) return "metadata_overdue";
    if (Date.now() - entry.digestCompletedAt >= FULL_DIGEST_FRESH_MS) return "digest_overdue";
  }
  return "metadata_overdue";
}

/**
 * P1-81 / P1-75 §2.5.1 — would a display read of the default scopes be *fresh* right now? Used by
 * the stuck-state watchdog as the "display read" business probe; it never builds, waits or touches
 * the disk. `grace`, `stale` and `pending` are degraded reads and are NOT healthy evidence: the
 * result carries which degraded state a real read would answer with.
 */
export function displayReadServable(): { ok: boolean; reason?: string; degraded?: DisplayDegradeState } {
  if (!reconciler) return { ok: false, reason: "no_reconciler", degraded: "pending" };
  if (reconciler.error) return { ok: false, reason: "reconciler_error", degraded: "pending" };
  if (displayCacheVerified(SOURCES_SCOPES)) return { ok: true };
  const reason = busyReasonFor(SOURCES_SCOPES);
  if (displayCacheWithinGrace(SOURCES_SCOPES)) return { ok: false, reason, degraded: "grace" };
  const hasView = Boolean(entries.get("sources")?.current) && scopesErrorFree(SOURCES_SCOPES);
  return { ok: false, reason, degraded: hasView ? "stale" : "pending" };
}

/** Start (or attach to) the shared passes the scopes need; does not wait. */
function startVerificationTasks(state: ReconcilerState, scopes: readonly DisplayScope[]): Promise<void>[] {
  const health = scopeHealthSnapshot();
  const tasks: Promise<void>[] = [];
  const needsMetadata = scopes.some((scope) => {
    const entry = health[scope];
    return !entry || Date.now() - entry.metadataCompletedAt >= METADATA_FRESH_MS || Boolean(entry.metadataError);
  });
  const needsDigest = scopes.some((scope) => {
    const entry = health[scope];
    return !entry || Date.now() - entry.digestCompletedAt >= FULL_DIGEST_FRESH_MS || Boolean(entry.digestError);
  });
  if (needsMetadata) tasks.push(sharedMetadataPass(state));
  if (needsDigest) tasks.push(sharedFullDigestPass(state));
  return tasks;
}

/**
 * P0-1 — verification is only *aged* (no error, no pending write, same context
 * and generation): the scopes were verified recently enough for a bounded
 * degraded read. Any recorded error or an age beyond the grace limits fails.
 */
function displayCacheWithinGrace(scopes: readonly DisplayScope[], now: number = Date.now()): boolean {
  if (!reconciler || reconciler.error) return false;
  const health = scopeHealthSnapshot();
  for (const scope of scopes) {
    const entry = health[scope];
    if (!entry || entry.metadataError || entry.digestError) return false;
    if (now - entry.metadataCompletedAt >= METADATA_GRACE_MS) return false;
    if (now - entry.digestCompletedAt >= FULL_DIGEST_GRACE_MS) return false;
  }
  return true;
}

// ─── degraded-read bookkeeping (P1-75 §2.5.1) ───────────────────────────────

/** Continuous `stale`/`pending` time per view name; cleared only when that view is served fresh. */
const degradeStreaks = new Map<string, number>();
/**
 * Start of the continuous `reconcile_failed` per scope (D/P/C). Never reset by new requests; cleared
 * only once the scope is error-free again. Past D_max the scope answers the C-class 503.
 */
const reconcileFailedSince = new Map<DisplayScope, number>();

const MAX_SLOT_PRINCIPALS = 64;

function principalKeyOf(principal?: DisplayPrincipal): string {
  return `${principal?.scope ?? ""}\u0000${principal?.permissionVersion ?? ""}`;
}

function rememberPrincipal(slot: Slot, principalKey: string): void {
  if (slot.principals.has(principalKey)) return;
  if (slot.principals.size >= MAX_SLOT_PRINCIPALS) slot.principals.delete(slot.principals.values().next().value as string);
  slot.principals.add(principalKey);
}

function noteFresh(name: string, slot: Slot, principalKey: string): void {
  degradeStreaks.delete(name);
  rememberPrincipal(slot, principalKey);
}

function noteDegraded(name: string): { durationMs: number; prolonged: boolean } {
  const now = Date.now();
  const since = degradeStreaks.get(name) ?? now;
  if (!degradeStreaks.has(name)) degradeStreaks.set(name, now);
  const durationMs = now - since;
  return { durationMs, prolonged: durationMs > DISPLAY_DEGRADE_MAX_MS };
}

/** Build the frozen degraded-read marker and attach it to the current request's timing. */
function markDegraded(name: string, scopes: readonly DisplayScope[], state: DisplayDegradeState, ageMs?: number): DisplayDegradeMark {
  const generation = generationKey(scopes);
  if (state === "grace") {
    const mark: DisplayDegradeMark = { state, generation, ageMs: ageMs ?? 0 };
    markDisplayDegraded(mark);
    return mark;
  }
  const streak = noteDegraded(name);
  const mark: DisplayDegradeMark = state === "stale"
    ? { state, generation, ageMs: ageMs ?? 0 }
    : { state, generation, pendingMs: streak.durationMs };
  if (streak.prolonged) {
    mark.prolonged = true;
    stats.prolongedServes += 1;
  }
  markDisplayDegraded(mark);
  return mark;
}

function noteReconcileFailures(scopes: Iterable<DisplayScope>): void {
  const now = Date.now();
  for (const scope of scopes) if (!reconcileFailedSince.has(scope)) reconcileFailedSince.set(scope, now);
}

/** Scopes that are error-free again leave the continuous-failure clock. */
function clearRecoveredReconcileFailures(): void {
  for (const scope of [...reconcileFailedSince.keys()]) if (scopesErrorFree([scope])) reconcileFailedSince.delete(scope);
}

function longestReconcileFailureMs(scopes: readonly DisplayScope[], start: boolean): number {
  const now = Date.now();
  let longest = 0;
  for (const scope of scopes) {
    let since = reconcileFailedSince.get(scope);
    if (since === undefined && start) {
      since = now;
      reconcileFailedSince.set(scope, now);
    }
    if (since !== undefined) longest = Math.max(longest, now - since);
  }
  return longest;
}

function throwIfReconciliationExpired(scopes: readonly DisplayScope[], start: boolean): void {
  const failingForMs = longestReconcileFailureMs(scopes, start);
  if (failingForMs <= DISPLAY_DEGRADE_MAX_MS) return;
  stats.reconciliationFailed += 1;
  recordBusyEvent({ reason: "reconcile_failed", outcome: "DISPLAY_RECONCILIATION_FAILED", failingForMs });
  throw new DisplayReconciliationFailedError(failingForMs);
}

/** Recorded-error free: reconciler alive, every scope has evidence and no metadata/digest error. */
function scopesErrorFree(scopes: readonly DisplayScope[]): boolean {
  if (!reconciler || reconciler.error) return false;
  const health = scopeHealthSnapshot();
  return scopes.every((scope) => {
    const entry = health[scope];
    return Boolean(entry) && !entry.metadataError && !entry.digestError;
  });
}

/** Age of what the served view still vouches for: since it was read, capped by the last verification. */
function viewAgeMs(slot: Slot, scopes: readonly DisplayScope[], now: number = Date.now()): number {
  const health = scopeHealthSnapshot();
  let verificationAge = 0;
  for (const scope of scopes) {
    const entry = health[scope];
    if (entry) verificationAge = Math.max(verificationAge, now - entry.metadataCompletedAt, now - entry.digestCompletedAt);
  }
  return Math.max(0, Math.min(now - slot.builtAt, verificationAge));
}

type Requester = { principalKey: string; authorize?: DisplayAuthorize };

/**
 * P0-1 / P1-75 §2.5.1 / REQ-0132 §2.1 — instead of failing the page with 503, serve the
 * already-committed slot for the same key and re-verify in the background. `grace`:
 * verification only aged within the bounded window. `stale`: past the window, still no recorded
 * error. `write_pending_stale` (REQ-0132): the generation has been bumped by an in-flight write;
 * serve the previous committed slot with the P1-75 stale header rather than a 503. Never builds,
 * never serves across a context, identity change or recorded error, and re-checks authorization
 * right before the view would be written out.
 */
async function serveDegradedSlot(
  name: string,
  scopes: readonly DisplayScope[],
  extraKey: string,
  mode: "grace" | "stale" | "write_pending_stale",
  requester: Requester,
  requireMatchingStaleInputs = false
): Promise<DisplaySnapshotResult | undefined> {
  const state = reconciler;
  const refuse = (cause: string): undefined => { lastGraceRefusal = cause; return undefined; };
  if (!state) return refuse("no_reconciler");
  if (state.error) return refuse("reconciler_error");
  const eligible = () => (mode === "grace" ? displayCacheWithinGrace(scopes) : scopesErrorFree(scopes));
  if (!eligible()) return refuse("outside_grace_or_scope_error");
  if (mode !== "write_pending_stale" && hasPendingDisplayWrite(scopes)) return refuse("write_pending");
  const context = await currentScopeContext();
  if (!eligible()) return refuse("outside_grace_after_context");
  if (mode !== "write_pending_stale" && hasPendingDisplayWrite(scopes)) return refuse("write_pending_after_context");
  if (reconciler !== state || !sameContext(state.context, context)) return refuse("context_mismatch");
  const slot = entries.get(name)?.current;
  if (!slot) return refuse("no_committed_slot");
  if (requireMatchingStaleInputs && slot.extraKey !== extraKey) return refuse("view_inputs_changed");
  if (mode !== "write_pending_stale" && slot.key !== keyFor(name, scopes, context, extraKey)) return refuse("slot_key_changed");
  if (!slot.principals.has(requester.principalKey)) return refuse("principal_not_verified");
  // §2.5.1 condition 4: authorization is re-checked right before write-out; a revoked caller gets no degraded view.
  if (requester.authorize && !(await requester.authorize())) return refuse("authorization_changed");
  if (entries.get(name)?.current !== slot || !eligible()
    || (mode !== "write_pending_stale" && (hasPendingDisplayWrite(scopes)
      || slot.key !== keyFor(name, scopes, context, extraKey)))) return refuse("view_changed_after_authorize");
  void Promise.all(startVerificationTasks(state, scopes));
  stats.hits += 1;
  if (mode === "grace") stats.graceServes += 1;
  else stats.staleServes += 1;
  countEntryPerf("displayHits");
  markDisplayCache("hit");
  const degraded = markDegraded(name, scopes, mode === "write_pending_stale" ? "stale" : mode, viewAgeMs(slot, scopes));
  // REQ-0132 §2.1: the frozen header contract pairs this stale serve with its cause.
  if (mode === "write_pending_stale") {
    degraded.reason = "write_pending";
    markDisplayDegraded(degraded);
  }
  return { payload: slot.payload, sidecar: slot.sidecar, version: slot.version, cache: "hit", incarnation: slot.incarnation, degraded };
}

const sleepMs = (ms: number) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, Math.max(0, ms));
  timer.unref?.();
});

/**
 * P1-75 §2.5.1 `pending` — wait inside the request's own build deadline (10 s) for the thing that
 * blocked the read to clear: a free build slot, or verification of the scopes. No wait when
 * nothing can recover it (no reconciler) or the reason is not a wait condition.
 */
async function waitForRecovery(reason: DisplayBusyReason, scopes: readonly DisplayScope[], deadline: number): Promise<boolean> {
  if (reason === "build_wait_timeout" || reason === "generation_changed" || reason === "write_pending") return false;
  if (reason === "build_capacity") {
    while (performance.now() < deadline) {
      if (inflightBuilds < MAX_CONCURRENT_DISPLAY_BUILDS) return true;
      await sleepMs(Math.min(25, deadline - performance.now()));
    }
    return inflightBuilds < MAX_CONCURRENT_DISPLAY_BUILDS;
  }
  for (;;) {
    const state = reconciler;
    if (!state) return false;
    if (verifiedFor(await currentScopeContext(), scopes)) return true;
    const left = deadline - performance.now();
    if (left <= 0) return false;
    const tasks = startVerificationTasks(state, scopes);
    await Promise.race([Promise.all(tasks), sleepMs(left)]);
    if (verifiedFor(await currentScopeContext(), scopes)) return true;
    await sleepMs(Math.min(100, deadline - performance.now()));
  }
}

/**
 * Spec 195 §6 — share the verification task and wait for recovery inside the
 * request's own budget. The task outlives the HTTP subscriber: a cancelled
 * request never releases the work early.
 */
async function ensureVerified(scopes: readonly DisplayScope[], budget: DisplayRequestBudget): Promise<boolean> {
  if (displayCacheVerified(scopes)) return true;
  const state = reconciler;
  if (!state) return false;
  const tasks = startVerificationTasks(state, scopes);
  if (tasks.length === 0) return false;
  const remaining = budget.deadline - Date.now();
  if (remaining <= 0) return displayCacheVerified(scopes);
  await Promise.race([
    Promise.all(tasks),
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, remaining);
      timer.unref?.();
    })
  ]);
  return displayCacheVerified(scopes);
}

/** Reconciliation is healthy *and* watching exactly this scope context. */
function verifiedFor(context: ScopeContext, scopes: readonly DisplayScope[]): boolean {
  return displayCacheVerified(scopes) && reconciler !== null && sameContext(reconciler.context, context);
}

function invalidBuildReason(
  name: string,
  entry: Entry,
  scopes: readonly DisplayScope[],
  context: ScopeContext,
  slot: Slot,
  extraKey: string,
  allowAgedVerification: boolean = false
): DisplayBusyReason | undefined {
  if (reconciler === null || !sameContext(reconciler.context, context)) {
    return reconciler && !sameContext(reconciler.context, context) ? "context_mismatch" : "reconcile_failed";
  }
  const healthy = allowAgedVerification ? scopesErrorFree(scopes) : displayCacheVerified(scopes);
  if (!healthy) {
    return busyReasonFor(scopes);
  }
  if (entries.get(name) !== entry || hasPendingDisplayWrite(scopes) || keyFor(name, scopes, context, extraKey) !== slot.key) {
    return "generation_changed";
  }
}

/** Shared work owns validation and publication even after all readers have timed out. */
function startDisplayBuild(name: string, entry: Entry, key: string, scopes: readonly DisplayScope[], extraKey: string, build: DisplayBuild): BuildTask {
  // P1-84 SC-07：公开快路径若触发展示全量构建，计数即非 0（无白名单例外）。
  notePublicEntryHeavyWork("displayFullBuilds");
  const task: BuildTask = { readers: new Set() };
  entry.inflight.set(key, task);
  inflightBuilds += 1;
  const finish = (outcome: BuildOutcome) => {
    entry.inflight.delete(key);
    inflightBuilds -= 1;
    for (const notify of task.readers) notify(outcome);
  };
  const publish = async (): Promise<BuildOutcome> => {
    let slot: Slot;
    try {
      slot = await buildSlot(key, extraKey, build);
    } catch (error) {
      entry.failure = { key, until: Date.now() + DISPLAY_BUILD_FAILURE_BACKOFF_MS, error };
      return { error };
    }
    const context = await currentScopeContext();
    // A slow build whose generation, context and error-free reconciliation stayed intact
    // must still commit its slot rather than being discarded because verification aged.
    const reason = invalidBuildReason(name, entry, scopes, context, slot, extraKey, true);
    if (reason) return { reason };
    entry.current = slot;
    entry.failure = undefined;
    return { slot, context };
  };
  void publish().then(finish, (error: unknown) => finish({ error }));
  return task;
}

function waitForDisplayBuild(task: BuildTask, deadline: number): Promise<BuildOutcome> {
  return new Promise((resolve) => {
    const unsubscribe = () => task.readers.delete(onComplete);
    const timedOut: BuildOutcome = { reason: "build_wait_timeout" };
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(timedOut);
    }, Math.max(0, Math.ceil(deadline - performance.now())));
    const onComplete = (outcome: BuildOutcome) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(performance.now() < deadline ? outcome : timedOut);
    };
    task.readers.add(onComplete);
  });
}

// ─── committed view served during a note-only write (P1-75 §2.1) ────────────

/**
 * A verified, complete committed view that independent readers may keep using
 * while ONE write barrier is pending. `companion` carries the inputs the
 * reader needs to stay on that same committed revision (e.g. the raw access
 * text the slot was built from), so a reader never stitches live mid-write
 * content with the committed slot.
 *
 * Eligibility is deliberately narrow and short-lived: it is opened as the very
 * first synchronous action inside the write's own barrier. The write's OWN
 * nested file barriers (same async chain, see `runWithCommittedViewServe`) do
 * not count as change; any other generation movement — another writer, an
 * external change seen by the reconciler, the end of this write — withdraws it
 * synchronously, before that mutation can touch the disk.
 */
export type CommittedDisplayView<T = unknown> = {
  readonly name: string;
  readonly scopes: readonly DisplayScope[];
  readonly companion: T;
  /** @internal */ readonly slot: Slot;
  /** @internal */ readonly context: ScopeContext;
  /** @internal generations observed when the view was captured (no write pending) */
  readonly capturedGenerations: Readonly<Record<DisplayScope, number>>;
  /** @internal true while readers may be served */
  open: boolean;
};

const serveLeases = new Map<string, CommittedDisplayView<unknown>>();
const ownWrite = new AsyncLocalStorage<CommittedDisplayView>();
let leaseListenerInstalled = false;

/** A generation bump that does not come from the owning write withdraws its view at once. */
function installLeaseListener(): void {
  if (leaseListenerInstalled) return;
  leaseListenerInstalled = true;
  onDisplayGenerationChange((changed) => {
    const own = ownWrite.getStore();
    for (const view of [...serveLeases.values()]) {
      if (view !== own && changed.some((scope) => view.scopes.includes(scope))) withdrawCommittedViewServe(view);
    }
  });
}

/** Run the write so its own nested barrier bumps are recognised as this view's own. */
export function runWithCommittedViewServe<R>(view: CommittedDisplayView | null, fn: () => Promise<R>): Promise<R> {
  return view ? ownWrite.run(view, fn) : fn();
}

/**
 * Capture the current verified committed view (async part, BEFORE the barrier
 * begins). Returns null unless the entry's current slot is exactly the
 * `extraKey` revision at the current generation, nothing is pending and the
 * reconciler verifies these scopes for this context.
 */
export async function captureCommittedDisplayView<T>(
  name: string,
  scopes: readonly DisplayScope[],
  extraKey: string,
  companion: T
): Promise<CommittedDisplayView<T> | null> {
  const capturedGenerations = displayGenerations();
  const context = await currentScopeContext();
  if (hasPendingDisplayWrite(scopes) || !verifiedFor(context, scopes)) return null;
  const current = entries.get(name)?.current;
  if (!current || current.key !== keyFor(name, scopes, context, extraKey)) return null;
  // A barrier that began and ended while we awaited would have moved a generation.
  const now = displayGenerations();
  if (scopes.some((scope) => now[scope] !== capturedGenerations[scope])) return null;
  return { name, scopes: [...scopes], companion, slot: current, context, capturedGenerations, open: false };
}

/**
 * Open the view for readers. MUST be the first synchronous action inside the
 * write barrier callback: the only generation movement since capture may be
 * this write's own begin (+1 on exactly its scopes).
 */
export function openCommittedViewServe(view: CommittedDisplayView, token: DisplayWriteToken): boolean {
  if (token.ended || !hasPendingDisplayWrite(view.scopes)) return false;
  const now = displayGenerations();
  const exact = view.scopes.every(
    (scope) => now[scope] === view.capturedGenerations[scope] + (token.scopes.includes(scope) ? 1 : 0)
  );
  if (!exact || !token.scopes.some((scope) => view.scopes.includes(scope))) return false;
  installLeaseListener();
  view.open = true;
  serveLeases.set(view.name, view);
  return true;
}

/** Withdraw eligibility. Safe to call repeatedly or for a view that never opened. */
export function withdrawCommittedViewServe(viewOrName: CommittedDisplayView | string): void {
  const name = typeof viewOrName === "string" ? viewOrName : viewOrName.name;
  const open = serveLeases.get(name);
  if (!open || (typeof viewOrName !== "string" && open !== viewOrName)) return;
  open.open = false;
  serveLeases.delete(name);
}

/** The view is still open, its write still pending, its slot current and the scopes verified right now. */
export function committedViewServeValid(view: CommittedDisplayView): boolean {
  if (!view.open || serveLeases.get(view.name) !== view) return false;
  // Recovery state is part of the equivalence: a closed recovery latch refuses (and withdraws) the view.
  if (getAccessRecoveryStateSync().required) {
    withdrawCommittedViewServe(view);
    return false;
  }
  if (!hasPendingDisplayWrite(view.scopes) || entries.get(view.name)?.current !== view.slot) return false;
  return displayCacheVerified(view.scopes) && reconciler !== null && sameContext(reconciler.context, view.context);
}

/** The open committed view for `name` that independent readers may use now, if any. */
export function activeCommittedView<T = unknown>(name: string): CommittedDisplayView<T> | null {
  const view = serveLeases.get(name);
  return view && committedViewServeValid(view) ? (view as CommittedDisplayView<T>) : null;
}

function serveCommittedView(
  name: string,
  scopes: readonly DisplayScope[],
  view: CommittedDisplayView,
  budget: DisplayRequestBudget
): DisplaySnapshotResult {
  // A served attempt is an attempt: the route's retry loop shares this budget.
  const hadAttempt = budget.attemptsLeft > 0;
  if (hadAttempt) budget.attemptsLeft -= 1;
  const sameScopes = view.name === name && view.scopes.length === scopes.length && scopes.every((scope) => view.scopes.includes(scope));
  if (hadAttempt && sameScopes && committedViewServeValid(view)) {
    lastRequest = { name, scopes: [...scopes], attempts: 1 };
    stats.hits += 1;
    countEntryPerf("displayHits");
    markDisplayCache("hit");
    const slot = view.slot;
    return { payload: slot.payload, sidecar: slot.sidecar, version: slot.version, cache: "hit", incarnation: slot.incarnation };
  }
  stats.busy += 1;
  busyByReason.set("generation_changed", (busyByReason.get("generation_changed") ?? 0) + 1);
  recordBusyEvent({ name, reason: "generation_changed", attempts: 1, committedView: true });
  lastRequest = { name, scopes: [...scopes], attempts: 1, reason: "generation_changed" };
  throw new DisplaySnapshotBusyError("generation_changed");
}

/**
 * getSnapshot(keyScope) from Spec 174 §7. Auth already ran in the onRequest
 * hook for this request (cache hit, miss and in-flight attach alike).
 *
 * `committedView` (P1-75): serve this already-committed view while its single
 * note-only write is pending; if the view is no longer valid the call fails
 * with a retryable busy error and never builds from its (stale) companion.
 */
export async function getDisplaySnapshot(
  name: string,
  scopes: readonly DisplayScope[],
  build: DisplayBuild,
  options: {
    extraKey?: string;
    budget?: DisplayRequestBudget;
    committedView?: CommittedDisplayView;
    principal?: DisplayPrincipal;
    authorize?: DisplayAuthorize;
    requireMatchingStaleInputs?: boolean;
  } = {}
): Promise<DisplaySnapshotResult> {
  const extraKey = options.extraKey ?? "";
  const budget = options.budget ?? createDisplayRequestBudget();
  if (options.committedView) return serveCommittedView(name, scopes, options.committedView, budget);
  const requester: Requester = {
    principalKey: principalKeyOf(options.principal ?? budget.principal),
    authorize: options.authorize ?? budget.authorize
  };
  // §2.5.1 boundary 5: a scope in continuous `reconcile_failed` past D_max answers the C-class 503.
  clearRecoveredReconcileFailures();
  throwIfReconciliationExpired(scopes, false);
  let attempts = 0;
  let waited = false;

  const runAttempts = async (): Promise<DisplaySnapshotResult | { reason: DisplayBusyReason }> => {
    let reason: DisplayBusyReason = "metadata_overdue";
    for (let attempt = 1; attempt <= MAX_DISPLAY_ATTEMPTS; attempt += 1) {
      if (budget.attemptsLeft <= 0) break;
      budget.attemptsLeft -= 1;
      attempts += 1;
      if (!displayCacheVerified(scopes)) {
        const grace = await serveDegradedSlot(name, scopes, extraKey, "grace", requester);
        if (grace) {
          lastRequest = { name, scopes: [...scopes], attempts };
          return grace;
        }
      }
      if (!(await ensureVerified(scopes, budget))) {
        // REQ-0132 §2.1: during a write window the metadata ages out because the write barrier
        // blocks reconciliation. When a write is pending, the write is the known cause — report
        // `write_pending` so the stale-serve path (§2.1) engages, not `metadata_overdue`.
        reason = hasPendingDisplayWrite(scopes) ? "write_pending" : busyReasonFor(scopes);
        break;
      }
      if (hasPendingDisplayWrite(scopes)) {
        const remaining = budget.deadline - Date.now();
        if (remaining <= 0) {
          reason = "write_pending";
          break;
        }
        if (!(await waitForDisplayWritesSettled(scopes, remaining))) {
          reason = "write_pending";
          break;
        }
      }
      const context = await currentScopeContext();
      if (!verifiedFor(context, scopes)) {
        // P0-1：等待上下文期间新鲜窗可能刚好过期（事件循环被占）；仍在宽限内则服务已提交快照。
        const grace = await serveDegradedSlot(name, scopes, extraKey, "grace", requester);
        if (grace) {
          lastRequest = { name, scopes: [...scopes], attempts };
          return grace;
        }
        reason = reconciler && !sameContext(reconciler.context, context) ? "context_mismatch" : busyReasonFor(scopes);
        break;
      }
      const key = keyFor(name, scopes, context, extraKey);
      const entry = entryFor(name);
      if (entry.current?.key === key && !hasPendingDisplayWrite(scopes)) {
        lastRequest = { name, scopes: [...scopes], attempts };
        stats.hits += 1;
        countEntryPerf("displayHits");
        markDisplayCache("hit");
        noteFresh(name, entry.current, requester.principalKey);
        return { payload: entry.current.payload, sidecar: entry.current.sidecar, version: entry.current.version, cache: "hit", incarnation: entry.current.incarnation };
      }
      if (entry.failure && entry.failure.key === key && Date.now() < entry.failure.until) {
        throw entry.failure.error;
      }
      if (performance.now() >= budget.buildDeadline) {
        reason = "build_wait_timeout";
        break;
      }
      let task = entry.inflight.get(key);
      if (!task) {
        if (inflightBuilds >= MAX_CONCURRENT_DISPLAY_BUILDS) {
          reason = "build_capacity";
          break;
        }
        task = startDisplayBuild(name, entry, key, scopes, extraKey, build);
      }
      const outcome = await waitForDisplayBuild(task, budget.buildDeadline);
      if ("error" in outcome) throw outcome.error;
      if ("reason" in outcome) {
        reason = outcome.reason;
        if (reason === "generation_changed") continue;
        break;
      }
      const { slot, context: publishedContext } = outcome;
      const invalid = invalidBuildReason(name, entry, scopes, publishedContext, slot, extraKey, true);
      if (invalid) {
        reason = invalid;
        if (reason === "generation_changed") continue;
        break;
      }
      if (!displayCacheVerified(scopes)) {
        // RSR-03 §3: the slow build finished safely and committed its slot, but verification
        // aged past freshness while building — return with a degraded marker, never as `fresh`,
        // and do not clear any active degradation streak.
        if (requester.authorize && !(await requester.authorize())) {
          reason = busyReasonFor(scopes);
          break;
        }
        const mode: "grace" | "stale" = displayCacheWithinGrace(scopes) ? "grace" : "stale";
        if (reconciler) void Promise.all(startVerificationTasks(reconciler, scopes));
        lastRequest = { name, scopes: [...scopes], attempts };
        stats.misses += 1;
        if (mode === "grace") stats.graceServes += 1;
        else stats.staleServes += 1;
        countEntryPerf("displayMisses");
        markDisplayCache("miss");
        rememberPrincipal(slot, requester.principalKey);
        const degraded = markDegraded(name, scopes, mode, viewAgeMs(slot, scopes));
        return { payload: slot.payload, sidecar: slot.sidecar, version: slot.version, cache: "miss", incarnation: slot.incarnation, degraded };
      }
      lastRequest = { name, scopes: [...scopes], attempts };
      stats.misses += 1;
      countEntryPerf("displayMisses");
      markDisplayCache("miss");
      noteFresh(name, slot, requester.principalKey);
      return { payload: slot.payload, sidecar: slot.sidecar, version: slot.version, cache: "miss", incarnation: slot.incarnation };
    }
    return { reason };
  };

  let outcome = await runAttempts();
  while ("reason" in outcome) {
    const reason = outcome.reason;
    if (reason === "write_pending") {
      const stale = await serveDegradedSlot(name, scopes, extraKey, "write_pending_stale", requester, options.requireMatchingStaleInputs);
      if (stale) {
        lastRequest = { name, scopes: [...scopes], attempts, reason };
        return stale;
      }
    }
    if (reason === "reconcile_failed") {
      noteReconcileFailures(scopes);
      throwIfReconciliationExpired(scopes, true);
    }
    // stale: a same-generation committed view past the grace window, but only with no recorded error.
    if (reason !== "reconcile_failed") {
      const stale = await serveDegradedSlot(name, scopes, extraKey, "stale", requester);
      if (stale) {
        lastRequest = { name, scopes: [...scopes], attempts, reason };
        return stale;
      }
    }
    // pending: wait inside the request deadline (10 s) for recovery, once; then answer without data.
    if (!waited && budget.attemptsLeft > 0) {
      waited = true;
      if (await waitForRecovery(reason, scopes, budget.buildDeadline)) {
        outcome = await runAttempts();
        continue;
      }
    }
    throw pendingAfterAttempts(name, scopes, reason, attempts);
  }
  return outcome;
}

/** Safety net for a busy error escaping the display read path (REQ-0132: `write_pending` no longer 503). */
// 遗留：暂无调用方，保留待后续清理批次裁定。
function busyAfterAttempts(name: string, scopes: readonly DisplayScope[], reason: DisplayBusyReason, attempts: number): DisplaySnapshotBusyError {
  stats.busy += 1;
  busyByReason.set(reason, (busyByReason.get(reason) ?? 0) + 1);
  recordDegradedEvent(name, scopes, reason, attempts);
  lastRequest = { name, scopes: [...scopes], attempts, reason };
  return new DisplaySnapshotBusyError(reason);
}

/** A class: no servable view in time — 200 `pending`, never an empty list or a 503. */
function pendingAfterAttempts(name: string, scopes: readonly DisplayScope[], reason: DisplayBusyReason, attempts: number): DisplaySnapshotPendingError {
  stats.pendingServes += 1;
  busyByReason.set(reason, (busyByReason.get(reason) ?? 0) + 1);
  recordDegradedEvent(name, scopes, reason, attempts, "pending");
  lastRequest = { name, scopes: [...scopes], attempts, reason };
  return new DisplaySnapshotPendingError(reason, markDegraded(name, scopes, "pending"));
}

function recordDegradedEvent(name: string, scopes: readonly DisplayScope[], reason: DisplayBusyReason, attempts: number, outcome?: string): void {
  const now = Date.now();
  const ages = Object.fromEntries(Object.entries(scopeHealthSnapshot()).map(([scope, e]) => [scope, { m: now - e.metadataCompletedAt, d: now - e.digestCompletedAt, me: Boolean(e.metadataError), de: Boolean(e.digestError) }]));
  const metaTask = Boolean(reconciler?.metadataTask);
  const fullTask = Boolean(reconciler?.fullTask);
  probeLog(outcome ?? "busy", { name, reason, graceRefusal: lastGraceRefusal, attempts, ages, metaTask, fullTask });
  recordBusyEvent({ name, reason, ...(outcome ? { outcome } : {}), lastGraceRefusal, attempts, ages, metaTask, fullTask });
}

function markRuntimeWatcherLost(state: ReconcilerState): void {
  if (reconciler !== state) return;
  state.watchersHealthy = false;
  state.watcherLostAt = Date.now();
  state.watcherReverifyPending = true;
  if (!state.watcherFallbackTimer) {
    const fallbackTimer = setInterval(() => void reconcileFullDigest(state), WATCHER_DEGRADED_RECONCILE_INTERVAL_MS);
    fallbackTimer.unref?.();
    state.watcherFallbackTimer = fallbackTimer;
    state.timers.push(fallbackTimer);
  }
  probeLog("watcher_lost", { fallbackIntervalMs: WATCHER_DEGRADED_RECONCILE_INTERVAL_MS });
  recordCausalDiagnostic({
    kind: "display_degraded",
    faultDomain: "watcher",
    projectRoot: state.context.projectRoot,
    origin: "display_reconciler",
    outcome: "watcher_lost",
    timingsMs: { eventLoopP99Ms: eventLoopDelaySnapshot().p99Ms },
    evidence: { fallbackIntervalMs: WATCHER_DEGRADED_RECONCILE_INTERVAL_MS }
  });
}

/** Test seam for RSR-03 §4: simulate a runtime fs.watch error without relying on OS limits. */
export function markDisplayWatcherLostForTests(): void {
  if (reconciler) markRuntimeWatcherLost(reconciler);
}

function installWatchers(state: ReconcilerState): void {
  const trigger = () => scheduleReconcile(state);
  const add = (target: string, options: { recursive: boolean }, filter?: (name: string) => boolean) => {
    try {
      const watcher = watch(target, { recursive: options.recursive, persistent: false }, (_event, name) => {
        if (!filter || (name && filter(String(name)))) trigger();
      });
      watcher.on("error", (error) => {
        const code = (error as NodeJS.ErrnoException | undefined)?.code;
        if (code === "EMFILE" || code === "EPERM" || code === "ENOENT") {
          state.watchersHealthy = false;
          return;
        }
        markRuntimeWatcherLost(state);
      });
      state.watchers.push(watcher);
    } catch (error) {
      // Watcher unavailable (e.g. ENOENT / EMFILE): internal writes still trigger
      // via onDisplayGenerationChange and external edits are caught by fullTimer.
      if (!isEnoent(error)) state.watchersHealthy = false;
    }
  };
  if (!state.semanticWatches) add(state.context.semanticLayer, { recursive: true });
  add(state.context.projectRoot, { recursive: false }, (name) => name === "ktx.yaml");
  for (const accessPath of state.context.accessPaths) {
    add(path.dirname(accessPath), { recursive: false }, (name) => name === path.basename(accessPath));
  }
}

function closeWatchers(state: ReconcilerState): void {
  state.semanticWatches?.close();
  for (const watcher of state.watchers) watcher.close();
  state.watchers = [];
}

function scheduleReconcile(state: ReconcilerState): void {
  if (state.scheduled || reconciler !== state) return;
  state.scheduled = setTimeout(() => {
    state.scheduled = undefined;
    // A write can arrive after the active pass visited that file. Joining it
    // would consume the only notification without checking the new bytes.
    if (state.metadataTask) {
      void state.metadataTask.then(() => scheduleReconcile(state));
      return;
    }
    void reconcileMetadata(state);
  }, 30);
  state.scheduled.unref?.();
}

export async function reconcileMetadata(state: ReconcilerState | null = reconciler): Promise<void> {
  if (!state || reconciler !== state) return;
  await sharedMetadataPass(state);
}

export async function reconcileFullDigest(state: ReconcilerState | null = reconciler): Promise<void> {
  if (!state || reconciler !== state) return;
  await sharedFullDigestPass(state);
}

/**
 * Baseline the ledger and the verification health. The initial observation is
 * not a change: it only establishes what "unchanged" means for this context.
 */
async function baselineReconciler(state: ReconcilerState): Promise<void> {
  const context = state.context;
  const discovery = await discoverWatchedFiles(context, state.semanticWatches);
  const ledger = state.ledger;
  const reads = await runBounded<string, FileProbe & { digest?: string }>(discovery.files, async (file) => {
    try {
      const read = await readStableRevision(file);
      return { file, meta: read.meta, digest: read.digest };
    } catch (error) {
      return { file, error: errorMessage(error) };
    }
  }, "high");

  const candidates: RevisionCandidate[] = [];
  const digestFailures = new Map<DisplayScope, string>();
  for (const read of reads) {
    if (read.error || read.meta === undefined) {
      for (const scope of scopesOf(read.file, context)) digestFailures.set(scope, read.error ?? "read failed");
      candidates.push({ fileId: read.file, meta: MISSING, digest: MISSING, sequence: ledger.nextSequence() });
      continue;
    }
    candidates.push({ fileId: read.file, meta: read.meta, digest: read.digest ?? MISSING, sequence: ledger.nextSequence() });
  }
  ledger.commit(candidates);

  const now = Date.now();
  for (const scope of DISPLAY_SCOPES) {
    const failure = digestFailures.get(scope) ?? (discovery.enumerationError && ENUMERATION_SENSITIVE.includes(scope) ? discovery.enumerationError : undefined);
    if (failure) {
      markScopeMetadataError(scope, failure);
      markScopeDigestError(scope, failure);
      noteReconcileFailures([scope]);
    } else {
      markScopeMetadataOk(scope, now);
      markScopeDigestOk(scope, now);
    }
  }
}

export async function startDisplayReconciler(options: { fullDigestIntervalMs?: number; preserveSlotsOnSameContext?: boolean } = {}): Promise<() => void> {
  const prevContext = reconciler?.context ?? null;
  const prevLedger = reconciler?.ledger ?? null;
  const prevDigests = new Map<string, string>();
  if (options.preserveSlotsOnSameContext && prevLedger) {
    for (const fileId of prevLedger.fileIds()) {
      const rec = prevLedger.get(fileId);
      if (rec) prevDigests.set(fileId, rec.digest);
    }
  }
  stopDisplayReconciler();
  const context = await currentScopeContext();
  const canPreserveSlots = Boolean(options.preserveSlotsOnSameContext && prevContext && sameContext(prevContext, context));
  resetRevisionLedger();
  const ledger = ensureRevisionLedger(context);
  const state: ReconcilerState = {
    context,
    contextId: scopeContextId(context),
    ledger,
    running: false,
    fullRunning: false,
    watchers: [],
    watchersHealthy: true,
    timers: []
  };
  reconciler = state;
  let baselining = true;
  let changedDuringBaseline = false;
  if (process.platform === "linux") {
    state.semanticWatches = new SemanticDirectoryWatches(
      () => {
        if (baselining) changedDuringBaseline = true;
        else scheduleReconcile(state);
      },
      () => {
        if (!state.watcherFallbackTimer) markRuntimeWatcherLost(state);
        else state.watcherReverifyPending = true;
      }
    );
  }
  try {
    await baselineReconciler(state);
  } catch (error) {
    // Stay unverified (busy) and let the timers retry until reconciliation recovers.
    state.error = errorMessage(error);
    noteReconcileFailures(DISPLAY_SCOPES);
  }
  baselining = false;
  if (changedDuringBaseline) scheduleReconcile(state);
  serveLeases.clear();
  if (canPreserveSlots && !state.error) {
    // RSR-04 §3: keep safe committed slots on same-context self-heal; only invalidate scopes whose files changed.
    const changedScopes = new Set<DisplayScope>();
    const currentFileIds = new Set(ledger.fileIds());
    for (const fileId of currentFileIds) {
      const rec = ledger.get(fileId);
      if (!rec || prevDigests.get(fileId) !== rec.digest) {
        for (const scope of scopesOf(fileId, context)) changedScopes.add(scope);
      }
    }
    for (const fileId of prevDigests.keys()) {
      if (!currentFileIds.has(fileId)) {
        for (const scope of scopesOf(fileId, context)) changedScopes.add(scope);
      }
    }
    if (changedScopes.size > 0) bumpDisplayGeneration([...changedScopes]);
  } else {
    // Nothing that happened while unverified was observed: no earlier snapshot or build may be served.
    entries.clear();
    bumpDisplayGeneration(["D", "P", "C"]);
  }
  installWatchers(state);
  // REQ-0132 §2.2: event-driven reconciliation — schedule a metadata pass when a generation
  // bump fires (write commit via publish-coordinator, or external watcher event).
  const removeGenListener = onDisplayGenerationChange((changed) => {
    if (reconciler === state && changed.length > 0) scheduleReconcile(state);
  });
  const fullTimer = setInterval(() => void reconcileFullDigest(state), options.fullDigestIntervalMs ?? FULL_DIGEST_INTERVAL_MS);
  fullTimer.unref?.();
  state.timers.push(fullTimer);
  return () => {
    removeGenListener();
    if (reconciler === state) stopDisplayReconciler();
  };
}

/**
 * Server lifecycle hook: keep a running reconciler for the current scope
 * context, or (re)start one. The returned stopper only stops a reconciler this
 * call started, so closing one server does not unverify another's.
 */
export async function ensureDisplayReconciler(): Promise<() => void> {
  if (reconciler && sameContext(reconciler.context, await currentScopeContext())) return () => undefined;
  return startDisplayReconciler();
}

export function stopDisplayReconciler(): void {
  if (!reconciler) return;
  const state = reconciler;
  reconciler = null;
  closeWatchers(state);
  for (const timer of state.timers) clearInterval(timer);
  if (state.scheduled) clearTimeout(state.scheduled);
  resetRevisionLedger();
}

// ─── prewarm / test hooks ───────────────────────────────────────────────────

const prewarmers = new Map<string, () => Promise<unknown>>();

export function registerDisplayPrewarmer(name: string, fn: () => Promise<unknown>): void {
  prewarmers.set(name, fn);
}

/**
 * Lab-only display holds for 08-B／09-B (gated by caller; routes register only when
 * `LUCY_OPS_STEP_UAT=1`). Holds real Promise work on the named stage — not HTTP mocks.
 */
export type DisplayUatHoldKind = "build" | "metadata" | "digest";

export type DisplayUatHold = {
  kind: DisplayUatHoldKind;
  /** Per-invocation delay in ms (B1／B2＝3000；B3＝12000). */
  holdMs: number;
};

/**
 * REQ-0141 越窗注入器扩展（2026-12-01 委托人裁定 D5）：单次扣留必须能横跨 810s 宽限窗，
 * 否则容器内数学上无法令水印跨 630s 新鲜窗（见 rsr-arm23.mjs F-R3-1 残余记录）。
 */
export const DISPLAY_UAT_HOLD_MAX_MS = 900_000;

let displayUatHolds: DisplayUatHold[] = [];

export function setDisplayUatHolds(holds: readonly DisplayUatHold[]): void {
  displayUatHolds = holds
    .filter((h) => h && (h.kind === "build" || h.kind === "metadata" || h.kind === "digest")
      && Number.isFinite(h.holdMs) && h.holdMs >= 0 && h.holdMs <= DISPLAY_UAT_HOLD_MAX_MS)
    .map((h) => ({ kind: h.kind, holdMs: Math.floor(h.holdMs) }));
}

export function clearDisplayUatHolds(): void {
  displayUatHolds = [];
}

export function getDisplayUatHolds(): DisplayUatHold[] {
  return displayUatHolds.map((h) => ({ ...h }));
}

async function applyDisplayUatHold(kind: DisplayUatHoldKind): Promise<void> {
  const hit = displayUatHolds.find((h) => h.kind === kind);
  if (!hit || hit.holdMs <= 0) return;
  await sleepMs(hit.holdMs);
}

/** Startup prewarm after policy commit + catalog scan; failure only degrades display. */
export async function prewarmDisplaySnapshots(): Promise<void> {
  for (const [name, fn] of prewarmers) {
    try {
      await fn();
    } catch (error) {
      // Spec 195 §7 — internal logs carry no absolute path, token or secret.
      console.warn(`[display-snapshot] prewarm ${name} failed: ${sanitizeDiagnosticMessage(errorMessage(error))}`);
    }
  }
}

/** Test / fixture IPC hook: drop every snapshot, failure and in-flight reference. */
export function resetDisplaySnapshotsForTests(): void {
  entries.clear();
  serveLeases.clear();
  stats = emptyStats();
  degradeStreaks.clear();
  reconcileFailedSince.clear();
  busyByReason.clear();
  busyEvents.length = 0;
  clearDisplayUatHolds();
  resetRevisionLedger();
}

export function displaySnapshotDiagnostics() {
  const health = scopeHealthSnapshot();
  const now = Date.now();
  const scopeAges = Object.fromEntries(
    Object.entries(health).map(([scope, entry]) => [
      scope,
      {
        metadataAgeMs: now - entry.metadataCompletedAt,
        digestAgeMs: now - entry.digestCompletedAt,
        metadataError: entry.metadataError ?? null,
        digestError: entry.digestError ?? null
      }
    ])
  );
  return {
    verified: displayCacheVerified(),
    reconcilerRunning: reconciler !== null,
    watchersHealthy: reconciler?.watchersHealthy ?? false,
    reconcilerError: reconciler?.error ? sanitizeDiagnosticMessage(reconciler.error) : null,
    inflightBuilds,
    fileIoInFlight: fileIoScheduler.stats().active,
    fileIoPeak: fileIoScheduler.stats().peak,
    fileIoNormalShareDispatches: fileIoScheduler.stats().normalShareDispatches,
    entries: [...entries.entries()].map(([name, entry]) => ({
      name,
      hasCurrent: Boolean(entry.current),
      inflight: entry.inflight.size,
      owner: entry.inflight.size > 0,
      attached: entry.inflight.size > 1
    })),
    scopeHealth: health,
    scopeAges,
    watchedFiles: currentRevisionLedger()?.size ?? 0,
    busyByReason: Object.fromEntries(busyByReason),
    lastRequest: lastRequest ? { ...lastRequest } : null,
    ...stats
  };
}

/**
 * HTTP layer: a route-level A-class refusal (e.g. the access generation kept moving through all
 * retries) is answered as `pending` as well, and counted on the same per-view streak.
 */
export function createDisplayPending(name: string, scopes: readonly DisplayScope[], reason: DisplayBusyReason): DisplaySnapshotPendingError {
  return pendingAfterAttempts(name, scopes, reason, 0);
}
