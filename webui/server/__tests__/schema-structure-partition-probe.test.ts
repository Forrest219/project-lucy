/**
 * REQ-0222 Task 2 — partition probe wired into the「读取表结构」preview (SC-03 / SC-04).
 *
 * The probe runs after the column read, one table at a time, under its own budget; the candidate
 * Manifest carries `partition_keys` and keeps old evidence when a probe fails.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import type { MetadataChannel } from "../metadata-channel";
import type { ConnectionInfo } from "../model";
import { previewSchemaStructure, readSchemaColumns } from "../schema-structure";
import {
  CALL_BUDGET_MS,
  PARTITION_PROBE_BUDGET_MS,
  PARTITION_PROBE_STATEMENT_TIMEOUT_MS,
  probePartitionProfiles
} from "../schema-structure-batch";
import type { SqlResult } from "../ktx";

const fixtures = path.join(__dirname, "fixtures", "doris-show-create");
const ddl = (name: string) => readFileSync(path.join(fixtures, `${name}.sql`), "utf8");

const catalogConn: ConnectionInfo = {
  id: "doris-ext",
  driver: "mysql",
  engine: "mysql",
  wireProtocol: "mysql",
  database: "hive.dw",
  schemas: ["dw"],
  enabledTables: []
};
const plainMysqlConn: ConnectionInfo = { ...catalogConn, id: "plain", database: undefined };

const registry = { connectionId: "doris-ext", manifests: [] };

type TableSpec = {
  columns?: number;
  /** DDL answered by SHOW CREATE TABLE; Error → driver failure. */
  ddl?: string | Error;
  /** Column probes refuse (table becomes a rejection). */
  unreadable?: boolean;
};

type Call = { sql: string; timeoutMs: number; at: number };

/** Fake direct channel over a Doris external catalog; every statement advances `clock`. */
function catalogChannel(
  tables: Record<string, TableSpec>,
  clock: { now: number; columnCostMs?: number; probeCostMs?: number },
  hooks: { onProbe?: (table: string) => void } = {}
) {
  const calls: Call[] = [];
  let inflight = 0;
  let maxInflight = 0;
  const tableOf = (sql: string) => /`([^`]+)`$/.exec(sql)?.[1] ?? "";
  const channel: MetadataChannel = {
    async run(sql, options) {
      calls.push({ sql, timeoutMs: options.timeoutMs, at: clock.now });
      inflight += 1;
      maxInflight = Math.max(maxInflight, inflight);
      try {
        const table = tableOf(sql);
        const spec = tables[table];
        if (sql.startsWith("SHOW CREATE TABLE")) {
          clock.now += Math.min(clock.probeCostMs ?? 1, options.timeoutMs);
          hooks.onProbe?.(table);
          if ((clock.probeCostMs ?? 1) >= options.timeoutMs) {
            throw new Error(`Catalog connection/query timed out after ${options.timeoutMs}ms`);
          }
          if (!spec || spec.ddl instanceof Error) throw spec?.ddl ?? new Error("Unknown table");
          return { rows: [[table, spec.ddl ?? ""]], truncated: false };
        }
        clock.now += clock.columnCostMs ?? 1;
        if (!spec || spec.unreadable) throw new Error(`Unknown table '${table}'`);
        const rows = Array.from({ length: spec.columns ?? 2 }, (_, index) => [
          `c${index}`,
          "bigint",
          "YES",
          "",
          ""
        ]);
        return { rows, truncated: false };
      } finally {
        inflight -= 1;
      }
    },
    close: vi.fn()
  };
  return { channel, calls, maxInflight: () => maxInflight };
}

function previewOf(
  tables: string[],
  channel: MetadataChannel,
  clock: { now: number },
  extra: Partial<Parameters<typeof previewSchemaStructure>[3]> = {}
) {
  return previewSchemaStructure("/isolated", "doris-ext", "dw", {
    readConnectionsImpl: async () => [catalogConn],
    mode: "per-table",
    tables,
    callBudgetMs: CALL_BUDGET_MS,
    now: () => clock.now,
    openChannelImpl: async () => channel,
    sourceNameRegistry: registry,
    readSchemaManifestImpl: async () => null,
    ...extra
  });
}

function manifestTables(yaml: string): Record<string, Record<string, unknown>> {
  return (parse(yaml) as { tables: Record<string, Record<string, unknown>> }).tables;
}

function withoutPartitionKeys(yaml: string): unknown {
  const tables = manifestTables(yaml);
  return Object.fromEntries(
    Object.entries(tables).map(([name, { partition_keys: _ignored, ...rest }]) => [name, rest])
  );
}

describe("REQ-0222 frozen probe constants (SC-04)", () => {
  it("exports the independent probe budget and the per-statement timeout", () => {
    expect(PARTITION_PROBE_BUDGET_MS).toBe(10_000);
    expect(PARTITION_PROBE_STATEMENT_TIMEOUT_MS).toBe(8_000);
  });
});

describe("REQ-0222 candidate Manifest carries partition_keys (SC-03)", () => {
  it("partitioned → ordered keys, unpartitioned → [], non-Hive DDL → null", async () => {
    const clock = { now: 0 };
    const { channel } = catalogChannel(
      {
        detail_dt_hh: { ddl: ddl("hive-partitioned-two-level-dt-hh") },
        dim_plain: { ddl: ddl("hive-unpartitioned") },
        iceberg_table: { ddl: ddl("non-hive-iceberg-style") }
      },
      clock
    );
    const preview = await previewOf(["detail_dt_hh", "dim_plain", "iceberg_table"], channel, clock);
    const tables = manifestTables(preview.yaml);
    expect(tables.detail_dt_hh.partition_keys).toEqual([
      { name: "dt", position: 0, type: "string" },
      { name: "hh", position: 1, type: "string" }
    ]);
    expect(tables.dim_plain.partition_keys).toEqual([]);
    expect(tables.iceberg_table).toHaveProperty("partition_keys", null);
    expect(Object.keys(preview).sort()).toEqual(
      ["columnCount", "downgraded", "mapped", "namesOnly", "readable", "schema", "tableCount", "yaml"]
    );
  });

  it("plain MySQL connections issue no SHOW CREATE TABLE and write no partition_keys", async () => {
    const statements: string[] = [];
    const channel: MetadataChannel = {
      async run(sql) {
        statements.push(sql);
        if (sql.includes("LOWER(table_name) IN")) return { rows: [["orders"]], truncated: false };
        return { rows: [["orders", "id", "bigint", "NO", "PRI", ""]], truncated: false };
      },
      close: vi.fn()
    };
    const preview = await previewSchemaStructure("/isolated", "plain", "dw", {
      readConnectionsImpl: async () => [plainMysqlConn],
      tables: ["orders"],
      openChannelImpl: async () => channel,
      sourceNameRegistry: { connectionId: "plain", manifests: [] },
      readSchemaManifestImpl: async () => {
        throw new Error("must not read the old Manifest without probes");
      }
    });
    expect(statements.some((sql) => sql.startsWith("SHOW CREATE TABLE"))).toBe(false);
    expect(preview.yaml).not.toContain("partition_keys");
  });

  it("list-names on an external catalog issues no probe", async () => {
    const showImpl = vi.fn(
      async (_root: string, _connectionId: string, sql: string): Promise<SqlResult> => ({
        ok: true,
        exitCode: 0,
        stdout: "",
        stderr: "",
        latencyMs: 1,
        command: "mysql SHOW",
        args: [],
        json: { headers: ["Tables_in_dw"], rows: [["a"], ["b"]] }
      })
    );
    const preview = await previewSchemaStructure("/isolated", "doris-ext", "dw", {
      readConnectionsImpl: async () => [catalogConn],
      runCatalogShowImpl: showImpl,
      sourceNameRegistry: registry
    });
    expect(preview.namesOnly).toBe(true);
    expect(showImpl.mock.calls.every((call) => !String(call[2]).startsWith("SHOW CREATE TABLE"))).toBe(true);
    expect(preview.yaml).not.toContain("partition_keys");
  });
});

describe("REQ-0222 probes run after the column read, in order, one at a time (SC-04)", () => {
  it("every DESC precedes the first SHOW CREATE TABLE; probes follow table order; concurrency 1", async () => {
    const clock = { now: 0 };
    const spec = { ddl: ddl("hive-partitioned-single-dt") };
    const { channel, calls, maxInflight } = catalogChannel({ b: spec, a: spec, c: spec }, clock);
    await previewOf(["b", "a", "c"], channel, clock);
    const firstProbe = calls.findIndex((call) => call.sql.startsWith("SHOW CREATE TABLE"));
    expect(calls.slice(firstProbe).every((call) => call.sql.startsWith("SHOW CREATE TABLE"))).toBe(true);
    expect(calls.slice(firstProbe).map((call) => call.sql)).toEqual([
      "SHOW CREATE TABLE `hive`.`dw`.`b`",
      "SHOW CREATE TABLE `hive`.`dw`.`a`",
      "SHOW CREATE TABLE `hive`.`dw`.`c`"
    ]);
    expect(maxInflight()).toBe(1);
  });

  it("rejected and deferred tables are never probed", async () => {
    const clock = { now: 0, columnCostMs: 4_000 };
    const spec = { ddl: ddl("hive-partitioned-single-dt") };
    const { channel, calls } = catalogChannel(
      { ok1: spec, bad: { unreadable: true }, ok2: spec, late: spec },
      clock
    );
    const preview = await previewOf(["ok1", "bad", "ok2", "late"], channel, clock);
    expect(preview.deferred).toEqual(["late"]);
    expect(preview.rejections?.map((item) => item.table)).toEqual(["bad"]);
    const probed = calls.filter((call) => call.sql.startsWith("SHOW CREATE TABLE")).map((call) => call.sql);
    expect(probed).toEqual(["SHOW CREATE TABLE `hive`.`dw`.`ok1`", "SHOW CREATE TABLE `hive`.`dw`.`ok2`"]);
  });

  it("probing on vs off leaves deferred, rejections, success set and columns unchanged", async () => {
    const scenario = () => {
      const clock = { now: 0, columnCostMs: 3_000, probeCostMs: 3_000 };
      const spec = { ddl: ddl("hive-partitioned-single-dt") };
      return {
        clock,
        ...catalogChannel({ t1: spec, t2: { unreadable: true }, t3: spec, t4: spec, t5: spec }, clock)
      };
    };
    const read = async (probePartitions: boolean) => {
      const { channel, clock } = scenario();
      return readSchemaColumns("/isolated", "doris-ext", "dw", {
        readConnectionsImpl: async () => [catalogConn],
        mode: "per-table",
        tables: ["t1", "t2", "t3", "t4", "t5"],
        callBudgetMs: CALL_BUDGET_MS,
        now: () => clock.now,
        openChannelImpl: async () => channel,
        probePartitions
      });
    };
    const off = await read(false);
    const on = await read(true);
    if (off.status !== "ok" || on.status !== "ok") throw new Error("expected ok reads");
    expect(off.partitionProbes).toBeUndefined();
    expect(on.partitionProbes).toBeDefined();
    const { partitionProbes: _probes, ...onRest } = on;
    expect(onRest).toEqual(off);
    expect(off.deferred?.length).toBeGreaterThan(0);
    expect(off.rejections?.length).toBe(1);

    const previewWith = async (probePartitions: boolean) => {
      const { channel, clock } = scenario();
      return previewOf(["t1", "t2", "t3", "t4", "t5"], channel, clock, { probePartitions });
    };
    const previewOff = await previewWith(false);
    const previewOn = await previewWith(true);
    expect(previewOff.yaml).not.toContain("partition_keys");
    expect(previewOn.yaml).toContain("partition_keys");
    expect(withoutPartitionKeys(previewOn.yaml)).toEqual(withoutPartitionKeys(previewOff.yaml));
    const { yaml: _onYaml, ...previewOnRest } = previewOn;
    const { yaml: _offYaml, ...previewOffRest } = previewOff;
    expect(previewOnRest).toEqual(previewOffRest);
  });
});

describe("REQ-0222 independent probe budget and cancellation (SC-04)", () => {
  it("the probe budget starts after the column read, not at the call start", async () => {
    const clock = { now: 0, columnCostMs: 9_000, probeCostMs: 1 };
    const { channel, calls } = catalogChannel({ only: { ddl: ddl("hive-partitioned-single-dt") } }, clock);
    const preview = await previewOf(["only"], channel, clock);
    const probe = calls.find((call) => call.sql.startsWith("SHOW CREATE TABLE"));
    expect(probe?.timeoutMs).toBe(PARTITION_PROBE_STATEMENT_TIMEOUT_MS);
    expect(manifestTables(preview.yaml).only.partition_keys).toEqual([{ name: "dt", position: 0, type: "string" }]);
  });

  it("statement timeout is min(8000, remaining); once spent, no new statement starts", async () => {
    const clock = { now: 0 };
    const timeouts: number[] = [];
    const runner = {
      run: vi.fn(async (_sql: string, options?: { timeoutMs?: number }): Promise<SqlResult> => {
        timeouts.push(options?.timeoutMs ?? -1);
        clock.now += 6_000;
        return {
          ok: true,
          exitCode: 0,
          stdout: "",
          stderr: "",
          latencyMs: 6_000,
          command: "mysql SHOW",
          args: [],
          json: { headers: ["Table", "Create Table"], rows: [["t", ddl("hive-unpartitioned")]] }
        };
      })
    };
    const results = await probePartitionProfiles(runner, { catalog: "hive", db: "dw" }, ["a", "b", "c", "d"], {
      now: () => clock.now
    });
    expect(timeouts).toEqual([8_000, 4_000]);
    expect(runner.run).toHaveBeenCalledTimes(2);
    expect(results.get("a")).toMatchObject({ ok: true });
    expect(results.get("b")).toMatchObject({ ok: true });
    expect(results.get("c")).toMatchObject({ ok: false, reason: "probe_budget_exhausted" });
    expect(results.get("d")).toMatchObject({ ok: false, reason: "probe_budget_exhausted" });
  });

  it("probes never outlive the request envelope", async () => {
    const runner = { run: vi.fn() };
    const results = await probePartitionProfiles(runner, { catalog: "hive", db: "dw" }, ["a"], {
      now: () => 0,
      envelopeRemainingMs: () => 0
    });
    expect(runner.run).not.toHaveBeenCalled();
    expect(results.get("a")).toMatchObject({ ok: false, reason: "probe_budget_exhausted" });
  });

  it("over-budget tables keep the old Manifest evidence; the rest are still read", async () => {
    const clock = { now: 0, probeCostMs: 9_000 };
    const spec = { ddl: ddl("hive-partitioned-single-dt") };
    const { channel, calls } = catalogChannel({ t1: spec, t2: spec, t3: spec }, clock);
    const oldManifest = [
      "tables:",
      "  t3:",
      "    table: dw.t3",
      "    columns: []",
      "    partition_keys:",
      "      - { name: old_dt, position: 0, type: string }"
    ].join("\n");
    const preview = await previewOf(["t1", "t2", "t3"], channel, clock, {
      readSchemaManifestImpl: async () => oldManifest
    });
    const probes = calls.filter((call) => call.sql.startsWith("SHOW CREATE TABLE"));
    expect(probes.map((call) => call.timeoutMs)).toEqual([8_000, 2_000]);
    const tables = manifestTables(preview.yaml);
    expect(preview.tableCount).toBe(3);
    expect(tables.t1).not.toHaveProperty("partition_keys");
    expect(tables.t2).not.toHaveProperty("partition_keys");
    expect(tables.t3.partition_keys).toEqual([{ name: "old_dt", position: 0, type: "string" }]);
    expect(tables.t3.columns).toHaveLength(2);
  });

  it("an already-aborted signal starts no probe", async () => {
    const clock = { now: 0 };
    const controller = new AbortController();
    controller.abort();
    const { channel, calls } = catalogChannel({ a: { ddl: ddl("hive-unpartitioned") } }, clock);
    const preview = await previewOf(["a"], channel, clock, { signal: controller.signal });
    expect(calls.some((call) => call.sql.startsWith("SHOW CREATE TABLE"))).toBe(false);
    expect(preview.columnCount).toBe(2);
    expect(preview.yaml).not.toContain("partition_keys");
  });

  it("aborting mid-batch stops new probes; probed tables keep their result", async () => {
    const clock = { now: 0 };
    const controller = new AbortController();
    const spec = { ddl: ddl("hive-unpartitioned") };
    const { channel, calls } = catalogChannel({ a: spec, b: spec, c: spec }, clock, {
      onProbe: (table) => {
        if (table === "b") controller.abort();
      }
    });
    const preview = await previewOf(["a", "b", "c"], channel, clock, { signal: controller.signal });
    const probed = calls.filter((call) => call.sql.startsWith("SHOW CREATE TABLE")).map((call) => call.sql);
    expect(probed).toEqual(["SHOW CREATE TABLE `hive`.`dw`.`a`", "SHOW CREATE TABLE `hive`.`dw`.`b`"]);
    const tables = manifestTables(preview.yaml);
    expect(tables.a.partition_keys).toEqual([]);
    expect(tables.b).not.toHaveProperty("partition_keys");
    expect(tables.c).not.toHaveProperty("partition_keys");
    expect(preview.tableCount).toBe(3);
  });
});

describe("REQ-0222 old evidence on re-probe (SC-03)", () => {
  const oldManifest = [
    "tables:",
    "  ok_new:",
    "    table: dw.ok_new",
    "    columns: []",
    "    partition_keys: []",
    "  fails:",
    "    table: dw.fails",
    "    columns: []",
    "    partition_keys:",
    "      - { name: dt, position: 0, type: string }",
    "  times_out:",
    "    table: dw.times_out",
    "    columns: []",
    "    partition_keys: []",
    "  unparseable:",
    "    table: dw.unparseable",
    "    columns: []",
    "    partition_keys:",
    "      - { name: dt, position: 0, type: string }",
    "  no_field:",
    "    table: dw.no_field",
    "    columns: []"
  ].join("\n");

  it("success overwrites, failure/timeout keep old, unparseable writes null, missing old stays absent", async () => {
    const clock = { now: 0 };
    const { channel } = catalogChannel(
      {
        ok_new: { ddl: ddl("hive-partitioned-two-level-dt-hh") },
        fails: { ddl: new Error("SELECT command denied to user") },
        times_out: { ddl: new Error("Catalog connection/query timed out") },
        unparseable: { ddl: ddl("non-hive-iceberg-style") },
        no_field: { ddl: new Error("Unknown catalog") }
      },
      clock
    );
    const preview = await previewOf(["ok_new", "fails", "times_out", "unparseable", "no_field"], channel, clock, {
      readSchemaManifestImpl: async () => oldManifest
    });
    const tables = manifestTables(preview.yaml);
    expect(tables.ok_new.partition_keys).toEqual([
      { name: "dt", position: 0, type: "string" },
      { name: "hh", position: 1, type: "string" }
    ]);
    expect(tables.fails.partition_keys).toEqual([{ name: "dt", position: 0, type: "string" }]);
    expect(tables.times_out.partition_keys).toEqual([]);
    expect(tables.unparseable).toHaveProperty("partition_keys", null);
    expect(tables.no_field).not.toHaveProperty("partition_keys");
  });

  it("reads the old Manifest of the previewed schema only when probes ran", async () => {
    const clock = { now: 0 };
    const { channel } = catalogChannel({ a: { ddl: ddl("hive-unpartitioned") } }, clock);
    const readSchemaManifestImpl = vi.fn(async () => null);
    await previewOf(["a"], channel, clock, { readSchemaManifestImpl });
    expect(readSchemaManifestImpl).toHaveBeenCalledWith("/isolated", "doris-ext", "dw");
  });
});
