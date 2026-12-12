# REQ-0246 回归 diff 清单（SC-10）

> 本清单登记 `MEV-10` 要求的“旧断言改写 / 双载体同步”diff。跑次必须把
> 本文件与实际 `git diff` 对照，确认不是绕过回归。清单只列合同相关行，
> 不复制整段源码。

## 1. `QUERY_BIND_DIALECT_HINT` 旧断言改写

| 文件 | 测试／函数 | 旧期望 | 新期望 | 依据 |
|---|---|---|---|---|
| `webui/server/__tests__/semantic-query-bind-guard.test.ts` | `SC-15: SQL Server no longer emits the inverse two-segment QUERY_BIND_DIALECT_HINT` | SQL Server 三段名／两段名可能产生“期望两段”warning | 三段名、`dbo.orders` 两段名、`BIDM.dm_app_test_voucher_sum` 两段名均 **不产生** `QUERY_BIND_DIALECT_HINT` | D1 由发布窗口门禁无条件执行；query-bind 不再产生反向 warning |
| 同上 | `SC-15b: Doris two-segment expectation still emits QUERY_BIND_DIALECT_HINT` | Doris 两段名产生 warning | 保持产生 | Doris 分支独立，不因 REQ-0246 改变 |
| `webui/server/semantic-query-bind.ts` | `detectL1QueryBindWarnings` | SQL Server 分支产生两段名 warning | 仅 `engine === "doris"` 且两段名时产生 | 与 D1 组合输出合同 F-01／R3-1 对齐 |

## 2. `data-qa-instructions.md` 重试口径

| 文件 | 行（合同相关） | 旧口径 | 新口径 | 依据 |
|---|---|---|---|---|
| `webui/config/data-qa-instructions.md` | 错误指纹 / 重试 | “同一指纹最多做一次有信息增益的修正重试” | 保留；补 D4 收敛：同一指纹第 3 次 `retryable=false`＋治理方提示，跨 turn 重置、跨身份隔离、无 `turnId` 回退 credential/session | D4 R2-5 |
| 同上 | `recovery` 解释 | 仅 `fix_input`／`handoff`／`retry_same_request` | 补 `owner`／`action`／`phase`／`executionStatus`／`traceId`／`hint` 与 `_meta.lucy.recovery.hint`／`_meta.lucy.retryable` 镜像 | D2／D4 R2-7 |
| 同上 | 预算耗尽 | 既有问询预算口径 | 保持；不得把方言 `retryable=false` 误写成预算耗尽 | D4 独立于预算 |

## 3. `staticCoreRuleLines` 双载体同步

| 文件 | 函数／片段 | 要求 |
|---|---|---|
| `webui/server/proxy/mcp-proxy.ts` | `staticCoreRuleLines` | 与 `webui/config/data-qa-instructions.md` 同一命题：`lucy_query` 失败带 `recovery` 时按 `fix_input`／`handoff`／`retry_same_request` 处理；`executionStatus=unknown` 不得当完成；同一指纹最多一次有信息增益重试 |
| 同上 | 方言错误行 | `upstream_dialect_error:*` 优先于过滤下推；`failureDimension` 为“用法与语义”；不得替换为“过滤条件下推”hint |
| 同上 | `retryable` 镜像 | `data.retryable` 与 `_meta.lucy.retryable` 同步；第 3 次固定 `false` |

## 4. 新门禁错误码／状态

| 文件 | 符号 | 状态 | 说明 |
|---|---|---|---|
| `webui/server/semantic-table-name.ts` | `SQLSERVER_SCHEMA_SEGMENT_MISSING`／`SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`／`SQLSERVER_PHYSICAL_TABLE_REQUIRED`／`SQLSERVER_OBJECT_NAME_INVALID` | `422` | 发布前拒绝，`data.nextSteps` 透传 |
| 同上 | `SQLSERVER_AMBIGUOUS_TWO_PART` | `200`＋warning | `data.warnings`＋`newSummary.warningCodes` |
| `webui/server/starrocks-identifier-scan.ts` | `STARROCKS_IDENTIFIER_QUOTE_UNCLOSED` | `422` | 六类表达式载体；`sourceName`／字段名／脱敏片段 |
| `webui/server/semantic-table-name.ts` | `LUCY_SQLSERVER_TABLE_IDENTITY_GATE` | 默认开 | `=0` 审计 `gate_disabled` |
| 同上 | `LUCY_STARROCKS_DIALECT_GATE` | 默认开 | `=0` 审计 `starrocks_gate_disabled` |

## 5. 跑次对照

跑次 `MEV-10` 必须附：

```bash
git diff -- webui/server/__tests__/semantic-query-bind-guard.test.ts \
  webui/server/semantic-query-bind.ts \
  webui/config/data-qa-instructions.md \
  webui/server/proxy/mcp-proxy.ts \
  webui/server/semantic-table-name.ts \
  webui/server/starrocks-identifier-scan.ts
```

并逐项勾选本清单。缺少任一 diff 或实际代码与清单不一致时，`MEV-10` 记
`FAIL`，整套不得 PASS。
