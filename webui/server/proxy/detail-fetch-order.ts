import type { DetailFetchKey } from "./detail-fetch-session.js";

export type DetailOrderColumn = { name: string; type: string; nullable: boolean };
type OrderPart = { expression: string; literal(value: string | number): string | null };

const identifier = /^[\p{L}_][\p{L}\p{N}_$]*$/u;
const numeric = /^(?:TINYINT|SMALLINT|INT|INTEGER|BIGINT|LARGEINT)(?:\(\d+\))?$/;
const decimal = /^DECIMAL(?:V[23])?\((\d+),\s*(\d+)\)$/;
const dateTime = /^DATETIME(?:V2)?(?:\(([0-6])\))?$/;
const characters = /^(?:STRING|TEXT|(?:VAR)?CHAR(?:\(\d+\))?)$/;

function orderPart(column: DetailOrderColumn): OrderPart | null {
  if (column.nullable || !identifier.test(column.name)
    || Buffer.byteLength(column.name) > 128) return null;
  const field = "`" + column.name + "`";
  const type = column.type.trim().toUpperCase();
  if (characters.test(type)) {
    // Compare canonical uppercase hex representations of UTF-8 bytes; both
    // the ORDER BY and successor predicate use the same expression.
    return {
      expression: `HEX(CAST(${field} AS STRING))`,
      literal: (value) => typeof value === "string" && /^(?:[0-9A-F]{2})*$/.test(value) ? `'${value}'` : null
    };
  }
  if (numeric.test(type)) {
    const integer = type.startsWith("LARGEINT") ? "LARGEINT" : "BIGINT";
    return {
      expression: field,
      literal: (value) => {
        const exact = typeof value === "string" ? value : Number.isSafeInteger(value) ? String(value) : "";
        return /^-?\d{1,39}$/.test(exact) ? `CAST('${exact}' AS ${integer})` : null;
      }
    };
  }
  const precision = decimal.exec(type);
  if (precision) {
    const [, digits, scale] = precision;
    if (Number(digits) > 38 || Number(scale) > Number(digits)) return null;
    return {
      expression: field,
      literal: (value) => typeof value === "string" && /^-?\d{1,38}(?:\.\d{1,38})?$/.test(value)
        ? `CAST('${value}' AS DECIMAL(${digits},${scale}))` : null
    };
  }
  if (/^DATE(?:V2)?$/.test(type)) {
    return { expression: field, literal: (value) =>
      typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `CAST('${value}' AS DATE)` : null };
  }
  const timestamp = dateTime.exec(type);
  if (timestamp) {
    const fractional = timestamp[1];
    const cast = fractional ? `DATETIMEV2(${fractional})` : "DATETIME";
    return { expression: field, literal: (value) =>
      typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(value)
        ? `CAST('${value}' AS ${cast})` : null };
  }
  return null;
}

export function detailFetchOrder(columns: readonly DetailOrderColumn[]): {
  expressions: string[];
  successor(key: DetailFetchKey): string | null;
} | null {
  const parts = columns.map(orderPart);
  if (!parts.length || parts.some((part) => part === null)
    || new Set(columns.map((column) => column.name.toLowerCase())).size !== columns.length) return null;
  const ordered = parts as OrderPart[];
  return {
    expressions: ordered.map(({ expression }) => expression),
    successor(key) {
      if (key.length !== ordered.length) return null;
      const literals = ordered.map((part, index) => part.literal(key[index]));
      if (literals.some((value) => value === null)) return null;
      const equality: string[] = [];
      return ordered.map(({ expression }, index) => {
        const clause = [...equality, `${expression} > ${literals[index]}`];
        equality.push(`${expression} = ${literals[index]}`);
        return `(${clause.join(" AND ")})`;
      }).join(" OR ");
    }
  };
}
