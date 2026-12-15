/**
 * REQ-0212 — pure MCP publication-guidance wire-up for authorized missing-proof
 * planning denials. Keeps original recovery enums; never advises sync or leaks
 * release identifiers on the MCP path.
 *
 * Spec: docs/specs/lucy-20261214-detail-publication-guidance-spec.md
 */

import {
  mcpPublicationAdviceFromGuidance,
  parsePublicationScope,
  readDetailPublicationGuidance,
  type PublicationObservationSnapshot,
  type PublicationScope,
  type ReadDetailPublicationGuidanceOptions
} from "../detail-publication-guidance.js";
import type { DetailRecovery } from "./detail-recovery.js";

/** MCP wire always uses weak capabilities — no batch ids, no sync action. */
export const MCP_PUBLICATION_GUIDANCE_CAPABILITIES = {
  canViewReleaseDetails: false,
  canAdviseManualSync: false
} as const;

const MISSING_PUBLICATION_PROOF_REASON = "definition_or_generation_unavailable";

export type McpPublicationAdvice = ReturnType<typeof mcpPublicationAdviceFromGuidance>;

export type EnrichPlanningDenialWithPublicationGuidanceInput = {
  baseRecovery: DetailRecovery;
  detailReason?: string;
  connectionId?: unknown;
  sourceName?: unknown;
  /** Outbound ACL recheck already passed for this connection/source. */
  sourceAuthorized: boolean;
  projectRoot: string;
  readOnce?: () => Promise<PublicationObservationSnapshot>;
  nowMs?: number;
  staleAfterMs?: number;
};

export type EnrichPlanningDenialWithPublicationGuidanceResult = {
  recovery: DetailRecovery;
  /** Prefer this over the legacy English planning hint in the readable body. */
  guidanceHint?: string;
  /** When set, refresh next_step.retryable; omit when enrichment was skipped. */
  retryable?: boolean;
  enriched: boolean;
};

export function isMissingPublicationProofDetailReason(
  detailReason: string | undefined
): boolean {
  return detailReason === MISSING_PUBLICATION_PROOF_REASON;
}

/**
 * Require both connectionId and sourceName. Same-name-only or connection-only
 * bags are rejected so we never speculate relatedness.
 */
export function resolveAuthorizedPublicationScope(input: {
  connectionId?: unknown;
  sourceName?: unknown;
}): PublicationScope | undefined {
  const scope = parsePublicationScope(input);
  if (!scope?.connectionId || !scope?.sourceName) return undefined;
  return {
    connectionId: scope.connectionId,
    sourceName: scope.sourceName
  };
}

/**
 * Map shared guidance advice onto public recovery without inventing new enums.
 * Wait → asker may resend after publish completes. Everything else keeps the
 * original governance handoff and only attaches a safe hint.
 */
export function applyMcpPublicationAdviceToRecovery(
  base: DetailRecovery,
  advice: McpPublicationAdvice
): DetailRecovery {
  const traceId = base.traceId;
  if (advice.publicationState === "proven") {
    return base;
  }

  if (advice.waitForPublication) {
    return {
      owner: "asker",
      action: "retry_same_request",
      phase: "planning",
      executionStatus: "not_executed",
      traceId,
      ...(advice.hint ? { hint: advice.hint } : {})
    };
  }

  // Dual-false MCP must never surface sync advice even if a buggy caller
  // forgot capabilities — keep handoff and a non-write hint.
  return {
    owner: "governance",
    action: "handoff",
    phase: "planning",
    executionStatus: "not_executed",
    traceId,
    ...(advice.hint ? { hint: advice.hint } : base.hint ? { hint: base.hint } : {})
  };
}

/**
 * Read-only enrichment for the authorized missing-proof branch.
 * Fail-open to the original recovery on any I/O / classification error.
 */
export async function enrichPlanningDenialWithPublicationGuidance(
  input: EnrichPlanningDenialWithPublicationGuidanceInput
): Promise<EnrichPlanningDenialWithPublicationGuidanceResult> {
  if (!isMissingPublicationProofDetailReason(input.detailReason)) {
    return { recovery: input.baseRecovery, enriched: false };
  }
  if (!input.sourceAuthorized) {
    return { recovery: input.baseRecovery, enriched: false };
  }
  const scope = resolveAuthorizedPublicationScope({
    connectionId: input.connectionId,
    sourceName: input.sourceName
  });
  if (!scope) {
    return { recovery: input.baseRecovery, enriched: false };
  }

  const options: ReadDetailPublicationGuidanceOptions = {
    projectRoot: input.projectRoot,
    guidanceVersion: 2,
    scope,
    capabilities: MCP_PUBLICATION_GUIDANCE_CAPABILITIES,
    ...(input.readOnce ? { readOnce: input.readOnce } : {}),
    ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
    ...(input.staleAfterMs !== undefined ? { staleAfterMs: input.staleAfterMs } : {})
  };

  try {
    const guidance = await readDetailPublicationGuidance(options);
    const advice = mcpPublicationAdviceFromGuidance(guidance);
    const recovery = applyMcpPublicationAdviceToRecovery(input.baseRecovery, advice);
    return {
      recovery,
      guidanceHint: recovery.hint,
      // Only an active related publish is MCP-retryable; never auto-poll.
      retryable: advice.waitForPublication === true,
      enriched: true
    };
  } catch {
    return { recovery: input.baseRecovery, enriched: false };
  }
}
