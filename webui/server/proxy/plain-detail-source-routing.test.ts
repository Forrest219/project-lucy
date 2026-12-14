import { describe, expect, it } from "vitest";
import { resolvePlainDorisDetailRoute } from "./plain-detail-source-routing.js";
import type { ConnectionInfo } from "../model.js";

const connection = (patch: Partial<ConnectionInfo> = {}): ConnectionInfo => ({
  id: "hive-1", driver: "mysql", engine: "mysql", wireProtocol: "mysql", database: "hive.dw",
  enabledTables: ["dm.orders"], schemas: ["dw", "dm"], ...patch
});

describe("published plain Doris source routing", () => {
  it.each(["hive.dm", "hive.dw"])("retains legacy mysql/catalog.database and source schema with default %s", (database) => {
    expect(resolvePlainDorisDetailRoute(connection({ database }), "dm.orders"))
      .toEqual({ status: "ok", kind: "external_catalog", catalog: "hive", schema: "dm" });
  });

  it("accepts a fully-qualified enabled source only in the configured catalog", () => {
    expect(resolvePlainDorisDetailRoute(connection({ enabledTables: ["hive.dm.orders"] }), "hive.dm.orders"))
      .toEqual({ status: "ok", kind: "external_catalog", catalog: "hive", schema: "dm" });
    expect(resolvePlainDorisDetailRoute(connection({ enabledTables: ["other.dm.orders"] }), "other.dm.orders"))
      .toEqual({ status: "unavailable", reason: "catalog_mismatch" });
  });

  it.each([
    { driver: "mysql", engine: "doris", wireProtocol: "mysql" as const },
    { driver: "doris", engine: "doris", wireProtocol: "mysql" as const },
    { driver: "mysql", engine: "apache-doris", wireProtocol: "mysql" as const }
  ])("routes an explicit native Doris connection without guessing the source from its default database", (patch) => {
    expect(resolvePlainDorisDetailRoute(connection({ ...patch, database: "chatbi" }), "dm.orders"))
      .toEqual({ status: "ok", kind: "native_doris", schema: "dm" });
  });

  it.each([
    { database: "chatbi", engine: "mysql" },
    { database: "chatbi", engine: undefined },
    { database: "hive.dw", engine: "starrocks" },
    { database: "hive.dw", engine: "postgres" },
    { database: "hive.dw", engine: "doris", driver: "postgres", wireProtocol: "mysql" as const },
    { database: "chatbi", engine: "doris", driver: undefined, wireProtocol: "mysql" as const },
    { database: "hive.dw", engine: "doris", wireProtocol: "postgres" as const },
    { database: "hive.dw", origin: "hive" as const }
  ])("does not infer unsupported backend capabilities from a name or mysql protocol alone: %j", (patch) => {
    expect(resolvePlainDorisDetailRoute(connection(patch), "dm.orders")).toEqual({ status: "not_applicable" });
  });

  it("requires exact enabled identity, not a table suffix or default database match", () => {
    expect(resolvePlainDorisDetailRoute(connection({ enabledTables: ["dw.orders", "orders"] }), "dm.orders"))
      .toEqual({ status: "unavailable", reason: "source_not_enabled" });
  });

  it.each(["orders", "dm.orders;DROP", "dm..orders", "`dm`.orders", "hive.dm.orders.extra"])("rejects ambiguous or unsafe physical identity %s", (table) => {
    expect(resolvePlainDorisDetailRoute(connection({ enabledTables: [table] }), table))
      .toEqual({ status: "unavailable", reason: "physical_source_invalid" });
  });

  it("does not turn malformed or three-part native scope into an implicit catalog switch", () => {
    expect(resolvePlainDorisDetailRoute(connection({ engine: "doris", database: "chatbi;sql" }), "dm.orders"))
      .toEqual({ status: "unavailable", reason: "connection_database_invalid" });
    expect(resolvePlainDorisDetailRoute(connection({ engine: "doris", database: "chatbi", enabledTables: ["internal.dm.orders"] }), "internal.dm.orders"))
      .toEqual({ status: "unavailable", reason: "physical_source_invalid" });
  });
});
