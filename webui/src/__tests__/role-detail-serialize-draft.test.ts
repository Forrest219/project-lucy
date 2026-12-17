// REQ-0171 T01B — 宽角色 HTTP 写入序列化回归：
// 同一选择器内剥掉 sourceName 后完全相同的内联谓词只写一次；
// 分组、scoped/全行混合、类型语义与模板引用行为保持不变。
// REQ-0172 CR-01 — 上游 groupTableGrants 已改为组级单写；本文件同时守住
// 回显往返幂等与出口去重的防御性兜底语义。
// REQ-0172 CR-02 — 回显往返必须走真实入口：initializeDraft（服务端读回 → 草稿）
// 与 serializeDraft（草稿 → 真实保存载荷），禁止在测试里平行再实现谓词拷贝。
import { describe, expect, it } from "vitest";
import { initializeDraft, serializeDraft } from "../pages/admin/RoleDetail";
import { derivePermissionImpact, rolePermissionDraftHash } from "../lib/rolePermissionDraft";
import type { RolePermissionDraft, TableGrant } from "../lib/rolePermissionDraft";
import type { RoleDetail as RoleDetailType, RoleRowPolicyPredicate } from "../lib/types";

function makeDraft(tables: TableGrant[]): RolePermissionDraft {
  return {
    roleId: "wide_role",
    description: "",
    scope: { mode: "names", tables },
    tools: ["lucy_query"],
  };
}

function namesSelector(payload: ReturnType<typeof serializeDraft>, index: number) {
  const selector = (payload.allow.tableSelectors ?? [])[index];
  if (!selector || !("names" in selector)) throw new Error(`expected names selector at index ${index}`);
  return selector;
}

describe("REQ-0171 T01B — serializeDraft 内联谓词去重", () => {
  it("200 张表共享一条谓词时只输出一份谓词，names 与作用域不变", () => {
    const tables: TableGrant[] = Array.from({ length: 200 }, (_, index) => ({
      connection: "mysql-aliyun",
      schema: "dataforai",
      name: `orders_${String(index).padStart(3, "0")}`,
      predicates: [{ field: "c0", op: "eq", value: "1" }],
    }));
    const payload = serializeDraft(makeDraft(tables));
    expect(payload.allow.tableSelectors).toHaveLength(1);
    const selector = namesSelector(payload, 0);
    expect(selector.names).toHaveLength(200);
    expect(selector.row_access).toBe("scoped");
    expect(selector.row_policy).toEqual({ predicates: [{ field: "c0", op: "eq", value: "1" }] });
    expect(payload.allow.connections).toEqual(["mysql-aliyun"]);
  });

  it("组内多条不同谓词按首次出现去重，distinct 谓词全部保留", () => {
    const tables: TableGrant[] = ["t_a", "t_b", "t_c"].map((name) => ({
      connection: "c",
      schema: "s",
      name,
      predicates: [
        { field: "c0", op: "eq", value: "1" },
        { field: "c1", op: "in", value: ["a", "b"] },
      ],
    }));
    const payload = serializeDraft(makeDraft(tables));
    expect(payload.allow.tableSelectors).toHaveLength(1);
    const selector = namesSelector(payload, 0);
    expect(selector.names).toEqual(["t_a", "t_b", "t_c"]);
    expect(selector.row_policy?.predicates).toEqual([
      { field: "c0", op: "eq", value: "1" },
      { field: "c1", op: "in", values: ["a", "b"] },
    ]);
  });

  it("同字段的 eq 与 in 是不同类型谓词，不互相吞并", () => {
    const tables: TableGrant[] = ["t_a", "t_b"].map((name) => ({
      connection: "c",
      schema: "s",
      name,
      predicates: [
        { field: "c0", op: "eq", value: "1" },
        { field: "c0", op: "in", value: ["1"] },
      ],
    }));
    const payload = serializeDraft(makeDraft(tables));
    const selector = namesSelector(payload, 0);
    expect(selector.names).toEqual(["t_a", "t_b"]);
    expect(selector.row_policy?.predicates).toEqual([
      { field: "c0", op: "eq", value: "1" },
      { field: "c0", op: "in", values: ["1"] },
    ]);
  });

  it("scoped/全行与谓词不同的表仍各自成组，去重不跨选择器", () => {
    const tables: TableGrant[] = [
      { connection: "c", schema: "s", name: "wide_a", predicates: [{ field: "c0", op: "eq", value: "1" }] },
      { connection: "c", schema: "s", name: "wide_b", predicates: [{ field: "c0", op: "eq", value: "1" }] },
      { connection: "c", schema: "s", name: "other", predicates: [{ field: "c9", op: "eq", value: "x" }] },
      { connection: "c", schema: "s", name: "open" },
    ];
    const payload = serializeDraft(makeDraft(tables));
    expect(payload.allow.tableSelectors).toHaveLength(3);

    const wideGroup = namesSelector(payload, 0);
    expect(wideGroup.names).toEqual(["wide_a", "wide_b"]);
    expect(wideGroup.row_access).toBe("scoped");
    expect(wideGroup.row_policy?.predicates).toEqual([{ field: "c0", op: "eq", value: "1" }]);

    const otherGroup = namesSelector(payload, 1);
    expect(otherGroup.names).toEqual(["other"]);
    expect(otherGroup.row_access).toBe("scoped");
    expect(otherGroup.row_policy?.predicates).toEqual([{ field: "c9", op: "eq", value: "x" }]);

    const allRowGroup = namesSelector(payload, 2);
    expect(allRowGroup.names).toEqual(["open"]);
    expect(allRowGroup.row_access).toBe("all");
    expect(allRowGroup.row_policy).toBeUndefined();
  });

  it("模板引用原样保留，随模板携带的内联谓词同样去重", () => {
    const withInline: TableGrant[] = ["t_a", "t_b"].map((name) => ({
      connection: "c",
      schema: "s",
      name,
      rowPolicyTemplate: "region_lock",
      predicates: [{ field: "c0", op: "eq", value: "1" }],
    }));
    const withInlineSelector = namesSelector(serializeDraft(makeDraft(withInline)), 0);
    expect(withInlineSelector.row_policy).toEqual({
      template: "region_lock",
      predicates: [{ field: "c0", op: "eq", value: "1" }],
    });

    const templateOnly: TableGrant[] = ["t_c", "t_d"].map((name) => ({
      connection: "c",
      schema: "s",
      name,
      rowPolicyTemplate: "region_lock",
    }));
    const templateOnlySelector = namesSelector(serializeDraft(makeDraft(templateOnly)), 0);
    expect(templateOnlySelector.row_policy).toEqual({ template: "region_lock" });
  });

  it("REQ-0273：SQL 条件与 v2 分组原样进入保存载荷，不丢成无策略 scoped", () => {
    const sqlSelector = namesSelector(serializeDraft(makeDraft([{
      connection: "demo-mysql",
      schema: "dataforai",
      name: "uat_rp_sql_fact",
      rowPolicyTemplate: "uat_rp_sql_cn",
      sqlCondition: "channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'",
    }])), 0);
    expect(sqlSelector.row_access).toBe("scoped");
    expect(sqlSelector.row_policy).toEqual({
      template: "uat_rp_sql_cn",
      sql_condition: "channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'",
    });

    const v2Selector = namesSelector(serializeDraft(makeDraft([{
      connection: "demo-mysql",
      schema: "dataforai",
      name: "uat_rp_sql_fact",
      rowPolicyV2: {
        version: 2,
        any_of: [
          { all_of: [{ field: "channel_name", op: "not_in", values: ["GDT", "OCEAN"] }] },
          { all_of: [{ field: "account_id", op: "eq", value: "xxxxx" }] },
        ],
      },
    }])), 0);
    expect(v2Selector.row_policy).toEqual({
      version: 2,
      any_of: [
        { all_of: [{ field: "channel_name", op: "not_in", values: ["GDT", "OCEAN"] }] },
        { all_of: [{ field: "account_id", op: "eq", value: "xxxxx" }] },
      ],
    });
  });
});

describe("REQ-0172 SC-01 — serializeDraft 回显往返与兜底校验", () => {
  it("兜底校验：单表谓词列表内自带精确重复时折叠为首次出现项，类型仍精确区分", () => {
    const tables: TableGrant[] = [{
      connection: "c",
      schema: "s",
      name: "t_legacy",
      predicates: [
        { field: "c0", op: "eq", value: "1" },
        { field: "c0", op: "eq", value: "1" },
        { field: "c0", op: "in", value: ["1"] },
      ],
    }];
    const selector = namesSelector(serializeDraft(makeDraft(tables)), 0);
    expect(selector.row_policy?.predicates).toEqual([
      { field: "c0", op: "eq", value: "1" },
      { field: "c0", op: "in", values: ["1"] },
    ]);
  });
});

describe("REQ-0172 CR-02 — 真实回显（initializeDraft）与真实保存（serializeDraft）的标量保全", () => {
  /** 服务端读回形状（access.yaml 载荷：eq 用 value，in 用有序 values）。 */
  const MIXED_SERVER_PREDICATES: RoleRowPolicyPredicate[] = [
    { field: "amount", op: "eq", value: 100.5 },
    { field: "is_active", op: "eq", value: false },
    { field: "status", op: "eq", value: "  PAID  " },
    { field: "region", op: "in", values: ["East", 1, true, " West "] },
    { field: "level", op: "in", values: [3, 1, 2] },
  ];

  /** 草稿形状：in 收进 value 的有序数组；标量类型与字符串空白逐字节保留。 */
  const MIXED_DRAFT_PREDICATES: NonNullable<TableGrant["predicates"]> = [
    { field: "amount", op: "eq", value: 100.5 },
    { field: "is_active", op: "eq", value: false },
    { field: "status", op: "eq", value: "  PAID  " },
    { field: "region", op: "in", value: ["East", 1, true, " West "] },
    { field: "level", op: "in", value: [3, 1, 2] },
  ];

  type ServerSelector = {
    connection?: string;
    schema: string;
    names: string[];
    row_access?: "all" | "scoped";
    row_policy?: { template?: string; predicates?: RoleRowPolicyPredicate[] };
  };

  /** 构造服务端角色详情读回体（含 template 放宽形状，仅测试数据装配用）。 */
  function makeServerDetail(selectors: ServerSelector[]): RoleDetailType {
    const connections = [...new Set(selectors.map((selector) => selector.connection).filter((id): id is string => Boolean(id)))];
    return {
      id: "wide_role",
      version: "v1",
      description: "",
      source: "yaml",
      tools: ["lucy_query"],
      connections,
      sourceNames: selectors.flatMap((selector) => selector.names),
      usageCount: 0,
      users: [],
      role: {
        description: "",
        allow: {
          connections,
          tableSelectors: selectors,
          tools: ["lucy_query"],
        },
      },
    } as unknown as RoleDetailType;
  }

  function tablesOf(draft: RolePermissionDraft): TableGrant[] {
    if (draft.scope.mode !== "names") throw new Error("expected names mode");
    return draft.scope.tables;
  }

  it.each([1, 5])("200 表共享 %d 条混合标量谓词：读回 → 草稿 → 真实保存载荷逐字节往返", (predicateCount) => {
    const serverPredicates = MIXED_SERVER_PREDICATES.slice(0, predicateCount);
    const names = Array.from({ length: 200 }, (_, index) => `orders_${String(index).padStart(3, "0")}`);
    const detail = makeServerDetail([
      { connection: "mysql-aliyun", schema: "dataforai", names, row_access: "scoped", row_policy: { predicates: serverPredicates } },
    ]);
    const { baseline, draft } = initializeDraft(detail, "edit");

    const tables = tablesOf(draft);
    expect(tables).toHaveLength(200);
    // 回显精确：每张表都拿到标量类型、字符串空白与 in 成员顺序零损耗的副本
    const expectedDraftPredicates = MIXED_DRAFT_PREDICATES.slice(0, predicateCount);
    expect(tables[0]?.predicates).toEqual(expectedDraftPredicates);
    expect(tables[199]?.predicates).toEqual(expectedDraftPredicates);
    // 未编辑不产生伪变更：hash 相同、行策略影响为空
    expect(rolePermissionDraftHash(draft)).toBe(rolePermissionDraftHash(baseline));
    const impact = derivePermissionImpact(baseline, draft);
    expect(impact.rowPoliciesChanged).toEqual([]);
    expect(impact.risk).toBe("unchanged");
    // 真实保存入口：序列化载荷与服务端读回形态逐字节一致（组级一份、类型/空白/in 顺序原样）
    const payload = serializeDraft(draft);
    expect(payload.allow.tableSelectors).toEqual([
      {
        connection: "mysql-aliyun",
        schema: "dataforai",
        names,
        row_access: "scoped",
        row_policy: { predicates: serverPredicates },
      },
    ]);
    expect(namesSelector(payload, 0).row_policy?.predicates).toHaveLength(predicateCount);
  });

  it("模板引用、内联混合谓词与单表覆写经真实回显与保存后逐字节保持", () => {
    const templatePredicates: RoleRowPolicyPredicate[] = [
      { field: "open", op: "eq", value: true },
      { field: "region", op: "in", values: [" x ", 2, false] },
    ];
    const overridePredicates: RoleRowPolicyPredicate[] = [{ field: "flag", op: "eq", value: 0 }];
    const detail = makeServerDetail([
      { connection: "c", schema: "s", names: ["t_a", "t_b"], row_access: "scoped", row_policy: { template: "region_lock", predicates: templatePredicates } },
      { connection: "c", schema: "s", names: ["t_override"], row_access: "scoped", row_policy: { predicates: overridePredicates } },
    ]);
    const { baseline, draft } = initializeDraft(detail, "edit");

    const tables = tablesOf(draft);
    expect(tables.map((table) => table.rowPolicyTemplate)).toEqual(["region_lock", "region_lock", undefined]);
    expect(tables[0]?.predicates).toEqual([
      { field: "open", op: "eq", value: true },
      { field: "region", op: "in", value: [" x ", 2, false] },
    ]);
    expect(tables[2]?.predicates).toEqual([{ field: "flag", op: "eq", value: 0 }]);
    expect(rolePermissionDraftHash(draft)).toBe(rolePermissionDraftHash(baseline));

    const payload = serializeDraft(draft);
    expect(payload.allow.tableSelectors).toEqual([
      { connection: "c", schema: "s", names: ["t_a", "t_b"], row_access: "scoped", row_policy: { template: "region_lock", predicates: templatePredicates } },
      { connection: "c", schema: "s", names: ["t_override"], row_access: "scoped", row_policy: { predicates: overridePredicates } },
    ]);
  });

  it("真实回显后把 number/boolean 改成字符串：草稿 hash 与影响比较立即捕获，不会当作没改", () => {
    const detail = makeServerDetail([
      { connection: "c", schema: "s", names: ["t0"], row_access: "scoped", row_policy: { predicates: [
        { field: "amount", op: "eq", value: 1 },
        { field: "flag", op: "eq", value: false },
      ] } },
    ]);
    const { baseline, draft } = initializeDraft(detail, "edit");
    expect(rolePermissionDraftHash(draft)).toBe(rolePermissionDraftHash(baseline));

    const stringified: RolePermissionDraft = {
      ...draft,
      scope: {
        mode: "names",
        tables: tablesOf(draft).map((table) => ({
          ...table,
          predicates: [
            { field: "amount", op: "eq" as const, value: "1" },
            { field: "flag", op: "eq" as const, value: "false" },
          ],
        })),
      },
    };
    expect(rolePermissionDraftHash(stringified)).not.toBe(rolePermissionDraftHash(baseline));
    const impact = derivePermissionImpact(baseline, stringified);
    expect(impact.rowPoliciesChanged).toEqual(["c/s/t0"]);
    expect(impact.risk).toBe("mixed");
  });
});
