# REQ-0357 受限目录中按业务问题发现授权候选来源

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0357 |
| 类型 | 需求 |
| 优先级 | P0（v0.45.1），不入既有核心分母 |
| 版本交接 | [本次批准](../../releases/v0.45.1-scope.md#decision) · [作者与发现联验](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#author-joint)。沿用原 SC，区分作者漏词、筛选遗漏、页内用途截断及宿主预览损失。 |
| 阶段 | S3｜开发授权已获得 |
| 目标版本 | v0.45.1 |
| 独立终审 | [专题终审与阻断项复核](../../reviews/2026-12-29-agent-inquiry-v0451-s2-independent-review.md) · 2026-12-29 |
| 配套文档 | [Spec](../../specs/lucy-20261229-business-source-discovery-spec.md) · [Plan](../../plans/lucy-20261229-business-source-discovery-plan.md) · [UAT](../../qa/uat/suites/req0357-business-source-discovery/suite.md) · NOT RUN |
| 授权边界 | 2026-12-29 委托人指定 v0.45.1 为发布目标，已完成专题独立终审。委托人本次授权启动 REQ-0357，推进到 S3，仅限已授权来源的显式检索页内描述分配，未授权运行验收。 |

## 来源与背景

- 任务：用户在纯 MCP 里只说渠道短名和「最新采购折扣」，希望无需提供表名即可找到适用口径。源自 [LUCY-056 脱敏案例](REQ-0223-data-qa-regression-gate.md#lucy-056)，调用 1–3、9–14。
- 证据：255 个来源中 66 个描述完整、94 个截断、95 个缺失。台账排第 4 且有描述，两张服务视图排第 243、249，描述均截断为空。指标搜索无命中。用户点名后两者都可读。目录分配和客户端预览都可能影响选择，未证明任一因素单独致错。
- 决定：继续。完整目录已用满描述预算。对照同会话读取的三份来源定义，完整问词只存在于其中一份。现有参数声明和缓存路径不能证明定向筛选已生效。只冻结有已授权关键词依据且前置可用时的候选呈现。后续验证方式如下。固定身份、语义、模型、原问和响应预算，用同一目录的不同顺序核对候选可见性，再单独对照宿主预览与完整回包。若已有发现路径能稳定找到两类候选且仅补业务说明即可恢复，转配置治理。

## 任务与依据

消费侧 Agent 依据[愿景](../../governance/vision.md) §1、§5、§6 和[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) §2–3，在当前可见来源内发现业务用途。沿用既有授权、审计和明示来源直查路径。

## 期望方向（非实现承诺）

- 在相同响应预算下，按问题找出有区分度的候选用途、粒度与时间含义，能区分描述缺失与预算截断。目录靠后的相关来源也有可达路径。
- 正例：同义问题可找到合同调度与台账两个不同用途，指定台账时仍可直接查询。反例：限权角色无法通过候选名、摘要、数量或提示推知不可见来源，未命中认证指标不推断无数据。

## 非目标与边界

[REQ-030-023](../../specs/lucy-20261107-catalog-business-semantics-spec.md) 首期按名称排序，明确将检索入参及相关排序留作后续（§4.1、D7、O1），[REQ-0227](REQ-0227-bilingual-zh-en-retrieval-recall.md) 管中英召回。这里关注问句相关来源在预算内是否可发现。业务选择留给 [REQ-CAL-001](../../plans/lucy-20261116-post-030-dual-caliber-selection-concept-pool.md#req-cal-001同名异域收入双口径选择试点-mvp-概念)。不扩大权限、不硬编码客户表名、不预定新增工具或排序算法。

## 专题分工

[前置缺口与解除条件](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#catalog-prereq) · [0252 原合同对照](../../reviews/2026-12-29-req0252-catalog-contract-gap-review.md)。三项由同版 [0252 目录补修](../../specs/lucy-20261229-catalog-filter-and-cursor-spec.md) 承接。第一批候选 ff60df1db 经[V0 独立复核](../../reviews/2026-12-29-req0252-v0-independent-review.md)已解除目录技术阻断。未含补修的主干基线仍不满足。同分支已复现页内用途说明缺失，本次进入 S3。保留空参目录及单源直查。批量读取单独复核，不阻断本项。

先核 [REQ-0252](REQ-0252-mcp-tool-registry-and-compatibility.md) 的工具声明与筛选分页。筛选参数可用后，再看同预算内能否发现适用来源。找到来源后，值歧义交 [REQ-0359](REQ-0359-dimension-value-discovery.md)，用户目标是否被结果覆盖交 [REQ-0358](REQ-0358-nonempty-result-coverage.md)。

[本条边界](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r357) · [联合验证 V1 及共用反例](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation) · [Comate 20525](REQ-0223-data-qa-regression-gate.md#comate-20525) · [KSCC LUCY-056](REQ-0223-data-qa-regression-gate.md#lucy-056) · [常青需求池](../README.md) · [台账勾连](../../governance/e2e-ledger.md)

## S3 开发记录

[255 项回归](../../../webui/server/__tests__/catalog-purpose-page.test.ts)证明，完整词已命中时，末项说明仍可能被前项挤掉。交换实际位置后仍有用途缺失。保留原筛选和分页，按[实施记录](../../plans/lucy-20261229-business-source-discovery-plan.md)仅调整本页预算。无共同词、同义词未发布及客户端预览裁剪均不由此改动补齐。
