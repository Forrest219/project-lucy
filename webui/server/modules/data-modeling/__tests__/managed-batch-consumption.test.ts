import { describe, expect, it } from "vitest";
import { ManagedBatchReceiptGuard,
  callTrustedSpiWithBudget,
  isManagedBatchConsumptionEnabled,
  stageManagedSubmission,
  verifyManagedSubmission } from "../managed-batch-consumption";
import { PROOF,
  makeArgs,
  makeContract,
  makeFakeBase,
  makePrincipal,
  makeProof,
  makeRegistration,
  makeRegistry,
  makeSession,
  makeSpi,
  makeVerifyInput,
  protectedFixture } from "./managed-fixtures";
import { digest } from "../managed-batch";

describe("L1 switch, base seam and service identity", () => {
  it("keeps managed_batch_v1 closed by default and fails closed without a base", async () => {
    expect(isManagedBatchConsumptionEnabled({})).toBe(false);
    expect(
      isManagedBatchConsumptionEnabled({
        config: { modules: { data_modeling: { enabled: true } } },
      })
    ).toBe(false);
    expect(
      isManagedBatchConsumptionEnabled({
        config: { modules: { data_modeling: { enabled: true, managed_batch_v1: { enabled: true } } } },
      })
    ).toBe(true);

    const spi = makeSpi();
    const fake = makeFakeBase({ available: false });
    const result = await stageManagedSubmission({
      ...makeVerifyInput({ spi: spi.spi }),
      base: fake.base,
    });
    expect(result).toMatchObject({ ok: false, code: "unavailable" });
    expect(spi.getReceipt).not.toHaveBeenCalled();
    expect(fake.commitCount()).toBe(0);

    const disabled = await stageManagedSubmission({
      ...makeVerifyInput(),
      session: makeSession({ managedBatchEnabled: false }),
      base: makeFakeBase().base,
    });
    expect(disabled).toMatchObject({ ok: false, code: "unavailable" });
  });

  it("authorizes the registered service principal before reading the request or calling SPI", async () => {
    const ok = await verifyManagedSubmission(makeVerifyInput());
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.request_digest).toBe(PROOF.request_digest);
      expect(ok.data.warnings).toEqual([]);
    }

    const deniedCases: Array<Partial<Parameters<typeof verifyManagedSubmission>[0]>> = [
      { principal_id: "svc_missing" },
      { session: makeSession({ authorized: false }) },
      {
        registry: makeRegistry({
          principal: { grants: ["gov_staging_submit"] },
        }),
      },
      {
        registry: {
          principals: [makePrincipal({ kind: "human" })],
          registrations: [makeRegistration()],
        },
      },
      { registry: makeRegistry({ registration: { connection_id: "c2" } }) },
      { registry: makeRegistry({ registration: { independent_source: false } }) },
    ];
    for (const change of deniedCases) {
      const spi = makeSpi();
      const result = await verifyManagedSubmission(makeVerifyInput({ ...change, spi: spi.spi }));
      expect(result).toMatchObject({ ok: false, code: "denied" });
      expect(spi.getReceipt).not.toHaveBeenCalled();
    }
  });

  it("requires both negotiated capabilities, SPI flag, tools and MCP transport", async () => {
    for (const change of [
      { transport: "adapter" },
      { clientCapabilities: {} },
      { serverCapabilities: {} },
      { tools: ["gov_staging_submit"] },
      { spiCapabilities: {} },
    ]) {
      const spi = makeSpi();
      const result = await verifyManagedSubmission(
        makeVerifyInput({ session: makeSession(change), spi: spi.spi })
      );
      expect(result).toMatchObject({ ok: false, code: "unavailable" });
      expect(spi.getReceipt).not.toHaveBeenCalled();
    }
  });

  it("binds independent sources and real handoffs without accepting a renamed or foreign handoff", async () => {
    const independent = protectedFixture();
    const independentSpi = makeSpi(async () => ({ ok: true as const, data: independent.proof }));
    const ok = await verifyManagedSubmission(
      makeVerifyInput({
        raw: independent.args,
        spi: independentSpi.spi,
        registry: { principals: [makePrincipal()], registrations: [independent.registration] },
        actualRead: independent.actual,
      })
    );
    expect(ok.ok).toBe(true);

    const args = makeArgs();
    args.bundle.product.handoff_id = "h1";
    const registration = makeRegistration({
      independent_source: false,
      handoff_id: "h1",
      contract: makeContract({ views: makeContract().views }),
    });
    const proof = makeProof({ request_digest: digest(args) });
    const spi = makeSpi(async () => ({ ok: true as const, data: proof }));
    const handed = await verifyManagedSubmission(
      makeVerifyInput({
        raw: args,
        spi: spi.spi,
        registry: { principals: [makePrincipal()], registrations: [registration] },
      })
    );
    expect(handed.ok).toBe(true);

    for (const handoff of ["h2", null]) {
      const bad = makeArgs();
      bad.bundle.product.handoff_id = handoff;
      const badProof = makeProof({ request_digest: digest(bad) });
      const badSpi = makeSpi(async () => ({ ok: true as const, data: badProof }));
      const result = await verifyManagedSubmission(
        makeVerifyInput({
          raw: bad,
          spi: badSpi.spi,
          registry: { principals: [makePrincipal()], registrations: [registration] },
        })
      );
      expect(result).toMatchObject({ ok: false, code: "denied" });
      expect(badSpi.getReceipt).not.toHaveBeenCalled();
    }
  });
});

describe("L1 trusted SPI receipt, lease and revocation", () => {
  it("rejects tampered request/body/output/policy digests and bundle-chosen SPI hints", async () => {
    const tampered = makeArgs();
    tampered.overlays["overlays/v_x1.yaml"] += "\n# changed";
    for (const input of [
      makeVerifyInput({ raw: tampered }),
      makeVerifyInput({ spi: makeSpi(async () => ({ ok: true as const, data: makeProof({ output_digest: "0".repeat(64) }) })).spi }),
      makeVerifyInput({ spi: makeSpi(async () => ({ ok: true as const, data: makeProof({ policy_digest: "0".repeat(64) }) })).spi }),
    ]) {
      expect(await verifyManagedSubmission(input)).toMatchObject({ ok: false });
    }

    const hinted = makeArgs() as unknown as Record<string, unknown>;
    hinted.spi_url = "https://untrusted.example/spi";
    const spi = makeSpi();
    const result = await verifyManagedSubmission(makeVerifyInput({ raw: hinted, spi: spi.spi }));
    expect(result).toMatchObject({ ok: false, code: "invalid" });
    expect(spi.getReceipt).not.toHaveBeenCalled();
  });

  it("locks a revocation latch so an older unrevoked response cannot revive the receipt", async () => {
    const guard = new ManagedBatchReceiptGuard();
    const revoked = makeProof({ revoked: true });
    const revokedSpi = makeSpi(async () => ({ ok: true as const, data: revoked }));
    expect(
      await verifyManagedSubmission(makeVerifyInput({ spi: revokedSpi.spi, guard }))
    ).toMatchObject({ ok: false, code: "stale" });
    expect(guard.isRevoked("r1")).toBe(true);

    const freshSpi = makeSpi(async () => ({ ok: true as const, data: makeProof({ revoked: false }) }));
    expect(
      await verifyManagedSubmission(makeVerifyInput({ spi: freshSpi.spi, guard }))
    ).toMatchObject({ ok: false, code: "stale" });
  });

  it("enforces the 60s proof lifetime, 5s skew and 5s early expiry plus the 55s monotonic request cap", async () => {
    const issued = Date.parse(PROOF.issued_at) / 1000;
    const expires = Date.parse(PROOF.expires_at) / 1000;
    const changes: Array<Partial<Parameters<typeof verifyManagedSubmission>[0]>> = [
      { session: makeSession({ serverNowSeconds: expires - 4 }) },
      { session: makeSession({ serverNowSeconds: issued - 6 }) },
      { session: makeSession({ serverNowSeconds: expires + 10 }) },
      {
        session: makeSession({
          monotonicRequestStartedSeconds: 1000,
          monotonicNowSeconds: 1055,
        }),
      },
      {
        spi: makeSpi(async () => ({
          ok: true as const,
          data: makeProof({ expires_at: "2026-12-28T10:01:01Z" }),
        })).spi,
      },
    ];
    for (const change of changes) {
      expect(await verifyManagedSubmission(makeVerifyInput(change))).toMatchObject({ ok: false });
    }
  });

  it("separates fresh publishable checks from retained servable checks", async () => {
    const retained = makeProof({ publishable: false, current_activation: 3 });
    const spi = makeSpi(async () => ({ ok: true as const, data: retained }));
    expect(
      await verifyManagedSubmission(makeVerifyInput({ spi: spi.spi, purpose: "submit" }))
    ).toMatchObject({ ok: false, code: "stale" });
    expect(
      await verifyManagedSubmission(makeVerifyInput({ spi: spi.spi, purpose: "renew" }))
    ).toMatchObject({ ok: true });

    const gone = makeProof({ servable: false });
    const goneSpi = makeSpi(async () => ({ ok: true as const, data: gone }));
    expect(
      await verifyManagedSubmission(makeVerifyInput({ spi: goneSpi.spi, purpose: "renew" }))
    ).toMatchObject({ ok: false, code: "denied" });
  });

  it("retries a read once only for timeout/5xx/unknown within the 7s budget and 3s request cap", async () => {
    let calls = 0;
    const timeoutThenOk = makeSpi({
      getReceipt: async () => {
        calls += 1;
        return calls === 1
          ? { ok: false, code: "timeout", retryable: true }
          : { ok: true, data: makeProof() };
      },
    });
    expect(
      await verifyManagedSubmission(makeVerifyInput({ spi: timeoutThenOk.spi }))
    ).toMatchObject({ ok: true });
    expect(timeoutThenOk.getReceipt).toHaveBeenCalledTimes(2);
    expect(timeoutThenOk.getReceipt.mock.calls[0][1]).toMatchObject({ timeoutMs: 3000 });
    expect(timeoutThenOk.getReceipt.mock.calls[1][1]).toMatchObject({ timeoutMs: 3000 });

    for (const failure of [
      { code: "stale" as const, httpStatus: 410 },
      { code: "not_found" as const, httpStatus: 404 },
      { code: "conflict" as const, httpStatus: 409 },
    ]) {
      const noRetry = makeSpi({
        getReceipt: async () => ({ ok: false, ...failure }),
      });
      const result = await verifyManagedSubmission(makeVerifyInput({ spi: noRetry.spi }));
      expect(result).toMatchObject({ ok: false });
      expect(noRetry.getReceipt).toHaveBeenCalledTimes(1);
    }

    let attempts = 0;
    let clock = 0;
    const result = await callTrustedSpiWithBudget(async (options) => {
      attempts += 1;
      if (attempts === 1) {
        expect(options.timeoutMs).toBe(3000);
        clock = 5000;
        return { ok: false, code: "timeout", retryable: true };
      }
      expect(options.timeoutMs).toBe(2000);
      return { ok: true, data: "ok" };
    }, { nowMs: () => clock });
    expect(result).toEqual({ ok: true, data: "ok" });
    expect(attempts).toBe(2);
  });
});
