
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectionOptions } from "mysql2";
import { CATALOG_SCAN_TIMEOUT_MS } from "../catalog-database";
import {
  createExternalProbeClock,
  EXTERNAL_CATALOG_PROBE_BUDGET_MS,
  openExternalCatalogSession,
  type CatalogShowConnection
} from "../catalog-show";
import type { DirectConnectionConfig } from "../catalog-show";
import { clearLiveCatalogCache, listLiveSchemas, peekLiveSchemasCache } from "../live-catalog";
import type { ConnectionInfo } from "../model";

/**
 * REQ-0173 T05 — single-connection external catalog probe.
 * Local fixture project + mock mysql2 driver; no real database, no network.
 */

const PASSWORD = "fixture-private-password";
const roots: string[] = [];

afterEach(async () => {
  clearLiveCatalogCache();
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "external-catalog-session-"));
  roots.push(root);
  await mkdir(path.join(root, ".ktx/secrets"), { recursive: true });
  await writeFile(path.join(root, ".ktx/secrets/hive-1-password"), PASSWORD, { mode: 0o600 });
  await writeFile(
    path.join(root, "ktx.yaml"),
    stringify({
      connections: {
        "hive-1": {
          driver: "mysql",
          host: "db.invalid",
          port: 9030,
          username: "reader",
          database: "hive.dw",
          password: "file:.ktx/secrets/hive-1-password"
        }
      }
    })
  );
  return root;
}

const hiveConn: ConnectionInfo = {
  id: "hive-1",
  driver: "mysql",
  wireProtocol: "mysql",
  database: "hive.dw",
  schemas: ["dw"],
  enabledTables: []
};

type QueryCallback = (error: Error | null, rows?: unknown, fields?: Array<{ name: string }>) => void;
type QueryHandler = (sql: string) => unknown[][] | Error;

/** Mock mysql2 driver with the callback surface the direct adapter uses. */
function fixtureDriver(handler: QueryHandler) {
  const conn = Object.assign(new EventEmitter(), {
    connect: vi.fn((callback: (error: Error | null) => void) => callback(null)),
    query: vi.fn((options: { sql: string; timeout: number; rowsAsArray: true }, callback: QueryCallback) => {
      const answer = handler(options.sql);
      if (answer instanceof Error) return callback(answer);
      return callback(null, answer, [{ name: "c" }]);
    }),
    destroy: vi.fn()
  });
  const createConnectionImpl = vi.fn((_options: ConnectionOptions) => conn as unknown as CatalogShowConnection);
  return { conn, createConnectionImpl };
}

function twoHundredSchemas(sql: string): unknown[][] | Error {
  if (sql === "SHOW DATABASES FROM `hive`") {
    return [["sys"], ["information_schema"], ...Array.from({ length: 200 }, (_, index) => [`s${index}`])];
  }
  const match = sql.match(/^SHOW TABLES FROM `hive`\.`s(\d+)`$/);
  if (match) return Array.from({ length: Number(match[1]) + 1 }, (_, index) => [`t${index}`]);
  return new Error(`unexpected SQL: ${sql}`);
}

function dwCatalog(sql: string): unknown[][] | Error {
  if (sql === "SHOW DATABASES FROM `hive`") return [["dw"]];
  if (sql === "SHOW TABLES FROM `hive`.`dw`") return [["t1"], ["t2"], ["t3"]];
  return new Error(`unexpected SQL: ${sql}`);
}

function sessionDeps(createConnectionImpl: (options: ConnectionOptions) => CatalogShowConnection) {
  return {
    readConnectionsImpl: async () => [hiveConn],
    openExternalCatalogSessionImpl: (projectRoot: string, connectionId: string) =>
      openExternalCatalogSession(projectRoot, connectionId, {}, { createConnectionImpl })
  };
}

/** Deterministic monotonic clock driven by the test, no sleeps. */
function manualClock(start = 0) {
  const state = { current: start };
  return {
    now: () => state.current,
    advance: (ms: number) => {
      state.current += ms;
    }
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type ConnectCallback = (error: Error | null) => void;

/** Let the session continue past the just-released callback before the next step. */
const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

/** Driver whose connect/query callbacks are held back until the test releases them. */
function heldDriver() {
  const held: { connect?: ConnectCallback; query?: QueryCallback } = {};
  const conn = Object.assign(new EventEmitter(), {
    connect: vi.fn((callback: ConnectCallback) => {
      held.connect = callback;
    }),
    query: vi.fn((_options: { sql: string; timeout: number; rowsAsArray: true }, callback: QueryCallback) => {
      held.query = callback;
    }),
    destroy: vi.fn()
  });
  const createConnectionImpl = vi.fn((_options: ConnectionOptions) => conn as unknown as CatalogShowConnection);
  return { conn, createConnectionImpl, held };
}

describe("REQ-0173 T05 external catalog single-connection probe", () => {
  it("serves one 200-schema probe over exactly one connection with exact counts", async () => {
    const root = await fixture();
    const driver = fixtureDriver(twoHundredSchemas);
    const result = await listLiveSchemas(root, "hive-1", { refresh: true }, sessionDeps(driver.createConnectionImpl));

    expect(result.status).toBe("ok");
    expect(result.schemas).toHaveLength(200);
    expect(result.schemas[0]).toEqual({ schema: "s0", tableCount: 1 });
    expect(result.schemas[199]).toEqual({ schema: "s199", tableCount: 200 });
    // 一次实际探测：恰好一条已授权连接，全部语句走完即销毁。
    expect(driver.createConnectionImpl).toHaveBeenCalledOnce();
    expect(driver.conn.connect).toHaveBeenCalledOnce();
    const statements = driver.conn.query.mock.calls.map((call) => (call[0] as { sql: string }).sql);
    expect(statements).toEqual([
      "SHOW DATABASES FROM `hive`",
      ...Array.from({ length: 200 }, (_, index) => `SHOW TABLES FROM \`hive\`.\`s${index}\``)
    ]);
    expect(driver.conn.destroy).toHaveBeenCalledOnce();
    // 握手参数：只读目录握手不带默认库、禁多语句；时限受原单条上限与整体预算约束。
    const params = driver.createConnectionImpl.mock.calls[0][0];
    expect(params).toMatchObject({ host: "db.invalid", port: 9030, user: "reader", password: PASSWORD, multipleStatements: false });
    expect(params).not.toHaveProperty("database");
    expect(params.connectTimeout).toBeGreaterThan(0);
    expect(params.connectTimeout).toBeLessThanOrEqual(EXTERNAL_CATALOG_PROBE_BUDGET_MS);
    for (const call of driver.conn.query.mock.calls) {
      const timeout = (call[0] as { timeout: number }).timeout;
      expect(timeout).toBeGreaterThan(0);
      expect(timeout).toBeLessThanOrEqual(CATALOG_SCAN_TIMEOUT_MS);
    }
    expect(JSON.stringify(result)).not.toContain(PASSWORD);

    // 温缓存直出，不再重连。
    const cached = await listLiveSchemas(root, "hive-1", {}, { readConnectionsImpl: async () => [hiveConn] });
    expect(cached.cached).toBe(true);
    expect(cached.schemas).toEqual(result.schemas);
    expect(driver.createConnectionImpl).toHaveBeenCalledOnce();
  });

  it("terminates the connection at the absolute deadline and drops late driver callbacks", async () => {
    const root = await fixture();
    let lateCallback: QueryCallback | undefined;
    const conn = Object.assign(new EventEmitter(), {
      connect: vi.fn((callback: (error: Error | null) => void) => callback(null)),
      query: vi.fn((_options: { sql: string; timeout: number }, callback: QueryCallback) => {
        lateCallback = callback; // the driver never answers; only the deadline can end this statement
      }),
      destroy: vi.fn()
    });
    const createConnectionImpl = vi.fn(() => conn as unknown as CatalogShowConnection);
    const session = await openExternalCatalogSession(root, "hive-1", { budgetMs: 600 }, { createConnectionImpl });

    const clockA = performance.now();
    const answer = await session.run("SHOW DATABASES FROM `hive`");
    const elapsed = performance.now() - clockA;
    expect(answer.ok).toBe(false);
    expect(answer.stderr).toBe("Catalog connection/query timed out");
    expect(elapsed).toBeGreaterThanOrEqual(550);
    expect(elapsed).toBeLessThan(10_000);
    expect(conn.destroy).toHaveBeenCalledTimes(1);
    expect(session.remainingMs()).toBeLessThanOrEqual(50);

    // 截止后晚到的结果与连接错误都被丢弃。
    lateCallback?.(null, [["dw"]], [{ name: "Database" }]);
    conn.emit("error", new Error(`socket closed by ${PASSWORD}`));
    const next = await session.run("SHOW TABLES FROM `hive`.`dw`");
    expect(next.ok).toBe(false);
    expect(next.stderr).toBe("Catalog connection/query timed out");
    expect(conn.query).toHaveBeenCalledOnce();
    session.close();
    expect(conn.destroy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([answer, next])).not.toContain(PASSWORD);
  });

  it("terminates a hanging handshake at the absolute deadline", async () => {
    const root = await fixture();
    const conn = Object.assign(new EventEmitter(), {
      connect: vi.fn((_callback: (error: Error | null) => void) => undefined), // never answers
      query: vi.fn(),
      destroy: vi.fn()
    });
    const createConnectionImpl = vi.fn(() => conn as unknown as CatalogShowConnection);
    const session = await openExternalCatalogSession(root, "hive-1", { budgetMs: 600 }, { createConnectionImpl });
    const answer = await session.run("SHOW DATABASES FROM `hive`");
    expect(answer.ok).toBe(false);
    expect(answer.stderr).toBe("Catalog connection/query timed out");
    expect(conn.destroy).toHaveBeenCalledTimes(1);
    session.close();
    expect(conn.destroy).toHaveBeenCalledTimes(1);
  });

  it("never publishes partial results, keeps the last complete cache, and a later retry succeeds", async () => {
    const root = await fixture();
    const depsFor = (createConnectionImpl: (options: ConnectionOptions) => CatalogShowConnection) => ({
      ...sessionDeps(createConnectionImpl),
      generation: 5,
      currentGeneration: () => 5
    });

    const first = fixtureDriver(dwCatalog);
    const ok = await listLiveSchemas(root, "hive-1", { refresh: true }, depsFor(first.createConnectionImpl));
    expect(ok.status).toBe("ok");
    expect(ok.schemas).toEqual([{ schema: "dw", tableCount: 3 }]);

    const broken = fixtureDriver((sql) =>
      sql.startsWith("SHOW TABLES") ? new Error("Access denied for database dw") : dwCatalog(sql)
    );
    const failed = await listLiveSchemas(root, "hive-1", { refresh: true }, depsFor(broken.createConnectionImpl));
    expect(failed.status).toBe("error");
    expect(failed.schemas).toEqual([]);
    expect(failed.reason).toContain("Access denied");
    expect(broken.conn.destroy).toHaveBeenCalledOnce();
    // 失败分支不写部分结果，同代上一次完整缓存保留。
    expect(JSON.stringify(failed)).not.toContain(PASSWORD);
    expect(peekLiveSchemasCache(root, "hive-1", 5)?.schemas).toEqual([{ schema: "dw", tableCount: 3 }]);

    const retried = fixtureDriver(dwCatalog);
    const retry = await listLiveSchemas(root, "hive-1", { refresh: true }, depsFor(retried.createConnectionImpl));
    expect(retry.status).toBe("ok");
    expect(retry.schemas).toEqual([{ schema: "dw", tableCount: 3 }]);
    expect(retried.createConnectionImpl).toHaveBeenCalledOnce();
    expect(peekLiveSchemasCache(root, "hive-1", 5)?.schemas).toEqual([{ schema: "dw", tableCount: 3 }]);
  });

  it("never caches a probe produced under a superseded config generation", async () => {
    const root = await fixture();
    const driver = fixtureDriver(dwCatalog);
    const result = await listLiveSchemas(root, "hive-1", { refresh: true }, {
      ...sessionDeps(driver.createConnectionImpl),
      generation: 5,
      currentGeneration: () => 6 // 探测期间配置换代
    });
    expect(result.status).toBe("ok");
    expect(driver.conn.destroy).toHaveBeenCalledOnce();
    expect(peekLiveSchemasCache(root, "hive-1", 5)).toBeNull();
    expect(peekLiveSchemasCache(root, "hive-1", 6)).toBeNull();
  });

  it("refuses non-catalog statements without touching the driver", async () => {
    const root = await fixture();
    const driver = fixtureDriver(dwCatalog);
    const session = await openExternalCatalogSession(root, "hive-1", {}, driver);
    for (const sql of [
      "SELECT * FROM `hive`.`dw`.`t`",
      "DROP TABLE `hive`.`dw`.`t`",
      "SHOW TABLES FROM `hive`.IF(1,SLEEP(1),0)",
      "SHOW CREATE TABLE `hive`.`dw`.`t`; DROP TABLE `hive`.`dw`.`t`"
    ]) {
      const refused = await session.run(sql);
      expect(refused.ok).toBe(false);
      expect(refused.stderr).toBe("Unsupported catalog statement");
    }
    expect(driver.conn.query).not.toHaveBeenCalled();
    // 语法拒绝是本地裁决，会话仍可用于下一条合法语句。
    const answer = await session.run("SHOW DATABASES FROM `hive`");
    expect(answer.ok).toBe(true);
    expect(driver.conn.query).toHaveBeenCalledOnce();
    session.close();
    expect(driver.conn.destroy).toHaveBeenCalledOnce();
  });

  it("reports configuration errors with the public vocabulary before any connection", async () => {
    const root = await fixture();
    const createConnectionImpl = vi.fn();
    await expect(
      openExternalCatalogSession(root, "missing-connection", {}, { createConnectionImpl })
    ).rejects.toThrow("Invalid catalog connection configuration");
    expect(createConnectionImpl).not.toHaveBeenCalled();
  });

  it("uses a 120 s absolute budget by default", () => {
    expect(EXTERNAL_CATALOG_PROBE_BUDGET_MS).toBe(120_000);
  });
});

describe("REQ-0173 T05 probe deadline — deterministic late callbacks", () => {
  it("checks the absolute deadline when the connect callback arrives, even before the timer fires", async () => {
    const root = await fixture();
    const driver = heldDriver();
    const clock = manualClock();
    const session = await openExternalCatalogSession(root, "hive-1", { monotonicNow: clock.now }, driver);
    const pending = session.run("SHOW DATABASES FROM `hive`");
    clock.advance(121_000); // 绝对预算已耗尽，调度定时器尚未走到。
    driver.held.connect?.(null);
    const answer = await pending;
    expect(answer.ok).toBe(false);
    expect(answer.stderr).toBe("Catalog connection/query timed out");
    expect(driver.conn.query).not.toHaveBeenCalled();
    expect(driver.conn.destroy).toHaveBeenCalledTimes(1);
    session.close();
    expect(driver.conn.destroy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(answer)).not.toContain(PASSWORD);
  });

  it("checks the per-stage allowance when the query callback arrives even though the absolute budget remains", async () => {
    const root = await fixture();
    const driver = heldDriver();
    const clock = manualClock();
    const session = await openExternalCatalogSession(root, "hive-1", { monotonicNow: clock.now }, driver);
    const pending = session.run("SHOW DATABASES FROM `hive`", { timeoutMs: 5_000 });
    driver.held.connect?.(null); // 立即完成握手
    await flushMicrotasks();
    expect(driver.conn.query).toHaveBeenCalledOnce();
    clock.advance(6_000); // 超过单条 5s 限额，但距绝对 120s 预算尚远
    driver.held.query?.(null, [["dw"]], [{ name: "Database" }]);
    const answer = await pending;
    expect(answer.ok).toBe(false);
    expect(answer.stderr).toBe("Catalog connection/query timed out");
    expect(session.remainingMs()).toBe(114_000);
    expect(driver.conn.destroy).toHaveBeenCalledTimes(1);
    expect(driver.conn.query).toHaveBeenCalledOnce();
    session.close();
  });

  it("recomputes the query allowance from the remaining budget after a 30 s handshake (accepted path)", async () => {
    const root = await fixture();
    const driver = heldDriver();
    const clock = manualClock();
    const session = await openExternalCatalogSession(root, "hive-1", { monotonicNow: clock.now }, driver);
    const pending = session.run("SHOW DATABASES FROM `hive`");
    clock.advance(30_000); // 握手耗时 30s
    driver.held.connect?.(null);
    await flushMicrotasks();
    // 查询时限必须是剩余预算（90s），而不是原单条上限（120s）。
    expect(driver.conn.query).toHaveBeenCalledOnce();
    expect((driver.conn.query.mock.calls[0][0] as { timeout: number }).timeout).toBe(90_000);
    driver.held.query?.(null, [["dw"]], [{ name: "Database" }]);
    const answer = await pending;
    expect(answer.ok).toBe(true);
    expect(answer.json).toMatchObject({ rows: [["dw"]] });
    expect(session.remainingMs()).toBe(90_000);
    session.close();
    expect(driver.conn.destroy).toHaveBeenCalledTimes(1);
  });

  it("bounds a stalled direct config read even when its promise never settles", async () => {
    const root = await fixture();
    const driver = heldDriver();
    vi.useFakeTimers();
    try {
      const pending = openExternalCatalogSession(
        root,
        "hive-1",
        { readConfigImpl: () => new Promise<DirectConnectionConfig>(() => {}) },
        driver
      );
      const assertion = expect(pending).rejects.toThrow("Catalog connection/query timed out");
      await vi.advanceTimersByTimeAsync(EXTERNAL_CATALOG_PROBE_BUDGET_MS);
      await assertion;
      expect(driver.createConnectionImpl).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a config read whose callback arrives past the deadline without creating a driver", async () => {
    const root = await fixture();
    const driver = heldDriver();
    const clock = manualClock();
    const gate = deferred<DirectConnectionConfig>();
    const pending = openExternalCatalogSession(
      root,
      "hive-1",
      { monotonicNow: clock.now, readConfigImpl: () => gate.promise },
      driver
    );
    const assertion = expect(pending).rejects.toThrow("Catalog connection/query timed out");
    clock.advance(121_000);
    gate.resolve({ host: "db.invalid", port: 9030, user: "reader", password: PASSWORD, unsupportedOptions: [] });
    await assertion;
    expect(driver.createConnectionImpl).not.toHaveBeenCalled();
  });

  it("connects to the authoritative YAML endpoint when the caller snapshot matches", async () => {
    const root = await fixture();
    const driver = fixtureDriver((sql) => (sql === "SHOW DATABASES FROM `hive`" ? [["dw"]] : new Error(`unexpected SQL: ${sql}`)));
    const session = await openExternalCatalogSession(
      root,
      "hive-1",
      { expected: { host: "db.invalid", port: 9030, database: "hive.dw", externalCatalogName: "hive" } },
      driver
    );
    const answer = await session.run("SHOW DATABASES FROM `hive`");
    expect(answer.ok).toBe(true);
    expect(driver.createConnectionImpl).toHaveBeenCalledOnce();
    // endpoint 与身份始终来自本次权威 YAML 读取；expected 只做同探测内漂移校验。
    expect(driver.createConnectionImpl.mock.calls[0][0]).toMatchObject({
      host: "db.invalid",
      port: 9030,
      user: "reader",
      password: PASSWORD
    });
    session.close();
    expect(driver.conn.destroy).toHaveBeenCalledTimes(1);
  });

  it("rejects before any driver when the actual YAML endpoint changed: a new credential never hits the old host", async () => {
    const root = await fixture();
    const ROTATED = "rotated-private-password";
    // 凭据轮换：同名密钥文件写入新内容（密钥路径规约只允许 <connId>-password）。
    await writeFile(path.join(root, ".ktx/secrets/hive-1-password"), ROTATED, { mode: 0o600 });
    await writeFile(
      path.join(root, "ktx.yaml"),
      stringify({
        connections: {
          "hive-1": {
            driver: "mysql",
            host: "moved.invalid",
            port: 3901,
            username: "writer2",
            database: "hive.dw",
            password: "file:.ktx/secrets/hive-1-password"
          }
        }
      })
    );
    // 调用方仍持有探测起跑时的旧快照：在任何握手与密钥读取前拒绝，
    // 新凭据不会落到旧主机，旧快照也不会静默连到新主机。
    const blocked = vi.fn();
    await expect(
      openExternalCatalogSession(
        root,
        "hive-1",
        { expected: { host: "db.invalid", port: 9030, database: "hive.dw", externalCatalogName: "hive" } },
        { createConnectionImpl: blocked }
      )
    ).rejects.toThrow("Catalog connection configuration changed");
    expect(blocked).not.toHaveBeenCalled();

    // 与现状对齐的新快照常开：endpoint 与新凭据都来自当前权威 YAML。
    const driver = fixtureDriver((sql) => (sql === "SHOW DATABASES FROM `hive`" ? [["dw"]] : new Error(`unexpected SQL: ${sql}`)));
    const session = await openExternalCatalogSession(
      root,
      "hive-1",
      { expected: { host: "moved.invalid", port: 3901, database: "hive.dw", externalCatalogName: "hive" } },
      driver
    );
    const answer = await session.run("SHOW DATABASES FROM `hive`");
    expect(answer.ok).toBe(true);
    expect(driver.createConnectionImpl.mock.calls[0][0]).toMatchObject({
      host: "moved.invalid",
      port: 3901,
      user: "writer2",
      password: ROTATED
    });
    session.close();
    expect(driver.conn.destroy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(answer)).not.toContain(ROTATED);
  });

  it("probe clock: expire listeners fire once with the remaining budget clamped at zero", async () => {
    const clock = manualClock();
    const probe = createExternalProbeClock(120_000, clock.now);
    expect(probe.remaining()).toBe(120_000);
    expect(probe.expired()).toBe(false);
    clock.advance(60_000);
    expect(probe.remaining()).toBe(60_000);
    clock.advance(61_000);
    expect(probe.remaining()).toBe(0);
    expect(probe.expired()).toBe(true);
    expect(() => probe.check()).toThrow("Catalog connection/query timed out");
    const fired = vi.fn();
    probe.onExpire(fired);
    expect(fired).toHaveBeenCalledOnce();
    probe.dispose();
  });
});
