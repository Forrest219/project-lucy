# 渐进开放 KTX 已内置分析型连接器（ClickHouse / DuckDB）与 `verified` 认证 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.2-draft** |
| 日期 / 功能编号 | 2026-12-06／**REQ-0115**（P0，0.40 核心·波次 4·连接闸，承接 `REQ-0190` W4-2） |
| 状态 | S1｜v0.2-draft。草案；终稿未确权；未获开发授权；测试台 `NOT RUN`（`UAT-SUITE-ANALYTICAL-CONNECTORS` 已登记）；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 草案；终稿未确权；未获开发授权，禁止修改运行代码 |
| 验收 | Spec `SC-01`–`SC-12`；测试台 [`UAT-SUITE-ANALYTICAL-CONNECTORS`](../qa/uat/suites/analytical-connectors-full-loop/suite.md) |
| 关联 | [Spec](../specs/lucy-20261126-ktx-analytical-connectors-rollout-spec.md) · [总册 REQ-0190](../backlog/entries/REQ-0190-data-connections-verified-support.md) · [数据库支持矩阵](../governance/database-support-matrix.md) · [标杆参考 REQ-0191](../specs/lucy-20261205-sqlite-connection-full-loop-spec.md) |

## 目标

在不修改上游 `@kaelio/ktx@0.16.0` 源码的前提下，将 KTX 已内置的 `clickhouse` 与 `duckdb` 驱动安全开放至 Lucy 服务端、WebUI `/connections` 表单与 MCP 运行时，补齐 DuckDB 路径沙箱、双引擎强制只读与语句守卫、库内发现、自动读取表结构、隔离 Docker 冻结样本夹具与可复跑冒烟，使两类分析型引擎在 `database-support-matrix.md` 正式晋级 `verified`。

## 开工前置

1. 完成 Spec `v0.2-draft` 评审与委托人终稿确权并取得开发授权。
2. 只读核查当前容器镜像内 `@kaelio/ktx@0.16.0` `dist/connectors/clickhouse/` 与 `dist/connectors/duckdb/` 的连接参数、原生依赖（`amd64`/`arm64`）、物理表名契约（DuckDB `main.table` vs 裸表名）与只读超时行为，确认无需上游改码。
3. 确认 `REQ-0115` 已挂 `v0.40.0-scope.md` 波次 4 与连接闸目标矩阵、`docs/governance/e2e-ledger.md` §2，且 `UAT-SUITE-ANALYTICAL-CONNECTORS` 已同步登记 `docs/qa/uat/INDEX.md` 与 `docs/qa/uat/suite-faces.json`。

## 任务分解

### Task 1：KTX 驱动兼容探测与原生依赖确认（TDD 前置）

- 在隔离容器内核对 `clickhouse`（HTTP/HTTPS 端口 `8123`）与 `duckdb`（原生二进制与 `READ_ONLY` 标志）在 `testConnection`、`ingest` 与 `query` 下的真实表现，锁定 DuckDB 物理表名契约。
- 若存在类似 StarRocks 的方言兼容问题或容器原生依赖缺口，设计 Lucy 侧构建层补丁并写入支持矩阵 §4。

### Task 2：服务端类型注册、DuckDB 路径沙箱、连接编辑与只读守卫（TDD）

- **目标文件**：`webui/server/sqlite-path-guard.ts`（泛化为本地文件数据库路径守卫）、`webui/server/project.ts`、`webui/server/routes/`、`webui/server/proxy/`。
- 注册 `clickhouse` 与 `duckdb`；服务端强制 `readonly: true`（显式 `readonly: false` 返回 `400`）。
- 为 DuckDB 接入路径沙箱（`.duckdb`/`.db`、相对真实 `projectRoot` 解析、`realpath` 防符号链接逃逸、临时探测绝对化、错误码 `DUCKDB_PATH_FORBIDDEN`）与 `{ path, dryRun }` 路径编辑回滚链路。
- 补齐 MCP Proxy 双引擎只读语句守卫（剥离注释与字面量、顶层分号拒多语句，拦截 DuckDB `ATTACH`/`COPY`/`INSTALL`/`LOAD`/DML/DDL 与 ClickHouse DML/DDL/`SYSTEM`/`KILL`），审计记 `denied`（SC-01、SC-02、SC-03、SC-09）。

### Task 3：库内发现（`live-catalog`／`live-tables`）与自动读取表结构（`schema-structure`／`enabled-tables`）

- **目标文件**：`webui/server/live-catalog.ts`、`webui/server/live-tables.ts`、`webui/server/schema-structure.ts`、`webui/server/enabled-tables.ts`、`webui/server/admin/live-discovery.ts`、`webui/src/lib/liveCatalogEligibility.ts`、`webui/src/lib/setupAssistant.ts`。
- ClickHouse 走 `system.databases`／`system.tables`／`system.columns`（排除系统库）；DuckDB 走只读短连接查 `information_schema` 并立即关闭。
- 对齐 `enabled-tables.ts` 与 `acl.ts` `isInEnabledTableRange` 物理表名校验，打通持续感知、`table-diff` 与「从数据库读取表结构」（SC-04、SC-05、SC-06）。

### Task 4：WebUI 新建／向导／编辑／概览适配与单测

- **目标文件**：`webui/src/lib/connectionId.ts`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx` 及对应组件单测。
- `DATABASE_TYPES` 注册 `clickhouse`（默认端口 `8123`）与 `duckdb`（`isFileBased: true`）；统一固定态「预期只读」；技术标识添加 `translate="no"` 与 `notranslate`；补齐单测覆盖 E1–E8（SC-01、SC-03、SC-11）。

### Task 5：冻结样本夹具、双冒烟脚本、UAT 取证与支持矩阵晋级 `verified`

- **目标文件**：`deploy/compose/docker-compose.analytical-demo.yml`（新增）、`scripts/smoke/p0-clickhouse-demo-smoke.mjs`（新增）、`scripts/smoke/p0-duckdb-demo-smoke.mjs`（新增）、`package.json`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`。
- 构建同构冻结只读样本（`orders` 6 行总额 `600`／`East` 3 行总额 `300`、`people` 3 行；DuckDB 样本记 SHA-256，严禁自插自查）。
- 在隔离 Docker 栈跑通 `smoke:p0:clickhouse-demo` 与 `smoke:p0:duckdb-demo`，执行前台 Chrome UAT（`ANA-R0`–`ANA-07`）并落盘跑次报告 → 更新支持矩阵（移入 §3 晋级 `verified`）、用户手册与 `version-matrix.md` §4 → 执行 `ANA-08` 核验矩阵指针后整体判 PASS（SC-07–SC-12）。

## 浏览器验证

- 路由：/connections
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：未执行

## 验收

- Spec `SC-01`–`SC-12` 全部有自动化单测、隔离 Docker 冻结样本冒烟（`smoke:p0:clickhouse-demo`、`smoke:p0:duckdb-demo`）与真实前台 Chrome 1920×1080（浏览器与 API 耗时分列）证据，记入 `UAT-SUITE-ANALYTICAL-CONNECTORS` 跑次。
- `npm run typecheck`、`npm run lint:terminology`、`npm run lint:design-system`、`npm run lint:spec-docs`、`npm run lint:uat-verdict`、`npm run lint:e2e-ledger` 全绿。

## 完成定义

Spec 终稿确权 → 开发授权 → Task 1–5 实施与单测全绿 → 隔离 Docker 双冒烟与 `ANA-R0`–`ANA-07`（含真实前台浏览器与分列计时）全必做通过并落盘跑次报告 → 更新 `database-support-matrix.md` 晋级 `verified` 与 `version-matrix.md` §4 指针 → `ANA-08` 核验矩阵指针后整体宣告 `UAT-SUITE-ANALYTICAL-CONNECTORS` PASS → 委托人验收与功能合同收口（S5）。

## 风险

| 风险 | 缓解 |
|---|---|
| KTX `0.16.0` 的 `duckdb` 原生二进制绑定在容器 `linux/amd64` 或 `arm64` 下缺失或加载失败 | Task 1 优先在隔离容器验证 `node` 加载 `duckdb` 原生模块，必要时在 `Dockerfile` 补齐运行库并走构建检查 |
| DuckDB 文件被元数据读取进程与 KTX 执行进程并发打开引发锁冲突 | 元数据读取强制以只读短生命周期打开并立即关闭，执行层固定 `READ_ONLY` 模式，复用单实例单副本边界 |
| ClickHouse 在 HTTPS 或方言差异下 `testConnection`／`ingest` 异常 | 首期限定单节点 HTTP/HTTPS 标准端口，Task 1 实测确认并把任何方言兼容收口到 Lucy 构建层，写入支持矩阵 §4 |
