# REQ-0289 S5 功能合同收口记录（2026-12-26）

| 字段 | 内容 |
|---|---|
| 需求 ID | [REQ-0289](../backlog/entries/REQ-0289-reconciliation-completeness-explainability.md) |
| Spec / Plan | [Spec v0.6.1（路线 A）](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md) · [Plan v0.6.1（路线 A）](../plans/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md) |
| 终稿确权与评审 | [v0.6 终稿确权与终审](../reviews/2026-12-24-req0289-v06-review.md) · [合同评审](../reviews/2026-12-24-req0289-contract-review.md) |
| 代码提交 | 分支 `fix/req0289-v06-reconciliation`，功能候选 `4b610f675d3880ea78959aa92689193411eee48b`（PR [#250](https://github.com/Forrest219/project-lucy/pull/250) 已合入 `main`，合并提交 `c59f1f3cd35ce35d2df4978bfd059c6509ecf04d`） |
| UAT 套件与跑次 | `UAT-SUITE-RECONCILIATION-CLOSURE-PACK` · [2026-12-26 腾讯云 2C/4Gi x86_64 干净宿主机跑次](../qa/uat/suites/reconciliation-closure-pack/runs/2026-12-26-req0289-v061-lean-2c4g-cloud-x86/report.md)（**PASS**） |
| 结论 | **S5｜功能合同已收口（UAT PASS）**；≠ 可上线；≠ 替代 Release Gate |

## 收口依据

1. **最终候选 `4b610f67` 在真实 2C/4Gi 云主机上 SC-04 全绿**（腾讯云 x86_64/KVM，Intel Xeon Platinum 8255C ×2 vCPU / 3.7 GiB RAM；镜像 `project-lucy:req0289-v061-4b610f67`，`sha256:fab3f4e61e0da84ba549b627c7594e2d224beb2f0881adbdd9b8dfa4636a5638`，`gitSha=4b610f67…`、`gitDirty=false`）：
   - R0 20/20 PASS（2C/4Gi 硬限与 cgroup 一致、`/api/health status=ok` + `ktxRuntime.ready=true`、Worker 预打包产物 178,103 B 与 `LUCY_RECONCILIATION_WORKER_BUNDLE` 已导出、owner/故障注入面/基线/夹具计数齐全）；
   - **SC-04 9/9 PASS**：168h 104,978 条大集 `usage` 与 `closure_v1` 双链各 6 页（50 + 5×500）共 12 页全部 HTTP 200（4.07–5.74 s、每页 5.28–7.60 CPU·s、`nr_throttled=0`），`totalMatched=104978`（滚动窗口零排除）；与独立 SQL 预言逐页核对键集/顺序、S/时间窗/快照、四维 9 组八桶闭合全部一致，6 页 5 文件 CSV `sha256`/`rowCount`/`manifest` 全校验通过；内存峰值 1,260.4 MiB < 3,072 MiB 门限、`oom 0 / oom_kill 0`、进程零替换、`/api/livez` 229/229、诊断收集页内零活动；
   - 快速回归 15/15（105 条小集双链与 SQL/CSV、P0-1 状态端口、P0-2 `turnId` 回放、400/401/409 契约、回归后健康、日志脱敏）、SC-05a 断连取消恢复 3/3、纯 MCP 对照、清场均 PASS；辅助空闲采样 `idle-cpu-post-r0` 0.92 core（无节流，观察项，不属必测项）如实记录在跑次报告。
2. **完整合同矩阵证据沿用与差异说明**：SC-01a、SC-02a–d、SC-03a–d、SC-05a 旧五类 CSV 兼容/排空等完整矩阵最近一次全套 PASS 为首跑 `545d2f1a`（[首跑报告](../qa/uat/suites/reconciliation-closure-pack/runs/2026-12-26-req0289-v061-lean-2c4g/report.md)）；其后提交 `154d6496`（大集扫描/首败保留/预关闭断连检测）、`d7829306`（单游标迭代与流式 scopeDigest）、`88891242`（写时复制回放/跳过未用 usageRows/256 MiB L 档堆）、`e0fe2a93`（supervisor tick 预打包）、`e9483a87`（对账页在途期间诊断收集延期）、`4b610f675`（Worker 运行时预打包）的行为由每一轮快速回归（retest1–7）及本轮快速回归 15/15 + SC-04 全页校验覆盖；历史 FAIL 跑次（retest1–7，macOS/OrbStack 宿主争用导致 28–35 CPU·s 触 15 s 读事务预算）全部保留在测试台，未改写。
3. **单元测试与门禁**：对账相关 7 个 Vitest 套件 **123/123** 通过（`reconciliation*.test.ts` 等）；提交 `4b610f675` 时 60/60 单测与 `pre-commit` 全绿；本轮文档提交经 `pre-commit`（含 `lint:status-funnel`、`lint:uat-verdict`、`lint:e2e-ledger`）通过。
4. **环境清理**：腾讯云测试栈 `lucy-req0289-uat-v061` 已 `docker compose down`（保留具名卷 `lucy-req0289-uat-v061_lucy-uat-data`）；宿主机原有部署已恢复运行且 `/api/health` 为 `status=ok`、`ktxRuntime.ready=true`。未出包、未发布。
