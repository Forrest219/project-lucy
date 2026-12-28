import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cachedExposedColumns, previewTableRows, profileTableColumns } from "../governance/table-profiling-service.js";
import * as engine from "../governance/profiling-engine.js";
import { sampler } from "../governance/profiling-statistics.js";
import { invalidateContentPathsCache } from "../paths.js";
import { readJoinSuggestions, decideJoinSuggestion } from "../join-suggestions.js";
import { systemActor } from "../security/request-actor.js";
import { closeAuditDb } from "../proxy/audit.js";
import { resetAuditDbForTests } from "../admin/audit.js";
import type { TableScope } from "../governance/pruning-contract.js";

const state = vi.hoisted(() => ({
  onRead: undefined as (() => void) | undefined,
  generationId: "gen-bootstrap", exposureDigest: null as string | null, activeExcluded: [] as string[],
  references: [] as { column: string }[], hiddenColumns: [] as string[], revision: "r"
}));
vi.mock("../governance/field-exposure-service.js", () => ({
  readExposureContext: async (_root: string, scope: TableScope) => { state.onRead?.(); return { ...state, logical: scope }; }
}));

const scope = { connectionId: "retail", schema: "main", sourceName: "orders" };
let root: string;
let dbFile: string;
let manifest: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-profile-"));
  await mkdir(path.join(root, "data"));
  dbFile = path.join(root, "data", "retail.sqlite");
  manifest = path.join(root, "semantic-layer/retail/_schema/main.yaml");
  await mkdir(path.dirname(manifest), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), `connections:
  retail: { driver: sqlite, path: data/retail.sqlite, readonly: true, schemas: [main], enabled_tables: [main.orders, main.customers] }
  other: { driver: sqlite, path: data/retail.sqlite }
  third: { driver: sqlite, path: data/retail.sqlite }
  unsupported: { driver: hive }
  invalid: { driver: sqlite, path: ../retail.sqlite }
  wrong: { driver: mysql, engine: doris }
  restricted: { driver: mysql, query_policy: semantic-layer-only }
`);
  await writeFile(manifest, `tables:
  orders:
    table: main.orders
    columns:
      - { name: id, type: number, pk: true }
      - { name: customer_id, type: number }
  customers:
    table: main.customers
    columns:
      - { name: id, type: number, pk: true }
`);
  const db = new Database(dbFile);
  try {
    db.exec(`
      CREATE TABLE orders(id INTEGER PRIMARY KEY, customer_id INTEGER, empty_col TEXT, const_flag INTEGER,
        is_deleted INTEGER, raw_etl_key INTEGER, notes TEXT, created DATE);
      INSERT INTO orders VALUES (1, 11, NULL, 1, 0, 10, 'first', '2026-12-24'), (2, 12, NULL, 1, 1, 12, 'second', '2026-12-27');
      CREATE TABLE customers(id INTEGER PRIMARY KEY);
      CREATE VIEW slow AS WITH RECURSIVE input(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM input WHERE n < 1000000000)
        SELECT SUM(n) AS result FROM input;
    `);
  } finally { db.close(); }
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_CONTENT_ROOT", ".");
  vi.stubEnv("LUCY_AUDIT_DB", path.join(root, ".ktx-ui/audit.sqlite"));
  invalidateContentPathsCache();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  Object.assign(state, { onRead: undefined, generationId: "gen-bootstrap", exposureDigest: null, activeExcluded: [], references: [], hiddenColumns: [] });
  closeAuditDb();
  resetAuditDbForTests();
  invalidateContentPathsCache();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

describe("D2 controlled samples", () => {
  it.each(["mysql", "postgres", "sqlite", "clickhouse", "duckdb", "sqlserver"] as const)(
    "limits both SELECTs in the %s dialect and never counts the table", dialect => {
      for (const mode of ["preview", "profile"] as const) {
        const limit = mode === "preview" ? 100 : 5000;
        const { estimate, select } = engine.profilePlan(dialect, scope, mode, limit);
        for (const sql of [estimate, select]) {
          expect(sql).toMatch(/^SELECT /);
          expect(sql).not.toMatch(/;|\bcount\s*\(/i);
        }
        expect(select).toContain(dialect === "sqlserver" ? "TOP (" + limit + ")" : "LIMIT " + limit);
        expect(() => engine.profilePlan(dialect, scope, mode, limit + 1)).toThrow();
      }
    }
  );

  it("protects both byte caps, encoded JSON, UTF-8 boundaries and the original cardinality", () => {
    const text = "界".repeat(1024);
    const preview = sampler("preview", 100, 6000);
    preview.headers(Array.from({ length: 8 }, (_, i) => "field" + i));
    for (let i = 0; i < 100; i++) preview.row([text, text, text, text, text, text, text, "\n".repeat(2048)]);
    const result = preview.finish();
    if (!("rows" in result)) throw Error("unexpected profile");
    expect(result).toMatchObject({ rowCount: 6000, rowCountEstimated: true, truncated: true });
    expect(result.rows.length).toBeLessThan(100);
    expect(result.rows[0][0]).toBe("界".repeat(170));
    const envelope = { result: { content: [{ type: "text", text: JSON.stringify({ ok: true, data: result }) }] } };
    expect(Buffer.byteLength(JSON.stringify(envelope))).toBeLessThanOrEqual(256 * 1024);
    const profile = sampler("profile", 100, null);
    profile.headers(["field"]);
    for (let i = 0; i < 10; i++) profile.row([text + i]);
    expect(profile.finish().columns[0]).toMatchObject({
      approxDistinct: 10, isUniqueCandidate: true, topValues: Array(5).fill("界".repeat(170))
    });
  });

  it("previews genuine local rows without ANALYZE and preserves an empty table's field names", { timeout: 15_000 }, async () => {
    const query = vi.spyOn(engine, "executeProfileTask");
    const initial = await readFile(dbFile);
    const first = await previewTableRows(root, scope);
    expect(query.mock.calls[0][0].limit).toBe(20);
    expect(first.rows[0]).toEqual([1, 11, null, 1, 0, 10, "first", "2026-12-24"]);
    expect(first).toMatchObject({ truncated: false, rowCount: 2, rowCountEstimated: false });
    const empty = await previewTableRows(root, { ...scope, sourceName: "customers" }, { limit: 200 });
    expect(query.mock.calls[1][0].limit).toBe(100);
    expect(empty).toMatchObject({ rows: [], columns: ["id"], rowCount: 0, truncated: false });
    expect((await readFile(dbFile)).equals(initial)).toBe(true);
  });

  it("rejects unsupported, unsafe, and non-business sources before opening a worker", async () => {
    const execute = vi.spyOn(engine, "executeProfileTask");
    for (const connectionId of ["unsupported", "wrong"]) {
      await expect(previewTableRows(root, { ...scope, connectionId })).rejects.toMatchObject({
        statusCode: 501, code: "PROFILING_ENGINE_UNSUPPORTED"
      });
    }
    for (const overrides of [{ sourceName: "main.orders" }, { sourceName: "sqlite_master" }, { schema: "other" },
      { connectionId: "invalid" }, { connectionId: "restricted" }, { connectionId: "lucy-ops" }]) {
      await expect(previewTableRows(root, { ...scope, ...overrides })).rejects.toMatchObject({ statusCode: expect.any(Number) });
    }
    await expect(previewTableRows(root, scope, { limit: NaN })).rejects.toMatchObject({ statusCode: 400 });
    expect(execute).not.toHaveBeenCalled();
  });

  it("terminates synchronous slow queries and leaves the event loop responsive", async () => {
    let ticks = 0;
    const interval = setInterval(() => ticks++, 30);
    const start = Date.now();
    try {
      await expect(engine.executeProfileTask({
        ...engine.profilePlan("sqlite", { ...scope, sourceName: "slow" }, "preview", 1),
        target: { engine: "sqlite", database: dbFile }, deadline: start + 800
      })).rejects.toMatchObject({ code: "PROFILING_TIMEOUT", statusCode: 504 });
      expect(ticks).toBeGreaterThan(1);
      expect(Date.now() - start).toBeLessThan(3000);
    } finally { clearInterval(interval); }
  });

  it("limits all probes together, refuses overlap immediately and releases discarded or failed requests", async () => {
    let allow!: () => void;
    const barrier = new Promise<void>(resolve => { allow = resolve; });
    vi.spyOn(engine, "executeProfileTask").mockImplementation(async () => {
      await barrier;
      throw new Error("private diagnostic");
    });
    const a = profileTableColumns(root, scope);
    const b = previewTableRows(root, { ...scope, connectionId: "other" });
    for (const connectionId of ["retail", "third"]) {
      await expect(previewTableRows(root, { ...scope, connectionId })).rejects.toMatchObject({ statusCode: 429, code: "PROFILING_BUSY" });
    }
    allow();
    for (const result of await Promise.allSettled([a, b])) {
      if (result.status !== "rejected") throw Error("probe should fail");
      expect(result.reason).toMatchObject({ code: "PROFILING_UNAVAILABLE" });
      expect(result.reason.message).not.toContain("private");
    }
    await expect(previewTableRows(root, scope)).rejects.toMatchObject({ statusCode: 503 });
    vi.stubEnv("LUCY_PROFILING_MAX_CONCURRENCY", "0");
    await expect(previewTableRows(root, scope)).rejects.toMatchObject({ statusCode: 429 });
  });
});

describe("D3 / D6 controlled profiles and join inference", () => {
  it("reprojects current references and exclusions on cache hits; refresh and TTL force new samples", { timeout: 20_000 }, async () => {
    const query = vi.spyOn(engine, "executeProfileTask");
    const sample = await profileTableColumns(root, scope, { sampleRows: 9999 });
    expect(query.mock.calls[0][0].limit).toBe(5000);
    expect(sample).toMatchObject({ sampledRows: 2, cacheHit: false });
    const column = (name: string) => sample.columns.find(c => c.name === name);
    expect(column("id")).toMatchObject({ approxDistinct: 2, nullRate: 0, isUniqueCandidate: true, min: 1, max: 2 });
    expect(column("empty_col")).toMatchObject({ approxDistinct: 0, nullCount: 2, nullRate: 1, isUniqueCandidate: false });
    expect(column("created")).toMatchObject({ min: "2026-12-24", max: "2026-12-27" });
    expect(sample.pruningCandidates.map(c => c.reasonCode)).toEqual(["all_null", "single_constant", "technical_noise", "technical_noise"]);
    state.references = [{ column: "IS_DELETED" }];
    state.hiddenColumns = ["notes"];
    const again = await profileTableColumns(root, scope, { sampleRows: 5000 });
    expect(again.cacheHit).toBe(true);
    expect(again.columns.find(c => c.name === "is_deleted")?.referenced).toBe(true);
    expect(again.pruningCandidates.map(c => c.column)).not.toContain("is_deleted");
    expect(again.exposedColumns.map(c => c.name)).not.toContain("notes");
    expect(query).toHaveBeenCalledTimes(1);
    expect((await profileTableColumns(root, scope, { refresh: true, sampleRows: 5000 })).cacheHit).toBe(false);
    const cached = await cachedExposedColumns(root, scope);
    expect(cached?.find(c => c.name === "id")?.sampleTopValues).toEqual([1, 2]);
    expect(query).toHaveBeenCalledTimes(2);
    state.generationId = "next";
    expect(await cachedExposedColumns(root, scope)).toBeUndefined();
    state.generationId = "gen-bootstrap";
    const clock = Date.now() + 300_001;
    vi.spyOn(Date, "now").mockReturnValue(clock);
    expect(await cachedExposedColumns(root, scope)).toBeUndefined();
  });

  it("isolates profile, cached exposure and Join evidence after a database account or policy change", { timeout: 15_000 }, async () => {
    const file = path.join(root, "ktx.yaml");
    const initial = await readFile(file, "utf8");
    const config = (user: string, policy: string) => writeFile(file, initial.replace("readonly: true", "username: " + user + ", " + policy));
    await config("alice", "read_only: true");
    const query = vi.spyOn(engine, "executeProfileTask");
    const join = { conn: "retail", schema: "main", table: "orders" };
    await profileTableColumns(root, scope);
    const warm = await readJoinSuggestions(root, join);
    expect(warm.suggestions[0].sampleBased).toBe(true);
    await config("bob", "read_only: true");
    expect(await cachedExposedColumns(root, scope)).toBeUndefined();
    expect((await readJoinSuggestions(root, join)).suggestions[0].sampleBased).toBe(false);
    const body = { id: warm.suggestions[0].id, revision: warm.revision };
    await expect(decideJoinSuggestion(root, join, body, "keep", systemActor("fixture")))
      .rejects.toMatchObject({ code: "JOIN_REVISION_CONFLICT" });
    expect((await profileTableColumns(root, scope)).cacheHit).toBe(false);
    for (const policy of ["read_only: false", "readOnly: 'no'", "readonly: '0'", "readonly: true, readOnly: false"]) {
      await config("bob", policy);
      await expect(previewTableRows(root, scope)).rejects.toMatchObject({ statusCode: 403 });
      await expect(profileTableColumns(root, scope)).rejects.toMatchObject({ statusCode: 403 });
      expect(await cachedExposedColumns(root, scope)).toBeUndefined();
    }
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0].target).not.toHaveProperty("configRevision");
  });

  it("discards a successful sample if its authorized target changed in flight", async () => {
    const file = path.join(root, "ktx.yaml");
    const initial = await readFile(file, "utf8");
    vi.spyOn(engine, "executeProfileTask").mockImplementationOnce(async () => {
      await writeFile(file, initial.replace("readonly: true", "readonly: true, username: other"));
      const sample = sampler("profile", 100, null);
      sample.headers(["id"]);
      sample.row([1]);
      return sample.finish();
    });
    await expect(profileTableColumns(root, scope)).rejects.toMatchObject({ code: "PROFILING_SOURCE_CHANGED" });
    expect(await cachedExposedColumns(root, scope)).toBeUndefined();
    await writeFile(file, initial);
    expect(await cachedExposedColumns(root, scope)).toBeUndefined();
  });

  it("counts the post-sample exposure check against the same deadline and never caches a late result", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    let reads = 0;
    state.onRead = () => { if (++reads === 2) clock.mockReturnValue(now + 8001); };
    await expect(profileTableColumns(root, scope)).rejects.toMatchObject({ statusCode: 504, code: "PROFILING_TIMEOUT" });
    expect(reads).toBe(2);
    expect(await cachedExposedColumns(root, scope)).toBeUndefined();
  });

  it("does not classify an empty sample as all null or unique", async () => {
    const result = await profileTableColumns(root, { ...scope, sourceName: "customers" });
    expect(result.sampledRows).toBe(0);
    expect(result.columns[0]).toMatchObject({ nullCount: 0, isUniqueCandidate: false, approxDistinct: 0 });
    expect(result.pruningCandidates).toEqual([]);
  });

  it("shares sample cardinality with both Join reads and decisions, then drops stale evidence without a scan", { timeout: 20_000 }, async () => {
    const query = vi.spyOn(engine, "executeProfileTask");
    const join = { conn: "retail", schema: "main", table: "orders" };
    const cold = await readJoinSuggestions(root, join);
    expect(cold.suggestions[0]).toMatchObject({ relationship: "many_to_one", sampleBased: false });
    await profileTableColumns(root, scope);
    const warm = await readJoinSuggestions(root, join);
    expect(warm.suggestions[0]).toMatchObject({ relationship: "one_to_one", sampleBased: true });
    expect(JSON.stringify(warm)).not.toContain("first");
    const body = { id: warm.suggestions[0].id, revision: warm.revision };
    await writeFile(manifest, (await readFile(manifest, "utf8")) + "# revised\n");
    const changed = await readJoinSuggestions(root, join);
    expect(changed.suggestions[0].sampleBased).toBe(false);
    await expect(decideJoinSuggestion(root, join, body, "keep", systemActor("fixture")))
      .rejects.toMatchObject({ code: "JOIN_REVISION_CONFLICT" });
    state.activeExcluded = ["CUSTOMER_ID"];
    const next = await profileTableColumns(root, scope);
    expect(next.exposedColumns.map(c => c.name)).not.toContain("customer_id");
    expect((await readJoinSuggestions(root, join)).suggestions).toEqual([]);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
