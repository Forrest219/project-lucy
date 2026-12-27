/**
 * REQ-030-020 最小面 / REQ-030-025 D9 — audit journey → sanitized Eval draft.
 *
 * Scope of this minimal surface:
 *   - Derive deterministic `tool_assertions` from an audit inquiry journey,
 *     including source-selection regex slots (`required_tool_input_regex` /
 *     `forbidden_tool_input_regex`).
 *   - Draft question text is SYNTHETIC — customer question preview/summary is
 *     never copied into the draft.
 *   - Draft is isolated under `inbox/eval-drafts/<domain>/<id>.yaml`, carries
 *     `review_status: needs_review`, and NEVER writes to `evals/**` or enqueues
 *     a run automatically.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { stringify as yamlStringify } from "yaml";
import type { FastifyInstance } from "fastify";
import type { ToolAssertion } from "./tool-assertions.js";
import { getAuditDb } from "../admin/audit.js";

export const JOURNEY_DRAFT_DIR_PREFIX = "inbox/eval-drafts";

export type JourneyCall = {
  tool?: string;
  outcome?: string;
  decisionReason?: string;
  args?: unknown;
};

export type AuditJourney = {
  turnId?: string;
  domain?: string;
  question?: {
    hash?: string;
    preview?: string;
    summary?: string;
    source?: string;
  };
  calls?: JourneyCall[];
};

export type JourneyDraft = {
  id: string;
  case_type: "single_turn";
  question: string;
  domain: string;
  skill_version: string;
  semantic_version: "synthetic_v1";
  model_id: string;
  expected_source: "semantic_layer";
  expected_measures: string[];
  candidate_sources: string[];
  sql_assertions: unknown[];
  tool_assertions: ToolAssertion[];
  result_assertions: unknown[];
  review_status: "needs_review";
  snapshot_date: string;
  notes: string;
};

export type JourneyDraftResult = {
  draft: JourneyDraft;
  yaml: string;
  draftPath: string;
  assertionCount: number;
  review_status: "needs_review";
  auto_registered: false;
  auto_batched: false;
};

const SAFE_SEGMENT = /^[a-z0-9][a-z0-9_-]*$/;
const TOOL_CALL_THRESHOLD = 3;
const QUESTION_BUDGET_MAX_CALLS = 20;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function escapeRegexLiteral(value: string): string {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function safeSegment(value: string): string {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Extracts source/table identifiers from a call's args object. Only keys that
 * name a source or table are considered; free-text question keys are ignored.
 */
export function extractSourceSelectors(args: unknown): string[] {
  if (!isPlainObject(args)) return [];
  const selectors: string[] = [];
  const directKeys = [
    "sourceName",
    "source_name",
    "source",
    "table",
    "tableName",
    "table_name",
    "physical_table",
    "physicalTable"
  ];
  for (const key of directKeys) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) selectors.push(value.trim());
  }
  if (selectors.length === 0) {
    const nested = args.source;
    if (isPlainObject(nested)) {
      for (const key of ["name", "id", "table", "sourceName"]) {
        const value = nested[key];
        if (typeof value === "string" && value.trim()) selectors.push(value.trim());
      }
    }
  }
  return sortedUnique(selectors);
}

function okCall(call: JourneyCall): boolean {
  return !call.outcome || call.outcome === "ok";
}

/**
 * Deterministic derivation (020 D4 / 030-025 D9):
 *   - repeated tool calls over threshold → max_tool_calls
 *   - total calls over question budget → max_total_tool_calls
 *   - successful calls with a source/table selector → required_tool_input_regex
 *   - denied calls with a source/table selector → forbidden_tool_input_regex
 * No LLM guessing; no assertion is produced when the signal is absent.
 */
export function deriveJourneyToolAssertions(journey: AuditJourney): {
  assertions: ToolAssertion[];
  notes: string[];
  selectors: string[];
} {
  const calls = Array.isArray(journey.calls) ? journey.calls : [];
  const assertions: ToolAssertion[] = [];
  const notes: string[] = [];

  const toolCounts = new Map<string, number>();
  for (const call of calls) {
    const tool = typeof call.tool === "string" ? call.tool.trim() : "";
    if (!tool) continue;
    toolCounts.set(tool, (toolCounts.get(tool) ?? 0) + 1);
  }
  for (const tool of [...toolCounts.keys()].sort()) {
    const times = toolCounts.get(tool) ?? 0;
    if (times > TOOL_CALL_THRESHOLD) {
      assertions.push({
        type: "max_tool_calls",
        tool,
        max: TOOL_CALL_THRESHOLD,
        reason: `该旅程对 ${tool} 调用 ${times} 次，超出预算 ${TOOL_CALL_THRESHOLD}`
      });
      notes.push(`max_tool_calls: ${tool}`);
    }
  }
  if (calls.length > QUESTION_BUDGET_MAX_CALLS) {
    assertions.push({
      type: "max_total_tool_calls",
      max: QUESTION_BUDGET_MAX_CALLS,
      reason: `该旅程共 ${calls.length} 次工具调用，超出问询预算 ${QUESTION_BUDGET_MAX_CALLS}`
    });
    notes.push("max_total_tool_calls");
  }

  const okSelectors = new Map<string, number>();
  const deniedSelectors = new Set<string>();
  for (const call of calls) {
    const selectors = extractSourceSelectors(call.args);
    for (const selector of selectors) {
      if (okCall(call)) {
        okSelectors.set(selector, (okSelectors.get(selector) ?? 0) + 1);
      } else if (call.outcome === "denied") {
        deniedSelectors.add(selector);
      }
    }
  }

  let primarySelector: string | null = null;
  if (okSelectors.size > 0) {
    primarySelector = [...okSelectors.entries()]
      .sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0]![0];
    assertions.push({
      type: "required_tool_input_regex",
      value: escapeRegexLiteral(primarySelector),
      reason: `脱敏合成：该旅程成功调用命中 source ${primarySelector}（选表正则断言槽）`
    });
    notes.push(`required_tool_input_regex: ${primarySelector}`);
  }

  for (const selector of [...deniedSelectors].sort()) {
    if (selector === primarySelector) continue;
    assertions.push({
      type: "forbidden_tool_input_regex",
      value: escapeRegexLiteral(selector),
      reason: `脱敏合成：该旅程在 source ${selector} 上被拒绝（禁选正则断言槽）`
    });
    notes.push(`forbidden_tool_input_regex: ${selector}`);
  }

  if (assertions.length === 0) {
    notes.push("未从该旅程反推出可判定的路径断言；本条为占位草稿，人工确认时可删除");
  }

  return {
    assertions,
    notes,
    selectors: sortedUnique([...okSelectors.keys(), ...deniedSelectors])
  };
}

export function synthesizeJourneyQuestion(journey: AuditJourney): string {
  const calls = Array.isArray(journey.calls) ? journey.calls : [];
  const toolNames = sortedUnique(
    calls.map((call) => (typeof call.tool === "string" ? call.tool.trim() : "")).filter(Boolean)
  );
  const toolPart = toolNames.length > 0 ? `（涉及工具：${toolNames.slice(0, 4).join("、")}）` : "";
  return `脱敏合成题干：基于一次含 ${calls.length} 次工具调用的审计问询旅程${toolPart}，请依据授权数据回答一个业务指标问题，并说明所选数据源与关键口径。`;
}

export function draftCaseId(journey: AuditJourney, domain: string, now: Date): string {
  const fingerprint = safeSegment(journey.question?.hash ?? "") || safeSegment(journey.turnId ?? "") || "unknown";
  const date = now.toISOString().slice(0, 10).replace(/-/g, "");
  return `${domain}-journey-${fingerprint.slice(0, 16)}-${date}`;
}

export function buildJourneyDraft(
  journey: AuditJourney,
  options: { domain?: string; now?: Date } = {}
): JourneyDraftResult {
  const now = options.now ?? new Date();
  const requestedDomain = options.domain ?? journey.domain ?? "pl";
  if (typeof requestedDomain !== "string" || !SAFE_SEGMENT.test(requestedDomain)) {
    throw new Error(`Invalid domain for journey draft: ${String(requestedDomain)}`);
  }
  const derived = deriveJourneyToolAssertions(journey);
  const id = draftCaseId(journey, requestedDomain, now);
  const questionHash = journey.question?.hash ? String(journey.question.hash) : "unknown";
  const previewLength = typeof journey.question?.preview === "string" ? journey.question.preview.length : 0;
  const notes = [
    `来源：审计问询 ${questionHash}（原话指纹，长度 ${previewLength}）`,
    "脱敏口径：不落客户原始问句；题干为合成文本",
    `反推依据：${derived.notes.join("; ") || "无"}`,
    "状态：review_status needs_review；位于 inbox/eval-drafts 草稿区，不自动进 evals/** 或跑批"
  ].join("\n");
  const draft: JourneyDraft = {
    id,
    case_type: "single_turn",
    question: synthesizeJourneyQuestion(journey),
    domain: requestedDomain,
    skill_version: "v1.0",
    semantic_version: "synthetic_v1",
    model_id: "runtime-default",
    expected_source: "semantic_layer",
    expected_measures: [],
    candidate_sources: derived.selectors,
    sql_assertions: [],
    tool_assertions: derived.assertions,
    result_assertions: [],
    review_status: "needs_review",
    snapshot_date: now.toISOString().slice(0, 10),
    notes
  };
  let yaml = yamlStringify(draft, { lineWidth: 0 });
  // Audit requirement: the draft carries review_status needs_review, both as a
  // field and visibly in the YAML text.
  if (!yaml.includes("review_status: needs_review")) {
    yaml = `review_status: needs_review\n${yaml}`;
  }
  return {
    draft,
    yaml,
    draftPath: `${JOURNEY_DRAFT_DIR_PREFIX}/${requestedDomain}/${id}.yaml`,
    assertionCount: draft.tool_assertions.length,
    review_status: "needs_review",
    auto_registered: false,
    auto_batched: false
  };
}

/** Writes ONLY under `inbox/eval-drafts/`; never touches `evals/**`. */
export async function writeJourneyDraft(projectRoot: string, result: JourneyDraftResult): Promise<string> {
  const rel = result.draftPath.replace(/\\/g, "/");
  if (!rel.startsWith(`${JOURNEY_DRAFT_DIR_PREFIX}/`)) {
    throw new Error(`Refusing to write journey draft outside ${JOURNEY_DRAFT_DIR_PREFIX}: ${rel}`);
  }
  if (rel.includes("..") || rel.includes("evals/") || path.isAbsolute(rel)) {
    throw new Error(`Refusing unsafe journey draft path: ${rel}`);
  }
  const abs = path.join(projectRoot, ...rel.split("/"));
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, result.yaml, "utf8");
  return abs;
}

/**
 * Reads one inquiry journey from the audit DB (read-only; never writes the
 * audit DB). Returns null when the turn or its call sequence is missing.
 */
export async function readJourneyFromAudit(turnId: string): Promise<AuditJourney | null> {
  if (!turnId || !turnId.trim()) return null;
  const db = await getAuditDb();
  const turn = db.prepare(`
    SELECT turn_id, question_hash, question_preview, question_summary, question_source, redaction_version
    FROM conversation_turns WHERE turn_id = ?
  `).get(turnId) as {
    turn_id: string;
    question_hash: string | null;
    question_preview: string | null;
    question_summary: string | null;
    question_source: string | null;
    redaction_version: string | null;
  } | undefined;
  if (!turn) return null;
  const callRows = db.prepare(`
    SELECT tool, outcome, decision_reason, args_summary, ts
    FROM access_log WHERE lucy_turn_id = ? ORDER BY ts ASC
  `).all(turnId) as Array<{
    tool: string | null;
    outcome: string | null;
    decision_reason: string | null;
    args_summary: string | null;
  }>;
  if (callRows.length === 0) return null;
  return {
    turnId: turn.turn_id,
    question: {
      hash: turn.question_hash ?? undefined,
      preview: turn.question_preview ?? undefined,
      summary: turn.question_summary ?? undefined,
      source: turn.question_source ?? undefined
    },
    calls: callRows.map((row) => {
      let args: unknown = undefined;
      try {
        args = row.args_summary ? JSON.parse(row.args_summary) : undefined;
      } catch {
        args = undefined;
      }
      return {
        tool: row.tool ?? undefined,
        outcome: row.outcome ?? undefined,
        decisionReason: row.decision_reason ?? undefined,
        args
      };
    })
  };
}

export function registerJourneyDraftRoutes(app: FastifyInstance): void {
  app.post<{
    Body: {
      domain?: string;
      turnId?: string;
      journey?: AuditJourney;
      write?: boolean;
    };
  }>("/api/eval/drafts/from-journey", async (request, reply) => {
    const body = request.body ?? {};
    let journey: AuditJourney | null = null;
    if (body.journey && typeof body.journey === "object") {
      journey = body.journey;
    } else if (typeof body.turnId === "string" && body.turnId.trim()) {
      journey = await readJourneyFromAudit(body.turnId.trim());
    }
    if (!journey) {
      reply.status(422);
      return reply.send({
        ok: false,
        error: {
          code: "JOURNEY_NOT_AVAILABLE",
          message: "未能读取该审计问询旅程（缺少旅程载荷、问询不存在或无调用序列），不产出草稿。"
        }
      });
    }
    let result: JourneyDraftResult;
    try {
      result = buildJourneyDraft(journey, { domain: body.domain });
    } catch (error) {
      reply.status(422);
      return reply.send({
        ok: false,
        error: {
          code: "INVALID_DRAFT_DOMAIN",
          message: error instanceof Error ? error.message : String(error)
        }
      });
    }
    let written = false;
    if (body.write === true) {
      const projectRoot = await (async () => (await import("../project.js")).resolveProjectRoot())();
      await writeJourneyDraft(projectRoot, result);
      written = true;
    }
    return {
      ok: true,
      data: {
        draft_yaml: result.yaml,
        draft_path: result.draftPath,
        draft: result.draft,
        assertion_count: result.assertionCount,
        review_status: result.review_status,
        auto_registered: false,
        auto_batched: false,
        written
      }
    };
  });
}
