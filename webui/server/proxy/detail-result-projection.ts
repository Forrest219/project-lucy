/** Project a successfully verified query response without converting numeric tokens. */
export function projectDetailResult(wire: string, dimensions: unknown): string | null {
  if (!Array.isArray(dimensions) || dimensions.length === 0) return wire;
  const names: string[] = [];
  for (const dimension of dimensions) {
    if (!dimension || typeof dimension !== "object" || Array.isArray(dimension)) return null;
    const item = dimension as Record<string, unknown>;
    if (typeof item.field !== "string" || !item.field.includes(".")) return null;
    if (item.granularity !== undefined) return null;
    const name = item.name === undefined ? item.field.split(".").at(-1) : item.name;
    if (typeof name !== "string" || !name || names.includes(name)) return null;
    names.push(name);
  }

  const json = JSON as typeof JSON & {
    rawJSON?: (text: string) => unknown;
    parse: (text: string, reviver?: (key: string, value: unknown, context?: { source?: string }) => unknown) => unknown;
  };
  if (typeof json.rawJSON !== "function") return null;
  const parse = (text: string) => json.parse(text, (_key: string, value: unknown, context?: { source?: string }) =>
    typeof value === "number" && context?.source ? json.rawJSON!(context.source) : value);
  const object = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

  try {
    const envelope = parse(wire);
    if (!object(envelope)) return null;
    if (object(envelope.error)) return wire;
    if (!object(envelope.result)) return null;
    const result = envelope.result;
    if (result.isError === true) return wire;
    if (!Array.isArray(result.content) || result.content.length !== 1 || !object(result.content[0])
      || typeof result.content[0].text !== "string") return null;
    const text = parse(result.content[0].text);
    const carriers = [text, ...(object(result.structuredContent) ? [result.structuredContent] : [])];
    for (const carrier of carriers) {
      if (!object(carrier) || !Array.isArray(carrier.headers) || !Array.isArray(carrier.rows)) return null;
      const headers = carrier.headers;
      if (headers.some((header) => typeof header !== "string") || new Set(headers).size !== headers.length) return null;
      const indices = names.map((name) => headers.indexOf(name));
      if (indices.some((index) => index < 0)) return null;
      if (carrier.rows.some((row) => !Array.isArray(row) || row.length !== headers.length)) return null;
      carrier.headers = names;
      carrier.rows = carrier.rows.map((row) => indices.map((index) => (row as unknown[])[index]));
      if (object(carrier.answer_verifiability) && object(carrier.answer_verifiability.rowCap)) {
        const cap = carrier.answer_verifiability.rowCap;
        if (object(cap.batchHint) && typeof cap.batchHint.field === "string"
          && !names.includes(cap.batchHint.field.split(".").at(-1)!)) {
          delete cap.batchHint;
          cap.batchHintUnavailable = "key_not_in_projection";
        }
      }
    }
    result.content[0].text = JSON.stringify(text);
    if (object(result._meta) && object(result._meta.lucy)) {
      const lucy = result._meta.lucy;
      if (object(lucy.result)) lucy.result.columnCount = names.length;
      if (object(lucy.answer_verifiability) && object(lucy.answer_verifiability.rowCap)) {
        const cap = lucy.answer_verifiability.rowCap;
        if (object(cap.batchHint) && typeof cap.batchHint.field === "string"
          && !names.includes(cap.batchHint.field.split(".").at(-1)!)) {
          delete cap.batchHint;
          cap.batchHintUnavailable = "key_not_in_projection";
        }
      }
    }
    return JSON.stringify(envelope);
  } catch {
    return null;
  }
}
