/**
 * REQ-0219 UAT — minimal certified route / report template for IOR-03 / IOR-15.
 * Active only when LUCY_AUDIT_TEST_FAULTS=1 and LUCY_IOR_UAT_FIXTURES=1.
 *
 * When `LUCY_IOR_UAT_FIXTURES_FILE` is also provided (test-only JSON manifest),
 * registers run-scoped marker routes/templates bound to `runId+caseId+armId`
 * so DBL can correlate exact SQL statements without altering normal objects.
 */
import { readFile } from "node:fs/promises";
import { auditTestFaultsEnabled } from "./audit-test-faults.js";
import {
  PILOT_TEMPLATE_ID,
  registerCertifiedRoute,
  registerReportTemplate
} from "./certified-route.js";

export const IOR_UAT_FIXTURES_FILE_ENV = "LUCY_IOR_UAT_FIXTURES_FILE";

const ROUTE_MYSQL = "ior_uat_superstore_orders";
const ROUTE_HIVE = "ior_uat_hive_orders";
const HIVE_CONN = "ior-uat-hive";
const SOURCE = "ior_uat_hive_orders_part";
const PART_DT = "2026-01-01";
const SAFE_OBJECT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,127}$/;

export interface IorRunScopedRouteFixture {
  routeId: string;
  source: string;
  query: Record<string, unknown>;
  version?: string;
  runId?: string;
  caseId?: string;
  armId?: string;
  marker?: string;
}

export interface IorRunScopedFixturesResult {
  registeredRoutes: string[];
  rejectedRoutes: Array<{ index: number; reason: string }>;
}

async function loadRunScopedFixtures(filePath: string): Promise<IorRunScopedFixturesResult> {
  const registeredRoutes: string[] = [];
  const rejectedRoutes: Array<{ index: number; reason: string }> = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(filePath, "utf8"));
  } catch (err) {
    rejectedRoutes.push({ index: -1, reason: `fixtures_file_read_failed:${err instanceof Error ? err.message : String(err)}` });
    return { registeredRoutes, rejectedRoutes };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    rejectedRoutes.push({ index: -1, reason: "fixtures_file_not_object" });
    return { registeredRoutes, rejectedRoutes };
  }
  const routes = (parsed as Record<string, unknown>).routes;
  if (!Array.isArray(routes)) return { registeredRoutes, rejectedRoutes };

  for (let i = 0; i < routes.length; i += 1) {
    const item = routes[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      rejectedRoutes.push({ index: i, reason: "route_entry_not_object" });
      continue;
    }
    const r = item as Record<string, unknown>;
    if (typeof r.routeId !== "string" || !SAFE_OBJECT_ID_RE.test(r.routeId)) {
      rejectedRoutes.push({ index: i, reason: "invalid_route_id" });
      continue;
    }
    if (typeof r.source !== "string" || !r.source.trim()) {
      rejectedRoutes.push({ index: i, reason: "invalid_source" });
      continue;
    }
    if (!r.query || typeof r.query !== "object" || Array.isArray(r.query)) {
      rejectedRoutes.push({ index: i, reason: "invalid_query" });
      continue;
    }
    registerCertifiedRoute({
      routeId: r.routeId,
      source: r.source.trim(),
      query: r.query as Record<string, unknown>,
      version: typeof r.version === "string" && r.version.trim() ? r.version.trim() : "ior-v043-run"
    });
    registeredRoutes.push(r.routeId);
  }
  return { registeredRoutes, rejectedRoutes };
}

export async function registerIorUatFixtures(env: NodeJS.ProcessEnv = process.env): Promise<IorRunScopedFixturesResult> {
  if (!auditTestFaultsEnabled(env) || env.LUCY_IOR_UAT_FIXTURES !== "1") {
    return { registeredRoutes: [], rejectedRoutes: [] };
  }
  registerCertifiedRoute({
    routeId: ROUTE_MYSQL,
    source: "superstore_orders",
    query: {
      connectionId: "demo-mysql",
      measures: ["superstore_orders.order_count"],
      dimensions: [{ field: "superstore_orders.region" }],
      limit: 5
    },
    version: "ior-uat"
  });
  registerCertifiedRoute({
    routeId: ROUTE_HIVE,
    source: SOURCE,
    query: {
      connectionId: HIVE_CONN,
      measures: [`${SOURCE}.order_count`],
      filters: [{ field: `${SOURCE}.dt`, op: "equals", value: PART_DT }],
      limit: 5
    },
    version: "ior-uat"
  });
  try {
    registerReportTemplate({
      templateId: PILOT_TEMPLATE_ID,
      source: "superstore_orders",
      version: "ior-uat"
    });
  } catch {
    // Already registered in the same process during tests.
  }

  const runScopedFile = env[IOR_UAT_FIXTURES_FILE_ENV]?.trim();
  if (runScopedFile) {
    return await loadRunScopedFixtures(runScopedFile);
  }
  return { registeredRoutes: [ROUTE_MYSQL, ROUTE_HIVE], rejectedRoutes: [] };
}

export const IOR_UAT_ROUTE_IDS = { mysql: ROUTE_MYSQL, hive: ROUTE_HIVE } as const;
export const IOR_UAT_PILOT_TEMPLATE_ID = PILOT_TEMPLATE_ID;
