# 角色按连接混用表范围与 connections 对象模型 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色按连接混用表范围与 connections 对象模型 Plan |
| 文档类型 | Plan |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261201-role-per-connection-scope-mix-spec.md) v0.1；委托人 2026-12-01「Spec 走 3，放在需求池，本分支暂不开发」 |
| 适用范围 | 配对 Spec v0.1 草稿的实施骨架。**本分支暂不开发**。未终稿确权；未获开发授权。不代表可上线 |
| 输出位置 | docs/plans/lucy-20261201-role-per-connection-scope-mix-plan.md |
| 稳定 ID | REQ-0152 |
| 状态 | S1｜v0.1。草稿与需求池已登记。**本分支暂不开发**。未终稿确权；未获开发授权。UAT NOT RUN。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 配对 Spec 为 S1｜v0.1。**禁止**本分支改运行代码。重启须终稿确权 + 另发开发授权后再按下列顺序实施 |
| 验收 | SC-01–SC-12；测试台 `UAT-SUITE-ROLE-CONN-SCOPE-MIX` |

## 目标

落地 Spec 方案 3：connections 对象数组为权威写形状；同一 Role 按连接混用指定表与跟随启用表；UI／编译／行级／`lucy_admin`／旧 YAML 读兼容与合同一致。

## 开工前置（未来）

- Spec／Plan 终稿确权。
- 委托人明示开发授权（本分支当前**未**授权）。
- 先修订 Spec 131／150／20261104 中与语义 A 互斥冲突的现值句（同授权批次或紧前批次），避免双 SOT。
- 不改导航。

## 实施顺序（仅开发授权后）

1. **规范化与类型**  
   定义 `ConnectionGrant { id, mode }`；读路径把旧字符串 connections／`source_scope` 规范为对象形；单测覆盖 §3.2 各行与非法混搭 fail-closed。

2. **编译（`acl.ts`／roles 保存校验）**  
   按连接求交；跟随 ∩ `enabled_tables`；指定表走 selectors；digest／`policy_scope_expanded` 仅跟随连接；禁止跟随连接带 selectors。

3. **草稿与序列化（`rolePermissionDraft`）**  
   废止整角色单一 `scope.mode` 互斥模型；改为 per-connection mode + tables；diff／确认 Drawer 摘要区分跟随 vs 指定表。

4. **UI（`RoleTableGrants`／行级面板）**  
   连接卡跟随开关＝真 mode；确认清空单连接；页说明混用；行级仅 names 连接。

5. **`lucy_admin` 与种子**  
   读兼容 `["*"]`；写收敛对象形 `*`；UI 禁用拆开；普通 Role 拒 `*`。

6. **回归**  
   组件测＋ACL 测＋至少一条浏览器保存 round-trip；跑 `UAT-SUITE-ROLE-CONN-SCOPE-MIX`。

## 验收

对应 Spec v0.1 的 SC-01 至 SC-12，测试台为 `UAT-SUITE-ROLE-CONN-SCOPE-MIX` 的 RCSM-01 至 RCSM-12。未跑完不得把本条写成通过。本分支暂不开发期间保持 NOT RUN。

## 完成定义

- SC-01–SC-12 测试台判定通过。
- 新保存 Role 无「用 `source_scope` 表达混用」；旧卷可加载。
- 主路径仍可用全指定表或全跟随（SC-12）。
- Spec 131／150／20261104 现值句已与本条对齐，无互斥双真。

## 风险

- 写路径不收敛 → 双形状债务；以 SC-02／SC-03 门禁。
- 确认清空面过大 → SC-06。
- 与 REQ-0131 大目录编辑同页叠加 → 实施时不得破坏虚拟滚动合同；本条不重开 REQ-0131。

## 浏览器验证

- 路由：/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 本分支

**暂不开发。** 本 Plan 仅作排队与评审骨架；登记 ≠ 排期 ≠ 开发授权。
