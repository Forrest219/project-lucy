---
name: ops-questioning
title: 运维问数
version: 1.2.0
domain: lucy-ops
status: published
roles_allowed: [lucy_ops_reader]
prerequisites:
  sources:
    - "lucy-ops.ops_calls"
    - "lucy-ops.ops_call_tables"
    - "lucy-ops.ops_agents"
    - "lucy-ops.ops_tokens"
    - "lucy-ops.ops_agent_activity"
    - "lucy-ops.ops_question_kpi_agents"
    - "lucy-ops.ops_grant_paths"
    - "lucy-ops.ops_access_paths"
    - "lucy-ops.ops_edge_signals"
    - "lucy-ops.ops_map_nodes"
    - "lucy-ops.ops_map_meta"
    - "lucy-ops.ops_table_adoption"
    - "lucy-ops.ops_inquiries"
    - "lucy-ops.ops_semantic_coverage"
    - "lucy-ops.ops_latency_daily"
    - "lucy-ops.ops_monthly_retention"
  wiki_docs:
    - "lucy-ops/ops-questioning.md"
triggers:
  - "谁被拒绝"
  - "生成 SQL"
  - "哪张表被问得最多"
  - "活跃 Agent"
  - "调用流水"
  - "裁决原因"
  - "有效 Agent"
  - "配置 Agent"
  - "可用 Token"
  - "沉默"
  - "连续 N 天未访问"
  - "窗口无记录"
  - "窗口仅连接"
  - "窗口轻量业务未问"
  - "窗口查数未问"
  - "窗口问询活跃"
  - "正式问询"
  - "真实问询"
  - "闲置授权"
  - "需复核"
  - "确凿越权"
  - "授权路径"
  - "访问路径"
  - "原始调用"
  - "近窗未访问"
  - "表活跃率"
  - "访问关系图"
  - "治理投影快照"
description: 运维问数 SOP：调用流水 + 可问治理面（人口、MECE、图结构、近窗未访问、表活跃率）。图≠论述；D23≠图凭证清单。
---

# 运维问数

本连接只读当前实例审计热库。源分三类：

| 类 | 源 | 说明 |
|---|---|---|
| 旧源 W0 | `ops_calls`、`ops_call_tables`、`ops_inquiries` | 调用流水／有效问询；**不**接受 `gov.*`；无 snapshot |
| 治理源 W1 | `ops_agents`、`ops_tokens`、`ops_agent_activity`、`ops_question_kpi_agents` | 人口／活跃／MECE；经 `gov.*` |
| 治理源 W2 | `ops_grant_paths`、`ops_access_paths`、`ops_edge_signals`、`ops_map_nodes`、`ops_map_meta`、`ops_table_adoption`、`ops_semantic_coverage`、`ops_latency_daily`、`ops_monthly_retention` | 图结构／表采用／价值 KPI；同源 access-map **builder** |

**图是静态的，论述是动态的，两者不必对等。** Token 用量以问数 `(agent_id, token_label)` 为准（D23＝E），**不对账** access-map 图凭证清单。路径／边对账 builder／投影，不对页面折叠数字。

## 路由（Q1–Q6）

先澄清歧义（D4／D5），再选源：

1. **Q1 有效 Agent／Token 数量**  
   - 「有效 Agent」默认＝**配置 Agent 人口** → `ops_agents.agent_count`  
   - 问句含「活跃」→ **窗口活跃 Agent** → `ops_agent_activity`  
   - 「Token 数量」默认＝**可用 Token 人口** → `ops_agents.available_token_count`  
   - **禁止** `count(distinct token_label)` 当任何 Token 人口  
   - 业务活跃 Token → 指向**使用概况**，本连接不答

2. **Q2 过去 7 天哪些 Agent 访问了** → `ops_agent_activity`；显式传 `gov.window_hours=168` 或按 UTC `call_day` 过滤近 7 日；回答写明 UTC。

3. **Q3 连续 30 天没有访问** → **沉默 Agent**＝配置人口 − 窗口活跃；窗用 `gov.calendar_days=30`（缺省上海日历日，含今日）。不是「从未连接」。

4. **Q4 访问如何区分** → `ops_question_kpi_agents`；MECE 五档（最深水位只归一档）：  
   - ① 窗口无记录  
   - ② 窗口仅连接  
   - ③ 窗口轻量业务未问（含失败的 `lucy_begin_question`、浏览／准备／运维／未分级）  
   - ④ 窗口查数未问  
   - ⑤ 窗口问询活跃  
   禁止输出「从未连接」。别名「窗口浏览未问」→ ③。

5. **Q5 近 30 天哪些表没有被访问** → **近窗未访问表** → `ops_table_adoption` 且 `window_unvisited=1`。  
   - 人口＝当前授权面／可启用表（grant 可解析），不是「流水里出现过的表」。  
   - 若用户说「从未访问」「上线 30 天从未访问」：**必须先改述**为近窗未访问，再答 C；禁止答成上线以来从未。  
   - deny／评测探针不计为访问。

6. **Q6 哪些表活跃率高** → `ops_table_adoption.activity_rate`＝`active_days/denom_days`（Asia/Shanghai；denom&lt;1 不可用）。披露 `days_online_in_window`。

图结构／边／确凿越权／原始调用／拒绝 → `ops_map_meta`／`ops_edge_signals`／paths／nodes（§5.4）。`gov.focus_token_label` **不**改变授权路径物化。

窗参数一律走 `lucy_query.filters` 的 `gov.*`（`gov.window_hours`∈{24,168}；`gov.calendar_days`∈{7,30}+可选 `gov.calendar_tz`；或成对 `gov.start_iso`/`gov.end_iso`）。多种窗互斥。旧源带任何 `gov.*` 会 `invalid_arguments`。

## 旧 Role 扩权（D22／SC-17c）

参考模板的 `lucy_ops_reader` 列出当前 16 个 sourceName。Docker demo 与存量／客户已落盘 Role 若仍是此前 12 表——ensure **不**自动改 `access.yaml`（D22）；新源 deny 时说明须管理员显式扩表或从参考模板新建。W0-only 负例用独立 UAT frozen 夹具，不要报成「无能数据」。

## 企业价值指标（M1–M8）

平台 KPI 使用无 focus、默认 trust、Asia/Shanghai、左闭右开窗口。比率输出 0–1 原值，分母为零返回 NULL。Q＝`ops_calls` 中 `tool` 为 `lucy_query` 或 `data_query_run` 且 `call_access_class` 为 `interactive` 或 `integration`；排除 probe、未知类与 GET。

- **M1 DAU／MAU／粘性**：按类统计 D 日及含 D 的近 30 个 CST 日内 Q 的去重 `agent_id`（去掉空 Agent），粘性＝DAU/MAU。跨日不累加日活。例：`ops_calls.query_call_count` 按 `call_access_class`、`call_day_cst` 分组。
- **M2 交互次月留存**：读 `ops_monthly_retention`，主指标取 `interactive`，另列 `integration`。`m2_retention_rate = retained_agents / prev_month_active_agents`。
- **M3 有效问询量**：`ops_inquiries.inquiry_count`，按 `inquiry_day_cst`；保留历史 NULL 类。不读原文。
- **M4 查数成功率／问询解决率**：成功率＝`query_ok_count / query_call_count`。解决率按 `(agent_id, trim(effective_turn_id))`，组内至少一次 `outcome=ok` 且 `usability_status=usable` 即解决；缺键只计调用与缺归因。
- **M5 资产激活率**：`activated_table_count / table_count`，已授权口径分子分母同时限 `is_granted=1`。
- **M6 语义覆盖率**：全量 `semantically_done_count / table_count`；高频子集 `top20_done_count / top20_table_count`；另列 defined 比例。与 `ops_map_meta.coverage_ratio` 分开。
- **M7 权限治理健康度**：同快照 `denied_calls / raw_calls`、`orphan_grants / grant_paths`，并给出四项原数。不套用 Q。
- **M8 时延**：`ops_latency_daily` 按日×类读 `p50_ms`／`p95_ms`。5xx 可用率归网关与外部探活，本连接不答。

新 W2 三源只支持默认 trust、无 focus、CST。读行时按除 `snapshot_id` 外的业务键，并带行数度量，禁止拼接跨代。

## 调用流水口径（W0，保留）

两张旧视图＝默认用量 ∧ 自追问整事件排除。对**调用流水人口**仍只回答活跃 Agent（窗内 `ops_calls.agent_id` 去重）；配置人口走 W1 `ops_agents`。

- **不把 `token_label` 去重称为业务活跃 Token**（也禁止称为活跃用户或任何 Token 人口）。
- **业务活跃 Token** 以使用概况为准；本连接不答。
- **访问账户不在本连接**；不查 `ui_page_views`。
- **`call_day` 是 UTC 日历日**（`ts` 的 UTC 日历日）。问「过去 7 天」时过滤这 7 个 UTC 日，并在回答里写明窗口是 UTC。
- **生成 SQL 不作为默认分组**：只在已按表、Agent、结果或 `request_id` 过滤之后取出。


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
