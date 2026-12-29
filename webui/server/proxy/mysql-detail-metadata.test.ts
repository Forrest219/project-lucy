import { describe, expect, it } from "vitest";
import {
  verifyMysqlResultFields,
  verifyMysqlSessionProbe,
  verifyMysqlTableColumns
} from "./mysql-detail-metadata.js";

const row = (overrides: Record<number, string> = {}) => {
  const base = [
    "8.0.36",
    "MySQL Community Server - GPL",
    "6f9f0d0e-3b0a-11ee-9a6a-0242ac120002",
    "tblu",
    "",
    "+00:00",
    "utf8mb4",
    "utf8mb4_0900_ai_ci"
  ];
  return base.map((value, index) => overrides[index] ?? value);
};

describe("REQ-0267 MySQL session probe verification", () => {
  it.each([
    ["5.7.44", "MySQL Community Server (GPL)", 5, 7],
    ["8.0.36", "MySQL Community Server - GPL", 8, 0],
    ["8.4.3", "MySQL Community Server - GPL", 8, 4]
  ])("accepts MySQL %s in a matching database", (version, comment, major, minor) => {
    const result = verifyMysqlSessionProbe(
      [version, comment, "6f9f0d0e-3b0a-11ee-9a6a-0242ac120002", "tblu", "", "+00:00", "utf8mb4", "utf8mb4_0900_ai_ci"],
      "tblu",
      { timezone: "+00:00" }
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect({ major: result.probe.major, minor: result.probe.minor }).toEqual({ major, minor });
  });

  it.each([
    ["mariadb version", "10.11.6-MariaDB", "mariadb.org binary distribution"],
    ["doris version", "5.7.99-Doris", "MySQL Community Server - GPL"],
    ["starrocks version", "5.7.99-StarRocks", "MySQL Community Server - GPL"],
    ["missing MySQL release comment", "8.0.36", "Compatible Server"],
    ["old/fake version prefix", "5.5.5-10.11.6", "MySQL Community Server - GPL"]
  ])("rejects %s", (_name, version, comment) => {
    expect(verifyMysqlSessionProbe([version, comment, "6f9f0d0e-3b0a-11ee-9a6a-0242ac120002", "tblu", "", "+00:00", "utf8mb4", "utf8mb4_0900_ai_ci"], "tblu"))
      .toEqual({ ok: false, reason: "unsupported_server" });
  });

  it("rejects invalid/nil server UUID, database mismatch and incomplete session values", () => {
    expect(verifyMysqlSessionProbe(row({ 1: "MySQL Community Server", 2: "not-a-uuid" }), "tblu"))
      .toEqual({ ok: false, reason: "unsupported_server" });
    expect(verifyMysqlSessionProbe(row({ 1: "MySQL Community Server", 2: "00000000-0000-0000-0000-000000000000" }), "tblu"))
      .toEqual({ ok: false, reason: "unsupported_server" });
    expect(verifyMysqlSessionProbe(row({ 1: "MySQL Community Server", 3: "other" }), "tblu"))
      .toEqual({ ok: false, reason: "database_mismatch" });
    expect(verifyMysqlSessionProbe(row({ 1: "MySQL Community Server", 5: "", 6: "", 7: "" }), "tblu"))
      .toEqual({ ok: false, reason: "session_invalid" });
    expect(verifyMysqlSessionProbe([], "tblu")).toEqual({ ok: false, reason: "session_invalid" });
  });

  it("pairs Z/UTC configuration with UTC or +00:00 sessions and rejects offset mismatches", () => {
    expect(verifyMysqlSessionProbe(row({ 5: "+00:00" }), "tblu", { timezone: "Z" }).ok).toBe(true);
    expect(verifyMysqlSessionProbe(row({ 5: "+00:00" }), "tblu", { timezone: "+00:00" }).ok).toBe(true);
    expect(verifyMysqlSessionProbe(row({ 5: "UTC" }), "tblu", { timezone: "Z" }).ok).toBe(true);
    expect(verifyMysqlSessionProbe(row({ 5: "+00:00" }), "tblu", { timezone: "UTC" }).ok).toBe(true);
    expect(verifyMysqlSessionProbe(row({ 5: "+08:00" }), "tblu", { timezone: "+08:00" }).ok).toBe(true);
    expect(verifyMysqlSessionProbe(row({ 5: "-05:30" }), "tblu", { timezone: "-05:30" }).ok).toBe(true);
    expect(verifyMysqlSessionProbe(row({ 5: "+00:00" }), "tblu", { timezone: "+08:00" }))
      .toEqual({ ok: false, reason: "session_invalid", optionKey: "timezone" });
    expect(verifyMysqlSessionProbe(row({ 5: "+08:00" }), "tblu", { timezone: "Z" }))
      .toEqual({ ok: false, reason: "session_invalid", optionKey: "timezone" });
  });

  it("handles local/SYSTEM and absent configuration without silently accepting unknown zones", () => {
    // Without a client override the native session timezone is inherited.
    expect(verifyMysqlSessionProbe(row({ 5: "SYSTEM" }), "tblu").ok).toBe(true);
    expect(verifyMysqlSessionProbe(row({ 5: "SYSTEM" }), "tblu", { timezone: "local" }).ok).toBe(true);
    expect(verifyMysqlSessionProbe(row({ 5: "+00:00" }), "tblu").ok).toBe(true);
    expect(verifyMysqlSessionProbe(row({ 5: "SYSTEM" }), "tblu", { timezone: "Z" }))
      .toEqual({ ok: false, reason: "session_invalid", optionKey: "timezone" });
    expect(verifyMysqlSessionProbe(row({ 5: "SYSTEM" }), "tblu", { timezone: "+08:00" }))
      .toEqual({ ok: false, reason: "session_invalid", optionKey: "timezone" });
    expect(verifyMysqlSessionProbe(row({ 5: "Asia/Shanghai" }), "tblu", { timezone: "+08:00" }))
      .toEqual({ ok: false, reason: "session_invalid", optionKey: "timezone" });
    expect(verifyMysqlSessionProbe(row({ 5: "+08:00" }), "tblu", { timezone: "Asia/Shanghai" }))
      .toEqual({ ok: false, reason: "session_invalid", optionKey: "timezone" });
  });
});

const columns = [
  { name: "id", type: "number" as const, rawType: "int(11)", nullable: true },
  { name: "start_time", type: "time" as const, rawType: "date", nullable: true },
  { name: "month", type: "string" as const, rawType: "char(255)", nullable: true },
  { name: "app_name", type: "string" as const, rawType: "char(255)", nullable: true },
  { name: "dau", type: "number" as const, rawType: "decimal(10,5)", nullable: true }
];

const metadataRows = (patch: Record<string, unknown[]> = {}) => {
  const base: Array<[string, string, string, string, number | null, number | null, number | null, number | null, number]> = [
    ["id", "int", "int(11)", "YES", 10, 0, 0, null, 1],
    ["start_time", "date", "date", "YES", null, null, 0, null, 2],
    ["month", "char", "char(255)", "YES", null, null, 0, 255, 3],
    ["app_name", "char", "char(255)", "YES", null, null, 0, 255, 4],
    ["dau", "decimal", "decimal(10,5)", "YES", 10, 5, 0, null, 5]
  ];
  return base.map((row) => {
    const name = String(row[0]);
    const replaced = patch[name];
    return replaced ? [...replaced] : [...row];
  });
};

describe("REQ-0267 published structure verification", () => {
  it("accepts matching names, type families, precision, scale and nullability", () => {
    expect(verifyMysqlTableColumns({ publishedColumns: columns, metadataRows: metadataRows(), serverVersion: { major: 8, minor: 0 } }))
      .toEqual({ ok: true });
  });

  it("rejects missing columns, type conflicts, nullability and precision conflicts", () => {
    expect(verifyMysqlTableColumns({ publishedColumns: columns, metadataRows: metadataRows().slice(0, 4) }))
      .toEqual({ ok: false, reason: "column_missing" });
    expect(verifyMysqlTableColumns({
      publishedColumns: columns,
      metadataRows: metadataRows({ dau: ["dau", "varchar", "varchar(255)", "YES", null, null, 0, 255, 5] })
    })).toEqual({ ok: false, reason: "type_mismatch" });
    expect(verifyMysqlTableColumns({
      publishedColumns: columns,
      metadataRows: metadataRows({ month: ["month", "char", "char(255)", "NO", null, null, 0, 255, 3] })
    })).toEqual({ ok: false, reason: "nullable_mismatch" });
    expect(verifyMysqlTableColumns({
      publishedColumns: columns,
      metadataRows: metadataRows({ dau: ["dau", "decimal", "decimal(10,4)", "YES", 10, 4, 0, null, 5] })
    })).toEqual({ ok: false, reason: "precision_mismatch" });
    expect(verifyMysqlTableColumns({
      publishedColumns: columns,
      metadataRows: metadataRows({ month: ["month", "char", "char(64)", "YES", null, null, 0, 64, 3] })
    })).toEqual({ ok: false, reason: "precision_mismatch" });
  });

  it("allows omitted integer widths from 8.0.19 while retaining signedness and special widths", () => {
    const rows = metadataRows({ id: ["id", "int", "int", "YES", 10, 0, 0, null, 1] });
    expect(verifyMysqlTableColumns({ publishedColumns: columns, metadataRows: rows, serverVersion: { major: 8, minor: 4 } }))
      .toEqual({ ok: true });
    expect(verifyMysqlTableColumns({ publishedColumns: columns, metadataRows: rows, serverVersion: { major: 8, minor: 0 } }))
      .toEqual({ ok: false, reason: "precision_mismatch" });
    for (const patch of [18, 19, 36]) {
      const result = verifyMysqlTableColumns({
        publishedColumns: columns, metadataRows: rows, serverVersion: { major: 8, minor: 0, patch }
      });
      expect(result.ok).toBe(patch >= 19);
    }
    for (const [base, width, flags] of [["tinyint", 1, ""], ["int", 11, " unsigned zerofill"]] as const) {
      expect(verifyMysqlTableColumns({
        publishedColumns: [{ ...columns[0]!, rawType: base + "(" + width + ")" + flags }],
        metadataRows: [["id", base, base + flags, "YES", 10, 0, 0, null, 1]],
        serverVersion: { major: 8, minor: 4 }
      })).toEqual({ ok: false, reason: "precision_mismatch" });
    }
    const unsigned = metadataRows({ id: ["id", "int", "int(11) unsigned", "YES", 10, 0, 0, null, 1] });
    expect(verifyMysqlTableColumns({ publishedColumns: columns, metadataRows: unsigned, serverVersion: { major: 8, minor: 4 } }))
      .toEqual({ ok: false, reason: "precision_mismatch" });
  });
});

describe("REQ-0267 declared type compatibility", () => {
  it("accepts ENUM/SET value lists, JSON, charset suffixes and tinyint(1)", () => {
    const rows = [
      ["status", "enum", "enum('open','closed')", "YES", null, null, 0, 5, 1],
      ["tags", "set", "set('a','b')", "YES", null, null, 0, 3, 2],
      ["payload", "json", "json", "YES", null, null, 0, null, 3],
      ["name", "varchar", "varchar(64)", "YES", null, null, 0, 64, 4],
      ["flag", "tinyint", "tinyint(1)", "YES", 3, 0, 0, null, 5],
      ["count", "bigint", "bigint(20)", "YES", 20, 0, 0, null, 6]
    ];
    const published = [
      { name: "status", type: "string" as const, rawType: "enum('open','closed')", nullable: true },
      { name: "tags", type: "string" as const, rawType: "set('a','b')", nullable: true },
      { name: "payload", type: "string" as const, rawType: "json", nullable: true },
      { name: "name", type: "string" as const, rawType: "varchar(64) character set utf8mb4", nullable: true },
      { name: "flag", type: "number" as const, rawType: "tinyint(1)", nullable: true },
      { name: "count", type: "number" as const, rawType: "bigint(20)", nullable: true }
    ];
    expect(verifyMysqlTableColumns({ publishedColumns: published, metadataRows: rows, serverVersion: { major: 8, minor: 0 } }))
      .toEqual({ ok: true });
  });

  it("verifies configured connection charset against the session probe", () => {
    const probe = ["8.0.36", "MySQL Community Server - GPL", "6f9f0d0e-3b0a-11ee-9a6a-0242ac120002", "tblu", "", "+00:00", "utf8mb4", "utf8mb4_general_ci"];
    expect(verifyMysqlSessionProbe(probe, "tblu", { charset: "utf8mb4", timezone: "+00:00" }).ok).toBe(true);
    expect(verifyMysqlSessionProbe(probe, "tblu", { charset: "UTF8MB4_GENERAL_CI", timezone: "+00:00" }).ok).toBe(true);
    expect(verifyMysqlSessionProbe(probe, "tblu", { charset: "latin1", timezone: "+00:00" }))
      .toEqual({ ok: false, reason: "session_invalid", optionKey: "charset" });
  });
});

describe("REQ-0267 unsupported scalar types", () => {
  it.each([
    ["blob", "blob"],
    ["varbinary", "varbinary(32)"],
    ["bit", "bit(1)"]
  ])("rejects non-scalar mysql2 Buffer type %s before dispatch", (dataType, columnType) => {
    expect(verifyMysqlTableColumns({
      publishedColumns: [{ name: "payload", type: "string", rawType: "string", nullable: true }],
      metadataRows: [["payload", dataType, columnType, "YES", null, null, 0, null, 1]]
    })).toEqual({ ok: false, reason: "type_mismatch" });
  });
});

describe("REQ-0267 result metadata verification", () => {
  const projection = [{ column: "start_time", alias: "start_time" }, { column: "app_name", alias: "app_name" }];
  it("accepts exact ordered headers and compatible field types", () => {
    expect(verifyMysqlResultFields({
      fields: [{ name: "start_time", columnType: 0x0a }, { name: "app_name", columnType: 0xfd }],
      projection,
      publishedColumns: columns
    })).toEqual({ ok: true });
  });
  it("rejects column misalignment and type distortion", () => {
    expect(verifyMysqlResultFields({
      fields: [{ name: "app_name", columnType: 0xfd }, { name: "start_time", columnType: 0x0a }],
      projection,
      publishedColumns: columns
    })).toEqual({ ok: false, reason: "column_mismatch" });
    expect(verifyMysqlResultFields({
      fields: [{ name: "start_time", columnType: 0x03 }, { name: "app_name", columnType: 0xfd }],
      projection,
      publishedColumns: columns
    })).toEqual({ ok: false, reason: "type_mismatch" });
    expect(verifyMysqlResultFields({
      fields: [{ name: "start_time", columnType: 0x0a }],
      projection,
      publishedColumns: columns
    })).toEqual({ ok: false, reason: "column_mismatch" });
  });
});
