# Lucy v0.50 指标校验门禁与审计回流飞轮 Spec（Spec 04）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（v0.50 指标清单套件 4/4） |
| 稳定 ID | REQ-0243（[需求正文](../backlog/entries/REQ-0243-metric-flywheel-evals-and-feedback.md)） |
| 配对 Plan | 尚未起草；不借用 0.42 三条 Plan 充当本条施工计划 |
| 版本 | v0.1-draft |
| 日期 | 2026-12-11 |
| 阶段 | S1 |
| 状态 | S1｜Spec 草案已落盘，待评审与委托人确权；未授权开发（P2 / v0.51 预留） |
| 目标版本 | v0.50.0（P2 飞轮闭环，可平滑顺延至 v0.51） |
| 前置依赖 | Spec 01（Schema）、Spec 02（WebUI）、Spec 03（巡检与 MCP 旁路） |
| 实施主体 | Lucy：离线/异步桥接脚本与只读建议接口（对接 `config/evals/`、`webui/server/audit/` 与 Apache Ossie/OSI 导出）。零侵入在线查数链路 |
| 授权边界 | 2026-12-11 委托人授权完成 v0.50 Spec 套件设计落盘；未获终稿确权与开发授权前禁止修改运行代码 |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「Spec 落位规则」；[`lucy-20261014-safe-log-to-quality-eval-spec.md`](lucy-20261014-safe-log-to-quality-eval-spec.md) |

## 2026-12-12 文档落位说明

本草案从独立分支导回正式路径，仅保持指标套件链接完整。目标版本仍为 v0.50.0，阶段仍为 S1，未发放新授权。本批 0.42 仅推进 REQ-0240–0242；本条缺配对 Plan、终稿评审与开发授权，不列入 0.42 测试套件的完成分母。

## 闭口层级

- 层级：功能合同
- 本条承诺：将指标清单与 Lucy 既有的 `config/evals/` 回归门禁、`webui/server/audit/` 问答审计日志以及开放标准 [Apache Ossie (OSI)](https://ossie.apache.org/) 异步打通，实现“高频问答发现缺口 → 生成候选草稿 → 人工认证 → Verified Queries 回归门禁 → 开放标准导出”的数据飞轮，且全程离线/异步运行，零侵入在线查数主路径。
- 本条出口：SC-01–SC-08 自动化单测与离线夹具验证（覆盖 `verified_queries` 关联校验、审计日志离线聚类出候选草稿、人审转草稿不自动认证、OSI YAML 导出结构校验）；`lint:spec-docs` 通过。
- 不在本条出口：在线实时自动写入或自动认证指标（必须经人工确认）、自动修改 `semantic-layer/` 表结构、对接第三方 BI 平台（Power BI/Tableau）的推送连接器。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) and inherits Spec 01–03 terminology.

New terms:

- Verified Query Reference：协议字段 `verified_queries`，中文主称「指标校验问法」。挂载在指标条目上的典型业务提问及其关联的 `config/evals/` 回归用例 ID。
- Audit Metric Candidate：中文主称「审计候选指标」。从脱敏问答审计日志中离线聚类出的高频未命中业务词建议，仅供治理方人工采纳转为 `draft`，严禁自动 `certified`。
- OSI Export Bundle：中文主称「OSI 语义导出包」。将 Lucy `metrics/*.yaml` 与所引用 `semantic-layer/*.yaml` 合并导出为供应商中立 Apache Ossie (OSI) YAML 的只读产物。

Forbidden:

- 把「审计候选指标」称为「自动学习指标」或允许机器跳过人工审核直接标为 `certified`。
- 把离线分析脚本塞进在线 MCP 请求处理周期。

## 1. 飞轮闭环架构（异步解耦）

借鉴 Snowflake Verified Queries 与 Databricks Genie One“建模知识 + 习得知识”思路，本 Spec 通过三条纯异步管道闭环，绝不拖慢在线 MCP 查数：

1. **指标 → `evals/`（口径防漂移门禁）**：
   - 每个 `certified` + `bound` 指标可挂载 1–3 条 `verified_queries`（`question` + 可选 `eval_case_id`）。
   - 提供只读校验命令（如 `npm run metrics:verify-evals`）：检查 `eval_case_id` 是否真实存在于 `config/evals/`，并在 WebUI 指标详情展示最近一次关联 eval 用例的通过状态（只读复用既有 eval 结果文件）。
   - 支持从指标条目一键导出符合 `config/evals/` 格式的用例骨架模板到 `inbox/`（或指定套件草稿），降低治理方手写回归用例的成本。
2. **`audit/` → 指标清单（需求自动回流）**：
   - 新增离线分析脚本（或手动触发的受控任务），仅读取已落盘的脱敏问答审计记录（遵循 `lucy-20261014-safe-log-to-quality-eval-spec.md` 脱敏边界，不读取原始敏感业务数据行）。
   - 筛选规则：统计近 N 天高频出现、但在当次问询中未命中任何 `certified` 指标或 `caliber_binding` 的业务提问短语，按频次排序生成候选建议快照（存临时分析区，不直接写 `config/metrics/`）。
   - WebUI 指标清单页可选展示「待补充建议（N）」抽屉：治理方点击「采纳为草稿」后，才预填 Spec 02 的轻量表单，经人工确认保存为 `draft`；点击「忽略」则记入黑名单避免重复打扰。
3. **Lucy 指标清单 → Apache Ossie (OSI)（零锁死导出）**：
   - 提供只读转换器 `exportMetricsToOsiYaml(contentPaths, domain?)`，将 `certified` + `bound` 指标连同其所引用的 `semantic-layer/` 表定义（`source`、`columns`、`joins`）编译为标准 [Apache Ossie (OSI)](https://ossie.apache.org/) YAML：
     - `binding.source` + 对应 overlay → OSI `datasets[]`（含 `primary_key`、`fields`）与 `relationships[]`；
     - 指标条目 → OSI `metrics[]`（`name`、`description`、`datatype`、`expression.sql`、`ai_context`）；
     - Lucy 特有治理字段（`governance.owner`、`verified_queries`）放入 OSI `custom_extensions.lucy`，不污染标准核心块。

## 2. 核心流程（伪代码）

```text
# ---- 1. Evals 关联校验 ----
function verifyMetricEvalLinks(contentPaths):
  metrics = loadMetricCatalog(contentPaths)
  evalIndex = indexEvalCasesReadOnly(contentPaths.evals)
  report = []
  for m in metrics:
    for vq in m.verified_queries ?? []:
      if vq.eval_case_id:
        status = evalIndex.has(vq.eval_case_id) ? "linked" : "missing_eval_case"
        report.push({ metricId: m.id, evalCaseId: vq.eval_case_id, status })
  return report

# ---- 2. 审计日志离线候选发现（绝不自动认证）----
function discoverMetricCandidatesFromAudit(auditStore, contentPaths, windowDays = 30):
  certifiedTerms = collectNormalizedMetricTerms(loadCertifiedMetrics(contentPaths))
  turns = auditStore.readSanitizedInquirySummaries(windowDays)   # 仅读脱敏问法摘要
  counts = countUncoveredBusinessPhrases(turns, certifiedTerms)
  return topK(counts, 20).map(item => ({
    suggestedName: item.phrase,
    frequency: item.count,
    sampleQuestions: item.redactedSamples.slice(0, 3),
    targetStatus: "draft"                                        # 强制人工采纳为草稿
  }))

# ---- 3. Apache Ossie (OSI) 只读导出 ----
function exportMetricsToOsiYaml(contentPaths, domainFilter?):
  metrics = loadMetricCatalog(contentPaths).filter(m =>
    m.governance.status == "certified" and m.binding?.status == "bound"
  )
  referencedSources = unique(metrics.map(m => [m.binding.connection, m.binding.source]))
  overlays = readSemanticLayerOverlaysReadOnly(contentPaths, referencedSources)
  osiModel = buildOsiDocument(overlays, metrics)
  return stringifyYamlNoAliasesDeterministic(osiModel)
```

## 3. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数高频缺口依赖人工口头反馈给治理方；在线路径独立 | 在线查数路径零延迟影响；高频缺口更快进入指标认证与回归保护 | ↑ | SC-03、SC-07（零修改在线查数热路径） | — |
| P2 治理方 | 需要人工猜测该补哪些指标、手写回归用例 | 可直接从审计建议一键转草稿，并查看指标关联的 `evals/` 回归覆盖状态 | ↑ | SC-01–SC-04 | — |
| P3 运维方 | 离线导出与审计扫描需保证不拖垮在线服务与不泄密 | 全部任务为离线/按需只读运行，严格基于脱敏摘要，无在线性能抖动 | ＝ | SC-05、SC-07 | — |
| P4 管理层 | 难以评估指标资产是否被持续回归保护及是否被平台锁定 | 可量化指标的 `verified_queries` 覆盖率，并随时导出厂商中立的 OSI YAML 资产 | ↑ | SC-01、SC-06 | — |

## 4. 验收与完成定义（SC-01–SC-08）

基于 Docker lean 夹具与自动化单测执行：

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | `verifyMetricEvalLinks` 准确识别有效 `eval_case_id` 与缺失用例（`missing_eval_case`），不修改 `config/evals/` | 单测 |
| SC-02 | 一键导出 eval 用例骨架符合 `config/evals/` 既有格式规范，可直接被 eval 运行器识别 | 单测 |
| SC-03 | 离线审计发现脚本仅读取脱敏问法摘要，过滤已覆盖 `certified` 指标词，稳定输出候选列表 | 单测 |
| SC-04 | 候选建议采纳路径只能生成 `draft` 指标草稿，任何路径均不得自动产生 `certified` 状态 | 单测 |
| SC-05 | 脱敏边界测试：原始查询结果行、Token、密钥与未脱敏字段绝不出现在候选建议产物中 | 安全单测 |
| SC-06 | OSI 导出器输出的 YAML 无 alias，包含标准 `datasets`、`metrics`（含 `expression.sql`/`datatype`/`ai_context`）与 `custom_extensions.lucy` | 单测 |
| SC-07 | 本 Spec 差分不修改在线 MCP `lucy_query` 热路径与 ACL 裁决逻辑 | 差分检查 |
| SC-08 | `lint:spec-docs` 通过 | 门禁 |

## 5. 变更记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-11 | 初版草案落盘：确立 `evals/` 回归桥接、脱敏审计日志候选发现与 Apache Ossie (OSI) 只读导出契约 |
