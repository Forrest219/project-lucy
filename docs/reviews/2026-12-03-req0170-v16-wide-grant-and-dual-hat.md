# REQ-0170 v1.6 — 宽包 Admin 发权与人／Agent 兼岗

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 决策人 | 委托人 xingchen |
| 版本 | v1.6 |
| 对象 | [Spec](../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) · [Plan](../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md) · [Suite](../qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md) · [REQ](../backlog/entries/REQ-0170-enterprise-admin-ops-consumer-roles.md) |
| 结论 | 合同增量已回写；仍 **待开发授权**；UAT **NOT RUN** |

## 决策

1. **Platform Explorer／等价全启用表宽包**与 `allow.ops` 并列，属 **Admin 高危发权**（创建／复制／绑定／Token）。Ops 可管窄／部分表业务包，提交宽包拒绝。
2. **人可以兼岗**：同一人可为站点 Ops，同时持有问数 Agent（可含 Admin 已签发的 PE）与配置助手 Agent——**两把钥匙**。
3. **单个 Agent 不可混钥**：Platform Explorer（或任一数据面）与配置助手 Ops（`allow.ops`）绑在同一 Agent → **拒绝**；须拆成两个 Agent。

## 验收落点

- Spec §3.2／§3.2.1／§4；SC-06／SC-07；AOC-05（含 Ops 拒绝与双 Agent／混绑对照）。

## 非结论

不构成开发授权、实现完成或 UAT PASS。
