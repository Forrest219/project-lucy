/**
 * REQ-0219 D10 / §2.1 — 输出摘要白名单：列名与类型、Lucy 自生成的 `next_step.kind`。
 *
 * 只读「已发给 Agent 的响应」，不读上游原始响应；上游自带的 `next_step` 不记原文也不记类型。
 */

/** D10：超过 500 列只记前 500 列，并标注 `columns_truncated` 与总列数。 */
export const AUDIT_OUTPUT_COLUMNS_MAX = 500;

/** Lucy 自己生成的 `next_step.kind`（见 `question-experience.ts` `NextStep`）。 */
const LUCY_NEXT_STEP_KINDS = new Set(["empty_result", "scope_intersection_empty"]);

export type AuditOutputColumn = {
  name: string;
  type: string | null;
  /** `type` 为 null 时的原因。 */
  reason?: "type_not_provided";
};

export type OutputSummaryFields = {
  responseColumnsJson?: string;
  nextStepKind?: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseJsonObject(text: unknown): Record<string, unknown> | null {
  if (typeof text !== "string" || !text.trim().startsWith("{")) return null;
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

function columnType(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function columnsFromRecord(rec: Record<string, unknown>): AuditOutputColumn[] | null {
  if (Array.isArray(rec.headers)) {
    const types = [rec.types, rec.columnTypes, rec.column_types, rec.headerTypes]
      .find((candidate): candidate is unknown[] => Array.isArray(candidate));
    return rec.headers.map((header, index) => toColumn(header, types?.[index]));
  }
  if (Array.isArray(rec.columns)) {
    return rec.columns.map((column) => {
      const obj = asRecord(column);
      return obj ? toColumn(obj.name ?? obj.header, obj.type ?? obj.dataType) : toColumn(column, undefined);
    });
  }
  return null;
}

function toColumn(name: unknown, type: unknown): AuditOutputColumn {
  const resolved = columnType(type);
  return resolved
    ? { name: String(name ?? ""), type: resolved }
    : { name: String(name ?? ""), type: null, reason: "type_not_provided" };
}

function encodeColumns(columns: AuditOutputColumn[]): string {
  if (columns.length <= AUDIT_OUTPUT_COLUMNS_MAX) return JSON.stringify(columns);
  return JSON.stringify({
    columns_truncated: true,
    total_columns: columns.length,
    columns: columns.slice(0, AUDIT_OUTPUT_COLUMNS_MAX)
  });
}

/**
 * @param response 已发给 Agent 的 JSON-RPC 响应（解析后）。
 */
export function extractOutputSummaryFields(response: unknown): OutputSummaryFields {
  const result = asRecord(asRecord(response)?.result);
  if (!result) return {};
  const out: OutputSummaryFields = {};

  const candidates: Array<Record<string, unknown> | null> = [asRecord(result.structuredContent)];
  if (Array.isArray(result.content)) {
    for (const block of result.content) candidates.push(parseJsonObject(asRecord(block)?.text));
  }
  for (const candidate of candidates) {
    const columns = candidate ? columnsFromRecord(candidate) : null;
    if (columns) {
      out.responseColumnsJson = encodeColumns(columns);
      break;
    }
  }

  // 只认 Lucy 写入的 `_meta.lucy.next_step`；上游自带的在 content／structuredContent 顶层，不读。
  const kind = asRecord(asRecord(asRecord(result._meta)?.lucy)?.next_step)?.kind;
  if (typeof kind === "string" && LUCY_NEXT_STEP_KINDS.has(kind)) out.nextStepKind = kind;
  return out;
}

/** 同上，入参为响应 JSON 文本；解析失败返回空。 */
export function extractOutputSummaryFromBody(body: string): OutputSummaryFields {
  try {
    return extractOutputSummaryFields(JSON.parse(body));
  } catch {
    return {};
  }
}
