/**
 * REQ-0289 — machine-readable completeness explanation for the read-only
 * audit reconciliation API.
 *
 * The explanation separates three things callers used to conflate:
 *   - a page that is not fully fetched        → `partial_page` / `pagination_more`
 *   - a formal (mode=complete) proof failure  → `fail_closed`
 *   - a diagnostic read with incomplete proof → `diagnostic_incomplete`
 *
 * It never widens as-of S proof and never turns "incomplete" into "complete".
 */

import type { AsOfSProof } from "../proxy/audit-as-of-proof.js";

export type CompletenessStatus =
  | "complete"
  | "partial_page"
  | "diagnostic_incomplete"
  | "fail_closed";

export type CompletenessMissingCode =
  | "pagination_more"
  | "projection_lag"
  | "ledger_seq_unavailable"
  | "as_of_proof_missing_base_facts"
  | "as_of_proof_missing_revisions"
  | "as_of_proof_missing_relations"
  | "as_of_proof_missing_aggregates"
  | "row_or_query_limit";

export type CompletenessNextAction =
  | "fetch_next_page"
  | "wait_projection"
  | "use_diagnostic"
  | "narrow_filter"
  | "contact_governance"
  | "none";

export type CompletenessMissingItem = {
  code: CompletenessMissingCode;
  count?: number;
  dimension?: string;
  message: string;
  nextAction: CompletenessNextAction;
};

export type CompletenessExplanation = {
  schemaVersion: "audit-reconciliation-completeness/v1";
  status: CompletenessStatus;
  covers: {
    /** 本次请求的读取口径：complete（正式）或 diagnostic（诊断）。 */
    course: CompletenessExplanationInput["mode"];
    watermarkSeq: number | null;
    snapshotId: string | null;
    metricUnit: string | null;
    timeRange: { from: string; to: string; timezone: string } | null;
    filter: unknown;
    returned: number | null;
    totalMatched: number | null;
  };
  missing: CompletenessMissingItem[];
  next: { action: CompletenessNextAction; cursor?: string };
};

export type CompletenessContextLike = {
  watermarkSeq: number;
  snapshotId: string;
  metricUnit: string;
  timeRange: { from: string; to: string; timezone: string };
  filter: unknown;
};

export type CompletenessExplanationInput = {
  mode: "complete" | "diagnostic";
  context?: CompletenessContextLike | null;
  /** Fallbacks used when an error is raised before a full context is built. */
  watermarkSeq?: number | null;
  snapshotId?: string | null;
  metricUnit?: string | null;
  timeRange?: { from: string; to: string; timezone: string } | null;
  filter?: unknown;
  projectionCoverage?: { covered: boolean; reason?: string } | null;
  ledgerSeqUnavailable?: boolean;
  asOfProof?: Pick<AsOfSProof, "ok" | "missingSets"> | null;
  page?: {
    returned: number;
    totalMatched: number;
    nextCursor: string | null;
    complete: boolean;
  } | null;
  rowLimit?: { hit: true; limit: number; message?: string } | null;
};

const PROOF_DIMENSIONS: Array<[string, CompletenessMissingCode]> = [
  ["baseFacts", "as_of_proof_missing_base_facts"],
  ["revisions", "as_of_proof_missing_revisions"],
  ["relations", "as_of_proof_missing_relations"],
  ["aggregates", "as_of_proof_missing_aggregates"]
];

export function buildCompletenessExplanation(
  input: CompletenessExplanationInput
): CompletenessExplanation {
  const missing: CompletenessMissingItem[] = [];
  const mode = input.mode;

  if (input.projectionCoverage && !input.projectionCoverage.covered) {
    missing.push({
      code: "projection_lag",
      message: `投影未追平账本上界（${input.projectionCoverage.reason ?? "unknown"}）`,
      nextAction: "wait_projection"
    });
  }
  if (input.ledgerSeqUnavailable) {
    missing.push({
      code: "ledger_seq_unavailable",
      message: "审计行缺少账本序号 ledger_seq，无法证明对账范围完整",
      nextAction: "contact_governance"
    });
  }
  if (input.asOfProof && !input.asOfProof.ok) {
    let proofMissingAdded = false;
    for (const [dimension, code] of PROOF_DIMENSIONS) {
      const ids = input.asOfProof.missingSets?.[dimension];
      if (Array.isArray(ids) && ids.length > 0) {
        proofMissingAdded = true;
        missing.push({
          code,
          dimension,
          count: ids.length,
          message: `as-of S 证明缺少 ${dimension} 证据 ${ids.length} 项`,
          nextAction: mode === "complete" ? "use_diagnostic" : "contact_governance"
        });
      }
    }
    if (!proofMissingAdded) {
      // A failed proof with no declared missing dimension still must not read
      // as complete. Name the base facts so callers always get a reason code.
      missing.push({
        code: "as_of_proof_missing_base_facts",
        dimension: "baseFacts",
        count: 0,
        message: "as-of S 证明未通过且未给出缺失维度",
        nextAction: mode === "complete" ? "use_diagnostic" : "contact_governance"
      });
    }
  }

  const proofOrCoverageFailed =
    Boolean(input.projectionCoverage && !input.projectionCoverage.covered) ||
    Boolean(input.ledgerSeqUnavailable) ||
    Boolean(input.asOfProof && !input.asOfProof.ok);

  const page = input.page ?? null;
  let status: CompletenessStatus;
  if (mode === "complete" && proofOrCoverageFailed) {
    status = "fail_closed";
  } else if (mode === "diagnostic" && proofOrCoverageFailed) {
    status = "diagnostic_incomplete";
  } else if (page && (page.nextCursor !== null || !page.complete)) {
    status = "partial_page";
    missing.push({
      code: "pagination_more",
      count: Math.max(0, page.totalMatched - page.returned),
      message: "当前页未覆盖全部匹配行；解析结果既非账本/证明失败，也不构成完整集合",
      nextAction: "fetch_next_page"
    });
  } else if (input.rowLimit?.hit) {
    status = "partial_page";
    missing.push({
      code: "row_or_query_limit",
      count: input.rowLimit.limit,
      message: input.rowLimit.message ?? "达到单次导出行数上限",
      nextAction: "narrow_filter"
    });
  } else {
    status = "complete";
  }

  // Next action follows the first declared gap in priority order.
  let next: CompletenessExplanation["next"] = { action: "none" };
  if (missing.length > 0) {
    const first = missing[0]!;
    next = { action: first.nextAction };
    if (first.code === "pagination_more" && page?.nextCursor) {
      next.cursor = page.nextCursor;
    }
  }

  const context = input.context;
  return {
    schemaVersion: "audit-reconciliation-completeness/v1",
    status,
    covers: {
      course: mode,
      watermarkSeq: context?.watermarkSeq ?? input.watermarkSeq ?? null,
      snapshotId: context?.snapshotId ?? input.snapshotId ?? null,
      metricUnit: context?.metricUnit ?? input.metricUnit ?? null,
      timeRange: context?.timeRange ?? input.timeRange ?? null,
      filter: context?.filter ?? input.filter ?? null,
      returned: page ? page.returned : null,
      totalMatched: page ? page.totalMatched : null
    },
    missing,
    next
  };
}
