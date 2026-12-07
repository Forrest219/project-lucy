import { OPS_EVIDENCE_CONNECTION_ID } from "./opsEvidence";
import type { ConnectionInfo } from "./types";

export type CatalogProtocol = "mysql" | "postgres" | "sqlserver" | "oracle" | "clickhouse" | "duckdb";

/** Mirrors `webui/server/live-catalog.ts` `resolveWireProtocol`. */
export function resolveWireProtocol(conn: ConnectionInfo): CatalogProtocol | "unknown" {
  if (
    conn.wireProtocol === "mysql" ||
    conn.wireProtocol === "postgres" ||
    conn.wireProtocol === "sqlserver" ||
    conn.wireProtocol === "oracle" ||
    conn.wireProtocol === "clickhouse" ||
    conn.wireProtocol === "duckdb"
  ) {
    return conn.wireProtocol;
  }
  const engine = (conn.engine ?? "").toLowerCase();
  if (engine === "starrocks" || engine === "doris" || engine.includes("mysql")) return "mysql";
  if (engine.includes("postgres")) return "postgres";
  if (engine.includes("sqlserver") || engine.includes("mssql")) return "sqlserver";
  if (engine.includes("oracle")) return "oracle";
  if (engine.includes("clickhouse")) return "clickhouse";
  if (engine.includes("duckdb")) return "duckdb";
  const driver = (conn.driver ?? "").toLowerCase();
  if (driver.includes("postgres")) return "postgres";
  if (driver.includes("mysql")) return "mysql";
  if (driver.includes("sqlserver") || driver.includes("mssql")) return "sqlserver";
  if (driver.includes("oracle")) return "oracle";
  if (driver.includes("clickhouse")) return "clickhouse";
  if (driver.includes("duckdb")) return "duckdb";
  return "unknown";
}

/** Mirrors `webui/server/live-tables.ts` `supportsTableList`. */
export function supportsTableList(protocol: CatalogProtocol | "unknown", driver?: string): boolean {
  // REQ-0191 D4 — SQLite discovers through a file direct read of sqlite_master.
  if ((driver ?? "").toLowerCase() === "sqlite") return true;
  return (
    protocol === "mysql" ||
    protocol === "postgres" ||
    protocol === "sqlserver" ||
    protocol === "clickhouse" ||
    protocol === "duckdb"
  );
}

/** Whether the connection card should render the discovery configuration strip. */
export function connectionShowsDiscoveryConfigStrip(conn: ConnectionInfo): boolean {
  return conn.id !== OPS_EVIDENCE_CONNECTION_ID;
}
