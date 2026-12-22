# REQ-0302：新建连接遇执行层重载 503 后策略未重编译

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0302` |
| 类型 | `需求` |
| 优先级 | `P2` |
| 阶段 | `S3`（Spec/Plan v1.0 已完成 S2 独立终审并获委托人 S3 开发授权） |
| 目标版本 | `v0.44.1`（2026-12-22 委托人批准定稿并授予 S3 开发授权） |
| 授权边界 | 2026-12-22 经 S2 独立终审闭环并获委托人明示授予 S3 开发授权，授权范围为配对 Plan T1–T4；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-22，REQ-0296 `AAGC-07` UAT 观察项；委托人同日指示推进挂车 `v0.44.1` 补丁。
- 现象或痛点：`POST /api/connections` 在写盘后先等执行层（KTX MCP）重载，再做策略编译。重载为单飞：并发或 1 秒内连续新建时，后到请求得到 `503 EXECUTION_RUNTIME_NOT_LOADED`（「配置已保存，但执行层未加载」），且在编译前即抛出。实测 100ms 间隔连续 5 次新建可全部 503，此时 5 个连接均已写入 `ktx.yaml`，但策略未重编译，运行时策略版本落后于磁盘状态，直到下一次编译。
- 该行为早于 REQ-0296；REQ-0296 的合并编译在此触发点因此拿不到并发请求。

## 期望方向（非实现承诺）

- 重载失败不应跳过策略编译，或在重载单飞结束后补一次按最新磁盘状态的编译。
- 503 回执应明确提示「已保存、请稍后重试或刷新」，并可在健康检查中看出策略落后。

## 非目标与边界

- 不改执行层重载单飞本身的并发保护语义。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标补丁：[v0.44.1 补丁范围](../../releases/v0.44.1-scope.md)
- 来源：[REQ-0296](REQ-0296-admin-audit-guardrails-and-config-compile-relief.md)
- 错题本：[2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md](../../lessons/2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md)
- 主 Spec：[lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-spec.md](../../specs/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-spec.md)（`v1.0`，`S3`）
- 配对 Plan：[lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-plan.md](../../plans/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-plan.md)（`v1.0`，`S3`）
- S2 终审记录：[2026-12-22-req0301-req0302-s2-final-review.md](../../reviews/2026-12-22-req0301-req0302-s2-final-review.md)

## 实施进展

- 2026-12-23：实现已按 Plan T1–T4 合入 `main`（PR #198，merge commit `d1e3c5f2`；四项必检 + `ci-required` 全绿，独立复审 0 blocker）。阶段维持 **S3**：隔离 Docker `lean` Day-0 复测（`AAGC-07`）与 S5 功能合同收口待执行，不虚标 S5；≠ 可上线。
