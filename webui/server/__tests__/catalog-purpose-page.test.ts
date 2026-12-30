import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sourcePage } from "../proxy/catalog-page.js";
import type { CatalogSourceIdentity } from "../proxy/source-descriptions.js";

let root: string;
const query = "采购折扣";
const source = (sourceName: string, connectionId = "alpha") =>
  ({ connectionId, schema: "main", sourceName, table: sourceName });
async function publish(tables: Record<string, string | undefined>, connection = "alpha") {
  const dir = path.join(root, connection, "_schema");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "main.yaml"), JSON.stringify({
    tables: Object.fromEntries(Object.entries(tables).map(([table, db]) =>
      [table, { table, descriptions: { db } }])),
  }));
}
function page(entries: CatalogSourceIdentity[], word?: string, limit = 200, cursor?: string) {
  return sourcePage(entries, root, {
    principal: "fixture",
    request: { scope: "all", query: word, limit, cursor },
  });
}

describe("REQ-0357 page-local description allocation", () => {
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "lucy-purpose-"));
    await writeFile(path.join(root, "ktx.yaml"), "{}");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it.each([false, true])("retains each published use without moving page boundaries (swap=%s)", async swap => {
    const tables: Record<string, string | undefined> = {};
    const ids = Array.from({ length: 255 }, (_, i) => "s" + String(i + 1).padStart(3, "0"));
    const terms = swap ? "s004" : "s249";
    const ledger = swap ? "s249" : "s004";
    for (const id of ids) {
      const use = [terms, "s250"].includes(id) ? "合同调度" :
        ["s243", "s244"].includes(id) ? "成本主信息" :
        [ledger, "s251"].includes(id) ? "结算台账" : "预算汇总";
      tables[id] = id >= "s101" && id <= "s195" ? undefined :
        query + "。用途：" + use + "。" + id + "详情".repeat(52);
    }
    await publish({ ...tables, hidden: query + "。用途：hidden_only" });
    const visible = ids.map(id => source(id)).reverse();
    const expected = ids.filter(id => tables[id]);
    const plain = await page(visible);
    expect(plain.sources.map(s => s.sourceName)).toEqual(ids.slice(0, 200));
    expect(plain.sources.filter(s => s.descriptionState === "missing")).toHaveLength(95);
    expect(plain.sources[99].descriptionState).toBe("truncated");
    const wide = await page(visible, query);
    expect(wide.sources.map(s => s.sourceName)).toEqual(expected);
    expect(wide.has_more).toBe(false);
    expect(JSON.stringify(wide)).not.toContain("hidden_only");
    expect(wide.sources.reduce((n, s) => n + (s.description?.length ?? 0),0)).toBe(8192);
    for (const id of [ledger, terms, "s243"]) {
      expect(wide.sources.find(s => s.sourceName === id)?.description).toBe(tables[id]);
    }
    const narrow: string[] = [];
    let cursor: string | undefined;
    do {
      const part = await page(visible, query, 37, cursor);
      expect(part.sources.map(s => s.sourceName)).toEqual(expected.slice(narrow.length,narrow.length + 37));
      narrow.push(...part.sources.map(s => s.sourceName));
      expect(!!part.next_cursor).toBe(part.has_more);
      cursor = part.next_cursor;
    } while (cursor);
    expect(narrow).toEqual(expected);
    expect((await page(visible, "无此词")).sources).toEqual([]);
  });

  it("skips oversized representatives, respects binding and keeps unknowns unclassified", async () => {
    await publish({a:query+"。用途：合同。"+"字".repeat(8300),b:query+"。用途：合同。短版",z:query+"。用途：执行", [query]: "不可信"});
    const { sources } = await page([source("a"), source("b"), source("z"),{...source(query),table:"other"}],query);
    expect(sources.map(s => s.descriptionState)).toEqual(["truncated", "present", "present", "missing"]);
    expect(sources.at(-1)?.description).toBeNull();
  });

  it("prefers a shorter complete alternative when the first would displace another use", async () => {
    await publish({
      a: query + "。合同调度。" + "长".repeat(8176),
      b: query + "。合同调度。短版",
      z: query + "。结算台账。实际执行折扣",
    });
    const { sources } = await page(["a", "b", "z"].map(id => source(id)), query);
    expect(sources.map(s => s.descriptionState)).toEqual(["truncated", "present", "present"]);
  });

  it("uses exact name, then full identity for ties, without reordering same-name sources", async () => {
    const desc = "rate。用途：结算。" + "x".repeat(4500);
    await publish({ a: desc, rate: desc });
    await publish({ rate: desc }, "beta");
    const visible = [source("rate", "beta"), source("a"), source("rate")];
    const { sources } = await page(visible, "rate");
    expect(sources.map(s => [s.sourceName, s.connectionId, s.descriptionState])).toEqual([
      ["a", "alpha", "truncated"], ["rate", "alpha", "present"], ["rate", "beta", "truncated"],
    ]);
    expect((await page(visible)).sources[0].descriptionState).toBe("present");
  });

  it("uses published wording only and leaves split terms and unbound overlays out", async () => {
    await publish({
      a: "采购业务。结算台账",
      b: "采购业务。折扣核算",
      c: "采购折扣。合同调度。别名：约定折扣",
    });
    await writeFile(path.join(root, "alpha", "c.yaml"), JSON.stringify({
      name: "c", table: "wrong", grain: ["hidden_only"],
    }));
    const visible = ["a", "b", "c"].map(id => source(id));
    for (const word of [query, "约定折扣"]) {
      const hit = await page(visible, word);
      expect(hit.sources.map(s => s.sourceName)).toEqual(["c"]);
      expect(hit.sources[0]).not.toHaveProperty("grain");
    }
    expect((await page(visible, "采购优惠")).sources).toEqual([]);
  });
});
