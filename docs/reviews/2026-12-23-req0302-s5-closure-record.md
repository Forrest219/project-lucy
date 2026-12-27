# REQ-0302 新建连接遇执行层重载 503 后策略补编译与滞后可观测 S5 功能合同收口记录

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0302 S5 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Antigravity（基于 Codex 实施与隔离 Docker `lean` Day-0 UAT 证据） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0302 Spec v1.0](../specs/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-spec.md) · [Plan v1.0](../plans/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-plan.md) · [2026-12-23 Day-0 跑次](../qa/uat/suites/req0302-connection-create-policy-sync/runs/2026-12-23-req0302-lean-day0/report.md) |
| 适用范围 | REQ-0302 S4.1→S5 功能合同收口 |
| 输出位置 | `docs/reviews/2026-12-23-req0302-s5-closure-record.md` |

| 字段 | 内容 |
| --- | --- |
| 稳定 ID | `REQ-0302` |
| 目标版本 | `v0.44.1`（挂车补丁候选；不入既有核心分母） |
| 闭口层级 | 功能合同（S5；≠ 可上线；≠ 发布取证；≠ 替代 Release Gate） |
| 最终判定 | **PASS WITH GAP**（2026-12-23 委托人明示接受 `SC-02` 真实栈合并比子项 GAP 并批准收口 S5） |
| 候选提交 | 代码已合入 `main`（PR #198 `d1e3c5f2`，原提交 `2a6e88cb7` + `1eaacbf6d`）；UAT 与 S5 收口在分支 `fix/req0302-connection-create-policy-lag` |
| 候选镜像 | `project-lucy:uat-req0302-day0` @ `1eaacbf6dbe54829b7ee72a99505b80816fec248`（`gitDirty=false`） |
| UAT 证据 | [UAT-SUITE-REQ0302-CONNECTION-CREATE-POLICY-SYNC](../qa/uat/suites/req0302-connection-create-policy-sync/suite.md) · [2026-12-23 跑次报告](../qa/uat/suites/req0302-connection-create-policy-sync/runs/2026-12-23-req0302-lean-day0/report.md) · [INDEX](../qa/uat/INDEX.md) |

## 1. 验收逐项核对

| 承诺 / SC | 证据来源 | 结果 |
| --- | --- | --- |
| SC-01 重载 503 后补编译 | 隔离 Docker `lean` 5×100ms 突发新建全落盘、`/api/admin/policy-runtime.enabledTablesDigest` 与最新 5 连接磁盘态一致、`policySync` 收敛 `5/5`（`lagging=false`） | PASS |
| SC-02 并发突发收敛与窗口竞态 | 真实栈 5 连接收敛与 `/api/livez` 48/48 200（P99 7ms）PASS；合并器单测 10/10 锁死 300ms 窗口合并与竞态不卡死 `lagging`；真实栈因 `createConnection` 写锁内 `ktx connection test` 单次 ~500ms > 300ms 窗呈 `runs=5/requests=5`，经 2026-12-23 委托人裁决接受为 `PASS WITH GAP` | PASS WITH GAP |
| SC-03 503 回执语义与异常区分 | 4×503 全含 `Retry-After: 3`、`EXECUTION_RUNTIME_NOT_LOADED`、`written:true`、请求级脱敏 `writtenFiles`、`policyCompiled:true`、`policyVersion`、`policyRuntimeAck:true`、`nextAction`/`reloadHint`；非重载异常原样抛出（单测） | PASS |
| SC-04 编译失败/降级诚实披露 | 单测覆盖抛错与 `policyRuntimeAck=false` 降级置位 `lagging=true` 及下次成功自愈 | PASS |
| SC-05 未落盘失败不误报 | 400/409 不增加 `diskWriteSeq`、不触编译（单测 + `lean` 复测） | PASS |
| SC-06 兼容性与单飞不变 | 200 路径兼容；`/api/health` 纯内存 `policySync`；`ktx-mcp-reload.test.ts` 等回归 44/44 PASS，`tsc` exit 0 | PASS |

## 2. 保留 GAP 说明（已获委托人批准）

- **GAP-01（`SC-02` 真实栈合并比）**：真实 `lean` 栈中 `createConnection` 在 `ktx.yaml` 写锁内串行执行 `ktx connection test`（~500ms），导致 5 次 100ms 间隔请求落到 `scheduleCoalescedPolicyCompile()` 时已超过 300ms 防抖窗，实测 `runs=5 / requests=5`。单测已完整证明合并器窗口折叠与防竞态语义；修改写锁或连通测试策略超出本条授权边界。2026-12-23 委托人明示接受该 GAP 为 `PASS WITH GAP` 并推进 `S5`。

## 3. 收口结论

`REQ-0302` 满足产品侧修复收口全部条件（测试台 `PASS WITH GAP` + 落盘跑次证据 + 44/44 单测与 `tsc` 绿灯），推进至 **`S5`**，同步 Spec、Plan、常青需求池、`docs/README.md`、`docs/plans/README.md`、`v0.44.1-scope.md` 与测试台 `INDEX.md`。本记录不构成上线批准，不替代 Release Gate。
