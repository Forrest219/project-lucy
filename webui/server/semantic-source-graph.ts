import { parse } from "yaml";
import path from "node:path";
import { resolveContentPaths } from "./paths.js";
import { digest, readTree } from "./semantic-execution-root.js";

type RecordValue = Record<string, unknown>;
type Source = {
  base?: RecordValue;
  overlay?: RecordValue;
  paths: string[];
  refs: Set<string>;
  issue?: string;
};
function object(value: unknown): value is RecordValue {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
export function strictYaml(text: string): RecordValue {
  const value: unknown = parse(text, { maxAliasCount: 0 });
  if (!object(value)) throw new Error("invalid_yaml");
  return value;
}

export function buildSourceGraph(files: Map<string, Buffer>) {
  const sources = new Map<string, Source>();
  const invalid = new Set<string>();
  const add = (file: string, conn: string, name: string, kind: "base" | "overlay", raw: unknown) => {
    if (!object(raw) || !name || name.includes("/")) {
      invalid.add(conn);
      return;
    }
    const key = conn + "/" + name;
    const node: Source = sources.get(key) ?? { paths: [], refs: new Set() };
    if (node[kind]) node.issue = "同名定义不唯一";
    node[kind] = raw;
    node.paths.push(file);
    sources.set(key, node);
  };
  for (const [file, bytes] of files) {
    if (!file.startsWith("semantic-layer/") || !/\.ya?ml$/i.test(file)) continue;
    const [, conn, sub] = file.split("/");
    try {
      const data = strictYaml(bytes.toString());
      if (sub === "_schema") {
        if (!object(data.tables)) throw new Error("invalid_manifest");
        for (const [name, entry] of Object.entries(data.tables)) add(file, conn, name, "base", entry);
      } else {
        const fallback = path.basename(file).replace(/\.ya?ml$/i, "");
        const name = (typeof data.name === "string" && data.name) || fallback;
        add(file, conn, name, "overlay", data);
      }
    } catch {
      invalid.add(conn);
    }
  }
  for (const [key, node] of sources) {
    const [conn, name] = key.split("/");
    const overlay = node.overlay;
    if (!node.base && !overlay?.table && !overlay?.sql) node.issue = "业务文件缺少主定义";
    const collect = (v: unknown, field = "") => {
      if (Array.isArray(v)) {
        for (const item of v) collect(item, field);
      } else if (object(v)) {
        for (const [k, item] of Object.entries(v)) collect(item, k);
      } else if (
        typeof v === "string" &&
        /^(expr|filter|filters|on|condition|expression|where|sql)$/.test(field)
      ) {
        for (const match of v.matchAll(/([\p{L}_][\p{L}\d_]*)\s*\./gu)) {
          if (match[1] !== name && sources.has(conn + "/" + match[1])) node.refs.add(conn + "/" + match[1]);
        }
      }
    };
    for (const record of [node.base, node.overlay]) {
      if (!record) continue;
      collect(record);
      if (record.joins !== undefined && !Array.isArray(record.joins)) node.issue = "关联结构无法解析";
      if (Array.isArray(record.joins))
        for (const join of record.joins) {
          if (!object(join) || typeof join.to !== "string" || !join.to) node.issue = "关联目标无法解析";
          else node.refs.add(conn + "/" + join.to);
        }
    }
    for (const ref of node.refs) if (!sources.has(ref)) node.issue = "关联目标缺失 " + ref;
  }
  function closure(key: string) {
    const refs = new Set([key]);
    for (const item of refs) for (const next of sources.get(item)?.refs ?? []) refs.add(next);
    return [...refs].sort();
  }
  return { sources, invalid, closure };
}
export type SemanticEdit = { targetPath: string; text: string | null };
export function checkSourceEdits(files: Map<string, Buffer>, edits: SemanticEdit[]) {
  const proposed = new Map(files);
  const affected = new Set<string>();
  for (const { targetPath, text } of edits) {
    if (!targetPath.startsWith("semantic-layer/")) continue;
    affected.add(targetPath);
    if (text === null) proposed.delete(targetPath);
    else proposed.set(targetPath, Buffer.from(text));
  }
  const before = buildSourceGraph(files);
  const after = buildSourceGraph(proposed);
  for (const file of affected) {
    const conn = file.split("/")[1];
    if (after.invalid.has(conn)) return conn + " 的语义文件无法完整解析，请先修复后重新预览";
  }
  for (const [key, node] of after.sources) {
    const old = before.sources.get(key);
    if (
      node.issue &&
      (old?.issue !== node.issue ||
        node.paths.some((p) => affected.has(p) && !files.get(p)?.equals(proposed.get(p)!)))
    )
      return key + " " + node.issue + "，请恢复稳定表键或先处理关联文件";
    if (old?.base && node.base && old.base.table !== node.base.table && (old.overlay || node.overlay))
      return key + " 的物理映射已变化，请核对依赖和授权后另建新源";
  }
  return null;
}
export const INCOMPLETE_SCAN = "语义依附关系扫描不完整，请核对文件和目录后重试";
export async function sourceEditIssue(root: string, edits: SemanticEdit[]) {
  const conns = new Set(
    edits.filter((e) => e.targetPath.startsWith("semantic-layer/")).map((e) => e.targetPath.split("/")[1])
  );
  if (!conns.size) return null;
  const paths = await resolveContentPaths(root);
  const files = new Map<string, Buffer>();
  try {
    for (const conn of conns) {
      if (!conn || conn === ".." || conn === ".") throw new Error("invalid_connection");
      const prefix = "semantic-layer/" + conn;
      const base = path.join(paths.semanticLayer, conn);
      const { lstat } = await import("node:fs/promises");
      try {
        await lstat(base);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw e;
      }
      for (const [k, v] of await readTree(base, "")) files.set(prefix + k, v);
    }
    return checkSourceEdits(files, edits);
  } catch {
    return INCOMPLETE_SCAN;
  }
}
export function nodeHash(node: Source) {
  return digest(JSON.stringify([node.base, node.overlay, node.paths.slice().sort()]));
}
