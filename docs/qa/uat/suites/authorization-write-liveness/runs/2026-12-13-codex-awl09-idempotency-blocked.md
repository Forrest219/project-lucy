# 2026-12-13 AWL-09 同 ID 幂等性（BLOCKED）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-09 BLOCKED（`RUNTIME_CONFIRMATION_PENDING` 持久化）** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi** |
| 驱动 | [`inbox/uat-0143-0202-20261213/awl09-idempotency.mjs`](../../../../../../inbox/uat-0143-0202-20261213/awl09-idempotency.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/awl09/report.json`](../../../../../../inbox/uat-0143-0202-20261213/awl09/report.json) |

## 结论

**BLOCKED**：`uat_role_wide_3k` 的 `preview-row-policy` 已修复（补 `permission_model_version: 2` 后返回 200），但后续 `PATCH` 持续返回 **503 `RUNTIME_CONFIRMATION_PENDING`**（「上一笔保存结果待确认，请稍后重试」），等待 60s 与重启后仍不恢复。

## 已定位

| 检查 | 结果 |
|---|---|
| `preview-row-policy` | 200（补 `permission_model_version: 2` 后） |
| `PATCH` 首次 | 503 `RUNTIME_CONFIRMATION_PENDING` |
| `PATCH` 重试 | 503 `RUNTIME_CONFIRMATION_PENDING` |
| WAL worker 日志 | `submit start → submit done`（提交成功） |
| `acl-preparation.v1.json` | 1,466,893 B，`accessVersion=wal-75-6c2c0034…` |
| 等待 60s／重启 control-plane | 仍 503 |

## 根因

- WAL 提交成功，但 runtime confirmation 未完成（`acl-preparation.v1.json` 的 `accessVersion` 与运行时 `policyVersion` 不一致）。
- 此前 AWL-01／AWL-07 的多次写与 `down`/`up` 重建留下未确认的 WAL 代次，后续所有 PATCH 被 `RUNTIME_CONFIRMATION_PENDING` 短路。
- 这不是 AWL-09 的产品判定，而是环境一致性阻塞；不得伪造幂等性通过。

## 解除条件

- 清空 WAL 未确认状态：删除 `acl-preparation.v1.json` 并重建容器（`docker compose down` + `up`），或
- 重新 seed `target-3m` 卷（`npm run uat:scale-baseline:ensure:target-3m`）恢复干净环境。
- 恢复后重跑「同 operationId 两次 PATCH → 只落盘一次 → 还原」三态。

## 未跑

- `request_in_flight`／`durable: false`、`terminal_pending`／`RACS_OPERATION_IN_PROGRESS` 三阶段。
- 异载荷、异账号、重启前后对照。
- 写代次、锁、审计终态与撤权保护。
