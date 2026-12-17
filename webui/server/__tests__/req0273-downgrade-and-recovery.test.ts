import { describe, expect, it } from "vitest";
import type { YamlAccessConfig, YamlTableSelector } from "../admin/access-config.js";
import {
  CheckpointRevocationLedger,
  ControlledDowngradeWindow,
  scanConfigForV2RowPolicies,
  verifyCheckpointReplayIntegrity,
  verifyCutoverZeroDelta
} from "../admin/row-policy-downgrade.js";
import { parseRowPolicyShape } from "../proxy/row-policy.js";

function baseConfig(roleRowPolicy: YamlTableSelector[]): YamlAccessConfig {
  return {
    roles: {
      analyst: {
        description: "analyst role",
        permission_model_version: 2,
        allow: {
          connections: ["mysql_1"],
          tableSelectors: roleRowPolicy
        }
      }
    },
    users: []
  };
}

describe("REQ-0273 — Controlled Downgrade Maintenance Window (SC-11 / SC-17)", () => {
  it("SC-17: executes full 3-step lossless downgrade with frozen regular writes and precomputed expected digest chain", () => {
    let persisted = baseConfig([
      {
        connection: "mysql_1",
        schema: "sales",
        names: ["orders"],
        row_access: "scoped",
        row_policy: {
          version: 2,
          any_of: [{ all_of: [{ field: "region", op: "eq", value: "CN" }] }]
        }
      }
    ]);

    const win = new ControlledDowngradeWindow();
    expect(win.assertRegularGovernanceWriteAllowed().ok).toBe(true);

    const entered = win.enterAndPlan(persisted);
    expect(entered.ok).toBe(true);
    if (!entered.ok) return;

    // Regular writes must be rejected while maintenance window is active
    expect(win.isRegularWriteFrozen()).toBe(true);
    expect(win.assertRegularGovernanceWriteAllowed()).toEqual({
      ok: false,
      reason: "downgrade_maintenance_write_frozen"
    });
    expect(entered.session.plannedSteps[0]!.expectedBaseDigest).toBe(entered.session.preDigest);

    // Invalid maintenance token rejected
    expect(win.applyNextStep("wrong-token", () => persisted, (n) => { persisted = n; })).toEqual({
      ok: false,
      reason: "downgrade_maintenance_token_invalid"
    });

    // Apply controlled conversion step
    const stepRes = win.applyNextStep(
      entered.session.maintenanceToken,
      () => persisted,
      (next) => { persisted = next; }
    );
    expect(stepRes.ok).toBe(true);
    if (!stepRes.ok) return;
    expect(stepRes.done).toBe(true);
    expect(stepRes.actualDigest).toBe(entered.session.expectedPostDigest);

    // Verify step 3 rescan + digest match
    const cutover = win.verifyReadyForLegacyCutover(entered.session.maintenanceToken, persisted);
    expect(cutover).toEqual({ ok: true, postDigest: entered.session.expectedPostDigest });

    // Persisted policy is now valid v1 legacy predicates
    const legacyPolicy = persisted.roles!.analyst!.allow!.tableSelectors![0]!.row_policy;
    expect(legacyPolicy).toEqual({ predicates: [{ field: "region", op: "eq", value: "CN" }] });
    expect(parseRowPolicyShape(legacyPolicy, { allowV2: false }).ok).toBe(true);
  });

  it("SC-17: blocks concurrent drift during conversion AND tampering after final conversion before cutover", () => {
    let persisted = baseConfig([
      {
        connection: "mysql_1",
        schema: "sales",
        names: ["orders"],
        row_access: "scoped",
        row_policy: {
          version: 2,
          any_of: [{ all_of: [{ field: "region", op: "eq", value: "CN" }] }]
        }
      }
    ]);

    // Case A: drift before step 1 CAS
    const winA = new ControlledDowngradeWindow();
    const enteredA = winA.enterAndPlan(persisted);
    expect(enteredA.ok).toBe(true);
    if (!enteredA.ok) return;
    persisted.roles!.analyst!.description = "unauthorized concurrent tamper";
    const driftRes = winA.applyNextStep(enteredA.session.maintenanceToken, () => persisted, (n) => { persisted = n; });
    expect(driftRes).toEqual({ ok: false, reason: "downgrade_concurrent_drift_detected" });

    // Case B: tampering AFTER final conversion but BEFORE cutover rescan
    let persistedB = baseConfig([
      {
        connection: "mysql_1",
        schema: "sales",
        names: ["orders"],
        row_access: "scoped",
        row_policy: {
          version: 2,
          any_of: [{ all_of: [{ field: "region", op: "eq", value: "CN" }] }]
        }
      }
    ]);
    const winB = new ControlledDowngradeWindow();
    const enteredB = winB.enterAndPlan(persistedB);
    expect(enteredB.ok).toBe(true);
    if (!enteredB.ok) return;
    const stepB = winB.applyNextStep(enteredB.session.maintenanceToken, () => persistedB, (n) => { persistedB = n; });
    expect(stepB.ok).toBe(true);

    // Inject post-conversion tamper before verifyReadyForLegacyCutover
    persistedB.roles!.analyst!.description = "post-conversion tamper";
    const tamperRes = winB.verifyReadyForLegacyCutover(enteredB.session.maintenanceToken, persistedB);
    expect(tamperRes).toEqual({ ok: false, reason: "downgrade_post_conversion_tamper_detected" });
  });

  it("SC-11 / SC-17: blocks downgrade when non-convertible v2 exists, and legacy v0.42/v0.43 parser fails closed on direct v2 load", () => {
    const cfg = baseConfig([
      {
        connection: "mysql_1",
        schema: "sales",
        names: ["orders"],
        row_access: "scoped",
        row_policy: {
          version: 2,
          any_of: [
            { all_of: [{ field: "channel_name", op: "not_in", values: ["GDT", "OCEAN"] }] },
            { all_of: [{ field: "account_id", op: "eq", value: "xxxxx" }] }
          ]
        }
      }
    ]);

    const scan = scanConfigForV2RowPolicies(cfg);
    expect(scan.v2Count).toBe(1);
    expect(scan.blockingCount).toBe(1);
    expect(scan.canAttemptDowngrade).toBe(false);
    expect(scan.supportedLegacyVersions).toEqual(["v0.42.x", "v0.43.x"]);

    const win = new ControlledDowngradeWindow();
    const entered = win.enterAndPlan(cfg);
    expect(entered.ok).toBe(false);
    if (!entered.ok) expect(entered.reason).toBe("downgrade_blocked_non_convertible_v2");

    // Legacy v0.42.x/v0.43.x parser fails closed on v2 keys
    const legacyParse = parseRowPolicyShape(cfg.roles!.analyst!.allow!.tableSelectors![0]!.row_policy, { allowV2: false });
    expect(legacyParse.ok).toBe(false);
    if (!legacyParse.ok) expect(legacyParse.reason).toBe("row_policy_invalid_key");
  });
});

describe("REQ-0273 — Checkpoint & Hash-Chained Replayable Revocation Ledger (SC-18)", () => {
  it("SC-18: enforces operation-ID idempotency, rejects conflicting payload, verifies hash chain, and blocks cutover on 4 integrity faults + pre-cutover concurrent revocation", () => {
    const ledger = new CheckpointRevocationLedger();
    const snapshot = baseConfig([]);
    const ckpt = ledger.createCheckpoint(snapshot, "2026-12-16T00:00:00Z");

    // Commit 2 revocations
    const c1 = ledger.commitChange("op-1", {
      opType: "revoke_agent",
      targetSubject: "agent_alice",
      targetState: { enabled: false }
    });
    expect(c1.ok).toBe(true);

    // Same operation_id + same payload → idempotent no-op
    const c1Dup = ledger.commitChange("op-1", {
      opType: "revoke_agent",
      targetSubject: "agent_alice",
      targetState: { enabled: false }
    });
    expect(c1Dup.ok).toBe(true);
    if (c1Dup.ok) expect(c1Dup.deduplicated).toBe(true);

    // Same operation_id + different payload → rejected
    const c1Conflict = ledger.commitChange("op-1", {
      opType: "revoke_agent",
      targetSubject: "agent_bob",
      targetState: { enabled: false }
    });
    expect(c1Conflict).toEqual({ ok: false, reason: "operation_id_payload_conflict" });

    const c2 = ledger.commitChange("op-2", {
      opType: "narrow_role",
      targetSubject: "analyst",
      targetState: { row_access: "scoped" }
    });
    expect(c2.ok).toBe(true);

    const wm = ledger.getWatermark();
    expect(wm.latestCommittedSeq).toBe(2);
    const exported = ledger.exportRange(ckpt.checkpoint_seq, wm.latestCommittedSeq);
    expect(exported).toHaveLength(2);

    // Valid replay verification
    const verified = verifyCheckpointReplayIntegrity({
      checkpoint: ckpt,
      targetEndSeq: wm.latestCommittedSeq,
      targetEndHash: wm.latestLogHash,
      exportedLogs: exported
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    // Fault 1: middle sequence gap
    expect(
      verifyCheckpointReplayIntegrity({
        checkpoint: ckpt,
        targetEndSeq: 2,
        targetEndHash: wm.latestLogHash,
        exportedLogs: [exported[1]!]
      })
    ).toEqual({ ok: false, reason: "recovery_log_sequence_gap" });

    // Fault 2: tail truncation
    expect(
      verifyCheckpointReplayIntegrity({
        checkpoint: ckpt,
        targetEndSeq: 2,
        targetEndHash: wm.latestLogHash,
        exportedLogs: [exported[0]!]
      })
    ).toEqual({ ok: false, reason: "recovery_log_tail_truncated" });

    // Fault 3a: unreadable log
    expect(
      verifyCheckpointReplayIntegrity({
        checkpoint: ckpt,
        targetEndSeq: 2,
        targetEndHash: wm.latestLogHash,
        exportedLogs: null
      })
    ).toEqual({ ok: false, reason: "recovery_log_unreadable" });

    // Fault 3b: tampered hash chain
    const tampered = exported.map((e, i) => (i === 1 ? { ...e, entry_hash: "f".repeat(64) } : e));
    expect(
      verifyCheckpointReplayIntegrity({
        checkpoint: ckpt,
        targetEndSeq: 2,
        targetEndHash: wm.latestLogHash,
        exportedLogs: tampered
      })
    ).toEqual({ ok: false, reason: "recovery_log_hash_chain_broken" });

    // Fault 4: incomplete replay payload
    const incompletePayload = exported.map((e, i) =>
      i === 0 ? { ...e, canonical_replay_payload: { opType: "revoke_agent", targetSubject: "", targetState: {} } as never } : e
    );
    expect(
      verifyCheckpointReplayIntegrity({
        checkpoint: ckpt,
        targetEndSeq: 2,
        targetEndHash: wm.latestLogHash,
        exportedLogs: incompletePayload
      })
    ).toEqual({ ok: false, reason: "recovery_replay_payload_incomplete" });

    // Concurrent revocation committed AFTER rehearsal verification but BEFORE cutover freeze
    const c3 = ledger.commitChange("op-3", {
      opType: "revoke_agent",
      targetSubject: "agent_charlie",
      targetState: { enabled: false }
    });
    expect(c3.ok).toBe(true);

    // Cutover freezes ledger and catches watermark advancement
    const cutoverBlocked = verifyCutoverZeroDelta(verified, ledger);
    expect(cutoverBlocked).toEqual({
      ok: false,
      reason: "recovery_watermark_advanced_before_cutover",
      deltaFromSeq: 2,
      currentEndSeq: 3
    });
    expect(ledger.isFrozen()).toBe(true);

    // While frozen, further writes are blocked
    expect(
      ledger.commitChange("op-4", { opType: "revoke_agent", targetSubject: "agent_dave", targetState: { enabled: false } })
    ).toEqual({ ok: false, reason: "recovery_cutover_write_frozen" });

    // Catch up delta under frozen window → now cutover succeeds with zero delta
    const wmFinal = ledger.getWatermark();
    const verifiedFinal = verifyCheckpointReplayIntegrity({
      checkpoint: ckpt,
      targetEndSeq: wmFinal.latestCommittedSeq,
      targetEndHash: wmFinal.latestLogHash,
      exportedLogs: ledger.exportRange(ckpt.checkpoint_seq, wmFinal.latestCommittedSeq)
    });
    expect(verifiedFinal.ok).toBe(true);
    if (!verifiedFinal.ok) return;
    expect(verifyCutoverZeroDelta(verifiedFinal, ledger)).toEqual({ ok: true });
  });
});
