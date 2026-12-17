import { describe, expect, it } from "vitest";
import {
  compilePlainMysqlDetail,
  hasPlainMysqlComplexFieldReference,
  isPlainMysqlDetailRequestShape,
  verifyPlainMysqlDetailPlan,
  type PlainMysqlDetailCompileSource,
  type PlainMysqlDetailPlan
} from "./plain-mysql-detail-compile.js";

const source: PlainMysqlDetailCompileSource = {
  name: "qm",
  table: "tblu.qm_dau_weather_month",
  grain: ["id", "start_time", "month", "app_name", "dau"],
  columns: [
    { name: "id", type: "number", rawType: "int(11)", nullable: true },
    { name: "start_time", type: "time", rawType: "date", nullable: true },
    { name: "month", type: "string", rawType: "char(255)", nullable: true },
    { name: "app_name", type: "string", rawType: "char(255)", nullable: true },
    { name: "dau", type: "number", rawType: "decimal(10,5)", nullable: true }
  ],
  joins: [],
  measures: []
};

function compile(request: Record<string, unknown>, extra: Partial<Parameters<typeof compilePlainMysqlDetail>[0]> = {}) {
  return compilePlainMysqlDetail({
    source,
    request,
    maxLimit: 100,
    hasForcedPolicy: false,
    ...extra
  });
}

function planOf(request: Record<string, unknown>, extra: Partial<Parameters<typeof compilePlainMysqlDetail>[0]> = {}): PlainMysqlDetailPlan {
  const result = compile(request, extra);
  if (!result.ok) throw new Error("expected compile ok");
  return result.plan;
}

describe("REQ-0267 plain MySQL detail request shape", () => {
  it("accepts explicit projected raw detail and rejects non-target shapes", () => {
    expect(isPlainMysqlDetailRequestShape({ dimensions: [{ field: "qm.start_time" }] })).toBe(true);
    expect(isPlainMysqlDetailRequestShape({ dimensions: [{ field: "qm.start_time" }], segments: [] })).toBe(true);
    expect(isPlainMysqlDetailRequestShape({ dimensions: [{ field: "qm.start_time" }], measures: ["qm.dau"] })).toBe(false);
    expect(isPlainMysqlDetailRequestShape({ dimensions: [] })).toBe(false);
    expect(isPlainMysqlDetailRequestShape({ filters: [{ field: "qm.month", op: "eq", value: "2026-09" }] })).toBe(false);
    expect(isPlainMysqlDetailRequestShape({ dimensions: [{ field: "qm.start_time" }], segments: ["qm.active"] })).toBe(false);
    expect(isPlainMysqlDetailRequestShape({ dimensions: [{ field: "qm.start_time", granularity: "month" }] })).toBe(false);
  });
});

describe("REQ-0267 complex request keys", () => {
  it.each([
    { joins: [{ to: "other", on: "qm.id = other.id" }] },
    { join: ["other"] },
    { having: "count(*) > 1" },
    { group_by: ["qm.month"] },
    { groupBy: ["qm.month"] },
    { distinct: true },
    { where: "qm.id = 1" },
    { sql: "SELECT 1" }
  ])("keeps request-level complex key %j on the old semantic path", (extra) => {
    const request = { dimensions: [{ field: "qm.id" }], ...extra };
    expect(isPlainMysqlDetailRequestShape(request)).toBe(false);
  });

  it("treats foreign-source/expression filters as complex rather than compiling something else", () => {
    expect(hasPlainMysqlComplexFieldReference({ dimensions: [{ field: "qm.id" }], filters: [{ field: "other.id", op: "eq", value: 1 }] }, "qm")).toBe(true);
    expect(hasPlainMysqlComplexFieldReference({ dimensions: [{ field: "qm.id" }], filters: [{ field: "qm.id + 1", op: "eq", value: 1 }] }, "qm")).toBe(true);
    expect(hasPlainMysqlComplexFieldReference({ dimensions: [{ field: "qm.id" }], filters: ["other.id IS NULL"] }, "qm")).toBe(true);
  });
});

describe("REQ-0267 plain MySQL detail compiler", () => {
  it("compiles the incident two-column request without grouping, distinct, count or extra columns", () => {
    const plan = planOf({
      dimensions: [{ field: "qm.start_time" }, { field: "qm.app_name" }],
      filters: [{ field: "qm.month", op: "eq", value: "2026-09" }],
      limit: 100
    });
    expect(plan.sql).toBe(
      "SELECT t.`start_time` AS `start_time`, t.`app_name` AS `app_name` "
      + "FROM `tblu`.`qm_dau_weather_month` AS t WHERE t.`month` = ? LIMIT 100"
    );
    expect(plan.values).toEqual(["2026-09"]);
    expect(plan.headers).toEqual(["start_time", "app_name"]);
    expect(plan.placeholderCount).toBe(1);
    expect(plan.sql).not.toMatch(/GROUP BY|DISTINCT|COUNT\(|JOIN|_lucy_detail_count/i);
    expect(verifyPlainMysqlDetailPlan(plan)).toBe(true);
  });

  it("preserves requested projection order and aliases while compiling all five columns", () => {
    const plan = planOf({
      dimensions: [
        { field: "qm.app_name" },
        { field: "qm.dau", name: "exact_dau" },
        { field: "qm.id" },
        { field: "qm.month" },
        { field: "qm.start_time" }
      ],
      limit: 100
    });
    expect(plan.headers).toEqual(["app_name", "exact_dau", "id", "month", "start_time"]);
    expect(plan.sql).toContain("SELECT t.`app_name` AS `app_name`, t.`dau` AS `exact_dau`, t.`id` AS `id`, t.`month` AS `month`, t.`start_time` AS `start_time`");
  });

  it("binds eq/range/in/null/like filters in order by published column type", () => {
    const plan = planOf({
      dimensions: [{ field: "qm.id" }, { field: "qm.start_time" }, { field: "qm.app_name" }],
      filters: [
        { field: "qm.app_name", op: "contains", value: "weather" },
        { field: "qm.id", op: "gte", value: 2 },
        { field: "qm.id", op: "in", values: [2, 4, 6] },
        "qm.start_time IS NOT NULL",
        "qm.app_name IS NULL",
        { field: "qm.month", op: "eq", value: null }
      ],
      limit: 100
    });
    expect(plan.sql).toContain("WHERE (t.`app_name` LIKE ? AND t.`id` >= ? AND t.`id` IN (?, ?, ?) AND t.`start_time` IS NOT NULL AND t.`app_name` IS NULL AND t.`month` IS NULL)");
    expect(plan.values).toEqual(["%weather%", 2, 2, 4, 6]);
    expect(verifyPlainMysqlDetailPlan(plan)).toBe(true);
  });

  it("compiles legacy string equality on a single physical source into a bound parameter", () => {
    const incidentSource: PlainMysqlDetailCompileSource = {
      ...source,
      name: "qm_dau_weather_month"
    };
    const plan = planOf({
      dimensions: [{ field: "qm_dau_weather_month.start_time" }, { field: "qm_dau_weather_month.app_name" }],
      filters: ["qm_dau_weather_month.month = '2026-09'"],
      limit: 100
    }, { source: incidentSource });
    expect(plan.sql).toBe(
      "SELECT t.`start_time` AS `start_time`, t.`app_name` AS `app_name` "
      + "FROM `tblu`.`qm_dau_weather_month` AS t WHERE t.`month` = ? LIMIT 100"
    );
    expect(plan.values).toEqual(["2026-09"]);
    expect(plan.placeholderCount).toBe(1);
    expect(plan.sql).not.toContain("2026-09");
    expect(verifyPlainMysqlDetailPlan(plan)).toBe(true);
  });

  it("parses bounded legacy string comparisons, IN, LIKE and IS [NOT] NULL filters", () => {
    const plan = planOf({
      dimensions: [{ field: "qm.id" }, { field: "qm.app_name" }, { field: "qm.month" }],
      filters: [
        "qm.app_name LIKE 'weather%'",
        "qm.id >= 2",
        "qm.id <> 4",
        "qm.id IN (1, 3, 5)",
        "qm.start_time is not null",
        "qm.month IS NULL",
        "qm.dau < -1.5e2"
      ],
      limit: 100
    });
    expect(plan.sql).toContain(
      "WHERE (t.`app_name` LIKE ? AND t.`id` >= ? AND t.`id` != ? AND "
      + "t.`id` IN (?, ?, ?) AND t.`start_time` IS NOT NULL AND t.`month` IS NULL AND t.`dau` < ?)"
    );
    expect(plan.values).toEqual(["weather%", 2, 4, 1, 3, 5, -150]);
    expect(plan.placeholderCount).toBe(7);
    expect(verifyPlainMysqlDetailPlan(plan)).toBe(true);
  });

  it("keeps dots and escaped quotes inside string literals as bound values", () => {
    const plan = planOf({
      dimensions: [{ field: "qm.app_name" }],
      filters: [
        "qm.app_name = 'tenant.v1'",
        "qm.month = 'O''Brien.month'",
        "qm.month IN ('a.b', 'it''s.x')",
        "qm.app_name LIKE 'pre.ci\\'s%'"
      ],
      limit: 10
    });
    expect(plan.sql).toContain("WHERE (t.`app_name` = ? AND t.`month` = ? AND t.`month` IN (?, ?) AND t.`app_name` LIKE ?)");
    expect(plan.values).toEqual(["tenant.v1", "O'Brien.month", "a.b", "it's.x", "pre.ci's%"]);
    expect(plan.sql).not.toContain("tenant");
    expect(verifyPlainMysqlDetailPlan(plan)).toBe(true);
    expect(hasPlainMysqlComplexFieldReference({
      dimensions: [{ field: "qm.app_name" }],
      filters: ["qm.app_name = 'tenant.v1'"]
    }, "qm")).toBe(false);
    expect(hasPlainMysqlComplexFieldReference({
      dimensions: [{ field: "qm.app_name" }],
      filters: ["qm.month = 'O''Brien.month'"]
    }, "qm")).toBe(false);
    expect(hasPlainMysqlComplexFieldReference({
      dimensions: [{ field: "qm.app_name" }],
      filters: ["qm.app_name LIKE 'pre.ci\\'s%'"]
    }, "qm")).toBe(false);
  });

  it("supports structured null operators and aliases in the detail compiler", () => {
    const plan = planOf({
      dimensions: [{ field: "qm.month" }],
      filters: [
        { field: "qm.month", op: "is_null" },
        { field: "qm.start_time", op: "is_not_null" },
        { field: "qm.app_name", op: "is null" },
        { field: "qm.id", op: "isnull" },
        { field: "qm.dau", op: "not_null" }
      ],
      limit: 10
    });
    expect(plan.sql).toContain(
      "WHERE (t.`month` IS NULL AND t.`start_time` IS NOT NULL AND t.`app_name` IS NULL "
      + "AND t.`id` IS NULL AND t.`dau` IS NOT NULL)"
    );
    expect(plan.values).toEqual([]);
    expect(plan.placeholderCount).toBe(0);
    expect(verifyPlainMysqlDetailPlan(plan)).toBe(true);
  });

  it("keeps same-source complex string conditions out of the cross-table fallback", () => {
    const sameSourceComplex = {
      dimensions: [{ field: "qm.id" }],
      filters: ["qm.month = 'tenant.v1' OR qm.id = 1"]
    };
    expect(hasPlainMysqlComplexFieldReference(sameSourceComplex, "qm")).toBe(false);
    expect(compile(sameSourceComplex)).toEqual({ ok: false, cause: "compile_rejected" });
    expect(hasPlainMysqlComplexFieldReference({
      dimensions: [{ field: "qm.id" }],
      filters: ["qm.month = 'O''Brien.month' OR qm.id = 1"]
    }, "qm")).toBe(false);
    expect(hasPlainMysqlComplexFieldReference({
      dimensions: [{ field: "qm.id" }],
      filters: ["qm.month = '2026-09' AND other.id = 1"]
    }, "qm")).toBe(true);
    expect(hasPlainMysqlComplexFieldReference({
      dimensions: [{ field: "qm.id" }],
      filters: ["qm.month = 'tenant.v1' AND other.id = 1"]
    }, "qm")).toBe(true);
    expect(hasPlainMysqlComplexFieldReference({
      dimensions: [{ field: "qm.id" }],
      filters: ["qm.month = 'O''Brien.month' AND other.id = 1"]
    }, "qm")).toBe(true);
  });

  it("applies complete forced row-policy OR-of-AND arms as bound predicates", () => {
    const plan = planOf(
      {
        dimensions: [{ field: "qm.id" }],
        filters: [{ field: "qm.month", op: "eq", value: "2026-09" }],
        limit: 100
      },
      {
        hasForcedPolicy: true,
        forcedFilters: {
          or: [
            { and: [{ field: "qm.dau", op: "eq", value: 1 }] },
            { and: [{ field: "qm.month", op: "eq", value: "2026-09" }, { field: "qm.id", op: "in", values: [1, 2] }] }
          ]
        }
      }
    );
    expect(plan.sql).toBe(
      "SELECT t.`id` AS `id` FROM `tblu`.`qm_dau_weather_month` AS t "
      + "WHERE (t.`month` = ? AND (t.`dau` = ? OR (t.`month` = ? AND t.`id` IN (?, ?)))) LIMIT 100"
    );
    expect(plan.values).toEqual(["2026-09", 1, "2026-09", 1, 2]);
    expect(verifyPlainMysqlDetailPlan(plan)).toBe(true);
  });

  it("supports explicit order directions and default ascending order", () => {
    const plan = planOf({
      dimensions: [{ field: "qm.id" }],
      order_by: [{ field: "qm.id", direction: "desc" }, { field: "qm.app_name" }],
      limit: 2
    }, { maxLimit: 2 });
    expect(plan.sql).toContain("ORDER BY t.`id` DESC, t.`app_name` ASC LIMIT 2");
    expect(plan.orderBy).toEqual([{ column: "id", direction: "desc" }, { column: "app_name", direction: "asc" }]);
  });

  it("quotes reserved-word physical columns safely", () => {
    const reserved: PlainMysqlDetailCompileSource = {
      ...source,
      columns: [
        { name: "id", type: "number" },
        { name: "order", type: "string" },
        { name: "select", type: "string" }
      ]
    };
    const result = compilePlainMysqlDetail({
      source: reserved,
      request: {
        dimensions: [{ field: "qm.order" }, { field: "qm.select" }],
        filters: [{ field: "qm.order", op: "eq", value: "x" }],
        order_by: [{ field: "qm.select", direction: "desc" }],
        limit: 10
      },
      maxLimit: 10,
      hasForcedPolicy: false
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.sql).toContain("t.`order` AS `order`");
      expect(result.plan.sql).toContain("t.`select` AS `select`");
      expect(result.plan.sql).toContain("ORDER BY t.`select` DESC");
    }
  });

  it("keeps explicit join/calculated field references on the old semantic path", () => {
    expect(hasPlainMysqlComplexFieldReference({ dimensions: [{ field: "other.id" }] }, "qm")).toBe(true);
    expect(hasPlainMysqlComplexFieldReference({ dimensions: [{ field: "qm.month || 'x'" }] }, "qm")).toBe(true);
    expect(hasPlainMysqlComplexFieldReference({ dimensions: [{ field: "qm.id" }], filters: [{ field: "other.id", op: "eq", value: 1 }] }, "qm")).toBe(true);
    expect(hasPlainMysqlComplexFieldReference({ dimensions: [{ field: "qm.id" }], order_by: [{ field: "other.id" }] }, "qm")).toBe(true);
    expect(hasPlainMysqlComplexFieldReference({ dimensions: [{ field: "qm.id" }], filters: [{ field: "qm.month", op: "eq", value: "2026-09" }] }, "qm")).toBe(false);
  });

  it.each([
    ["unknown column", { dimensions: [{ field: "qm.missing" }] }],
    ["unknown source", { dimensions: [{ field: "other.month" }] }],
    ["non-physical expression", { dimensions: [{ field: "qm.month || 'x'" }] }],
    ["duplicate output column", { dimensions: [{ field: "qm.month" }, { field: "qm.month" }] }],
    ["duplicate alias", { dimensions: [{ field: "qm.id", name: "x" }, { field: "qm.month", name: "x" }] }],
    ["unknown filter field", { dimensions: [{ field: "qm.id" }], filters: [{ field: "qm.nope", op: "eq", value: 1 }] }],
    ["unknown filter op", { dimensions: [{ field: "qm.id" }], filters: [{ field: "qm.id", op: "between", value: 1 }] }],
    ["raw SQL filter string", { dimensions: [{ field: "qm.id" }], filters: ["qm.id = 1 OR qm.id = 2"] }],
    ["string filter with trailing SQL", { dimensions: [{ field: "qm.id" }], filters: ["qm.month = '2026-09'; DROP TABLE x"] }],
    ["string filter with unparsed tail", { dimensions: [{ field: "qm.id" }], filters: ["qm.month IN ('2026-09') AND qm.id = 1"] }],
    ["string filter unterminated quote", { dimensions: [{ field: "qm.id" }], filters: ["qm.month = '2026-09"] }],
    ["string filter unknown column", { dimensions: [{ field: "qm.id" }], filters: ["qm.nope = 1"] }],
    ["string filter unknown operator", { dimensions: [{ field: "qm.id" }], filters: ["qm.id NOT IN (1, 2)"] }],
    ["string filter other source", { dimensions: [{ field: "qm.id" }], filters: ["other.month = '2026-09'"] }],
    ["string filter empty IN", { dimensions: [{ field: "qm.id" }], filters: ["qm.id IN ()"] }],
    ["string filter null literal comparison", { dimensions: [{ field: "qm.id" }], filters: ["qm.month = NULL"] }],
    ["unsafe integer literal", { dimensions: [{ field: "qm.id" }], filters: ["qm.id = 9007199254740993"] }],
    ["structured null op with values", { dimensions: [{ field: "qm.id" }], filters: [{ field: "qm.month", op: "is_null", values: ["x"] }] }],
    ["structured null op with value", { dimensions: [{ field: "qm.id" }], filters: [{ field: "qm.month", op: "is_null", value: "x" }] }],
    ["bad number filter value", { dimensions: [{ field: "qm.id" }], filters: [{ field: "qm.id", op: "eq", value: "abc" }] }],
    ["empty IN", { dimensions: [{ field: "qm.id" }], filters: [{ field: "qm.id", op: "in", values: [] }] }],
    ["unknown order field", { dimensions: [{ field: "qm.id" }], order_by: [{ field: "qm.nope" }] }],
    ["invalid direction", { dimensions: [{ field: "qm.id" }], order_by: [{ field: "qm.id", direction: "sideways" }] }],
    ["granularity transform", { dimensions: [{ field: "qm.start_time", granularity: "month" }] }],
    ["non-empty segment", { dimensions: [{ field: "qm.id" }], segments: ["qm.active"] }]
  ])("rejects %s with compile_rejected", (_name, request) => {
    expect(compile(request as Record<string, unknown>)).toEqual({ ok: false, cause: "compile_rejected" });
  });

  it("rejects missing/invalid forced policy proof and invalid limits", () => {
    const request = { dimensions: [{ field: "qm.id" }], limit: 10 };
    expect(compile(request, { hasForcedPolicy: true })).toEqual({ ok: false, cause: "compile_rejected" });
    expect(compile(request, { hasForcedPolicy: true, forcedFilters: { or: [] } })).toEqual({ ok: false, cause: "compile_rejected" });
    expect(compile(request, {
      hasForcedPolicy: true,
      forcedFilters: { or: [{ and: [{ field: "qm.missing", op: "eq", value: 1 }] }] }
    })).toEqual({ ok: false, cause: "compile_rejected" });
    for (const maxLimit of [0, -1, 1.5, Number.NaN]) {
      expect(compile(request, { maxLimit })).toEqual({ ok: false, cause: "compile_rejected" });
    }
  });

  it("compiles REQ-0273 forced row-policy v2 (OR-of-AND with not_in) and rejects invalid not_in fail-closed", () => {
    const plan = planOf(
      {
        dimensions: [{ field: "qm.start_time" }, { field: "qm.app_name" }],
        filters: [{ field: "qm.month", op: "eq", value: "2026-09" }],
        limit: 20
      },
      {
        maxLimit: 20,
        hasForcedPolicy: true,
        forcedFilters: {
          or: [
            {
              and: [
                { field: "qm.app_name", op: "not_in", values: ["BlockedApp", "InternalApp"] },
                { field: "qm.month", op: "eq", value: "2026-09" }
              ]
            },
            {
              and: [
                { field: "qm.id", op: "in", values: [101, 102] }
              ]
            }
          ]
        }
      }
    );
    expect(plan.sql).toBe(
      "SELECT t.`start_time` AS `start_time`, t.`app_name` AS `app_name` "
      + "FROM `tblu`.`qm_dau_weather_month` AS t "
      + "WHERE (t.`month` = ? AND ((t.`app_name` NOT IN (?, ?) AND t.`month` = ?) OR t.`id` IN (?, ?))) "
      + "LIMIT 20"
    );
    expect(plan.values).toEqual(["2026-09", "BlockedApp", "InternalApp", "2026-09", 101, 102]);
    expect(verifyPlainMysqlDetailPlan(plan)).toBe(true);
    expect(verifyPlainMysqlDetailPlan({ ...plan, sql: plan.sql.replace("NOT IN", "IN") })).toBe(false);

    // Invalid not_in (empty list or null element) must fail closed.
    expect(compile(
      { dimensions: [{ field: "qm.id" }], limit: 10 },
      { hasForcedPolicy: true, forcedFilters: { or: [{ and: [{ field: "qm.app_name", op: "not_in", values: [] }] }] } }
    )).toEqual({ ok: false, cause: "compile_rejected" });
    expect(compile(
      { dimensions: [{ field: "qm.id" }], limit: 10 },
      {
        hasForcedPolicy: true,
        forcedFilters: { or: [{ and: [{ field: "qm.app_name", op: "not_in", values: ["ok", null as unknown as string] }] }] }
      }
    )).toEqual({ ok: false, cause: "compile_rejected" });
  });

  it("final verifier rejects table, projection, predicate, parameter and limit mutations", () => {
    const original = planOf({
      dimensions: [{ field: "qm.start_time" }, { field: "qm.app_name" }],
      filters: [{ field: "qm.month", op: "eq", value: "2026-09" }],
      order_by: [{ field: "qm.start_time", direction: "asc" }],
      limit: 100
    });
    expect(verifyPlainMysqlDetailPlan(original)).toBe(true);
    const mutations: Array<(plan: PlainMysqlDetailPlan) => PlainMysqlDetailPlan> = [
      (plan) => ({ ...plan, sql: plan.sql.replace("`tblu`.`qm_dau_weather_month`", "`tblu`.`other`") }),
      (plan) => ({ ...plan, sql: plan.sql.replace("LIMIT 100", "LIMIT 101") }),
      (plan) => ({ ...plan, sql: plan.sql.replace(" WHERE t.`month` = ?", "") }),
      (plan) => ({ ...plan, sql: plan.sql.replace("SELECT ", "SELECT DISTINCT ") }),
      (plan) => ({ ...plan, sql: plan.sql.replace(" AS t", " AS t JOIN `tblu`.`other` AS o ON o.id = t.id") }),
      (plan) => ({ ...plan, sql: plan.sql.replace("t.`app_name` AS `app_name`", "t.`app_name` AS `app_name`, t.`id` AS `id`") }),
      (plan) => ({ ...plan, sql: plan.sql.replace("ORDER BY t.`start_time` ASC", "ORDER BY t.`start_time` DESC") }),
      (plan) => ({ ...plan, values: ["2026-10"] }),
      (plan) => ({ ...plan, values: [] }),
      (plan) => ({ ...plan, sql: `${plan.sql}; DROP TABLE x` })
    ];
    for (const mutate of mutations) {
      expect(verifyPlainMysqlDetailPlan(mutate({ ...original }))).toBe(false);
    }
    // Swapping bound values is detectable because values are checked against
    // the bound predicate tree order.
    const twoParams = planOf({
      dimensions: [{ field: "qm.id" }],
      filters: [{ field: "qm.id", op: "gte", value: 1 }, { field: "qm.id", op: "lte", value: 3 }],
      limit: 10
    });
    expect(twoParams.values).toEqual([1, 3]);
    expect(verifyPlainMysqlDetailPlan({ ...twoParams, values: [3, 1] })).toBe(false);
  });
});
