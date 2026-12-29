import { describe, expect, it } from "vitest";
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
  it("does not persist directory conditions or cursors", () => {
    for (const name of [
      "data_catalog_list",
      "lucy_catalog",
      "kx_catalog",
      "connection_list",
    ]) {
      expect(
        JSON.stringify(
          summarizeArgsForAudit(name, {
            cursor: "private-value",
            query: "private-value",
            keyword: "private-value",
          }),
        ),
      ).not.toContain("private-value");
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

import { describePage } from "../proxy/catalog-page.js";
import { descriptionIndexKey } from "../proxy/source-descriptions.js";

it("reserves explicit purposes only on directed pages without moving sources or reviving untrusted bindings", () => {
  const sources = ["a", "b", "c", "d", "e"].map((sourceName) => ({
    connectionId: "c",
    schema: "s",
    sourceName,
    table: sourceName,
  }));
  const descriptions = [
    "词｜库存。",
    "词｜库存。",
    "词｜合同。",
    "词｜隐藏。",
    undefined,
  ];
  const manifestIndex = new Map(
    sources.map((s, i) => [
      descriptionIndexKey("c", "s", s.sourceName),
      {
        physicalTable: i === 3 ? "other" : s.table,
        descriptionDb: descriptions[i],
        contentRoot: "root",
      },
    ]),
  );
  const indexes = { manifestIndex, overlayIndex: new Map() };
  for (const order of [
    sources,
    [sources[1], sources[0], ...sources.slice(2)],
    sources.slice().reverse(),
  ]) {
    const page = describePage(order, indexes, "词", 10);
    expect(page.map((s) => s.sourceName)).toEqual(
      order.map((s) => s.sourceName),
    );
    expect(
      page
        .filter((s) => s.descriptionState === "present")
        .map((s) => s.sourceName)
        .sort(),
    ).toEqual(["a", "c"]);
    expect(page.filter((s) => s.descriptionState === "missing")).toHaveLength(
      2,
    );
    expect(JSON.stringify(page)).not.toContain("隐藏");
  }
  expect(
    describePage(sources, indexes, undefined, 10)[2].descriptionState,
  ).toBe("truncated");
  expect(
    describePage(sources, indexes, "词", 6).map((s) => s.description),
  ).toEqual(["词｜库存。", "词", null, null, null]);
});
