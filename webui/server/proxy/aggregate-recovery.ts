/** Only a known planner failure paired with the actual request can select a fixed hint.
 * No part of the upstream message (in particular, its available columns) is returned.
 */
export const aggregateHints = {
  aggregate_self_reference: {
    message: "临时度量的输出名与表达式中的字段同名，出现循环引用。",
    action: "请保留原聚合函数，用 source.column 引用可见字段，为结果另取唯一名称，并同步更正引用该名称的排序项。"
  },
  aggregate_missing_source: {
    message: "临时聚合表达式没有引用数据来源。",
    action: "请在表达式内用来源限定列名。统计行数时使用已定义的行数度量，或对非空主键使用 count(source.key)。"
  },
  aggregate_missing_column: {
    message: "聚合引用的列与来源定义不匹配。",
    action: "请核对当前可见来源的字段标识和已定义度量。用 source.column 引用实际字段，勿把显示标签当作列名。"
  }
} as const;
type AggregateReason = keyof typeof aggregateHints;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function aggregateFailureReason(payload: unknown, args: unknown): AggregateReason | undefined {
  if (!record(args) || !Array.isArray(args.measures) || !record(payload) || payload.error) return;
  const result = payload.result;
  if (!record(result) || result.isError !== true || !Array.isArray(result.content)
    || result.content.length !== 1 || result.structuredContent || result.data) return;
  const item: unknown = result.content[0];
  if (!record(item) || item.type !== "text" || typeof item.text !== "string" || item.text.length > 8192) return;
  const text = item.text;
  for (const m of args.measures) {
    if (!record(m) || typeof m.expr !== "string" || m.expr.length > 512) continue;
    const expr = m.expr.trim();
    if (/^count\s*\(\s*(?:\*|1)\s*\)$/i.test(expr)
      && text === `Measure expr '${expr}' does not reference any source`) return "aggregate_missing_source";
    const match = /^(?:sum|avg|min|max|count)\s*\(\s*(?:([\p{L}_][\p{L}\p{N}_]*)\.)?([\p{L}_][\p{L}\p{N}_]*)\s*\)$/iu.exec(expr);
    if (!match) continue;
    const [, source, column] = match;
    if (!source && text === `Measure expr '${expr}' does not reference any source`) {
      return "aggregate_missing_source";
    }
    if (!source && column === m.name && text === `Circular dependency detected: ${column}`) {
      return "aggregate_self_reference";
    }
    const missing = `Column '${column}' does not exist in source '${source}'. Available: `;
    if (source && text.startsWith(missing)
      && text.slice(missing.length).split(", ").every(key => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(key))) {
      return "aggregate_missing_column";
    }
  }
}

export function allowAggregateExample(
  reason: string | undefined,
  status: string | undefined,
  args: unknown,
  allowed: boolean,
  canComplete: (obj: Record<string, unknown>) => boolean,
): boolean {
  // Reuse the proxy's decoded argument check, then require a provable change.
  if (reason !== "aggregate_missing_source" || status !== "failed" || !allowed || !record(args)) return false;
  try {
    return canComplete(args) === true;
  } catch {
    return false;
  }
}
