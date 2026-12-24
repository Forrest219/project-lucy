---
summary: 运维问数连接（lucy-ops）：调用流水、可问治理面、MECE 五档、近窗未访问、表活跃率、日历窗、图≠论述、旧 Role 须显式扩权。
allowed_roles: [lucy_ops_reader]
---

# 运维问数连接（lucy-ops）

只读连接，指向当前实例的审计热库。

## 源一览

| 源 | 交付 | 用途 |
|---|---|---|
| `ops_calls` | W0 | 调用流水；活跃 Agent（窗内去重）；Q 口径见企业价值指标 |
| `ops_call_tables` | W0 | 调用 × 来源表；拒绝与生成 SQL |
| `ops_inquiries` | W0 | 有效问询；不含原文 |
| `ops_agents` | W1 | 配置 Agent 人口；可用 Token 合计 |
| `ops_tokens` | W1 | `(agent_id, token_label)` 调用量（D23＝E） |
| `ops_agent_activity` | W1 | UTC `call_day` 窗口活跃 |
| `ops_question_kpi_agents` | W1 | Q4 MECE ①–⑤ |
| `ops_grant_paths` | W2 | 授权路径（builder） |
| `ops_access_paths` | W2 | 访问路径（builder） |
| `ops_edge_signals` | W2 | 边状态／`confirmedUnauthorized` |
| `ops_map_nodes` | W2 | 图节点 |
| `ops_map_meta` | W2 | counts／raw／denied／coverage／orphan |
| `ops_table_adoption` | W2 | 近窗未访问／表活跃率（Q5／Q6） |
| `ops_semantic_coverage` | W2 | 语义覆盖／资产激活（M5／M6） |
| `ops_latency_daily` | W2 | Q 日 P50／P95（M8） |
| `ops_monthly_retention` | W2 | 六个完整月两类留存（M2） |

W0 与治理源 **查询分支分离**：旧源不走治理快照、拒绝任何 `gov.*`；治理源缺省窗＝`gov.calendar_days=30`（Asia/Shanghai，含今日半开公式）。

## 图 ≠ 论述

访问关系图是静态呈现；问数论述按查询窗动态物化。**不要求**与 `/admin/access-map` 页展示数字逐格一致。路径／边／覆盖率对账 **builder／投影**（`ops_map_meta`），不对页面折叠与凭证清单 UI。`ops_tokens` 按 Agent×label 归因，**故意不对齐**图凭证清单聚合（D23＝E）。

## 三套人口（勿混）

| 问法 | 口径 | 源 |
|---|---|---|
| 有效／配置 Agent | 配置 Agent 人口（access.yaml 全集，含未启用） | `ops_agents` |
| 活跃 Agent | 窗口活跃 Agent（§4.2＝默认用量∧自追问排除） | `ops_agent_activity` |
| 近 N 活跃 Agent | Spec 189 名册卡片 | **不是**本连接默认 |
| 可用 Token | 名册 availableTokenCount | `ops_agents.available_token_count` |
| 业务活跃 Token | 使用概况 | 本连接不答 |
| `token_label` 去重 | **禁止**称为任何 Token 人口 | — |

§4.2 事件集 ≠ Spec 189 近 N 活跃分子。

## Q4 MECE 五档

配置 Agent × 窗口；最深水位只归一档（⑤→④→③→②→①）：

1. 窗口无记录 — 协议=0 ∧ 默认用量=0  
2. 窗口仅连接 — 协议>0 ∧ 默认用量=0  
3. 窗口轻量业务未问 — 有默认用量；查数=0；真实问询=0（含失败 begin）  
4. 窗口查数未问 — 查数>0；真实问询=0  
5. 窗口问询活跃 — 真实问询>0  

禁止「从未连接」。工具／问询分界＝Spec 194。

## Q5 近窗未访问／Q6 表活跃率

- **近窗未访问表**：授权面表集合中，查询窗口内无 allow 且非评测探针的访问（D17＝C）。**不是**「上线以来从未访问」，也**不是**「上线 30 天从未访问」。旧问法须改述后再答。  
- **表活跃率**＝`active_days/denom_days`（D19）：`active_days`＝窗内 Asia/Shanghai 日中至少 1 次访问的日数；`denom_days`＝`[start,end)` 相交上海日历日数（&lt;1 则不可用）；deny／评测探针不计；新表仍用全窗分母并披露 `days_online_in_window`。

## 日历窗（SC-24）

`calendar_days=N`、时区缺省 Asia/Shanghai、`asOf` 时刻：

- `endExclusive = startOfCalendarDay(asOf) + 1 day`  
- `startInclusive = endExclusive - N days`  

例：`asOf=2026-11-01T12:00:00+08:00`、N=30 → `[2026-10-03T00:00:00+08:00, 2026-11-02T00:00:00+08:00)`（含今日，不是「此前 N 个完整日」）。

## 旧 Role 扩权（D22）

ensure／升级只扩展 `lucy-ops.enabled_tables` 与标准语义／Skill／Wiki；**不**改已落盘正式 Role 的 `names`（D22）。参考模板列出当前 16 源；Docker demo 与存量客户 Role 若仍是此前 12 表，须管理员显式扩表或从模板新建。W0-only 负例用独立 UAT frozen 夹具。未扩权时新源应 **deny**，不得静默空结果冒充无能。

## 企业价值指标（M1–M8）

Q＝默认业务分类且自排除后，`tool IN ('lucy_query','data_query_run')` 且 `call_access_class IN ('interactive','integration')`。GET 404 不进入 Q。比率 0–1，分母零为 NULL。

| 指标 | 复算 |
|---|---|
| M1 | 按类：D 日 Q 去重 Agent＝DAU；含 D 的近 30 CST 日去重＝MAU；粘性＝DAU/MAU。源 `ops_calls`，用 `call_day_cst`。 |
| M2 | `ops_monthly_retention.m2_retention_rate`；interactive 为主，integration 另列。 |
| M3 | `ops_inquiries.inquiry_count`，按创建时间 CST 日／周／月。 |
| M4 | `query_ok_count/query_call_count`；解决率按 `(agent_id, trim(effective_turn_id))` 且 `usability_status=usable`。 |
| M5 | 成功 Q 表数÷表数；全量与 `is_granted=1` 各算一次。源 `ops_semantic_coverage`。 |
| M6 | `is_semantically_done` 之和÷表数；高频子集用 `is_top20=1`。 |
| M7 | `ops_map_meta`：`denied_calls/raw_calls` 与 `orphan_grants/grant_paths`。 |
| M8 | `ops_latency_daily.p50_ms`／`p95_ms`。5xx 可用率不在本连接。 |


## W0 流水口径

两视图同一事件集：默认用量再排除本连接自身追问（整事件）。对调用流水人口仍**只回答活跃 Agent**。

- **不把 `token_label` 去重称为业务活跃 Token**（也禁止称为活跃用户或任何 Token 人口）。
- **业务活跃 Token** 以使用概况为准；本连接不答。
- **访问账户不在本连接**。
- **`call_day` 是 UTC 日历日**。问「过去 7 天」时过滤这 7 个 UTC 日，并写明窗口是 UTC。
- **生成 SQL 不作为默认分组**；高基数，过滤后取明细。


## 混合问题与榜名（REQ-0228）

### 混合问题：统计子答案＋活态子答案

问题同时要「历史统计」和「此刻状态」时（例：「最近调用量掉了，是不是实例有问题？」），拆成两问，各答各的：

1. **统计子答案**：走本连接的 `lucy_query`（`ops_*` 源），带窗口与 `as_of`。
2. **活态子答案**：走运维探针 `lucy_ops_runtime_status`（实例就绪、版本、执行层）／`lucy_ops_publish_status`（发布权威、同步待办、最近 catalog reload）。库存与连接类另有 `lucy_ops_connection_status`（连接清单、最近一次已存连通结果、已验证缓存中的列漂移；缓存项带 `stale`／`cache_age_seconds`，无缓存是 `unready`，不是正常）、`lucy_ops_semantic_inventory`／`lucy_ops_skill_inventory`（仅文件计数）、`lucy_ops_wiki_inventory`（页面清单，不含正文；`total:null` 表示枚举不完整，不得当作 0）。故障诊断另有 `lucy_ops_diagnose`（须单独授权，不在探针角色模板里）。只有 `tools/list` 里能看到才调用；看不到或被拒时答「活态这一半未取（未授权或未配置探针）」，不得用统计去猜活态。

规则：

- 两个子答案**各自带 `as_of`**，**不合成单一结论数**；缺一半就写「另一半未取」及原因。
- 探针每个项独立有 `read_state`：`unready` 表示这一项没读到，不是正常；`forbidden` 表示无权；只有 `ok` 项才有数据，并看 `finding`（`attention` 须提示）。
- `pending_total` 为 `null` 表示无法证明数量，不是 0；`stale:true` 须披露旧数据时点。
- 探针只读：不触发发布、reindex、reload。本轮探针**尚未覆盖**公开入口可达、镜像摘要、审计库字节／行、最近 reindex 结果，这些项会是 `unready`，不要用其它来源替代。

### 诊断混合题（例：「最近异常从何时开始？」）

1. **统计子答案**：`lucy_query` 查 `ops_*` 的失败／拒绝调用，按时间给出窗口内的分布与 `as_of`。
2. **活态子答案**：`lucy_ops_diagnose`，入参 `request_id`（精确匹配，只返回该请求）或 `time_window: {since, until}`（必须有上下界，不超过 24 小时），至少给一个；同时给就取交集。每行只有 `kind`、`faultDomain`、`ts`、`requestId`，按时间降序。

规则：

- `causal_records` 为 `unready`：`store_missing` 表示记录文件不存在，`read_failed`／`item_timeout` 表示没读到——都是「诊断这一半未取」，不是「没有异常」。
- `data.result` 为 `no_entries_observed`：已读范围内没观测到记录。覆盖是 `unknown`（`no_write_watermark`：没有写入水位），**不得**答成「没有发生异常」或「找不到」。
- `reason` 含 `rows_skipped`（有坏行）或 `retention_limited`（记录已被淘汰）时覆盖为 `partial`，须披露。
- `truncated:true` 时 `earliest_at` 只代表已返回样本的最早时间，**不得**说成异常起点；记录环只保留约 24 小时。
- 两个子答案各带 `as_of`，不合成一个起点时间；缺一半写「另一半未取」。

### 榜名：「业务用量」与「不含控制面调用榜」

- 「业务用量」「调用量排行」＝既有**默认榜**（默认用量口径）。该榜**含控制面调用**（`lucy_ops_*` 调用同样计入，包括运维探针的轮询）。答复须披露「含控制面调用」，并提示可以问「不含控制面调用榜」。
- 仅当用户**明确要求**排除控制面／运维调用时，才答「不含控制面调用榜」：对 `ops_calls` 明细要求 `tool` 不属于下列控制面登记工具。**使用显式名单，不用 `LIKE`**（`_` 是通配符，会误排除）。名单必须与实例的控制面登记表一致：

<!-- control-plane-tools:start -->
`lucy_ops_connection_tables`、`lucy_ops_source_import`、`lucy_ops_concept_list`、`lucy_ops_concept_show`、`lucy_ops_concept_summary`、`lucy_ops_concept_scan`、`lucy_ops_concept_set_canonical`、`lucy_ops_concept_reject`、`lucy_ops_runtime_status`、`lucy_ops_publish_status`、`lucy_ops_connection_status`、`lucy_ops_semantic_inventory`、`lucy_ops_skill_inventory`、`lucy_ops_wiki_inventory`、`lucy_ops_diagnose`
<!-- control-plane-tools:end -->

- 答复带窗口、分组与事件范围。W1 的 Token／Agent 聚合已丢失工具维度，**不得**用于不含控制面调用榜；来源无法分离时直接说「不可算」。
