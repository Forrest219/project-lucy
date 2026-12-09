import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { YamlUser } from "../admin/access-config.js";
import { getAgentConfigTimelineMap, getLastBusinessUseMap, getLastUsedMap } from "../admin/agents.js";
import { captureAgentAuditReadSnapshot, queryAgentStatsFromDb, queryGlobalActiveTokenCount, queryLastUsedMapFromDb } from "../admin/agent-statistics-queries.js";
import { buildAgentStatsWindow } from "../admin/metric-window.js";
import { AGENT_STATS_RANGES } from "../../src/lib/agentStatsRange.js";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit.js";
import { defaultUsageConditionSql } from "../proxy/usage-classification.js";

// REQ-0173 SC-12（Plan T11）：令牌页「最近使用」按用户＋令牌前缀走索引 LIMIT 1，
// 输出与改前 ROW_NUMBER() 全量窗口逐字段等价；Agent 时间线走 (target_id, ts) 索引。

const P1 = "sha256:aaaaaaaaaaaa";
const P2 = "sha256:bbbbbbbbbbbb";
const P3 = "sha256:cccccccccccc";
const P_REMOVED = "sha256:dddddddddddd";

function token(prefix: string, label: string) {
  return { hash: `${prefix}${"0".repeat(64 - (prefix.length - "sha256:".length))}`, label, created: "2026-01-01" };
}

const USERS: YamlUser[] = [
  { id: "alice", name: "Alice", enabled: true, tokens: [token(P1, "a1"), token(P2, "a2")] },
  { id: "bob", name: "Bob", enabled: true, tokens: [token(P3, "b1")] },
  { id: "carol", name: "Carol", enabled: true, tokens: [] },
  { id: "dave", name: "Dave", enabled: true, tokens: [token(P1, "d1")] }
] as YamlUser[];

const LEGACY_BUSINESS_SQL = (placeholders: string) => `SELECT user_id, token_hash_prefix, ts
  FROM (
    SELECT user_id, token_hash_prefix, ts,
      ROW_NUMBER() OVER (PARTITION BY user_id, token_hash_prefix ORDER BY ts DESC, id DESC) AS rn
    FROM access_log
    WHERE user_id IN (${placeholders}) AND token_hash_prefix IS NOT NULL
      AND ${defaultUsageConditionSql().sql}
  )
  WHERE rn = 1`;

let root: string;
let oldDb: string | undefined;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-gov-read-sql-"));
  oldDb = process.env.LUCY_AUDIT_DB;
  process.env.LUCY_AUDIT_DB = path.join(root, "audit.sqlite");
  resetAuditDbForTests();
});

afterEach(async () => {
  resetAuditDbForTests();
  if (oldDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = oldDb;
  await rm(root, { recursive: true, force: true });
});

async function seed(): Promise<void> {
  const db = await getAuditDb();
  const insert = db.prepare(`INSERT INTO access_log(ts,user_id,tool,outcome,duration_ms,request_id,policy_version,token_hash_prefix,client_ip,eval_mark)
    VALUES (?,?,?,?,1,?,'p',?,?,?)`);
  const rows: Array<[string, string, string, string | null, number]> = [
    ["2026-12-01T00:00:00.000Z", "alice", "lucy_query", P1, 0],
    ["2026-12-02T00:00:00.000Z", "alice", "tools/list", P1, 0],
    ["2026-12-02T00:00:00.000Z", "alice", "lucy_catalog", P1, 0],
    ["2026-12-02T00:00:00.000Z", "alice", "lucy_read_source", P1, 0],
    ["2026-12-03T00:00:00.000Z", "alice", "initialize", P1, 0],
    ["2026-12-04T00:00:00.000Z", "alice", "lucy_query", P1, 1],
    ["2026-12-01T00:00:00.000Z", "alice", "initialize", P2, 0],
    ["2026-12-05T00:00:00.000Z", "alice", "lucy_query", P_REMOVED, 0],
    ["2026-12-06T00:00:00.000Z", "bob", "lucy_query", P3, 0],
    ["2026-12-06T00:00:00.000Z", "bob", "lucy_explain_query", P3, 0],
    ["2026-12-07T00:00:00.000Z", "bob", "lucy_query", null, 0],
    ["2026-12-08T00:00:00.000Z", "dave", "lucy_query", P1, 0],
    ["2026-12-08T00:00:00.000Z", "eve", "lucy_query", P1, 0]
  ];
  rows.forEach(([ts, user, tool, prefix, evalMark], index) =>
    insert.run(ts, user, tool, "ok", `r${index}`, prefix, "198.51.100.1", evalMark));
}

function configuredPairs(): Array<[string, string]> {
  return USERS.flatMap((user) => user.tokens.map((t) => [user.id, t.hash.slice(0, 19)] as [string, string]));
}

function explain(db: Awaited<ReturnType<typeof getAuditDb>>, sql: string, binds: unknown[]): string[] {
  return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...binds) as Array<{ detail: string }>).map((row) => row.detail);
}

function captureSql<T>(db: Awaited<ReturnType<typeof getAuditDb>>, run: () => Promise<T>): Promise<{ result: T; sql: string[] }> {
  const original = db.prepare.bind(db);
  const sql: string[] = [];
  (db as { prepare: typeof db.prepare }).prepare = ((text: string) => {
    sql.push(text);
    return original(text);
  }) as typeof db.prepare;
  return run()
    .then((result) => ({ result, sql }))
    .finally(() => {
      (db as { prepare: typeof db.prepare }).prepare = original;
    });
}

function captureStatements<T>(db: Awaited<ReturnType<typeof getAuditDb>>, run: () => Promise<T>): Promise<{ result: T; statements: Array<{ text: string; binds: unknown[] }> }> {
  const original = db.prepare.bind(db);
  const statements: Array<{ text: string; binds: unknown[] }> = [];
  (db as { prepare: typeof db.prepare }).prepare = ((text: string) => {
    const statement = original(text);
    for (const method of ["all", "get", "run"] as const) {
      const call = statement[method].bind(statement) as (...args: unknown[]) => unknown;
      (statement as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
        statements.push({ text, binds: args });
        return call(...args);
      };
    }
    return statement;
  }) as typeof db.prepare;
  return run()
    .then((result) => ({ result, statements }))
    .finally(() => {
      (db as { prepare: typeof db.prepare }).prepare = original;
    });
}

describe("REQ-0173 SC-12 governance read SQL bounds", () => {
  it("token-page last business use equals the legacy window for every configured token", async () => {
    await seed();
    const db = await getAuditDb();
    const ids = USERS.map((user) => user.id);
    const legacy = db.prepare(LEGACY_BUSINESS_SQL(ids.map(() => "?").join(", "))).all(...ids) as Array<{ user_id: string; token_hash_prefix: string; ts: string }>;
    const legacyMap = new Map(legacy.map((row) => [`${row.user_id}|${row.token_hash_prefix}`, row.ts]));
    const bounded = await getLastBusinessUseMap(USERS);
    for (const [userId, prefix] of configuredPairs()) {
      expect(bounded.get(userId)?.get(prefix)).toBe(legacyMap.get(`${userId}|${prefix}`));
    }
    expect(bounded.get("alice")?.has(P2)).toBe(false);
    expect(bounded.get("dave")?.get(P1)).toBe("2026-12-08T00:00:00.000Z");
  });

  it("token-page last MCP access equals the legacy unconfigured read for every configured token", async () => {
    await seed();
    const ids = USERS.map((user) => user.id);
    const legacy = await getLastUsedMap(ids);
    const bounded = await getLastUsedMap(ids, undefined, USERS);
    for (const [userId, prefix] of configuredPairs()) {
      expect(bounded.get(userId)?.get(prefix)).toEqual(legacy.get(userId)?.get(prefix));
    }
    for (const user of USERS) expect(bounded.has(user.id) || !user.tokens.length || !legacy.get(user.id)).toBe(true);
  });

  it("a legacy user without a tokens list does not hide other users' usage", async () => {
    await seed();
    const users = [{ id: "legacy", name: "Legacy", enabled: true } as unknown as YamlUser, USERS[0]!];
    const business = await getLastBusinessUseMap(users);
    const lastUsed = await getLastUsedMap(users.map((user) => user.id), undefined, users);
    expect(business.get("alice")?.get(P1)).toBeTruthy();
    expect(lastUsed.get("alice")?.get(P1)?.lastUsed).toBeTruthy();
    expect(business.has("legacy")).toBe(false);
  });

  it("more configured tokens than one bind-variable chunk still return every token's usage", async () => {
    const db = await getAuditDb();
    const many = Array.from({ length: 4001 }, (_, index) => `sha256:${index.toString(16).padStart(12, "0")}`);
    const bulk = { id: "bulk", name: "Bulk", enabled: true, tokens: many.map((prefix, index) => token(prefix, `t${index}`)) } as YamlUser;
    const insert = db.prepare(`INSERT INTO access_log(ts,user_id,tool,outcome,duration_ms,request_id,policy_version,token_hash_prefix)
      VALUES (?, 'bulk', 'lucy_query', 'ok', 1, ?, 'p', ?)`);
    insert.run("2026-12-01T00:00:00.000Z", "first", many[0]);
    insert.run("2026-12-02T00:00:00.000Z", "last", many[4000]);
    const { result: [business, lastUsed], sql } = await captureSql(db, async () => [
      await getLastBusinessUseMap([bulk]),
      await getLastUsedMap(["bulk"], undefined, [bulk])
    ] as const);
    const chunks = sql.filter((text) => text.includes("WITH configured(user_id, token_hash_prefix)"));
    expect(chunks).toHaveLength(4);
    for (const text of chunks) expect((text.match(/\(\?,\?\)/g) ?? []).length).toBeLessThanOrEqual(4000);
    expect(business.get("bulk")?.get(many[0]!)).toBe("2026-12-01T00:00:00.000Z");
    expect(business.get("bulk")?.get(many[4000]!)).toBe("2026-12-02T00:00:00.000Z");
    expect(lastUsed.get("bulk")?.get(many[4000]!)?.lastUsed).toBe("2026-12-02T00:00:00.000Z");
  });

  it("bounded token reads use the per-token index and no unbounded ROW_NUMBER window", async () => {
    await seed();
    const db = await getAuditDb();
    const ids = USERS.map((user) => user.id);
    const { sql } = await captureSql(db, async () => {
      await getLastBusinessUseMap(USERS);
      await getLastUsedMap(ids, undefined, USERS);
    });
    const accessLogSql = sql.filter((text) => /FROM access_log/.test(text) && !/client_ip IS NOT NULL AND ts >= \?/.test(text) && !/^SELECT COALESCE\(MAX\(id\), 0\)/.test(text));
    expect(accessLogSql.length).toBeGreaterThan(0);
    for (const text of accessLogSql) {
      expect(text).not.toMatch(/ROW_NUMBER/);
      const binds = Array.from({ length: (text.match(/\?/g) ?? []).length }, () => "x");
      const plan = explain(db, text, binds).filter((detail) => /access_log/.test(detail));
      expect(plan.length).toBeGreaterThan(0);
      for (const detail of plan) expect(detail).toMatch(/USING (COVERING )?INDEX idx_al_user_token_ts|USING INTEGER PRIMARY KEY/);
    }
  });

  it("agent config timeline groups config_change_log through the (target_id, ts) index", async () => {
    const db = await getAuditDb();
    const indexColumns = (db.pragma("index_info(idx_ccl_target_ts)") as Array<{ name: string }>).map((row) => row.name);
    expect(indexColumns).toEqual(["target_id", "ts"]);
    const plan = explain(
      db,
      `SELECT target_id, MIN(ts), MAX(ts) FROM config_change_log WHERE target_id IN (?, ?) GROUP BY target_id`,
      ["alice", "bob"]
    );
    expect(plan.join("\n")).toMatch(/idx_ccl_target_ts/);
  });

  it("production timeline and statistics-prefetch SQL seek access_log and config_change_log through indexes", async () => {
    await seed();
    const db = await getAuditDb();
    db.prepare(`INSERT INTO config_change_log(ts, actor, actor_type, source, file_path, change_type, asset_kind, operation, target_id, write_status)
      VALUES ('2026-12-01T00:00:00.000Z', 'owner', 'admin', 'webui', 'access.yaml', 'agent_create', 'agent', 'create', 'alice', 'committed')`).run();
    const ids = USERS.map((user) => user.id);
    const workerSource = await readFile(path.join(__dirname, "../admin/agent-statistics-worker.mjs"), "utf8");
    const edgeSql = /database\.prepare\(`(SELECT 1 FROM access_log WHERE[\s\S]*?LIMIT 1)`\)/.exec(workerSource)?.[1];
    expect(edgeSql).toBeTruthy();
    const timelineRun = await captureStatements(db, () => getAgentConfigTimelineMap(ids));
    expect(timelineRun.result.get("alice")?.createdAt).toBe("2026-12-01T00:00:00.000Z");
    const audited = timelineRun.statements.filter(({ text }) => /FROM config_change_log\b/.test(text));
    expect(audited).toHaveLength(1);
    const firstAsOf = new Date("2026-12-08T00:00:00.000Z");
    const nextAsOf = new Date("2026-12-08T00:05:00.000Z");
    for (const range of AGENT_STATS_RANGES) {
      const previous = buildAgentStatsWindow(range, firstAsOf);
      const win = buildAgentStatsWindow(range, nextAsOf);
      const weekBefore = (iso: string) => new Date(Date.parse(iso) - 7 * 86400000).toISOString();
      const edgeBinds = [previous.startIso, win.startIso, previous.endIso, win.endIso, weekBefore(previous.endIso), weekBefore(win.endIso)];
      const { result: byUser, statements } = await captureStatements(db, async () => {
        db.prepare(edgeSql!).get(...edgeBinds);
        const snapshot = captureAgentAuditReadSnapshot(db);
        const stats = queryAgentStatsFromDb(db, USERS, win, snapshot);
        expect(queryGlobalActiveTokenCount(db, win, snapshot)).not.toBeNull();
        queryLastUsedMapFromDb(db, ids, snapshot, USERS, Date.parse(win.endIso));
        return stats;
      });
      expect(byUser.size, range).toBe(USERS.length);
      const windowRows = statements.filter(({ text }) => /WITH window_rows/.test(text));
      expect(windowRows, range).toHaveLength(1);
      expect(windowRows[0]!.text).toMatch(/user_id IN \([?, ]+\) AND ts >= \? AND ts < \?/);
      expect(windowRows[0]!.binds.slice(ids.length, ids.length + 2), range).toEqual([win.startIso, win.endIso]);
      const activeTokens = statements.filter(({ text }) => /COUNT\(DISTINCT token_hash_prefix\) AS active_tokens/.test(text) && !/WITH window_rows/.test(text));
      expect(activeTokens, range).toHaveLength(1);
      expect(activeTokens[0]!.text).toMatch(/ts >= \? AND ts < \?/);
      expect(activeTokens[0]!.binds.slice(0, 2), range).toEqual([win.startIso, win.endIso]);
      expect(statements.filter(({ text }) => text === edgeSql).map(({ binds }) => binds), range).toEqual([edgeBinds]);
      audited.push(...statements.filter(({ text }) => /FROM access_log\b/.test(text) && !/^SELECT COALESCE\(MAX\(id\), 0\)/.test(text)));
    }
    for (const { text, binds } of audited) {
      expect(text).not.toMatch(/ROW_NUMBER/);
      const plan = explain(db, text, binds).filter((detail) => /\b(access_log|config_change_log)\b/.test(detail));
      expect(plan.length, text).toBeGreaterThan(0);
      for (const detail of plan) expect(detail, text).toMatch(/^SEARCH \S+ USING (COVERING )?INDEX|USING INTEGER PRIMARY KEY/);
    }
  });

  it("timeline and three-range statistics are field-equal with and without the T11 config_change_log index", async () => {
    await seed();
    const db = await getAuditDb();
    const change = db.prepare(`INSERT INTO config_change_log(ts, actor, actor_type, source, file_path, change_type, asset_kind, operation, target_id, write_status)
      VALUES (?, 'owner', 'admin', 'webui', 'access.yaml', ?, 'agent', 'update', ?, 'committed')`);
    for (const [ts, type, target] of [
      ["2026-11-20T00:00:00.000Z", "agent_create", "alice"],
      ["2026-11-25T00:00:00.000Z", "agent_patch", "alice"],
      ["2026-12-03T00:00:00.000Z", "token_create", "alice"],
      ["2026-12-04T00:00:00.000Z", "role_patch", "alice"],
      ["2026-11-21T00:00:00.000Z", "agent_create", "bob"],
      ["2026-12-05T00:00:00.000Z", "token_revoke", "bob"],
      ["2026-12-06T00:00:00.000Z", "agent_patch", "dave"]
    ] as const) change.run(ts, type, target);
    const ids = USERS.map((user) => user.id);
    const asOf = new Date("2026-12-08T00:05:00.000Z");
    const readAll = async () => {
      const snapshot = captureAgentAuditReadSnapshot(db);
      const ranges = AGENT_STATS_RANGES.map((range) => {
        const win = buildAgentStatsWindow(range, asOf);
        return {
          range,
          stats: queryAgentStatsFromDb(db, USERS, win, snapshot),
          activeTokens: queryGlobalActiveTokenCount(db, win, snapshot),
          lastUsed: queryLastUsedMapFromDb(db, ids, snapshot, USERS, Date.parse(win.endIso))
        };
      });
      return { timeline: await getAgentConfigTimelineMap(ids), ranges };
    };
    const timelinePlan = () => explain(db, `SELECT target_id FROM config_change_log WHERE target_id IN (?, ?) GROUP BY target_id`, ["alice", "bob"]).join("\n");
    expect(timelinePlan()).toMatch(/idx_ccl_target_ts/);
    const candidate = await readAll();
    expect(candidate.timeline.get("alice")).toMatchObject({ createdAt: "2026-11-20T00:00:00.000Z", configUpdatedAt: "2026-12-03T00:00:00.000Z" });
    expect(candidate.timeline.size).toBe(3);
    for (const { range, stats, activeTokens, lastUsed } of candidate.ranges) {
      expect(stats.size, range).toBe(USERS.length);
      expect(activeTokens, range).toBeGreaterThan(0);
      expect(lastUsed.size, range).toBeGreaterThan(0);
    }
    db.exec("DROP INDEX idx_ccl_target_ts");
    expect(timelinePlan()).not.toMatch(/idx_ccl_target_ts/);
    expect(await readAll()).toEqual(candidate);
  });
});
