# REQ-0289 正式对账完整性可解释与关单证据包 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-20 |
| 稳定 ID | REQ-0289（现场 P0–01 / LUCY-021） |
| 目标版本 | 待排期（不改变既有 `v0.44.0` 范围） |
| 本次优化计划版本 | 待排期 |
| 优先级 | P1（现场 P0–01 关闭证据按 P0 执行；不入既有核心分母） |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 状态 | S1｜v0.1-draft 草案，配对 Spec [v0.1-draft](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md)；待独立评审（S2）与开发授权（S3）；未改运行代码；≠ 可上线 |
| 授权边界 | 当前仅授权文档起草与只读取证；未获终稿确权与开发授权；不改运行代码、不改审计事实源、不改 ACL/预算/客户 profile、不新增导航页面；≠ 可上线 |
| 验收 | Spec SC-01–SC-05（完整性可解释、关单证据包、fail-closed 与权限不退化、P0–01 关单覆盖、既有回归与可观测）；S3 后按本 Plan Task 1–4 执行 |
| 主 Spec | [lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md) |
| 关联 Plan | [Wave 2 P0 收口计划](lucy-20261220-wave2-p0-closure-plan.md) · [Wave 3 P0 取证核对](../reviews/2026-12-20-wave3-p0-triage.md)；复用 [v0.25 对账展示 Spec](../specs/lucy-20261024-v0p25-audit-reconciliation-view-spec.md)／[v2p5 审计增量 Spec](../specs/lucy-20261020-v2p5-audit-increment-spec.md) |

## 目标

在保持 as-of S 证明与 fail-closed 语义不变的前提下，以最小增量补齐管理端只读对账的可解释性与关单证据能力：统一 `completenessExplanation` 说明 `complete=false`／409 的覆盖范围、缺失原因与下一步（明确区分分页未翻完与证明失败），并在冻结上下文下按业务方／助手／表／资产输出可复核的汇总与明细证据包，供现场 P0–01 关闭核对使用。

## 开工前置

1. **S2 终稿确权**：独立评审 Spec v0.1-draft，确认 `completenessExplanation` 字段与原因码枚举、证据包入口形式（扩展 export 参数或独立只读端点）及四维身份映射。
2. **S3 开发授权**：由委托人另发明示授权；未获授权前禁止改运行代码，仅可文档起草、只读取证与隔离夹具设计。
3. **边界核对**：复核 `webui/server/admin/audit-reconciliation-routes.ts`、`reconciliation*.ts`、`reconciliation-csv.ts` 现有合同与测试，确认不新增第二套事实源／查询口径，不改变既有三项端点字段语义。
4. **现场证据对齐**：只读引用 12-16 V1.2 与 12-18 QA–043–B6EE54B1 证据；确认 P0–01 现场逐项对账由 QA 执行，所需四维口径与现场数据字段可对账；不在仓库保存凭据。

## 实施任务（S3 后执行）

1. **Task 1 — 完整性解释**：实现 `completenessExplanation` 构造器与固定原因码枚举；接入 `usage`／`inquiries/:turnId`／`export` 成功响应与正式 409 `error.detail`；区分 `partial_page` 与 `diagnostic_incomplete`／`fail_closed`；保留既有字段兼容；补单测与真实 HTTP 集成测试（SC-01、SC-03）。
2. **Task 2 — 关单证据包**：复用现有 CSV/Manifest 生成器与冻结上下文，增加业务方／助手／表／资产四维汇总与明细、unknown 桶、空值原因、完整性 manifest 与游标分页；正式/诊断严格分列，沿用权限＋meta-audit 与脱敏/防注入（SC-02、SC-03）。
3. **Task 3 — 回归与可观测**：跑既有五类 CSV、三端点与 v0.25 回归测试；将 `status`/原因码脱敏接入既有审计/可观测面（不新建采集口径）；验证无第二套事实源、无页面/导航改动（SC-05）。
4. **Task 4 — 隔离 Docker 验证与收口**：按 Spec SC-04 在隔离 lean Docker 用现场同构夹具（含 168h 分页 `returned=50/totalMatched=104978/complete=false` 语义）验证解释与证据包闭合；生成脱敏证据报告并同步三台账。

## 验收

- Spec SC-01–SC-05 全部满足：`pagination_more` 与证明失败明确分列；正式 409 仍 fail-closed；诊断模式显式不完整；四维证据包计数闭合、完整表身份保留、unknown 不补造；权限与 meta-audit 不退化；既有回归测试全绿。
- UAT 只认测试台 INDEX＋runs 落盘证据；现场不可达部分记 BLOCKED，不以单测或隔离夹具冒充现场 PASS。

## 完成定义

- Spec 终稿经 S2 确权；若涉及运行代码，获 S3 授权后按 Task 1–4 实现并通过验收。
- 新增/更新测试文件、隔离 Docker 跑次报告与脱敏证据落 `docs/qa/uat/` 对应套件/runs；更新 Spec／Plan／backlog／e2e-ledger 状态。
- 既有 `usage`／`inquiries/:turnId`／`export` 旧字段与五类 CSV 无回归，V01–V12 历史边界不被改写。

## 风险

- **状态语义混淆**：`calls.complete=false` 是分页字段，不得写成证明失败；新解释必须把 page 与 proof 状态分列。
- **口径漂移**：证据包若另起查询可能与 `/usage`／`/export` 的 S、规则版本或过滤不一致；必须复用同一冻结上下文与派生函数。
- **隐私越权**：四维分组与 CSV 可能放大敏感身份；沿用既有审计权限、meta-audit、脱敏、null 保留与公式注入防护，缺身份入 `unknown`。
- **权限/性能**：大窗口证据包可能超时或超内存；设计有界分页并沿用现有预算，不以放宽 as-of S 或截断冒充完整。

## 浏览器验证

不适用：本条仅管理端只读对账 API 与 CSV／Manifest 证据包合同，不改变用户可见 WebUI 表面；无新增页面、按钮或导航 IA。若后续在页面展示完整性解释或证据包下载入口，另立 UI 增量并补齐真实前台浏览器验证与计时。
