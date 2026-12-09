# lucy-ops SQLite 缺陷／gap／优化计划

| 元数据 | 内容 |
|---|---|
| 文档名称 | lucy-ops SQLite 缺陷／gap／优化计划 |
| 文档类型 | Roadmap／对齐评估（**不是**功能 Spec；**不构成**开发授权） |
| 版本 | v1.0.2 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [题库 v1.0](lucy-20261209-platform-ops-askable-question-bank.md)；`governance-snapshot.ts`；`proxy/audit.ts` W0 视图；`admin/audit.ts` `config_change_log`；可问治理面 Spec |
| 适用范围 | 定稿 100 问对齐当前 audit SQLite；缺陷定性；分期优化输入 |
| 输出位置 | `docs/roadmap/lucy-20261209-platform-ops-sqlite-gap-upgrade.md` |
| 状态 | 提案／对齐评估；统计线（REQ-0226）输入；N-10／N-11 已移交 REQ-0228 探针；未立项为独立 Spec；未获开发授权 |
| 授权边界 | **本评估 ≠ 伞形 REQ 入池 ≠ Spec 终稿 ≠ 开发授权** |

## 0. 结论（一页）

同一物理库 `.ktx-ui/audit.sqlite`（可 `LUCY_AUDIT_DB`）里：

- **调用／人口／图／采用**已投影为 `ops_*`（W0 视图 + W1/W2 快照表），可支撑题库里约 **29 covered + 部分 partial**。
- **创建／删除／启停／签发／吊销／续期／配置变更时间线**只存在于同库的 `config_change_log`（及 Admin 派生 `createdAt`），**从未进入 `ops_*`**。这是题库里 **14 条 `gap`** 的根因，也是「首次调用≈新建」事故的产品结构原因——不是忘写一列，而是可问面故意停在「名册快照×调用流水」，把生命周期留在控制面。
- **优化主线**：把「已提交治理变更」做成可问投影（首切片仅 OPS-A-03），并给答案挂**审计覆盖水位**；禁止用 `MIN(ops_calls.ts)` 或 `token_label` 去重冒充人口／创建。

```mermaid
flowchart LR
  subgraph auditDb [audit.sqlite]
    accessLog[access_log]
    ccl[config_change_log]
    turns[conversation_turns]
    opsW0[ops_calls views]
    opsW12[ops_agents W1 W2 tables]
  end
  accessLog --> opsW0
  accessLog --> opsW12
  turns --> opsW12
  ccl -.->|Admin createdAt only| adminUI[Admin agents]
  ccl -.->|NOT projected| opsGap[ops lifecycle gap]
```

## 1. 现行 SQLite 资产清单

### 1.1 文件与连接

| 项 | 事实 |
|---|---|
| 物理库 | `<projectRoot>/.ktx-ui/audit.sqlite` 或 `LUCY_AUDIT_DB` |
| lucy-ops 连接 | 指向**同一文件**的只读问数连接，不是第二套库 |
| 解析 | `webui/server/ops-evidence/connection-block.ts` |

### 1.2 W0（视图，无 `gov.*`）

来源：`webui/server/proxy/audit.ts` `recreateOpsEvidenceViews`。

| 对象 | 形态 | 列（摘要） | 事件集 |
|---|---|---|---|
| `ops_calls` | VIEW | event_id, ts, agent_id, token_label, tool, outcome, duration_ms, decision_reason, error_detail, generated_sql, tables_json, request_id | 默认用量 ∧ 自追问整事件排除 |
| `ops_call_tables` | VIEW | 上列 − tables_json ＋ connection_id／schema／source／physical_table | 同上 + `access_log_sources` |

### 1.3 W1／W2（快照表，经 `gov.*`）

来源：`webui/server/ops-evidence/governance-snapshot.ts` `ensureGovernanceSnapshotTables`／`materializeW1`／`materializeW2`。

| 表 | PK | 列（摘要） | 物化输入 |
|---|---|---|---|
| `ops_agents` | snapshot_id, agent_id | agent_name, **enabled**, role_id, configured_token_count, available_token_count | access.yaml 名册；**无** created_at／workloadClass／expires |
| `ops_tokens` | snapshot_id, agent_id, token_label | call_count, last_used | access_log 按 (agent,label) 聚合；**无**凭证代次／expires／签发审计 |
| `ops_agent_activity` | snapshot_id, agent_id, call_day | call_count | UTC `date(ts)` |
| `ops_question_kpi_agents` | snapshot_id, agent_id | tier*, protocol／default_usage／query／real_question counts | access_log + conversation_turns |
| `ops_grant_paths`／`ops_access_paths`／`ops_edge_signals`／`ops_map_nodes`／`ops_map_meta` | 见源码 | 授权／访问／边／覆盖率 | access-map builder |
| `ops_table_adoption` | snapshot_id + 表键 | window_unvisited, active_days, denom_days, activity_rate, days_online_in_window | Q5／Q6 |

\* MECE 五档在 KPI／Skill，不另开生命周期表。

### 1.4 同库未投影（控制面／审计）

| 对象 | 与题库关系 |
|---|---|
| `config_change_log` | A-03／A-05～07／T-02～04／K-01～03 的**唯一诚实事件源**；列含 `ts, change_type, target_id, write_status, idempotency_key, actor…`；索引有 `(ts)`／`(target_id,ts)`／`(file_path,ts)`／`(asset_kind,ts)`，**无** `(change_type, write_status, ts)` |
| Admin `createdAt` | `agents.ts`：`MIN(ts) WHERE change_type='agent_create'`——**仅 Admin**，非 lucy-ops 源 |
| Token `expires` | YAML／名册读入后只折进 `available_token_count`，不落 `ops_*` 列 |

## 2. 缺陷定性（相对定稿题库）

下列是**现行设计／数据面缺陷**，不是「还没排期的功能点」空泛列表。

| ID | 缺陷 | 证据 | 题库冲击 |
|---|---|---|---|
| D-SQ-01 | **同库双通道**：创建时刻在 `config_change_log`，可问名册 `ops_agents` 无时间戳 | Admin 有 `createdAt`；`ops_agents` CREATE 无列 | A-03 等被逼用首次调用近似 → 违反题库硬禁 |
| D-SQ-02 | **生命周期完全未投影** | 无 `ops_*_changes`；W1 INSERT 不读 CCL | 14 条 `gap` 全集 |
| D-SQ-03 | **过期只折叠为可用人口** | `availableTokenCount` 折叠 expires | T-05「N 天内将过期」无法诚实答 |
| D-SQ-04 | **无审计覆盖水位可问字段** | 无 snapshot／meta 披露「窗内审计是否连续」 | A-03 默认只能报「已观测创建」；缺覆盖语义易报假 0 |
| D-SQ-05 | **凭证代次未进问数面** | `ops_tokens` 仅 label 用量 | T-08 deferred；T-09 不得宣称（Admin 证据亦待核） |
| D-SQ-06 | **窗类型易混** | W0／activity 用滚动或 UTC day；治理日历另有上海日 | D-01 明确禁 168h 冒充 7 UTC 日；实现／Skill 须分题 |
| D-SQ-07 | **CCL 查询索引未按生命周期窗优化** | 缺 `(change_type, write_status, ts)` | 投影或 Admin 大窗扫描成本；非正确性但属性能债 |
| D-SQ-08 | **partial 路由债** | 物理列已有（enabled／role／duration／tool…）但 Skill 缺省路由待核 | 16 条 partial：多半不是新表，是合同／Skill／ensure |

**非缺陷（勿误修）：**

- `token_label` 不可当 Token 人口（D23）——有意合同。
- W0 拒 `gov.*`（N01）——有意隔离。
- 图页数字与问数不对齐——有意 Non-Goal。
- health／runbook／Admin 通道题（约 37 条 channel_other＋admin_only）——**不是** lucy-ops SQLite gap。

## 3. 对齐矩阵（定稿 100 问 × 数据面）

覆盖态沿用题库；本表只补 **SQLite 动作**。

### 3.1 拟归 lucy-ops 且需投影／合同动作（`gap` = 14）

| 题 ID | Pri | SQLite 缺口 | 建议动作 | 波次 |
|---|---|---|---|---|
| OPS-A-03 | P0 | 无已提交 `agent_create` 可问投影＋覆盖披露 | 新表或受控视图 `ops_agent_changes`（见 §4）；默认「已观测」 | **首切片** |
| OPS-A-05 | P1 | 无 `agent_delete` 投影 | 同表扩 change_type | 1b |
| OPS-A-06 | P1 | 无 create−delete 事件净差 | 度量／Wiki；≠ 名册差分 | 1b |
| OPS-A-07 | P1 | 无 enabled 翻转事件 | 自 patch 摘要解析或专用 change_type | 1b |
| OPS-A-10 | P1 | 无 workloadClass 列 | `ops_agents` 加列自名册 | 后置 |
| OPS-A-11 | P1 | 依赖 A-03 ∩ activity | A-03 后集合差 | 1b+ |
| OPS-T-02～04 | P1 | 无 token_create／revoke／renew 投影 | `ops_token_changes` | 2 |
| OPS-T-05 | P1 | 无 expires 列 | `ops_token_roster` 或 agents 旁路 expires 投影 | 2 |
| OPS-C-11 | P1 | 合同／同分母；KPI **已有** real＋default_usage | **优先 Skill／度量合同**，勿先加表 | 校准 |
| OPS-K-01～03 | P1 | 无通用已提交变更投影 | `ops_config_changes` 或复用 changes 宽表 | 3 |

### 3.2 `partial`（16）— 多数不改 SQLite 表结构

| 类型 | 题例 | 动作 |
|---|---|---|
| 列已有、路由待核 | A-02 enabled；A-09 role；T-06／T-07；C-05；E-04～06 | Skill／Wiki／UAT 核证 → 可升 `covered` |
| 需披露／集合差 | D-07；G-08；S-04；S-06；C-07 缺小时；C-10；P-01 | 合同说明或轻量度量；小时级另开题 |
| C-11 | 见上 | 合同优先 |

### 3.3 `covered`（29）

W0／W1／W2 已支撑 Q1–Q6 族与图／采用主路径。优化时 **回归不得破坏**；D-01 禁止用 `gov.window_hours=168` 冒充 7 UTC `call_day`。

### 3.4 非 lucy-ops SQLite（题库 v1.2＝102）

本升级主线只收口**数据统计**投影（既有 `gap` 生命周期计数等）。  
**不管**能力探查、reindex 触发、health／runbook 执行类（含 N-05 操作态）。**N-10／N-11 已于 2026-12-09 整体分工中移交 [REQ-0228](../backlog/entries/REQ-0228-ops-observability-and-control-surface.md) 探针（活态读数；证据在 Admin API，今日无 `ops_*`，也不应把活态塞进快照表）**；43 问归属见其 [Spec §1.2](../specs/lucy-20261209-ops-observability-control-surface-spec.md)。

## 4. 优化计划（提案；≠ 开发授权）

### 4.1 目标架构（生命周期可问）

```mermaid
flowchart TD
  ccl[config_change_log committed]
  mat[materialize lifecycle slice]
  oac[ops_agent_changes]
  otc[ops_token_changes]
  oag[ops_agents plus created_at optional]
  cov[snapshot coverage watermark]
  ccl --> mat
  mat --> oac
  mat --> otc
  mat --> oag
  mat --> cov
  oac --> mcp[lucy-ops MCP]
  otc --> mcp
  oag --> mcp
  cov --> mcp
```

**冻结口径（继承题库）：**

- A-03 计数＝窗内已提交 `agent_create` **操作数**（idempotency／行 id 消重试，**不按** agent_id 折叠）。
- 窗＝上海日历半开（对齐治理日历）。
- 无覆盖证明 → 答「已观测」；禁止假 0；禁止首次调用。
- 存量 Role `names` 未扩表 → 诚实 deny（D22），不静默空结果。

### 4.2 波次

| 波次 | 范围 | SQLite／资产 | 验收要点 |
|---|---|---|---|
| **0 定稿对齐** | 本题库 v1.0＋本文 | 文档 | 覆盖态与表列对账无矛盾 |
| **1 首切片** | 仅 **OPS-A-03** | `ops_agent_changes`（最少：snapshot_id, event_id, ts, change_type, agent_id, write_status）＋覆盖水位字段；Manifest／overlay／Skill／Wiki／ensure；索引 `(change_type, write_status, ts)` | MCP：窗内 create 计数＝夹具 CCL；禁 first-call；覆盖未知披露 |
| **1b** | A-05～07、A-11 | 同表扩 delete／enable 翻转；与 activity 集合差 | 事件净差≠名册差分披露 |
| **2** | T-02～05 | `ops_token_changes`＋expires 投影 | 操作数／凭证数分列；将过期人口 |
| **3** | K-01～03 | 宽表变更投影或复用 | change_type／target 排名 |
| **校准并行** | partial→covered；C-11 合同；H/E/K/P/X 通道 | Skill／runbook；**可不改表** | 路由 UAT；D-01 窗类型 |
| **回归常驻** | Q1–Q6／W0 | 不改旧视图语义 | N01／自排除／默认用量 |

### 4.3 首切片文件触点（实现时；现未授权改代码）

| 区域 | 路径 |
|---|---|
| 物化 | `webui/server/ops-evidence/governance-snapshot.ts`（或并列 `lifecycle-snapshot.ts`） |
| 视图／ensure | `webui/server/proxy/audit.ts`、`ops-evidence/ensure.ts`、`contract.ts`、`stock-digests.ts` |
| CCL／索引 | `webui/server/admin/audit.ts` |
| 语义 | `semantic-layer/lucy-ops/*`＋`webui/config/ops-evidence/semantic-layer/lucy-ops/*` |
| Skill／Wiki | `skills|wiki|config/.../lucy-ops/ops-questioning.md` |
| 测试 | ops-evidence 单测＋MCP UAT（创建／覆盖未知／禁 first-call） |

### 4.4 明确不做（本评估窗）

- 100 问全部投影进 lucy-ops。
- 用 `ops_calls` 首次出现近似创建／删除。
- 开放 actor IP／原文／凭证明文到问数面。
- 改 access-map 图页凭证聚合或 D23。
- 把 health／备份／镜像摘要塞进 `ops_*`。
- 未入池／未终稿／未开发授权前改运行代码。

## 5. 与需求池衔接（下一步，待另授）

1. 伞形 **REQ-0226** 已入池（S2｜Spec v1.0 终稿已确权；暂不进入开发）；链题库 v1.2＋本文。  
2. 首切片 Spec／Plan：**仅 OPS-A-03**（对抗审进行中）。  
3. 终稿确权后，**另发**开发授权再动 SQLite／语义／Skill。

## 6. 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-12-09 | 对照题库 v1.0 首次对齐；缺陷 D-SQ-01～08；14 gap 波次；首切片 A-03 |
| v1.0.1 | 2026-12-09 | 题库 v1.1→v1.2：统计收口；N-10／N-11 保留；N-05 能力探查撤回；SQLite gap／A-03 首切片不变 |
| v1.0.2 | 2026-12-09 | 整体 review 与分工：N-10／N-11 移交 REQ-0228 探针；E-07／E-08 记 R1 待核；SQLite gap／A-03 首切片不变 |
