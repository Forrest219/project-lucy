import schema from "../schemas/managed-batch.v1.schema.json";
import { describe, expect, it } from "vitest";
import { type ActualReadSnapshot, type ManagedSubmissionInput, verifyManagedSubmission } from "../managed-batch-consumption";
import { makeActualRead,
  makeArgs,
  makeContract,
  makePrincipal,
  makeProof,
  makeRegistry,
  makeSpi,
  makeVerifyInput,
  protectedFixture } from "./managed-fixtures";
import { digest } from "../managed-batch";

describe("L1 actual source/target reads and warnings", () => {
  it("rejects target drift, undeclared views, column type/nullability mismatch and overlay order drift", async () => {
    const mutations: Array<(actual: ActualReadSnapshot, args: ManagedSubmissionInput) => void> = [
      (actual) => { actual.target.engine = "postgres"; },
      (actual) => { actual.target.connection_id = "c2"; },
      (actual) => { actual.target.schema = "other"; },
      (actual) => {
        actual.target.views.push({ name: "audit_events", columns: [{ name: "id", type: "INT", nullable: false }] });
      },
      (actual) => { actual.target.views[0].columns[0].type = "BIGINT"; },
      (actual) => { actual.target.views[0].columns[0].nullable = true; },
      (actual) => {
        actual.target.views[0].columns.push({ name: "extra", type: "TEXT", nullable: true });
      },
      (_actual, args) => {
        args.overlays["overlays/v_x1.yaml"] = args.overlays["overlays/v_x1.yaml"].replace(
          "name: sku",
          "name: other"
        );
      },
    ];
    for (const mutate of mutations) {
      const actual = makeActualRead();
      const args = makeArgs();
      mutate(actual, args);
      const result = await verifyManagedSubmission(
        makeVerifyInput({
          raw: args,
          actualRead: actual,
          spi: makeSpi(async () => ({
            ok: true as const,
            data: makeProof({ request_digest: digest(args) }),
          })).spi,
        })
      );
      expect(result).toMatchObject({ ok: false });
    }

    const { args, registration, actual } = protectedFixture();
    const contract = structuredClone(registration);
    contract.contract.views[0].columns = [
      { name: "sku", type: "INT", nullable: false },
      { name: "region", type: "VARCHAR", nullable: true },
    ];
    actual.target.views[0].columns = structuredClone(contract.contract.views[0].columns);
    args.overlays["overlays/v_x1.yaml"] = args.overlays["overlays/v_x1.yaml"].replace(
      "  - name: sku\n    description: Item\n  - name: region\n    description: Region\n",
      "  - name: region\n    description: Region\n  - name: sku\n    description: Item\n"
    );
    const proof = makeProof({
      policy_digest: digest(contract.sources),
      request_digest: digest(args),
    });
    const result = await verifyManagedSubmission(
      makeVerifyInput({
        raw: args,
        actualRead: actual,
        registry: { principals: [makePrincipal()], registrations: [contract] },
        spi: makeSpi(async () => ({ ok: true as const, data: proof })).spi,
      })
    );
    expect(result).toMatchObject({ ok: false, reason: "overlay_column_order_mismatch" });
  });

  it("binds protected source policies, preserved keys and real source columns", async () => {
    const good = protectedFixture();
    const goodSpi = makeSpi(async () => ({ ok: true as const, data: good.proof }));
    expect(
      await verifyManagedSubmission(
        makeVerifyInput({
          raw: good.args,
          actualRead: good.actual,
          registry: { principals: [makePrincipal()], registrations: [good.registration] },
          spi: goodSpi.spi,
        })
      )
    ).toMatchObject({ ok: true });

    const targetMissing = protectedFixture();
    targetMissing.actual.target.views[0].columns = targetMissing.actual.target.views[0].columns.filter(
      (column) => column.name !== "region"
    );
    const targetSpi = makeSpi(async () => ({ ok: true as const, data: targetMissing.proof }));
    expect(
      await verifyManagedSubmission(
        makeVerifyInput({
          raw: targetMissing.args,
          actualRead: targetMissing.actual,
          registry: {
            principals: [makePrincipal()],
            registrations: [targetMissing.registration],
          },
          spi: targetSpi.spi,
        })
      )
    ).toMatchObject({ ok: false });

    const sourceMissing = protectedFixture();
    sourceMissing.actual.sources[0].columns = sourceMissing.actual.sources[0].columns.filter(
      (column) => column.name !== "region"
    );
    const sourceSpi = makeSpi(async () => ({ ok: true as const, data: sourceMissing.proof }));
    expect(
      await verifyManagedSubmission(
        makeVerifyInput({
          raw: sourceMissing.args,
          actualRead: sourceMissing.actual,
          registry: {
            principals: [makePrincipal()],
            registrations: [sourceMissing.registration],
          },
          spi: sourceSpi.spi,
        })
      )
    ).toMatchObject({ ok: false });

    const sourceDrift = protectedFixture();
    sourceDrift.actual.sources[0].table = "other";
    const driftSpi = makeSpi(async () => ({ ok: true as const, data: sourceDrift.proof }));
    expect(
      await verifyManagedSubmission(
        makeVerifyInput({
          raw: sourceDrift.args,
          actualRead: sourceDrift.actual,
          registry: {
            principals: [makePrincipal()],
            registrations: [sourceDrift.registration],
          },
          spi: driftSpi.spi,
        })
      )
    ).toMatchObject({ ok: false });
  });

  it("preserves accepted WARN codes and fails closed on unapproved warnings", async () => {
    const args = makeArgs();
    args.bundle.evidence_summary.batch.quality = "WARN";
    args.bundle.evidence_summary.batch.warnings = ["LATE_SOURCE"];
    const proof = makeProof({ request_digest: digest(args) });
    const spi = makeSpi(async () => ({ ok: true as const, data: proof }));
    const verified = await verifyManagedSubmission(makeVerifyInput({ raw: args, spi: spi.spi }));
    expect(verified).toMatchObject({ ok: true });
    if (verified.ok) expect(verified.data.warnings).toEqual(["LATE_SOURCE"]);

    const unknown = makeArgs();
    unknown.bundle.evidence_summary.batch.quality = "WARN";
    unknown.bundle.evidence_summary.batch.warnings = ["NOT_APPROVED"];
    const unknownSpi = makeSpi(async () => ({
      ok: true as const,
      data: makeProof({ request_digest: digest(unknown) }),
    }));
    expect(
      await verifyManagedSubmission(makeVerifyInput({ raw: unknown, spi: unknownSpi.spi }))
    ).toMatchObject({ ok: false });

    const noAllowList = makeRegistry({
      registration: {
        contract: makeContract({ approved_warning_codes: [] }),
      },
    });
    expect(
      await verifyManagedSubmission(
        makeVerifyInput({ raw: args, spi: spi.spi, registry: noAllowList })
      )
    ).toMatchObject({ ok: false });
  });
});
