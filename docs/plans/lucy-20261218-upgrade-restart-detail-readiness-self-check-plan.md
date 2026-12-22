# 升级/重启后明细主路径就绪自检与恢复引导 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.2 |
| 日期 | 2026-12-18（2026-12-19 v1.0 S2/S3；2026-12-22 v1.2 热修 S2 评审通过并推进 S3） |
| 稳定 ID | REQ-0286 |
| 目标版本 | v0.44.0（v1.1 已合入）；v0.44.1（v1.2 体验优化与 `LUCY-041` 时间戳热修） |
| 本次优化计划版本 | v0.44.1 |
| 优先级 | P0（主路径可用性缺口；不入既有核心分母） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 状态 | S5｜配对 Spec v1.2（v1.1 已合入 v0.44.0 且 Wave 1/2 UAT PASS）；v1.2 热修（v0.44.1）已完成编码实施、单测、静态门禁与真实前台 Chrome 1440×900 隔离 Docker lean UAT（URD-R0/01–10 全 PASS，候选 `668370b2`）；≠ 可上线 |
| 授权边界 | v1.1 运行代码已合入 `main`（PR #156 `be296f84` + PR #160 `3a048cae`）；2026-12-22 委托人批准 v1.2 评审修复并授予 S3 运行代码开发授权（[v1.2 S2/S3 记录](../reviews/2026-12-22-req0286-v1p2-s2-review-and-s3-auth.md)）；≠ 可上线 |
| 验收 | [Spec v1.2](../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) SC-01–SC-07（v1.1 Wave 1/2 PASS）＋ SC-08–SC-10（v1.2 后端/前端单测＋真实 Chrome 前台 1440×900 截图与分列计时） |
| 测试台 | [UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS](../qa/uat/suites/upgrade-restart-detail-readiness/suite.md) · [cases](../qa/uat/suites/upgrade-restart-detail-readiness/cases.md) · [fixtures](../qa/uat/suites/upgrade-restart-detail-readiness/fixtures.md)（v1.1 PASS；v1.2 URD-08–10 已 PASS：[跑次](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/report.md)） |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0286-upgrade-restart-detail-readiness`、PR 回 `main`）落地 `REQ-0286`：在严格坚守 `REQ-0183` fail-closed 与禁止静默自动 reindex 红线的前提下，实现升级/重启后只读明细就绪自检、健康与发布权威状态一致解释、零变更重索引（`updated=0`）显式代次确认与验证时间戳刷新。

## 开工前置

1. 须先完成 Spec 终稿确权（`S2`）并由委托人另发运行代码开发授权（`S3`）。
2. 从最新 `origin/main` 拉取基线并记录完整 SHA，确认 `REQ-0225` 与 `REQ-0235` D1/D2 已就位；与 `REQ-0212` 共用 `publish-authority` 事实源与 `detail_reason` 白名单（建议在 `REQ-0212` 合入后或与其严格串行合入，避免在 `publish-authority.ts`、`detail-grain.ts`、`webui/server/index.ts` 反复冲突）。
3. 开工前与合入前执行实际 diff 风险复核：若触及共享授权屏障或全局响应提交，按 `DEVELOPMENT.md` 升级 `mip linked`。

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/publish-authority.ts`、`webui/server/proxy/detail-grain.ts`、`webui/server/index.ts`、`webui/src/` 发布与健康状态组件（与 `REQ-0212`、`REQ-0284` 重叠）。
- **建议合入波次**：紧随 `REQ-0212` 串行合入，直接复用其落盘的 31 proof reasons + 9 stages 映射函数与来源级状态结构。

## 实施任务拆分（待 S2 确权与 S3 开发授权后执行）

1. **Task 1：统一只读明细就绪自检聚合器与启动期钩子**
   - 位置：`webui/server/publish-authority.ts`、新增只读聚合模块（建议 `webui/server/detail-readiness.ts`）、`webui/server/index.ts`。
   - 内容：实现 `buildDetailReadinessReport()` 复用 `REQ-0212` 映射与 `detail-grain.ts` 9 个 stage；进程启动完成初始化后异步执行一次只读自检（零写入、零自动 reindex、零下游 SQL）；发布权威状态不可读时 fail-closed 返回 `detailReadiness: "protected_blocked"`／`recommendedAction: "inspect_integrity_error"`（自检聚合自身异常才返回 `degraded_unverified`）；所有字段严格脱敏（2026-12-20 D1 裁定）。
2. **Task 2：零变更重索引（`updated=0`）显式代次确认与发布历史记录（D1）**
   - 位置：`webui/server/index.ts`（`POST /api/semantic-assets/reindex`）、发布历史存储模块。
   - 内容：保留 `updated=0 && deleted=0` 推进基线代次语义，响应与发布历史新增 `reconfirmationMode: "generation_reconfirmed_no_content_change"`、`previousGeneration`、`newGeneration` 与中文摘要「已重新确认代次；无内容变更」。
3. **Task 3：健康端点与验证时间戳刷新语义统一**
   - 位置：`webui/server/index.ts`（`runtime-status` / 健康端点 / `publish-authority` 诊断端点）、执行层健康状态模块。
   - 内容：三端统一消费 `buildDetailReadinessReport()`；`reindex` 确认完成后立即刷新 `selfCheckCheckedAt` 与 `verificationCheckedAt`，未触发真实 reload 时保留 `reloadFinishedAt` 不伪造；存在未知/未加载连接时在 `reloadReasonCode`/`staleReason` 中清晰披露已加载/配置/未知连接数与明细影响边界。
4. **Task 4：WebUI 管理侧自检状态卡、恢复动作引导与历史展示**
   - 位置：`webui/src/` 发布权威横幅、健康状态视图与发布历史列表（与 `REQ-0212` 共用组件）。
   - 内容：按 `recommendedAction` 渲染对应动作（`reconfirm_generation_via_reindex` 明确提示待发布文件为 0 将推进代次重新确认；`close_recovery_first` 禁止一键同步按钮；`trigger_execution_reload_verify` 展示连接加载概况）；按现有 `owner｜operator` 站点角色模型授权恢复动作；未登录/无效会话写请求 401 零写入；页面加载零控制面自动 POST（2026-12-20 D2 裁定，只读 viewer 角色另案）。
5. **Task 5：单测与隔离 Docker UAT 套件（v1.1 已完成）**
   - 单测：覆盖只读自检全状态分支、零变更重索引 `reconfirmationMode`、时间戳刷新与不伪造 `reloadFinishedAt`、脱敏与 fail-closed、角色权限拒绝。
   - UAT：执行 `UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS`（URD-R0、URD-01–URD-07，对应 SC-01–SC-07），含真实 Chrome 前台与网络监控零自动 POST 断言。

### v1.2 热修实施任务拆分（`v0.44.1`，短分支 `fix/req0286-v1p2-readiness-ux-and-lucy041`）

6. **Task 6：后端 `LUCY-041` 时间戳合并与状态防粘滞修复（SC-09 / SC-08 后端契约）**
   - 位置：`webui/server/detail-readiness-runtime.ts`、`webui/server/detail-readiness-self-check.ts`。
   - 内容：
     - 新增 `pickLatestIsoTimestamp(cached, probe)`（非法 ISO 串视为 `null` 不抛错），替换 `verificationCheckedAt` 与 `reloadFinishedAt` 的 `??` 合并；
     - 修复 `executionHealth.status` 合并逻辑，禁止旧缓存 `"ready"` 覆盖实时探针 `"reload_required"`；
     - 在 `readLocalExecutionHealthReadOnly` / `buildDetailReadinessReport` 中落实 `reloadState.activation === "active" && reloadState.verification.state === "verified" && staleConnections === 0` 时的 `"ready"` 判定，不伪造单连接观测（遵循 Spec 191 §5.4）。
7. **Task 7：WebUI 冷态视觉降级、`owner` 内联重载校验与首页 `/overview` 层级下沉（SC-08 / SC-10）**
   - 位置：`webui/src/components/semantic-assets/DetailReadinessSelfCheckCard.tsx`、`webui/src/pages/Onboarding.tsx`、`webui/src/pages/publish/PublishHistory.tsx`。
   - 内容：
     - 按 `recommendedAction` 与 `unknownConnections` / `status` 拆解 `degraded_unverified` 视觉态与文案（重启冷态与配置待重载均使用 `info` 态并诚实区分标题与说明，仅 `inspect_integrity_error` / 接口不可达保留 `danger`）；
     - 补齐 `trigger_execution_reload_verify` 内联重载按钮与确认面板：仅对 `owner` 渲染，确认后调用 `POST /api/admin/mcp-runtime/reload`，严格校验 `data.reloadStatus === "succeeded"` 方可自动重检转 `ready`，`failed` / `unsupported` / `400` / `403` 就地报错；`operator` 仅显示联系所有者只读提示；
     - 首页 `/overview` 调整：`ready` 态完全隐身；冷态/待重载不渲染大卡、不增加待处理事项计数，仅在 `ServiceHealthSummaryView` 底部渲染单行轻量 `info` 链接（`data-testid="overview-detail-readiness-cold-hint"`）；仅 `protected_blocked` / `inspect_integrity_error` 渲染在 `ServiceHealthSummaryView` 下方、紧贴「待处理事项」顶部，且默认折叠代次号与三类英文时间戳（「查看诊断详情」可展开）。
8. **Task 8：v1.2 单测、设计系统门禁与真实前台浏览器计时验收（SC-08–SC-10 / URD-08–10）**
   - 单测：`detail-readiness-runtime.test.ts`、`detail-readiness-self-check.test.ts`、`detail-readiness-self-check-card.test.tsx` 覆盖 SC-08/09/10 全部正反向分支；跑通 `npm run lint:design-system`。
   - UAT：在隔离 Docker lean 栈执行 `URD-08`–`URD-10`（真实 Chrome 前台 1440×900 截图 + 页面交互与 API 分列计时），落盘跑次后推进回 `S5`。

## 验收

- 必过单元测试：Task 5 全部矩阵，与 `REQ-0212` 共享白名单一致性校验必过。
- 必过隔离 Docker UAT（`UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS`）：URD-R0、URD-01–URD-07 全量通过，复现 QA–043–B6EE54B1 同构场景并验证零自动 reindex、显式代次确认与健康时间戳一致性。

## 完成定义

- 所有改动通过单任务短分支 `feat/req0286-upgrade-restart-detail-readiness` PR 合入 `main`，不改 `VERSION`。
- 必检全绿：`npm run lint:spec-suite`、`npm run lint:version`、`spec-and-webui`、`docker-smoke`、`k8s-static`、`k8s-upgrade-gate`、`ci-required`。
- 配对 UAT 套件实跑 PASS 并落盘收口记录后，方可申请升级至 `S5`。

## 风险

- **热点文件并发冲突**：与 `REQ-0212` 高度重叠。应对：串行合入，禁止双线同时修改 `publish-authority.ts` 与 WebUI 横幅。
- **时间戳语义误改**：误把 `reloadFinishedAt` 在未 reload 时覆盖为当前时间会掩盖真实执行层重载滞后。应对：单测与 SC-03 双重锁定「刷新 `verificationCheckedAt`，不伪造 `reloadFinishedAt`」。

## 浏览器验证

- 路由：/overview、/publish/history
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：docs/reviews/2026-12-22-req0286-v1p2-browser-evidence.md
