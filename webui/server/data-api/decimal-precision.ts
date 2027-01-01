/**
 * REQ-0198 v1.7 §2.9 (B4) — Exact decimal currency validation (`DECIMAL(18,2)`, CNY).
 *
 * Contract:
 * - Declared exact monetary columns carry: type="decimal", unit="CNY", precision=18, scale=2.
 * - Valid formatted value regex: `^-?(0|[1-9][0-9]{0,15})[.][0-9]{2}$`
 *   (zero is strictly "0.00", no scientific notation, no grouping commas, no "-0.00", no floats).
 * - Bounds: [-9999999999999999.99, +9999999999999999.99].
 * - Upstream raw JSON values MUST be proven lossless BEFORE generic JS `JSON.parse` converts
 *   numbers into IEEE-754 doubles (strings from mysql2/pg are natively lossless; raw numeric
 *   tokens exceeding precision or carrying scientific notation / sub-cent non-zero digits fail).
 * - Only lossless zero-padding or trimming trailing zeros after the 2nd fractional digit is allowed.
 * - Any violation on a declared exact monetary column rejects the ENTIRE query with
 *   422 AMOUNT_PRECISION_UNAVAILABLE and zero rows released.
 */

export const EXACT_DECIMAL_FORMAT_RE = /^-?(0|[1-9][0-9]{0,15})\.[0-9]{2}$/;
export const MAX_EXACT_CENTS = 999_999_999_999_999_999n; // 9,999,999,999,999,999.99 * 100
export const MIN_EXACT_CENTS = -MAX_EXACT_CENTS;

export interface ExactDecimalColumnSpec {
  readonly field: string;
  readonly type: "decimal";
  readonly unit: "CNY";
  readonly precision: 18;
  readonly scale: 2;
}

export type ExactDecimalResult =
  | { readonly ok: true; readonly formatted: string; readonly cents: bigint }
  | { readonly ok: false; readonly reason: string };

/**
 * Parse and normalize a lossless raw decimal string into canonical `DECIMAL(18,2)`.
 * Rejects:
 * - non-string inputs (e.g. JS `number` that already passed through IEEE-754 float parsing!)
 * - null / undefined / empty
 * - scientific notation (`e`/`E`), grouping commas, whitespace, leading `+`
 * - non-zero digits beyond scale 2 (e.g. `"0.001"`, `"1.234"`)
 * - out-of-range magnitudes (> 9,999,999,999,999,999.99)
 * Normalizes `"-0.00"` / `"-0"` to `"0.00"` ONLY if exact zero, wait:
 * Spec §2.9: "零只写 \"0.00\"，无指数、分组、负零或浮点数" -> negative zero input like "-0.00" is rejected!
 */
export function validateAndNormalizeExactDecimalString(raw: unknown): ExactDecimalResult {
  if (typeof raw !== "string") {
    return { ok: false, reason: "value_not_lossless_string" };
  }
  if (raw.length === 0) {
    return { ok: false, reason: "empty_decimal_string" };
  }
  // Reject whitespace, grouping, exponent, leading '+'
  if (!/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(raw)) {
    return { ok: false, reason: "invalid_decimal_syntax" };
  }
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const dotIdx = unsigned.indexOf(".");
  const intPart = dotIdx === -1 ? unsigned : unsigned.slice(0, dotIdx);
  const fracRaw = dotIdx === -1 ? "" : unsigned.slice(dotIdx + 1);

  // Check sub-cent digits: only trailing zeros beyond position 2 are lossless.
  if (fracRaw.length > 2) {
    const extra = fracRaw.slice(2);
    if (!/^0+$/.test(extra)) {
      return { ok: false, reason: "sub_cent_precision_loss" };
    }
  }
  const frac2 = (fracRaw.slice(0, 2) + "00").slice(0, 2);

  // Check integer digit bound (<= 16 digits for DECIMAL(18,2))
  if (intPart.length > 16) {
    return { ok: false, reason: "decimal_out_of_range" };
  }

  const unsignedCents = BigInt(intPart) * 100n + BigInt(frac2);
  if (unsignedCents === 0n) {
    if (negative) {
      return { ok: false, reason: "negative_zero_forbidden" };
    }
    return { ok: true, formatted: "0.00", cents: 0n };
  }

  const signedCents = negative ? -unsignedCents : unsignedCents;
  if (signedCents > MAX_EXACT_CENTS || signedCents < MIN_EXACT_CENTS) {
    return { ok: false, reason: "decimal_out_of_range" };
  }

  const formatted = `${negative ? "-" : ""}${intPart}.${frac2}`;
  if (!EXACT_DECIMAL_FORMAT_RE.test(formatted)) {
    return { ok: false, reason: "canonical_format_mismatch" };
  }
  return { ok: true, formatted, cents: signedCents };
}

/**
 * Raw JSON token scanner that extracts the lossless raw text of `rows` cells
 * BEFORE `JSON.parse` turns JSON numbers into IEEE-754 floats.
 *
 * Returns `null` if the payload is not a valid JSON object with a `rows` array of arrays.
 * For each cell:
 * - JSON string -> `{ kind: "string", raw: <decoded string> }`
 * - JSON number -> `{ kind: "number", raw: <exact raw source lexeme> }`
 * - null / bool / object / array -> `{ kind: "other" }`
 */
export type RawJsonCellToken =
  | { readonly kind: "string"; readonly raw: string }
  | { readonly kind: "number"; readonly raw: string }
  | { readonly kind: "other" };

export function extractRawRowsFromJsonText(jsonText: string): RawJsonCellToken[][] | null {
  let i = 0;
  const n = jsonText.length;

  const skipWs = () => {
    while (i < n) {
      const ch = jsonText.charCodeAt(i);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13) i++;
      else break;
    }
  };

  const readString = (): string | null => {
    if (jsonText[i] !== '"') return null;
    const start = i;
    i++;
    while (i < n) {
      const ch = jsonText[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"') {
        i++;
        try {
          return JSON.parse(jsonText.slice(start, i)) as string;
        } catch {
          return null;
        }
      }
      i++;
    }
    return null;
  };

  const readNumberLexeme = (): string | null => {
    const start = i;
    if (jsonText[i] === "-") i++;
    if (i >= n) return null;
    if (jsonText[i] === "0") {
      i++;
    } else if (jsonText[i] >= "1" && jsonText[i] <= "9") {
      while (i < n && jsonText[i] >= "0" && jsonText[i] <= "9") i++;
    } else {
      return null;
    }
    if (jsonText[i] === ".") {
      i++;
      if (i >= n || jsonText[i] < "0" || jsonText[i] > "9") return null;
      while (i < n && jsonText[i] >= "0" && jsonText[i] <= "9") i++;
    }
    if (jsonText[i] === "e" || jsonText[i] === "E") {
      i++;
      if (jsonText[i] === "+" || jsonText[i] === "-") i++;
      if (i >= n || jsonText[i] < "0" || jsonText[i] > "9") return null;
      while (i < n && jsonText[i] >= "0" && jsonText[i] <= "9") i++;
    }
    return jsonText.slice(start, i);
  };

  const skipValue = (): boolean => {
    skipWs();
    if (i >= n) return false;
    const ch = jsonText[i];
    if (ch === '"') return readString() !== null;
    if (ch === "-" || (ch >= "0" && ch <= "9")) return readNumberLexeme() !== null;
    if (ch === "{") {
      i++;
      skipWs();
      if (jsonText[i] === "}") {
        i++;
        return true;
      }
      while (i < n) {
        skipWs();
        if (readString() === null) return false;
        skipWs();
        if (jsonText[i] !== ":") return false;
        i++;
        if (!skipValue()) return false;
        skipWs();
        if (jsonText[i] === ",") {
          i++;
          continue;
        }
        if (jsonText[i] === "}") {
          i++;
          return true;
        }
        return false;
      }
      return false;
    }
    if (ch === "[") {
      i++;
      skipWs();
      if (jsonText[i] === "]") {
        i++;
        return true;
      }
      while (i < n) {
        if (!skipValue()) return false;
        skipWs();
        if (jsonText[i] === ",") {
          i++;
          continue;
        }
        if (jsonText[i] === "]") {
          i++;
          return true;
        }
        return false;
      }
      return false;
    }
    if (jsonText.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (jsonText.startsWith("false", i)) {
      i += 5;
      return true;
    }
    if (jsonText.startsWith("null", i)) {
      i += 4;
      return true;
    }
    return false;
  };

  const parseRowsArray = (): RawJsonCellToken[][] | null => {
    skipWs();
    if (jsonText[i] !== "[") return null;
    i++;
    skipWs();
    const rows: RawJsonCellToken[][] = [];
    if (jsonText[i] === "]") {
      i++;
      return rows;
    }
    while (i < n) {
      skipWs();
      if (jsonText[i] !== "[") return null;
      i++;
      skipWs();
      const row: RawJsonCellToken[] = [];
      if (jsonText[i] === "]") {
        i++;
      } else {
        while (i < n) {
          skipWs();
          const ch = jsonText[i];
          if (ch === '"') {
            const s = readString();
            if (s === null) return null;
            row.push({ kind: "string", raw: s });
          } else if (ch === "-" || (ch >= "0" && ch <= "9")) {
            const num = readNumberLexeme();
            if (num === null) return null;
            row.push({ kind: "number", raw: num });
          } else {
            if (!skipValue()) return null;
            row.push({ kind: "other" });
          }
          skipWs();
          if (jsonText[i] === ",") {
            i++;
            continue;
          }
          if (jsonText[i] === "]") {
            i++;
            break;
          }
          return null;
        }
      }
      rows.push(row);
      skipWs();
      if (jsonText[i] === ",") {
        i++;
        continue;
      }
      if (jsonText[i] === "]") {
        i++;
        return rows;
      }
      return null;
    }
    return null;
  };

  skipWs();
  if (jsonText[i] !== "{") return null;
  i++;
  skipWs();
  if (jsonText[i] === "}") return null;
  while (i < n) {
    skipWs();
    const key = readString();
    if (key === null) return null;
    skipWs();
    if (jsonText[i] !== ":") return null;
    i++;
    if (key === "rows") {
      return parseRowsArray();
    }
    if (!skipValue()) return null;
    skipWs();
    if (jsonText[i] === ",") {
      i++;
      continue;
    }
    if (jsonText[i] === "}") return null;
    return null;
  }
  return null;
}

export interface ValidateMonetaryRowsInput {
  readonly columns: readonly {
    readonly field: string;
    readonly type?: string;
    readonly unit?: string;
    readonly precision?: number;
    readonly scale?: number;
    readonly exactMonetary?: boolean;
  }[];
  readonly rows: unknown[][];
  /**
   * Optional raw tokens extracted from the upstream JSON string BEFORE `JSON.parse`.
   * When present, numeric cells are validated from their lossless raw source lexeme
   * ONLY if the upstream connector is proven lossless; otherwise JS `number` fails closed.
   */
  readonly rawRowTokens?: RawJsonCellToken[][] | null;
}

export type ValidateMonetaryRowsOutcome =
  | { readonly ok: true; readonly rows: unknown[][] }
  | { readonly ok: false; readonly field: string; readonly rowIndex: number; readonly reason: string };

export function validateAndNormalizeExactMonetaryRows(
  input: ValidateMonetaryRowsInput
): ValidateMonetaryRowsOutcome {
  const monetaryCols: number[] = [];
  for (let colIdx = 0; colIdx < input.columns.length; colIdx++) {
    const col = input.columns[colIdx];
    if (!col.exactMonetary) continue;
    if (col.type !== "decimal" || col.unit !== "CNY" || col.precision !== 18 || col.scale !== 2) {
      return { ok: false, field: col.field, rowIndex: -1, reason: "declared_monetary_metadata_incomplete" };
    }
    monetaryCols.push(colIdx);
  }
  if (monetaryCols.length === 0) {
    return { ok: true, rows: input.rows };
  }

  const normalizedRows: unknown[][] = [];
  for (let rowIdx = 0; rowIdx < input.rows.length; rowIdx++) {
    const srcRow = input.rows[rowIdx];
    if (!Array.isArray(srcRow)) {
      return { ok: false, field: input.columns[monetaryCols[0]].field, rowIndex: rowIdx, reason: "invalid_row_shape" };
    }
    const nextRow = [...srcRow];
    for (const colIdx of monetaryCols) {
      const col = input.columns[colIdx];
      const rawToken = input.rawRowTokens?.[rowIdx]?.[colIdx];
      // Spec §2.9: Never format a JS float into a decimal string.
      // Only a string value (from mysql2/pg DECIMAL/numeric) is proven lossless.
      let candidate: unknown = srcRow[colIdx];
      if (rawToken) {
        if (rawToken.kind !== "string") {
          return { ok: false, field: col.field, rowIndex: rowIdx, reason: "upstream_non_string_monetary_value" };
        }
        candidate = rawToken.raw;
      }
      const checked = validateAndNormalizeExactDecimalString(candidate);
      if (!checked.ok) {
        return { ok: false, field: col.field, rowIndex: rowIdx, reason: checked.reason };
      }
      nextRow[colIdx] = checked.formatted;
    }
    normalizedRows.push(nextRow);
  }

  return { ok: true, rows: normalizedRows };
}
