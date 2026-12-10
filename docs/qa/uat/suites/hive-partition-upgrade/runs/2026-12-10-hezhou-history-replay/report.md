# hezhou 历史真实调用复现（2026-12-10）

## 结论与范围

**FAIL（本次六表 DQC 可用性抽检：5 成功、1 Timeout）**。历史问询 38085 对应的 `hive-1.ods.ods_ocpx_statistics` 两日期计数在当前 hezhou MCP 下再次返回 `errCode = 2, detailMessage = Timeout`，端到端 36.064 秒。原始日期值无法从本地脱敏审计恢复，**原参数精确重放为 BLOCKED**；以下均为真实历史原表、同调用形态、补入日期的复现。

本跑次是委托人要求通过本机已配置 `mcp-hezhou` 执行的现场补充取证，归属 [UAT-SUITE-HIVE-PARTITION-UPGRADE](../../suite.md)。不替代既有 HDR/HPT Docker 功能合同验收，也不改写 REQ-0236/0237 的阶段或判定。没有执行升级或修复；不宣称 LUCY-017 已恢复、上游容量根因已确认或可上线。此次验证的是 hezhou 真实 DQC 路径，没有把其他 Agent 的无度量 FE 用例算作 hezhou 原问。

## 原始问题如何确定

本地事实源：
- `/Users/forrest/Nutstore Files/WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261210-zhangxingchen-hezhou用户LUCY017复现/evidence/hezhou-audit/`
- `turns-export-168h.csv` 按 Agent=`Claudecode-hz` 筛出 270 条问询，其中 52 条错误次数大于零；全部“未上报问询原文”，不能恢复用户自然语言原问句。
- `hezhou-upstream-error-calls.json` 及 `turn-details-hz/hz_*.json` 提供 20 笔失败调用明细，覆盖 16 张表；19 笔客户端为 `data-kitchen-qa`、1 笔为 `codex-mcp-client`。这些是已有抽样，不代表已检查全部 52 条错误。
- 20 笔为 `upstream_error` 19 次、`upstream_unavailable` 1 次，无 FE。JSON 的 `error_turn_count=0` 与 CSV 冲突，以 CSV 重算的 52 为准。
- 六题选择覆盖两张此前 lucy-mj 禁止访问的原表、两张 OCPX 表、连接错误的词云表、ROI 表。按原表与原表达式执行，没有换成权限内替代表。

可恢复的需求是：“对指定原表的日期字段做非空值计数，日期 in 两值，别名 `dqc_partition_row_count`，limit=1”。这是从工具审计恢复的调用意图，**不是用户问句原文**。

审计仅保存 `valueCount=2`；同工作区 FDE 补证 `20261210-1951-FDE补证/evidence/DQC-01/dqc-original-calls.jsonl` 也明确分区值未知。执行前已询问补充原任务参数；本次采用题集已有 2026-12-08、2026-12-09 两日期作为明确披露的假设。词云两次历史失败合并为一题；复杂 OPPO 请求 39255 缺失筛选值且度量被截断，未补造请求执行。

历史索引与文件 SHA256：[history-index.json](evidence/history-index.json)。

## 当前环境与执行

| 项 | 实值 |
|---|---|
| 时间 | 2026-12-10 21:24:39–21:29:38，北京时间；逐请求 UTC 时间见原始证据 |
| 入口 | 宿主已配置的 hezhou MCP；工具命名空间 `mcp__lucy_hezhou`；未自行读取或复制 Token |
| 当前授权 | 失败题 explain：roles=`lucy_admin,ops`，`allowed=true`，`wouldDeny=false`；与历史角色相同，不代表全量权限配置未变 |
| 当前部署版本／Git SHA | 未核实；不把本地分支版本当作远端运行版本 |
| 环境档位 | 用户明确指定的真实 MCP 环境；非 Docker 夹具跑次，未造数或修改卷 |
| 路径 | `lucy_catalog` → 六表 `lucy_read_source` → 每表一次 `lucy_query`；失败后一次 `lucy_explain_query` |
| 并发／重试 | 查询串行，六题各一次；无查询重试；explain 仅诊断，不算事实返回 |
| 改动 | 只读取证；不重启、不重建索引、不修改配置或语义 |
| 证据等级 | 历史审计与本次工具响应为现场取证；根因仍待定 |
| 性能口径 | 本次毫秒为宿主端到端 `Date.now()`；历史毫秒为 access_log 服务端计时，两者不可当作同口径性能 A/B |
| mip exempt | 本次为既有部署故障取证，不涉及 MCP 代码合入或吞吐收益主张 |

## 六题结果

共同过滤：日期字段 `in ('2026-12-08','2026-12-09')`。共同表达式：`count(<source>.<日期字段>) AS dqc_partition_row_count`，`limit=1`。成功结果均为一行聚合，不是明细取全。

| 历史问询 / access_log | 原连接与物理表 | 日期字段 | 历史结果 / 服务端秒 | 本次结果 | 本次端到端秒 |
|---|---|---|---|---|---:|
| 39881 / 221380 | hive-jd.app.app_ad_inner_page_stock_i_d | dt | Timeout / 36.741 | 成功，8,458 | 111.305 |
| 39880 / 221381 | hive-1.rpt.rpt_feed_ad_video_stock | stat_date | Timeout / 40.295 | 成功，15,254 | 11.819 |
| 36750 / 207929 | hive-1.ods.ods_ocpx_register | stat_date | Timeout / 35.523 | 成功，103,159 | 14.530 |
| 38085 / 212700 | hive-1.ods.ods_ocpx_statistics | stat_date | Timeout / 38.181 | **Timeout，相同错误文本** | **36.064** |
| 39825 / 221083 | hive-jd.app.app_ad_feed_ad_word_cloud_i_d | dt | connect ETIMEDOUT / 12.937 | 成功，14 | 3.201 |
| 39974 / 221757 | hive-jd.sdm.sdm_ad_all_user_roi_rven_i_d | dt | Timeout / 36.130 | 成功，43,275,289 | 14.766 |

词云另有历史问询 39824 / access_log 221078，错误为 Connection lost（7.052 秒），同形态只执行一次。

**结果可核验性披露**：来源身份为上表六个明确的连接／表；计数口径为所列日期字段的非空记录数，无维度分组，不代表人数、收入或正式业务指标；筛选日期是补入假设。五个成功响应 `answer_verifiability.cutoff.status=not_checked`，业务数据截止期均未校验，无生效 caliber binding。失败题没有可用数字，未以其他表或其他时间替代。

## 失败诊断与限制

失败题 explain 在 50.350 秒返回：`allowed=true`、`executionPath.wouldDeny=false`、`executionMode=plan_only`、`executed=false`、`upstreamForwarded=false`。它支持“当前没有权限拒绝迹象”，不证明查询成功，也不能独立证明 Doris 取消方、物理分区裁剪或服务端超时配置。原失败响应仅包含 Timeout 文本，没有新 traceId 或服务端 queryId；不得借用历史 traceId 冒充本次链路。

本次未重试失败查询，故无“重试后恢复”的结论。该失败影响本题计数，当前仍 unavailable。其他五题成功仅说明当前补入日期下可查，不能关闭历史问题；特别是第一题虽成功，端到端超过 111 秒。日期、负载、数据内容、版本和计时口径存在差异，不能推断修复收益或总体失败率。

## 证据

- [replay.json](evidence/replay.json)：六题实际参数、调用开始时间、端到端毫秒、MCP 完整回执（含 SQL 与 answer_verifiability）及失败题 explain。
- [source-confirmation.json](evidence/source-confirmation.json)：目录确认与六表当前源定义。
- [history-index.json](evidence/history-index.json)：20 笔真实失败调用、历史问询号、原文件路径及来源文件 SHA256。
- 本次过程输出：仓库 `inbox/20261210-hezhou-history-replay/`；正式结论以上述跑次为准。

原问句、原日期、当前部署指纹与独立引擎真值尚未齐全；本跑次不作精确原请求恢复、根因销项或完整 UAT 通过主张。
