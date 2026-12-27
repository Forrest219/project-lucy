# UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS — 2026-12-22-req0286-v1p2-hotfix

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0286 v1.2 热修（v0.44.1）S3 开发落地与隔离 Docker lean UAT 验收报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23（Asia/Shanghai；跑次目录按任务约定命名为 `2026-12-22-req0286-v1p2-hotfix`） |
| 撰写人 | Codex（KSXC CLI） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.2](../../../../../../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan v1.2](../../../../../../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [v1.2 S2/S3 评审确权](../../../../../../reviews/2026-12-22-req0286-v1p2-s2-review-and-s3-auth.md) · [suite](../../suite.md) · [cases](../../cases.md) · [fixtures](../../fixtures.md) · [v0.44.1 范围单](../../../../../../releases/v0.44.1-scope.md) |
| 适用范围 | REQ-0286 v1.2（SC-08–SC-10）与 URD-R0、URD-01–URD-10 核心回归的隔离 Docker lean UAT；真实前台 Chrome 1440×900 渲染、交互与网络日志；S5 收口取证 |
| 输出位置 | `docs/qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/report.md` |

## 0. 候选与环境

| 项 | 值 |
|---|---|
| 分支 | `fix/req0286-v1p2-readiness-ux-and-lucy041` |
| 最终候选源码 SHA（`/api/version.gitSha` 与镜像 `BUILD_REVISION`） | `668370b25646d1fd8a399423e07c7a3455d059d4`（`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0286-v1p2-668370b2` · `sha256:3200b5e8c2245352405939ebe28db0bec6a8ad58d8b5b89ac4dbfa84a2082efe`（linux/arm64） |
| 产品 / KTX 版本 | Lucy `0.44.0`（`VERSION` 未修改）；`@kaelio/ktx 0.16.0` |
| Compose 项目与文件 | `lucy-uat-req0286-v1p2`；`deploy/compose/docker-compose.demo.yml` + `inbox/uat-req0286-v1p2/compose-override.yml`（override 仅切换候选镜像标签） |
| 端口 | WebUI `http://127.0.0.1:56186` · MCP `http://127.0.0.1:58886/mcp` · MySQL `127.0.0.1:54316` |
| 档位 / 数据卷 | `lean`；独立 named volume `lucy-uat-req0286-v1p2_lucy-demo-data`（跑后保留，未加 `-v`） |
| 初始发布基线 | 首次认领前 `baseline_missing`（代次 0）；owner 显式首轮 `reindex {force:true}` 后 `baselineGeneration=1`、`proofState=proven`（见 [urd-r0.json](evidence/urd-r0.json)） |
| 身份 | `owner`：`uat_owner`；临时 `operator`：`uat_operator`（跑后已撤销）；纯 MCP：模板 `demo_agent`（`demo_readonly`）；`role:viewer` 探针返回 `400 ADMIN_ROLE_INVALID`（站点仅支持 `owner｜operator`，按 2026-12-20 D2 另案） |
| 最终还原状态 | `baselineGeneration=5`、`proofState=proven`、reload `activation=current` + `verification.state=verified` |

> 候选演进说明：首轮候选 `92185e73` 的 UAT 发现 `protected_blocked + inspect_integrity_error` 时 danger 卡片未渲染诊断摘要（仅渲染于 `degraded_unverified`）。已修复为 `inspect_integrity_error` 一律展示脱敏摘要、`proofReason` 与只读自检生成的诊断 `traceId`，并补齐单测；最终候选 `668370b2` 使用全新隔离卷重新执行全量 UAT，本报告全部证据均来自最终候选镜像。

## 1. 总判定

**PASS（REQ-0286 v1.2 + URD-R0/URD-01–URD-10 全量通过；功能合同可推进 S5；≠ 可上线）**

| 用例 | 结论 | 实测摘要 | 证据 |
|---|---|---|---|
| URD-R0 | **PASS** | 隔离 lean 栈 healthy；镜像摘要／完整 SHA `668370b2…`／`gitDirty=false`／KTX `0.16.0`；owner 引导、operator 创建与登录成功；`viewer` 探针 `400 ADMIN_ROLE_INVALID`；首轮显式 reindex 建基线 `0 → 1`（`updated=0, deleted=0`, D1 回执） | [urd-r0.json](evidence/urd-r0.json) · [urd-r0-ps.txt](evidence/urd-r0-ps.txt) |
| URD-01 | **PASS** | 注入发布记录 `semanticExecutionStatus=unconfirmed` 后重启（6,330 ms）：启动自动只读自检产出 `protected_blocked`、`blockedReasonCodes=["execution_unconfirmed"]`、`recommendedAction="reconfirm_generation_via_reindex"`；基线代次保持 1；重启后新访问日志 3 行、`POST /api/semantic-assets/reindex` = 0；纯明细返回 `field_exposure_unavailable`；自检＋被拒查询期间 MySQL `general_log` 中 lucy 应用用户 SQL = 0 | [urd-01.json](evidence/urd-01.json) |
| URD-02 | **PASS** | owner 显式零变更重索引 1,171 ms：`previousGeneration=1 → newGeneration=2`、`updatedCount=0`、`deletedCount=0`、`reconfirmationMode=generation_reconfirmed_no_content_change`、`summaryMessage=已重新确认代次；无内容变更`；发布历史持久记录同组字段；发布权威转 `proven`；重放纯明细 225 ms 成交，4 行与独立 SQL 真值完全一致；`/publish/history` 展示 5 条 D1 历史行（浏览器 139 ms / API 17 ms） | [urd-02.json](evidence/urd-02.json) · [urd-02-ui.json](evidence/urd-02-ui.json) |
| URD-03 | **PASS** | ① 全连接已加载（1/1）+ 陈旧 `reloadFinishedAt=2026-12-14T08:28:12Z`：零变更重索引（1,319 ms）后 `verificationCheckedAt` 刷新、`reloadFinishedAt` 保持 T0 未伪造、`status=ready`；② 注入待加载连接（配置 2 / 已加载 0 / 未知 2）：零变更重索引（1,693 ms）后保持 `status=reload_required`，`verificationCheckedAt` 刷新、`reloadFinishedAt` 仍为 T0，`staleReason` 明示「已加载 0 / 配置 2，未知 2」与明细影响边界 | [urd-03-a.json](evidence/urd-03-a.json) · [urd-03-b.json](evidence/urd-03-b.json) |
| URD-04 | **PASS** | 构造 `recovery_open`（`rel_` 发布记录 `recoveryRequired=true`）：`publish-authority` 与 `/api/health.data.detailReadiness` 均为 `protected_blocked`、`recommendedAction=close_recovery_first`、`blockedReasonCodes=["recovery_pending"]`、`recoveryOpen=true`，三端口径 `equal=true`；WebUI 禁止一键同步 CTA，仅展示「前往关闭恢复流程」 | [urd-04.json](evidence/urd-04.json) · [urd10-recovery-history.png](evidence/urd10-recovery-history.png) |
| URD-05 | **PASS** | 新增字段/`publish-authority`/自检报告扫描零本地路径、零基线文件名、零凭据、零未授权表名（完整 `/api/health` 既有 `contentLayout` 9 处 `/data/lucy` 记 F-03 另案）；`baseline.json chmod 000` 后 `state=unavailable / reason=state_io_error`，自检 `protected_blocked`、`inspect_integrity_error`、`proofReason=state_io_error`、`blockedReasonCodes=["definition_or_generation_unavailable"]`、诊断 `traceId=readiness-…`；WebUI danger 态展示脱敏摘要 + `proofReason=state_io_error` + `trace_id=readiness-…`，无同步/重载按钮（浏览器 110 ms / API 13 ms） | [urd-05.json](evidence/urd-05.json) · [urd-05-browser.json](evidence/urd-05-browser.json) · [urd05-baseline-unreadable-overview.png](evidence/urd05-baseline-unreadable-overview.png) |
| URD-06 | **PASS** | 真实 Chrome 前台 1440×900：owner/operator 在 ready 与冷态访问 `/overview`、`/publish/history`，页面加载/刷新零控制面自动 POST（仅 `POST /api/admin/ui-usage/page-view`，不计控制面写）；未登录 `POST /api/semantic-assets/reindex` 返回 401 且 baseline 字节未变；operator 直接 `POST /api/admin/mcp-runtime/reload` 返回 403 且 reload state 字节未变 | [urd-06.json](evidence/urd-06.json) · [urd-06-api.json](evidence/urd-06-api.json) · [urd06-owner-history-ready.png](evidence/urd06-owner-history-ready.png) · [urd06-operator-history-ready.png](evidence/urd06-operator-history-ready.png) |
| URD-07 | **PASS** | 回归单测 13 文件 183/183 PASS（REQ-0212/0225/0235/0286 相关 10 后端套件 + v1.2 卡片/Onboarding/PublishHistory 前端套件，Node v24.13.1，exit 0）；`tsc --noEmit`、`vite build`、`lint:design-system`、`lint:spec-suite` 全绿；清理证明：`uat_operator` 已删除、配置还原、`docker compose … down`（未加 `-v`）、无遗留容器、named volume 与候选镜像保留、临时凭据文件已删除 | [urd-07-unit-tests.txt](evidence/urd-07-unit-tests.txt) · [gates-typecheck-build-design.txt](evidence/gates-typecheck-build-design.txt) · [cleanup.json](evidence/cleanup.json) |
| URD-08 | **PASS** | 冷态（`proofState=proven` + `unknownConnections=1`）与配置待重载（`unknownConnections=0` + `status=reload_required`）均呈 `info` 样式，标题/说明分别为「执行层连接待核验（明细可用）」「执行层待重载校验（明细可用）」，无「读取异常/降级保护」措辞；owner 见「执行层重载校验」按钮，取消零 POST；确认后 `POST /api/admin/mcp-runtime/reload` 1,365 ms → `reloadStatus=succeeded`，自动只读重检 7 ms → `ready`（已加载 1 / 配置 1，如实计数）；`failed`/`unsupported`/`400 AUTH_NOT_CONFIGURED`/`403` 均就地报错（32–48 ms）且不误报成功；operator 不渲染按钮、显示联系所有者只读提示、零 403 | [urd-08.json](evidence/urd-08.json) · [urd08-cold-owner-history.png](evidence/urd08-cold-owner-history.png) · [urd08-cold-operator-history.png](evidence/urd08-cold-operator-history.png) · [urd08-config-pending-owner-history.png](evidence/urd08-config-pending-owner-history.png) · [urd08-reload-succeeded-ready.png](evidence/urd08-reload-succeeded-ready.png) |
| URD-09 | **PASS** | 预置 reload state 历史时间戳 T0（`2026-12-14T08:28:12Z`）并重启缓存后，真实重载 1,349 ms 落盘 T1=`2026-12-22T16:11:48.000Z`，自检两时间戳均更新为 T1（`reloadFinishedAt` 不再滞留 T0）；零变更重索引后 `verificationCheckedAt` 刷新至 T2=`16:11:50.324Z`、`reloadFinishedAt` 保持 T1 未伪造；强制实时探针 `reload_required` 时合并结果为 `reload_required`/`degraded_unverified`，不粘滞 `ready` | [urd-09.json](evidence/urd-09.json) |
| URD-10 | **PASS** | `/overview`：`ready` 态不渲染卡片与冷态提示；冷态不渲染大卡、不增加「待处理事项」计数（ready/cold 均 `2 项`），仅在 `ServiceHealthSummaryView` 底部展示单行 `info` 链接（`overview-detail-readiness-cold-hint` → `/publish/history`）；阻断态（`recovery_open`）卡片位于「系统状态」下方、「待处理事项」上方，默认折叠诊断详情（metrics=0），点击「查看诊断详情」后展开基线与三类时间戳；`inspect_integrity_error` danger 卡片同样下沉展示 | [urd-10.json](evidence/urd-10.json) · [urd-10-cold-overview-recapture.json](evidence/urd-10-cold-overview-recapture.json) · [urd10-ready-overview.png](evidence/urd10-ready-overview.png) · [urd10-cold-overview.png](evidence/urd10-cold-overview.png) · [urd10-recovery-overview-collapsed.png](evidence/urd10-recovery-overview-collapsed.png) · [urd10-recovery-overview-expanded.png](evidence/urd10-recovery-overview-expanded.png) |

## 2. 单测与静态门禁

| 门禁 | 结果 | 证据 |
|---|---|---|
| `npx vitest run`（REQ-0212/0225/0235/0286 回归臂 + v1.2 前端） | **PASS**：13 files / 183 tests / exit 0（17.96 s） | [urd-07-unit-tests.txt](evidence/urd-07-unit-tests.txt) |
| `npm --prefix webui run typecheck`（`tsc --noEmit`） | **PASS** | [gates-typecheck-build-design.txt](evidence/gates-typecheck-build-design.txt) |
| `npm --prefix webui run build`（`vite build` + precompress） | **PASS** | [gates-typecheck-build-design.txt](evidence/gates-typecheck-build-design.txt) |
| `npm --prefix webui run lint:design-system` | **PASS**（DS-R1–R5=0） | [gates-typecheck-build-design.txt](evidence/gates-typecheck-build-design.txt) |
| `npm run lint:spec-suite`（`lint:spec-docs` + `lint:inventory-stage` + `lint:e2e-ledger`） | **PASS**（S5 收口后复跑） | [gates-spec-suite.txt](evidence/gates-spec-suite.txt) |

## 3. WebUI 浏览器与分列计时（真实前台 Chrome 1440×900）

> 浏览器耗时＝从导航开始（或点击提交）到目标状态可见；API 耗时＝同窗页面内 `publish-authority` / `reload` 等请求的浏览器侧往返耗时（与浏览器渲染并列记录，不混算）。

| 用例 / 状态 | 浏览器耗时 | API 耗时 | 说明 |
|---|---|---|---|
| URD-06 owner `/overview` ready | 146 ms | — | 不渲染卡片；零控制面自动 POST |
| URD-06 owner `/publish/history` ready | 139 ms | 17 ms（`publish-authority`） | D1 历史行与 ready 摘要可见 |
| URD-06 operator `/overview` ready | 497 ms | 28 ms | 不渲染卡片；零控制面自动 POST |
| URD-06 operator `/publish/history` ready | 186 ms | 22 ms | 卡片 ready；零控制面自动 POST |
| URD-06 operator `/overview` cold | 200 ms | 28 ms | 仅底部冷态提示；零控制面自动 POST |
| URD-10 owner `/overview` ready | 146 ms | — | 无卡片、无冷态提示 |
| URD-10 owner `/overview` cold（干净会话重拍） | 143 ms | 43 ms | 单行 `info` 提示；`2 项` 不变；无 4xx |
| URD-08 owner `/publish/history` cold unknown | 205 ms | 27 ms | `info` 态；owner 重载按钮可见 |
| URD-08 operator `/publish/history` cold unknown | 180 ms | 24 ms | `info` 态；无重载按钮；零 403 |
| URD-08 owner `/publish/history` config pending | 162 ms | 7 ms | `info` 态；取消零 POST |
| URD-08 owner 确认重载 → ready | 1,814 ms（交互总计） | POST 1,365 ms + 重检 GET 7 ms | `reloadStatus=succeeded` 后自动只读自检转 `ready` |
| URD-08 operator `/publish/history` config pending | 205 ms | 21 ms | 无重载按钮；显示仅 owner 可执行提示 |
| URD-08 重载失败分支 UI | 32–48 ms 显示错误 | —（Playwright 路由受控响应） | `failed`/`unsupported`/`400`/`403` 均不误报成功 |
| URD-10 owner `/overview` `recovery_open` 阻断 | 133 ms | 17 ms | 卡片位于「系统状态」下方、「待处理事项」上方；默认折叠 |
| URD-10 owner `/publish/history` `recovery_open` | 158 ms | 26 ms | 无重索引 CTA；有恢复流程链接 |
| URD-05 owner `/overview` baseline 不可读 | 110 ms | 13 ms | danger 态；展示 `proofReason` + `trace_id`；无盲目同步按钮 |

**零自动控制面 POST 断言**：所有页面加载/刷新（owner/operator × `/overview`、`/publish/history` × ready/cold/blocked）控制面自动 POST 均为 0；网络仅见 `POST /api/admin/ui-usage/page-view`（访问统计，规范明确不计控制面写动作）。显式点击「执行层重载校验」确认后才产生 1 次 `POST /api/admin/mcp-runtime/reload`（见 [urd-06.json](evidence/urd-06.json)、[urd-08.json](evidence/urd-08.json)、[urd-10.json](evidence/urd-10.json)、[urd-10-cold-overview-recapture.json](evidence/urd-10-cold-overview-recapture.json)）。

### 关键截图

- 冷态/配置待重载 `info` 态：`urd08-cold-owner-history.png` · `urd08-cold-operator-history.png` · `urd08-config-pending-owner-history.png` · `urd08-config-pending-operator-history.png`
- owner 内联重载确认与成功：`urd08-reload-confirm-modal.png` · `urd08-reload-succeeded-ready.png`
- 失败分支：`urd08-reload_failed.png` · `urd08-reload_unsupported.png` · `urd08-reload_400_auth_not_configured.png` · `urd08-reload_403.png`
- 首页层级下沉：`urd10-ready-overview.png` · `urd10-cold-overview.png` · `urd10-ready-overview-after-reload.png` · `urd10-recovery-overview-collapsed.png` · `urd10-recovery-overview-expanded.png`
- 阻断与 danger：`urd10-recovery-history.png` · `urd05-baseline-unreadable-overview.png`
- URD-06：`urd06-owner-history-ready.png` · `urd06-operator-history-ready.png` · `urd06-operator-overview-ready.png` · `urd06-operator-overview-cold.png`

## 4. 夹具与受控注入说明

- `recovery_open`：隔离卷内将当前 `idx_…` 基线记录等价映射为 `rel_…` 家庭记录并设置 `recoveryRequired=true`（同步 baseline/serving-generation/attempt 引用），验证后恢复 canonical 备份。
- 冷态/配置待重载：冷态移除 `.ktx-ui/ktx-reload.state.json` 并 `docker compose restart lucy` 清空内存观测；配置待重载在真实 reload 后写入 `activation=reload_required`（保持同 digest），验证后恢复。
- 失败分支（`failed` / `unsupported` / `400 AUTH_NOT_CONFIGURED` / `403`）的 **UI 错误展示**由 Playwright 对 `POST /api/admin/mcp-runtime/reload` 做受控响应注入验证（真实前端与真实 Chrome）；真实后端侧已分别验证 owner 成功闭环、operator 直接 POST 返回 403 零写入。

## 5. 保留 Finding 与边界

- **F-03（既有，非本次新增字段）**：完整 `/api/health` 的 `contentLayout.*` 仍含 `/data/lucy` 路径字段（9 处）；本次 `detailReadinessReport` / `publish-authority` 新增字段扫描零路径/凭据，F-03 仍按另案评估。
- **F-04（夹具观察，另案）**：标准 demo 模板 `superstore_orders` 派生列声明问题；本轮纯明细 SQL 对照使用 `superstore_people`。
- **普通查看者只读站点角色**：产品站点角色仍仅 `owner｜operator`（`viewer` 创建 `400 ADMIN_ROLE_INVALID`）；按 2026-12-20 D2 另案，不在本条范围。
- **诊断 `trace_id` 来源**：fail-closed / `inspect_integrity_error` 自检报告生成脱敏诊断 `traceId`（`readiness-<uuid>`），仅用于关联本次只读自检诊断；不伪造 `reloadFinishedAt` 或连接观测。
- 真实重载校验通过后允许 `status=ready` 且保留未查询连接计数（Spec 191 §5.4）；本轮单测与 live 均未向 `executionRuntimeObservations` 写入伪造观测。

## 6. 清理证明

- 临时凭据：`DELETE /api/admin/admins/uat_operator` → 200，管理员仅余隔离卷 `uat_owner`；`inbox/uat-req0286-v1p2/creds` 与 `secrets` 临时文件已删除（未入库）。
- 配置还原：`baselineGeneration=5`、reload `activation=current` / `verification.state=verified`、`ktx.yaml` 恢复 canonical（SHA-256 `f7137b91…`）。
- 隔离栈：`docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/uat-req0286-v1p2/compose-override.yml -p lucy-uat-req0286-v1p2 down`（**未加 `-v`**）；`docker ps -a` 项目容器 0；named volume `lucy-uat-req0286-v1p2_lucy-demo-data` 保留；候选镜像 `project-lucy:uat-req0286-v1p2-668370b2` 保留。
- 完整清理证据见 [cleanup.json](evidence/cleanup.json)。
