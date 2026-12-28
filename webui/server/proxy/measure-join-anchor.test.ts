import { afterEach, describe, expect, it, vi } from "vitest";
import type { AclDecision, SourceRef } from "./acl.js";
import { authorizedForMeasureAnchor, joinTransportParams, matchesMeasureJoin } from "./measure-join-anchor.js";

const key = "lucy.dev/preserve-measure-source-v1";
const ref = (sourceName: string): SourceRef => ({
  sourceName, connectionId: "shop", schema: "main", physicalTable: "main." + sourceName,
  extractionMethod: "field_ref", confidence: "high"
});
const orders = ref("orders");
const returns = ref("returns");
const refs = [orders, returns];
const query = {
  connectionId: "shop", measures: ["orders.sales"], dimensions: [{ field: "returns.returned" }]
};

describe("REQ-0116 opt-in measure anchor", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("requires explicit opt-in and an allowed, unprotected decision", () => {
    for (const value of [undefined, "0", "true"]) {
      vi.stubEnv("LUCY_LOCAL_JOIN_ANCHOR", value);
      expect(authorizedForMeasureAnchor({ allowed: true })).toBe(false);
    }
    vi.stubEnv("LUCY_LOCAL_JOIN_ANCHOR", "1");
    expect(authorizedForMeasureAnchor({ allowed: true })).toBe(true);
    for (const decision of [
      { allowed: false }, { allowed: true, rowPolicyProtectedSource: true },
      { allowed: true, forcedFilters: {} }, { allowed: true, shapeMode: "legacy_denied" }
    ]) expect(authorizedForMeasureAnchor(decision as AclDecision)).toBe(false);
  });

  it("does not accept a client marker, even alongside a valid progress token", () => {
    for (const supplied of [true, false, "orders", { source: "orders" }]) {
      const params = { _meta: { progressToken: 1, [key]: supplied } };
      expect(joinTransportParams(params, false)).toEqual({ _meta: { progressToken: 1 } });
      expect(joinTransportParams(params, true)).toEqual({ _meta: { progressToken: 1 } });
      expect(params._meta[key]).toBe(supplied);
    }
    expect(joinTransportParams({}, false)).toEqual({});
    expect(joinTransportParams({ _meta: { progressToken: 42 } }, true))
      .toEqual({ _meta: { progressToken: 42, [key]: true } });
  });

  it("recognizes only the resolved participating tables, independent of projection order", () => {
    expect(matchesMeasureJoin(query, refs)).toBe(true);
    const dimensions = [...query.dimensions, { field: "orders.ordered_at", granularity: "month" }];
    for (const ordered of [dimensions, [...dimensions].reverse()]) {
      const args = {
        ...query, dimensions: ordered, measures: ["orders.sales", "orders.count"],
        order_by: [{ field: "orders.sales", direction: "desc" }], limit: 1, include: ["plan", "sql"],
        filters: [{ field: "orders.ordered_at", op: "gte", value: "2020-01-01" },
          { field: "returns.returned", op: "eq", value: "Y" }]
      };
      const original = structuredClone(args);
      expect(matchesMeasureJoin(args, [returns, orders])).toBe(true);
      expect(args).toEqual(original);
    }
    expect(matchesMeasureJoin({
      ...query, dimensions: [...query.dimensions, { field: "agents.manager" }]
    }, [...refs, ref("agents")])).toBe(true);
    expect(matchesMeasureJoin({
      ...query,
      measures: ["main.orders.sales"],
      dimensions: [{ field: "main.returns.returned" }],
      segments: ["orders.active_rows"]
    }, refs)).toBe(true);
    expect(matchesMeasureJoin({
      ...query, segments: ["main.orders.active_rows"]
    }, refs)).toBe(true);
  });

  it("leaves unbound, uncertain, ambiguous and cross-connection refs alone", () => {
    for (const invalid of [
      [], [orders], [...refs, ref("extra")], [orders, orders],
      [orders, { ...returns, connectionId: "elsewhere" }],
      [orders, { ...returns, physicalTable: orders.physicalTable }],
      [orders, { ...returns, confidence: "medium" as const }],
      [orders, { ...returns, extractionMethod: "source_map_reverse" }]
    ]) expect(matchesMeasureJoin(query, invalid)).toBe(false);
  });

  it("does not opt in explicit inner, protected, multi-fact, DSL or ad-hoc requests", () => {
    for (const change of [
      { include_empty: false }, { sourceName: "returns" }, { measures: ["orders.sales", "returns.cnt"] },
      { measures: [{ expr: "SUM(orders.cost)", name: "sales" }] }, { measures: ["sales"] },
      { dimensions: [{ field: "orders.region" }] }, { dimensions: [{ field: "UPPER(returns.returned)" }] },
      { dimensions: [{ field: "shop.other.returns.returned" }] }, { segments: ["agents.vip"] },
      { segments: ["orders"] }, { segments: [{ name: "orders.active_rows" }] },
      { filters: ["orders.region = 'East'"] }, { filters: [{ field: "agents.id", op: "gt", value: 2 }] },
      { forced_filters: {} }, { _meta: { [key]: true } }, { lucy_preserve_measure_source: true },
      { joins: [] }, { query: { from: "another" } }, { sql: "SELECT 1" }
    ]) expect(matchesMeasureJoin({ ...query, ...change }, refs)).toBe(false);
  });
});
