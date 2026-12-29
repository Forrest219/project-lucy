import golden from "./managed-batch.v1.json";
import { describe, expect, it } from "vitest";
import { KEY,
  PROOF,
  REV_B,
  makeFakeBase,
  makePreviewInput,
  makePreviewResponse,
  makeProof,
  makeSession,
  makeSpi,
  makeStagedRecord,
  makeVerifyInput,
  receiptValidator } from "./managed-fixtures";
import { ManagedBatchReceiptGuard,
  previewManagedBatchByReceipt,
  stageManagedSubmission,
  type StageManagedSubmissionInput,
  verifyManagedSubmission } from "../managed-batch-consumption";

describe("L1 idempotency and staging", () => {
  it("stages with the exact receipt, replays identically and rejects terminal tombstones", async () => {
    const fake = makeFakeBase();
    const spi = makeSpi();
    const input: StageManagedSubmissionInput = {
      ...makeVerifyInput({ spi: spi.spi }),
      base: fake.base,
    };
    const first = await stageManagedSubmission(input);
    expect(first).toMatchObject({
      ok: true,
      receipt: {
        batch_id: "b1",
        publish_id: golden.args.bundle.publish_id,
        idempotency_key: KEY,
        status: "staged",
        deduplicated: false,
        receipt_id: "r1",
        request_digest: PROOF.request_digest,
      },
    });
    if (first.ok) expect(receiptValidator(first.receipt)).toBe(true);
    expect(fake.commitCount()).toBe(1);

    const replay = await stageManagedSubmission(input);
    expect(replay).toMatchObject({
      ok: true,
      receipt: { batch_id: "b1", status: "staged", deduplicated: true },
    });
    expect(fake.commitCount()).toBe(1);

    for (const state of ["rejected", "failed", "withdrawn", "blocked"] as const) {
      const terminal = makeFakeBase({
        records: [makeStagedRecord({ state })],
      });
      expect(
        await stageManagedSubmission({ ...input, base: terminal.base })
      ).toMatchObject({ ok: false, code: "conflict" });
    }
  });

  it("rejects a different subject, snapshot, revision or digest for the same idempotency key", async () => {
    const existing = makeStagedRecord();
    const fake = makeFakeBase({ records: [existing] });
    const spi = makeSpi();
    const input: StageManagedSubmissionInput = {
      ...makeVerifyInput({ spi: spi.spi }),
      base: fake.base,
    };
    for (const change of [
      { publisher_id: "svc-other" },
      { snapshot_id: "snp-other" },
      { revision_id: REV_B },
      { request_digest: "0".repeat(64) },
    ]) {
      const altered = makeFakeBase({ records: [makeStagedRecord(change)] });
      expect(
        await stageManagedSubmission({ ...input, base: altered.base })
      ).toMatchObject({ ok: false, code: "conflict" });
    }
    expect(fake.commitCount()).toBe(0);
  });

  it("refuses to write while a pending intent exists and serializes concurrent same-key submits", async () => {
    const pending = makeFakeBase({ pendingIntent: true });
    const spi = makeSpi();
    expect(
      await stageManagedSubmission({
        ...makeVerifyInput({ spi: spi.spi }),
        base: pending.base,
      })
    ).toMatchObject({ ok: false, code: "unavailable" });
    expect(pending.commitCount()).toBe(0);

    const concurrent = makeFakeBase();
    const concurrentSpi = makeSpi();
    const input: StageManagedSubmissionInput = {
      ...makeVerifyInput({ spi: concurrentSpi.spi }),
      base: concurrent.base,
    };
    const results = await Promise.all([stageManagedSubmission(input), stageManagedSubmission(input)]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(concurrent.commitCount()).toBe(1);
    const dedup = results.flatMap((result) =>
      result.ok ? [result.receipt.deduplicated] : []
    );
    expect(dedup.sort()).toEqual([false, true]);
  });
});

describe("L1 final authorization at the staging and preview boundaries", () => {
  it("renews retained service after intake closes and forbids staging with renewal authority", async () => {
    const retained = makeProof({ publishable: false, current_activation: 3 });
    const input = makeVerifyInput({ purpose: "renew", spi: makeSpi(async () => ({ok:true as const, data:retained})).spi });
    const fake = makeFakeBase();
    expect(await stageManagedSubmission({...input,base:fake.base})).toMatchObject({ok:false});
    expect(fake.commitCount()).toBe(0);
    input.session.managedBatchEnabled = false;
    expect(await verifyManagedSubmission(input)).toMatchObject({ok:true});
  });

  it("does not commit when the proof is revoked while waiting for the base lock", async () => {
    const fake = makeFakeBase();
    const guard = new ManagedBatchReceiptGuard();
    fake.base.withIdempotencyLock = async (_key, run) => {
      guard.markRevoked("r1");
      return run();
    };
    expect(await stageManagedSubmission({...makeVerifyInput({guard}), base:fake.base})).toMatchObject({ok:false});
    expect(fake.commitCount()).toBe(0);
  });

  it("discards a preview if revocation arrives in flight", async () => {
    const guard = new ManagedBatchReceiptGuard();
    const spi = makeSpi({getPreview: async () => {
      guard.markRevoked("r1");
      return {ok:true as const,data:makePreviewResponse()};
    }});
    expect(await previewManagedBatchByReceipt(makePreviewInput({guard,spi:spi.spi}))).toMatchObject({ok:false});
  });

  it("fails closed when monotonic evidence is absent", async () => {
    const input = makeVerifyInput({session:makeSession({monotonicRequestStartedSeconds:undefined})});
    expect(await verifyManagedSubmission(input)).toMatchObject({ok:false});
  });
});
