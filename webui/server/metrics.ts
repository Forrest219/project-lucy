import { readdir } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  METRIC_DOMAIN_RE,
  METRIC_NAME_RE,
  parseMetricId,
  type MetricBindingStatus,
  type MetricGovernanceStatus,
  type MetricItemInput
} from "../shared/metric-schema.js";
import { actorIdFromRequest, requireOwnerForOps } from "./auth/guard.js";
import { readCatalogYaml } from "./catalog-yaml-cache.js";
import { checkMetricCatalogHealth, clearMetricHealthCache } from "./metric-checks.js";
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
import { isTelemetryConnectionId } from "./metric-telemetry.js";
import { resolveContentPaths } from "./paths.js";
import { resolveProjectRoot } from "./project.js";

import { legacyMetricCsvRows, METRIC_IMPORT_MAX_BYTES, normalizedMetricRows } from "./metric-import-request.js";
export { parseCsvMatrix } from "./metric-import-request.js";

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

export { isTelemetryConnectionId };

const TRAVERSAL_OR_CONTROL_RE = /[\u0000-\u001f\u007f/\\%]/;

function assertBindingOptionQuerySegment(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const hasTraversal = trimmed.includes("..") || TRAVERSAL_OR_CONTROL_RE.test(trimmed);
  if (hasTraversal) {
    throw new MetricStoreError(
      "METRIC_PATH_TRAVERSAL",
      `binding-options 参数 ${field} 含非法路径穿越或控制字符。`,
      400
    );
  }
  return trimmed;
}

/**
 * REQ-0253: optional metric context for `GET /api/metrics/binding-options`.
 * Callers that omit every parameter keep the legacy frontend behavior; when a
 * parameter is supplied it is validated so traversal/control characters never
 * reach file resolution.
 */
function readBindingOptionQueryValue(raw: unknown, field: string): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new MetricStoreError(
      "METRIC_SCHEMA_INVALID",
      `binding-options 参数 ${field} 必须为单个字符串。`,
      400
    );
  }
  return raw;
}

export function validateBindingOptionQuery(query: {
  metricId?: string;
  targetDomain?: string;
  targetName?: string;
}): { metricId?: string; targetDomain?: string; targetName?: string } {
  const out: { metricId?: string; targetDomain?: string; targetName?: string } = {};
  const metricId = assertBindingOptionQuerySegment(
    readBindingOptionQueryValue(query.metricId, "metricId"),
    "metricId"
  );
  if (metricId) {
    if (!parseMetricId(metricId)) {
      throw new MetricStoreError(
        "METRIC_SCHEMA_INVALID",
        "binding-options 参数 metricId 必须为合法的 <domain>.<name> 指标标识。",
        400
      );
    }
    out.metricId = metricId;
  }
  const targetDomain = assertBindingOptionQuerySegment(
    readBindingOptionQueryValue(query.targetDomain, "targetDomain"),
    "targetDomain"
  );
  if (targetDomain) {
    if (!METRIC_DOMAIN_RE.test(targetDomain) || targetDomain.includes("..")) {
      throw new MetricStoreError(
        "METRIC_SCHEMA_INVALID",
        "binding-options 参数 targetDomain 必须为合法的业务域标识。",
        400
      );
    }
    out.targetDomain = targetDomain;
  }
  const targetName = assertBindingOptionQuerySegment(
    readBindingOptionQueryValue(query.targetName, "targetName"),
    "targetName"
  );
  if (targetName) {
    if (!METRIC_NAME_RE.test(targetName) || targetName.includes("..")) {
      throw new MetricStoreError(
        "METRIC_SCHEMA_INVALID",
        "binding-options 参数 targetName 必须为合法的英文指标标识。",
        400
      );
    }
    out.targetName = targetName;
  }
  return out;
}

/**
 * Read-only scan of `<contentRoot>/semantic-layer/` via `catalog-yaml-cache.ts`.
 * Never mutates semantic assets or triggers KTX reload/publish.
 * On any unexpected error, degrades cleanly to `{ connections: [], degraded: true }`.
 * Internal telemetry connections are excluded (REQ-0253).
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
      .filter(
        (entry) =>
          entry.isDirectory() &&
          !entry.name.startsWith(".") &&
          !isTelemetryConnectionId(entry.name)
      )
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
  app.get<{
    Querystring: { metricId?: string; targetDomain?: string; targetName?: string };
  }>("/api/metrics/binding-options", async (request, reply) => {
    try {
      validateBindingOptionQuery(request.query ?? {});
      const projectRoot = await resolveProjectRoot();
      const data = await readBindingOptions(projectRoot);
      return reply.send({ ok: true, data });
    } catch (error) {
      return sendMetricError(reply, error);
    }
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
      clearMetricHealthCache();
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
      clearMetricHealthCache();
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
      clearMetricHealthCache();
      return reply.send({ ok: true, data: result });
    } catch (error) {
      return sendMetricError(reply, error);
    }
  });

  // 7. POST /api/metrics/import-csv — legacy CSV and normalized workbook rows.
  app.post<{ Body: unknown }>(
    "/api/metrics/import-csv",
    {
      bodyLimit: METRIC_IMPORT_MAX_BYTES,
      onRequest: async (request, reply) => {
        await requireOwnerForOps(request, reply, "仅管理员可批量导入指标");
      },
      errorHandler(error, _request, reply) {
        if ((error as { code?: string }).code === "FST_ERR_CTP_BODY_TOO_LARGE") {
          return reply.status(413).send({ ok: false, error: {
            code: "METRIC_IMPORT_LIMIT_EXCEEDED", message: "规范化导入请求超过 2 MiB，请拆分后导入。", detail: { limitKind: "jsonBytes" }
          } });
        }
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode && statusCode >= 400 && statusCode < 500) {
          return reply.status(statusCode).send({ ok: false, error: {
            code: "METRIC_SCHEMA_INVALID", message: "导入请求格式无效，请重新选择文件并预检。"
          } });
        }
        return sendMetricError(reply, error);
      }
    },
    async (request, reply) => {
      if (!(await requireOwnerForOps(request, reply, "仅管理员可批量导入指标"))) return;
      try {
        const body = asRecord(request.body);
        const allowedKeys = ["csv", "rows", "dryRun", "conflictPolicy", "allowPartial", "previewToken", "contextFingerprint"];
        if (!request.body || typeof request.body !== "object" || Array.isArray(request.body) ||
          Object.keys(body).some((key) => !allowedKeys.includes(key)) ||
          (body.dryRun !== undefined && typeof body.dryRun !== "boolean") ||
          (body.allowPartial !== undefined && typeof body.allowPartial !== "boolean") ||
          (body.conflictPolicy !== undefined && body.conflictPolicy !== "skip" && body.conflictPolicy !== "overwrite_draft_only") ||
          (body.previewToken !== undefined && (typeof body.previewToken !== "string" || !/^mi1:[a-f0-9]{64}$/.test(body.previewToken))) ||
          (body.contextFingerprint !== undefined && (typeof body.contextFingerprint !== "string" || body.contextFingerprint.length > 256))) {
          throw new MetricStoreError("METRIC_SCHEMA_INVALID", "导入请求的字段、策略或预检信息无效，请重新预检。", 400);
        }
        const hasRows = Object.hasOwn(body, "rows");
        const hasCsv = Object.hasOwn(body, "csv");
        if (hasRows === hasCsv || (hasRows && !Array.isArray(body.rows)) || (hasCsv && typeof body.csv !== "string")) {
          throw new MetricStoreError("METRIC_SCHEMA_INVALID", "请提交工作表规范化行或 CSV 文本中的一种，并重新预检。", 400);
        }
        if (Buffer.byteLength(JSON.stringify(body), "utf8") > METRIC_IMPORT_MAX_BYTES) {
          throw new MetricStoreError("METRIC_IMPORT_LIMIT_EXCEEDED", "规范化导入请求超过 2 MiB，请拆分后导入。", 413, { limitKind: "jsonBytes" });
        }
        const rows = hasRows ? normalizedMetricRows(body.rows as unknown[]) : legacyMetricCsvRows(body.csv as string);
        const dryRun = body.dryRun !== false;
        const conflictPolicy: MetricBulkUpsertPolicy = body.conflictPolicy === "overwrite_draft_only" ? "overwrite_draft_only" : "skip";
        const projectRoot = await resolveProjectRoot();
        try {
          const result = await bulkUpsertDraftMetrics(projectRoot, rows, {
            dryRun, conflictPolicy, actor: actorIdFromRequest(request), allowPartial: body.allowPartial === true,
            previewToken: body.previewToken as string | undefined, requirePreviewToken: hasRows,
            contextFingerprint: body.contextFingerprint as string | undefined
          });
          if (!dryRun) clearMetricHealthCache();
          return reply.send({ ok: true, data: result });
        } catch (error) {
          if (error instanceof MetricStoreError && error.code === "METRIC_IMPORT_WRITE_FAILED") clearMetricHealthCache();
          throw error;
        }
      } catch (error) {
        return sendMetricError(reply, error);
      }
    }
  );
}
