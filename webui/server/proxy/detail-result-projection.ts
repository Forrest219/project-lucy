export type DetailRowCollapseDisclosure = {
  rowsCollapsed: true;
  returnedGroups: number;
  collapsedGroupCount: number;
  physicalRowsInReturnedGroups: number;
  rowCountColumn: string;
  reason: "upstream_groupby_fallback";
  guidance: string;
};

export type ProjectDetailResultOptions = {
  /** Injected technical count column name (e.g. `_detail_row_count`); never emitted in final rows. */
  injectedCountColumn?: string;
  /** True when rows were already read via direct ungrouped raw detail adapter. */
  isDirectRawDetail?: boolean;
};

const DIRECT_RAW_DETAIL_ADAPTERS = new Set([
  "lucy_doris_raw_detail",
  "lucy_mysql_raw_detail"
]);

/** Internal compiled technical count columns that must never appear in final rows. */
const TECHNICAL_COUNT_COLUMNS = new Set(["_detail_row_count", "_lucy_detail_count"]);

function parsePositiveCountCell(cell: unknown): number | null {
  if (typeof cell === "number") {
    return Number.isSafeInteger(cell) && cell >= 0 ? cell : null;
  }
  if (typeof cell === "string") {
    const trimmed = cell.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  if (typeof cell === "object" && cell !== null) {
    const raw = JSON.stringify(cell);
    if (/^\d+$/.test(raw)) {
      const parsed = Number(raw);
      return Number.isSafeInteger(parsed) ? parsed : null;
    }
  }
  return null;
}

function chooseRowCountHeader(projectedNames: readonly string[]): string {
  for (const candidate of ["_row_count", "__row_count"]) {
    if (!projectedNames.includes(candidate)) return candidate;
  }
  let suffix = 2;
  while (projectedNames.includes(`__row_count_${suffix}`)) suffix += 1;
  return `__row_count_${suffix}`;
}

/** Project a successfully verified query response without converting numeric tokens. */
export function projectDetailResult(
  wire: string,
  dimensions: unknown,
  options?: ProjectDetailResultOptions
): string | null {
  if (!Array.isArray(dimensions) || dimensions.length === 0) return wire;
  const names: string[] = [];
  for (const dimension of dimensions) {
    if (!dimension || typeof dimension !== "object" || Array.isArray(dimension)) return null;
    const item = dimension as Record<string, unknown>;
    if (typeof item.field !== "string" || !item.field.includes(".")) return null;
    if (item.granularity !== undefined) return null;
    const name = item.name === undefined ? item.field.split(".").at(-1) : item.name;
    if (typeof name !== "string" || !name || names.includes(name)) return null;
    names.push(name);
  }
  // The internal technical count column is never part of the projected output.
  if (names.some((name) => TECHNICAL_COUNT_COLUMNS.has(name))) return null;

  const json = JSON as typeof JSON & {
    rawJSON?: (text: string) => unknown;
    parse: (text: string, reviver?: (key: string, value: unknown, context?: { source?: string }) => unknown) => unknown;
  };
  if (typeof json.rawJSON !== "function") return null;
  const parse = (text: string) => json.parse(text, (_key: string, value: unknown, context?: { source?: string }) =>
    typeof value === "number" && context?.source ? json.rawJSON!(context.source) : value);
  const object = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

  try {
    const envelope = parse(wire);
    if (!object(envelope)) return null;
    if (object(envelope.error)) return wire;
    if (!object(envelope.result)) return null;
    const result = envelope.result;
    if (result.isError === true) return wire;
    if (!Array.isArray(result.content) || result.content.length !== 1 || !object(result.content[0])
      || typeof result.content[0].text !== "string") return null;
    const text = parse(result.content[0].text);
    const carriers = [text, ...(object(result.structuredContent) ? [result.structuredContent] : [])];
    let collapseDisclosure: DetailRowCollapseDisclosure | undefined;
    let finalColumnCount = names.length;

    for (const carrier of carriers) {
      if (!object(carrier) || !Array.isArray(carrier.headers) || !Array.isArray(carrier.rows)) return null;
      const headers = carrier.headers;
      if (headers.some((header) => typeof header !== "string") || new Set(headers).size !== headers.length) return null;
      const indices = names.map((name) => headers.indexOf(name));
      if (indices.some((index) => index < 0)) return null;
      if (carrier.rows.some((row) => !Array.isArray(row) || row.length !== headers.length)) return null;

      const isDirectRawDetail = Boolean(options?.isDirectRawDetail)
        || (typeof carrier.execution_adapter === "string" && DIRECT_RAW_DETAIL_ADAPTERS.has(carrier.execution_adapter));
      const countColName = options?.injectedCountColumn;
      const countIndex = !isDirectRawDetail && countColName ? headers.indexOf(countColName) : -1;

      let carrierCollapse: DetailRowCollapseDisclosure | undefined;
      if (countIndex >= 0 && !indices.includes(countIndex)) {
        let collapsedGroupCount = 0;
        let physicalRowsInReturnedGroups = 0;
        let countsValid = true;
        for (const row of carrier.rows as unknown[][]) {
          const parsedCount = parsePositiveCountCell(row[countIndex]);
          if (parsedCount === null) {
            countsValid = false;
            break;
          }
          physicalRowsInReturnedGroups += parsedCount;
          if (parsedCount > 1) collapsedGroupCount += 1;
        }
        if (countsValid && collapsedGroupCount > 0) {
          const rowCountColumn = chooseRowCountHeader(names);
          const returnedGroups = carrier.rows.length;
          carrierCollapse = {
            rowsCollapsed: true,
            returnedGroups,
            collapsedGroupCount,
            physicalRowsInReturnedGroups,
            rowCountColumn,
            reason: "upstream_groupby_fallback",
            guidance:
              `Returned ${returnedGroups} deduplicated row groups representing ${physicalRowsInReturnedGroups} physical rows `
              + `(${collapsedGroupCount} group(s) merged duplicate physical rows; see column '${rowCountColumn}'). `
              + "Do not treat returned row count as total physical rows. Add a unique grain key for ungrouped rows or pass explicit business measures for aggregation."
          };
          collapseDisclosure = carrierCollapse;
        }
      }

      if (carrierCollapse) {
        const projectedHeaders = [...names, carrierCollapse.rowCountColumn];
        const projectedIndices = [...indices, countIndex];
        carrier.headers = projectedHeaders;
        carrier.rows = carrier.rows.map((row) => projectedIndices.map((index) => (row as unknown[])[index]));
        finalColumnCount = projectedHeaders.length;
        if (object(carrier.answer_verifiability)) {
          carrier.answer_verifiability.detailRowCollapse = carrierCollapse;
        }
      } else {
        carrier.headers = names;
        carrier.rows = carrier.rows.map((row) => indices.map((index) => (row as unknown[])[index]));
      }

      if (object(carrier.answer_verifiability) && object(carrier.answer_verifiability.rowCap)) {
        const cap = carrier.answer_verifiability.rowCap;
        if (object(cap.batchHint) && typeof cap.batchHint.field === "string"
          && !names.includes(cap.batchHint.field.split(".").at(-1)!)) {
          delete cap.batchHint;
          cap.batchHintUnavailable = "key_not_in_projection";
        }
      }
    }
    result.content[0].text = JSON.stringify(text);
    if (object(result._meta) && object(result._meta.lucy)) {
      const lucy = result._meta.lucy;
      if (object(lucy.result)) lucy.result.columnCount = finalColumnCount;
      if (collapseDisclosure) {
        lucy.detailRowCollapse = collapseDisclosure;
        if (object(lucy.answer_verifiability)) {
          lucy.answer_verifiability.detailRowCollapse = collapseDisclosure;
        }
      }
      if (object(lucy.answer_verifiability) && object(lucy.answer_verifiability.rowCap)) {
        const cap = lucy.answer_verifiability.rowCap;
        if (object(cap.batchHint) && typeof cap.batchHint.field === "string"
          && !names.includes(cap.batchHint.field.split(".").at(-1)!)) {
          delete cap.batchHint;
          cap.batchHintUnavailable = "key_not_in_projection";
        }
      }
    }
    return JSON.stringify(envelope);
  } catch {
    return null;
  }
}
