# REQ-0289 正式对账完整性可解释与关单证据包 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0289 正式对账完整性可解释与关单证据包 Spec |
| 文档类型 / 版本 | Spec / v0.2 终稿，附 v0.3 修复草案 |
| 日期 / 目标版本 | 2026-12-24 定稿 / —（原排期，实际自 v0.44.0 发布） |
| 功能编号 / 优先级 | **REQ-0289** / 现场 P0-01 / 关联 `LUCY-021` / **P1**（现场 P0-01 关闭证据按 P0 执行优先级；不入既有核心分母） |
| 阶段 | S4.2 |
| 状态 | S4.2｜v0.2 终稿已确权，合同内补缺与复验已获授权。0.44.2 r3 源码与本地候选均未通过。[大窗口修复增补](../reviews/2026-12-24-req0289-0442-repair-review.md) 处于草拟阶段，本批仅构建文档与评估现状 |
| 撰写日期 | 2026-12-20 |
| 撰写人 | Claude Code（草案） |
| 委托人 | xingchen |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-10 |
| 基于材料 | [REQ-0289 需求正文](../backlog/entries/REQ-0289-reconciliation-completeness-explainability.md)；[Lucy v0.25 审计只读对账展示 Spec](lucy-20261024-v0p25-audit-reconciliation-view-spec.md)；[v2p5 审计增量 Spec](lucy-20261020-v2p5-audit-increment-spec.md)；[REQ-0219 I/O 完整留痕](lucy-20261209-lucy-io-full-record-spec.md)；[REQ-0220 访问日志问询追踪](lucy-20261209-audit-inquiry-trace-upgrade-spec.md)；现场证据 `WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261218-升级后明细与问答复测/证据/对账.json`、`检查报告.md` P0–01；`10-升级发布检查/20261216-zhaomin-628a39b3/Lucy_0.43.0_专项测试报告_V1.2.md`；仓库修复 `fa2d060c`；[Wave 3 P0 取证核对](../reviews/2026-12-20-wave3-p0-triage.md) |
| 适用范围 | 现有只读对账 API（`usage`／`inquiries/:turnId`／`export`）的完整性解释、关单对账证据包（按业务方／助手／表／资产的汇总与明细导出）及 as-of S fail-closed 契约保持 |
| 输出位置 | `docs/specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md` |
| 2026-12-24 复核 | [终稿确权与授权记录](../reviews/2026-12-24-req0289-contract-review.md) · [历史时间线](../reviews/2026-12-24-req0289-authorization-history.md) · [验收用例](../qa/uat/suites/reconciliation-closure-pack/cases.md) |
| 台账号 | REQ-0289（现场 `LUCY-021` / QA–043–B6EE54B1 P0–01） |

## 交互合同豁免

- 原因：本条仅扩展管理端只读对账 API 的完整性解释字段与关单证据包 CSV／Manifest，不改变用户可见 WebUI 表面，不新增页面、按钮或导航入口。
- 不改变：沿用既有 `/admin/audit-reconciliation` 页面与 `/admin/usage` 卡片；若后续需在页面展示完整性解释或关单证据包下载入口，另立 UI 增量并履行导航 IA、设计系统与真实前台浏览器验证流程。

## 闭口层级

- 层级：功能合同
- 本条承诺：在不放宽 as-of S 证明、不把不完整结果冒充完整、不把正式对账与诊断视图混写的前提下，补齐现场 P0–01 所需的两项能力：① 对现有只读对账响应（含 `complete=false`、诊断不完整与 409 拒绝）输出机器可判定、非敏感的**完整性解释**，明确当前结果覆盖什么、缺少什么、为何不完整及如何补齐（特别区分分页未翻完与 as-of S 证明不完整）；② 提供冻结账本上界 S 下的**关单对账证据包**，按业务方、助手、表、资产四个维度输出可复核的汇总与明细（沿用既有 CSV／Manifest／游标分页与审计权限合同）。
- 本条出口：SC-01–SC-05。既有实现与未覆盖项分列于合同评审，后续按授权复验。
- 不在本条出口：放宽或改写 as-of S 证明、`complete` 声明与 `projection_lag` fail-closed；新增财务/业务口径仲裁；改写审计事实源或补造缺失数据；替代 QA 对 P0–01 的现场逐项对账执行；生产客户环境操作；导航 IA 与 WebUI 新页面。
- 上线关系：本条收口不表示可上线。

## 1. 现场事实与实现前基线（截至 2026-12-20 交接前）

### 1.1 现场（2026-12-16 / 2026-12-18）

- 2026-12-16 现场：`GET /api/admin/audit/reconciliation/usage?hours=24/168` 两次 HTTP 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`；`mode=diagnostic` 200 但 `asOfProof.ok=false`（账本上界 82842，归属修订与聚合各缺 1 项）；台账 `LUCY-021` 状态「待验证」。
- 2026-12-18 复测：`asOfProof.ok=true`、`missingTotal=0`，原 409 未复现（仓库 `fa2d060c` 已修复源码缺陷）；168h 调用清单返回 `returned=50`、`totalMatched=104978`、`callsComplete=false`、`seqUpperBound=4978395`；**未按业务方、助手、表、资产逐项核对，P0–01 关闭标准未齐**。
- 仓库现状（2026-12-20 核对）：已有 `GET /api/admin/audit/reconciliation/usage`、`/inquiries/:turnId`、`/export`（admin audit 权限 + meta-audit 只读）；响应已包含 `reconciliationContext`、`projectionCoverage`、`asOfProof`、`diagnosticIncomplete`、`calls.complete/nextCursor/totalMatched/returned`、`tables.complete/incomplete/unknownBucket`、`tokenReconciliation`；export 已有五类 CSV（问询摘要、完整表清单、调用/尝试、Token 对账、差异集合）与 manifest。
- 起草时的缺口：当时的 `complete`／`asOfProof`／`projectionCoverage` 字段分散在不同对象，调用方（如 P0–01 现场记录）容易把分页未翻完的 `calls.complete=false` 误读为证明不完整；409 错误体只给笼统文案，不给出可操作原因分类；现有五类 CSV 未按业务方／助手／表／资产提供关单所需的分组汇总与明细视图。

## 2. 关键设计（v0.2）

| 编号 | 设计 | 约束／边界 |
|---|---|---|
| **D1 统一完整性解释 `completenessExplanation`** | 在 `usage`、`inquiries/:turnId`、`export` 成功响应及正式 409 错误 `error.detail` 增加 `completenessExplanation`（`schemaVersion: "audit-reconciliation-completeness/v1"`）。字段：`status`（`complete`／`partial_page`／`diagnostic_incomplete`／`fail_closed`）；`covers`（`watermarkSeq`／`snapshotId`／`metricUnit`／`timeRange`／规范化 `filter`／`returned`／`totalMatched`／`course`）；`missing[]`（固定原因码：`pagination_more`、`projection_lag`、`ledger_seq_unavailable`、`as_of_proof_missing_base_facts`、`as_of_proof_missing_revisions`、`as_of_proof_missing_relations`、`as_of_proof_missing_aggregates`、`row_or_query_limit`；含 `count?`／`dimension?`／`message`／`nextAction`）；`next`（`action`：`fetch_next_page`／`wait_projection`／`use_diagnostic`／`narrow_filter`／`contact_governance`／`none`，及 `cursor?`）。**分页未翻完（`partial_page`，`missing=pagination_more`）与证明失败（`fail_closed`／`diagnostic_incomplete`）必须分列表达** | 保留既有 `asOfProof`／`diagnosticIncomplete`／`calls.complete` 等字段兼容；正式模式 `mode=complete` 证明失败按下表返回 409，不静默降级。诊断模式存在证明缺口时以 200 返回 `status=diagnostic_incomplete` 并披露实际证据界与缺失集合；不泄露本地路径、凭据、原始数据行或未授权对象名 |
| **D2 关单对账证据包** | 复用 `GET /api/admin/audit/reconciliation/export` 的上下文、权限、meta-audit、as-of S 证明与 CSV/Manifest 生成器，按 Wave 4 已裁定路径扩展 `pack=closure_v1`，在**同一冻结上下文**下输出四维汇总与明细：① 业务方（`business_party`，取自可核验用户/业务方身份，缺失入 `unknown` 并给空值原因）；② 助手（`assistant`，Agent/角色/客户端身份）；③ 表（`table`，`connectionId/schema/table` 完整三元组，未知身份单列、不按名称合并）；④ 资产（`asset`，审计中可核验的资产/工具目标身份，缺失入 `unknown` + `null_reason`）。每维提供汇总（主状态八桶、调用/尝试数、未知/差异计数、证据引用）与逐行明细；附 `manifest`（文件列表、sha256、rowCount、relationKeys、排除项、`completenessExplanation`），统一 `watermarkSeq`／`snapshotId`／规则版本 | 不走第二套查询口径或第二个事实源；不混写正式与诊断（诊断包必带 `diagnostic_incomplete` 标记，不得冒充正式关单证据）；沿用 CSV 防公式注入、脱敏、null 与空值原因规则；数据量大时沿用游标分页并显式披露；四维不可核验时输出 `unknown` 桶，不补造身份 |
| **D3 fail-closed 与权限不退化** | `mode=complete` 在投影未追平、账本序号不可用或 `asOfProof.ok=false` 时继续 409；`diagnostic` 仍显式不完整；新响应字段只读、不写账本/投影/审计事实；权限保持既有 admin audit 权限与 meta-audit（meta-audit 失败拒绝读取）；`completenessExplanation` 在所有模式下与既有 response 同源 | 不新增绕过 as-of S 的读取路径；不改 L25-09 账本、不改审计保留期与客户 profile；不改变现有 `usage`／`inquiries`／`export` 已有字段语义；不更改既有 V01–V12 历史边界 |
| **D4 可观测衔接** | `completenessExplanation.status` 与原因码可被既有审计/可观测面引用（只记录脱敏枚举与计数，例如本次对账请求的 `status`／`reasonCodes`／`watermarkSeq`）；不新建第二套采集口径 | 与 REQ-0209／REQ-0228 既有只读探针/日志邻域衔接，不新增敏感审计面 |

### 2.1 正式拒绝与解释

三端点对以下失败保留既有 HTTP 409 与专用错误码。按表中顺序判断，已知原因写入 `error.detail.completenessExplanation`，状态为 `fail_closed`。仅填可证实的覆盖范围，尚未生成快照时不虚构标识。单行缺值与整个字段不存在分开取证。

| 失败条件 | `error.code` | 原因与下一步 |
|---|---|---|
| 投影未追平 S | `RECONCILIATION_PROJECTION_NOT_COVERED` | `projection_lag` → `wait_projection` |
| 账本序号列不可用 | `RECONCILIATION_LEDGER_SEQ_UNAVAILABLE` | `ledger_seq_unavailable` → `contact_governance` |
| 基础事实、归属修订、关联或聚合无法按 S 重建 | `RECONCILIATION_AS_OF_S_UNPROVABLE` | 对应 `as_of_proof_missing_*` → `use_diagnostic` |

### 2.2 跨页冻结与计数

- 每次请求先复核权限及 meta-audit。首屏确定实例、时间范围、S、快照、规则版本、规范化筛选及统计单位。后续页须能验证并恢复同一上下文，不能以新的当前时间或水位替代。游标不授予权限。上下文失效、条件不符或无法证明时不得拼接，明确提示重新开始。既有无关游标合同保持兼容。
- 四维汇总按冻结全集计算，明细按页取。`pagination_more.count = totalMatched - returned` 表示**当页未覆盖数**，包括之前各页。例：105 条、每页 50 条，前两页均为 55，末页返回 5 条且无此原因。只有证明有效且未触发其他上限时才可在末页标 `complete`。全量对账另须按同一 S 拼接逐页明细，与独立期望集合核对。
- 单次查询或导出上限与仍有游标分开记录。上限导致截断时不得宣称完整。诊断结果不用于正式关单。

## 核心流程（伪代码）

```text
function readPage(request):
  require currentAdminAuditPermission(request) and successfulMetaAudit(request)
  context = resumeVerifiedContext(request) if request.cursor else freezeContext(request)
  if context.invalid: return rejectAndRequireRestart()
  gaps = collectKnownGapsInTableOrder(context)
  if gaps and request.mode == complete:
    return http409(gaps.first.code, detail={completenessExplanation: failClosed(gaps)})
  page = readWithinContext(context, request.cursor, request.mode)
  if gaps: return diagnosticIncomplete(context, page, gaps)
  if page.limitHit: return partial(context, page, row_or_query_limit, narrow_filter)
  if page.nextCursor:
    return partial(context, page, pagination_more, fetch_next_page,
                   count=page.totalMatched-page.returned, cursor=page.nextCursor)
  if not page.complete: return rejectAndRequireRestart()
  return completePage(context, page)

function buildClosureEvidencePack(request):
  result = readPage(request)
  if result.rejected: return result
  context, page, explain = result.context, result.page, result.completenessExplanation
  rows = rowsWithinProvenOrDisclosedScope(context, request.mode)  # 诊断只取已披露范围
  for dim in [business_party, assistant, table, asset]:
    detail[dim] = groupRowsWithUnknownBucket(page.items, dim) # 缺身份 => unknown + null_reason
    summary[dim] = aggregatePrimaryStatusBuckets(groupRowsWithUnknownBucket(rows, dim))
  files = buildCsvBundleWithContext(context, detail, summary, explain)
  return { files, manifest: {context, files: sha256AndRowCounts(files),
            relationKeys, exclusions, completenessExplanation: explain} }
```

## 3. 验收标准（SC-01–SC-05）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** 完整性可解释 | 对 `pagination_more`（`calls.complete=false` 且 `nextCursor` 非空）、`projection_lag`、`ledger_seq_unavailable`、`as_of_proof_missing_*`（四维）及 `mode=diagnostic` 不完整逐类构造夹具：响应给出准确 `status`、`covers`、`missing[]` 原因码/计数/范围与 `next.action`；分页不完整与证明失败明确分列，不得把未翻完页面说成账本/证明失败；正式 409 错误 `detail` 含同一 `completenessExplanation` 且不泄露路径/凭据/未授权对象名；既有字段兼容 | 单元＋API 集成测试（隔离 Docker 夹具，真实 HTTP） |
| **SC-02** 关单证据包 | 冻结 S 下生成证据包：业务方／助手／表／资产四维均有汇总与明细；表维保留完整 `connectionId/schema/table` 三元组，未知身份进入 `unknown` 桶；各维主状态八桶互斥且合计闭合；`manifest` 含文件 sha256/rowCount/relationKeys/排除项与 `completenessExplanation`；与同筛选 `usage`/`export` 的 S、规则版本、集合计数一致；按 §2.2 在页间并发写入后仍固定 S 和时间范围，逐页计数正确，全量无重漏，翻完标 `complete`，未翻完标 `partial_page`；CSV 防公式注入、脱敏、null 与空值原因保留 | 单元＋API 集成测试＋隔离 Docker 真实 HTTP/CSV 校验 |
| **SC-03** fail-closed 与权限不退化 | 正式模式投影未追平、账本序号不可用或 `asOfProof.ok=false` 均按 §2.1 返回专用 409 与统一完整性解释；诊断模式仍显式 `diagnostic_incomplete`；证据包不混写正式/诊断；非授权身份 401/403；meta-audit 写失败拒绝读取；读取全程不改写账本/事实行/配置 | HTTP 集成测试＋权限与审计断言 |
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
| v0.1-draft | 2026-12-24 | 对齐历史交付事实和验收索引。保留 D1–D4 与 SC-01–05 原要求，分歧见同日后续裁定 |
| v0.2 | 2026-12-24 | 委托人明示确权。统一解释、保留三类 409，固定跨页上下文与当页计数。后续补缺及复验另获授权 |
| v0.3 草案 | 2026-12-24 | 补充跨页、可用性、拒绝与恢复检查 R1–R4，待评审，原合同继续有效 |

## 8. v0.3 修复草案 · 大窗口对账连续性

2026-12-24 追加。现行 v0.2 的 D1–D4、SC-01–05 与优先级保持有效。以下为同一需求的待审增补，未定稿。见[交付差异与裁定项](../reviews/2026-12-24-req0289-0442-repair-review.md)和[用例](../qa/uat/suites/reconciliation-closure-pack/cases.md)。最低充分档为独立 Docker `lean`，复用同一合成种子，不复用已污染的库。

### 用户任务与边界

治理人员取 168h 用量清单后，需导出**同一批调用**的业务方、助手、表和资产证据，核齐每个调用及其成员。翻页期间新写入不得改变这批账。运维人员要能区分证据不足、还有下一页、服务拒绝和传输中断。只有整批对齐，管理人员才能据此判断关单。保持第 5 节四画像结论，问数方不承担对账排队或进程替换的代价。无新增页面、导航、数据库结构或 KTX 改动。

| 编号 | 待审行为 | 证伪条件 |
|---|---|---|
| R1 冻结与续读 | usage 首屏提供同 S 的 closure_v1 启动凭据，建议沿用候选 `data.calls.closureCursor`。两端随后各跟自己的 nextCursor。绑定实例、操作者、模式、入口、规范化筛选、单位、时间窗、S、快照、行上界与规则版本，逐页复核权限及 meta-audit。保持独立导出首屏可用 | 旧链吸收新行、时间或水位漂移、跨人或错配仍能续读、旧格式游标静默重开、无权限仍返回明细，任一即失败 |
| R2 证明与汇总 | 单页内基于同一私有只读快照完成回放、证明、分页、全集汇总和明细关联。跨页只恢复可验证的逻辑边界。新写的无序号事实或修订导致不可证明时按 D1/D3 拒绝。诊断包始终显式标注，不能当作正式证据 | 跳过无法定位的行、只汇总当前页、把多值资产成员数算作唯一调用数、首屏宣称关单，任一即失败 |
| R3 活性与回收 | 104,978 条，首屏 50，后续每页上限 500，同 S 双入口连续读到末页。不调守护参数。保留正常业务准入和活性应答。并发、队列、等待与单任务资源均需有界，取消后释放读事务与配额 | 单链基准出现超时、拒绝、断连、守护替换、漏重、遗留任务或假完整，均阻断。禁止以重试、缩短窗口、调大阈值或合并不同快照掩盖 |
| R4 失败与恢复 | 会话失效、范围错配、三类 409、审计拒绝、繁忙或超时、真实服务排空与网络错误分别记录。无效游标建议返回 400 并提示重新开始。不得把失败映射为成功空页或返回半份正式包。重启后合法操作者可从首页重建双链 | 失效后拼接、诊断替代正式、失败仍发续页游标、取消后迟到结果进入新请求、泄漏敏感信息，均阻断 |

### 核心流程补充（伪代码）

```text
on request:
  authenticate current actor and enforce existing admin audit policy
  require durable meta-audit for this request
  restore authenticated scope or freeze first page after admission
  reject incompatible cursor before reading protected rows
  acquire bounded capacity within deadline, otherwise refuse explicitly
  try:
    open one private read-only snapshot for this page
    replay and prove the frozen selection including unplaceable evidence
    preserve D1–D3 for proof gaps in both modes
    aggregate over the proven or disclosed full scope
    emit only page members, validate manifest and completeness
    before delivery verify task ownership, cancellation and authorization
    main process issues scope-bound continuation only for a valid result
  on timeout, disconnect, drain or task failure:
    cancel work, invalidate late replies, never send a partial success
  finally:
    close reader and release capacity exactly once after work stops
```

启动方式、并发数、队列容量、超时、内存上限和拒绝错误码由方案评审按实测确定，实施前写入 Plan 与测试预期。不可在请求间长期保持 SQLite 事务。所有路径禁止记录原始游标、账号凭据和审计原文。
