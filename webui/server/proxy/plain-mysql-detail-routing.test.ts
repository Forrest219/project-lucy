import { describe, expect, it } from "vitest";
import type { ConnectionInfo } from "../model.js";
import { classifyPlainMysqlConnectionFamily, resolvePlainMysqlDetailRoute } from "./plain-mysql-detail-routing.js";

const connection = (patch: Partial<ConnectionInfo> = {}): ConnectionInfo => ({
  id: "tblu",
  driver: "mysql",
  engine: "mysql",
  wireProtocol: "mysql",
  database: "tblu",
  enabledTables: ["tblu.qm_dau_weather_month"],
  schemas: ["tblu"],
  ...patch
});

describe("REQ-0267 plain MySQL connection family", () => {
  it("accepts driver-only and explicit engine=mysql single-database connections", () => {
    expect(classifyPlainMysqlConnectionFamily(connection(), { driver: "mysql" }))
      .toEqual({ status: "ok", database: "tblu" });
    expect(classifyPlainMysqlConnectionFamily(connection(), { driver: "mysql", engine: "mysql", wire_protocol: "mysql" }))
      .toEqual({ status: "ok", database: "tblu" });
  });

  it.each([
    { driver: "postgres" },
    { driver: "mysql", engine: "doris" },
    { driver: "mysql", engine: "starrocks" },
    { driver: "mysql", engine: "apache-doris" },
    { driver: "doris" }
  ])("leaves other drivers and explicit Doris/StarRocks on their existing route: %j", (raw) => {
    expect(classifyPlainMysqlConnectionFamily(connection(), raw)).toEqual({ status: "not_applicable" });
  });

  it.each([
    { driver: "mysql", engine: "mysql", dialect: "doris" },
    { driver: "mysql", engine: "doris", database_engine: "mysql" },
    { driver: "mysql", wire_protocol: "mysql", protocol: "postgres" },
    { driver: "mysql", engine: "not-mysql" },
    { driver: "mysql", protocol: "not-mysql" },
    { driver: "mysql", dialect: "postgres" },
    { driver: "mysql", engine: "postgres" },
    { driver: "mysql", database_engine: "clickhouse" }
  ])("treats driver=mysql with a conflicting engine signal as a config conflict: %j", (raw) => {
    expect(classifyPlainMysqlConnectionFamily(connection(), raw)).toEqual({ status: "unavailable", reason: "config_conflict" });
  });

  it("leaves Hive and legacy catalog.database scopes to their existing routes", () => {
    expect(classifyPlainMysqlConnectionFamily(connection({ origin: "hive" }), { driver: "mysql" }))
      .toEqual({ status: "not_applicable" });
    expect(classifyPlainMysqlConnectionFamily(connection({ database: "hive.dw" }), { driver: "mysql" }))
      .toEqual({ status: "not_applicable" });
  });

  it("rejects conflicting wire/engine signals without falling back", () => {
    expect(classifyPlainMysqlConnectionFamily(connection(), { driver: "mysql", wire_protocol: "postgres" }))
      .toEqual({ status: "unavailable", reason: "config_conflict" });
    expect(classifyPlainMysqlConnectionFamily(connection({ wireProtocol: "postgres" }), { driver: "mysql" }))
      .toEqual({ status: "unavailable", reason: "config_conflict" });
    expect(classifyPlainMysqlConnectionFamily(connection({ engine: "doris" }), { driver: "mysql" }))
      .toEqual({ status: "unavailable", reason: "config_conflict" });
  });

  it("requires a valid single database identifier and leaves unconfigured databases to the old path", () => {
    expect(classifyPlainMysqlConnectionFamily(connection({ database: undefined }), { driver: "mysql" }))
      .toEqual({ status: "not_applicable" });
    for (const database of ["bad-db", "a.b.c", "db;drop"]) {
      expect(classifyPlainMysqlConnectionFamily(connection({ database }), { driver: "mysql" }))
        .toEqual({ status: "unavailable", reason: "connection_database_invalid" });
    }
  });
});

describe("REQ-0267 plain MySQL detail route", () => {
  it("accepts the exact enabled database.table after publication", () => {
    expect(resolvePlainMysqlDetailRoute(connection(), "tblu.qm_dau_weather_month", { driver: "mysql" }))
      .toEqual({ status: "ok", database: "tblu", table: "qm_dau_weather_month", physicalTable: "tblu.qm_dau_weather_month" });
  });

  it("requires the configured single database and exact enabled identity", () => {
    expect(resolvePlainMysqlDetailRoute(connection(), "other.qm_dau_weather_month", { driver: "mysql" }))
      .toEqual({ status: "unavailable", reason: "source_not_enabled" });
    expect(resolvePlainMysqlDetailRoute(connection({ enabledTables: ["tblu.other"] }), "tblu.qm_dau_weather_month", { driver: "mysql" }))
      .toEqual({ status: "unavailable", reason: "source_not_enabled" });
    expect(resolvePlainMysqlDetailRoute(connection({ enabledTables: ["QM_DAU_WEATHER_MONTH", "qm_dau_weather_month"] }), "tblu.qm_dau_weather_month", { driver: "mysql" }))
      .toEqual({ status: "unavailable", reason: "source_not_enabled" });
  });

  it.each(["orders", "tblu.qm_dau_weather_month;drop", "tblu..table", "`tblu`.`t`", "tblu.a.b"])("rejects invalid physical identity %s", (table) => {
    expect(resolvePlainMysqlDetailRoute(connection({ enabledTables: [table] }), table, { driver: "mysql" }))
      .toEqual({ status: "unavailable", reason: "physical_source_invalid" });
  });

  it("keeps explicit Doris/StarRocks/other engines not applicable", () => {
    for (const raw of [{ driver: "mysql", engine: "doris" }, { driver: "mysql", engine: "starrocks" }, { driver: "postgres" }]) {
      expect(resolvePlainMysqlDetailRoute(connection(), "tblu.qm_dau_weather_month", raw))
        .toEqual({ status: "not_applicable" });
    }
  });
});
