# Hive 数据连接管理面接入与 Docker 实机 `verified` 认证 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1-draft** |
| 日期 / 功能编号 | 2026-12-06／**REQ-0197**（P0，0.40 核心·波次 4·连接闸，承接 `REQ-0190` W4-4 与 L25-10） |
| 状态 | S1｜v0.1-draft。草案；终稿未确权；未获开发授权；测试台 `NOT RUN`（`UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` 已登记）；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 草案；终稿未确权；未获开发授权，禁止修改运行代码 |
| 验收 | Spec `SC-01`–`SC-12`；测试台 [`UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP`](../qa/uat/suites/hive-connection-verified-full-loop/suite.md) |
| 关联 | [Spec](../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md) · [需求正文](../backlog/entries/REQ-0197-hive-connection-verified-full-loop.md) · [上游执行侧 Spec](../specs/lucy-20261030-hive-query-execution-spec.md) · [总册 REQ-0190](../backlog/entries/REQ-0190-data-connections-verified-support.md) · [数据库支持矩阵](../governance/database-support-matrix.md) |

## 目标

在不回开既有 Hive 编译侧与执行侧 Wave A 出口、不修改 `@kaelio/ktx` 源码且不污染 `ktx.yaml` 的前提下，补齐 `/connections` 管理面对 Hive（HiveServer2）的新建／编辑／连通探测／分区画像展示与采集闭环，搭建隔离 Docker HiveServer2 冻结样本夹具与可复跑 `smoke:p0:hive-demo`，在真实 HS2 上完成分区门禁、ACL／行策略与类型保真端到端实机验证，使 Hive 在 `database-support-matrix.md` 由 `planned` 晋级 `verified`。

## 开工前置

1. 完成 Spec `v0.1-draft` 评审与委托人终稿确权并取得开发授权。
2. 只读核查当前 `webui/server/hive/*`（`jdbc-worker.ts`、`partition-profile.ts`、`config.ts`、`proxy-hook.ts`）与 `webui/server/admin/routes/hive.ts` 现有接口能力及容器内 JRE／Hive JDBC 驱动就绪状态。
3. 确认 `REQ-0197` 已挂 `v0.40.0-scope.md` 波次 4 与连接闸目标矩阵、`docs/governance/e2e-ledger.md` §2，且 `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` 已同步登记 `docs/qa/uat/INDEX.md` 与 `docs/qa/uat/suite-faces.json`。

## 任务分解

### Task 1：管理 API 完善与真实 HS2 连通／元数据采集联调（TDD）

- **目标文件**：`webui/server/admin/routes/hive.ts`、`webui/server/hive/config.ts`、`webui/server/hive/jdbc-worker.ts`、`webui/server/hive/partition-profile.ts`。
- 补齐 Hive 连接新建／编辑（含 dryRun diff、HS2 连通探测、失败自动回滚、配置审计）、受管参数校验（拒自定义 JDBC URL／JAR／写模式）、凭据引用隔离（零写入 `ktx.yaml`、编译进程零凭据）。
- 打通真实 HS2 元数据与有序分区画像采集（`partitioned`／`unpartitioned`／`unknown` 三态）并写入语义资产与 `lucy_catalog` 披露（SC-01、SC-02、SC-03、SC-05）。

### Task 2：WebUI `/connections` 管理面 Hive 接入与单测

- **目标文件**：`webui/src/lib/connectionId.ts`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx` 及组件单测。
- 在 `/connections` 接入 `Hive（HiveServer2）` 新建与编辑表单（默认端口 `10000`，固定态「预期只读」），调用 `/api/admin/hive/*` 路由（与 KTX 连接配置隔离）。
- 在连接卡片与表清单中展示分区状态三态与有序分区键（`dt, region`），异常表清晰标注 `unknown` 原因；全部技术标识加 `translate="no"` 与 `notranslate`（SC-01、SC-04、SC-11）。

### Task 3：真实 HS2 执行链、分区门禁与类型保真集成验证

- **目标文件**：`webui/server/hive/pipeline.ts`、`webui/server/hive/partition-gate.ts`、`webui/server/hive/proxy-hook.ts` 及集成单测。
- 核对真实 HS2 JDBC 返回类型映射（`DECIMAL(18,2)`、`BIGINT > 2^53` 严格保真字符串）、`lucy_explain_query` 零 JDBC 执行、以及分区谓词门禁与 Row Policy 合取在真实 HS2 返回结果上的端到端一致性（SC-06、SC-07、SC-08、SC-09）。

### Task 4：隔离 Docker HiveServer2 冻结样本夹具、冒烟脚本、UAT 取证与矩阵晋级 `verified`

- **目标文件**：`deploy/compose/docker-compose.hive-demo.yml`（新增）、`scripts/smoke/p0-hive-demo-smoke.mjs`（新增）、`package.json`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`。
- 构建确定性 HiveServer2 容器夹具（冻结样本：二级分区表 `orders_part(dt, region)` 6 行含 `order_id=9007199254740993` 与 `DECIMAL(18,2)` 金额＋非分区表 `people_dim` 3 行；严禁自插自查、严禁 Doris 冒充）。
- 跑通 `npm run smoke:p0:hive-demo` 与前台 Chrome UAT（`HIVE-R0`–`HIVE-07`）并落盘跑次报告 → 更新支持矩阵（移入 §3 由 `planned` 晋级 `verified`）、用户手册与 `version-matrix.md` §4 → 执行 `HIVE-08` 核验矩阵指针后整体判 PASS（SC-10、SC-11、SC-12）。

## 浏览器验证

- 路由：/connections
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：未执行

## 验收

- Spec `SC-01`–`SC-12` 全部有自动化单测、隔离 Docker HS2 冻结样本冒烟（`npm run smoke:p0:hive-demo`）与真实前台 Chrome 1920×1080（浏览器与 API 耗时分列）验收证据，记入 `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` 跑次。
- `npm run typecheck`、`npm run lint:terminology`、`npm run lint:design-system`、`npm run lint:spec-docs`、`npm run lint:uat-verdict`、`npm run lint:e2e-ledger` 全绿。

## 完成定义

Spec 终稿确权 → 开发授权 → Task 1–4 实施与单测全绿 → 隔离 Docker HS2 `smoke:p0:hive-demo` 与 `HIVE-R0`–`HIVE-07`（含真实前台浏览器与分列计时）全必做通过并落盘跑次报告 → 更新 `database-support-matrix.md` 晋级 `verified` 与 `version-matrix.md` §4 指针 → `HIVE-08` 核验矩阵指针后整体宣告 `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` PASS → 委托人验收与功能合同收口（S5）。

## 风险

| 风险 | 缓解 |
|---|---|
| 真实 HiveServer2 容器启动较慢或内存占用偏高（尤其 arm64 宿主） | Compose 选用官方轻量 `apache/hive:4.x` standalone HS2（内置 Derby metastore），配置明确 healthcheck 与合理 start_period，避免启动竞态 |
| Lucy 主镜像若未预置 JRE 或 Hive JDBC 驱动可能导致实机 JDBC Worker 不可用 | Task 1 优先检查运行镜像内 JRE 与 Hive JDBC JAR 就绪状态，必要时纳入构建层依赖并保持零修改 KTX 源码 |
| `hive-connections.yaml` 与 `ktx.yaml` 双配置文件易导致 `/connections` 列表合并状态漂移 | 统一由服务端连接聚合层按来源标注 `source: "hive"` 并在写后同步刷新目录与审计，绝不把 Hive 写进 `ktx.yaml` |
