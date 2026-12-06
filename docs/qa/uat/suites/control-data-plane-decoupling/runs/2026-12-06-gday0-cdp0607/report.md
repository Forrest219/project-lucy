# CDP-06/07 窄路径取证——WAL 写协议：幂等重放、RACS 冲突拒绝、Token 吊销

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-06 |
| 候选 | `lucy-v0.40@750f43bc`；隔离 `lucy-gday0`（WAL 权威，2C/4Gi，target-3m） |
| 对应 | CDP-06（跨域独立写、短事务、冲突与重放）；CDP-07（吊销状态继承） |
| 结果 | **窄路径三项全部 PASS**；（同时又一侧证：写流持续触发 `rss-replace`，见边界） |

## 取证

| 用例 | 实测 |
|---|---|
| CDP-06 首次写（PATCH note，operationId=`16acb6a6…`） | 200；`policyVersion=wal-8`；`runtimeAck=true`；agent bindings 持久化 |
| CDP-06 同 operationId+同 patch **幂等重放** | 200；**`replayed: true, written: true, persisted: true, policyRev: 8`**（policyRev 不递增、不重打） |
| CDP-06 同 operationId+**不同** patch 冲突 | **409 `RACS_IDEMPOTENCY_PAYLOAD_MISMATCH`**（「同 operationId 已绑定不同请求摘要」） |
| CDP-07 Token 签发→吊销→MCP | 吊销前 `initialize` 200；`DELETE …/tokens/:label` 200（policyRev=10）；**吊销后 `initialize` 401 Unauthorized** |

## 附证（同栈环境面）

- 窄写本身多次触发 supervisor `rss-replace`（06:55:21 起连续替换循环：新 control-plane ready 后数毫秒再次被替，RSS tree 曾 752 MiB）：**当前 `target-3m`（2C/4Gi）在密集写流下控制面处于持续不稳边缘**；宽 Role 导出（WRC r1）和 ops 提交窗（RWD-403）之外，本跑次证明窄写也会踩线。
- 该环境面不影响本次协议级取证（重放/冲突/吊销在替换间隙稳定完成）；但它是 D 步修复必须在**软指标外也守住**的硬约束。
- ≠ 功能合同收口；≠ UAT PASS；≠ 可上线。
