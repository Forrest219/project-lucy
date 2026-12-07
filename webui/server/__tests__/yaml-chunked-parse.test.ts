/**
 * REQ-0213 B2 / D171-06 — chunked parse of large block-style manifests must equal
 * `yaml.parse` exactly, or decline (null) so the caller falls back to the full parse.
 */
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { CHUNKED_PARSE_MIN_BYTES, parseYamlChunked } from "../yaml-chunked-parse.mjs";

function manifest(tableCount: number, extra: (i: number) => string = () => ""): string {
  const out = ["# generated manifest", "version: 2", "tables:"];
  for (let i = 0; i < tableCount; i += 1) {
    out.push(`  t_${String(i).padStart(5, "0")}:`);
    out.push(`    table: s.t_${i}`);
    if (i % 7 === 0) out.push("    # a comment between keys", "");
    out.push("    description: |", "      line one", "", "        indented: not a key", "      line three");
    out.push(`    label: "quoted: value #${i}"`);
    out.push("    partition_keys: [dt, region]");
    out.push("    columns:");
    for (let c = 0; c < 4; c += 1) out.push(`      - name: c${c}`, "        type: number", "        nullable: true");
    out.push(extra(i));
  }
  out.push("grain:", "  - day", "trailing: 1", "");
  return out.join("\n");
}

function largeManifest(extra?: (i: number) => string): string {
  let n = 2000;
  let text = manifest(n, extra);
  while (text.length < CHUNKED_PARSE_MIN_BYTES) {
    n *= 2;
    text = manifest(n, extra);
  }
  return text;
}

describe("parseYamlChunked", () => {
  it("equals yaml.parse on a large block-style manifest", () => {
    const text = largeManifest();
    const chunked = parseYamlChunked(text);
    expect(chunked).not.toBeNull();
    expect(JSON.stringify(chunked!.value)).toBe(JSON.stringify(parse(text)));
  });

  it("declines small documents", () => {
    expect(parseYamlChunked(manifest(3))).toBeNull();
  });

  it.each([
    ["anchor/alias", (i: number) => (i === 5 ? "    ref: &a 1\n    use: *a" : "")],
    ["tag", (i: number) => (i === 5 ? "    when: !!str 2026" : "")],
    ["tab", (i: number) => (i === 5 ? "    note: \"a\tb\"" : "")],
    ["document marker", (i: number) => (i === 5 ? "---" : "")],
    ["lower-indented plain continuation", (i: number) => (i === 5 ? "    note: hello\n  world" : "")],
    ["quote spanning an entry boundary", (i: number) => (i === 5 ? "    note: \"open\n  t_bad: 1\"" : "")],
    ["duplicate table key", (i: number) => (i === 5 ? "  t_00001:\n    table: dup" : "")]
  ])("declines when the text has a %s", (_label, extra) => {
    expect(parseYamlChunked(largeManifest(extra))).toBeNull();
  });

  it("declines a duplicate top-level key and a root sequence", () => {
    expect(parseYamlChunked(`${largeManifest()}\nversion: 3\n`)).toBeNull();
    expect(parseYamlChunked(`- a\n${largeManifest()}`)).toBeNull();
  });
});
