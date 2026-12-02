# 语义配置与 MCP 问询绑定护栏（Query-Bind Guard）设计稿

| 元数据 | 内容 |
|---|---|
| 文档类型 | 设计稿（Design）；定稿后另开功能 Spec／落地 Plan；**不构成**开发授权 |
| 版本 | **v0.2**（v0.1 §1–§3 ＋ 委托人 2026-11-28 批准：仓侧漂移爆炸半径底线、join 预裁、真实压测验收） |
| 日期 | 2026-11-28 |
| 委托人 | xingchen |
| 方案 | **分层 C**（L1 静态＋L2 live）＋门禁 **B**（强 warning ＋显式确认后可发布）＋**漂移故障隔离** |
| 需求池 | [`REQ-0126`](../backlog/entries/REQ-0126-semantic-query-bind-guard.md) |
| 状态 | 设计 v0.2 已并入委托人底线与压测要求；**仍 ≠ 终稿确权 ≠ 开发授权**；升 Spec 前以本版为准 |

## 0. 已裁定决策

| 议题 | 裁定 |
|---|---|
| 上传底线 | 配置维护期须与 MCP 真实问询绑定预警；不能等到 `lucy_query` 才被动发现表名／字段／Schema 错误 |
| 仓侧漂移底线（2026-11-28 批准） | **小概率、高冲击**。① **加表／加字段**：允许新对象暂时问不出；**禁止**影响历史已有表／已有字段的问询。② **删表／删字段**：对被删对象须提醒「无法查询其数据」；**禁止**连坐同 Schema 未改表、未引用已删字段的正常查询 |
| 故障域 | 以 `(connectionId, sourceName)` 或「单次查询所引用的字段／join」为界；**禁止**「Schema／连接任一 diff → 整连接拒查／整批硬死」 |
| 总体方案 | **分层 C**：L1 静态对照 Manifest／派生列；L2 复用 Spec 190 live 表／列 probe；Wave 3 smoke query **本条外另立 REQ** |
| 门禁强度（B） | 物理表／列不一致与静态引用差 → **默认强 warning**；publish／正式写需 **`acknowledgeQueryBindRisk`** 确认后仍可成交；**不**默认硬拦库差；确认**不得**变成对兄弟表的拒查 |
| 硬错仍硬拦 | YAML 解析失败、形态非法、列类型契约、`ktx sl validate` 失败等既有 blocking **不变** |
| 连接不可达 | probe 失败／超时 → `executionEvidence: blocked_evidence` 或 `unknown`；**不**要求确认；文案区分「没验到」与「验到了不对」 |
| 注入点 | **唯一**：`webui/server/semantic-checks.ts` → `runSemanticTableCheck`；禁止另开平行规则集 |
| 确认 UX | 对齐 P1-91：`pendingConfirmations` 组合确认、保留 validation snapshot、风险摘要 TOCTOU |
| Catalog vs overlay | 两通道同一套 query-bind 规则 |
| Join→已删表（OQ-5） | **仅该次需要该 join 的查询失败并披露依赖失效**；不把依赖方整 source 标成全局不可用；不牵连无该 join 的兄弟表问询 |
| 验收压力（2026-11-28 批准） | **必须**有可重复的**真实压力**证据，载体为 **lint 契约门禁** 和／或 **CI／git hook 回归** 和／或 **测试台真实 UAT 压测**（见 §9）；不得仅靠单测口头声称收口 |
| 非目标 | 改 KTX 上游；完整度硬拦；默认硬拦库差；导航 IA 变更；本条内做 Wave 3 smoke；改 IP 当下自动跑 L2（另流程／后续 REQ） |

### 0.1 待 Spec 冻结的 OQ

| OQ | 预裁 | 说明 |
|---|---|---|
| OQ-1 | batch／维护包：validate 报 warnings；**不**走非 batch 的 409 确认链（同 P1-91）；计划摘要必须可见风险 | 若改为 batch 也强制确认，须委托人另裁 |
| OQ-2 | PUT／import／单表保存正式写：与 publish 同要求 `acknowledgeQueryBindRisk`（或等价字段），避免旁路 | 推荐；Spec 须写清字段名 |
| OQ-3 | 方言段数 hint：仅对已知引擎（如 SQL Server、Doris external catalog）发 `QUERY_BIND_DIALECT_HINT` | 不猜表是否存在 |
| OQ-4 | Wave 3（smoke `lucy_query`／`sl read`）另立 REQ，不塞进本条 Wave 1–2 | — |
| OQ-5 | Join 依赖已删表：仅该次查询失败披露（已裁定并入 §0） | Spec 须写清 MCP 错误／`next_step` 文案边界 |
| OQ-6 | 压测规模：至少「1 坏表／坏列 + N 好表并发 `lucy_query`」在 Docker demo（或登记规模档）跑通；N 与并发数 Spec 冻结 | 默认预裁 N≥3 好、并发≥4；可随 scale baseline 上调 |

## 1. 背景与缺口（摘要）

今日上传／发布门禁保证「YAML／KTX 静态合法」，**不保证** MCP 可问询。`semantic-checks` 三维中执行证据合同写死 `not_applicable`。客户报告形态：错误 YAML 上传通过 → `lucy_query` 失败（错／少 Schema、错物理名、错字段、Manifest 误放 `expr` 等）。

仓侧漂移（加／删表字段、切连接 IP）小概率但一旦误伤会严重破坏问数主路径；本条在上传预警之外，锁定**爆炸半径**与**真实压测**验收。

已有可复用能力：P1-91 组合确认；Spec 190 live-tables／`table-structure-diff`；共享 `runSemanticTableCheck`。

## 2. 受影响画像

| 画像 | 判定 | 说明 |
|---|---|---|
| 治理方 | ↑ | 维护期提前看见绑定风险与确认摘要 |
| 问数方 | ↑ | 减少错配导致的查挂；删对象有提醒；兄弟表问询不被连坐 |
| 运维方 | ＝ | 探针不可达有明示；压测／hook 可回归；不把宿主缺席写成配置错 |
| 管理层 | ＝ | 无导航／首页变更 |

合法且无风险差的发布路径必须零额外确认（主路径可用性）。任一新约束的 UAT 必须同时覆盖「约束触发」与「未改表仍可查」。

## 3. 门禁策略与确认语义

| 阶段 | 行为 |
|---|---|
| validate | L1／L2 差 → `warnings`＋机器可读 `queryBindRisks`（稳定 code）；**不**仅因这些置 `valid:false` |
| publish（非 batch） | 未确认的 query-bind 风险 → `409`，`pendingConfirmations` 含 `acknowledgeQueryBindRisk`；可与 `confirmOverwrite`／`allowManifestShadow` 一次列齐；**保留 snapshot** |
| 确认后 | 允许落盘；release／审计记 `queryBindAcknowledged`＋风险摘要（无凭据、无绝对路径）；**不**禁用同 Schema 其它 source |
| TOCTOU | 确认时风险摘要须与 snapshot 一致；变更则作废并要求重新 validate |
| 探针未跑通 | 不进入 `acknowledgeQueryBindRisk`；披露「未做实库核对」 |

## 4. 检查项

### 4.1 L1 静态（不连库）

| Code | 查什么 | 对照 |
|---|---|---|
| `QUERY_BIND_REF_UNKNOWN` | grain／measures／segments／`expr`／join `on` 引用列 | Manifest 列 ∪ overlay 派生列 ∪ 合法 `column_overrides` |
| `QUERY_BIND_MANIFEST_EXPR` | Manifest `columns` 带 `expr` 等派生 | 禁止形态（手册 gotcha） |
| `QUERY_BIND_DIALECT_HINT` | `table:` 段数与引擎期望不符 | 连接引擎元数据（OQ-3） |
| `QUERY_BIND_IMPORT_DROPPED` | 业务 import 丢弃 `columns`／`joins` | 升入同族 warning |

### 4.2 L2 Live（Spec 190）

| Code | 查什么 | 复用 |
|---|---|---|
| `QUERY_BIND_TABLE_MISSING` | 物理表不在库 | live-tables／单表 probe |
| `QUERY_BIND_COLUMN_MISSING` | 非派生列 ∉ live 列集 | structure-diff／per-table columns |

预算：单表有界超时；批量并行沿用既有上限；超时＝没验到，不伪造成表不存在。

**增（库有、语义无）**：只提升治理可发现性，**永不**因「多了新表／新列」阻断旧 source 问询。

**删（语义有、库无）**：对该对象 warning／MCP 侧明确不可查；兄弟表零影响。

### 4.3 executionEvidence

| 结果 | status | 要确认？ |
|---|---|---|
| L2 通且无表／列差 | `evidence_available` | 否 |
| L2 通且有差 | `evidence_available`＋warnings | 是（仅风险对象） |
| 连不上／超时 | `blocked_evidence`／`unknown` | 否 |
| 仅 L1 | 文案标明未做实库核对 | L1 警告仍走确认 |

禁止再用「本期不要求实库」掩盖已实现的 L2。

## 5. API／UI

- validate：`warnings`、`queryBindRisks`、`executionEvidence`；仅 query-bind 差时 `valid: true`
- publish body：`acknowledgeQueryBindRisk?: boolean`
- UI：硬错与 query-bind 分区；确认控件展示物理名与未知列；探针灰态不与确认混淆
- Catalog Manifest 上传与 overlay／单表／import／工作台：同一检查实现（OQ-2）
- MCP／catalog（删对象）：稳定、可归因文案——「表／字段已从库中移除或不可用，无法查询其数据」；禁止用整 Schema 失败冒充

## 6. 波次

| Wave | 内容 | 门禁 |
|---|---|---|
| 1 | L1＋确认键＋UI／API＋Catalog 对齐＋注入 semantic-checks＋爆炸半径合同进单测／lint | B：warning→确认可过 |
| 2 | L2＋executionEvidence 诚实化＋审计＋**真实 UAT 压测套件**（§9） | 同上 |
| 3 | smoke query（另 REQ） | 另裁 |

## 7. 主路径可用性

- 无风险差：零确认，行为与今日一致
- 有风险差：可确认逃生，不无声卡死；确认不连坐兄弟表
- 库不可达：不强制确认、不伪造成配置错误
- 加对象：旧问询保持；删对象：点杀＋提醒，同 Schema 未改路径保持

## 8. 关联

- 相邻：P1-91（REQ-030-112）overlay 发布护栏；P1-89／P1-90；Spec 190 live discovery；batch Spec 三维合法性合同（本条升维执行证据）；DEVELOPMENT「主路径可用性优先」
- 下一步：本设计 v0.2 → 开功能 Spec／Plan／UAT 套件登记 → 终稿确权 → **另发**开发授权后方可改运行代码

## 9. 真实压力验收（强制）

委托人要求：必须有 **lint** 和／或 **hook** 和／或 **真实 UAT** 承载**真实压力测试**；功能合同收口不得只靠轻量单测叙事。

### 9.1 最低证据组合（Spec 冻结时写死；预裁）

| 层 | 要求 | 作用 |
|---|---|---|
| **A. 契约 lint** | 新增或扩展现有 `lint:*`（或等价 CI 检查）：禁止「按 Schema／连接全局熔断」类 API／文案合同回退；稳定 warning code 词表；爆炸半径不变量在夹具中可断言 | 防回归说辞漂移 |
| **B. Hook／CI** | pre-commit 或 CI job 跑相关单测＋上述 lint；失败阻断合并 | 防未跑门禁合入 |
| **C. 真实 UAT 压测** | 测试台独立套件（建议名 `UAT-SUITE-QUERY-BIND-BLAST`）：Docker demo（或登记规模档）上**真实** MCP／Proxy `lucy_query` | 证爆炸半径 |

**收口门槛（预裁）**：Wave 1 至少 **A＋B**；Wave 2（含 L2／漂移提醒）必须 **A＋B＋C**。缺 C 不得主张「删表／删字段不影响兄弟问询」已在部署实况成立。

### 9.2 UAT 压测必做场景（C）

夹具：同 Schema 至少 1 张「坏」表或「坏」列（物理删除或改名模拟）＋ ≥3 张未改「好」表（OQ-6）。

| 用例 | 操作 | 期望 |
|---|---|---|
| UAT-QB-01 加表 | 库增表，不更新语义 | 旧表 `lucy_query` 全过；新表不可查或不可见 |
| UAT-QB-02 加列 | 库增列，不更新 Manifest | 旧字段／旧 measure 问询全过 |
| UAT-QB-03 删表 | 物理删一表，语义仍在 | 坏表：明确不可查提醒；好表并发查询成功 |
| UAT-QB-04 删字段 | 物理删一列且仍被 measure／grain 引用 | 引用该列的查询失败并提醒；同表未引用该列的路径（若有）及兄弟表成功 |
| UAT-QB-05 join 依赖 | 好表 join 已删表 | 仅该查询失败披露；无 join 的兄弟查询成功 |
| UAT-QB-06 并发压 | ≥4 路并发打好表，同时存在坏表 | 好表成功率／延迟不因坏表存在而系统性失败（阈值 Spec 冻结） |

计时：WebUI 若涉及须分列前台；本套件以 **MCP／API 真实问询** 为主。跑次写入 `docs/qa/uat/suites/.../runs/`；INDEX 登记后方可主张 UAT。

### 9.3 明确不算压测证据

- 只 mock KTX、不打真实 demo DB／Proxy 的「假绿」
- 只验 warning 出现、不验兄弟表成交
- 单表串行成功冒充并发压测
