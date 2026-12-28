# REQ-0319 S3→S5 功能合同收口记录（2026-12-28）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0319 S3→S5 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张兴晨 |
| 基于材料 | REQ-0319 Spec/Plan、UAT r8/r9/r10、10 分钟混部压测、CR 处置、真实场景必要性验证（Inbox@Projects/20261228-1340-req0319-req0327-necessity-validation.md） |
| 适用范围 | REQ-0319 功能合同收口；不构成可上线/发布授权 |
| 输出位置 | `docs/reviews/2026-12-28-req0319-s5-closure-record.md` |
| 结论 | **S5｜功能合同已收口（PASS WITH FINDINGS）**：按委托人 2026-12-28 批准“以实测结果为准、降低投入”，M7 Docker 臂与 UAT-MIP 记为 accepted gap |

## 收口依据

1. **隔离 Docker 2C/4Gi Day-0（r10 7/7 PASS）**：UAT-01 绑定 `targetGeneration=3` 与 `sseGeneration=3`、`bufferedRequestsReleased=30`、20/20 单帧 SSE、`closedBeforeFinish=0`；UAT-03 12 写合批；UAT-02 SIGTERM GET/POST 66 个 `SERVICE_DRAINING` 标准信封；UAT-06 长重载准入超时负控（`LUCY_RELOAD_HOLD_TIMEOUT_MS=1000` + 1482ms reload）7/7 标准 `503 EXECUTION_RUNTIME_RELOADING` 并恢复 200。证据：[r10](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-28-local-docker-r10/report.md)。
2. **第二梯队 10 分钟混部压测 PASS**：50 会话持续问数 + 22 次配置写（全部 200）→ 23 次合批重载；17,000 请求全 200、0 重载 503；p50 171ms / p95 443ms / max 1371ms；sentinel 122 采样 PASS、连续性 violations 0。证据：[soak-10m](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-28-local-docker-soak-10m/report.md)。
3. **CR 闭合**：首轮与二、三轮 Codex 复核的阻塞项与主要项已闭合（B1–B5、M01–M08、二轮 B1/B2/M1–M3、M4/M5/M6/m1、m2 `replaySafe` fail-closed）；证据：[CR 处置](./2026-12-28-req0319-codex-cr-disposition.md)。
4. **真实场景验证（Inbox）**：`kscc + lucy-ksc` 5/5 跨域真实问答成功；OrbStack 2C/4Gi 重载风暴（18 次写 → 20 次合批重载）下 kscc 3 题全部成功、无 503/会话失效。证据：`Inbox@Projects/20261228-1340-req0319-req0327-necessity-validation.md` 及证据目录。
5. **单调与首败保留**：r2–r5、r7–r9 失败 run 与首败 attempt1 全部保留；未修改 3s/8s 预算与 `AUDIT_QUERY_BUSY` 合同。

## Accepted gap（按实测结果降低投入）

- **M7 写工具零重放 Docker 臂**：`replaySafe` 显式元数据与缺 toolName fail-closed 已实现并有单测（42/42）；真实用户路径以只读问数为主且无回放迹象，实栈写工具臂降级为 accepted gap。
- **UAT-MIP（`mip linked`）**：MIP 需专用 kscc Agent lane + MySQL 隔离栈且基线为 `SEED_ONLY`（C50 warm 19.6s 超预算、`LONG_FOLLOW` FAIL），本轮记 BLOCKED；以真实场景基线（无回退迹象）替代，不作为发布门禁。
- 第二梯队未扩展至 15 分钟：10 分钟实测已覆盖 50 会话 + 23 次合批重载并全绿，不再加时。

## 边界

- 不构成可上线结论；Release Gate 与客户现场复测另行执行。
