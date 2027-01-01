/**
 * REQ-0377 — pure literal / identifier / date helpers shared by the planner and
 * the restricted dual-dialect SQL AST verifier.
 *
 * Nothing here touches a database or performs I/O.
 */

export const MAX_SAFE_INTEGER_BIGINT = 9007199254740991n;
export const MIN_SAFE_INTEGER_BIGINT = -9007199254740991n;

/** Restricted identifier pattern for both semantic short names and physical identifiers. */
export const RESTRICTED_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const RESTRICTED_IDENTIFIER_PATTERN = "^[A-Za-z_][A-Za-z0-9_]{0,63}$";

export function isRestrictedIdentifier(value: string): boolean {
  return RESTRICTED_IDENTIFIER_RE.test(value);
}

/** Reject ASCII control characters (including newline/tab) anywhere in a literal or SQL. */
export function containsControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function containsBackslash(value: string): boolean {
  return value.includes("\\");
}

/**
 * Render a single-quoted SQL string literal. Embedded single quotes are
 * doubled (`''`). Callers MUST have already rejected backslashes.
 */
export function renderSqlStringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** Canonical SQL integer literal text, or null for non-safe/non-integer values. */
export function renderSqlIntegerLiteral(value: number): string | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0)) return null;
  return String(value);
}

/** True when `value` is a real calendar `YYYY-MM-DD` date (year 0001–9999). */
export function isValidCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || year > 9999) return false;
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** UTC epoch day number for a validated `YYYY-MM-DD` date. */
export function calendarDateToEpochDay(value: string): number | null {
  if (!isValidCalendarDate(value)) return null;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return Math.floor(date.getTime() / 86_400_000);
}

/** Difference in calendar days `end - start`, or null when either date is invalid. */
export function calendarDateSpanDays(start: string, end: string): number | null {
  const startDay = calendarDateToEpochDay(start);
  const endDay = calendarDateToEpochDay(end);
  if (startDay === null || endDay === null) return null;
  return endDay - startDay;
}
