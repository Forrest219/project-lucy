/**
 * REQ-0148 — 单源度量定义比较（确认集计算）。
 *
 * 冻结参数（Spec lucy-20261201-semantic-publish-execution-reload §冻结参数）：
 *   - 确认集按单源比较度量定义；定义含名字、表达式、过滤条件和聚合。
 *   - Schema Manifest 条目和独立源文件都参加比较。
 *   - 不使用 changedSources 的整表名单，也不用整文件哈希。
 *   - 度量变更不抽样；纯描述变更按源名排序，最多 32 个，超过截断。
 *
 * 本模块只做纯计算与读盘，不触碰执行层，也不写发布记录。
 */

import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { OFF_THREAD_YAML_THRESHOLD_BYTES, parseYamlOffMainThread } from "./yaml-parse-async.js";

/** 一个度量的定义口径：名字、表达式、过滤。描述不参加定义比较。 */
export type SemanticMeasureDef = {
  name: string;
  expr: string;
  filter: string;
};

/** 一个源的完整口径：度量定义 + 描述（描述只用于「纯描述变更」分类）。 */
export type SemanticSourceDefinitions = {
  measures: SemanticMeasureDef[];
  descriptionsDigest: string;
};

export type SemanticExecutionSourceSets = {
  /** 度量定义有变的源（"connectionId/sourceName"），不抽样。 */
  changed: string[];
  /** 每个度量定义有变的源在发布后应呈现的定义（来自发布接受内容）。 */
  acceptedBySource: Record<string, SemanticMeasureDef[]>;
  /** 纯描述变更的源，按源名排序，最多 32 个。 */
  described: string[];
  /** 纯描述变更源总数；超过 32 时 described 只含前 32 个。 */
  describedTotal: number;
  readbackTruncated: boolean;
};

export const SEMANTIC_EXECUTION_DESCRIBED_LIMIT = 32;

const MANIFEST_PATH_RE = /^semantic-layer\/([^/]+)\/_schema\/([^/]+)\.ya?ml$/i;
const OVERLAY_PATH_RE = /^semantic-layer\/([^/]+)\/([^/]+)\.ya?ml$/i;

function stableJson(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(",")}}`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeMeasure(value: unknown): SemanticMeasureDef | null {
  const record = asRecord(value);
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const expr = typeof record.expr === "string" ? record.expr.trim() : "";
  if (!name || !expr) return null;
  // 过滤可能是 filter 或 filters（清单/字符串两种形态都按稳定序列化比较）。
  const filter = stableJson(record.filter ?? record.filters ?? null);
  return { name, expr, filter };
}

function collectMeasures(raw: unknown): SemanticMeasureDef[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeMeasure).filter((item): item is SemanticMeasureDef => item !== null);
}

function dedupeMeasures(measures: SemanticMeasureDef[]): SemanticMeasureDef[] {
  const byName = new Map<string, SemanticMeasureDef>();
  for (const measure of measures) {
    // 独立源文件与 Manifest 条目同名字段以独立源文件为准；不同名则合并。
    if (!byName.has(measure.name)) byName.set(measure.name, measure);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * REQ-0292 — canonical digest of the accepted measure definitions a source is
 * waiting for. Stable across key order and measure order; prefixed so callers
 * cannot confuse it with the `ktx.yaml` byte digest.
 */
export function computeSemanticDefinitionsDigest(measures: SemanticMeasureDef[]): string {
  const canonical = stableJson(dedupeMeasures(measures));
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}

/**
 * 描述摘要：同时认 `descriptions`（对象）与单数 `description`（字符串）。
 * scale / SPX-07 的 Schema Manifest 条目常用 `description:`，只看 `descriptions`
 * 会把纯描述变更漏出确认集，进而跳过装载结算（SC-07 脏基线复跑即此）。
 */
function descriptionsDigestFromRecord(record: Record<string, unknown>): string {
  const hasDescriptions = Object.prototype.hasOwnProperty.call(record, "descriptions");
  const hasDescription = Object.prototype.hasOwnProperty.call(record, "description");
  if (!hasDescriptions && !hasDescription) return "";
  if (hasDescriptions && hasDescription) {
    return stableJson({ descriptions: record.descriptions ?? null, description: record.description ?? null });
  }
  if (hasDescriptions) return stableJson(record.descriptions ?? null);
  return stableJson(record.description ?? null);
}

/** 独立源文件（semantic-layer/<connection>/<source>.yaml）的整文件口径。 */
export function extractOverlayDefinitions(text: string | null): SemanticSourceDefinitions {
  if (text === null) return { measures: [], descriptionsDigest: "" };
  try {
    const root = asRecord(parse(text));
    return {
      measures: collectMeasures(root.measures),
      descriptionsDigest: descriptionsDigestFromRecord(root)
    };
  } catch {
    return { measures: [], descriptionsDigest: "" };
  }
}

/** Schema Manifest（semantic-layer/<connection>/_schema/<schema>.yaml）逐表条目口径。 */
export function extractManifestTableDefinitions(
  text: string | null
): Map<string, SemanticSourceDefinitions> {
  const bySource = new Map<string, SemanticSourceDefinitions>();
  if (text === null) return bySource;
  let root: Record<string, unknown>;
  try {
    root = asRecord(parse(text));
  } catch {
    return bySource;
  }
  return manifestDefinitions(root);
}

function manifestDefinitions(root: Record<string, unknown>): Map<string, SemanticSourceDefinitions> {
  const bySource = new Map<string, SemanticSourceDefinitions>();
  const tables = asRecord(root.tables);
  for (const [sourceName, entry] of Object.entries(tables)) {
    const record = asRecord(entry);
    bySource.set(sourceName, {
      measures: collectMeasures(record.measures),
      descriptionsDigest: descriptionsDigestFromRecord(record)
    });
  }
  return bySource;
}

type SourceAccumulator = {
  measures: Map<string, string>; // name -> {expr,filter} 稳定串
  measureOrder: Map<string, SemanticMeasureDef>;
  overlaySeen: boolean;
  descriptions: string[];
};

function emptyAccumulator(): SourceAccumulator {
  return { measures: new Map(), measureOrder: new Map(), overlaySeen: false, descriptions: [] };
}

function accumulateOverlay(acc: SourceAccumulator, defs: SemanticSourceDefinitions): void {
  acc.overlaySeen = true;
  acc.descriptions.push(defs.descriptionsDigest);
  for (const measure of defs.measures) {
    const key = `${measure.expr}${measure.filter}`;
    acc.measures.set(measure.name, key);
    acc.measureOrder.set(measure.name, measure);
  }
}

function accumulateManifest(acc: SourceAccumulator, defs: SemanticSourceDefinitions): void {
  acc.descriptions.push(defs.descriptionsDigest);
  for (const measure of defs.measures) {
    // Manifest 条目只补缺：同名度量不覆盖独立源文件的定义。
    if (!acc.measures.has(measure.name)) {
      const key = `${measure.expr}${measure.filter}`;
      acc.measures.set(measure.name, key);
      acc.measureOrder.set(measure.name, measure);
    }
  }
}

function accumulatorToDefinitions(acc: SourceAccumulator): SemanticSourceDefinitions {
  const measures = [...acc.measureOrder.values()].filter((measure) => acc.measures.has(measure.name));
  return { measures: dedupeMeasures(measures), descriptionsDigest: stableJson(acc.descriptions) };
}

export type SemanticExecutionFileText = {
  /** logical path（content-root 相对），与发布记录/工作台一致。 */
  targetPath: string;
  /** null = 该路径当时不存在（新增/删除判定用）。 */
  text: string | null;
};

/**
 * 按单源比较发布前后口径。before 是写入前盘面（或基线），after 是发布接受内容。
 * 只比较 semantic-layer 的独立源文件与 Schema Manifest；其他种类不进确认集。
 */
export function computeSemanticExecutionSets(
  before: SemanticExecutionFileText[],
  after: SemanticExecutionFileText[]
): SemanticExecutionSourceSets {
  return compareExecutionSets(before, after, new Map());
}

/** Per-publication, bounded reuse of the expensive "after" parse. The disk
 * read still happens and must match exactly. No overlay or execution evidence
 * is supplied by this map. Drop it with the coordinator callback. */
export type PublicationManifests = Map<string, {
  text: string;
  tables: Map<string, SemanticSourceDefinitions>;
}>;

/** Manual reindex compares the exact lock-held texts, including historical blobs.
 * Keep prepared definitions separate per version, even when both paths coincide.
 * A worker failure must abort the attempt, never silently drop a source.
 */
export async function computeSemanticExecutionSetsAsync(
  before: SemanticExecutionFileText[],
  after: SemanticExecutionFileText[],
  reuse?: PublicationManifests
): Promise<SemanticExecutionSourceSets> {
  const prepared = new Map<SemanticExecutionFileText, Map<string, SemanticSourceDefinitions>>();
  for (const file of [...before, ...after]) {
    if (!file.text || !MANIFEST_PATH_RE.test(file.targetPath) ||
        Buffer.byteLength(file.text) < OFF_THREAD_YAML_THRESHOLD_BYTES) continue;
    const root = await parseYamlOffMainThread(file.text);
    prepared.set(file, manifestDefinitions(asRecord(root)));
  }
  if (reuse) {
    let remaining = 32 * 1024 * 1024;
    for (const file of after) {
      const tables = prepared.get(file);
      if (!tables || !file.text) continue;
      const bytes = Buffer.byteLength(file.text);
      if (bytes > remaining) continue;
      remaining -= bytes;
      reuse.set(file.targetPath, { text: file.text, tables });
    }
  }
  return compareExecutionSets(before, after, prepared);
}

function compareExecutionSets(
  before: SemanticExecutionFileText[],
  after: SemanticExecutionFileText[],
  prepared: ReadonlyMap<SemanticExecutionFileText, Map<string, SemanticSourceDefinitions>>
): SemanticExecutionSourceSets {
  const sources = new Map<string, { beforeAcc: SourceAccumulator; afterAcc: SourceAccumulator }>();

  const ensure = (connectionId: string, sourceName: string) => {
    const key = `${connectionId}/${sourceName}`;
    let entry = sources.get(key);
    if (!entry) {
      entry = { beforeAcc: emptyAccumulator(), afterAcc: emptyAccumulator() };
      sources.set(key, entry);
    }
    return entry;
  };

  const absorb = (side: "before" | "after", files: SemanticExecutionFileText[]) => {
    // 独立源文件先行（同名度量以独立源文件为准），Manifest 条目只补缺。
    for (const file of files) {
      if (file.targetPath.includes("/_schema/")) continue;
      const overlay = OVERLAY_PATH_RE.exec(file.targetPath);
      if (!overlay || !overlay[2]) continue;
      const entry = ensure(overlay[1] ?? "", overlay[2]);
      const defs = extractOverlayDefinitions(file.text);
      if (side === "before") accumulateOverlay(entry.beforeAcc, defs);
      else accumulateOverlay(entry.afterAcc, defs);
    }
    for (const file of files) {
      const manifest = MANIFEST_PATH_RE.exec(file.targetPath);
      if (!manifest) continue;
      const tables = prepared.get(file) ?? extractManifestTableDefinitions(file.text);
      for (const [sourceName, defs] of tables) {
        const entry = ensure(manifest[1] ?? "", sourceName);
        if (side === "before") accumulateManifest(entry.beforeAcc, defs);
        else accumulateManifest(entry.afterAcc, defs);
      }
    }
  };

  absorb("before", before);
  absorb("after", after);

  const changed: string[] = [];
  const described: string[] = [];
  const acceptedBySource: Record<string, SemanticMeasureDef[]> = {};
  for (const [key, entry] of sources) {
    const beforeDefs = accumulatorToDefinitions(entry.beforeAcc);
    const afterDefs = accumulatorToDefinitions(entry.afterAcc);
    const measureChanged = stableJson(beforeDefs.measures) !== stableJson(afterDefs.measures);
    if (measureChanged) {
      changed.push(key);
      acceptedBySource[key] = afterDefs.measures;
      continue;
    }
    if (beforeDefs.descriptionsDigest !== afterDefs.descriptionsDigest) {
      described.push(key);
    }
  }
  changed.sort();
  described.sort();
  const describedTotal = described.length;
  const truncated = describedTotal > SEMANTIC_EXECUTION_DESCRIBED_LIMIT;
  return {
    changed,
    acceptedBySource,
    described: described.slice(0, SEMANTIC_EXECUTION_DESCRIBED_LIMIT),
    describedTotal,
    readbackTruncated: truncated
  };
}

/**
 * 只读独立源文件里的度量（不含 Schema Manifest 补缺）。
 * Spec 读回证据：定义必须写在 semantic-layer/<connection>/<source>.yaml。
 */
export async function readOverlayMeasuresFromDisk(
  projectRoot: string,
  sourceKeys: string[]
): Promise<Record<string, SemanticMeasureDef[]>> {
  const semanticLayerDir = path.join(projectRoot, "semantic-layer");
  const overlayBySource: Record<string, SemanticMeasureDef[]> = {};
  for (const key of sourceKeys) {
    const separator = key.indexOf("/");
    if (separator <= 0) continue;
    const connectionId = key.slice(0, separator);
    const sourceName = key.slice(separator + 1);
    try {
      const text = await readFile(
        path.join(semanticLayerDir, connectionId, `${sourceName}.yaml`),
        "utf8"
      );
      overlayBySource[key] = extractOverlayDefinitions(text).measures;
    } catch {
      overlayBySource[key] = [];
    }
  }
  return overlayBySource;
}

/**
 * 读取当前盘面上若干源的接受口径（重试装载用：失败不回滚 YAML，
 * 盘面即该 release 的接受内容）。
 */
export async function readAcceptedDefinitionsFromDisk(
  projectRoot: string,
  sourceKeys: string[],
  reuse?: PublicationManifests
): Promise<Record<string, SemanticMeasureDef[]>> {
  const semanticLayerDir = path.join(projectRoot, "semantic-layer");
  const accepted: Record<string, SemanticMeasureDef[]> = {};
  // 连接的 Schema Manifest 清单按目录扫描，不假定 schema 名。
  // One settlement may read back 32 descriptions from a single manifest.
  // Never carry definitions across settlements or mix files from different connections.
  const definitions = new Map<string, Map<string, SemanticSourceDefinitions>>();
  const manifestSchemas = new Map<string, string[]>();
  const scanManifests = async (connectionId: string): Promise<string[]> => {
    const cached = manifestSchemas.get(connectionId);
    if (cached) return cached;
    const dir = path.join(semanticLayerDir, connectionId, "_schema");
    const entries = await readdir(dir).catch(() => [] as string[]);
    const schemas = entries.filter((name) => name.endsWith(".yaml")).map((name) => name.slice(0, -5));
    manifestSchemas.set(connectionId, schemas);
    return schemas;
  };
  for (const key of sourceKeys) {
    const separator = key.indexOf("/");
    if (separator <= 0) continue;
    const connectionId = key.slice(0, separator);
    const sourceName = key.slice(separator + 1);
    const acc = emptyAccumulator();
    // 独立源文件先行（同名度量以独立源文件为准），Manifest 条目只补缺。
    try {
      const text = await readFile(
        path.join(semanticLayerDir, connectionId, `${sourceName}.yaml`),
        "utf8"
      );
      accumulateOverlay(acc, extractOverlayDefinitions(text));
    } catch {
      // 独立源文件缺失时只剩 Manifest 条目 —— 这正是不得确认的形态。
    }
    // Schema Manifest 条目与独立源文件都参加比较；不假定 schema 名。
    for (const schema of await scanManifests(connectionId)) {
      const file = path.join(semanticLayerDir, connectionId, "_schema", `${schema}.yaml`);
      let tables = definitions.get(file);
      if (!tables) {
        const text = await readFile(file, "utf8").catch(() => null);
        if (text === null) continue;
        try {
          const prior = reuse?.get(`semantic-layer/${connectionId}/_schema/${schema}.yaml`);
          if (prior?.text === text) tables = prior.tables;
          else tables = Buffer.byteLength(text) >= OFF_THREAD_YAML_THRESHOLD_BYTES
            ? manifestDefinitions(asRecord(await parseYamlOffMainThread(text)))
            : extractManifestTableDefinitions(text);
        } catch (error) {
          // Preserve malformed-file handling, but never confirm after a worker failure.
          if (!(error instanceof Error && error.name === "YAMLParseError")) throw error;
          tables = new Map();
        }
        definitions.set(file, tables);
      }
      const defs = tables.get(sourceName);
      if (defs) accumulateManifest(acc, defs);
    }
    accepted[key] = accumulatorToDefinitions(acc).measures;
  }
  return accepted;
}

/** KTX can return broken YAML for repair. It is not proof of a successful reload. */
export function verifiedSourceMeasures(
  yaml: string,
  sourceName: string
): SemanticMeasureDef[] | "invalid_yaml" | "source_mismatch" {
  try {
    const source = asRecord(parse(yaml));
    // Standalone files can get their name from the path.
    if (source.name !== undefined && source.name !== sourceName) return "source_mismatch";
    if (!source.name && !source.table && !source.sql) return "invalid_yaml";
    const raw = source.measures ?? [];
    if (!Array.isArray(raw)) return "invalid_yaml";
    const measures = dedupeMeasures(collectMeasures(raw));
    return measures.length === raw.length ? measures : "invalid_yaml";
  } catch {
    return "invalid_yaml";
  }
}

/** 读回载荷里的度量定义。对守护进程返回形态做宽容解析（含 JSON 字符串内容）。 */
export function extractReadbackMeasures(payload: unknown): SemanticMeasureDef[] {
  const found: SemanticMeasureDef[] = [];
  const root = asRecord(payload);
  if (typeof root.yaml === "string" && root.yaml.trim()) {
    // sl_read_source 把完整口径放在 yaml 文本里，不走结构化 measures 字段。
    found.push(...extractOverlayDefinitions(root.yaml).measures);
  }
  const walk = (value: unknown, depth: number) => {
    if (depth > 6 || value === null) return;
    if (typeof value === "string") {
      const trimmed = value.trimStart();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          walk(JSON.parse(trimmed), depth + 1);
        } catch {
          // 不是 JSON 的文本内容不参与解析。
        }
      } else if (/^(name|table|measures)\s*:/m.test(trimmed) || trimmed.includes("\nmeasures:")) {
        // KTX sl_read_source 常把独立源文件放在 { yaml: "..." } 的 YAML 正文里。
        found.push(...extractOverlayDefinitions(trimmed).measures);
      }
      return;
    }
    if (typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.measures)) {
      found.push(...collectMeasures(record.measures));
    }
    for (const item of Object.values(record)) walk(item, depth + 1);
  };
  walk(payload, 0);
  return dedupeMeasures(found);
}

/** 读回定义是否覆盖接受定义（名字、表达式、过滤逐项一致）。 */
export function readbackCoversAccepted(
  readback: SemanticMeasureDef[],
  accepted: SemanticMeasureDef[]
): boolean {
  const byName = new Map(readback.map((measure) => [measure.name, measure]));
  return accepted.every((measure) => {
    const seen = byName.get(measure.name);
    return Boolean(
      seen && seen.expr === measure.expr && seen.filter === measure.filter
    );
  });
}

/**
 * 接受口径是否已落在独立源文件（SC-07：只写在 Manifest 的度量不得确认）。
 * 与读回比对共用同一套名字／表达式／过滤一致规则。
 */
export function independentOverlayCoversAccepted(
  overlayMeasures: SemanticMeasureDef[],
  accepted: SemanticMeasureDef[]
): boolean {
  return readbackCoversAccepted(overlayMeasures, accepted);
}
