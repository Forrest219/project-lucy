# Hive 数据连接管理面接入与 Docker 实机 `verified` 认证 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v1.5** |
| 日期 / 功能编号 | 2026-12-06／**REQ-0197**（P1，冻结，暂不推进；原 `v0.45.0`，2026-12-27 委托人指示冻结） |
| 状态 | S3｜v1.5；冻结，暂不推进。2026-12-27 委托人指示冻结本 Spec，正式 UAT、矩阵晋级与收口暂停。2026-12-07 代码已提前合入 `lucy-v0.40`（`dd28cea5`），已合入代码保留。测试台 `NOT RUN`；支持矩阵 `planned`；功能合同未收口。重启须委托人重新明示 |
| 授权边界 | 2026-12-06 已获开发授权。2026-12-07 委托人批准 REQ-0197 本次提前合入，范围仅限代码集成。2026-12-08 委托人授权将本条移至 `v0.45.0` 上线，不再要求 `0.40` 上线及阻断 `REQ-0190`。2026-12-27 委托人指示冻结本条，暂不推进正式 UAT、矩阵晋级与收口；已合入代码保留；不新开运行代码改动。 |
| 验收 | Spec `SC-01`–`SC-12`；测试台 [`UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP`](../qa/uat/suites/hive-connection-verified-full-loop/suite.md) |
| 关联 | [Spec](../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md) · [交叉审阅报告](../reviews/2026-12-06-req0197-hive-connection-cross-review.md) · [需求正文](../backlog/entries/REQ-0197-hive-connection-verified-full-loop.md) · [上游执行侧 Spec](../specs/lucy-20261030-hive-query-execution-spec.md) · [总册 REQ-0190](../backlog/entries/REQ-0190-data-connections-verified-support.md) · [数据库支持矩阵](../governance/database-support-matrix.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.5 | 2026-12-27 委托人指示冻结本条，暂不推进。同步 Spec v1.5、常青池目标版本 `—` 及 `v0.45.0` 范围单解绑。已合入代码保留；测试台仍 `NOT RUN`。 |
| v1.4 | 2026-12-08 依委托人授权将 `REQ-0197` 目标版本由 `v0.40.0` 移至 `v0.45.0` 上线，不再要求 `0.40` 上线及阻断 `0.40` 连接闸；同步更新 Spec v1.4、常青池及发版范围单。 |
| v1.3 | 2026-12-07 落实 HIVE-05⑤及 D-E 裁定，补齐 Task 3／4 正文与排练出口。正式候选拓扑仍留 Phase 3 裁定。 |
| v1.2 | 2026-12-07 接手复核：Task 2 目标文件与关键改动对齐 `HiveConnectionDrawer`／`HiveCardProbe`／`requestConfirm` 现实现；开工前置 1 的陈旧版本快照改为现值；Task 4 另增（排练候选前）：把 `inbox/` 内的夹具配置脚本入库为 `examples/hive-demo/provision`、冒烟自包含化并补窗口／DML／`unknown`／审计断言，再做一次非正式排练候选（不登记、不合入、与批 1／2A 容器错峰）；Task 3 批次出口的跨进程撤权证据按候选实际拓扑（单体／分进程）条件式取证。 |
| v1.1 | 2026-12-07 核对 `61126d37`、测试台和支持矩阵，补齐 S3 至 S5 的实施顺序、跨进程验收、候选隔离与收口交接。 |
| v1.0 | 2026-12-06 **终稿确权（S2）**：同步配对 Spec `v1.0` 定稿，未获开发授权前禁改运行代码。 |
| v0.2-draft | 2026-12-06 按交叉审阅报告（F-01–F-09）与委托人四项裁决修订：明确内置受管 Node.js HS2 Thrift/TCLIService Worker（零 JRE）及 0.5 天真机协议核验门槛；将「写隔离、读统一」共享层改造（`project.ts`/`index.ts`/`semantic-assets.ts`/`source-closure.ts`/`acl.ts`/`row-policy-capability.ts`/`mcp-proxy.ts`）、`partition-gate.ts` 三项定向修补、`.lucy/hive-secrets/` 独立凭据托管、5 项术语主表补录、连接删除闭环及无下划线 Docker 网络与本地聚合引擎配置逐项拆入 Task 1–4。 |
| v0.1-draft | 2026-12-06 初稿落盘。 |

## 目标

在不回开既有 Hive 编译侧与执行侧 Wave A 出口、不修改 `@kaelio/ktx` 源码、不污染 `ktx.yaml` 且不向基础镜像引入 JRE 的前提下，将 Hive 打造为 Lucy 原生支持对象：实现内置受管 Node.js HS2 Thrift/TCLIService Worker、打通「写隔离、读统一」全链路管理面与 MCP 准入／发现、补齐 `/connections` 新建／编辑／删除／连通探测／分区画像展示与采集闭环、修补 `partition-gate.ts` 三项真实缺陷并装配生产期代理上下文、搭建隔离 Docker HiveServer2 冻结样本夹具与可复跑 `smoke:p0:hive-demo`，在真实 HS2 上完成端到端实机验证，使 Hive 在 `database-support-matrix.md` 从 §3.1 移入 §3 并由 `planned` 晋级 `verified`（对外口径诚实标注认证范围边界）。

## 开工前置

1. 以 Spec 头部「阶段／状态」和测试台为现值。2026-12-06 已获开发授权，`6f513471` 已合入 Worker 三件套与 `hive-driver@1.0.1`。在 `61126d37` 工作区复跑了 Worker、协议、Wave A 执行链和配置共 69 项测试，全部通过。完整 Hive 套件仍为 `NOT RUN`，支持矩阵为 `planned`。现行状态以 Spec v1.5 为准：2026-12-27 委托人指示冻结，暂不推进。 [Spec](../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md) · [测试台](../qa/uat/INDEX.md) · [数据库支持矩阵](../governance/database-support-matrix.md)
2. 沿用已完成的真机协议核验结论（Node.js 路线 GO）。默认基线为 binary＋SASL PLAIN，HTTP 空密码会返回 401，`nosasl` 使用对应服务端认证配置。协议探测已确认元数据 RPC 和原始列数据保真，同时留下 one-shot Worker 的取消竞态。建夹具时把复跑所需的确认结果纳入正式跑次，按实际认证模式记录证据。 [Spec 变更记录](../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md#changelog)
3. 从 `lucy-v0.40` 干净基线开独立分支和工作树，记录基线 SHA。先做 Task 4 的真实 HS2 夹具预检和 Task 1 的路由、凭据与三态采集，随后接 Task 2 前端及 Task 3 执行链。Phase 3 按正式候选实际拓扑裁定撤权取证范围。分进程预演使用 `REQ-0171` 候选的 UDS 代次同步与 WAL 写运行态。批 2A 的统一候选与判定按原计划执行。此次 Hive 代码提前合入已获单独批准，批 2A 继续使用原先固定的候选，不换用合入后的主线。 [0.40 S5 批次计划](../roadmap/lucy-20261206-v040-s5-batch-plan.md) · [测试台](../qa/uat/INDEX.md)

## 任务分解

### Task 1：受管 Node.js HS2 Thrift Worker、配置／凭据托管、元数据采集与「写隔离、读统一」共享层（TDD）

- **目标文件**：复用 `webui/server/hive/hs2-worker.ts`、`hs2-worker-child.ts`、`hs2-protocol.ts`；扩展 `webui/server/hive/config.ts`、`webui/server/hive/partition-profile.ts`、`webui/server/hive/source-closure.ts`、`webui/server/admin/routes/hive.ts`、`webui/server/project.ts`、`webui/server/index.ts` 和 `webui/server/semantic-assets.ts`。
- **关键改动**：
  1. 将现有 Worker 绑定到具体 Hive 连接，完成探测、元数据和查询消费者接线。补测请求进行中取消、已完成与取消竞态、超时强杀及子进程收尾。据实记录取消终态，保持 `DECIMAL`／`BIGINT` 字符串保真和镜像零 JRE。
  2. 对齐 `config.ts` 严格 Schema 与 2–64 字符 ID 规则；新增 `<projectRoot>/.lucy/hive-secrets/<connId>-password`（`0700/0600`）原子凭据读写与删除清理（`hive-connections.yaml` 仅落 `password_ref: secret://hive/<connId>/password`，编译进程零访问）。
  3. 扩展 `admin/routes/hive.ts`：`POST /api/admin/hive/connections/probe`、`POST /api/admin/hive/connections/:id/test`、`POST /api/admin/hive/connections/:id/sync-metadata`、`POST /api/admin/hive/connections` 的 `dryRun: true` diff 预览与编辑失败原子回滚、以及 `DELETE` 联动清理凭据。
  4. 在 `partition-profile.ts` 实现 Thrift 元数据 RPC ＋ `DESCRIBE FORMATTED` 状态机解析器（兼容 Hive 3.x/4.x，单表异常隔离严格落 `unknown`），并在 `source-closure.ts` 的 `HiveManifestEntry` 正式承载 `partition_keys`。
  5. 实施「写隔离、读统一」：`mergeUnifiedConnections()` 接入 `project.ts`（`/api/project`、`/api/connections`）与 `semantic-assets.ts`；`PUT /api/connections/:connId/enabled-tables` 按 `origin === "hive"` 校验 `database.table` 并原子写回 `hive-connections.yaml`（`SC-01`、`SC-02`、`SC-03`、`SC-04`）。
- **批次出口**：先在 `p1-hive-routes.test.ts`、`p1-hive-config.test.ts`、`p1-hive-source-closure.test.ts`、`hs2-worker.test.ts` 落失败断言，再接实现复跑。重点验证探测失败、凭据或配置写入失败及并发编辑后配置和凭据一致，`dryRun` 零写入，以及单表元数据异常时其余表仍可发现。

### Task 2：术语登记与 WebUI `/connections` 原生 Hive 管理面接入（TDD）

- **目标文件**：`webui/docs/00-product-terminology-standard.md`、`webui/src/lib/connectionId.ts`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/connections/HiveConnectionDrawer.tsx`、`webui/src/components/connections/HiveCardProbe.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx` 及组件单测。
- **关键改动**：
  1. 先将 5 项 Hive 术语（`Hive Table Partition`、`Partition Key`、`Partition Bound`、`Partition Predicate Gate`、`Hive JDBC Worker`）补录至 `webui/docs/00-product-terminology-standard.md` 主表；在 `connectionId.ts` 的 `DATABASE_TYPES` 新增 `hive`（默认端口 `10000`）。
  2. 在 `CreateConnectionDrawer`（选 Hive 后进入）、`HiveConnectionDrawer`（新建／编辑共用）与 `ConnectionOverview` 按 `origin === "hive"` 原生接入 Hive 新建（支持 `none`/`nosasl`/`ldap`，标注 `HIV25` 专网认证）、编辑（`dryRun` diff ＋探测回滚）、删除（`requestConfirm` 确认并清理凭据）、卡片按需连通测试（页面加载不探测）、分区画像同步与表清单展示（固定态「预期只读」）。
  3. 在卡片与表清单直观呈现 `partitioned`（含有序分区键 `dt, region`）、`unpartitioned` 与 `unknown` 拒绝原因，直达统一「维护启用表范围」；涉及浮层遵循 `15-components-overlay.md` Radix 规范，所有技术标识加 `translate="no"` 与 `notranslate`（`SC-01`、`SC-02`、`SC-04`、`SC-11`）。
- **批次出口**：复用现有 `/connections` 与 `components/ui` 原语，在 `webui/src/__tests__/connection-overview.test.tsx` 补回归。用真实前台浏览器先走一次新建、编辑失败回滚、分区画像、启用表、删除，并分列记录浏览器就绪与 API 耗时。 [页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md)

### Task 3：MCP 代理统一准入、生产期上下文装配与 `partition-gate.ts` 三项定向修补（TDD）

- **目标文件**：`webui/server/hive/partition-gate.ts`、`webui/server/hive/pipeline.ts`、`webui/server/hive/proxy-hook.ts`、`webui/server/hive/mcp-bridge.ts`、`webui/server/proxy/acl.ts`、`webui/server/proxy/row-policy-capability.ts`、`webui/server/proxy/mcp-proxy.ts` 及集成单测。
- **关键改动**：
  1. `acl.ts`（`PolicySnapshot`、`effectivePermissions`、`lucyCatalog`）、`row-policy-capability.ts` 与 `mcp-proxy.ts`（`connection_list`）接入统一连接读视图；`lucy_catalog` 经 `hiveDiscoveryFromProfiles()` 输出授权 Hive 表的 `partitionStatus` 与有序 `partitionKeys`；打通控制面（`:5174`）变更 `hive-connections.yaml`／`enabled_tables`／分区画像（含降级 `unknown`）向独立数据面（`:7879`，对齐 `REQ-0171`）的 UDS 代次同步与 `authorization-barrier` 在途撤权拦截。
  2. `mcp-proxy.ts` 启动期正式调用 `registerHiveProxyExecutionContext()`，串联 `source-closure.ts` → `row-policy.ts` → `compile-bridge.ts`（`dialect=hive`，零凭据）→ `ast-check.ts` → `partition-gate.ts` → 受管 Node.js HS2 Thrift Worker。
  3. 对 `partition-gate.ts` 实施 3 项必做修补：① 独立核验 Agent 原始请求分区谓词，严防 Row Policy 命中 `p1`/`p2` 代偿分区边界或扭曲拒绝码；② 补齐 `p >= const1 AND p <= const2` 双边闭区间规范化；③ 按物理表别名/作用域绑定聚合前谓词。验证 `SC-05`、`SC-06`、`SC-07`、`SC-08`、`SC-09` 及全部精确稳定拒绝码与 KTX 回归零退化。
- **批次出口**：先在 `hq-hive-execution.test.ts` 和现有 `p1-hive-*` 套件中覆盖上述分区边界与正常调用路径。复用 `webui/server/runtime/access-guard-channel.ts` 及 `REQ-0171` 的跨进程回执和屏障。分进程预演以及采用分进程的正式候选，对 `HIVE-03`／`HIVE-04`／`HIVE-07` 补充跨进程证据：在独立 `:5174`／`:7879` 上记录写入前后的策略／目录代次、Proxy 回执和快照。分别在请求进入 HS2 前删除连接、收窄启用表、将目标表画像降为 `unknown`，确认旧代次在途请求被拦、目标表的 HS2 执行次数为零，其他授权表和 Agent 仍能问数。覆盖回执失败及恢复后的重试，验证写入结果与实际生效状态一致。若候选采用单体，记录相同写入在目录和问数中的生效情况，跨进程证据单列。

### Task 4：隔离 Docker HiveServer2 冻结样本夹具、冒烟脚本、UAT 取证与矩阵晋级 `verified`

- **目标文件**：`deploy/compose/docker-compose.hive-demo.yml`（新增）、`scripts/smoke/p0-hive-demo-smoke.mjs`（新增）、`package.json`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`。
- **关键改动**：
  1. 构建确定性 HiveServer2 容器夹具：固定无下划线网络名 `lucy-hive-demo`（规避 `URISyntaxException`），显式配置 standalone 本地聚合执行引擎与本地 warehouse 路径（确保 `COUNT(*)`/`SUM(amount)` 真实执行），配置 `healthcheck` 与 `start_period`，种入冻结样本（二级分区表 `orders_part(dt, region)` 6 行含 `order_id=9007199254740993` 与 `DECIMAL(18,2)` ＋非分区表 `people_dim` 3 行＋受控 `unknown` 元数据测试表；严禁自插自查、严禁 Doris 冒充）。
  2. 跑通 `npm run smoke:p0:hive-demo` 与前台 Chrome UAT（`HIVE-R0`–`HIVE-07`）并落盘跑次报告 → 更新支持矩阵（Hive 从 §3.1 移入 §3 由 `planned` 晋级 `verified`，对外口径与 `data-sources.html` 同步明示不含客户专网 Kerberos/Knox 认证组合）与 `version-matrix.md` §4（仅命令指针）→ 执行 `HIVE-08` 核验矩阵指针后整体判 PASS（`SC-10`、`SC-11`、`SC-12`）。
- **首个工程切片**：复用 `deploy/compose/docker-compose.uat-hive-local.yml` 的镜像与网络经验，单独构建数据执行夹具。先用 `docker compose -f deploy/compose/docker-compose.hive-demo.yml config -q` 校验编排，再从空卷启动，验证隔离栈 healthy、冻结样本计数与聚合真值。验证默认 `none` 链路，并为 `nosasl` 与基础认证配置匹配的 HS2 服务端场景，记录认证正例和拒绝原因。先确定可稳定重放的 `unknown` 诱因和可观察的在途取消条件，再接完整 smoke。
- **非正式排练（本轮停止，以下为恢复验证时的路径）**：从干净候选起隔离栈，用 `examples/hive-demo/provision.mjs` 与自包含冒烟验证配置、正反例及按请求关联的审计。按实际入口验证 HIVE-05⑤／⑦；慢查询场景在 HS2 执行阶段验证 MCP 断连取消。排练与批 1／2A 错峰，证据留在 `inbox/`，不登记 INDEX、不推进阶段。
- **证据要求**：正式候选使用干净提交，记录 SHA、镜像摘要、KTX 和 HS2 版本、进程拓扑、用例实际值与脱敏证据。前台 Chrome 1920×1080 的页面就绪与 API 耗时分列。纯 MCP 使用全量授权、`region='East'` 行策略、无权三个独立 Agent，验证可通过 `lucy_catalog` 和零执行的 `lucy_explain_query` 查到正确的分区边界，再执行有界问数。冻结真值含 `2 / "300.75"`、`4 / "500.75"`、`6 / "700.75"`、非分区表 3 行和 `BIGINT` `"9007199254740993"`。

## 浏览器验证

- 路由：/connections
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：未执行

## 验收

- Spec `SC-01`–`SC-12` 全部有自动化单测、隔离 Docker HS2 冻结样本冒烟（`npm run smoke:p0:hive-demo`）与真实前台 Chrome 1920×1080（浏览器与 API 耗时分列）验收证据，记入 `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` 跑次。
- `npm --prefix webui test`、`npm run typecheck`、`npm run lint:terminology`、`npm --prefix webui run lint:design-system`、`npm run lint:spec-docs`、`npm run lint:uat-verdict`、`npm run lint:e2e-ledger` 全绿。用 `npm run pm:gaps` 核对本条收口、连接矩阵和对外口径。

## 本轮代码集成

委托人于 2026-12-07 决定停止 Docker 排练并批准本次提前合入。合入阶段验证为本地自动化；真实栈冒烟、前台浏览器计时、三 Agent MCP、HS2 执行阶段断连取消与正式 UAT 均无当前候选实机证据。D-A 正式候选拓扑待恢复正式验收时裁定。

## 完成定义

1. **S3 → S4.1**。Task 1–4 实现齐备，回归绿，隔离 Docker 候选可验。正式候选使用批 2A 完成判定后的集成基线。将所有实际跑次落在 `docs/qa/uat/suites/hive-connection-verified-full-loop/runs/`。环境阻塞登记 `BLOCKED` 并保留 `S4.1`，断言失败登记 `FAIL`／`NOT PASS` 并退 `S4.2`，修复后以新候选回 `S4.1` 复验。
2. **S4.1 → S5**。冒烟退出 0 且 `HIVE-R0`／`HIVE-01`–`HIVE-07` 落盘后，在同一收口改动中提交矩阵晋级 `verified`、用户手册认证范围与版本矩阵命令指针。`HIVE-08` 核对后，测试台登记严格 PASS，完成验收和 `docs/reviews/` 收口记录，同步 Spec 头部、配对 Plan、需求池阶段镜像、需求正文、测试台 INDEX 和三台勾连。客户专网 Kerberos／Knox 组合沿用 `HIV25` 取证范围。
3. **发版列车交接**。2026-12-08 委托人已授权将本条由 `v0.40.0` 波次 4 连接闸移至 `v0.45.0`；2026-12-27 委托人指示冻结本条，暂不推进，已自 `v0.45.0` 拉取清单解绑。正式 UAT 严格 PASS 与矩阵晋级 `verified` 待重启后再排。 [REQ-0190](../backlog/entries/REQ-0190-data-connections-verified-support.md) · [v0.45.0-scope.md](../releases/v0.45.0-scope.md)

## 风险

| 风险 | 缓解 |
|---|---|
| Node.js Thrift 客户端对 Hive 4.x（TCP/HTTP 或 `LDAP`）存在协议兼容性边缘问题 | Task 1 首位安排 0.5 天真机协议核验；若发现不可绕过协议硬缺陷，按 Spec D1 触发受控兜底（复用镜像已有 `python3` + 独立锁定 venv 的受管 Python HS2 Worker，仍保持零 JRE） |
| 真实 `apache/hive:4.x` standalone 容器启动较慢、网络名含下划线报 `URISyntaxException` 或无本地执行引擎导致聚合 SQL 失败 | Compose 固定无下划线网络名 `lucy-hive-demo`，显式配置 standalone 本地聚合执行引擎与本地 warehouse 路径，配置明确 `healthcheck` 与合理 `start_period`，验证 arm64/amd64 稳定性 |
| 「写隔离、读统一」涉及 `project.ts`/`acl.ts`/`row-policy-capability.ts`/`enabled-tables` 多处共享层，可能误伤既有 KTX 连接 | 保持 KTX 写路径完全不变，仅在读聚合与 `origin === "hive"` 分流处增加显式分支；Task 1/3 全量跑既有 MySQL/PG/SQLite 与 ACL/行策略回归单测验证零退化 |
| `partition-gate.ts` 修补涉及 AST 与 Agent/Row Policy 谓词分离，容易遗漏边界写法 | 用单元测试覆盖行策略命中 `p1`/命中 `p2`、双边闭区间 `>=`+`<=`、多表 JOIN 别名隔离与 Wave A 既有 HQ-01–HQ-18 全部 22 条用例零回归 |
