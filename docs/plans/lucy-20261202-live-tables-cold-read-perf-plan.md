# 连接概览「查看表清单」冷读性能 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 连接概览「查看表清单」冷读性能 Plan |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261202-live-tables-cold-read-perf-spec.md) v1.0、[REQ-0166](../backlog/entries/REQ-0166-live-tables-cold-read-perf.md)、REQ-0167 共用交互、现场冷读基线 |
| 适用范围 | 配对 Spec v1.0 的实施记录、延期前的验收证据与待恢复事项 |
| 输出位置 | docs/plans/lucy-20261202-live-tables-cold-read-perf-plan.md |
| 稳定 ID | REQ-0166 |
| 状态 | S5.defer｜延期（2026-12-02）。委托人认定为非核心低频场景，暂缓首屏冷读回退追因和补验。测试台判定为失败 |
| 授权边界 | 2026-12-02 终稿确权并授权实施。现按委托人裁定归档，后续工作随恢复决定启动 |
| 验收 | SC-01 至 SC-08。最近结果见测试台 LTP r3 |

> **For agentic workers（开发授权之后）:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development（推荐）或 executing-plans。未获开发授权不得执行下列改代码步骤。

**Goal:** 让连接概览的库内表清单在命中成功快照或人工缓存时亚秒展开，普通 MySQL 手动冷读优先走 metadata channel。

**Architecture:** `handleLiveTables`／`readLiveTables` 对 `purpose=manual` 且无 refresh 时按内存缓存、合格快照、实际读库顺序取结果。普通 MySQL 手动冷读优先 `openMetadataChannel`，通道失败回退 `runSql`。后台 worker 沿用既有通道、队列及 `refresh=true` 实读。

**Tech Stack:** Fastify（`live-tables.ts`／`admin/live-discovery.ts`／`metadata-channel.ts`／`live-table-discovery.ts`）、React Query（既有 `LiveTableListCell`，原则上不改 UI 合同）、Docker demo lean。

## Global Constraints

- 主路径可用性优先：清单读失败须诚实；channel 失败回退 ktx。
- 验收本机 Docker lean；浏览器与 API 耗时分列。
- Spec 190 失败词表／满页 fail-closed／人工·自动分键／队列独立配额守恒。
- 导航不改；不交付感知开关 UI。
- 术语遵守 `webui/docs/00-product-terminology-standard.md`。
- 未获开发授权不得改运行代码。

---

## 目标

快照／内存暖展开 API p50≤300ms、listReady p50≤500ms；MySQL 冷路径 channel 优先＋本机冷 API p50≤2000ms；`refresh=1` 旁路快照；失败诚实；MCP 主路径仍可用。

## 开工前置

- 终稿确权 + 开发授权之后才可改运行代码。
- 验收：`demo:upgrade` healthy；至少一普通 MySQL 连接与 Schema。
- 页面可使用合并前或合并后的清单入口。若需后台快照，用现有配置 API 或夹具准备，REQ-0167 可以独立推进。
- 不改导航。

## 实施顺序（授权后）

1. **红灯夹具**：`readLiveTables`／provider 可注入 snapshot loader、metadata channel、runSql；断言顺序 mem→snapshot→live；`refresh=1` 跳过前两档；过期快照不采用；error 快照不采用。
2. **快照优先**：在 `handleLiveTables` 或 `readLiveTables` 实现成功快照短窗服务；标记 `servedFrom`（或 `_meta`）；不入探测队列。
3. **MySQL metadata 手动冷读**。在 `purpose=manual` 的普通 MySQL 读库分支选用 channel 与回退路径，SQL 对齐白名单。若复用共享 provider，由调用上下文显式传递并限制到 `manual`，共享默认通道保持既有行为。验证同一探测任务内回退、截止时间、连接释放与满页失败。
4. **回归**。复跑／扩展 `live-tables.test.ts`、`live-tables-wide-schema`、`continuous-discovery` 相关用例。核对同一 Schema 的手动与自动路径各自命中预期通道，worker 强制读库并推进快照，保留满页、失败词表、缓存和队列分键。
5. **API 文档**：若新增响应字段，同步 `webui/docs/03-api-spec.md`。
6. **浏览器验证**。用既有 `data-testid` 定位目标 Schema 的入口和展开区，按 [共同 listReady](../specs/lucy-20261202-continuous-discovery-webui-switch-spec.md#listready-共同判定) 分列耗时。SC-01～03 每个性能样本实际发出 API 请求，探针核对来源和连库次数。SC-07 单独记录失败结果。

## 主要文件

- Modify: `webui/server/live-tables.ts`（手动读取顺序及按 `purpose` 选择普通 MySQL 通道）
- Modify: `webui/server/admin/live-discovery.ts`（若入口层先短路）
- Modify: `webui/server/metadata-channel.ts`（白名单／语法对齐）
- Modify: `webui/server/live-table-discovery.ts`（只读加载成功快照辅助，若缺导出）
- Test: `webui/server/__tests__/live-tables.test.ts` 等
- Docs: `webui/docs/03-api-spec.md`（若有新字段）

## 验收

2026-12-02 工作树核对：手动读按内存缓存、成功快照、读库取结果。普通 MySQL 手动冷读优先使用 metadata channel，回退与首选通道共用 120 秒截止时间。API 返回 `servedFrom`，实际读库时可用 `readChannel` 区分通道。委托人反馈分轨评审问题已修正，合审通过。[读取实现](../../webui/server/live-tables.ts) · [接口入口](../../webui/server/admin/live-discovery.ts)

Spec SC-01～SC-08 对应 LTP-01～LTP-08，由本套件独立判定。入口与计数的 UI 合同由 REQ-0167 的 DWS-12 验收。

## 完成定义

- 快照暖与内存暖同时满足时延与「不连库」取证。
- MySQL 冷路径 channel 优先；回退可用；本机冷 API p50≤2000ms。
- `refresh=1` 强制读库，队列并发仍为 1，worker 保留既有自动通道并推进快照。
- 诚实失败与一次已授权问数成功。

## 风险

| 风险 | 缓解 |
|---|---|
| 快照略旧被当成实时 | TTL≤10min；`refresh=1`；感知推进 |
| metadata 白名单与 live SQL 不一致 | Spec 冻结对齐白名单或改 SQL；单测锁语句 |
| 共享 provider 让后台轮询误走新通道 | 按 `purpose` 隔离并用同一 Schema 对照测试 |
| 误提队列并发打挂库 | 本条禁止以提高并发冒充完成 |
| 远程 RTT 仍慢 | 验收钉本机 Docker；远程属环境 |

## 浏览器验证

- 路由：/connections
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7
- 证据：未执行

## 场景取证

全状态矩阵和冷读回退追因随本条延期。稳定页面样本和通道证据见 [LTP r2](../qa/uat/suites/live-tables-cold-read-perf/runs/2026-12-02-codex-ltp-r2.md)。隔离栈首屏对照、两次回退失败和诊断复测见 [LTP r3](../qa/uat/suites/live-tables-cold-read-perf/runs/2026-12-02-codex-ltp-r3.md)。恢复时沿用现行验收口径。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-02 | S1 草稿 Plan；配对 Spec v0.1-draft |
| v0.2-draft | 2026-12-02 | 对齐共用入口及 `listReady`，落实手动通道隔离及独立验收 |
| v1.0 | 2026-12-02 | 委托人确认终稿，同步 Spec S2 |
| — | 2026-12-02 | 委托人授予开发授权，同步 Spec S3 |
| — | 2026-12-02 | 实现落地并通过合审，同步 Spec S4｜待验收。UAT NOT RUN |
| — | 2026-12-02 | 委托人裁定暂缓首屏冷读回退追因和补验，同步 Spec X_DEF 并归档。 |

## 关联

- Spec：[lucy-20261202-live-tables-cold-read-perf-spec.md](../specs/lucy-20261202-live-tables-cold-read-perf-spec.md)
- UAT：[UAT-SUITE-LIVE-TABLES-COLD-READ-PERF](../qa/uat/suites/live-tables-cold-read-perf/suite.md)
- 需求：[REQ-0166](../backlog/entries/REQ-0166-live-tables-cold-read-perf.md)
