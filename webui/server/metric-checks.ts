import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { MetricItem } from "../shared/metric-schema.js";
import { readCatalogYaml } from "./catalog-yaml-cache.js";
import { isTelemetryConnectionId } from "./metric-telemetry.js";
import { loadMetricCatalog, resolveMetricsDir } from "./metric-store.js";
import { resolveContentPaths } from "./paths.js";
import { resolveProjectRoot } from "./project.js";

export type MetricHealthCode =
  | "METRIC_BINDING_UNVERIFIED"
  | "METRIC_SOURCE_MISSING"
  | "METRIC_MEASURE_REF_BROKEN"
  | "METRIC_SEGMENT_BROKEN"
  | "METRIC_DIMENSION_BROKEN"
  | "METRIC_SYNONYM_CONFLICT";

export type MetricHealthIssue = {
  metricId: string;
  code: MetricHealthCode;
  severity: "warning";
  message: string;
  target?: string;
};

export type MetricHealthSummary = {
  total: number;
  certified: number;
  bound: number;
  healthy: number;
  brokenLink: number;
  synonymConflict: number;
};

export type MetricHealthReport = {
  checkedAt: string;
  summary: MetricHealthSummary;
  issues: MetricHealthIssue[];
};

const BROKEN_LINK_CODES = new Set<MetricHealthCode>([
  "METRIC_SOURCE_MISSING",
  "METRIC_MEASURE_REF_BROKEN",
  "METRIC_SEGMENT_BROKEN",
  "METRIC_DIMENSION_BROKEN"
]);

type SemanticSourceEntry = {
  connection: string;
  schema: string;
  table: string;
  source: string;
  measures: Set<string>;
  dimensions: Set<string>;
  segments: Set<string>;
};

type SemanticIndex = {
  byConnSource: Map<string, SemanticSourceEntry>;
  byConnTable: Map<string, SemanticSourceEntry[]>;
};

type CachedHealthEntry = {
  fingerprint: string;
  report: MetricHealthReport;
};

const healthCache = new Map<string, CachedHealthEntry>();
const semanticParseCache = new Map<string, {
  mtimeMs: number;
  ctimeMs: number;
  ino: number;
  size: number;
  value: Record<string, unknown>;
}>();

export function clearMetricHealthCache(): void {
  healthCache.clear();
}

export function clearMetricChecksCache(): void {
  clearMetricHealthCache();
  semanticParseCache.clear();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function readCatalogYamlCached(filePath: string): Promise<Record<string, unknown>> {
  const info = await stat(filePath).catch(() => null);
  if (!info) throw new Error(`semantic file not readable: ${filePath}`);
  const cached = semanticParseCache.get(filePath);
  if (
    cached &&
    cached.mtimeMs === info.mtimeMs &&
    cached.ctimeMs === info.ctimeMs &&
    cached.ino === info.ino &&
    cached.size === info.size
  ) {
    return cached.value;
  }
  const value = asRecord(await readCatalogYaml(filePath, { json: true }));
  semanticParseCache.set(filePath, {
    mtimeMs: info.mtimeMs,
    ctimeMs: info.ctimeMs,
    ino: info.ino,
    size: info.size,
    value
  });
  return value;
}

function extractNameSet(raw: unknown): Set<string> {
  const result = new Set<string>();
  if (!Array.isArray(raw)) return result;
  for (const entry of raw) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (trimmed) result.add(trimmed);
      continue;
    }
    const rec = asRecord(entry);
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (name) result.add(name);
  }
  return result;
}

function normalizeTerm(term: string): string {
  return term.trim().toLowerCase();
}

function matchesFieldRef(
  ref: string,
  validNames: Set<string>,
  source: SemanticSourceEntry
): boolean {
  const trimmed = ref.trim();
  if (!trimmed) return false;
  if (validNames.has(trimmed)) return true;
  // Support qualified forms like `<table>.<field>` or `<schema>.<table>.<field>`
  const tablePrefix = `${source.table}.`;
  if (trimmed.startsWith(tablePrefix) && validNames.has(trimmed.slice(tablePrefix.length))) {
    return true;
  }
  const sourcePrefix = `${source.source}.`;
  if (trimmed.startsWith(sourcePrefix) && validNames.has(trimmed.slice(sourcePrefix.length))) {
    return true;
  }
  return false;
}

async function computeFingerprint(metricsDir: string, semanticLayerDir: string): Promise<string> {
  const parts: string[] = [];

  // 1. Fingerprint metrics/ YAML files
  try {
    const dirStat = await stat(metricsDir);
    parts.push(`m:${dirStat.mtimeMs}`);
    const entries = await readdir(metricsDir, { withFileTypes: true });
    const yamlFiles = entries
      .filter((e) => e.isFile() && (e.name.endsWith(".yaml") || e.name.endsWith(".yml")))
      .map((e) => e.name)
      .sort();
    const stats = await Promise.all(
      yamlFiles.map(async (name) => {
        try {
          const st = await stat(path.join(metricsDir, name));
          return `${name}:${st.mtimeMs}:${st.size}`;
        } catch {
          return `${name}:0:0`;
        }
      })
    );
    parts.push(...stats);
  } catch {
    parts.push("m:missing");
  }

  // 2. Fingerprint semantic-layer/ connection dirs, _schema/*.yaml, and overlay *.yaml
  try {
    const semStat = await stat(semanticLayerDir);
    parts.push(`s:${semStat.mtimeMs}`);
    const connEntries = await readdir(semanticLayerDir, { withFileTypes: true });
    const connDirs = connEntries
      .filter(
        (e) =>
          e.isDirectory() &&
          !e.name.startsWith(".") &&
          !isTelemetryConnectionId(e.name)
      )
      .map((e) => e.name)
      .sort();
    const connFingerprints = await Promise.all(
      connDirs.map(async (connId) => {
        const connPath = path.join(semanticLayerDir, connId);
        const schemaDir = path.join(connPath, "_schema");
        const [schemaEntries, overlayEntries] = await Promise.all([
          readdir(schemaDir, { withFileTypes: true }).catch(() => []),
          readdir(connPath, { withFileTypes: true }).catch(() => [])
        ]);
        const schemaYamls = schemaEntries
          .filter((e) => e.isFile() && e.name.endsWith(".yaml"))
          .map((e) => e.name)
          .sort();
        const overlayYamls = overlayEntries
          .filter((e) => e.isFile() && e.name.endsWith(".yaml") && !e.name.startsWith("."))
          .map((e) => e.name)
          .sort();

        const [schemaStats, overlayStats] = await Promise.all([
          Promise.all(
            schemaYamls.map(async (name) => {
              const st = await stat(path.join(schemaDir, name)).catch(() => null);
              return `sc:${name}:${st?.mtimeMs ?? 0}:${st?.size ?? 0}`;
            })
          ),
          Promise.all(
            overlayYamls.map(async (name) => {
              const st = await stat(path.join(connPath, name)).catch(() => null);
              return `ov:${name}:${st?.mtimeMs ?? 0}:${st?.size ?? 0}`;
            })
          )
        ]);
        return `${connId}[${schemaStats.join(",")}|${overlayStats.join(",")}]`;
      })
    );
    parts.push(...connFingerprints);
  } catch {
    parts.push("s:missing");
  }

  return parts.join("|");
}

async function buildSemanticIndex(semanticLayerDir: string): Promise<SemanticIndex> {
  const byConnSource = new Map<string, SemanticSourceEntry>();
  const byConnTable = new Map<string, SemanticSourceEntry[]>();

  let connEntries;
  try {
    connEntries = await readdir(semanticLayerDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { byConnSource, byConnTable };
    }
    throw error;
  }

  const connDirs = connEntries
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.startsWith(".") &&
        !isTelemetryConnectionId(entry.name)
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  await Promise.all(
    connDirs.map(async (connDir) => {
      const connId = connDir.name;
      const connPath = path.join(semanticLayerDir, connId);
      const schemaDir = path.join(connPath, "_schema");
      const [schemaEntries, overlayEntries] = await Promise.all([
        readdir(schemaDir, { withFileTypes: true }).catch(() => []),
        readdir(connPath, { withFileTypes: true }).catch(() => [])
      ]);

      const overlayFileSet = new Set(
        overlayEntries
          .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml") && !entry.name.startsWith("."))
          .map((entry) => entry.name)
      );

      // Preload overlays for this connection in parallel
      const overlayMap = new Map<string, Record<string, unknown>>();
      await Promise.all(
        [...overlayFileSet].map(async (fileName) => {
          try {
            const parsed = await readCatalogYamlCached(path.join(connPath, fileName));
            overlayMap.set(fileName.slice(0, -".yaml".length), parsed);
          } catch {
            // Ignore unreadable overlay files; non-blocking static check
          }
        })
      );

      await Promise.all(
        schemaEntries
          .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml"))
          .map(async (schemaEntry) => {
            const schemaName = schemaEntry.name.slice(0, -".yaml".length);
            const schemaPath = path.join(schemaDir, schemaEntry.name);
            let schemaObj: Record<string, unknown>;
            try {
              schemaObj = await readCatalogYamlCached(schemaPath);
            } catch {
              return;
            }
            const tables = asRecord(schemaObj.tables);
            for (const [tableName, tableVal] of Object.entries(tables)) {
              const tableRec = asRecord(tableVal);
              const overlayRec = overlayMap.get(tableName) ?? {};
              const dimensions = extractNameSet(tableRec.columns);
              // Also include overlay dimensions if present
              for (const dim of extractNameSet(overlayRec.dimensions)) {
                dimensions.add(dim);
              }
              const measures = extractNameSet(
                Array.isArray(overlayRec.measures) ? overlayRec.measures : tableRec.measures
              );
              const segments = extractNameSet(
                Array.isArray(overlayRec.segments) ? overlayRec.segments : tableRec.segments
              );

              const sourceName = `${schemaName}.${tableName}`;
              const entry: SemanticSourceEntry = {
                connection: connId,
                schema: schemaName,
                table: tableName,
                source: sourceName,
                measures,
                dimensions,
                segments
              };
              byConnSource.set(`${connId}::${sourceName}`, entry);
              const tableKey = `${connId}::${tableName}`;
              const existing = byConnTable.get(tableKey) ?? [];
              existing.push(entry);
              byConnTable.set(tableKey, existing);
            }
          })
      );
    })
  );

  return { byConnSource, byConnTable };
}

function resolveSemanticSource(
  index: SemanticIndex,
  connection: string | undefined,
  source: string | undefined
): SemanticSourceEntry | undefined {
  const conn = connection?.trim();
  const src = source?.trim();
  if (!conn || !src) return undefined;
  const direct = index.byConnSource.get(`${conn}::${src}`);
  if (direct) return direct;
  const byTable = index.byConnTable.get(`${conn}::${src}`);
  if (byTable && byTable.length === 1) return byTable[0];
  return undefined;
}

function evaluateMetricBindings(
  metrics: MetricItem[],
  semanticIndex: SemanticIndex
): MetricHealthIssue[] {
  const issues: MetricHealthIssue[] = [];

  for (const metric of metrics) {
    const binding = metric.binding;
    if (binding.status === "unbound") continue;

    const conn = binding.connection?.trim();
    const src = binding.source?.trim();
    const resolvedSource = resolveSemanticSource(semanticIndex, conn, src);

    if (!resolvedSource) {
      const target = conn && src ? `${conn}/${src}` : src || conn || "(未填写)";
      issues.push({
        metricId: metric.id,
        code: "METRIC_SOURCE_MISSING",
        severity: "warning",
        message: `指标引用的数据源 ${target} 在 semantic-layer 中不存在或已被重命名。`,
        target
      });
      continue;
    }

    if (binding.measure_ref?.trim()) {
      const ref = binding.measure_ref.trim();
      if (!matchesFieldRef(ref, resolvedSource.measures, resolvedSource)) {
        issues.push({
          metricId: metric.id,
          code: "METRIC_MEASURE_REF_BROKEN",
          severity: "warning",
          message: `指标引用的度量 ${ref} 在数据源 ${resolvedSource.connection}/${resolvedSource.source} 中不存在。`,
          target: ref
        });
      }
    }

    for (const seg of binding.default_segments ?? []) {
      const trimmedSeg = seg.trim();
      if (!trimmedSeg) continue;
      if (!matchesFieldRef(trimmedSeg, resolvedSource.segments, resolvedSource)) {
        issues.push({
          metricId: metric.id,
          code: "METRIC_SEGMENT_BROKEN",
          severity: "warning",
          message: `指标引用的默认过滤段 ${trimmedSeg} 在数据源 ${resolvedSource.connection}/${resolvedSource.source} 中不存在。`,
          target: trimmedSeg
        });
      }
    }

    if (binding.default_time_dimension?.trim()) {
      const td = binding.default_time_dimension.trim();
      if (!matchesFieldRef(td, resolvedSource.dimensions, resolvedSource)) {
        issues.push({
          metricId: metric.id,
          code: "METRIC_DIMENSION_BROKEN",
          severity: "warning",
          message: `指标引用的默认时间维度 ${td} 在数据源 ${resolvedSource.connection}/${resolvedSource.source} 中不存在。`,
          target: td
        });
      }
    }

    for (const dim of binding.allowed_dimensions ?? []) {
      const trimmedDim = dim.trim();
      if (!trimmedDim) continue;
      if (!matchesFieldRef(trimmedDim, resolvedSource.dimensions, resolvedSource)) {
        issues.push({
          metricId: metric.id,
          code: "METRIC_DIMENSION_BROKEN",
          severity: "warning",
          message: `指标引用的允许维度 ${trimmedDim} 在数据源 ${resolvedSource.connection}/${resolvedSource.source} 中不存在。`,
          target: trimmedDim
        });
      }
    }
  }

  return issues;
}

function evaluateSynonymConflicts(metrics: MetricItem[]): MetricHealthIssue[] {
  // Only `certified` metrics participate in synonym/display_name conflict checks.
  const certifiedMetrics = metrics.filter((m) => m.governance.status === "certified");
  const termOwners = new Map<string, Array<{ metricId: string; rawTerm: string }>>();

  for (const metric of certifiedMetrics) {
    const seenInMetric = new Set<string>();
    const rawTerms = [metric.display_name, ...(metric.synonyms ?? [])];
    for (const raw of rawTerms) {
      const norm = normalizeTerm(raw);
      if (!norm || seenInMetric.has(norm)) continue;
      seenInMetric.add(norm);
      const list = termOwners.get(norm) ?? [];
      list.push({ metricId: metric.id, rawTerm: raw.trim() });
      termOwners.set(norm, list);
    }
  }

  const issues: MetricHealthIssue[] = [];
  for (const [, owners] of termOwners.entries()) {
    if (owners.length < 2) continue;
    for (const owner of owners) {
      const others = owners
        .filter((o) => o.metricId !== owner.metricId)
        .map((o) => o.metricId)
        .sort();
      issues.push({
        metricId: owner.metricId,
        code: "METRIC_SYNONYM_CONFLICT",
        severity: "warning",
        message: `已认证指标的名称/同义词「${owner.rawTerm}」与 ${others.join("、")} 存在冲突。`,
        target: owner.rawTerm
      });
    }
  }

  return issues;
}

/**
 * Non-blocking static health check across `<contentRoot>/metrics/` and `<contentRoot>/semantic-layer/`.
 * Strictly read-only: never writes to semantic-layer or blocks publish-coordinator.
 */
export async function checkMetricCatalogHealth(projectRootArg?: string): Promise<MetricHealthReport> {
  const projectRoot = projectRootArg ?? (await resolveProjectRoot());
  const [metricsDir, contentPaths] = await Promise.all([
    resolveMetricsDir(projectRoot),
    resolveContentPaths(projectRoot)
  ]);
  const semanticLayerDir = contentPaths.semanticLayer;

  const fingerprint = await computeFingerprint(metricsDir, semanticLayerDir);
  const cached = healthCache.get(projectRoot);
  if (cached && cached.fingerprint === fingerprint) {
    return cached.report;
  }

  const [catalog, semanticIndex] = await Promise.all([
    loadMetricCatalog(projectRoot),
    buildSemanticIndex(semanticLayerDir)
  ]);

  const report = summarizeMetricHealth(catalog.metrics, semanticIndex);
  healthCache.set(projectRoot, { fingerprint, report });
  return report;
}

/** Scoped callers cannot reuse a global report, even for synonym-only checks. */
export function scopedMetricHealth(metrics: MetricItem[], connections: import("./metrics.js").BindingOptionConnection[]) {
  const index:SemanticIndex = {byConnSource:new Map(),byConnTable:new Map()};
  for (const {connection,sources} of connections) {
    for (const s of sources) {
      index.byConnSource.set(connection+"::"+s.source, {
        connection,source:s.source,schema:s.schema,table:s.table,
        measures:new Set(s.measures.map(m=>m.name)),segments:new Set(s.segments.map(seg=>seg.name)),
        dimensions:new Set(s.dimensions)
      });
    }
  }
  return summarizeMetricHealth(metrics, index);
}

function summarizeMetricHealth(metrics: MetricItem[], semanticIndex: SemanticIndex) {
  const catalog = { metrics };
  const visible = metrics.filter(m => !("binding_restricted" in m));
  const bindingIssues = evaluateMetricBindings(visible, semanticIndex);
  for (const m of metrics) {
    if ("binding_restricted" in m) bindingIssues.push({ metricId: m.id, code: "METRIC_BINDING_UNVERIFIED",
      message: "来源范围未获授或无法核验，绑定健康状态未知", severity: "warning" });
  }
  const synonymIssues = evaluateSynonymConflicts(catalog.metrics);
  const issues = [...bindingIssues, ...synonymIssues].sort((a, b) => {
    const idCmp = a.metricId.localeCompare(b.metricId);
    if (idCmp !== 0) return idCmp;
    return a.code.localeCompare(b.code);
  });

  const brokenLinkMetrics = new Set<string>();
  const synonymConflictMetrics = new Set<string>();
  const anyIssueMetrics = new Set<string>();

  for (const issue of issues) {
    anyIssueMetrics.add(issue.metricId);
    if (BROKEN_LINK_CODES.has(issue.code)) {
      brokenLinkMetrics.add(issue.metricId);
    }
    if (issue.code === "METRIC_SYNONYM_CONFLICT") {
      synonymConflictMetrics.add(issue.metricId);
    }
  }

  const total = catalog.metrics.length;
  const certified = catalog.metrics.filter((m) => m.governance.status === "certified").length;
  const bound = catalog.metrics.filter((m) => m.binding.status === "bound").length;
  const healthy = Math.max(0, total - anyIssueMetrics.size);

  const report: MetricHealthReport = {
    checkedAt: new Date().toISOString(),
    summary: {
      total,
      certified,
      bound,
      healthy,
      brokenLink: brokenLinkMetrics.size,
      synonymConflict: synonymConflictMetrics.size
    },
    issues
  };

  return report;
}

/**
 * Build the semantic index before the WebUI/MCP listeners accept traffic so
 * the first health request does not pay the full cold-parse cost. Failures are
 * deliberately non-blocking: the health endpoint still reports accurately on
 * demand, and a missing/unreadable metrics root is a valid empty state.
 */
export async function prewarmMetricHealth(projectRootArg?: string): Promise<void> {
  try {
    await checkMetricCatalogHealth(projectRootArg);
  } catch {
    // Non-blocking by contract; the endpoint will retry on demand.
  }
}

export async function getMetricHealthMap(
  projectRootArg?: string
): Promise<Map<string, MetricHealthIssue[]>> {
  const report = await checkMetricCatalogHealth(projectRootArg);
  const byMetric = new Map<string, MetricHealthIssue[]>();
  for (const issue of report.issues) {
    const list = byMetric.get(issue.metricId) ?? [];
    list.push(issue);
    byMetric.set(issue.metricId, list);
  }
  return byMetric;
}

export function hasBrokenLinkIssue(issues: readonly MetricHealthIssue[] | undefined): boolean {
  if (!issues || issues.length === 0) return false;
  return issues.some((issue) => BROKEN_LINK_CODES.has(issue.code));
}
