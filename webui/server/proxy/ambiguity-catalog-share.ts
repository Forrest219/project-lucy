/**
 * REQ-0173 T01 — bounded same-generation sharing (singleflight) for the
 * lucy_query / lucy_read_source ambiguity catalog.
 *
 * Contracts:
 *   - REQ-0173 §「MCP 目录权威来源」「发布证明的就绪条件」「同代共享与授权交接」
 *     (`docs/specs/lucy-20261202-runtime-work-deduplication-spec.md`)
 *   - REQ-0172 B-2 proof provider: `webui/server/publish-authority.ts`
 *
 * AUTHORITY DISCIPLINE
 * --------------------
 * A shared catalog is admissible ONLY while the whole chain is positively
 * verified: durable publish proof (committed attempt + activated release +
 * serving generation) AND a real fence-management answer for the covered
 * content root. The share key binds {project, content root, generation,
 * manifest digest}. TTL, mtime, watchers, `sourceMapVersion`, or a bare
 * permission revision are NEVER accepted as authority: when the proof is
 * missing, unavailable, or unmanaged, every request takes the strict current
 * read. Shared facts carry NO authorization — each request still filters the
 * candidate set through its own current grant.
 *
 * LIFECYCLE DISCIPLINE
 * --------------------
 * The table is bounded and keyed by the exact proof. A build leaves the
 * in-flight table (instance-compared, so a late drop never removes a newer
 * same-key rebuild) when its verification is lost: build failure,
 * digest/blob loss, authority change at completion, or the ORIGINAL
 * request's deadline. A caller's own signal-abort ends ONLY its own wait
 * (REQ-0173: 调用方取消只结束本次等待) — the build keeps serving the
 * remaining subscribers. A dropped build rejects its shared promise with a
 * typed `ShareBuildDroppedError`; every waiter then takes its OWN strict
 * fallback. No drop ever cancels an unrelated request.
 *
 * PROCESS BOUNDARY
 * --------------------
 * Authorization comes from the caller's CURRENT data-plane snapshot
 * (`effectivePermissions`); this module never calls a control-plane channel
 * for a normal query and never reads role/template state.
 */

import { parse as parseYaml } from "yaml";
import {
  assessPublishReuse,
  comparePublishAuthority,
  expectationFromProof,
  readVerifiedCoveredBytes,
  type PublishAuthorityExpectation,
  type PublishAuthorityProof,
  type PublishAuthorityReadOptions,
  type PublishFenceManagementVerifier,
  type PublishReuseAssessment
} from "../publish-authority.js";
import type { ContentPaths } from "../paths.js";
import {
  collectAmbiguityFacts,
  loadAmbiguityCatalogFromDir,
  type AmbiguityCatalog,
  type ParsedCatalogEntry
} from "./query-guardrails.js";

// ─── digest-verified build ──────────────────────────────────────────────────

/**
 * Build the catalog from the proof's covered inputs only. Every byte is
 * validated against the proven digest before parsing; a proven-absent marker
 * is not a file (distinct from an unreadable one); any missing/mismatched
 * blob or unexpected path returns null so the caller falls back to the
 * strict current read — partial or unverified input never produces a shared
 * catalog.
 */
export async function buildAmbiguityCatalogFromAuthorityProof(
  projectRoot: string,
  proof: PublishAuthorityProof
): Promise<AmbiguityCatalog | null> {
  const entries: ParsedCatalogEntry[] = [];
  const logicalPaths = Object.keys(proof.coveredFiles)
    .filter((logical) => logical.startsWith("semantic-layer/") && logical.endsWith(".yaml"))
    .sort((left, right) => left.localeCompare(right));
  for (const logical of logicalPaths) {
    const read = await readVerifiedCoveredBytes(projectRoot, proof, logical);
    if (read.state === "unknown_path") return null; // proof map shifted mid-build
    if (read.state === "unavailable") return null; // blob lost / bytes mismatch
    if (read.state === "absent") continue; // proven absent — contributes no facts
    const relative = logical.slice("semantic-layer/".length);
    if (relative.split("/").includes("node_modules")) continue;
    let parsed: unknown;
    try {
      parsed = parseYaml(read.bytes.toString("utf8"));
    } catch {
      // REQ-0282 §3.2.3 — verified bytes that do not parse cannot produce a
      // shared catalog; the caller takes the strict path, which fails closed.
      return null;
    }
    entries.push({ relative, parsed });
  }
  return collectAmbiguityFacts(entries);
}

// ─── share key ──────────────────────────────────────────────────────────────

/** 共享键绑定项目、内容根、发布代次与清单摘要（REQ-0173 §同代共享）。 */
export function ambiguityShareKeyOf(expectation: PublishAuthorityExpectation): string {
  return [
    expectation.instanceId,
    expectation.contentRootId,
    String(expectation.generation),
    expectation.manifestDigest
  ].join(":");
}

// ─── bounded singleflight table ─────────────────────────────────────────────

/** Bounded: at most this many builds (pending or ready) remembered at once. */
const MAX_SHARE_ENTRIES = 8;

export type ShareBuildDropReason =
  | "build_failed"
  | "authority_changed_at_completion"
  | "deadline";

/** Typed abandonment: waiters distinguish "build dropped" from their own cancellation. */
export class ShareBuildDroppedError extends Error {
  readonly detail: ShareBuildDropReason;
  constructor(detail: ShareBuildDropReason) {
    super(`shared ambiguity catalog build dropped: ${detail}`);
    this.name = "ShareBuildDroppedError";
    this.detail = detail;
  }
}

interface ShareEntry {
  readonly expectation: PublishAuthorityExpectation;
  /** Set synchronously just before `promise` resolves. */
  ready: AmbiguityCatalog | null;
  readonly promise: Promise<AmbiguityCatalog>;
  readonly resolveBuild: (catalog: AmbiguityCatalog) => void;
  readonly rejectBuild: (error: Error) => void;
}

export type ShareJoinOutcome =
  | { readonly state: "shared"; readonly catalog: AmbiguityCatalog }
  /** The pinned proof is no longer current or the build was dropped: take the strict path. */
  | { readonly state: "stale" }
  /** Sharing itself was impossible (bounds): take the strict path. */
  | { readonly state: "unavailable" }
  /** This waiter's own signal/deadline fired: only this wait ended. */
  | { readonly state: "cancelled" };

export interface ShareTableCounters {
  buildsStarted: number;
  buildsCompleted: number;
  completedHits: number;
  joinsWaited: number;
  drops: number;
  cancelledWaits: number;
  strictFallbacks: number;
}

type WaitLimits = { signal?: AbortSignal; deadlineMs?: number; now: () => number };

function raceEntry(
  entry: ShareEntry,
  limits: WaitLimits
): Promise<
  | { kind: "ok"; catalog: AmbiguityCatalog }
  | { kind: "dropped"; reason: ShareBuildDropReason }
  | { kind: "cancelled"; reason: "aborted" | "deadline" }
> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const cleanup = () => {
      limits.signal?.removeEventListener("abort", onAbort);
      if (timer !== undefined) clearTimeout(timer);
    };
    const finish = (outcome: Parameters<typeof resolve>[0]) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };
    const onAbort = () => finish({ kind: "cancelled", reason: "aborted" });
    const remaining = limits.deadlineMs === undefined
      ? undefined
      : Math.max(0, limits.deadlineMs - limits.now());
    if (limits.signal?.aborted) {
      finish({ kind: "cancelled", reason: "aborted" });
      return;
    }
    if (remaining !== undefined && remaining <= 0) {
      finish({ kind: "cancelled", reason: "deadline" });
      return;
    }
    limits.signal?.addEventListener("abort", onAbort, { once: true });
    if (remaining !== undefined) {
      timer = setTimeout(() => finish({ kind: "cancelled", reason: "deadline" }), remaining);
      timer.unref?.();
    }
    entry.promise.then(
      (catalog) => finish({ kind: "ok", catalog }),
      (error: unknown) =>
        finish({
          kind: "dropped",
          reason: error instanceof ShareBuildDroppedError ? error.detail : "build_failed"
        })
    );
  });
}

/**
 * The same-generation share table. `join` checks out synchronously (register
 * → insert within one event turn), so concurrent callers can never both
 * start a build for one key.
 */
export class AmbiguityCatalogShareTable {
  private readonly entries = new Map<string, ShareEntry>();
  private readonly counterState: ShareTableCounters = {
    buildsStarted: 0,
    buildsCompleted: 0,
    completedHits: 0,
    joinsWaited: 0,
    drops: 0,
    cancelledWaits: 0,
    strictFallbacks: 0
  };

  counters(): Readonly<ShareTableCounters> {
    return { ...this.counterState };
  }

  noteStrictFallback(): void {
    this.counterState.strictFallbacks += 1;
  }

  /** Tests only: forget every remembered build (e.g. between fixture generations). */
  reset(): void {
    this.entries.clear();
  }

  size(): number {
    return this.entries.size;
  }

  async join(input: {
    expectation: PublishAuthorityExpectation;
    /** ordinary requests may reuse a completed build; recovery entries join in-flight builds only. */
    allowCompleted: boolean;
    build: () => Promise<AmbiguityCatalog | null>;
    /** Re-read + re-verify the CURRENT authority against the pinned expectation. */
    confirmAtCompletion: () => Promise<boolean>;
    signal?: AbortSignal;
    deadlineMs?: number;
    now: () => number;
  }): Promise<ShareJoinOutcome> {
    const key = ambiguityShareKeyOf(input.expectation);
    // ── synchronous checkout: from lookup to insert there is no await.
    let entry = this.entries.get(key) ?? null;
    if (entry?.ready) {
      if (input.allowCompleted) {
        this.counterState.completedHits += 1;
        // LRU refresh: a completed hit moves the entry to the back.
        this.entries.delete(key);
        this.entries.set(key, entry);
        return { state: "shared", catalog: entry.ready };
      }
      // Recovery entries bypass the completed cache; this key is rebuilt.
      this.entries.delete(key);
      entry = null;
    }
    let isOwner = false;
    if (!entry) {
      if (this.entries.size >= MAX_SHARE_ENTRIES && !this.evictOldestReady()) {
        return { state: "unavailable" };
      }
      isOwner = true;
      this.counterState.buildsStarted += 1;
      entry = this.createEntry(key, input);
    } else {
      this.counterState.joinsWaited += 1;
    }
    // ── end of the synchronous window; below this point only waiting.
    const awaited = await raceEntry(entry, {
      signal: input.signal,
      deadlineMs: input.deadlineMs,
      now: input.now
    });
    if (awaited.kind === "cancelled") {
      this.counterState.cancelledWaits += 1;
      if (isOwner && awaited.reason === "deadline") {
        // The ORIGINAL request's deadline bounds the whole build: drop the
        // entry; subscribers each fall back to their own strict read.
        this.drop(entry, new ShareBuildDroppedError("deadline"));
      }
      // A caller's signal-abort ends ONLY its own wait — the build keeps
      // serving the remaining subscribers.
      return { state: "cancelled" };
    }
    if (awaited.kind === "dropped") {
      // The whole build was abandoned on the ORIGINATING request's deadline;
      // for that originator the outcome is its own budget-expired feedback,
      // not a fresh strict read past its deadline (REQ-0173: 仍受原请求截止限制).
      if (isOwner && awaited.reason === "deadline") {
        this.counterState.cancelledWaits += 1;
        return { state: "cancelled" };
      }
      // The build is gone and this waiter's OWN budget is already exhausted —
      // same existing feedback rather than a strict read beyond the budget.
      if (input.deadlineMs !== undefined && input.now() >= input.deadlineMs) {
        this.counterState.cancelledWaits += 1;
        return { state: "cancelled" };
      }
      return { state: "stale" };
    }
    return { state: "shared", catalog: awaited.catalog };
  }

  private createEntry(
    key: string,
    input: {
      expectation: PublishAuthorityExpectation;
      build: () => Promise<AmbiguityCatalog | null>;
      confirmAtCompletion: () => Promise<boolean>;
      deadlineMs?: number;
      now: () => number;
    }
  ): ShareEntry {
    let resolveBuild!: (catalog: AmbiguityCatalog) => void;
    let rejectBuild!: (error: Error) => void;
    const promise = new Promise<AmbiguityCatalog>((resolvePromise, rejectPromise) => {
      resolveBuild = resolvePromise;
      rejectBuild = rejectPromise;
    });
    // Absorb rejections for waiters that already left; each waiter has its
    // own rejection handler through `raceEntry`.
    promise.catch(() => undefined);
    const entry: ShareEntry = {
      expectation: input.expectation,
      ready: null,
      promise,
      resolveBuild,
      rejectBuild
    };
    this.entries.set(key, entry);
    void this.executeBuild(entry, input).catch(() => undefined);
    return entry;
  }

  private async executeBuild(
    entry: ShareEntry,
    input: {
      build: () => Promise<AmbiguityCatalog | null>;
      confirmAtCompletion: () => Promise<boolean>;
      deadlineMs?: number;
      now: () => number;
    }
  ): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const remaining = input.deadlineMs === undefined
      ? undefined
      : Math.max(0, input.deadlineMs - input.now());
    if (remaining !== undefined && remaining <= 0) {
      this.drop(entry, new ShareBuildDroppedError("deadline"));
      return;
    }
    if (remaining !== undefined) {
      timer = setTimeout(() => this.drop(entry, new ShareBuildDroppedError("deadline")), remaining);
      timer.unref?.();
    }
    try {
      let catalog: AmbiguityCatalog | null = null;
      try {
        catalog = await input.build();
      } catch {
        catalog = null;
      }
      if (catalog === null) {
        this.drop(entry, new ShareBuildDroppedError("build_failed"));
        return;
      }
      // 共享构建在回填前必须复核同一已验证证据 (REQ-0173 §核心流程)。
      let stillCurrent = false;
      try {
        stillCurrent = await input.confirmAtCompletion();
      } catch {
        stillCurrent = false;
      }
      if (!stillCurrent) {
        this.drop(entry, new ShareBuildDroppedError("authority_changed_at_completion"));
        return;
      }
      entry.ready = catalog;
      entry.resolveBuild(catalog);
      this.counterState.buildsCompleted += 1;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  /** Instance-compared removal: a late drop never removes a newer same-key rebuild. */
  private drop(entry: ShareEntry, error: ShareBuildDroppedError): void {
    const key = ambiguityShareKeyOf(entry.expectation);
    if (this.entries.get(key) !== entry) return;
    this.entries.delete(key);
    this.counterState.drops += 1;
    entry.rejectBuild(error);
  }

  /** Evict the oldest READY entry; false when every remembered build is still pending. */
  private evictOldestReady(): boolean {
    for (const [key, entry] of this.entries) {
      if (entry.ready) {
        this.entries.delete(key);
        return true;
      }
    }
    return false;
  }
}

const defaultShareTable = new AmbiguityCatalogShareTable();

// ─── resolution orchestration ───────────────────────────────────────────────

export interface GuardCatalogResolution {
  readonly catalog: AmbiguityCatalog;
  readonly provenance: "shared" | "strict";
  /**
   * The pinned expectation behind a shared resolution; `null` for strict
   * reads (nothing shared — nothing to confirm).
   */
  readonly expectation: PublishAuthorityExpectation | null;
  /**
   * Re-read the CURRENT authority (+ fence management) and bind it to the
   * pinned expectation. Called before the decision is published/forwarded;
   * `false` discards the computed hints/alias choices/rewrites and routes
   * the caller to a strict revalidation from the original args. Strict
   * reads were built from current facts, so they always confirm.
   */
  confirmCurrent: () => Promise<boolean>;
  /**
   * REQ-0282 §3.2.3 — set when the strict current read could not produce a
   * coherent catalog (partial file read, YAML syntax error, invalid top-level
   * shape). Table-touching tools must fail closed with a redacted
   * `semantic_catalog_unavailable`.
   */
  readonly integrityError?: string;
}

export type GuardCatalogOutcome =
  | GuardCatalogResolution
  | { readonly cancelled: true };

export interface ResolveAmbiguityCatalogOptions {
  /** ordinary: completed hits allowed; afterRecovery: in-flight joins only. */
  scope: "ordinary" | "afterRecovery";
  projectRoot: string;
  semanticLayerDir: string;
  contentPaths?: ContentPaths;
  signal?: AbortSignal;
  /** Absolute budget deadline (monotonic ms) shared by waiters and the build. */
  deadlineMs?: number;
  now?: () => number;
  /**
   * Fence-management verifier handed to the REAL authority assessment.
   * Absent in production today — no proven immutable content fence producer
   * exists — so the real path always reports reuse disabled and every
   * request stays strict. A future fence owner wires this seam with real
   * evidence; it is never manufactured here.
   */
  verifyManagedContentFence?: PublishFenceManagementVerifier;
  // ── test seams: production never injects these. ──────────────────────────
  assessReuse?: (
    projectRoot: string,
    options?: PublishAuthorityReadOptions & {
      verifyManagedContentFence?: PublishFenceManagementVerifier;
    }
  ) => Promise<PublishReuseAssessment>;
  buildVerifiedCatalog?: (
    projectRoot: string,
    proof: PublishAuthorityProof
  ) => Promise<AmbiguityCatalog | null>;
  loadStrictCatalog?: (semanticLayerDir: string) => Promise<AmbiguityCatalog>;
  shareTable?: AmbiguityCatalogShareTable;
}

const defaultNow = (): number => performance.now();

/**
 * Resolve the catalog for one guarded MCP call.
 *
 * Order: current publish-authority assessment → when reuse is positively
 * enabled, join or start the same-generation build (digest-verified bytes
 * only) → any failure to prove or to wait abandons the build and falls back
 * to the strict current read. Unavailable / unknown / unmanaged all route
 * to the strict path; the fallback never fabricates readiness.
 */
export async function resolveAmbiguityCatalogForGuard(
  options: ResolveAmbiguityCatalogOptions
): Promise<GuardCatalogOutcome> {
  const now = options.now ?? defaultNow;
  const table = options.shareTable ?? defaultShareTable;
  const loadStrict = options.loadStrictCatalog ?? loadAmbiguityCatalogFromDir;
  const buildVerified = options.buildVerifiedCatalog ?? buildAmbiguityCatalogFromAuthorityProof;
  const assessRead: (
    projectRoot: string,
    options?: PublishAuthorityReadOptions & {
      verifyManagedContentFence?: PublishFenceManagementVerifier;
    }
  ) => Promise<PublishReuseAssessment> = options.assessReuse ?? assessPublishReuse;
  // An injected verifier belongs to this caller. Do not promote its answers
  // to the process-wide default or wrap the default twice.
  const assess = (projectRoot: string): Promise<PublishReuseAssessment> => {
    const verifier = options.verifyManagedContentFence ?? defaultFenceVerifier;
    return assessRead(projectRoot, {
      ...(options.contentPaths ? { contentPaths: options.contentPaths } : {}),
      ...(verifier ? { verifyManagedContentFence: verifier } : {})
    });
  };

  const strictDecision = async (): Promise<GuardCatalogResolution> => {
    table.noteStrictFallback();
    let catalog: AmbiguityCatalog;
    try {
      catalog = await loadStrict(options.semanticLayerDir);
    } catch (error) {
      const detail = error && typeof error === "object" && "detail" in error
        ? String((error as { detail?: unknown }).detail)
        : "catalog_partial_load_error";
      return {
        catalog: { sources: [], aliases: [], aggregatedMeasures: [] },
        provenance: "strict",
        expectation: null,
        confirmCurrent: async () => true,
        integrityError: detail
      };
    }
    return {
      catalog,
      provenance: "strict",
      expectation: null,
      confirmCurrent: async () => true
    };
  };

  const reconfirm = async (expectation: PublishAuthorityExpectation): Promise<boolean> => {
    let reappraisal: PublishReuseAssessment;
    try {
      reappraisal = await assess(options.projectRoot);
    } catch {
      return false;
    }
    if (!reappraisal.reuse.enabled) return false;
    return comparePublishAuthority(reappraisal.verdict, expectation) === "match";
  };

  let assessment: PublishReuseAssessment;
  try {
    assessment = await assess(options.projectRoot);
  } catch {
    return strictDecision();
  }
  if (assessment.verdict.state !== "proven" || !assessment.reuse.enabled) {
    return strictDecision();
  }

  const proof = assessment.verdict;
  const expectation = expectationFromProof(proof);
  const join = await table.join({
    expectation,
    allowCompleted: options.scope === "ordinary",
    build: () => buildVerified(options.projectRoot, proof),
    confirmAtCompletion: () => reconfirm(expectation),
    signal: options.signal,
    deadlineMs: options.deadlineMs,
    now
  });
  if (join.state === "cancelled") return { cancelled: true };
  // 失败、丢弃、旧代或不可共享：各自走严格当前读取，结果互不影响。
  if (join.state !== "shared") return strictDecision();
  return {
    catalog: join.catalog,
    provenance: "shared",
    expectation,
    confirmCurrent: () => reconfirm(expectation)
  };
}

// ─── test hooks ─────────────────────────────────────────────────────────────

/** Process-wide default table counters (diagnostics + local evidence). */
export function readAmbiguityCatalogShareCounters(): Readonly<ShareTableCounters> {
  return defaultShareTable.counters();
}

/** Tests only: drop all remembered builds (between fixture generations). */
export function resetAmbiguityCatalogShare(): void {
  defaultShareTable.reset();
  defaultFenceVerifier = undefined;
}

let defaultFenceVerifier: PublishFenceManagementVerifier | undefined;

/** Raw catalog counters are not fence cache hit rates. No verifier means strict reads. */
export function readGuardCatalogDiagnostic() {
  return {
    ...readAmbiguityCatalogShareCounters(),
    verifierAvailable: defaultFenceVerifier !== undefined
  };
}

export function fenceProofCacheKey(proof: PublishAuthorityProof): string {
  return JSON.stringify([proof.instanceId, proof.contentRootId, proof.generation, proof.manifestDigest]);
}

function proofCacheAdmissible(proof: PublishAuthorityProof): boolean {
  return Boolean(proof.instanceId && proof.contentRootId && proof.manifestDigest && Number.isFinite(proof.generation));
}

export function createSameGenerationFenceVerifier(
  live: PublishFenceManagementVerifier
): PublishFenceManagementVerifier {
  // The cache belongs to one verifier and covers only its current proof.
  // An unknown answer must not prevent the next request from retrying live.
  let cached: { root: string; key: string; answer: "managed" } | undefined;
  let revision = 0;
  return async (context) => {
    const key = proofCacheAdmissible(context.proof) ? fenceProofCacheKey(context.proof) : undefined;
    if (cached && cached.root === context.projectRoot && cached.key === key) return cached.answer;
    const attempt = ++revision;
    cached = undefined;
    const answer = await live(context);
    if (key && answer === "managed" && attempt === revision) {
      cached = { root: context.projectRoot, key, answer };
    }
    return answer;
  };
}

export function setManagedContentFenceVerifier(verifier: PublishFenceManagementVerifier | undefined): void {
  defaultFenceVerifier = verifier && createSameGenerationFenceVerifier(verifier);
}
