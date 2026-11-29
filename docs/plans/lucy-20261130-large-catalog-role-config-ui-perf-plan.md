# WebUI 大目录 Role 配置防卡死与 N+1 消除 Implementation Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan／**v1.0** |
| 阶段 | S3-in-progress |
| 状态 | S3-in-progress｜v1.0。配对 Spec v1.0；**开发授权已获得**（委托人 2026-11-30「推进 131 实现 UAT 的测试收口」）；Task 1–4 已落地（单测 50 passed）；Task 5／`UAT-PDS-08` 缺 `target-3m`＝**BLOCKED**；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 主 Spec | [`docs/specs/lucy-20261130-large-catalog-role-config-ui-perf-spec.md`](../specs/lucy-20261130-large-catalog-role-config-ui-perf-spec.md) |
| 授权边界 | **开发授权已获得**（2026-11-30） |
| 验收 | Spec SC-01–SC-06；交互合同元素 E1–E9 |

## 目标

在 3,000 张启用表／200 张 RLS 表水位下，治理方打开已授权 2,000–3,000 张表的 Role 详情时不再 N+1 卡死；勾选与按需行权限配置保持流畅；草稿与保存入口可达。写窗后端 503／写耗时外挂 REQ-0132／0134。

## 开工前置

- **Spec 终稿确权已取得**（2026-11-30，v1.0）。
- **开发授权已获得**（2026-11-30）——Task 1–4 运行代码实现进行中。
- 3,000 表 Role 页浏览器夹具可用（可挂 `UAT-SUITE-PAGE-DOM-SCALE` 或 REQ-0138 基建）。
- 不改 `navigation.ts` 一级／二级菜单（无 IA 独立确认需求）。
- `lint:spec-docs` 与 `lint:inventory-stage` 对本 Spec／Plan 形态全绿。

## 任务分解

1. **批量模板接口**：`POST /api/admin/row-policy/templates/batch`（单批 ≤600，超限 4xx；逐键返回 `status: "ok" | "no_template" | "not_bindable" | "error"` + `error`；`onlyWithTemplates: true` 仅省略 `no_template` 且严禁省略 `error`／`not_bindable`；与单表 GET 100% 语义等价）。验收：SC-01／SC-04。
2. **行权限面板**：`RoleRowPolicyPanel` 改分片批量＋按需展开／虚拟列表；移除 `useQueries` N+1；显式 `!catalogBound` 门控确保 `catalog_bound` 模式 0 请求；单表错误态展示可重试原因（E4）。验收：SC-01／SC-02／SC-04。
3. **表权限选择器**：`RoleTableGrants` 虚拟滚动＋勾选 O(1)／memo；Schema 全选／搜索／失效授权回归。验收：SC-02／SC-03／SC-05。
4. **保存草稿一致性**：保存请求体与草稿一致；写窗 503 不丢草稿。验收：SC-06。
5. **浏览器压测**：1920×1080 视口 3,000 表夹具下 SC-01–SC-06 与 E1–E9（含首屏稳定态与展开已选表态）。验收：浏览器验证小节。

## 文件地图（预估）

| 文件 | 职责 |
|---|---|
| `webui/server/` 行权限 templates 路由 | batch 聚合接口 |
| `webui/src/components/RoleRowPolicyPanel.tsx` | 去 N+1、按需卡片、`!catalogBound` 门控 |
| `webui/src/components/RoleTableGrants.tsx` | 虚拟滚动与勾选隔离 |
| 前端／接口单测 + Playwright | SC／元素清单 |

## 浏览器验证

- 路由：/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：
  - **单元／组件（2026-11-30）**：`p1-row-policy-templates-batch.test.ts`（5）＋`role-row-policy-template`／`row-policy-dnf-preview`／`role-table-grants`（45）＝**50 passed**。覆盖 batch 上限／等价／`onlyWithTemplates`／error≠no_template、面板 batch 分片、`catalog_bound` 门控与 VirtualWindow。
  - **UAT-PDS-08（3,000 表／`target-3m`）**：**BLOCKED**——`REQ-0138` `--profile target-3m` 造数／断言未落地；禁止 lean 缩夹具冒充 SC-01–SC-03／SC-06 规模门禁。demo 已 `demo:upgrade` 纳入实现（WebUI `http://127.0.0.1:55176`）。

## 验收

- Spec SC-01–SC-06 均有可打假证据（单测／接口测／前台 Playwright）。
- 交互合同 E1–E9 浏览器验证完成后更新本 Plan「证据」路径。
- 写窗零 `DISPLAY_SNAPSHOT_BUSY` 不得用本条验收冒充（归 REQ-0132）。
- 不得主张 UAT PASS／可上线。

## 完成定义

Spec 终稿确权（已）→ 开发授权 → Task 1–5 → SC／E 全绿 → 可提请功能合同收口（S5）≠ 可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| batch 失败被当成无模板 | 冻结逐键 `status`/`error` schema；SC-04 显式区分并可重试 |
| `catalog_bound` 仍触发隐藏模板请求 | Task 2 显式 `!catalogBound` 门控；SC-04 断言 0 请求 |
| 虚拟列表漏测全选／失效授权 | Task 3 回归清单；E5／E6 |
| 保存窗仍 503 被误判本条失败 | SC-06 与 0132 边界写清；外挂记账 |
| 大 payload 保存超时 | 本条只验草稿一致性；写耗时归 0134 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-skeleton | 2026-11-30 | S1 骨架 Plan，配对 Spec v0.2-draft |
| v1.0 | 2026-11-30 | 随 Spec v1.0 终稿确权升 S2｜v1.0，补齐冻结 batch schema 与 `!catalogBound` 门控任务拆解；仍未获开发授权 |
| v1.0＋实现 | 2026-11-30 | 开发授权后 Task 1–4 落地；单测 50 passed；batch 一次加载目录；`UAT-PDS-08` 仍 BLOCKED（缺 target-3m） |
