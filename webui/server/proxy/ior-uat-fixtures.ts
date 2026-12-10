/**
 * REQ-0219 UAT — minimal certified route / report template for IOR-03.
 * Active only when LUCY_AUDIT_TEST_FAULTS=1 and LUCY_IOR_UAT_FIXTURES=1.
 */
import { auditTestFaultsEnabled } from "./audit-test-faults.js";
import {
  PILOT_TEMPLATE_ID,
  registerCertifiedRoute,
  registerReportTemplate
} from "./certified-route.js";

const ROUTE_MYSQL = "ior_uat_superstore_orders";
const ROUTE_HIVE = "ior_uat_hive_orders";
const HIVE_CONN = "ior-uat-hive";
const SOURCE = "ior_uat_hive_orders_part";
const PART_DT = "2026-01-01";

export function registerIorUatFixtures(env: NodeJS.ProcessEnv = process.env): void {
  if (!auditTestFaultsEnabled(env) || env.LUCY_IOR_UAT_FIXTURES !== "1") return;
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
  registerReportTemplate({
    templateId: PILOT_TEMPLATE_ID,
    source: "superstore_orders",
    version: "ior-uat"
  });
}

export const IOR_UAT_ROUTE_IDS = { mysql: ROUTE_MYSQL, hive: ROUTE_HIVE } as const;
export const IOR_UAT_PILOT_TEMPLATE_ID = PILOT_TEMPLATE_ID;