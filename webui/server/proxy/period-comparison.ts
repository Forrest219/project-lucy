/** An explicit two-bucket calculation. No stored results or model-supplied numbers. */
type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export const PERIOD_COMPARISON_HINT =
  'periodComparison="previous_month" 要求同一来源的单个声明指标、唯一月维度（granularity="month"），' +
  'filters 仅含该日期字段的 gte 基期月初和 lt 本期次月月初（YYYY-MM-01），可保留已声明 segments，不设 limit 或大于 2。' +
  '结果 periodComparison 的 delta 为原指标单位，percentChange 是百分数字符串。Hive 不支持此计算。无核验结果时请说明局限，不推算缺值。';

export type MonthComparison = {
  dimension: string;
  measure: string;
  previousPeriod: string;
  currentPeriod: string;
};

const qualified = /^[\p{L}_][\p{L}\p{N}_]*\.[\p{L}_][\p{L}\p{N}_]*$/u;
const dotted = /^[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)+$/u;

function sourceFromRef(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const parts = value.trim().split(".");
  if (parts.length === 2 && dotted.test(value.trim())) return parts[0];
  if (parts.length === 3 && dotted.test(value.trim())) return parts[1];
}

function collectNamedSources(args: RecordValue): Set<string> {
  const found = new Set<string>();
  const add = (value: unknown) => {
    const source = sourceFromRef(value);
    if (source) found.add(source);
  };
  if (Array.isArray(args.measures)) {
    for (const measure of args.measures) {
      if (typeof measure === "string") add(measure);
      else if (object(measure)) add(measure.name ?? measure.expr);
    }
  }
  for (const key of ["dimensions", "filters", "order_by"] as const) {
    const list = args[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) if (object(item)) add(item.field);
  }
  if (Array.isArray(args.segments)) for (const segment of args.segments) add(segment);
  if (typeof args.sourceName === "string" && args.sourceName.trim()) found.add(args.sourceName.trim());
  return found;
}

// Comparison planning runs before permission-based source inference. Qualify only
// when the request itself already names exactly one source.
export function qualifyReferencedComparisonArgs(args: RecordValue): RecordValue {
  const sources = collectNamedSources(args);
  if (sources.size !== 1) return args;
  const source = [...sources][0];
  const qualify = (value: string) => (value.includes(".") ? value : `${source}.${value}`);
  const next = { ...args };
  if (Array.isArray(args.measures)) {
    next.measures = args.measures.map(measure => typeof measure === "string" ? qualify(measure) : measure);
  }
  if (Array.isArray(args.segments)) {
    next.segments = args.segments.map(segment => typeof segment === "string" ? qualify(segment) : segment);
  }
  return next;
}

function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5));
  return m === 12 ? String(year + 1).padStart(4, "0") + "-01" : month.slice(0, 5) + String(m + 1).padStart(2, "0");
}

// Validate the original typed filters, without rewriting/removing them. The normal
// authorization, caliber, row-policy and query guards must still process this query.
export function planMonthComparison(args: RecordValue): MonthComparison | undefined {
  if (args.periodComparison !== "previous_month"
    || Object.keys(args).some(k => !["periodComparison", "connectionId", "sourceName", "dimensions",
      "measures", "filters", "segments", "limit", "order_by", "contextTask"].includes(k))
    || (args.segments !== undefined && (!Array.isArray(args.segments)
      || !args.segments.every(item => typeof item === "string" && item.trim().length > 0)))
    || !Array.isArray(args.measures) || args.measures.length !== 1
    || !Array.isArray(args.dimensions) || args.dimensions.length !== 1
    || !Array.isArray(args.filters) || args.filters.length !== 2
    || (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || Number(args.limit) <= 2))) return;
  const measure = args.measures[0];
  const dimension = args.dimensions[0];
  if (!object(dimension) || dimension.granularity !== "month"
    || Object.keys(dimension).some(key => key !== "field" && key !== "granularity" && key !== "name")
    || (dimension.name !== undefined && (typeof dimension.name !== "string" || !dimension.name.trim()))
    || typeof dimension.field !== "string" || !qualified.test(dimension.field)
    || typeof measure !== "string" || !qualified.test(measure)) return;
  const source = measure.split(".")[0];
  if (dimension.field.split(".")[0] !== source || dimension.field === measure
    || (args.sourceName !== undefined && args.sourceName !== source)) return;
  let previousPeriod = "";
  let exclusiveEnd = "";
  for (const item of args.filters) {
    if (!object(item) || Object.keys(item).length !== 3 || item.field !== dimension.field
      || typeof item.value !== "string" || !/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-01$/.test(item.value)) return;
    if (item.op === "gte" || item.op === ">=") previousPeriod = item.value.slice(0, 7);
    else if (item.op === "lt" || item.op === "<") exclusiveEnd = item.value.slice(0, 7);
    else return;
  }
  if (!previousPeriod || !exclusiveEnd) return;
  const currentPeriod = nextMonth(previousPeriod);
  if (nextMonth(currentPeriod) !== exclusiveEnd) return;
  return { dimension: dimension.field, measure, previousPeriod, currentPeriod };
}

// As in detail-result-projection, do not round a DECIMAL or integer through JS Number.
const json = JSON as typeof JSON & {
  rawJSON: (value: string) => unknown;
  isRawJSON: (value: unknown) => boolean;
};
function parseLossless(text: string): unknown {
  return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== "number") return value;
    if (!context?.source) throw new Error("missing_numeric_literal");
    return json.rawJSON(context.source);
  });
}

function decimal(value: unknown) {
  const text = typeof value === "string" ? value : json.isRawJSON(value) ? JSON.stringify(value) : "";
  // Bound both the input and exponent before doing any BigInt work.
  const parts = /^(-?)(\d{1,64})(?:\.(\d{1,64}))?(?:[eE]([+-]?\d{1,2}))?$/.exec(text);
  if (!parts) return;
  const scale = (parts[3]?.length ?? 0) - Number(parts[4] ?? 0);
  return { coefficient: BigInt(parts[1] + parts[2] + (parts[3] ?? "")), scale };
}

function fixed(value: bigint, scale: number): string {
  const digits = (value < 0n ? -value : value).toString().padStart(scale + 1, "0");
  return (value < 0n ? "-" : "") + (scale ? digits.slice(0, -scale) + "." + digits.slice(-scale) : digits);
}

function unavailable(reason: string) {
  return { status: "unavailable", reason } as const;
}

function compare(previous: unknown, current: unknown, plan: MonthComparison) {
  const a = decimal(previous);
  const b = decimal(current);
  if (!a || !b) return unavailable("missing_or_non_numeric_value");
  const scale = Math.max(0, a.scale, b.scale);
  const base = a.coefficient * 10n ** BigInt(scale - a.scale);
  const latest = b.coefficient * 10n ** BigInt(scale - b.scale);
  const delta = latest - base;
  const values = { ...plan, previous: fixed(base, scale), current: fixed(latest, scale), delta: fixed(delta, scale) };
  if (base === 0n) return { ...unavailable("zero_baseline"), ...values, percentChange: null };
  // (current - previous) / previous, expressed as percent, round ties away from zero once.
  const denominator = base < 0n ? -base : base;
  const magnitude = ((delta < 0n ? -delta : delta) * 100_000_000n + denominator / 2n) / denominator;
  const signed = (delta < 0n) !== (base < 0n) ? -magnitude : magnitude;
  return { status: "ok", ...values, percentChange: fixed(signed, 6) + "%" } as const;
}

function evaluate(payload: RecordValue, meta: RecordValue, plan: MonthComparison) {
  const av = payload.answer_verifiability;
  if (!object(av) || !Array.isArray(av.sources) || !av.sources.length
    || !av.sources.every(ref => object(ref) && ref.sourceName === plan.measure.split(".")[0]
      && ref.connectionId === payload.connectionId)) return unavailable("source_mismatch");
  const cap = av.rowCap;
  const result = meta.result;
  if (!object(result) || result.truncated !== false || !object(cap) || cap.mayHaveMore !== false
    || (payload.truncated !== undefined && payload.truncated !== false)) return unavailable("possibly_truncated");
  const { headers, rows } = payload;
  if (!Array.isArray(rows) || rows.length !== 2 || JSON.stringify(cap.returnedRows) !== "2"
    || JSON.stringify(result.rowCount) !== "2"
    || (payload.totalRows !== undefined && JSON.stringify(payload.totalRows) !== "2")) {
    return unavailable("expected_two_periods");
  }
  const dateHeader = plan.dimension.split(".")[1] + "_month";
  const measureHeader = plan.measure.split(".")[1];
  if (!Array.isArray(headers) || headers.length !== 2 || dateHeader === measureHeader
    || !headers.includes(dateHeader) || !headers.includes(measureHeader)) return unavailable("ambiguous_columns");
  const buckets = new Map<string, unknown>();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 2) return unavailable("ambiguous_columns");
    const label = row[headers.indexOf(dateHeader)];
    if (typeof label !== "string" || !/^\d{4}-\d{2}-01(?:T00:00:00(?:\.000)?Z)?$/.test(label)) {
      return unavailable("unexpected_period");
    }
    buckets.set(label.slice(0, 7), row[headers.indexOf(measureHeader)]);
  }
  if (!buckets.has(plan.previousPeriod) || !buckets.has(plan.currentPeriod)) return unavailable("unexpected_period");
  return compare(buckets.get(plan.previousPeriod), buckets.get(plan.currentPeriod), plan);
}

/** Enrich verified success carriers in lockstep. Never alter an error or reconstruct
 * malformed results. Bound the extra parsing to small, two-row envelopes. */
export function projectMonthComparison(wire: string, plan: MonthComparison): string {
  if (wire.length > 256 * 1024 || typeof json.rawJSON !== "function") return wire;
  try {
    const envelope = parseLossless(wire);
    if (!object(envelope) || envelope.error !== undefined || !object(envelope.result)) return wire;
    const result = envelope.result;
    if (result.isError || result.error !== undefined || !object(result._meta) || !object(result._meta.lucy)
      || !Array.isArray(result.content) || result.content.length !== 1 || !object(result.content[0])
      || result.content[0].type !== "text" || typeof result.content[0].text !== "string") return wire;
    const meta = result._meta.lucy;
    const payload = parseLossless(result.content[0].text);
    const structured = result.structuredContent;
    if (meta.tool !== "lucy_query" || meta.detailMode || meta.recovery || !object(payload)
      || payload.error !== undefined || payload.isError || payload.ok === false
      || !object(payload.answer_verifiability) || !object(meta.answer_verifiability)
      || (structured !== undefined && !object(structured))) return wire;
    const mismatch = JSON.stringify(payload.answer_verifiability) !== JSON.stringify(meta.answer_verifiability)
      || object(structured) && ["headers", "rows", "connectionId", "totalRows", "truncated",
      "answer_verifiability", "error", "isError", "ok"].some(key =>
      JSON.stringify(payload[key]) !== JSON.stringify(structured[key]));
    const comparison = mismatch ? unavailable("carrier_mismatch") : evaluate(payload, meta, plan);
    payload.periodComparison = comparison;
    meta.periodComparison = comparison;
    if (object(structured)) structured.periodComparison = comparison;
    result.content[0].text = JSON.stringify(payload);
    return JSON.stringify(envelope);
  } catch {
    return wire;
  }
}
