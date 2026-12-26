import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { parentPort } from "node:worker_threads";
import { parse, parseDocument, stringify } from "yaml";

const OVERLAY_ONLY_KEYS = ["grain", "measures", "segments"];

function serializeError(error) {
  const err = error && typeof error === "object" ? error : null;
  const linePos = err && "linePos" in err && Array.isArray(err.linePos) ? err.linePos : undefined;
  return {
    message: error instanceof Error ? error.message : String(error),
    name: error instanceof Error ? error.name : "Error",
    ...(linePos ? { linePos } : {})
  };
}

const ESCAPE_SLICE = 65536;

// Escaped UTF-8 bytes of `text` as a JSON string, counted slice by slice; stops once over `budget`.
function escapedBytes(text, budget) {
  if (text.length > budget) return budget + 1;
  let bytes = 2;
  for (let start = 0; start < text.length && bytes <= budget; start += ESCAPE_SLICE) {
    bytes += Buffer.byteLength(JSON.stringify(text.slice(start, start + ESCAPE_SLICE))) - 2;
  }
  return bytes;
}

// Bounded pre-check before JSON.stringify: YAML aliases share objects and expand when serialized;
// strings and keys count as their escaped UTF-8 bytes.
// Mirrors `jsonCompileFits` in compiled-manifest-store.ts.
function jsonCompileFits(value, maxBytes) {
  const seen = new Set();
  const stack = [value];
  let bytes = 0;
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null || typeof node !== "object") {
      bytes += typeof node === "string" ? escapedBytes(node, maxBytes - bytes) : 24;
    } else {
      if (seen.has(node)) return false;
      seen.add(node);
      bytes += 2;
      for (const key of Object.keys(node)) {
        bytes += escapedBytes(key, maxBytes - bytes) + 2;
        stack.push(node[key]);
      }
    }
    if (bytes > maxBytes) return false;
  }
  return true;
}

// The JSON text of `value` when it survives a JSON round trip unchanged (REQ-0173 SC-10 compiled Manifest).
function compiledPayload(value, maxBytes) {
  try {
    if (!jsonCompileFits(value, maxBytes)) return undefined;
    const payload = JSON.stringify(value);
    return payload !== undefined && isDeepStrictEqual(JSON.parse(payload), value) ? payload : undefined;
  } catch {
    return undefined;
  }
}

function handleParse(text, json, compiledMaxBytes) {
  let value;
  if (!json) {
    value = parse(text);
  } else {
    const document = parseDocument(text, { prettyErrors: true });
    if (document.errors.length > 0) {
      throw document.errors[0];
    }
    value = document.toJSON();
  }
  return compiledMaxBytes > 0
    ? { ok: true, value, compiledPayload: compiledPayload(value, compiledMaxBytes) }
    : { ok: true, value };
}

function handleParseManifest(text) {
  let doc;
  try {
    doc = parse(text);
  } catch (error) {
    return {
      status: "yaml_error",
      ...serializeError(error)
    };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return { status: "invalid_manifest" };
  }
  const overlayKey =
    OVERLAY_ONLY_KEYS.find((key) => Object.prototype.hasOwnProperty.call(doc, key)) ?? null;
  const tablesNode = doc.tables;
  if (tablesNode === undefined) {
    return { status: "missing_tables", overlayKey };
  }
  if (tablesNode === null || typeof tablesNode !== "object" || Array.isArray(tablesNode)) {
    return { status: "invalid_tables", overlayKey };
  }
  const tableNames = [];
  const tableEntries = {};
  for (const [sourceName, def] of Object.entries(tablesNode)) {
    if (typeof sourceName === "string" && sourceName.length > 0) {
      tableNames.push(sourceName);
    }
    if (!def || typeof def !== "object" || Array.isArray(def)) continue;
    const table = def.table;
    if (typeof table !== "string" || !table.trim()) continue;
    tableEntries[sourceName] = { table };
  }
  const entryOverlayKey =
    tableNames
      .map((sourceName) => tablesNode[sourceName])
      .filter((def) => def && typeof def === "object" && !Array.isArray(def))
      .flatMap((def) => OVERLAY_ONLY_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(def, key)))[0] ??
    null;
  if (entryOverlayKey) {
    return { status: "ok", overlayKey: entryOverlayKey, tableNames, tableEntries };
  }
  return { status: "ok", overlayKey, tableNames, tableEntries };
}

function splitJsonLedgerEntries(text) {
  const value = JSON.parse(text);
  const ledger = value && typeof value === "object" ? value.ledger : null;
  const entries = ledger && typeof ledger === "object" && Array.isArray(ledger.entries) ? ledger.entries : [];
  return {
    ok: true,
    window: value && typeof value === "object" ? value.window ?? null : null,
    checkpoint: value && typeof value === "object" ? value.checkpoint ?? null : null,
    verifiedPlan: value && typeof value === "object" ? value.verifiedPlan ?? null : null,
    ledger: {
      latestSeq: ledger && typeof ledger === "object" ? ledger.latestSeq : undefined,
      latestHash: ledger && typeof ledger === "object" ? ledger.latestHash : undefined,
      cutoverFrozen: ledger && typeof ledger === "object" ? ledger.cutoverFrozen : undefined,
      seenOperations: ledger && typeof ledger === "object" ? ledger.seenOperations : undefined
    },
    entryJson: entries.map((entry) => JSON.stringify(entry))
  };
}

parentPort?.on("message", (task) => {
  const { id, op, text, json, compiledMaxBytes, value } = task;
  try {
    const result = op === "parseManifest"
      ? handleParseManifest(text)
      : op === "parseJson"
        ? { ok: true, value: JSON.parse(text) }
        : op === "parseJsonSplitEntries"
          ? splitJsonLedgerEntries(text)
        : op === "readJsonSplitEntries"
          ? splitJsonLedgerEntries(readFileSync(text, "utf8"))
        : op === "stringify"
          ? { ok: true, value: stringify(value, { lineWidth: 0, aliasDuplicateObjects: false }) }
          : handleParse(text, Boolean(json), Number(compiledMaxBytes) || 0);
    parentPort.postMessage({ id, ok: true, result });
  } catch (error) {
    parentPort.postMessage({ id, ok: false, error: serializeError(error) });
  }
});
