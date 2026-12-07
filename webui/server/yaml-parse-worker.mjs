import { parentPort } from "node:worker_threads";
import { parse, parseDocument } from "yaml";
import { parseYamlChunked } from "./yaml-chunked-parse.mjs";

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

function handleParse(text, json) {
  if (!json) {
    return { ok: true, value: (parseYamlChunked(text) ?? { value: parse(text) }).value };
  }
  const document = parseDocument(text, { prettyErrors: true });
  if (document.errors.length > 0) {
    throw document.errors[0];
  }
  return { ok: true, value: document.toJSON() };
}

function handleParseManifest(text) {
  let doc;
  try {
    doc = (parseYamlChunked(text) ?? { value: parse(text) }).value;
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
  if (tablesNode === null || typeof tablesNode !== "object") {
    return { status: "invalid_tables", overlayKey };
  }
  const reloadTableSpecs = [];
  for (const [sourceName, def] of Object.entries(tablesNode)) {
    if (!def || typeof def !== "object") continue;
    const explicit = typeof def.table === "string" && def.table.trim() ? def.table.trim() : null;
    reloadTableSpecs.push([sourceName, explicit]);
  }
  if (Array.isArray(tablesNode)) {
    return reloadTableSpecs.length > 0
      ? { status: "invalid_tables", overlayKey, reloadTableSpecs }
      : { status: "invalid_tables", overlayKey };
  }
  const tableNames = [];
  const objectTableNames = [];
  const tableEntries = Object.create(null);
  for (const [sourceName, def] of Object.entries(tablesNode)) {
    if (typeof sourceName === "string" && sourceName.length > 0) {
      tableNames.push(sourceName);
    }
    if (!def || typeof def !== "object") continue;
    if (typeof sourceName === "string" && sourceName.length > 0) {
      objectTableNames.push(sourceName);
    }
    if (Array.isArray(def)) continue;
    const table = def.table;
    if (typeof table !== "string" || !table.trim()) continue;
    tableEntries[sourceName] = { table };
  }
  return { status: "ok", overlayKey, tableNames, objectTableNames, reloadTableSpecs, tableEntries };
}

parentPort?.on("message", (task) => {
  const { id, op, text, json } = task;
  try {
    const result = op === "parseManifest" ? handleParseManifest(text) : handleParse(text, Boolean(json));
    parentPort.postMessage({ id, ok: true, result });
  } catch (error) {
    parentPort.postMessage({ id, ok: false, error: serializeError(error) });
  }
});
