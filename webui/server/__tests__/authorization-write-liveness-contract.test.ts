import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ACCESS_WRITE_BUSY_CODE,
  ACCESS_WRITE_PREPARATION_LIMIT_CODE,
  CANDIDATE_MEMORY_BUDGET_BYTES,
  CANDIDATE_WAIT_BUDGET_MS,
  accessWriteBusyRefusal,
  admissionAgainstGuards,
  advanceChannelProgress,
  allowCandidateRebuild,
  businessStallInterval,
  claimInFlight,
  commitReplaceAttempt,
  compileDiagnosticDue,
  eventLoopUnschedulableConfirmed,
  createRoleCompileMemo,
  dependencyFingerprintMatches,
  inFlightReplayRefusal,
  inFlightStatusView,
  issueWriterPermit,
  markWriterAdmitted,
  publicBusyHolder,
  putNarrowingGuard,
  readLivenessProgress,
  recordReplaceAttempt,
  releaseCandidateHolder,
  releaseInFlight,
  releaseNarrowingGuard,
  reserveCandidateTicket,
  resetAuthorizationWriteLivenessForTests,
  retireWriterPermit,
  setChannelDemand,
  stallConfirmed,
  storeCandidate,
  useAccessWriteBusyMapping,
  writerPermitStillValid,
  writerSlotReusable,
  type DependencyFingerprint,
  type InFlightClaim,
  type NarrowingGuard
} from "../runtime/authorization-write-liveness.js";

const claim = (overrides: Partial<InFlightClaim> = {}): InFlightClaim => ({
  operationId: "11111111-1111-4111-8111-111111111111",
  accountUid: "acct-a",
  actorId: "actor-a",
  objectKind: "role",
  objectId: "role-a",
  action: "edit",
  requestDigest: "digest-a",
  ...overrides
});

const fingerprint = (overrides: Partial<DependencyFingerprint> = {}): DependencyFingerprint => ({
  defaultsDigest: "d",
  referencedTemplateDigest: "t",
  catalogEnabledTablesDigest: "c",
  toolClassificationVersion: "v",
  sharedInputDigest: "s",
  globalPermissionGeneration: 1,
  ...overrides
});

afterEach(() => {
  resetAuthorizationWriteLivenessForTests();
});

describe("REQ-0143 frozen contract", () => {
  it("maps busy only for the two edit PATCH actions and strips internal holder fields", () => {
    expect(useAccessWriteBusyMapping({ kind: "role_policy_save", action: "edit" })).toBe(true);
    expect(useAccessWriteBusyMapping({ kind: "agent_save", action: "edit" })).toBe(true);
    expect(useAccessWriteBusyMapping({ kind: "role_policy_save", action: "create" })).toBe(false);
    expect(useAccessWriteBusyMapping({ kind: "role_policy_save", action: "copy" })).toBe(false);
    expect(useAccessWriteBusyMapping({ kind: "agent_save", action: "delete" })).toBe(false);
    const holder = publicBusyHolder({
      kind: "role_policy_save",
      acquiredAt: "2026-12-02T00:00:00.000Z",
      phase: "verify_digest",
      operationId: "secret",
      pid: 42
    });
    expect(holder).toEqual({
      kind: "role_policy_save",
      acquiredAt: "2026-12-02T00:00:00.000Z",
      phase: "verify_digest",
      lockAgeMs: expect.any(Number)
    });
    const refusal = accessWriteBusyRefusal(holder);
    expect(refusal.statusCode).toBe(409);
    expect(refusal.body.error.code).toBe(ACCESS_WRITE_BUSY_CODE);
    expect(refusal.body.error.detail).toMatchObject({ admitted: false, retryAfterSeconds: 5, holder });
  });

  it("claims an operation synchronously and replays the same digest without a second slot", () => {
    expect(claimInFlight(claim()).kind).toBe("claimed");
    expect(claimInFlight(claim()).kind).toBe("in_progress");
    expect(claimInFlight(claim({ actorId: "other" })).kind).toBe("actor_mismatch");
    expect(claimInFlight(claim({ requestDigest: "other" })).kind).toBe("payload_mismatch");
    const view = inFlightStatusView(claim());
    expect(view).toMatchObject({ disclosure: "request_in_flight", durable: false, outcome: "unknown" });
    const replay = inFlightReplayRefusal(claim());
    expect(replay.body.error.data).toEqual({
      operationId: claim().operationId,
      status: "pending",
      durable: false
    });
    expect(replay.body.error.data).not.toHaveProperty("auditId");
    releaseInFlight(claim().operationId);
    expect(claimInFlight(claim()).kind).toBe("claimed");
  });

  it("keeps one candidate ticket, one waiter, and the memory budget", () => {
    const first = reserveCandidateTicket("op-1", 0);
    const second = reserveCandidateTicket("op-2", 1);
    const third = reserveCandidateTicket("op-3", 2);
    expect(first).toMatchObject({ ok: true, role: "holder" });
    expect(second).toMatchObject({ ok: true, role: "waiter" });
    expect(third.ok).toBe(false);
    const over = storeCandidate({
      operationId: "op-1",
      fingerprint: fingerprint(),
      memory: { capabilityEntries: 1, indexBytes: 1, bufferBytes: 1, estimatedBytes: CANDIDATE_MEMORY_BUDGET_BYTES + 1 }
    });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.refusal.body.error.code).toBe(ACCESS_WRITE_PREPARATION_LIMIT_CODE);
    expect(reserveCandidateTicket("op-4", 3)).toMatchObject({ ok: true, role: "holder" });
    const stored = storeCandidate({
      operationId: "op-4",
      fingerprint: fingerprint(),
      memory: { capabilityEntries: 2, indexBytes: 10, bufferBytes: 20, estimatedBytes: 30 }
    });
    expect(stored.ok).toBe(true);
    expect(allowCandidateRebuild("op-4", 4).ok).toBe(true);
    expect(allowCandidateRebuild("op-4", 5).ok).toBe(false);
    expect(dependencyFingerprintMatches(fingerprint(), fingerprint({ globalPermissionGeneration: 2 }))).toBe(true);
    expect(dependencyFingerprintMatches(fingerprint(), fingerprint({ defaultsDigest: "changed" }))).toBe(false);
  });

  it("keeps the waiting place bounded until the existing preparation exits", () => {
    expect(reserveCandidateTicket("op-expire", 10_000)).toMatchObject({ ok: true, role: "holder" });
    expect(reserveCandidateTicket("op-late", 10_000 + CANDIDATE_WAIT_BUDGET_MS + 1)).toMatchObject({ ok: true, role: "waiter" });
    expect(reserveCandidateTicket("op-extra", 26_000).ok).toBe(false);
    releaseCandidateHolder("op-late");
    releaseCandidateHolder("op-expire");
    expect(reserveCandidateTicket("op-free", 26_000)).toMatchObject({ ok: true, role: "holder" });
  });

  it("dedupes role compilation by role id and input digest", () => {
    const memo = createRoleCompileMemo<string>();
    memo.set("wide", "digest", "once");
    expect(memo.get("wide", "digest")).toBe("once");
    expect(memo.compileCount()).toBe(1);
    expect(compileDiagnosticDue({ sliceOverrun: true, totalCompileMs: 1 })).toBe(true);
    expect(compileDiagnosticDue({ sliceOverrun: false, totalCompileMs: 500 })).toBe(true);
    expect(compileDiagnosticDue({ sliceOverrun: false, totalCompileMs: 499 })).toBe(false);
  });

  it("releases only the matching guard generation and keeps a newer revoke", () => {
    const ref = { subjectId: "agent-1", tool: "query", sourceKey: "src", rowGrantRef: "row" };
    const older: NarrowingGuard = {
      schemaVersion: "awl-guard-v1",
      operationId: "op-old",
      writerGeneration: 1,
      versionRef: "v1",
      policyRef: "p1",
      effect: "revoke",
      affected: [ref]
    };
    const newer: NarrowingGuard = { ...older, operationId: "op-new", writerGeneration: 2 };
    putNarrowingGuard(older);
    putNarrowingGuard(newer);
    expect(releaseNarrowingGuard("op-old", 1)).toBe(true);
    expect(releaseNarrowingGuard("op-old", 1)).toBe(false);
    expect(admissionAgainstGuards(ref)).toBe("revoke");
    releaseNarrowingGuard("op-new", 2);
    const unverified: NarrowingGuard = { ...older, operationId: "op-u", writerGeneration: 3, effect: "unverified" };
    putNarrowingGuard(unverified);
    expect(admissionAgainstGuards(ref)).toBe("unverified");
  });

  it("exposes monotonic writer permits and in-memory progress", () => {
    const first = issueWriterPermit();
    expect(writerPermitStillValid(first)).toBe(true);
    expect(() => issueWriterPermit()).toThrow("previous_access_write_still_active");
    expect(retireWriterPermit(first)).toBe(true);
    const second = issueWriterPermit();
    expect(readLivenessProgress().writeAdmitted).toBe(false);
    markWriterAdmitted(second);
    expect(writerPermitStillValid(first)).toBe(false);
    expect(writerSlotReusable()).toBe(false);
    expect(retireWriterPermit(first)).toBe(false);
    expect(readLivenessProgress().writeAdmitted).toBe(true);
    expect(retireWriterPermit(second)).toBe(true);
    expect(writerSlotReusable()).toBe(true);
    expect(readLivenessProgress().writeAdmitted).toBe(false);
    setChannelDemand("mcp", true);
    advanceChannelProgress("accessWrite");
    const sample = readLivenessProgress();
    expect(sample.accessWrite.progress).toBe(2);
    expect(sample.mcp.demandPending).toBe(true);
    expect(sample.writerGeneration).toBe(2);
    const base = {
      schedulable: true,
      writeAdmitted: true,
      governanceDemand: true,
      mcpDemand: true,
      accessWriteProgress: 1,
      governanceProgress: 1,
      mcpProgress: 1,
      processGeneration: 1,
      writerGeneration: 2,
      upstreamSupportsLocalFault: true
    };
    expect(businessStallInterval(base, base)).toBe(true);
    expect(businessStallInterval(base, { ...base, accessWriteProgress: 2 })).toBe(false);
    expect(businessStallInterval(base, { ...base, governanceDemand: false })).toBe(false);
    expect(stallConfirmed([true, true, true])).toBe(true);
    expect(stallConfirmed([true, true])).toBe(false);
    expect(eventLoopUnschedulableConfirmed([false, false, false])).toBe(true);
    expect(eventLoopUnschedulableConfirmed([false, false, true])).toBe(false);
  });

  it("counts a replace attempt before it can be spent again", async () => {
    const blocked = recordReplaceAttempt(
      { attempts: [0, 1, 2], lastPid: 1, lastReason: "stall", nextAllowedAtMs: null },
      10,
      { pid: 9, reason: "stall" }
    );
    expect(blocked.allowed).toBe(false);
    expect(blocked.state.attempts).toHaveLength(3);
    const root = await mkdtemp(path.join(os.tmpdir(), "awl-budget-"));
    try {
      expect(await commitReplaceAttempt(root, 1_000, { pid: 7, reason: "stall" })).toMatchObject({ allowed: true });
      expect(await commitReplaceAttempt(root, 2_000, { pid: 7, reason: "stall" })).toMatchObject({ allowed: true });
      expect(await commitReplaceAttempt(root, 3_000, { pid: 7, reason: "stall" })).toMatchObject({ allowed: true });
      const cooled = await commitReplaceAttempt(root, 4_000, { pid: 8, reason: "stall" });
      expect(cooled.allowed).toBe(false);
      expect(cooled.state.nextAllowedAtMs).toBe(1_000 + 30 * 60 * 1000);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
