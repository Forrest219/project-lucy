/**
 * REQ-0170 W-B — focused unit gates (SC-05／SC-06／SC-21 helpers).
 * Not a UAT run; does not claim Spec 收口.
 */
import { describe, expect, it } from "vitest";
import {
  assertNoAdminPrincipalId,
  findAdminPrincipalIdPaths,
  ForbiddenAdminPrincipalError,
  FORBIDDEN_ADMIN_PRINCIPAL_CODE
} from "../admin/forbidden-admin-principal.js";
import {
  agentOnlyCarriesAllEnabledWidePackage,
  businessConnectionIds,
  resolveWidePackageBusinessConnectionIds,
  resolveWidePackageOptions,
  roleIsAllEnabledWidePackage,
  roleIsStructurallyAllEnabledWidePackage,
  roleTableSelectorsCoverAllBusinessEnabledTables,
  rolesTouchAllEnabledWidePackage,
  widePackageOptionsFromConnections
} from "../admin/all-enabled-wide-package.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import {
  enforceFirstGrantRevocationInvariant,
  isFirstControlPlaneWriteGrantTransition
} from "../admin/req0161-first-grant.js";

describe("REQ-0170 SC-05 admin_principal_id refuse", () => {
  it("reports every path and refuses without mapping to Admin", () => {
    const doc = {
      users: [
        { id: "a", tokens: [], admin_principal_id: "owner-1" }
      ],
      roles: {
        r: { allow: { tools: ["lucy_query"] }, admin_principal_id: true }
      }
    };
    expect(findAdminPrincipalIdPaths(doc)).toEqual([
      "users[0].admin_principal_id",
      "roles.r.admin_principal_id"
    ]);
    expect(() => assertNoAdminPrincipalId(doc)).toThrow(ForbiddenAdminPrincipalError);
    try {
      assertNoAdminPrincipalId(doc);
    } catch (error) {
      expect(error).toMatchObject({ code: FORBIDDEN_ADMIN_PRINCIPAL_CODE });
    }
  });

  it("parseAccessConfigText refuses mistaken field before compile", () => {
    const yaml = `
users:
  - id: demo
    tokens: []
    admin_principal_id: should-not-map
`;
    expect(() => parseAccessConfigText(yaml)).toThrow(/admin_principal_id/);
  });

  it("clean access config still parses", () => {
    const cfg = parseAccessConfigText(`
users:
  - id: demo
    tokens: []
roles:
  sales:
    allow:
      connections: [demo-mysql]
      tools: [lucy_query]
`);
    expect(cfg.users[0].id).toBe("demo");
  });
});

describe("REQ-0170 SC-06 all-enabled wide package detect", () => {
  it("treats lucy_admin and catalog_bound+* as structural wides", () => {
    expect(roleIsStructurallyAllEnabledWidePackage("lucy_admin", {
      allow: { connections: ["demo-mysql"], source_scope: "catalog_bound" }
    })).toBe(true);
    expect(roleIsStructurallyAllEnabledWidePackage("pe_copy", {
      allow: { connections: ["*"], source_scope: "catalog_bound" }
    })).toBe(true);
    expect(roleIsStructurallyAllEnabledWidePackage("narrow_cb", {
      allow: { connections: ["demo-mysql"], source_scope: "catalog_bound" }
    })).toBe(false);
  });

  it("treats catalog_bound covering all business connections as equivalent wide", () => {
    const business = businessConnectionIds(["demo-mysql", "poc", "lucy-ops"]);
    expect(business).toEqual(["demo-mysql", "poc"]);
    expect(roleIsAllEnabledWidePackage("wide_equiv", {
      allow: { connections: ["demo-mysql", "poc"], source_scope: "catalog_bound" }
    }, { businessConnectionIds: business })).toBe(true);
    expect(roleIsAllEnabledWidePackage("partial", {
      allow: { connections: ["demo-mysql"], source_scope: "catalog_bound" }
    }, { businessConnectionIds: business })).toBe(false);
  });

  it("empty businessConnectionIds must not stand in for discovery success (equivalent-wide hazard)", () => {
    // 若连接发现失败被静默落成 []，等价宽包会被误判为非宽包 → Ops 绕过 Owner。
    // Token WAL 快照路径须在发现失败时 fail-closed（snapshot null／503），不得喂空集。
    const equivAllow = {
      allow: { connections: ["demo-mysql", "poc"], source_scope: "catalog_bound" as const }
    };
    expect(roleIsAllEnabledWidePackage("wide_equiv", equivAllow, {
      businessConnectionIds: []
    })).toBe(false);
    expect(roleIsAllEnabledWidePackage("wide_equiv", equivAllow, {
      businessConnectionIds: ["demo-mysql", "poc"]
    })).toBe(true);
    // 无连接上下文时仍只认结构宽包；结构判定不依赖业务连接集。
    expect(roleIsStructurallyAllEnabledWidePackage("wide_equiv", equivAllow)).toBe(false);
    expect(roleIsStructurallyAllEnabledWidePackage("lucy_admin", equivAllow)).toBe(true);
    expect(roleIsStructurallyAllEnabledWidePackage("star_cb", {
      allow: { connections: ["*"], source_scope: "catalog_bound" }
    })).toBe(true);
  });

  it("connection discovery failure resolves ok:false (must not treat equivalent wide as non-wide)", async () => {
    const failed = await resolveWidePackageBusinessConnectionIds(async () => {
      throw new Error("connections unavailable");
    });
    expect(failed).toEqual({ ok: false });

    const ok = await resolveWidePackageBusinessConnectionIds(async () => [
      "demo-mysql",
      "poc",
      "lucy-ops"
    ]);
    expect(ok).toEqual({ ok: true, businessConnectionIds: ["demo-mysql", "poc"] });
  });

  it("structural-only vs full equivalent: Token HTTP gate must use holdsAllEnabledWide (full)", () => {
    // WAL joint kernel 仅封存结构宽包；等价宽包靠路由快照 holdsAllEnabledWide===true。
    // 二者任一为宽 → Owner；缺失字段不得当作 false（见 admin-tokens-wal-port）。
    const business = ["demo-mysql", "poc"];
    const equivOnly = {
      allow: { connections: ["demo-mysql", "poc"], source_scope: "catalog_bound" as const }
    };
    expect(roleIsStructurallyAllEnabledWidePackage("pe_equiv", equivOnly)).toBe(false);
    expect(roleIsAllEnabledWidePackage("pe_equiv", equivOnly, {
      businessConnectionIds: business
    })).toBe(true);
    expect(rolesTouchAllEnabledWidePackage(
      { pe_equiv: equivOnly },
      ["pe_equiv"],
      { businessConnectionIds: business }
    )).toBe(true);
  });

  it("agent-only-wide helper requires every bound role to be wide", () => {
    const roles = {
      lucy_admin: { allow: { connections: ["*"], source_scope: "catalog_bound" as const } },
      sales: { allow: { connections: ["demo-mysql"], tools: ["lucy_query"] } }
    };
    expect(agentOnlyCarriesAllEnabledWidePackage(roles, ["lucy_admin"], {
      businessConnectionIds: ["demo-mysql"]
    })).toBe(true);
    expect(agentOnlyCarriesAllEnabledWidePackage(roles, ["lucy_admin", "sales"], {
      businessConnectionIds: ["demo-mysql"]
    })).toBe(false);
    // REQ-0178 S3 — 混合角色（宽包 + 窄包）按 some 语义命中宽包门禁。
    expect(rolesTouchAllEnabledWidePackage(roles, ["lucy_admin", "sales"], {
      businessConnectionIds: ["demo-mysql"]
    })).toBe(true);
    expect(rolesTouchAllEnabledWidePackage(roles, ["sales"], {
      businessConnectionIds: ["demo-mysql"]
    })).toBe(false);
  });
});

describe("REQ-0177 S3 — manual tableSelectors equivalent wide package", () => {
  const options = {
    businessConnectionIds: ["demo-mysql", "poc"],
    enabledTablesByConnection: {
      "demo-mysql": ["public.orders", "public.customers"],
      poc: ["data_agent_poc.metric_a"],
      "lucy-ops": ["ops.calls"]
    }
  };

  it("treats manual selectors covering every enabled business table as wide", () => {
    const allow = {
      connections: ["demo-mysql", "poc"],
      tableSelectors: [
        { connection: "demo-mysql", schema: "public", names: ["orders", "customers"] },
        { connection: "poc", schema: "data_agent_poc", names: ["metric_a"] }
      ],
      tools: ["lucy_query"]
    };
    expect(roleTableSelectorsCoverAllBusinessEnabledTables(allow, options)).toBe(true);
    expect(roleIsAllEnabledWidePackage("manual_wide", { allow }, options)).toBe(true);
    // 无启用表上下文时不得误判为结构宽包。
    expect(roleIsStructurallyAllEnabledWidePackage("manual_wide", { allow })).toBe(false);
  });

  it("does not treat a narrow selector subset as wide", () => {
    const allow = {
      connections: ["demo-mysql", "poc"],
      tableSelectors: [
        { connection: "demo-mysql", schema: "public", names: ["orders"] },
        { connection: "poc", schema: "data_agent_poc", names: ["metric_a"] }
      ],
      tools: ["lucy_query"]
    };
    expect(roleTableSelectorsCoverAllBusinessEnabledTables(allow, options)).toBe(false);
    expect(roleIsAllEnabledWidePackage("manual_narrow", { allow }, options)).toBe(false);
  });

  it("excludes lucy-ops tables from the coverage requirement", () => {
    const allow = {
      connections: ["demo-mysql", "poc"],
      tableSelectors: [
        { connection: "demo-mysql", schema: "public", names: ["public.orders", "public.customers"] },
        { connection: "poc", schema: "data_agent_poc", prefix: "metric_" }
      ],
      tools: ["lucy_query"]
    };
    // lucy-ops 未在手选器里，但已启用表覆盖判定必须按 businessConnectionIds 口径排除它。
    expect(roleTableSelectorsCoverAllBusinessEnabledTables(allow, options)).toBe(true);
  });

  it("requires the connection to be declared and a valid matcher to exist", () => {
    const missingDeclared = {
      connections: ["demo-mysql"],
      tableSelectors: [
        { connection: "poc", schema: "data_agent_poc", names: ["metric_a"] }
      ],
      tools: ["lucy_query"]
    };
    expect(roleTableSelectorsCoverAllBusinessEnabledTables(missingDeclared, options)).toBe(false);
    // 只有 schema 没有 names/prefix 的选择器在 ACL 中不匹配任何表。
    const noMatcher = {
      connections: ["demo-mysql", "poc"],
      tableSelectors: [
        { connection: "demo-mysql", schema: "public" },
        { connection: "poc", schema: "data_agent_poc", names: ["metric_a"] }
      ],
      tools: ["lucy_query"]
    };
    expect(roleTableSelectorsCoverAllBusinessEnabledTables(noMatcher, options)).toBe(false);
  });

  it("empty enabled-table discovery never stands in for a wide package", () => {
    const allow = {
      connections: ["demo-mysql"],
      tableSelectors: [{ connection: "demo-mysql", names: ["orders"] }],
      tools: ["lucy_query"]
    };
    expect(roleTableSelectorsCoverAllBusinessEnabledTables(allow, {
      businessConnectionIds: ["demo-mysql"],
      enabledTablesByConnection: { "demo-mysql": [] }
    })).toBe(false);
    expect(roleTableSelectorsCoverAllBusinessEnabledTables(allow, {
      businessConnectionIds: [],
      enabledTablesByConnection: { "demo-mysql": ["public.orders"] }
    })).toBe(false);
    expect(roleTableSelectorsCoverAllBusinessEnabledTables(allow, {
      businessConnectionIds: ["demo-mysql"]
    })).toBe(false);
  });

  it("builds options from connections and fails closed on discovery errors", async () => {
    const built = widePackageOptionsFromConnections([
      { id: "demo-mysql", enabledTables: ["public.orders"] },
      { id: "lucy-ops", enabledTables: ["ops.calls"] }
    ]);
    expect(built.businessConnectionIds).toEqual(["demo-mysql"]);
    expect(built.enabledTablesByConnection).toEqual({ "demo-mysql": ["public.orders"] });

    const resolved = await resolveWidePackageOptions(async () => [
      { id: "demo-mysql", enabledTables: ["public.orders"] }
    ]);
    expect(resolved.ok).toBe(true);

    const failed = await resolveWidePackageOptions(async () => {
      throw new Error("ktx unavailable");
    });
    expect(failed).toEqual({ ok: false });
  });

  it("detects manual selectors covering bare enabled_tables (e.g. sqlite) when selector carries configured schema", () => {
    const sqliteOptions = widePackageOptionsFromConnections([
      { id: "sqlite-demo", enabledTables: ["orders", "people"], schemas: ["main"] },
      { id: "lucy-ops", enabledTables: ["ops_calls"], schemas: ["main"] }
    ]);
    expect(roleTableSelectorsCoverAllBusinessEnabledTables({
      connections: ["sqlite-demo"],
      tableSelectors: [{ connection: "sqlite-demo", schema: "main", names: ["orders", "people"] }]
    }, sqliteOptions)).toBe(true);
    expect(roleTableSelectorsCoverAllBusinessEnabledTables({
      connections: ["sqlite-demo"],
      tableSelectors: [{ connection: "sqlite-demo", schema: "wrong_schema", names: ["orders", "people"] }]
    }, sqliteOptions)).toBe(false);
    expect(roleTableSelectorsCoverAllBusinessEnabledTables({
      connections: ["sqlite-demo"],
      tableSelectors: [{ connection: "sqlite-demo", schema: "main", names: ["orders"] }]
    }, sqliteOptions)).toBe(false);
  });
});

describe("REQ-0170 SC-21 unified first-write + no data/ops mutual exclusion", () => {
  it("concept-only first write triggers enforce; expand does not", async () => {
    const conceptOnly = {
      roles: {
        concept_writer: {
          allow: {
            ops: [{ tools: ["lucy_ops_concept_set_canonical"], asset_kinds: ["governance"] }]
          }
        }
      }
    };
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: {},
        previousRoleIds: [],
        candidateConfig: conceptOnly,
        candidateRoleIds: ["concept_writer"]
      })
    ).toBe(true);

    const withToken = await enforceFirstGrantRevocationInvariant({
      previousConfig: {},
      candidateConfig: conceptOnly,
      agents: [{
        agentId: "explorer_1",
        previousRoleIds: [],
        candidateRoleIds: ["concept_writer"],
        tokens: [{ hash: "sha256:" + "a".repeat(64) }]
      }]
    });
    expect(withToken).toMatchObject({
      ok: false,
      code: "FIRST_GRANT_TOKENS_NOT_REVOKED"
    });

    const mixedDataOps = {
      roles: {
        mixed: {
          allow: {
            connections: ["demo-mysql"],
            tools: ["lucy_query"],
            ops: [{
              tools: ["lucy_ops_connection_tables"],
              asset_kinds: ["governance"],
              connections: ["demo-mysql"]
            }]
          }
        }
      }
    };
    // Transition period: data+ops co-presence is not a failure predicate.
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: {},
        previousRoleIds: [],
        candidateConfig: mixedDataOps,
        candidateRoleIds: ["mixed"]
      })
    ).toBe(true);
  });
});
