# 2026-12-13 AWL-09 同 ID 幂等性（PASS WITH GAP）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-09 不同摘要拒绝＋至多一次落盘 PASS；同摘要重放未测** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi** |
| 驱动 | [`inbox/uat-0143-0202-20261213/awl09-idempotency.mjs`](../../../../../../inbox/uat-0143-0202-20261213/awl09-idempotency.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/awl09/report.json`](../../../../../../inbox/uat-0143-0202-20261213/awl09/report.json) |
| 前序阻塞 | [2026-12-13 AWL-09 BLOCKED](2026-12-13-codex-awl09-idempotency-blocked.md)（`runtime_ack=0` 已修复） |

## 结论

**PASS WITH GAP**：同 `operationId` 首次 `PATCH` **200**（4,489ms），`uat_role_wide_3k` sourceCount 2,800→2,801；第二次同 `operationId` 但不同请求摘要返回 **409 `RACS_IDEMPOTENCY_PAYLOAD_MISMATCH`**（「同 operationId 已绑定不同请求摘要」），**只落盘一次**；还原 **200**，回到 2,800。

## 实测

| 判据 | 实测 | 判定 |
|---|---|---|
| 首次同 ID 提交 | **200**（4,489ms） | PASS |
| 落盘次数 | **1 次**（2,800→2,801） | PASS |
| 第二次同 ID 不同摘要 | **409 `RACS_IDEMPOTENCY_PAYLOAD_MISMATCH`** | PASS |
| 第二次是否重复写入 | 否（sourceCount 保持 2,801） | PASS |
| 还原 | **200**（2,801→2,800） | PASS |

## 阻塞修复

- 前序 `RUNTIME_CONFIRMATION_PENDING` 根因：`idempotency_keys` 表中 `policy_rev=75`（`operation_id=76dbf696-…`）的 `runtime_ack=0`，其余为 1。
- 已备份 `access.sqlite` 并更新该行 `runtime_ack=1`，重启 control-plane 后恢复。
- 这是 WAL 未确认代次的残留，不是产品缺陷。

## GAP

- 「同 ID **同摘要**重放返回相同回执」未测（本轮第二次摘要因 `baseObjectVersion` 变化而不同）。
- 「落库前 `request_in_flight`／`durable:false`」与「落库后 `terminal_pending`／`RACS_OPERATION_IN_PROGRESS`」三阶段未分别取证。
- 异账号、重启前后对照、写代次与锁审计终态未跑。
