/**
 * REQ-0377 Batch 2 (T2b) — expected plan builder, dual-dialect restricted SQL
 * AST proof (QC-16), isolated compile bridge (QC-08) and resource governor.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPILE_GOVERNOR_DEFAULTS,
  CompileResourceGovernor,
  DORIS_VERIFIED_SESSION_MODE,
  MYSQL_SESSION_MODES,
  buildExpectedCompilePlan,
  buildBridgeQueryForPlan,
  buildMinimalBridgeSource,
  classifyCompileColumnType,
  computeCompileMappingFingerprint,
  createDeterministicCandidateCompiler,
  evaluateSqlStringLiteral,
  executeSemanticCompile,
  getSupportedSessionModes,
  parseRestrictedSql,
  parseNumericColumnBounds,
  renderCanonicalSqlForPlan,
  resolveCompileTargetRouting,
  resolveSessionMode,
  verifyAndRenderCompiledSql,
  verifyLiteralForSessionMode,
  type CompileCandidateProvider,
  type CompileDisclosableRowPredicate,
  type CompileSemanticSource,
  type ExpectedCompilePlan,
  type VerifiedCompileRouting
} from "../compile/index";
import {
  compileSemanticQueryIsolated,
  getCachedKtxDaemonCommand,
  getKtxDaemonCommandCacheState,
  resetKtxDaemonCommandCache,
  resolveAndCacheKtxDaemonCommand,
  type HiveCompileChild,
  type HiveSpawner
} from "../hive/compile-bridge";
import { resolveQueryLimitPolicy, type QueryLimitPolicy } from "../proxy/query-limit-policy";
import type { CompileBaseTableEvidence } from "../object-types-sidecar";

const INSTANCE = "inst_req0377_t2b";
const T0 = Date.parse("2026-12-31T00:00:00.000Z");
const DEFAULT_POLICY: QueryLimitPolicy = resolveQueryLimitPolicy(undefined, {} as NodeJS.ProcessEnv);

const EAST_ROW: CompileDisclosableRowPredicate = {
  kind: "column_eq",
  column: "region",
  valueType: "string",
  value: "East"
};

const ORDERS_SOURCE: CompileSemanticSource = {
  name: "orders",
  columns: [
    { name: "id", type: "int", visible: true },
    { name: "region", type: "varchar(32)", visible: true },
    { name: "status", type: "varchar(32)", visible: true },
    { name: "amount", type: "decimal(12,2)", visible: true },
    { name: "amount_v2", type: "decimal(12,2)", visible: true },
    { name: "qty", type: "int", visible: true },
    { name: "small", type: "tinyint", visible: true },
    { name: "internal_note", type: "varchar(64)", visible: false },
    { name: "expr_col", type: "decimal(12,2)", visible: true, expression: "amount * 2" },
    { name: "hidden_dep", type: "decimal(12,2)", visible: true, dependsOn: ["internal_note"] }
  ],
  measures: [
    { name: "amount_sum", aggregation: "SUM", column: "amount" },
    { name: "amount_v2_sum", aggregation: "SUM", column: "amount_v2" },
    { name: "distinct_sum", aggregation: "SUM", column: "amount", distinct: true },
    { name: "expr_sum", aggregation: "SUM", expression: "SUM(amount * 2)" },
    { name: "multi_col_sum", aggregation: "SUM", columns: ["amount", "amount_v2"] },
    { name: "non_numeric_sum", aggregation: "SUM", column: "region" },
    { name: "hidden_col_sum", aggregation: "SUM", column: "internal_note" },
    { name: "expr_col_sum", aggregation: "SUM", column: "expr_col" },
    { name: "hidden_dep_sum", aggregation: "SUM", column: "amount", dependsOn: ["internal_note"] },
    { name: "avg_sum", aggregation: "AVG", column: "amount" },
    { name: "region", aggregation: "SUM", column: "amount" }
  ]
};

const DAILY_SOURCE: CompileSemanticSource = {
  name: "daily",
  columns: [
    { name: "region", type: "varchar(32)", visible: true },
    { name: "status", type: "varchar(32)", visible: true },
    { name: "dt", type: "date", visible: true },
    { name: "dt_str", type: "varchar(10)", visible: true },
    { name: "amount", type: "decimal(12,2)", visible: true },
    { name: "amount_v2", type: "decimal(12,2)", visible: true },
    { name: "secret_note", type: "varchar(32)", visible: false }
  ],
  measures: [
    { name: "amount_sum", aggregation: "SUM", column: "amount" },
    { name: "amount_v2_sum", aggregation: "SUM", column: "amount_v2" }
  ]
};

function makeEvidence(overrides: Partial<CompileBaseTableEvidence> = {}): CompileBaseTableEvidence {
  const base = {
    instanceId: INSTANCE,
    connectionId: "doris-main",
    catalog: "internal",
    schema: "demo_db",
    table: "daily",
    mappingFingerprint: "",
    tableType: "BASE TABLE" as const,
    evidenceKind: "doris_fe_internal" as const,
    partitionKeys: [],
    observedAt: new Date(T0).toISOString(),
    syncSeq: 10,
    syncStatus: "complete" as const,
    ...overrides
  };
  const fingerprint =
    overrides.mappingFingerprint && overrides.mappingFingerprint.length > 0
      ? overrides.mappingFingerprint
      : computeCompileMappingFingerprint({
          instanceId: base.instanceId,
          connectionId: base.connectionId,
          catalog: base.catalog,
          schema: base.schema,
          table: base.table,
          evidenceKind: base.evidenceKind
        });
  return { ...base, mappingFingerprint: fingerprint } as CompileBaseTableEvidence;
}

interface PlanSetup {
  source: CompileSemanticSource;
  connection: Record<string, unknown>;
  evidence: CompileBaseTableEvidence;
}

function dailyInternalSetup(evidenceOverrides: Partial<CompileBaseTableEvidence> = {}, source = DAILY_SOURCE): PlanSetup {
  const connection = {
    id: "doris-main",
    engine: "doris",
    database: "internal.demo_db",
    wireProtocol: "mysql"
  };
  return {
    source,
    connection,
    evidence: makeEvidence({
      connectionId: "doris-main",
      catalog: "internal",
      schema: "demo_db",
      table: source.name,
      evidenceKind: "doris_fe_internal",
      ...evidenceOverrides
    })
  };
}

function dailyExternalSetup(
  catalog: "hive" | "hive_jd",
  partitionKeys: CompileBaseTableEvidence["partitionKeys"] = [
    { name: "dt", type: "date", position: 0, dateFormatProof: "date_type" }
  ],
  evidenceOverrides: Partial<CompileBaseTableEvidence> = {},
  source = DAILY_SOURCE
): PlanSetup {
  const connection =
    catalog === "hive"
      ? { id: "hive-1", engine: "doris", database: "hive.demo_db", wireProtocol: "mysql" }
      : { id: "hive-jd", engine: "doris", database: "demo_db", catalog: "hive_jd", wireProtocol: "mysql" };
  return {
    source,
    connection,
    evidence: makeEvidence({
      connectionId: String(connection.id),
      catalog,
      schema: "demo_db",
      table: source.name,
      evidenceKind: "doris_fe_hms_external",
      hmsTableKind: "MANAGED_TABLE",
      partitionKeys,
      ...evidenceOverrides
    })
  };
}

function mysqlOrdersSetup(evidenceOverrides: Partial<CompileBaseTableEvidence> = {}, source = ORDERS_SOURCE): PlanSetup {
  const connection = { id: "sales-y", engine: "mysql", database: "demo_db", wireProtocol: "mysql" };
  return {
    source,
    connection,
    evidence: makeEvidence({
      connectionId: "sales-y",
      catalog: "",
      schema: "demo_db",
      table: source.name,
      evidenceKind: "mysql_information_schema",
      ...evidenceOverrides
    })
  };
}

function routingFor(setup: PlanSetup): VerifiedCompileRouting {
  const routing = resolveCompileTargetRouting({
    connection: setup.connection as never,
    instanceId: INSTANCE,
    evidence: setup.evidence
  });
  if (!routing.ok) throw new Error(`routing failed: ${routing.detail}`);
  return routing;
}

function planWith(
  args: unknown,
  setup: PlanSetup,
  extra: {
    rowPredicate?: CompileDisclosableRowPredicate;
    limitPolicy?: QueryLimitPolicy;
    rawArgumentsJson?: string;
    systemPredicates?: Array<{ field: string; op: "eq" | "gte" | "lt"; value: string | number }>;
    partitionGovernance?: { allowed: boolean; reason?: string };
    literalPolicy?: { allowEmbeddedQuote?: boolean };
    routingOverride?: VerifiedCompileRouting;
  } = {}
) {
  const routing = extra.routingOverride ?? routingFor(setup);
  return buildExpectedCompilePlan({
    args,
    source: setup.source,
    routing,
    evidence: setup.evidence,
    rowPredicate: extra.rowPredicate ?? EAST_ROW,
    limitPolicy: extra.limitPolicy ?? DEFAULT_POLICY,
    ...(extra.rawArgumentsJson !== undefined ? { rawArgumentsJson: extra.rawArgumentsJson } : {}),
    ...(extra.systemPredicates ? { systemPredicates: extra.systemPredicates } : {}),
    ...(extra.partitionGovernance ? { partitionGovernance: extra.partitionGovernance } : {}),
    ...(extra.literalPolicy ? { literalPolicy: extra.literalPolicy } : {})
  });
}

function mustPlan(
  args: unknown,
  setup: PlanSetup,
  extra: Parameters<typeof planWith>[2] = {}
): ExpectedCompilePlan {
  const result = planWith(args, setup, extra);
  if (!result.ok) throw new Error(`plan failed: ${result.reason}:${result.detail}`);
  return result.plan;
}

const dailyArgs = (overrides: Record<string, unknown> = {}) => ({
  connection_id: "doris-main",
  measures: ["daily.amount_sum"],
  ...overrides
});

const orderArgs = (overrides: Record<string, unknown> = {}) => ({
  connection_id: "sales-y",
  measures: ["orders.amount_sum"],
  ...overrides
});

// ─── Planner: T2b expected plan build ────────────────────────────────────────

describe("REQ-0377 T2b — expected plan builder", () => {
  it("builds MJ-A internal plan with row predicate encoded into compiler filters", () => {
    const plan = mustPlan(
      dailyArgs({
        filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }],
        limit: 1
      }),
      dailyInternalSetup()
    );
    expect(plan.dialect).toBe("doris");
    expect(plan.physicalTable).toBe("internal.demo_db.daily");
    expect(plan.segments).toEqual(["internal", "demo_db", "daily"]);
    expect(plan.columns).toEqual([
      expect.objectContaining({ kind: "measure", ref: "daily.amount_sum", alias: "amount_sum", column: "amount", aggregation: "SUM" })
    ]);
    expect(plan.groupByColumns).toEqual([]);
    expect(plan.limit).toBe(1);
    expect(plan.limitWasExplicit).toBe(true);
    // Trusted row predicate is encoded in the supported filter tree (forced_filters is stripped by the bridge).
    expect(plan.compileQuery.filters).toEqual([
      { field: "daily.dt", op: "eq", value: "2026-01-01" },
      { field: "daily.region", op: "eq", value: "East" }
    ]);
    expect(JSON.stringify(plan.compileQuery)).not.toContain("forced_filters");
    expect(plan.expectedPredicates.map((p) => [p.field, p.op, p.literal.value, p.origin])).toEqual([
      ["dt", "eq", "2026-01-01", "client"],
      ["region", "eq", "East", "system_row"]
    ]);
  });

  it("builds MJ-B dimensions + half-open date range + order_by + limit", () => {
    const plan = mustPlan(
      dailyArgs({
        dimensions: [{ field: "daily.dt" }],
        filters: [
          { field: "daily.dt", op: "gte", value: "2026-01-01" },
          { field: "daily.dt", op: "lt", value: "2026-01-08" }
        ],
        order_by: [{ field: "daily.dt", direction: "asc" }],
        limit: 8
      }),
      dailyInternalSetup()
    );
    expect(plan.columns.map((c) => [c.kind, c.alias, c.column])).toEqual([
      ["dimension", "dt", "dt"],
      ["measure", "amount_sum", "amount"]
    ]);
    expect(plan.groupByColumns).toEqual(["dt"]);
    expect(plan.orderBy).toEqual([
      { ref: "daily.dt", projectionIndex: 0, alias: "dt", column: "dt", direction: "asc" }
    ]);
    expect(plan.limit).toBe(8);
    expect(plan.compileQuery).toEqual({
      measures: ["daily.amount_sum"],
      dimensions: [{ field: "daily.dt" }],
      filters: [
        { field: "daily.dt", op: "gte", value: "2026-01-01" },
        { field: "daily.dt", op: "lt", value: "2026-01-08" },
        { field: "daily.region", op: "eq", value: "East" }
      ],
      order_by: [{ field: "daily.dt", direction: "asc" }],
      limit: 8
    });
  });

  it("supports multi-measure and dimension projection order: dimensions first then measures in input order", () => {
    const plan = mustPlan(
      orderArgs({
        measures: ["orders.amount_sum", "orders.amount_v2_sum"],
        dimensions: [{ field: "orders.region" }, { field: "orders.status" }]
      }),
      mysqlOrdersSetup()
    );
    expect(plan.dialect).toBe("mysql");
    expect(plan.segments).toEqual(["demo_db", "orders"]);
    expect(plan.columns.map((c) => c.alias)).toEqual(["region", "status", "amount_sum", "amount_v2_sum"]);
    expect(plan.groupByColumns).toEqual(["region", "status"]);
  });

  it("applies defaultLimit explicitly when limit is omitted and rejects out-of-range limits without truncation", () => {
    const plan = mustPlan(dailyArgs(), dailyInternalSetup());
    expect(plan.limit).toBe(100);
    expect(plan.limitWasExplicit).toBe(false);
    expect(plan.compileQuery.limit).toBe(100);

    const policy: QueryLimitPolicy = { workloadClass: "interactive", defaultLimit: 100, maxLimit: 500 };
    const explicit = mustPlan(dailyArgs({ limit: 500 }), dailyInternalSetup(), { limitPolicy: policy });
    expect(explicit.limit).toBe(500);

    for (const limit of [501, 100000, 0, -1, 1.5, -0, Number.NaN, Number.POSITIVE_INFINITY, "10", true]) {
      const result = planWith(dailyArgs({ limit }), dailyInternalSetup(), { limitPolicy: policy });
      expect(result.ok, String(limit)).toBe(false);
    }
    const outOfRange = planWith(dailyArgs({ limit: 1001 }), dailyInternalSetup());
    expect(outOfRange).toMatchObject({ ok: false, reason: "invalid_arguments", detail: "limit_exceeds_max" });
  });

  it("enforces raw JSON lexical rules for limit and numeric filter values", () => {
    const okArgs = dailyArgs({ limit: 100 });
    expect(
      planWith(okArgs, dailyInternalSetup(), { rawArgumentsJson: JSON.stringify(okArgs) }).ok
    ).toBe(true);
    const expLimit = planWith(
      { connection_id: "doris-main", measures: ["daily.amount_sum"], limit: 100 },
      dailyInternalSetup(),
      { rawArgumentsJson: '{"connection_id":"doris-main","measures":["daily.amount_sum"],"limit":1e2}' }
    );
    expect(expLimit).toMatchObject({ ok: false, reason: "invalid_arguments", detail: "limit_lexical_invalid" });

    const baseArgs = orderArgs({
      filters: [{ field: "orders.amount", op: "eq", value: 100 }]
    });
    for (const rawValue of ["1.5", "1e2", "-0", "-0.0", "100.0"]) {
      const raw = `{"connection_id":"sales-y","measures":["orders.amount_sum"],"filters":[{"field":"orders.amount","op":"eq","value":${rawValue}}]}`;
      const result = planWith(baseArgs, mysqlOrdersSetup(), { rawArgumentsJson: raw });
      expect(result.ok, rawValue).toBe(false);
    }
    const overflowRaw =
      '{"connection_id":"sales-y","measures":["orders.amount_sum"],"filters":[{"field":"orders.amount","op":"eq","value":9007199254740992}]}';
    const overflow = planWith(
      orderArgs({ filters: [{ field: "orders.amount", op: "eq", value: 9007199254740991 }] }),
      mysqlOrdersSetup(),
      { rawArgumentsJson: overflowRaw }
    );
    expect(overflow).toMatchObject({ ok: false, detail: "numeric_literal_overflow" });
  });

  it("rejects short names, unknown refs, duplicate fields, unprojected order_by, hidden columns and alias collisions", () => {
    const setup = mysqlOrdersSetup();
    expect(planWith(orderArgs({ measures: ["amount_sum"] }), setup)).toMatchObject({ ok: false, reason: "invalid_arguments" });
    expect(planWith(orderArgs({ measures: ["Total Amount"] }), setup)).toMatchObject({ ok: false, reason: "invalid_arguments" });
    expect(planWith(orderArgs({ measures: ["orders.missing"] }), setup)).toMatchObject({ ok: false, reason: "compile_unsupported" });
    expect(
      planWith(orderArgs({ measures: ["orders.amount_sum", "orders.amount_sum"] }), setup)
    ).toMatchObject({ ok: false, reason: "invalid_arguments" });
    expect(
      planWith(orderArgs({ dimensions: [{ field: "orders.region" }, { field: "orders.region" }] }), setup)
    ).toMatchObject({ ok: false, reason: "invalid_arguments", detail: "dimensions_duplicate" });
    expect(
      planWith(
        orderArgs({
          dimensions: [{ field: "orders.region" }],
          order_by: [{ field: "orders.status", direction: "asc" }]
        }),
        setup
      )
    ).toMatchObject({ ok: false, reason: "invalid_arguments", detail: "order_by_unprojected" });
    expect(
      planWith(orderArgs({ dimensions: [{ field: "orders.internal_note" }] }), setup)
    ).toMatchObject({ ok: false, reason: "compile_unsupported" });
    expect(
      planWith(orderArgs({ dimensions: [{ field: "orders.expr_col" }] }), setup)
    ).toMatchObject({ ok: false, reason: "compile_unsupported" });
    expect(
      planWith(orderArgs({ dimensions: [{ field: "orders.region" }], measures: ["orders.region"] }), setup)
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "alias_collision" });
    expect(
      planWith(
        orderArgs({
          measures: ["orders.amount_sum"],
          dimensions: [{ field: "orders.region" }],
          filters: [{ field: "orders.status", op: "eq", value: "paid" }],
          order_by: [{ field: "orders.amount_sum", direction: "desc" }]
        }),
        setup
      ).ok
    ).toBe(true);
  });

  it("rejects non-direct-SUM measures, hidden dependencies and non-numeric columns", () => {
    const setup = mysqlOrdersSetup();
    for (const measure of [
      "orders.distinct_sum",
      "orders.expr_sum",
      "orders.multi_col_sum",
      "orders.non_numeric_sum",
      "orders.hidden_col_sum",
      "orders.expr_col_sum",
      "orders.hidden_dep_sum",
      "orders.avg_sum"
    ]) {
      const result = planWith(orderArgs({ measures: [measure] }), setup);
      expect(result.ok, measure).toBe(false);
      if (!result.ok) expect(result.reason).toBe("compile_unsupported");
    }
    const hiddenDepDim = planWith(
      orderArgs({ dimensions: [{ field: "orders.hidden_dep" }] }),
      setup
    );
    expect(hiddenDepDim).toMatchObject({ ok: false, reason: "compile_unsupported" });
  });

  it("validates numeric bounds for INT/DECIMAL and rejects implicit casts, decimals and overflow", () => {
    expect(classifyCompileColumnType("decimal(12,2)")).toBe("decimal");
    expect(classifyCompileColumnType("int unsigned")).toBe("int");
    expect(parseNumericColumnBounds("decimal(12,2)")?.max).toBe(9999999999n);
    expect(parseNumericColumnBounds("tinyint")?.max).toBe(127n);
    expect(parseNumericColumnBounds("tinyint")?.min).toBe(-128n);

    const setup = mysqlOrdersSetup();
    const withFilter = (field: string, value: unknown) =>
      planWith(
        orderArgs({ filters: [{ field, op: "eq", value }] }),
        setup
      );
    expect(withFilter("orders.amount", 9999999999).ok).toBe(true);
    expect(withFilter("orders.amount", -9999999999).ok).toBe(true);
    expect(withFilter("orders.amount", 10000000000)).toMatchObject({ ok: false, detail: "numeric_out_of_range" });
    expect(withFilter("orders.amount", 1.5)).toMatchObject({ ok: false, reason: "invalid_arguments" });
    expect(withFilter("orders.amount", "100")).toMatchObject({ ok: false, detail: "implicit_cast" });
    expect(withFilter("orders.amount", true)).toMatchObject({ ok: false, reason: "invalid_arguments" });
    expect(withFilter("orders.amount", -0)).toMatchObject({ ok: false, reason: "invalid_arguments" });

    expect(withFilter("orders.qty", 2147483647).ok).toBe(true);
    expect(withFilter("orders.qty", 2147483648)).toMatchObject({ ok: false, detail: "numeric_out_of_range" });
    expect(withFilter("orders.small", 127).ok).toBe(true);
    expect(withFilter("orders.small", 128)).toMatchObject({ ok: false, detail: "numeric_out_of_range" });
    expect(withFilter("orders.small", -128).ok).toBe(true);
    expect(withFilter("orders.small", -129)).toMatchObject({ ok: false, detail: "numeric_out_of_range" });

    // String column rejects numeric literals (no implicit number->string cast).
    expect(withFilter("orders.region", 5)).toMatchObject({ ok: false, detail: "implicit_cast" });
    expect(withFilter("orders.region", "East").ok).toBe(true);
  });

  it("accepts canonical published semantic-layer column types (number/string/time/boolean) from real manifests", () => {
    // The KTX semantic contract only allows string|number|time|boolean; real
    // manifests never carry SQL types. Regression for the live Docker UAT gap.
    expect(classifyCompileColumnType("number")).toBe("decimal");
    expect(classifyCompileColumnType("time")).toBe("date");
    expect(classifyCompileColumnType("string")).toBe("string");
    expect(classifyCompileColumnType("boolean")).toBe("boolean");
    expect(parseNumericColumnBounds("number")).toMatchObject({
      category: "decimal",
      min: -9007199254740991n,
      max: 9007199254740991n
    });

    const semanticOrders: CompileSemanticSource = {
      ...ORDERS_SOURCE,
      columns: [
        { name: "id", type: "number", visible: true },
        { name: "region", type: "string", visible: true },
        { name: "status", type: "string", visible: true },
        { name: "amount", type: "number", visible: true },
        { name: "amount_v2", type: "number", visible: true },
        { name: "internal_note", type: "string", visible: false }
      ]
    };
    const ordersPlan = mustPlan(
      orderArgs({
        dimensions: [{ field: "orders.region" }],
        filters: [{ field: "orders.status", op: "eq", value: "paid" }],
        limit: 100
      }),
      mysqlOrdersSetup({}, semanticOrders)
    );
    expect(ordersPlan.columns.map((c) => [c.alias, c.declaredType, c.valueCategory])).toEqual([
      ["region", "string", "string"],
      ["amount_sum", "number", "decimal"]
    ]);
    expect(
      planWith(orderArgs({ filters: [{ field: "orders.amount", op: "eq", value: 9007199254740991 }] }), mysqlOrdersSetup({}, semanticOrders)).ok
    ).toBe(true);
    expect(
      planWith(orderArgs({ filters: [{ field: "orders.amount", op: "eq", value: 9007199254740992 }] }), mysqlOrdersSetup({}, semanticOrders))
    ).toMatchObject({ ok: false, reason: "invalid_arguments" });

    const semanticDaily: CompileSemanticSource = {
      ...DAILY_SOURCE,
      columns: [
        { name: "region", type: "string", visible: true },
        { name: "status", type: "string", visible: true },
        { name: "dt", type: "time", visible: true },
        { name: "dt_str", type: "string", visible: true },
        { name: "amount", type: "number", visible: true },
        { name: "amount_v2", type: "number", visible: true },
        { name: "secret_note", type: "string", visible: false }
      ]
    };
    const dailyPlan = mustPlan(
      dailyArgs({
        dimensions: [{ field: "daily.dt" }],
        filters: [
          { field: "daily.dt", op: "gte", value: "2026-01-01" },
          { field: "daily.dt", op: "lt", value: "2026-01-08" }
        ],
        order_by: [{ field: "daily.dt", direction: "asc" }],
        limit: 8
      }),
      dailyInternalSetup({}, semanticDaily)
    );
    expect(dailyPlan.expectedPredicates.map((p) => [p.field, p.op, p.literal.value, p.origin])).toEqual([
      ["dt", "gte", "2026-01-01", "client"],
      ["dt", "lt", "2026-01-08", "client"],
      ["region", "eq", "East", "system_row"]
    ]);
    expect(planWith(dailyArgs({ filters: [{ field: "daily.dt", op: "eq", value: "2026-02-29" }] }), dailyInternalSetup({}, semanticDaily)))
      .toMatchObject({ ok: false, reason: "invalid_arguments" });
  });

  it("validates real calendar dates, range pairing, 31-day span and non-date operator limits", () => {
    const setup = dailyInternalSetup();
    const withFilters = (filters: Array<{ field: string; op: string; value: unknown }>) =>
      planWith(dailyArgs({ filters }), setup);

    expect(withFilters([{ field: "daily.dt", op: "eq", value: "2024-02-29" }]).ok).toBe(true);
    for (const bad of ["2026-02-29", "2026-02-30", "2026-13-01", "2026-00-10", "2026-1-1", "20260101", 20260101]) {
      const result = withFilters([{ field: "daily.dt", op: "eq", value: bad }]);
      expect(result.ok, String(bad)).toBe(false);
    }
    // Exactly 31 calendar days is allowed; 32 is rejected.
    expect(
      withFilters([
        { field: "daily.dt", op: "gte", value: "2026-01-01" },
        { field: "daily.dt", op: "lt", value: "2026-02-01" }
      ]).ok
    ).toBe(true);
    expect(
      withFilters([
        { field: "daily.dt", op: "gte", value: "2026-01-01" },
        { field: "daily.dt", op: "lt", value: "2026-02-02" }
      ])
    ).toMatchObject({ ok: false, detail: "date_range_span_exceeded" });
    // start must be strictly less than end.
    expect(
      withFilters([
        { field: "daily.dt", op: "gte", value: "2026-01-08" },
        { field: "daily.dt", op: "lt", value: "2026-01-08" }
      ])
    ).toMatchObject({ ok: false, detail: "date_range_invalid" });
    expect(
      withFilters([
        { field: "daily.dt", op: "gte", value: "2026-01-09" },
        { field: "daily.dt", op: "lt", value: "2026-01-08" }
      ])
    ).toMatchObject({ ok: false, detail: "date_range_invalid" });
    // Lone gte / lone lt rejected.
    expect(withFilters([{ field: "daily.dt", op: "gte", value: "2026-01-01" }])).toMatchObject({
      ok: false,
      detail: "date_range_incomplete"
    });
    expect(withFilters([{ field: "daily.dt", op: "lt", value: "2026-01-08" }])).toMatchObject({
      ok: false,
      detail: "date_range_incomplete"
    });
    // Range + eq mixing rejected.
    expect(
      withFilters([
        { field: "daily.dt", op: "eq", value: "2026-01-01" },
        { field: "daily.dt", op: "gte", value: "2026-01-01" },
        { field: "daily.dt", op: "lt", value: "2026-01-08" }
      ])
    ).toMatchObject({ ok: false, detail: "date_filter_mixed" });
    // Non-date fields only allow eq, at most once.
    expect(withFilters([{ field: "daily.status", op: "gte", value: "a" }])).toMatchObject({
      ok: false,
      detail: "range_on_non_date_field"
    });
    expect(withFilters([{ field: "daily.status", op: "lt", value: "a" }])).toMatchObject({
      ok: false,
      detail: "range_on_non_date_field"
    });
    expect(
      withFilters([
        { field: "daily.status", op: "eq", value: "paid" },
        { field: "daily.status", op: "eq", value: "pending" }
      ])
    ).toMatchObject({ ok: false, detail: "duplicate_field_filter" });
    expect(withFilters([{ field: "daily.status", op: "eq", value: "paid" }]).ok).toBe(true);
  });

  it("validates string literal policy (backslash, embedded quote disclosure policy)", () => {
    const setup = dailyInternalSetup();
    expect(
      planWith(dailyArgs({ filters: [{ field: "daily.status", op: "eq", value: "a\\b" }] }), setup)
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "literal_backslash_unsupported" });
    expect(
      planWith(dailyArgs({ filters: [{ field: "daily.status", op: "eq", value: "O'Reilly" }] }), setup).ok
    ).toBe(true);
    expect(
      planWith(
        dailyArgs({ filters: [{ field: "daily.status", op: "eq", value: "O'Reilly" }] }),
        setup,
        { literalPolicy: { allowEmbeddedQuote: false } }
      )
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "literal_embedded_quote_disallowed" });
    expect(
      planWith(dailyArgs({ filters: [{ field: "daily.status", op: "eq", value: "bad\nline" }] }), setup)
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "literal_control_character" });
  });

  it("dedupes exact client/system predicate duplicates and injects server system predicates", () => {
    const setup = dailyInternalSetup();
    const plan = mustPlan(
      dailyArgs({
        filters: [
          { field: "daily.region", op: "eq", value: "East" },
          { field: "daily.status", op: "eq", value: "paid" }
        ]
      }),
      setup,
      { systemPredicates: [{ field: "daily.status", op: "eq", value: "paid" }] }
    );
    expect(plan.expectedPredicates.map((p) => [p.field, p.literal.value])).toEqual([
      ["region", "East"],
      ["status", "paid"]
    ]);
    expect(plan.compileQuery.filters).toEqual([
      { field: "daily.region", op: "eq", value: "East" },
      { field: "daily.status", op: "eq", value: "paid" }
    ]);

    const withSystem = mustPlan(dailyArgs(), setup, {
      systemPredicates: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }]
    });
    expect(withSystem.expectedPredicates.some((p) => p.field === "dt" && p.origin === "system")).toBe(true);
  });

  it("validates numeric/date row predicates", () => {
    const setup = mysqlOrdersSetup();
    const numericRow: CompileDisclosableRowPredicate = {
      kind: "column_eq",
      column: "qty",
      valueType: "number",
      value: 7
    };
    const plan = mustPlan(orderArgs(), setup, { rowPredicate: numericRow });
    expect(plan.expectedPredicates.find((p) => p.origin === "system_row")).toMatchObject({
      field: "qty",
      op: "eq",
      literal: { sqlKind: "number", valueType: "number", value: 7 }
    });
    expect(
      planWith(orderArgs(), setup, {
        rowPredicate: { kind: "column_eq", column: "internal_note", valueType: "string", value: "x" }
      })
    ).toMatchObject({ ok: false, reason: "compile_unsupported" });
    expect(
      planWith(orderArgs(), setup, {
        rowPredicate: { kind: "column_eq", column: "amount", valueType: "string", value: "100" }
      })
    ).toMatchObject({ ok: false, reason: "compile_unsupported" });
    expect(
      planWith(orderArgs(), setup, {
        rowPredicate: { kind: "column_eq", column: "region", valueType: "number", value: 1 }
      })
    ).toMatchObject({ ok: false, reason: "compile_unsupported" });
    expect(
      planWith(orderArgs(), setup, {
        rowPredicate: { kind: "column_eq", column: "region", valueType: "boolean", value: true }
      })
    ).toMatchObject({ ok: false, reason: "compile_unsupported" });
    // Full row policy adds no predicate.
    const fullRow = mustPlan(orderArgs(), setup, { rowPredicate: { kind: "full_row" } });
    expect(fullRow.expectedPredicates).toEqual([]);
  });

  it("enforces external Hive catalog partition evidence and complete prunable date predicate", () => {
    const hive = dailyExternalSetup("hive");
    const hiveArgs = (overrides: Record<string, unknown> = {}) =>
      dailyArgs({ connection_id: "hive-1", ...overrides });
    const hiveJdArgs = (overrides: Record<string, unknown> = {}) =>
      dailyArgs({ connection_id: "hive-jd", ...overrides });
    const okPlan = mustPlan(
      hiveArgs({ filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }], limit: 1 }),
      hive
    );
    expect(okPlan.segments).toEqual(["hive", "demo_db", "daily"]);
    expect(okPlan.partitionKey).toEqual({ name: "dt", dateFormatProof: "date_type" });

    const hiveJd = dailyExternalSetup("hive_jd");
    const jdPlan = mustPlan(
      hiveJdArgs({
        filters: [
          { field: "daily.dt", op: "gte", value: "2026-01-01" },
          { field: "daily.dt", op: "lt", value: "2026-01-08" }
        ]
      }),
      hiveJd
    );
    expect(jdPlan.segments).toEqual(["hive_jd", "demo_db", "daily"]);

    // Missing partition predicate.
    expect(planWith(hiveArgs(), hive)).toMatchObject({
      ok: false,
      reason: "compile_unsupported",
      detail: "external_partition_predicate_required"
    });
    // Non-partition filter only.
    expect(
      planWith(hiveArgs({ filters: [{ field: "daily.region", op: "eq", value: "East" }] }), hive)
    ).toMatchObject({ ok: false, detail: "external_partition_predicate_required" });
    // Unpartitioned evidence.
    expect(
      planWith(
        hiveArgs({ filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }] }),
        dailyExternalSetup("hive", [])
      )
    ).toMatchObject({ ok: false, detail: "external_partition_key_required" });
    // Unknown partition key / unproven proof / column hidden.
    expect(
      planWith(
        hiveArgs({ filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }] }),
        dailyExternalSetup("hive", [{ name: "unknown_dt", type: "date", position: 0, dateFormatProof: "date_type" }])
      )
    ).toMatchObject({ ok: false, detail: "external_partition_column_unknown" });
    expect(
      planWith(
        hiveArgs({ filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }] }),
        dailyExternalSetup("hive", [{ name: "dt", type: "string", position: 0, dateFormatProof: "unproven" }])
      )
    ).toMatchObject({ ok: false, detail: "external_partition_key_unproven" });
    // Over-limit range.
    expect(
      planWith(
        hiveArgs({
          filters: [
            { field: "daily.dt", op: "gte", value: "2026-01-01" },
            { field: "daily.dt", op: "lt", value: "2026-02-02" }
          ]
        }),
        hive
      )
    ).toMatchObject({ ok: false, reason: "invalid_arguments", detail: "date_range_span_exceeded" });
    // Partition governance deny.
    expect(
      planWith(
        hiveArgs({ filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }] }),
        hive,
        { partitionGovernance: { allowed: false, reason: "partition_guard" } }
      )
    ).toMatchObject({ ok: false, detail: "partition_governance_denied" });
    // Proven YYYY-MM-DD string partition column.
    const stringProof = dailyExternalSetup("hive", [
      { name: "dt_str", type: "string", position: 0, dateFormatProof: "yyyy_mm_dd_string" }
    ]);
    const stringPlan = mustPlan(
      hiveArgs({ filters: [{ field: "daily.dt_str", op: "eq", value: "2026-01-01" }] }),
      stringProof
    );
    expect(stringPlan.partitionKey?.name).toBe("dt_str");
    expect(
      planWith(hiveArgs({ filters: [{ field: "daily.dt_str", op: "eq", value: "2026-02-30" }] }), stringProof)
    ).toMatchObject({ ok: false, detail: "date_value_invalid" });
  });

  it("rejects multi-source and routing/evidence inconsistency", () => {
    const setup = dailyInternalSetup();
    expect(
      planWith(dailyArgs({ dimensions: [{ field: "other.region" }] }), setup)
    ).toMatchObject({ ok: false, reason: "compile_unsupported", detail: "multi_source" });
    // Connection mismatch between args and verified routing.
    expect(planWith({ ...dailyArgs(), connection_id: "other" }, setup)).toMatchObject({
      ok: false,
      detail: "connection_mapping_conflict"
    });
    // Evidence fingerprint conflict.
    const badEvidence = { ...setup.evidence, mappingFingerprint: "f".repeat(64) };
    expect(
      planWith(dailyArgs(), { ...setup, evidence: badEvidence }, { routingOverride: routingFor(setup) })
    ).toMatchObject({ ok: false, detail: "evidence_fingerprint_mismatch" });
  });
});

// ─── Dialect AST: lexer, session modes, AST proof (QC-16) ────────────────────

const BASE_ARGS = {
  connection_id: "doris-main",
  measures: ["daily.amount_sum"],
  dimensions: [{ field: "daily.dt" }],
  filters: [
    { field: "daily.status", op: "eq", value: "paid" },
    { field: "daily.dt", op: "gte", value: "2026-01-01" },
    { field: "daily.dt", op: "lt", value: "2026-01-08" }
  ],
  order_by: [{ field: "daily.dt", direction: "asc" }],
  limit: 8
};

const BASE_SQL =
  "SELECT `dt`, SUM(`amount`) AS `amount_sum` FROM `internal`.`demo_db`.`daily` " +
  "WHERE `status` = 'paid' AND `dt` >= '2026-01-01' AND `dt` < '2026-01-08' AND `region` = 'East' " +
  "GROUP BY `dt` ORDER BY `dt` ASC LIMIT 8";

function basePlan(): ExpectedCompilePlan {
  return mustPlan(BASE_ARGS, dailyInternalSetup());
}

function verifyDoris(
  candidateSql: string,
  plan: ExpectedCompilePlan,
  extra: Partial<Parameters<typeof verifyAndRenderCompiledSql>[0]> = {}
) {
  return verifyAndRenderCompiledSql({
    candidateSql,
    expectedPlan: plan,
    sessionMode: DORIS_VERIFIED_SESSION_MODE,
    ...extra
  });
}

describe("REQ-0377 T2b — session mode matrix & literal round-trip (QC-16)", () => {
  it("registers the MySQL 8.4 mode matrix and only the verified Doris mode", () => {
    expect(getSupportedSessionModes("mysql")).toEqual([
      "default",
      "ANSI_QUOTES",
      "NO_BACKSLASH_ESCAPES",
      "ANSI_QUOTES,NO_BACKSLASH_ESCAPES"
    ]);
    expect(getSupportedSessionModes("doris")).toEqual(["doris_verified"]);
    for (const mode of MYSQL_SESSION_MODES) {
      expect(resolveSessionMode("mysql", mode).ok, mode).toBe(true);
      // Order-insensitive canonicalization of a registered combination.
      if (mode.includes(",")) {
        expect(resolveSessionMode("mysql", "NO_BACKSLASH_ESCAPES,ANSI_QUOTES").ok).toBe(true);
      }
    }
    expect(resolveSessionMode("doris", "doris_verified").ok).toBe(true);
    // Unregistered / cross-dialect modes fail closed.
    for (const bad of ["", "TRADITIONAL", "ANSI_QUOTES,ANSI_QUOTES", "ANSI_QUOTES,STRICT_TRANS_TABLES"]) {
      expect(resolveSessionMode("mysql", bad).ok, bad).toBe(false);
    }
    for (const bad of ["default", "ANSI_QUOTES", "NO_BACKSLASH_ESCAPES", ""]) {
      expect(resolveSessionMode("doris", bad).ok, bad).toBe(false);
    }
  });

  it("round-trips single-quoted literals with doubled apostrophes across every supported mode", () => {
    const value = "O'Reilly";
    for (const dialect of ["mysql", "doris"] as const) {
      const modes = dialect === "mysql" ? MYSQL_SESSION_MODES : [DORIS_VERIFIED_SESSION_MODE];
      for (const mode of modes) {
        const verified = verifyLiteralForSessionMode({ dialect, sessionMode: mode, value });
        expect(verified.ok, `${dialect}:${mode}`).toBe(true);
        if (!verified.ok) continue;
        expect(verified.rendered).toBe("'O''Reilly'");
        const evaluated = evaluateSqlStringLiteral("'O''Reilly'", { dialect, sessionMode: mode });
        expect(evaluated).toEqual({ ok: true, value, mode: verified.mode });
        expect(
          verifyLiteralForSessionMode({
            dialect,
            sessionMode: mode,
            value,
            sqlLiteral: "'O''Reilly'"
          }).ok
        ).toBe(true);
        expect(
          verifyLiteralForSessionMode({
            dialect,
            sessionMode: mode,
            value,
            sqlLiteral: "'West'"
          })
        ).toMatchObject({ ok: false, detail: "literal_roundtrip_mismatch" });
      }
    }
    expect(
      verifyLiteralForSessionMode({
        dialect: "mysql",
        sessionMode: "default",
        value,
        allowEmbeddedQuote: false
      })
    ).toMatchObject({ ok: false, detail: "literal_embedded_quote_disallowed" });
    expect(
      verifyLiteralForSessionMode({ dialect: "mysql", sessionMode: "default", value: "a\\b" })
    ).toMatchObject({ ok: false, detail: "literal_backslash_unsupported" });
    expect(
      evaluateSqlStringLiteral('"East"', { dialect: "mysql", sessionMode: "default" })
    ).toMatchObject({ ok: false, detail: "literal_not_single_quoted" });
    expect(
      evaluateSqlStringLiteral("'East\\''", { dialect: "mysql", sessionMode: "default" })
    ).toMatchObject({ ok: false, detail: "literal_backslash_unsupported" });
  });

  it("renders embedded-quote filter values and verifies under every allowed session mode", () => {
    const mysqlPlan = mustPlan(
      orderArgs({ filters: [{ field: "orders.status", op: "eq", value: "O'Reilly" }], limit: 10 }),
      mysqlOrdersSetup()
    );
    const mysqlSql = renderCanonicalSqlForPlan(mysqlPlan);
    expect(mysqlSql).toContain("`status` = 'O''Reilly'");
    for (const mode of MYSQL_SESSION_MODES) {
      expect(
        verifyAndRenderCompiledSql({
          candidateSql: mysqlSql,
          expectedPlan: mysqlPlan,
          sessionMode: mode
        }).ok,
        mode
      ).toBe(true);
    }
    expect(
      verifyAndRenderCompiledSql({
        candidateSql: mysqlSql,
        expectedPlan: mysqlPlan,
        sessionMode: "unregistered"
      })
    ).toMatchObject({ ok: false, detail: "unregistered_session_mode" });
    expect(
      verifyAndRenderCompiledSql({
        candidateSql: mysqlSql,
        expectedPlan: mysqlPlan,
        sessionMode: "default",
        literalPolicy: { allowEmbeddedQuote: false }
      })
    ).toMatchObject({ ok: false, detail: "literal_embedded_quote_disallowed" });

    const dorisPlan = mustPlan(
      dailyArgs({ filters: [{ field: "daily.status", op: "eq", value: "O'Reilly" }] }),
      dailyInternalSetup()
    );
    const dorisSql = renderCanonicalSqlForPlan(dorisPlan);
    expect(dorisSql).toContain("`status` = 'O''Reilly'");
    expect(verifyDoris(dorisSql, dorisPlan).ok).toBe(true);
    expect(
      verifyAndRenderCompiledSql({
        candidateSql: dorisSql,
        expectedPlan: dorisPlan,
        sessionMode: "default"
      })
    ).toMatchObject({ ok: false, detail: "unregistered_session_mode" });
  });
});

describe("REQ-0377 T2b — restricted lexer rejection matrix (QC-16)", () => {
  const plan = basePlan();

  it("rejects comments/hints, double quotes, backslashes, control chars, semicolons and invalid identifiers", () => {
    const commentCases = [
      `-- leading\n${BASE_SQL}`,
      `${BASE_SQL} -- trailing`,
      `# hash\n${BASE_SQL}`,
      `/* block */ ${BASE_SQL}`,
      `/*! hint */ ${BASE_SQL}`,
      BASE_SQL.replace("SELECT", "SELECT /*!50000 SQL_NO_CACHE */")
    ];
    for (const candidate of commentCases) {
      const result = verifyDoris(candidate, plan);
      expect(result.ok, candidate.slice(0, 40)).toBe(false);
      if (!result.ok) expect(result.detail).toMatch(/comment|control_character/);
    }
    expect(verifyDoris(BASE_SQL.replace("`dt`", '"dt"'), plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("double_quote_not_allowed")
    });
    expect(
      verifyDoris(BASE_SQL.replace("'paid'", "'pa\\id'"), plan)
    ).toMatchObject({ ok: false, detail: expect.stringContaining("backslash_not_allowed") });
    for (const control of ["\u0000", "\u0007", "\n", "\t", "\r"]) {
      expect(
        verifyDoris(BASE_SQL.replace("'paid'", `'p${control}aid'`), plan).ok,
        JSON.stringify(control)
      ).toBe(false);
    }
    expect(verifyDoris(`${BASE_SQL};`, plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("semicolon_not_allowed")
    });
    expect(verifyDoris(`${BASE_SQL} SECOND`, plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("trailing_token")
    });
    // Identifier >64 chars and empty backtick identifier.
    const longName = "a".repeat(65);
    expect(verifyDoris(BASE_SQL.replace("`dt`", `\`${longName}\``), plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("identifier_too_long")
    });
    expect(verifyDoris(BASE_SQL.replace("`dt`", "``"), plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("identifier_empty")
    });
    expect(verifyDoris(BASE_SQL.replace("`dt`", "`bad-name`"), plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("identifier_invalid")
    });
  });

  it("rejects non-integer literal forms and unbound placeholders/session variables", () => {
    expect(verifyDoris(BASE_SQL.replace("LIMIT 8", "LIMIT 8.0"), plan).ok).toBe(false);
    expect(verifyDoris(BASE_SQL.replace("LIMIT 8", "LIMIT 1e2"), plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("non_integer_number")
    });
    expect(verifyDoris(BASE_SQL.replace("LIMIT 8", "LIMIT 08"), plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("number_leading_zero")
    });
    expect(verifyDoris(BASE_SQL.replace("LIMIT 8", "LIMIT 0"), plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("limit_invalid")
    });
    expect(verifyDoris(BASE_SQL.replace("LIMIT 8", "LIMIT -1"), plan).ok).toBe(false);
    expect(verifyDoris(BASE_SQL.replace("LIMIT 8", "LIMIT 8, 1"), plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("offset_not_allowed")
    });
    for (const placeholder of ["?", "$1", "@var", "@@session", ":name"]) {
      expect(
        verifyDoris(BASE_SQL.replace("'paid'", placeholder), plan).ok,
        placeholder
      ).toBe(false);
    }
    expect(verifyDoris(BASE_SQL.replace("'paid'", "`dt`"), plan)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("literal_required")
    });
  });
});

describe("REQ-0377 T2b — dialect rendering, candidate-to-target rewrite & AST mutations", () => {
  it("renders 3-part Doris (internal/hive/hive_jd) and 2-part MySQL with exact target qualification", () => {
    const internalPlan = mustPlan(
      dailyArgs({ filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }], limit: 1 }),
      dailyInternalSetup()
    );
    const internalSql = renderCanonicalSqlForPlan(internalPlan);
    expect(internalSql).toContain("FROM `internal`.`demo_db`.`daily`");
    expect(verifyDoris(internalSql, internalPlan).ok).toBe(true);

    for (const catalog of ["hive", "hive_jd"] as const) {
      const plan = mustPlan(
        dailyArgs({
          connection_id: catalog === "hive" ? "hive-1" : "hive-jd",
          filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }],
          limit: 1
        }),
        dailyExternalSetup(catalog)
      );
      const sql = renderCanonicalSqlForPlan(plan);
      expect(sql).toContain(`FROM \`${catalog}\`.\`demo_db\`.\`daily\``);
      const verified = verifyDoris(sql, plan);
      expect(verified.ok).toBe(true);
      if (verified.ok) {
        expect(verified.dialect).toBe("doris");
        expect(verified.sql).toContain(`FROM \`${catalog}\`.\`demo_db\`.\`daily\``);
      }
    }

    const mysqlPlan = mustPlan(
      orderArgs({ filters: [{ field: "orders.status", op: "eq", value: "paid" }], limit: 100 }),
      mysqlOrdersSetup()
    );
    const mysqlSql = renderCanonicalSqlForPlan(mysqlPlan);
    expect(mysqlSql).toContain("FROM `demo_db`.`orders`");
    const mysqlVerified = verifyAndRenderCompiledSql({
      candidateSql: mysqlSql,
      expectedPlan: mysqlPlan,
      sessionMode: "default"
    });
    expect(mysqlVerified.ok).toBe(true);
    if (mysqlVerified.ok) {
      expect(mysqlVerified.dialect).toBe("mysql");
      expect(mysqlVerified.sql).toContain("FROM `demo_db`.`orders`");
    }
  });

  it("rewrites a MySQL 2-part bridge candidate to Doris 3-part only after verified AST binding", () => {
    const plan = mustPlan(
      dailyArgs({ filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }], limit: 1 }),
      dailyInternalSetup()
    );
    const mysqlCandidate =
      "SELECT SUM(`amount`) AS `amount_sum` FROM `demo_db`.`daily` " +
      "WHERE `dt` = '2026-01-01' AND `region` = 'East' LIMIT 1";
    const verified = verifyAndRenderCompiledSql({
      candidateSql: mysqlCandidate,
      expectedPlan: plan,
      sessionMode: DORIS_VERIFIED_SESSION_MODE,
      candidateDialect: "mysql",
      candidateSessionMode: "default"
    });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.dialect).toBe("doris");
      expect(verified.sql).toBe(
        "SELECT SUM(`amount`) AS `amount_sum` FROM `internal`.`demo_db`.`daily` " +
          "WHERE `dt` = '2026-01-01' AND `region` = 'East' LIMIT 1"
      );
    }
    // Wrong database in the MySQL candidate must FAIL, never be regex-replaced with the verified mapping.
    const wrongDb = mysqlCandidate.replace("`demo_db`", "`other_db`");
    expect(
      verifyAndRenderCompiledSql({
        candidateSql: wrongDb,
        expectedPlan: plan,
        sessionMode: DORIS_VERIFIED_SESSION_MODE,
        candidateDialect: "mysql",
        candidateSessionMode: "default"
      })
    ).toMatchObject({ ok: false, detail: "table_qualification_mismatch" });
    // Direct Doris parse of a 2-part candidate fails (exact 3-part required).
    expect(verifyDoris(mysqlCandidate, plan).ok).toBe(false);
  });

  it("accepts normalized parentheses and AND order, but proves every other AST mutation fails", () => {
    const plan = basePlan();
    const canonical = renderCanonicalSqlForPlan(plan);
    expect(canonical).toBe(BASE_SQL);
    expect(verifyDoris(canonical, plan).ok).toBe(true);

    // Only parentheses and AND order are normalized.
    const reordered =
      "SELECT `dt`, SUM(`amount`) AS `amount_sum` FROM `internal`.`demo_db`.`daily` " +
      "WHERE (`region` = 'East' AND (`dt` < '2026-01-08' AND `dt` >= '2026-01-01')) AND (`status` = 'paid') " +
      "GROUP BY `dt` ORDER BY `dt` ASC LIMIT 8";
    expect(verifyDoris(reordered, plan).ok).toBe(true);

    const mutations: Array<[string, string, string]> = [
      ["wrong catalog", BASE_SQL.replace("`internal`", "`hive`"), "table_qualification_mismatch"],
      ["wrong database", BASE_SQL.replace("`demo_db`", "`other_db`"), "table_qualification_mismatch"],
      ["wrong table", BASE_SQL.replace("`daily`", "`daily2`"), "table_qualification_mismatch"],
      ["case conflict", BASE_SQL.replace("`internal`", "`INTERNAL`"), "table_case_conflict"],
      ["two-part on doris", BASE_SQL.replace("`internal`.`demo_db`", "`demo_db`"), "table_qualification_invalid"],
      ["extra projection", BASE_SQL.replace("FROM", ", `status` FROM"), "projection_count_mismatch"],
      ["reordered projection", BASE_SQL.replace("SELECT `dt`, SUM(`amount`) AS `amount_sum`", "SELECT SUM(`amount`) AS `amount_sum`, `dt`"), "projection_expression_mismatch"],
      ["missing row predicate", BASE_SQL.replace(" AND `region` = 'East'", ""), "where_predicate_missing"],
      ["altered row predicate", BASE_SQL.replace("'East'", "'West'"), "where_predicate_missing"],
      ["extra predicate", BASE_SQL.replace("'East'", "'East' AND `status` = 'pending'"), "where_predicate_extra"],
      ["duplicate row predicate", BASE_SQL.replace("'East'", "'East' AND `region` = 'East'"), "where_predicate_extra"],
      ["altered filter value", BASE_SQL.replace("'paid'", "'pending'"), "where_predicate_missing"],
      ["DISTINCT", BASE_SQL.replace("SELECT `dt`", "SELECT DISTINCT `dt`"), "distinct_not_allowed"],
      ["SUM DISTINCT", BASE_SQL.replace("SUM(`amount`)", "SUM(DISTINCT `amount`)"), "distinct_not_allowed"],
      ["JOIN", BASE_SQL.replace(" WHERE", " JOIN `internal`.`demo_db`.`x` ON 1 = 1 WHERE"), "join_not_allowed"],
      ["comma join", BASE_SQL.replace(" WHERE", ", `internal`.`demo_db`.`x` WHERE"), "comma_join_not_allowed"],
      ["CTE", `WITH x AS (${BASE_SQL}) ${BASE_SQL}`, "cte_not_allowed"],
      ["subquery", BASE_SQL.replace("FROM `internal`.`demo_db`.`daily`", "FROM (SELECT `dt` FROM `internal`.`demo_db`.`daily`) AS x"), "identifier_required"],
      ["UNION", `${BASE_SQL} UNION ${BASE_SQL}`, "set_operation_not_allowed"],
      ["HAVING", BASE_SQL.replace("ORDER BY", "HAVING `dt` >= '2026-01-01' ORDER BY"), "having_not_allowed"],
      ["window", BASE_SQL.replace("SUM(`amount`)", "SUM(`amount`) OVER ()"), "expected_from"],
      ["computed expr", BASE_SQL.replace("SUM(`amount`)", "SUM(`amount`) + 1"), "expected_from"],
      ["OFFSET", `${BASE_SQL} OFFSET 1`, "offset_not_allowed"],
      ["INTO OUTFILE", `${BASE_SQL} INTO OUTFILE '/tmp/x'`, "output_file_not_allowed"],
      ["FOR UPDATE", `${BASE_SQL} FOR UPDATE`, "locking_not_allowed"],
      ["wrong order direction", BASE_SQL.replace(" ASC", " DESC"), "order_by_direction_mismatch"],
      ["wrong order key", BASE_SQL.replace("ORDER BY `dt`", "ORDER BY `amount_sum`"), "order_by_mismatch"],
      ["wrong limit", BASE_SQL.replace("LIMIT 8", "LIMIT 7"), "limit_mismatch"],
      ["missing limit", BASE_SQL.replace(" LIMIT 8", ""), "limit_required"],
      ["missing group by", BASE_SQL.replace("GROUP BY `dt` ", ""), "group_by_mismatch"],
      ["extra group by", BASE_SQL.replace("GROUP BY `dt`", "GROUP BY `dt`, `status`"), "group_by_mismatch"],
      ["changed alias", BASE_SQL.replace("AS `amount_sum`", "AS `total`"), "projection_alias_mismatch"],
      ["changed SUM column", BASE_SQL.replace("SUM(`amount`)", "SUM(`amount_v2`)"), "projection_column_mismatch"],
      ["duplicate measure projection", BASE_SQL.replace("FROM", ", SUM(`amount`) AS `amount_sum` FROM"), "projection_count_mismatch"],
      ["case-conflicting alias", BASE_SQL.replace("AS `amount_sum`", "AS `Amount_Sum`"), "projection_alias_mismatch"],
      ["missing FROM", BASE_SQL.replace(" FROM `internal`.`demo_db`.`daily`", ""), "expected_from"],
      ["extra statement", `${BASE_SQL}; SELECT 1`, "semicolon_not_allowed"]
    ];
    for (const [label, candidate, expectedDetail] of mutations) {
      const result = verifyDoris(candidate, plan);
      expect(result.ok, label).toBe(false);
      if (!result.ok) {
        expect(result.detail, `${label}: ${result.detail}`).toContain(expectedDetail);
      }
    }

    // Explicit ascending order with omitted ASC is valid SQL (ASC default) and
    // matches the real KTX compiler output.
    expect(verifyDoris(BASE_SQL.replace(" ASC", ""), plan).ok).toBe(true);

    // Unrequested default ORDER BY is rejected when the plan did not request sorting.
    const noOrderPlan = mustPlan(
      dailyArgs({
        dimensions: [{ field: "daily.dt" }],
        filters: [{ field: "daily.dt", op: "eq", value: "2026-01-01" }],
        limit: 8
      }),
      dailyInternalSetup()
    );
    const withDefaultOrder = renderCanonicalSqlForPlan(noOrderPlan).replace(
      " LIMIT 8",
      " ORDER BY `dt` ASC LIMIT 8"
    );
    expect(verifyDoris(withDefaultOrder, noOrderPlan)).toMatchObject({
      ok: false,
      detail: "unrequested_order_by"
    });
    // KTX 0.16.0 appends positional `ORDER BY 1..dimCount` for grouped queries
    // without requested ordering; that exact compiler artifact is accepted and
    // dropped from the canonical delivered SQL.
    const ktxDefaultOrder = renderCanonicalSqlForPlan(noOrderPlan).replace(
      " LIMIT 8",
      " ORDER BY 1 LIMIT 8"
    );
    const ktxDefaultVerified = verifyDoris(ktxDefaultOrder, noOrderPlan);
    expect(ktxDefaultVerified.ok, JSON.stringify(ktxDefaultVerified)).toBe(true);
    if (ktxDefaultVerified.ok) {
      expect(ktxDefaultVerified.sql).not.toContain("ORDER BY");
    }
    // Wrong positional default (out of range / explicit direction) is rejected.
    expect(verifyDoris(ktxDefaultOrder.replace("ORDER BY 1", "ORDER BY 2"), noOrderPlan)).toMatchObject({
      ok: false,
      detail: "unrequested_order_by"
    });
    expect(verifyDoris(ktxDefaultOrder.replace("ORDER BY 1", "ORDER BY 1 DESC"), noOrderPlan)).toMatchObject({
      ok: false,
      detail: "unrequested_order_by"
    });
    // Missing requested ORDER BY is rejected too.
    expect(verifyDoris(BASE_SQL.replace(" ORDER BY `dt` ASC", ""), plan)).toMatchObject({
      ok: false,
      detail: "order_by_missing"
    });

    // Oversized SQL is rejected, never truncated and returned as success.
    expect(verifyDoris(canonical, plan, { maxSqlBytes: 64 })).toMatchObject({
      ok: false,
      detail: "compiled_sql_too_large"
    });
  });

  it("rejects MySQL 3-part candidate and Doris candidate targeting MySQL", () => {
    const mysqlPlan = mustPlan(orderArgs({ limit: 100 }), mysqlOrdersSetup());
    const threePart = renderCanonicalSqlForPlan(mysqlPlan).replace(
      "FROM `demo_db`.`orders`",
      "FROM `internal`.`demo_db`.`orders`"
    );
    expect(
      verifyAndRenderCompiledSql({
        candidateSql: threePart,
        expectedPlan: mysqlPlan,
        sessionMode: "default"
      })
    ).toMatchObject({ ok: false, detail: expect.stringContaining("table_qualification_invalid") });

    const dorisPlan = basePlan();
    expect(
      verifyAndRenderCompiledSql({
        candidateSql: renderCanonicalSqlForPlan(dorisPlan),
        expectedPlan: dorisPlan,
        sessionMode: DORIS_VERIFIED_SESSION_MODE,
        candidateDialect: "doris"
      }).ok
    ).toBe(true);
    // Ensure parser itself enforces qualification counts.
    expect(parseRestrictedSql("SELECT `a` FROM `db`.`t` LIMIT 1", { dialect: "doris" }).ok).toBe(false);
    expect(parseRestrictedSql("SELECT `a` FROM `c`.`db`.`t` LIMIT 1", { dialect: "mysql" }).ok).toBe(false);
  });

  it("proves table alias binding: valid alias resolves, mismatched qualifier fails", () => {
    const plan = basePlan();
    const aliased = BASE_SQL.replace(
      "FROM `internal`.`demo_db`.`daily`",
      "FROM `internal`.`demo_db`.`daily` AS `d`"
    )
      .replace("SELECT `dt`", "SELECT `d`.`dt`")
      .replace("SUM(`amount`)", "SUM(`d`.`amount`)")
      .replace("`status`", "`d`.`status`")
      .replace("`dt` >=", "`d`.`dt` >=")
      .replace("`dt` <", "`d`.`dt` <")
      .replace("`region` =", "`d`.`region` =")
      .replace("GROUP BY `dt`", "GROUP BY `d`.`dt`")
      .replace("ORDER BY `dt`", "ORDER BY `d`.`dt`");
    expect(verifyDoris(aliased, plan).ok).toBe(true);
    const wrongQualifier = aliased.replace("`d`.`region`", "`x`.`region`");
    expect(verifyDoris(wrongQualifier, plan)).toMatchObject({
      ok: false,
      detail: "table_alias_mismatch"
    });
  });
});

// ─── Isolated bridge, daemon cache, governor & runner (QC-08) ────────────────

interface FakeChildPlan {
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  respondOnEnd?: boolean;
  emitStdoutBytesOnEnd?: number;
  neverClose?: boolean;
  closeOnSignal?: "SIGTERM" | "SIGKILL";
  closeDelayMs?: number;
}

function makeFakeIsolated(plan: FakeChildPlan = {}) {
  const calls: Array<{ command: string; args: string[]; env: Record<string, string>; stdin: string }> = [];
  const events: string[] = [];
  const spawner: HiveSpawner = (input) => {
    const call = { command: input.command, args: input.args, env: input.env, stdin: "" };
    calls.push(call);
    let stdoutListener: ((chunk: Buffer) => void) | undefined;
    let stderrListener: ((chunk: Buffer) => void) | undefined;
    let closeListener: ((code: number | null, signal: string | null) => void) | undefined;
    let closed = false;
    let ended = false;
    const emitClose = (code: number | null): void => {
      if (closed) return;
      closed = true;
      events.push("close");
      closeListener?.(code, null);
    };
    const child: HiveCompileChild = {
      write: (payload) => {
        call.stdin += payload;
      },
      end: () => {
        if (ended) return;
        ended = true;
        events.push("end");
        if (plan.neverClose || plan.respondOnEnd === false) return;
        queueMicrotask(() => {
          if (plan.emitStdoutBytesOnEnd !== undefined) {
            stdoutListener?.(Buffer.alloc(plan.emitStdoutBytesOnEnd, 0x61));
          } else if (plan.stdout !== undefined) {
            stdoutListener?.(Buffer.from(plan.stdout, "utf8"));
          } else {
            stdoutListener?.(
              Buffer.from(JSON.stringify({ sql: "SELECT 1", dialect: "mysql", columns: [], plan: {} }), "utf8")
            );
          }
          if (plan.stderr) stderrListener?.(Buffer.from(plan.stderr, "utf8"));
          if (plan.closeOnSignal === undefined) emitClose(plan.exitCode ?? 0);
        });
      },
      onStdout: (listener) => {
        stdoutListener = listener;
      },
      onStderr: (listener) => {
        stderrListener = listener;
      },
      onClose: (listener) => {
        closeListener = listener;
      },
      onError: () => {},
      kill: (signal) => {
        const sig = signal ?? "SIGTERM";
        events.push(`kill:${sig}`);
        if (plan.neverClose) return;
        if (plan.closeOnSignal === sig) {
          setTimeout(() => emitClose(null), plan.closeDelayMs ?? 5);
        }
      }
    };
    return child;
  };
  return { spawner, calls, events };
}

const DAEMON = { command: "/opt/ktx/ktx-daemon", args: [] as string[] };
const MIN_SOURCE = {
  name: "daily",
  table: "demo_db.daily",
  grain: [],
  columns: [{ name: "amount", type: "decimal(12,2)", visibility: "public" }],
  measures: [{ name: "amount_sum", aggregation: "SUM", column: "amount", expr: "SUM(amount)" }]
};

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  resetKtxDaemonCommandCache();
});

describe("REQ-0377 T2b — isolated compile bridge cancellation & cleanup", () => {
  const isolated = (overrides: Partial<Parameters<typeof compileSemanticQueryIsolated>[0]> = {}) =>
    compileSemanticQueryIsolated({
      sources: [MIN_SOURCE],
      query: {
        measures: ["daily.amount_sum"],
        filters: [{ field: "daily.region", op: "eq", value: "East" }],
        limit: 100
      },
      policy: { predefinedMeasuresOnly: true, maxLimit: 1000 },
      daemon: DAEMON,
      ...overrides
    });

  it("runs the isolated daemon with explicit limit, minimal env, argv restricted to semantic-query", async () => {
    const fake = makeFakeIsolated({
      stdout: JSON.stringify({ sql: "SELECT 1", dialect: "mysql", columns: [{ name: "x" }], plan: { ok: true } }),
      exitCode: 0
    });
    const result = await isolated({
      spawner: fake.spawner,
      env: {
        PATH: "/usr/bin",
        HOME: "/home/lucy",
        LUCY_SESSION_TOKEN: ["fixture", "session", "val"].join("-"),
        DATABASE_URL: `mysql://${["fixture_u", "fixture_p"].join(":")}@example.invalid/db`
      } as NodeJS.ProcessEnv
    });
    expect(result).toMatchObject({ ok: true, dialect: "mysql", closeConfirmed: true, plan: { ok: true } });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.args).toEqual(["semantic-query"]);
    expect(fake.calls[0]!.env.LUCY_SESSION_TOKEN).toBeUndefined();
    expect(fake.calls[0]!.env.DATABASE_URL).toBeUndefined();
    const envelope = JSON.parse(fake.calls[0]!.stdin);
    expect(envelope.dialect).toBe("mysql");
    expect(envelope.query.limit).toBe(100);
    expect(envelope.query.predefined_measures_only).toBe(true);
    expect(envelope.query.forced_filters).toBeUndefined();
    const serialized = fake.calls[0]!.stdin;
    expect(serialized).not.toContain("connectionId");
    expect(serialized).not.toContain("password");
  });

  it("abort closes stdin, SIGTERMs the process group and waits for close confirmation", async () => {
    const fake = makeFakeIsolated({ respondOnEnd: false, closeOnSignal: "SIGTERM", closeDelayMs: 10 });
    const controller = new AbortController();
    const promise = isolated({ spawner: fake.spawner, signal: controller.signal });
    await wait(0);
    controller.abort();
    const result = await promise;
    expect(result).toMatchObject({ ok: false, kind: "canceled", reason: "compile_canceled", closeConfirmed: true });
    expect(fake.events).toEqual(["end", "kill:SIGTERM", "close"]);
  });

  it("escalates to SIGKILL after the delay when SIGTERM is ignored", async () => {
    const fake = makeFakeIsolated({
      respondOnEnd: false,
      closeOnSignal: "SIGKILL",
      closeDelayMs: 5
    });
    const controller = new AbortController();
    const started = Date.now();
    const promise = isolated({ spawner: fake.spawner, signal: controller.signal, sigkillDelayMs: 20, closeWaitMs: 400 });
    await wait(0);
    controller.abort();
    const result = await promise;
    expect(result).toMatchObject({ ok: false, kind: "canceled", closeConfirmed: true });
    expect(fake.events).toEqual(["end", "kill:SIGTERM", "kill:SIGKILL", "close"]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
  });

  it("reports closeConfirmed=false when close never arrives within the grace period", async () => {
    const fake = makeFakeIsolated({ respondOnEnd: false, neverClose: true });
    const controller = new AbortController();
    const promise = isolated({
      spawner: fake.spawner,
      signal: controller.signal,
      sigkillDelayMs: 5,
      closeWaitMs: 30
    });
    await wait(0);
    controller.abort();
    const started = Date.now();
    const result = await promise;
    expect(result).toMatchObject({ ok: false, kind: "canceled", closeConfirmed: false });
    expect(fake.events).not.toContain("close");
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });

  it("terminates immediately when stdout exceeds the strict output cap (never truncates and succeeds)", async () => {
    const fake = makeFakeIsolated({
      respondOnEnd: true,
      emitStdoutBytesOnEnd: 500,
      closeOnSignal: "SIGTERM",
      closeDelayMs: 5
    });
    const result = await isolated({ spawner: fake.spawner, maxOutputBytes: 100, closeWaitMs: 200 });
    expect(result).toMatchObject({
      ok: false,
      kind: "output_too_large",
      reason: "hive_compile_output_too_large",
      closeConfirmed: true
    });
    expect(fake.events).toContain("kill:SIGTERM");
  });

  it("classifies deadline timeout and waits for close", async () => {
    const fake = makeFakeIsolated({ respondOnEnd: false, closeOnSignal: "SIGTERM", closeDelayMs: 5 });
    const result = await isolated({ spawner: fake.spawner, deadlineMs: 20, closeWaitMs: 200 });
    expect(result).toMatchObject({
      ok: false,
      kind: "timeout",
      reason: "hive_compile_timeout",
      closeConfirmed: true
    });
    expect(fake.calls).toHaveLength(1);
  });

  it("fails fast without per-request discovery when the daemon command is not cached", async () => {
    const fake = makeFakeIsolated({});
    const result = await isolated({ daemon: undefined, spawner: fake.spawner });
    expect(result).toMatchObject({
      ok: false,
      kind: "process_fault",
      reason: "hive_compile_daemon_unavailable",
      detail: "daemon_command_not_prepared",
      closeConfirmed: true
    });
    expect(fake.calls).toHaveLength(0);
    expect(getKtxDaemonCommandCacheState().discoveries).toBe(0);
  });
});

describe("REQ-0377 T2b — startup daemon command cache", () => {
  it("discovers once per build/runtime version key, invalidates on version change and restart, and caches unready failures", async () => {
    const okResolution = {
      ok: true as const,
      command: { command: "/bin/ktx-daemon", args: [] },
      source: "env" as const
    };
    const resolveImpl = vi.fn(async () => okResolution);
    const env = { LUCY_BUILD_VERSION: "build-a", KTX_RUNTIME_VERSION: "ktx-1" } as NodeJS.ProcessEnv;
    const first = await resolveAndCacheKtxDaemonCommand({ env, resolveImpl });
    const second = await resolveAndCacheKtxDaemonCommand({ env, resolveImpl });
    expect(first).toEqual(okResolution);
    expect(second).toEqual(okResolution);
    expect(resolveImpl).toHaveBeenCalledTimes(1);
    expect(getKtxDaemonCommandCacheState({ env })).toMatchObject({ ready: true, discoveries: 1 });
    expect(getCachedKtxDaemonCommand({ env })).toEqual(okResolution);

    // Build version change invalidates the cache and triggers one new discovery.
    const envB = { LUCY_BUILD_VERSION: "build-b", KTX_RUNTIME_VERSION: "ktx-1" } as NodeJS.ProcessEnv;
    await resolveAndCacheKtxDaemonCommand({ env: envB, resolveImpl });
    expect(resolveImpl).toHaveBeenCalledTimes(2);
    expect(getKtxDaemonCommandCacheState({ env: envB }).discoveries).toBe(2);
    expect(getCachedKtxDaemonCommand({ env })).toBeNull();

    // KTX runtime version change invalidates too.
    const envB2 = { LUCY_BUILD_VERSION: "build-b", KTX_RUNTIME_VERSION: "ktx-2" } as NodeJS.ProcessEnv;
    await resolveAndCacheKtxDaemonCommand({ env: envB2, resolveImpl });
    expect(resolveImpl).toHaveBeenCalledTimes(3);

    // Restart reset clears cache and metrics; unready failure is cached fast.
    const failing = vi.fn(async () => ({
      ok: false as const,
      reason: "hive_compile_daemon_unavailable" as const,
      detail: "runtime not installed"
    }));
    const r1 = await resolveAndCacheKtxDaemonCommand({ env, resolveImpl: failing, reset: true });
    const r2 = await resolveAndCacheKtxDaemonCommand({ env, resolveImpl: failing });
    expect(r1.ok || r2.ok).toBe(false);
    expect(failing).toHaveBeenCalledTimes(1);
    expect(getKtxDaemonCommandCacheState({ env })).toMatchObject({ ready: false, discoveries: 1 });
    expect(getCachedKtxDaemonCommand({ env })).toMatchObject({ ok: false, detail: "runtime not installed" });
  });
});

describe("REQ-0377 T2b — compile resource governor (QC-08)", () => {
  it("declares the conservative 2C/4Gi defaults", () => {
    expect(COMPILE_GOVERNOR_DEFAULTS).toEqual({
      maxConcurrent: 1,
      maxQueue: 2,
      maxInFlightPerPrincipal: 1,
      maxQueueWaitMs: 1_000,
      totalTimeoutMs: 10_000,
      maxInputBytes: 65_536,
      maxResponseBytes: 65_536,
      maxBridgeOutputBytes: 262_144,
      sigkillDelayMs: 1_000,
      closeConfirmTimeoutMs: 5_000
    });
  });

  it("enforces 1 active + 2 queued, rejects the 4th and a duplicate principal in-flight", async () => {
    const governor = new CompileResourceGovernor();
    const lease1 = await governor.acquire("p1");
    const p2 = governor.acquire("p2");
    const p3 = governor.acquire("p3");
    await expect(governor.acquire("p4")).rejects.toMatchObject({
      code: "compile_capacity_exceeded",
      reason: "compile_unavailable"
    });
    await expect(governor.acquire("p1")).rejects.toMatchObject({
      code: "compile_principal_in_flight"
    });
    expect(governor.snapshot()).toMatchObject({ active: 1, queued: 2, maxConcurrent: 1, maxQueue: 2 });

    lease1.release({ closeConfirmed: true });
    const lease2 = await p2;
    lease2.release({ closeConfirmed: true });
    const lease3 = await p3;
    lease3.release({ closeConfirmed: true });
    expect(governor.snapshot()).toMatchObject({
      active: 0,
      queued: 0,
      totalCompleted: 3,
      totalRejected: 2
    });
    // Recovery after release: the pool accepts a fresh request.
    const lease4 = await governor.acquire("p1");
    lease4.release({ closeConfirmed: true });
  });

  it("times out a queued waiter after maxQueueWaitMs and removes it cleanly", async () => {
    const governor = new CompileResourceGovernor({ maxQueueWaitMs: 30, totalTimeoutMs: 500 });
    const lease1 = await governor.acquire("p1");
    const queued = governor.acquire("p2");
    await expect(queued).rejects.toMatchObject({ code: "compile_queue_timeout" });
    expect(governor.snapshot()).toMatchObject({ active: 1, queued: 0, totalTimedOut: 1 });
    lease1.release({ closeConfirmed: true });
    const next = await governor.acquire("p2");
    next.release({ closeConfirmed: true });
  });

  it("applies the total 10s deadline including queue wait and aborts active leases at timeout", async () => {
    const governor = new CompileResourceGovernor({ maxQueueWaitMs: 1_000, totalTimeoutMs: 40, closeConfirmTimeoutMs: 500 });
    const lease1 = await governor.acquire("p1");
    const queued = governor.acquire("p2");
    await expect(queued).rejects.toMatchObject({ code: "compile_timeout" });
    const abortReason = await new Promise<string>((resolve) => {
      if (lease1.signal.aborted) {
        resolve(String(lease1.signal.reason));
        return;
      }
      lease1.signal.addEventListener("abort", () => resolve(String(lease1.signal.reason)), { once: true });
    });
    expect(abortReason).toBe("compile_timeout");
    lease1.release({ closeConfirmed: true });
    expect(governor.snapshot()).toMatchObject({ active: 0, queued: 0, quarantinedSlots: 0 });
  });

  it("removes an aborted queued waiter and aborts an active lease on external cancellation", async () => {
    const governor = new CompileResourceGovernor();
    const activeController = new AbortController();
    const active = await governor.acquire("p1", { signal: activeController.signal });
    const queuedController = new AbortController();
    const queued = governor.acquire("p2", { signal: queuedController.signal });
    queuedController.abort();
    await expect(queued).rejects.toMatchObject({ code: "compile_canceled" });
    expect(governor.snapshot()).toMatchObject({ active: 1, queued: 0, totalCanceled: 1 });

    activeController.abort();
    expect(active.signal.aborted).toBe(true);
    active.release({ closeConfirmed: true });
    expect(governor.snapshot()).toMatchObject({ active: 0, queued: 0, quarantinedSlots: 0 });
  });

  it("quarantines an unconfirmed-close slot, emits a structured alert and replenishes only after confirmation", async () => {
    const alerts: unknown[] = [];
    const governor = new CompileResourceGovernor({
      maxConcurrent: 1,
      maxQueue: 2,
      closeConfirmTimeoutMs: 500,
      onAlert: (alert) => alerts.push(alert)
    });
    const lease1 = await governor.acquire("p1");
    const waiting = governor.acquire("p2");
    lease1.release({ closeConfirmed: false });
    expect(governor.snapshot()).toMatchObject({
      active: 0,
      queued: 1,
      quarantinedSlots: 1,
      totalQuarantined: 1
    });
    expect(alerts).toEqual([
      expect.objectContaining({
        type: "compile_slot_quarantined",
        slotId: lease1.id,
        principalId: "p1",
        reason: "close_not_confirmed",
        closeConfirmTimeoutMs: 500
      })
    ]);
    // The waiting request is NOT started while the slot is quarantined.
    let started = false;
    void waiting.then(() => {
      started = true;
    });
    await wait(10);
    expect(started).toBe(false);

    lease1.confirmClean();
    const lease2 = await waiting;
    expect(governor.snapshot()).toMatchObject({
      active: 1,
      queued: 0,
      quarantinedSlots: 0,
      totalRecovered: 1
    });
    lease2.release({ closeConfirmed: true });
  });

  it("quarantines after the close-confirm timeout when release is never called", async () => {
    const alerts: unknown[] = [];
    const governor = new CompileResourceGovernor({
      totalTimeoutMs: 20,
      closeConfirmTimeoutMs: 30,
      onAlert: (alert) => alerts.push(alert)
    });
    const lease = await governor.acquire("p1");
    await wait(80);
    expect(lease.signal.aborted).toBe(true);
    expect(governor.snapshot()).toMatchObject({
      active: 0,
      quarantinedSlots: 1,
      totalQuarantined: 1
    });
    expect(alerts).toHaveLength(1);
    // Late clean confirmation recovers the quarantined slot once.
    lease.release({ closeConfirmed: true });
    expect(governor.snapshot()).toMatchObject({
      quarantinedSlots: 0,
      totalRecovered: 1
    });
    const next = await governor.acquire("p2");
    next.release({ closeConfirmed: true });
  });

  it("releases a slot only once even if release is called repeatedly", async () => {
    const governor = new CompileResourceGovernor();
    const lease = await governor.acquire("p1");
    lease.release({ closeConfirmed: true });
    lease.release({ closeConfirmed: true });
    lease.release({ closeConfirmed: false });
    expect(governor.snapshot()).toMatchObject({
      active: 0,
      quarantinedSlots: 0,
      totalCompleted: 1,
      totalQuarantined: 0
    });
  });
});

describe("REQ-0377 T2b — compile execution pipeline", () => {
  const baseExecuteInput = () => {
    const setup = dailyInternalSetup();
    return {
      setup,
      input: {
        governor: new CompileResourceGovernor(),
        args: BASE_ARGS,
        principalId: "c-agent",
        source: setup.source,
        routing: routingFor(setup),
        evidence: setup.evidence,
        rowPredicate: EAST_ROW,
        limitPolicy: DEFAULT_POLICY,
        semanticVersion: "pub-17",
        traceId: "qc-001",
        sessionMode: DORIS_VERIFIED_SESSION_MODE,
        candidateCompiler: createDeterministicCandidateCompiler()
      }
    };
  };

  it("returns the five-field delivery payload and injects the trusted row predicate", async () => {
    const { input, setup } = baseExecuteInput();
    const result = await executeSemanticCompile(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result).toEqual({
      ok: true,
      executed: false,
      dialect: "doris",
      sql: BASE_SQL,
      semantic_version: "pub-17",
      trace_id: "qc-001"
    });
    expect(result.sql).toContain("`region` = 'East'");
    expect(result.sql).not.toContain("secret_note");
    expect(input.governor.snapshot()).toMatchObject({
      active: 0,
      queued: 0,
      quarantinedSlots: 0,
      totalCompleted: 1
    });
    // Minimal bridge definition carries no connection id/credentials/hidden columns.
    const bridgeSource = buildMinimalBridgeSource(setup.source, mustPlan(BASE_ARGS, setup));
    const serialized = JSON.stringify(bridgeSource);
    expect(serialized).not.toContain("secret_note");
    expect(serialized).not.toContain("connectionId");
    expect(serialized).not.toContain("password");
  });

  it("injects faulted candidate SQL rejection without delivering SQL and never auto-retries", async () => {
    const provider = vi.fn<CompileCandidateProvider>(async () => ({
      ok: true,
      sql: BASE_SQL.replace(" AND `region` = 'East'", ""),
      dialect: "doris",
      closeConfirmed: true
    }));
    const { input } = baseExecuteInput();
    input.candidateCompiler = provider;
    const result = await executeSemanticCompile(input);
    expect(result).toMatchObject({
      ok: false,
      reason: "compile_unsupported",
      detail: "where_predicate_missing",
      trace_id: "qc-001"
    });
    expect("sql" in result).toBe(false);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(input.governor.snapshot()).toMatchObject({
      active: 0,
      quarantinedSlots: 0,
      totalCompleted: 1
    });
  });

  it("rejects oversized input, oversized response and unregistered session modes", async () => {
    const { input } = baseExecuteInput();
    const oversized = await executeSemanticCompile({
      ...input,
      governor: new CompileResourceGovernor({ maxInputBytes: 50 }),
      rawArgumentsJson: "x".repeat(60)
    });
    expect(oversized).toMatchObject({ ok: false, reason: "invalid_arguments", detail: "input_too_large" });

    const tinyResponse = await executeSemanticCompile({
      ...input,
      governor: new CompileResourceGovernor({ maxResponseBytes: 20 })
    });
    expect(tinyResponse).toMatchObject({
      ok: false,
      reason: "compile_unavailable",
      detail: "response_too_large"
    });

    const badMode = await executeSemanticCompile({ ...input, sessionMode: "default" });
    expect(badMode).toMatchObject({
      ok: false,
      reason: "compile_unsupported",
      detail: "unregistered_session_mode"
    });
  });

  it("disallows delivery on timeout and quarantines when the provider reports unconfirmed close", async () => {
    const alerts: unknown[] = [];
    const provider = vi.fn<CompileCandidateProvider>(
      (ctx) =>
        new Promise((resolve) => {
          const finish = () =>
            resolve({
              ok: false,
              reason: "compile_unavailable",
              detail: "compile_canceled",
              closeConfirmed: false
            });
          if (ctx.signal.aborted) finish();
          else ctx.signal.addEventListener("abort", finish, { once: true });
        })
    );
    const governor = new CompileResourceGovernor({
      totalTimeoutMs: 30,
      closeConfirmTimeoutMs: 500,
      onAlert: (alert) => alerts.push(alert)
    });
    const { input } = baseExecuteInput();
    const result = await executeSemanticCompile({
      ...input,
      governor,
      candidateCompiler: provider
    });
    expect(result).toMatchObject({
      ok: false,
      reason: "compile_unavailable",
      detail: "compile_timeout"
    });
    await wait(10);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(governor.snapshot()).toMatchObject({
      active: 0,
      quarantinedSlots: 1,
      totalQuarantined: 1
    });
    expect(alerts).toHaveLength(1);
  });

  it("revocation cancels an active compile and blocks delivery", async () => {
    let cancelRevocation: (() => void) | undefined;
    let startedResolve!: () => void;
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve;
    });
    const provider: CompileCandidateProvider = async (ctx) => {
      startedResolve();
      return await new Promise((resolve) => {
        const finish = () =>
          resolve({
            ok: false,
            reason: "compile_unavailable",
            detail: "compile_canceled",
            closeConfirmed: true
          });
        if (ctx.signal.aborted) finish();
        else ctx.signal.addEventListener("abort", finish, { once: true });
      });
    };
    const { input } = baseExecuteInput();
    const promise = executeSemanticCompile({
      ...input,
      candidateCompiler: provider,
      registerRevocationCancel: (cancel) => {
        cancelRevocation = cancel;
        return () => {};
      }
    });
    await started;
    cancelRevocation?.();
    const result = await promise;
    expect(result).toMatchObject({
      ok: false,
      reason: "compile_unavailable",
      detail: "compile_revoked"
    });
    await wait(5);
    expect(input.governor.snapshot()).toMatchObject({
      active: 0,
      queued: 0,
      quarantinedSlots: 0,
      totalCanceled: 1
    });
  });

  it("connects the cached daemon + isolated bridge candidate to the Doris 3-part target", async () => {
    const env = {
      LUCY_BUILD_VERSION: "test-build",
      KTX_RUNTIME_VERSION: "ktx-1"
    } as NodeJS.ProcessEnv;
    const resolveImpl = vi.fn(async () => ({
      ok: true as const,
      command: { command: "/bin/ktx-daemon", args: [] as string[] },
      source: "env" as const
    }));
    await resolveAndCacheKtxDaemonCommand({ env, resolveImpl });
    const fake = makeFakeIsolated({
      stdout: JSON.stringify({
        sql: "SELECT SUM(`amount`) AS `amount_sum` FROM `demo_db`.`daily` WHERE `region` = 'East' LIMIT 1",
        dialect: "mysql",
        columns: [],
        plan: {}
      }),
      exitCode: 0
    });
    const setup = dailyInternalSetup();
    const governor = new CompileResourceGovernor();
    const result = await executeSemanticCompile({
      governor,
      args: dailyArgs({ limit: 1 }),
      principalId: "c-agent",
      source: setup.source,
      routing: routingFor(setup),
      evidence: setup.evidence,
      rowPredicate: EAST_ROW,
      limitPolicy: DEFAULT_POLICY,
      semanticVersion: "pub-17",
      traceId: "qc-002",
      sessionMode: DORIS_VERIFIED_SESSION_MODE,
      env,
      spawner: fake.spawner
    });
    expect(result).toMatchObject({
      ok: true,
      executed: false,
      dialect: "doris",
      sql: "SELECT SUM(`amount`) AS `amount_sum` FROM `internal`.`demo_db`.`daily` WHERE `region` = 'East' LIMIT 1",
      semantic_version: "pub-17",
      trace_id: "qc-002"
    });
    expect(fake.calls).toHaveLength(1);
    const envelope = JSON.parse(fake.calls[0]!.stdin);
    expect(envelope.dialect).toBe("mysql");
    expect(envelope.query.limit).toBe(1);
    expect(envelope.query.filters).toEqual(["daily.region = 'East'"]);
    expect(resolveImpl).toHaveBeenCalledTimes(1);
    expect(getKtxDaemonCommandCacheState({ env }).discoveries).toBe(1);
    expect(governor.snapshot()).toMatchObject({ active: 0, totalCompleted: 1, quarantinedSlots: 0 });
  });
});

describe("REQ-0377 T2b — real KTX 0.16.0 bridge payload compatibility", () => {
  it("builds non-empty grain and string SQL filters for the KTX daemon contract", () => {
    const plan = mustPlan(
      orderArgs({
        dimensions: [{ field: "orders.region" }],
        filters: [{ field: "orders.status", op: "eq", value: "paid" }],
        limit: 100
      }),
      mysqlOrdersSetup()
    );
    const source = { ...ORDERS_SOURCE, grain: ["id"] };
    const bridgeSource = buildMinimalBridgeSource(source, plan);
    expect(bridgeSource.grain).toEqual(["id"]);
    expect(Array.isArray(bridgeSource.columns)).toBe(true);
    const query = buildBridgeQueryForPlan(plan);
    expect(query.filters).toEqual([
      "orders.status = 'paid'",
      "orders.region = 'East'"
    ]);
    expect(query.measures).toEqual(["orders.amount_sum"]);
    expect(query.dimensions).toEqual([{ field: "orders.region" }]);
    expect(query.limit).toBe(100);
    // Fallback grain stays non-empty even when the published source omits it.
    expect(buildMinimalBridgeSource({ ...ORDERS_SOURCE, grain: [] }, plan).grain).toEqual(["id"]);
    // Single-quote literal rendering doubles embedded quotes and never uses backslashes.
    const quotePlan = mustPlan(
      orderArgs({
        filters: [{ field: "orders.status", op: "eq", value: "O'Brien" }],
        limit: 10
      }),
      mysqlOrdersSetup(),
      { literalPolicy: { allowEmbeddedQuote: true } }
    );
    expect(buildBridgeQueryForPlan(quotePlan).filters).toEqual([
      "orders.status = 'O''Brien'",
      "orders.region = 'East'"
    ]);
  });
});
