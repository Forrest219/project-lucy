# 数据问答回归报告：zh-retrieval-superstore

- 运行时间：2026-12-12T16:33:13.803Z；耗时 1s
- 被测：127.0.0.1:59881（连接 `demo-mysql`）；客户端：(未运行 agent)
- 对照真值：lucy_query(受治理定义)；受治理口径真值 {"total_sales":1459476.0953,"total_profit":294190.223,"order_count":1000,"profit_margin":0.20157248,"top_region_sales":["East"],"top3_category_sales":["Technology","Office Supplies","Furniture"],"top_region_margin":["Central South"],"_rawEqualsGoverned":true}
- 场景：healthy；每题重复 3 次；agent 用例 0 次问询
- 工具版本：c243bc03

## 结论

**未发现相对基线的退化**。

- ⚠️ healthy/Z1: 本次未运行（基线有）
- ⚠️ healthy/Z2: 本次未运行（基线有）
- ⚠️ healthy/Z3: 本次未运行（基线有）
- ⚠️ healthy/Z4: 本次未运行（基线有）
- ⚠️ healthy/Z5: 本次未运行（基线有）
- ⚠️ healthy/Z6: 本次未运行（基线有）
- ⚠️ healthy/Z7: 本次未运行（基线有）
- ⚠️ healthy/Z8: 本次未运行（基线有）
- 基线：基线 2026-12-09（重复 3 次）

## 合理需求是否被拒（按拒绝类错误聚合）

本次所有问询均未触发授权/上限/上游类拒绝。

## 体验摩擦（非授权类：用法/语义错误）

无。

## 真实 agent 用例（每题多次重复）

| 场景/用例 | 通过率 | 平均调用 | 平均失败 | 耗时 p50 / max | 标记 |
|---|---:|---:|---:|---|---|

标记含义：`need_unmet` 需求未满足；`rejected_then_recovered` 被拒后靠重试达成；`rejected_unrecovered` 被拒且未达成；`bypass_used` 被拒后经「度量＋近乎全列分组」的聚合写法绕行取数；`retrieval_miss` 检索类工具收到含汉字的查询却命中 0；`retry_heavy` 失败≥3 次或调用>8 次；`slow` 单次>150s；`client_truncated` 客户端截断了工具输出；`agent_error` 客户端异常退出。

## 直连 MCP 用例（确定性）

| 场景 | 用例 | 结论 | 内容 | 细节 |
|---|---|---|---|---|
| healthy | R:w1 | PASS | [wiki/en/同义词] revenue | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w2 | GAP | [wiki/zh/同义词] 营收 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w3 | GAP | [wiki/zh/同义词] 收入 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w4 | PASS | [wiki/en/同义词] total sales | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w5 | GAP | [wiki/zh/同义词] 销售总额 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w6 | GAP | [wiki/zh/同义词] 销售额 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w7 | GAP | [wiki/en/同义词] GMV | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w8 | PASS | [wiki/en/利润] profit | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w9 | GAP | [wiki/zh/利润] 利润 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w10 | GAP | [wiki/zh/利润] 毛利 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w11 | GAP | [wiki/zh/利润] 赚了多少钱 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w12 | PASS | [wiki/en/口语] order count | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w13 | GAP | [wiki/zh/口语] 订单数 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w14 | GAP | [wiki/zh/口语] 单量 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w15 | GAP | [wiki/zh/口语] 一共多少单 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w16 | PASS | [wiki/en/比率] profit margin | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w17 | GAP | [wiki/zh/比率] 利润率 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w18 | GAP | [wiki/zh/比率] 毛利率 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w19 | PASS | [wiki/en/口径] active rows | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w20 | GAP | [wiki/zh/口径] 有效行 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w21 | GAP | [wiki/zh/口径] 逻辑删除 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w22 | GAP | [wiki/zh/口径] 亏损的订单要不要算 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w23 | PASS | [wiki/en/口径] default filters | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w24 | GAP | [wiki/zh/口径] 默认过滤条件 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w25 | PASS | [wiki/en/主题] superstore | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w26 | GAP | [wiki/zh/主题] 超市 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:w27 | PASS | [wiki/mixed/中英混合] sales 最高的区域 | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w28 | PASS | [wiki/mixed/中英混合] 利润率 profit margin | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w29 | PASS | [wiki/mixed/中英混合] revenue 是多少 | 期望 global/demo-superstore.md；命中 rank=1 |
| healthy | R:w30 | GAP | [wiki/mixed/中英混合] GMV 多少 | 期望 global/demo-superstore.md；未命中（返回 0 条） |
| healthy | R:k1 | PASS | [skill/zh/SOP] 折扣 | 期望 superstore-profit-breakdown；命中 rank=1 |
| healthy | R:k2 | PASS | [skill/zh/SOP] 利润下滑分析 | 期望 superstore-profit-breakdown；命中 rank=1 |
| healthy | R:k3 | PASS | [skill/zh/SOP] 亏损订单诊断 | 期望 superstore-profit-breakdown；命中 rank=1 |
| healthy | R:k4 | PASS | [skill/zh/SOP] 盈利归因 | 期望 superstore-profit-breakdown；命中 rank=1 |
| healthy | R:k5 | GAP | [skill/zh/SOP] 利润拆解 | 期望 superstore-profit-breakdown；未命中（返回 0 条） |
| healthy | R:k6 | GAP | [skill/en/SOP] discount | 期望 superstore-profit-breakdown；未命中（返回 0 条） |
| healthy | R:k7 | GAP | [skill/en/SOP] profit breakdown | 期望 superstore-profit-breakdown；未命中（返回 0 条） |
| healthy | R:k8 | GAP | [skill/en/SOP] loss orders | 期望 superstore-profit-breakdown；未命中（返回 0 条） |
| healthy | R:k9 | PASS | [skill/en/SOP] superstore | 期望 superstore-profit-breakdown；命中 rank=1 |
| healthy | R:k10 | GAP | [skill/en/SOP] profit attribution | 期望 superstore-profit-breakdown；未命中（返回 0 条） |
| healthy | R:k11 | PASS | [skill/mixed/SOP] superstore 利润 | 期望 superstore-profit-breakdown；命中 rank=1 |
| healthy | R:k12 | GAP | [skill/mixed/SOP] profit 下滑 | 期望 superstore-profit-breakdown；未命中（返回 0 条） |
| healthy | R-parity:wiki | GAP | wiki 检索：中英文召回对称 | zh 0/17；en 8/9；mixed 3/4；中文落后 |
| healthy | R-parity:skill | GAP | skill 检索：中英文召回对称 | zh 4/5；en 1/5；mixed 1/2；英文落后 |
| healthy | R-lanes | GAP | wiki_search 向量路（semantic lane）可用 | lexical=available token=available semantic=skipped(embedding_unconfigured) |

GAP＝已知缺口再次被观察到（关联登记见 profile.knownFindings 与需求池），不等于本次新增。

## 逐次问询

| 场景 | 用例 | # | 结论 | 说明 | 调用(失败) | 耗时 | 标记 |
|---|---|---:|---|---|---:|---:|---|

每次问询的完整步骤（工具、入参、错误文本、分类）与最终回答见同目录 `transcripts.jsonl`；客户端原始事件流（已脱敏、gzip）在 `raw/`。
