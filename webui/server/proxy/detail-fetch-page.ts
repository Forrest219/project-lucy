import { detailFetchOrder, type DetailOrderColumn } from "./detail-fetch-order.js";
import type { DetailFetchKey, DetailFetchRow } from "./detail-fetch-session.js";

type Selection = { name: string; responseField: string };
type QueryResult = { rows: unknown[][] } | { truncated: true } | { tooWide: true; singleRowTooWide?: boolean; fitRows?: number };
type Page = {
  rows: DetailFetchRow[];
  lastKey: DetailFetchKey | null;
  end: boolean;
  uncertain?: boolean;
  unsupported?: boolean;
  tooWide?: boolean;
  singleRowTooWide?: boolean;
  fitRows?: number;
};

const identifier = /^[\p{L}_][\p{L}\p{N}_$]*$/u;

function quoted(name: string): string {
  if (!identifier.test(name) || Buffer.byteLength(name) > 128) throw new Error("Invalid detail identifier");
  return "`" + name + "`";
}

const noPage = { rows: [], lastKey: null, end: false };
const isKeyPart = (part: unknown): part is string | number =>
  typeof part === "string" || (typeof part === "number" && Number.isSafeInteger(part));

/**
 * The source and predicate are from the authorized, published query plan.
 * No client arguments, assignments or raw filter fragments enter this builder.
 */
export function buildDetailPageReader(input: {
  source: readonly [string, string, string];
  predicate: string;
  selection: readonly Selection[];
  orderColumns: readonly DetailOrderColumn[];
  query: (sql: string, expectedMaxRows: number) => Promise<QueryResult>;
}): ((after: DetailFetchKey | null, limit: number) => Promise<Page>) | null {
  const order = detailFetchOrder(input.orderColumns);
  if (!order || !input.predicate || !input.selection.length) return null;

  const source = input.source.map(quoted).join(".");
  const values = input.selection.map(({ name }) => quoted(name));
  // Fetch exact cursor values as strings (in particular BIGINT and DECIMAL).
  const keys = order.expressions.map((expression) => `CAST(${expression} AS STRING)`);
  return async (after, limit) => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit >= Number.MAX_SAFE_INTEGER) {
      return { ...noPage, uncertain: true };
    }
    const successor = after ? order.successor(after) : null;
    if (after && !successor) return { ...noPage, unsupported: true };
    const where = successor ? `(${input.predicate}) AND (${successor})` : `(${input.predicate})`;
    const sql = `SELECT ${[...values, ...keys].join(", ")} FROM ${source} WHERE ${where}
      ORDER BY ${order.expressions.join(", ")} LIMIT ${limit}`;
    const result = await input.query(sql, limit);
    if ("truncated" in result || ("rows" in result && result.rows.length > limit)) {
      return { ...noPage, uncertain: true };
    }
    if ("tooWide" in result) return { ...noPage, ...result };

    const output: DetailFetchRow[] = [];
    let lastKey: DetailFetchKey | null = null;
    let previous = after === null ? null : JSON.stringify(after);
    for (const row of result.rows) {
      if (!Array.isArray(row) || row.length !== values.length + keys.length) {
        return { ...noPage, uncertain: true };
      }
      const key = row.slice(values.length);
      const encoded = JSON.stringify(key);
      if (!key.every(isKeyPart) || order.successor(key) === null || previous === encoded) {
        return { ...noPage, unsupported: true };
      }
      previous = encoded;
      // Return only the user's projection, irrespective of cursor fields.
      output.push(Object.fromEntries(input.selection.map(({ responseField }, index) => [responseField, row[index]])));
      lastKey = key;
    }
    return { rows: output, lastKey, end: result.rows.length < limit };
  };
}
