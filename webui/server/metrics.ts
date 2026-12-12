import { readdir } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  suggestMetricName,
  type MetricBindingStatus,
  type MetricGovernanceStatus,
  type MetricItemInput
} from "../shared/metric-schema.js";
import { actorIdFromRequest, requireOwnerForOps } from "./auth/guard.js";
import { readCatalogYaml } from "./catalog-yaml-cache.js";
import { checkMetricCatalogHealth, clearMetricChecksCache } from "./metric-checks.js";
import {
  bulkUpsertDraftMetrics,
  createMetric,
  deleteMetric,
  getMetricById,
  loadMetricCatalog,
  MetricStoreError,
  updateMetric,
  type MetricBulkUpsertPolicy
} from "./metric-store.js";
import { resolveContentPaths } from "./paths.js";
import { resolveProjectRoot } from "./project.js";

const CSV_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB
const CSV_MAX_ROWS = 500;

export type BindingOptionSource = {
  source: string;
  schema: string;
  table: string;
  measures: Array<{ name: string; expr?: string; description?: string }>;
  dimensions: string[];
  timeDimensions: string[];
  segments: Array<{ name: string; description?: string }>;
};

export type BindingOptionConnection = {
  connection: string;
  sources: BindingOptionSource[];
};

export type BindingOptionsResponse = {
  connections: BindingOptionConnection[];
  degraded: boolean;
  message?: string;
};

function sendMetricError(reply: FastifyReply, error: unknown) {
  if (error instanceof MetricStoreError) {
    return reply.status(error.statusCode).send({
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.detail !== undefined ? { detail: error.detail } : {})
      }
    });
  }
  return reply.status(500).send({
    ok: false,
    error: {
      code: "METRIC_INTERNAL_ERROR",
      message: error instanceof Error ? error.message : String(error)
    }
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function extractMeasureOptions(raw: unknown): Array<{ name: string; expr?: string; description?: string }> {
  if (!Array.isArray(raw)) return [];
  const items: Array<{ name: string; expr?: string; description?: string }> = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) continue;
    items.push({
      name,
      ...(typeof rec.expr === "string" && rec.expr.trim() ? { expr: rec.expr.trim() } : {}),
      ...(typeof rec.description === "string" && rec.description.trim()
        ? { description: rec.description.trim() }
        : {})
    });
  }
  return items;
}

function extractSegmentOptions(raw: unknown): Array<{ name: string; description?: string }> {
  if (!Array.isArray(raw)) return [];
  const items: Array<{ name: string; description?: string }> = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) continue;
    items.push({
      name,
      ...(typeof rec.description === "string" && rec.description.trim()
        ? { description: rec.description.trim() }
        : {})
    });
  }
  return items;
}

/**
 * Read-only scan of `<contentRoot>/semantic-layer/` via `catalog-yaml-cache.ts`.
 * Never mutates semantic assets or triggers KTX reload/publish.
 * On any unexpected error, degrades cleanly to `{ connections: [], degraded: true }`.
 */
export async function readBindingOptions(projectRoot: string): Promise<BindingOptionsResponse> {
  try {
    const paths = await resolveContentPaths(projectRoot);
    const semanticRoot = paths.semanticLayer;
    let connEntries;
    try {
      connEntries = await readdir(semanticRoot, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { connections: [], degraded: false };
      }
      throw error;
    }

    const connections: BindingOptionConnection[] = [];
    const connDirs = connEntries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const connDir of connDirs) {
      const connId = connDir.name;
      const connPath = path.join(semanticRoot, connId);
      const schemaDir = path.join(connPath, "_schema");
      const schemaEntries = await readdir(schemaDir, { withFileTypes: true }).catch(() => []);
      const overlayEntries = await readdir(connPath, { withFileTypes: true }).catch(() => []);
      const overlayFileSet = new Set(
        overlayEntries
          .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml") && !entry.name.startsWith("."))
          .map((entry) => entry.name)
      );

      const sources: BindingOptionSource[] = [];
      for (const schemaEntry of schemaEntries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!schemaEntry.isFile() || !schemaEntry.name.endsWith(".yaml")) continue;
        const schemaName = schemaEntry.name.slice(0, -".yaml".length);
        const schemaPath = path.join(schemaDir, schemaEntry.name);
        let schemaObj: Record<string, unknown>;
        try {
          schemaObj = asRecord(await readCatalogYaml(schemaPath, { json: true }));
        } catch {
          continue;
        }
        const tables = asRecord(schemaObj.tables);
        for (const [tableName, tableVal] of Object.entries(tables).sort(([a], [b]) =>
          a.localeCompare(b)
        )) {
          const tableRec = asRecord(tableVal);
          let overlayRec: Record<string, unknown> = {};
          if (overlayFileSet.has(`${tableName}.yaml`)) {
            try {
              overlayRec = asRecord(
                await readCatalogYaml(path.join(connPath, `${tableName}.yaml`), { json: true })
              );
            } catch {
              overlayRec = {};
            }
          }

          const cols = Array.isArray(tableRec.columns) ? tableRec.columns : [];
          const dimensions: string[] = [];
          const timeDimensions: string[] = [];
          for (const col of cols) {
            const colRec = asRecord(col);
            const colName = typeof colRec.name === "string" ? colRec.name.trim() : "";
            if (!colName) continue;
            dimensions.push(colName);
            if (colRec.type === "time") {
              timeDimensions.push(colName);
            }
          }

          const measures = extractMeasureOptions(
            Array.isArray(overlayRec.measures) ? overlayRec.measures : tableRec.measures
          );
          const segments = extractSegmentOptions(
            Array.isArray(overlayRec.segments) ? overlayRec.segments : tableRec.segments
          );

          sources.push({
            source: `${schemaName}.${tableName}`,
            schema: schemaName,
            table: tableName,
            measures,
            dimensions,
            timeDimensions,
            segments
          });
        }
      }

      if (sources.length > 0) {
        connections.push({ connection: connId, sources });
      }
    }

    return { connections, degraded: false };
  } catch (error) {
    return {
      connections: [],
      degraded: true,
      message: `语义层绑定候选项暂不可用（${error instanceof Error ? error.message : String(error)}），仍可手填或保存纯口径草稿。`
    };
  }
}

/**
 * Minimal RFC-4180 CSV parser supporting quoted fields, embedded commas/newlines,
 * escaped double quotes (`""`), and UTF-8 BOM stripping.
 */
export function parseCsvMatrix(csvText: string): string[][] {
  const cleaned = csvText.startsWith("\uFEFF") ? csvText.slice(1) : csvText;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Drop completely empty trailing lines.
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

const CSV_HEADER_MAP: Record<string, string> = {
  "指标名称": "display_name",
  display_name: "display_name",
  "英文标识": "name",
  name: "name",
  "业务域": "domain",
  domain: "domain",
  "同义词": "synonyms",
  synonyms: "synonyms",
  "口径说明": "description",
  description: "description",
  "业务公式": "business_formula",
  business_formula: "business_formula",
  "负责人": "owner",
  owner: "owner",
  "单位": "unit",
  unit: "unit"
};

function parseMetricCsvRows(csvText: string): {
  error?: { code: string; message: string; statusCode: number };
  rows: Array<{
    row: number;
    input?: MetricItemInput;
    parseError?: string;
    rawDisplayName?: string;
    rawDomain?: string;
  }>;
} {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length === 0) {
    return {
      error: { code: "METRIC_CSV_EMPTY", message: "CSV 内容为空，请先上传或粘贴包含表头的数据。", statusCode: 400 },
      rows: []
    };
  }

  const headerRow = matrix[0]!.map((h) => h.trim());
  const columnKeys = headerRow.map((h) => CSV_HEADER_MAP[h] ?? CSV_HEADER_MAP[h.toLowerCase()] ?? "");
  const hasDisplayName = columnKeys.includes("display_name");
  const hasDomain = columnKeys.includes("domain");
  const hasDescription = columnKeys.includes("description");
  const hasOwner = columnKeys.includes("owner");
  if (!hasDisplayName || !hasDomain || !hasDescription || !hasOwner) {
    return {
      error: {
        code: "METRIC_CSV_HEADER_INVALID",
        message: "CSV 缺少必填表头列（需至少包含：指标名称、业务域、口径说明、负责人）。",
        statusCode: 400
      },
      rows: []
    };
  }

  const dataRows = matrix.slice(1);
  if (dataRows.length === 0) {
    return {
      error: { code: "METRIC_CSV_EMPTY", message: "CSV 中没有可导入的数据行。", statusCode: 400 },
      rows: []
    };
  }
  if (dataRows.length > CSV_MAX_ROWS) {
    return {
      error: {
        code: "METRIC_CSV_TOO_MANY_ROWS",
        message: `单次 CSV 导入最多支持 ${CSV_MAX_ROWS} 行，当前共 ${dataRows.length} 行，请分批导入。`,
        statusCode: 413
      },
      rows: []
    };
  }

  const parsed = dataRows.map((cells, idx) => {
    const rowNumber = idx + 2; // 1-based including header
    const record: Record<string, string> = {};
    for (let c = 0; c < columnKeys.length; c += 1) {
      const key = columnKeys[c];
      if (!key) continue;
      record[key] = (cells[c] ?? "").trim();
    }

    const displayName = record.display_name ?? "";
    const domain = record.domain ?? "";
    const rawName = record.name ?? "";
    const name = rawName || suggestMetricName(displayName, `metric_${rowNumber}`);
    const synonyms = record.synonyms
      ? record.synonyms
          .split(/[、,，;；|/]/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    const input: MetricItemInput = {
      name,
      display_name: displayName,
      domain,
      synonyms,
      description: record.description ?? "",
      ...(record.business_formula ? { business_formula: record.business_formula } : {}),
      ...(record.unit ? { unit: record.unit } : {}),
      governance: {
        status: "draft",
        owner: record.owner ?? ""
      },
      binding: {
        status: "unbound"
      }
    };

    return {
      row: rowNumber,
      input,
      rawDisplayName: displayName,
      rawDomain: domain
    };
  });

  return { rows: parsed };
}

export function registerMetricRoutes(app: FastifyInstance): void {
  // 1. GET /api/metrics — list & filter metrics (Admin & Ops read)
  app.get<{
    Querystring: {
      domain?: string;
      status?: string;
      bindingStatus?: string;
      q?: string;
    };
  }>("/api/metrics", async (request, reply) => {
    try {
      const projectRoot = await resolveProjectRoot();
      const catalog = await loadMetricCatalog(projectRoot);

      const domainFilter = request.query.domain?.trim() || "";
      const statusFilter = request.query.status?.trim() as MetricGovernanceStatus | "" | undefined;
      const bindingFilter = request.query.bindingStatus?.trim() as MetricBindingStatus | "" | undefined;
      const q = request.query.q?.trim().toLowerCase() || "";

      const counts = {
        total: catalog.metrics.length,
        certified: catalog.metrics.filter((m) => m.governance.status === "certified").length,
        bound: catalog.metrics.filter((m) => m.binding.status === "bound").length
      };

      let items = catalog.metrics;
      if (domainFilter) {
        items = items.filter((m) => m.domain === domainFilter);
      }
      if (statusFilter) {
        items = items.filter((m) => m.governance.status === statusFilter);
      }
      if (bindingFilter) {
        items = items.filter((m) => m.binding.status === bindingFilter);
      }
      if (q) {
        items = items.filter((m) => {
          const haystacks = [
            m.id,
            m.name,
            m.display_name,
            m.domain,
            m.description,
            m.business_formula ?? "",
            m.governance.owner,
            ...m.synonyms
          ];
          return haystacks.some((h) => h.toLowerCase().includes(q));
        });
      }

      return reply.send({
        ok: true,
        data: {
          items,
          domains: catalog.domains,
          counts,
          errors: catalog.errors
        }
      });
    } catch (error) {
      return sendMetricError(reply, error);
    }
  });

  // 2. GET /api/metrics/binding-options — read-only semantic-layer options (Admin & Ops read)
  app.get("/api/metrics/binding-options", async (_request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const data = await readBindingOptions(projectRoot);
    return reply.send({ ok: true, data });
  });

  // 2b. GET /api/metrics/health — non-blocking static link & synonym health check (Admin & Ops read)
  app.get("/api/metrics/health", async (_request, reply) => {
    try {
      const projectRoot = await resolveProjectRoot();
      const data = await checkMetricCatalogHealth(projectRoot);
      return reply.send({ ok: true, data });
    } catch (error) {
      return sendMetricError(reply, error);
    }
  });

  // 3. GET /api/metrics/:id — single metric detail (Admin & Ops read)
  app.get<{ Params: { id: string } }>("/api/metrics/:id", async (request, reply) => {
    try {
      const projectRoot = await resolveProjectRoot();
      const item = await getMetricById(projectRoot, request.params.id);
      if (!item) {
        return reply.status(404).send({
          ok: false,
          error: {
            code: "METRIC_NOT_FOUND",
            message: `未找到指标 "${request.params.id}"`
          }
        });
      }
      return reply.send({ ok: true, data: { item } });
    } catch (error) {
      return sendMetricError(reply, error);
    }
  });

  // 4. POST /api/metrics — create metric (Admin write only)
  app.post<{
    Body: MetricItemInput & { domain_display_name?: string };
  }>("/api/metrics", async (request, reply) => {
    if (!(await requireOwnerForOps(request, reply, "仅管理员可新建或编辑指标"))) return;
    try {
      const projectRoot = await resolveProjectRoot();
      const { domain_display_name, ...metricInput } = request.body ?? ({} as MetricItemInput & { domain_display_name?: string });
      const item = await createMetric(projectRoot, metricInput, {
        domainDisplayName: domain_display_name,
        actor: actorIdFromRequest(request)
      });
      clearMetricChecksCache();
      return reply.status(201).send({ ok: true, data: { item } });
    } catch (error) {
      return sendMetricError(reply, error);
    }
  });

  // 5. PUT /api/metrics/:id — update metric / cross-domain move (Admin write only)
  app.put<{
    Params: { id: string };
    Body: MetricItemInput & { domain_display_name?: string };
  }>("/api/metrics/:id", async (request, reply) => {
    if (!(await requireOwnerForOps(request, reply, "仅管理员可新建或编辑指标"))) return;
    try {
      const projectRoot = await resolveProjectRoot();
      const { domain_display_name, ...metricInput } = request.body ?? ({} as MetricItemInput & { domain_display_name?: string });
      const item = await updateMetric(projectRoot, request.params.id, metricInput, {
        domainDisplayName: domain_display_name,
        actor: actorIdFromRequest(request)
      });
      clearMetricChecksCache();
      return reply.send({ ok: true, data: { item } });
    } catch (error) {
      return sendMetricError(reply, error);
    }
  });

  // 6. DELETE /api/metrics/:id — delete metric (Admin write only; retains empty domain file)
  app.delete<{ Params: { id: string } }>("/api/metrics/:id", async (request, reply) => {
    if (!(await requireOwnerForOps(request, reply, "仅管理员可删除指标"))) return;
    try {
      const projectRoot = await resolveProjectRoot();
      const result = await deleteMetric(projectRoot, request.params.id);
      clearMetricChecksCache();
      return reply.send({ ok: true, data: result });
    } catch (error) {
      return sendMetricError(reply, error);
    }
  });

  // 7. POST /api/metrics/import-csv — bulk import draft metrics (Admin write only)
  app.post<{
    Body: {
      csv?: string;
      dryRun?: boolean;
      conflictPolicy?: MetricBulkUpsertPolicy;
    };
  }>(
    "/api/metrics/import-csv",
    { bodyLimit: CSV_MAX_BYTES },
    async (request: FastifyRequest<{ Body: { csv?: string; dryRun?: boolean; conflictPolicy?: MetricBulkUpsertPolicy } }>, reply) => {
      if (!(await requireOwnerForOps(request, reply, "仅管理员可批量导入指标"))) return;
      try {
        const body = request.body ?? {};
        const csv = typeof body.csv === "string" ? body.csv : "";
        if (Buffer.byteLength(csv, "utf8") > CSV_MAX_BYTES) {
          return reply.status(413).send({
            ok: false,
            error: {
              code: "METRIC_CSV_TOO_LARGE",
              message: "CSV 文件超过 2 MiB 上限，请拆分后导入。"
            }
          });
        }

        const parsed = parseMetricCsvRows(csv);
        if (parsed.error) {
          return reply.status(parsed.error.statusCode).send({
            ok: false,
            error: {
              code: parsed.error.code,
              message: parsed.error.message
            }
          });
        }

        const dryRun = body.dryRun !== false;
        const conflictPolicy: MetricBulkUpsertPolicy =
          body.conflictPolicy === "overwrite_draft_only" ? "overwrite_draft_only" : "skip";

        const projectRoot = await resolveProjectRoot();
        const result = await bulkUpsertDraftMetrics(projectRoot, parsed.rows, {
          dryRun,
          conflictPolicy,
          actor: actorIdFromRequest(request)
        });
        if (!dryRun) {
          clearMetricChecksCache();
        }

        return reply.send({ ok: true, data: result });
      } catch (error) {
        return sendMetricError(reply, error);
      }
    }
  );
}
