import { describe, expect, it } from "vitest";
import { PROOF,
  REV_A,
  REV_B,
  makeColumns,
  makeContract,
  makeFakeBase,
  makePreviewInput,
  makePreviewResponse,
  makeRegistry,
  makeReviewer,
  makeSpi,
  makeStagedRecord } from "./managed-fixtures";
import { previewManagedBatchByReceipt } from "../managed-batch-consumption";

describe("L1 receipt-located preview", () => {
  it("locates only by receipt/version/run, caps at 50, reports truncation and keeps preview-only framing", async () => {
    const fake = makeFakeBase({
      records: [
        makeStagedRecord({
          warnings: ["B_WARN"],
          coverage: { start: "p2", end: "p2", complete: true, partitions: ["p2"] },
        }),
      ],
    });
    const spi = makeSpi();
    const result = await previewManagedBatchByReceipt(
      makePreviewInput({ base: fake.base, spi: spi.spi, limit: 500 })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preview).toMatchObject({
      preview_only: true,
      publish_approval_required: true,
      row_policy_protected: false,
      product_id: "sample",
      revision_id: REV_A,
      run_id: "u1",
      receipt_id: "r1",
      logical_id: "items",
      output_digest: PROOF.output_digest,
      limit: 50,
      row_count: 51,
      sample_count: 50,
      truncated: true,
      warnings: ["B_WARN"],
      coverage: { start: "p2", end: "p2", complete: true, partitions: ["p2"] },
    });
    expect(result.preview.rows).toHaveLength(50);
    expect(spi.getPreview).toHaveBeenCalledWith("r1", "items", 50, expect.anything());
    expect(spi.getReceipt).toHaveBeenCalledWith("r1", expect.anything());
  });

  it("denies non-independent, non-preview or self reviewers and never falls back to product latest", async () => {
    for (const reviewer of [
      makeReviewer({ independent: false }),
      makeReviewer({ can_preview: false }),
      makeReviewer({ full_view_scope: false }),
      makeReviewer({ allowed_views: [] }),
      makeReviewer({ subject_id: "actor1" }),
      makeReviewer({ subject_id: "owner1" }),
      makeReviewer({ allowed_columns: { items: [] } }),
    ]) {
      const spi = makeSpi();
      const result = await previewManagedBatchByReceipt(
        makePreviewInput({ reviewer, spi: spi.spi })
      );
      expect(result).toMatchObject({ ok: false, code: "denied" });
      expect(spi.getPreview).not.toHaveBeenCalled();
    }

    const other = makeFakeBase({
      records: [
        makeStagedRecord({
          batch_id: "b_other",
          receipt_id: "r_other",
        }),
      ],
    });
    const spi = makeSpi();
    const result = await previewManagedBatchByReceipt(
      makePreviewInput({ base: other.base, spi: spi.spi })
    );
    expect(result).toMatchObject({ ok: false, code: "denied" });
    expect(spi.getPreview).not.toHaveBeenCalled();
  });

  it("rejects locator, count/truncation, sensitive-column and row-policy-proof violations", async () => {
    const badResponses: Array<Record<string, unknown>> = [
      { revision_id: REV_B },
      { run_id: "u_other" },
      { logical_id: "other" },
      { output_digest: "0".repeat(64) },
      { sample_count: 49 },
      { truncated: false },
      { row_count: 50, sample_count: 50, truncated: true },
      { sample_count: 51, rows: Array.from({ length: 51 }, () => ({ sku: "1" })) },
      { rows: Array.from({ length: 50 }, () => ({ sku: "1", secret: "x" })) },
    ];
    for (const response of badResponses) {
      const spi = makeSpi({
        getPreview: async () => ({
          ok: true as const,
          data: makePreviewResponse(response),
        }),
      });
      const result = await previewManagedBatchByReceipt(makePreviewInput({ spi: spi.spi }));
      expect(result).toMatchObject({ ok: false });
    }

    const sensitiveFake = makeFakeBase({
      records: [
        makeStagedRecord({
          views: [
            {
              logical_id: "items",
              name: "v_x1",
              requires_row_policy: false,
              preserved_keys: [],
            },
          ],
        }),
      ],
    });
    const sensitive = await previewManagedBatchByReceipt(
      makePreviewInput({
        base: sensitiveFake.base,
        registry: makeRegistry({
          registration: {
            contract: makeContract({
              views: [
                {
                  logical_id: "items",
                  name: "v_x1",
                  grain: ["sku"],
                  columns: makeColumns(),
                  sensitive_columns: ["sku"],
                },
              ],
            }),
          },
        }),
      })
    );
    expect(sensitive).toMatchObject({ ok: false });

    const unprotected = makeFakeBase({
      records: [
        makeStagedRecord({
          row_policy_verified: false,
          views: [
            {
              logical_id: "items",
              name: "v_x1",
              requires_row_policy: true,
              preserved_keys: ["sku"],
            },
          ],
        }),
      ],
    });
    expect(
      await previewManagedBatchByReceipt(
        makePreviewInput({ base: unprotected.base })
      )
    ).toMatchObject({ ok: false });
  });

  it("isolates latest attempts: same-version failure keeps B previewable, new-activation failure blocks it", async () => {
    const sameFake = makeFakeBase({ records: [makeStagedRecord()] });
    const sameSpi = makeSpi({
      getStatus: async () => ({
        ok: true as const,
        data: {
          receipt_id: "r1",
          run_id: "u1",
          revision_id: REV_A,
          latest_attempt: {
            run_id: "u3",
            revision_id: REV_A,
            activation: 1,
            state: "failed",
            at: "2026-12-28T10:02:00Z",
          },
        },
      }),
    });
    expect(
      await previewManagedBatchByReceipt(
        makePreviewInput({ base: sameFake.base, spi: sameSpi.spi })
      )
    ).toMatchObject({ ok: true });

    const newFake = makeFakeBase({ records: [makeStagedRecord()] });
    const newSpi = makeSpi({
      getStatus: async () => ({
        ok: true as const,
        data: {
          receipt_id: "r1",
          run_id: "u1",
          revision_id: REV_A,
          latest_attempt: {
            run_id: "u4",
            revision_id: REV_B,
            activation: 2,
            state: "failed",
            at: "2026-12-28T10:03:00Z",
          },
        },
      }),
    });
    const blocked = await previewManagedBatchByReceipt(
      makePreviewInput({ base: newFake.base, spi: newSpi.spi })
    );
    expect(blocked).toMatchObject({ ok: false });
    expect(newSpi.getPreview).not.toHaveBeenCalled();
  });
});
