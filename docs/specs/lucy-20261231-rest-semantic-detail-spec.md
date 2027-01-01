# 受治理原始明细单次查询 功能合同

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec／v0.1 |
| 撰写日期 | 2026-12-31 |
| 稳定 ID | REQ-0385 · [需求正文](../backlog/entries/REQ-0385-rest-semantic-detail.md) |
| 目标版本 | —（0.48.0 候选） · [2027-01-02 规划](../backlog/README.md#plan-046-0102) |
| 阶段 | S1 |
| 状态 | S1｜范围拆分已批准，修订稿待独立复审，尚未授权开发，UAT NOT RUN |
| 授权边界 | 2026-12-31 委托人批准按用户结果拆分和调整 0.46.0 范围。仅修订文档及三台账，未授权开发、运行验证、发布或交付。 |
| 夹具档／复用 | 普通功能最低 `2C/4Gi`、lean，F3 小批自建。仅新增执行器与 MCP 争用专项用 `2C/4Gi`、target-3m，先 check、复用卷，资源不足不重灌。 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §1、§3 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · 治理面 §5 · AR-02 · AR-03 · AR-05 · ADJ-004 · ADJ-005 |
| 配对计划 | [Plan](../plans/lucy-20261231-rest-semantic-detail-plan.md) · [拆分与迁移](../roadmap/lucy-20261229-rest-semantic-api-roadmap.md) · [LUS-003](../stories/LUS-003-programmatic-data-consumption.md) |
| 验收 | [UAT-SUITE-REST-SEMANTIC-DETAIL](../qa/uat/suites/rest-semantic-detail/suite.md) · [判据](../qa/uat/suites/rest-semantic-detail/cases.md) · [夹具](../qa/uat/suites/rest-semantic-detail/fixtures.md) |

## 产品取舍

任务：财务核查一组异常订单时，需要两笔投影相同的原始行仍可区分。可控范围内核查不应要求来源能做稳定分页。

取舍：不提供明细分页或取全保证，不要求 F6。

可验证结果：合法单次查询不丢行，粒度不可证时停止，截断不得视作全量。若局部核查本身无用，重新评估独立交付。

## 架构边界与证据

[LUS-003](../stories/LUS-003-programmatic-data-consumption.md) 的步骤 05、07（J3 与单次恢复）。已有 [REQ-0267](../backlog/entries/REQ-0267-mysql-detail-duplicate-preservation.md) 提供两列与五列均为 12 行的原行反例。真实局部核查需求频率待证。

本项增量基于 [REQ-0198 指标与通用治理合同](../specs/lucy-20261206-governed-semantic-data-api-spec.md) §2–§5。同一 `POST /api/v1/data/query`，只在显式 split＋完整 WAL、保护与权威代次可证时可用。仅扩展请求与响应 schema，不新增端点、MCP 工具、管理页面或导航。旧指标及原 MCP 保持可用。签发协议不赋予新数据权，沿用 data_query_run、完整授权分支、字段暴露、Row Policy、发布权威、Q4 限额、双协议共享容量和发送屏障。禁止跨角色拼权、原生 SQL、写入、修改 KTX 和越权降级。

每次请求均复用 0198 §3 的完整顺序。粗限流后持久化 received，验身份、协议和当前授权，保留原始过滤，在上游分派前完成护栏、熔断、原子租约与 request_admitted 持久化。按实际执行结算，拒绝退未执行预算。MySQL 提交走 commitGuard，持久化 response_prepared 后再验证撤权与版本，记真实交付终态。断连取消，失败无行、无游标、无敏感日志。

按已启用能力生成 OpenAPI 3.1，Python、Java 同版示例分别校验真实返回、`meta` 与错误分支。老服务不支持新增形状时客户端须明确停止，不能自动改用弱约束查询。每次上线或退回都跑旧版客户端对照。

## 闭口层级

- 层级：功能合同
- 本条承诺：财务核查一组异常订单时，需要两笔投影相同的原始行仍可区分。可控范围内核查不应要求来源能做稳定分页。合法单次查询不丢行，粒度不可证时停止，截断不得视作全量。若局部核查本身无用，重新评估独立交付。
- 本条出口：DTL-01–05，覆盖两端、分段、重复投影、受限拒绝与可用恢复。按配套用例逐端核实，独立 SQL、同权纯 MCP、审计、撤权和适用专项 MIP 均须留证。
- 不在本条出口：不提供明细分页或取全保证，不要求 F6。不含实际发报、跨源联邦、生产交付或版本组合取证。
- 上线关系：本条收口不表示可上线。

## 受影响画像

| 画像 | 变更前 | 变更后 | 判定 | 依据 | 补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 指标异常需另走 MCP 核单 | 一次获准查询可核对真实原行，报告不变 | 问数 ↑／报告 ＝ | DTL-01、02 | — |
| P2 治理方 | 已有字段和行策略 | 沿同一授权分支校验投影与内部依赖 | 语义 ＝／授权 ＝ | DTL-02、03 | — |
| P3 运维方 | 指标负载 | 新增原行读取与容量观察 | 交付运维 ↓／运行观察 ＝ | DTL-04、05 | 单独退回指标合同，保留 MCP 与撤销记录（DTL-05） |
| P4 管理层 | 无法直接核对重复投影 | 可识别折叠与截断，业务收益待证 | 口径质量 ↑／业务结果 ＝ | DTL-01、04 | — |

按最差子面 P1、P2、P4 为 ＝，P3 为 ↓，提交产品复核。合法主路径须在明细被拒时仍能完成指标及原 MCP 查询（DTL-02、05）。

## 请求与响应

继承 0198 §2.4 的严格对象、来源限定字段、过滤、分段、排序和单次有效上限 C。与原指标输入互斥。

| 形状 | 输入与执行 |
|---|---|
| 单次明细 | 显式 `mode:"detail"`，省略 `measures`，非空且不重复的 `dimensions` 必填，只允许单一语义源。可选上述过滤、分段、排序与 `limit`。复用 MCP 真明细规划，普通 MySQL 按物理行读取，语义执行路径要求可信粒度与 `grain_row_projection`，对内部展开字段同样执行授权，按请求顺序仅输出请求列，去掉辅助行键和技术计数。无法证明真明细时拒绝，不得用聚合模拟明细、隐式去重或回退裸 SQL。 |

```json
{"connectionId":"sales","mode":"detail","dimensions":[{"field":"orders.region"}],"limit":100}
```

**验证原行。** 先按 [REQ-0183](lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) 在同一已发布视图解析来源、展开字段与粒度，校验完整授权分支后再交给现有执行器。普通 MySQL 使用现有受控明细适配，禁止新建直连或自拼 SQL 路径。KTX 分支若依赖技术计数，须在裁剪前逐行证明计数为 1。发生 [REQ-0299](lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md) 的行折叠或无法证明时，REST 整页拒绝 `422 DETAIL_UNAVAILABLE`，不复制行补数，MCP 保留原披露行为。

普通 MySQL 仅走已发布单表适配器。非空 segments 走可信 KTX 粒度投影，禁止删分段回退。复合可信粒度可单查。无稳定键、无物理主键或缺分页声明不单独阻断单查。仍禁止 `page`、`offset`、`cursor`，目录不宣告 `paging`。不支持的形状返回 400 INVALID_QUERY_CONTRACT，权限不足 403。拒绝查询时不得泄露隐藏列或底层错误。

沿用 0198 D4 查询信封及 `meta`，不返回 `data.page`。按请求列序交付，保留 NULL、类型、行重数，剔除辅助字段。行数上限、字节与限时取实际更紧值，普通 MySQL 原始结果最多 8 MiB。触顶无法证尽置 `truncated=true` 并提示缩小范围，只作局部核查。字节超限报 413，禁止发残包或标记已对账。

## 核心流程（伪代码）

```text
进入 0198 §3，严格区分 aggregate 与 detail
若 detail 带 measures、跨源、空投影、page 或非法字段，按形状或权限拒绝
在同一生效快照解析投影、依赖、分段及完整授权分支
按 originalUserFilters 运行 REQ-0208，再检查熔断、共享容量、持久准入
若符合普通 MySQL 单表且无分段，按受控物理行路径执行并复验 commitGuard
否则要求可信粒度，保留分段及原行域，用 KTX 执行
若技术计数不为 1 或原行不可证，整次拒绝 422 DETAIL_UNAVAILABLE
逐列裁剪并披露截断，按 0198 §3 准备、发送前重验、记录终态并结算
失败只允许修正后重新单查，禁止以聚合或复制行替代
```

## 验收标准

| ID | 必做验收 |
|---|---|
| DTL-01 | F3 两列与五列均为 12 行，两笔同地区保持两行。与授权 SQL 逐列逐重数比较，含 NULL、类型、顺序，回归原 MCP |
| DTL-02 | 非空分段可信 KTX 正例、复合粒度、折叠与无粒度 422、隐藏字段与仅汇总身份 403。无稳定键合法单查成交，纠正后恢复。拒绝不得影响原指标 |
| DTL-03 | 非法形状、原过滤 require 拒绝零分派与退账、补正成交、warn 披露及 off 对照，按既有发布快照与行策略执行 |
| DTL-04 | 两类身份上限、超字节、超时、撤权、取消和三处持久化故障逐一留证。首两处失败零分派，准备失败零释放。验证提交屏障、无错误全量交付 |
| DTL-05 | 两端 DTO、指标客户端前向兼容、回退至 0198、按协议归因与 MIP。按套件测新增单查争用，原 MCP 保持 |

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 无新增界面术语。沿用「语义数据 API」「接入协议」，保留技术字段和错误码原文。
