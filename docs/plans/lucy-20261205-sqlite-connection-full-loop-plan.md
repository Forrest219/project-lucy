# SQLite 通用数据连接全链路闭环与 `verified` 认证 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.2-draft** |
| 日期 / 功能编号 | 2026-12-05／**REQ-0191**（P0，0.40 核心·波次 4·连接闸，承接 `REQ-0190`） |
| 状态 | **S5｜SQLite 通用连接功能合同已收口**（2026-12-06，[收口记录](../reviews/2026-12-06-req0191-s5-closure-record.md)）。连接卡片只读徽标修复已合入 `lucy-v0.40`，D5 选项 A 冒烟改动已在独立候选提交 `f47fbcdb` 验证，[r4 复验](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-07-codex-sqlite-r4/report.md)已完成。验收判定见[测试台](../qa/uat/INDEX.md)。 |
| 授权边界 | 委托人 2026-12-05 明示开发授权；Task 1–5 已按 Spec 落地 |
| 验收 | Spec `SC-01`–`SC-12`；测试台 [`UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP`](../qa/uat/suites/sqlite-connection-full-loop/suite.md) |
| 关联 | [Spec](../specs/lucy-20261205-sqlite-connection-full-loop-spec.md) · [需求正文](../backlog/entries/REQ-0191-sqlite-connection-full-loop.md) · [总册 REQ-0190](../backlog/entries/REQ-0190-data-connections-verified-support.md) · [数据库支持矩阵](../governance/database-support-matrix.md) |

## 目标

在不修改上游 `@kaelio/ktx@0.16.0` 源码的前提下，补齐通用 SQLite 数据连接从路径沙箱校验（含相对路径临时绝对化探测）、强制只读、文件路径编辑、库内 Schema／表清单发现、持续感知、自动读取表结构与唯一裸表名契约（方案 A）到 ACL／行级策略／MCP 只读问数的完整闭环，并在隔离 Docker 环境中基于冻结样本真值产出可复跑实机 `verified` 证据。

## 开工前置

1. 完成 Spec `v0.2-draft` 复审终稿确权（含 F-01–F-13 修订及 F-04 方案 A 唯一裸表名契约）并取得委托人开发授权。
2. 只读核查当前容器镜像内 `@kaelio/ktx@0.16.0` SQLite 连接器对 `readonly: true` 与相对／绝对 `path` 的行为，确保无需改 KTX 源码即可稳定执行只读查询。
3. 确认 `REQ-0191` 已挂 `v0.40.0-scope.md` 波次 4、`docs/governance/e2e-ledger.md` §2，且 `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` 已同步登记 `docs/qa/uat/INDEX.md` 与 `docs/qa/uat/suite-faces.json`。

## 任务分解

### Task 1：SQLite 路径沙箱守卫、相对路径探测与只读守卫（TDD）

- **目标文件**：`webui/server/sqlite-path-guard.ts`（新增）、`webui/server/project.ts`、`webui/server/proxy/`（只读守卫）。
- 实现 `resolveSafeSqlitePath`：相对真实 `projectRoot` 解析并 `realpath` 校验、拒绝 `..` 与真实符号链接逃逸、扩展名白名单（`.sqlite`/`.sqlite3`/`.db`）、拒绝 `.ktx/`/`.ktx-ui/`/`webui/` 与 `LUCY_AUDIT_DB`、白名单目录校验（默认 `db/`、`data/`＋`LUCY_SQLITE_ALLOWED_DIRS`），返回 `{ persistedPath, probeAbsolutePath }`。
- 接入 `probeConnection`（临时 `ktx.yaml` 写 `probeAbsolutePath`）与 `createConnection`（真实 `ktx.yaml` 保留合法 `persistedPath` 并强制 `readonly: true`）；显式传 `readonly: false` 返回 `400 SQLITE_READONLY_REQUIRED`；路径违规返回 `400 SQLITE_PATH_FORBIDDEN`。
- 补强 MCP Proxy SQLite 只读守卫：剥离注释与字符串字面量、顶层 `;` 切句拒多语句、仅放行 `SELECT`／`EXPLAIN QUERY PLAN SELECT`／尾句 `SELECT` 的 `WITH`、拒绝 `WITH ... INSERT/UPDATE/DELETE`、赋值型 `PRAGMA`、`load_extension(...)` 与全部 DDL/DML/`ATTACH`/`DETACH`/`VACUUM`/`REINDEX`，返回 `SQLITE_READONLY_VIOLATION` 且审计记 `denied`。
- 编写单测覆盖合法相对路径探测、真实符号链接逃逸、敏感文件、显式 `readonly: false` 与各类写绕过拦截（SC-01、SC-02、SC-09）。

### Task 2：SQLite 路径编辑闭环与 `lucy-ops` 回归保护

- **目标文件**：`webui/server/project.ts`、`webui/server/routes/`（连接编辑路由）、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`。
- 扩展连接编辑接口与 `EditConnectionDialog` 支持非 `lucy-ops` SQLite 连接修改 `path`：请求体仅接受 `{ path, dryRun }`、不调用 `assertEndpointEditGate`，包含 dryRun diff、临时绝对路径连通测试、存在性检查、失败自动回滚、审计与 `executionRuntimePending`。
- 锁死 `lucy-ops` 回归测试：删除返回 `OPS_EVIDENCE_CONNECTION_PROTECTED`、编辑返回 `CONNECTION_ENDPOINT_FORBIDDEN`、审计库路径不变（SC-03、SC-07）。

### Task 3：SQLite 库内发现（`live-catalog`、`live-tables`、持续感知）

- **目标文件**：`webui/server/live-catalog.ts`、`webui/server/live-tables.ts`、`webui/server/admin/live-discovery.ts`、`webui/src/lib/liveCatalogEligibility.ts`。
- 仅针对 `driver === "sqlite"` 新增文件直读 `sqlite_master` 分支（不动 Spec 190 的 mysql／postgres 模板，不开放 SQL Server／Oracle）。
- 实现 SQLite `listLiveSchemas`（返回 `main` 与用户表／视图总数，排除 `sqlite_%`；非 `main` 返回 `SCHEMA_NOT_FOUND`）与 `readLiveTables`（返回表与视图清单，视图不默认启用），使 `table-diff`、`table-structure-diff` 与持续感知全链可用（SC-04）。

### Task 4：SQLite 自动读取表结构与方案 A 唯一裸表名契约

- **目标文件**：`webui/server/schema-structure.ts`、`webui/server/enabled-tables.ts`、`webui/src/lib/setupAssistant.ts`。
- `canRead` 与 `canReadDatabaseStructure` 放行 `sqlite`。
- 实现 SQLite `list-names`、`per-table`、`schema-wide` 元数据读取（`better-sqlite3` `readonly: true, fileMustExist: true` 短生命周期打开并关闭，读 `sqlite_master` + `PRAGMA table_info`；非 `main` 返回 `SCHEMA_NOT_FOUND`）。
- 落地 D5 方案 A：① `buildMinimalSchemaManifest` 对 `driver === "sqlite"` 的 `table:` 只写裸表名（禁止 `main.<裸表名>`）；② `webui/server/enabled-tables.ts` 中 `validateEnabledTables` 针对 `driver === "sqlite"` 放行合法单段安全标识符并严格校验 `scanned.has(table)`；③ `removeSchemaFromConnectionNode` 在 `driver === "sqlite"` 且移除 `main` 时清空裸名 `enabled_tables`；④ 补单测验证 `acl.ts` `isInEnabledTableRange` 与 `planEnabledTablesMigration` 幂等全绿（SC-05、SC-06）。

### Task 5：WebUI 新建／向导／连接概览适配与单测

- **目标文件**：`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`、`webui/src/__tests__/connection-overview.test.tsx`、`webui/src/__tests__/setup-assistant.test.tsx`。
- 移除前端对 SQLite 硬编码 `readonly: false`，不提供取消只读勾选，统一展示固定态「预期只读」及受控目录与扩展名提示。
- 更新 `connection-overview.test.tsx` 原 L2083 断言（SQLite 现已支持「从数据库读取表结构」按钮），补齐路径错误提示、路径编辑与空库 0 表提示组件测试；确保所有技术标识具 `translate="no"` 与 `notranslate`（SC-01、SC-03、SC-05、SC-11）。

### Task 6：冻结样本夹具、可复跑冒烟、UAT 取证与支持矩阵更新

- **目标文件**：`scripts/smoke/p0-sqlite-demo-smoke.mjs`（新增）、`package.json`（新增 `smoke:p0:sqlite-demo`）、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`。
- 构建确定性只读冻结样本 `data/sqlite-demo-fixture.sqlite`（`orders` 6 行总额 `600`、`East` 3 行总额 `300`；`people` 3 行；启动前一次性生成并记 SHA-256，严禁自插自查）。
- 在隔离 Docker 栈执行 `npm run smoke:p0:sqlite-demo` 与前台浏览器 UAT（`SQLITE-R0`–`SQLITE-07`）并落盘跑次报告 → 更新 `database-support-matrix.md`、`data-sources.html` 与 `version-matrix.md` §4（仅更新证据命令指针，状态单一真源维持指向支持矩阵）→ 执行 `SQLITE-08` 核验矩阵指针 → 整体判 PASS（解除循环依赖，SC-08–SC-12）。

## 浏览器验证

- 路由：/connections
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：未执行

## 验收

- Spec `SC-01`–`SC-12` 全部有自动化单测、隔离 Docker 冻结样本实机冒烟（`npm run smoke:p0:sqlite-demo`）与真实前台 Chrome 1920×1080（浏览器与 API 耗时分列）验收证据，记入 `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` 跑次。
- `npm run typecheck`、`npm run lint:terminology`、`npm run lint:design-system`、`npm run lint:spec-docs`、`npm run lint:uat-verdict`、`npm run lint:e2e-ledger` 针对本套件相关检查全绿。
## 开发与验证进度

[r4 报告](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-07-codex-sqlite-r4/report.md)已记录 `/connections` 的前台 Chrome 1920×1080 跑次和分列计时。上方证据字段用于设计合同 E1–E8 的逐项归档。

| 项目 | 已完成 | r4 复验结果 |
|---|---|---|
| Task 1–6 | SQLite 通用连接实现 `3c4e2344`、评审加固 `98cc2e61`、冒烟请求形状修正 `a516fa62` 均已合入。2026-12-06 [r3](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-cursor-sqlite-r3/report.md) 覆盖隔离 Docker、前台 Chrome 与纯 MCP，冒烟两次退出 0。 | r4 已用锁定提交和镜像摘要的干净 Docker 候选复验。 |
| `SQLITE-02` 只读徽标 | 共享连接卡片改动 `764eaa07` 已随 `61126d37` 合入，本地工作区已补 SQLite 徽标回归测试。 | r4 前台卡片显示「预期只读」，浏览器 13911 ms，创建 API 13163 ms。 |
| `SQLITE-06` 纯明细 | 已按 D5 选项 A 更新冒烟。语义 overlay 写入权威内容根，同步索引后核对新代为 `OPEN`，并检查无 `measures` 的订单 6 行、人员 3 行和 East 限权 3 行。 | r4 独立纯 MCP 和冒烟均通过，订单／人员明细为 6／3 行，East 限权明细为 3 行。 |

2026-12-07 在 `webui/` 运行 `npm test -- src/__tests__/connection-overview.test.tsx server/__tests__/sqlite-detail-grain-publish.test.ts`，两个文件共 76 项通过。严格验收步骤见 [UAT 套件](../qa/uat/suites/sqlite-connection-full-loop/suite.md#严格-pass-复验)，现行判定见[测试台](../qa/uat/INDEX.md)。

## 完成定义

功能合同已按 r3 证据登记 `S5`。0.40 连接闸的 SQLite 项以干净 Docker 候选完成 `SQLITE-R0`–`SQLITE-08`、支持矩阵指向新跑次、测试台登记严格 `PASS` 为完成条件。

## 风险

| 风险 | 缓解 |
|---|---|
| `enabled_tables` 在 SQLite 上采用裸表名，需确保所有按 `schema.` 前缀裁剪或校验的代码路径同步适配 | Task 4 在 `enabled-tables.ts` 同时补齐 `validateEnabledTables`（SQLite 单段白名单）与 `removeSchemaFromConnectionNode`（移除 `main` 清空裸名），并用单测与 Docker MCP 实跑双验 `acl.ts` `isInEnabledTableRange` 与 `planEnabledTablesMigration` 幂等 |
| SQLite 文件被 `better-sqlite3`（元数据时）与 KTX 执行进程并发读取引发锁竞争 | 元数据读取强制以 `readonly: true`、`fileMustExist: true` 短生命周期打开并立即关闭，不写入 WAL/journal |
| `probeConnection` 在临时目录执行导致相对路径解析失败 | Task 1 明确真实 `ktx.yaml` 保留合法相对路径，仅临时探测 `ktx.yaml` 写入已过沙箱的绝对路径，并用相对路径 `data/app.sqlite` 单测与 UAT 双验 |
