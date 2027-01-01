---
name: ops-questioning-diagnostics
title: 运维问数扩展细则：混合问题、故障诊断与榜名
version: 1.0.0
domain: lucy-ops
status: published
roles_allowed: [lucy_ops_reader]
prerequisites:
  wiki_docs:
    - "lucy-ops/ops-questioning-diagnostics-and-boards.md"
triggers:
  - "混合问题"
  - "诊断混合题"
  - "不含控制面调用榜"
  - "lucy_ops_diagnose"
description: 运维问数扩展引用：统计＋活态探针拆分、诊断覆盖率与不含控制面调用榜显式排除名单。
---

# 运维问数扩展细则

由 `ops-questioning` 入口按需引用。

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
`lucy_ops_connection_tables`、`ops_semantic_publish`、`lucy_ops_source_import`、`lucy_ops_concept_list`、`lucy_ops_concept_show`、`lucy_ops_concept_summary`、`lucy_ops_concept_scan`、`lucy_ops_concept_set_canonical`、`lucy_ops_concept_reject`、`lucy_ops_runtime_status`、`lucy_ops_publish_status`、`lucy_ops_connection_status`、`lucy_ops_semantic_inventory`、`lucy_ops_skill_inventory`、`lucy_ops_wiki_inventory`、`lucy_ops_diagnose`、`gov_wiki_content_apply`、`gov_wiki_access_apply`、`gov_role_apply`、`gov_row_policy_apply`、`gov_role_read`、`gov_row_policy_read`、`gov_agent_read`、`gov_agent_apply`、`gov_token_read`、`gov_token_apply`、`gov_schema_manifest_apply`、`gov_source_semantic_get`
<!-- control-plane-tools:end -->

- 答复带窗口、分组与事件范围。W1 的 Token／Agent 聚合已丢失工具维度，**不得**用于不含控制面调用榜；来源无法分离时直接说「不可算」。
