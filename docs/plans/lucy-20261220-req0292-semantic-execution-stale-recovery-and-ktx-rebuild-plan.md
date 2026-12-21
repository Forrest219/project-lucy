# REQ-0292 问数面 semantic_execution_stale 恢复路径与 ktx.yaml 重建能力 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 | 2026-12-20（2026-12-21 三账对齐 / 2026-12-22 P0-2 本地补跑对齐） |
| 稳定 ID | REQ-0292（LUCY-031） |
| 目标版本 | `v0.44.0`（PR #173 `3ff4e0e6` 已合入 `main`） |
| 本次优化计划版本 | `v0.44.0` |
| 优先级 | P0（主路径可用性缺口；不入既有核心分母） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 状态 | S4｜PR #173（`3ff4e0e6` / 功能提交 `39658ceb`）已合入 `main`，隔离 lean Docker SOP 验证与 SOP 文档（`docs/runbooks/semantic-execution-stale-recovery.md`）已落盘（[跑次](../qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-20-req0292-cc-uat/report.md)）；2026-12-22 P0-2 `sn` 本地隔离 SQL Server 补跑 PASS（`LOCAL_SQLSERVER_PASS / LIVE_CUSTOMER_NOT_RUN`，[跑次](../qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-22-req0292-p02-sn-mssql/report.md)），现场只读探查 `sn` 仍 `visibility: hidden` 且 `field_exposure_unavailable`，维持 S4 不虚标 S5，待负责人裁决是否接受本地等效验收；≠ 可上线 |
| 授权边界 | 当前仅授权文档起草与只读取证；未获终稿确权与运行代码开发授权；不改 KTX 源码、不改 ACL／行策略、不改生产配置、不自动重放或删除 `semantic-execution-stale.json`；≠ 可上线 |
| 验收 | Spec SC-01–SC-05（诊断可定位、恢复路径闭环、SOP 可执行、P0-2 `sn` 冒烟、既有合同不退化）；S3 后按本 Plan Task 1–5 执行 |
| 主 Spec | [lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md](../specs/lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md) |
| 关联 Plan | [Wave 2 P0 收口计划](lucy-20261220-wave2-p0-closure-plan.md) · [Wave 3 P0 取证核对](../reviews/2026-12-20-wave3-p0-triage.md)；复用 [REQ-0149](../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md)／[REQ-0148](../specs/lucy-20261201-semantic-publish-execution-reload-spec.md) |

## 目标

在不放宽 `semantic_execution_stale` fail-closed、不绕过 Manifest 校验、不改 KTX 源码、不新建第二套状态机的前提下，为 LUCY-031 P0-1 补齐可执行的诊断与恢复路径，并为 P0-2 的 `sn` 字段完成装载后受控冒烟：复用 REQ-0149 已落地的 status／recover／reload 联动；基于 2026-12-20 代码调研事实（`ktx.yaml` digest 不覆盖语义层、裸 `reload` 只重启 daemon 不做 reindex／兄弟视图镜像、语义快照重建仅现有 `reindexProject` 且无独立 HTTP 端点、`StaleStore` 无 digest 绑定、存量 Manifest-only 不自动迁移）形成实测 SOP（是否新增最小受控端点由 S2 裁定），并扩展诊断字段使管理员能看到 Manifest 命中表/字段、卡住源/release、等待摘要、runtime digest、release 重载窗、原因与建议动作。

## 开工前置

1. **S2 终稿确权**：独立评审 Spec v0.2-draft，确认是否新增受控 `rebuild` 端点或仅采用既有路径＋SOP；确认是否扩展 `StaleStore` 记录等待 digest/generation（需同步 `semantic-execution-settle.ts` 与 `publish-authority.ts` 两套读侧），以及 `manifestViolationDetail`／release 重载窗字段的脱敏披露边界。
2. **S3 开发授权**：由委托人另发明示授权；未获授权前禁止改运行代码，仅可只读核对、起草文档与在隔离环境验证既有路径。
3. **边界核对**：复核 REQ-0149 已实现接口与单测，确保 `GET /api/admin/semantic-execution/status`／`POST /api/admin/semantic-execution/recover`／`POST /api/admin/mcp-runtime/reload`／`POST /api/semantic-assets/releases/:id/retry-semantic-execution` 无回归；补齐三者当前缺失的 HTTP 层集成测试与前端入口评估（本 Plan 不预授权新页面）；确认不修改 KTX 源码，`reindexProject` 仅在已授权发布/重建路径内复用。
4. **现场取证对齐**：向现场确认 P0-1 两源的真实阻塞原因（Manifest-only／reload 未 verified／digest lag／内部读回失败）与 P0-2 冒烟可用身份（脱敏引用，不在仓库保存凭据）；生产操作不在自动授权范围。

## 实施任务（S3 后执行）

1. **Task 1 — 诊断字段增量**：在 `semantic-execution-status` 既有字段上增加 `manifestViolationDetail`（`{table,key}`）、`releaseContext`（含 `reloadRequestId`／`windowStartedAt`／`windowFinishedAt`）、`waitingDigest`／`runtimeDigest`（注意 `expectedDigest` 是 `ktx.yaml` 摘要，语义摘要需按 S2 决定扩展 `StaleStore` 或从 release 派生）、`reloadState`、`suggestedAction`、`blockedCause`；保持只读、脱敏、7 类 reasonCode 兼容与损坏门禁 fail-closed；如扩展 `StaleStore` 同步两套读侧；补单测、三路由 HTTP 集成测试与 API 集成测试（SC-01）。
2. **Task 2 — 恢复路径验证与最小端点评估**：在隔离 lean Docker 按 7 类夹具走通既有恢复链：Manifest-only 存量源迁移 overlay → 正式发布/手动 reindex（含 `syncRuntimeMirror`）→ `settleSemanticExecution` 读回；`reload_unverified`/`ktx_config_digest_lag` 走 Owner reload（只重启 daemon，并核验是否需补 `reindexProject` 路径）；`retry_failed` 走单 release retry／`recover(reverify)`（验证非 failed 返回 `still_gated`）；若现有已授权路径无法为卡住 release 触发语义快照重建，则提出最小 Owner-only 受控端点设计（内部复用 `reindexProject` 与既有 settle，共享重载窗/排空/连接核验与审计）回 S2 评审后再实现；否则不新增端点（SC-02）。
3. **Task 3 — 运维 SOP**：编写并经隔离栈逐步实测 `docs/runbooks/semantic-execution-stale-recovery.md`，覆盖只读诊断、按原因恢复、成功/失败判据、审计与禁止项（SC-03）。
4. **Task 4 — P0-2 `sn` 冒烟**：在确认源装载后，用经授权身份执行 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）冒烟并落盘脱敏证据；现场不可达记 BLOCKED 并单列隔离夹具；仓库内未找到 SQL Server `hidden` 报错对应本地诊断/拦截面，冒烟需核对上游 KTX 报错与现场身份（SC-04）。**2026-12-22 执行结果**：路径 A 现场只读探查未通过（`sn` 仍 `visibility: hidden`、`field_exposure_unavailable`），回退路径 B 本地隔离 SQL Server 补跑 PASS（[跑次](../qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-22-req0292-p02-sn-mssql/report.md)），记 `LOCAL_SQLSERVER_PASS / LIVE_CUSTOMER_NOT_RUN`，待负责人裁决。
5. **Task 5 — 回归与收口**：跑 REQ-0148／0149／0286 与新增测试、更新 UAT 套件/台账；保持 `semantic_execution_stale` fail-closed、权限与既有合同不退化（SC-05）。

## 验收

- 以 Spec SC-01–SC-05 为准：诊断七类与现场同构态可定位、既有恢复路径在隔离 Docker 闭环、SOP 经实测可执行、P0-2 冒烟完成或如实 BLOCKED、定向回归全绿。
- 非 Owner 写路径 401/403；门禁损坏 fail-closed；不新增绕过 Manifest 校验或手工删门禁文件的主路径。
- UAT 只认测试台 INDEX＋runs 落盘证据；未测试项不得写 PASS。

## 完成定义

- Spec 更新为终稿并经 S2 确权；如新增端点则获 S3 授权并实现通过验收。
- `docs/runbooks/semantic-execution-stale-recovery.md` 落盘并与 Spec/Plan 互链。
- 隔离 Docker UAT 跑次报告与脱敏证据落 `docs/qa/uat/suites/semantic-execution-gate-escape/runs/`（或新建独立套件后按治理登记）。
- REQ-0292 Spec／Plan／backlog 阶段按证据同步至 S4/S5；不虚标 S5。

## 风险

- **与 REQ-0149 重叠**：若未核实增量真实需要，可能重复建设；先验证既有路径，无证据不新增端点。
- **误放宽门禁**：任何“快速修复”若直接删 stale 文件或跳过读回，均违反 fail-closed，必须拒绝。
- **现场不可达**：P0-2 冒烟若拿不到现场授权身份，只能记 BLOCKED，不能以隔离夹具冒充现场。
- **KTX 上游边界**：不修改 KTX 源码；若根因在 KTX 编译缓存/语义快照/兄弟视图漂移，需在设计评审中明确 Lucy 侧可控方案（可复用 `reindexProject` 的受控路径）。
- **误把 digest/canary 当语义证明**：`ktx.yaml` digest 不覆盖语义层，`requestedDigest==actualDigest` 与 canary 全绿都不能证明语义已装载；SOP 与验收必须用内部 `sl_read_source` 读回证据。
- **存量 Manifest-only**：守卫只拦新写入，存量错误 Manifest 不自动迁移；需在 SOP 中明确迁移或 Owner 显式 `force_clear` 审计边界。
- **测试/入口缺口**：三管理端路由缺 HTTP 集成测试与前端入口；实现须补齐测试，UI 入口另立 UI 增量。

## 浏览器验证

不适用：本条仅管理端诊断 API、Owner 受控恢复路径与运维 SOP，不改变用户可见 WebUI 表面；无新增页面、按钮或导航 IA。若后续在 WebUI 暴露恢复动作，另立 UI 增量并补齐真实前台浏览器验证与计时。
