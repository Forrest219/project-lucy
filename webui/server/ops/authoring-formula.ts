// Structural equality for a deliberately small subset of metric expressions.
// Unknown syntax never falls back to substring matching or SQL execution.
export interface FormulaScope {
  table?: string;
  schema?: string;
  connectionId?: string;
  columns: readonly { name: string }[];
}

export function metricFormula(text: string, scope: FormulaScope): string | undefined {
  const lex = /\s*(\d+(?:\.\d+)?|[a-z_]\w*|[.,()+*/-])/iy;
  const tokens: string[] = [];
  const sql = text.trim().toLowerCase();
  while (lex.lastIndex < sql.length) {
    const token = lex.exec(sql);
    if (!token || tokens.length >= 512) return;
    tokens.push(token[1]);
  }
  let i = 0;
  const take = (want: string) => {
    if (tokens[i] !== want) throw new SyntaxError();
    i++;
  };
  function term(): string {
    const token = tokens[i++];
    if (token === "(") {
      const value = expr(0);
      take(")");
      return value;
    }
    if (/^\d/.test(token)) return token;
    if (!token || !/^[a-z_]/.test(token)) throw new SyntaxError();
    if (tokens[i] === "(") {
      take("(");
      const value = expr(0);
      if (token === "cast") {
        take("as");
        const type = tokens[i++];
        // Preserve explicit decimal conversion in the tree. It cannot be dropped.
        if (type === "decimal") {
          take(")");
          return "decimal(" + value + ")";
        }
        if (!/^\d+$/.test(value) ||
          !["int","integer","bigint"].includes(type) || Number(value) > 2147483647) throw new SyntaxError();
        take(")");
        return value;
      }
      if (token === "nullif") {
        take(",");
        take("0");
        take(")");
        return "nullif(" + value + ",0)";
      }
      if (!["sum","avg","count"].includes(token)) throw new SyntaxError();
      take(")");
      return token + "(" + value + ")";
    }
    const refs = [token];
    while (tokens[i] === ".") {
      i++;
      const part = tokens[i++];
      if (!part || !/^[a-z_]/.test(part)) throw new SyntaxError();
      refs.push(part);
    }
    const column = refs.pop()!;
    if (scope.columns.length && !scope.columns.some(col => col.name.toLowerCase() === column)) throw new SyntaxError();
    if (refs.length) {
      const local = [scope.connectionId,scope.schema,scope.table].slice(-refs.length).join(".").toLowerCase();
      if (!scope.table || refs.length > 3 || local !== refs.join(".")) throw new SyntaxError();
    }
    return column;
  }
  function expr(min: number): string {
    let left = term();
    while (i < tokens.length) {
      const op = tokens[i];
      const p = op === "+" || op === "-" ? 1 : op === "*" || op === "/" ? 2 : 0;
      if (p <= min) break;
      i++;
      left = "(" + left + op + expr(p) + ")";
    }
    return left;
  }
  try {
    const key = expr(0);
    return i === tokens.length ? key : undefined;
  } catch {
    return undefined;
  }
}
