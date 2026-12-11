import { quoteMysqlIdent } from "../catalog-database.js";
import type { DetailOrderColumn } from "./detail-fetch-order.js";
import type { DetailFetchKey } from "./detail-fetch-session.js";
import type { buildDetailPageReader } from "./detail-fetch-page.js";

type Input = Parameters<typeof buildDetailPageReader>[0];

/** A total order of row VALUES, not a claim that a business key is unique.
 * Equal full rows may exchange ordinals without changing the delivered multiset.
 * Caller must prove an immutable view and authorize ALL ordering columns. */
export function frozenOrdinalOrder(columns: readonly DetailOrderColumn[]): string[] | null {
  if (!columns.length || new Set(columns.map(({ name }) => name.toLowerCase())).size !== columns.length) return null;
  const expressions: string[] = [];
  for (const { name, type } of columns) {
    if (!/^[\p{L}_][\p{L}\p{N}_$]*$/u.test(name) || Buffer.byteLength(name) > 128) return null;
    const field = quoteMysqlIdent(name);
    const normalized = type.toUpperCase().replace(/\s/g, "");
    const text = /^(?:STRING|TEXT|(?:VAR)?CHAR(?:\(\d+\))?)$/.test(normalized);
    // Floating-point/complex/binary ordering is not yet qualified. Do not
    // coerce unsupported types into strings and silently collapse differences.
    if (!text && !/^(?:(?:TINYINT|SMALLINT|INT|INTEGER|BIGINT|LARGEINT|BOOLEAN|BOOL)(?:\(\d+\))?|DECIMAL(?:V[23])?\(\d+,\d+\)|DATE(?:V2)?|DATETIME(?:V2)?(?:\([0-6]\))?)$/.test(normalized)) return null;
    expressions.push(`${field} IS NULL`, text ? `HEX(CAST(${field} AS STRING))` : field);
  }
  return expressions;
}

export function buildFrozenOrdinalPageReader(input: Input): ReturnType<typeof buildDetailPageReader> {
  const order = frozenOrdinalOrder(input.orderColumns);
  if (!order || !input.predicate || !input.selection.length
    || input.selection.some(({ name }) => !input.orderColumns.some((column) => column.name === name))) return null;
  const source = input.source.map(quoteMysqlIdent).join(".");
  const aliases = input.selection.map((_, index) => `_lucy_value_${index}`);
  const values = input.selection.map(({ name }, index) => `${quoteMysqlIdent(name)} AS ${quoteMysqlIdent(aliases[index]!)}`);
  const empty = { rows: [], lastKey: null, end: false };
  return async (after: DetailFetchKey | null, limit: number) => {
    if (!Number.isSafeInteger(limit) || limit < 1 || (after !== null
      && (after.length !== 1 || !/^[0-9]{1,16}$/.test(String(after[0]))))) return { ...empty, unsupported: true };
    const offset = after === null ? 0 : Number(after[0]);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + limit > Number.MAX_SAFE_INTEGER) return { ...empty, unsupported: true };
    const sql = `SELECT ${aliases.map(quoteMysqlIdent).join(", ")}, CAST(\`_lucy_ordinal\` AS STRING)
      FROM (SELECT ${values.join(", ")}, ROW_NUMBER() OVER (ORDER BY ${order.join(", ")}) AS \`_lucy_ordinal\`
        FROM ${source} WHERE (${input.predicate})) AS \`_lucy_frozen_rows\`
      WHERE \`_lucy_ordinal\` > ${offset} ORDER BY \`_lucy_ordinal\` LIMIT ${limit}`;
    const result = await input.query(sql, limit);
    if ("tooWide" in result) return { ...empty, ...result };
    if (!("rows" in result) || result.rows.length > limit) return { ...empty, uncertain: true };
    const rows = [];
    for (const [index, row] of result.rows.entries()) {
      if (!Array.isArray(row) || row.length !== aliases.length + 1
        || String(row[aliases.length]) !== String(offset + index + 1)) return { ...empty, uncertain: true };
      rows.push(Object.fromEntries(input.selection.map(({ responseField }, column) => [responseField, row[column]])));
    }
    return { rows, lastKey: rows.length ? [String(offset + rows.length)] : null, end: rows.length < limit };
  };
}
