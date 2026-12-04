# REQ-0171：单机控制面与 MCP 数据面隔离

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0171` |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段事实源 | 配对 Spec 头部「阶段／状态」 |
| 目标版本 | `v0.40.0` |
| 授权边界 | 本条登记单机架构和容量摸高设计。运行代码开发须由委托人另行授权。 |

## 背景与验收方向

- 控制面授权写和目录重建与 MCP Proxy 共用 Node.js 事件循环。规模跑次已观测到控制面停滞与 MCP 同窗中断。见 [事故复盘](../../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md) 和 [REQ-0143 跑次](../../qa/uat/suites/authorization-write-liveness/runs/2026-12-02-codex-review-fix.md)。
- 交付单机控制面与 MCP Proxy 隔离、按角色索引和 SQLite WAL 权威存储，在完整 `target-3m` 下验证故障隔离、撤权一致性和合法问数主路径。控制面持续高压时，按时正确问数吞吐须至少达到配对健康对照的 `90%`。
- 日常 200+、高峰 300–500 活跃 Agent 用于容量摸高。多副本与跨副本故障接管按 [REQ-0139](REQ-0139-state-externalization-and-multi-replica-ha.md) 的条件另行立项与授权。

## 关联

- [常青需求池](../README.md)
- [架构 Spec](../../specs/lucy-20261202-control-data-plane-decoupling-spec.md) · [实施 Plan](../../plans/lucy-20261202-control-data-plane-decoupling-plan.md)
