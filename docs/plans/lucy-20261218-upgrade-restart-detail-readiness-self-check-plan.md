# REQ-0286 升级后多源明细恢复与就绪状态校准 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.3 |
| 修订日期 | 2026-12-30 |
| 稳定 ID | REQ-0286 |
| 台账号 | 无 |
| 目标版本 | [v0.45.1 增补](../backlog/README.md#p0-0451) · P0 · LUCY-027 |
| 阶段 | S5 |
| 状态 | S5｜v1.3 功能合同已收口（隔离 Docker lean + 真实前台 Chrome + mip local PASS WITH FINDINGS；≠ 可上线） |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [配对 Spec](../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AR-02 · AR-05 |
| 设计章节 | [状态呈现](../../webui/docs/design-system/16-patterns-states.md) · [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1 并定稿。本轮开发授权已获得，含代码修复、验证与 CI，按实测逐项推进至 S5。未授权出包或生产部署。 |
| 终稿确权 | [四项终审与确认依据](../reviews/2026-12-30-v0451-contract-review.md) |
| 关联 | [需求正文](../backlog/entries/REQ-0286-upgrade-restart-detail-readiness-self-check.md) · [Spec](../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) |
| 验收 | [套件](../qa/uat/suites/upgrade-restart-detail-readiness/suite.md) · [用例](../qa/uat/suites/upgrade-restart-detail-readiness/cases.md#upgrade-0451) · [夹具](../qa/uat/suites/upgrade-restart-detail-readiness/fixtures.md#upgrade-0451) · [v1.3 跑次](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-30-req0286-v13-s5/report.md) · [S5 收口](../reviews/2026-12-30-req0286-v13-s5-closure.md) · v1.3 · URD-R0、01～10 + URD-11～13 · PASS WITH FINDINGS |
| 历史判定 | v1.2 · v0.44.1 · S5，原 URD-R0、01～10 PASS，历史浏览器及复测报告保留 |


## 产品取舍

任务：升级、索引同步及重启后，获授权用户能以原参数读到真实明细。管理员能识别阻塞所在阶段并执行正确恢复动作。

取舍：本条统筹原请求验收。0308、0309 分别约束连接选项与就绪快照，0236、0255 约束 Hive 和 Doris 路由，0299 约束重复行。0363 的逐源确认只证明装载，不能代替真实执行。

可验证结果：全部合成请求和独立对照逐源通过。若某组原配置非法，保留原拒绝，单列治理纠正后的原请求复测。缺配置等价证明或缺任一组恢复证据时阻断。

<a id="upgrade-0451"></a>

## v0.45.1 增量 · LUCY-027

已发布、连接已加载和真实明细成功是三个不同事实。分别验证配置、真实行粒度、分区和执行结果。

本次沿用原需求和套件。下文旧版日期、版本、授权、跑次和排期仅作历史记录，未变的功能、约束与负控继续执行。当前范围以本节及头表为准。URD-R0、01～10 与 URD-11～13 均须在同一候选验收，旧版通过不能抵扣；单项失败即阻断升级。

### 本版施工顺序与停止条件

开工前核实单项开发授权、实际主干与联调差异。在独立工作树先写失败断言，保留上一版本的对照。首败若不能定位，补受控取证，禁止猜测性放宽。旧分支与授权不直接沿用。

1. 问数负责人先按引擎与拒绝原因建立失败矩阵，在 proxy/plain-mysql-detail-connection.ts、published-plain-mysql-detail.ts 和 detail-execution-diagnostics.ts 核对受控选项缺口与漂移。先保留首次拒绝，再只改有等价证明的兼容分支。若属于非法配置，提供受控修正说明，禁止修改客户配置。
2. 数据源负责人逐条查 detail-grain.ts、字段暴露、实际方言与分区证明，核对 0236/0255 的真实行路径。把同步前后原因分账，复用 0309 同代刷新与 0363 逐源确认。切换时撤权或旧代复用须在下发前阻断。
3. 管理端负责人按现有聚合报告及执行观测调整两个状态标题，保留原 RBAC、入口及确认。执行 lint:design-system、真实 Chrome 1440×900，owner、operator 分列前台即时耗时与 API 耗时，留截图。无导航变更。回退须保留发布记录和拒绝证据，不回写旧配置或复活旧授权。

### 本版验收与完成定义

QA 先做隔离 Day-0 正反对照，再跑 lean 隔离栈，真实前台 + API + 纯 MCP。`mip local`（S5 留存真实前台/API 分列计时 + 10 轮交替局部 MCP 对照并关联 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)；正式发布档 `UAT-MIP` 与跨引擎整版同卷升级回退归 `v0.45.1` 发布取证）。逐项归档 URD-R0、01～10 与 URD-11～13，首败、修复及同条件复验分开。缺证据不得收口，触及 WebUI 须前台浏览器即时计时与 API 分列。发布负责人另核版本组合与回退，不把功能通过写成上线批准。

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0286-upgrade-restart-detail-readiness`、PR 回 `main`）落地 `REQ-0286`：在严格坚守 `REQ-0183` fail-closed 与禁止静默自动 reindex 红线的前提下，实现升级/重启后只读明细就绪自检、健康与发布权威状态一致解释、零变更重索引（`updated=0`）显式代次确认与验证时间戳刷新。

## 开工前置

1. 须先完成 Spec 终稿确权（`S2`）并由委托人另发运行代码开发授权（`S3`）。
2. 从最新 `origin/main` 拉取基线并记录完整 SHA，确认 `REQ-0225` 与 `REQ-0235` D1/D2 已就位；与 `REQ-0212` 共用 `publish-authority` 事实源与 `detail_reason` 白名单（建议在 `REQ-0212` 合入后或与其严格串行合入，避免在 `publish-authority.ts`、`detail-grain.ts`、`webui/server/index.ts` 反复冲突）。
3. 开工前与合入前执行实际 diff 风险复核：若触及共享授权屏障或全局响应提交，按 `DEVELOPMENT.md` 升级 `mip linked`。

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/publish-authority.ts`、`webui/server/proxy/detail-grain.ts`、`webui/server/index.ts`、`webui/src/` 发布与健康状态组件（与 `REQ-0212`、`REQ-0284` 重叠）。
- **建议合入波次**：紧随 `REQ-0212` 串行合入，直接复用其落盘的 31 proof reasons + 9 stages 映射函数与来源级状态结构。

## 实施任务拆分（旧版拆分，本版按增量授权执行）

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
