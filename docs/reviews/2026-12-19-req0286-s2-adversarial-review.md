# REQ-0286 Spec 套件 S2 对抗性评审与 S3 确权记录

| 元数据 | 内容 |
|---|---|
| 评审日期 | 2026-12-19 |
| 评审目标 | 针对 `REQ-0286`（`v0.1-draft`）执行 S2 终稿前对抗性评审，检验是否达到 S2 终稿确权与 S3 开发授权标准 |
| 评审对象 | [Spec](../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan](../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [UAT Suite](../qa/uat/suites/upgrade-restart-detail-readiness/suite.md) · [Cases](../qa/uat/suites/upgrade-restart-detail-readiness/cases.md) · [Fixtures](../qa/uat/suites/upgrade-restart-detail-readiness/fixtures.md) · [需求正文](../backlog/entries/REQ-0286-upgrade-restart-detail-readiness-self-check.md) |
| 评审结论 | **PASS（经委托人 2026-12-19 批准 S2 终稿确权并授予 S3 运行代码开发授权，升级至 `v1.0`）** |
| 评审方法 | 只读核对运行代码（`webui/server/detail-readiness-self-check.ts`、`webui/server/index.ts`、`webui/server/publish-authority.ts`、`webui/server/publish-authority-source.ts`、`webui/server/semantic-asset-releases.ts`、`webui/src/pages/Onboarding.tsx`、`webui/src/pages/publish/PublishHistory.tsx`）、架构裁决台账与三本台账 |

## 1. 对抗性核验要点与实现落地防线

对照运行代码核查 `v0.1-draft` 合同，确认 Spec 已完整覆盖现场复测 QA–043–B6EE54B1、委托人 D1/D2/D3 裁定与交互合同 `E1`–`E18`。实现阶段须严守以下 5 项代码级防线：

| 编号 | 核验项 | 代码证据与落地要求 | 风险等级 |
|---|---|---|---|
| R-1 | 启动期只读自检与单源复用 | `webui/server/index.ts` 启动流程（`startColdControlPlane` / `startServer`）挂载异步非阻塞只读自检，严禁阻塞存活探针、严禁自动触发 `reindex` 或改写磁盘基线；异常走 `buildFailClosedDetailReadinessReport` 返回 `degraded_unverified` | P0 |
| R-2 | 三端状态同源一致 | `/api/health`、`GET /api/semantic-assets/publish-authority`、`GET /api/semantic-assets/detail-readiness` 与 WebUI `/overview`、`/publish/history` 消费同一 `buildDetailReadinessReport()` 输出，且 `blockedReasonCodes` 严格复用 `REQ-0212` 四子码白名单 | P0 |
| R-3 | D1 零变更重索引显式代次确认 | `POST /api/semantic-assets/reindex` 在 `updated === 0 && deleted === 0` 时保留推进代次，调用 `buildZeroChangeReconfirmationMeta`，在 HTTP 响应、发布历史记录与 `/publish/history` 页面显式展示 `reconfirmationMode: "generation_reconfirmed_no_content_change"` 与「已重新确认代次；无内容变更」 | P0 |
| R-4 | 时间戳刷新诚实性（禁伪造 `reloadFinishedAt`） | reindex 完成后调用 `refreshExecutionHealthTimestamps`，刷新 `verificationCheckedAt` 与 `selfCheckCheckedAt`；无真实执行层 reload 时不得伪造 `reloadFinishedAt` | P0 |
| R-5 | WebUI 交互合同 `E1`–`E18` 与权限隔离 | `/overview` 与 `/publish/history` 完整覆盖 `E1`–`E18`；`recovery_open` 态隐藏一键同步按钮；非 `owner`/`operator` 仅只读提示；页面加载零自动 POST | P1 |

## 2. 边界与安全核查

- **fail-closed 不放宽**：不改 `REQ-0183` 拦截边界，不改 ACL/字段暴露/行策略，不引入读时自愈或启动期自动 reindex。
- **脱敏最小披露**：自检与健康响应不包含本地磁盘路径、内部密钥或未授权表名。
- **验证边界**：本轮 CR 在宿主机完成后端/前端单测、`tsc --noEmit`、`vite build` 与全量文档/规范门禁；Docker 镜像运行态 UAT（`UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS`）保持 `NOT RUN`，留待独立 UAT 窗口执行。

## 3. 终稿确权与开发授权（S2 → S3）

- 2026-12-19 经委托人明确批准：完成 `REQ-0286` S2 终稿确权（Spec/Plan 升级为 `v1.0`）并授予 S3 运行代码开发授权（含后端与 WebUI），目标完成 CR（不重建 Docker）。
