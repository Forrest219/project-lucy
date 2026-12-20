# REQ-0286 / REQ-0212 S5 功能合同收口记录

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0286` · `REQ-0212` |
| 标题 | REQ-0286 升级/重启后明细主路径就绪自检与恢复引导 · REQ-0212 纯明细查询同步索引引导与非误导性拒绝回执 |
| 目标版本 | `v0.44.0` |
| 日期 | 2026-12-20 |
| 闭口层级 | 功能合同（REQ-0286：**S5**；REQ-0212：**S5｜联合跑次范围**，独立 DSG 套件未单独执行；均 ≠ 可上线） |
| 最终判定 | **PASS**（REQ-0286 主套件 URD-R0／01–07 全量 PASS；REQ-0212 随联合跑次覆盖共享链路 + 回归臂 99/99） |
| 候选提交 / 分支 | 运行代码基线 `60d2ed73c4b331c4b9a9b35e4a5680a61d0d6ac3`（分支 `uat/lucy-wave1-20261220`，`main` 未改） |
| 候选镜像 | `project-lucy:uat-req0286-60d2ed73` · `sha256:cf32f0158790a58f4837cbb822445497d2fcdbd10c105b9cb31255fce56b4b7b`（linux/arm64；`gitDirty=false`；Lucy 0.43.0／KTX 0.16.0） |
| Spec / Plan | [REQ-0286 Spec v1.1](../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan](../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [REQ-0212 Spec v1.0](../specs/lucy-20261218-detail-query-sync-index-guidance-spec.md) · [Plan](../plans/lucy-20261218-detail-query-sync-index-guidance-plan.md) |
| UAT 证据 | [套件](../qa/uat/suites/upgrade-restart-detail-readiness/suite.md) · [Wave 1 跑次](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/report.md) · [Wave 2 URD-05/06 复验](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-urd05-06-rerun/report.md) |

## 1. 验收逐项核对（SC-01–SC-07）

| SC | 证据来源 | 结果 |
|---|---|---|
| SC-01 升级/重启后只读自检与零静默写入 | Wave 1 `URD-01`：重启后启动自检产出 `protected_blocked`／`execution_unconfirmed`／连接 0/2／`selfCheckCheckedAt`；基线代次 1 未变；零自动 reindex；MySQL general_log 零 `lucy` 应用用户 SQL；纯明细 fail-closed；聚合对照成功 | **PASS** |
| SC-02 零变更重索引显式代次确认 | Wave 1 `URD-02`：`updated=0/deleted=0`、代次推进、`reconfirmationMode=generation_reconfirmed_no_content_change` 与「已重新确认代次；无内容变更」在 API／发布历史／WebUI 回执与历史行展示；重放纯明细与独立 SQL 真值一致 | **PASS** |
| SC-03 恢复后健康态与时间戳刷新一致性 | Wave 1 `URD-03`：① 全连接 2/2 零变更重索引后 `verificationCheckedAt` 刷新、`reloadFinishedAt` 保持 `2026-12-14T08:28:12Z`、`status=ready`；② 部分未知连接 3 配置／1 已加载／2 未知保持 `reload_required`，`reloadReasonCode=unknown_connections_pending_reload` 与 `staleReason` 明示连接计数 | **PASS** |
| SC-04 三端一致与 `recovery_open` 禁同步 CTA | Wave 1 `URD-04`：`publish-authority`／`/api/health.detailReadiness`／WebUI `/overview`＋`/publish/history` 三端一致（`protected_blocked`／`close_recovery_first`／`recovery_pending`）；无重确认 CTA，仅「前往关闭恢复流程」 | **PASS** |
| SC-05 脱敏与读取异常 fail-closed | Wave 2 `URD-05`（D1=A 修订口径）：自检字段／`publish-authority`／WebUI 卡片零路径／文件名／凭据／未授权表名；`baseline.json` 不可读故障态 fail-closed 输出 `protected_blocked`＋`inspect_integrity_error`（`proofReason=state_io_error`），无盲目同步按钮；既有健康/运行状态路径字段另案 F-03 | **PASS** |
| SC-06 角色权限与零自动 POST（WebUI 前台） | Wave 2 `URD-06`（D2=A 修订口径）：`owner`／`operator` 均见重确认 CTA，`/overview` 与 `/publish/history` 加载/刷新零控制面自动 POST（仅 `ui-usage/page-view` 统计）；未登录 `POST /api/semantic-assets/reindex` 返回 `401 AUTH_REQUIRED` 且基线未变；viewer 只读站点角色另案 | **PASS** |
| SC-07 回归与隔离清理 | Wave 1／Wave 2 `URD-07`：REQ-0212／0225／0235／0286 相关 10 个 vitest 文件 `10 passed (10) · 99 passed (99) · exit 0`；临时 `uat_operator` 已撤回；注入 reload state 已删除；`docker compose … down --remove-orphans` 后无残留容器，named volume `lucy-uat-req0286_lucy-demo-data` 保留 | **PASS** |

## 2. D1／D2 裁定与落地（2026-12-20）

- **D1／F-01（URD-05）采用方案 A（最小改动）**：修订 Spec v1.1 SC-05 与 URD-05 断言，发布权威状态文件不可读时按 fail-closed 输出 `detailReadiness: "protected_blocked"`＋`recommendedAction: "inspect_integrity_error"`（`proofReason: "state_io_error"`）；仅自检聚合自身未预期异常才输出 `degraded_unverified`。未改运行代码。
- **D2／F-02（URD-06）采用方案 A（最小改动）**：URD-06 对齐现有站点角色模型（`owner｜operator` 管理员＋未登录 401 零写入），移除「普通查看者」身份断言；如需要 viewer 只读站点角色另立 REQ。未改运行代码。
- 复验：D1/D2 落地后仅重跑 `URD-05` 与 `URD-06`（lean Docker，真实前台 Chrome 1440×900），全绿；完整报告见 [Wave 2 复验](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-urd05-06-rerun/report.md)。

## 3. 保留 Finding（不阻塞收口）

- **F-03**：完整 `/api/health` 的 `data.contentLayout.*`（9 字段）与 `/api/admin/mcp-runtime/status` 的 `data.config.projectRoot`（1 字段）仍返回 `/data/lucy/...` 本地绝对路径；本轮新增自检字段与 WebUI 提示零路径。另案评估脱敏（Wave 1 报告 §4；Wave 2 复验 `evidence/urd-05.json`）。
- **F-04**：demo 模板 `superstore_orders` overlay 派生列 `order_year` 未在 `_schema/dataforai.yaml` 声明，纯明细编译失败；本轮纯明细断言改用同角色授权的 `superstore_people`。另开小 PR 修复模板夹具。
- **REQ-0212 范围限制**：独立 `UAT-SUITE-DETAIL-SYNC-GUIDANCE` 未单独执行；本条 S5 为联合跑次范围（共享发布权威引导／纯明细拒绝回执链路由 REQ-0286 的 URD 跑次覆盖，回归臂 99/99 通过）。后续如要主张 DSG 独立套件通过，另行补跑。
- **普通查看者只读站点角色**：当前站点角色模型仅 `owner｜operator`；如需 viewer 另案立项（D2）。

## 4. 收口门禁复核（2026-12-20）

| 门禁 | 结果 |
|---|---|
| `npm run lint:status-funnel` | exit 0 |
| `npm run lint:inventory-stage` | exit 0（Spec／需求池阶段一致：`REQ-0286`／`REQ-0212` 均为 `S5｜`） |
| `npm run lint:uat-verdict` | exit 0（套件行 157；strict 违规 0；legacy 告警 37） |
| `npm run lint:e2e-ledger` | exit 0（勾连行 189；违规 0） |
| `npm run lint:evidence-redaction` | exit 0 |
| `npm run lint:spec-docs` | 仍有既有未登记 Wave 1／Wave 2 handoff Plan 形态违规（`docs/plans/lucy-20261220-wave1-…`、`…wave2-…`，非本次改动引入）；本次修订的 Spec／Plan／suite／report 无新增违规 |
| Docker 清理 | `down --remove-orphans` 完成；`docker ps -a` 无 `lucy-uat-req0286` 残留；named volume `lucy-uat-req0286_lucy-demo-data` 与候选镜像标签保留 |
