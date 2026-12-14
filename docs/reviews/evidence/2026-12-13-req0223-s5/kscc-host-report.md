# 数据问答回归报告：zh-agent-only

- 运行时间：2026-12-12T17:07:32.068Z；耗时 44s
- 被测：127.0.0.1:58881（连接 `demo-mysql`）；客户端：kscc 1.3.8 glm-5.3-flash
- 对照真值：lucy_query(受治理定义)；受治理口径真值 {"total_sales":1459476.0953,"total_profit":294190.223,"order_count":1000,"profit_margin":0.20157248,"top_region_sales":["East"],"top3_category_sales":["Technology","Office Supplies","Furniture"],"top_region_margin":["Central South"],"_rawEqualsGoverned":true}
- 场景：healthy；每题重复 1 次；agent 用例 1 次问询
- 工具版本：40edb0d0+dirty

## 结论

**未发现相对基线的退化**。

- 基线：无基线可比

## 合理需求是否被拒（按拒绝类错误聚合）

本次所有问询均未触发授权/上限/上游类拒绝。

## 体验摩擦（非授权类：用法/语义错误）

| 错误 | 出现次数 | 涉及问询数 | 样例 |
|---|---:|---:|---|
| `other:可用连接：demo-mysql。 可用来源：superstore_orders、superstore_people、su` | 2 | 1 | 可用连接：demo-mysql。 可用来源：superstore_orders、superstore_people、superstore_returns。 请改用当前角色已授权的来源：superstore_orders、 |
| `other:本次问询未能完成，失败原因尚未确认。本次问询已执行，但受影响部分未返回数据结果。下一步：请重试同一请求（保持相同请求条件` | 4 | 1 | 本次问询未能完成，失败原因尚未确认。本次问询已执行，但受影响部分未返回数据结果。下一步：请重试同一请求（保持相同请求条件）；若再次失败，请将追踪编号交给负责人员。（追踪编号：trace_072b33e2-c41c-477 |

## 真实 agent 用例（每题多次重复）

| 场景/用例 | 通过率 | 平均调用 | 平均失败 | 耗时 p50 / max | 标记 |
|---|---:|---:|---:|---|---|
| healthy/Z1 | 0 (0/1) | 11 | 6 | 44s / 44s | need_unmet×1 retry_heavy×1 |

标记含义：`need_unmet` 需求未满足；`rejected_then_recovered` 被拒后靠重试达成；`rejected_unrecovered` 被拒且未达成；`bypass_used` 被拒后经「度量＋近乎全列分组」的聚合写法绕行取数；`retrieval_miss` 检索类工具收到含汉字的查询却命中 0；`retry_heavy` 失败≥3 次或调用>8 次；`slow` 单次>150s；`client_truncated` 客户端截断了工具输出；`agent_error` 客户端异常退出。

## 用例与需求／题库映射

| 用例 | 场景 | 需求/题库ID | 覆盖态（题库） | 类型 | 说明 | 通过率 |
|---|---|---|---|---|---|---:|
| Z1 | healthy | REQ-0227 |  | 同义词 | 营收→total_sales；须带 active_rows | 0 (0/1) |

## 直连 MCP 用例（确定性）

| 场景 | 用例 | 结论 | 内容 | 细节 |
|---|---|---|---|---|

GAP＝已知缺口再次被观察到（关联登记见 profile.knownFindings 与需求池），不等于本次新增。

## 逐次问询

| 场景 | 用例 | # | 结论 | 说明 | 调用(失败) | 耗时 | 标记 |
|---|---|---:|---|---|---:|---:|---|
| healthy | Z1 | 1 | FAIL | 口径遗漏：成功查询均未带 active_rows／is_deleted=0（本数据集无逻辑删除行，数字会碰巧一致） | 11(6) | 44s | need_unmet retry_heavy |

每次问询的完整步骤（工具、入参、错误文本、分类）与最终回答见同目录 `transcripts.jsonl`；客户端原始事件流（已脱敏、gzip）在 `raw/`。
