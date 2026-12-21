# REQ-0293 视图与物化视图接入 — 第 1 轮对抗性评审

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review（独立对抗性评审记录） |
| 评审对象 | [Spec v0.1-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.1-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) · [需求正文](../backlog/entries/REQ-0293-view-and-materialized-view-onboarding.md) |
| 评审方式 | Codex CLI 只读沙箱（`codex exec -s read-only`），独立会话，无运行代码改动 |
| 评审日期 | 2026-12-21 |
| 结论 | **退回修订**（3 阻塞／5 高／2 中） |
| 复评基线 | 修订后为 [Spec v0.2-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.2-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) |
| 声明 | 只读评审；未改运行代码；未执行 SC；未终稿确权；未开发授权；KTX 与外部环境结论未核实 |

## 1. 发现总表

| ID | 严重度 | 位置 | 源码事实与问题 | 处置 |
|---|---|---|---|---|
| F01 | 阻塞 | Spec D2／D6／SC-07；Plan T2／T6 | 发现清单只有名称时，清单缺席不足以证明对象不存在或类型不支持；伪代码 `supportsType(t)` 无法从现有输入得出结论，错误降级可能掩盖真实删除 | **已回写**：新增 `probeObjectExistence` 三态（`exists`／`missing`／`unknown`＋reason），只有 `missing` 是删除证据 |
| F02 | 阻塞 | Spec 启用伪代码／SC-03；Plan T4 | 新增且不在 Manifest 的对象触发 `TABLE_NOT_SCANNED` 硬拒，只有此前已启用的对象才告警；草案将两者混同 | **已回写**：D6 明确唯一主路径「先写 Manifest 再启用」，SC-04 分别验硬拒／告警／成功 |
| F03 | 阻塞 | Spec D5／SC-04；Plan T4 | Lucy 的 `TABLE_KEYS`、Manifest 门禁、写入与 KTX 编译是不同关卡；仅加键不能证明 KTX 接受未知字段 | **已回写**：类型元数据改落 `.ktx-ui/object-types.json` sidecar，**不写 Manifest**；KTX 未知键行为列 T0 证据门禁 |
| F04 | 高 | Spec D1／D5／SC-01；Plan T1／T4 | 未知类型被填为 `BASE TABLE`，旧 Manifest 又默认基表，均可能把视图／物化视图当成确定基表 | **已回写**：`ObjectType` 增加 `UNKNOWN`，禁止折叠；旧状态无 sidecar 视为 `UNKNOWN` |
| F05 | 高 | Spec D2／SC-08；Plan T2 | 仓库只能证明现有 `SHOW TABLES`／`DESC`／`SHOW COLUMNS` 生成路径，不能证明目标 SelectDB 2.0.14 支持 `SHOW FULL TABLES` 及权限／性能 | **已回写**：外部 Catalog 改条件性承诺；`SHOW FULL TABLES` 为验证门禁；不可判定回退 `UNKNOWN`；矩阵标 `gated` |
| F06 | 高 | Spec D4／D7／SC-06；Plan T5 | 有列但无主键和有效 grain 时现码返回 `row_identity_unproven`，不是一律 `no_grain`；提示与同步修复路径分散 | **已回写**：SC-07 按既有拒绝码重写，仅已知视图／物化视图时追加视图专属 next step |
| F07 | 高 | Spec §1.2／交互合同豁免；Plan T3／浏览器验证 | Task 3 要改前端失败文案、清单与计数改变用户可见结果，「不改变用户可见 WebUI 表面」「浏览器不适用」不成立 | **已回写**：删除前端改动与文案映射（转 T9 UI 增量）；新增 SC-12 `git diff` 范围守卫；保持服务端豁免成立 |
| F08 | 高 | Spec D4／SC-01／SC-05–08；Plan 开工前置 | 物化视图与跨引擎验证需要样本，但 Plan 禁止任何 DDL；未指定样本来源、版本、账号与不可达出口；「严格一致」缺快照与截断条件 | **已回写**：T0 证据门禁＋隔离夹具由授权预置；SC-01 计数一致性限定「同一刷新窗口、同一过滤、非截断」 |
| F09 | 中 | Spec §1.2；需求正文现状表 | 「必失败」「统一 missing」「可端到端」超出源码可证明范围 | **已回写**：新增证据等级 A／B／C；逐驱动改「源码已证实」与「端到端未核实」 |
| F10 | 中 | Spec D1／D2／D9；Plan T1／T2／T8 | SQLite 虚拟表／shadow 策略未明确；第二梯队「只做类型标注」与「不作为收口前提」矛盾 | **已回写**：D9 明确虚拟表／shadow 归 `UNKNOWN`＋`detail`；D10 拆「必要不退化回归」与「可选类型改造」 |

## 2. 逐项核验记录

### A1 事实准确性

- 结论：部分成立。
- 证据：`webui/server/live-catalog.ts:24-80`（各驱动目录计数 SQL）、`live-catalog.ts:142`（Doris／StarRocks → MySQL wire）、`live-catalog.ts:198`（外部 Catalog 行数计数与上限）、`schema-structure.ts:498-513`（PostgreSQL 排除 `v/m`）、`schema-structure.ts:845-850`（MySQL 只取基表）、`schema-structure-batch.ts:82`（已有 `ambiguous/unreadable/permission/timeout`）、`live-tables.ts:909` 与 `sqlite-metadata.ts:54`（SQLite 列出视图）。
- 问题：Spec 表格遗漏 ClickHouse／DuckDB 现状，且「必失败」「统一 missing」不能被源码证明。
- 处置：v0.2-draft §1.2 重写为「源码事实／可证明结论／不得外推」三列，并补证据等级。

### A2 类型枚举兼容性

- 结论：部分成立。
- 证据：`webui/server/live-tables.ts:46` 与 `webui/src/lib/types.ts:325` 均为 `"BASE TABLE" | "VIEW"`；`live-tables.ts:401/425` 仅精确 `VIEW` 识别；`continuous-discovery.test.ts:488`、`live-tables.test.ts:147` 精确断言字段集合。
- 问题：新增枚举与必填字段会影响精确断言；`tableType !== "VIEW"` 的穷举分支安全性未核实。
- 处置：v0.2-draft D1 增加迁移清单与逐消费者改造要求。

### A3 外部 Catalog 类型探测

- 结论：未核实。
- 证据：`catalog-database.ts:31-56`（现有 `SHOW DATABASES`／`SHOW TABLES`／`DESC`／`SHOW COLUMNS`）、`live-tables.ts:520`（直接适配器）、`live-tables.ts:389/625-630`（只读首列并固定 `BASE TABLE`）、`catalog-database.ts:40`（SelectDB 不接受 `LIMIT`）。
- 问题：无法证明 SelectDB 2.0.14 对 `SHOW FULL TABLES`／`SHOW CREATE TABLE` 的支持、权限与耗时；`DESC` 不能区分类型。
- 处置：v0.2-draft D4 改为验证门禁＋有界探测＋`UNKNOWN` 回退，矩阵标 `gated`。

### A4 PostgreSQL 物化视图

- 结论：部分成立。
- 证据：`schema-structure.ts:500-513`（`pg_attribute`＋`pg_constraint` 主键，当前 `relkind IN ('r','p')`）、`detail-grain.ts:245-274`（grain 解析）。
- 问题：目标版本只读账号下的 MV 列读取未实测；grain 必须经治理发布，不能因用户填写即视为唯一性已证明。
- 处置：v0.2-draft D4／SC-07 明确 grain 为治理声明，T0 补 MV 实测。

### A5 SQLite 虚拟表

- 结论：部分成立。
- 证据：`sqlite-metadata.ts:54-63`（只映射 `view`）、`sqlite-metadata.ts:80`（`PRAGMA table_info`）、`webui/package.json:61`（`better-sqlite3 ^12.11.1`）、`webui/node_modules/better-sqlite3/deps/sqlite3/sqlite3.h:149`（`SQLITE_VERSION 3.53.2`）。
- 问题：`pragma_table_list` 的 3.37+ 门槛与部署实际版本未核实；低版本回退写 `inferred/BASE TABLE` 会把虚拟表当基表。
- 处置：v0.2-draft D9 明确虚拟表／shadow 归 `UNKNOWN`＋`detail`，计数与列表同源。

### A6 启用链路

- 结论：不成立（草案表述有误）。
- 证据：`webui/server/index.ts:2974-2989`（保存前 `scannedTableCatalog`）、`enabled-tables.ts:499`（从 `_schema` 读取 Manifest）、`enabled-tables.ts:412-419`（未扫描且此前未启用 → `TABLE_NOT_SCANNED`）、`enabled-tables.ts:393-405`（SQLite／DuckDB 裸名）、`enabled-table-identity.ts:28-31`（其余 2–3 段）、`api.ingest.test.ts:77-87`（旧 ingest API 只重载静态 YAML）。
- 问题：不能以「允许告警」替代写入 Manifest；统一「两至三段」不准确。
- 处置：v0.2-draft D6／SC-04 明确主路径与按驱动名字规则。

### A7 语义层未知键

- 结论：部分成立。
- 证据：`semantic-layer.ts:49`（`TABLE_KEYS` 无 `tableType`）、`semantic-layer.ts:491-508`（overlay 合并与未知键）、`schema-manifest-append.ts:159-163`（按 `TABLE_KEYS` 拒绝未知键）、`semantic-manifest-guard.ts:12-45`（只校验 overlay 专属键）；`node_modules/@kaelio/ktx` 不可读。
- 问题：不能证明 KTX 接受未知字段；旧 Manifest 缺字段不能安全推断基表。
- 处置：v0.2-draft D5 改为 sidecar，不写 Manifest；KTX 行为列入 T0 门禁。

### A8 误报消除

- 结论：部分成立。
- 证据：`live-table-discovery.ts:497-510`（仅名称集合）、`:452-482`（无 `typeChanged`）、`:813-830`（事件写入）、`project.ts:2379-2410`（`not_completed`／`missing`）、`EditConnectionDialog.tsx:226/239`（展示 `missingEnabledTables`）。
- 问题：`typeChanged` 缺用户决策价值；「持续告警」的触发频率与全部路径未核实。
- 处置：v0.2-draft D8 三态化，`typeChanged` 移出本期。

### A9 明细取数

- 结论：不成立（草案错误码混用）。
- 证据：`detail-grain.ts:245-274`（有列无 grain → `row_identity_unproven`；无列 → `no_grain`）、`mcp-proxy.ts:3388-3406`（分别映射）、`mcp-proxy.ts:186`（共享 `detail-sync-guidance.ts`）、`mcp-proxy.ts:9391`（`detail_true_rows_unavailable` 公开原因）。
- 问题：不能统一写成 `no_grain`；提示映射与恢复路径分散。
- 处置：v0.2-draft D7／SC-07 按既有拒绝码重写，仅已知视图追加专属文案。

### A10 套件一致性

- 结论：部分成立。
- 证据：Spec SC-01–SC-10 与 Plan Task 1–8 为多对多；`prepareSchemaStructure.ts:135-141` 的用户可见文案映射；`DEVELOPMENT.md:167-175` 要求真实前台浏览器与计时；`database-support-matrix.md:44-55` 状态证据门槛。
- 问题：SC 缺完整责任与验证；浏览器豁免不成立；第二梯队边界矛盾。
- 处置：v0.2-draft 新增 SC→任务→证据追踪表、SC-12 UI 范围守卫、D10 拆分。

## 3. 门禁与遗漏

1. 先解决设计阻断，再提交独立终审：对象缺席的证据模型、Manifest 生成与启用主路径、KTX 字段兼容。
2. 明确未验证项出口：SelectDB 2.0.14 语法与权限、外部 Catalog 不同后端、KTX `ingest`／编译、SQLite 运行库版本、PostgreSQL MV 实测均不得静态推断为通过。
3. 补可执行验证合同：只读账号、预置夹具、五类连接各对象样本、纯 MCP、权限／字段围栏、删除与不可探测的区分。
4. 限制计数一致性承诺：`live-tables.ts:74-77` 表清单上限与 `live-catalog.ts:213-225` 外部 Catalog 上限，须规定相同过滤、权限、时间窗口与非截断条件。

## 4. 报告声明

本次为只读评审；未修改任何文件，未改运行代码，未执行 git 写操作或 Docker；SC 未执行；未终稿确权；未开发授权。KTX 相关结论及外部环境事实均未核实。
