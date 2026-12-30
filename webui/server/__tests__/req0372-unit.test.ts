/**
 * REQ-0372 — Unit & multi-path contract tests (no TCP sockets).
 *
 * Covers:
 * - G1/G2: O(n) lexical scanner (`filter-lexical-scanner.ts`)
 * - G3: string filter guardrails, case-insensitivity, spaced fn calls,
 *       M3 pre-`forced_filters` snapshot isolation (`query-guardrails.ts`)
 * - G4: strict allowlisted upstream filter compile classifier + feedback/audit/recovery
 * - G5 & SC-10: central pre-ACL `op="between"` validation & expansion +
 *       five-path compatibility (KTX, RLS scoped-filter-guard, plain-mysql-detail-compile,
 *       frozen detail-fetch-filters, Hive row-policy).
 */
import { describe, expect, it } from "vitest";
import {
  applyLexicalReplacements,
  scanDottedIdentifiers
} from "../proxy/filter-lexical-scanner.js";
import {
  containsStringFilterItem,
  MAX_BETWEEN_BOUND_STRING_LENGTH,
  validateAndExpandBetweenFilters
} from "../proxy/between-filter-expansion.js";
import {
  classifyUpstreamFilterCompileError,
  UPSTREAM_FILTER_COMPILE_ERROR
} from "../proxy/upstream-filter-compile-error.js";
import {
  applyLucyCallGuard,
  collectAmbiguityFacts,
  evaluateExplainFilterFieldGuard,
  visibleSourceGrantFromNames
} from "../proxy/query-guardrails.js";
import {
  buildInquiryFeedback,
  classifyLocalReasonCategory,
  projectInquiryFeedback
} from "../proxy/inquiry-feedback.js";
import { classifyErrorCategory } from "../proxy/audit-classification.js";
import { recoveryForPlanningDenial } from "../proxy/detail-recovery.js";
import { validateAndNormalizeScopedFilters } from "../proxy/scoped-filter-guard.js";
import { compileFilterTreeToSql, resolveRlsAnalyticalFlags } from "../proxy/scoped-sql-literal.js";
import { compilePlainMysqlDetail } from "../proxy/plain-mysql-detail-compile.js";
import { bindFrozenDetailFilters } from "../proxy/detail-fetch-filters.js";
import { buildHiveCompilerQuery } from "../hive/row-policy.js";
import {
  bootstrapEmptyServingGeneration,
  collectNamedFieldRefs,
  FIELD_NOT_EXPOSED,
  sourceKey,
  trustedEmptyExpectedSet,
  validateQueryFieldsAgainstExposure,
  type ActivatedSnapshot,
  type SourceMapLookup
} from "../proxy/field-exposure.js";

describe("REQ-0372 G1/G2 — filter-lexical-scanner", () => {
  it("skips single/double quotes, SQL '' escapes, backslash escapes, backticks, comments and numbers", () => {
    const expr = [
      "dm.dm_uid_info_i_d.dt BETWEEN '2026-12-23' AND '2026-12-29'",
      "AND dm.dm_uid_info_i_d.note = 'other_schema.other_table.x'",
      "AND dm.dm_uid_info_i_d.esc = 'abc\\\\'",
      "AND dm.dm_uid_info_i_d.q = 'it''s wrong.tbl.col'",
      "AND dm.dm_uid_info_i_d.dq = \"bad.dq.col\"",
      "AND `raw.backtick.ident` = 1e3.a.b",
      "/* block.comment.col */",
      "-- line.comment.col\n",
      "AND date_format (dm_uid_info_i_d.dt, '%Y-%m') = '2026-12'",
      "AND db.schema.fn (dm.dm_uid_info_i_d.uid) > 0"
    ].join(" ");

    const tokens = scanDottedIdentifiers(expr);
    expect(tokens.map((t) => ({ text: t.text, segs: t.segments.length, fn: t.isFunctionCall }))).toEqual([
      { text: "dm.dm_uid_info_i_d.dt", segs: 3, fn: false },
      { text: "dm.dm_uid_info_i_d.note", segs: 3, fn: false },
      { text: "dm.dm_uid_info_i_d.esc", segs: 3, fn: false },
      { text: "dm.dm_uid_info_i_d.q", segs: 3, fn: false },
      { text: "dm.dm_uid_info_i_d.dq", segs: 3, fn: false },
      { text: "dm_uid_info_i_d.dt", segs: 2, fn: false },
      { text: "db.schema.fn", segs: 3, fn: true },
      { text: "dm.dm_uid_info_i_d.uid", segs: 3, fn: false }
    ]);
  });

  it("handles trailing escaped quote inside string literal without leaking following tokens", () => {
    const expr = "dm.t.a = 'foo\\'dm.t.fake' AND dm.t.b = 1";
    const tokens = scanDottedIdentifiers(expr);
    expect(tokens.map((t) => t.text)).toEqual(["dm.t.a", "dm.t.b"]);
  });

  it("applies non-overlapping lexical replacements accurately", () => {
    const expr = "dm.t.dt BETWEEN '2026-12-01' AND '2026-12-30' AND dm.t.note = 'dm.t.dt'";
    const tokens = scanDottedIdentifiers(expr);
    const edits = tokens
      .filter((t) => !t.isFunctionCall && t.segments.length === 3 && t.segments[0] === "dm")
      .map((t) => ({ start: t.start, end: t.end, replacement: `${t.segments[1]}.${t.segments[2]}` }));
    expect(applyLexicalReplacements(expr, edits)).toBe(
      "t.dt BETWEEN '2026-12-01' AND '2026-12-30' AND t.note = 'dm.t.dt'"
    );
  });
});

describe("REQ-0372 G5 — validateAndExpandBetweenFilters", () => {
  it("expands top-level single object, array, and group with 0 added depth", () => {
    const single = validateAndExpandBetweenFilters("lucy_query", {
      filters: { field: "orders.dt", op: "between", value: ["2026-12-01", "2026-12-30"] }
    });
    expect(single).toEqual({
      ok: true,
      expandedCount: 1,
      changed: true,
      args: {
        filters: [
          { field: "orders.dt", op: "gte", value: "2026-12-01" },
          { field: "orders.dt", op: "lte", value: "2026-12-30" }
        ]
      }
    });

    const andGroup = validateAndExpandBetweenFilters("lucy_query", {
      filters: [
        {
          and: [
            { field: "orders.region", op: "eq", value: "EAST" },
            { field: "orders.amount", op: "BETWEEN", values: [10, 200] }
          ]
        }
      ]
    });
    expect(andGroup).toEqual({
      ok: true,
      expandedCount: 1,
      changed: true,
      args: {
        filters: [
          {
            and: [
              { field: "orders.region", op: "eq", value: "EAST" },
              { field: "orders.amount", op: "gte", value: 10 },
              { field: "orders.amount", op: "lte", value: 200 }
            ]
          }
        ]
      }
    });
  });

  it("wraps between inside an or arm into { and: [gte, lte] }", () => {
    const orRes = validateAndExpandBetweenFilters("lucy_query", {
      filters: [
        {
          or: [
            { field: "orders.dt", op: "between", value: ["2026-12-01", "2026-12-07"] },
            { field: "orders.region", op: "eq", value: "WEST" }
          ]
        }
      ]
    });
    expect(orRes).toEqual({
      ok: true,
      expandedCount: 1,
      changed: true,
      args: {
        filters: [
          {
            or: [
              {
                and: [
                  { field: "orders.dt", op: "gte", value: "2026-12-01" },
                  { field: "orders.dt", op: "lte", value: "2026-12-07" }
                ]
              },
              { field: "orders.region", op: "eq", value: "WEST" }
            ]
          }
        ]
      }
    });
  });

  it("accepts identical value and values, and rejects malformed/conflicting bounds", () => {
    const same = validateAndExpandBetweenFilters("lucy_query", {
      filters: [{ field: "orders.amount", op: "between", value: [1, 5], values: [1, 5] }]
    });
    expect(same.ok).toBe(true);

    const badItems: Array<Record<string, unknown>> = [
      { field: "orders.dt", op: "between" },
      { field: "orders.dt", op: "between", value: [] },
      { field: "orders.dt", op: "between", value: ["2026-12-01"] },
      { field: "orders.dt", op: "between", value: ["2026-12-01", "2026-12-02", "2026-12-03"] },
      { field: "orders.dt", op: "between", value: [null, "2026-12-02"] },
      { field: "orders.dt", op: "between", value: ["", "2026-12-02"] },
      { field: "orders.dt", op: "between", value: ["   ", "2026-12-02"] },
      { field: "orders.dt", op: "between", value: ["x".repeat(MAX_BETWEEN_BOUND_STRING_LENGTH + 1), "y"] },
      { field: "orders.dt", op: "between", value: [true, false] },
      { field: "orders.dt", op: "between", value: [{ a: 1 }, "b"] },
      { field: "orders.dt", op: "between", value: [Number.NaN, 10] },
      { field: "orders.dt", op: "between", value: [Number.POSITIVE_INFINITY, 10] },
      { field: "orders.dt", op: "between", value: [1, 5], values: [1, 6] }
    ];
    for (const item of badItems) {
      const res = validateAndExpandBetweenFilters("lucy_query", { filters: [item] });
      expect(res, JSON.stringify(item)).toEqual({
        ok: false,
        reason: "invalid_arguments:lucy_query:filters_between_bounds_invalid"
      });
    }
  });

  it("detects string filters across top-level string, arrays, and nested groups", () => {
    expect(containsStringFilterItem("orders.dt = '2026-12-01'")).toBe(true);
    expect(containsStringFilterItem([{ and: ["orders.dt >= '2026-12-01'"] }])).toBe(true);
    expect(containsStringFilterItem([{ or: [{ field: "orders.dt", op: "gte", value: "2026-12-01" }] }])).toBe(false);
    expect(containsStringFilterItem("   ")).toBe(false);
  });
});

describe("REQ-0372 SC-05 & SC-10 — expanded between across five execution paths", () => {
  const visibleCols = new Map<string, ReadonlySet<string>>([
    ["orders", new Set(["dt", "region", "amount"])]
  ]);
  const rlsAllOn = resolveRlsAnalyticalFlags({
    LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
    LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED: "true",
    LUCY_RLS_PHASE0_A_PROVEN: "true",
    LUCY_RLS_PHASE0_B_PROVEN: "true"
  });

  it("RLS scoped-filter-guard: accepts flat, and, and top-level or between; rejects depth > 3 and malicious literals", () => {
    // Top-level or + between → depth 2 (<= 3)
    const orExpanded = validateAndExpandBetweenFilters("lucy_query", {
      filters: [
        {
          or: [
            { field: "orders.dt", op: "between", value: ["2026-12-01", "2026-12-07"] },
            { field: "orders.region", op: "eq", value: "WEST" }
          ]
        }
      ]
    });
    expect(orExpanded.ok).toBe(true);
    if (!orExpanded.ok) return;
    const okScoped = validateAndNormalizeScopedFilters(
      (orExpanded.args as { filters: unknown[] }).filters,
      { flags: rlsAllOn, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(okScoped.ok).toBe(true);
    if (okScoped.ok) {
      expect(compileFilterTreeToSql(okScoped.trees[0]!, "mysql", { phase0BProven: true })).toBe(
        "((orders.dt >= '2026-12-01' AND orders.dt <= '2026-12-07') OR orders.region = 'WEST')"
      );
    }

    // Depth overflow: { and: [{ or: [{ and: [{ or: [between] }] }] }] } -> expanded depth > 3
    const deepExpanded = validateAndExpandBetweenFilters("lucy_query", {
      filters: [
        {
          and: [
            {
              or: [
                {
                  or: [
                    { field: "orders.dt", op: "between", value: ["2026-12-01", "2026-12-07"] }
                  ]
                }
              ]
            }
          ]
        }
      ]
    });
    expect(deepExpanded.ok).toBe(true);
    if (!deepExpanded.ok) return;
    const deepScoped = validateAndNormalizeScopedFilters(
      (deepExpanded.args as { filters: unknown[] }).filters,
      { flags: rlsAllOn, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(deepScoped.ok).toBe(false);
    if (!deepScoped.ok) {
      expect(deepScoped.code).toBe("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped");
    }

    // Malicious SQL literal inside between bounds (backslash always rejected; single quote rejected when phase0B unproven)
    const badBackslashExpanded = validateAndExpandBetweenFilters("lucy_query", {
      filters: [{ field: "orders.dt", op: "between", value: ["2026-12-01\\' OR 1=1 --", "2026-12-07"] }]
    });
    expect(badBackslashExpanded.ok).toBe(true);
    if (!badBackslashExpanded.ok) return;
    const badBackslashScoped = validateAndNormalizeScopedFilters(
      (badBackslashExpanded.args as { filters: unknown[] }).filters,
      { flags: rlsAllOn, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(badBackslashScoped.ok).toBe(false);
    if (!badBackslashScoped.ok) {
      expect(badBackslashScoped.code).toBe("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped");
    }

    const rlsNoPhase0B = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
      LUCY_RLS_PHASE0_A_PROVEN: "true",
      LUCY_RLS_PHASE0_B_PROVEN: "false"
    });
    const badQuoteExpanded = validateAndExpandBetweenFilters("lucy_query", {
      filters: [{ field: "orders.dt", op: "between", value: ["2026-12-01' OR 1=1 --", "2026-12-07"] }]
    });
    expect(badQuoteExpanded.ok).toBe(true);
    if (!badQuoteExpanded.ok) return;
    const badQuoteScoped = validateAndNormalizeScopedFilters(
      (badQuoteExpanded.args as { filters: unknown[] }).filters,
      { flags: rlsNoPhase0B, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(badQuoteScoped.ok).toBe(false);
    if (!badQuoteScoped.ok) {
      expect(badQuoteScoped.code).toBe("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped");
    }
  });

  it("plain-mysql-detail-compile: compiles flat expanded between and rejects nested { or } cleanly for fallback", () => {
    const source = {
      name: "orders",
      table: "sales.orders",
      grain: ["id"],
      columns: [
        { name: "id", type: "number" as const },
        { name: "dt", type: "string" as const },
        { name: "region", type: "string" as const },
        { name: "amount", type: "number" as const }
      ],
      joins: [],
      measures: []
    };

    const flatExpanded = validateAndExpandBetweenFilters("lucy_query", {
      sourceName: "orders",
      dimensions: [{ field: "orders.dt" }, { field: "orders.amount" }],
      filters: [
        { field: "orders.amount", op: "between", value: [10, 50] },
        { field: "orders.region", op: "eq", value: "EAST" }
      ],
      limit: 10
    });
    expect(flatExpanded.ok).toBe(true);
    if (!flatExpanded.ok) return;

    const compiledFlat = compilePlainMysqlDetail({
      source,
      request: flatExpanded.args as Record<string, unknown>,
      maxLimit: 100,
      hasForcedPolicy: false
    });
    expect(compiledFlat.ok).toBe(true);
    if (compiledFlat.ok) {
      expect(compiledFlat.plan.sql).toContain("t.`amount` >= ?");
      expect(compiledFlat.plan.sql).toContain("t.`amount` <= ?");
      expect(compiledFlat.plan.values).toEqual([10, 50, "EAST"]);
    }

    // Nested { or: [between] } is rejected by plain-mysql native compiler (no silent drop; falls back to semantic path)
    const nestedExpanded = validateAndExpandBetweenFilters("lucy_query", {
      sourceName: "orders",
      dimensions: [{ field: "orders.dt" }, { field: "orders.amount" }],
      filters: [
        {
          or: [
            { field: "orders.amount", op: "between", value: [10, 50] },
            { field: "orders.region", op: "eq", value: "EAST" }
          ]
        }
      ],
      limit: 10
    });
    expect(nestedExpanded.ok).toBe(true);
    if (!nestedExpanded.ok) return;
    const compiledNested = compilePlainMysqlDetail({
      source,
      request: nestedExpanded.args as Record<string, unknown>,
      maxLimit: 100,
      hasForcedPolicy: false
    });
    expect(compiledNested).toEqual({ ok: false, cause: "compile_rejected" });
  });

  it("frozen detail-fetch-filters: allows non-partition between and fails closed on partitionKey between", () => {
    const nonPartition = validateAndExpandBetweenFilters("lucy_query", {
      filters: [
        { field: "orders.dt", op: "eq", value: "2026-12-23" },
        { field: "orders.amount", op: "between", value: [10, 100] }
      ]
    });
    expect(nonPartition.ok).toBe(true);
    if (!nonPartition.ok) return;

    const boundOk = bindFrozenDetailFilters({
      source: "orders",
      columns: new Set(["dt", "amount"]),
      partitionKey: "dt",
      filters: (nonPartition.args as { filters: unknown[] }).filters
    });
    expect(boundOk).not.toBeNull();
    expect(boundOk?.predicate).toContain("`amount` >= 10");
    expect(boundOk?.predicate).toContain("`amount` <= 100");

    // partitionKey with between only (no eq/in) must fail closed (return null)
    const onPartition = validateAndExpandBetweenFilters("lucy_query", {
      filters: [{ field: "orders.dt", op: "between", value: ["2026-12-23", "2026-12-29"] }]
    });
    expect(onPartition.ok).toBe(true);
    if (!onPartition.ok) return;
    const boundRejected = bindFrozenDetailFilters({
      source: "orders",
      columns: new Set(["dt", "amount"]),
      partitionKey: "dt",
      filters: (onPartition.args as { filters: unknown[] }).filters
    });
    expect(boundRejected).toBeNull();
  });

  it("Hive row-policy: compiles flat expanded between into >= and <= predicates", () => {
    const expanded = validateAndExpandBetweenFilters("lucy_query", {
      filters: [{ field: "orders.amount", op: "between", value: [10, 200] }]
    });
    expect(expanded.ok).toBe(true);
    if (!expanded.ok) return;

    const built = buildHiveCompilerQuery({
      request: {
        measures: ["orders.revenue"],
        dimensions: [],
        filters: (expanded.args as { filters: unknown[] }).filters,
        segments: [],
        order_by: [],
        include_empty: false
      },
      bindings: new Map([["orders", "hive_orders"]]),
      forced: {
        filters: ["hive_orders.tenant_id = 't1'"],
        digests: ["d1"],
        sourceAlias: "hive_orders",
        requiredPredicates: [{ expression: "hive_orders.tenant_id = 't1'", sourceAlias: "hive_orders" }]
      },
      maxLimit: 100
    });
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.query.filters).toEqual([
        "hive_orders.tenant_id = 't1'",
        "hive_orders.amount >= 10",
        "hive_orders.amount <= 200"
      ]);
    }
  });
});

describe("REQ-0372 G3 & M3 — guardFilterFields string scanning & forced_filters isolation", () => {
  const grant = visibleSourceGrantFromNames(new Set(["*"]));
  const catalog = collectAmbiguityFacts([
    {
      relative: "doris-main/dm_uid_info_i_d.yaml",
      parsed: {
        name: "dm_uid_info_i_d",
        columns: [{ name: "dt" }, { name: "uid" }, { name: "region" }],
        measures: [{ name: "cn_spend_yuan", expr: "sum(spend)" }],
        segments: [{ name: "active_users", expr: "uid is not null" }]
      }
    }
  ]);

  it("SC-04: rejects unknown columns and segment misuse in string filters; allows uppercase SQL & spaced fn calls", () => {
    const singleStringBad = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "doris-main",
        sourceName: "dm_uid_info_i_d",
        measures: ["dm_uid_info_i_d.cn_spend_yuan"],
        filters: "dm_uid_info_i_d.not_a_col = 'x'"
      },
      visibleGrant: grant,
      catalog
    });
    expect(singleStringBad).toMatchObject({ action: "stop", reason: "invalid_filter_field" });

    const segmentMisuse = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "doris-main",
        sourceName: "dm_uid_info_i_d",
        measures: ["dm_uid_info_i_d.cn_spend_yuan"],
        filters: ["dm_uid_info_i_d.active_users = 1"]
      },
      visibleGrant: grant,
      catalog
    });
    expect(segmentMisuse).toMatchObject({ action: "stop", reason: "filter_field_is_segment" });

    const uppercaseOk = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "doris-main",
        sourceName: "dm_uid_info_i_d",
        measures: ["dm_uid_info_i_d.cn_spend_yuan"],
        filters: ["dm_uid_info_i_d.DT >= '2026-12-01' AND date_format (dm_uid_info_i_d.dt, '%Y-%m') = '2026-12'"]
      },
      visibleGrant: grant,
      catalog
    });
    expect(uppercaseOk.action).toBe("allow");

    const literalIgnored = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "doris-main",
        sourceName: "dm_uid_info_i_d",
        measures: ["dm_uid_info_i_d.cn_spend_yuan"],
        filters: ["dm_uid_info_i_d.region = 'dm_uid_info_i_d.not_a_col'"]
      },
      visibleGrant: grant,
      catalog
    });
    expect(literalIgnored.action).toBe("allow");
  });

  it("SC-05 (M3): never scans proxy-injected forced_filters when userFilters is provided (including undefined)", () => {
    // User provided NO filters, proxy injected a forced_filter on a hidden/undeclared column `_rls_tenant_id`
    const noUserFilters = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "doris-main",
        sourceName: "dm_uid_info_i_d",
        measures: ["dm_uid_info_i_d.cn_spend_yuan"],
        filters: [{ field: "dm_uid_info_i_d._rls_tenant_id", op: "eq", value: "t1" }]
      },
      userFilters: undefined,
      visibleGrant: grant,
      catalog
    });
    expect(noUserFilters.action).toBe("allow");

    // User provided valid filters, proxy merged forced_filter on `_rls_tenant_id`
    const withUserFilters = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "doris-main",
        sourceName: "dm_uid_info_i_d",
        measures: ["dm_uid_info_i_d.cn_spend_yuan"],
        filters: [
          { field: "dm_uid_info_i_d.dt", op: "gte", value: "2026-12-23" },
          { field: "dm_uid_info_i_d._rls_tenant_id", op: "eq", value: "t1" }
        ]
      },
      userFilters: [{ field: "dm_uid_info_i_d.dt", op: "gte", value: "2026-12-23" }],
      visibleGrant: grant,
      catalog
    });
    expect(withUserFilters.action).toBe("allow");
  });

  it("SC-09 (B2): evaluateExplainFilterFieldGuard enforces identical filter-field guard", () => {
    const stop = evaluateExplainFilterFieldGuard({
      args: {
        connectionId: "doris-main",
        sourceName: "dm_uid_info_i_d",
        filters: "dm_uid_info_i_d.bad_col = 1"
      },
      userFilters: "dm_uid_info_i_d.bad_col = 1",
      visibleGrant: grant,
      catalog
    });
    expect(stop).toMatchObject({ action: "stop", reason: "invalid_filter_field" });
  });
});

describe("REQ-0372 G4 — allowlisted upstream filter compile classifier & feedback/audit", () => {
  const errPayload = (text: string) => ({
    jsonrpc: "2.0",
    id: 1,
    result: { isError: true, content: [{ type: "text", text }] }
  });

  it("classifies allowlisted KTX filter compile errors only when rawArgs has string filters", () => {
    const withStringFilter = { filters: ["dm.t.dt between '2026-12-23' and '2026-12-29'"] };
    const withoutStringFilter = { filters: [{ field: "t.dt", op: "gte", value: "2026-12-23" }] };

    for (const msg of [
      "Column 'bad_col' does not exist in source 'secret_tbl'",
      "Unknown column 'dm.t.dt'",
      "Source 'dm.t' not found in semantic catalog",
      "Invalid filter expression near BETWEEN"
    ]) {
      expect(classifyUpstreamFilterCompileError(errPayload(msg), withStringFilter)).toBe(
        UPSTREAM_FILTER_COMPILE_ERROR
      );
      expect(classifyUpstreamFilterCompileError(errPayload(msg), withoutStringFilter)).toBeUndefined();
    }
  });

  it("excludes timeout, connection, auth, and resource errors from filter compile classification", () => {
    const withStringFilter = { filters: "t.dt >= '2026-12-23'" };
    for (const msg of [
      "Column 'x' does not exist in source 'y' (timeout after 30s)",
      "Query timed out waiting for backend",
      "Permission denied on source 'secret_tbl'",
      "ECONNREFUSED 127.0.0.1:9030",
      "Out of memory executing query",
      "Rate limit exceeded",
      "Completely opaque backend failure 500"
    ]) {
      expect(classifyUpstreamFilterCompileError(errPayload(msg), withStringFilter), msg).toBeUndefined();
    }
  });

  it("maps upstream_filter_compile_error & between/op reasons consistently across feedback, audit, and recovery", () => {
    expect(classifyLocalReasonCategory(UPSTREAM_FILTER_COMPILE_ERROR)).toBe("input");
    expect(
      classifyErrorCategory({ outcome: "error", decisionReason: UPSTREAM_FILTER_COMPILE_ERROR })
    ).toMatchObject({ category: "validation_failed", failureDimension: "用法与语义" });
    expect(
      recoveryForPlanningDenial({ denyReason: UPSTREAM_FILTER_COMPILE_ERROR, traceId: "trace-123" })?.action
    ).toBe("fix_input");

    const betweenFb = buildInquiryFeedback({
      origin: "local",
      reason: "invalid_arguments:lucy_query:filters_between_bounds_invalid"
    });
    expect(betweenFb.category).toBe("input");
    expect(betweenFb.userMessage).toContain("between");

    const opFb = buildInquiryFeedback({
      origin: "local",
      reason: "invalid_arguments:lucy_explain_query:filters_op_unsupported"
    });
    expect(opFb.category).toBe("input");
    expect(opFb.userMessage).toContain("操作符");

    const projected = projectInquiryFeedback(
      {
        jsonrpc: "2.0",
        id: 1,
        result: {
          isError: true,
          content: [{ type: "text", text: "error" }],
          data: {
            reason: UPSTREAM_FILTER_COMPILE_ERROR,
            failureCategory: "input",
            retryable: false,
            traceId: "trace-123",
            secretLeak: "MUST_BE_STRIPPED"
          }
        }
      },
      buildInquiryFeedback({ origin: "local", reason: UPSTREAM_FILTER_COMPILE_ERROR, traceId: "trace-123" }),
      { origin: "local" }
    ) as { result: { data: Record<string, unknown> } };
    expect(projected.result.data.reason).toBe(UPSTREAM_FILTER_COMPILE_ERROR);
    expect(projected.result.data.failureCategory).toBe("input");
    expect(projected.result.data.retryable).toBe(false);
    expect(projected.result.data.traceId).toBe("trace-123");
    expect(projected.result.data.secretLeak).toBeUndefined();
  });
});

describe("REQ-0372 — field-exposure compatibility with 3-segment schema.source.col refs", () => {
  const lookup: SourceMapLookup = {
    resolveSource: (name, conn) => {
      if (name === "dm_uid_info_i_d" && (!conn || conn === "demo-mysql")) {
        return { connectionId: "demo-mysql", schema: "dm", sourceName: "dm_uid_info_i_d" };
      }
      return null;
    }
  };
  const trimmedSnapshot: ActivatedSnapshot = {
    ...bootstrapEmptyServingGeneration("gen-req0372"),
    generationId: "gen-req0372",
    upstreamExecutionGenerationId: "gen-req0372",
    expectedSetLoad: trustedEmptyExpectedSet(),
    exposureLedgersBySource: new Map([
      [
        sourceKey("demo-mysql", "dm", "dm_uid_info_i_d"),
        [
          "version: 1",
          "source:",
          "  connectionId: demo-mysql",
          "  schema: dm",
          "  sourceName: dm_uid_info_i_d",
          "excluded_columns:",
          "  - margin_secret",
          ""
        ].join("\n")
      ]
    ]),
    exposureDigestPerSource: new Map([[sourceKey("demo-mysql", "dm", "dm_uid_info_i_d"), "sha256:test"]])
  };

  it("allows matching canonical schema.source.col on exposed columns while skipping literals/comments", () => {
    const args = {
      connectionId: "demo-mysql",
      sourceName: "dm_uid_info_i_d",
      measures: ["dm.dm_uid_info_i_d.cn_spend_yuan", { expr: "count(dm.dm_uid_info_i_d.uid)", name: "u_cnt" }],
      filters: [
        "dm.dm_uid_info_i_d.dt BETWEEN '2026-12-23' AND '2026-12-29' AND dm.dm_uid_info_i_d.note = 'other_schema.other_table.x' /* bad.src.col */"
      ]
    };
    const refs = collectNamedFieldRefs(args);
    expect(refs.map((r) => r.raw)).toEqual([
      "dm.dm_uid_info_i_d.dt",
      "dm.dm_uid_info_i_d.note",
      "dm.dm_uid_info_i_d.cn_spend_yuan",
      "dm.dm_uid_info_i_d.uid"
    ]);
    const verdict = validateQueryFieldsAgainstExposure(args, lookup, trimmedSnapshot);
    expect(verdict.denyReason).toBeNull();
  });

  it("still blocks excluded hidden columns and wrong-schema 3-seg refs under trimmed exposure", () => {
    const hiddenVerdict = validateQueryFieldsAgainstExposure(
      {
        connectionId: "demo-mysql",
        sourceName: "dm_uid_info_i_d",
        measures: ["dm.dm_uid_info_i_d.cn_spend_yuan"],
        filters: ["dm.dm_uid_info_i_d.margin_secret > 0"]
      },
      lookup,
      trimmedSnapshot
    );
    expect(hiddenVerdict.denyReason).toBe(FIELD_NOT_EXPOSED);

    const wrongSchemaVerdict = validateQueryFieldsAgainstExposure(
      {
        connectionId: "demo-mysql",
        sourceName: "dm_uid_info_i_d",
        measures: ["dm_uid_info_i_d.cn_spend_yuan"],
        filters: ["wrong_schema.dm_uid_info_i_d.dt = '2026-12-23'"]
      },
      lookup,
      trimmedSnapshot
    );
    expect(wrongSchemaVerdict.denyReason).toBe(FIELD_NOT_EXPOSED);
  });
});
