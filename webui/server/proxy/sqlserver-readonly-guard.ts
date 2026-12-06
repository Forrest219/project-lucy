/**
 * REQ-0191 D4 (lucy-20261206 SQL Server full loop) — T-SQL runtime readonly
 * statement guard.
 *
 * Pure classification of one raw SQL batch: strip T-SQL comments (`--`,
 * nested `/* ... *​/`), string literals (`'...'`, `N'...'` with `''` escapes)
 * and quoted identifiers (`"..."` with `""` escapes, `[...]` with `]]`
 * escapes). Bracketed/quoted identifiers are unwrapped when directly followed
 * by `(` (function/procedure call position) so `[load_extension]('x')` stays
 * inspectable, and replaced with the safe placeholder `__IDENT__` otherwise so
 * legal business column names such as `[enable]`/`[save]`/`[send]`/`[begin]`
 * are never mistaken for forbidden verbs.
 *
 * Allowed: a single top-level SELECT, a `WITH ... SELECT` whose final top-level
 * verb is SELECT, and set combinations (`UNION [ALL]` / `INTERSECT` /
 * `EXCEPT`). Everything else — batch separators (`GO`), multi-statement
 * batches with or without semicolons, DML/DDL, `SELECT ... INTO`, `EXEC` /
 * `SP_EXECUTESQL` / `XP_CMDSHELL`, `OPENROWSET`-family, `USE`/`SET`/`DBCC`/
 * `DECLARE`/transaction and control-flow verbs — is a
 * `SQLSERVER_READONLY_VIOLATION`.
 */

export class SqlServerReadonlyViolationError extends Error {
  code = "SQLSERVER_READONLY_VIOLATION";
  statusCode = 400;

  constructor(message = "SQL Server 连接只读：该语句被只读守卫拒绝") {
    super(message);
    this.name = "SqlServerReadonlyViolationError";
  }
}

/** Placeholder substituted for quoted identifiers outside call position. */
export const SQLSERVER_IDENT_PLACEHOLDER = "__IDENT__";

/**
 * Remove `--` line comments, nested `/* ... *​/` block comments, and
 * `'...'` / `N'...'` string literals; unwrap quoted identifiers (`"..."`,
 * `[...]`) neutralizing `;`, `(`, `)` inside them so quoted function names
 * such as `"exec"`('x') / `[xp_cmdshell]`('x') remain inspectable while other
 * quoted identifiers become `__IDENT__`.
 */
export function stripSqlServerCommentsAndLiterals(sql: string): string {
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
        if (sql[i] === "/" && sql[i + 1] === "*") {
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
    if ((char === "N" || char === "n") && next === "'") {
      i += 2;
      out += " ";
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
    if (char === '"') {
      i += 1;
      let ident = "";
      while (i < n) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            ident += '"';
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        ident += sql[i];
        i += 1;
      }
      out += identPlaceholder(sql, i, ident);
      continue;
    }
    if (char === "[") {
      i += 1;
      let ident = "";
      while (i < n) {
        if (sql[i] === "]") {
          if (sql[i + 1] === "]") {
            ident += "]";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        ident += sql[i];
        i += 1;
      }
      out += identPlaceholder(sql, i, ident);
      continue;
    }
    out += char;
    i += 1;
  }
  return out;
}

/**
 * Non-call-position quoted identifier: emit the `__IDENT__` placeholder and
 * re-emit any `;` found inside the raw identifier content so smuggled
 * statement breaks (e.g. `[a]]; DROP TABLE dbo.orders; --]`) still surface as
 * top-level semicolons and trip the multi-statement rule instead of silently
 * disappearing inside the placeholder.
 */
function identPlaceholder(sql: string, after: number, ident: string): string {
  let j = after;
  while (j < sql.length && /\s/.test(sql[j])) j += 1;
  if (sql[j] === "(") return ` ${ident.replace(/[;()]/g, "_")} `;
  return ` ${SQLSERVER_IDENT_PLACEHOLDER} ${ident.replace(/[^;]/g, " ")} `;
}

/** Split on semicolons at parenthesis depth 0; drop empty parts. */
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

const GO_BATCH_RE = /^\s*GO(?:\s+\d+)?\s*$/i;

const FORBIDDEN_LEAD_RE = new RegExp(
  "^(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|EXEC|EXECUTE|SP_EXECUTESQL|XP_CMDSHELL|OPENROWSET|OPENDATASOURCE|OPENQUERY|OPENXML|BULK|BACKUP|RESTORE|GRANT|REVOKE|DENY|COMMIT|ROLLBACK|WAITFOR|DECLARE|DBCC|SHUTDOWN|RECONFIGURE|KILL|CHECKPOINT|WRITETEXT|UPDATETEXT|READTEXT|SAVE|USE|SET|RECEIVE|SEND|ENABLE|DISABLE|BEGIN)\\b",
  "i"
);

/**
 * Unconditionally forbidden verbs may also appear mid-statement (rowset
 * functions in FROM, EXEC inside expressions). Every word here is a T-SQL
 * reserved or system keyword that cannot occur as a bare identifier inside a
 * readonly SELECT, and quoted occurrences were already reduced to
 * `__IDENT__` (or kept only in call position, where they must still be
 * rejected). Statement-position-only verbs (SAVE/USE/SET/RECEIVE/SEND/
 * ENABLE/DISABLE) are deliberately excluded — bare table/column references
 * named like them would be bracketed in legal SQL, but the spec narrows
 * these to control-flow positions.
 */
const FORBIDDEN_ANYWHERE_RE =
  /\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|EXEC|EXECUTE|SP_EXECUTESQL|XP_CMDSHELL|OPENROWSET|OPENDATASOURCE|OPENQUERY|OPENXML|BULK|BACKUP|RESTORE|GRANT|REVOKE|DENY|COMMIT|ROLLBACK|WAITFOR|DECLARE|DBCC|SHUTDOWN|RECONFIGURE|KILL|CHECKPOINT|WRITETEXT|UPDATETEXT|READTEXT|BEGIN)\b/i;

/** `SELECT ... INTO` (incl. #temp/##temp) writes to a new table. */
const SELECT_INTO_RE = /^SELECT\b[\s\S]*?\bINTO\b/i;

/**
 * True when every top-level SELECT occurrence is either the first statement
 * verb or immediately preceded by UNION [ALL] / INTERSECT / EXCEPT.
 */
function noIllicitSecondTopLevelSelect(statement: string): boolean {
  let depth = 0;
  let i = 0;
  const n = statement.length;
  while (i < n) {
    if (statement[i] === "(") {
      depth += 1;
      i += 1;
      continue;
    }
    if (statement[i] === ")") {
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }
    if (depth === 0 && isSelectKeywordAt(statement, i)) {
      const head = statement.slice(0, i);
      if (head.trim().length === 0) {
        i += 6;
        continue;
      }
      const preceding = /(\bUNION\s+ALL\b|\bUNION\b|\bINTERSECT\b|\bEXCEPT\b)\s*$/i.exec(
        statement.slice(Math.max(0, i - 30), i)
      );
      if (preceding) {
        i += 6;
        continue;
      }
      return false;
    }
    i += 1;
  }
  return true;
}

/**
 * `SELECT` keyword match with real word boundaries against the surrounding
 * text — a sliced six-character comparison would treat any continuation
 * (`selection`, `selects`) as a keyword because the slice edge always reads
 * as a boundary.
 */
function isSelectKeywordAt(text: string, index: number): boolean {
  if (text.slice(index, index + 6).toUpperCase() !== "SELECT") return false;
  if (index > 0 && isWordChar(text[index - 1])) return false;
  return !isWordChar(text[index + 6]);
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9_$#]/.test(char);
}

/** Scan the CTE list at depth 0; the first depth-0 word after it must be SELECT. */
function withChainEndsWithSelect(text: string): boolean {
  const match = /^WITH\b/i.exec(text);
  if (!match) return false;
  let i = match[0].length;
  const recursive = /^\s+RECURSIVE\b/i.exec(text.slice(i));
  if (recursive) i += recursive[0].length;
  while (i < text.length) {
    const rest = text.slice(i);
    const cte = /^\s*([A-Za-z_][\w$#]*|__IDENT__)\s*(?:\([^)]*\)\s*)?AS\s+(?:(?:NOT\s+)?MATERIALIZED\s+)?\(/i.exec(rest);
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

/** True when the single statement is a readonly T-SQL SELECT batch. */
export function isSqlServerReadOnlySqlStatement(statement: string): boolean {
  const text = statement.trim();
  if (text.length === 0) return false;
  if (FORBIDDEN_LEAD_RE.test(text)) return false;
  if (FORBIDDEN_ANYWHERE_RE.test(text)) return false;
  // Any surviving bare BEGIN token is T-SQL control flow (BEGIN ... END
  // block). CASE WHEN ... BEGIN/END does not exist in T-SQL — CASE uses bare
  // expressions — and quotes/comments are already stripped, so a surviving
  // BEGIN is never part of a readonly SELECT. `CASE WHEN ... BEGIN/END`
  // acceptance in SC-09 refers to the identifier `[begin]` column name,
  // which becomes `__IDENT__` during stripping.
  if (/\bBEGIN\b/i.test(text)) return false;
  if (SELECT_INTO_RE.test(text)) return false;
  if (/^WITH\b/i.test(text)) return withChainEndsWithSelect(text);
  if (!/^SELECT\b/i.test(text)) return false;
  return noIllicitSecondTopLevelSelect(text);
}

/**
 * True when the raw SQL batch is exactly one readonly T-SQL statement under
 * the D4 rules. GO batches, semicolon-multiplied statements and un-semicoloned
 * extra top-level SELECTs are all violations.
 */
export function isSqlServerReadOnlySql(rawSql: string): boolean {
  const stripped = stripSqlServerCommentsAndLiterals(rawSql);
  if (GO_BATCH_RE.test(stripped)) return false;
  for (const line of stripped.split(/\r?\n/)) {
    if (GO_BATCH_RE.test(line)) return false;
  }
  const statements = splitTopLevelSemicolons(stripped);
  if (statements.length !== 1) return false;
  return isSqlServerReadOnlySqlStatement(statements[0]);
}

export function assertSqlServerReadOnlySql(rawSql: string): void {
  if (!isSqlServerReadOnlySql(rawSql)) {
    throw new SqlServerReadonlyViolationError();
  }
}
