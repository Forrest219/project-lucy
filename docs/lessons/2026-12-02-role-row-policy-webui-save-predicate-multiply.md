# 错题：Role 行权限 WebUI 保存把「多表共用 1 谓词」写成 N 条，触发 final_rows_limit_exceeded

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-02 |
| 标签 | `ux-regression` `contract-stack` `gate-gap` `sev-med` |
| 环境 | 本机 demo `compose-lucy-1`；WebUI `http://127.0.0.1:55176`；角色 `uat_role_wide_3k`（Target-3M 宽 Role：2800 表中 200 张 `row_access: scoped` 共用 1 条 `c0=1`） |
| 相关 | [REQ-0157](../backlog/entries/REQ-0157-role-row-policy-webui-save-roundtrip.md) · [Spec 草稿](../specs/lucy-20261202-role-row-policy-webui-save-roundtrip-spec.md) · Spec 100 §6（`MAX_PREDICATES_PER_DNF_ARM=32`） |
| 状态 | `open`（本分支不修；入池待下次开发授权） |

## 1. 症状与影响

- 治理方在 Role「可访问的表」勾选／改表后点保存，API 返回 `INVALID_ROLE`／`final_rows_limit_exceeded`；`preview-row-policy` 同码失败。
- 表面像「勾了 lucy-ops 才坏」；实际是草稿变脏触发保存，炸点在**既有大批量 scoped 行策略**的 WebUI 写回，与 lucy-ops／总表数无关。
- 仅含「全部行」、或同组 scoped 表数 ≤32 的普通 Role 通常碰不到，故易被当成偶发／规模问题。

## 2. 复现要点

1. Role 磁盘形态：`names` 含 **≥33** 张表，共用 **同一条** `row_access: scoped` + `row_policy.predicates`（如 200 表 × 1 谓词）。
2. 打开 Role 详情任意改表（含勾选 `lucy-ops`）→「保存权限配置」。
3. `PATCH /api/admin/roles/<id>` → `400`，`message: final_rows_limit_exceeded`。

判定：**不是**「2000 张全部行」；**是**「同行策略组表数 >32 且走 WebUI 保存」。

## 3. 根因

1. 读入：`explicitTables` 把选择器级谓词挂到每张表草稿上。
2. 写回：`groupTableGrants` 按表名 **flatMap 展开**成 N 条带 `sourceName` 的谓词；`serializeDraft` **剥掉 `sourceName` 却不去重**。
3. 服务端 `compileScopedRowGrant` 对每个匹配源绑定全部 N 条叶子 → 单臂叶子 ≈ N；N>32 撞 Spec 100 `MAX_PREDICATES_PER_DNF_ARM`。
4. 磁盘 YAML 的「多 names、单 predicates」本身合法且可编译；**WebUI round-trip 把合法配置写坏**。

## 4. 为何漏检

- 行权限 UAT／组件测多覆盖小表数 scoped；宽 Role 夹具（`uat_role_wide_3k`）常只读压测 DOM，少做「带 200 表 scoped 的 WebUI 保存 round-trip」。
- 错误码复用 `final_rows_limit_exceeded`，易被当成「配置真超限」而非写回畸变。
- 无「保存前后 predicates 条数应对齐磁盘语义」的门禁。

## 5. 举一反三

1. WebUI 是行权限正式配置面：不得建议用户改 YAML 绕过；修写回路径。
2. 「多 names × 一 predicates」写回后条数必须仍是 **O(谓词)**，不得变 **O(表×谓词)**。
3. 规模夹具 Role 只要带 scoped，验收必须含一次真实 WebUI／等价 API 保存。
4. 用户可见失败应能区分「真超限」与「写回放大」；至少 Spec／错题本不得混写。
5. 改 `groupTableGrants`／`serializeDraft`／Role 保存序列化时，先扫本条与 REQ-0157。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 错题本登记 | 完成 | 本文件 |
| 入常青需求池 + Spec 草稿 | 完成 | REQ-0157；本分支**不改运行代码** |
| 终稿确权／开发授权／实现 | 未开 | 下次分支；修序列化去重或停止按表名复制谓词，并补 round-trip 回归 |

## 7. 证据指针

- 代码：`webui/src/lib/rolePermissionDraft.ts`（`groupTableGrants` flatMap）；`webui/src/pages/admin/RoleDetail.tsx`（`serializeDraft` 剥 `sourceName`）；`webui/server/proxy/agent-constraints.ts`（`MAX_PREDICATES_PER_DNF_ARM=32`）。
- 复现响应：`PATCH …/uat_role_wide_3k` → `{"ok":false,"error":{"code":"INVALID_ROLE","message":"final_rows_limit_exceeded"}}`。
