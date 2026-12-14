import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { acceptQualifiedDetailKey, qualifyFrozenDetailKey } from "./detail-fetch-qualification.js";
import { detailFetchMcpResult, parseDetailFetchRequest } from "./detail-fetch-mcp.js";
import { buildFrozenOrdinalPageReader } from "./detail-fetch-ordinal.js";
import { buildDetailPageReader } from "./detail-fetch-page.js";
import { detailFetchOrder } from "./detail-fetch-order.js";
import { bindFrozenDetailFilters } from "./detail-fetch-filters.js";
import { DetailFetchSessions, type DetailFetchPrepare, type DetailFetchRequest } from "./detail-fetch-session.js";

const root = mkdtempSync(path.join(tmpdir(), "lucy-fetch-detail-"));
const stores: DetailFetchSessions[] = [];
let serial = 0;
const start = (clientRequestId = "case"): DetailFetchRequest => ({
  action: "start", clientRequestId, connectionId: "doris",
  dimensions: [{ field: "detail.id" }], filters: [{ field: "detail.dt", op: "eq", value: "2026-12-09" }]
});
const next = (resumeToken: string, clientRequestId = "case"): DetailFetchRequest => ({
  action: "continue", clientRequestId, resumeToken
});

function open(filename = path.join(root, String(++serial)), now?: () => number): DetailFetchSessions {
  const store = new DetailFetchSessions(filename, now);
  stores.push(store);
  return store;
}

function prepared(options: { rows?: Array<Record<string, unknown>>; authorization?: string; view?: string } = {}) {
  const rows = options.rows ?? [{ id: 1 }, { id: 2 }, { id: 3 }];
  const read = vi.fn(async (after: Array<string | number> | null, limit: number) => {
    const remaining = rows.filter(({ id }) => Number(id) > Number(after?.[0] ?? 0));
    const page = remaining.slice(0, limit);
    return { rows: page, lastKey: page.length ? [Number(page.at(-1)?.id)] : null, end: remaining.length < limit };
  });
  const prepare: DetailFetchPrepare = async () => ({
    ok: true, prepared: { authorization: options.authorization ?? "acl", view: options.view ?? "snapshot", batchSize: 2, read }
  });
  return { prepare, read };
}

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("detail fetch sessions", () => {
  it("returns the requested column structure for an empty completed result", async () => {
    const store = open();
    const { prepare } = prepared({ rows: [] });
    const receipt = await store.run("p", start("empty"), prepare);
    expect(receipt).toMatchObject({ complete: true, rows: [], headers: ["detail.id"] });
  });

  it("returns column structure when replaying a session created before headers were added", async () => {
    const filename = path.join(root, `legacy-${++serial}`);
    const store = open(filename);
    const { prepare } = prepared();
    const first = await store.run("p", start("legacy"), prepare);
    expect(first.headers).toEqual(["detail.id"]);
    const db = new Database(filename);
    db.prepare("UPDATE detail_fetch_session SET state = json_remove(state, '$.receipt.headers')").run();
    db.close();
    const replay = await store.run("p", start("legacy"), prepare);
    expect(replay.headers).toEqual(["detail.id"]);
    expect(replay.rows).toEqual(first.rows);
  });
  it("retains NULLs and duplicates across closed ordinal sessions and lost-response retries", async () => {
    const filename = path.join(root, "ordinal-restart");
    const fixture = new Database(":memory:");
    try {
      fixture.exec("CREATE TABLE detail (id TEXT); INSERT INTO detail VALUES (NULL), ('synthetic-10'), (NULL), ('synthetic-10'), (NULL)");
      const prepare: DetailFetchPrepare = async () => {
        const read = buildFrozenOrdinalPageReader({
          source: ["hive", "app", "detail"], predicate: "1=1",
          selection: [{ name: "id", responseField: "detail.id" }],
          orderColumns: [{ name: "id", type: "STRING", nullable: true }],
          query: async (sql) => {
            // SQLite dialect adapter only. Execute the actual window, offset and limit.
            const local = sql.replace("`hive`.`app`.`detail`", "detail").replaceAll(" AS STRING", " AS TEXT");
            return { rows: fixture.prepare(local).raw().all() as unknown[][] };
          }
        })!;
        return { ok: true, prepared: { authorization: "acl", view: "frozen", batchSize: 2, read } };
      };
      const execute = async (request: DetailFetchRequest) => {
        const session = new DetailFetchSessions(filename);
        try { return await session.run("p", request, prepare); }
        finally { session.close(); }
      };
      const first = await execute(start());
      const second = await execute(next(first.resumeToken!));
      expect(await execute(next(first.resumeToken!))).toEqual(second);
      const last = await execute(next(second.resumeToken!));
      expect(last).toMatchObject({ complete: true, cumulativeRowCount: 5 });
      expect([...first.rows, ...second.rows, ...last.rows].map(r => r["detail.id"]))
        .toEqual(["synthetic-10", "synthetic-10", null, null, null]);
    } finally { fixture.close(); }
  });

  it("only commits once during duplicate starts, and replays the last committed batch after reopen", async () => {
    const filename = path.join(root, "restart");
    const store = open(filename);
    const { prepare, read } = prepared({ rows: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }] });
    const [first, duplicate] = await Promise.all([
      store.run("p", start(), prepare), store.run("p", start(), prepare)
    ]);
    expect(first).toEqual(duplicate);
    expect(first).toMatchObject({ status: "in_progress", cumulativeRowCount: 2 });
    expect(read).toHaveBeenCalledTimes(1);
    const resumed = open(filename);
    const second = await resumed.run("p", next(first.resumeToken!), prepare);
    expect(second).toMatchObject({ status: "in_progress", cumulativeRowCount: 4 });
    expect(await resumed.run("p", next(first.resumeToken!), prepare)).toEqual(second);
    const finalRequest = next(second.resumeToken!);
    const final = await resumed.run("p", finalRequest, prepare);
    expect(final).toMatchObject({ complete: true, rows: [], cumulativeRowCount: 4 });
    expect(await resumed.run("p", finalRequest, prepare)).toEqual(final);
  });

  it("binds the caller and checks the view and permission before any replay", async () => {
    const store = open();
    const { prepare } = prepared();
    const first = await store.run("p", start(), prepare);
    const continuation = next(first.resumeToken!);
    expect(await store.run("other", continuation, prepare)).toMatchObject({
      incompleteReason: "authorization_changed", rows: []
    });
    expect(await store.run("p", { ...continuation, filters: [] }, prepare)).toMatchObject({
      incompleteReason: "authorization_changed", rows: []
    });
    expect(await store.run("p", start(), prepared({ view: "changed" }).prepare)).toMatchObject({
      incompleteReason: "view_changed", rows: [], cumulativeRowCount: 2
    });
    const another = await store.run("p", start("other"), prepare);
    expect(await store.run("p", next(another.resumeToken!, "other"), prepared({ authorization: "narrow" }).prepare))
      .toMatchObject({ incompleteReason: "authorization_changed", rows: [] });
  });

  it("shrinks the page without changing its starting position and rejects a single oversized row", async () => {
    const store = open();
    const wide = "x".repeat(5 * 1024 * 1024);
    const { prepare, read } = prepared({ rows: [{ id: 1, wide }, { id: 2, wide }] });
    const first = await store.run("p", start(), prepare);
    expect(read.mock.calls).toEqual([[null, 2], [null, 1]]);
    expect(first).toMatchObject({ batchRowCount: 1, cumulativeRowCount: 1 });
    const single = prepared({ rows: [{ id: 1, wide: "x".repeat(8 * 1024 * 1024) }] });
    expect(await store.run("p", start("too-wide"), single.prepare)).toMatchObject({
      incompleteReason: "row_too_wide", rows: []
    });
  });

  it("applies the concurrent-session budget, cancels, and expires without returning old rows", async () => {
    let now = 0;
    const store = open(undefined, () => now);
    const { prepare } = prepared();
    const first = await store.run("p", start(), prepare);
    const second = await store.run("p", start("second"), prepare);
    expect(await store.run("p", start("budget"), prepare)).toMatchObject({ incompleteReason: "budget" });
    expect(await store.run("p", { ...next(second.resumeToken!, "second"), action: "cancel" }, prepare))
      .toMatchObject({ incompleteReason: "cancelled", rows: [] });
    expect(await store.run("p", start("budget"), prepare)).toMatchObject({ status: "in_progress" });
    now += 15 * 60 * 1000;
    expect(await store.run("p", next(first.resumeToken!), prepare)).toMatchObject({ incompleteReason: "expired", rows: [] });
  });
});

it("binds IS NULL without accepting extra SQL or changing a partition predicate", () => {
  const input = {
    source: "detail",
    columns: new Set(["dt", "pkg"]),
    partitionKey: "dt",
    filters: [{ field: "detail.dt", op: "eq", value: "2026-11-03" }, "detail.pkg IS NULL"]
  };
  const bound = bindFrozenDetailFilters(input);
  expect(bound?.predicate).toContain("`pkg` IS NULL");
  expect(bound?.partitions).toEqual(["2026-11-03"]);
  expect(bindFrozenDetailFilters({ ...input, filters: [input.filters[0], "detail.pkg IS NULL OR 1=1"] })).toBeNull();
});

describe("detail fetch sorting", () => {
  it("uses the same binary-string and exact-decimal expressions in comparison and ordering", () => {
    const sorter = detailFetchOrder([
      { name: "dt", type: "STRING", nullable: false },
      { name: "amount", type: "DECIMAL(20,2)", nullable: false }
    ])!;
    expect(sorter.expressions).toEqual(["HEX(CAST(`dt` AS STRING))", "`amount`"]);
    expect(sorter.successor(["4530", "9876543210123456.12"])).toBe(
      "(HEX(CAST(`dt` AS STRING)) > '4530') OR (HEX(CAST(`dt` AS STRING)) = '4530' AND `amount` > CAST('9876543210123456.12' AS DECIMAL(20,2)))"
    );
    expect(sorter.successor(["bad'", "0"])).toBeNull();
    expect(detailFetchOrder([{ name: "id", type: "BIGINT", nullable: true }])).toBeNull();
  });
});


describe("detail fetch page reader", () => {
  const source = ["hive", "frozen", "detail"] as const;
  const predicate = "`dt` IN ('2026-12-09') AND `tenant_id` = 5";
  const selection = [{ name: "city", responseField: "detail.city" }];
  const orderColumns = [{ name: "id", type: "BIGINT", nullable: false }];

  it("retains the established filters and removes key-only fields from the response", async () => {
    const query = vi.fn(async () => ({ rows: [["Beijing", "9007199254740993"]] }));
    const reader = buildDetailPageReader({ source, predicate, selection, orderColumns, query })!;
    await expect(reader(["9007199254740992"], 1)).resolves.toEqual({
      rows: [{ "detail.city": "Beijing" }], lastKey: ["9007199254740993"], end: false
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining(
      "WHERE (`dt` IN ('2026-12-09') AND `tenant_id` = 5) AND ((`id` > CAST('9007199254740992' AS BIGINT)))"
    ), 1);
  });

  it("rejects duplicate keys in a page and signals explicit truncation", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [["a", "42"], ["b", "42"]] })
      .mockResolvedValueOnce({ truncated: true });
    const reader = buildDetailPageReader({ source, predicate, selection, orderColumns, query })!;
    await expect(reader(null, 2)).resolves.toMatchObject({ unsupported: true, rows: [] });
    await expect(reader(null, 1)).resolves.toMatchObject({ uncertain: true, end: false });
  });
});

it("rejects aggregation and tokenless continuations at the MCP input boundary", () => {
  expect(parseDetailFetchRequest(start())).toEqual(start());
  expect(parseDetailFetchRequest({ ...start(), dimensions: [{ field: "detail.id" }, { field: "detail.id" }] })).toBeNull();
  expect(parseDetailFetchRequest({ ...start(), measures: [] })).toBeNull();
  expect(parseDetailFetchRequest(next("bad"))).toBeNull();
  expect(parseDetailFetchRequest({ ...start(), filters: [] })).toBeNull();
  const receipt = {
    batchId: "batch", batchRowCount: 0, cumulativeRowCount: 0, complete: false,
    status: "incomplete" as const, resumeToken: null, incompleteReason: "unsupported" as const, rows: []
  };
  expect(detailFetchMcpResult(receipt)).toMatchObject({
    content: [{ text: expect.stringContaining("lucy_query") }], structuredContent: receipt
  });
});

it("qualifies a nullable Doris key only for the exact fixed version and partition scope", async () => {
  const input = {
    view: "view-1", scope: "partition-a", source: ["hive", "frozen", "detail"] as const,
    partitionPredicate: "`dt` = '2026-12-09'",
    orderColumns: [{ name: "id", type: "BIGINT", nullable: true }]
  };
  const query = vi.fn().mockResolvedValueOnce({ rows: [], truncated: false })
    .mockResolvedValueOnce({ rows: [[1]], truncated: false });
  const qualification = await qualifyFrozenDetailKey({ ...input, query });
  expect(query).toHaveBeenCalledWith(expect.stringContaining("HAVING COUNT(*) > 1 OR `id` IS NULL"));
  expect(acceptQualifiedDetailKey({ ...input, qualification })).toEqual([{ name: "id", type: "BIGINT", nullable: false }]);
  expect(acceptQualifiedDetailKey({ ...input, scope: "different", qualification })).toBeNull();
  expect(await qualifyFrozenDetailKey({ ...input, query })).toBeNull();
});

it("never declares a short uncertain upstream page complete", async () => {
  const store = open();
  const read = vi.fn(async () => ({ rows: [{ id: 1 }], lastKey: [1], end: true, uncertain: true }));
  const prepare: DetailFetchPrepare = async () => ({
    ok: true, prepared: { authorization: "acl", view: "snapshot", batchSize: 2, read }
  });
  expect(await store.run("p", start(), prepare)).toMatchObject({
    status: "incomplete", complete: false, cumulativeRowCount: 0, rows: []
  });
  expect(read.mock.calls).toHaveLength(4);
});
