/**
 * LUCY-037 C-02 — segment conditional-aggregation null-row guard.
 *
 * When a `lucy_query` combines `segments` with business `measures`, KTX may
 * compile the segment predicate into conditional aggregates (`SUM(CASE WHEN
 * <segment> THEN <measure> END)`). Groups that have no row matching the
 * segment still appear, with an all-null measure projection; with
 * `order_by ... ASC LIMIT N` those groups sort first and can fill the entire
 * Top N with `null` rows. KTX is not modified here: the proxy filters rows
 * whose every measure column is null and records an explicit disclosure.
 */

export type SegmentNullRowFilterDisclosure = {
  applied: true;
  reason: "segment_conditional_aggregation_null_measure_rows";
  filteredRowCount: number;
  returnedRowCountBefore: number;
  returnedRowCountAfter: number;
  measureColumns: string[];
  note: string;
};

export type SegmentNullRowFilterResult = {
  payload: unknown;
  disclosure?: SegmentNullRowFilterDisclosure;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function lastSegmentOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot >= 0 ? name.slice(dot + 1) : name).trim();
}

export function hasSegmentAndMeasures(args: unknown): boolean {
  if (!isPlainRecord(args)) return false;
  const segments = args.segments;
  const measures = args.measures;
  return Array.isArray(segments)
    && segments.length > 0
    && Array.isArray(measures)
    && measures.length > 0;
}

function measureIdentifiers(measures: unknown[]): Set<string> {
  const identifiers = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    identifiers.add(trimmed.toLowerCase());
    identifiers.add(lastSegmentOf(trimmed).toLowerCase());
  };
  for (const item of measures) {
    if (typeof item === "string") {
      add(item);
      continue;
    }
    if (!isPlainRecord(item)) continue;
    add(nonEmptyString(item.name));
    const expr = nonEmptyString(item.expr);
    if (expr && /^[A-Za-z_][A-Za-z0-9_.]*$/.test(expr)) add(expr);
  }
  return identifiers;
}

type RowsContainer = {
  headers?: unknown;
  rows?: unknown;
  totalRows?: unknown;
};

function headersOf(container: RowsContainer): unknown[] | undefined {
  return Array.isArray(container.headers) ? container.headers as unknown[] : undefined;
}

function measureColumnIndexes(container: RowsContainer, identifiers: ReadonlySet<string>): number[] {
  const headers = headersOf(container);
  if (!headers) return [];
  const indexes: number[] = [];
  headers.forEach((header, index) => {
    const text = nonEmptyString(header);
    if (!text) return;
    const lower = text.toLowerCase();
    if (identifiers.has(lower) || identifiers.has(lastSegmentOf(lower))) indexes.push(index);
  });
  return indexes;
}

function rowAllMeasuresNull(row: unknown, measureIndexes: readonly number[]): boolean {
  if (!Array.isArray(row)) return false;
  if (measureIndexes.length === 0) return false;
  return measureIndexes.every((index) => row[index] === null || row[index] === undefined);
}

type ContainerFilterResult = {
  filteredRowCount: number;
  before: number;
  after: number;
  measureColumns: string[];
  kept: unknown[];
};

function filterContainer(
  container: RowsContainer,
  identifiers: ReadonlySet<string>
): ContainerFilterResult | null {
  if (!Array.isArray(container.rows) || !Array.isArray(container.headers)) return null;
  const measureIndexes = measureColumnIndexes(container, identifiers);
  if (measureIndexes.length === 0) return null;
  const rows = container.rows;
  const before = rows.length;
  if (before === 0) return null;
  const kept = rows.filter((row) => !rowAllMeasuresNull(row, measureIndexes));
  const filteredRowCount = before - kept.length;
  if (filteredRowCount === 0) return null;
  const headers = headersOf(container) ?? [];
  const measureColumns = measureIndexes
    .map((index) => headers[index])
    .filter((header): header is string => typeof header === "string" && header.trim().length > 0);
  return {
    filteredRowCount,
    before,
    after: kept.length,
    measureColumns,
    kept
  };
}

function parseTextObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(text) as unknown;
    return isPlainRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function updateTotalRows(container: Record<string, unknown>, before: number, after: number, filtered: number): void {
  const totalRows = container.totalRows;
  if (typeof totalRows !== "number" || !Number.isFinite(totalRows)) return;
  if (totalRows === before) {
    container.totalRows = after;
  } else if (totalRows > before) {
    container.totalRows = Math.max(after, totalRows - filtered);
  }
}

/**
 * Inspect a successful `lucy_query` JSON-RPC payload and drop rows whose every
 * requested measure column is `null` when the request uses `segments` +
 * `measures`. Returns the original payload untouched when nothing is filtered.
 */
export function applySegmentNullMeasureRowFilter(input: {
  toolName: string;
  args: unknown;
  payload: unknown;
}): SegmentNullRowFilterResult {
  if (input.toolName !== "lucy_query") return { payload: input.payload };
  if (!hasSegmentAndMeasures(input.args)) return { payload: input.payload };
  if (!isPlainRecord(input.payload)) return { payload: input.payload };
  const envelope = input.payload;
  const result = envelope.result;
  if (!isPlainRecord(result) || result.isError === true) return { payload: input.payload };

  const argsRecord = input.args as Record<string, unknown>;
  const identifiers = measureIdentifiers(argsRecord.measures as unknown[]);
  if (identifiers.size === 0) return { payload: input.payload };

  const content = Array.isArray(result.content) ? result.content.slice() : [];
  const textEntryIndex = content.findIndex((entry) => isPlainRecord(entry) && typeof entry.text === "string");
  const textEntry = textEntryIndex >= 0 && isPlainRecord(content[textEntryIndex])
    ? content[textEntryIndex] as Record<string, unknown>
    : undefined;
  const textObject = textEntry && typeof textEntry.text === "string"
    ? parseTextObject(textEntry.text)
    : undefined;
  const structuredObject = isPlainRecord(result.structuredContent)
    ? { ...(result.structuredContent as Record<string, unknown>) }
    : undefined;

  const textResult = textObject ? filterContainer(textObject, identifiers) : null;
  const structuredResult = structuredObject ? filterContainer(structuredObject, identifiers) : null;
  // Both carriers must describe the same rows. Prefer the text carrier when
  // present; fall back to structuredContent when the text carrier carries no
  // tabular payload.
  const primary = textResult ?? structuredResult;
  if (!primary) return { payload: input.payload };

  const disclosure: SegmentNullRowFilterDisclosure = {
    applied: true,
    reason: "segment_conditional_aggregation_null_measure_rows",
    filteredRowCount: primary.filteredRowCount,
    returnedRowCountBefore: primary.before,
    returnedRowCountAfter: primary.after,
    measureColumns: primary.measureColumns,
    note: "已过滤 segments 条件聚合产生、所有指标列均为 null 的分组行，避免升序 Top N 被 null 占满。"
  };

  const nextResult: Record<string, unknown> = { ...result };
  if (textObject && textResult) {
    textObject.rows = textResult.kept;
    updateTotalRows(textObject, textResult.before, textResult.after, textResult.filteredRowCount);
    textObject.segment_null_row_filter = disclosure;
    const nextContent = content.slice();
    nextContent[textEntryIndex] = { ...textEntry, text: JSON.stringify(textObject) };
    nextResult.content = nextContent;
  }
  if (structuredObject) {
    if (structuredResult) {
      structuredObject.rows = structuredResult.kept;
      updateTotalRows(
        structuredObject,
        structuredResult.before,
        structuredResult.after,
        structuredResult.filteredRowCount
      );
    }
    structuredObject.segment_null_row_filter = disclosure;
    nextResult.structuredContent = structuredObject;
  }
  const existingData = isPlainRecord(result.data) ? { ...(result.data as Record<string, unknown>) } : {};
  nextResult.data = { ...existingData, segment_null_row_filter: disclosure };

  return {
    payload: { ...envelope, result: nextResult },
    disclosure
  };
}
