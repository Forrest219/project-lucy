# REQ-0289 正式对账完整性可解释与关单证据包 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0289 正式对账完整性可解释与关单证据包 Spec |
| 文档类型 / 版本 | Spec / v0.6.1 终稿（路线 A） |
| 日期 / 目标版本 | 2026-12-26 定稿 / —（原排期，实际自 v0.44.0 发布） |
| 功能编号 / 优先级 | **REQ-0289** / 现场 P0-01 / 关联 `LUCY-021` / **P1**（现场 P0-01 关闭证据按 P0 执行优先级；不入既有核心分母） |
| 阶段 | S5 |
| 收口范围 | 功能合同 SC-01–SC-05（v0.6.1 路线 A：管理端只读对账完整性解释、四维关单证据包与 2C/4Gi 单进程边界）；不含已剥离的 S 档 2C/2Gi 控制面树门与校准、跨进程多写者撤权、F09 内存预留表/422 页全链压测 |
| 状态 | S5｜v0.6.1 路线 A 功能合同已收口（2026-12-26 腾讯云 2C/4Gi x86_64 干净宿主机 UAT PASS，见 [S5 收口记录](../reviews/2026-12-26-req0289-s5-closure-record.md)；[S3 授权登记](../reviews/2026-12-24-req0289-s3-authorization.md)；0.44.2 r3 源码与 macOS/OrbStack retest1–7 历史 FAIL 保留；≠ 可上线） |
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
- 本条出口：SC-01–SC-05，并按 §8 和配套用例核验增补要求。既有实现与未覆盖项分列于合同评审。实施与复验须另获授权。
- 不在本条出口：放宽或改写 as-of S 证明、`complete` 声明与 `projection_lag` fail-closed；新增财务/业务口径仲裁；改写审计事实源或补造缺失数据；替代 QA 对 P0–01 的现场逐项对账执行；生产客户环境操作；导航 IA 与 WebUI 新页面。
- 上线关系：本条收口不表示可上线。

## 1. 现场事实与实现前基线（截至 2026-12-20 交接前）

### 1.1 现场（2026-12-16 / 2026-12-18）

- 2026-12-16 现场：`GET /api/admin/audit/reconciliation/usage?hours=24/168` 两次 HTTP 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`；`mode=diagnostic` 200 但 `asOfProof.ok=false`（账本上界 82842，归属修订与聚合各缺 1 项）；台账 `LUCY-021` 状态「待验证」。
- 2026-12-18 复测：`asOfProof.ok=true`、`missingTotal=0`，原 409 未复现（仓库 `fa2d060c` 已修复源码缺陷）；168h 调用清单返回 `returned=50`、`totalMatched=104978`、`callsComplete=false`、`seqUpperBound=4978395`；**未按业务方、助手、表、资产逐项核对，P0–01 关闭标准未齐**。
- 仓库现状（2026-12-20 核对）：已有 `GET /api/admin/audit/reconciliation/usage`、`/inquiries/:turnId`、`/export`（admin audit 权限 + meta-audit 只读）；响应已包含 `reconciliationContext`、`projectionCoverage`、`asOfProof`、`diagnosticIncomplete`、`calls.complete/nextCursor/totalMatched/returned`、`tables.complete/incomplete/unknownBucket`、`tokenReconciliation`；export 已有五类 CSV（问询摘要、完整表清单、调用/尝试、Token 对账、差异集合）与 manifest。
- 起草时的缺口：当时的 `complete`／`asOfProof`／`projectionCoverage` 字段分散在不同对象，调用方（如 P0–01 现场记录）容易把分页未翻完的 `calls.complete=false` 误读为证明不完整；409 错误体只给笼统文案，不给出可操作原因分类；现有五类 CSV 未按业务方／助手／表／资产提供关单所需的分组汇总与明细视图。

## 2. 关键设计（沿用 v0.2）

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
| **SC-03** fail-closed 与权限不退化 | 正式模式投影未追平、账本序号不可用或 `asOfProof.ok=false` 均按 §2.1 返回专用 409 与统一完整性解释；诊断模式仍显式 `diagnostic_incomplete`；证据包不混写正式/诊断；非授权身份 401/403（适用范围见 §8 R4）；meta-audit 写失败拒绝读取；读取全程不改写账本/事实行/配置 | HTTP 集成测试＋权限与审计断言 |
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
| v0.3 草案 | 2026-12-24 | 补充跨页、可用性、拒绝与恢复检查 R1–R4，前轮评审要求修订，原合同继续有效 |
| v0.4 草案 | 2026-12-24 | 补只读任务、预算、权限边界及并发故障验收，[复审要求修订](../reviews/2026-12-24-req0289-v04-review.md) |
| v0.5 草案 | 2026-12-24 | 修订分档准入、集合边界、停工确认和撤权时序。委托人明确 SC-03 适用范围，沿用管理员模型，不新增 ACL |
| v0.6 定稿候选 | 2026-12-24 | 落实 [v0.5 复审](../reviews/2026-12-24-req0289-v05-review.md) 的辅助进程预留、排空、到期、锁等待和重验超时约束，保留现行合同与阶段 |
| v0.6 终稿 | 2026-12-24 | 委托人明示确权。以 `198df601` 被审合同及 `d75e17a9` 终审记录为准。仅完成本版 S2，未授予本版 S3，现阶段保持 S4.2 |
| v0.6.1 终稿（路线 A） | 2026-12-26 | 委托人拍板企业级最低配置为 `2C/4Gi` 并确认路线 A 拆层：本条功能合同聚焦 `2C/4Gi` 与单进程拓扑下的 R1–R4 核心正确性、安全与隔离 Docker `lean` UAT；剥离 S 档 `2C/2Gi`、跨进程 64 KiB 块级 SQLite 复核、全仓 F09 后台内存协调与 422 页 90 分钟长周期压测至独立平台容量治理／发布取证 |

## 8. v0.6 终稿 · 大窗口对账连续性

2026-12-24，委托人在[定向独立终审](../reviews/2026-12-24-req0289-v06-review.md)后正式确权。沿用 v0.2 的 D1–D4、SC-01–05 和四画像，保留[交付差异](../reviews/2026-12-24-req0289-0442-repair-review.md)。本节及[计划预算](../plans/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md)、[增补用例](../qa/uat/suites/reconciliation-closure-pack/cases.md)共同构成 v0.6 终稿。资源数字仍为待校准的实验上限。暂不授权实施或实跑，不新增 ACL，不推进 S5。

治理人员要把 168h 用量与四维证据逐调用核齐。运维人员要能区分缺证、翻页、资源拒绝及中断。问数和合法管理员仍可使用既有入口。无新增页面、导航、表结构、KTX 或客户环境操作。

### R1 跨页恢复与凭据

1. 所有对账入口和模式均按 R4 准入。无游标才是首屏。首屏在本次审计后固定实例、UTC 起止与边界语义、S、规则版本、统计单位、规范化筛选（含 turnId）和快照。S 约束账本归属。针对每个追加源记录稳定行上界及库代次，防止迟到回填。不可仅以 MAX、行数或 snapshotId 证明集合相等。
2. 在 R2 事务内按下表构造原集合。对调用键、时序、有效事实版本与内容、归属、来源、关系成员、聚合及证明缺口以固定顺序、带类型和长度的版本化编码取摘要，排除本次访问审计与无关范围。续页重建并核摘要，跨请求不保留读锁、行集或聚合缓存。
3. 主进程签发版本化防篡改游标，绑定上述边界及摘要、进程代次、稳定账户 UID、授权代次、模式、目标入口与包型、用途、排他位置（原时间精度＋字符串 ID 的既有全序）。只携带非敏感恢复字段或其受保护表示。usage 首屏另给 `data.calls.closureCursor`，仅启动同范围同模式的 closure_v1 第 1 页。独立导出仍可无游标开启。各自 nextCursor 只续本端，校验位置确属原集合且后面有行。允许 limit 从 50 变 500，不改范围。无关游标合同不变。
4. 空值、重复、混传、旧格式、损坏、入口或范围错配、跨人、跨实例、重启、规则变更及非法位置均 400 `RECONCILIATION_CURSOR_INVALID`，提示从首页重开。合法重放同一页不推进服务器状态。有效签名但历史事实不可证明走 D1，不能重开、返回空末页或换 S。客户端只接纳校验完整的响应，重放页不重复入账。

#### R1.1 集合归属与证明顺序

| 步骤 | 可执行边界 | 失败语义 |
|---|---|---|
| ① 首屏 | 记录 S 和首个读视图内 access_log 已分配 ID 高水位 B（含已删除号段，核对 sqlite_sequence 与现存最大值，空库取 0）。检查 AUTOINCREMENT、唯一写入规则、库文件身份和进程内库代次。禁止显式复用、回灌或重置序号期间继续原链。库替换、恢复、重建必须换代，无法侦测这些操作的部署不得启用续读 | 库代次改变拒旧标 400。库身份及单调性无法证明则 500 RECONCILIATION_READ_FAILED，不发新链。原库删除既有成员、同数换键等摘要变化走 §2.1 缺证，不能改 B |
| ② 基础行 | 先按冻结时间范围、不可变筛选与 `id ≤ B` 取候选，含 NULL 检查。已知 `ledger_seq ≤ S` 才可入账，>S 排除。界内 NULL 不得消失，可能命中即缺基础事实。独立新调用 id>B 无论序号低、等于 S 或 NULL 都不进旧集及其 NULL 检查。缺整列优先按 §2.1 判定 | 时间、身份等原始值损坏导致范围不可判也记缺证。无关新行不影响旧链，新首页按自己的 B 和 S 重新判 |
| ③ 依赖与筛选 | 对界内候选按稳定调用 ID、历史 turnId 及关联键查全依赖，覆盖后写和跨界连接。不用 B 或依赖表旧上界先裁掉来源、归属改写和修订。先回放归属，再匹配 turnId 等可变条件。无法还原筛选时保留潜在命中缺口。高 ID 基础行若同时承载旧调用依赖，仍按依赖检查 | 依赖各自首屏上界仅用于辨认迟到写入。任何可能改变旧结果且不能证明时点的新增依赖均不得混入或略过 |
| ④ 按来源还原 | 按 `proxy/audit-as-of-proof.ts`，就地归属改写在序号 **≥S** 时按日志 ID 倒序回放前像，<S 留存。来源行 >S 排除，≤S 核对原关系。独立 association_revisions >S 沿用现有缺修订判定，不用就地改写前像替代独立修订证据。分别核对缺基线、NULL、缺前像、聚合可重建性 | 原调用新增低序号或等于 S 的来源改变原成员，判关系缺证。可证完全回放、有效结果和依赖摘要相同的新改写不改变原链。比较有效证据，不把已剥离日志本身加入有效摘要 |
| ⑤ 交付 | 从同一有效集合派生页序、明细、汇总、证明和摘要。首次有缺证按 D1，续页出现新缺证或摘要不符按 §2.1 对应来源判定，无法归因时保守记基础事实缺失 | 正式 409，诊断 200 仅披露可证部分与缺口，原集合已损坏不续发。游标签名与语法错误和事实不可证明分开 |

### R2 单页执行合同

| 边界 | 责任与禁止项 |
|---|---|
| 主进程 | 全部 usage、inquiries、export（含旧 CSV）统一受限。鉴权、持久 meta-audit、轻量参数与签名检查后入队。出队占用一次运行位，登记停工确认，限时复核身份，校验通过后原子登记内存预留。可信路径确定 S 或恢复原 S，受控追平投影。只在原投影写路径追平，不能把写入移入读线程。COUNT、证明和大查询不得在许可外预跑 |
| 创建 | B 为优先验证方案，按任务启动一个专用 Worker，单页结束退出。仅由启动器给可信只读库定位、规则配置和必要环境白名单，禁继承凭据、共享连接、会话、签发密钥和原游标。消息限 jobId、代次、冻结范围、目标、位置、预算和取消标志。独立装配与生产一致的状态派生端口并核验版本和已知样本，未接线拒绝，禁止默认全 unknown |
| 读视图 | 自开 `readonly:true, fileMustExist:true` 的 WAL 兼容私有连接，禁止共享 getAuditDb、建库、DDL、检查点写入和跨 await 的同步事务。显式 BEGIN，首次读建立快照，在该事务核验库代次、水位、投影覆盖、行界和证明。上文伪代码的分页与打包共享一份回放结果。明细、全量分组、八桶、分页、文件摘要、问询关联必须来自同一视图。跨库依赖需验证同 S 版本，无法证实则拒绝。finally 结束事务并关闭连接，异常退出也须确认资源回收 |
| 计算与交付 | 分批扫描并检查取消和上限，每调用只回放一次，复用证明及聚合输入。全量四维汇总和本页成员分别计数。Worker 生成有界序列化结果、范围摘要、证明及清单，不回传全量原始行。以可转移缓冲区交接，主进程校验 jobId、代次、范围、schema、数量、字节与摘要，分片组装已校验片段与签发字段，禁止再解析、复制整个包。未完成校验不交付任何字节 |

**判定顺序**。只在可安全读取时执行 §2.1。投影未覆盖、缺整列、单行或依赖缺证按该顺序保留三类 409 与 D1 detail。单行按来源分类。诊断 200 必须披露实际可证范围和缺项，有缺口则 diagnostic_incomplete，诊断包 manifest.complete 恒 false。原集合已不可恢复时仅给可证诊断解释，不续发失真链。D1 覆盖 course、模式、单位及 §2.2 当页计数。容量、连接、端口装配、协议或执行异常不能伪装为证明缺失。

### R3 活性、取消与回收

按 Plan 的候选上限执行。受理时绑定单调绝对截止、响应中断、进程排空与唯一任务代次。许可覆盖投影、线程、传输和清理。排队取消立即摘队。排空开始即拒新并取消本项排队和运行中任务，不等通用排空超时。监听 `reply.raw.close && !writableFinished` 和请求取消，处理注册前已经中断。取消设置共享标志，停止读写及签发，必要时强制 terminate 并等待 exit。不得失败回退主线程全算。

`queued → admitted → projecting → reading → validated → sending → settled`。任一非终态均可转 cancelling。取消先使代次失效，重复通知幂等，迟到消息丢弃。结果、HTTP 完成、真实停工分开。成功需 reader 关闭确认与线程正常退出。异常需确认线程退出及连接释放。投影已停、线程已退出或未创建、输出 finish 或明确放弃三者同时成立，才归还许可、内存预留和排空票各一次。裸 close 不代表完成。退出未知时隔离槽位、报警并拒新，不得超发替补。主进程被杀按中断记录，重启废弃原链。

#### R3.1 异常收口

1. 在全局 API 受理取得排空票后、首次异步操作前挂接停工确认、finish、close 与排空通知，覆盖鉴权、审计阶段断连。重任务占位后在 run 入口同步登记同一确认到容量协调器，先登记再做有界只读重验（最长 500 ms，计入等待 5 s，见 Plan §2.3 E）。通过重验与资源准入后才可启动投影和读线程。未获准者无重任务资源可释放。登记前的终止事件也要补查。
2. 终因与资源回收分开。控制器独占终因，按首次生效事件锁定。清理异常、超时或 close 不能 resolve 或 reject 停工确认。用同一只完成不拒绝的承诺阻止两个框架在 catch 后提前释放。等待清理不得反过来阻塞 HTTP 拒绝或放弃。异常和启动半途失败均走同一回收器。
3. 仅实际创建且未退出的线程才可 terminate。正常为关闭回执加 exit。异常无回执时须 exit 与独立核验本项连接、读事务和辅助进程均消失，不得靠超时推定。未能确认则保留许可、预留和排空票，禁止新同类任务，告警由运行时负责人接管。任务登记表继续接收该代次的退出事实，丢弃业务结果。迟到确认只触发一次状态检查。无法消除隔离时由既有监督流程处置，不启动替补或自行调高阈值。
4. 排空状态切换后、首个 await 前同步锁定本项在途终因、摘队并发取消信号，再执行既有停排和通知，避免底层队列先抛繁忙。主进程以 Plan 终因表输出，绝不透传内部 499。发送前线程已退出，发送期只停止主线程输出并销毁未交付片段。进程被杀后由监督端核验旧代次、文件锁与子进程，禁止把重启记为正常结算。

#### R3.2 准入与阻塞上限

- 后台辅助进程与对账共用可核对的内存预算，双向准入均要覆盖对方已预留的峰值。先有对账时不得因旧 RSS 样本启动超额辅助进程，先有辅助进程时不得超发对账。预算不明不得启用候选。不得永久推迟既有维护任务。
- 本项从入口认证、必要的会话写入、审计、投影到分块复验均受单次同步段 ≤50 ms 约束。不可用共享连接默认秒级锁等待、全局参数调整或仅靠异步定时器满足该约束。重验不得在登记停工前悬挂。超时后拒绝交付，未停工作业仍占位。具体预算与错误对照 Plan §2.3 及 F09–F13。

### R4 权限与拒绝边界

- 全局排空等前置守卫优先。进入路由后按现行管理员策略实时校验 UID、会话代次、禁用或删除状态，再要求每次读取持久审计成功。审计不可用或写失败 503 `RECONCILIATION_READ_REFUSED`，不得启动投影或读任务。随后检查参数及游标，再判容量。拒绝体不得泄漏范围、对象、凭据或明细。日志从首条访问记录起脱敏，含 URL、异常、追踪和 Worker 日志。
- **SC-03 范围裁定（2026-12-24）**。委托人确认按现有管理员模型验收，不新增 ACL。required 模式的 owner 和 operator 均须合法通过。未登录、停用、删除、过期、登出、改角色或改密后的失效会话均验 401。角色变更后的新会话按现行权限另测。纯粹「仍有有效管理员会话但无审计权」的 403 分支记不适用，不计 PASS，不以其他用例抵扣。引导、开放、认证源故障按各自守卫单列。此裁定只明确 SC-03 的适用面。
- required 模式仅使用经验证的 UID 和授权代次，禁止按显示名回退。缺 UID 时按认证状态不可用拒绝并提供已有账户修复与重新登录指引。开发部署明确 open 时，若有已验证管理员则保留其 UID、代次和审计主体。仅匿名且无管理员凭据时使用部署本地身份 local-admin。携带失效凭据不得降为本地身份，清除失效凭据后可按合法模式重开。两域分别绑定实例、部署模式代次和 actor，切换身份或模式后不能复用旧标。客户部署不得启用 open。
- 受理、出队开工、计算完成签发前重新取权威状态。最后一次异步配置读取之后，在主进程以单一新鲜一致视图核对会话及账户状态（会话标识、UID、授权代次、撤销、启用、绝对与空闲到期），禁止先读会话再异步读取配置并沿用旧判定。身份失效 401，权威状态无法读取 503。取消与签发不同步时作废未交付凭据。
- **到期语义**。沿用现行入口一次认证及其既有活动时间更新。后续检查只读，不刷新寿命或写撤销。取一次权威当前时间，绝对截止 ≤ 当前时间或最后活动时间 + SESSION_IDLE_MS ≤ 当前时间即失效，等号拒绝。对同一任务一旦观察失效不可因时钟回拨恢复。独立使用单调时钟管任务预算。无会话的合法本地身份只查部署模式、实例与身份域，不能伪造会话。
- **交付顺序**。首次响应提交（含敏感拒绝详情）和以后每个输出块入队前，都以新的同步权威读取作为该块授权判定点，先完成异步依赖，再校验代次、取消与截止并在同一同步段提交。单块 ≤64 KiB，背压即停，恢复后重验。撤权以权威存储提交为界。先于判定点提交则该块禁止放行。并发提交晚于判定点，最多保留本次已获准块及此前已入传输队列的字节，不能声称可撤回。禁跨块复用判定、持库锁等待网络或在提交路径异步重序。撤权前置生效机制必须覆盖所有受支持写入方，无法提供一致判定时拒绝交付。
- 从入队到完成每隔 ≤100 ms 复核（含背压等待），另监听撤权与排空。已提交后失效则停送并标记不完整，不追加错误体。输出完成以本地 finish 和客户端帧长、摘要分别取证，后续请求始终重验。
- 有效身份下无效参数 400。繁忙、执行超限、排空及断连见 Plan。并发终止事件按主进程首次生效的终止原因单次结算，后续事件仅记时序。断连无 HTTP 码，不向已提交响应追加错误 JSON。恢复后合法用户可重开两链。

### 8.1 v0.6.1 路线 A 拆层与 2C/4Gi 最低配置裁定（2026-12-26 委托人确认）

1. **最低运行与测试配置统一为 `2C / 4Gi`**：全仓企业级最低配置已修订为 `2C / 4Gi`（见 `DEVELOPMENT.md` 与 `scale-baseline.md`）。本条仅保留 L 档（`2C / 4Gi`，容器门 `0.75M` / 单页预留 384 MiB）；移除 S 档 `2C / 2Gi` 576/640 树门与双档 5+5 min 校准要求。
2. **对齐单进程拓扑边界**：按 `DEVELOPMENT.md` 单实例单副本边界，F02/F06/F11 权限与会话到期校验在单进程内按实时权威只读快照执行，不将「跨进程多写者并发撤权 + 64 KiB 块级查 SQLite」作为本条功能合同阻断项。
3. **功能闭口与发布取证分离**：F09 全仓后台辅助进程统一内存预留表与 SC-04a 422 页 90 分钟长周期全链压测剥离出本条功能合同 S5 出口（分别归入平台运行时容量治理与发布取证第二梯队）。本条 S5 出口保留全部核心正确性、安全性与隔离 Docker `lean`（`2C / 4Gi`）实测（含 105 条小集全量双链、104,978 条大集首/中/末页 SQL 对照、生产状态端口非 `unknown` 断言、`turnId` 回放后筛选、单次 `audit_export` 许可、排空 503 与纯 MCP 合法对照）。
