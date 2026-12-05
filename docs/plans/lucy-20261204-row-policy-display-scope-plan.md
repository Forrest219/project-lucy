# 宽角色行级策略页查看范围 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 宽角色行级策略页查看范围 Plan |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-04 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261204-row-policy-display-scope-spec.md) v1.0 |
| 适用范围 | 配对 Spec 的实施与取证提纲 |
| 输出位置 | docs/plans/lucy-20261204-row-policy-display-scope-plan.md |
| 稳定 ID | REQ-0189 |
| 状态 | S5｜功能合同已收口（2026-12-05）。UAT：**PASS**（[跑次](../qa/uat/suites/row-policy-display-scope/runs/2026-12-05-cursor-rpds-hive.md)）· [收口](../reviews/2026-12-05-req0189-s5-closure-record.md)。**≠ 可上线** |
| 授权边界 | 运行代码已按 2026-12-04 的修复授权改入工作树。UAT 另取证。本 Plan 不表示可上线 |
| 验收 | SC-01–SC-06；[UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE](../qa/uat/suites/row-policy-display-scope/suite.md) |

## 目标

让宽角色的行级策略页在查看和搜索时只处理屏幕上的表，并保持保存、删除确认覆盖完整影响面。

## 开工前置

1. 开发授权已获得。
2. 取证用的 demo 镜像必须包含这次工作树修复。当前已运行的 `379be24d3877` 镜像早于修复，不能用来关闭本套件。
3. 宽表夹具不少于 186 张显式授权表，且该角色没有行级策略。Hive 臂另要一条 Lucy 可见的 Hive 连接。
4. 真实前台浏览器 1920×1080。浏览器耗时与接口耗时分列。

## 实施步骤

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 展示预览增加 `requestedOnly`。该模式下跳过全量编译输入目录，只遍历请求表，不签发确认。`confirmationOnly` 仍走完整影响面 | 预览单测 |
| 2 | 行级策略面板只为可见表拉模板，并发送 `requestedOnly` | 面板单测 |
| 3 | 页级确认改为始终完整、且只在草稿已改时启动 | 保存单测 |
| 4 | Day-0：修复进入 demo 后，用宽角色打开页和搜索一张表。Hive 未接通时这一臂记 BLOCKED，不把 MySQL 小角色写成现场复现 | RPDS-01、RPDS-02、RPDS-04 |
| 5 | 小角色上做一次零行策略保存和一次带行策略保存，核对确认覆盖 | RPDS-03 |
| 6 | 跑次写入本套件 `runs/`。INDEX 只按跑次改判定 | 全必做用例 |

实现文件：

```text
webui/server/proxy/row-policy-preview.ts
webui/server/admin/row-policy-routes.ts
webui/src/lib/rowPolicyPreview.ts
webui/src/components/RoleRowPolicyPanel.tsx
webui/src/pages/admin/RoleDetail.tsx
```

## 浏览器验证

- 路由：角色详情的行级策略页
- 视口：1920×1080
- 状态：RPDS-01、RPDS-02、RPDS-03、RPDS-04、RPDS-05
- 证据：未执行

页面没有新增元素。本轮不补旧页面的元素清单。计时记在 UAT 跑次，不写在本 Plan。

## 验收

以 Spec SC-01–SC-06 为准。60 秒后仍 pending、网关 HTML、或响应表数大于请求表数，均为 FAIL。单测通过不得写成 UAT PASS。

## 完成定义

- 工作树含 D1–D5 的运行行为，并有对应单测。
- 测试台 strict 套件已 **PASS**（2026-12-05-cursor-rpds-hive）。功能合同收口须另按 DEVELOPMENT 办理；本 Plan 不自动升 S5。

## 风险

| 风险 | 处理 |
|---|---|
| 本机没有 Hive 宽角色 | RPDS-04 保持 BLOCKED，整套不 PASS |
| 保存确认仍要扫描全部影响表，宽角色保存可能仍然很慢 | 这是 D3 保留的合同，不在查看路径里消除。跑次分开记录查看耗时和保存耗时 |
| 旧镜像仍在运行 | 取证前先升级 demo，并在跑次写下新的镜像身份 |
