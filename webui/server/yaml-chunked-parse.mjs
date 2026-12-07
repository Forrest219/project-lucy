import { parse } from "yaml";

/**
 * REQ-0213 B2 / D171-06 — a full `parse()` of a 5 MB / 8k-table Schema Manifest
 * peaks at ~400 MiB heap (31 MiB retained), past the control plane's heap cap,
 * which the YAML Worker inherits. Large block-style documents are therefore
 * parsed one top-level entry (and one `tables` entry) at a time.
 *
 * Returns `null` whenever the text is not provably chunkable or any chunk does
 * not yield exactly one new key; callers then fall back to the full parse, so
 * results and errors stay identical to `parse(text)`.
 */
export const CHUNKED_PARSE_MIN_BYTES = 1024 * 1024;

// Document markers, directives, anchors/aliases/tags and tabs: never chunk.
const UNSAFE = /^(?:---|\.\.\.|%)|(?:^|[\s[{,])[&*!]\S|\t|\r/m;

function indentOf(line) {
  let i = 0;
  while (i < line.length && line.charCodeAt(i) === 32) i += 1;
  return i;
}

function isSkippable(line, indent) {
  return indent === line.length || line[indent] === "#";
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype;
}

/** Parses `lines[start..end)` and returns its single key/value, or null. */
function parseSingleEntry(lines, start, end) {
  const value = parse(lines.slice(start, end).join("\n"));
  if (!isPlainObject(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] === "__proto__") return null;
  return [keys[0], value[keys[0]]];
}

/** Entry start lines of a block mapping nested under `lines[headerAt]`, or null. */
function nestedEntryStarts(lines, from, to) {
  let entryIndent = -1;
  const starts = [];
  for (let i = from; i < to; i += 1) {
    const indent = indentOf(lines[i]);
    if (isSkippable(lines[i], indent)) continue;
    if (entryIndent < 0) entryIndent = indent;
    if (indent < entryIndent) return null;
    if (indent === entryIndent) {
      if (lines[i][indent] === "-") return null;
      starts.push(i);
    }
  }
  return starts.length > 0 ? starts : null;
}

function parseTablesSegment(lines, start, end) {
  const starts = nestedEntryStarts(lines, start + 1, end);
  if (!starts) return null;
  const tables = {};
  for (let k = 0; k < starts.length; k += 1) {
    const entry = parseSingleEntry(lines, starts[k], k + 1 < starts.length ? starts[k + 1] : end);
    if (!entry || Object.hasOwn(tables, entry[0])) return null;
    tables[entry[0]] = entry[1];
  }
  return tables;
}

export function parseYamlChunked(text) {
  if (typeof text !== "string" || text.length < CHUNKED_PARSE_MIN_BYTES || UNSAFE.test(text)) return null;
  try {
    const lines = text.split("\n");
    const topStarts = [];
    for (let i = 0; i < lines.length; i += 1) {
      const indent = indentOf(lines[i]);
      if (isSkippable(lines[i], indent)) continue;
      if (indent > 0) {
        if (topStarts.length === 0) return null;
        continue;
      }
      if (lines[i][0] === "-") return null;
      topStarts.push(i);
    }
    if (topStarts.length === 0) return null;
    const doc = {};
    for (let k = 0; k < topStarts.length; k += 1) {
      const start = topStarts[k];
      const end = k + 1 < topStarts.length ? topStarts[k + 1] : lines.length;
      let key;
      let value;
      if (/^tables:[ ]*(?:#.*)?$/.test(lines[start]) && end - start > 1) {
        key = "tables";
        value = parseTablesSegment(lines, start, end);
        if (value === null) return null;
      } else {
        const entry = parseSingleEntry(lines, start, end);
        if (!entry) return null;
        [key, value] = entry;
      }
      if (Object.hasOwn(doc, key)) return null;
      doc[key] = value;
    }
    return { value: doc };
  } catch {
    return null;
  }
}
