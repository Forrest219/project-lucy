/**
 * REQ-0271 — detailEligibility summary builder (GR segment 1; segment-2 wires MCP).
 * Spec: docs/specs/lucy-20261214-hive-grain-disclosure-spec.md
 */
import { describe, expect, it } from "vitest";
import {
  buildDetailEligibilitySummary,
  GRAIN_UNPROVEN_HANDOFF_MESSAGE
} from "../proxy/detail-eligibility";

describe("REQ-0271 detailEligibility summary", () => {
  it("omits summary when disclosure is unsafe or visible columns are empty", () => {
    expect(
      buildDetailEligibilitySummary({
        canDisclose: false,
        visibleColumnCount: 5,
        proofCurrent: true,
        displayOrigin: "inferred_all_columns",
        identityVisible: true
      })
    ).toBeNull();

    expect(
      buildDetailEligibilitySummary({
        canDisclose: true,
        visibleColumnCount: 0,
        proofCurrent: true,
        displayOrigin: "manifest_pk",
        identityVisible: true,
        plannerGrainOrigin: "manifest_pk"
      })
    ).toBeNull();
  });

  it("omits summary when identity refs are not safely visible (visibility protection)", () => {
    expect(
      buildDetailEligibilitySummary({
        canDisclose: true,
        visibleColumnCount: 4,
        proofCurrent: true,
        displayOrigin: "governed_overlay",
        identityVisible: false,
        plannerGrainOrigin: "governed_overlay"
      })
    ).toBeNull();
  });

  it("marks publication block and unknown identity when proof is not current", () => {
    expect(
      buildDetailEligibilitySummary({
        canDisclose: true,
        visibleColumnCount: 4,
        proofCurrent: false,
        displayOrigin: "inferred_all_columns",
        identityVisible: true
      })
    ).toEqual({
      displayOrigin: "inferred_all_columns",
      identity: "unknown",
      blockedAt: "publication"
    });
  });

  it("F1 / unproven: inferred display origin yields unproven identity and identity block", () => {
    expect(
      buildDetailEligibilitySummary({
        canDisclose: true,
        visibleColumnCount: 15,
        proofCurrent: true,
        displayOrigin: "inferred_all_columns",
        identityVisible: true,
        plannerDetailReason: "row_identity_unproven"
      })
    ).toEqual({
      displayOrigin: "inferred_all_columns",
      identity: "unproven",
      blockedAt: "identity"
    });
  });

  it("invalid declaration stays invalid and does not fall back to PK", () => {
    expect(
      buildDetailEligibilitySummary({
        canDisclose: true,
        visibleColumnCount: 5,
        proofCurrent: true,
        displayOrigin: "governed_overlay",
        identityVisible: true,
        plannerDetailReason: "definition_invalid"
      })
    ).toEqual({
      displayOrigin: "governed_overlay",
      identity: "invalid",
      blockedAt: "identity"
    });
  });

  it("G1/G2 declared identity uses planner origin without claiming uniqueness", () => {
    expect(
      buildDetailEligibilitySummary({
        canDisclose: true,
        visibleColumnCount: 4,
        proofCurrent: true,
        displayOrigin: "catalog_governed",
        identityVisible: true,
        plannerGrainOrigin: "catalog_governed"
      })
    ).toEqual({
      displayOrigin: "catalog_governed",
      identity: "declared"
    });

    expect(
      buildDetailEligibilitySummary({
        canDisclose: true,
        visibleColumnCount: 4,
        proofCurrent: true,
        displayOrigin: "governed_overlay",
        identityVisible: true,
        plannerGrainOrigin: "governed_overlay"
      })
    ).toEqual({
      displayOrigin: "governed_overlay",
      identity: "declared"
    });
  });

  it("exposes ask-side handoff copy for unproven grain without requiring COUNT", () => {
    expect(GRAIN_UNPROVEN_HANDOFF_MESSAGE).toContain("尚未确认来源粒度");
    expect(GRAIN_UNPROVEN_HANDOFF_MESSAGE).toContain("治理人员");
    expect(GRAIN_UNPROVEN_HANDOFF_MESSAGE.toLowerCase()).not.toContain("count");
  });
});
