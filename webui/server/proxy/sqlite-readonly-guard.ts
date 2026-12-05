/**
 * REQ-0191 D6 — SQLite runtime readonly statement guard.
 *
 * Pure classification of one raw SQL statement: strip comments and quoted
 * literals, split on top-level semicolons, and allow only a single top-level
 * SELECT, `EXPLAIN QUERY PLAN SELECT ...`, or a `WITH [RECURSIVE] ... SELECT`
 * whose final verb is SELECT. Everything else — DML, DDL, ATTACH/DETACH,
 * VACUUM, REINDEX, transaction writes, assignment PRAGMAs and
 * `load_extension(...)` — is a `SQLITE_READONLY_VIOLATION`.
 */

export class SqliteReadonlyViolationError extends Error {
  code = "SQLITE_READONLY_VIOLATION";
  statusCode = 400;

  constructor(message = "SQLite 连接只读：该语句被只读守卫拒绝") {
    super(message);
    this.name = "SqliteReadonlyViolationError";
  }
}

/**
 * Remove `--` line comments, `/* ... *​/` block comments, and single-quoted
 * string literals; unwrap quoted identifiers (`"..."`, `` `...` ``, `[...]`)
 * while neutralizing `;`, `(`, `)` inside them so quoted function names such as
 * `"load_extension"('x')` remain inspectable and quoted CTE names stay valid.
 */
export function stripCommentsAndQuotedLiterals(sql: string): string {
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
      while (i < n && !(sql[i] === "*" && sql[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (char === "'") {
      i += 1;
      while (i < n) {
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
      out += " ";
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
    if (char === "[") {
      i += 1;
      let ident = "";
      while (i < n && sql[i] !== "]") {
        ident += sql[i];
        i += 1;
      }
      if (i < n && sql[i] === "]") i += 1;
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

const WRITE_PRAGMA_RE = /^PRAGMA\s+\w+\s*(=|\()/i;

/** Parameterized PRAGMAs that are pure reads (D6: write-shaped pragmas are denied). */
const READONLY_PAREN_PRAGMAS = new Set([
  "table_info",
  "table_xinfo",
  "table_list",
  "index_list",
  "index_info",
  "index_xinfo",
  "foreign_key_list",
  "database_list",
  "pragma_list",
  "function_list",
  "module_list",
  "collation_list",
  "compile_options"
].map((name) => name.toLowerCase()));

const LOAD_EXTENSION_RE = /\bload_extension\s*\(/i;

const FORBIDDEN_LEAD_RE =
  /^(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|ATTACH|DETACH|VACUUM|REINDEX|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|PRAGMA)\b/i;

function isSelectLike(statement: string): boolean {
  const text = statement.trim();
  if (LOAD_EXTENSION_RE.test(text)) return false;
  if (WRITE_PRAGMA_RE.test(text)) {
    const parenPragma = /^PRAGMA\s+(\w+)\s*\(/i.exec(text);
    if (parenPragma && READONLY_PAREN_PRAGMAS.has(parenPragma[1].toLowerCase())) {
      return true;
    }
    return false;
  }
  if (FORBIDDEN_LEAD_RE.test(text)) return false;
  if (/^EXPLAIN\b/i.test(text)) {
    const rest = text.replace(/^EXPLAIN\b/i, "").trim().replace(/^QUERY\s+PLAN\b/i, "").trim();
    if (/^WITH\b/i.test(rest)) return withChainEndsWithSelect(rest);
    return /^SELECT\b/i.test(rest);
  }
  if (/^WITH\b/i.test(text)) {
    return withChainEndsWithSelect(text);
  }
  return /^SELECT\b/i.test(text);
}

/** Scan the CTE list at depth 0; the first depth-0 word after it must be SELECT. */
function withChainEndsWithSelect(text: string): boolean {
  let i = text.match(/^WITH\b/i)![0].length;
  const recursive = /^\s+RECURSIVE\b/i.exec(text.slice(i));
  if (recursive) i += recursive[0].length;
  while (i < text.length) {
    const rest = text.slice(i);
    const cte = /^\s*[A-Za-z_][\w$]*\s*(?:\([^)]*\)\s*)?AS\s+(?:(?:NOT\s+)?MATERIALIZED\s+)?\(/i.exec(rest);
    if (!cte) return false;
    i += cte[0].length;
    let depth = 1;
    while (i < text.length && depth > 0) {
      if (text[i] === "(") depth += 1;
      if (text[i] === ")") depth -= 1;
      i += 1;
    }
    const separator = /^\s*,/.exec(text.slice(i));
    if (separator) {
      i += separator[0].length;
      continue;
    }
    const verb = /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(i));
    return Boolean(verb) && verb![1].toUpperCase() === "SELECT";
  }
  return false;
}

/**
 * True when the raw SQL is exactly one readonly statement under the D6 rules.
 * Multi-statement input is always a violation.
 */
export function isSqliteReadOnlySql(rawSql: string): boolean {
  const stripped = stripCommentsAndQuotedLiterals(rawSql);
  const statements = splitTopLevelSemicolons(stripped);
  if (statements.length !== 1) return false;
  return isSelectLike(statements[0]);
}

export function assertSqliteReadOnlySql(rawSql: string): void {
  if (!isSqliteReadOnlySql(rawSql)) {
    throw new SqliteReadonlyViolationError();
  }
}
