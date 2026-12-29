import { describe, expect, it } from "vitest";
import { AT,
  KEY,
  PROOF,
  makeFakeBase,
  makePrincipal,
  makeProof,
  makeRegistration,
  makeRegistry,
  makeSession,
  makeSpi,
  makeStagedRecord } from "./managed-fixtures";
import { acceptManagedStatusObservation,
  canResendAfterNotReceived,
  executeGovStagingStatusForService,
  isManagedStatusQueryable,
  type ManagedProductCounters,
  type ManagedStatusObservation,
  validateManagedStatusPayload } from "../managed-batch-consumption";

describe("L1 service-only gov_staging_status contract", () => {
  const activeRecord = makeStagedRecord({
    state: "active",
    generation: 1,
    state_seq: 2,
    active_receipt_id: "r1",
  });
  const counters: Record<string, ManagedProductCounters> = {
    sample: {
      generation: 1,
      state_seq: 2,
      active_receipt_id: "r1",
      updated_at: "2026-12-28T10:00:30Z",
    },
  };

  it("does not report a projected active record during an interrupted switch", async () => {
    const fake = makeFakeBase({ records: [activeRecord], counters, pendingIntent: true });
    const result = await executeGovStagingStatusForService({
      rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
      principal_id: "svc1", session: makeSession(), registry: makeRegistry(),
      base: fake.base, spi: makeSpi().spi,
    });
    expect(result).toMatchObject({ok: false, code:"unavailable"});
  });

  it("returns the exact active payload and uses a single text JSON block", async () => {
    const fake = makeFakeBase({ records: [activeRecord], counters });
    const result = await executeGovStagingStatusForService({
      rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
      principal_id: "svc1",
      session: makeSession(),
      registry: makeRegistry(),
      base: fake.base,
      spi: makeSpi().spi,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload).toEqual({
      batch_id: "b1",
      receipt_id: "r1",
      request_digest: PROOF.request_digest,
      state: "active",
      generation: 1,
      state_seq: 2,
      active_receipt_id: "r1",
      at: "2026-12-28T10:00:30Z",
    });
    expect(result.toolReply).toEqual({
      isError: false,
      content: [{ type: "text", text: JSON.stringify(result.payload) }],
    });
    expect(isManagedStatusQueryable(result.payload)).toBe(true);

    const otherActive = makeFakeBase({
      records: [activeRecord],
      counters: {
        sample: { ...counters.sample, active_receipt_id: "r_other" },
      },
    });
    const notCurrent = await executeGovStagingStatusForService({
      rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
      principal_id: "svc1",
      session: makeSession(),
      registry: makeRegistry(),
      base: otherActive.base,
      spi: makeSpi().spi,
    });
    expect(notCurrent.ok).toBe(true);
    if (notCurrent.ok && "active_receipt_id" in notCurrent.payload) {
      expect(isManagedStatusQueryable(notCurrent.payload)).toBe(false);
    }
  });

  it("returns identical denied JSON for unauthorized, wrong grant, unknown or wrong receipts", async () => {
    const spy = makeSpi();
    const deniedInputs: Array<Partial<Parameters<typeof executeGovStagingStatusForService>[0]>> = [
      { principal_id: "svc_missing" },
      { session: makeSession({ authorized: false }) },
      {
        registry: makeRegistry({
          principal: { grants: ["data_modeling_publisher"] },
        }),
      },
      {
        registry: {
          principals: [makePrincipal({ kind: "human" })],
          registrations: [makeRegistration()],
        },
      },
      {
        base: makeFakeBase({
          records: [makeStagedRecord({ state: "active" })],
        }).base,
        spi: makeSpi({
          getReceipt: async () => ({ ok: false as const, code: "not_found" as const, httpStatus: 404 }),
        }).spi,
        rawArgs: { idempotency_key: KEY, receipt_id: "r_missing" },
      },
    ];
    for (const change of deniedInputs) {
      const result = await executeGovStagingStatusForService({
        rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
        principal_id: "svc1",
        session: makeSession(),
        registry: makeRegistry(),
        base: makeFakeBase({ records: [activeRecord], counters }).base,
        spi: spy.spi,
        ...change,
      });
      expect(result.ok).toBe(false);
      expect(result.toolReply).toEqual({
        isError: true,
        content: [{ type: "text", text: '{"code":"denied"}' }],
      });
    }
  });

  it("rejects aliases, extra keys and malformed keys as invalid after authentication", async () => {
    for (const rawArgs of [
      {},
      { idempotency_key: KEY },
      { idempotency_key: KEY, receipt_id: "r1", extra: true },
      { idempotency_key: KEY, receiptId: "r1" },
      { idempotency_key: "bad-key", receipt_id: "r1" },
      { idempotency_key: KEY, receipt_id: "bad/id" },
    ]) {
      const result = await executeGovStagingStatusForService({
        rawArgs,
        principal_id: "svc1",
        session: makeSession(),
        registry: makeRegistry(),
        base: makeFakeBase().base,
        spi: makeSpi().spi,
      });
      expect(result.ok).toBe(false);
      expect(result.toolReply).toEqual({
        isError: true,
        content: [{ type: "text", text: '{"code":"invalid"}' }],
      });
    }
  });

  it("returns not_received only for a valid fresh proof with no record, tombstone or pending intent", async () => {
    const base = makeFakeBase();
    const spi = makeSpi();
    const result = await executeGovStagingStatusForService({
      rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
      principal_id: "svc1",
      session: makeSession(),
      registry: makeRegistry(),
      base: base.base,
      spi: spi.spi,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload).toEqual({
      state: "not_received",
      receipt_id: "r1",
      request_digest: PROOF.request_digest,
      generation: 0,
      state_seq: 0,
      at: AT,
    });
    expect("batch_id" in result.payload).toBe(false);
    expect("active_receipt_id" in result.payload).toBe(false);
    expect(result.toolReply.isError).toBe(false);

    for (const spiResult of [
      { ok: false as const, code: "not_found" as const, httpStatus: 404 },
      { ok: false as const, code: "unauthorized" as const, httpStatus: 403 },
      { ok: false as const, code: "timeout" as const, retryable: true },
    ]) {
      const failureSpi = makeSpi({ getReceipt: async () => spiResult });
      const failure = await executeGovStagingStatusForService({
        rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
        principal_id: "svc1",
        session: makeSession(),
        registry: makeRegistry(),
        base: makeFakeBase().base,
        spi: failureSpi.spi,
      });
      expect(failure.ok).toBe(false);
      if (spiResult.code === "timeout") {
        expect(failure.toolReply.content[0].text).toBe('{"code":"unavailable"}');
      } else {
        expect(failure.toolReply.content[0].text).toBe('{"code":"denied"}');
      }
    }

    for (const proof of [
      makeProof({ revoked: true }),
      makeProof({ publishable: false }),
      makeProof({ product_id: "other" }),
      makeProof({ publisher_id: "svc-other" }),
      makeProof({ connection_id: "c2" }),
    ]) {
      const badSpi = makeSpi({ getReceipt: async () => ({ ok: true as const, data: proof }) });
      const failure = await executeGovStagingStatusForService({
        rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
        principal_id: "svc1",
        session: makeSession(),
        registry: makeRegistry(),
        base: makeFakeBase().base,
        spi: badSpi.spi,
      });
      expect(failure).toMatchObject({ ok: false, code: "denied" });
    }

    const pendingBase = makeFakeBase({ pendingIntent: true });
    const pendingSpi = makeSpi();
    const pending = await executeGovStagingStatusForService({
      rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
      principal_id: "svc1",
      session: makeSession(),
      registry: makeRegistry(),
      base: pendingBase.base,
      spi: pendingSpi.spi,
    });
    expect(pending).toMatchObject({ ok: false, code: "unavailable" });
    expect(pendingSpi.getReceipt).not.toHaveBeenCalled();
  });

  it("rejects state/generation regressions and same-sequence contradictions", async () => {
    const base = makeFakeBase({ records: [activeRecord], counters });
    const previous: ManagedStatusObservation = {
      batch_id: "b1",
      receipt_id: "r1",
      request_digest: PROOF.request_digest,
      state: "active",
      generation: 2,
      state_seq: 5,
      active_receipt_id: "r1",
      at: "2026-12-28T10:00:30Z",
    };
    const regression = await executeGovStagingStatusForService({
      rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
      principal_id: "svc1",
      session: makeSession(),
      registry: makeRegistry(),
      base: base.base,
      spi: makeSpi().spi,
      previous,
    });
    expect(regression).toMatchObject({ ok: false, code: "stale" });
    expect(regression.toolReply.content[0].text).toBe('{"code":"stale"}');

    const contradictory = await executeGovStagingStatusForService({
      rawArgs: { idempotency_key: KEY, receipt_id: "r1" },
      principal_id: "svc1",
      session: makeSession(),
      registry: makeRegistry(),
      base: base.base,
      spi: makeSpi().spi,
      previous: { ...previous, generation: 1, state_seq: 2, state: "superseded" },
    });
    expect(contradictory).toMatchObject({ ok: false, code: "unavailable" });
    expect(contradictory.toolReply.content[0].text).toBe('{"code":"unavailable"}');

    const duplicate = acceptManagedStatusObservation(previous, {
      batch_id: "b1",
      receipt_id: "r1",
      request_digest: PROOF.request_digest,
      state: "active",
      generation: 2,
      state_seq: 5,
      active_receipt_id: "r1",
      at: "2026-12-28T10:00:31Z",
    });
    expect(duplicate.ok).toBe(true);

    const badShape = validateManagedStatusPayload({
      receipt_id: "r1",
      request_digest: PROOF.request_digest,
      generation: 1,
      state_seq: 2,
      at: "2026-12-28T10:00:30.123Z",
      state: "active",
    });
    expect(badShape.ok).toBe(false);
  });

  it("allows resend only when not_received is fresh, digest-matched, non-regressed and still publishable", () => {
    const base = {
      localAccepted: false,
      localTombstone: false,
      notReceived: true,
      notReceivedDigest: PROOF.request_digest,
      expectedRequestDigest: PROOF.request_digest,
      generationRegressed: false,
      stateSeqRegressed: false,
      proofPublishable: true,
      proofRevoked: false,
      retryBudgetRemaining: true,
      intakeEnabled: true,
    };
    expect(canResendAfterNotReceived(base)).toBe(true);
    for (const change of [
      { localAccepted: true },
      { localTombstone: true },
      { notReceived: false },
      { notReceivedDigest: "0".repeat(64) },
      { generationRegressed: true },
      { stateSeqRegressed: true },
      { proofPublishable: false },
      { proofRevoked: true },
      { retryBudgetRemaining: false },
      { intakeEnabled: false },
    ]) {
      expect(canResendAfterNotReceived({ ...base, ...change })).toBe(false);
    }
  });
});
