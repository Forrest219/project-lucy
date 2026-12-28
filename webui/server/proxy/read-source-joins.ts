/** REQ-0339: only re-emit locally proven direct relationships. */
import { parse, stringify } from "yaml";
import { normalizeColumnName } from "./field-exposure.js";

type Dict = Record<string, unknown>;
const record = (v: unknown): v is Dict => !!v && typeof v === "object" && !Array.isArray(v);
export interface RelationScope {
  definitions: unknown;
  bind?(): void;
  columns(source: string): ReadonlySet<string> | undefined;
}
type Edge = { key?: string; value: Dict };
const conditionKeys = ["on", "sql", "expr"] as const;
const identifier = /^[\p{L}_][\p{L}\p{N}_$]*$/u;
const relationTypes = new Set(["one_to_one", "one_to_many", "many_to_one", "many_to_many"]);
const identifierPattern = '(?:[\\p{L}_][\\p{L}\\p{N}_$]*|"[^"]+"|`[^`]+`)';
const ref = new RegExp("^(" + identifierPattern + ")\\s*\\.\\s*(" + identifierPattern + ")$", "u");
const unquote = (name: string) => (/^["`]/.test(name) ? name.slice(1, -1) : name);

// Reject unbound expressions wholesale. Do not mine a substring for an apparently safe key.
function boundCondition(value: unknown, main: string, target: string, scope: RelationScope): boolean {
  if (typeof value !== "string" || !value || value.length > 4096) return false;
  return value.split(/\s+AND\s+/i).every((pair) => {
    const sides = pair.split("=");
    if (sides.length !== 2) return false;
    const owners = new Set<string>();
    for (const side of sides) {
      const match = ref.exec(side.trim());
      if (!match) return false;
      const owner = unquote(match[1]),
        key = unquote(match[2]);
      if (
        (owner !== main && owner !== target) ||
        !identifier.test(key) ||
        !scope.columns(owner)?.has(normalizeColumnName(key))
      )
        return false;
      owners.add(owner);
    }
    return owners.size === 2;
  });
}

function entries(raw: unknown): Edge[] {
  if (Array.isArray(raw)) return raw.filter(record).map((value) => ({ value }));
  if (!record(raw)) return [];
  return Object.entries(raw).flatMap(([key, value]) => (record(value) ? [{ key, value }] : []));
}

// Compare only fields that could be emitted. Never copy arbitrary upstream extension values.
function signature({ key, value }: Edge): string {
  return JSON.stringify([
    key,
    value.to,
    value.name,
    ...conditionKeys.map((k) => value[k]),
    value.relationship,
    value.source
  ]);
}

function visibleEdges(main: string, copies: Dict[], scope?: RelationScope): Edge[] {
  if (!scope || !scope.columns(main)) return [];
  const sets = copies.map((copy) => new Set(entries(copy.joins).map(signature)));
  const seen = new Set<string>();
  const output: Edge[] = [];
  for (const edge of entries(scope.definitions)) {
    const sig = signature(edge);
    if (seen.has(sig) || !sets.every((set) => set.has(sig))) continue;
    seen.add(sig);
    const { key, value } = edge;
    const to = value.to ?? key;
    if (typeof to !== "string" || !identifier.test(to) || to === main || !scope.columns(to)) continue;
    if (key !== undefined && !identifier.test(key)) continue;
    const conditions = conditionKeys.filter((k) => Object.hasOwn(value, k));
    if (!conditions.length || !conditions.every((k) => boundCondition(value[k], main, to, scope))) continue;
    const clean: Dict = {};
    if (value.to !== undefined) clean.to = to;
    if (typeof value.name === "string" && identifier.test(value.name)) clean.name = value.name;
    for (const k of conditions) clean[k] = value[k];
    if (typeof value.relationship === "string" && relationTypes.has(value.relationship)) {
      clean.relationship = value.relationship;
    }
    if (value.source === "formal" || value.source === "inferred") clean.source = value.source;
    output.push({ key, value: clean });
  }
  return output;
}

const sourceKeys = new Set([
  "name",
  "sourceName",
  "table",
  "physicalTable",
  "schema",
  "connectionId",
  "grain",
  "description",
  "descriptions",
  "label",
  "columns",
  "dimensions",
  "measures",
  "segments",
  "queryGuard",
  "dialect",
  "partitionKeys",
  "partitionStatus",
  "jdbcInvokeCount",
  "ok",
  "version",
  "engine",
  "type",
  "primaryKey",
  "primary_key",
  "filters",
  "timeDimensions",
  "metrics",
  "tags",
  "yaml",
  "joins"
]);

/** Work on the decoded response owned by this call, after existing field/row projection.
 * No response is committed until every representation has been checked and rewritten. */
export async function projectReadSourceJoins(
  payload: unknown,
  main: string,
  resolve?: () => Promise<RelationScope | undefined>
): Promise<void> {
  if (!record(payload)) throw Error("invalid source response");
  const root = record(payload.result) ? payload.result : payload;
  if (root.isError === true || payload.error) return;
  const copies: Dict[] = [];
  const encode: Array<() => void> = [];
  const wrappers = new Set<Dict>();
  const parts = new Set<Dict>();
  const docs = new Set<Dict>();
  function add(doc: Dict) {
    for (const id of [doc.name, doc.sourceName]) {
      if (id !== undefined && (typeof id !== "string" || id.toLowerCase() !== main.toLowerCase())) {
        throw Error("source mismatch");
      }
    }
    docs.add(doc);
    copies.push(doc);
  }
  function carrier(obj: Dict, depth = 0) {
    if (depth > 12) throw Error("nested source response");
    wrappers.add(obj);
    if ("yaml" in obj) {
      if (typeof obj.yaml !== "string" || obj.yaml.length > 4_194_304) throw Error("invalid source YAML");
      const doc: unknown = parse(obj.yaml, { maxAliasCount: 0 });
      if (!record(doc) || ("sourceName" in obj && obj.sourceName !== main)) throw Error("source identity");
      add(doc);
      encode.push(() => {
        obj.yaml = stringify(doc, { aliasDuplicateObjects: false });
      });
    }
    if ("joins" in obj || (!("yaml" in obj) && ("columns" in obj || "sourceName" in obj || "name" in obj)))
      add(obj);
    if ("structuredContent" in obj) {
      if (!record(obj.structuredContent)) throw Error("invalid structured content");
      carrier(obj.structuredContent, depth + 1);
    }
    if ("content" in obj && !Array.isArray(obj.content)) throw Error("invalid content list");
    if (Array.isArray(obj.content))
      for (const part of obj.content) {
        if (!record(part) || part.type !== "text" || typeof part.text !== "string")
          throw Error("invalid content");
        parts.add(part);
        const decoded: unknown = JSON.parse(part.text);
        if (!record(decoded)) throw Error("invalid source text");
        carrier(decoded, depth + 1);
        encode.push(() => {
          part.text = JSON.stringify(decoded);
        });
      }
  }
  carrier(root);
  const withEdges = copies.some((doc) => "joins" in doc);
  if (
    withEdges &&
    [...wrappers].some(
      (obj) => !docs.has(obj) && !("yaml" in obj) && !("content" in obj) && !("structuredContent" in obj)
    )
  ) {
    throw Error("unrecognized source carrier");
  }
  // Pin all copies to the same main source, including direct object carriers.
  const scope = withEdges ? await resolve?.() : undefined;
  const visible = visibleEdges(main, copies, scope);
  if (visible.length) scope?.bind?.();
  for (const doc of copies) {
    const mapped = record(doc.joins);
    delete doc.joins;
    if (visible.length)
      doc.joins = mapped
        ? Object.fromEntries(visible.map((edge) => [edge.key!, edge.value]))
        : visible.map((edge) => edge.value);
  }
  // Keep Lucy protocol metadata, but strip untyped source extensions and shadow copies.
  function clean(obj: unknown, depth: number) {
    if (depth > 64) throw Error("source nesting limit");
    if (Array.isArray(obj)) {
      for (const it of obj) clean(it, depth + 1);
      return;
    }
    if (!record(obj)) return;
    for (const [k, v] of Object.entries(obj)) {
      if (
        (withEdges && parts.has(obj) && k !== "type" && k !== "text") ||
        (k === "joins" && !docs.has(obj)) ||
        (k === "yaml" && !wrappers.has(obj)) ||
        (withEdges &&
          (docs.has(obj) || wrappers.has(obj)) &&
          !sourceKeys.has(k) &&
          !["content", "structuredContent", "_meta", "isError", "jsonrpc", "id", "result"].includes(k))
      ) {
        delete obj[k];
      } else clean(v, depth + 1);
    }
  }
  clean(payload, 0);
  for (const wrapper of wrappers) clean(wrapper, 0);
  for (const doc of docs) clean(doc, 0);
  for (const write of encode) write();
}
