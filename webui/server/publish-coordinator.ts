import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { assertSemanticWritesOpen, type RecoveryJournal } from "./semantic-recovery-journal.js";

/**
 * Lucy v0.25 — shared single-instance publish coordinator.
 *
 * Authority: docs/specs/lucy-20261020-v2p5-semantic-batch-operations-spec.md §7.1/§7.2
 * (D4) and docs/specs/lucy-20261022-v2p5-row-permission-management-spec.md §5.3 (D6).
 *
 * Contract:
 * - Every declared write entry point runs inside the publish window: single-table
 *   semantic save, Schema Manifest upload, batch semantic import, manual reindex, and
 *   the access.yaml writers (Role / row-policy save and Agent CRUD — same file, so the
 *   same lock class).
 * - Baseline re-check, final validation, the formal write, runtime mirror sync, index
 *   activation and terminal state persistence all happen inside ONE critical section.
 *   Write and activation are therefore serialized across every entry point.
 * - Read-only preview, independent validation and report queries do NOT take the lock
 *   and may run in parallel; only submission re-checks digests.
 * - Contention returns a readable busy error. It is never silently queued: silently
 *   queueing would let two callers believe they both hold the publish window.
 * - A lock left behind by a crashed process is reclaimed. Without reclaim, one crash
 *   would block every later publish forever.
 *
 * Deployment boundary: single instance / single replica. The file lock is the
 * cross-restart guard; the in-process re-entrancy guard is what keeps one process from
 * deadlocking on itself.
 */

export const PUBLISH_COORDINATOR_LOCK_REL = ".ktx-ui/semantic-publish.lock";

/** Every declared write entry point that must share one publish window. */
export type PublishEntryKind =
  | "semantic_table_save"
  | "semantic_table_append"
  | "semantic_overlay_delete"
  | "manifest_upload"
  | "batch_import"
  | "manual_reindex"
  | "role_policy_save"
  | "agent_save"
  | "semantic_restore";

export const PUBLISH_ENTRY_KINDS: readonly PublishEntryKind[] = [
  "semantic_table_save",
  "semantic_table_append",
  "semantic_overlay_delete",
  "manifest_upload",
  "batch_import",
  "manual_reindex",
  "role_policy_save",
  "agent_save",
  "semantic_restore"
];

/**
 * Where a held publish window is inside its critical section.
 * The entry kind stays one of the six frozen values; the phase tells an
 * operator whether this holder is rebuilding the index, checking digests,
 * or writing the terminal record.
 */
export type PublishWindowPhase = "reindexing" | "verify_digest" | "terminal";

const PUBLISH_WINDOW_PHASES: ReadonlySet<string> = new Set([
  "reindexing",
  "verify_digest",
  "terminal"
]);

const PUBLISH_WINDOW_PHASE_LABEL: Record<PublishWindowPhase, string> = {
  reindexing: "重建索引",
  verify_digest: "核验摘要",
  terminal: "写终态"
};

export interface PublishLockHolder {
  kind: PublishEntryKind;
  operationId: string;
  acquiredAt: string;
  /**
   * The owning process. `undefined` means the owner is unknown — a lock file
   * written by a build that predates the pid field. An unknown owner can only
   * be retired by age; a KNOWN owner is never retired by age alone.
   */
  pid?: number;
  /** Batch identity, when the holder is a publish batch. */
  validationId?: string;
  releaseId?: string;
  /** Set by the publish path while the window stays held across reindex. */
  phase?: PublishWindowPhase;
}

export function formatPublishWindowBusy(
  holder: PublishLockHolder | null,
  requestedKind?: PublishEntryKind
): string {
  if (!holder) {
    return requestedKind
      ? `发布窗口被占用：${requestedKind} 无法取得发布锁。请稍后重试。`
      : "已有发布批次正在执行，请等待当前批次完成后再试";
  }
  const phase = holder.phase ? PUBLISH_WINDOW_PHASE_LABEL[holder.phase] : "";
  const phaseText = phase ? `，阶段 ${phase}` : "";
  return `发布窗口被占用：当前持有者 ${holder.kind}（operationId=${holder.operationId}，${holder.acquiredAt}${phaseText}）。请稍后重试或先确认该发布是否已结束。`;
}

/** True when `current` is the lock file written for `holder`. */
export function publishLockOwnedBy(
  current: PublishLockHolder,
  holder: PublishLockHolder
): boolean {
  const currentId = current.operationId;
  const holderId = holder.operationId;
  if (currentId && holderId && currentId !== "unknown" && holderId !== "unknown") {
    return currentId === holderId;
  }
  return current.acquiredAt === holder.acquiredAt;
}

export class PublishCoordinatorBusyError extends Error {
  readonly code = "PUBLISH_COORDINATOR_BUSY";
  readonly statusCode = 503;

  constructor(
    readonly holder: PublishLockHolder | null,
    readonly requestedKind: PublishEntryKind,
    /** Present when the refusal came from the bounded-wait path (OQ-2: Retry-After 5s). */
    readonly retryAfterSeconds?: number
  ) {
    super(formatPublishWindowBusy(holder, requestedKind));
    this.name = "PublishCoordinatorBusyError";
  }
}

export interface PublishCoordinatorOptions {
  projectRoot: string;
  /** Lock older than this is considered abandoned by a crashed process. Default 30 min. */
  staleAfterMs?: number;
  /** Injectable clock, for deterministic tests. */
  now?: () => number;
  /** Optional operation id, recorded in the lock file for readable busy messages. */
  operationId?: string;
  /**
   * REQ-0117 方向 2 — bounded-wait overrides for `role_policy_save` / `agent_save`.
   * Omitted fields fall back to `publishWaitConfigFromEnv()`. `wait: false` restores the
   * legacy busy-immediately contract (also the behaviour for every other entry kind).
   */
  wait?: Partial<PublishWaitConfig> | false;
  /** Absolute monotonic bound, inclusive of any preparation before acquiring. */
  deadlineAt?: number;
}

const DEFAULT_STALE_AFTER_MS = 30 * 60 * 1000;

/**
 * REQ-0117 方向 2 — only the role / agent save kinds get the bounded wait; the other seven
 * semantic write entry points and every direct `acquirePublishCoordinatorLock` caller keep
 * the original busy-immediately contract (Spec「与既有 Spec 的关系」精确限定修订范围).
 */
const BOUNDED_WAIT_KINDS: ReadonlySet<PublishEntryKind> = new Set(["role_policy_save", "agent_save"]);

/** OQ-2 裁定：maxWaiters=1、等待上限 10–15s（本实现默认 15s）、Retry-After 5s；均可经环境覆盖。 */
export interface PublishWaitConfig {
  budgetMs: number;
  maxWaiters: number;
  retryAfterSeconds: number;
  pollIntervalMs: number;
}

const WAIT_ENV_DEFAULTS: PublishWaitConfig = {
  budgetMs: 15_000,
  maxWaiters: 1,
  retryAfterSeconds: 5,
  pollIntervalMs: 50
};

function envNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value?.trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function publishWaitConfigFromEnv(env: NodeJS.ProcessEnv = process.env): PublishWaitConfig {
  return {
    budgetMs: Math.max(0, envNumber(env.LUCY_PUBLISH_WAIT_BUDGET_MS, WAIT_ENV_DEFAULTS.budgetMs)),
    maxWaiters: Math.max(1, Math.floor(envNumber(env.LUCY_PUBLISH_MAX_WAITERS, WAIT_ENV_DEFAULTS.maxWaiters))),
    retryAfterSeconds: Math.max(1, Math.floor(envNumber(env.LUCY_PUBLISH_RETRY_AFTER_SECONDS, WAIT_ENV_DEFAULTS.retryAfterSeconds))),
    pollIntervalMs: Math.max(1, Math.floor(envNumber(env.LUCY_PUBLISH_WAIT_POLL_MS, WAIT_ENV_DEFAULTS.pollIntervalMs)))
  };
}

/** In-process bounded-waiter count. Single instance / single process boundary (DEVELOPMENT). */
let inProcessWaiters = 0;

export function inProcessPublishWaitersForTests(): number {
  return inProcessWaiters;
}

const sleepMs = (ms: number) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, Math.max(0, ms));
  timer.unref?.();
});

/**
 * Marks the current async context as already holding the coordinator, so nested calls
 * (e.g. a batch publish that internally re-checks a baseline) do not deadlock.
 */
type PublishCoordinatorLease = {
  active: boolean;
  admitted: boolean;
  projectRoot: string;
  holder: PublishLockHolder;
  acquiredAtMs: number;
};
const coordinatorHeld = new AsyncLocalStorage<PublishCoordinatorLease>();

/**
 * The holder object this process acquired. Snapshot capture compares this
 * reference (and its pid / acquiredAt) with the lock file. The AsyncLocalStorage
 * flag and a lock file that merely exists are not proof of ownership.
 */
let processPublishHolder: PublishLockHolder | null = null;
const holderProjects = new WeakMap<PublishLockHolder, string>();

type WriteStageResult = "files_saved" | "failed";
type PublishWriteStage = {
  holder: PublishLockHolder;
  projectRoot: string;
  journalId: string;
  releaseId: string;
  signature: string;
  settled: Promise<WriteStageResult>;
  isCurrent(): boolean;
};
const publishWriteStages = new Map<string, PublishWriteStage>();
function writeStageKey(projectRoot: string, journalId: string): string {
  return JSON.stringify([path.resolve(projectRoot), journalId]);
}
function writeTargetSignature(journal: RecoveryJournal): string {
  return JSON.stringify(journal.entries.map((entry) => ({
    path: entry.targetPath, digest: entry.expectedNewDigest,
    surface: entry.surface ?? "content_root", identity: entry.identity
  })));
}

/** P1-70: the REAL Manifest writer registers before the WAL can be visible. */
export function registerPublishWriteStage(
  holder: PublishLockHolder,
  input: { projectRoot: string; journal: RecoveryJournal }
): { filesSaved(): void; failed(): void } {
  const projectRoot = path.resolve(input.projectRoot);
  const journal = input.journal;
  if (!isInsidePublishCoordinator() || processPublishHolder !== holder || holder.kind !== "manifest_upload"
    || holderProjects.get(holder) !== projectRoot || journal.status !== "open"
    || journal.phase !== "write_in_progress" || journal.recoveryRequired
    || journal.operationId !== journal.releaseId || journal.entries.length === 0) {
    throw new Error("Semantic write registration does not belong to the active Manifest owner");
  }
  const key = writeStageKey(projectRoot, journal.journalId);
  if (publishWriteStages.has(key)) throw new Error("Semantic write journal already registered");
  let resolve!: (result: WriteStageResult) => void;
  const settled = new Promise<WriteStageResult>((done) => { resolve = done; });
  const stage: PublishWriteStage = {
    holder, projectRoot, journalId: journal.journalId, releaseId: journal.releaseId,
    signature: writeTargetSignature(journal), settled,
    isCurrent: () => processPublishHolder === holder && publishWriteStages.get(key) === stage
  };
  publishWriteStages.set(key, stage);
  const emit = (event: string) => console.info("[lucy-semantic-write]", JSON.stringify({
    event, holderOperationId: holder.operationId, journalId: stage.journalId,
    releaseId: stage.releaseId, atMs: Date.now(), monoMs: performance.now()
  }));
  emit("registered");
  let ended = false;
  const finish = (result: WriteStageResult) => {
    if (ended) return;
    ended = true;
    if (publishWriteStages.get(key) === stage) publishWriteStages.delete(key);
    emit(result);
    resolve(result);
  };
  return { filesSaved: () => finish("files_saved"), failed: () => finish("failed") };
}

/** No PID, lock file, fresh timestamp or reader inference can grant eligibility. */
export function matchedActivePublishWriteStages(
  projectRoot: string, journals: readonly RecoveryJournal[]
): readonly PublishWriteStage[] | null {
  if (journals.length === 0) return null;
  const result: PublishWriteStage[] = [];
  for (const journal of journals) {
    const stage = publishWriteStages.get(writeStageKey(projectRoot, journal.journalId));
    if (!stage?.isCurrent() || journal.status !== "open" || journal.phase !== "write_in_progress"
      || journal.recoveryRequired || journal.releaseId !== stage.releaseId
      || journal.operationId !== stage.releaseId || writeTargetSignature(journal) !== stage.signature) return null;
    result.push(stage);
  }
  return result;
}

export function currentProcessPublishHolder(): PublishLockHolder | null {
  return processPublishHolder;
}

function rememberProcessHolder(holder: PublishLockHolder, projectRoot: string): void {
  processPublishHolder = holder;
  holderProjects.set(holder, path.resolve(projectRoot));
}

function forgetProcessHolder(holder: PublishLockHolder): void {
  // Removal revokes eligibility; it does NOT invent an actual write terminal.
  for (const [key, stage] of publishWriteStages) {
    if (stage.holder === holder) publishWriteStages.delete(key);
  }
  if (processPublishHolder && publishLockOwnedBy(processPublishHolder, holder)) {
    processPublishHolder = null;
  }
}

export function isInsidePublishCoordinator(projectRoot?: string): boolean {
  const lease = coordinatorHeld.getStore();
  return Boolean(lease?.active && lease.admitted
    && (projectRoot === undefined || lease.projectRoot === path.resolve(projectRoot)));
}

/** Real lock acquisition precedes the recovery-journal gate and handler work. */
export function publishCoordinatorAcquiredAtMs(): number | undefined {
  const lease = coordinatorHeld.getStore();
  return lease?.active ? lease.acquiredAtMs : undefined;
}

function lockPath(projectRoot: string): string {
  return path.resolve(projectRoot, PUBLISH_COORDINATOR_LOCK_REL);
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to another user.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Decide whether an existing lock file may be reclaimed.
 *
 * A lock is abandoned only when the process that took it is gone. Age alone is
 * NOT sufficient: a long-running publish (or a stalled write) is still a live
 * holder, and reclaiming it would let a second writer into the critical
 * section and overwrite the first writer's targets.
 *
 * The age check remains only as a fallback for a lock file whose owning pid
 * cannot be determined (for example a lock written by a build that predates
 * the pid field). Such a holder is still reclaimed after the stale window, but
 * a holder with a KNOWN live pid is never reclaimed.
 */
function isStaleHolder(
  holder: PublishLockHolder | null,
  nowMs: number,
  staleAfterMs: number
): boolean {
  if (!holder) return false;
  const pid = holder.pid;
  if (typeof pid === "number" && Number.isInteger(pid)) {
    // The owner is known: only a dead owner may be reclaimed. This also covers
    // the current process, whose lock must never be stolen.
    return pid !== process.pid && !isProcessAlive(pid);
  }
  const acquiredAt = Date.parse(holder.acquiredAt);
  if (Number.isFinite(acquiredAt) && nowMs - acquiredAt > staleAfterMs) return true;
  return false;
}

export async function readPublishCoordinatorLock(
  projectRoot: string
): Promise<PublishLockHolder | null> {
  const abs = lockPath(projectRoot);
  try {
    const text = await readFile(abs, "utf8");
    const parsed = JSON.parse(text) as Partial<PublishLockHolder> & {
      validationId?: unknown;
      releaseId?: unknown;
    };
    // A lock file written by an older build has no `kind` / `acquiredAt`. It still
    // holds the window, so it is reported as a holder; the file's mtime is used as
    // the acquisition time so the stale-reclaim rule can still retire it.
    const fileStat = await stat(abs);
    const acquiredAt =
      typeof parsed?.acquiredAt === "string"
        ? parsed.acquiredAt
        : new Date(fileStat.mtimeMs).toISOString();
    return {
      kind: (typeof parsed?.kind === "string" ? parsed.kind : "batch_import") as PublishEntryKind,
      operationId: typeof parsed?.operationId === "string" ? parsed.operationId : "unknown",
      acquiredAt,
      // A lock file written by an older build has no `pid`. It must NOT be
      // reported as owned by the current process: that would make an ownerless
      // lock look alive forever and it could never be retired. `pid: undefined`
      // means "owner unknown", and age is then the only available signal.
      pid: typeof parsed?.pid === "number" ? parsed.pid : undefined,
      validationId: typeof parsed?.validationId === "string" ? parsed.validationId : undefined,
      releaseId: typeof parsed?.releaseId === "string" ? parsed.releaseId : undefined,
      phase: PUBLISH_WINDOW_PHASES.has(parsed?.phase ?? "")
        ? (parsed?.phase as PublishWindowPhase)
        : undefined
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Try to claim an abandoned lock file. The rename is the atomic claim: exactly one
 * caller can move the file away, and the loser simply reports busy.
 */
async function reclaimStaleLock(
  projectRoot: string,
  staleHolder: PublishLockHolder
): Promise<boolean> {
  const abs = lockPath(projectRoot);
  const graveyard = `${abs}.stale-${randomUUID()}`;
  try {
    await rename(abs, graveyard);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  // Only remove the graveyard if it still carries the holder we judged stale.
  try {
    const moved = JSON.parse(await readFile(graveyard, "utf8")) as Partial<PublishLockHolder>;
    if (moved?.acquiredAt !== staleHolder.acquiredAt) {
      // Somebody replaced the lock between our read and our rename. Put it back.
      await rename(graveyard, abs).catch(() => undefined);
      return false;
    }
  } catch {
    // Unreadable graveyard: still ours to remove.
  }
  await rm(graveyard, { force: true });
  return true;
}

async function tryCreateLock(
  projectRoot: string,
  holder: PublishLockHolder
): Promise<boolean> {
  const abs = lockPath(projectRoot);
  await mkdir(path.dirname(abs), { recursive: true });
  try {
    await writeFile(abs, JSON.stringify(holder), { encoding: "utf8", flag: "wx" });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
}

export interface PublishLockPayload {
  validationId?: string;
  releaseId?: string;
  phase?: PublishWindowPhase;
}

/**
 * Low-level acquisition for entry points whose critical section spans an asynchronous
 * background step (the batch publish promotes files and then reindexes asynchronously).
 * The scoped {@link withPublishCoordinator} is the default; this variant exists for the
 * publish path, which must keep holding the window across its background reindex.
 */
export async function acquirePublishCoordinatorLock(
  projectRoot: string,
  kind: PublishEntryKind,
  payload: PublishLockPayload = {},
  options: { staleAfterMs?: number; now?: () => number; operationId?: string } = {}
): Promise<{ acquired: boolean; holder: PublishLockHolder }> {
  const now = options.now ?? Date.now;
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  const holder: PublishLockHolder = {
    kind,
    operationId: options.operationId ?? randomUUID(),
    acquiredAt: new Date(now()).toISOString(),
    pid: process.pid,
    ...(payload.validationId === undefined ? {} : { validationId: payload.validationId }),
    ...(payload.releaseId === undefined ? {} : { releaseId: payload.releaseId })
  };

  if (await tryCreateLock(projectRoot, holder)) {
    rememberProcessHolder(holder, projectRoot);
    return { acquired: true, holder };
  }

  const existing = await readPublishCoordinatorLock(projectRoot);
  if (existing && isStaleHolder(existing, now(), staleAfterMs)) {
    if (await reclaimStaleLock(projectRoot, existing)) {
      if (await tryCreateLock(projectRoot, holder)) {
        rememberProcessHolder(holder, projectRoot);
        return { acquired: true, holder };
      }
    }
  }
  return { acquired: false, holder };
}

/**
 * Release a lock acquired by {@link acquirePublishCoordinatorLock}.
 * Only our own lock is removed. Identity is `operationId`, not the timestamp:
 * two holders can share an `acquiredAt` millisecond. A delete that throws
 * leaves the file in place so the caller can retry the same holder.
 */
export async function releasePublishCoordinatorLock(
  projectRoot: string,
  holder: PublishLockHolder
): Promise<void> {
  const current = await readPublishCoordinatorLock(projectRoot);
  if (current && !publishLockOwnedBy(current, holder)) return;
  await rm(lockPath(projectRoot), { force: true });
  forgetProcessHolder(holder);
}

/**
 * Update the identity of the holder in place (used by the publish path once the batch
 * has a release id). The lock stays held.
 */
export async function updatePublishCoordinatorLockPayload(
  projectRoot: string,
  holder: PublishLockHolder,
  payload: PublishLockPayload
): Promise<void> {
  const next: PublishLockHolder = {
    ...holder,
    ...(payload.validationId === undefined ? {} : { validationId: payload.validationId }),
    ...(payload.releaseId === undefined ? {} : { releaseId: payload.releaseId }),
    ...(payload.phase === undefined ? {} : { phase: payload.phase })
  };
  const current = await readPublishCoordinatorLock(projectRoot);
  if (current && !publishLockOwnedBy(current, holder)) return;
  const abs = lockPath(projectRoot);
  const temp = `${abs}.update-${process.pid}-${randomUUID()}`;
  try {
    await writeFile(temp, JSON.stringify(next), { encoding: "utf8", flag: "wx" });
    await rename(temp, abs);
  } catch (err) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw err;
  }
  holder.validationId = next.validationId;
  holder.releaseId = next.releaseId;
  holder.phase = next.phase;
}

/**
 * Run `fn` inside the shared publish window.
 *
 * Throws `PublishCoordinatorBusyError` when another live holder owns the window.
 *
 * REQ-0117 方向 2 — for `kind ∈ {role_policy_save, agent_save}` a competing writer waits a
 * bounded time for the window (at most `maxWaiters` in-process waiters) instead of being
 * refused immediately; on timeout / over-queue it still throws `PublishCoordinatorBusyError`
 * (with `retryAfterSeconds`) and the route layer maps it to a 503 with `Retry-After`.
 * The wait re-attempts `acquirePublishCoordinatorLock` each poll: stale-lock takeover stays
 * inside acquire — there is no stale special-case that could fall into the critical section.
 * After acquiring, the caller's own fresh read + version checks run unchanged.
 */
export async function withPublishCoordinator<T>(
  kind: PublishEntryKind,
  fn: () => Promise<T>,
  options: PublishCoordinatorOptions
): Promise<T> {
  // Re-entrant: the caller already owns the window (nested baseline re-check, or a
  // write path that funnels through another coordinated entry point).
  if (isInsidePublishCoordinator(options.projectRoot)) return fn();

  if (options.deadlineAt !== undefined && performance.now() >= options.deadlineAt) {
    throw new PublishCoordinatorBusyError(await readPublishCoordinatorLock(options.projectRoot), kind);
  }
  const { acquired, holder } = await acquirePublishCoordinatorLock(options.projectRoot, kind, {}, {
    staleAfterMs: options.staleAfterMs,
    now: options.now,
    operationId: options.operationId
  });

  let currentHolder: PublishLockHolder;
  if (acquired) {
    currentHolder = holder;
  } else {
    const waitConfig = boundedWaitConfigFor(kind, options);
    if (!waitConfig) {
      throw new PublishCoordinatorBusyError(
        await readPublishCoordinatorLock(options.projectRoot),
        kind
      );
    }
    // The candidate holder returned by a failed acquire is OUR OWN (pid, fresh timestamp),
    // never the current holder: holder facts for the error / the wait target are re-read
    // from the lock file.
    if (inProcessWaiters >= waitConfig.maxWaiters) {
      throw new PublishCoordinatorBusyError(
        await readPublishCoordinatorLock(options.projectRoot),
        kind,
        waitConfig.retryAfterSeconds
      );
    }
    const deadline = Math.min(options.deadlineAt ?? Infinity, performance.now() + waitConfig.budgetMs);
    inProcessWaiters += 1;
    try {
      let acquiredLater: PublishLockHolder | null = null;
      for (;;) {
        const remaining = deadline - performance.now();
        if (remaining <= 0) {
          throw new PublishCoordinatorBusyError(
            await readPublishCoordinatorLock(options.projectRoot), kind, waitConfig.retryAfterSeconds
          );
        }
        const attempt = await acquirePublishCoordinatorLock(options.projectRoot, kind, {}, {
          staleAfterMs: options.staleAfterMs,
          now: options.now,
          operationId: options.operationId
        });
        if (attempt.acquired) {
          acquiredLater = attempt.holder;
          break;
        }
        // Wait on the CURRENT lock (re-read), bounded by the deadline. No stale
        // special-casing: a crashed holder is taken over by acquire itself.
        const current = await readPublishCoordinatorLock(options.projectRoot);
        if (!current) continue;
        await sleepMs(Math.min(waitConfig.pollIntervalMs, remaining));
      }
      currentHolder = acquiredLater as PublishLockHolder;
    } finally {
      inProcessWaiters -= 1;
    }
  }

  const lease: PublishCoordinatorLease = {
    active: true,
    admitted: false,
    projectRoot: path.resolve(options.projectRoot),
    holder: currentHolder,
    acquiredAtMs: performance.now()
  };
  return coordinatorHeld.run(lease, async () => {
    try {
      if (options.deadlineAt !== undefined && performance.now() >= options.deadlineAt) {
        throw new PublishCoordinatorBusyError(currentHolder, kind);
      }
      // The lock is already ours. A recovery journal opened between the previous
      // check and this one still closes the write, and the finally block drops
      // the window so a rejected entry does not keep it. Timing starts before
      // this gate; the handler and reentrancy flag still start only AFTER it.
      await assertSemanticWritesOpen(options.projectRoot);
      lease.admitted = true;
      return await fn();
    } finally {
      // Child promises may outlive this callback. Invalidate their inherited
      // authority before releasing the real lock; ALS presence alone is never
      // permission to skip acquisition in a later operation.
      lease.active = false;
      await releasePublishCoordinatorLock(options.projectRoot, currentHolder);
    }
  });
}

/** Resolved wait config for `kind`, or `null` when `kind` must refuse immediately. */
function boundedWaitConfigFor(
  kind: PublishEntryKind,
  options: PublishCoordinatorOptions
): PublishWaitConfig | null {
  if (!BOUNDED_WAIT_KINDS.has(kind)) return null;
  if (options.wait === false) return null;
  const env = publishWaitConfigFromEnv();
  return options.wait ? { ...env, ...options.wait } : env;
}

/**
 * Diagnostic helper used by the manual reindex route: is a publish window currently
 * held by a live holder?
 */
export async function isPublishCoordinatorBusy(
  projectRoot: string,
  now: () => number = Date.now,
  staleAfterMs: number = DEFAULT_STALE_AFTER_MS
): Promise<{ busy: boolean; holder: PublishLockHolder | null }> {
  const holder = await readPublishCoordinatorLock(projectRoot);
  if (!holder) return { busy: false, holder: null };
  if (isStaleHolder(holder, now(), staleAfterMs)) {
    return { busy: false, holder };
  }
  return { busy: true, holder };
}
