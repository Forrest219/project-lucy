/**
 * REQ-0171 T03 / Spec §4 — the portable `AccessStore` boundary.
 *
 * Today the single-machine authority is the LEGACY carrier set:
 *
 *   - `webui/config/access.yaml`                    (roles / agents / tokens, content version)
 *   - `.ktx-ui/audit.sqlite` · `revoked_tokens`     (durable token revocations)
 *   - `.ktx-ui/audit.sqlite` · `config_change_log`  (durable narrowing guards in summaries)
 *   - `.ktx-ui/access-recovery.json`                (durable recovery marker)
 *
 * Wave 3 (T09) swaps the carrier for WAL SQLite behind THIS SAME interface; no
 * route or ACL hot path may depend on the legacy carrier directly after that.
 *
 * Wiring contracts:
 *
 * T05 (process split `lucy-control-plane` / `lucy-mcp-proxy`):
 *   - The DATA PLANE process constructs `store.dataPlane` only. It must call
 *     `loadColdProof()` BEFORE opening 7879 traffic (Spec §3: load the full
 *     snapshot, revoked tokens and all unreleased guards first):
 *       · `{ status: "ok" }`: `putNarrowingGuard()` each `snapshot.guards[i]`
 *         in list order, seed the revocation predicate from
 *         `snapshot.revokedTokens`, compile ACL from `snapshot.raw` (exact
 *         `readAccessYaml` bytes; `version` is the REAL `readAccessYamlVersion`
 *         output, never a synthesized policy rev).
 *       · `snapshot.recovery.required === true`: keep serving ONLY the degraded
 *         deny (the existing `policy_degraded_deny` path) and call
 *         `setInMemoryRecoveryRequiredSync` so the in-memory latch matches the
 *         durable marker.
 *       · `{ status: "unavailable" }`: the authority is UNRESOLVED (distinct
 *         from an empty-but-valid set). Do NOT open for business; fail closed
 *         and surface `stage`/`reason` as `ACCESS_RECOVERY_REQUIRED`-class.
 *   - Serve business admission from the confirmed in-memory snapshot. Use
 *     the reader during cold start or explicit resynchronization.
 *   - The CONTROL PLANE process constructs `store.control` and stays the sole
 *     writer: `startupReconcile()` → `installPersistedGuards()` → serve writes
 *     via `writeConfig`. The data plane NEVER calls anything on `store.control`.
 *
 * T06 (continuous rev sync + claimed guards + 3s ACK):
 *   - The legacy content version identifies exact YAML; it is not a
 *     monotonic policy generation. T06 must prove ordered changes separately
 *     with the authority's operation and revision protocol.
 *   - Guard durability stays with the writer: guards persist inside
 *     `config_change_log.new_summary` (see `embedNarrowingGuardInSummary`), so
 *     the data plane re-proofs crashes; in-memory activation goes through
 *     `putNarrowingGuard` / `releaseNarrowingGuard` exactly as
 *     `rebuildNarrowingGuardsFromAudit` does today.
 *   - The reader holds NO filesystem locks, NO writer permit, NO supervisor
 *     signal; a crashed reader process leaves the authority byte-identical.
 */

import type { AccessRecoveryState } from "../access-recovery.js";
import type { NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import type { AccessConfigAuditIntent, AccessConfigWriteResult, AccessFile, YamlAccessConfig } from "../admin/access-config.js";
import type { ConfirmedPolicyRevision } from "./policy-revisions.js";

/** One durable `revoked_tokens` row. */
export interface RevokedTokenRecord {
  tokenHash: string;
  revokedAt: string;
  reason: string | null;
}

/**
 * The cold-proof snapshot: every authority datum a data-plane process needs to
 * open for business, captured in one consistent read.
 */
export interface AccessColdSnapshot {
  /** Validated ACL (the real `readAccessYaml` result; `users` normalized). */
  config: YamlAccessConfig;
  /** Exact bytes of `access.yaml` — feed `computeAccessConfigDigest(parse(raw))`. */
  raw: string;
  /**
   * REAL content version (`mtimeMs-sha256head`) from `readAccessYaml`. This is
   * the only bootstrap revision the legacy carrier can honestly advertise; it is
   * NOT a synthesized `policyRev` — T06 must not treat it as a monotonic
   * sequence number.
   */
  version: string;
  /** Monotonic policy revision when supplied by the WAL authority. */
  policyRev?: number;
  /** Verified canonical SHA-256 digest of `config` when supplied by the WAL authority (D171-07). */
  accessConfigDigest?: string;
  /** Exact durable commit marker, dependencies and guard watermark (WAL). */
  policyRevision?: Omit<ConfirmedPolicyRevision<never>, "state">;
  mtimeMs: number;
  /** Durable revocations; empty array is a VALID empty set (not unreadable). */
  revokedTokens: readonly RevokedTokenRecord[];
  /**
   * Active persisted narrowing guards, newest-first, duplicate `operationId`s
   * preserved — replay through `putNarrowingGuard` in list order to reproduce
   * the legacy rebuild exactly.
   */
  guards: readonly NarrowingGuard[];
  /**
   * Durable marker or pending intent state. `{ required: true }` is a known fail-closed state
   * (degraded deny), distinct from `unavailable`: the snapshot itself is intact.
   */
  recovery: AccessRecoveryState;
  /** Provenance for diagnostics and T05 wiring (no secrets). */
  authority: {
    accessYamlPath: string;
    auditDbPath: string;
    revokedTokenCount: number;
    /** Active (non-released, parseable) guards collected from the audit log. */
    guardCount: number;
    loadedAtMs: number;
  };
}

/**
 * Everything a cold snapshot proves EXCEPT the document: the committed header
 * (revision, dependencies, digest), the recovery state, the revocation list and
 * the pending guards. Verifying an expected `(version, accessConfigDigest)` needs
 * only this, so it never reads, renders, parses or digests the document.
 */
export type AccessColdProofHead = Omit<AccessColdSnapshot, "config" | "raw"> & {
  /** The committed `policy_revisions.access_config_digest` of `policyRev`. */
  accessConfigDigest: string;
};

/** Which authority stage failed a cold proof. */
export type AccessColdProofStage = "access_yaml" | "recovery_marker" | "audit_db" | "access_authority";

/**
 * Fail-closed cold-proof result. `unavailable` means the authority could not
 * be RESOLVED (missing / unreadable / corrupt): never serve permissions from
 * it. It is deliberately NOT confused with an empty-but-valid snapshot.
 */
export type AccessColdProof =
  | { status: "ok"; snapshot: AccessColdSnapshot }
  | { status: "unavailable"; stage: AccessColdProofStage; reason: string };

/** Fail-closed result of the header-only proof (`loadColdProofHead`). */
export type AccessColdProofHeadResult =
  | { status: "ok"; head: AccessColdProofHead }
  | { status: "unavailable"; stage: AccessColdProofStage; reason: string };

export type GuardIdentity = {
  operationId: string;
  writerGeneration: number;
  /** A lookup hint for the legacy audit carrier. The authority verifies the stored identity. */
  legacyAuditId?: number;
};

export type DurableGuardState =
  | { state: "pending"; guard: NarrowingGuard }
  | { state: "not_committed"; identity: GuardIdentity }
  | { state: "committed_pending_cutoff"; guard: NarrowingGuard; policyRev: number }
  | { state: "committed_and_drained"; identity: GuardIdentity; policyRev: number };

/** Typed result for read-only lookups; `ok: false` must be treated as deny. */
export type AccessReadResult<T> = { ok: true; value: T } | { ok: false; reason: string };

/**
 * Read-only data-plane face. Implementations MUST NOT initialize, repair,
 * migrate, write, lock or signal anything: no `CREATE TABLE`, no `mkdir`, no
 * file locks, no writer permit, no supervisor marker, no in-memory guard or
 * latch mutation.
 */
export interface AccessDataPlaneReader {
  /** One consistent cold read of every authority source (see header contract). */
  loadColdProof(): Promise<AccessColdProof>;
  /**
   * Optional header-only proof (D171-07 / SC-07): the same checks as
   * `loadColdProof` except the document — no `readWalAccessDocument`, render,
   * parse or digest. Callers holding an expected `(version, digest)` compare it
   * with the returned header instead of reloading the whole document.
   */
  loadColdProofHead?(): Promise<AccessColdProofHeadResult>;
  /**
   * Optional lightweight probe of the authoritative snapshot version — the same
   * string `loadColdProof().snapshot.version` would carry — WITHOUT rebuilding,
   * serializing, parsing or digesting the document. `null` = no completed
   * authority or an unsettled recovery (callers treat it as unavailable).
   */
  peekAuthorityVersion?(): Promise<string | null>;
  /** Durable revocation lookup; `ok: false` means treat the Token as revoked. */
  isTokenRevoked(tokenHash: string): Promise<AccessReadResult<boolean>>;
  /** Exact authoritative guard proof for synchronization, never on the business path. */
  readGuardState(identity: GuardIdentity): Promise<DurableGuardState | null>;
  /** Close the reader. Idempotent. */
  close(): Promise<void>;
}

export interface AccessControlStore {
  readConfig(): Promise<AccessFile>;
  readConfigVersion(): Promise<{ raw: string; version: string }>;
  /** Sole-writer audited closure (intent → write → terminal → publish). */
  writeConfig(config: YamlAccessConfig, audit?: AccessConfigAuditIntent): Promise<AccessConfigWriteResult>;
  /** Startup `access-write-recovery.json` reconcile (control plane, pre-listen). */
  startupReconcile(): Promise<void>;
  /** Restore in-memory guards from the durable audit log (control plane). */
  installPersistedGuards(): Promise<number>;
  /** Full recovery state, incl. unterminated write intents (control plane). */
  readRecoveryState(): Promise<AccessRecoveryState>;
  markRecoveryRequired(input: { reason: string; operationId?: string }): Promise<AccessRecoveryState>;
  performVerifiedRecoveryClear(expected?: {
    accessConfigDigest?: string;
    runtimePolicyDigest?: string;
  }): Promise<{ ok: boolean; reason?: string }>;
}

/** The two faces of the authority, one per process role. */
export interface AccessStore {
  dataPlane: AccessDataPlaneReader;
  control: AccessControlStore;
}
