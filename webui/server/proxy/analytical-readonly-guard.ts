/**
 * REQ lucy-20261126-ktx-analytical-connectors-rollout D3 — runtime readonly
 * statement guard for the analytical connectors (ClickHouse / DuckDB).
 *
 * Pure classification of one raw SQL statement per driver: strip comments and
 * quoted literals (string literals become the `__STR__` placeholder, quoted
 * identifiers are unwrapped), split on top-level semicolons, and allow only a
 * single top-level SELECT, a `WITH ... SELECT` chain (including ClickHouse
 * scalar CTEs `WITH expr AS alias SELECT ...`), or a readonly
 * `EXPLAIN [PLAN|SYNTAX|AST|PIPELINE|ESTIMATE] SELECT`.
 *
 * Driver-aware lexing (matches engine semantics so nothing executable hides
 * from the guard):
 * - ClickHouse: `\'` backslash escapes inside single-quoted strings,
 *   `$tag$...$tag$` dollar quotes, non-nested block comments.
 * - DuckDB: `E'...'` escape-string literals (backslash escapes) while plain
 *   `'...'` strings only escape `''` (a plain `\'` does NOT escape — this is
 *   what closes the `SELECT '\'; INSERT ...` over-consumption bypass),
 *   `$$...$$` / `$tag$...$tag$` dollar quotes, nested block comments.
 *
 * Beyond the statement shape, DuckDB rejects Replacement Scan (`FROM`/`JOIN
 * __STR__`, table-first `FROM`) and local-file/remote/metadata table
 * functions (`DUCKDB_READONLY_VIOLATION`); ClickHouse rejects `INTO
 * OUTFILE`, `SETTINGS` overrides and dangerous table functions
 * (`CLICKHOUSE_READONLY_VIOLATION`).
 */

export type AnalyticalDriver = "clickhouse" | "duckdb";

export class DuckdbReadonlyViolationError extends Error {
  code = "DUCKDB_READONLY_VIOLATION";
  statusCode = 400;

  constructor(message = "DuckDB 连接只读：该语句被只读守卫拒绝") {
    super(message);
    this.name = "DuckdbReadonlyViolationError";
  }
}

export class ClickhouseReadonlyViolationError extends Error {
  code = "CLICKHOUSE_READONLY_VIOLATION";
  statusCode = 400;

  constructor(message = "ClickHouse 连接只读：该语句被只读守卫拒绝") {
    super(message);
    this.name = "ClickhouseReadonlyViolationError";
  }
}

const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[A-Za-z0-9_$]/.test(char);

/**
 * Strip comments and quoted literals for one driver. String and dollar-quoted
 * literals collapse to the `__STR__` placeholder (never a bare space, so a
 * DuckDB Replacement Scan position stays visible); quoted identifiers are
 * unwrapped with `;`, `(` and `)` neutralized so `"read_text"('x')` remains
 * inspectable.
 */
export function stripAnalyticalLiterals(sql: string, driver: AnalyticalDriver): string {
  const nestedComments = driver === "duckdb";
  let out = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const char = sql[i];
    const next = sql[i + 1];
    if (char === "-" && next === "-") {
      while (i < n && sql[i] !== "\n") i += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        if (nestedComments && sql[i] === "/" && sql[i + 1] === "*") {
          depth += 1;
          i += 2;
          continue;
        }
        if (sql[i] === "*" && sql[i + 1] === "/") {
          depth -= 1;
          i += 2;
          continue;
        }
        i += 1;
      }
      out += " ";
      continue;
    }
    if (char === "$") {
      const tag = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (tag) {
        const closing = tag[0];
        const start = i + closing.length;
        const end = sql.indexOf(closing, start);
        const body = end < 0 ? sql.slice(start) : sql.slice(start, end);
        i = end < 0 ? n : end + closing.length;
        // SC-09: a dollar-quoted literal whose body carries a `;` is a
        // statement-smuggling attempt — fail closed by emitting the
        // separator so the statement splitter sees multiple statements.
        out += body.includes(";") ? " __STR__;__STR__ " : " __STR__ ";
        continue;
      }
      out += char;
      i += 1;
      continue;
    }
    if (char === "'") {
      // ClickHouse always honors `\'` escapes inside single-quoted strings;
      // DuckDB only in E'...' literals, where the `E` must itself not be part
      // of a longer identifier.
      const prev = out.length > 0 ? out[out.length - 1] : "";
      const escapeMode =
        driver === "clickhouse" ||
        (prev === "e" || prev === "E") &&
          !isWordChar(out.length >= 2 ? out[out.length - 2] : undefined);
      i += 1;
      while (i < n) {
        if (escapeMode && sql[i] === "\\") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      out += " __STR__ ";
      continue;
    }
    if (char === '"' || char === "`") {
      const quote = char;
      i += 1;
      let ident = "";
      while (i < n) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            ident += quote;
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        ident += sql[i];
        i += 1;
      }
      out += ` ${ident.replace(/[;()]/g, "_")} `;
      continue;
    }
    out += char;
    i += 1;
  }
  return out;
}

/** Split on semicolons at parenthesis depth 0; drop empty trailing parts. */
export function splitTopLevelSemicolons(sql: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of sql) {
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === ";" && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

const DUCKDB_FORBIDDEN_LEAD_RE =
  /^(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|ATTACH|DETACH|COPY|EXPORT|IMPORT|INSTALL|LOAD|PRAGMA|SET|CALL|PIVOT|UNPIVOT|SUMMARIZE|VACUUM|CHECKPOINT)\b/i;

const CLICKHOUSE_FORBIDDEN_LEAD_RE =
  /^(INSERT|ALTER|DROP|CREATE|TRUNCATE|RENAME|OPTIMIZE|SYSTEM|KILL|GRANT|REVOKE|SET|EXCHANGE|BACKUP|RESTORE|ATTACH|DETACH|MOVE|FETCH|WATCH)\b/i;

const EXPLAIN_READONLY_MODIFIER_RE = /^(PLAN|SYNTAX|AST|PIPELINE|ESTIMATE)\b/i;

const DUCKDB_FUNCTION_RE = new RegExp(
  "\\b(read_csv|read_csv_auto|read_parquet|read_json|read_json_auto|read_ndjson|read_text|read_blob|" +
    "read_xlsx|sniff_csv|st_read|glob|csv_scan|json_scan|ndjson_scan|parquet_scan|parquet_metadata|" +
    "parquet_schema|parquet_file_metadata|sqlite_scan|sqlite_attach|postgres_scan|postgres_attach|" +
    "mysql_scan|mysql_attach|iceberg_scan|delta_scan|httpfs|duckdb_secrets|getenv|query_table)\\s*\\(",
  "i"
);

const CLICKHOUSE_FUNCTION_RE = new RegExp(
  "\\b(file|fileCluster|url|urlCluster|remote|remoteSecure|cluster|clusterAllReplicas|s3|s3Cluster|" +
    "hdfs|hdfsCluster|azureBlobStorage|gcs|oss|cosn|deltaLake|iceberg|hudi|mysql|postgresql|mongodb|" +
    "redis|sqlite|jdbc|odbc|executable|executablePool|dictionary|input)\\s*\\(",
  "i"
);

const REPLACEMENT_SCAN_RE = /\b(FROM|JOIN)\s+__STR__/i;
const TABLE_FIRST_FROM_RE = /^FROM\b/i;
const INTO_OUTFILE_RE = /\bINTO\s+OUTFILE\b/i;
const SETTINGS_CLAUSE_RE = /\bSETTINGS\b/i;

/** Index of an `AS` keyword at parenthesis depth 0, or -1. */
function findTopLevelAs(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i += 1) {
    const char = text[i];
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth = Math.max(0, depth - 1);
    } else if (
      depth === 0 &&
      text.slice(i, i + 2).toLowerCase() === "as" &&
      !isWordChar(text[i - 1]) &&
      !isWordChar(text[i + 2])
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Scan the CTE list at depth 0; the first depth-0 word after it must be
 * SELECT. Each comma-separated item is either a standard CTE
 * `name [(cols)] AS [MATERIALIZED] (body)` or a ClickHouse scalar CTE
 * `expr AS alias`.
 */
function withChainEndsWithSelect(text: string): boolean {
  let i = text.match(/^WITH\b/i)![0].length;
  const recursive = /^\s+RECURSIVE\b/i.exec(text.slice(i));
  if (recursive) i += recursive[0].length;
  while (i < text.length) {
    const rest = text.slice(i);
    const parenCte = /^\s*[A-Za-z_][\w$]*\s*(?:\([^()]*\)\s*)?AS\s+(?:(?:NOT\s+)?MATERIALIZED\s+)?\(/i.exec(rest);
    if (parenCte) {
      i += parenCte[0].length;
      let depth = 1;
      while (i < text.length && depth > 0) {
        if (text[i] === "(") depth += 1;
        else if (text[i] === ")") depth -= 1;
        i += 1;
      }
    } else {
      const asIdx = findTopLevelAs(text, i);
      if (asIdx < 0) return false;
      i = asIdx + 2;
      const alias = /^\s*[A-Za-z_][\w$]*/.exec(text.slice(i));
      if (!alias) return false;
      i += alias[0].length;
    }
    const separator = /^\s*,/.exec(text.slice(i));
    if (separator) {
      i += separator[0].length;
      continue;
    }
    const verb = /^\s*([A-Za-z_][\w$]*)/.exec(text.slice(i));
    return Boolean(verb) && verb![1].toUpperCase() === "SELECT";
  }
  return false;
}

function isAllowedStatementShape(statement: string, driver: AnalyticalDriver): boolean {
  const text = statement.trim();
  if (driver === "duckdb" && TABLE_FIRST_FROM_RE.test(text)) return false;
  if (/^EXPLAIN\b/i.test(text)) {
    const rest = text.replace(/^EXPLAIN\b/i, "").trim();
    const modifier = EXPLAIN_READONLY_MODIFIER_RE.exec(rest);
    const body = modifier ? rest.slice(modifier[0].length).trim() : rest;
    if (/^WITH\b/i.test(body)) return withChainEndsWithSelect(body);
    return /^SELECT\b/i.test(body);
  }
  if (driver === "duckdb" ? DUCKDB_FORBIDDEN_LEAD_RE.test(text) : CLICKHOUSE_FORBIDDEN_LEAD_RE.test(text)) {
    return false;
  }
  if (/^WITH\b/i.test(text)) return withChainEndsWithSelect(text);
  return /^SELECT\b/i.test(text);
}

function hasDuckdbViolation(text: string): boolean {
  if (REPLACEMENT_SCAN_RE.test(text)) return true;
  return DUCKDB_FUNCTION_RE.test(text);
}

function hasClickhouseViolation(text: string): boolean {
  if (INTO_OUTFILE_RE.test(text)) return true;
  if (SETTINGS_CLAUSE_RE.test(text)) return true;
  return CLICKHOUSE_FUNCTION_RE.test(text);
}

/**
 * True when the raw SQL is exactly one readonly statement for the driver
 * under the D3 rules. Multi-statement input is always a violation.
 */
export function isAnalyticalReadOnlySql(driver: AnalyticalDriver, rawSql: string): boolean {
  const stripped = stripAnalyticalLiterals(rawSql, driver);
  const statements = splitTopLevelSemicolons(stripped);
  if (statements.length !== 1) return false;
  const text = statements[0];
  if (!isAllowedStatementShape(text, driver)) return false;
  return driver === "duckdb" ? !hasDuckdbViolation(text) : !hasClickhouseViolation(text);
}

export function assertAnalyticalReadOnlySql(driver: AnalyticalDriver, rawSql: string): void {
  if (isAnalyticalReadOnlySql(driver, rawSql)) return;
  throw driver === "duckdb"
    ? new DuckdbReadonlyViolationError()
    : new ClickhouseReadonlyViolationError();
}
