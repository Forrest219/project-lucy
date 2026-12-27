// REQ-0199 D1. Read the authoring state, never the KTX sibling view. A complete
// replacement shadows the old file so removing a reference in the same plan works.
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { connectionIdsEquivalent } from "../../src/lib/builtinIds.js";
import { resolveContentPaths } from "../paths.js";
import { physicalTableBareName, normalizeSourceRef as fold } from "../source-name-registry.js";
import { parseAccessYamlDocument } from "../yaml-parse-async.js";
import { PENDING_JOINS_KEY, joinColumnPair } from "../join-inference.js";
import { GovernanceError, type TableScope } from "./pruning-contract.js";

export type ExposureReference = {
  column: string;
  kind: string;
  name: string;
  filePath: string;
  location: string;
};
type Doc = Record<string, unknown>;
const object = (value: unknown): Doc => value && typeof value === "object" && !Array.isArray(value) ? value as Doc : {};
const text = (value: unknown): string => typeof value === "string" ? value : "";
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
type Source = { schema: string; table: string; name: string; file: string; prefix: string; content: Doc };
type DependencyIndex = {
  sources: Source[];
  bindings: { file: string; content: Doc }[];
  access: Doc;
};

export function unavailable(): GovernanceError {
  return new GovernanceError(409, "FIELD_EXPOSURE_UNAVAILABLE", "无法核对字段暴露配置及引用，请检查台账和语义配置后重试。");
}

// A recovery journal resolves paths lexically. Reject aliases on *every*
// component before capturing the original bytes, also for absent targets.
export async function checkedPath(base: string, relative: string): Promise<string> {
  let current = base;
  for (const part of relative.split("/")) {
    if (!part || part === ".." || part === "." || /[\\\0]/.test(part)) throw unavailable();
    current = path.join(current, part);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (info?.isSymbolicLink()) throw unavailable();
  }
  return current;
}

export async function optionalFile(base: string, relative: string): Promise<string | null> {
  return readFile(await checkedPath(base, relative), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

async function yamlFiles(base: string, relative: string, replacements: ReadonlyMap<string, string>) {
  const dir = await checkedPath(base, relative);
  const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const files = new Set(names.filter(n => !n.startsWith(".") && /\.ya?ml$/i.test(n)).map(n => relative + "/" + n));
  for (const file of replacements.keys()) if (path.posix.dirname(file) === relative) files.add(file);
  const result: { file: string; content: Doc }[] = [];
  for (const file of [...files].sort()) {
    const raw = replacements.get(file) ?? await readFile(await checkedPath(base, file), "utf8");
    // The shared YAML reader sends large documents to a worker (REQ-0330).
    result.push({ file, content: object(await parseAccessYamlDocument(raw)) });
  }
  return result;
}

export async function readDependencies(
  projectRoot: string, connectionId: string, replacements: ReadonlyMap<string, string> = new Map()
): Promise<DependencyIndex> {
  try {
    const { configDir } = await resolveContentPaths(projectRoot);
    const root = "semantic-layer/" + connectionId;
    const sources: Source[] = [];
    for (const { file, content } of await yamlFiles(configDir, root + "/_schema", replacements)) {
      const schema = path.basename(file).replace(/\.ya?ml$/i, "");
      for (const [name, raw] of Object.entries(object(content.tables))) {
        const table = physicalTableBareName(text(object(raw).table) || name);
        sources.push({ schema, table, name, file, prefix: "tables." + name + ".", content: object(raw) });
      }
    }
    const manifests = [...sources];
    for (const { file, content } of await yamlFiles(configDir, root, replacements)) {
      const name = text(content.name) || path.basename(file).replace(/\.ya?ml$/i, "");
      const manifest = manifests.find(s => fold(s.name) === fold(name));
      const table = text(content.table).replace(/[`"']/g, "");
      const schema = table.includes(".") ? table.split(".").at(-2)! : manifest?.schema ?? "";
      sources.push({ name, schema, file, prefix: "", content, table: physicalTableBareName(table || manifest?.table || name) });
    }
    const accessPath = process.env.LUCY_ACCESS_CONFIG_PATH?.trim() || path.join(projectRoot, "webui/config/access.yaml");
    const raw = await readFile(accessPath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" && !process.env.LUCY_ACCESS_CONFIG_PATH?.trim()) return "";
      throw error;
    });
    const access = raw ? object(await parseAccessYamlDocument(raw)) : {};
    const bindings = await yamlFiles(configDir, "caliber-bindings", replacements);
    return { sources, access, bindings: bindings.filter(b => b.content.connectionId === connectionId) };
  } catch {
    throw unavailable();
  }
}

/** The URI names the physical table. Ledgers and serving use the semantic name. */
export function ledgerScope(index: DependencyIndex, physical: TableScope): TableScope {
  const matches = index.sources.filter(s => s.table === physical.sourceName && (!s.schema || s.schema === physical.schema));
  const names = new Set(matches.map(s => s.name));
  const sourceName = matches[0]?.name ?? physical.sourceName;
  if (names.size > 1 || index.sources.some(s => fold(s.name) === fold(sourceName) &&
      (s.table !== physical.sourceName || (s.schema && s.schema !== physical.schema)))) {
    throw new GovernanceError(409, "FIELD_EXPOSURE_AMBIGUOUS", "表与语义源无法唯一对应，请核对连接下的表名和 Schema。");
  }
  return { connectionId: physical.connectionId, schema: physical.schema, sourceName };
}

// Only field-bearing values are scanned. Do not treat string literals,
// descriptions, function names, or the physical column inventory as references.
function identifiers(value: string): string[] {
  const expression = value.replace(/'(?:''|[^'])*'|--[^\n]*|\/\*[\s\S]*?\*\//g, " ")
    .replace(/[`"\[\]]/g, "").replace(/\s*\.\s*/g, ".");
  const tokens: string[] = [];
  for (const match of expression.matchAll(/[\p{L}_][\p{L}\p{N}_$]*(?:\.[\p{L}_][\p{L}\p{N}_$]*)*/gu)) {
    if (/^\s*\(/.test(expression.slice(match.index! + match[0].length))) continue;
    if (!/^(?:as|is|in|not|null|and|or|case|when|then|else|end|true|false|distinct|between|like)$/i.test(match[0])) {
      tokens.push(match[0]);
    }
  }
  return tokens;
}

export function hiddenInventory(index: DependencyIndex, logical: TableScope): string[] {
  return [...new Set(index.sources.filter(src => fold(src.name) === fold(logical.sourceName) &&
    (!src.schema || fold(src.schema) === fold(logical.schema))).flatMap(src => array(src.content.columns)
      .filter(c => object(c).visibility === "hidden").map(c => fold(text(object(c).name))).filter(Boolean)))];
}

export function referencesFor(index: DependencyIndex, logical: TableScope): ExposureReference[] {
  const { sourceName, schema, connectionId } = logical;
  const target = index.sources.find(s => fold(s.name) === fold(sourceName) && (!s.schema || fold(s.schema) === fold(schema)));
  const names = new Set([fold(sourceName), fold(target?.table ?? sourceName)]);
  const references = new Map<string, ExposureReference>();
  function add(column: string, kind: string, name: string, filePath: string, location: string) {
    if (!column) return;
    const ref = { column: fold(column), kind, name, filePath, location };
    references.set(JSON.stringify(ref), ref);
  }
  function field(value: string, local: boolean, kind: string, name: string, file: string, location: string) {
    const parts = value.split(".");
    const column = parts.pop()!;
    if (parts.length ? !names.has(fold(parts.pop()!)) : !local) return;
    if (parts.length && fold(parts.pop()!) !== fold(schema)) return;
    add(column, kind, name, file, location);
  }
  for (const src of index.sources) {
    const local = fold(src.name) === fold(sourceName) && (!src.schema || fold(src.schema) === fold(schema));
    for (const [key, kind] of Object.entries({
      grain: "grain", measures: "measure", dimensions: "dimension", segments: "segment",
      columns: "derived", joins: "join", [PENDING_JOINS_KEY]: "join"
    })) {
      const raw = src.content[key];
      if (raw == null) continue;
      const entries = Array.isArray(raw) ? Object.entries(raw) : Object.entries(object(raw));
      for (const [id, value] of entries) {
        const def = object(value);
        if (kind === "join" && def.source === "candidate") continue;
        const location = src.prefix + key + (Array.isArray(raw) ? "[" + id + "]" : "." + id);
        const name = text(def.name) || text(def.to) || (Array.isArray(raw) ? key + "_" + id : id);
        const ref = (token: string, suffix = "") => field(token, local, kind, name, src.file, location + suffix);
        if (typeof value === "string" && kind !== "derived") {
          for (const token of identifiers(value)) ref(token);
          continue;
        }
        if (kind === "join" && def.to && def.on) {
          const to = text(def.to);
          const pair = joinColumnPair(text(def.on), src.name, to);
          if (pair) {
            ref(src.name + "." + pair[0], ".on");
            ref(to + "." + pair[1], ".on");
            continue;
          }
        }
        let hasExpression = false;
        for (const prop of ["expr", "sql", "expression", "on", "column", "field", "filter", "filters", "where"]) {
          if (def[prop] == null) continue;
          hasExpression = true;
          const collect = (v: unknown, suffix: string): void => {
            if (typeof v === "string") for (const token of identifiers(v)) ref(token, suffix);
            else if (Array.isArray(v)) v.forEach((item, i) => collect(item, suffix + "[" + i + "]"));
            else for (const [k, item] of Object.entries(object(v))) {
              if (["field", "column", "expr", "sql", "and", "or"].includes(k)) collect(item, suffix + "." + k);
            }
          };
          collect(def[prop], "." + prop);
        }
        if (!hasExpression && (kind === "dimension" || kind === "grain")) ref(name);
      }
    }
  }
  for (const { file, content } of index.bindings) {
    const local = names.has(fold(text(content.source)));
    for (const [key, values] of Object.entries(object(content.caliber))) {
      array(values).forEach((v, i) => field(text(v), local, "caliber", text(content.bindingId), file, "caliber." + key + "[" + i + "]"));
    }
  }
  const accessFile = "webui/config/access.yaml";
  function policy(value: unknown, name: string, location: string) {
    const p = object(value);
    const predicates = (items: unknown, at: string) => array(items).forEach((v, i) => {
      const col = text(object(v).field);
      if (col) field(col, true, "row_policy", name, accessFile, at + "[" + i + "].field");
    });
    predicates(p.predicates, location + ".predicates");
    array(p.any_of).forEach((group, i) => predicates(object(group).all_of, location + ".any_of[" + i + "].all_of"));
    const template = text(p.template);
    if (template) predicates(object(object(index.access.row_policy_templates)[template]).predicates,
      "row_policy_templates." + template + ".predicates");
  }
  // The ACL source map stores the complete table identifier (including schema).
  // Role selectors can omit connection within allow.connections. Agent
  // constraints still require an explicit connection on each source.
  const selectorNames = new Set([fold(sourceName), fold(text(target?.content.table) || sourceName)]);
  const matchesConnection = (value: unknown) => connectionIdsEquivalent(fold(text(value)), fold(connectionId));
  function applies(s: Doc, declared = false) {
    if (s.connection ? !matchesConnection(s.connection) : !declared) return false;
    if (s.schema && fold(text(s.schema)) !== fold(schema)) return false;
    if (s.prefix) return fold(sourceName).startsWith(fold(text(s.prefix)));
    return array(s.names).some(n => selectorNames.has(fold(text(n))));
  }
  function selectors(value: unknown, name: string, location: string) {
    const allow = object(value);
    const connections = array(allow.connections);
    const declared = connections.some(matchesConnection);
    if (connections.length && !declared) return;
    array(allow.tableSelectors).forEach((v, i) => {
      const s = object(v);
      if (applies(s, declared)) policy(s.row_policy, name, location + ".tableSelectors[" + i + "].row_policy");
    });
  }
  for (const [name, role] of Object.entries(object(index.access.roles))) {
    selectors(object(role).allow, name, "roles." + name + ".allow");
  }
  array(index.access.users).forEach((user, i) => {
    const at = "users[" + i + "]";
    selectors(object(user).allow, at, at + ".allow");
    array(object(object(user).constraints).sources).forEach((item, j) => {
      if (applies(object(item))) policy(item, at, at + ".constraints.sources[" + j + "]");
    });
  });
  return [...references.values()];
}
