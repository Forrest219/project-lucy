import { tokenizeHiveSql, type HiveToken } from "../hive/ast-check.js";

/** Quote generated MySQL/Doris SQL. This does not authorize or validate a query;
 * callers must check the final AST, physical sources and enforced policies.
 * Aliases must come from the trusted compiler result, never directly from input. */
export function quoteDorisCompiledIdentifiers(sql: string, outputAliases: readonly string[]): string | null {
  const parsed = tokenizeHiveSql(sql);
  if (!parsed.ok || !parsed.tokens.length) return null;
  const tokens = parsed.tokens;
  let end = 0;
  for (const token of tokens) {
    // Comments (including MySQL executable comments) and multiple statements
    // are not needed in generated SQL and are rejected instead of rewritten.
    if (/[^\s]/u.test(sql.slice(end, token.start)) || token.text === ";") return null;
    end = token.end;
  }
  if (/[^\s]/u.test(sql.slice(end))) return null;
  const aliases = new Set(outputAliases.filter((name) => /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(name)).map((name) => name.toLowerCase()));
  if (aliases.size !== outputAliases.length) return null;
  const nameToken = (token: HiveToken | undefined): token is HiveToken => Boolean(token
    && (token.kind === "identifier" || token.kind === "keyword")
    && /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(token.text));
  const stack: boolean[] = [];
  const replacements: HiveToken[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    const previous = tokens[i - 1];
    if (token.text === "(") {
      stack.push(previous?.value.toLowerCase() === "cast" || previous?.value.toLowerCase() === "try_cast");
      continue;
    }
    if (token.text === ")") {
      if (!stack.length) return null;
      stack.pop();
      continue;
    }
    if (!nameToken(token)) continue;
    const qualified = previous?.text === ".";
    const outputAlias = previous?.kind === "keyword" && previous.value.toLowerCase() === "as" && aliases.has(token.value.toLowerCase())
      && stack.at(-1) !== true;
    if (qualified || outputAlias) replacements.push(token);
  }
  if (stack.length) return null;
  let result = sql;
  for (const token of replacements.reverse()) result = result.slice(0, token.start) + "`" + token.text + "`" + result.slice(token.end);
  return result;
}
