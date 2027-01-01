import { describe, expect, it } from "vitest";
import type { SourceMapEntry, SourceMapState } from "./acl.js";
import {
  isFormedDetailQuery,
  normalizeSchemaPrefixedFieldRefs
} from "./schema-prefixed-field-reference.js";

const CONNECTION = "hive-jd";

function entry(schema: string, sourceName: string, physicalTable: string): SourceMapEntry {
  return { physicalTable, connectionId: CONNECTION, schema, sourceName, schemaDisplay: schema };
}

function sourceMap(entries: SourceMapEntry[]): SourceMapState {
  const forward = new Map<string, SourceMapEntry>();
  for (const item of entries) {
    forward.set(`${CONNECTION}\0${item.sourceName.toLowerCase()}`, item);
  }
  return { forward, reverse: new Map(), version: "test", loadedAt: 0 };
}

const MAP = sourceMap([
  entry("app", "app_user_tail_dau_new_i_d", "hive_jd.app.app_user_tail_dau_new_i_d"),
  entry("dm", "dm_user_register_retain_d", "hive.dm.dm_user_register_retain_d")
]);

describe("normalizeSchemaPrefixedFieldRefs (REQ-0263)", () => {
  it("rewrites schema-prefixed dimension and filter refs when the prefix matches the canonical schema", async () => {
    const result = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      dimensions: [{ field: "app.app_user_tail_dau_new_i_d.platform" }, { field: "app.app_user_tail_dau_new_i_d.pkg" }],
      filters: [{ field: "app.app_user_tail_dau_new_i_d.dt", op: "eq", value: "2026-11-03" }],
      order_by: [{ field: "app.app_user_tail_dau_new_i_d.dt", direction: "asc" }],
      limit: 50
    }, CONNECTION, { sourceMap: MAP });
    expect(result.unresolvable).toBe(false);
    expect(result.normalizedCount).toBe(3);
    const args = result.args;
    expect((args.dimensions as Array<{ field: string }>)[0]!.field).toBe("app_user_tail_dau_new_i_d.platform");
    expect((args.filters as Array<{ field: string }>)[0]!.field).toBe("app_user_tail_dau_new_i_d.dt");
    expect((args.order_by as Array<{ field: string }>)[0]!.field).toBe("app_user_tail_dau_new_i_d.dt");
  });

  it("rewrites schema-prefixed string filters preserving operator and literal bytes", async () => {
    const result = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      dimensions: [{ field: "app.app_user_tail_dau_new_i_d.platform" }],
      filters: ["app.app_user_tail_dau_new_i_d.dt = '2026-11-03'"]
    }, CONNECTION, { sourceMap: MAP });
    expect(result.unresolvable).toBe(false);
    expect(result.args.filters).toEqual(["app_user_tail_dau_new_i_d.dt = '2026-11-03'"]);
  });

  it("marks mismatched schema prefixes as unresolvable without mutating args", async () => {
    const args = {
      connectionId: CONNECTION,
      dimensions: [{ field: "dw.app_user_tail_dau_new_i_d.platform" }],
      filters: [{ field: "dw.app_user_tail_dau_new_i_d.dt", op: "eq", value: "2026-11-03" }]
    };
    const result = await normalizeSchemaPrefixedFieldRefs(args, CONNECTION, { sourceMap: MAP });
    expect(result.unresolvable).toBe(true);
    expect(result.args).toBe(args);
  });

  it("keeps unknown tables unresolvable and four-part shapes unresolvable", async () => {
    const unknown = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      dimensions: [{ field: "app.not_a_source.dt" }],
      filters: [{ field: "app.not_a_source.dt", op: "eq", value: "1" }]
    }, CONNECTION, { sourceMap: MAP });
    expect(unknown.unresolvable).toBe(true);
    const fourPart = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      dimensions: [{ field: "hive_jd.app.app_user_tail_dau_new_i_d.dt" }],
      filters: [{ field: "hive_jd.app.app_user_tail_dau_new_i_d.dt", op: "eq", value: "1" }]
    }, CONNECTION, { sourceMap: MAP });
    expect(fourPart.unresolvable).toBe(true);
  });

  it("marks aggregate queries with unresolvable prefixes as unresolvable instead of silent passthrough (REQ-0372 G2)", async () => {
    const args = {
      connectionId: CONNECTION,
      measures: ["app_user_tail_dau_new_i_d.dau"],
      dimensions: [{ field: "dw.app_user_tail_dau_new_i_d.platform" }]
    };
    const result = await normalizeSchemaPrefixedFieldRefs(args, CONNECTION, { sourceMap: MAP });
    expect(result.unresolvable).toBe(true);
    expect(result.normalizedCount).toBe(0);
    expect(result.rewrittenRefCount).toBe(0);
    expect(result.args).toBe(args);
  });

  it("REQ-0372 SC-02: rewrites BETWEEN, compound AND/OR/parens string filters, leading whitespace, measures & expr while preserving literals/escapes/comments/numbers", async () => {
    const mapWithDm = sourceMap([
      entry("dm", "dm_uid_info_i_d", "dm.dm_uid_info_i_d")
    ]);
    const result = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      measures: [
        "dm.dm_uid_info_i_d.cn_spend_yuan",
        { expr: "count(dm.dm_uid_info_i_d.uid) + 0", name: "u_cnt" }
      ],
      filters: [
        "  (dm.dm_uid_info_i_d.dt BETWEEN '2026-12-23' AND '2026-12-29') AND dm.dm_uid_info_i_d.tag != 'other_schema.other_table.x' AND dm.dm_uid_info_i_d.note != 'abc\\\\' AND dm.dm_uid_info_i_d.score > 1e3 /* bad.src.col */",
        { or: ["dm.dm_uid_info_i_d.flag IS NOT NULL", { field: "dm.dm_uid_info_i_d.channel", op: "=", value: "app" }] }
      ]
    }, CONNECTION, { sourceMap: mapWithDm });

    expect(result.unresolvable).toBe(false);
    expect(result.rewrittenRefCount).toBe(8);
    expect(result.args.measures).toEqual([
      "dm_uid_info_i_d.cn_spend_yuan",
      { expr: "count(dm_uid_info_i_d.uid) + 0", name: "u_cnt" }
    ]);
    expect(result.args.filters).toEqual([
      "  (dm_uid_info_i_d.dt BETWEEN '2026-12-23' AND '2026-12-29') AND dm_uid_info_i_d.tag != 'other_schema.other_table.x' AND dm_uid_info_i_d.note != 'abc\\\\' AND dm_uid_info_i_d.score > 1e3 /* bad.src.col */",
      { or: ["dm_uid_info_i_d.flag IS NOT NULL", { field: "dm_uid_info_i_d.channel", op: "=", value: "app" }] }
    ]);
  });

  it("REQ-0372 SC-02/SC-03: does not misparse scientific notation 1e3.a.b or function calls, and rejects bad 3/4-part refs in measures/filters", async () => {
    const mapWithDm = sourceMap([
      entry("dm", "dm_uid_info_i_d", "dm.dm_uid_info_i_d")
    ]);
    const safeSci = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      filters: "dm.dm_uid_info_i_d.val > 1e3.a.b AND db.schema.custom_fn(dm.dm_uid_info_i_d.dt) = '2026-12-30'"
    }, CONNECTION, { sourceMap: mapWithDm });
    expect(safeSci.unresolvable).toBe(false);
    expect(safeSci.args.filters).toBe(
      "dm_uid_info_i_d.val > 1e3.a.b AND db.schema.custom_fn(dm_uid_info_i_d.dt) = '2026-12-30'"
    );

    const badMeasure = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      measures: ["wrong_schema.dm_uid_info_i_d.cn_spend_yuan"]
    }, CONNECTION, { sourceMap: mapWithDm });
    expect(badMeasure.unresolvable).toBe(true);

    const badFourPart = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      measures: [{ expr: "sum(cat.dm.dm_uid_info_i_d.cn_spend_yuan)", name: "s" }]
    }, CONNECTION, { sourceMap: mapWithDm });
    expect(badFourPart.unresolvable).toBe(true);
  });

  it("passes through plain two-part refs without change and detects formed detail queries", async () => {
    const args = {
      connectionId: CONNECTION,
      dimensions: [{ field: "app_user_tail_dau_new_i_d.platform" }],
      filters: [{ field: "app_user_tail_dau_new_i_d.dt", op: "eq", value: "2026-11-03" }]
    };
    const result = await normalizeSchemaPrefixedFieldRefs(args, CONNECTION, { sourceMap: MAP });
    expect(result.unresolvable).toBe(false);
    expect(result.normalizedCount).toBe(0);
    expect(result.args).toEqual(args);
    expect(isFormedDetailQuery(args)).toBe(true);
    expect(isFormedDetailQuery({ measures: ["s.m"] })).toBe(false);
  });

  it("REQ-030-113 QAN-02 regression: string measure expressions with multiple two-part source.col refs are not falsely rejected", async () => {
    const mapWithOrders = sourceMap([
      entry("dataforai", "uat_qan_a", "dataforai.uat_qan_a")
    ]);
    const expr = "count(distinct case when uat_qan_a.status = '已签收' and uat_qan_a.delivery = '配送' then uat_qan_a.order_id end)";
    const result = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      measures: [expr]
    }, CONNECTION, { sourceMap: mapWithOrders });
    expect(result.unresolvable).toBe(false);
    expect(result.args.measures).toEqual([expr]);

    const schemaExpr = "count(distinct case when dataforai.uat_qan_a.status = '已签收' then dataforai.uat_qan_a.order_id end)";
    const rewritten = await normalizeSchemaPrefixedFieldRefs({
      connectionId: CONNECTION,
      measures: [schemaExpr]
    }, CONNECTION, { sourceMap: mapWithOrders });
    expect(rewritten.unresolvable).toBe(false);
    expect(rewritten.rewrittenRefCount).toBe(2);
    expect(rewritten.args.measures).toEqual([
      "count(distinct case when uat_qan_a.status = '已签收' then uat_qan_a.order_id end)"
    ]);
  });
});
