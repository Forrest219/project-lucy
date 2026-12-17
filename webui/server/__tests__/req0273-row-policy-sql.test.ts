import { describe, expect, it } from "vitest";
import {
  ROW_POLICY_SQL_MAX_BYTES,
  ROW_POLICY_SQL_MAX_DEPTH,
  ROW_POLICY_SQL_MAX_LIST_ITEMS,
  ROW_POLICY_SQL_MAX_TOTAL_VALUES,
  ROW_POLICY_SQL_MAX_VALUE_BYTES,
  canConvertV2ToLegacyPredicates,
  formatRowPolicyGroupsToSql,
  parseRowPolicySqlCondition,
  rowPolicyV2CanonicalDigest
} from "../proxy/row-policy-sql.js";
import {
  buildExplainForcedPredicateDiagnostics,
  compileForcedFiltersToUpstreamFilterExprs,
  compileScopedRowGrant,
  isScopeIntersectionEmpty,
  mergeRowGrants,
  parseRowPolicyShape,
  rowGrantArmsDigest,
  validatePredicateAgainstColumnType,
  type ResolvedRowPolicyPredicate,
  type SourceFieldCatalog
} from "../proxy/row-policy.js";
import { digestImpact } from "../admin/row-policy-confirmation.js";
import {
  compileFinalRowsBySource,
  isAndGroupUnsatisfiable,
  parseAgentConstraintsShape
} from "../proxy/agent-constraints.js";
import { bindFrozenDetailFilters } from "../proxy/detail-fetch-filters.js";
import { scopedGrantForSource } from "../proxy/acl.js";

describe("REQ-0273 — Bounded SQL condition parser & normalizer (SC-01 / SC-02)", () => {
  it("SC-01: parses canonical example with NOT IN and OR, and roundtrips losslessly", () => {
    const sql = "channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'";
    const parsed = parseRowPolicySqlCondition(sql);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.policy.version).toBe(2);
    expect(parsed.policy.any_of).toEqual([
      { all_of: [{ field: "channel_name", op: "not_in", values: ["GDT", "OCEAN"] }] },
      { all_of: [{ field: "account_id", op: "eq", value: "xxxxx" }] }
    ]);

    const formatted = formatRowPolicyGroupsToSql(parsed.policy.any_of);
    expect(formatted.ok).toBe(true);
    if (!formatted.ok) return;
    expect(formatted.sql).toBe("channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'");

    const reparsed = parseRowPolicySqlCondition(formatted.sql);
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    expect(reparsed.policy).toEqual(parsed.policy);
  });

  it("SC-01: preserves leading zeros, whitespace, empty string, escaped quotes, negative/decimal numbers, booleans, and AND precedence", () => {
    const sql = "src.acct = '00123' AND label = '  a''b  ' OR empty_col = '' OR score = -12.5 AND active = TRUE";
    const parsed = parseRowPolicySqlCondition(sql);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.policy.any_of).toHaveLength(3);
    // Group 0: label and src.acct sorted canonically
    expect(parsed.policy.any_of[0]!.all_of).toEqual([
      { field: "label", op: "eq", value: "  a'b  " },
      { field: "src.acct", op: "eq", value: "00123" }
    ]);
    expect(parsed.policy.any_of[1]!.all_of).toEqual([
      { field: "empty_col", op: "eq", value: "" }
    ]);
    expect(parsed.policy.any_of[2]!.all_of).toEqual([
      { field: "active", op: "eq", value: true },
      { field: "score", op: "eq", value: -12.5 }
    ]);
  });

  it("SC-01: rejects lossless SQL switch for mixed-type legacy lists or unsafe identifiers", () => {
    const mixed = formatRowPolicyGroupsToSql([
      { all_of: [{ field: "code", op: "in", values: ["1", 2] }] }
    ]);
    expect(mixed.ok).toBe(false);
    if (!mixed.ok) expect(mixed.reason).toBe("row_policy_roundtrip_unavailable");

    const chinese = formatRowPolicyGroupsToSql([
      { all_of: [{ field: "渠道", op: "eq", value: "A" }] }
    ]);
    expect(chinese.ok).toBe(false);
    if (!chinese.ok) expect(chinese.reason).toBe("row_policy_roundtrip_unavailable");
  });

  it("SC-02: rejects non-DNF A AND (B OR C) with row_policy_group_not_dnf", () => {
    const res = parseRowPolicySqlCondition("region = 'CN' AND (channel_name = 'A' OR account_id = '1')");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("row_policy_group_not_dnf");
      expect(res.position).toBeGreaterThan(0);
    }
  });

  it("SC-02: rejects comments, semicolons, NULL, functions, general NOT, empty list, Chinese ident, mixed list types", () => {
    const cases: Array<[string, string]> = [
      ["a = '1' -- comment", "row_policy_sql_syntax_error"],
      ["a = '1' /* c */", "row_policy_sql_syntax_error"],
      ["a = '1'; DROP TABLE x", "row_policy_sql_syntax_error"],
      ["a = NULL", "row_policy_type_mismatch"],
      ["a IN ('1', NULL)", "row_policy_type_mismatch"],
      ["lower(a) = 'x'", "row_policy_sql_syntax_error"],
      ["NOT (a = '1')", "row_policy_sql_syntax_error"],
      ["a IN ()", "row_policy_sql_syntax_error"],
      ["()", "row_policy_sql_syntax_error"],
      ["渠道 = 'GDT'", "row_policy_sql_syntax_error"],
      ["select = '1'", "row_policy_sql_syntax_error"],
      ["a IN ('1', 2)", "row_policy_type_mismatch"],
      ["a = 1e5", "row_policy_type_mismatch"],
      ["a = 01", "row_policy_type_mismatch"]
    ];
    for (const [sql, expectedReason] of cases) {
      const res = parseRowPolicySqlCondition(sql);
      expect(res.ok, `expected failure for: ${sql}`).toBe(false);
      if (!res.ok) expect(res.reason, `reason for: ${sql}`).toBe(expectedReason);
    }
  });

  it("SC-12: enforces exact input hard limits and rejects +1 over limit", () => {
    // Depth: 8 passes, 9 fails
    const depth8 = "(".repeat(ROW_POLICY_SQL_MAX_DEPTH) + "a = '1'" + ")".repeat(ROW_POLICY_SQL_MAX_DEPTH);
    expect(parseRowPolicySqlCondition(depth8).ok).toBe(true);
    const depth9 = "(".repeat(ROW_POLICY_SQL_MAX_DEPTH + 1) + "a = '1'" + ")".repeat(ROW_POLICY_SQL_MAX_DEPTH + 1);
    const d9 = parseRowPolicySqlCondition(depth9);
    expect(d9.ok).toBe(false);
    if (!d9.ok) expect(d9.reason).toBe("row_policy_limit_exceeded");

    // List items: 100 passes, 101 fails
    const items100 = Array.from({ length: ROW_POLICY_SQL_MAX_LIST_ITEMS }, (_, i) => `'v${i}'`).join(", ");
    expect(parseRowPolicySqlCondition(`a IN (${items100})`).ok).toBe(true);
    const items101 = Array.from({ length: ROW_POLICY_SQL_MAX_LIST_ITEMS + 1 }, (_, i) => `'v${i}'`).join(", ");
    const l101 = parseRowPolicySqlCondition(`a IN (${items101})`);
    expect(l101.ok).toBe(false);
    if (!l101.ok) expect(l101.reason).toBe("row_policy_limit_exceeded");

    // Single value bytes: 256 passes, 257 fails
    const val256 = "x".repeat(ROW_POLICY_SQL_MAX_VALUE_BYTES);
    expect(parseRowPolicySqlCondition(`a = '${val256}'`).ok).toBe(true);
    const val257 = "x".repeat(ROW_POLICY_SQL_MAX_VALUE_BYTES + 1);
    const v257 = parseRowPolicySqlCondition(`a = '${val257}'`);
    expect(v257.ok).toBe(false);
    if (!v257.ok) expect(v257.reason).toBe("row_policy_limit_exceeded");

    // Total values: 512 passes, 513 fails
    const groups512 = [
      ...Array.from({ length: 5 }, (_, g) => `c${g} IN (${Array.from({ length: 100 }, (_, i) => `'${i}'`).join(",")})`),
      `c5 IN (${Array.from({ length: 12 }, (_, i) => `'${i}'`).join(",")})`
    ].join(" OR ");
    expect(parseRowPolicySqlCondition(groups512).ok).toBe(true);
    const groups513 = `${groups512} OR c6 = 'x'`;
    const t513 = parseRowPolicySqlCondition(groups513);
    expect(t513.ok).toBe(false);
    if (!t513.ok) expect(t513.reason).toBe("row_policy_limit_exceeded");
    expect(ROW_POLICY_SQL_MAX_TOTAL_VALUES).toBe(512);

    // Input bytes > 8192 fails
    const overBytes = `a = '1'` + " ".repeat(ROW_POLICY_SQL_MAX_BYTES);
    const bOver = parseRowPolicySqlCondition(overBytes);
    expect(bOver.ok).toBe(false);
    if (!bOver.ok) expect(bOver.reason).toBe("row_policy_limit_exceeded");
  });
});

describe("REQ-0273 — Persistence, algebra, execution & redaction (SC-05 / SC-06 / SC-07 / SC-15 / SC-17)", () => {
  it("SC-17: parseRowPolicyShape fails closed on unknown version, mixed predicates+any_of, persisted sql_condition, and blocks v2/not_in for agent constraints", () => {
    expect(parseRowPolicyShape({ version: 99, any_of: [{ all_of: [{ field: "a", op: "eq", value: "1" }] }] }).ok).toBe(false);
    expect(parseRowPolicyShape({ version: 2, predicates: [{ field: "a", op: "eq", value: "1" }], any_of: [] }).ok).toBe(false);
    expect(parseRowPolicyShape({ sql_condition: "a = '1'" }).ok).toBe(false);
    expect(parseRowPolicyShape({ version: 2, any_of: [{ all_of: [] }] }).ok).toBe(false);

    // Agent constraints must still reject not_in
    const ac = parseAgentConstraintsShape({
      sources: [{ connection: "c1", names: ["t1"], predicates: [{ field: "ch", op: "not_in", values: ["GDT"] }] }]
    });
    expect(ac.ok).toBe(false);
    if (!ac.ok) expect(ac.reason).toBe("row_policy_op_forbidden");
  });

  it("SC-05: isAndGroupUnsatisfiable and isScopeIntersectionEmpty handle not_in accurately without inversion", () => {
    const notInGdt: ResolvedRowPolicyPredicate = {
      sourceName: "orders",
      field: "channel_name",
      op: "not_in",
      values: ["GDT", "OCEAN"]
    };
    const eqGdt: ResolvedRowPolicyPredicate = {
      sourceName: "orders",
      field: "channel_name",
      op: "eq",
      value: "GDT"
    };
    const eqNew: ResolvedRowPolicyPredicate = {
      sourceName: "orders",
      field: "channel_name",
      op: "eq",
      value: "NEW"
    };

    // Exclusion-only is satisfiable
    expect(isAndGroupUnsatisfiable([notInGdt])).toBe(false);
    // Excluded value intersected with positive eq → unsatisfiable
    expect(isAndGroupUnsatisfiable([notInGdt, eqGdt])).toBe(true);
    // Non-excluded value intersected with positive eq → satisfiable
    expect(isAndGroupUnsatisfiable([notInGdt, eqNew])).toBe(false);

    // Query intersection with OR exception arm
    const forced = {
      or: [
        { and: [{ field: "orders.channel_name", op: "not_in" as const, values: ["GDT", "OCEAN"] }] },
        { and: [{ field: "orders.account_id", op: "eq" as const, value: "xxxxx" }] }
      ]
    };
    // User filters GDT only → arm 2 (account_id='xxxxx') still possible → NOT empty
    expect(isScopeIntersectionEmpty({ filters: [{ field: "orders.channel_name", op: "eq", value: "GDT" }] }, forced)).toBe(false);
    // User filters GDT AND account_id='other' → both arms conflict → empty
    expect(
      isScopeIntersectionEmpty(
        {
          filters: [
            { field: "orders.channel_name", op: "eq", value: "GDT" },
            { field: "orders.account_id", op: "eq", value: "other" }
          ]
        },
        forced
      )
    ).toBe(true);
    // User filters NEW → arm 1 matches → NOT empty
    expect(isScopeIntersectionEmpty({ filters: [{ field: "orders.channel_name", op: "eq", value: "NEW" }] }, forced)).toBe(false);
  });

  it("SC-06 / SC-07: emits parenthesized NOT (field IN (...)) for KTX and frozen detail filters while keeping user filter syntax restricted", () => {
    const exprs = compileForcedFiltersToUpstreamFilterExprs({
      or: [
        { and: [{ field: "orders.channel_name", op: "not_in", values: ["GDT", "OCEAN"] }] },
        { and: [{ field: "orders.account_id", op: "eq", value: "xxxxx" }] }
      ]
    });
    expect(exprs).toEqual([
      "((NOT (orders.channel_name IN ('GDT', 'OCEAN'))) OR (orders.account_id = 'xxxxx'))"
    ]);

    // Frozen detail path: forced not_in allowed, user not_in rejected
    const boundOk = bindFrozenDetailFilters({
      source: "orders",
      columns: new Set(["dt", "channel_name", "account_id"]),
      partitionKey: "dt",
      filters: [{ field: "orders.dt", op: "eq", value: "2026-12-01" }],
      forced: {
        or: [
          { and: [{ field: "orders.channel_name", op: "not_in", values: ["GDT", "OCEAN"] }] },
          { and: [{ field: "orders.account_id", op: "eq", value: "xxxxx" }] }
        ]
      }
    });
    expect(boundOk).not.toBeNull();
    expect(boundOk!.predicate).toContain("NOT (`channel_name` IN (");
    expect(boundOk!.predicate).toContain(" OR ");

    const userNotIn = bindFrozenDetailFilters({
      source: "orders",
      columns: new Set(["dt", "channel_name"]),
      partitionKey: "dt",
      filters: [
        { field: "orders.dt", op: "eq", value: "2026-12-01" },
        { field: "orders.channel_name", op: "not_in", values: ["GDT"] }
      ]
    });
    expect(userNotIn).toBeNull();
  });

  it("SC-04 / SC-09: AND vs OR with identical leaves produces distinct digests", () => {
    const armAnd: ResolvedRowPolicyPredicate[][] = [[
      { sourceName: "orders", field: "channel_name", op: "eq", value: "A" },
      { sourceName: "orders", field: "account_id", op: "eq", value: "xxxxx" }
    ]];
    const armOr: ResolvedRowPolicyPredicate[][] = [
      [{ sourceName: "orders", field: "channel_name", op: "eq", value: "A" }],
      [{ sourceName: "orders", field: "account_id", op: "eq", value: "xxxxx" }]
    ];
    expect(rowGrantArmsDigest(armAnd)).not.toBe(rowGrantArmsDigest(armOr));

    const v2And = rowPolicyV2CanonicalDigest({
      version: 2,
      any_of: [{ all_of: [{ field: "a", op: "eq", value: "1" }, { field: "b", op: "eq", value: "2" }] }]
    });
    const v2Or = rowPolicyV2CanonicalDigest({
      version: 2,
      any_of: [{ all_of: [{ field: "a", op: "eq", value: "1" }] }, { all_of: [{ field: "b", op: "eq", value: "2" }] }]
    });
    expect(v2And).not.toBe(v2Or);
  });

  it("SC-15: buildExplainForcedPredicateDiagnostics redacts all literal values while preserving nested skeleton for legacy clients", () => {
    const grant = {
      kind: "scoped" as const,
      version: 2 as const,
      digest: "abc1234567890def",
      predicates: [
        { sourceName: "orders", field: "channel_name", op: "not_in" as const, values: ["GDT", "OCEAN"] },
        { sourceName: "orders", field: "account_id", op: "eq" as const, value: "secret_acct_999" }
      ],
      orArms: [
        [{ sourceName: "orders", field: "channel_name", op: "not_in" as const, values: ["GDT", "OCEAN"] }],
        [{ sourceName: "orders", field: "account_id", op: "eq" as const, value: "secret_acct_999" }]
      ]
    };

    const diag = buildExplainForcedPredicateDiagnostics({
      capabilities: [{ tool: "lucy_query", connectionId: "mysql_1", sourceName: "orders", rowGrant: grant }],
      requestedSources: [{ connectionId: "mysql_1", sourceName: "orders" }]
    });

    expect(diag.finalRowsNonTrue).toBe(true);
    expect(diag.forcedPredicateAst).not.toBeNull();
    expect(diag.forcedPredicateAst!.redacted).toBe(true);
    expect(diag.forcedPredicateAst!.digests).toEqual(["abc1234567890def"]);
    expect(diag.forcedPredicateAst!.sources).toEqual([
      { connectionId: "mysql_1", sourceName: "orders", digest: "abc1234567890def", armCount: 2, predicateCount: 2 }
    ]);
    // Legacy client structural compatibility: forcedFilters.or[].and[] with field & op
    expect(diag.forcedPredicateAst!.forcedFilters.or).toEqual([
      { and: [{ field: "orders.channel_name", op: "not_in", valueCount: 2, redacted: true }] },
      { and: [{ field: "orders.account_id", op: "eq", valueCount: 1, redacted: true }] }
    ]);
    // No literal value anywhere in serialized explain payload
    const serialized = JSON.stringify(diag);
    expect(serialized).not.toContain("GDT");
    expect(serialized).not.toContain("OCEAN");
    expect(serialized).not.toContain("secret_acct_999");
  });

  it("SC-11 / SC-17: canConvertV2ToLegacyPredicates allows single positive group and blocks OR or not_in", () => {
    const ok = canConvertV2ToLegacyPredicates({
      version: 2,
      any_of: [{ all_of: [{ field: "region", op: "eq", value: "CN" }] }]
    });
    expect(ok.convertible).toBe(true);

    const multi = canConvertV2ToLegacyPredicates({
      version: 2,
      any_of: [
        { all_of: [{ field: "a", op: "eq", value: "1" }] },
        { all_of: [{ field: "b", op: "eq", value: "2" }] }
      ]
    });
    expect(multi.convertible).toBe(false);

    const hasNotIn = canConvertV2ToLegacyPredicates({
      version: 2,
      any_of: [{ all_of: [{ field: "channel_name", op: "not_in", values: ["GDT"] }] }]
    });
    expect(hasNotIn.convertible).toBe(false);
  });

  it("SC-05: scopedGrantForSource preserves v2 OR arms from bySourceArms without flattening", () => {
    const arm1: ResolvedRowPolicyPredicate[] = [{ sourceName: "orders", field: "channel_name", op: "not_in", values: ["GDT"] }];
    const arm2: ResolvedRowPolicyPredicate[] = [{ sourceName: "orders", field: "account_id", op: "eq", value: "xxxxx" }];
    const bySourceArms = new Map<string, ResolvedRowPolicyPredicate[][]>([
      ["conn1\0db1\0orders", [arm1, arm2]]
    ]);
    const multiGrant = {
      kind: "scoped" as const,
      version: 2 as const,
      digest: rowGrantArmsDigest([arm1, arm2]),
      predicates: [...arm1, ...arm2],
      orArms: [arm1, arm2],
      bySourceArms
    };
    const scoped = scopedGrantForSource(multiGrant, { connectionId: "conn1", schema: "db1", sourceName: "orders" });
    expect(scoped.kind).toBe("scoped");
    if (scoped.kind === "scoped") {
      expect(scoped.orArms).toHaveLength(2);
      expect(scoped.orArms[0]).toEqual(arm1);
      expect(scoped.orArms[1]).toEqual(arm2);
    }

    // Cross-tool merge order independence (SC-14)
    const gA = { kind: "scoped" as const, digest: "aaaa", predicates: arm1, orArms: [arm1] };
    const gB = { kind: "scoped" as const, digest: "bbbb", predicates: arm2, orArms: [arm2] };
    expect(mergeRowGrants(gA, gB).kind === "scoped" && mergeRowGrants(gB, gA).kind === "scoped").toBe(true);
    const m1 = mergeRowGrants(gA, gB);
    const m2 = mergeRowGrants(gB, gA);
    if (m1.kind === "scoped" && m2.kind === "scoped") {
      expect(m1.digest).toBe(m2.digest);
    }
  });

  it("SC-13: impact digest changes when participating grants or personal limits change", () => {
    const tables = [{ connectionId: "demo-mysql", schema: "dataforai", sourceName: "uat_rp_sql_fact" }];
    const agentIds = ["uat_rp_sql_q"];
    const base = digestImpact({
      tables,
      agentIds,
      dependencies: {
        agents: [{ id: "uat_rp_sql_q", constraints: null }],
        roles: [{ id: "uat_rp_sql_example", selectors: [{ row_policy: { version: 2 } }] }],
        templates: []
      }
    });
    const personalChanged = digestImpact({
      tables,
      agentIds,
      dependencies: {
        agents: [{ id: "uat_rp_sql_q", constraints: { sources: [{ predicates: [{ field: "team", op: "eq", value: "A" }] }] } }],
        roles: [{ id: "uat_rp_sql_example", selectors: [{ row_policy: { version: 2 } }] }],
        templates: []
      }
    });
    const grantChanged = digestImpact({
      tables,
      agentIds,
      dependencies: {
        agents: [{ id: "uat_rp_sql_q", constraints: null }],
        roles: [{ id: "uat_rp_sql_example", selectors: [{ row_policy: { version: 2, any_of: [] } }] }],
        templates: []
      }
    });
    expect(personalChanged).not.toBe(base);
    expect(grantChanged).not.toBe(base);
  });

  it("SC-14: final rows union grants that arrive on different tools for the same source", () => {
    const armA = [{ field: "channel_name", sourceName: "uat_rp_sql_fact", op: "eq" as const, value: "NEW" }];
    const armB = [{ field: "account_id", sourceName: "uat_rp_sql_fact", op: "eq" as const, value: "acct" }];
    const compiled = compileFinalRowsBySource([
      {
        connectionId: "demo-mysql",
        sourceName: "uat_rp_sql_fact",
        physicalTable: "dataforai.uat_rp_sql_fact",
        rowGrant: { kind: "scoped", digest: "aaaa", predicates: armA, orArms: [armA] }
      },
      {
        connectionId: "demo-mysql",
        sourceName: "uat_rp_sql_fact",
        physicalTable: "dataforai.uat_rp_sql_fact",
        rowGrant: { kind: "scoped", digest: "bbbb", predicates: armB, orArms: [armB] }
      }
    ], undefined);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const grant = compiled.finalRowsBySource["demo-mysql\0uat_rp_sql_fact"];
    expect(grant?.kind).toBe("scoped");
    if (grant?.kind === "scoped") expect(grant.orArms).toHaveLength(2);
  });

  it("SQL-02 / SQL-16: validatePredicateAgainstColumnType rejects literal/column type mismatches with zero literal leakage", () => {
    const catalog: SourceFieldCatalog = {
      columns: new Set(["id", "channel_name", "amount", "is_active", "extra_json", "weird_col"]),
      measures: new Set(),
      columnTypes: new Map([
        ["id", "bigint"],
        ["channel_name", "varchar(64)"],
        ["amount", "decimal(12,2)"],
        ["is_active", "boolean"],
        ["extra_json", "json"],
        ["weird_col", "geo_point_custom"]
      ])
    };

    // Valid matching types pass
    expect(validatePredicateAgainstColumnType({ field: "id", op: "eq", value: 42 }, "id", catalog).ok).toBe(true);
    expect(
      validatePredicateAgainstColumnType({ field: "channel_name", op: "not_in", values: ["GDT", "OCEAN"] }, "channel_name", catalog).ok
    ).toBe(true);
    expect(validatePredicateAgainstColumnType({ field: "is_active", op: "eq", value: true }, "is_active", catalog).ok).toBe(true);

    // String literal against bigint column → row_policy_type_mismatch, zero literal leak
    const secretLit = "SECRET_ABC_9876";
    const strOnInt = validatePredicateAgainstColumnType({ field: "id", op: "eq", value: secretLit }, "id", catalog);
    expect(strOnInt.ok).toBe(false);
    if (!strOnInt.ok) {
      expect(strOnInt.reason).toBe("row_policy_type_mismatch");
      expect(JSON.stringify(strOnInt)).not.toContain(secretLit);
    }

    // Number literal against varchar column → row_policy_type_mismatch
    const numOnStr = validatePredicateAgainstColumnType({ field: "channel_name", op: "eq", value: 99999 }, "channel_name", catalog);
    expect(numOnStr.ok).toBe(false);
    if (!numOnStr.ok) {
      expect(numOnStr.reason).toBe("row_policy_type_mismatch");
      expect(JSON.stringify(numOnStr)).not.toContain("99999");
    }

    // Unsupported complex column type (json) & drifted unknown type → fail closed
    const onJson = validatePredicateAgainstColumnType({ field: "extra_json", op: "eq", value: "x" }, "extra_json", catalog);
    expect(onJson.ok).toBe(false);
    if (!onJson.ok) expect(onJson.reason).toBe("row_policy_type_mismatch");

    const onDrifted = validatePredicateAgainstColumnType({ field: "weird_col", op: "eq", value: "x" }, "weird_col", catalog);
    expect(onDrifted.ok).toBe(false);
    if (!onDrifted.ok) expect(onDrifted.reason).toBe("row_policy_type_mismatch");
  });

  it("SQL-16: isScopeIntersectionEmpty stays conservative on collation-ambiguous case/trailing-space strings", () => {
    const forced = {
      or: [{ and: [{ field: "orders.channel_name", op: "eq" as const, value: "GDT" }] }]
    };
    // Case difference: might match under CI collation → must NOT short-circuit to empty
    expect(
      isScopeIntersectionEmpty({ filters: [{ field: "orders.channel_name", op: "eq", value: "gdt" }] }, forced)
    ).toBe(false);
    // Trailing space difference: might match under PAD SPACE collation → must NOT short-circuit to empty
    expect(
      isScopeIntersectionEmpty({ filters: [{ field: "orders.channel_name", op: "eq", value: "GDT  " }] }, forced)
    ).toBe(false);
    // Provably disjoint strings still short-circuit to empty
    expect(
      isScopeIntersectionEmpty({ filters: [{ field: "orders.channel_name", op: "eq", value: "TOUTIAO" }] }, forced)
    ).toBe(true);
  });
});
