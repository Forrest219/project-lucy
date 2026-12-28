// Only called after syntactic JSON validation. Match complete strings so braces
// and escaped quotes in YAML, Markdown or descriptions never act as delimiters.
export function repeatedFields(raw: string): boolean {
  const objects: Set<string>[] = [];
  for (const match of raw.matchAll(/"(?:\\.|[^"\\])*"(?:\s*:)?|[{}]/g)) {
    const token = match[0];
    if (token === "{") objects.push(new Set());
    else if (token === "}") objects.pop();
    else if (token.endsWith(":")) {
      const name = JSON.parse(token.slice(0, -1));
      const keys = objects.at(-1);
      if (!keys || keys.has(name)) return true;
      keys.add(name);
    }
  }
  return false;
}
