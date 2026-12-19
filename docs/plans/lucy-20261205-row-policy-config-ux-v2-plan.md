# 行权限配置交互主路径升级 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 行权限配置交互主路径升级 Plan |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261205-row-policy-config-ux-v2-spec.md) v1.0 |
| 适用范围 | 配对 Spec（REQ-0193）的实施与取证计划 |
| 输出位置 | `docs/plans/lucy-20261205-row-policy-config-ux-v2-plan.md` |
| 稳定 ID | REQ-0193 |
| 状态 | S2｜v1.0 终稿已确权（2026-12-19，交互评审 Q1–Q6 通过）；未获开发授权；测试台 NOT RUN；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 本次已完成 S2 终稿确权（2026-12-19，v1.0）；未获开发授权（S3）前禁止改运行代码。不改导航 IA；本 Plan 不表示可上线 |
| 验收 | SC-01–SC-08；[UAT-SUITE-ROW-POLICY-CONFIG-UX-V2](../qa/uat/suites/row-policy-config-ux-v2/suite.md) |

## 目标

按 [Spec](../specs/lucy-20261205-row-policy-config-ux-v2-spec.md) v1.0（D1–D8）升级行权限配置交互主路径：已启用表目录级联选表、物理字段下拉、受控非阻塞有界候选值、`append_role`/`replace_roles` 双模式（不重复造 Role 编辑器）、视图一步直达单表抽屉（`tab=rowPolicy`）与混合授予消歧、多表批量套用模板及模板页编辑动线整理；与性能 Spec（REQ-0194）保持 MECE 边界互斥。

## 开工前置

1. 已完成 Spec v1.0 终稿确权（2026-12-19，S1→S2；交互评审 Q1–Q6 已全部通过）。
2. 获得委托人明确开发授权（S2→S3，状态行写入授权口令）。
3. 确认本地分支包含 `REQ-0130` 与 `REQ-0189` 既有基线，不回退已收口组件测试；若与 REQ-0194 同批实施，约定先合入后端契约／缓存层，再串行合入共改前端文件（`RowPolicySetupWizard.tsx`、`RoleRowPolicyPanel.tsx`）。
4. 准备本机 Docker demo lean 夹具（含至少 1 张尚未被任何角色授予的已启用表、1 个已有全行角色的 Agent、1 张多角色授权表及 1 个 `catalog_bound` 角色）用于真实前台浏览器验收。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 后端接通 `GET /api/admin/row-policy/value-candidates`：经 `sourceMap` 解析 `physicalTable` 与物理列校验，按方言转义、强制只读、`LIMIT 200`、5s 超时、单值截断 ≤128、返回 `truncated`，SQLite 走非阻塞执行，不支持引擎／超时诚实降级 `unavailable: true` | `webui/server/admin/row-policy-setup-wizard.ts`（及必要只读探测 helper） | 服务端单测（正常／200 截断／不支持引擎／超时降级／非法字段拒绝） |
| 2 | 后端扩展 `POST /api/admin/row-policy/setup-wizard` 支持 `bindingMode`（`append_role`／`replace_roles`）、`allRowOverlapOnTable` 检测与控制面／已委托 Agent `owner` 门禁 | `webui/server/admin/row-policy-setup-wizard.ts` | 服务端单测（双模式 dryRun 与落库、并集检测、半成功补偿、owner 门禁） |
| 3 | 前端改造 `RowPolicySetupWizard`：基于已启用表目录（`/api/sources`）级联选表与关键字搜索、物理字段下拉（去除硬编码 `"region"`）、候选值与 200 截断／降级提示、双模式中文选择、通俗并集提示与确认步改 `roleId` 作废预览 | `webui/src/components/admin/RowPolicySetupWizard.tsx` | 组件单测（`row-policy-setup-wizard.test.tsx`） |
| 4 | 后端 `RowPolicyTableListEntry` 新增 `scopedRoleCount`；前端改造 `RowPolicyView` 与 `RoleDetail`：表清单混合授予文案消歧；单表详情角色行直达 `/admin/roles/:roleId?tab=rowPolicy&...` 深链，`RoleDetail` 兼容 `row-policy` 别名、大表折叠自动加入 `revealedKeys` 及 `catalog_bound`/未授权表非阻塞提示 | `webui/server/admin/row-policy-views.ts`、`webui/src/pages/admin/RowPolicyView.tsx`、`webui/src/pages/admin/RoleDetail.tsx` | 服务端单测（`p1-row-policy-views.test.ts`）＋组件单测（`row-policy-view.test.tsx`） |
| 5 | 前端改造 `RoleRowPolicyPanel` 与 `RowPolicyTemplates`：多表勾选批量套用模板（仅改草稿、覆盖旧模板且保留内联、`secondary` 按钮、含跳过明细与清空选择）；模板页「编辑选中模板」上移至详情区并统一 `pl-btn` 按钮规范 | `webui/src/components/RoleRowPolicyPanel.tsx`、`webui/src/pages/admin/RowPolicyTemplates.tsx` | 组件单测（`role-row-policy-template.test.tsx`、`row-policy-templates.test.tsx`） |
| 6 | 跑静态门禁（`lint:design-system`、`lint:terminology`、`lint:ia-boundary`、`typecheck`）与 Day-0 真实前台浏览器（1920×1080）＋纯 MCP 验证：交互合同证据写入 `docs/reviews/`（覆盖 `E1`–`E27`），UAT 跑次落盘测试台 `runs/` | `docs/reviews/` 证据文件、测试台 `runs/` | SC-01–SC-08 |

## 浏览器验证

- 路由：/admin/row-policies、/admin/roles/:roleId、/admin/row-policy-templates
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27
- 证据：未执行

## 验收

以 Spec SC-01–SC-08 为准；UAT 须在重建后的本机 Docker demo 上执行真实前台浏览器（1920×1080）与分列计时，并同步验证已授权纯 MCP 问数成交；浏览器元素核对证据同步落入 `docs/reviews/` 以满足交互合同门禁。单测通过不代替 UAT PASS。

## 完成定义

- D1–D8 全部落地，单测与静态门禁全绿。
- 真实前台浏览器验证覆盖 E1–E27 并在 `docs/reviews/` 留证，测试台 `UAT-SUITE-ROW-POLICY-CONFIG-UX-V2` 必做用例全部 PASS。
- 仅在全部 SC 关闭并有收口记录后，方可按流程推进至 S5（功能合同已收口）；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| 大表或 SQLite 执行 `SELECT DISTINCT` 拖慢数据库或阻塞事件循环 | 严格限制 `LIMIT 200`、5s 超时、单值截断 ≤128 与 30s 短缓存；SQLite 走非阻塞 worker／受限执行，不支持引擎直接降级 `unavailable: true`，保留手填主路径 |
| `append_role` 模式导致新受限 Role 与旧全行 Role 取并集后仍见全行 | 在 dryRun 预览与确认步强制检测 `allRowOverlapOnTable` 并展示通俗中文并集风险提示，给出改选替换或调整原角色的明确指引 |
| 角色详情深链命中大表折叠、`catalog_bound` 或未授权表 | `RoleDetail` 统一主参数 `tab=rowPolicy`（兼容 `row-policy`），命中折叠表自动加入 `revealedKeys`，命中目录绑定或未授权表给出明确非阻塞面板提示 |
| 与 REQ-0194 共改 `RowPolicySetupWizard.tsx`、`RoleRowPolicyPanel.tsx` 产生合并冲突 | 约定先落 REQ-0194 后端接口与缓存层，再串行合并前端组件改动 |
