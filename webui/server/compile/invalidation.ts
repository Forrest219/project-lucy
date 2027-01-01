/**
 * REQ-0377 — compile dependency invalidation registry & durable ledger.
 *
 * Every controlled write path that can change a compile dependency (role
 * writes, row-policy PATCH, row-policy templates, semantic publish / switch /
 * rollback, live-table object-types evidence sync or explicit invalidation)
 * calls `notifyCompileDependencyChanging` / `invalidateCompileDisclosuresForSources`
 * SYNCHRONOUSLY before the change becomes visible. The hook registry lets the
 * Batch 4 (T4) write barrier and monotonic sequence attach without touching the
 * call sites again:
 *
 *   - `registerCompileInvalidationHook` registers a synchronous hook;
 *   - `notifyCompileDependencyChanging` bumps the monotonic sequence, updates
 *     the in-memory ledger and invokes every hook in registration order;
 *   - persistence to `.ktx-ui/compile-invalidation.json` is best-effort and
 *     asynchronous (never blocking the synchronous barrier).
 *
 * Per-source invalidation records a fact keyed by `(connectionId, sourceName)`.
 * A persisted `compileDisclosure` confirmation is valid only when its recorded
 * acknowledgement covers the current source fact AND the global (unknown-scope)
 * fact. Re-confirming a source acknowledges the current sequence; restoring the
 * old definition later does NOT clear the fact, so the old confirmation stays
 * stale until the administrator explicitly re-confirms.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const COMPILE_INVALIDATION_LEDGER_REL = ".ktx-ui/compile-invalidation.json";

export interface CompileSourceRef {
  connectionId: string;
  sourceName: string;
}

export type CompileInvalidationKind =
  | "role_write"
  | "row_policy"
  | "row_policy_template"
  | "semantic_publish"
  | "semantic_restore"
  | "evidence"
  | "evidence_sync"
  | "live_tables_sync"
  | "other";

export interface CompileInvalidationEvent {
  kind: CompileInvalidationKind;
  reason: string;
  /** Monotonic sequence assigned by the registry before hooks run. */
  sequence: number;
  at: string;
  /** Affected exact source tuples. Empty when `allSources` is true. */
  sources: readonly CompileSourceRef[];
  /** When the affected scope is unknown, close every compile binding. */
  allSources: boolean;
  roleIds?: readonly string[];
  projectRoot?: string;
}

export type CompileInvalidationHook = (event: CompileInvalidationEvent) => void;

export interface CompileSourceInvalidationFact {
  connectionId: string;
  sourceName: string;
  sequence: number;
  invalidatedAt: string;
  reason: string;
  kind: CompileInvalidationKind;
}

export interface CompileInvalidationLedgerFile {
  version: 1;
  sequence: number;
  globalSequence: number;
  globalInvalidatedAt: string | null;
  globalReason: string | null;
  sources: Record<string, CompileSourceInvalidationFact>;
  /** roleId + "\0" + sourceKey → acknowledged (sourceSequence, globalSequence). */
  acks: Record<string, { sourceSequence: number; globalSequence: number }>;
}

function emptyLedger(): CompileInvalidationLedgerFile {
  return {
    version: 1,
    sequence: 0,
    globalSequence: 0,
    globalInvalidatedAt: null,
    globalReason: null,
    sources: {},
    acks: {}
  };
}

export function compileInvalidationSourceKey(connectionId: string, sourceName: string): string {
  return `${connectionId.trim()}::${sourceName.trim()}`;
}

function ackKey(roleId: string, connectionId: string, sourceName: string): string {
  return `${roleId.trim()}\u0000${compileInvalidationSourceKey(connectionId, sourceName)}`;
}

let ledger: CompileInvalidationLedgerFile = emptyLedger();
let ledgerProjectRoot: string | null = null;
let persistQueued = false;
let persistChain: Promise<void> = Promise.resolve();

const hooks = new Set<CompileInvalidationHook>();

function nowIso(now?: () => number): string {
  return new Date((now ?? Date.now)()).toISOString();
}

function normalizeSources(sources: readonly CompileSourceRef[] | undefined): CompileSourceRef[] {
  const seen = new Set<string>();
  const result: CompileSourceRef[] = [];
  for (const source of sources ?? []) {
    if (!source || typeof source.connectionId !== "string" || typeof source.sourceName !== "string") continue;
    const connectionId = source.connectionId.trim();
    const sourceName = source.sourceName.trim();
    if (!connectionId || !sourceName) continue;
    const key = compileInvalidationSourceKey(connectionId, sourceName);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ connectionId, sourceName });
  }
  return result;
}

/** Register a synchronous invalidation hook (T4 write barrier / sequence plug-in). */
export function registerCompileInvalidationHook(hook: CompileInvalidationHook): () => void {
  hooks.add(hook);
  return () => hooks.delete(hook);
}

export function hasCompileInvalidationHooks(): boolean {
  return hooks.size > 0;
}

/** Current monotonic sequence. Never decreases within a process or across persisted reloads. */
export function getCompileInvalidationSequence(): number {
  return ledger.sequence;
}

export function getCompileGlobalInvalidationSequence(): number {
  return ledger.globalSequence;
}

function schedulePersist(projectRoot?: string): void {
  if (projectRoot) ledgerProjectRoot = projectRoot;
  if (!ledgerProjectRoot || persistQueued) return;
  persistQueued = true;
  queueMicrotask(() => {
    persistQueued = false;
    persistChain = persistChain
      .then(() => flushCompileInvalidationLedger(ledgerProjectRoot ?? undefined))
      .catch(() => undefined);
  });
}

/**
 * Synchronous invalidation entry point (T4 write barrier).
 *
 * Marks the affected sources invalidated and raises the monotonic sequence
 * BEFORE the write becomes visible. Hook invocation is synchronous and every
 * hook failure is isolated so a faulty observer can never block a write.
 */
export function notifyCompileDependencyChanging(input: {
  kind?: CompileInvalidationKind;
  reason: string;
  sources?: readonly CompileSourceRef[];
  allSources?: boolean;
  roleIds?: readonly string[];
  projectRoot?: string;
  at?: string;
  now?: () => number;
}): CompileInvalidationEvent {
  const sequence = ledger.sequence + 1;
  ledger.sequence = sequence;
  const sources = normalizeSources(input.sources);
  const allSources = input.allSources === true || (sources.length === 0 && input.allSources !== false);
  const at = input.at ?? nowIso(input.now);
  if (allSources) {
    ledger.globalSequence = sequence;
    ledger.globalInvalidatedAt = at;
    ledger.globalReason = input.reason;
  }
  for (const source of sources) {
    const key = compileInvalidationSourceKey(source.connectionId, source.sourceName);
    ledger.sources[key] = {
      connectionId: source.connectionId,
      sourceName: source.sourceName,
      sequence,
      invalidatedAt: at,
      reason: input.reason,
      kind: input.kind ?? "other"
    };
  }
  schedulePersist(input.projectRoot);
  const event: CompileInvalidationEvent = Object.freeze({
    kind: input.kind ?? "other",
    reason: input.reason,
    sequence,
    at,
    sources: Object.freeze(sources.map((source) => Object.freeze({ ...source }))),
    allSources,
    ...(input.roleIds ? { roleIds: Object.freeze([...input.roleIds]) } : {}),
    ...(input.projectRoot ? { projectRoot: input.projectRoot } : {})
  });
  for (const hook of hooks) {
    try {
      hook(event);
    } catch {
      // Hooks are observers; they must never break the write path.
    }
  }
  return event;
}

/**
 * Invalidate every persisted compile confirmation touching the given concrete
 * sources. Never guesses: an empty source list with `allSources: true` closes
 * every compile binding instead of silently skipping.
 */
export function invalidateCompileDisclosuresForSources(
  sources: readonly CompileSourceRef[],
  options: {
    reason: string;
    kind?: CompileInvalidationKind;
    projectRoot?: string;
    roleIds?: readonly string[];
    at?: string;
    now?: () => number;
  }
): { sequence: number; sourceKeys: string[]; allSources: boolean } {
  const normalized = normalizeSources(sources);
  // An empty/unresolvable affected set never becomes a silent no-op: it closes
  // every compile binding instead.
  const allSources = normalized.length === 0;
  const event = notifyCompileDependencyChanging({
    kind: options.kind ?? "other",
    reason: options.reason,
    sources: normalized,
    allSources,
    roleIds: options.roleIds,
    projectRoot: options.projectRoot,
    at: options.at,
    now: options.now
  });
  return {
    sequence: event.sequence,
    sourceKeys: normalized.map((source) => compileInvalidationSourceKey(source.connectionId, source.sourceName)),
    allSources
  };
}

/** Close every compile binding when the affected scope cannot be enumerated. */
export function invalidateAllCompileDisclosures(options: {
  reason: string;
  kind?: CompileInvalidationKind;
  projectRoot?: string;
  at?: string;
  now?: () => number;
}): CompileInvalidationEvent {
  return notifyCompileDependencyChanging({
    kind: options.kind ?? "other",
    reason: options.reason,
    sources: [],
    allSources: true,
    projectRoot: options.projectRoot,
    at: options.at,
    now: options.now
  });
}

export function getCompileSourceInvalidationFact(
  connectionId: string,
  sourceName: string
): CompileSourceInvalidationFact | undefined {
  return ledger.sources[compileInvalidationSourceKey(connectionId, sourceName)];
}

export type CompileInvalidationCheck =
  | { valid: true }
  | { valid: false; reason: string; sequence: number };

/**
 * Check whether a role's persisted confirmation for one source is still valid
 * against the recorded invalidation facts.
 */
export function checkCompileConfirmationInvalidation(input: {
  roleId: string;
  connectionId: string;
  sourceName: string;
  confirmedAt: string;
}): CompileInvalidationCheck {
  // The acknowledgement sequence is authoritative: a confirmation written
  // after a barrier acknowledges the current sequence; an older confirmation
  // does not cover it and fails closed. No timestamp comparison is needed
  // (and clock granularity could otherwise misclassify a same-millisecond
  // re-confirmation that happened strictly after the invalidation barrier).
  return evaluateCompileInvalidationAck(input);
}

function evaluateCompileInvalidationAck(input: {
  roleId: string;
  connectionId: string;
  sourceName: string;
}): { valid: true } | { valid: false; reason: string; sequence: number } {
  const fact = getCompileSourceInvalidationFact(input.connectionId, input.sourceName);
  const ack = ledger.acks[ackKey(input.roleId, input.connectionId, input.sourceName)];
  if (fact && (ack?.sourceSequence ?? 0) < fact.sequence) {
    return { valid: false, reason: `source_invalidated:${fact.reason}`, sequence: fact.sequence };
  }
  if (ledger.globalSequence > 0 && (ack?.globalSequence ?? 0) < ledger.globalSequence) {
    return {
      valid: false,
      reason: `invalidated:${ledger.globalReason ?? "all_sources"}`,
      sequence: ledger.globalSequence
    };
  }
  return { valid: true };
}

/**
 * Acknowledge the current invalidation sequences when a role's source is
 * explicitly re-confirmed. Called inside the same controlled write transaction
 * as the persisted confirmation record.
 */
export function acknowledgeCompileSourceConfirmation(input: {
  roleId: string;
  connectionId: string;
  sourceName: string;
  projectRoot?: string;
}): void {
  const fact = getCompileSourceInvalidationFact(input.connectionId, input.sourceName);
  ledger.acks[ackKey(input.roleId, input.connectionId, input.sourceName)] = {
    sourceSequence: fact?.sequence ?? 0,
    globalSequence: ledger.globalSequence
  };
  schedulePersist(input.projectRoot);
}

export function clearCompileSourceAcknowledgment(input: {
  roleId: string;
  connectionId: string;
  sourceName: string;
  projectRoot?: string;
}): void {
  delete ledger.acks[ackKey(input.roleId, input.connectionId, input.sourceName)];
  schedulePersist(input.projectRoot);
}

// ─── Role selector helpers ──────────────────────────────────────────────────

export interface CompileScopedRoleShape {
  allow?: {
    connections?: string[];
    source_scope?: string;
    tableSelectors?: Array<{
      connection?: string;
      schema?: string;
      names?: string[];
      prefix?: string;
      row_access?: string;
      row_policy?: unknown;
    }>;
  };
}

export type CompileRoleAffectedSources =
  | { enumerable: true; sources: CompileSourceRef[] }
  | { enumerable: false; reason: string };

/**
 * Enumerate the concrete `(connectionId, sourceName)` pairs a role selector
 * touches. Prefix / missing-connection / wildcard / catalog_bound shapes cannot
 * be enumerated exactly and report `enumerable: false` (callers close all
 * compile bindings instead of guessing).
 */
export function compileSourcesOfRoleSelectors(role: CompileScopedRoleShape | undefined | null): CompileRoleAffectedSources {
  const allow = role?.allow;
  if (!allow) return { enumerable: true, sources: [] };
  if (allow.source_scope === "catalog_bound") {
    return { enumerable: false, reason: "catalog_bound_scope_unenumerable" };
  }
  const sources: CompileSourceRef[] = [];
  const seen = new Set<string>();
  for (const selector of allow.tableSelectors ?? []) {
    if (!selector || typeof selector !== "object") continue;
    if (selector.prefix !== undefined) {
      return { enumerable: false, reason: "prefix_selector_unenumerable" };
    }
    if (!Array.isArray(selector.names)) {
      return { enumerable: false, reason: "selector_names_missing" };
    }
    const connectionId = typeof selector.connection === "string" ? selector.connection.trim() : "";
    if (!connectionId || connectionId === "*") {
      return { enumerable: false, reason: "selector_connection_unenumerable" };
    }
    for (const rawName of selector.names) {
      const sourceName = typeof rawName === "string" ? rawName.trim() : "";
      if (!sourceName || sourceName.includes("*")) {
        return { enumerable: false, reason: "selector_name_unenumerable" };
      }
      const key = compileInvalidationSourceKey(connectionId, sourceName);
      if (seen.has(key)) continue;
      seen.add(key);
      sources.push({ connectionId, sourceName });
    }
  }
  return { enumerable: true, sources };
}

/** Invalidate the sources touched by a mutated role, or all when unenumerable. */
export function invalidateCompileDisclosuresForRoleMutation(
  role: CompileScopedRoleShape | undefined | null,
  reason: string,
  options: { kind?: CompileInvalidationKind; projectRoot?: string } = {}
): CompileInvalidationEvent {
  const affected = compileSourcesOfRoleSelectors(role);
  if (!affected.enumerable) {
    return invalidateAllCompileDisclosures({
      reason: `${reason}:${affected.reason}`,
      kind: options.kind ?? "role_write",
      projectRoot: options.projectRoot
    });
  }
  return notifyCompileDependencyChanging({
    kind: options.kind ?? "role_write",
    reason,
    sources: affected.sources,
    allSources: false,
    projectRoot: options.projectRoot
  });
}

// ─── Persistence ────────────────────────────────────────────────────────────

export function getCompileInvalidationLedgerSnapshot(): CompileInvalidationLedgerFile {
  return {
    ...ledger,
    sources: { ...ledger.sources },
    acks: Object.fromEntries(Object.entries(ledger.acks).map(([key, value]) => [key, { ...value }]))
  };
}

export function setCompileInvalidationProjectRoot(projectRoot: string | undefined): void {
  if (projectRoot) ledgerProjectRoot = projectRoot;
}

export async function loadCompileInvalidationLedger(projectRoot: string): Promise<CompileInvalidationLedgerFile> {
  ledgerProjectRoot = projectRoot;
  const filePath = path.join(projectRoot, COMPILE_INVALIDATION_LEDGER_REL);
  try {
    const raw = await readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as Partial<CompileInvalidationLedgerFile>;
    if (parsed && parsed.version === 1 && typeof parsed.sequence === "number" && Number.isFinite(parsed.sequence)) {
      const loaded: CompileInvalidationLedgerFile = {
        version: 1,
        sequence: Math.max(ledger.sequence, parsed.sequence),
        globalSequence: Math.max(ledger.globalSequence, typeof parsed.globalSequence === "number" ? parsed.globalSequence : 0),
        globalInvalidatedAt: typeof parsed.globalInvalidatedAt === "string" ? parsed.globalInvalidatedAt : null,
        globalReason: typeof parsed.globalReason === "string" ? parsed.globalReason : null,
        sources: {},
        acks: {}
      };
      for (const [key, value] of Object.entries(parsed.sources ?? {})) {
        if (!value || typeof value !== "object") continue;
        const fact = value as Partial<CompileSourceInvalidationFact>;
        if (
          typeof fact.connectionId !== "string" ||
          typeof fact.sourceName !== "string" ||
          typeof fact.sequence !== "number" ||
          typeof fact.invalidatedAt !== "string" ||
          typeof fact.reason !== "string"
        ) {
          continue;
        }
        const existing = ledger.sources[key];
        if (!existing || existing.sequence <= fact.sequence) {
          loaded.sources[key] = {
            connectionId: fact.connectionId,
            sourceName: fact.sourceName,
            sequence: fact.sequence,
            invalidatedAt: fact.invalidatedAt,
            reason: fact.reason,
            kind: (typeof fact.kind === "string" ? fact.kind : "other") as CompileInvalidationKind
          };
        }
      }
      for (const [key, value] of Object.entries(parsed.acks ?? {})) {
        if (!value || typeof value !== "object") continue;
        const ack = value as { sourceSequence?: unknown; globalSequence?: unknown };
        if (typeof ack.sourceSequence !== "number" || typeof ack.globalSequence !== "number") continue;
        const existing = ledger.acks[key];
        loaded.acks[key] = {
          sourceSequence: Math.max(existing?.sourceSequence ?? 0, ack.sourceSequence),
          globalSequence: Math.max(existing?.globalSequence ?? 0, ack.globalSequence)
        };
      }
      ledger = loaded;
    }
  } catch {
    // Missing / corrupt ledger: keep the in-memory fail-closed state as-is.
  }
  return getCompileInvalidationLedgerSnapshot();
}

export async function flushCompileInvalidationLedger(projectRoot?: string): Promise<void> {
  const root = projectRoot ?? ledgerProjectRoot;
  if (!root) return;
  await persistChain;
  const filePath = path.join(root, COMPILE_INVALIDATION_LEDGER_REL);
  const content = JSON.stringify(getCompileInvalidationLedgerSnapshot());
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, content, { encoding: "utf-8", mode: 0o600 });
  await rename(tempPath, filePath);
}

/** Test-only reset of the process-local invalidation registry. */
export function resetCompileInvalidationStateForTests(): void {
  ledger = emptyLedger();
  ledgerProjectRoot = null;
  persistQueued = false;
  persistChain = Promise.resolve();
  hooks.clear();
}
