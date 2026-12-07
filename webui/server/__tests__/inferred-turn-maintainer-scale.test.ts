import Database from "better-sqlite3";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createInferredTurnMaintainer,
  INFERRED_POLL_PAGE,
  INFERRED_SCAN_YIELD_USERS
} from "../admin/inferred-turn-maintainer.js";
import {
  HEAVY_BACKGROUND_RETRY_MS,
  resetHeavyWorkCapacityForTests,
  submitHeavyWork
} from "../runtime/heavy-work-capacity.js";

/**
 * REQ-0213 / SC-11 (HPH-11) 本机结构守卫：百万行规模下维护器自身的让出与分页上界。
 * 全部使用合成数据（假 Database 或内存 SQLite），不触碰真实审计库，不含 Docker。
 * 真实 `eventLoop.p99Ms` ≤ 250 ms 与 `readyz` 100% 200 只认 HPH-11 在 target-3m 候选上的实测；
 * 这里的 p99 是内存库上的代理指标，用来发现「分页／让出被去掉」这类结构回归。
 */

const NOW = Date.parse("2026-12-07T08:00:00.000Z");
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();
const MILLION = 1_000_000;

/** 每次宏任务轮转 +1。两次读之间计数不增 = 中间没有让出过。 */
function startMacrotaskTicker() {
  const state = { ticks: 0, stopped: false };
  const loop = () => {
    if (state.stopped) return;
    state.ticks += 1;
    setImmediate(loop);
  };
  setImmediate(loop);
  return { state, stop: () => { state.stopped = true; } };
}

/** 同一 tick 值下连续调用的最大次数（= 两次让出之间最长的同步工作批次）。 */
function longestRunWithoutYield(tickAtCall: number[]): number {
  let longest = 0;
  let run = 0;
  let prev = Number.NaN;
  for (const t of tickAtCall) {
    run = t === prev ? run + 1 : 1;
    prev = t;
    if (run > longest) longest = run;
  }
  return longest;
}

type FakeStatement = { get?: (...a: unknown[]) => unknown; all?: (...a: unknown[]) => unknown };

/** 只实现维护器用到的几条语句；行由生成函数即时造出，不物化百万行。 */
function fakeDb(handlers: { maxId: number; pageRows?: (afterId: number, limit: number) => Array<{ id: number; user_id: string }>; users?: string[] }) {
  const pageLimits: number[] = [];
  const probes: number[] = [];
  let tickProbe: () => number = () => 0;
  const users = handlers.users ?? [];
  const position = new Map(users.map((u, i) => [u, i]));
  const statement = (sql: string): FakeStatement => {
    if (/MAX\(id\), 0\) AS id FROM access_log$/.test(sql.trim())) return { get: () => ({ id: handlers.maxId }) };
    if (/SELECT user_id FROM access_log WHERE user_id >/.test(sql)) {
      return {
        get: (cursor: unknown) => {
          probes.push(tickProbe());
          const next = cursor === "" ? 0 : (position.get(String(cursor)) ?? -2) + 1;
          return next >= 0 && next < users.length ? { user_id: users[next] } : undefined;
        }
      };
    }
    if (/MAX\(id\), 0\) AS id FROM access_log WHERE user_id/.test(sql)) return { get: () => ({ id: 1 }) };
    if (/FROM inferred_rebuild_state/.test(sql)) return { get: () => undefined };
    if (/SELECT id, user_id FROM access_log WHERE id >/.test(sql)) {
      return {
        all: (afterId: unknown, limit: unknown) => {
          pageLimits.push(Number(limit));
          probes.push(tickProbe());
          return handlers.pageRows?.(Number(afterId), Number(limit)) ?? [];
        }
      };
    }
    throw new Error(`unexpected SQL in fake: ${sql}`);
  };
  const db = { prepare: statement } as unknown as Database.Database;
  return { db, pageLimits, probes, bindTicker: (fn: () => number) => { tickProbe = fn; } };
}

beforeEach(() => resetHeavyWorkCapacityForTests());
afterEach(() => resetHeavyWorkCapacityForTests());

describe("HPH-11 poll: one million new audit rows are read in bounded pages with a yield between pages", () => {
  it("never reads more than INFERRED_POLL_PAGE rows per call and always yields to a macrotask between pages", async () => {
    const ticker = startMacrotaskTicker();
    const fake = fakeDb({
      maxId: 0,
      pageRows: (afterId, limit) => {
        const last = Math.min(afterId + limit, MILLION);
        const rows: Array<{ id: number; user_id: string }> = [];
        for (let id = afterId + 1; id <= last; id += 1) rows.push({ id, user_id: `u-${id % 5000}` });
        return rows;
      }
    });
    fake.bindTicker(() => ticker.state.ticks);
    const rebuilt: string[] = [];
    const maintainer = createInferredTurnMaintainer({ getDb: async () => fake.db, rebuild: async (u) => { rebuilt.push(u); }, now: () => NOW });

    await maintainer.pollOnce(); // first poll performs the (empty) full scan
    fake.probes.length = 0;
    fake.pageLimits.length = 0;
    const startedTicks = ticker.state.ticks;
    await maintainer.pollOnce();
    ticker.stop();

    const expectedPages = Math.floor(MILLION / INFERRED_POLL_PAGE) + 1; // last call returns an empty page
    expect(fake.pageLimits).toHaveLength(expectedPages);
    expect(fake.pageLimits.every((limit) => limit === INFERRED_POLL_PAGE)).toBe(true);
    // Between two page reads at least one macrotask turn happened (no two pages back to back).
    expect(longestRunWithoutYield(fake.probes)).toBe(1);
    expect(ticker.state.ticks - startedTicks).toBeGreaterThanOrEqual(expectedPages - 1);
    // One touch per distinct user, regardless of 1M rows.
    expect(maintainer.status().pendingUsers).toBe(5000);
    await maintainer.runPass();
    expect(rebuilt).toHaveLength(5000);
    expect(new Set(rebuilt).size).toBe(5000);
  }, 60_000);
});

describe("HPH-11 startup scan: probing a very large user population yields every INFERRED_SCAN_YIELD_USERS users", () => {
  it("never probes more than the yield interval between two macrotask turns", async () => {
    const userCount = 100_000;
    const users = Array.from({ length: userCount }, (_, i) => `user-${String(i).padStart(6, "0")}`);
    const ticker = startMacrotaskTicker();
    const fake = fakeDb({ maxId: MILLION, users });
    fake.bindTicker(() => ticker.state.ticks);
    const maintainer = createInferredTurnMaintainer({ getDb: async () => fake.db, rebuild: async () => {}, now: () => NOW });

    const startedTicks = ticker.state.ticks;
    await maintainer.pollOnce(); // not yet scanned → full scan only
    ticker.stop();

    expect(fake.probes.length).toBe(userCount + 1); // every user plus the terminating empty probe
    expect(longestRunWithoutYield(fake.probes)).toBeLessThanOrEqual(INFERRED_SCAN_YIELD_USERS + 1);
    expect(ticker.state.ticks - startedTicks).toBeGreaterThanOrEqual(Math.floor(userCount / INFERRED_SCAN_YIELD_USERS));
    expect(maintainer.status().pendingUsers).toBe(userCount);
  }, 60_000);
});

describe("HPH-11 event-loop delay proxy on a real in-memory SQLite with one million audit rows", () => {
  it("keeps scan and poll event-loop delay p99 far below the 250 ms HPH-11 bound", async () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, user_id TEXT NOT NULL);
      CREATE INDEX idx_al_user_ts ON access_log(user_id, ts);
      CREATE TABLE inferred_rebuild_state (user_id TEXT PRIMARY KEY, status TEXT NOT NULL, watermark TEXT, updated_at TEXT NOT NULL);
    `);
    const insert = db.prepare(`INSERT INTO access_log (ts, user_id) VALUES (?, ?)`);
    const fill = (rows: number, users: number, startIndex: number) => db.transaction(() => {
      for (let i = 0; i < rows; i += 1) insert.run(iso(-86_400_000 + (startIndex + i)), `user-${(startIndex + i) % users}`);
    })();
    fill(MILLION, 20_000, 0);

    const rebuilt: string[] = [];
    const maintainer = createInferredTurnMaintainer({ getDb: async () => db, rebuild: async (u) => { rebuilt.push(u); }, now: () => NOW });

    // Fixture inserts are synchronous by construction, so only the maintainer work is sampled.
    const measure = async (work: () => Promise<void>) => {
      const histogram = monitorEventLoopDelay({ resolution: 5 });
      let maxGapMs = 0;
      let last = performance.now();
      const sampler = setInterval(() => {
        const nowMs = performance.now();
        maxGapMs = Math.max(maxGapMs, nowMs - last - 5);
        last = nowMs;
      }, 5);
      histogram.enable();
      try {
        await work();
      } finally {
        histogram.disable();
        clearInterval(sampler);
      }
      return { p99Ms: histogram.percentile(99) / 1e6, maxGapMs };
    };

    // Startup scan over 20k users / 1M rows.
    const scan = await measure(() => maintainer.pollOnce());
    fill(300_000, 20_000, MILLION);
    // 150 pages of 2000 new rows, then the pump over 20k dirty users.
    const poll = await measure(async () => {
      await maintainer.pollOnce();
      await maintainer.runPass();
    });

    expect(rebuilt.length).toBe(20_000);
    expect(maintainer.status().complete).toBe(true);
    // Proxy only: real HPH-11 is measured on target-3m. The bound here is the same 250 ms.
    for (const phase of [scan, poll]) {
      expect(phase.p99Ms).toBeLessThanOrEqual(250);
      expect(phase.maxGapMs).toBeLessThanOrEqual(250);
    }
    console.info("[HPH-11 proxy]", JSON.stringify({ scan, poll }));
    db.close();
  }, 180_000);
});

describe("HPH-11 background pump: single flight and capacity back-off with a large dirty set", () => {
  it("never overlaps rebuilds across concurrent triggers and rebuilds every dirty user exactly once", async () => {
    const maintainer = (() => {
      let inFlight = 0;
      let peak = 0;
      const counts = new Map<string, number>();
      const m = createInferredTurnMaintainer({
        getDb: async () => ({}) as Database.Database,
        rebuild: async (userId) => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          counts.set(userId, (counts.get(userId) ?? 0) + 1);
          await Promise.resolve();
          inFlight -= 1;
        },
        now: () => NOW
      });
      return { m, peak: () => peak, counts };
    })();
    const total = 5000;
    for (let i = 0; i < total; i += 1) maintainer.m.markDirty(`pump-${String(i).padStart(5, "0")}`);
    await Promise.all([maintainer.m.runPass(), maintainer.m.runPass(), maintainer.m.runPass()]);
    await maintainer.m.runPass();

    expect(maintainer.peak()).toBe(1);
    expect(maintainer.counts.size).toBe(total);
    expect([...maintainer.counts.values()].every((n) => n === 1)).toBe(true);
    expect(maintainer.m.status()).toMatchObject({ complete: true, pendingUsers: 0 });
  }, 60_000);

  it("keeps users dirty and does not re-admit the pump for HEAVY_BACKGROUND_RETRY_MS after a capacity rejection", async () => {
    let clock = NOW;
    const rebuilt: string[] = [];
    const maintainer = createInferredTurnMaintainer({
      getDb: async () => ({}) as Database.Database,
      rebuild: async (u) => { rebuilt.push(u); },
      now: () => clock
    });
    let release!: () => void;
    const held = submitHeavyWork({
      class: "audit_rebuild",
      identity: "__background_pump__",
      singletonKey: "audit_rebuild_background_pump",
      run: () => new Promise<void>((resolve) => { release = resolve; })
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    maintainer.markDirty("busy-user");
    await maintainer.runPass();
    expect(rebuilt).toEqual([]);
    expect(maintainer.status()).toMatchObject({ complete: false, pendingUsers: 1 });

    release();
    await held;
    clock += HEAVY_BACKGROUND_RETRY_MS - 1;
    await maintainer.runPass();
    expect(rebuilt).toEqual([]); // still inside the back-off window

    clock += 1;
    await maintainer.runPass();
    expect(rebuilt).toEqual(["busy-user"]);
    expect(maintainer.status()).toMatchObject({ complete: true, pendingUsers: 0 });
  });
});
