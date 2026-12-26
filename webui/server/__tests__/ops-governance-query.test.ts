/**
 * REQ-0230 T5 — 来源解析、严格单谓词、snapshot_id 边界与最终合取断言。
 */

import { describe, expect, it } from "vitest";
import {
  assertTopLevelSnapshotConjunct,
  canonicalizeAllConnectionAliases,
  clientSuppliedSnapshotIdAnywhere,
  inspectAllFourSourceAliases,
  makeGovernanceBindId,
  OPS_GOVERNANCE_MULTI_SOURCE_UNSUPPORTED,
  OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN,
  OPS_GOVERNANCE_SOURCE_CONFLICT,
  OPS_GOVERNANCE_SOURCE_UNRESOLVED,
  opsGovernanceRecoveryHint,
  parseStrictSinglePredicateStringFilter,
  recoveryToolsForProfile,
  redactGovernanceSnapshotIdFromReadSource,
  resolveOpsGovernanceQuery
} from "../ops-evidence/ops-governance-query";
import {
  bindGovernanceMaterialization,
  injectSnapshotIdFilter,
  listGovernanceReaderBindingIdsForTests,
  releaseGovernanceMaterializationBind,
  resetGovernanceSnapshotStateForTests
} from "../ops-evidence/governance-snapshot";
import { LUCY_FIXED_CODE_PREFIXES } from "../proxy/audit-privacy";
import { classifyLocalReasonCategory } from "../proxy/inquiry-feedback";

const resolve = async (connectionId: string, sourceName: string) => {
  const ops = new Set([
    "ops_agents",
    "ops_tokens",
    "ops_calls",
    "ops_call_tables",
    "ops_table_adoption",
    "ops_question_kpi_agents"
  ]);
  if (connectionId === "lucy-ops" && ops.has(sourceName)) {
    return { connectionId, sourceName };
  }
  if (connectionId === "other-db" && sourceName === "ops_agents") {
    return { connectionId, sourceName };
  }
  return null;
};

describe("REQ-0230 connection / source aliases", () => {
  it("omitted connection aliases stay omitted", () => {
    expect(canonicalizeAllConnectionAliases({ measures: ["ops_agents.agent_count"] })).toEqual({
      ok: true,
      omitted: true
    });
  });

  it("equivalent connection aliases canonicalize", () => {
    expect(
      canonicalizeAllConnectionAliases({ connectionId: "lucy-ops", connection: "lucy-ops" })
    ).toEqual({ ok: true, omitted: false, value: "lucy-ops" });
  });

  it("conflicting connection aliases are rejected", () => {
    expect(
      canonicalizeAllConnectionAliases({ connectionId: "lucy-ops", connection: "mysql" })
    ).toEqual({ ok: false, reason: "conflict" });
  });

  it("blank connection alias is invalid", () => {
    expect(canonicalizeAllConnectionAliases({ connectionId: "  " })).toEqual({
      ok: false,
      reason: "invalid"
    });
  });

  it("conflicting source aliases are rejected", () => {
    expect(inspectAllFourSourceAliases({ sourceName: "ops_agents", table: "ops_tokens" })).toEqual({
      ok: false,
      reason: "conflict"
    });
  });
});

describe("REQ-0230 strict string filters", () => {
  it("accepts binary compare, in-list, and is null", () => {
    expect(parseStrictSinglePredicateStringFilter("ops_agents.status = 'active'", null).ok).toBe(true);
    expect(parseStrictSinglePredicateStringFilter("status = 'active'", "ops_agents").ok).toBe(true);
    expect(parseStrictSinglePredicateStringFilter("ops_agents.status in ('a','b')", null).ok).toBe(true);
    expect(parseStrictSinglePredicateStringFilter("ops_agents.status is not null", null).ok).toBe(true);
    expect(parseStrictSinglePredicateStringFilter("ops_agents.name = 'O''Brien'", null).ok).toBe(true);
  });

  it("rejects OR/AND, grouping, subquery, comments, and unqualified without explicit source", () => {
    expect(parseStrictSinglePredicateStringFilter("ops_agents.status = 'active' OR 1=1", null).ok).toBe(false);
    expect(parseStrictSinglePredicateStringFilter("(ops_agents.status = 'a')", null).ok).toBe(false);
    expect(parseStrictSinglePredicateStringFilter("ops_agents.status = (SELECT 1)", null).ok).toBe(false);
    expect(parseStrictSinglePredicateStringFilter("ops_agents.status = 'a' --x", null).ok).toBe(false);
    expect(parseStrictSinglePredicateStringFilter("status = 'active'", null).ok).toBe(false);
    expect(parseStrictSinglePredicateStringFilter("ops_agents.status = 'a' AND ops_agents.region = 'b'", null).ok).toBe(false);
  });

  it("keeps structured contains / is_null field refs without scanning values", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: {
        connectionId: "lucy-ops",
        sourceName: "ops_agents",
        measures: ["ops_agents.agent_count"],
        filters: [
          { field: "ops_agents.status", op: "contains", value: "ops_tokens.token_count" },
          { field: "ops_agents.enabled", op: "is_null" }
        ]
      },
      resolve
    });
    expect(result).toMatchObject({ kind: "governance", sourceName: "ops_agents" });
  });
});

describe("REQ-0230 source resolution", () => {
  it("binds omitted sourceName from unique field refs", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: { connectionId: "lucy-ops", measures: ["ops_agents.agent_count"] },
      resolve
    });
    expect(result).toMatchObject({ kind: "governance", sourceName: "ops_agents" });
  });

  it("does not treat filter literal dots as source refs", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: {
        connectionId: "lucy-ops",
        sourceName: "ops_agents",
        measures: ["ops_agents.agent_count"],
        filters: [{ field: "ops_agents.status", op: "=", value: "ops_tokens.token_count" }]
      },
      resolve
    });
    expect(result).toMatchObject({ kind: "governance", sourceName: "ops_agents" });
  });

  it("rejects unresolved omitted source without field refs", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: { connectionId: "lucy-ops", measures: ["agent_count"] },
      resolve
    });
    expect(result).toMatchObject({ kind: "error", code: OPS_GOVERNANCE_SOURCE_UNRESOLVED });
  });

  it("rejects explicit vs field conflict", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: {
        connectionId: "lucy-ops",
        sourceName: "ops_agents",
        measures: ["ops_tokens.available_token_count"]
      },
      resolve
    });
    expect(result).toMatchObject({ kind: "error", code: OPS_GOVERNANCE_SOURCE_CONFLICT });
  });

  it("rejects multi governance sources", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: {
        connectionId: "lucy-ops",
        measures: ["ops_agents.agent_count", "ops_tokens.available_token_count"]
      },
      resolve
    });
    expect(result).toMatchObject({ kind: "error", code: OPS_GOVERNANCE_MULTI_SOURCE_UNSUPPORTED });
  });

  it("keeps explicit-source unqualified measures on the governance path", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: { connectionId: "lucy-ops", sourceName: "ops_agents", measures: ["agent_count"] },
      resolve
    });
    expect(result).toMatchObject({ kind: "governance", sourceName: "ops_agents" });
  });

  it("does not treat segments as source refs", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: {
        connectionId: "lucy-ops",
        measures: ["ops_agents.agent_count"],
        segments: ["ops_tokens.available_only"]
      },
      resolve
    });
    expect(result).toMatchObject({ kind: "governance", sourceName: "ops_agents" });
  });

  it("returns legacy sources to the existing path", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: { connectionId: "lucy-ops", measures: ["ops_calls.call_count"] },
      resolve
    });
    expect(result).toMatchObject({ kind: "legacy", sourceName: "ops_calls" });
  });

  it("rejects cross-connection same-named source", async () => {
    const result = await resolveOpsGovernanceQuery({
      args: {
        connectionId: "lucy-ops",
        measures: ["other-db.ops_agents.agent_count"]
      },
      resolve
    });
    expect(result).toMatchObject({ kind: "error", code: OPS_GOVERNANCE_MULTI_SOURCE_UNSUPPORTED });
  });
});

describe("REQ-0230 snapshot_id and conjunct", () => {
  it("detects client snapshot_id in every formal carrier", () => {
    expect(clientSuppliedSnapshotIdAnywhere({ measures: ["ops_agents.snapshot_id"] })).toBe(true);
    expect(clientSuppliedSnapshotIdAnywhere({ dimensions: [{ field: "snapshot_id" }] })).toBe(true);
    expect(clientSuppliedSnapshotIdAnywhere({ filters: ["ops_agents.snapshot_id = 'x'"] })).toBe(true);
    expect(clientSuppliedSnapshotIdAnywhere({ order_by: [{ field: "ops_agents.snapshot_id" }] })).toBe(true);
    expect(clientSuppliedSnapshotIdAnywhere({ measures: ["ops_agents.agent_count"] })).toBe(false);
  });

  it("asserts top-level snapshot conjunct after SQL normalization", () => {
    expect(
      assertTopLevelSnapshotConjunct(
        { filters: ["ops_agents.status = 'active'", "ops_agents.snapshot_id = 'mid-1'"] },
        "ops_agents",
        "mid-1"
      )
    ).toBe(true);
    expect(
      assertTopLevelSnapshotConjunct(
        { filters: ["(ops_agents.snapshot_id = 'mid-1' OR 1=1)"] },
        "ops_agents",
        "mid-1"
      )
    ).toBe(false);
  });

  it("redacts snapshot_id from read-source grain and field lists", () => {
    const redacted = redactGovernanceSnapshotIdFromReadSource({
      grain: ["snapshot_id", "agent_id"],
      dimensions: [{ name: "snapshot_id" }, { name: "agent_id" }],
      measures: [{ name: "agent_count" }]
    }) as { grain: string[]; dimensions: Array<{ name: string }> };
    expect(redacted.grain).toEqual(["agent_id"]);
    expect(redacted.dimensions.map((item) => item.name)).toEqual(["agent_id"]);
  });

  it("derives recovery tool names from session profile", () => {
    expect(recoveryToolsForProfile("canonical")).toEqual({
      query: "data_query_run",
      schema: "data_schema_get"
    });
    expect(recoveryToolsForProfile("legacy")).toEqual({
      query: "lucy_query",
      schema: "lucy_read_source"
    });
    expect(opsGovernanceRecoveryHint(OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN, "canonical")).toContain(
      "data_query_run"
    );
    expect(opsGovernanceRecoveryHint(OPS_GOVERNANCE_SOURCE_UNRESOLVED, "legacy")).toContain("lucy_read_source");
  });

  it("bind ids are unique per request even with the same trace prefix", () => {
    const a = makeGovernanceBindId("trace-1");
    const b = makeGovernanceBindId("trace-1");
    expect(a).not.toBe(b);
    expect(a.startsWith("trace-1:")).toBe(true);
  });

  it("releases unique binds independently for the same requestId prefix", () => {
    resetGovernanceSnapshotStateForTests();
    const bindA = makeGovernanceBindId("same-request");
    const bindB = makeGovernanceBindId("same-request");
    bindGovernanceMaterialization(bindA, "mid-a");
    bindGovernanceMaterialization(bindB, "mid-b");
    expect(listGovernanceReaderBindingIdsForTests().sort()).toEqual([bindA, bindB].sort());
    releaseGovernanceMaterializationBind(bindA);
    expect(listGovernanceReaderBindingIdsForTests()).toEqual([bindB]);
    releaseGovernanceMaterializationBind(bindA);
    expect(listGovernanceReaderBindingIdsForTests()).toEqual([bindB]);
    releaseGovernanceMaterializationBind(bindB);
    expect(listGovernanceReaderBindingIdsForTests()).toEqual([]);
  });

  it("keeps the injected snapshot conjunct after structured inject", () => {
    const injected = injectSnapshotIdFilter(
      { filters: [{ field: "ops_agents.status", op: "eq", value: "active" }] },
      "mid-9",
      "ops_agents"
    );
    expect(assertTopLevelSnapshotConjunct(injected, "ops_agents", "mid-9")).toBe(true);
  });

  it("registers the four new reason codes for audit and input classification", () => {
    for (const code of [
      OPS_GOVERNANCE_SOURCE_UNRESOLVED,
      OPS_GOVERNANCE_SOURCE_CONFLICT,
      OPS_GOVERNANCE_MULTI_SOURCE_UNSUPPORTED,
      OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN
    ]) {
      expect(LUCY_FIXED_CODE_PREFIXES.has(code)).toBe(true);
      expect(classifyLocalReasonCategory(code)).toBe("input");
    }
    expect(classifyLocalReasonCategory("OPS_EVIDENCE_GOVERNANCE_UNREADY")).toBe("governance");
  });
});
