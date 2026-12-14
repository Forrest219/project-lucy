/**
 * REQ-0271 · detailEligibility summary (display origin + identity + optional block).
 *
 * Authority: docs/specs/lucy-20261214-hive-grain-disclosure-spec.md
 *
 * Pure decision helper for segment-2 integration. Do not write diagnosis fields
 * back into governance YAML. Old clients may ignore this optional summary.
 *
 * ## Segment-2 call sites (do not edit those files in GR segment 1)
 *
 * - `mcp-proxy.ts` / source-read success path: after authorize + visible
 *   projection, call `buildDetailEligibilitySummary`. Attach the returned
 *   object under a stable optional key (e.g. `detailEligibility`) on the
 *   source-read / explain / deny payload. Omit the key when this returns null.
 * - `field-exposure*` / visibility gates: pass `canDisclose=false` or
 *   `identityVisible=false` when disclosure would reveal hidden dependencies
 *   or zero visible columns — summary must be omitted, not fabricated.
 * - `detail-grain.ts` already owns planner `grainOrigin`. Pass its real
 *   origin / `detailReason` here; never map `inferred_all_columns` into
 *   planner execution.
 * - `index.ts` / HTTP surfaces: reuse the same helper if a WebUI read path
 *   mirrors source eligibility; keep publish-progress (REQ-0212) out of this
 *   summary.
 */

import type { GrainDisplayOrigin } from "../hive/grain-display.js";

export type DetailEligibilityIdentity = "declared" | "unproven" | "invalid" | "unknown";

export type DetailEligibilityBlockedAt = "publication" | "identity";

export type DetailEligibilitySummary = {
  displayOrigin: GrainDisplayOrigin;
  identity: DetailEligibilityIdentity;
  /** Only when known and disclosable. Absence does not promise query success. */
  blockedAt?: DetailEligibilityBlockedAt;
};

export type PlannerGrainOrigin = "governed_overlay" | "catalog_governed" | "manifest_pk";

export type BuildDetailEligibilityInput = {
  /** Authorization + safe disclosure already established by the caller. */
  canDisclose: boolean;
  /** Visible projected columns after exposure / ACL. */
  visibleColumnCount: number;
  /** Current publish-authority proof for this generation. */
  proofCurrent: boolean;
  /** Origin recorded by source-closure projection (not inferred from column counts). */
  displayOrigin: GrainDisplayOrigin;
  /**
   * Whether identity columns / grain refs remain visible after exposure.
   * When false, omit the summary so existing visibility protection applies.
   */
  identityVisible: boolean;
  /**
   * Planner origin when grain resolved OK. Must not be inferred_all_columns.
   * Null/undefined when planner denied or was not consulted.
   */
  plannerGrainOrigin?: PlannerGrainOrigin | null;
  /**
   * Planner deny reason when identity was evaluated. Used to distinguish
   * unproven vs invalid without inventing uniqueness claims.
   */
  plannerDetailReason?: string | null;
};

/**
 * Build the optional detailEligibility summary for an authorized visible source.
 *
 * Returns null when the Spec requires omission (cannot disclose, zero visible
 * columns, or identity not safely visible).
 */
export function buildDetailEligibilitySummary(
  input: BuildDetailEligibilityInput
): DetailEligibilitySummary | null {
  if (!input.canDisclose) return null;
  if (input.visibleColumnCount <= 0) return null;
  if (!input.identityVisible) return null;

  const displayOrigin = input.displayOrigin || "unknown";

  if (!input.proofCurrent) {
    return {
      displayOrigin,
      identity: "unknown",
      blockedAt: "publication"
    };
  }

  const identity = resolveIdentity(input);
  const summary: DetailEligibilitySummary = { displayOrigin, identity };
  if (identity === "unproven" || identity === "invalid") {
    summary.blockedAt = "identity";
  }
  return summary;
}

function resolveIdentity(input: BuildDetailEligibilityInput): DetailEligibilityIdentity {
  const reason = input.plannerDetailReason ?? null;
  if (reason === "definition_invalid") return "invalid";
  if (reason === "row_identity_unproven" || reason === "no_grain") return "unproven";

  if (
    input.plannerGrainOrigin === "governed_overlay" ||
    input.plannerGrainOrigin === "catalog_governed" ||
    input.plannerGrainOrigin === "manifest_pk"
  ) {
    // declared = planner may adopt the declaration; uniqueness is not proven.
    return "declared";
  }

  // Display fell back to all columns or unknown — not an executable declaration.
  if (
    input.displayOrigin === "inferred_all_columns" ||
    input.displayOrigin === "none" ||
    input.displayOrigin === "unknown"
  ) {
    return "unproven";
  }

  return "unknown";
}

/**
 * Ask-side handoff copy when object ACL holds, proof is current, but identity
 * is still unproven. Agents must not invent COUNT / aggregate substitutes.
 */
export const GRAIN_UNPROVEN_HANDOFF_MESSAGE =
  "此表尚未确认来源粒度，请联系治理人员。确认并发布后可重试原请求。";
