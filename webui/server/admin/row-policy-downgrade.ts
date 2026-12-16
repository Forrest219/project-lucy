/**
 * REQ-0273 (SC-11 / SC-17 / SC-18) — Controlled downgrade maintenance window
 * with precomputed expected-digest chain, plus checkpoint & hash-chained
 * replayable revocation ledger with cutover freeze synchronization.
 *
 * Authority: docs/specs/lucy-20261215-row-policy-sql-conditions-spec.md (v0.5 §3.2, §3.7)
 */
import { createHash, randomUUID } from "node:crypto";
import { computeCandidateDigest } from "../config-digest.js";
import type { YamlAccessConfig, YamlRowPolicy } from "./access-config.js";
import {
  canConvertV2ToLegacyPredicates,
  type RowPolicyV2Shape
} from "../proxy/row-policy-sql.js";

// ── Part 1: Controlled Downgrade Maintenance Window (SC-11 / SC-17) ──────────

export interface V2PolicyScanEntry {
  roleId: string;
  selectorIndex: number;
  connection: string;
  schema: string;
  names: string[];
  convertible: boolean;
  reason?: string;
}

export interface V2PolicyScanReport {
  v2Count: number;
  convertibleCount: number;
  blockingCount: number;
  entries: V2PolicyScanEntry[];
  /** True when zero non-convertible v2 policies exist (still requires v2Count === 0 before switch). */
  canAttemptDowngrade: boolean;
  /** True only when zero v2 policies remain in persisted config. */
  readyForLegacyVersion: boolean;
  /** Supported legacy versions covered by this controlled downgrade contract. */
  supportedLegacyVersions: readonly ["v0.42.x", "v0.43.x"];
}

export function scanConfigForV2RowPolicies(config: YamlAccessConfig): V2PolicyScanReport {
  const entries: V2PolicyScanEntry[] = [];
  const roles = config.roles ?? {};
  for (const roleId of Object.keys(roles).sort()) {
    const role = roles[roleId];
    const selectors = role?.allow?.tableSelectors;
    if (!Array.isArray(selectors)) continue;
    for (let idx = 0; idx < selectors.length; idx += 1) {
      const sel = selectors[idx]!;
      const rp = sel.row_policy;
      if (!rp || typeof rp !== "object") continue;
      if (rp.version === 2 || Array.isArray(rp.any_of)) {
        const v2Shape: RowPolicyV2Shape = {
          version: 2,
          any_of: Array.isArray(rp.any_of) ? rp.any_of : [],
          ...(rp.template ? { template: rp.template } : {})
        };
        const check = canConvertV2ToLegacyPredicates(v2Shape);
        entries.push({
          roleId,
          selectorIndex: idx,
          connection: sel.connection ?? "",
          schema: sel.schema,
          names: "names" in sel ? [...sel.names] : [],
          convertible: check.convertible,
          ...(check.convertible ? {} : { reason: check.reason })
        });
      }
    }
  }
  const convertibleCount = entries.filter((e) => e.convertible).length;
  const blockingCount = entries.length - convertibleCount;
  return {
    v2Count: entries.length,
    convertibleCount,
    blockingCount,
    entries,
    canAttemptDowngrade: blockingCount === 0,
    readyForLegacyVersion: entries.length === 0,
    supportedLegacyVersions: ["v0.42.x", "v0.43.x"]
  };
}

export function configDigestForDowngrade(config: YamlAccessConfig): string {
  return computeCandidateDigest(config);
}

function deepCloneConfig(config: YamlAccessConfig): YamlAccessConfig {
  return JSON.parse(JSON.stringify(config)) as YamlAccessConfig;
}

export interface DowngradeSessionState {
  active: boolean;
  maintenanceToken: string;
  preDigest: string;
  /** Expected digest after the most recently approved step (starts at preDigest). */
  expectedCurrentDigest: string;
  /** Precomputed expected digest after all N approved conversions complete. */
  expectedPostDigest: string;
  plannedSteps: Array<{
    roleId: string;
    selectorIndex: number;
    expectedBaseDigest: string;
    expectedNextDigest: string;
  }>;
  completedSteps: number;
}

/**
 * Stateful controller enforcing Spec §3.2 three-step controlled downgrade:
 * 1) Freeze regular governance writes and record `pre_digest` (`expected_digest_0`).
 * 2) Precompute the exact expected digest chain `expected_digest_1..N` from approved
 *    lossless conversions BEFORE writing (never read unverified current state as expectedPostDigest).
 * 3) Execute each step serially with atomic CAS `currentDigest === expected_digest_{i-1}`;
 *    re-scan under the frozen window verifying `v2Count === 0` AND `currentDigest === expectedPostDigest`.
 */
export class ControlledDowngradeWindow {
  private session: DowngradeSessionState | null = null;

  isRegularWriteFrozen(): boolean {
    return this.session?.active === true;
  }

  assertRegularGovernanceWriteAllowed(): { ok: true } | { ok: false; reason: "downgrade_maintenance_write_frozen" } {
    if (this.session?.active) {
      return { ok: false, reason: "downgrade_maintenance_write_frozen" };
    }
    return { ok: true };
  }

  enterAndPlan(
    currentConfig: YamlAccessConfig
  ):
    | { ok: true; session: DowngradeSessionState; scan: V2PolicyScanReport }
    | { ok: false; reason: string; scan: V2PolicyScanReport } {
    const scan = scanConfigForV2RowPolicies(currentConfig);
    if (!scan.canAttemptDowngrade) {
      return { ok: false, reason: "downgrade_blocked_non_convertible_v2", scan };
    }
    const preDigest = configDigestForDowngrade(currentConfig);
    // Precompute deterministic expected digest chain in memory from preDigest.
    const simConfig = deepCloneConfig(currentConfig);
    let prevDigest = preDigest;
    const plannedSteps: DowngradeSessionState["plannedSteps"] = [];

    for (const entry of scan.entries) {
      const sel = simConfig.roles?.[entry.roleId]?.allow?.tableSelectors?.[entry.selectorIndex];
      if (!sel?.row_policy) {
        return { ok: false, reason: "downgrade_blocked_non_convertible_v2", scan };
      }
      const rp = sel.row_policy!;
      const conv = canConvertV2ToLegacyPredicates({
        version: 2,
        any_of: rp.any_of ?? [],
        ...(rp.template ? { template: rp.template } : {})
      });
      if (!conv.convertible) {
        return { ok: false, reason: "downgrade_blocked_non_convertible_v2", scan };
      }
      const nextPolicy: YamlRowPolicy = {
        predicates: conv.predicates,
        ...(rp.template ? { template: rp.template } : {})
      };
      sel.row_policy = nextPolicy;
      const nextDigest = configDigestForDowngrade(simConfig);
      plannedSteps.push({
        roleId: entry.roleId,
        selectorIndex: entry.selectorIndex,
        expectedBaseDigest: prevDigest,
        expectedNextDigest: nextDigest
      });
      prevDigest = nextDigest;
    }

    const session: DowngradeSessionState = {
      active: true,
      maintenanceToken: `downgrade-${randomUUID()}`,
      preDigest,
      expectedCurrentDigest: preDigest,
      expectedPostDigest: prevDigest,
      plannedSteps,
      completedSteps: 0
    };
    this.session = session;
    return { ok: true, session, scan };
  }

  applyNextStep(
    maintenanceToken: string,
    getConfig: () => YamlAccessConfig,
    persistConfig: (next: YamlAccessConfig) => void
  ):
    | { ok: true; stepIndex: number; actualDigest: string; done: boolean }
    | { ok: false; reason: string } {
    if (!this.session || !this.session.active) {
      return { ok: false, reason: "downgrade_window_not_active" };
    }
    if (maintenanceToken !== this.session.maintenanceToken) {
      return { ok: false, reason: "downgrade_maintenance_token_invalid" };
    }
    if (this.session.completedSteps >= this.session.plannedSteps.length) {
      return { ok: true, stepIndex: this.session.completedSteps, actualDigest: this.session.expectedCurrentDigest, done: true };
    }
    const step = this.session.plannedSteps[this.session.completedSteps]!;
    const current = getConfig();
    const currentDigest = configDigestForDowngrade(current);
    // Atomic CAS against precomputed expectedBaseDigest (first step binds preDigest).
    if (currentDigest !== step.expectedBaseDigest) {
      return { ok: false, reason: "downgrade_concurrent_drift_detected" };
    }
    const nextConfig = deepCloneConfig(current);
    const sel = nextConfig.roles?.[step.roleId]?.allow?.tableSelectors?.[step.selectorIndex];
    if (!sel?.row_policy) {
      return { ok: false, reason: "downgrade_concurrent_drift_detected" };
    }
    const conv = canConvertV2ToLegacyPredicates({
      version: 2,
      any_of: sel.row_policy.any_of ?? [],
      ...(sel.row_policy.template ? { template: sel.row_policy.template } : {})
    });
    if (!conv.convertible) {
      return { ok: false, reason: "downgrade_blocked_non_convertible_v2" };
    }
    sel.row_policy = {
      predicates: conv.predicates,
      ...(sel.row_policy.template ? { template: sel.row_policy.template } : {})
    };
    const nextDigest = configDigestForDowngrade(nextConfig);
    if (nextDigest !== step.expectedNextDigest) {
      return { ok: false, reason: "downgrade_post_digest_mismatch" };
    }
    persistConfig(nextConfig);
    this.session.completedSteps += 1;
    this.session.expectedCurrentDigest = nextDigest;
    return {
      ok: true,
      stepIndex: this.session.completedSteps,
      actualDigest: nextDigest,
      done: this.session.completedSteps === this.session.plannedSteps.length
    };
  }

  /**
   * Step 3: under the still-frozen window, re-scan and verify v2_count === 0
   * AND current digest strictly equals precomputed `expectedPostDigest`.
   * Catches any tampering between the final conversion and cutover.
   */
  verifyReadyForLegacyCutover(
    maintenanceToken: string,
    currentConfig: YamlAccessConfig
  ): { ok: true; postDigest: string } | { ok: false; reason: string } {
    if (!this.session || !this.session.active) {
      return { ok: false, reason: "downgrade_window_not_active" };
    }
    if (maintenanceToken !== this.session.maintenanceToken) {
      return { ok: false, reason: "downgrade_maintenance_token_invalid" };
    }
    if (this.session.completedSteps !== this.session.plannedSteps.length) {
      return { ok: false, reason: "downgrade_conversions_incomplete" };
    }
    const rescan = scanConfigForV2RowPolicies(currentConfig);
    if (!rescan.readyForLegacyVersion) {
      return { ok: false, reason: "downgrade_v2_residual_detected" };
    }
    const actualDigest = configDigestForDowngrade(currentConfig);
    if (actualDigest !== this.session.expectedPostDigest) {
      return { ok: false, reason: "downgrade_post_conversion_tamper_detected" };
    }
    return { ok: true, postDigest: actualDigest };
  }

  exitWindow(): void {
    this.session = null;
  }

  exportState(): DowngradeSessionState | null {
    return this.session
      ? { ...this.session, plannedSteps: this.session.plannedSteps.map((step) => ({ ...step })) }
      : null;
  }

  restoreState(session: DowngradeSessionState | null): void {
    this.session = session
      ? { ...session, plannedSteps: session.plannedSteps.map((step) => ({ ...step })) }
      : null;
  }
}

// ── Part 2: Checkpoint & Hash-Chained Replayable Revocation Ledger (SC-18) ───

export interface ReplayableAuthChangePayload {
  opType: "revoke_agent" | "narrow_role" | "delete_role" | "update_role";
  targetSubject: string;
  /** Complete deterministic state/parameters required to replay without ambiguity. */
  targetState: Record<string, unknown>;
}

export interface ChainedRevocationLogEntry {
  seq: number;
  prev_hash: string;
  entry_hash: string;
  operation_id: string;
  committed_at: string;
  op_type: ReplayableAuthChangePayload["opType"];
  target_subject: string;
  canonical_replay_payload: ReplayableAuthChangePayload;
}

export interface AuthCheckpointRecord {
  checkpoint_id: string;
  checkpoint_seq: number;
  checkpoint_at: string;
  checkpoint_log_hash: string;
  snapshot_sha256: string;
  snapshot: YamlAccessConfig;
}

export const GENESIS_LOG_HASH = "0".repeat(64);

export function computeEntryHash(
  prevHash: string,
  seq: number,
  operationId: string,
  payload: ReplayableAuthChangePayload
): string {
  return createHash("sha256")
    .update(`${prevHash}|${seq}|${operationId}|${JSON.stringify(payload)}`)
    .digest("hex");
}

export function computeSnapshotSha256(snapshot: YamlAccessConfig): string {
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

/**
 * Authoritative commit ledger maintaining atomic end watermark `(latestCommittedSeq, latestLogHash)`
 * and hash-chained replayable revocation records.
 */
export class CheckpointRevocationLedger {
  private entries: ChainedRevocationLogEntry[] = [];
  private latestSeq = 0;
  private latestHash = GENESIS_LOG_HASH;
  private cutoverFrozen = false;
  private seenOperations = new Map<string, string>(); // operation_id -> payload hash

  getWatermark(): { latestCommittedSeq: number; latestLogHash: string } {
    return { latestCommittedSeq: this.latestSeq, latestLogHash: this.latestHash };
  }

  freezeForCutover(): void {
    this.cutoverFrozen = true;
  }

  unfreezeAfterCutover(): void {
    this.cutoverFrozen = false;
  }

  isFrozen(): boolean {
    return this.cutoverFrozen;
  }

  createCheckpoint(snapshot: YamlAccessConfig, now = new Date().toISOString()): AuthCheckpointRecord {
    const cloned = deepCloneConfig(snapshot);
    return {
      checkpoint_id: `ckpt-${randomUUID()}`,
      checkpoint_seq: this.latestSeq,
      checkpoint_at: now,
      checkpoint_log_hash: this.latestHash,
      snapshot_sha256: computeSnapshotSha256(cloned),
      snapshot: cloned
    };
  }

  /**
   * Atomically commit a revocation / authorization change, advancing watermark and
   * enforcing operation-ID idempotency (same ID + same payload → no-op; same ID + different payload → reject).
   */
  commitChange(
    operationId: string,
    payload: ReplayableAuthChangePayload,
    now = new Date().toISOString()
  ):
    | { ok: true; entry: ChainedRevocationLogEntry; deduplicated: boolean }
    | { ok: false; reason: "recovery_cutover_write_frozen" | "operation_id_payload_conflict" } {
    if (this.cutoverFrozen) {
      return { ok: false, reason: "recovery_cutover_write_frozen" };
    }
    const payloadHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    const existingHash = this.seenOperations.get(operationId);
    if (existingHash !== undefined) {
      if (existingHash !== payloadHash) {
        return { ok: false, reason: "operation_id_payload_conflict" };
      }
      const existingEntry = this.entries.find((e) => e.operation_id === operationId)!;
      return { ok: true, entry: existingEntry, deduplicated: true };
    }

    const nextSeq = this.latestSeq + 1;
    const entryHash = computeEntryHash(this.latestHash, nextSeq, operationId, payload);
    const entry: ChainedRevocationLogEntry = {
      seq: nextSeq,
      prev_hash: this.latestHash,
      entry_hash: entryHash,
      operation_id: operationId,
      committed_at: now,
      op_type: payload.opType,
      target_subject: payload.targetSubject,
      canonical_replay_payload: payload
    };
    this.entries.push(entry);
    this.latestSeq = nextSeq;
    this.latestHash = entryHash;
    this.seenOperations.set(operationId, payloadHash);
    return { ok: true, entry, deduplicated: false };
  }

  exportRange(afterSeq: number, upToSeq: number): ChainedRevocationLogEntry[] {
    return this.entries.filter((e) => e.seq > afterSeq && e.seq <= upToSeq).map((e) => ({ ...e }));
  }

  exportState(): {
    entries: ChainedRevocationLogEntry[];
    latestSeq: number;
    latestHash: string;
    cutoverFrozen: boolean;
    seenOperations: Array<[string, string]>;
  } {
    return {
      entries: this.entries.map((entry) => ({ ...entry, canonical_replay_payload: { ...entry.canonical_replay_payload, targetState: { ...entry.canonical_replay_payload.targetState } } })),
      latestSeq: this.latestSeq,
      latestHash: this.latestHash,
      cutoverFrozen: this.cutoverFrozen,
      seenOperations: [...this.seenOperations.entries()]
    };
  }

  restoreState(state: {
    entries?: ChainedRevocationLogEntry[];
    latestSeq?: number;
    latestHash?: string;
    cutoverFrozen?: boolean;
    seenOperations?: Array<[string, string]>;
  } | null | undefined): void {
    this.entries = Array.isArray(state?.entries) ? state!.entries.map((entry) => ({ ...entry })) : [];
    this.latestSeq = typeof state?.latestSeq === "number" ? state.latestSeq : 0;
    this.latestHash = typeof state?.latestHash === "string" ? state.latestHash : GENESIS_LOG_HASH;
    this.cutoverFrozen = state?.cutoverFrozen === true;
    this.seenOperations = new Map(Array.isArray(state?.seenOperations) ? state!.seenOperations : []);
  }

  replaceEntries(entries: ChainedRevocationLogEntry[] | null): void {
    if (entries === null) {
      this.entries = [];
      return;
    }
    this.entries = entries.map((entry) => ({ ...entry }));
  }
}

export type RecoveryIntegrityFailureReason =
  | "recovery_snapshot_checksum_mismatch"
  | "recovery_log_unreadable"
  | "recovery_log_sequence_gap"
  | "recovery_log_tail_truncated"
  | "recovery_log_hash_chain_broken"
  | "recovery_replay_payload_incomplete"
  | "recovery_watermark_advanced_before_cutover";

export interface VerifiedReplayPlan {
  ok: true;
  checkpointSeq: number;
  targetEndSeq: number;
  targetEndHash: string;
  orderedEntries: ChainedRevocationLogEntry[];
}

/**
 * Verify all four integrity blocking conditions from Spec §3.7 (SC-18):
 * 1) Snapshot checksum valid;
 * 2) No middle sequence gap;
 * 3) No tail truncation (final entry seq === targetEndSeq && entry_hash === targetEndHash);
 * 4) Hash chain intact & canonical_replay_payload complete for every entry.
 */
export function verifyCheckpointReplayIntegrity(input: {
  checkpoint: AuthCheckpointRecord;
  targetEndSeq: number;
  targetEndHash: string;
  exportedLogs: ChainedRevocationLogEntry[] | null;
}): VerifiedReplayPlan | { ok: false; reason: RecoveryIntegrityFailureReason } {
  const { checkpoint, targetEndSeq, targetEndHash, exportedLogs } = input;
  if (computeSnapshotSha256(checkpoint.snapshot) !== checkpoint.snapshot_sha256) {
    return { ok: false, reason: "recovery_snapshot_checksum_mismatch" };
  }
  if (exportedLogs === null) {
    return { ok: false, reason: "recovery_log_unreadable" };
  }
  if (targetEndSeq < checkpoint.checkpoint_seq) {
    return { ok: false, reason: "recovery_log_tail_truncated" };
  }
  if (targetEndSeq === checkpoint.checkpoint_seq) {
    if (targetEndHash !== checkpoint.checkpoint_log_hash) {
      return { ok: false, reason: "recovery_log_hash_chain_broken" };
    }
    return {
      ok: true,
      checkpointSeq: checkpoint.checkpoint_seq,
      targetEndSeq,
      targetEndHash,
      orderedEntries: []
    };
  }

  const ordered = [...exportedLogs].sort((a, b) => a.seq - b.seq);
  let expectedSeq = checkpoint.checkpoint_seq + 1;
  let prevHash = checkpoint.checkpoint_log_hash;

  for (const entry of ordered) {
    if (entry.seq !== expectedSeq) {
      return { ok: false, reason: "recovery_log_sequence_gap" };
    }
    if (
      !entry.canonical_replay_payload ||
      typeof entry.canonical_replay_payload.opType !== "string" ||
      typeof entry.canonical_replay_payload.targetSubject !== "string" ||
      !entry.canonical_replay_payload.targetSubject.trim() ||
      !entry.canonical_replay_payload.targetState ||
      typeof entry.canonical_replay_payload.targetState !== "object"
    ) {
      return { ok: false, reason: "recovery_replay_payload_incomplete" };
    }
    if (entry.prev_hash !== prevHash) {
      return { ok: false, reason: "recovery_log_hash_chain_broken" };
    }
    const recomputed = computeEntryHash(prevHash, entry.seq, entry.operation_id, entry.canonical_replay_payload);
    if (recomputed !== entry.entry_hash) {
      return { ok: false, reason: "recovery_log_hash_chain_broken" };
    }
    prevHash = entry.entry_hash;
    expectedSeq += 1;
  }

  const finalSeq = expectedSeq - 1;
  if (finalSeq < targetEndSeq) {
    return { ok: false, reason: "recovery_log_tail_truncated" };
  }
  if (prevHash !== targetEndHash) {
    return { ok: false, reason: "recovery_log_hash_chain_broken" };
  }

  return {
    ok: true,
    checkpointSeq: checkpoint.checkpoint_seq,
    targetEndSeq,
    targetEndHash,
    orderedEntries: ordered
  };
}

/**
 * Spec §3.7 ④ — Freeze authorization writes before cutover and atomically verify
 * zero new commits occurred since `verifiedPlan.targetEndSeq`.
 */
export function verifyCutoverZeroDelta(
  verifiedPlan: VerifiedReplayPlan,
  ledger: CheckpointRevocationLedger
): { ok: true } | { ok: false; reason: "recovery_watermark_advanced_before_cutover"; deltaFromSeq: number; currentEndSeq: number } {
  if (!ledger.isFrozen()) {
    ledger.freezeForCutover();
  }
  const wm = ledger.getWatermark();
  if (wm.latestCommittedSeq !== verifiedPlan.targetEndSeq || wm.latestLogHash !== verifiedPlan.targetEndHash) {
    return {
      ok: false,
      reason: "recovery_watermark_advanced_before_cutover",
      deltaFromSeq: verifiedPlan.targetEndSeq,
      currentEndSeq: wm.latestCommittedSeq
    };
  }
  return { ok: true };
}
