import { describe, expect, it } from "vitest";
import {
  ABSOLUTE_DENY_TOOL_NAMES,
  BUSINESS_QA_PRESET,
  CONTEXT_TOOL_NAMES,
  READONLY_QA_PRESET,
  buildEffectiveDigest,
  buildTableAllow,
  deriveConnections,
  derivePermissionImpact,
  expansionNotice,
  groupTableGrants,
  matchingPresetName,
  isDescriptionOnlyDraftChange,
  normalizeRolePermissionDraft,
  partitionGrantableTools,
  roleAuthorizationFingerprint,
  rolePermissionDraftHash,
  stampPreset,
  type RolePermissionDraft,
  type TableGrant,
} from "../lib/rolePermissionDraft";

describe("Role permission draft helpers", () => {
  it("keeps the six AbsoluteDeny tools and partitions them", () => {
    expect(ABSOLUTE_DENY_TOOL_NAMES).toHaveLength(6);
    expect(partitionGrantableTools(["sl_query", "lucy_query", "memory_ingest"])).toEqual({
      grantable: ["lucy_query"],
      rejected: ["sl_query", "memory_ingest"],
    });
  });

  it("stamps presets as replacement and detects exact matches", () => {
    expect(stampPreset(["sl_validate"], READONLY_QA_PRESET)).toEqual([...READONLY_QA_PRESET]);
    expect(BUSINESS_QA_PRESET).toEqual([...READONLY_QA_PRESET, ...CONTEXT_TOOL_NAMES]);
    expect(BUSINESS_QA_PRESET).not.toContain("sl_validate");
    expect(BUSINESS_QA_PRESET).not.toContain("lucy_ops_connection_tables");
    expect(matchingPresetName([...BUSINESS_QA_PRESET])).toBe("业务问答");
    expect(matchingPresetName([...READONLY_QA_PRESET])).toBe("只读问答");
    expect(matchingPresetName([...READONLY_QA_PRESET, "wiki_search"])).toBeNull();
    expect(matchingPresetName(["lucy_query"])).toBeNull();
  });

  it("derives connections and groups same-policy tables", () => {
    const tables: TableGrant[] = [
      { connection: "c", schema: "s", name: "a" },
      { connection: "c", schema: "s", name: "b" },
      { connection: "d", schema: "x", name: "z", predicates: [{ field: "region", op: "eq", value: "East" }] },
    ];
    expect(deriveConnections(tables, "names")).toEqual(["c", "d"]);
    const grouped = groupTableGrants(tables);
    expect(grouped).toHaveLength(2);
    expect(grouped.find((selector) => selector.connection === "c")?.names).toEqual(["a", "b"]);
    expect(grouped.find((selector) => selector.connection === "d")?.row_access).toBe("scoped");
  });

  it("serializes names and catalog_bound without any prefix surface", () => {
    const names = buildTableAllow({ mode: "names", tables: [{ connection: "c", schema: "s", name: "a" }] });
    expect(names.connections).toEqual(["c"]);
    expect(names.tableSelectors?.[0]).toMatchObject({ connection: "c", schema: "s", names: ["a"], row_access: "all" });
    expect(JSON.stringify(names)).not.toContain("prefix");

    const catalog = buildTableAllow({ mode: "catalog_bound", tables: [], manualConnections: ["c"] });
    expect(catalog).toEqual({ connections: ["c"], source_scope: "catalog_bound" });
    expect(expansionNotice("names")).toBeNull();
    expect(expansionNotice("catalog_bound")).toContain("扩权审计");
  });

  it("normalizes order, in values and creates a stable semantic hash", () => {
    const first: RolePermissionDraft = {
      roleId: " role ",
      description: " desc ",
      scope: {
        mode: "names",
        tables: [{ connection: "c", schema: "s", name: "a", predicates: [{ field: " region ", op: "in", value: ["West", "East", "East"] }] }],
      },
      tools: ["wiki_read", "lucy_query", "lucy_query"],
    };
    const second: RolePermissionDraft = {
      roleId: "role",
      description: "desc",
      scope: {
        mode: "names",
        tables: [{ connection: "c", schema: "s", name: "a", predicates: [{ field: "region", op: "in", value: ["East", "West"] }] }],
      },
      tools: ["lucy_query", "wiki_read"],
    };
    expect(normalizeRolePermissionDraft(first)).toEqual(normalizeRolePermissionDraft(second));
    expect(rolePermissionDraftHash(first)).toBe(rolePermissionDraftHash(second));
  });

  it("derives expansion, contraction, row policy and catalog-bound impacts", () => {
    const baseline: RolePermissionDraft = {
      roleId: "role",
      description: "",
      scope: { mode: "names", tables: [{ connection: "c", schema: "s", name: "a" }] },
      tools: ["lucy_query", "sl_query"],
    };
    const next: RolePermissionDraft = {
      roleId: "role",
      description: "",
      scope: { mode: "names", tables: [{ connection: "c", schema: "s", name: "a", predicates: [{ field: "region", op: "eq", value: "East" }] }, { connection: "c", schema: "s", name: "b" }] },
      tools: ["lucy_query", "wiki_read"],
    };
    expect(derivePermissionImpact(baseline, next, ["sl_query"], [{ id: "agent-1", name: "Agent 1", enabled: true, tokenCount: 1 }])).toEqual(expect.objectContaining({
      tablesAdded: ["c/s/b"],
      toolsAdded: ["wiki_read"],
      toolsRemoved: ["sl_query"],
      rowPoliciesChanged: ["c/s/a"],
      rejectedToolsRemoved: ["sl_query"],
      risk: "mixed",
      affectedAgents: [{ id: "agent-1", name: "Agent 1", enabled: true, tokenCount: 1 }],
    }));
    expect(derivePermissionImpact(next, { ...next, scope: { mode: "catalog_bound", connections: ["c"] } }).catalogBoundChange).toBe("enabled");
    const restricted = { ...baseline, scope: { mode: "names" as const, tables: [{ connection: "c", schema: "s", name: "a", predicates: [{ field: "region", op: "eq" as const, value: "East" }] }] } };
    expect(derivePermissionImpact(baseline, restricted).risk).toBe("contracted");
    expect(derivePermissionImpact(restricted, baseline).risk).toBe("expanded");
  });

  it("builds the effective digest with protected-table warnings", () => {
    const digest = buildEffectiveDigest({
      connections: ["c"],
      tableCount: 2,
      publishedMeasureCount: null,
      toolCount: 1,
      mode: "names",
      rowPolicies: [{ table: "orders", field: "region", value: "East" }],
    });
    expect(digest).toContain("包含 2 张表");
    expect(digest).toContain("orders 已配置行级策略");
    expect(digest).toContain("不能授予直接执行 SQL");
  });

  // REQ-0172 SC-01 / CR-01 — 上游单写序列化：组级谓词只存一份（长度 = P），
  // 不按 names[] 表数复制 N × P，也不注入伪 sourceName；单表覆写独立成组。
  describe("REQ-0172 SC-01 — groupTableGrants / buildTableAllow 组级单写序列化", () => {
    const wideTables = (count: number, predicates: TableGrant["predicates"]): TableGrant[] =>
      Array.from({ length: count }, (_, index) => ({
        connection: "mysql-aliyun",
        schema: "dataforai",
        name: `orders_${String(index).padStart(3, "0")}`,
        predicates,
      }));

    it("groupTableGrants: 200 表共享 1 条谓词只输出 1 条组级谓词，无 sourceName", () => {
      const grouped = groupTableGrants(wideTables(200, [{ field: "c0", op: "eq", value: "1" }]));
      expect(grouped).toHaveLength(1);
      expect(grouped[0]?.names).toHaveLength(200);
      expect(grouped[0]?.row_access).toBe("scoped");
      // 断言的是 RoleDetail 出口去重之前的原始输出（SC-01 计数口径）。
      expect(grouped[0]?.row_policy?.predicates).toEqual([{ field: "c0", op: "eq", value: "1" }]);
      expect(JSON.stringify(grouped)).not.toContain("sourceName");
    });

    it("buildTableAllow: 200 表共享 5 条谓词只输出 5 条，顺序按首次出现保留", () => {
      const predicates: TableGrant["predicates"] = [
        { field: "c0", op: "eq", value: "1" },
        { field: "c1", op: "in", value: ["a", "b"] },
        { field: "c2", op: "eq", value: "East Region" },
        { field: "c3", op: "in", value: ["10", "20", "30"] },
        { field: "c4", op: "eq", value: "ACTIVE" },
      ];
      const built = buildTableAllow({ mode: "names", tables: wideTables(200, predicates) });
      expect(built.tableSelectors).toHaveLength(1);
      const selector = built.tableSelectors?.[0];
      expect(selector?.names).toHaveLength(200);
      expect(selector?.row_access).toBe("scoped");
      expect(selector?.row_policy?.predicates).toHaveLength(5);
      expect(selector?.row_policy?.predicates).toEqual([
        { field: "c0", op: "eq", value: "1" },
        { field: "c1", op: "in", values: ["a", "b"] },
        { field: "c2", op: "eq", value: "East Region" },
        { field: "c3", op: "in", values: ["10", "20", "30"] },
        { field: "c4", op: "eq", value: "ACTIVE" },
      ]);
    });

    it("单表覆写与全行表各自独立成组，共享组保持组级谓词", () => {
      const tables: TableGrant[] = [
        ...wideTables(199, [{ field: "c0", op: "eq", value: "1" }]),
        { connection: "mysql-aliyun", schema: "dataforai", name: "orders_override", predicates: [{ field: "c9", op: "in", value: ["x", "y"] }] },
        { connection: "mysql-aliyun", schema: "dataforai", name: "orders_open" },
      ];
      const grouped = groupTableGrants(tables);
      expect(grouped).toHaveLength(3);
      const sharedGroup = grouped.find((selector) => selector.names.length === 199);
      expect(sharedGroup?.row_policy?.predicates).toEqual([{ field: "c0", op: "eq", value: "1" }]);
      const override = grouped.find((selector) => selector.names.includes("orders_override"));
      expect(override?.names).toEqual(["orders_override"]);
      expect(override?.row_policy?.predicates).toEqual([{ field: "c9", op: "in", values: ["x", "y"] }]);
      const open = grouped.find((selector) => selector.names.includes("orders_open"));
      expect(open?.names).toEqual(["orders_open"]);
      expect(open?.row_access).toBeUndefined();
      expect(open?.row_policy).toBeUndefined();
    });

    it("精确类型/value 等价：eq 与单值 in、值顺序不同、大小写不同的表互不合并", () => {
      const grouped = groupTableGrants([
        { connection: "c", schema: "s", name: "eq_table", predicates: [{ field: "c0", op: "eq", value: "1" }] },
        { connection: "c", schema: "s", name: "in_single", predicates: [{ field: "c0", op: "in", value: ["1"] }] },
        { connection: "c", schema: "s", name: "in_ab", predicates: [{ field: "c0", op: "in", value: ["a", "b"] }] },
        { connection: "c", schema: "s", name: "in_ba", predicates: [{ field: "c0", op: "in", value: ["b", "a"] }] },
        { connection: "c", schema: "s", name: "case_diff", predicates: [{ field: "C0", op: "eq", value: "1" }] },
        { connection: "c", schema: "s", name: "eq_table_2", predicates: [{ field: "c0", op: "eq", value: "1" }] },
      ]);
      expect(grouped).toHaveLength(5);
      const merged = grouped.find((selector) => selector.names.length === 2);
      expect(merged?.names).toEqual(["eq_table", "eq_table_2"]);
      expect(merged?.row_policy?.predicates).toEqual([{ field: "c0", op: "eq", value: "1" }]);
    });

    it("模板引用参与分组且原样保留；宽组模板 + 内联谓词仍为组级单份", () => {
      const built = buildTableAllow({
        mode: "names",
        tables: wideTables(200, [{ field: "c0", op: "eq", value: "1" }]).map((table) => ({ ...table, rowPolicyTemplate: "region_lock" })),
      });
      const selector = built.tableSelectors?.[0];
      expect(selector?.names).toHaveLength(200);
      expect(selector?.row_policy?.template).toBe("region_lock");
      expect(selector?.row_policy?.predicates).toEqual([{ field: "c0", op: "eq", value: "1" }]);

      const mixed = groupTableGrants([
        { connection: "c", schema: "s", name: "tpl_a", rowPolicyTemplate: "region_lock" },
        { connection: "c", schema: "s", name: "tpl_b", rowPolicyTemplate: "region_lock" },
        { connection: "c", schema: "s", name: "tpl_other", rowPolicyTemplate: "by_status" },
      ]);
      expect(mixed).toHaveLength(2);
      expect(mixed[0]?.names).toEqual(["tpl_a", "tpl_b"]);
      expect(mixed[0]?.row_policy).toEqual({ template: "region_lock" });
      expect(mixed[1]?.row_policy).toEqual({ template: "by_status" });
    });

    // REQ-0172 CR-02 — 标量保全：组级单写不得 String 强转；
    // hash/影响比较不得把类型差异当作没改。回显侧（服务端 → 草稿）的对应回归
    // 在 role-detail-serialize-draft.test.ts 走真实 initializeDraft，本文件不再平行模拟。
    it("混合标量经分组与 buildTableAllow 原样透传：number/boolean/空白字符串/有序 in 零损耗", () => {
      const predicates: TableGrant["predicates"] = [
        { field: "amount", op: "eq", value: 100.5 },
        { field: "flag", op: "eq", value: false },
        { field: "status", op: "eq", value: "  PAID  " },
        { field: "level", op: "in", value: [3, 1, 2] },
        { field: "region", op: "in", value: ["East", 1, true, " West "] },
      ];
      const built = buildTableAllow({ mode: "names", tables: wideTables(200, predicates) });
      expect(built.tableSelectors).toHaveLength(1);
      expect(built.tableSelectors?.[0]?.names).toHaveLength(200);
      expect(built.tableSelectors?.[0]?.row_policy?.predicates).toEqual([
        { field: "amount", op: "eq", value: 100.5 },
        { field: "flag", op: "eq", value: false },
        { field: "status", op: "eq", value: "  PAID  " },
        { field: "level", op: "in", values: [3, 1, 2] },
        { field: "region", op: "in", values: ["East", 1, true, " West "] },
      ]);
    });

    it("hash 与影响比较保留标量类型且不误丢 0/false：类型差异计为变更", () => {
      const draftWith = (predicates: TableGrant["predicates"]): RolePermissionDraft => ({
        roleId: "r",
        description: "",
        scope: { mode: "names", tables: [{ connection: "c", schema: "s", name: "t", predicates }] },
        tools: ["lucy_query"],
      });
      const numeric = draftWith([{ field: "n", op: "eq", value: 1 }]);
      const stringified = draftWith([{ field: "n", op: "eq", value: "1" }]);
      expect(rolePermissionDraftHash(numeric)).not.toBe(rolePermissionDraftHash(stringified));
      expect(derivePermissionImpact(numeric, stringified).rowPoliciesChanged).toEqual(["c/s/t"]);
      expect(derivePermissionImpact(numeric, numeric).rowPoliciesChanged).toEqual([]);

      const boolean = draftWith([{ field: "n", op: "eq", value: false }]);
      const booleanAsString = draftWith([{ field: "n", op: "eq", value: "false" }]);
      expect(rolePermissionDraftHash(boolean)).not.toBe(rolePermissionDraftHash(booleanAsString));

      // in 成员类型区分，且 0/false 成员不被空值过滤吞掉
      const mixedIn = draftWith([{ field: "n", op: "in", value: [1, "1", false] }]);
      const mixedInStrings = draftWith([{ field: "n", op: "in", value: ["1", "false"] }]);
      expect(rolePermissionDraftHash(mixedIn)).not.toBe(rolePermissionDraftHash(mixedInStrings));
      expect(derivePermissionImpact(mixedIn, mixedInStrings).rowPoliciesChanged).toEqual(["c/s/t"]);
      const zeroFalse = draftWith([{ field: "n", op: "in", value: [0, false] }]);
      const emptyIn = draftWith([{ field: "n", op: "in", value: [] }]);
      expect(rolePermissionDraftHash(zeroFalse)).not.toBe(rolePermissionDraftHash(emptyIn));
    });
  });
});

describe("REQ-0389 仅改备注判定", () => {
  const baseDraft = (): RolePermissionDraft => ({
    roleId: "analyst",
    description: "Analyst role",
    scope: {
      mode: "names",
      tables: [
        {
          connection: "mysql-aliyun",
          schema: "dataforai",
          name: "superstore_orders",
          predicates: [{ field: "region", op: "eq", value: "East" }],
        },
      ],
    },
    tools: ["sl_validate", "wiki_search"],
  });

  it("仅 description 变化视为仅改备注", () => {
    expect(isDescriptionOnlyDraftChange(baseDraft(), { ...baseDraft(), description: "新备注" })).toBe(true);
  });

  it("工具、行策略、连接、目录绑定与授权补充字段任一变化都不再是仅改备注", () => {
    const baseline = baseDraft();
    expect(
      isDescriptionOnlyDraftChange(baseline, { ...baseDraft(), description: "x", tools: ["sl_validate"] })
    ).toBe(false);
    expect(
      isDescriptionOnlyDraftChange(baseline, {
        ...baseDraft(),
        description: "x",
        scope: {
          mode: "names",
          tables: [{ connection: "mysql-aliyun", schema: "dataforai", name: "superstore_orders" }],
        },
      })
    ).toBe(false);
    expect(
      isDescriptionOnlyDraftChange(baseline, {
        ...baseDraft(),
        description: "x",
        scope: {
          mode: "names",
          tables: [{ connection: "mysql-aliyun", schema: "dataforai", name: "superstore_returns" }],
        },
      })
    ).toBe(false);
    expect(
      isDescriptionOnlyDraftChange(baseline, {
        ...baseDraft(),
        description: "x",
        scope: { mode: "catalog_bound", connections: ["mysql-aliyun"] },
      })
    ).toBe(false);
    expect(
      isDescriptionOnlyDraftChange(baseline, { ...baseDraft(), description: "x", assistantActions: ["publish"] })
    ).toBe(false);
    expect(
      isDescriptionOnlyDraftChange(baseline, { ...baseDraft(), description: "x", publishConnections: ["mysql-aliyun"] })
    ).toBe(false);
  });

  it("描述未变化不算仅改备注；深度比较忽略谓词顺序但保留行策略实质差异", () => {
    expect(isDescriptionOnlyDraftChange(baseDraft(), baseDraft())).toBe(false);
    const reordered: RolePermissionDraft = {
      ...baseDraft(),
      description: "改了",
      scope: {
        mode: "names",
        tables: [
          {
            connection: "mysql-aliyun",
            schema: "dataforai",
            name: "superstore_orders",
            predicates: [{ field: "region", op: "eq", value: "East" }],
          },
        ],
      },
    };
    expect(isDescriptionOnlyDraftChange(baseDraft(), reordered)).toBe(true);
  });

  it("被 UI 过滤掉的系统禁止工具使原始基线与当前草稿不相等（不得视为仅改备注）", () => {
    const rawBaseline: RolePermissionDraft = { ...baseDraft(), tools: ["lucy_query", "sql_execution"] };
    const filteredDraft: RolePermissionDraft = { ...baseDraft(), description: "x", tools: ["lucy_query"] };
    expect(isDescriptionOnlyDraftChange(rawBaseline, filteredDraft)).toBe(false);
  });

  it("基线中的工具重复与顺序差异不影响判定", () => {
    const unorderedBaseline: RolePermissionDraft = {
      ...baseDraft(),
      tools: ["wiki_search", "sl_validate", "wiki_search"],
    };
    expect(isDescriptionOnlyDraftChange(unorderedBaseline, { ...baseDraft(), description: "y" })).toBe(true);
  });

  it("授权指纹不包含 description 与 roleId", () => {
    const other = { ...baseDraft(), roleId: "other", description: "changed" };
    expect(roleAuthorizationFingerprint(baseDraft())).toBe(roleAuthorizationFingerprint(other));
  });
});
