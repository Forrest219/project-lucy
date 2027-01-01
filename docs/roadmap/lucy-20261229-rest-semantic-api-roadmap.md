# REST Semantic API 排期与合同核对

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Roadmap / v0.7，2027-01-01 |
| 状态 | S1｜范围拆分已批准，0198 v1.7 已获 S3 开发授权，0385、0386 待复审（S1） |
| 授权边界 | 2026-12-31 委托人批准按用户结果拆分和调整 0.46.0 范围。2027-01-01 委托人批准推进 REQ-0198 至 S3 开发阶段；REQ-0385、REQ-0386 仍未授权开发、运行验证、发布或交付。 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §1、§3 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · 治理面 §5 · AR-02 · AR-03 · AR-05 · ADJ-004 · ADJ-005 |

## 产品取舍

任务：让维护者和财务逐步从指标复用走到原行核查、再到跨页对账。

取舍：先交付独立可用的指标合同。单次原行不等多页样本，分页对账在真实任务资格核实后再定排期。

可验证结果：即使停止下一项，已交付的两端客户端仍能在同一权限内完成本项任务，失败后仍有合法恢复路径。

## 1. 交付决定

根据[需求台勘误](../backlog/README.md#req0198-split)，[LUS-003](../stories/LUS-003-programmatic-data-consumption.md) 串起三份可独立停止和验收的合同。首项成功后，即便后两项不交付，用户也能独立核准指标。单次原行也不依赖任何分页任务。0.46.0 已开线，六项独立功能 Spec 计数不变，唯一功能阻断项为 REQ-0198 的指标接入。另五项及既有 Wave 4a、0143、171-F 的独立责任不变。后两项不自动挂车，0.50 固化语义端点仍另立合同。

| 稳定 ID | 功能合同 | 目标版本 | 独立制品 |
|---|---|---|---|
| REQ-0198 | 受治理语义指标 API · v1.7 | v0.46.0 | [正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md) · [Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [Plan](../plans/lucy-20261206-governed-semantic-data-api-plan.md) · [UAT](../qa/uat/suites/rest-semantic-api/suite.md) |
| REQ-0385 | 受治理原始明细单次查询 · v0.1 | — | [正文](../backlog/entries/REQ-0385-rest-semantic-detail.md) · [Spec](../specs/lucy-20261231-rest-semantic-detail-spec.md) · [Plan](../plans/lucy-20261231-rest-semantic-detail-plan.md) · [UAT](../qa/uat/suites/rest-semantic-detail/suite.md) |
| REQ-0386 | 受控明细分页与批量对账 · v0.1 | — | [正文](../backlog/entries/REQ-0386-rest-semantic-paging.md) · [Spec](../specs/lucy-20261231-rest-semantic-paging-spec.md) · [Plan](../plans/lucy-20261231-rest-semantic-paging-plan.md) · [UAT](../qa/uat/suites/rest-semantic-paging/suite.md) |

| 用户结果 | 首次独立验收 | 停止或恢复 | 规划估算 |
|---|---|---|---|
| J1、J2、J6 · 能核对日报 | Python／Java 从题面、地址和凭据找到目录次批目标，按渠道核对 950→870 元 | 缺批暂缓，真零有独立证明，误选口径可恢复。没有明细权和稳定键仍可用 | 34–46 人日（v1.7 重估），若目录能力不能复用另加 3–5 人日 |
| J3 · 能核一小批原行 | 两列与五列均保留 12 行，非空分段按可信语义路径验证 | 截断只作局部核查，无声明仍能读，退回后原指标继续 | 6–10 人日 |
| J4 · 能免手写边界对账 | 静态集逐键核验，F6 真实任务在业务时限内双端完成 | 失效弃批，移除 page 后仍可单查。无合格任务只暂停此项 | 11–16 人日，不含外部样本等待或扩键 |

J5 持续运行由各自请求承担。三个版本均随功能提供能用的 OpenAPI、两端样例与恢复指引，分别验真实返回、服务端失败、合法恢复及纯 MCP。首批以首查独立性和误发判定价值，第二批以局部原行可核性判定，第三批核手写分片、维护成本和按期完成。无差异不宣称节省，历史合成跑次不证明用户覆盖率。交付给谁、可用部署和获取样例的渠道须在各项开工前核实。

## 2. 从原 v1.5 整包迁移

0198 v1.7 在迁移表之外增加 A06.3 精确金额与 A08.4 控制面高压，仅属首批。以下人力口径沿用拆分估算，新增工作开工前复估。

原 v1.4 S2 与[增量审阅](../reviews/2026-12-30-req0198-b0-contract-review.md)仅作历史。v1.5 是[综合评审](../reviews/2026-12-31-req0198-v1.4-consolidated-review.md)后的拆分前修订稿。内部 A／B／C 顺序由上表替代。新旧均无本功能运行 PASS。以下按断言归属，A 编号仅在一个套件保留，其他模式以新子项验证。

| 原验收 | 唯一主责和差异承接 |
|---|---|
| SC-01–09、15 | 0198 签发、目录、指标、发布证明、授权、隔离、审计、双端与 E1–E36。单次新增路径 DTL-02–05，跨页新增路径 PAG-02–05 |
| SC-10 | 0385 DTL-01–04 原行与分段。0386 PAG-01 另证分页有序前缀 |
| SC-11、13 | 0386 PAG-01–06 稳定键、动态性、预算及 F6 |
| SC-12 | 0198 仅目录续查失效。0386 PAG-03 独立验证明细游标 |
| SC-14 | 0385 DTL-05 验单查双端兼容，0386 PAG-03、05 验分页双端重开和回退 |
| SC-16 | 0198 日报示例与换证，0385 DTL-04 单查触顶停止，0386 PAG-03、06 丢弃旧批与全量对账 |

| 原子项 | 主责 | 跨模式增量 |
|---|---|---|
| A01.1, A01.2, A01.3, A01.4, A02.1, A02.2, A02.3, A03.3, A05.4, A05.5, A06.1, A06.2, A07.1, A07.2, A07.3, A07.4, A08.1, A08.2, A08.3 | 0198 | 目录 paging 提示移 P-hint，明细 403 移 D-guard。首次发布之前拒绝未开放形状 |
| A03.1, A03.2 | 0385 | D-guard、D-stop、D-compat、D-load 追加本期护栏、故障、兼容和争用 |
| A04.1, A04.2, A04.3, A04.4, A05.1, A05.2, A05.3 | 0386 | P-hint、P-guard、P-stop、P-compat、P-load 追加提示、预算、未决中断与争用 |

T1–4 的共享能力只在 0198 定义，T7 归 0385，T8 归 0386。T9 目录和示例在第一份，跨页部分在第三份。T5、T6 每项都交付对应增量。原 B0 预留 8＋1 人周，整包旧估 8.3–10.3 或 8.9–11.3 人周，均不直接转为新工期。拆分后若全做，按三份 Plan 估算为 43–62 人日（目录不可复用 46–67），含重复回归。未核实人手和底座差异，按项复估，不能承诺总成本下降。

## 3. 依赖与回退

- 0198 只支持显式 split＋WAL。按 [Spec §5](../specs/lucy-20261206-governed-semantic-data-api-spec.md#phase1-dependencies) 核对进程、权威读写、连续授权代次、撤权与合法 MCP。0171 局部收口不替代同配置证明。0252 的目录位置失效须显式恢复，不能借用其总判定。
- 0385 只扩展明细形状。0386 只增加受控 page 和资格提示。按各自运行时 schema 发布。退回 0385 时停接 page、废止旧游标，退回 0198 时拒绝 detail。已认证不代表已授权，任何阶段均不可静默降级执行。
- 沿用受影响场景 MIP。普通任务最低 2C/4Gi、lean。0198 保留已约定的 2C/2Gi 隔离专项。新合同按[当前选型规则](../qa/uat/scale-baseline.md#new-contracts)独立选档，只有共享资源争用用例采用完整 target-3m。权限、审计与恢复留在各自合同。整版组合取证另记。

## 4. API 分工与依赖

| 调用方向或用途 | 现有合同 | 对 REQ-0198 的处理 |
|---|---|---|
| 程序向 Lucy 查数 | [0198](../specs/lucy-20261206-governed-semantic-data-api-spec.md) | 唯一对外只读语义查询合同。拟在数据面提供 `GET /api/v1/data/catalog`、`POST /api/v1/data/query`、`GET /api/v1/data/openapi.json`。三者均要开通 data_api 的凭据。 |
| 管理员配置 Lucy | [Admin API](../specs/lucy-20261103-admin-api-agent-discoverability-spec.md) · [WebUI API](../../webui/docs/03-api-spec.md) · [语义源写入](../specs/lucy-20261125-source-write-api-honesty-spec.md) | 公开的 `GET /api/openapi.json` 描述管理操作。签发协议参数需同步管理契约，不能用管理会话或写入端点查业务数据。 |
| Lucy 读取上游 API | [0207](../specs/lucy-20261227-api-source-mcp-spec.md) · [API Staging](../specs/api-staging-admission-spec.md) | 直连供 MCP 问数，Staging 约束外部同步入库。0.46 的 0207 仅专项验证，0.47 核心候选。不得隐式通过 REST 暴露直连对象，也无需等 0207 交付。 |
| 内部取数、看板和附件 | [加工空间与看板](../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) · [0201](../specs/lucy-20261206-attachment-reference-contract-spec.md) | 内部签名抽取、查看人会话和附件引用有各自边界，均不能当作第三方公共查数接口。 |
| 现有 MCP 与容量 | [代理](../../webui/docs/07-mcp-auth-proxy-spec.md) · [0119](../specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md) · [0192](../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) | 复用治理与用例，保留 MCP 原有身份分档。REST 无下游 MCP 会话，不能据此免除协议和数据权限。5000 是 API 默认上限，分页还受身份、策略、执行层及预读一行限制。 |
| 目录与行级权限 | [0200](../specs/lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md) · [0278](../specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md) · [0291](../specs/lucy-20261224-query-filter-field-validation-spec.md) · [字段暴露](../specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md) | 受限用户看得见有权字段，可在原权限内修正过滤。拒绝隐藏字段，不泄露来源与策略取值。语义发布变化后旧游标重新裁决。 |
| 明细正确性 | [0124](../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md) · [0183](../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) · [0267](../specs/lucy-20261215-mysql-detail-duplicate-preservation-spec.md) · [0299](../specs/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md) | 原始行重复仍需保留。复用 MySQL 两列／五列 12 行反例，无法证明逐行结果时 REST 明确拒绝，纯 MCP 保留原披露。 |
| 分批与取全 | [0221](../specs/lucy-20261209-mcp-row-cap-disclosure-spec.md) · [0237](../specs/lucy-20261210-hive-partition-complete-detail-retrieval-spec.md) | 批次提示、固定 Hive 读视图、REST 实时游标分别对账。可借鉴排序测试，不能继承其他入口的快照保证。 |

## 5. 分页适用性专项（仅 REQ-0386）

产品负责人收集脱敏多页任务，源负责人核准原始有符号 INT32 单列主键、物理约束、不可更新和不可复用依据、授权投影、静态集合、行数、有效上限、业务时限与独立基准。版本负责人最迟在 2027-01-07 或 REQ-0386 的 S3 决策前（取早者）汇总。当前已确认 0 项，覆盖率未知。至少一项可行才建议申请本项开发。缺证则记录补证人和期限，均不适配则比较保留 MCP、扩键、改变任务或调整版本的成本，交委托人裁定。仅暂停本项投入，资格判断不能代替双端实测。

| 代表任务 | 0386 边界 | 建议复核 |
|---|---|---|
| 整数主键订单，10,500 行，200 行一页 | 合格时 53 次请求，末页 100 行 | 对照[双语言手动分片](../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)与独立 SQL。另测限流、慢查询和游标到期后的恢复，不能把估算当实测。 |
| BIGINT／雪花 ID | 不具备分页资格 | 优先验证超过 JavaScript 安全整数的值能否在存储、JSON、客户端与续页比较中无损往返。 |
| 字符串订单号、UUID | 不具备分页资格 | 验证源端排序与续页谓词一致，覆盖大小写、前导零、尾空格和边界相等值。 |
| 日期与门店组成复合键 | 不具备分页资格 | 验证整键唯一、非空、同前缀续页、跨日与多列权限。参考 0237，分别验证每个执行器。 |
| 未声明稳定键、源方不能保证不可变 | 不开放分页，单查另判 | 评估能否随既有语义发布维护声明、同步撤销，比较运维成本和失效窗口。不能用唯一性替代稳定性。 |

其他键型均仅作后续取舍，不纳入本项实现。F4 固定 10,500 行。按 Token 满桶 15、每秒补 1 且无其他请求时，第 N 次请求仅受该桶约束的最早秒数为 max(0,N−15)。size=200／500／999／4,999 各须 C≥201／501／1,000／5,000，共 53／21／11／3 页，末页 100／500／510／502 行，最早 38／6／0／0 秒。后三档只作适用时对照。读取期间也补令牌，不把该值与查询耗时直接相加。15 分钟从首个游标签发起且不晚于声明到期。
