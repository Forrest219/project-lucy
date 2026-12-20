import { describe, expect, it } from "vitest";
import { buildCompletenessExplanation } from "../admin/reconciliation-completeness.js";

const context = {
  watermarkSeq: 42,
  snapshotId: "snap-1",
  metricUnit: "tool_call",
  timeRange: { from: "2026-12-18T00:00:00.000Z", to: "2026-12-20T00:00:00.000Z", timezone: "Asia/Shanghai" },
  filter: { hours: 168, tool: "lucy_query" }
};

describe("REQ-0289 completenessExplanation", () => {
  it("complete when proof ok and page fully fetched", () => {
    const explanation = buildCompletenessExplanation({
      mode: "complete",
      context,
      projectionCoverage: { covered: true, reason: "caught_up" },
      asOfProof: { ok: true, missingSets: {} },
      page: { returned: 2, totalMatched: 2, nextCursor: null, complete: true }
    });
    expect(explanation).toMatchObject({
      schemaVersion: "audit-reconciliation-completeness/v1",
      status: "complete",
      covers: {
        watermarkSeq: 42,
        snapshotId: "snap-1",
        metricUnit: "tool_call",
        returned: 2,
        totalMatched: 2
      },
      missing: [],
      next: { action: "none" }
    });
  });

  it("pagination_more is partial_page, never fail_closed", () => {
    const explanation = buildCompletenessExplanation({
      mode: "complete",
      context,
      projectionCoverage: { covered: true },
      asOfProof: { ok: true, missingSets: {} },
      page: { returned: 50, totalMatched: 104978, nextCursor: "cursor-1", complete: false }
    });
    expect(explanation.status).toBe("partial_page");
    expect(explanation.missing).toEqual([
      expect.objectContaining({
        code: "pagination_more",
        count: 104928,
        nextAction: "fetch_next_page"
      })
    ]);
    expect(explanation.next).toEqual({ action: "fetch_next_page", cursor: "cursor-1" });
  });

  it("projection_lag is fail_closed in complete mode and diagnostic_incomplete in diagnostic mode", () => {
    const complete = buildCompletenessExplanation({
      mode: "complete",
      context,
      projectionCoverage: { covered: false, reason: "lagging" }
    });
    expect(complete.status).toBe("fail_closed");
    expect(complete.missing).toEqual([
      expect.objectContaining({ code: "projection_lag", nextAction: "wait_projection" })
    ]);
    expect(complete.next).toEqual({ action: "wait_projection" });

    const diagnostic = buildCompletenessExplanation({
      mode: "diagnostic",
      context,
      projectionCoverage: { covered: false, reason: "lagging" }
    });
    expect(diagnostic.status).toBe("diagnostic_incomplete");
    expect(diagnostic.missing.map((item) => item.code)).toEqual(["projection_lag"]);
  });

  it("ledger_seq_unavailable names the governance gap", () => {
    const explanation = buildCompletenessExplanation({
      mode: "complete",
      context,
      projectionCoverage: { covered: true },
      ledgerSeqUnavailable: true
    });
    expect(explanation.status).toBe("fail_closed");
    expect(explanation.missing).toEqual([
      expect.objectContaining({ code: "ledger_seq_unavailable", nextAction: "contact_governance" })
    ]);
    expect(explanation.next.action).toBe("contact_governance");
  });

  it("maps all four as-of proof missing dimensions with counts", () => {
    const explanation = buildCompletenessExplanation({
      mode: "complete",
      context,
      asOfProof: {
        ok: false,
        missingSets: {
          baseFacts: ["unpositioned_row:11", "unpositioned_row:12"],
          revisions: ["attribution_mutation_after_bound:3"],
          relations: ["source_row_after_bound:7"],
          aggregates: ["derived_from_base_facts"]
        }
      }
    });
    expect(explanation.status).toBe("fail_closed");
    expect(explanation.missing).toEqual([
      expect.objectContaining({ code: "as_of_proof_missing_base_facts", dimension: "baseFacts", count: 2 }),
      expect.objectContaining({ code: "as_of_proof_missing_revisions", dimension: "revisions", count: 1 }),
      expect.objectContaining({ code: "as_of_proof_missing_relations", dimension: "relations", count: 1 }),
      expect.objectContaining({ code: "as_of_proof_missing_aggregates", dimension: "aggregates", count: 1 })
    ]);
    expect(explanation.next.action).toBe("use_diagnostic");

    const diagnostic = buildCompletenessExplanation({
      mode: "diagnostic",
      context,
      asOfProof: { ok: false, missingSets: { baseFacts: ["x"], revisions: [], relations: [], aggregates: ["y"] } }
    });
    expect(diagnostic.status).toBe("diagnostic_incomplete");
    expect(diagnostic.missing.map((item) => item.code)).toEqual([
      "as_of_proof_missing_base_facts",
      "as_of_proof_missing_aggregates"
    ]);
  });

  it("row_or_query_limit is disclosed as partial_page with narrow_filter", () => {
    const explanation = buildCompletenessExplanation({
      mode: "complete",
      context,
      asOfProof: { ok: true, missingSets: {} },
      rowLimit: { hit: true, limit: 1000 }
    });
    expect(explanation.status).toBe("partial_page");
    expect(explanation.missing).toEqual([
      expect.objectContaining({ code: "row_or_query_limit", count: 1000, nextAction: "narrow_filter" })
    ]);
    expect(explanation.next.action).toBe("narrow_filter");
  });
});
