/**
 * REQ-0246 D4 — StarRocks 静态反引号校验。
 *
 * 只做「发布前静态」标识符词法检查：扫描 StarRocks 语义源全部表达式载体，
 * 命中未闭合反引号即拒绝发布（`STARROCKS_IDENTIFIER_QUOTE_UNCLOSED`）。
 *
 * 扫描语义严格对齐 `webui/server/hive/doris-partition-profile.ts` 的 `maskDdl`：
 * - 单引号字符串（含 `''` 双写与反斜杠转义）内的反引号不开启标识符；
 * - 反引号标识符内 `` `` `` 视为转义的反引号，不结束标识符；
 * - 括号深度不影响引号闭合判定（`maskDdl` 的深度只用于定位顶层分区段，
 *   这里同样只做状态机，不臆测括号结构）。
 *
 * 本模块不修改运行时代理层、不改写用户 SQL；只提供纯函数与一个可直接
 * 抛出的公开错误类型，供语义发布入口或上游 Agent 复用。
 */

/** 未闭合反引号错误码（发布前静态校验）。 */
export const STARROCKS_IDENTIFIER_QUOTE_UNCLOSED = "STARROCKS_IDENTIFIER_QUOTE_UNCLOSED";

export type StarRocksIdentifierIssue = {
  code: typeof STARROCKS_IDENTIFIER_QUOTE_UNCLOSED;
  /** 语义源名（路径 table）。 */
  sourceName: string;
  /** 命中字段，如 `manifest.columns[0].expr`。 */
  field: string;
  /** 脱敏后的表达式片段（单引号字面量已遮盖、长度受限）。 */
  excerpt: string;
};

/**
 * 发布前静态校验拒绝错误。路由层按 `code`／`statusCode`／`data` 透传，
 * 与既有 `SchemaAppendValidationError` 同款 422 语义。
 */
export class StarRocksIdentifierQuoteError extends Error {
  code = STARROCKS_IDENTIFIER_QUOTE_UNCLOSED;
  statusCode = 422;
  data: {
    sourceName: string;
    field: string;
    excerpt: string;
    nextSteps: string[];
  };

  constructor(issue: StarRocksIdentifierIssue) {
    super(
      `StarRocks 源「${issue.sourceName}」的 ${issue.field} 存在未闭合反引号：${issue.excerpt}；` +
        "中文/特殊列名请用一对反引号包裹。"
    );
    this.name = "StarRocksIdentifierQuoteError";
    this.data = {
      sourceName: issue.sourceName,
      field: issue.field,
      excerpt: issue.excerpt,
      nextSteps: [
        `修正 ${issue.sourceName} 的 ${issue.field}：为标识符补齐成对反引号`,
        "如需转义反引号，请使用 `` 双写；不要使用方括号或裸中文列名"
      ]
    };
  }
}

export type IdentifierQuoteScan = {
  /** 表达式结束时仍处于反引号标识符内（未闭合）。 */
  unclosedBacktick: boolean;
  /** 括号深度（`(` 加一、`)` 减一；不用于引号闭合判定）。 */
  parenDepth: number;
};

/**
 * 复用 `maskDdl` 的引号状态机语义，返回反引号是否未闭合（以及括号深度）。
 * 纯函数，无 IO，无异常。
 */
export function scanIdentifierQuotes(expr: string): IdentifierQuoteScan {
  let inSingle = false;
  let inBacktick = false;
  let parenDepth = 0;
  for (let index = 0; index < expr.length; index += 1) {
    const char = expr[index];
    if (inSingle) {
      if (char === "\\") {
        index += 1;
        continue;
      }
      if (char === "'" && expr[index + 1] === "'") {
        index += 1;
        continue;
      }
      if (char === "'") inSingle = false;
      continue;
    }
    if (inBacktick) {
      if (char === "`" && expr[index + 1] === "`") {
        index += 1;
        continue;
      }
      if (char === "`") inBacktick = false;
      continue;
    }
    if (char === "'") {
      inSingle = true;
      continue;
    }
    if (char === "`") {
      inBacktick = true;
      continue;
    }
    if (char === "(") parenDepth += 1;
    else if (char === ")") parenDepth = Math.max(0, parenDepth - 1);
  }
  return { unclosedBacktick: inBacktick, parenDepth };
}

/** 便捷判定：表达式是否含未闭合反引号。 */
export function hasUnclosedIdentifierQuote(expr: string): boolean {
  return scanIdentifierQuotes(expr).unclosedBacktick;
}

const EXCERPT_MAX_CHARS = 120;

/**
 * 生成脱敏表达式片段：单引号字面量整体替换为 `'***'`，再按字符上限截断。
 * 仅用于错误 `data.excerpt` 展示，不回显原始 SQL 之外的敏感字面量。
 */
export function maskIdentifierExcerpt(expr: string, maxChars: number = EXCERPT_MAX_CHARS): string {
  const masked = expr.replace(/'(?:''|\\[\s\S]|[^'\\])*'/g, "'***'");
  return masked.length > maxChars ? `${masked.slice(0, maxChars)}…` : masked;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function scanSequence(
  list: unknown,
  origin: "manifest" | "overlay",
  carrier: "columns" | "measures" | "segments" | "joins",
  keys: ReadonlyArray<"expr" | "on">,
  sourceName: string,
  out: StarRocksIdentifierIssue[]
): void {
  if (!Array.isArray(list)) return;
  list.forEach((item, index) => {
    const record = asRecord(item);
    for (const key of keys) {
      const value = record[key];
      if (typeof value !== "string" || !value.trim()) continue;
      if (!hasUnclosedIdentifierQuote(value)) continue;
      out.push({
        code: STARROCKS_IDENTIFIER_QUOTE_UNCLOSED,
        sourceName,
        field: `${origin}.${carrier}[${index}].${key}`,
        excerpt: maskIdentifierExcerpt(value)
      });
    }
  });
}

export type StarRocksSourceScanInput = {
  sourceName: string;
  /** Manifest 表节点（含 `columns`／`measures`／`segments`／`joins`）。 */
  manifestTable?: Record<string, unknown> | null;
  /** per-table overlay（含 `columns`／`measures`／`segments`／`joins`）。 */
  overlay?: Record<string, unknown> | null;
};

/**
 * 扫描 StarRocks 源的六类表达式载体：Manifest／overlay 的 `columns[].expr`、
 * `measures[].expr`、`segments[].expr`、`joins[].on`、`joins[].expr`。
 * 返回全部未闭合反引号命中（稳定顺序：manifest → overlay，按载体与下标）。
 */
export function scanStarRocksSourceIdentifiers(
  input: StarRocksSourceScanInput
): StarRocksIdentifierIssue[] {
  const issues: StarRocksIdentifierIssue[] = [];
  const manifest = asRecord(input.manifestTable ?? null);
  const overlay = asRecord(input.overlay ?? null);
  for (const [origin, node] of [
    ["manifest", manifest],
    ["overlay", overlay]
  ] as const) {
    scanSequence(node.columns, origin, "columns", ["expr"], input.sourceName, issues);
    scanSequence(node.measures, origin, "measures", ["expr"], input.sourceName, issues);
    scanSequence(node.segments, origin, "segments", ["expr"], input.sourceName, issues);
    scanSequence(node.joins, origin, "joins", ["on", "expr"], input.sourceName, issues);
  }
  return issues;
}
