/**
 * REQ-0257 — 可选内部 model usage 最终快照写 port。
 *
 * 不注册 HTTP／MCP。失败只返回安全内部结果，不影响原模型／工具结果。
 */
import type Database from "better-sqlite3";
import {
  COST_CAPTURE_ID_MAX_BYTES,
  COST_CAPTURE_MISSING_REASONS_MAX_BYTES,
  COST_CAPTURE_RETENTION_MS,
  MODEL_USAGE_BATCH_MAX,
  MODEL_USAGE_ROW_MAX_BYTES,
  MODEL_USAGE_SCHEMA_VERSION,
  MODEL_USAGE_TIME_SKEW_MS,
  boundedText,
  canonicalJson,
  getRegisteredModelProducer,
  isMissingReason,
  isSafeNonNegativeInt,
  isVerifiedCostContext,
  parseModelCallKey,
  sha256Hex,
  utf8Bytes,
  type ModelUsageFinal,
  type ModelUsageWriteResult,
  type VerifiedCostContext
} from "./question-cost-contract.js";
import { dailySqlite } from "../runtime/daily-writer.js";

const INQUIRY_ACTIVE_WINDOW_MS = 30 * 60 * 1000;
const INQUIRY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type ConversationTurnLookup = {
  turnId: string;
  userId: string;
  tokenHashPrefix: string;
  sessionId: string | null;
  questionSource: string;
  createdAt: string;
  lastActivityAt: string;
};

function isConversationTurnCurrent(row: ConversationTurnLookup, now = Date.now()): boolean {
  const created = Date.parse(row.createdAt);
  const activity = Date.parse(row.lastActivityAt);
  if (!Number.isFinite(created) || !Number.isFinite(activity)) return false;
  return now - created <= INQUIRY_MAX_AGE_MS && now - activity <= INQUIRY_ACTIVE_WINDOW_MS;
}

const TOKEN_FIELDS = [
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "reasoningTokens",
  "totalTokens"
] as const;

const ALLOWED_INPUT_KEYS = new Set([
  "modelCallKey",
  "revision",
  "snapshotKind",
  "provider",
  "model",
  "usageSchemaKey",
  "observedAt",
  "finishedAt",
  "elapsedMs",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "reasoningTokens",
  "totalTokens",
  "missingReasons",
  "observability"
]);

export const MODEL_USAGE_FACTS_DDL = `
  CREATE TABLE IF NOT EXISTS model_usage_facts (
    producer_key TEXT NOT NULL,
    scope_key TEXT NOT NULL,
    model_call_key TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 0),
    schema_version INTEGER NOT NULL CHECK (schema_version = 1),
    content_sha256 TEXT NOT NULL,
    instance_key TEXT NOT NULL,
    principal_key TEXT NOT NULL,
    project_key TEXT,
    operation_id TEXT,
    inquiry_key TEXT,
    association TEXT NOT NULL CHECK (association IN ('confirmed', 'unassigned')),
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    usage_schema_key TEXT NOT NULL,
    observability TEXT NOT NULL CHECK (observability IN ('producer_observed', 'upstream_reported', 'unknown')),
    observed_at INTEGER NOT NULL,
    finished_at INTEGER NOT NULL,
    retention_anchor INTEGER NOT NULL,
    elapsed_ms INTEGER,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cache_read_tokens INTEGER,
    cache_write_tokens INTEGER,
    reasoning_tokens INTEGER,
    total_tokens INTEGER,
    missing_reasons_json TEXT NOT NULL,
    PRIMARY KEY (producer_key, scope_key, model_call_key)
  );
  CREATE INDEX IF NOT EXISTS idx_muf_scope_finished ON model_usage_facts(scope_key, finished_at);
  CREATE INDEX IF NOT EXISTS idx_muf_inquiry_assoc_finished ON model_usage_facts(inquiry_key, association, finished_at);
`;

export function ensureModelUsageFactsSchema(database: Database.Database): void {
  database.exec(MODEL_USAGE_FACTS_DDL);
}

type FrozenRow = {
  producer_key: string;
  scope_key: string;
  model_call_key: string;
  revision: number;
  content_sha256: string;
  instance_key: string;
  principal_key: string;
  project_key: string | null;
  operation_id: string | null;
  inquiry_key: string | null;
  association: "confirmed" | "unassigned";
  provider: string;
  model: string;
  usage_schema_key: string;
  retention_anchor: number;
};

function result(status: ModelUsageWriteResult["status"], reason?: string): ModelUsageWriteResult {
  return reason ? { status, reason } : { status };
}

function tokenValue(value: unknown): number | null | "invalid" {
  if (value == null) return null;
  if (!isSafeNonNegativeInt(value)) return "invalid";
  return value;
}

function validateInput(ctx: VerifiedCostContext, input: ModelUsageFinal, nowMs: number): ModelUsageWriteResult | null {
  if (!input || typeof input !== "object") return result("invalid", "invalid_snapshot");
  for (const key of Object.keys(input)) {
    if (!ALLOWED_INPUT_KEYS.has(key)) return result("invalid", "unknown_key");
  }
  if (input.snapshotKind !== "final") return result("invalid", "invalid_snapshot_kind");
  if (!isSafeNonNegativeInt(input.revision)) return result("invalid", "invalid_revision");
  const producer = getRegisteredModelProducer(ctx.producerKey);
  if (!producer) return result("invalid", "unregistered_producer");
  const provider = boundedText(input.provider, COST_CAPTURE_ID_MAX_BYTES);
  const model = boundedText(input.model, COST_CAPTURE_ID_MAX_BYTES);
  const usageSchemaKey = boundedText(input.usageSchemaKey, COST_CAPTURE_ID_MAX_BYTES);
  if (!provider || !producer.providers.includes(provider)) return result("invalid", "unregistered_provider");
  if (!model || !producer.models.includes(model)) return result("invalid", "unregistered_model");
  if (!usageSchemaKey || !producer.usageSchemaKeys.includes(usageSchemaKey)) {
    return result("invalid", "unregistered_usage_schema");
  }
  if (!isSafeNonNegativeInt(input.observedAt) || !isSafeNonNegativeInt(input.finishedAt)) {
    return result("invalid", "invalid_time");
  }
  if (input.finishedAt > nowMs + MODEL_USAGE_TIME_SKEW_MS || ctx.captureAnchorMs > nowMs + MODEL_USAGE_TIME_SKEW_MS) {
    return result("invalid", "invalid_time");
  }
  if (input.elapsedMs != null && !isSafeNonNegativeInt(input.elapsedMs)) return result("invalid", "invalid_elapsed");
  if (!["producer_observed", "upstream_reported", "unknown"].includes(input.observability)) {
    return result("invalid", "invalid_observability");
  }
  if (!input.missingReasons || typeof input.missingReasons !== "object" || Array.isArray(input.missingReasons)) {
    return result("invalid", "invalid_missing_reasons");
  }
  for (const field of TOKEN_FIELDS) {
    const value = tokenValue(input[field]);
    if (value === "invalid") return result("invalid", "invalid_tokens");
    if (value == null && !isMissingReason(input.missingReasons[field])) {
      return result("invalid", "missing_reason_required");
    }
  }
  const missingJson = canonicalJson(input.missingReasons);
  if (utf8Bytes(missingJson) > COST_CAPTURE_MISSING_REASONS_MAX_BYTES) {
    return result("invalid", "missing_reasons_oversize");
  }
  return null;
}

function rowBytes(row: Record<string, unknown>): number {
  return utf8Bytes(canonicalJson(row));
}

function lookupTurn(database: Database.Database, turnId: string): ConversationTurnLookup | null {
  try {
    const row = database
      .prepare(
        `SELECT t.turn_id, t.user_id, IFNULL(t.token_hash_prefix, '') AS token_hash_prefix,
                t.session_id, t.question_source, t.capture_path, t.compare_key, t.inquiry_no, t.created_at,
                (SELECT MAX(a.ts) FROM access_log a WHERE a.lucy_turn_id = t.turn_id) AS last_call_ts,
                (SELECT MAX(r.created_at) FROM inquiry_registration_requests r
                 WHERE r.result_inquiry_id = t.turn_id) AS last_registration_ts
         FROM conversation_turns t
         WHERE t.turn_id = ?`
      )
      .get(turnId) as
      | {
          turn_id: string;
          user_id: string;
          token_hash_prefix: string | null;
          session_id: string | null;
          question_source: string;
          capture_path: string | null;
          compare_key: string | null;
          inquiry_no: number | null;
          created_at: string;
          last_call_ts: string | null;
          last_registration_ts: string | null;
        }
      | undefined;
    if (!row) return null;
    const lastActivityAt = [row.created_at, row.last_call_ts, row.last_registration_ts]
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) as string;
    return {
      turnId: row.turn_id,
      userId: row.user_id,
      tokenHashPrefix: row.token_hash_prefix ?? "",
      sessionId: row.session_id,
      questionSource: row.question_source,
      createdAt: row.created_at,
      lastActivityAt
    };
  } catch {
    return null;
  }
}

function inquiryLive(database: Database.Database, ctx: VerifiedCostContext, nowMs: number): boolean {
  if (!ctx.inquiryKey) return false;
  const turn = lookupTurn(database, ctx.inquiryKey);
  if (!turn) return false;
  if (turn.userId !== ctx.principalKey) return false;
  if (ctx.tokenHashPrefix && turn.tokenHashPrefix !== ctx.tokenHashPrefix) return false;
  if (ctx.sessionId && turn.sessionId !== ctx.sessionId) return false;
  if (turn.questionSource !== "reported" && turn.questionSource !== "reported_tool") return false;
  return isConversationTurnCurrent(turn, nowMs);
}

function normalizeAssociation(
  database: Database.Database,
  ctx: VerifiedCostContext,
  nowMs: number
): { association: "confirmed" | "unassigned"; inquiryKey: string | null } {
  if (ctx.association === "confirmed" && inquiryLive(database, ctx, nowMs)) {
    return { association: "confirmed", inquiryKey: ctx.inquiryKey };
  }
  return { association: "unassigned", inquiryKey: null };
}

function contentHash(
  ctx: VerifiedCostContext,
  input: ModelUsageFinal,
  association: "confirmed" | "unassigned",
  inquiryKey: string | null
): string {
  return sha256Hex(
    canonicalJson({
      producerKey: ctx.producerKey,
      scopeKey: ctx.scopeKey,
      modelCallKey: ctx.modelCallKey,
      captureAnchorMs: ctx.captureAnchorMs,
      instanceKey: ctx.instanceKey,
      principalKey: ctx.principalKey,
      projectKey: ctx.projectKey,
      operationId: ctx.operationId,
      association,
      inquiryKey,
      revision: input.revision,
      provider: input.provider,
      model: input.model,
      usageSchemaKey: input.usageSchemaKey,
      observedAt: input.observedAt,
      finishedAt: input.finishedAt,
      elapsedMs: input.elapsedMs,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      cacheReadTokens: input.cacheReadTokens,
      cacheWriteTokens: input.cacheWriteTokens,
      reasoningTokens: input.reasoningTokens,
      totalTokens: input.totalTokens,
      missingReasons: input.missingReasons,
      observability: input.observability
    })
  );
}

export async function writeModelUsageFinal(
  ctx: unknown,
  input: ModelUsageFinal,
  database: Database.Database,
  nowMs = Date.now()
): Promise<ModelUsageWriteResult> {
  try {
    if (!isVerifiedCostContext(ctx)) return result("invalid", "unverified_context");
    if (!getRegisteredModelProducer(ctx.producerKey)) return result("invalid", "unregistered_producer");
    const parsed = parseModelCallKey(ctx.modelCallKey);
    if (!parsed) return result("invalid", "invalid_model_call_key");
    if (parsed.captureAnchorMs !== ctx.captureAnchorMs) return result("invalid", "anchor_context_mismatch");
    if (input?.modelCallKey !== ctx.modelCallKey) return result("invalid", "invalid_model_call_key");
    const invalid = validateInput(ctx, input, nowMs);
    if (invalid) return invalid;
    const write = database.transaction(() => {
      ensureModelUsageFactsSchema(database);
      if (ctx.captureAnchorMs <= nowMs - COST_CAPTURE_RETENTION_MS) {
        return result("expired", "retention_expired");
      }
      const existing = database
        .prepare(
          `SELECT producer_key, scope_key, model_call_key, revision, content_sha256, instance_key, principal_key,
                  project_key, operation_id, inquiry_key, association, provider, model, usage_schema_key, retention_anchor
           FROM model_usage_facts
           WHERE producer_key = ? AND scope_key = ? AND model_call_key = ?`
        )
        .get(ctx.producerKey, ctx.scopeKey, ctx.modelCallKey) as FrozenRow | undefined;
      if (existing?.association === "confirmed") {
        const liveCtx = { ...ctx, inquiryKey: existing.inquiry_key, association: "confirmed" as const };
        if (!inquiryLive(database, liveCtx, nowMs)) {
          return result("expired_parent", "parent_not_live");
        }
      }
      const frozen = existing
        ? { association: existing.association, inquiryKey: existing.inquiry_key }
        : normalizeAssociation(database, ctx, nowMs);
      if (existing) {
        if (
          existing.instance_key !== ctx.instanceKey ||
          existing.principal_key !== ctx.principalKey ||
          existing.project_key !== ctx.projectKey ||
          existing.operation_id !== ctx.operationId ||
          existing.provider !== input.provider ||
          existing.model !== input.model ||
          existing.usage_schema_key !== input.usageSchemaKey ||
          existing.retention_anchor !== ctx.captureAnchorMs
        ) {
          return result("conflict", "immutable_identity");
        }
      }
      const hash = contentHash(ctx, input, frozen.association, frozen.inquiryKey);
      if (!existing) {
        const row = persistRow(database, ctx, input, frozen, hash, "insert");
        return row;
      }
      if (input.revision === existing.revision) {
        return existing.content_sha256 === hash ? result("replayed") : result("conflict", "revision_hash_mismatch");
      }
      if (input.revision < existing.revision) return result("stale", "stale_revision");
      return persistRow(database, ctx, input, frozen, hash, "update");
    });
    return await dailySqlite(database, "model-usage", () => write());
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/busy|locked|unavailable/i.test(message)) return result("unavailable", "store_unavailable");
    return result("unavailable", "store_unavailable");
  }
}

function persistRow(
  database: Database.Database,
  ctx: VerifiedCostContext,
  input: ModelUsageFinal,
  frozen: { association: "confirmed" | "unassigned"; inquiryKey: string | null },
  hash: string,
  mode: "insert" | "update"
): ModelUsageWriteResult {
  const payload = {
    producer_key: ctx.producerKey,
    scope_key: ctx.scopeKey,
    model_call_key: ctx.modelCallKey,
    revision: input.revision,
    schema_version: MODEL_USAGE_SCHEMA_VERSION,
    content_sha256: hash,
    instance_key: ctx.instanceKey,
    principal_key: ctx.principalKey,
    project_key: ctx.projectKey,
    operation_id: ctx.operationId,
    inquiry_key: frozen.inquiryKey,
    association: frozen.association,
    provider: input.provider,
    model: input.model,
    usage_schema_key: input.usageSchemaKey,
    observability: input.observability,
    observed_at: input.observedAt,
    finished_at: input.finishedAt,
    retention_anchor: ctx.captureAnchorMs,
    elapsed_ms: input.elapsedMs,
    input_tokens: input.inputTokens,
    output_tokens: input.outputTokens,
    cache_read_tokens: input.cacheReadTokens,
    cache_write_tokens: input.cacheWriteTokens,
    reasoning_tokens: input.reasoningTokens,
    total_tokens: input.totalTokens,
    missing_reasons_json: canonicalJson(input.missingReasons)
  };
  if (rowBytes(payload) > MODEL_USAGE_ROW_MAX_BYTES) return result("invalid", "row_oversize");
  if (mode === "insert") {
    database
      .prepare(
        `INSERT INTO model_usage_facts (
           producer_key, scope_key, model_call_key, revision, schema_version, content_sha256,
           instance_key, principal_key, project_key, operation_id, inquiry_key, association,
           provider, model, usage_schema_key, observability, observed_at, finished_at, retention_anchor,
           elapsed_ms, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens,
           total_tokens, missing_reasons_json
         ) VALUES (
           @producer_key, @scope_key, @model_call_key, @revision, @schema_version, @content_sha256,
           @instance_key, @principal_key, @project_key, @operation_id, @inquiry_key, @association,
           @provider, @model, @usage_schema_key, @observability, @observed_at, @finished_at, @retention_anchor,
           @elapsed_ms, @input_tokens, @output_tokens, @cache_read_tokens, @cache_write_tokens, @reasoning_tokens,
           @total_tokens, @missing_reasons_json
         )`
      )
      .run(payload);
    return result("inserted");
  }
  database
    .prepare(
      `UPDATE model_usage_facts SET
         revision = @revision, content_sha256 = @content_sha256, observability = @observability,
         observed_at = @observed_at, finished_at = @finished_at, elapsed_ms = @elapsed_ms,
         input_tokens = @input_tokens, output_tokens = @output_tokens, cache_read_tokens = @cache_read_tokens,
         cache_write_tokens = @cache_write_tokens, reasoning_tokens = @reasoning_tokens, total_tokens = @total_tokens,
         missing_reasons_json = @missing_reasons_json
       WHERE producer_key = @producer_key AND scope_key = @scope_key AND model_call_key = @model_call_key`
    )
    .run(payload);
  return result("updated");
}

export async function writeModelUsageFinalBatch(
  ctxList: Array<{ ctx: unknown; input: ModelUsageFinal }>,
  database: Database.Database,
  nowMs = Date.now()
): Promise<ModelUsageWriteResult[] | ModelUsageWriteResult> {
  if (ctxList.length > MODEL_USAGE_BATCH_MAX) return result("invalid", "batch_oversize");
  const results: ModelUsageWriteResult[] = [];
  for (const item of ctxList) {
    results.push(await writeModelUsageFinal(item.ctx, item.input, database, nowMs));
  }
  return results;
}
