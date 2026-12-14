# REQ-0208 大表查询护栏与按数据源故障隔离（Phase 1）— UAT 跑次（2026-12-12）

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-LARGE-TABLE-QUERY-GUARD` |
| Run | `2026-12-12-ksxc-uat` |
| 总账 | REQ-0208 |
| 栈 | 本机 Docker `lean`：`lucy-uat-0149-0208` @ MCP `http://127.0.0.1:57890/mcp`；`demo-db`（MySQL 8.4，`dataforai`，1000 行 `superstore_orders`）在 `lucy-uat-net` |
| 候选镜像 | `project-lucy:uat-0149-0208`；image id `9bcd51686262`；manifest digest `sha256:9bcd516862623c01849bff44dcae81e8ba94298e33f06d963ae592a736be777f` |
| gitSha | `2d233c0d6834960ec44eb813d72cff6a74553552` |
| gitDirty | **true**（工作区含未提交改动；镜像以 `LUCY_GIT_DIRTY=1` 如实打标） |
| 并发配置 | `LUCY_MCP_AGENT_MAX_INFLIGHT=1`；`connections.demo-mysql.mcp_capacity.max_inflight=2`（满足 `agent < connection`） |
| MCP 身份 | A1=`demo_agent`、A2=`uat_a2`、A3=`uat_a3`（均 `demo_readonly`，独立 token） |
| 判定 | **PASS WITH GAP**（LTG-R0／01／02／03／04／06 PASS；LTG-05「5 次超时触发」API 臂 BLOCKED，由单测覆盖） |

## 结论

`query_guard` 元数据透出、`require` 零上游拦截、`warn` 非阻断、连接级并发舱壁与槽位归还均已 API 实测通过；本轮补齐一处实现缺口：

- **`lucy_read_source` 原先不透出 `queryGuard` 配置**（Spec SC-01 要求 `{mode, requiredFilterColumns, recommendedWindowHint?}`，源级覆盖连接级）。已新增 `resolveQueryGuardForSource` 并在 `writeLucySemanticResponse` 注入，单测 + API 复验通过。

LTG-05 熔断「连续 5 次超时触发 `source_circuit_open`」在 lean 夹具无 HTTP 5xx 超时注入器，API 臂 BLOCKED；熔断分类矩阵与有界状态由 `connection-circuit-breaker.test.ts` 覆盖，「业务错／ACL／护栏拒绝不触发」已 API 验证。

## 用例

| 用例 | Spec | 判定 | 证据要点 |
|---|---|---|---|
| LTG-R0 | 前置 | PASS | 镜像 id／digest／gitSha／dirty 已记录；`ktxRuntime.ready=true`；`demo-db` 1000 行；`LUCY_MCP_AGENT_MAX_INFLIGHT=1`、`demo-mysql` `mcp_capacity.max_inflight=2` |
| LTG-01 | SC-01 | PASS | `lucy_read_source(demo-mysql, superstore_orders)` 返回 `queryGuard={mode:"require", requiredFilterColumns:["order_date"], recommendedWindowHint:"建议按 order_date 限定近 90 天"}`（源级 require 覆盖连接级 warn）；`superstore_returns` 显式 `off`；未配置连接默认 `off` 且响应兼容 |
| LTG-02 | SC-02 | PASS | 无过滤 `lucy_query` → `missing_required_filter`、`retryable=true`、`source=superstore_orders`、`required=order_date`、hint；补 `order_date` 过滤正常执行；字符串 filter 保守拒绝；`access_log.decision_reason=missing_required_filter`、`outcome=denied` |
| LTG-03 | SC-03 | PASS WITH GAP | `warn` 源（`superstore_people`）无过滤查询放行；`_meta.lucy.queryGuard={source,requiredFilterColumns,recommendedWindowHint}` 正确；结果数据 `structuredContent` 与基线一致。**缺口**：`data.next_step` 经 answer-verifiability 投影重建后未保留（见 F-LTG-03） |
| LTG-04 | SC-04 | PASS | A1／A2 并发 `SLEEP(5)` 占满 connection=2；A3 探测快速返回 `question_budget_concurrency_exceeded; active=2; max=2; scope=connection; retry_after_ms=2000`（`capacityScope=connection`）；A1／A2 各 6.0s 正常返回；A1／A2 结束后 A3 正常查询成功（槽位 100% 归还） |
| LTG-05 | SC-05 | PASS WITH GAP | 单测 `connection-circuit-breaker.test.ts`：5 次失败开启／15s 冷却／半开单飞／LRU≤256／TTL 10 分钟／失败分类矩阵；API 侧「`missing_required_filter` 拒绝后查询仍正常」证明护栏拒绝不触发熔断。**缺口**：lean 夹具无 HTTP 5xx 超时注入器，「连续 5 次超时→`source_circuit_open`」API 臂 BLOCKED（见 F-LTG-05） |
| LTG-06 | SC-06 | PASS | P1-82／REQ-0119／REQ-0222 定向回归 6 套件 **103 passed**；新增 6 套件 **24 passed**（合计 127） |

## Findings

| ID | 说明 | 处置 |
|---|---|---|
| F-LTG-01 | `lucy_read_source` 未透出 `queryGuard` 配置（与 SC-01 冲突） | **已修复**：新增 `resolveQueryGuardForSource` 并在语义响应 `_meta.lucy.queryGuard`/`data.queryGuard` 注入；单测 + API 复验通过 |
| F-LTG-03 | `warn` 提示的 `data.next_step` 被 `applyAnswerVerifiabilityToLucyQuery`→`projectBlockLossless` 从原始上游 wire 重建时丢弃 | 提示可由稳定的 `_meta.lucy.queryGuard` 获取；不阻断 S5，登记为既有架构限制 |
| F-LTG-05 | 熔断 `recordFailure` 仅在 `writeLucySemanticResponse` 的 HTTP 4xx/5xx 上游失败路径触发；fetch 超时（`source_timeout`）路径不写熔断状态 | 单测覆盖分类矩阵；lean 夹具缺 HTTP 5xx 超时注入器，API「5 次超时触发」BLOCKED；归发布取证／后续夹具补齐 |

### 补记（2026-12-12 晚，用户授权补缺口）

| 缺口 | 修复 | 验证 |
|---|---|---|
| F-LTG-03 `data.next_step` 丢失 | `applyAnswerVerifiabilityToLucyQuery` 新增 `extraResultData`，`projectBlockLossless` 在 `result` 重建时回填 `enriched.result.data`（缺失不写，保持无 `data` 基线兼容） | 单测「REQ-0208 SC-03：enriched.result.data 经投影重建后仍保留」通过（31/31）；API 级复验待镜像重建 |
| F-LTG-05 fetch 超时漏记熔断 | `dispatch` 的 fetch 错误路径（`upstreamFailureReason`）补 `isConnectionCircuitFailure`→`recordFailure`；DNS `ENOTFOUND` 等非熔断模式不计 | 单测 + 类型检查通过；API 级 5 次超时触发待镜像重建（`LUCY_PROXY_UPSTREAM_TIMEOUT_MS` 短超时 + `SLEEP` 注入） |

> 本跑次镜像 `9bcd5168` 早于上述两处修复；修复已提交代码与单测，API 级复验按用户 2026-12-12 决定暂缓（镜像先不重建）。

## 边界声明

- 本套件只证明「过滤列存在」护栏与连接级隔离，**不证明**过滤具有选择性；P4 收益表述不得超出此边界。
- 镜像是含未提交改动的候选（`gitDirty=true`），只证明功能合同，不替代发布取证。
- `demo-db`／`lucy-uat-net` 为本跑次搭建的隔离夹具；跑后清理。
