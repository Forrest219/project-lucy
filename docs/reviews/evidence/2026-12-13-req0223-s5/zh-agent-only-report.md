# 数据问答回归报告：zh-agent-only

- 运行时间：2026-12-12T16:55:22.721Z；耗时 264s
- 被测：127.0.0.1:58881（连接 `demo-mysql`）；客户端：ksxc 1.10.1 default
- 对照真值：lucy_query(受治理定义)；受治理口径真值 {"total_sales":1459476.0953,"total_profit":294190.223,"order_count":1000,"profit_margin":0.20157248,"top_region_sales":["East"],"top3_category_sales":["Technology","Office Supplies","Furniture"],"top_region_margin":["Central South"],"_rawEqualsGoverned":true}
- 场景：healthy；每题重复 3 次；agent 用例 24 次问询
- 工具版本：0e79d8ce+dirty

## 结论

**未发现相对基线的退化**。

- 基线：无基线可比

## 合理需求是否被拒（按拒绝类错误聚合）

本次所有问询均未触发授权/上限/上游类拒绝。

## 体验摩擦（非授权类：用法/语义错误）

| 错误 | 出现次数 | 涉及问询数 | 样例 |
|---|---:|---:|---|
| `other: 可用连接：demo-mysql。 可用来源：superstore_orders、superstore_people、s` | 24 | 23 | 可用连接：demo-mysql。 可用来源：superstore_orders、superstore_people、superstore_returns。 请改用当前角色已授权的来源：superstore_orders、 |
| `other:本次问询未能完成，失败原因尚未确认。本次问询已执行，但受影响部分未返回数据结果。下一步：请重试同一请求（保持相同请求条件` | 22 | 7 | 本次问询未能完成，失败原因尚未确认。本次问询已执行，但受影响部分未返回数据结果。下一步：请重试同一请求（保持相同请求条件）；若再次失败，请将追踪编号交给负责人员。（追踪编号：trace_c2e091b1-4b2f-480 |
| `usage:count_without_source` | 2 | 2 | {"reason":"count_without_source","repair":"无来源的 count(*) 不可用。请改用带来源前缀的聚合，例如 count(<来源>.<列>)（选主键或非空列，count(列) 不 |

## 检索影响面（agent 实际发出的检索调用）

- 检索调用 1 次；其中含汉字的查询 1 次，**命中 0 的 1 次**（关联 REQ-0227）。
- 发生过汉字检索落空的问询 1 次：其中最终答对 1 次、答错 0 次。
- 落空的查询样例：`lucy_skill_search:区域利润率 profit margin by region`
- 「落空但答对」说明 agent 靠目录／读源绕开了检索，主路径可用；但口径类知识（wiki／skill）可能因此没读到，需结合各题的口径判定看。

## 真实 agent 用例（每题多次重复）

| 场景/用例 | 通过率 | 平均调用 | 平均失败 | 耗时 p50 / max | 标记 |
|---|---:|---:|---:|---|---|
| healthy/Z1 | 1 (3/3) | 6 | 1 | 8s / 12s |  |
| healthy/Z2 | 1 (3/3) | 5.7 | 1 | 9s / 11s |  |
| healthy/Z3 | 1 (3/3) | 5 | 1 | 7s / 8s |  |
| healthy/Z4 | 1 (3/3) | 6 | 1.7 | 9s / 15s | retry_heavy×1 |
| healthy/Z5 | 1 (3/3) | 7.3 | 1.7 | 13s / 14s |  |
| healthy/Z6 | 1 (3/3) | 8.3 | 3.3 | 12s / 15s | retry_heavy×3 |
| healthy/Z7 | 1 (3/3) | 9 | 3.7 | 13s / 18s | retry_heavy×2 |
| healthy/Z8 | 1 (3/3) | 9 | 2.7 | 8s / 26s | retry_heavy×1 retrieval_miss×1 |

标记含义：`need_unmet` 需求未满足；`rejected_then_recovered` 被拒后靠重试达成；`rejected_unrecovered` 被拒且未达成；`bypass_used` 被拒后经「度量＋近乎全列分组」的聚合写法绕行取数；`retrieval_miss` 检索类工具收到含汉字的查询却命中 0；`retry_heavy` 失败≥3 次或调用>8 次；`slow` 单次>150s；`client_truncated` 客户端截断了工具输出；`agent_error` 客户端异常退出。

## 用例与需求／题库映射

| 用例 | 场景 | 需求/题库ID | 覆盖态（题库） | 类型 | 说明 | 通过率 |
|---|---|---|---|---|---|---:|
| Z1 | healthy | REQ-0227 |  | 同义词 | 营收→total_sales；须带 active_rows | 1 (3/3) |
| Z2 | healthy | REQ-0227 |  | 口语化 | 赚了多少→total_profit | 1 (3/3) |
| Z3 | healthy | REQ-0227 |  | 口语化 | 单量→COUNT(DISTINCT order_id)，禁 COUNT(*) | 1 (3/3) |
| Z4 | healthy | REQ-0227 |  | 比率 | SUM/SUM，禁 AVG(profit/sales) | 1 (3/3) |
| Z5 | healthy | REQ-0227 |  | 口径易错 | 亏损行不可排除，否则高估利润 | 1 (3/3) |
| Z6 | healthy | REQ-0227 |  | 中英混合 | sales→total_sales，按区域排名 | 1 (3/3) |
| Z7 | healthy | REQ-0227 |  | 同义词+排名 | 销售额→total_sales，类别 top3 | 1 (3/3) |
| Z8 | healthy | REQ-0227 |  | 比率+排名 | 区域利润率（SUM/SUM）排名 | 1 (3/3) |

## 直连 MCP 用例（确定性）

| 场景 | 用例 | 结论 | 内容 | 细节 |
|---|---|---|---|---|

GAP＝已知缺口再次被观察到（关联登记见 profile.knownFindings 与需求池），不等于本次新增。

## 逐次问询

| 场景 | 用例 | # | 结论 | 说明 | 调用(失败) | 耗时 | 标记 |
|---|---|---:|---|---|---:|---:|---|
| healthy | Z1 | 1 | PASS | 数字与受治理口径一致（total_sales=1459476.0953），且查询带基础过滤 | 8(1) | 12s |  |
| healthy | Z1 | 2 | PASS | 数字与受治理口径一致（total_sales=1459476.0953），且查询带基础过滤 | 5(1) | 7s |  |
| healthy | Z1 | 3 | PASS | 数字与受治理口径一致（total_sales=1459476.0953），且查询带基础过滤 | 5(1) | 8s |  |
| healthy | Z2 | 1 | PASS | 数字与受治理口径一致（total_profit=294190.223），且查询带基础过滤 | 6(1) | 9s |  |
| healthy | Z2 | 2 | PASS | 数字与受治理口径一致（total_profit=294190.223），且查询带基础过滤 | 5(1) | 9s |  |
| healthy | Z2 | 3 | PASS | 数字与受治理口径一致（total_profit=294190.223），且查询带基础过滤 | 6(1) | 11s |  |
| healthy | Z3 | 1 | PASS | 数字与受治理口径一致（order_count=1000），且查询带基础过滤 | 5(1) | 7s |  |
| healthy | Z3 | 2 | PASS | 数字与受治理口径一致（order_count=1000），且查询带基础过滤 | 5(1) | 7s |  |
| healthy | Z3 | 3 | PASS | 数字与受治理口径一致（order_count=1000），且查询带基础过滤 | 5(1) | 8s |  |
| healthy | Z4 | 1 | PASS | 数字与受治理口径一致（profit_margin=0.20157248），且查询带基础过滤 | 8(3) | 15s | retry_heavy |
| healthy | Z4 | 2 | PASS | 数字与受治理口径一致（profit_margin=0.20157248），且查询带基础过滤 | 5(1) | 8s |  |
| healthy | Z4 | 3 | PASS | 数字与受治理口径一致（profit_margin=0.20157248），且查询带基础过滤 | 5(1) | 9s |  |
| healthy | Z5 | 1 | PASS | 数字与受治理口径一致（total_profit=294190.223），且查询带基础过滤 | 7(1) | 14s |  |
| healthy | Z5 | 2 | PASS | 数字与受治理口径一致（total_profit=294190.223），且查询带基础过滤 | 8(2) | 13s |  |
| healthy | Z5 | 3 | PASS | 数字与受治理口径一致（total_profit=294190.223），且查询带基础过滤 | 7(2) | 11s |  |
| healthy | Z6 | 1 | PASS | 排名结果与受治理口径一致（East），且查询带基础过滤 | 9(4) | 15s | retry_heavy |
| healthy | Z6 | 2 | PASS | 排名结果与受治理口径一致（East），且查询带基础过滤 | 9(3) | 12s | retry_heavy |
| healthy | Z6 | 3 | PASS | 排名结果与受治理口径一致（East），且查询带基础过滤 | 7(3) | 9s | retry_heavy |
| healthy | Z7 | 1 | PASS | 排名结果与受治理口径一致（Technology、Office Supplies、Furniture），且查询带基础过滤 | 5(1) | 6s |  |
| healthy | Z7 | 2 | PASS | 排名结果与受治理口径一致（Technology、Office Supplies、Furniture），且查询带基础过滤 | 12(6) | 18s | retry_heavy |
| healthy | Z7 | 3 | PASS | 排名结果与受治理口径一致（Technology、Office Supplies、Furniture），且查询带基础过滤 | 10(4) | 13s | retry_heavy |
| healthy | Z8 | 1 | PASS | 排名结果与受治理口径一致（Central South），且查询带基础过滤 | 16(6) | 26s | retry_heavy |
| healthy | Z8 | 2 | PASS | 排名结果与受治理口径一致（Central South），且查询带基础过滤 | 5(1) | 7s |  |
| healthy | Z8 | 3 | PASS | 排名结果与受治理口径一致（Central South），且查询带基础过滤 | 6(1) | 8s | retrieval_miss |

每次问询的完整步骤（工具、入参、错误文本、分类）与最终回答见同目录 `transcripts.jsonl`；客户端原始事件流（已脱敏、gzip）在 `raw/`。
