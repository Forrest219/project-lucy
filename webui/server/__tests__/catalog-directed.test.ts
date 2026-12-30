import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { projectToolsListForProfile } from "../mcp/tool-profile.js";
import { summarizeArgsForAudit } from "../proxy/audit-privacy.js";

const list = (...names: string[]) =>
  projectToolsListForProfile(
    names.map((name) => ({
      name,
      description: "old",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    })),
    "canonical",
  );
describe("REQ-0252 directed catalog", () => {
  it("declares only granted scopes, regardless of alias order", () => {
    for (const [names, scopes] of [
      [["connection_list"], ["connections"]],
      [["kx_catalog"], ["sources", "all"]],
      [
        ["lucy_catalog", "connection_list"],
        ["connections", "sources", "all"],
      ],
      [
        ["connection_list", "lucy_catalog"],
        ["connections", "sources", "all"],
      ],
    ]) {
      expect(list(...names)[0]).toMatchObject({
        name: "data_catalog_list",
        inputSchema: {
          additionalProperties: false,
          properties: {
            scope: { enum: scopes },
            query: { type: "string" },
            cursor: { type: "string" },
            limit: { minimum: 1, maximum: 200 },
            connection_id: { type: "string" },
            connectionId: { type: "string" },
          },
        },
      });
    }
    expect(
      list("discover_data", "dictionary_search").some(
        (t) => t.name === "data_catalog_list",
      ),
    ).toBe(false);
  });
  it("does not persist directory conditions, cursors, or inherited fields", () => {
    const names = [
      "data_catalog_list",
      "lucy_catalog",
      "kx_catalog",
      "connection_list",
    ];
    for (const name of names) {
      expect(
        JSON.stringify(
          summarizeArgsForAudit(name, {
            cursor: "private-value",
            query: "private-value",
            keyword: "private-value",
          }),
        ),
      ).not.toContain("private-value");
      const inherited = Object.create({
        cursor: "private-inherited",
        query: "private-inherited",
      }) as Record<string, unknown>;
      expect(summarizeArgsForAudit(name, inherited)).toEqual({
        filtered: false,
        continued: false,
      });
    }
  });
});

import { dispatchCatalog } from "../mcp/catalog-contract.js";
import {
  CatalogCursors,
  InvalidCatalogCursor,
  connectionPage,
} from "../proxy/catalog-page.js";

describe("catalog view isolation and continuation", () => {
  const name = "data_catalog_list";
  const full = ["kx_catalog", "connection_list"];
  it("keeps aliases constrained and never selects a sibling grant", () => {
    expect(dispatchCatalog(name, {}, ["connection_list"])).toEqual({
      handler: "connection_list",
    });
    expect(dispatchCatalog(name, {}, ["kx_catalog"])).toEqual({
      handler: "kx_catalog",
    });
    expect(
      dispatchCatalog(name, { scope: "sources", limit: 0 }, [
        "connection_list",
      ]),
    ).toMatchObject({ forbidden: true });
    expect(
      dispatchCatalog(name, { scope: "connections" }, ["lucy_catalog"]),
    ).toMatchObject({ forbidden: true });
    expect(dispatchCatalog(name, {}, ["dictionary_search"])).toMatchObject({
      forbidden: true,
    });
    expect(
      dispatchCatalog("connection_list", { scope: "all" }, full),
    ).toMatchObject({ forbidden: true });
    expect(dispatchCatalog("lucy_catalog", {}, full)).toMatchObject({
      forbidden: true,
    });
  });
  it("rejects malformed requests without falling back to a full scan", () => {
    for (const args of [
      null,
      [],
      1,
      "",
      { limit: 0 },
      { limit: 1.2 },
      { limit: 201 },
      { limit: "10" },
      { cursor: " " },
      { query: false },
      { query: "  " },
      { offset: 1 },
      { keyword: "word" },
      { scope: "bad" },
      { scope: null },
      { connection_id: "a", connectionId: "b" },
    ]) {
      expect(dispatchCatalog(name, args, full)).toMatchObject({
        invalid: true,
      });
    }
    expect(
      dispatchCatalog(
        name,
        { connectionId: " A ", connection_id: "a", query: " Q% ", limit: 200 },
        full,
      ).page,
    ).toEqual({ connection: "a", query: "q%", limit: 200, scope: "all" });
  });
  it("rejects expired, evicted and mismatched positions, supports replay and exact last pages", () => {
    const store = new CatalogCursors(":memory:", 1, 100);
    const req = { scope: "sources" as const, limit: 1 };
    try {
      const cursor = store.page("A", req, 2, 100).info.next_cursor;
      expect(cursor).toBeTruthy();
      const next = { ...req, cursor };
      for (const t of [101, 199])
        expect(store.page("A", next, 2, t)).toEqual({
          start: 1,
          end: 2,
          info: { has_more: false },
        });
      expect(() => store.page("B", next, 2, 101)).toThrow(InvalidCatalogCursor);
      expect(() => store.page("A", next, 2, 200)).toThrow(InvalidCatalogCursor);
      store.page("A", req, 2, 102);
      expect(() => store.page("A", next, 2, 103)).toThrow(InvalidCatalogCursor);
    } finally {
      store.close();
    }
  });
  it("filters connections independently and honors cancellation", async () => {
    const ctx = {
      principal: "alice",
      request: { scope: "connections" as const, limit: 2, query: "a" },
    };
    expect(await connectionPage(["beta", "other", "alpha"], ctx)).toEqual({
      connections: ["alpha", "beta"],
      has_more: false,
    });
    await expect(
      connectionPage([], { ...ctx, signal: AbortSignal.abort() }),
    ).rejects.toThrow();
  });
});

import { sourcePage } from "../proxy/catalog-page.js";
import { MAX_TOTAL_DESCRIPTION_CHARS } from "../proxy/source-descriptions.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

type TableFixture = { table: string; description?: string };

async function makeCatalogRoot(
  tables: Record<string, TableFixture>,
  connectionId = "c",
  schema = "s",
): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "catalog-directed-"));
  roots.push(root);
  const dir = path.join(root, connectionId, "_schema");
  await mkdir(dir, { recursive: true });
  const body = Object.entries(tables)
    .map(([sourceName, table]) => {
      const lines = [`  ${sourceName}:`, `    table: ${table.table}`];
      if (table.description !== undefined) {
        lines.push(
          "    descriptions:",
          `      db: ${JSON.stringify(table.description)}`,
        );
      }
      return lines.join("\n");
    })
    .join("\n");
  await writeFile(path.join(dir, `${schema}.yaml`), `tables:\n${body}\n`, "utf8");
  return root;
}

function visibleSources(...names: string[]) {
  return names.map((sourceName) => ({
    connectionId: "c",
    schema: "s",
    sourceName,
    table: `s.${sourceName}`,
  }));
}

function padded(use: string, length: number): string {
  const head = `采购折扣。用途：${use}。`;
  return head + "说明".repeat(4000).slice(0, length - head.length);
}

it("reserves one complete published use, keeps order, and spends leftover budget in wire order", async () => {
  const first = padded("台账", 4500);
  const second = padded("台账", 4500);
  const contract = padded("合同", 1000);
  const root = await makeCatalogRoot({
    a: { table: "s.a", description: first },
    b: { table: "s.b", description: second },
    c: { table: "s.c", description: contract },
  });
  const page = await sourcePage(visibleSources("a", "b", "c"), root, {
    principal: "alice",
    request: { scope: "all", query: "采购折扣", limit: 10 },
  });
  expect(page.sources.map((source) => source.sourceName)).toEqual([
    "a",
    "b",
    "c",
  ]);
  expect(page.sources[0]).toMatchObject({
    description: first,
    descriptionState: "present",
  });
  expect(page.sources[1]?.descriptionState).toBe("truncated");
  expect(page.sources[2]).toMatchObject({
    description: contract,
    descriptionState: "present",
  });
  const totalChars = page.sources.reduce(
    (sum, source) => sum + (source.description?.length ?? 0),
    0,
  );
  expect(totalChars).toBeLessThanOrEqual(MAX_TOTAL_DESCRIPTION_CHARS);
  for (const source of page.sources) {
    expect(Object.keys(source).some((key) => /purpose/i.test(key))).toBe(false);
  }
});

it("does not treat a shared keyword alone as a published purpose", async () => {
  const a = `采购折扣。合同条款。${"甲".repeat(5000 - 11)}`;
  const b = `采购折扣。台账口径。${"乙".repeat(5000 - 11)}`;
  const keywordOnly = "采购折扣";
  const root = await makeCatalogRoot({
    a: { table: "s.a", description: a },
    b: { table: "s.b", description: b },
    z: { table: "s.z", description: keywordOnly },
  });
  const page = await sourcePage(visibleSources("a", "b", "z"), root, {
    principal: "alice",
    request: { scope: "all", query: "采购折扣", limit: 10 },
  });
  expect(page.sources.map((source) => source.sourceName)).toEqual([
    "a",
    "b",
    "z",
  ]);
  expect(page.sources[0]?.description).toBe(a);
  expect(page.sources[1]?.descriptionState).toBe("truncated");
  expect(page.sources[2]).toMatchObject({
    description: null,
    descriptionState: "truncated",
  });
});

it("keeps missing, truncated, and untrusted bindings out of directed purposes", async () => {
  const root = await makeCatalogRoot({
    discount_ok: {
      table: "s.discount_ok",
      description: "discount。用途：台账。",
    },
    discount_missing: { table: "s.discount_missing" },
    discount_hidden: {
      table: "s.other",
      description: "discount。用途：隐藏。",
    },
  });
  const page = await sourcePage(
    visibleSources("discount_hidden", "discount_missing", "discount_ok"),
    root,
    {
      principal: "alice",
      request: { scope: "all", query: "discount", limit: 10 },
    },
  );
  expect(page.sources.map((source) => source.sourceName)).toEqual([
    "discount_hidden",
    "discount_missing",
    "discount_ok",
  ]);
  expect(page.sources[0]).toMatchObject({
    description: null,
    descriptionState: "missing",
  });
  expect(page.sources[1]).toMatchObject({
    description: null,
    descriptionState: "missing",
  });
  expect(page.sources[2]).toMatchObject({
    description: "discount。用途：台账。",
    descriptionState: "present",
  });
  expect(JSON.stringify(page)).not.toContain("隐藏");
});

it("uses default in-order allocation when there is no explicit query", async () => {
  const first = "甲".repeat(5000);
  const second = "乙".repeat(5000);
  const third = "丙".repeat(5000);
  const root = await makeCatalogRoot({
    a: { table: "s.a", description: first },
    b: { table: "s.b", description: second },
    c: { table: "s.c", description: third },
  });
  const page = await sourcePage(visibleSources("a", "b", "c"), root, {
    principal: "alice",
    request: { scope: "all", limit: 10 },
  });
  expect(page.sources.map((source) => source.sourceName)).toEqual([
    "a",
    "b",
    "c",
  ]);
  expect(page.sources[0]).toMatchObject({
    description: first,
    descriptionState: "present",
  });
  expect(page.sources[1]?.descriptionState).toBe("truncated");
  expect(page.sources[2]).toMatchObject({
    description: null,
    descriptionState: "truncated",
  });
});

it("fails closed with the description-index error when an in-scope index is unavailable", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "catalog-directed-bad-"));
  roots.push(root);
  await mkdir(path.join(root, "c", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "c", "_schema", "s.yaml"),
    "tables: [",
    "utf8",
  );
  await expect(
    sourcePage(visibleSources("a"), root, {
      principal: "alice",
      request: { scope: "all", query: "a", limit: 10 },
    }),
  ).rejects.toThrow("catalog_description_index_unavailable");
});
