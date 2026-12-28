/** Only a known planner failure paired with the actual request can select a fixed hint.
 * No part of the upstream message (in particular, its available columns) is returned.
 */
export const aggregateHints = {
  aggregate_join_fanout: {
    message: "跨表过滤会通过一对多关联重复计算度量，已停止聚合。",
    action: "不要原样重试。保留所需过滤条件与统计粒度，优先在同一来源使用已声明的指标。若无等价的已授权指标，请说明无法计算，不要移除过滤条件或手工合计。"
  },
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
  },
  aggregate_measure_in_expr: {
    message: "measures 中把已声明度量或标识符直接写进了临时表达式，触发了循环引用。",
    action: "已声明度量请直接以字符串 source.measure 传入，不要放进 {expr,name}；临时聚合表达式只接受 SQL 聚合函数（如 sum(source.column)），并另取唯一名称。"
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
  // Bind both sides of the exact planner diagnostic to the actual request.
  const fanout = /^Filter on '([\p{L}_][\p{L}\p{N}_]*)' requires a one_to_many join from measure source '([\p{L}_][\p{L}\p{N}_]*)', which would cause incorrect aggregation \(fanout\)\. Consider rewriting the filter as a subquery or adding the filter source as a dimension source\.$/u.exec(text);
  if (fanout && fanout[1] !== fanout[2] && Array.isArray(args.filters)
    && args.filters.some(f => record(f) && typeof f.field === "string" && f.field.startsWith(fanout[1]+".")
      && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(f.field.slice(fanout[1].length + 1)))) {
    for (const measure of args.measures) {
      if (typeof measure === "string" && measure.startsWith(fanout[2]+".")
        && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(measure.slice(fanout[2].length+1))) return "aggregate_join_fanout";
      if (!record(measure) || typeof measure.expr !== "string" || measure.expr.length > 512) continue;
      const ref = /^(?:sum|avg|min|max|count)\s*\(\s*(?:distinct\s+)?([\p{L}_][\p{L}\p{N}_]*)\.[\p{L}_][\p{L}\p{N}_]*\s*\)$/iu.exec(measure.expr);
      if (ref?.[1] === fanout[2]) return "aggregate_join_fanout";
    }
  }
  for (const m of args.measures) {
    const expr = typeof m === "string"
      ? m.trim()
      : record(m) && typeof m.expr === "string" ? m.expr.trim() : "";
    if (!expr || expr.length > 512) continue;
    const name = record(m) && typeof m.name === "string" ? m.name : undefined;
    const missingSource = text === `Measure '${expr}' does not reference any source`
      || text === `Measure expr '${expr}' does not reference any source`;
    if (/^count\s*\(\s*(?:\*|1)\s*\)$/i.test(expr)
      && missingSource) return "aggregate_missing_source";
    const match = /^(?:sum|avg|min|max|count)\s*\(\s*(?:([\p{L}_][\p{L}\p{N}_]*)\.)?([\p{L}_][\p{L}\p{N}_]*)\s*\)$/iu.exec(expr);
    if (!match) {
      const ref = /^(?:([\p{L}_][\p{L}\p{N}_]*)\.)?([\p{L}_][\p{L}\p{N}_]*)$/u.exec(expr);
      if (ref && ref[1] && name !== undefined && ref[2] === name
        && text === `Circular dependency detected: ${name}`) {
        return "aggregate_measure_in_expr";
      }
      continue;
    }
    const [, source, column] = match;
    if (!source && missingSource) {
      return "aggregate_missing_source";
    }
    if (!source && name !== undefined && column === name && text === `Circular dependency detected: ${column}`) {
      return "aggregate_self_reference";
    }
    const missing = `Column '${column}' does not exist in source '${source}'. Available: `;
    if (source && text.startsWith(missing)
      && text.slice(missing.length).split(", ").every(key => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(key))) {
      return "aggregate_missing_column";
    }
  }
}
