# Lucy 0.40 Roadmap 进度 Checklist（统领／实时监控）

| 元数据 | 内容 |
|---|---|
| 文档类型 | **Roadmap 进度监控表**（跨版本可复用受控看板）。只做全局统领与实时 Gap 汇报；**不**写功能 Spec、**不**落地业务代码、**不**代开发台／测试台改状态 |
| 版本／日期 | v0.4／2026-12-06 |
| 状态 | S3｜统领监控生效中（`PM-AUTO-RADAR` 数据区由 `npm run pm:gaps:sync` 从唯一真源自动聚合）；**≠ 功能合同收口；≠ UAT PASS；≠ 可上线** |
| 口径 SOT | [0.40 核心方向](lucy-20261204-lucy-0-40-core-direction.md)（v0.3）· [v0.40.0-scope](../releases/v0.40.0-scope.md)（v0.3）· [常青需求池](../backlog/README.md) · [数据库支持矩阵](../governance/database-support-matrix.md) · [UAT INDEX](../qa/uat/INDEX.md) |
| 授权边界 | 本文件红黄绿仅反映唯一真源实时聚合结果；**≠** 功能合同收口；**≠** UAT PASS；**≠** 可上线；**≠** 开发授权 |
| 验收 | `npm run pm:gaps:check -- --strict-sync` 退出 0（范围单与池表对齐、零手抄过期状态、本表快照与真源一致） |

## 目标与核心完成公式

把 [0.40 核心方向](lucy-20261204-lucy-0-40-core-direction.md)（v0.3，三核 × 五闸 × 四波）收敛为**零人工抄写漂移**的实时战情看板：随时跑 `npm run pm:gaps` 秒级拉出最新 Gap，跑 `npm run pm:gaps:sync` 幂等刷新下文受控数据区。

- **核心完成公式（不可破）**：波次 1 ∧ 2 ∧ 3 ∧ 4 全过 ∧ 五道闸证据齐（无红灯 Gap）。波次 1 局部进度或静态 `S4` **≠** 0.40 核心完成。
- **标记含义**：`[x]` 绿（该分母功能合同已收口且核心 UAT 全绿）· `[~]` 黄（部分证据已过但未收口或仅编排层通过）· `[ ]` **红**（挡核心完成的硬缺口）。

## 开工前置与真源约束

1. **禁止手改 `PM-AUTO-RADAR` 区内的表格**：开发阶段只改对应 Spec 头部（池表经 `lint:inventory-stage` 同码），UAT 结果只改 `docs/qa/uat/INDEX.md`，连接状态只改 `database-support-matrix.md`，跟车分母只改 `v0.40.0-scope.md`；改毕执行 `npm run pm:gaps:sync`。
2. **跨版本复用机制**：未来切入 `v0.45.0` 等新列车时，新建 `docs/releases/v0.45.0-scope.md`（及 `v0.45.0-checklist.md`），同一套 `pm:gaps` 脚本自动按 `VERSION` 或 `--version` 接管巡检。

## 实时进度与验收快照

<!-- PM-AUTO-RADAR:START -->
> **实时聚合摘要（真源直读，零手工抄写）**：目标列车 `v0.40.0` · 锁仓 `commit=PENDING` · 核心完成判定＝**否** · 阻断项 `S5` 收口 **1/12** · 阻断项核心 UAT 全绿 **1/12** · 连接闸就绪 **0/5** · 活跃 Gap：**12 红 ／ 5 黄**。刷新命令：`npm run pm:gaps:sync`。
> **全仓漏斗严格有序分布（`S0→S5`，证据强绑定）**：`S0` 草稿占位 **34**（不入分母）｜活跃分母 **153**（`S1` 37 → `S2` 3 → `S3` 3 → `S4.1` UAT进行中 6 ↔ `S4.2` FAIL返工 16 → `S5` 收口 **88**［UAT有证 **71**／工程或无套件 9／**证据缺口 8**］）｜发版门禁 Release Gate **3**。

### 1. 核心分母实时状态总表（波次 1–4 × 五道闸）

| 稳定 ID | 波次／闸 | 类别 | 开发台（Spec 真源） | 测试台（INDEX 真源） | 判定 | 静态边界与后置说明 |
|---|---|---|---|---|---|---|
| `REQ-0171` | 波次 1 · 隔离闸 | 架构底座 | S4→S4.2（v1.0；验证后置） | `UAT-SUITE-CONTROL-DATA-PLANE-DECOUPLING` → **FAIL**（target-3m） | `[ ]` **红** | 单机控制面／MCP 数据面三进程与 SQLite WAL 隔离；故障窗合法问数不断流 |
| `REQ-0161` | 波次 1 · 隔离闸 | 架构底座 | S4→S4.1（v0.5；验证后置） | `UAT-SUITE-LUCY-CONFIG-ROLE` → **BLOCKED**（lean） | `[ ]` **红** | 正式配置写身份 `lucy_config` 接通与 §5.2.1 通用写权转换谓词 |
| `REQ-0172` | 波次 1 · 组合闸 | 架构底座 | S4→S4.2（v1.0） | `UAT-SUITE-WIDE-ROLE-CARTESIAN` → **FAIL**（target-3m） | `[ ]` **红** | 宽角色组级单写去笛卡尔积与治理全链路 `CR-01`–`CR-06` 去乘法放大 |
| `REQ-0173` | 波次 1 · 组合闸 | 架构底座 | S4→S4.2（v1.0；验证后置） | `UAT-SUITE-RUNTIME-WORK-DEDUPLICATION` → **FAIL**（target-3m） | `[ ]` **红** | 问数护栏、语义依赖、描述索引、启用表、外部目录、使用概况与 Ops 七路径去重 |
| `REQ-0186` | 波次 2 · 规模闸 | 万表夹具 | S5（v1.0） | `UAT-SUITE-TARGET-10K-SCALE-BASELINE` → **PASS**（target-10k） | `[x]` 绿 | `target-10k` ensure/check 基建（发现 ≥10,000／启用 ≥8,000／宽角色 ≥5,000；2C/4Gi） |
| `REQ-0162` | 波次 2 · 规模闸 | 启用写韧性 | S4→S4.2（v1.0） | `UAT-SUITE-BULK-TABLE-ONBOARD` → **FAIL**（target-3m） | `[ ]` **红** | 大批量选表读结构／Manifest／一次落盘写韧性（注：现合同上限 2k–5k，关闭 B 档 ≥8k 仍需升档合同与后台有界复验） |
| `REQ-0187` | 波次 3 · 体验闸 | 常用面升档 | S4→S4.1（v0.1） | `UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION` → **PASS**（仅编排） | `[~]` 黄 | B 档治理＋运维观察＋发布／语义配置三面必过旅程总册与 `target-10k` 前置门禁（消费者浏览器跑次另计） |
| `REQ-0190` | 波次 4 · 连接闸 | 数据连接总册 | S1（伞形总册，由子 Spec 承载） | 由引擎子项承载 | `[ ]` **红** | SQLite／ClickHouse／DuckDB／SQL Server／Hive 5 类连接达 `verified` 非独立 Spec 伞形总册（由 `0191`／`0115`／`0196`／`0197` 四条子项全收口且 `data-sources.html` 消除非 `verified` 过度承诺时直接闭口） |
| `REQ-0191` | 波次 4 · 连接闸 | SQLite 闭环 | S4→S4.2（v0.3） | `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` → **FAIL**（lean） | `[ ]` **红** | SQLite 通用连接全链路闭环与 `verified` 认证（承接 `REQ-0190` W4-1：路径沙箱／强制只读／读结构／裸表名方案 A／冻结真值 Docker 实机＋前台浏览器） |
| `REQ-0115` | 波次 4 · 连接闸 | 分析型连接器 | S3（v1.0） | `UAT-SUITE-ANALYTICAL-CONNECTORS` → **NOT RUN**（lean） | `[ ]` **红** | ClickHouse／DuckDB 开放、路径沙箱／强制只读／库内发现／读结构与隔离 Docker 实机 `verified` 认证（承接 `REQ-0190` W4-2） |
| `REQ-0196` | 波次 4 · 连接闸 | SQL Server 闭环 | S3（v1.0） | `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` → **NOT RUN**（lean） | `[ ]` **红** | SQL Server 通用连接全链路闭环与 `verified` 认证（承接 `REQ-0190` W4-3：强制只读／T-SQL 守卫／表清单与读结构两段名／冻结真值 Docker 实机＋前台浏览器，关闭冲突 C2） |
| `REQ-0197` | 波次 4 · 连接闸 | Hive 实机认证 | S3（v1.0） | `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` → **NOT RUN**（lean） | `[ ]` **红** | Hive 管理面 `/connections` 接入与隔离 Docker HiveServer2 实机 `verified` 认证（承接 `REQ-0190` W4-4 与 L25-10：配置隔离／分区画像采集／分区门禁与类型保真实机验证） |

### 2. 连接闸 5 类目标引擎实时认证矩阵（对照 `database-support-matrix.md` & `data-sources.html`）

| 目标引擎 | 归属 ID | 矩阵现值 | 目标状态 | 独立 Spec／阶段 | 测试台现值 | 连接闸判定 |
|---|---|---|---|---|---|---|
| `SQLite` | `REQ-0191` | `verified` | `verified` | 有（S4→S4.2） | **FAIL** | `[~]` 黄（矩阵已标，待浏览器 UAT） |
| `ClickHouse` | `REQ-0115` | `unopened` | `verified` | 有（S3） | **NOT RUN** | `[ ]` **红** |
| `DuckDB` | `REQ-0115` | `unopened` | `verified` | 有（S3） | **NOT RUN** | `[ ]` **红** |
| `SQL Server` | `REQ-0196` | `experimental` | `verified` | 有（S3） | **NOT RUN** | `[ ]` **红** |
| `Hive` | `REQ-0197` | `planned` | `verified` | 有（S3） | **NOT RUN** | `[ ]` **红** |

### 3. 体验闸三面消费者旅程雷达（自动解析自 `REQ-0187` 映射表；非 `target-10k` 不算核心绿）

| 面 | 代表 REQ | 池表目标版本 | 开发台阶段 | 测试台现行判定（档位） | 对 0.40 B 档核心 |
|---|---|---|---|---|---|
| 治理配置 | `REQ-0158` 启用表范围进入性能 | `—` | S5.func | `UAT-SUITE-ENABLED-TABLES-ENTER-PERF` **PASS**（scale） | `[ ]` 待 B 档复验 |
| 治理配置 | `REQ-0131` WebUI 大目录 Role 配置（2,000–3,000 表）防卡死与 N+1 消除 | `—` | S5.func | `UAT-SUITE-PAGE-DOM-SCALE` **PASS**（target-3m） | `[ ]` 待 B 档复验 |
| 治理配置 | `REQ-0154` 访问关系图进入性能 | `—` | S5.func | `UAT-SUITE-ACCESS-MAP-ENTER-PERF` **PASS**（scale） | `[ ]` 待 B 档复验 |
| 治理配置 | `REQ-0145` 治理列表第一页打开 | `—` | S5.func | `UAT-SUITE-ADMIN-LIST-FIRST-PAGE` **PASS**（scale） | `[ ]` 待 B 档复验 |
| 治理配置 | `REQ-0143` 授权写入不拖死进程 | `v0.40.0` | S4→S4.2 | `UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS` **FAIL**（target-3m） | `[ ]` **红（现行档已异常）** |
| 运维观察 | `REQ-0159` 使用概况进入性能 | `—` | S5 | `UAT-SUITE-ADMIN-USAGE-ENTER-PERF` **PASS**（scale） | `[ ]` 待 B 档复验 |
| 运维观察 | `REQ-0153` 访问日志问询列表第一页打开 | `—` | S5.func | `UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE` **PASS**（scale） | `[ ]` 待 B 档复验 |
| 运维观察 | `REQ-0150` 系统概览待处理事项轻量读取 | `—` | S5.func | `UAT-SUITE-OVERVIEW-ACTION-LIGHT` **PASS**（scale） | `[ ]` 待 B 档复验 |
| 发布／语义配置 | `REQ-0156` 发布内容扫描热路径（文件级增量哈希） | `—` | S5.func | `UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH` **PASS**（scale） | `[ ]` 待 B 档复验 |
| 发布／语义配置 | `REQ-0160` 业务 Wiki／业务 Skill 进入性能 | `—` | S5.func | `UAT-SUITE-WIKI-SKILL-ENTER-PERF` **PASS**（scale） | `[ ]` 待 B 档复验 |

### 4. 实时 Gap 账本（随时调阅；红＝挡核心完成，黄＝治理／收口待闭）

| 级别 | 类型码 | 关联对象 | Gap 事实依据 |
|---|---|---|---|
| **红** | `GAP-UAT-RED` | `REQ-0171` | 波次 1 · 隔离闸 开发台 S4→S4.2（WebUI/Docker/统一验证后置），测试台 `UAT-SUITE-CONTROL-DATA-PLANE-DECOUPLING` 现行判定 **FAIL** |
| **红** | `GAP-UAT-RED` | `REQ-0161` | 波次 1 · 隔离闸 开发台 S4→S4.1（WebUI/Docker/统一验证后置），测试台 `UAT-SUITE-LUCY-CONFIG-ROLE` 现行判定 **BLOCKED** |
| **红** | `GAP-UAT-RED` | `REQ-0172` | 波次 1 · 组合闸 开发台 S4→S4.2，测试台 `UAT-SUITE-WIDE-ROLE-CARTESIAN` 现行判定 **FAIL** |
| **红** | `GAP-UAT-RED` | `REQ-0173` | 波次 1 · 组合闸 开发台 S4→S4.2（WebUI/Docker/统一验证后置），测试台 `UAT-SUITE-RUNTIME-WORK-DEDUPLICATION` 现行判定 **FAIL** |
| **红** | `GAP-UAT-RED` | `REQ-0162` | 波次 2 · 规模闸 开发台 S4→S4.2，测试台 `UAT-SUITE-BULK-TABLE-ONBOARD` 现行判定 **FAIL** |
| **红** | `GAP-SCALE-CEILING` | `REQ-0162` | 波次 2 · 规模闸 现行 Spec 合同上限仅 2,000–5,000 表，未覆盖 B 档硬水位 ≥8,000 启用表写韧性与后台有界复验 |
| **黄** | `GAP-UX-ORCHESTRATION` | `REQ-0187` | 波次 3 · 体验闸 总册编排 preflight 已 PASS（开发台 S4→S4.1），但不代表消费者页面在 B 档浏览器 PASS |
| **红** | `GAP-UAT-RED` | `REQ-0191` | 波次 4 · 连接闸 开发台 S4→S4.2，测试台 `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` 现行判定 **FAIL** |
| **红** | `GAP-UAT-UNRUN` | `REQ-0115` | 波次 4 · 连接闸 开发台 S3（v1.0），测试台 `UAT-SUITE-ANALYTICAL-CONNECTORS` 现为 **NOT RUN**（缺实机／前台浏览器验收证据） |
| **红** | `GAP-UAT-UNRUN` | `REQ-0196` | 波次 4 · 连接闸 开发台 S3（v1.0），测试台 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 现为 **NOT RUN**（缺实机／前台浏览器验收证据） |
| **红** | `GAP-UAT-UNRUN` | `REQ-0197` | 波次 4 · 连接闸 开发台 S3（v1.0），测试台 `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` 现为 **NOT RUN**（缺实机／前台浏览器验收证据） |
| **黄** | `GAP-CONN-PREMATURE` | `SQLite (REQ-0191)` | 支持矩阵已标 `verified`，但对应 `REQ-0191` 测试台仍为 **FAIL**（待前台浏览器跑次落盘闭合 SC-12） |
| **红** | `GAP-DOC-OVERPROMISE` | `data-sources.html` | 对外用户手册「支持的数据库」仍列出非 verified 引擎：SQL Server(矩阵=experimental)、Oracle(矩阵=roadmap)、Amazon Athena(矩阵=experimental)（违反连接闸不通过红线） |
| **红** | `GAP-UX-BTIER` | `波次 3 消费者旅程` | 三面 10/10 个代表锚点尚未在 `target-10k`（B 档）完成真实前台浏览器复验；且现行规模档已有红/黄灯：REQ-0143(FAIL) |
| **黄** | `GAP-REL-LOCK` | `v0.40.0.json` | 发版锁仓 `commit=PENDING`，Release Gate（原 `S5.rel`）发布取证未开（核心分母收口前保持待定） |
| **黄** | `GAP-STAGNANT` | `S3／S4.x 无去向（6 条）` | 目标版本为空：`REQ-0192`、`REQ-0185`、`REQ-0183`、`REQ-0170`；目标列车未立范围单（去向悬空）：`REQ-0151（v0.45.0）`、`REQ-030-089（v0.45.0）`。须裁定去向：推进（绑定未发版列车）、延期、不做或被取代；「暂缓开发」不算去向 |
| **黄** | `GAP-LEGACY-CLOSEOUT` | `前序列车遗留收口（17/17 条未判定）` | 锁仓前须逐条判定（复测 PASS 记 S5；否则写明去向：降回 S4.x／S5.defer／S5.wont／改挂其它列车），不得无记录滑入下一列车。未判定：`REQ-030-082`（S4.2／FAIL）、`REQ-030-083`（S4.2／FAIL）、`REQ-030-084`（S4.2／FAIL）、`REQ-030-091`（S5 证据缺口：FAIL）、`REQ-030-099`（S4.1／SEED_ONLY）、`REQ-0143`（S4.2／FAIL）、`REQ-030-096`（S4.2／FAIL）、`REQ-030-098`（S4.1／PASS WITH GAP）、`REQ-030-090`（S4.2／FAIL）、`REQ-0167`（S4.1／BLOCKED）、`REQ-0148`（S5 证据缺口：BLOCKED）、`REQ-0129`（S5 证据缺口：BLOCKED）、`REQ-0130`（S5 证据缺口：BLOCKED）、`REQ-030-101`（S5 证据缺口：BLOCKED）、`REQ-0123`（S5 证据缺口：BLOCKED）、`REQ-030-110`（S5 证据缺口：BLOCKED／PASS／PASS）、`REQ-030-102`（S5 证据缺口：BLOCKED） |
<!-- PM-AUTO-RADAR:END -->

## 完成定义

1. 核心分母 100% 达 `S5`／`S5.func` 功能合同收口且无「验证后置」欠账。
2. 五道机制闸（隔离闸、组合闸、B 档规模闸、B 档体验闸三面真实前台浏览器旅程、5 类数据连接 Docker 实机 `verified`＋对外手册无过度承诺）活跃红灯 Gap 清零。
3. **0.35 遗留项统一收口**：「仅复测」组（含 0.35 补证项）每条在锁仓前有明确判定（复测 PASS 记 `S5`，否则写明去向），不得无记录滑入下一列车；逐条台账见[处置单第 7 节](lucy-20261206-stalled-intermediate-stage-triage.md)。该项不挡五道闸的「核心完成」。
4. 正式切版锁仓后由独立 Release Gate（原 `S5.rel` 发布取证轨）承接上线判定。

## 风险与非监控边界

- **B1 实测已暴露的 B 档冷启风险**：[2026-12-05-cursor-b1-t10k](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md) 记录在 `target-10k`＋`2C/4Gi` 下灌数后冷启出现 `webui-replace`／`startup_deadline`／HTTP health flaky，且 `uat_scale_mysql_xl` 发现计数显示 `0`——虽不降级 `0186` CLI 基建套件，但会直接威胁波次 3 消费者浏览器旅程 R0 就绪。
- **明确不纳入 0.40 核心监控（维持现状／辅线）**：Amazon Athena、Oracle、BigQuery、Snowflake、MongoDB（暂不支持，维持现状，不升 `verified`）；`REQ-0139` 多副本 HA；`REQ-0174` 整实例备份恢复。

## 变更

- v0.4（2026-12-06）：完成定义新增「0.35 遗留项统一收口」判定要求。
- v0.3（2026-12-05）：按 `REQ-0195` 升级为真源直读自动聚合看板（`PM-AUTO-RADAR` 受控块＋`npm run pm:gaps:sync`），彻底消除手工抄写 `S3/S4` 与 UAT 状态滞后；同步波次 1／快车道升 `S4`（验证后置）及 `REQ-0191` SQLite 进展。
- v0.2（2026-12-05）：依委托人升级指令同步 0.40 核心方向 v0.3 与 scope v0.2；新增 B5 连接闸与波次 4。
- v0.1（2026-12-04）：首版快照；同日 Codex CLI 台账一致性测试 PASS。
