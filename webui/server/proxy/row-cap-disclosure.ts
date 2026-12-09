/**
 * REQ-0221 Task 1 — `answer_verifiability.rowCap` 纯函数。
 *
 * D2：`returnedRows` 只认真实 `rows` 数组（顶层或一层嵌套的行结果容器），
 * 不用 `totalRows` 替代；取不到 → null。上游截断标志语义沿用
 * mcp-proxy `findBooleanFlag`（不改旧函数，本文件内同语义小实现）。
 * 全函数：任何异常降级为最小载荷 `{ mayHaveMore: null }`（D1 分支 a）。
 */
import type { WorkloadClass } from "../runtime/workload-class.js";

export type RowCapLimitContext = {
  /** 调用方改写前的原始 limit 值；缺省或非数值为 null，不取整不钳制。 */
  requestedLimit?: unknown;
  effectiveLimit?: unknown;
  maxLimit?: unknown;
  workloadClass?: unknown;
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
  /** Task 2 预留字段名；本任务不实现不输出。 */
  batchHint?: never;
  batchHintUnavailable?: never;
};

/** D1 分支 a：计算异常时的最小载荷。 */
export type RowCapMinimalDisclosure = { mayHaveMore: null };

export type RowCapDisclosure = RowCapFullDisclosure | RowCapMinimalDisclosure;

const MINIMAL_ROW_CAP: RowCapMinimalDisclosure = { mayHaveMore: null };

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

/**
 * REQ-0221 D2 — 构造 `answer_verifiability.rowCap`。
 * 全函数：任何异常返回最小载荷 `{ mayHaveMore: null }`，不使成功请求失败。
 */
export function buildRowCap(input: {
  limitContext?: RowCapLimitContext;
  originalEnvelopeWire?: unknown;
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

    return {
      requestedLimit: requested,
      effectiveLimit: effective,
      maxLimit: max,
      workloadClass,
      clamped: requested !== null && effective !== null && requested > effective,
      returnedRows,
      mayHaveMore
    };
  } catch {
    return MINIMAL_ROW_CAP;
  }
}
