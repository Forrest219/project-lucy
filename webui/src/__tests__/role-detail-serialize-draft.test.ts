// REQ-0171 T01B — 宽角色 HTTP 写入序列化回归：
// 同一选择器内剥掉 sourceName 后完全相同的内联谓词只写一次；
// 分组、scoped/全行混合、类型语义与模板引用行为保持不变。
import { describe, expect, it } from "vitest";
import { serializeDraft } from "../pages/admin/RoleDetail";
import type { RolePermissionDraft, TableGrant } from "../lib/rolePermissionDraft";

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
});
