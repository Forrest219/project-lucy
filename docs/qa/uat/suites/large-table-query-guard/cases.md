# REQ-0208 UAT 用例

> 合同：[Spec v0.4-draft](../../../../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md)。本文件只展开用例步骤，不复制合同状态。

## LTG-R0 环境门禁

1. 记录候选镜像 ID、`gitSha`、`gitDirty`、KTX 版本、MCP 地址。
2. 确认隔离 compose 项目名与卷复用情况；`docker compose ps` 全部 healthy。
3. 确认慢源 A 与健康源 B 均可连接；记录 `lean` 档，不抬档。
4. 记录 `LUCY_MCP_AGENT_MAX_INFLIGHT`、`LUCY_MCP_CONNECTION_MAX_INFLIGHT`、`LUCY_MCP_GLOBAL_MAX_INFLIGHT` 的当前值，并确认满足 `agent < connection <= global`。

## LTG-01 `query_guard` 元数据

1. 在 `ktx.yaml` 连接级配置 `query_guard.mode=warn` 与 `required_filter_columns`。
2. 在源级覆写 `mode=require`，确认 `lucy_read_source` 返回源级 `queryGuard: {mode, requiredFilterColumns, recommendedWindowHint?}`。
3. 未配置源确认默认 `off`，响应与基线快照一致。
4. 构造非法配置（`mode` 非法、`required_filter_columns` 非字符串数组、负上限、`connectionLimit <= agent`），确认保存被拒绝。

## LTG-02 `require` 零上游拦截

1. 对大表配置 `mode=require`、`required_filter_columns=["dt","cost_month"]`。
2. 发无过滤 `lucy_query`，确认返回 `missing_required_filter`、`retryable=true`、`source` 与提示，上游 KTX 调用计数为 0、连接／全局槽位计数不增加、问询预算不扣。
3. 补 `dt` 过滤，确认正常执行。
4. 用字符串 filters 与表达式 filters 各试一次，确认保守拒绝而不是误放行，且不触发熔断。

## LTG-03 `warn` 非阻断

1. 切 `mode=warn`。
2. 发无过滤 `lucy_query`，确认正常返回结果。
3. 对结果数据与基线做逐字节比对；确认提示只出现在 `_meta.lucy.queryGuard` 与 `data.next_step`。

## LTG-04 连接级并发舱壁

1. 显式设置 `LUCY_MCP_AGENT_MAX_INFLIGHT=1`，为慢源 A 配置 `mcp_capacity.max_inflight=2`（满足 `agent < connectionLimit`）；另试 `max_inflight=1` 确认保存被拒绝。
2. 准备 3 个独立 MCP 身份 A1／A2／A3；A1、A2 各向源 A 发 1 条查询占满 connection=2。
3. 由 **A3** 再向源 A 发第 3 条查询（A3 的 agent 槽尚未占用），确认快速返回 `question_budget_concurrency_exceeded`，`capacityScope=connection`、`sourceConnectionId=A`（由 A1／A2 发探测只会命中 agent scope，不得用于本条断言）。
4. 随后由 A3 向源 B 发合法查询（被拒探测不占槽），确认 100% 成功、p95 无显著劣化。
5. 写配置后等待 ≤5s，确认覆写生效；源 A 结束后确认计数回 0；通过既有 capacity snapshot 断言没有第二套计数。

## LTG-05 连接级熔断

1. 注入源 A 超时／`aborted` 连续 5 次。
2. 第 6 次确认快速返回 `source_circuit_open`，上游调用计数不再增加。
3. 同窗源 B 查询不受影响。
4. 冷却期满后并发发 2 条源 A 查询，确认只放行 1 个探测；收到完整上游响应即恢复，失败再冷却。
5. 分别注入业务参数错误、ACL 拒绝、`missing_required_filter`，确认不触发熔断。
6. 运行错误分类矩阵五类单测（timeout／aborted／业务错／ACL／护栏拒绝），确认分类边界。
7. 用随机 `connectionId` 洪泛，确认状态表有界（LRU／TTL）且内存不持续增长。

## LTG-06 回归

1. 跑 P1-82 容量相关 vitest。
2. 跑 REQ-0119 交互保留槽相关 vitest。
3. 跑 REQ-0222 分区披露相关 vitest。
4. 在隔离 Docker 中执行一次正常 `lucy_query` 与一次大表拦截，确认审计原因码正确。
