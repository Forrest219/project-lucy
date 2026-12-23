# UAT-SUITE-REQ0302-CONNECTION-CREATE-POLICY-SYNC

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-REQ0302-CONNECTION-CREATE-POLICY-SYNC` |
| 覆盖需求 | `REQ-0302` |
| 对应 Spec | [REQ-0302 Spec](../../../specs/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-spec.md) |
| 对应 Plan | [REQ-0302 Plan](../../../plans/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-plan.md) |
| 验收面 | `suite-faces.json`：`faces=[api]`、`tier=strict`、`mip exempt` |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`PCS-R0`, `PCS-01`–`PCS-06`） |
| 当前状态 | **PASS WITH GAP**（2026-12-23，2026-12-23 委托人接受 SC-02 真实栈合并比子项 GAP；其余全实测通过；[跑次](runs/2026-12-23-req0302-lean-day0/report.md)） |

## 验收目标

1. 验证 100ms 间隔连续 5 次 `POST /api/connections` 时 5 个连接全部落盘、运行时策略覆盖全部 5 个连接、`policySync.lagging === false`、`/api/livez` 无阻塞，503 回执满足 SC-03 标准信封。
2. 验证 400/409 未落盘失败不污染 `policySync`；编译失败/降级诚实披露并可自愈；200 成功路径向后兼容；`/api/health` 保持纯内存零磁盘 I/O。
3. 如实登记 SC-02「编译次数 < 请求次数」在真实 `lean` 栈写锁 + KTX CLI 连通测试串行下的观测结果与单测合并器证据。

## 执行环境要求

- **隔离 Docker `lean` 档**，复用已有 named volume `compose_lucy-demo-data`（不重灌）。
- 跑次结束 `docker compose down` 保留 named volume，并还原测试新增连接与管理员密码。
