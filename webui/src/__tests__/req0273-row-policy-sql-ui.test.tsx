// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { formatDnfPredicate } from "../components/admin/RowPolicyDnfPreview";
import {
  canSwitchV2ToSimpleForm,
  derivePermissionImpact,
  formatRowPolicyV2ToSqlClient,
  groupTableGrants,
  rolePermissionDraftHash,
  type RolePermissionDraft,
  type TableGrant
} from "../lib/rolePermissionDraft";

describe("REQ-0273 — Frontend SQL condition draft, DNF formatting & E10/E11 guards", () => {
  it("SC-03: formatDnfPredicate renders not_in as 「不属于」 and never 「属于」", () => {
    expect(
      formatDnfPredicate({ field: "channel_name", op: "not_in", values: ["GDT", "OCEAN"] })
    ).toBe("channel_name 不属于 GDT、OCEAN");
    expect(
      formatDnfPredicate({ field: "channel_name", op: "in", values: ["NEW"] })
    ).toBe("channel_name 属于 NEW");
    expect(
      formatDnfPredicate({ field: "account_id", op: "eq", value: "xxxxx" })
    ).toBe("account_id 等于 xxxxx");
  });

  it("SC-01 / SC-03: groupTableGrants serializes sqlCondition and preserves rowPolicyV2 groups without dropping or flattening", () => {
    const sqlGrant: TableGrant = {
      connection: "mysql_1",
      schema: "sales",
      name: "orders",
      rowPolicyTemplate: "region_cn",
      sqlCondition: "channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'"
    };
    const groupedSql = groupTableGrants([sqlGrant]);
    expect(groupedSql).toEqual([
      {
        connection: "mysql_1",
        schema: "sales",
        names: ["orders"],
        row_access: "scoped",
        row_policy: {
          template: "region_cn",
          sql_condition: "channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'"
        }
      }
    ]);

    const v2Grant: TableGrant = {
      connection: "mysql_1",
      schema: "sales",
      name: "orders",
      rowPolicyV2: {
        version: 2,
        any_of: [
          { all_of: [{ field: "channel_name", op: "not_in", values: ["GDT", "OCEAN"] }] },
          { all_of: [{ field: "account_id", op: "eq", value: "xxxxx" }] }
        ]
      }
    };
    const groupedV2 = groupTableGrants([v2Grant]);
    expect(groupedV2).toEqual([
      {
        connection: "mysql_1",
        schema: "sales",
        names: ["orders"],
        row_access: "scoped",
        row_policy: {
          version: 2,
          any_of: [
            { all_of: [{ field: "channel_name", op: "not_in", values: ["GDT", "OCEAN"] }] },
            { all_of: [{ field: "account_id", op: "eq", value: "xxxxx" }] }
          ]
        }
      }
    ]);
  });

  it("SC-03 (E10): formats v2 to readable SQL and disables lossless switch back to simple form for OR / not_in", () => {
    const v2 = {
      version: 2 as const,
      any_of: [
        { all_of: [{ field: "channel_name", op: "not_in" as const, values: ["GDT", "OCEAN"] }] },
        { all_of: [{ field: "account_id", op: "eq" as const, value: "xxxxx" }] }
      ]
    };
    expect(formatRowPolicyV2ToSqlClient(v2)).toBe(
      "channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'"
    );
    const checkMulti = canSwitchV2ToSimpleForm(v2);
    expect(checkMulti.allowed).toBe(false);

    const singlePositive = {
      version: 2 as const,
      any_of: [{ all_of: [{ field: "region", op: "eq" as const, value: "CN" }] }]
    };
    const checkSingle = canSwitchV2ToSimpleForm(singlePositive);
    expect(checkSingle.allowed).toBe(true);
    if (checkSingle.allowed) {
      expect(checkSingle.predicates).toEqual([{ field: "region", op: "eq", value: "CN" }]);
    }
  });

  it("SC-04: changing sqlCondition or rowPolicyV2 updates rolePermissionDraftHash to invalidate stale confirmation", () => {
    const base: RolePermissionDraft = {
      roleId: "r1",
      description: "",
      scope: {
        mode: "names",
        tables: [{ connection: "mysql_1", schema: "sales", name: "orders", sqlCondition: "account_id = 'a'" }]
      },
      tools: ["lucy_query"]
    };
    const changed: RolePermissionDraft = {
      ...base,
      scope: {
        mode: "names",
        tables: [{ connection: "mysql_1", schema: "sales", name: "orders", sqlCondition: "account_id = 'b'" }]
      }
    };
    expect(rolePermissionDraftHash(base)).not.toBe(rolePermissionDraftHash(changed));
  });

  it("SC-03 (E18): changing a persisted v2 group is a row-policy range change, not unchanged", () => {
    const before: RolePermissionDraft = {
      roleId: "r1",
      description: "",
      scope: {
        mode: "names",
        tables: [{
          connection: "mysql_1",
          schema: "sales",
          name: "orders",
          rowPolicyV2: {
            version: 2,
            any_of: [{ all_of: [{ field: "account_id", op: "eq", value: "a" }] }]
          }
        }]
      },
      tools: ["lucy_query"]
    };
    const after: RolePermissionDraft = {
      ...before,
      scope: {
        mode: "names",
        tables: [{
          connection: "mysql_1",
          schema: "sales",
          name: "orders",
          sqlCondition: "account_id = 'b'"
        }]
      }
    };
    const impact = derivePermissionImpact(before, after);
    expect(impact.rowPoliciesChanged).toEqual(["mysql_1/sales/orders"]);
    expect(impact.risk).toBe("mixed");
  });

  it("SC-03: sqlCondition drafts remain a configured row policy, not an empty simple form", () => {
    const grant: TableGrant = {
      connection: "mysql_1",
      schema: "sales",
      name: "orders",
      sqlCondition: "channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'"
    };
    const grouped = groupTableGrants([grant]);
    expect(grouped[0]?.row_policy).toEqual({
      sql_condition: "channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'"
    });
  });
});
