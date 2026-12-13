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

  it("leaves aggregate queries with unresolvable prefixes untouched for upstream handling", async () => {
    const args = {
      connectionId: CONNECTION,
      measures: ["app_user_tail_dau_new_i_d.dau"],
      dimensions: [{ field: "dw.app_user_tail_dau_new_i_d.platform" }]
    };
    const result = await normalizeSchemaPrefixedFieldRefs(args, CONNECTION, { sourceMap: MAP });
    expect(result.unresolvable).toBe(false);
    expect(result.args).toBe(args);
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
});
