import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionInfo } from "../model.js";
import type { DetailGrainView, DetailGrainViewCurrentState } from "./detail-grain.js";
import type { DetailFetchQuery } from "./detail-fetch-session.js";
import type { FrozenDetailSourceConfig } from "./detail-fetch-source-config.js";
import type { ForcedFiltersPayload } from "./row-policy.js";

const state = vi.hoisted(() => ({
  connection: {} as ConnectionInfo, config: null as FrozenDetailSourceConfig | null,
  identity: null as { physicalTable: string; schema: string } | null,
  lease: true, current: "current" as DetailGrainViewCurrentState, proof: true, hs2Enabled: true, authorizeFullRow: true,
  hs2Tables: ["rpt.video"],
  catalogReader: "fixture_reader", reads: [] as string[], metadataReads: [] as string[],
  filters: [] as unknown[], forced: undefined as ForcedFiltersPayload | undefined,
  bindInputs: [] as unknown[], proofInputs: [] as unknown[], pageInputs: [] as unknown[]
}));

vi.mock("../project.js", () => ({ readConnections: vi.fn(async () => [state.connection]) }));
vi.mock("./acl.js", () => ({ resolveCanonicalSourceKey: vi.fn(async () => state.identity) }));
vi.mock("./detail-fetch-source-config.js", () => ({ readFrozenDetailSource: vi.fn(async () => state.config) }));
vi.mock("./detail-grain.js", () => ({
  publishedPlainDetailColumns: vi.fn(async () => new Set(["id", "dt"])),
  resolvePublishedDetailGrain: vi.fn(async () => ({ status: "ok", columns: ["id"] })),
  detailGrainViewIsCurrent: vi.fn(async () => state.current)
}));
vi.mock("../hive/doris-partition-profile.js", () => ({
  parseDorisDdlPartitionProfile: vi.fn(() => ({ status: "partitioned", keys: [{ name: "dt" }] }))
}));
vi.mock("./detail-fetch-doris.js", () => ({
  readDorisDetailRows: vi.fn(async (_root: string, _id: string, sql: string) => {
    state.reads.push(sql);
    if (sql.startsWith("SHOW CREATE CATALOG")) return { rows: [[`CREATE CATALOG hive PROPERTIES (
      "type"="hms", "hive.metastore.uris"="thrift://hms:9083", "fs.defaultFS"="hdfs://hdfs:8020",
      "hadoop.username"="${state.catalogReader}", "file.meta.cache.ttl-second"="0")`]] };
    if (sql.startsWith("SHOW CREATE TABLE")) return { rows: [["CREATE EXTERNAL TABLE video OrcSerde OrcInputFormat OrcOutputFormat"]] };
    return { rows: [["id", "BIGINT", "YES"], ["dt", "STRING", "YES"]] };
  })
}));
vi.mock("./detail-fetch-filters.js", () => ({
  bindFrozenDetailFilters: vi.fn((input: unknown) => {
    state.bindInputs.push(input);
    return { partitions: ["2026-11-03"], predicate: "`dt`='2026-11-03'", partitionPredicate: "`dt`='2026-11-03'" };
  })
}));
vi.mock("../hive/config.js", () => ({
  readHiveConnections: vi.fn(async () => ({ ok: true, value: { connections: [{ id: "hs2", enabledTables: state.hs2Enabled ? state.hs2Tables : [] }] } }))
}));
vi.mock("../hive/connection-runtime.js", () => ({ hiveWorkerConnection: vi.fn(async () => ({})) }));
vi.mock("../hive/hs2-worker.js", () => ({
  getManagedHs2Worker: vi.fn(() => ({})),
  bindHs2Connection: vi.fn(() => ({ execute: async ({ sql }: { sql: string }) => {
    state.metadataReads.push(sql);
    return { ok: true, value: { truncated: false, terminalState: "completed", rows: sql.startsWith("SET ")
      ? [{ value: "hive.metastore.uris=thrift://hms:9083" }] : [{ key: "Location:", value: "hdfs://hdfs:8020/owned/live/dt=2026-11-03" }] } };
  } }))
}));
vi.mock("./detail-fetch-webhdfs.js", () => ({ createFrozenWebHdfs: vi.fn(() => ({})) }));
vi.mock("./detail-fetch-frozen-view.js", () => ({
  verifyFrozenPartitionView: vi.fn(async (input: unknown) => { state.proofInputs.push(input); return state.proof ? "frozen-proof" : null; })
}));
vi.mock("./detail-fetch-ordinal.js", () => ({
  buildFrozenOrdinalPageReader: vi.fn((input: unknown) => { state.pageInputs.push(input); return async () => ({ rows: [], lastKey: null, end: true }); })
}));

import { prepareFrozenDorisDetail } from "./detail-fetch-source.js";

const view = { projectRoot: "/test", executionSource: { connectionId: "hive-1", sourceName: "video" },
  sourceMap: {}, proof: { servingGenerationId: "published-1" } } as DetailGrainView;
const query = (): DetailFetchQuery => ({ connectionId: "hive-1", dimensions: [{ field: "video.id" }], filters: state.filters });
const authorize = vi.fn(async (input: DetailFetchQuery) => ({
  view, authorization: input.dimensions.length > 1 && !state.authorizeFullRow ? "changed" : "auth-1",
  leaseCurrent: () => state.lease, forced: state.forced, batchSize: 200
}));
const prepare = () => prepareFrozenDorisDetail(authorize);

beforeEach(() => {
  vi.clearAllMocks();
  state.connection = { id: "hive-1", driver: "mysql", engine: "mysql", wireProtocol: "mysql",
    database: "hive.dw", enabledTables: ["rpt.video"], schemas: ["dw", "rpt"] };
  state.identity = { physicalTable: "rpt.video", schema: "rpt" };
  state.config = { connectionId: "hive-1", sourceName: "video", hs2ConnectionId: "hs2",
    metastoreUri: "thrift://hms:9083", hdfsAuthority: "hdfs:8020", reader: "fixture_reader",
    nameNode: "http://hdfs:9870", dataNodes: [], partitionKey: "dt", format: "orc", pagingMode: "frozen_ordinal",
    partitions: [{ value: "2026-11-03", location: "hdfs://hdfs:8020/owned/live/dt=2026-11-03",
      snapshotLocation: "hdfs://hdfs:8020/owned/snapshot/dt=2026-11-03", files: { "seed.orc": "a".repeat(64) } }] };
  state.current = "current";
  state.lease = state.proof = state.hs2Enabled = state.authorizeFullRow = true;
  state.hs2Tables = ["rpt.video"];
  state.catalogReader = "fixture_reader"; state.forced = undefined; state.filters = [];
  state.reads = []; state.metadataReads = []; state.bindInputs = []; state.proofInputs = []; state.pageInputs = [];
});

describe("frozen external detail source routing", () => {
  it.each(["hive.rpt", "hive.dw"])("prepares the exact enabled rpt source with default %s after existing fixed-view checks", async (database) => {
    state.connection.database = database;
    expect((await prepare()(query(), null)).ok).toBe(true);
    expect(state.reads).toContain("SHOW CREATE TABLE `hive`.`rpt`.`video`");
    expect(state.reads).toContain("DESC `hive`.`rpt`.`video`");
    expect(state.proofInputs[0]).toMatchObject({ source: ["hive", "rpt", "video"], reader: "fixture_reader", format: "orc", partitions: state.config!.partitions });
    expect(state.pageInputs[0]).toMatchObject({ source: ["hive", "rpt", "video"] });
    expect(authorize).toHaveBeenCalledTimes(2); // frozen ordinal still authorizes the full physical row.
  });

  it("accepts an explicitly qualified physical source only in the same enabled catalog", async () => {
    state.identity!.physicalTable = "hive.rpt.video"; state.connection.enabledTables = ["hive.rpt.video"];
    expect((await prepare()(query(), null)).ok).toBe(true);
    expect(state.pageInputs[0]).toMatchObject({ source: ["hive", "rpt", "video"] });
  });

  it.each([
    { physicalTable: "hive.rpt.video", enabled: "rpt.video", table: "video" },
    { physicalTable: "rpt.video", enabled: "hive.rpt.video", table: "video" },
    { physicalTable: "`hive`.`rpt`.`video`", enabled: "`rpt`.`video`", table: "video" },
    { physicalTable: "rpt.视频", enabled: "`hive`.`rpt`.`视频`", table: "视频" }
  ])("preserves the old complete canonical identity for $physicalTable enabled as $enabled", async ({ physicalTable, enabled, table }) => {
    state.connection.database = "hive.rpt";
    state.identity!.physicalTable = physicalTable; state.connection.enabledTables = [enabled]; state.hs2Tables = [`rpt.${table}`];
    expect((await prepare()(query(), null)).ok).toBe(true);
    expect(state.pageInputs[0]).toMatchObject({ source: ["hive", "rpt", table] });
  });

  it.each([
    { physicalTable: "`rpt`.`video`", enabled: "rpt.video", table: "video" },
    { physicalTable: "rpt.视频", enabled: "`rpt`.`视频`", table: "视频" }
  ])("preserves a legacy same-default-schema identity $physicalTable with exact enabled qualification", async ({ physicalTable, enabled, table }) => {
    state.connection.database = "hive.rpt";
    state.identity!.physicalTable = physicalTable; state.connection.enabledTables = [enabled]; state.hs2Tables = [`rpt.${table}`];
    expect((await prepare()(query(), null)).ok).toBe(true);
    expect(state.reads).toContain(`SHOW CREATE TABLE \`hive\`.\`rpt\`.\`${table}\``);
    expect(state.pageInputs[0]).toMatchObject({ source: ["hive", "rpt", table] });
  });

  it.each([
    { physical: "`rpt`.`video`", enabled: "rpt.video", database: "hive.dw" },
    { physical: "rpt.视频", enabled: "rpt.视频", database: "hive.dw" },
    { physical: "`rpt.video`", enabled: "`rpt.video`", database: "hive.rpt" },
    { physical: "rpt.视频", enabled: "rpt.其他", database: "hive.rpt" },
    { physical: "rpt.视频", enabled: "视频", database: "hive.rpt" },
    { physical: "other.rpt.视频", enabled: "other.rpt.视频", database: "hive.rpt" },
    { physical: "rpt.视`频", enabled: "rpt.视`频", database: "hive.rpt" },
    { physical: "rpt.视频;DROP", enabled: "rpt.视频;DROP", database: "hive.rpt" },
    { physical: "rpt.视频", enabled: "rpt.视频", database: "hive.rpt", engine: "starrocks" },
    { physical: "rpt.视频", enabled: "rpt.视频", database: "chatbi", engine: "doris" },
    { physical: "`rpt`.`video`", enabled: "rpt.video", database: "hive.rpt", wireProtocol: "unknown" as const },
    { physical: "hive.rpt.video", enabled: "other.rpt.video", database: "hive.rpt" },
    { physical: "hive.rpt.video", enabled: "hive.dw.video", database: "hive.rpt" },
    { physical: "hive.rpt.video", enabled: "hive.rpt.other", database: "hive.rpt" },
    { physical: "hive.rpt.video", enabled: "video", database: "hive.rpt" },
    { physical: "hive.rpt.video", enabled: "rpt.video", database: "hive.dw" },
    { physical: "rpt.video", enabled: "hive.rpt.video", database: "hive.dw" },
    { physical: "other.rpt.video", enabled: "rpt.video", database: "hive.rpt" },
    { physical: "`hive`.`rpt`.`video`", enabled: "rpt.video", database: "hive.dw" },
    { physical: "hive.rpt.video", enabled: "rpt.video", database: "chatbi", engine: "doris" },
    { physical: "hive.rpt.video", enabled: "rpt.video", database: "hive.rpt", engine: "starrocks" },
    { physical: "rpt.video", enabled: "hive.rpt.video", database: "hive.rpt", wireProtocol: "unknown" as const }
  ])("does not broaden the legacy identity fallback for $physical", async (entry) => {
    const { physical, enabled, database } = entry;
    state.identity!.physicalTable = physical; state.connection.enabledTables = [enabled]; state.connection.database = database;
    if ("engine" in entry) state.connection.engine = entry.engine;
    if ("wireProtocol" in entry) state.connection.wireProtocol = entry.wireProtocol;
    expect(await prepare()(query(), null)).toEqual({ ok: false, reason: "unsupported" });
    expect(state.reads).toEqual([]); expect(state.pageInputs).toEqual([]);
  });

  it.each([
    () => { state.identity!.physicalTable = "other.rpt.video"; state.connection.enabledTables = ["other.rpt.video"]; },
    () => { state.connection.enabledTables = ["dw.video"]; },
    () => { state.identity!.schema = "dw"; },
    () => { state.connection.engine = "doris"; state.connection.database = "chatbi"; },
    () => { state.connection.database = "chatbi"; },
    () => { state.connection.engine = "starrocks"; },
    () => { state.connection.wireProtocol = "unknown"; },
    () => { state.identity = null; },
    () => { state.config = null; }
  ])("rejects unsupported, conflicting or unconfigured identity before metadata reads", async (change) => {
    change();
    expect(await prepare()(query(), null)).toEqual({ ok: false, reason: "unsupported" });
    expect(state.reads).toEqual([]); expect(state.metadataReads).toEqual([]); expect(state.pageInputs).toEqual([]);
  });

  it.each([
    () => { state.catalogReader = "other_reader"; },
    () => { state.hs2Enabled = false; },
    () => { state.proof = false; },
    () => { state.current = "stale"; },
    () => { state.current = "error"; },
    () => { state.lease = false; }
  ])("does not waive reader, HS2, fixed-file, published-view or lease qualifications", async (change) => {
    change();
    expect(await prepare()(query(), null)).toEqual({ ok: false, reason: "unsupported" });
    expect(state.pageInputs).toEqual([]);
  });

  it("passes forced policy to the existing filter binder and keeps full-row authorization", async () => {
    state.filters = [{ field: "video.dt", op: "eq", value: "2026-11-03" }];
    state.forced = { or: [{ and: [{ field: "video.id", op: "eq", value: 7 }] }] };
    expect((await prepare()(query(), null)).ok).toBe(true);
    expect(state.bindInputs[0]).toMatchObject({ filters: state.filters, forced: state.forced });
    state.authorizeFullRow = false;
    expect(await prepare()(query(), null)).toEqual({ ok: false, reason: "authorization_changed" });
  });

  it("retains previous authorization and frozen-view bindings", async () => {
    expect(await prepare()(query(), { authorization: "auth-old", view: "old" })).toEqual({ ok: false, reason: "authorization_changed" });
    expect(state.reads).toEqual([]);
    expect(await prepare()(query(), { authorization: "auth-1", view: "old" })).toEqual({ ok: false, reason: "view_changed" });
    expect(state.pageInputs).toEqual([]);
  });
});
