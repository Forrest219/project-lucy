import { describe, expect, it } from "vitest";
import {
  applyLucyQueryForcedFilters,
  buildMultiSourceForcedFiltersPayload,
  compileForcedFiltersToUpstreamFilterExprs,
  validateControlledMultiSourceJoin,
  type RowGrant
} from "./row-policy.js";
import { resolveRlsAnalyticalFlags } from "./scoped-sql-literal.js";

function makeScopedGrant(
  sourceName: string,
  field: string,
  value: string
): Extract<RowGrant, { kind: "scoped" }> {
  return {
    kind: "scoped",
    digest: `digest_${sourceName}_${field}_${value}`,
    orArms: [
      [
        {
          sourceName,
          field,
          column: field,
          op: "eq",
          value
        }
      ]
    ]
  };
}

describe("controlled multi-source JOIN (REQ-0137 Task 4: SC-09, SC-10, SC-11, SC-16)", () => {
  const flagsOn = resolveRlsAnalyticalFlags({
    LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED: "true",
    LUCY_RLS_PHASE0_C_PROVEN: "true"
  });
  const flagsSwitchOff = resolveRlsAnalyticalFlags({
    LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED: "false",
    LUCY_RLS_PHASE0_C_PROVEN: "true"
  });
  const flags0COff = resolveRlsAnalyticalFlags({
    LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED: "true",
    LUCY_RLS_PHASE0_C_PROVEN: "false"
  });

  const ledgerGrant = makeScopedGrant("fin_ledger", "dept_id", "FIN");
  const budgetGrant = makeScopedGrant("fin_budget", "cost_center", "CC01");

  it("SC-09: Mode A allows 1 protected + 1-2 unprotected on same connection when switch & Phase 0C proven", () => {
    const res = validateControlledMultiSourceJoin({
      protectedSources: [{ sourceName: "fin_ledger", connectionId: "warehouse", grant: ledgerGrant }],
      allSources: [
        { sourceName: "fin_ledger", connectionId: "warehouse", isProtected: true },
        { sourceName: "dim_org", connectionId: "warehouse", isProtected: false },
        { sourceName: "dim_calendar", connectionId: "warehouse", isProtected: false }
      ],
      flags: flagsOn
    });
    expect(res).toEqual({ ok: true, mode: "join_mode_a" });
  });

  it("SC-10: Mode B allows 2 protected sources and compiles dual canonical forced predicates", () => {
    const res = validateControlledMultiSourceJoin({
      protectedSources: [
        { sourceName: "fin_ledger", connectionId: "warehouse", grant: ledgerGrant },
        { sourceName: "fin_budget", connectionId: "warehouse", grant: budgetGrant }
      ],
      allSources: [
        { sourceName: "fin_ledger", connectionId: "warehouse", isProtected: true },
        { sourceName: "fin_budget", connectionId: "warehouse", isProtected: true }
      ],
      flags: flagsOn
    });
    expect(res).toEqual({ ok: true, mode: "join_mode_b" });

    const payload = buildMultiSourceForcedFiltersPayload([
      { sourceName: "fin_ledger", grant: ledgerGrant },
      { sourceName: "fin_budget", grant: budgetGrant }
    ]);
    expect(payload).not.toBeNull();
    const exprs = compileForcedFiltersToUpstreamFilterExprs(payload!);
    expect(exprs).toEqual([
      "(fin_ledger.dept_id = 'FIN')",
      "(fin_budget.cost_center = 'CC01')"
    ]);

    const injected = applyLucyQueryForcedFilters({ filters: [] }, payload!);
    expect(injected.filters).toEqual([
      "(fin_ledger.dept_id = 'FIN')",
      "(fin_budget.cost_center = 'CC01')"
    ]);
  });

  it("SC-11 & SC-16: rejects >2 protected, >3 total, cross-connection, self-join, and unproven Phase 0C / switch off", () => {
    // Switch off
    expect(
      validateControlledMultiSourceJoin({
        protectedSources: [
          { sourceName: "fin_ledger", connectionId: "warehouse", grant: ledgerGrant },
          { sourceName: "fin_budget", connectionId: "warehouse", grant: budgetGrant }
        ],
        allSources: [
          { sourceName: "fin_ledger", connectionId: "warehouse", isProtected: true },
          { sourceName: "fin_budget", connectionId: "warehouse", isProtected: true }
        ],
        flags: flagsSwitchOff
      }).ok
    ).toBe(false);

    // Phase 0C unproven
    expect(
      validateControlledMultiSourceJoin({
        protectedSources: [{ sourceName: "fin_ledger", connectionId: "warehouse", grant: ledgerGrant }],
        allSources: [
          { sourceName: "fin_ledger", connectionId: "warehouse", isProtected: true },
          { sourceName: "dim_org", connectionId: "warehouse", isProtected: false }
        ],
        flags: flags0COff
      }).ok
    ).toBe(false);

    // >2 protected sources
    expect(
      validateControlledMultiSourceJoin({
        protectedSources: [
          { sourceName: "s1", connectionId: "wh", grant: ledgerGrant },
          { sourceName: "s2", connectionId: "wh", grant: budgetGrant },
          { sourceName: "s3", connectionId: "wh", grant: ledgerGrant }
        ],
        allSources: [
          { sourceName: "s1", connectionId: "wh", isProtected: true },
          { sourceName: "s2", connectionId: "wh", isProtected: true },
          { sourceName: "s3", connectionId: "wh", isProtected: true }
        ],
        flags: flagsOn
      }).ok
    ).toBe(false);

    // >3 total sources
    expect(
      validateControlledMultiSourceJoin({
        protectedSources: [{ sourceName: "s1", connectionId: "wh", grant: ledgerGrant }],
        allSources: [
          { sourceName: "s1", connectionId: "wh", isProtected: true },
          { sourceName: "d1", connectionId: "wh", isProtected: false },
          { sourceName: "d2", connectionId: "wh", isProtected: false },
          { sourceName: "d3", connectionId: "wh", isProtected: false }
        ],
        flags: flagsOn
      }).ok
    ).toBe(false);

    // Cross-connection
    expect(
      validateControlledMultiSourceJoin({
        protectedSources: [{ sourceName: "s1", connectionId: "wh_a", grant: ledgerGrant }],
        allSources: [
          { sourceName: "s1", connectionId: "wh_a", isProtected: true },
          { sourceName: "d1", connectionId: "wh_b", isProtected: false }
        ],
        flags: flagsOn
      }).ok
    ).toBe(false);

    // Self-join (duplicate sourceName)
    expect(
      validateControlledMultiSourceJoin({
        protectedSources: [{ sourceName: "fin_ledger", connectionId: "wh", grant: ledgerGrant }],
        allSources: [
          { sourceName: "fin_ledger", connectionId: "wh", isProtected: true },
          { sourceName: "fin_ledger", connectionId: "wh", isProtected: false }
        ],
        flags: flagsOn
      }).ok
    ).toBe(false);
  });
});
