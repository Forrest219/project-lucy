# REQ-0293 视图与物化视图作为一等可接入源 Plan（第一梯队五类连接）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.4 |
| 日期 | 2026-12-21 |
| 稳定 ID | REQ-0293 |
| 目标版本 | 待排期（不改既有 `v0.44.0`／`v0.45.0` 范围，待委托人裁定） |
| 优先级 | P1（能力补齐；不入既有核心分母） |
| 架构对齐 | 治理面 §2 · AUTH-02 · AUTH-06 |
| 状态 | S4｜v1.4 代码已合入 `main`（`f014b944`＋`dfc0c8c4`），单测（321/321）与独立 CR PASS；**2026-12-21 T0 PostgreSQL 活库 B 级跑次 PASS**（SC-01/02/04/05 与 SC-03 确认缺失分支，见 [T0 报告](../reviews/2026-12-21-req0293-t0-pg-live-verification.md)）；**同日 SC-03 `unknown` 分支补充跑次**：`permission_denied`／`truncated` 取得 B 级证据，`unknown` 不写 `missing` 事件 HTTP 端到端 PASS；**v1.4 timeout 补测**经授权做最小探针超时识别修复后在活 PG 锁注入下命中 `unknown(timeout)`（1409ms，B 级 PASS），MySQL／外部 Catalog 因 `ktx sql` 只读守卫拒 `SHOW` 恒 `probe_error`（Finding F-1，登记 backlog REQ-0298，未改代码）（见 [SC-03 unknown 故障注入报告](../reviews/2026-12-21-req0293-sc03-unknown-fault-injection.md)）；SC-09 与其余第一梯队驱动仍 `BLOCKED`；T9 前台浏览器验证未执行，配对 Spec [v1.4](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md)；≠ 可上线 |
| 授权边界 | 已获委托人明示 S2 终稿确权与 S3 开发／CR／Docker 验证授权；严格遵守不改 KTX 源码、不改权限／行策略／字段围栏、不新增 WebUI 页面与导航、不执行任何 DDL／DML 与 `REFRESH MATERIALIZED VIEW`；前端改动仅限 SC-12 四文件最小 UI 白名单（`types.ts`、`prepareSchemaStructure.ts`、`SchemaDiscoveryCells.tsx`、`ConnectionOverview.tsx`，不含 `EditConnectionDialog.tsx`）；≠ 可上线 |
| 验收 | Spec SC-01–SC-12（发现口径、结构可读、存在性三态、启用主路径、类型 sidecar、聚合可查、明细可解释、误报消除、外部 Catalog 条件性、第二梯队不退化、文档一致、前端范围与构建）；S3 后按本 Plan T0–T10 执行 |
| 主 Spec | [lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) |
| 关联 | [REQ-0293 需求正文](../backlog/entries/REQ-0293-view-and-materialized-view-onboarding.md) · [第 1 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r1.md) · [第 2 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r2.md) · [第 3 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r3.md) · [第 4 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r4.md) · [第 5 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r5.md) · [第 6 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r6.md) · [第 7 轮设计评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r7.md) · [CR 与验证报告](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cr-and-verify.md) · [T0 PostgreSQL 活库验证报告](../reviews/2026-12-21-req0293-t0-pg-live-verification.md) · [SC-03 unknown 故障注入报告](../reviews/2026-12-21-req0293-sc03-unknown-fault-injection.md) · [数据库支持矩阵](../governance/database-support-matrix.md) |

## 目标

在不改 KTX 源码、不放宽只读与权限边界、前端改动严格限定于 SC-12 四文件最小 UI 白名单（`webui/src/lib/types.ts`、`prepareSchemaStructure.ts`、`SchemaDiscoveryCells.tsx`、`ConnectionOverview.tsx`）的前提下，把「视图／物化视图」提升为服务端发现、结构、启用、类型元数据与取数共用的显式对象类型：第一梯队五类连接（MySQL、PostgreSQL、SQL Server、SQLite、Doris／SelectDB 外部 Catalog）在各自已证实的能力范围内可被正确发现、读取结构与启用；无法判定时输出 `UNKNOWN` 与证据来源，不得谎报 `BASE TABLE`；持续感知、结构读取与连接存在性检查按「存在／不存在／未知」三态处理，不得用告警掩盖真实删除；类型元数据落 Lucy 自有 sidecar，不写 Schema Manifest，避免触碰 KTX 未知键编译边界。

## 开工前置

1. **S2 终稿确权**：确认 Spec v0.8-draft（已吸收第 7 轮独立设计评审 G-01–G-07），冻结 `ObjectType` 含 `UNKNOWN` 的语义、sidecar 路径与 generation 绑定、外部 Catalog 条件性承诺的验证门禁、`row_identity_unproven`／`no_grain` 的视图专属文案边界，以及 SC-12 四文件最小 UI 白名单范围。
2. **S3 开发授权**：由委托人另发明示授权；未获授权前禁止改运行代码，仅可只读核对、起草文档与在隔离环境验证既有路径。
3. **边界核对**：复核 `live-catalog.ts`、`live-tables.ts`、`schema-structure.ts`、`schema-structure-batch.ts` 四层 SQL 同源改造范围；确认不修改 KTX 源码、前端仅改 SC-12 四文件白名单（不含 `EditConnectionDialog.tsx` 与导航 IA）、不改 `proxy/acl.ts` 行权限与字段围栏、不改发布权威链。
4. **B 级证据门禁**：SelectDB 2.0.14 `SHOW FULL TABLES`／`SHOW CREATE TABLE`／`DESC`、PostgreSQL 物化视图、SQLite 运行库版本、KTX `ingest`／编译未知键行为、前端构建失败点，必须在隔离环境留证；未取证项在 Spec §1.3 保持 C 级。
5. **支持矩阵口径**：与产品确认 `database-support-matrix.md` 的对象类型维度取值（`verified`／`gated`／`experimental`／`planned`／`roadmap`／`unsupported`），能力状态与运行时对象类型正交；第一梯队逐项登记证据，第二梯队登记支持计划与责任人、复核时间。
6. **夹具与档位**：按最低充分档 `lean` 起步；PostgreSQL 物化视图与外部 Catalog 需要独立 Docker 样本时，由授权的隔离夹具预置（**不在本条运行代码内执行 DDL**），先 `check` 再 `ensure`，禁止默认抬到 `target-10k`。
7. **浏览器验证排期**：连接概览库内表清单属用户可见面，S3 实施后必须真实前台浏览器＋即时计时（与 API 耗时分列）；未执行前 Plan 状态不得写「浏览器验证已完成」。
8. **交互评审复核时点**：Spec 交互评审 Q1–Q6 已在 v0.8-draft 完成设计态「通过」评审（满足 S3 开发授权前置）；T9 真实前台浏览器实测时须按 E1–E9 逐条复核并留证，否则不得进入 S5 收口。

## 实施任务（S3 后执行）

- **T0 证据门禁（阻塞前置）**：在隔离 Docker 用只读账号对目标版本执行有界探测：外部 Catalog `SHOW FULL TABLES FROM catalog.db`、`SHOW CREATE TABLE`、`DESC`；PostgreSQL `relkind='m'` 列读取；SQLite `pragma_table_list` 与运行库版本；KTX `ingest`／编译对 Manifest 未知键与旧字段的行为；`webui/src/lib/types.ts` 迁移后的前端构建失败点；**错误码可达性**（`ktx sql` 通道 stderr 是否含 1146／1044／1142 数字码，外部 Catalog `mysql2` 的 `err.errno` 映射）；**MySQL 权限隐藏对象的真实错误码**（仅对象级授权、同 schema 可见对照表时，目标对象 `SHOW CREATE TABLE` 返回 1146 还是 1142）。产出 B 级跑次；任一项不成立则对应 SC 降为 BLOCKED（SC-03、SC-04、SC-05、SC-09、SC-12）。
- **T1 类型模型与迁移清单**：`ObjectType` 增加 `UNKNOWN`；`objectTypeEvidence` 落地；完成 `webui/src/lib/types.ts` 类型迁移（其余最小 UI 展示与筛选归 T9，均在 SC-12 四文件白名单内）；列出前后端类型、解析、快照、导出、历史数据与精确对象断言的迁移清单（`continuous-discovery.test.ts:488`、`live-tables.test.ts:147` 等），逐消费者把 `tableType !== "VIEW"` 改为按 `ObjectType` 判定，并加 `tsc`／构建门禁（SC-01、SC-12）。
- **T2 发现层四层同源**：在 `live-catalog.ts`、`live-tables.ts`、`schema-structure.ts`、`schema-structure-batch.ts` 引入同一 `objectTypeWhitelist`；MySQL `('BASE TABLE','VIEW')`、PostgreSQL `('r','p','v','m')`、SQL Server 保持、SQLite `sqlite_master`＋`pragma_table_list` 优先、外部 Catalog 条件性回退；无法判定一律 `UNKNOWN`（SC-01、SC-09）。
- **T3 存在性三态与结构原因**：按 Spec §3.1 逐驱动实现有界只读 `probeObjectExistence`（`exists`／`missing`／`unknown`＋reason）；`BatchRejectionReason` 增加 `type_unsupported` 与 `unknown`；结构伪代码显式处理三态，**不得把 `unknown` 映射为 `type_unsupported`**；确保批量读取遇到视图不整体失败；`defaultPresenceCheck`（`project.ts:2379-2410`）须在调用点（含 `updateConnectionEndpoint` `project.ts:2612`）补齐 `driver` 传参或内部经 `readConnections` 解析，并改为经 `probeObjectExistence` 确认不存在才置 `missing`（SC-02、SC-03）。
- **T4 启用主路径与 sidecar**：`enabled-tables.ts` 保持名字规则（SQLite／DuckDB 裸名，其余 2–3 段）与 `TABLE_NOT_SCANNED` 语义；类型元数据写 `.ktx-ui/object-types.json`，**不写 Manifest**；实现读改写锁＋临时 0600＋`rename`＋generation 迟到丢弃＋损坏回退告警；明确「`POST /api/catalog/assets/upload` 或 `POST /api/schema-manifests/:conn/:schema/tables`（`dryRun:false`）→ `POST /api/catalog/reload` → 启用 → 发布 → 纯 MCP」主路径，若某驱动只能手工则称「手工主路径」并给步骤与验收；**幂等语义**：append 为 create-only（`schema-manifest-append.ts:2`），重复追加返回 `TABLE_ALREADY_EXISTS`（`:55`），列结构变化必须走 PUT 全量 Manifest（SC-04、SC-05）。
- **T5 聚合与明细一致性**：聚合查询走原编译；明细沿用 `row_identity_unproven`／`no_grain`，类型证据经 `detail-grain.ts`→`mcp-proxy.ts:3388-3406` hint→公开 `detail_true_rows_unavailable` 全链；仅当 `objectType` 已知为视图／物化视图时经 `detail-sync-guidance.ts` 追加视图专属 next step；`answer_verifiability` 披露 `objectType` 与物化视图 `freshness: unknown`；校验行权限与字段围栏不变（SC-06、SC-07）。
- **T6 误报消除三态与事件兼容**：`ReconciliationState` 旧四数组保持兼容，新增可选 `objectStates` 与 `unknownObjects`；`diffTableLists` 与 `computeReconciliation` 保持同步纯函数契约，由异步协调层 `reconcileConnection` 先执行 `probeObjectExistence` 后传入已确认状态或后过滤；事件文件保持 `version: 1`，新增可选 `objectStates`；`missing` 事件只在存在性探测确认不存在时写入，`unknown` 不写事件；`typeChanged` 移出本期；补旧数据读取回归；`PresenceResult` 消费端（`EditConnectionDialog.tsx`）保持现状（已区分 `not_completed` 与 `missing`，不改该组件）（SC-08）。
- **T7 文档与矩阵**：更新 `docs/governance/database-support-matrix.md` 新增对象类型维度（能力状态与运行时对象类型正交，含 `UNKNOWN` 回退与 `gated` 口径、责任人、复核时间）；`docs/governance/project-overview.md` §5 标注视图类型；第二梯队登记支持计划与证据状态（SC-11）。
- **T8 回归与范围守卫**：跑第一梯队五类连接的定向回归与隔离 Docker UAT；确认 ClickHouse／DuckDB 既有视图行为、Oracle／Athena／Hive 直连、行权限与发布权威不退化；逐驱动列出现有测试或最小可执行断言，不可达记 BLOCKED；提交前 `git diff --name-only` 与 `tsc`／构建并列校验（SC-10、SC-12）。
- **T9 最小前端实现与前台浏览器验证**：在 `webui/src/lib/types.ts`、`webui/src/lib/prepareSchemaStructure.ts`、`webui/src/components/connections/SchemaDiscoveryCells.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx` 范围内实现对象类型标识、`UNKNOWN`「类型未识别」文案与证据来源提示（类型筛选控件归 T10 后续 UI 增量）；随后用真实前台浏览器在 `1440×900` 视口按 Spec 元素清单 E1–E9 验证连接概览库内表清单，记录导航与 primaryReady 计时，并与 API 耗时分列；按真实页面复核交互评审 Q1–Q6 并留证；证据落 `docs/reviews/` 或 UAT 跑次（SC-12）。
- **T10 富 UI 增量（不在本条出口）**：类型筛选控件、更丰富的类型徽章视觉、跨页类型筛选、其它页面的类型展示与视图专用引导，另立 UI 增量；本条只交付 SC-12 白名单内的最小实现。

## 验收

- 以 Spec SC-01–SC-12 为准：第一梯队五类连接的对象类型发现、结构读取、存在性三态、启用主路径、类型 sidecar、聚合与明细取数、误报消除、外部 Catalog 条件性、文档矩阵、前端范围与构建全部有可复跑证据。
- 只读边界不变：无 DDL／DML、无 `REFRESH MATERIALIZED VIEW`、无跨源联邦；行权限、字段围栏与发布权威合同不退化。
- 第二梯队「必要不退化回归」必须通过；「可选类型改造」仅登记，不冒充收口；未测试项不得写 PASS。
- 未核实项（Spec §1.3）未清时，对应 SC 记 BLOCKED，不得以静态推断替代 B 级跑次。
- 提交范围守卫：`git diff --name-only` 中 `webui/src/**` 仅允许 SC-12 四文件白名单（`webui/src/lib/types.ts`、`webui/src/lib/prepareSchemaStructure.ts`、`webui/src/components/connections/SchemaDiscoveryCells.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`），其余前端文件（含 `EditConnectionDialog.tsx`）不得改动；前端类型检查与构建通过；若超出白名单，本条暂停收口。
- 前台浏览器：按 Spec 元素清单 E1–E9 在 `1440×900` 实测，计时与 API 分列；未执行前不得写「浏览器验证已完成」。

## 完成定义

- Spec 更新为终稿并经 S2 确权；获 S3 开发授权后按 T0–T10 实施并通过验收。
- T0 的 B 级证据（外部 Catalog 语法与权限、PostgreSQL MV、SQLite 运行库、KTX 未知键、前端构建失败点、错误码可达性）全部落盘；未达项在矩阵中标 `gated`／`experimental`。
- 第一梯队五类连接的对象类型能力在隔离 Docker 跑次中留证；第二梯队支持计划、责任人、复核时间与证据状态登记完整。
- `database-support-matrix.md`、`project-overview.md` 与 Spec／Plan 互相链接且口径一致。
- REQ-0293 的 Spec／Plan／backlog 阶段按证据同步；不虚标 S5。

## 风险

- **四层口径分裂**：目录计数、表清单、结构读取、批量结构若不同源，会出现「清单有、读不到」；必须先抽统一白名单再改 SQL。
- **`UNKNOWN` 泛滥**：无法判定时返回 `UNKNOWN` 是正确行为，但需按 Spec D11 监控占比；长期高位应降级支持矩阵，而不是折叠成基表。
- **sidecar 丢更新**：单文件多连接并发必须读改写锁＋generation 比较；否则会覆盖其他条目。
- **物化视图新鲜度**：只读查询不保证实时；必须披露 `freshness: unknown`，不得让用户误以为强一致。
- **权限回归**：任何「放开类型」都不得绕过 `proxy/acl.ts`、行策略与字段围栏。
- **第二梯队搭车**：ClickHouse／Oracle／Athena／Hive 直连改动须单独评审与证据，不得借本批次收口。
- **UI 范围漂移**：前端改动仅限 SC-12 白名单；其它页面、组件与导航 IA 属 T10 富 UI 增量。
- **现场夹具不可达**：外部 Catalog 现场不可达时，隔离样本须单独标注，不冒充客户现场 PASS。
- **未核实项**：Spec §1.3 任一未清项都会把对应 SC 降为 BLOCKED，不得以静态推断写 PASS。

## 浏览器验证

- 路由：/connections
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行
