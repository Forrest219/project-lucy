import Database from "better-sqlite3";
import { parse as parseYaml } from "yaml";
import { afterEach, expect, it, vi } from "vitest";
import { createInferredTurnMaintainer } from "../admin/inferred-turn-maintainer.js";
import type { ConnectionInfo } from "../model.js";

const { apiPost } = vi.hoisted(() => ({ apiPost: vi.fn() }));
vi.mock("../../src/lib/apiClient.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/apiClient.js")>()),
  apiPost
}));

/**
 * Ported from 84becc34 upgrade-fix-regressions onto lucy-v0.30 contracts.
 * Cases that require rejected runtime ports (watermark_id schema, batchRead,
 * page-budget 1→2 growth, mutation-chunk ≤32) stay skipped with reasons.
 */

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("repairs legacy complete states whose timestamp watermark covered a call never materialized", async () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE access_log(id INTEGER PRIMARY KEY, ts TEXT, user_id TEXT);
    CREATE INDEX idx_al_user_ts ON access_log(user_id, ts);
    CREATE TABLE inferred_rebuild_state(
      user_id TEXT PRIMARY KEY,
      status TEXT,
      watermark TEXT,
      updated_at TEXT
    );
  `);
  const older = new Date(Date.now() - 3_600_000).toISOString();
  const newer = new Date(Date.now() - 60_000).toISOString();
  db.prepare("INSERT INTO access_log VALUES(?,?,?)").run(1, older, "legacy-user");
  db.prepare("INSERT INTO access_log VALUES(?,?,?)").run(2, newer, "legacy-user");
  // P1-45 ISO ts watermark is not a decimal id → P1-50 treats as uncovered.
  db.prepare("INSERT INTO inferred_rebuild_state VALUES(?,?,?,?)").run(
    "legacy-user",
    "complete",
    newer,
    newer
  );
  const rebuilt: string[] = [];
  try {
    await createInferredTurnMaintainer({
      getDb: async () => db,
      rebuild: async (userId) => {
        rebuilt.push(userId);
      }
    }).catchUp();
    expect(rebuilt).toContain("legacy-user");
  } finally {
    db.close();
  }
});

it("never becomes ready solely because MCP startup took longer than 60 seconds", async () => {
  const { isWebuiReady, resetWebuiWarmupForTests, markWebuiWarmupComplete } = await import(
    "../runtime/readiness.js"
  );
  vi.useFakeTimers();
  try {
    resetWebuiWarmupForTests();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(isWebuiReady()).toBe(false);
    markWebuiWarmupComplete();
    expect(isWebuiReady()).toBe(true);
  } finally {
    resetWebuiWarmupForTests();
    vi.useRealTimers();
  }
});

// --- RESTORED: F03/F04 P1-34 §11 ---
it("allows the real table-preparation client to finish valid wide tables after budget deferrals", async () => {
  // F04: client must halve batch size on all-deferred and not throw 'no progress'
  // Simulated: server defers the whole first batch of 50, then accepts 25-sized batches.
  const names = Array.from({ length: 50 }, (_, i) => `wide_t${i}`);
  let callCount = 0;
  apiPost.mockReset();
  apiPost.mockImplementation(async (_: string, body: { tables: string[] }) => {
    callCount++;
    const batch = body.tables as string[];
    if (callCount === 1 && batch.length === 50) {
      return { schema: "s", readable: true, yaml: "tables:\n", tableCount: 0, columnCount: 0, namesOnly: false, mapped: { number: 0, string: 0, time: 0 }, downgraded: [], deferred: batch };
    }
    return { schema: "s", readable: true, yaml: `tables:\n${batch.map((t) => `  ${t}:\n    table: s.${t}\n    columns:\n      - name: id\n        type: number\n`).join("")}`, tableCount: batch.length, columnCount: batch.length, namesOnly: false, mapped: { number: batch.length, string: 0, time: 0 }, downgraded: [] };
  });
  const { readCheckedTableColumns: rctc } = await import("../../src/lib/prepareSchemaStructure.js");
  const result = await rctc("conn", "schema", names);
  expect(result.tableCount).toBe(50);
  expect(callCount).toBeLessThanOrEqual(100);
  apiPost.mockReset();
});

/**
 * P1-57-SK1 boundary (kept skipped; no contract/budget change in this batch):
 * The 84becc34 assertion expected old-result reads during an existing-window rebuild to page
 * `inferred_turns` (≤25 rows/SELECT). Current P1-47 contract chunks window DELETE and inquiry
 * allocation by REBUILD_ALLOCATE_CHUNK=25 in short transactions (and runs window DELETE
 * off-thread), while the initial `inferred_turn_id` id-list SELECT is intentionally unbounded.
 * Equivalent active evidence: rebuild-probe-budget-allocate-chunking.test.ts (SC-01) and
 * inferred-turn-sc11-16.test.ts (SC-11–16). Restoring the old page-shape assertion would
 * require an out-of-scope audit page-shape change (P1-39/P1-47), so it remains skipped.
 */
it.skip("P1-57-SK1: bounds old-result reads while rebuilding an existing window (not taken: depends on separate proxy/audit page-shape not in this batch; P1-39 / P1-47 scope)", () => {
  // BLOCKED: requires changing audit page shape (P1-47 scope), not part of F01/AUDIT-01 batch.
});

// --- RESTORED: F03 P1-34 §11 single-table deferred ---
it("preserves a single-table budget deferral from readSchemaColumns", async () => {
  vi.useFakeTimers();
  // F03: previewSchemaStructure must pass through deferred even for single-table requests
  const hiveConn: ConnectionInfo = { id: "h", driver: "mysql", engine: "mysql", wireProtocol: "mysql", database: "ext.app", schemas: ["app"], enabledTables: [] };
  const { readSchemaColumns } = await import("../schema-structure.js");
  let n = 0;
  // Use budget < PER_TABLE_TIMEOUT_MS (8000ms) so the first probe is budget-capped.
  // The budget-capped timeout is classified as "deferred" (C5), not terminal "timeout".
  const read = await readSchemaColumns("/isolated", "h", "app", {
    tables: ["tbl"],
    mode: "per-table",
    callBudgetMs: 5_000, // < PER_TABLE_TIMEOUT_MS=8000ms → first probe budget-capped
    requestTimeoutMs: 20_000,
    readConnectionsImpl: async () => [hiveConn as unknown as ConnectionInfo],
    openChannelImpl: async () => ({
      close() { /* noop */ },
      async run(_sql: string, opts: { maxRows?: number; timeoutMs?: number }) {
        n++;
        const cost = opts.timeoutMs ?? 8_000;
        await vi.advanceTimersByTimeAsync(cost);
        throw new Error(`Catalog connection/query timed out after ${cost}ms`);
      }
    }) as unknown as import("../metadata-channel.js").MetadataChannel
  });
  // Must be deferred (budget-capped C5), not a terminal timeout rejection
  expect(read.status).toBe("ok");
  const deferred = read.status === "ok" ? (read.deferred ?? []) : [];
  expect(deferred).toContain("tbl");
});

it("previewSchemaStructure passes through a single-table deferral instead of swallowing it as empty success", async () => {
  vi.useFakeTimers();
  // F03 (LUCY-016): the preview layer must preserve deferred:[table] for a single-table
  // request — neither throwing as a rejection nor returning a silent empty structure.
  const hiveConn: ConnectionInfo = { id: "h", driver: "mysql", engine: "mysql", wireProtocol: "mysql", database: "ext.app", schemas: ["app"], enabledTables: [] };
  const { previewSchemaStructure } = await import("../schema-structure.js");
  const preview = await previewSchemaStructure("/isolated", "h", "app", {
    tables: ["tbl"],
    mode: "per-table",
    callBudgetMs: 5_000, // < PER_TABLE_TIMEOUT_MS=8000ms → first probe budget-capped
    requestTimeoutMs: 20_000,
    readConnectionsImpl: async () => [hiveConn],
    openChannelImpl: async () => ({
      close() { /* noop */ },
      async run(_sql: string, opts: { maxRows?: number; timeoutMs?: number }) {
        const cost = opts.timeoutMs ?? 8_000;
        await vi.advanceTimersByTimeAsync(cost);
        throw new Error(`Catalog connection/query timed out after ${cost}ms`);
      }
    }) as unknown as import("../metadata-channel.js").MetadataChannel
  });
  expect(preview.deferred).toEqual(["tbl"]);
  expect(preview.rejections).toBeUndefined();
  expect(preview.columnCount).toBe(0);
  expect(preview.namesOnly).toBe(false);
  const parsed = parseYaml(preview.yaml) as { tables?: Record<string, unknown> } | null;
  expect(Object.keys(parsed?.tables ?? {})).not.toContain("tbl");
});

// --- RESTORED: F04 P1-34 §11 singleton batch adaptation ---
it("continues valid tables after adapting down to singleton batches", async () => {
  // F04: when all-deferred happens, client halves batch; eventually singleton batches succeed
  const names = ["ta", "tb", "tc"];
  apiPost.mockReset();
  apiPost.mockImplementation(async (_: string, body: { tables: string[] }) => {
    const batch = body.tables as string[];
    // Defer all until batch size = 1, then succeed
    if (batch.length > 1) {
      return { schema: "s", readable: true, yaml: "tables:\n", tableCount: 0, columnCount: 0, namesOnly: false, mapped: { number: 0, string: 0, time: 0 }, downgraded: [], deferred: batch };
    }
    return { schema: "s", readable: true, yaml: `tables:\n  ${batch[0]}:\n    table: s.${batch[0]}\n    columns:\n      - name: id\n        type: number\n`, tableCount: 1, columnCount: 1, namesOnly: false, mapped: { number: 1, string: 0, time: 0 }, downgraded: [] };
  });
  const { readCheckedTableColumns: rctc } = await import("../../src/lib/prepareSchemaStructure.js");
  const result = await rctc("conn", "schema", names);
  expect(result.tableCount).toBe(3);
  apiPost.mockReset();
});

// --- RESTORED: AUDIT-01 P1-38 §8 crossingWindow ---
// P1-57-G5: the former empty rolling assertion is replaced by real file-backed rebuilds
// in inferred-turn-sc11-16.test.ts (SC-11/12/13/14/15/16), including HTTP detail and full scale.

/**
 * P1-57-SK2 boundary (kept skipped; no P1-47 parameter change):
 * 84becc34 expected doubling-style growth `nextSliceSize(1, 1, 1, 4) === 2`. Current P1-47 v0.7
 * spike-shave contract fixes write slices at MIN 1 / INITIAL 2 / MAX 8 and caps growth at
 * 1.5x per step (`Math.floor(size * 1.5)`), so a singleton stays 1 and the old doubling
 * expectation conflicts with the current contract. Equivalent active evidence:
 * rebuild-probe-budget-wal.test.ts (slice constants/contract) and the boundary assertion below.
 * Making a singleton grow again would require changing P1-47 page-budget parameters (out of scope).
 */
it.skip("P1-57-SK2: lets a one-cluster write slice grow again when disk latency recovers (page-budget decision pending: lucy nextSliceSize(1,1)=1)", () => {});

it("P1-57-SK2 boundary: current P1-47 contract caps write-slice growth at 1.5x and MAX 8", async () => {
  const {
    nextSliceSize,
    REBUILD_WRITE_SLICE_INITIAL,
    REBUILD_WRITE_SLICE_MAX,
    REBUILD_WRITE_SLICE_MIN
  } = await import("../admin/page-budget.js");
  expect([REBUILD_WRITE_SLICE_MIN, REBUILD_WRITE_SLICE_INITIAL, REBUILD_WRITE_SLICE_MAX]).toEqual([1, 2, 8]);
  expect(nextSliceSize(REBUILD_WRITE_SLICE_INITIAL, 1, REBUILD_WRITE_SLICE_MIN, REBUILD_WRITE_SLICE_MAX)).toBe(3);
  expect(nextSliceSize(REBUILD_WRITE_SLICE_MAX, 1, REBUILD_WRITE_SLICE_MIN, REBUILD_WRITE_SLICE_MAX)).toBe(REBUILD_WRITE_SLICE_MAX);
  // 1.5x growth floors a singleton back to 1 — the documented discrepancy with 84becc34.
  expect(nextSliceSize(REBUILD_WRITE_SLICE_MIN, 1, REBUILD_WRITE_SLICE_MIN, REBUILD_WRITE_SLICE_MAX)).toBe(1);
});

/**
 * P1-57-SK3 boundary (kept skipped; P1-50 watermark contract differs):
 * 84becc34 used a `watermark_id` column and asserted the covered-user probe SQL shape
 * (`id > ?`). Current P1-50 uses `inferred_rebuild_state.watermark` (decimal ceiling id string)
 * and probes `SELECT COALESCE(MAX(id), 0) ... FROM access_log WHERE user_id = ? AND ts >= ?`.
 * The original test cannot be restored verbatim (schema/column mismatch), so it stays skipped;
 * the boundary test below verifies the current P1-50 query still avoids a TEMP B-TREE sort.
 * Equivalent active evidence: inferred-turn-maintainer-cold-start.test.ts (SC-14) and
 * inferred-turn-watermark-snapshot.test.ts.
 */
it.skip("P1-57-SK3: probes covered users without sorting their entire recent log window (colleague SQL shape uses watermark_id / id>?; P1-50 MAX(id) path differs)", () => {});

it("P1-57-SK3 boundary: current P1-50 covered-user probe uses MAX(id) without a TEMP B-TREE", async () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE access_log(id INTEGER PRIMARY KEY, ts TEXT, user_id TEXT);
    CREATE INDEX idx_al_user_ts ON access_log(user_id, ts);
    CREATE TABLE inferred_rebuild_state(user_id TEXT PRIMARY KEY, status TEXT, watermark TEXT);
  `);
  const ts = new Date(Date.now() - 60_000).toISOString();
  for (let i = 1; i <= 100; i++) db.prepare("INSERT INTO access_log VALUES(?,?,?)").run(i, ts, "covered");
  db.prepare("INSERT INTO inferred_rebuild_state VALUES('covered','complete','100')").run();
  const queries: string[] = [];
  const original = db.prepare.bind(db);
  const spy = vi.spyOn(db, "prepare").mockImplementation(((sql: string) => {
    if (sql.includes("FROM access_log WHERE user_id = ?")) queries.push(sql);
    return original(sql);
  }) as typeof db.prepare);
  const rebuilt: string[] = [];
  try {
    await createInferredTurnMaintainer({
      getDb: async () => db,
      rebuild: async (userId) => {
        rebuilt.push(userId);
      }
    }).catchUp();
    spy.mockRestore();
    expect(rebuilt).not.toContain("covered");
    expect(queries.length).toBeGreaterThan(0);
    for (const sql of queries) {
      expect(sql).toMatch(/MAX\(id\)/);
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(
        ...["covered", new Date(Date.now() - 86_400_000).toISOString()].slice(0, (sql.match(/\?/g) ?? []).length)
      ) as Array<{ detail: string }>;
      expect(plan.map((row) => row.detail).join("\n")).not.toContain("TEMP B-TREE");
    }
  } finally {
    spy.mockRestore();
    db.close();
  }
});

/**
 * P1-57-SK4 boundary (kept skipped; open P1-47/P1-50 gap):
 * 84becc34 expected both link INSERTs and DELETEs per transaction ≤32. Current P1-47 caps a
 * write slice by plans/turns (MAX 8 turns per transaction), not by link rows per turn; one
 * cluster containing 100 calls still writes 100 links in a single transaction. Restoring the
 * ≤32 assertion would fail until a chunking contract for large-cluster links is designed and
 * authorized (out of scope; must not be hidden by weakening the budget).
 * Equivalent active evidence: rebuild-probe-budget-wal.test.ts (slice cap by turns/off-thread).
 */
it.skip("P1-57-SK4: bounds link inserts and removals for one large cluster (expects mutation chunk ≤32; lucy write path still inserts 100 in one txn on this fixture)", () => {});
