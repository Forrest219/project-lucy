/** Parse only RFC 8259 JSON. Native JSON.parse loses duplicate keys and decimal
 * lexemes. Tokens here are bounded by the caller's byte cap and an explicit
 * nesting limit. The engine still decodes all quoted JSON strings. */
export class DecimalToken {
  constructor(readonly literal: string) {}
}

export function strictJson(text: string, preserveDecimals = false): unknown {
  let offset = 0;
  const token = /[ \t\r\n]*(?:"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?|true|false|null|[[\]{}:,])/y;
  function fail(): never { throw new Error("invalid_json"); }
  function next(): string {
    token.lastIndex = offset;
    const found = token.exec(text);
    if (!found) fail();
    offset = token.lastIndex;
    return found[0].trimStart();
  }
  function read(t: string, depth: number): unknown {
    if (depth > 32) fail();
    if (t === "{") {
      const value: Record<string, unknown> = Object.create(null);
      let k = next();
      if (k === "}") return value;
      while (true) {
        if (k[0] !== '"') fail();
        const key = JSON.parse(k) as string;
        if (Object.hasOwn(value,key) || next() !== ":") fail();
        value[key] = read(next(), depth + 1);
        const end = next();
        if (end === "}") return value;
        if (end !== ",") fail();
        k = next();
      }
    }
    if (t === "[") {
      const value: unknown[] = [];
      let k = next();
      if (k === "]") return value;
      while (true) {
        value.push(read(k, depth + 1));
        const end = next();
        if (end === "]") return value;
        if (end !== ",") fail();
        k = next();
      }
    }
    if (t[0] === '"') return JSON.parse(t);
    if (t === "null") return null;
    if (t === "true" || t === "false") return t === "true";
    if (!/^-?\d/.test(t)) fail();
    const n = Number(t);
    if (preserveDecimals && (!Number.isSafeInteger(n) || /[.Ee]/.test(t))) return new DecimalToken(t);
    if (!Number.isFinite(n)) fail();
    return n;
  }
  const out = read(next(), 1);
  if (/[^ \n\r\t]/.test(text.slice(offset))) fail();
  return out;
}

export function getPointer(doc: unknown, pointer: string): unknown {
  let current = doc;
  for (const key of pointer.slice(1).split("/")) {
    if (!current || typeof current !== "object" || current instanceof DecimalToken ||
        Array.isArray(current) && !/^(0|[1-9]\d*)$/.test(key) || !Object.hasOwn(current,key)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
