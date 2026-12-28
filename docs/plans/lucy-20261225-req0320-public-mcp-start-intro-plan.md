# REQ-0320：公开 MCP 接入首页（`/start`）实施计划

| 字段 | 值 |
| --- | --- |
| 文档类型 | 实施计划 Plan |
| 稳定 ID | `REQ-0320` |
| 版本 | `v0.2` |
| 阶段 | S5 |
| 状态 | S5｜v0.2 正式 UAT 通过并已收口（2026-12-28 候选 7a3691e67；ST-R0 + ST-01–ST-10） |
| 架构对齐 | MCP §4.4 · ADJ-005 |
| 目标版本 | 待排期 |
| 授权边界 | 2026-12-28 委托人批准修复并对齐台账；实现已落地（`91c3fb6c7` 及后续门禁/治理修复）。2026-12-28 UAT 通过并推进 S5；不改管理导航，不发布。 |
| 验收 | 按配对 Spec 的 SC-01–SC-12 与 `UAT-SUITE-REQ0320-PUBLIC-MCP-START-INTRO` 验收；2026-12-28 跑次 PASS（[报告](../qa/uat/suites/req0320-public-mcp-start-intro/runs/2026-12-28-7a3691e67/report.md)）。 |
| 关联 Spec | [`lucy-20261225-req0320-public-mcp-start-intro-spec.md`](../specs/lucy-20261225-req0320-public-mcp-start-intro-spec.md) |
| 关联 UAT | [`UAT-SUITE-REQ0320-PUBLIC-MCP-START-INTRO`](../qa/uat/suites/req0320-public-mcp-start-intro/suite.md) |
| 最后更新 | 2026-12-28 |

## 目标

在不改 MCP 问数、Token 签发和导航 IA 的前提下，交付免登录 `/start` 与 `GET /api/public/start`，让普通用户看到本实例 Advertise 地址并复制占位符配置。`/help` 继续作为详细手册。

## 开工前置

1. `REQ-0320` 已入常青需求池，本套件处于 S1。
2. 独立终审或委托人明示确权完成，阶段升至 S2。
3. 委托人另发 S3 开发授权。终稿确权不代替开发授权。
4. 从最新主干建短分支。核对 `resolveMcpEndpoint()`、`mcpEndpoint.ts`、`isPublicUiPath`、`isPublicApi` 与帮助公开面无漂移。
5. 夹具档 `lean`，复用隔离 named volume。

2026-12-28：实现已按本计划落地并通过对齐门禁；以下步骤保留为实施记录，UAT 套件已通过（见报告）。

## 实施步骤

实施记录（已获开发授权，按测试先行实施）：

1. 先写失败测试：公开 GET 白名单、响应字段白名单、禁止泄露、`/start` 免登录、配置片段只含占位符、fallback／invalid 文案、页面不调用 `/api/project`。
2. 实现 `GET /api/public/start`，复用品牌读模型与 `resolveMcpEndpoint()`，`Cache-Control: no-store`。
3. 将精确路径 `/start` 加入公开 UI 路径，并挂独立落地页。不改侧栏导航。
4. 按 Spec 八段实现页面，复用 `buildMcpConfig`／`buildCodexMcpToml`。技术记号加翻译防御。
5. 登录页与 `/help` 增加进入 `/start` 的文字入口，保留原手册入口。
6. 将「接入首页」写入术语标准，并把 `/start` 落地页例外写入设计系统治理记录。
7. 跑相关单测、`lint:spec-docs`、`lint:design-system`、术语门禁。
8. 在隔离 Docker `lean` 执行套件。真实前台 `1440×900`，浏览器墙钟与 API 耗时分列。

## 验收

- `node scripts/lint-spec-docs.mjs --file docs/specs/lucy-20261225-req0320-public-mcp-start-intro-spec.md`
- `node scripts/lint-spec-docs.mjs --file docs/plans/lucy-20261225-req0320-public-mcp-start-intro-plan.md`
- 实现后的公开接口与页面单测
- `UAT-SUITE-REQ0320-PUBLIC-MCP-START-INTRO` 全套用例
- 真实前台浏览器证据覆盖 E1–E7

## 完成定义

SC-01–SC-12 均有证据，套件用例通过，元素清单由真实前台覆盖。只证明本功能合同，不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 公开接口误开 `/api/project` 或带回 Token | 响应白名单测试；UAT 直调核对字段 |
| 页面用浏览器地址推断 MCP URL | 单测与 ST-03 对照 `resolveMcpEndpoint()` |
| fallback 被当成生产地址 | 部分态必须标明本地开发回退 |
| 落地页皮肤突破设计系统 | 例外限定 `/start`，其余状态与按钮层级仍过门禁 |
| 深入阅读链到当前未公开的手册子路径 | 本条只用已公开的 `/help?section=` 与 `/api/help/guide/*` |
| 把实现落地当成功能收口 | UAT 跑次通过前不标 S5（2026-12-28 已通过并推进 S5） |

## 浏览器验证

- 路由：/start
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7
- 证据：docs/reviews/2026-12-28-req0326-0320-s5-closure.md
