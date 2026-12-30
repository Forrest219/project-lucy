/**
 * REQ-0372 — O(n) single-pass SQL filter/expression lexical scanner.
 *
 * Skips single-quoted strings (with `''` and backslash escapes including `'abc\\'`),
 * double-quoted literals/identifiers (with `""`), backtick identifiers (with `` `` ``),
 * line comments (`-- ...`), and block comments (`/* ... *\/`).
 *
 * Guarantees the LUCY-004 invariant: dotted tokens inside string literals or comments
 * are NEVER emitted as identifier references.
 */

export type DottedIdentifierToken = {
  /** Exact raw text as written in input (e.g. `dm.dm_uid_info_i_d.dt`). */
  text: string;
  /** Individual dot-separated identifier segments. */
  segments: string[];
  /** Start UTF-16 code unit offset in input. */
  start: number;
  /** Exclusive end UTF-16 code unit offset in input. */
  end: number;
  /** True when the token is immediately followed (ignoring whitespace) by `(`. */
  isFunctionCall: boolean;
};

function isIdentStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 36 // $
  );
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57); // 0-9
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

/**
 * Scan non-literal, non-comment dotted identifier chains (`a.b`, `a.b.c`, `a.b.c.d`, ...).
 *
 * Guard rules:
 * - Left boundary must NOT be an identifier character, digit, or `.` (prevents matching
 *   scientific notation / numeric decimals like `1e3.a.b` or `3.14`).
 * - Each segment must match `[A-Za-z_$][A-Za-z0-9_$]*`.
 * - Function calls (`ident.chain (`) are tagged with `isFunctionCall: true`.
 */
export function scanDottedIdentifiers(input: string): DottedIdentifierToken[] {
  const tokens: DottedIdentifierToken[] = [];
  const n = input.length;
  let i = 0;

  while (i < n) {
    const ch = input.charCodeAt(i);

    // Single-quoted string literal: supports '' and backslash escapes (\', \\)
    if (ch === 39 /* ' */) {
      i += 1;
      while (i < n) {
        const c = input.charCodeAt(i);
        if (c === 92 /* \ */) {
          i += i + 1 < n ? 2 : 1;
          continue;
        }
        if (c === 39 /* ' */) {
          if (i + 1 < n && input.charCodeAt(i + 1) === 39) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Double-quoted literal/identifier: supports "" and \"
    if (ch === 34 /* " */) {
      i += 1;
      while (i < n) {
        const c = input.charCodeAt(i);
        if (c === 92 /* \ */) {
          i += i + 1 < n ? 2 : 1;
          continue;
        }
        if (c === 34 /* " */) {
          if (i + 1 < n && input.charCodeAt(i + 1) === 34) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Backtick identifier: supports ``
    if (ch === 96 /* ` */) {
      i += 1;
      while (i < n) {
        if (input.charCodeAt(i) === 96) {
          if (i + 1 < n && input.charCodeAt(i + 1) === 96) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Line comment: -- ... \n
    if (ch === 45 /* - */ && i + 1 < n && input.charCodeAt(i + 1) === 45) {
      i += 2;
      while (i < n && input.charCodeAt(i) !== 10 && input.charCodeAt(i) !== 13) i += 1;
      continue;
    }

    // Block comment: /* ... */
    if (ch === 47 /* / */ && i + 1 < n && input.charCodeAt(i + 1) === 42) {
      i += 2;
      while (i < n && !(input.charCodeAt(i) === 42 && i + 1 < n && input.charCodeAt(i + 1) === 47)) {
        i += 1;
      }
      if (i < n) i += 2;
      continue;
    }

    // Numeric literal (e.g. 123, 3.14, 1e3.a.b): consume entire contiguous number+dot+ident run
    // so suffixes like `1e3.a.b` are never misread as dotted identifiers.
    if (isDigit(ch)) {
      while (i < n) {
        const c = input.charCodeAt(i);
        if (isDigit(c) || isIdentStart(c) || c === 46 /* . */) {
          i += 1;
        } else {
          break;
        }
      }
      continue;
    }

    // Identifier chain starting at valid left boundary
    if (isIdentStart(ch)) {
      const prev = i > 0 ? input.charCodeAt(i - 1) : -1;
      const validLeft = prev === -1 || (!isIdentPart(prev) && prev !== 46 /* . */);
      const start = i;
      const segments: string[] = [];

      let segStart = i;
      while (i < n && isIdentPart(input.charCodeAt(i))) i += 1;
      segments.push(input.slice(segStart, i));

      let validChain = validLeft;
      while (i < n && input.charCodeAt(i) === 46 /* . */) {
        if (i + 1 < n && isIdentStart(input.charCodeAt(i + 1))) {
          i += 1; // consume '.'
          segStart = i;
          while (i < n && isIdentPart(input.charCodeAt(i))) i += 1;
          segments.push(input.slice(segStart, i));
        } else {
          // Trailing dot or numeric segment like `foo.1` — consume dot and stop cleanly
          validChain = false;
          break;
        }
      }

      const end = i;
      if (validChain && segments.length >= 2) {
        let lookahead = end;
        while (lookahead < n && isWhitespace(input.charCodeAt(lookahead))) lookahead += 1;
        const isFunctionCall = lookahead < n && input.charCodeAt(lookahead) === 40 /* ( */;
        tokens.push({
          text: input.slice(start, end),
          segments,
          start,
          end,
          isFunctionCall
        });
      }
      continue;
    }

    i += 1;
  }

  return tokens;
}

/**
 * Apply in-place replacements to `input` given an array of non-overlapping edits
 * sorted by ascending `start` offset.
 */
export function applyLexicalReplacements(
  input: string,
  replacements: ReadonlyArray<{ start: number; end: number; replacement: string }>
): string {
  if (replacements.length === 0) return input;
  let out = "";
  let cursor = 0;
  for (const edit of replacements) {
    out += input.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  out += input.slice(cursor);
  return out;
}
