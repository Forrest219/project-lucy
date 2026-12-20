# REQ-0289 正式对账完整性可解释与关单证据包 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0289 正式对账完整性可解释与关单证据包 Spec |
| 文档类型 / 版本 | Spec / v0.1-draft |
| 日期 / 目标版本 | 2026-12-20 / 待排期（不改变既有 `v0.44.0` 范围） |
| 功能编号 / 优先级 | **REQ-0289** / 现场 P0-01 / 关联 `LUCY-021` / **P1**（现场 P0-01 关闭证据按 P0 执行优先级；不入既有核心分母） |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft 首稿：基于 2026-12-16 V1.2 P0–01、2026-12-18 QA–043–B6EE54B1 现场复测与 2026-12-20 仓库现状核对；待独立评审、终稿确权（S2）与开发授权（S3）；未获开发授权，不改运行代码；≠ 可上线。 |
| 撰写日期 | 2026-12-20 |
| 撰写人 | Claude Code（草案） |
| 委托人 | xingchen |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 基于材料 | [REQ-0289 需求正文](../backlog/entries/REQ-0289-reconciliation-completeness-explainability.md)；[Lucy v0.25 审计只读对账展示 Spec](lucy-20261024-v0p25-audit-reconciliation-view-spec.md)；[v2p5 审计增量 Spec](lucy-20261020-v2p5-audit-increment-spec.md)；[REQ-0219 I/O 完整留痕](lucy-20261209-lucy-io-full-record-spec.md)；[REQ-0220 访问日志问询追踪](lucy-20261209-audit-inquiry-trace-upgrade-spec.md)；现场证据 `WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261218-升级后明细与问答复测/证据/对账.json`、`检查报告.md` P0–01；`10-升级发布检查/20261216-zhaomin-628a39b3/Lucy_0.43.0_专项测试报告_V1.2.md`；仓库修复 `fa2d060c`；[Wave 3 P0 取证核对](../reviews/2026-12-20-wave3-p0-triage.md) |
| 适用范围 | 现有只读对账 API（`usage`／`inquiries/:turnId`／`export`）的完整性解释、关单对账证据包（按业务方／助手／表／资产的汇总与明细导出）及 as-of S fail-closed 契约保持 |
| 输出位置 | `docs/specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md` |
| 台账号 | 无（现场 `LUCY-021` / QA–043–B6EE54B1 P0–01） |

## 交互合同豁免

- 原因：本条仅扩展管理端只读对账 API 的完整性解释字段与关单证据包 CSV／Manifest，不改变用户可见 WebUI 表面，不新增页面、按钮或导航入口。
- 不改变：沿用既有 `/admin/audit-reconciliation` 页面与 `/admin/usage` 卡片；若后续需在页面展示完整性解释或关单证据包下载入口，另立 UI 增量并履行导航 IA、设计系统与真实前台浏览器验证流程。

## 闭口层级

- 层级：功能合同
- 本条承诺：在不放宽 as-of S 证明、不把不完整结果冒充完整、不把正式对账与诊断视图混写的前提下，补齐现场 P0–01 所需的两项能力：① 对现有只读对账响应（含 `complete=false`、诊断不完整与 409 拒绝）输出机器可判定、非敏感的**完整性解释**，明确当前结果覆盖什么、缺少什么、为何不完整及如何补齐（特别区分分页未翻完与 as-of S 证明不完整）；② 提供冻结账本上界 S 下的**关单对账证据包**，按业务方、助手、表、资产四个维度输出可复核的汇总与明细（沿用既有 CSV／Manifest／游标分页与审计权限合同）。
- 本条出口：SC-01–SC-05（设计期；实现与 UAT 在 S3 后按配对 Plan 执行）。
- 不在本条出口：放宽或改写 as-of S 证明、`complete` 声明与 `projection_lag` fail-closed；新增财务/业务口径仲裁；改写审计事实源或补造缺失数据；替代 QA 对 P0–01 的现场逐项对账执行；生产客户环境操作；导航 IA 与 WebUI 新页面。
- 上线关系：本条收口不表示可上线。

## 1. 现场事实与仓库现状

### 1.1 现场（2026-12-16 / 2026-12-18）

- 2026-12-16 现场：`GET /api/admin/audit/reconciliation/usage?hours=24/168` 两次 HTTP 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`；`mode=diagnostic` 200 但 `asOfProof.ok=false`（账本上界 82842，归属修订与聚合各缺 1 项）；台账 `LUCY-021` 状态「待验证」。
- 2026-12-18 复测：`asOfProof.ok=true`、`missingTotal=0`，原 409 未复现（仓库 `fa2d060c` 已修复源码缺陷）；168h 调用清单返回 `returned=50`、`totalMatched=104978`、`callsComplete=false`、`seqUpperBound=4978395`；**未按业务方、助手、表、资产逐项核对，P0–01 关闭标准未齐**。
- 仓库现状（2026-12-20 核对）：已有 `GET /api/admin/audit/reconciliation/usage`、`/inquiries/:turnId`、`/export`（admin audit 权限 + meta-audit 只读）；响应已包含 `reconciliationContext`、`projectionCoverage`、`asOfProof`、`diagnosticIncomplete`、`calls.complete/nextCursor/totalMatched/returned`、`tables.complete/incomplete/unknownBucket`、`tokenReconciliation`；export 已有五类 CSV（问询摘要、完整表清单、调用/尝试、Token 对账、差异集合）与 manifest。
- 关键缺口：现有 `complete`／`asOfProof`／`projectionCoverage` 字段分散在不同对象，调用方（如 P0–01 现场记录）容易把分页未翻完的 `calls.complete=false` 误读为证明不完整；409 错误体只给笼统文案，不给出可操作原因分类；现有五类 CSV 未按业务方／助手／表／资产提供关单所需的分组汇总与明细视图。

## 2. 关键设计（v0.1-draft，待评审）

| 编号 | 设计 | 约束／边界 |
|---|---|---|
| **D1 统一完整性解释 `completenessExplanation`** | 在 `usage`、`inquiries/:turnId`、`export` 成功响应及正式 409 错误 `error.detail` 增加 `completenessExplanation`（`schemaVersion: "audit-reconciliation-completeness/v1"`）。字段：`status`（`complete`／`partial_page`／`diagnostic_incomplete`／`fail_closed`）；`covers`（`watermarkSeq`／`snapshotId`／`metricUnit`／`timeRange`／规范化 `filter`／`returned`／`totalMatched`／`course`）；`missing[]`（固定原因码：`pagination_more`、`projection_lag`、`ledger_seq_unavailable`、`as_of_proof_missing_base_facts`、`as_of_proof_missing_revisions`、`as_of_proof_missing_relations`、`as_of_proof_missing_aggregates`、`row_or_query_limit`；含 `count?`／`dimension?`／`message`／`nextAction`）；`next`（`action`：`fetch_next_page`／`wait_projection`／`use_diagnostic`／`narrow_filter`／`contact_governance`／`none`，及 `cursor?`）。**分页未翻完（`partial_page`，`missing=pagination_more`）与证明失败（`fail_closed`／`diagnostic_incomplete`）必须分列表达** | 保留既有 `asOfProof`／`diagnosticIncomplete`／`calls.complete` 等字段兼容；正式模式 `mode=complete` 证明失败仍 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`，不静默降级；诊断模式 200 返回 `status=diagnostic_incomplete` 并披露实际证据界与缺失集合；不泄露本地路径、凭据、原始数据行或未授权对象名 |
| **D2 关单对账证据包** | 复用 `GET /api/admin/audit/reconciliation/export` 的上下文、权限、meta-audit、as-of S 证明与 CSV/Manifest 生成器，扩展/新增 `pack=closure_v1`（或等效显式参数，S2 评审确定路径），在**同一冻结上下文**下输出四维汇总与明细：① 业务方（`business_party`，取自可核验用户/业务方身份，缺失入 `unknown` 并给空值原因）；② 助手（`assistant`，Agent/角色/客户端身份）；③ 表（`table`，`connectionId/schema/table` 完整三元组，未知身份单列、不按名称合并）；④ 资产（`asset`，审计中可核验的资产/工具目标身份，缺失入 `unknown` + `null_reason`）。每维提供汇总（主状态八桶、调用/尝试数、未知/差异计数、证据引用）与逐行明细；附 `manifest`（文件列表、sha256、rowCount、relationKeys、排除项、`completenessExplanation`），统一 `watermarkSeq`／`snapshotId`／规则版本 | 不走第二套查询口径或第二个事实源；不混写正式与诊断（诊断包必带 `diagnostic_incomplete` 标记，不得冒充正式关单证据）；沿用 CSV 防公式注入、脱敏、null 与空值原因规则；数据量大时沿用游标分页并显式披露；四维不可核验时输出 `unknown` 桶，不补造身份 |
| **D3 fail-closed 与权限不退化** | `mode=complete` 在投影未追平、账本序号不可用或 `asOfProof.ok=false` 时继续 409；`diagnostic` 仍显式不完整；新响应字段只读、不写账本/投影/审计事实；权限保持既有 admin audit 权限与 meta-audit（meta-audit 失败拒绝读取）；`completenessExplanation` 在所有模式下与既有 response 同源 | 不新增绕过 as-of S 的读取路径；不改 L25-09 账本、不改审计保留期与客户 profile；不改变现有 `usage`／`inquiries`／`export` 已有字段语义；不更改既有 V01–V12 历史边界 |
| **D4 可观测衔接** | `completenessExplanation.status` 与原因码可被既有审计/可观测面引用（只记录脱敏枚举与计数，例如本次对账请求的 `status`／`reasonCodes`／`watermarkSeq`）；不新建第二套采集口径 | 与 REQ-0209／REQ-0228 既有只读探针/日志邻域衔接，不新增敏感审计面 |

## 核心流程（伪代码）

```text
function buildCompletenessExplanation(input):
  # input: mode, context(S,snapshot,filter,timeRange), projectionCoverage,
  #        asOfProof, page {returned,totalMatched,nextCursor}, scan/limit facts
  if mode == complete and input.projectionNotCovered:
    return failClosed(status="fail_closed",
      missing=[projection_lag], next=wait_projection)
  if mode == complete and input.ledgerSeqUnavailable:
    return failClosed(status="fail_closed",
      missing=[ledger_seq_unavailable], next=contact_governance)
  if mode == complete and not input.asOfProof.ok and mode == complete:
    missing = mapMissingDimensions(input.asOfProof)  # base_facts/revisions/relations/aggregates
    return failClosed(status="fail_closed", missing, next=use_diagnostic_or_contact)
  if mode == diagnostic and not input.asOfProof.ok:
    return okDiagnostic(status="diagnostic_incomplete",
      missing=mapMissingDimensions(asOfProof), next=use_diagnostic)
  if page.nextCursor != null:
    return okPage(status="partial_page",
      covers={returned,totalMatched,S,snapshotId},
      missing=[{code:"pagination_more", count: totalMatched-returned}],
      next={action:"fetch_next_page", cursor: nextCursor})
  return okComplete(status="complete", covers={...}, missing=[], next={action:"none"})

function buildClosureEvidencePack(context, archiveMode):
  explain = buildCompletenessExplanation(...)  # 正式/诊断严格分列
  rows = rowsFromSameFrozenSnapshot(context)   # 与 usage/export 同一服务端派生
  for dim in [business_party, assistant, table, asset]:
    detail[dim] = groupRowsWithUnknownBucket(rows, dim) # 缺身份 => unknown + null_reason
    summary[dim] = aggregatePrimaryStatusBuckets(detail[dim]) # 八桶互斥且闭合
  files = buildCsvBundleWithContext(context, detail, summary, explain)
  return { files: filesWithSha256, manifest: {context, relationKeys,
            exclusions, completenessExplanation: explain} }
```

## 3. 验收标准（SC-01–SC-05）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** 完整性可解释 | 对 `pagination_more`（`calls.complete=false` 且 `nextCursor` 非空）、`projection_lag`、`ledger_seq_unavailable`、`as_of_proof_missing_*`（四维）及 `mode=diagnostic` 不完整逐类构造夹具：响应给出准确 `status`、`covers`、`missing[]` 原因码/计数/范围与 `next.action`；分页不完整与证明失败明确分列，不得把未翻完页面说成账本/证明失败；正式 409 错误 `detail` 含同一 `completenessExplanation` 且不泄露路径/凭据/未授权对象名；既有字段兼容 | 单元＋API 集成测试（隔离 Docker 夹具，真实 HTTP） |
| **SC-02** 关单证据包 | 冻结 S 下生成证据包：业务方／助手／表／资产四维均有汇总与明细；表维保留完整 `connectionId/schema/table` 三元组，未知身份进入 `unknown` 桶；各维主状态八桶互斥且合计闭合；`manifest` 含文件 sha256/rowCount/relationKeys/排除项与 `completenessExplanation`；与同筛选 `usage`/`export` 的 S、规则版本、集合计数一致；支持游标分页翻完并标 `complete`，未翻完标 `partial_page`；CSV 防公式注入、脱敏、null 与空值原因保留 | 单元＋API 集成测试＋隔离 Docker 真实 HTTP/CSV 校验 |
| **SC-03** fail-closed 与权限不退化 | 正式模式投影未追平、账本序号不可用或 `asOfProof.ok=false` 仍 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`；诊断模式仍显式 `diagnostic_incomplete`；证据包不混写正式/诊断；非授权身份 401/403；meta-audit 写失败拒绝读取；读取全程不改写账本/事实行/配置 | HTTP 集成测试＋权限与审计断言 |
| **SC-04** P0–01 关单覆盖 | 使用冻结账本上界 S 的现场同构数据（或可复核隔离夹具）证明可按业务方／助手／表／资产逐项核对并产出可复核证据包；覆盖 12-16 的 409 场景与 12-18 的 168h `returned=50/totalMatched=104978/complete=false` 场景（明确解释为分页未翻完而非证明失败）；现场不可达时记 BLOCKED，不伪造 | 隔离 Docker 夹具＋字段/计数闭合与独立 SQL 对照；现场证据引用脱敏 |
| **SC-05** 既有合同回归与可观测 | 既有五类 CSV、三只读端点与 v0.25 回归测试全绿；新增 `completenessExplanation` 的状态/原因码可在既有审计/可观测面脱敏记录；无第二套事实源、无新增页面/导航、不改变历史 V01–V12 与 as-of S 契约 | 定向 vitest 回归＋隔离 Docker 实测 |

## 4. 风险与门禁

- **把分页未翻完误报为证明失败**：证据状态必须分离 `partial_page` 与 `fail_closed`／`diagnostic_incomplete`；`pagination_more` 必须携带 `nextCursor` 语义。
- **关单包越权或泄露**：四维分组必须沿用既有审计详情权限、脱敏、CSV 防公式注入与 null 保留；不得导出凭据值、原始敏感行或未授权对象名。
- **口径漂移**：证据包与 usage／export 必须共用同一冻结上下文与派生函数；不得在导出或新端点另跑无界查询或混入 `>S` 数据。
- **现场证据边界**：P0–01 现场逐项对账由 QA 执行；本 Spec 只定义产品侧可解释性与证据包能力，不替代关闭 P0–01 的现场验证。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 |
|---|---|---|---|---|
| P1 问数方 | 无直接触点 | 不变 | ＝ | 只读审计管理面，不改问数/ACL/预算 |
| P2 治理方 | `complete=false` 与 409 原因笼统，无法区分分页未翻完与证明失败 | 机器可读原因/覆盖范围/缺失项/下一步，可据此补齐或重试 | ↑ | SC-01、SC-03 |
| P3 运维方 | 需人工猜 `asOfProof`/`projectionCoverage`/`calls.complete` 字段含义 | 一键读取 `completenessExplanation`；证据包含统一上下文与 manifest | ↑ | SC-01、SC-02 |
| P4 管理层 | 无法按业务方／助手／表／资产核对并产出关单证据 | 冻结 S 下四维汇总+明细证据包可复核 | ↑ | SC-02、SC-04 |

## 6. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none（沿用「问询」「工具调用数」「汇总主状态」「空值原因」「业务问询分母」「证据版本链」「对账上下文」；新增机器字段与原因码为内部契约字段，展示时加 `translate="no"`/`notranslate` 防御）。

## 7. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v0.1-draft | 2026-12-20 | 首稿起草（S1）：基于 REQ-0289 正文、12-16/12-18 现场证据与现有 v0.25 对账只读合同，定义完整性解释、四维关单证据包、fail-closed/权限边界与 SC-01–SC-05；待独立评审、终稿确权与开发授权。 |
