# REQ-0288 上游查询错误分类、诊断与可观测归因 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0288 上游查询错误分类、诊断与可观测归因 Spec |
| 文档类型 / 版本 | Spec / v0.1-draft |
| 日期 / 目标版本 | 2026-12-20 / 待排期（2026-12-18 裁定不挂 `v0.44.0`；归因与取证完成后再议） |
| 功能编号 / 优先级 | **REQ-0288** / **P0**（归因未定，取证结论后复核；不入既有核心分母） |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft 首稿：基于 2026-12-18 现场复测补充（`_notes.md`、`检查报告.md`、`证据/`）与 2026-12-20 仓库现状核对；**关闭条件取证（Phase 0）尚未完成，归属未定**；与 REQ-0259／REQ-0284／REQ-0219／REQ-0209 边界清晰；待独立评审 S2 与开发授权 S3；未改运行代码；≠ 可上线。 |
| 撰写日期 | 2026-12-20 |
| 撰写人 | Claude Code（草案） |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 基于材料 | [REQ-0288 需求正文](../backlog/entries/REQ-0288-upstream-error-taxonomy-and-attribution.md)；现场 `_notes.md`（zhaomin，2026-12-18 16:00）、`检查报告.md` §3.1 P0–03／§4.3、`证据/版本与健康.json` 与 `证据/本轮摘要.json`（位于 `WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261218-升级后明细与问答复测/`）；[REQ-0259 数据问询失败解释与恢复指引 Spec](lucy-20261212-inquiry-failure-feedback-spec.md)；[REQ-0284 排序维度别名与 MCP 错误信封 Spec](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)；[REQ-0219 I/O 完整留痕 Spec](lucy-20261209-lucy-io-full-record-spec.md)；[REQ-0228 ops 可观测与只读探针 Spec](lucy-20261209-ops-observability-control-surface-spec.md)；[Wave 3 P0 取证核对](../reviews/2026-12-20-wave3-p0-triage.md) |
| 适用范围 | MCP 错误信封与审计／trace 的上游错误分类与诊断字段、按连接的只读观测统计、`mysql` 协议连接能力披露、Phase 0 关闭条件取证协议 |
| 输出位置 | `docs/specs/lucy-20261220-req0288-upstream-error-classification-diagnostics-and-attribution-spec.md` |
| 台账号 | 无 |

## 交互合同豁免

- 原因：本条仅扩展 MCP 错误信封字段、管理员审计／trace 诊断字段、只读观测聚合与连接能力披露，不改变用户可见 WebUI 表面，不新增页面、按钮或导航入口。
- 不改变：既有问数用户中文失败反馈（REQ-0259 模板）、MCP 工具清单、ACL／字段暴露／行策略、预算与并发上限、KTX 源码与生产配置；若后续需在 WebUI 展示新诊断字段，另立 UI 增量并履行设计系统与真实前台浏览器验证流程。

## 闭口层级

- 层级：功能合同
- 本条承诺：在**不修改 KTX 源码、不执行生产重载／回退／改权限／调超时、不在取证前判定根因、不放宽任何 ACL / fail-closed 契约**的前提下：① 固化 Phase 0 关闭条件取证协议（复用 REQ-0219 既有超时自查字段，不新建采集口径），对齐失败／成功三笔查询并给出可复核归因结论；② 在 MCP 错误信封与审计／trace 中提供安全、可机判的上游错误细分（至少 `upstream_timeout`、`upstream_cancelled`、`upstream_unavailable`、`engine_error`）及 `elapsedMs`／`retryable`／`trace_id`／责任方与可执行下一步，原始外部文本继续脱敏；③ 按连接提供 `upstream_error` 计数、失败率与耗时分段观测（区分权限/策略、容量、上游、入口 502/503 分母，并关联进程重启／uptime），复用 REQ-0209／REQ-0228 既有面；④ 对 `mysql` 协议连接披露实际引擎／驱动健康信息，缺失时显式 `unknown` 不猜测。
- 本条出口：SC-01–SC-06（Phase 0 取证协议＋Phase 1 产品侧合同；实现与 UAT 在 S3 后按配对 Plan 执行）。
- 不在本条出口：未取证前判定「京东 Hive 故障」或「升级回归」；修改 KTX 上游源码；生产重载、回退、改权限或超时／重试策略调整；新建第二套采集或审计事实源；放宽 ACL、行策略与字段暴露；暴露未授权对象名或原始上游敏感文本；客户现场运维操作本身。
- 上线关系：本条收口不表示可上线。

## 1. 现场事实与仓库现状

### 1.1 现场（2026-12-18，QA–043–B6EE54B1／Lucy 0.43.0／KTX 0.16.0／`b6ee54b1`／`gitDirty=false`）

- 目标表 `hive-jd.odm.odm_old_bury_i_h`（反馈业务日 12-17；截图 trace `trace_d3862f68-99ff-4dd9-9249-b31538f82ed5` 属问询 59335，三次查询授权通过后上游报错；59320 为另一轮）。
- 历史对照（12-04～12-17）：`hive-jd` 576 次 `upstream_error`，113 次耗时 33 至不足 35 秒，23 次含 `Timeout`、4 次含 `Cancelled`，目标表检出 5 次成功；该历史早于本次升级，且此前目标表按 `dt, hh` 做 `COUNT(dt)`，不能等同本次 `COUNT(value)`。
- 12-18 截至 15:56：按表命中 43 次（8 成功／35 失败）；失败出现两段耗时——12 次约 6–9 秒、23 次约 33–43 秒；未关联表的字段歧义不计入。
- 问询 59614 同一用户同一轮：先失败、连续成功 6 次、又失败 13 次；成功与失败均出现相同分组和筛选字段（实际过滤值被隐藏）；59335 与 59614 权限摘要前缀相同。
- 15:58 同连接对照：当前 MCP 无目标表，改查可见表 `hive-jd.odm.odm_my37_dws_ad_perf_wide_s_d`（限 `dt=2026-12-17` 统计非空 `dt`）6.42 秒返回 `upstream_error`（trace `trace_7f5da242-a6cc-4f5e-92db-ad22aabf0cd6`）；重试 HTTP 502 无数据；管理端也出现 502/503，15:59:41 恢复后 uptime 52 秒。
- 归因边界：现场连接注册 `driver / engine / wireProtocol` 均为 `mysql`，无法从连接名确认底层引擎；11:41 的 `ad-all` 权限变更涉及该表（原查询策略放行），须核对下推 SQL；原始报错被脱敏，数据库执行状态 unknown，未记录超时触发。**不能据此判定京东 Hive 故障，也不能排除升级回归。**

### 1.2 仓库现状（2026-12-20 核对）

- 现有多数上游异常在审计中收敛为 `decision_reason=upstream_error`／`upstream_unavailable`，trace 映射 `upstream_failed`；`inquiry-feedback.ts` 仅分到 `availability`／`capacity`／`unknown` 等粗粒度分类，无法稳定区分超时、取消、不可用与引擎错误。
- `audit-privacy.ts` 与 REQ-0259／REQ-0219 已将外部错误文本替换为长度／哈希占位（如 `upstream_unavailable:[external_text bytes=N sha256=H]`），这是必须保留的隐私基线。
- `webui/server/proxy/timeout-diagnostics.ts` 与 REQ-0219 v1.3 超时自查合同已有触发／取消／数据库编号／运行时快照／上游缺证回退口径；本条复用该字段集，不新建第二套采集。
- `GET /api/admin/mcp-runtime/status` 与 ops 只读探针提供连接级/执行层观测；`/api/admin/audit` 等已有按工具/耗时聚合能力，可按连接复用于 README 统计，但不包含语义级上游细分类别与重启事件关联。
- 现场归因所需三笔查询对齐证据（12:00:55–12:01:29 失败、14:17:01 成功、14:19:53 失败）尚未取得，包含 KTX 发出时间、最终 SQL 指纹、后端查询 ID、错误码、排队与扫描耗时、取消方。

## 2. 关键设计（v0.1-draft，待评审）

| 编号 | 设计 | 约束／边界 |
|---|---|---|
| **D1 Phase 0 取证先行门** | 在 S3 前/并行固化关闭条件取证协议（见下）：由 QA 按 `_notes.md` 对齐三笔查询，取 KTX 发出时间、最终 SQL 指纹、后端查询 ID、错误码、排队／扫描耗时、取消方；在原权限下固定同一小时与同一 SQL，在隔离环境对照升级前后版本及同账号直连。复用 REQ-0219 既有超时自查字段，不新建采集口径；产出可复核证据包后，才允许对「是否升级回归／引擎故障／连接级故障」下结论 | 取证结论落盘前，任何文档／叙事不得断言「京东 Hive 故障」或「升级回归」；客户现场不可达或权限受限时记 BLOCKED 并保留原 FAIL/未定边界 |
| **D2 上游错误细分分类与诚实回执** | 在 MCP 错误信封（与 REQ-0284／REQ-0259／REQ-0212 同源字段）与审计分类中新增安全机器字段 `upstreamCategory`（固定枚举：`upstream_timeout`、`upstream_cancelled`、`upstream_unavailable`、`engine_error`；无法可信归类时为 `unknown`），并携带 `elapsedMs`、`retryable`、`trace_id`、责任方与可执行下一步（中文解释沿用 REQ-0259 模板）。分类只取自可信本地判定与结构化上游码／精确允许列表，禁止从任意外部错误文本片段猜类别；外部错误原文继续按既有隐私约定脱敏，管理端审计／trace 仅保留受控分类、耗时、脱敏 SQL 指纹与（经授权的）后端查询 ID 关联 | 不改变现有 HTTP 状态、JSON-RPC 数字码、`isError`、`reason/code`、`retryable`／`next_step`／`recovery` 语义；不向问数侧暴露未授权对象名或原始外部文本；`retryable` 不承诺无界重试，仍由既有机制执行 |
| **D3 按连接可观测与归因** | 复用既有审计行与只读探针，提供按连接统计 `upstream_error` 次数、失败率与耗时分段（至少短耗时 6–9s、长耗时 33–43s 及通用尾耗时分桶）；分母明确分离：权限／策略拒绝、容量拒绝、上游故障、入口 502/503；记录进程重启／uptime 事件并与错误窗口关联（主责归 REQ-0209，读面复用 REQ-0228，不重复造审计面）。新增诊断只读字段供管理员/ops 查询 | 不修改审计写入事实源；统计口径以现有 `decision_reason`／`error_category`／`outcome` 与新增 `upstreamCategory` 同源；重启事件来自既有进程/探针观测，缺失为 `unknown` + null_reason 不填 0 |
| **D4 连接能力披露** | 对 `mysql`／`mysql` 协议连接展示实际 `driver`／`engine`／`wireProtocol` 及最近健康探测证据（连接可达、探测耗时、最后一次成功/失败时间），缺失或未验证时显式 `unknown`/`null_reason`，不回退猜测底层引擎；不暴露 DSN／口令／密钥 | 只读披露，不改连接配置、不新增生产探测频率；探测失败不改变已有熔断/降级语义 |
| **D5 恢复与韧性评估边界** | 结合现场证据与既有连接级熔断/背压/REQ-0216 并发超时配置，评估是否需要超时、重试、隔离调整；任何调整须另获授权并另立合同，本轮不调生产配置、不自动重试/回滚/重载 | 不修改 KTX 源码；不以 `upstream_error` 泛化标签掩盖权限/容量/入口 502/503；合法用户恢复后原请求应成功取数 |

## 核心流程（伪代码）

```text
# Phase 0 — 关闭条件取证（QA 牵头；复用 REQ-0219 既有字段）
function alignUpstreamIncident(queryA_fail, queryB_success, queryC_fail):
  for each query in [A,B,C]:
    record { traceId, ktxSentAt, sqlFingerprint, backendQueryId?,
             errorCode, queueMs?, scanMs?, elapsedMs, cancelledBy? }
  compare same permission + same hour + same SQL under isolated before/after versions and direct DB
  classify rootCause = upgrade_regression | engine_or_query_limit | connection_level | unknown
  # 证据不足 => BLOCKED/unknown；不得猜测

# Phase 1 — 上游错误细分与回执（复用 REQ-0284/0259 信封）
function buildUpstreamDiagnostic(localSignal, upstreamEnvelope, elapsedMs, traceId):
  category = trustedMap(localSignal, upstreamEnvelope.structuredCode)  # 仅可信码/白名单
  retryable = retryPolicyFor(category)  # timeout/unavailable 有界可重试；cancelled/engine_error 默认不自动重试
  text = inquiryFeedbackTemplate(category, traceId)  # 沿用 REQ-0259 中文模板
  return { upstreamCategory: category, elapsedMs, retryable, trace_id: traceId,
           owner, userAction, feedback: text }  # 原文不入库、不回显；审计保存受控分类+指纹

function aggregateUpstreamErrors(filter, window):
  rows = existingAuditRows(filter, window)  # 不新建采集
  groupByConnection(rows):
    totalUpstream = count(upstreamCategory in 4类 + unknown)
    failureRate = totalUpstream / safeDenominator(rows excluding auth/policy/capacity/502-503)
    latencyBuckets = bucket(elapsedMs, [0-9s, 33-43s, other])
    joinRestartEvents(connection, window)  # 既有 uptime/重启观测
  return view + null_reasons for missing fields
```

## 3. 验收标准（SC-01–SC-06）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** Phase 0 关闭条件取证 | 对齐 12:00:55–12:01:29 失败、14:17:01 成功、14:19:53 失败三笔查询，逐笔给出 KTX 发出时间、最终 SQL 指纹、后端查询 ID、错误码、排队／扫描耗时、取消方（缺失记 `unknown` + 原因）；在原权限下固定同一小时与同一 SQL，在隔离环境完成升级前后版本及同账号直连对照；产出的证据包区分「升级回归／引擎或限额／连接级／未知」，证据不足不得下确定结论 | QA 现场取证脚本＋脱敏证据包（隔离环境对照）；现场不可达记 BLOCKED |
| **SC-02** 上游错误细分与诚实回执 | 在 MCP 错误信封与审计分类中稳定区分 `upstream_timeout`／`upstream_cancelled`／`upstream_unavailable`／`engine_error`／`unknown`，附 `elapsedMs`、`retryable`、`trace_id`、责任方与可执行下一步；同一输入在 MCP 与审计/trace 同源；外部异常原文不回显、凭据/未授权对象名不泄露；既有 HTTP／JSON-RPC 状态与 REQ-0259/0284 字段不退化 | 单元／集成测试（多类上游失败夹具）＋纯 MCP 真实调用验证 |
| **SC-03** 审计与 trace 可定位性 | 管理端审计行与 trace span 包含受控 `upstreamCategory`、耗时、脱敏 SQL 指纹与（如取得且经授权）后端查询 ID 关联；无原始外部错误敏感文本、无 SQL 原文／driver stderr／密钥泄露；历史行不被改写 | 定向 vitest＋审计/CSV/trace 导出断言 |
| **SC-04** 按连接可观测归因 | 对同一批审计行按连接输出 `upstream_error` 计数、失败率、耗时分段（含 ~6–9s 与 ~33–43s 区分）、四类分母分列（权限/策略、容量、上游、入口 502/503）；计数/比率与独立 SQL 查询一致；关联进程重启/uptime 事件；缺失字段返回 `unknown`/`null_reason` 不填 0；读面只读 | API 集成测试＋隔离 Docker 注入夹具＋独立 SQL 真值对照 |
| **SC-05** 连接能力披露 | `mysql` 协议连接（含现场同构 `driver/engine/wireProtocol=mysql`）只读展示实际引擎/驱动与健康探测证据（可达性、最近探测耗时/时间）；无法确认底层引擎时显式 `unknown` 与原因，不根据连接名猜测；不暴露 DSN/口令/密钥 | API 单测＋隔离 Docker 查询；脱敏断言 |
| **SC-06** 负向、恢复与回归 | 未授权表/列/工具仍按既有 ACL 拒绝且不泄露对象存在性；原始外部错误文本不回显；问题恢复后合法用户原请求成功取数且审计字段完整；REQ-0219／0259／0284／0212 相关既有测试全绿；未改 KTX 源码、未调整生产超时/重试/权限 | 定向回归 vitest＋隔离 Docker 纯 MCP 恢复验证 |

## 4. 风险与门禁

- **根因误判**：现场数据不足以证明是京东 Hive 故障或升级回归；Phase 0 完成前只能记录 `unknown`，任何代码分类不得声称根因。
- **分类靠猜**：禁止用外部文本中的 `Timeout`／`Cancelled` 片段推断类别；仅可信本地信号或结构化允许码；映射表必须穷举并测试。
- **隐私回退**：新增诊断字段不得把原始外部错误、SQL 原文、凭据或未授权对象名带回 MCP/WebUI；保留既有脱敏占位与权限检查。
- **统计口径漂移**：分母必须分列四类，不能把入口 502/503 或权限拒绝算进上游失败率；重启关联复用既有观测，不新建采集。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 |
|---|---|---|---|---|
| P1 问数方 | `upstream_error` 笼统，无法判断超时/取消/不可用/引擎错误，恢复后重试指引不明确 | 获得诚实细分类别与可执行下一步，恢复后原请求可成交；约束不退化 | ↑ | SC-02、SC-06 |
| P2 治理方 | 无法区分权限/容量/上游故障，审计归因困难 | 审计/trace 保留受控分类、耗时与授权查询 ID 关联 | ↑ | SC-02、SC-03 |
| P3 运维方 | `mysql` 协议连接不确定实际引擎，故障窗口与重启难关联 | 连接能力与健康证据可见，按连接统计与重启事件可关联 | ↑ | SC-04、SC-05 |
| P4 管理层 | 现场问题无法作答「是不是升级回归」 | Phase 0 取证协议给出可复核的归因路径与证据边界 | ↑ | SC-01 |

## 6. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none（沿用「失败解释」「责任方」「下一步」「追踪编号」「工具调用数」等既有术语；新增内部机器枚举 `upstreamCategory` 及其候选值 `upstream_timeout`／`upstream_cancelled`／`upstream_unavailable`／`engine_error`／`unknown` 仅作为机器字段，展示时加 `translate="no"`/`notranslate` 防御）。

## 7. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v0.1-draft | 2026-12-20 | 首稿起草（S1）：基于 2026-12-18 现场复测与仓库现状，冻结 Phase 0 取证先行门、MCP/审计上游错误细分、按连接观测、连接能力披露与 SC-01–SC-06；未改运行代码，待独立评审、终稿确权与开发授权。 |
