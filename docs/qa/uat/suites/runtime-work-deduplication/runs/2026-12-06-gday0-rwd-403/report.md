# RWD-403 复验——Ops 写提交窗触发 control-plane rss-replace，同窗问数 403

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-06 |
| 候选 | `lucy-v0.40@750f43bc`（dirty=false）；隔离 `lucy-gday0`（WAL 权威，2C/4Gi，target-3m） |
| 对应缺陷面 | INDEX RWD-D0「Ops 来源工具落盘后 MCP 返回 403」 |
| 结果 | **复现**（写窗内 qa catalog 403；写请求首拒 retryable、幂等重放成功）——归因：ops 提交窗同样触发 control-plane `rss-replace` |

## 取证时序（同一窗口对时）

| # | 步骤 | 实测 |
|---|---|---|
| 1 | qa `connection_list` 基线 | 200 |
| 2 | config（lucy_config）`lucy_ops_connection_tables` dry_run | 200，得 `plan_id/plan_e7010aef…`＋`confirm_digest` |
| 3 | 同参提交（`idempotency_key=rwd403-w1`） | **`ACCESS_CONTROL_WRITER_UNAVAILABLE`**（retryable=true） |
| 4 | 同窗 qa `lucy_catalog` | **status 403**（缺陷面复现） |
| 5 | 同窗 qa `lucy_query`（列名故意错误的对照） | 200＋语义错误（非 403，证明 4 非连接故障） |
| 6 | `idempotency_key=rwd403-w1` 幂等重放 | **succeeded**（`attempt 1 kind succeeded`） |
| 7 | qa `lucy_catalog` 终验 | 200 |

## 归因（supervisor 事件对时，关键）

- `2026-12-06T06:52:00.895Z budget_rss_replace`（rssTreeBytes=782,036,992）＋`child_replace`；`2026-12-06T06:52:07.894Z budget_rss_replace`（677,003,264）第二次。
- 即 ops 提交窗在 2C/4Gi 下锁内执行（`withKtxYamlWriteLock → 写 ktx.yaml → catalog 重载 → 策略提交`）把 control-plane RSS 冲越 `replaceAtBytes=671,088,640`（640 MiB），接连两次替换。
- 结论：**写路径 RSS 风暴不局限于 agents/roles PATCH**，`lucy_ops_connection_tables` 提交在 target-3m 规模同样触发。WRC v1.1 的修复面（agents PATCH 预览收敛）只解其一面；ops 提交窗的编译/重载放大应列为后续专项（或并入 REQ-0173 运行路径去重治理范围确认）。

## 边界

- 本跑次为窄路径复验；未做 RWD-D0 全套、未引入故障注入。
- qa Agent 是 `demo_readonly`，catalog 403 出现在**作者（config）提交窗内**——用例主体是缺陷面复现，不是幂等性保证（幂等重放闭环已单独验证）。
- ≠ 功能合同收口；≠ UAT PASS；≠ 可上线。
