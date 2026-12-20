# REQ-0292 问数面 semantic_execution_stale 恢复路径与 ktx.yaml 重建能力 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-20 |
| 稳定 ID | REQ-0292（LUCY-031） |
| 目标版本 | 待排期（不改变既有 `v0.44.0` 范围，待委托人裁定） |
| 本次优化计划版本 | 待排期 |
| 优先级 | P0（主路径可用性缺口；不入既有核心分母） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 状态 | S1｜v0.1-draft 草案，配对 Spec [v0.1-draft](../specs/lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md)；待独立评审（S2）与开发授权（S3）；未改运行代码；≠ 可上线 |
| 授权边界 | 当前仅授权文档起草与只读取证；未获终稿确权与运行代码开发授权；不改 KTX 源码、不改 ACL／行策略、不改生产配置、不自动重放或删除 `semantic-execution-stale.json`；≠ 可上线 |
| 验收 | Spec SC-01–SC-05（诊断可定位、恢复路径闭环、SOP 可执行、P0-2 `sn` 冒烟、既有合同不退化）；S3 后按本 Plan Task 1–5 执行 |
| 主 Spec | [lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md](../specs/lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md) |
| 关联 Plan | [Wave 2 P0 收口计划](lucy-20261220-wave2-p0-closure-plan.md) · [Wave 3 P0 取证核对](../reviews/2026-12-20-wave3-p0-triage.md)；复用 [REQ-0149](../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md)／[REQ-0148](../specs/lucy-20261201-semantic-publish-execution-reload-spec.md) |

## 目标

在不放宽 `semantic_execution_stale` fail-closed、不绕过 Manifest 校验、不改 KTX 源码、不新建第二套状态机的前提下，为 LUCY-031 P0-1 补齐可执行的诊断与恢复路径，并为 P0-2 的 `sn` 字段完成装载后受控冒烟：复用 REQ-0149 已落地的 status／recover／reload 联动，核实现场 `requestedDigest == actualDigest` 旧值的真实成因，形成实测过的 SOP（必要时再评估最小受控端点），并扩展诊断字段使管理员能直接看到卡住源、等待 digest、当前 runtime digest、原因与建议动作。

## 开工前置

1. **S2 终稿确权**：独立评审 Spec v0.1-draft，确认是否新增受控 `rebuild` 端点或仅采用既有路径＋SOP。
2. **S3 开发授权**：由委托人另发明示授权；未获授权前禁止改运行代码，仅可只读核对、起草文档与在隔离环境验证既有路径。
3. **边界核对**：复核 REQ-0149 已实现接口与单测，确保 `GET /api/admin/semantic-execution/status`／`POST /api/admin/semantic-execution/recover`／`POST /api/admin/mcp-runtime/reload`／`POST /api/semantic-assets/releases/:id/retry-semantic-execution` 无回归；确认不修改 KTX 源码。
4. **现场取证对齐**：向现场确认 P0-1 两源的真实阻塞原因（Manifest-only／reload 未 verified／digest lag／内部读回失败）与 P0-2 冒烟可用身份（脱敏引用，不在仓库保存凭据）；生产操作不在自动授权范围。

## 实施任务（S3 后执行）

1. **Task 1 — 诊断字段增量**：在 `semantic-execution-status` 既有字段上增加 `waitingDigest`／`runtimeDigest`／`reloadState`／`suggestedAction`／`blockedCause`；保持只读、脱敏、7 类 reasonCode 兼容与损坏门禁 fail-closed；补单测与 API 集成测试（SC-01）。
2. **Task 2 — 恢复路径验证与最小端点评估**：在隔离 lean Docker 按 7 类夹具走通既有恢复链（迁移 overlay→发布→`recover(reverify)`／`reload` 联动／单 release retry）；若现有路径无法解决真实执行层 digest 刷新，则提出最小 Owner-only 受控端点设计（共享重载窗、排空、连接核验与审计）回 S2 评审后再实现；否则不新增端点（SC-02）。
3. **Task 3 — 运维 SOP**：编写并经隔离栈逐步实测 `docs/runbooks/semantic-execution-stale-recovery.md`，覆盖只读诊断、按原因恢复、成功/失败判据、审计与禁止项（SC-03）。
4. **Task 4 — P0-2 `sn` 冒烟**：在确认源装载后，用经授权身份执行 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）冒烟并落盘脱敏证据；现场不可达记 BLOCKED 并单列隔离夹具（SC-04）。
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
- **KTX 上游边界**：不修改 KTX 源码；若根因在 KTX 编译缓存，需在设计评审中明确 Lucy 侧可控方案。

## 浏览器验证

不适用：本条仅管理端诊断 API、Owner 受控恢复路径与运维 SOP，不改变用户可见 WebUI 表面；无新增页面、按钮或导航 IA。若后续在 WebUI 暴露恢复动作，另立 UI 增量并补齐真实前台浏览器验证与计时。
