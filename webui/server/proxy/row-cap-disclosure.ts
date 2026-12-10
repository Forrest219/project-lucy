/**
 * REQ-0221 — `answer_verifiability.rowCap` 纯函数（Task 1 行数围栏 + Task 2 batchHint）。
 *
 * D2：`returnedRows` 只认真实 `rows` 数组（顶层或一层嵌套的行结果容器），
 * 不用 `totalRows` 替代；取不到 → null。上游截断标志语义沿用
 * mcp-proxy `findBooleanFlag`（不改旧函数，本文件内同语义小实现）。
 * 全函数：任何异常降级为最小载荷 `{ mayHaveMore: null }`（D1 分支 a）。
 *
 * D4／Plan 冻结：仅 `grainOrigin === "manifest_pk"` 且单列、可见可过滤时给游标；
 * 治理 grain → `key_not_declared_primary`；复合键 → `composite_key`；
 * 标识符超 128 UTF-8 字节 → `identifier_too_long`。`batchHint` 不含数据值。
 */
import type { WorkloadClass } from "../runtime/workload-class.js";
import type { DetailGrainOrigin } from "./detail-grain.js";

export type RowCapLimitContext = {
  /** 调用方改写前的原始 limit 值；缺省或非数值为 null，不取整不钳制。 */
  requestedLimit?: unknown;
  effectiveLimit?: unknown;
  maxLimit?: unknown;
  workloadClass?: unknown;
};

/** OQ-5 固定中文文案（MCP 响应；D4「从首屏升序重取」；须与整块 rowCap ≤600 UTF-8 共存）。 */
export const BATCH_HINT_NOTE =
  "同一过滤下按该列升序从首屏重取；之后对该列加 > 上批末行原值。非该升序首批的当前页只作预览。游标取上批末行原值，不转换。";

export type RowCapBatchHintUnavailable =
  | "composite_key"
  | "key_not_declared_primary"
  | "key_not_in_projection"
  | "identifier_too_long";

export type RowCapBatchHint = {
  field: string;
  order_by: Array<{ field: string; direction: "asc" }>;
  next_filter: { field: string; op: ">" };
  limit: number;
  restart: "from_first_page_asc";
  note: string;
};

export type RowCapBatchContext = {
  detailMode?: string;
  grainOrigin?: DetailGrainOrigin;
  /** 来源限定字段名列表（与 detailAdaptation.grainFields 同形）。 */
  grainFields?: string[];
  /** 当前身份对该键可返回且可过滤；false 时静默不给 hint（不回显字段名）。 */
  fieldFilterable?: boolean;
};

/** 完整披露形态（KTX 成功路径常态）。 */
export type RowCapFullDisclosure = {
  requestedLimit: number | null;
  effectiveLimit: number | null;
  maxLimit: number | null;
  workloadClass: WorkloadClass;
  clamped: boolean;
  returnedRows: number | null;
  mayHaveMore: boolean | null;
  batchHint?: RowCapBatchHint;
  batchHintUnavailable?: RowCapBatchHintUnavailable;
};

/** D1 分支 a：计算异常时的最小载荷。 */
export type RowCapMinimalDisclosure = { mayHaveMore: null };

export type RowCapDisclosure = RowCapFullDisclosure | RowCapMinimalDisclosure;

const MINIMAL_ROW_CAP: RowCapMinimalDisclosure = { mayHaveMore: null };
const IDENTIFIER_MAX_UTF8_BYTES = 128;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** 与 mcp-proxy findBooleanFlag 同语义的截断标志读取（深度 ≤5，含字符串 JSON）。 */
function findTruncatedFlag(value: unknown, depth = 0): boolean | undefined {
  if (!value || depth > 5) return undefined;
  if (typeof value === "string" && value.trim().startsWith("{")) {
    try {
      return findTruncatedFlag(JSON.parse(value), depth + 1);
    } catch {
      return undefined;
    }
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findTruncatedFlag(item, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof value !== "object") return undefined;
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key === "truncated" && typeof nested === "boolean") return nested;
    const found = findTruncatedFlag(nested, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** D2 严格行数组提取：只认真实 `rows` 数组；顶层或一层嵌套容器，取第一个。 */
function findRowsArray(value: unknown, depth = 0): unknown[] | null {
  if (!value || depth > 2 || typeof value !== "object") return null;
  if (Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.rows)) return record.rows;
  for (const nested of Object.values(record)) {
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const rows = (nested as Record<string, unknown>).rows;
      if (Array.isArray(rows)) return rows;
    }
  }
  return null;
}

function findHeaders(value: unknown): string[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.headers) && record.headers.every((h) => typeof h === "string")) {
    return record.headers as string[];
  }
  for (const nested of Object.values(record)) {
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const headers = (nested as Record<string, unknown>).headers;
      if (Array.isArray(headers) && headers.every((h) => typeof h === "string")) {
        return headers as string[];
      }
    }
  }
  return null;
}

/** 从上游原始信封 wire 提取行结果容器（content[0].text JSON 优先，回落 structuredContent）。 */
function extractResultRecord(originalEnvelopeWire: unknown): Record<string, unknown> | null {
  if (typeof originalEnvelopeWire !== "string") return null;
  let outer: unknown;
  try {
    outer = JSON.parse(originalEnvelopeWire);
  } catch {
    return null;
  }
  if (!outer || typeof outer !== "object" || Array.isArray(outer)) return null;
  const result = (outer as Record<string, unknown>).result;
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  const record = result as Record<string, unknown>;
  const content = Array.isArray(record.content) ? record.content[0] : undefined;
  if (
    content
    && typeof content === "object"
    && typeof (content as Record<string, unknown>).text === "string"
  ) {
    try {
      const textObj = JSON.parse((content as Record<string, unknown>).text as string);
      if (textObj && typeof textObj === "object" && !Array.isArray(textObj)) {
        return textObj as Record<string, unknown>;
      }
    } catch {
      // 回落 structuredContent
    }
  }
  if (record.structuredContent && typeof record.structuredContent === "object" && !Array.isArray(record.structuredContent)) {
    return record.structuredContent as Record<string, unknown>;
  }
  return null;
}

function columnNameFromQualified(field: string): string {
  const dot = field.lastIndexOf(".");
  return dot >= 0 ? field.slice(dot + 1) : field;
}

/** 末行指定列取值；取不到或为 null/undefined → undefined（不给游标）。 */
function lastRowFieldValue(
  rows: unknown[],
  headers: string[] | null,
  qualifiedField: string
): unknown {
  if (rows.length === 0) return undefined;
  const last = rows[rows.length - 1];
  const column = columnNameFromQualified(qualifiedField);
  if (last && typeof last === "object" && !Array.isArray(last)) {
    const record = last as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(record, qualifiedField)) return record[qualifiedField];
    if (Object.prototype.hasOwnProperty.call(record, column)) return record[column];
    return undefined;
  }
  if (Array.isArray(last) && headers) {
    const idx = headers.indexOf(column);
    if (idx < 0) return undefined;
    return last[idx];
  }
  return undefined;
}

function buildBatchHintFields(input: {
  mayHaveMore: boolean | null;
  returnedRows: number | null;
  effective: number | null;
  maxLimit: number | null;
  upstreamTruncated: boolean | undefined;
  record: Record<string, unknown> | null;
  rows: unknown[] | null;
  batchContext?: RowCapBatchContext;
}): Pick<RowCapFullDisclosure, "batchHint" | "batchHintUnavailable"> {
  const ctx = input.batchContext;
  if (!ctx || ctx.detailMode !== "grain_row_projection") return {};
  if (input.mayHaveMore === false) return {};
  // SC-03：上游 truncated 且行数小于生效上限（含未知）→ 不给游标。
  if (
    input.upstreamTruncated === true
    && (input.returnedRows === null || input.effective === null || input.returnedRows < input.effective)
  ) {
    return {};
  }
  if (input.returnedRows === null || input.returnedRows <= 0 || !input.rows) return {};

  const grainFields = Array.isArray(ctx.grainFields)
    ? ctx.grainFields.filter((f): f is string => typeof f === "string" && f.trim().length > 0)
    : [];
  if (grainFields.length === 0) return {};

  if (ctx.grainOrigin === "governed_overlay" || ctx.grainOrigin === "catalog_governed") {
    return { batchHintUnavailable: "key_not_declared_primary" };
  }
  if (ctx.grainOrigin !== "manifest_pk") return {};

  if (grainFields.length > 1) {
    return { batchHintUnavailable: "composite_key" };
  }

  const field = grainFields[0]!;
  if (Buffer.byteLength(field, "utf8") > IDENTIFIER_MAX_UTF8_BYTES) {
    return { batchHintUnavailable: "identifier_too_long" };
  }

  // 不可见／不可过滤：静默撤掉，不回显字段名（SC-06）。
  if (ctx.fieldFilterable !== true) return {};

  const headers = input.record ? findHeaders(input.record) : null;
  const lastValue = lastRowFieldValue(input.rows, headers, field);
  if (lastValue === null || lastValue === undefined) return {};

  const limit = isFiniteNumber(input.maxLimit) ? input.maxLimit : null;
  if (limit === null) return {};

  return {
    batchHint: {
      field,
      order_by: [{ field, direction: "asc" }],
      next_filter: { field, op: ">" },
      limit,
      restart: "from_first_page_asc",
      note: BATCH_HINT_NOTE
    }
  };
}

/**
 * REQ-0221 D2／D4 — 构造 `answer_verifiability.rowCap`。
 * 全函数：任何异常返回最小载荷 `{ mayHaveMore: null }`，不使成功请求失败。
 */
export function buildRowCap(input: {
  limitContext?: RowCapLimitContext;
  originalEnvelopeWire?: unknown;
  batchContext?: RowCapBatchContext;
}): RowCapDisclosure {
  try {
    const context = input.limitContext ?? {};
    const requested = isFiniteNumber(context.requestedLimit) ? context.requestedLimit : null;
    const effective = isFiniteNumber(context.effectiveLimit) ? context.effectiveLimit : null;
    const max = isFiniteNumber(context.maxLimit) ? context.maxLimit : null;
    const workloadClass = context.workloadClass === "integration" ? "integration" : "interactive";

    const record = extractResultRecord(input.originalEnvelopeWire);
    const rows = record ? findRowsArray(record) : null;
    const returnedRows = rows ? rows.length : null;
    const upstreamTruncated = record ? findTruncatedFlag(record) : undefined;

    let mayHaveMore: boolean | null;
    if (upstreamTruncated === true) {
      mayHaveMore = true;
    } else if (returnedRows === null || effective === null) {
      mayHaveMore = null;
    } else {
      mayHaveMore = returnedRows >= effective;
    }

    const batchFields = buildBatchHintFields({
      mayHaveMore,
      returnedRows,
      effective,
      maxLimit: max,
      upstreamTruncated,
      record,
      rows,
      batchContext: input.batchContext
    });

    return {
      requestedLimit: requested,
      effectiveLimit: effective,
      maxLimit: max,
      workloadClass,
      clamped: requested !== null && effective !== null && requested > effective,
      returnedRows,
      mayHaveMore,
      ...batchFields
    };
  } catch {
    return MINIMAL_ROW_CAP;
  }
}
