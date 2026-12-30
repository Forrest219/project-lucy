# REST Semantic API 排期与合同核对

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Roadmap / v0.4，2026-12-30 |
| 状态 | S1｜0.46 核心排期与接口协调草案。配对功能 Spec v1.4 已完成 S2 终审。 |
| 授权边界 | 仅按[委托人 B0 裁定](../backlog/README.md#req0198-b0)复审与合入文档。未授权开线、开发、实测或发布。 |
| 需求 | [REQ-0198](../backlog/entries/REQ-0198-governed-semantic-data-api.md) · [Spec v1.4](../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [Plan v1.4](../plans/lucy-20261206-governed-semantic-data-api-plan.md) |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](lucy-20261212-product-architecture-framework.md) §1、§3、§5 |
| 架构对齐 | AR-02 · AR-03 · AR-04 · AR-05 · MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · 治理面 §5 · ADJ-004 · ADJ-005 |

**2026-12-29 委托人已将 REQ-0198 Phase 1 从 W3 弹性目标调整为 0.46 核心功能。** 开线前优先解决独立数据面前置及共享资源分配。已冻结的查询、无度量明细与受控分页共同验收。只完成指标查询不能关闭 Phase 1。

## 产品取舍

任务：定时报表作业仅凭服务地址和已开通的 Agent Bearer 发现可用指标、获取汇总并逐页核查明细。Python 和 Java 均无需维护 MCP 会话，原 MCP 客户端继续使用同一口径。

取舍：复用既有治理与执行路径，保留三个只读端点。先解决程序能否独立完成任务、哪些表能翻页、是否影响交互问数。暂不合并上游 API 接入、异步导出、固定业务端点或厚 SDK。

可验证结果：两个客户端在同一权限下完成目录、指标、真明细和多页对账。撤权后旧游标不得返数，合法身份仍能重开，纯 MCP 并行查询满足 SC-06。实际验收以 Spec §6 为准。

## 从业务任务决定顺序

[LUS-003](../stories/LUS-003-programmatic-data-consumption.md) 衔接 [REQ-0198](../backlog/entries/REQ-0198-governed-semantic-data-api.md) 与[用例 A01–A08](../qa/uat/suites/rest-semantic-api/cases.md)。2026-12-29 的核心裁定取代历史路线图中的弹性安排。

| 阶段 | 用户结果和取舍 | 决定依据 |
|---|---|---|
| 0.46 核心 · 01–04 | Python、Java 从业务问题找到授权目录第二批的同名目标，读已发布口径，按渠道对上日报 | A01–02。仅返回字段和类型无法独立首查，v1.2 增补列表续查和语义角色。按业务日说明辨别同名度量，口径版本变化须重新确认。缺定义权时拒绝，纯 MCP 仍可用 |
| 0.46 核心 · 05–06 | 明细保留重数，合格来源免手写分片。受限时能区分局部核对与完整交付 | A03–04。按 §5 实际任务决定是否需要扩键，不能用静态样本证明快照 |
| 0.46 核心 · 07–08 | 失效时暂缓并显式重开，退款缺批不发日报，恢复可复核 | A05–08。完整性和独立渠道控制数由已授权上游按不可变批次提供，示例作业消费，原 MCP 与管理面回归 |
| 后续待证 | BIGINT、文本／复合键、时限与运维成本按任务损失排序。快照和异步导出单独评估 | 无真实样本不推算收益。若主要任务无法完成，先回 REQ-0198 复审，不能用示例成功代替 |
| 0.50 规划 | 多方复用同一版本的固定业务端点 | 另立 Phase 2 合同，依赖 CertifiedQueryContract 与 Canary。上游 API 接入、Moz 加工和托管看板均独立验收 |

## 1. 版本评审议程

| 时间 | 负责人角色 | 要作的决定与记录 |
|---|---|---|
| 开线前 | 产品与版本负责人 | 核对 §2 的直接依赖与 §3 的人周余量。实际样本待证，优先追溯 MySQL 批量对账，不以模拟发报代表现场。 |
| 同轮，开发授权前 | 架构、权限与数据面负责人 | 逐项决定 §2 的目录、令牌、配额与审计兼容方案。分页以 §5 的代表性表清单判断 v1.4 能否满足目标任务。若改变协议或前置，先修订 REQ-0198 Spec／Plan 并独立复审。 |
| 若获 S3 授权，首个开发批次 | API 与治理负责人 | 在真实部署上先打通签发、协议隔离、目录和一次指标查询，证明受限身份、撤权、审计和纯 MCP 均按合同生效。 |
| 后续开发和验收批次 | 查询与测试负责人 | 补齐真明细与分页，联测 Python／Java、混合负载与原客户端。按 SC-01–16 逐项留证，按已登记套件回填测试台和三台账。 |
| 0.50 规划复核 | 产品与语义治理负责人 | 检查 CertifiedQueryContract、Canary 和版本治理后另立固化端点合同。Phase 1 不自动顺延到 0.50，也无需等 Phase 2。 |

上述时间以版本事件为准。[原路线图](lucy-20261206-ai-accuracy-flywheel-roadmap.md)保留 REQ-0199 的 W1 第一顺位，本议程不替它改期。版本归属见[需求台勘误](../backlog/README.md#scope-errata-20261228)。列入核心不代表已开线。

## 2. 开发前要解决的差异

| 议题 | 现有证据 | 建议决定与反例 |
|---|---|---|
| **独立数据面前置尚未证实** | [0171](../specs/lucy-20261202-control-data-plane-decoupling-spec.md)仅 §5／§6 收口，[测试台](../qa/uat/INDEX.md)保留 CDP 整包失败。显式 split＋WAL 与普通升级分开核实 | 按 [Spec §5](../specs/lucy-20261206-governed-semantic-data-api-spec.md#phase1-dependencies)核对分进程部署、权威读写、连续代次、撤权与容量隔离。原五道闸仍各自跟踪。控制面重启时合法查询持续，未确认的权限不能被用来返回数据 |
| **程序能否从目录独立构造首个请求** | 0198 v1.1 §2.4 的定向目录写有 `fields:[{field,type}]`，查询要求度量、维度和分段语义键。未明确 type 能否区分业务角色及大目录如何发现后续来源。[注册表](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) 区分目录浏览与定义读取，[指标绑定](../specs/lucy-20261211-metric-binding-mcp-spec.md) 另管认证口径。 | 用只知道服务地址和凭据的客户端作对照，目标源放在首批目录以外。明确如何识别可查度量、合法维度、过滤操作与分段。v1.2 §2.4 已补定义和授权续查，用 SC-15 验证。仅目录权不得顺带读取字段，断链指标不能自动执行。 |
| **凭据生命周期** | [0311](../specs/lucy-20261224-req0311-user-self-service-portal-spec.md) 的个人签发面向 MCP，[0283](../specs/lucy-20261214-token-mcp-config-download-spec.md) 提供 MCP 配置下载。0198 允许仅 REST、仅 MCP 或双协议。 | 管理签发按 0198 Spec §2 的协议约束。门户不自动开通 REST。复核代签、续期、配置覆写、吊销与个人页回显。仅 REST 凭据不能获得误导性的 MCP 下载说明，存量 Token 不得静默扩权。 |
| **同步查询和异步导出可能争用同一额度** | [0318](../specs/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-spec.md) 允许显式或按开关转异步，设交互与批量池。0198 规定整包 JSON、独立并发和逐页限流。两者对 429 定义不同，[0319](../specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md) 另管重载。 | 明确 REST 同步请求不得被全局开关静默改为 202。列清每种请求占用哪些共享槽位、哪层返回 429 和 Retry-After，区分重载 503。本期验证同步续页和 MCP 并发与取消释放。0318 顺延，导出联验留待后续。 |
| **审计与既有问数统计** | [0127](../specs/lucy-20261129-audit-evidence-chain-a1-spec.md) 未覆盖 REST 分面，[0296](../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md) 限制审计查询开销。0198 D7 要求单独归因。 | 同一身份用两种协议各跑一次，核对查询、拒绝、翻页和授权版本。REST 不能计入 MCP 轮次，失败不记成交，历史记录不全量重写，日志不得包含令牌、游标或原始行。 |

以上为静态核对和待决项。沿用[架构裁定](../governance/arch-decisions.md)的能力与别名边界。接口冲突由相应合同负责人按框架 §5 处理，此处未新增 MCP 工具、权限、导航或已批准的运行规则。

## 3. 容量与交付顺序

按[容量规则](../governance/spec-and-ledger-governance.md)核对[需求台](../backlog/README.md#neutral-046)，0.46 共 6 项独立功能 Spec。0198 是唯一功能阻断项，其余为 0143、0199、030-098、0179、0116。超过 5 项提示线，优先收口在途项。0311 和 0318 顺延至 0.47～0.48 评估，0207 只修复验证，均不计本版交付。

| 建议顺序 | 现有任务 | 工作量初估 | 本批退出条件 |
|---|---|---:|---|
| 1. 协议和治理 | T1–T4 | 2.3 人周 | 目录与指标查询共用授权、撤权和审计，限流隔离有正反证据 |
| 2. 明细与分页 | T7、T8 | 1.5 人周 | 行重数正确，静态集合续页无重漏，动态源明确逐页一致性，失效可恢复 |
| 3. 客户端与验收 | T5、T6 | 1.5 人周 | OpenAPI 无漂移，两种语言、混压、前台签发与纯 MCP 回归有证据 |
| 贯穿以上三批的增量 | T9 | 8–13 人日，无法复用目录能力另加 3–5 人日 | 独立首查、同名消歧、缺批暂缓和恢复均可复演 |

T1–T8 合计 5.3 人周。按[实施计划](../plans/lucy-20261206-governed-semantic-data-api-plan.md)计入 T9 后，复用目录能力时共 6.9–7.9 人周，无法复用时共 7.5–8.9 人周。预留 8＋1 人周，实际余量待核。新键型、默认迁移、独立导出及底座返工另估。容量不足须重提裁定，不删除明细或分页。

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

## 5. 分页适用性专项

沿用 v1.1 的单列有符号 INT32、已发布主键与物理键一致、部署稳定键声明、15 分钟绝对有效期和逐页读取。**当前没有证据证明这个范围能覆盖目标业务表。** 在首轮范围评审时按实际任务收集脱敏表结构和读取规模，分别记录需要多页的任务数、具备资格的任务数、拒绝原因与人工分片成本。没有样本时不推算客户覆盖率。A04 的 F6 至少一项经确认的多页任务必须在实际约束下按期对账成功，否则不得关闭核心分页。

| 代表任务 | v1.4 预期 | 建议复核 |
|---|---|---|
| 整数主键订单，10,500 行，200 行一页 | 合格时 53 次请求，末页 100 行 | 对照[双语言手动分片](../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)与独立 SQL。另测限流、慢查询和游标到期后的恢复，不能把估算当实测。 |
| BIGINT／雪花 ID | 不具备分页资格 | 优先验证超过 JavaScript 安全整数的值能否在存储、JSON、客户端与续页比较中无损往返。 |
| 字符串订单号、UUID | 不具备分页资格 | 验证源端排序与续页谓词一致，覆盖大小写、前导零、尾空格和边界相等值。 |
| 日期与门店组成复合键 | 不具备分页资格 | 验证整键唯一、非空、同前缀续页、跨日与多列权限。参考 0237，分别验证每个执行器。 |
| 未声明稳定键、源方不能保证不可变 | 不开放分页，单查另判 | 评估能否随既有语义发布维护声明、同步撤销，比较运维成本和失效窗口。不能用唯一性替代稳定性。 |

若目标批处理任务无法在允许的键型与有效期内完成，优先重审同一 REQ 的适用范围和估时。无明确需求的类型不据合成例扩项。静态数据漏重、撤权后继续返数、纯 MCP 原路径退化均应退回。

## 6. 核对范围与状态

2026-12-30 依[增量复审](../reviews/2026-12-30-req0198-b0-contract-review.md)更新排期和前置。下列为 12 月 29 日原专项稿核查记录。

当时按 `origin/main @ 21e5b9b0a` 复核。与初查相比主干只更新 0.45 发布资料。新增[故事](../stories/README.md)、[夹具和任务样本](../qa/uat/suites/rest-semantic-api/fixtures.md)、[增量复审](../reviews/2026-12-29-req0198-jtbd-review.md)，实际覆盖和测试结果待取证。下列为初查记录。

基线为 `origin/main @ 05c2a5c58` 加本工作区 REQ-0198 v1.1 文档。对 `docs/specs/*spec.md` 与 `webui/docs/*spec.md` 共 520 份受跟踪文档做文本筛查。OpenAPI、REST、API 数据源、异步导出及内部抽取命中 48 份。另查专用路径、语义数据 API、REQ-0198 和固化端点关键词，命中 0198、0207 与[总纲登记规范](../specs/lucy-20261228-core-standards-spec.md)。以上按命中文件计，集合有重叠。按实际接口和依赖复核上表所列合同。

[管理端路由](../../webui/server/index.ts)已注册 Admin OpenAPI。[MCP 代理](../../webui/server/proxy/mcp-proxy.ts)有独立入口。在 `webui/server`、`webui/src`、`webui/config` 的运行文件中未找到 0198 专用路径或配额配置。需核对[启动脚本](../../scripts/runtime/docker-entrypoint.sh)与[独立进程配置](../../deploy/compose/docker-compose.demo.split.yml)的实际生效条件，不能仅据 7879 端口判定进程隔离。[系统手册 §4.6](../SYSTEM_HANDBOOK.md)保留现状，交付时再更新开发者指引、OpenAPI 和签发示例。[三轮复审](../reviews/2026-12-29-req0198-ksxc-adversarial-review.md)补充定义绑定、业务交付条件与代表性任务。此次仅做文档和源码静态核对，未运行查询、压力测试或 UAT。
