# REQ-0198 · 受治理语义数据 API v1.4 独立评审

## 一、结论

**REVISE，建议修订至 v1.5 后独立复审，暂不进入 S3。** 保留 Phase 1 作为 0.46 唯一功能发版阻断项。产品方向、明细与分页范围、纯 MCP 兼容要求及按直接依赖核验的原则成立。对 [B0 复审](2026-12-30-req0198-b0-contract-review.md) 的“文档阻断项 0”结论保留意见。

四项问题会使实现者对同一请求作出不同处理，建议在开发授权前解决。其余六项涉及验收判据、实施路径和现值登记。下文 P1／P2／P3 表示本次发现的严重度，需求优先级仍为 P1。

| 分级 | 数量 | 范围 |
|---|---:|---|
| P1 阻断 | 4 | F01 协议持久化、F02 审计时序、F03 大表护栏、F04 身份预算 |
| P2 重要 | 4 | F05 生效语义版本、F06 性能判定、F07 分段明细、F08 签发交互 |
| P3 文档 | 2 | F09 开线现值、F10 夹具登记 |

**当前登记仍为 S2、UAT NOT RUN、F6 待证。** 本报告只记录评审意见，不撤销既有确权，不改变 B0 四项裁定，不授予开发、实测、发布或交付权限。

## 二、审阅基线与限制

| 项目 | 基线 |
|---|---|
| 日期与评审人 | 2026-12-31，Codex 独立静态评审 |
| Git | 远端 [main @ 1d3c45955](https://github.com/Forrest219/project-lucy/commit/1d3c459558996f587a4633163a663f5afda1b3b0)，内容核对与文档检查均使用同提交的干净工作区。默认工作区当时落后 72 个提交 |
| 文件版本 | [#334](https://github.com/Forrest219/project-lucy/pull/334) 合入 v1.4，合同提交 `83c6fe555`。[#349](https://github.com/Forrest219/project-lucy/pull/349) 开启 0.46.0 Preview |
| 功能套件 | [需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md) · [Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [Plan](../plans/lucy-20261206-governed-semantic-data-api-plan.md) · [LUS-003](../stories/LUS-003-programmatic-data-consumption.md) · [Roadmap](../roadmap/lucy-20261229-rest-semantic-api-roadmap.md) |
| 验收套件 | [Suite](../qa/uat/suites/rest-semantic-api/suite.md) · [Cases](../qa/uat/suites/rest-semantic-api/cases.md) · [Fixtures](../qa/uat/suites/rest-semantic-api/fixtures.md) · [验证面登记](../qa/uat/suite-faces.json#L2189-L2200) |
| 评审依据 | [开发总纲](../governance/DEVELOPMENT.md#core-standards) · [Spec 与台账治理](../governance/spec-and-ledger-governance.md#L446-L455) · [愿景 §1、§5、§6](../governance/vision.md) · [架构框架 §1、§3、§5](../roadmap/lucy-20261212-product-architecture-framework.md) · [架构裁定账](../governance/arch-decisions.md#L15-L16) · [设计系统](../../webui/docs/design-system/README.md) |

范围以 [B0 勘误](../backlog/README.md#req0198-b0) 为准。引用行号均对应上述 Git 基线。主干尚未发现 0198 专用运行入口，源码用于核对拟复用的接口和已有义务。下列风险没有作为已复现的运行缺陷登记。未访问客户实例，未启动 Docker、浏览器、双语言客户端、压测或产品 UAT。

## 三、发现列表

### F01 · P1 · 协议属性缺少 WAL 权威存储与恢复合同

[Spec D2](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L156) 在 `access.yaml users[].tokens[]` 上描述 `protocols`，而 [§5](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L337-L339) 仅支持显式 split＋WAL。两者之间缺少持久化与恢复映射。

- [wal-joint-rows.ts:108–111](../../webui/server/access-store/wal-joint-rows.ts#L108-L111) 只列展示元数据，[291–302](../../webui/server/access-store/wal-joint-rows.ts#L291-L302) 拒绝未登记属性。[wal-document.ts:97–109](../../webui/server/access-store/wal-document.ts#L97-L109) 从 WAL 行重建凭据配置。
- [tokens.ts:915–993](../../webui/server/admin/tokens.ts#L915-L993) 的签发请求摘要和持久化载荷均未含协议，已区分运行未确认、首次提交和重放。协议集合会改变可用入口，需要参与请求身份判定。

**修订与复验**　T1 明确协议的权威字段、旧记录缺省、规范化、请求摘要、运行快照和回退读取规则。SC-02／07、A07 补同请求重放、同操作变更协议、提交后 ACK 未确认、续期、Agent 保存、迁移、备份恢复、重启与停用 REST。核对重放不重复签发或交付明文，原 MCP 继续可用，REST 专用凭据始终保持原协议归属。

### F02 · P1 · 查询执行前缺少入口和准入持久化步骤

[Spec §3:264–305](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L264-L305) 在查询后调用 `auditBeforeReleaseOrFailClosed`，OpenAPI 分支先记成功再进入发送屏障。D7 的通道列与统计过滤无法单独说明执行前的持久化、发送失败和重启恢复。

[审计合同 §5](../specs/lucy-20261020-v2p5-audit-increment-spec.md#L191-L224) 要求接收或准入记录写入失败时不得分派。主干 [mcp-proxy.ts:17092–17130](../../webui/server/proxy/mcp-proxy.ts#L17092-L17130) 分配操作身份并写入接收事实，[17188–17212](../../webui/server/proxy/mcp-proxy.ts#L17188-L17212) 将准入与响应准备纳入同一操作。[audit.ts:244–260](../../webui/server/proxy/audit.ts#L244-L260) 明确单独的 `outcome=ok` 不证明执行成功。

**修订与复验**　T2／T4／T8 将入口身份、`received`、授权及准入、`request_admitted`、执行、`response_prepared`、发送前复核、交付终态按顺序写入伪代码。区分鉴权前粗限流汇总、认证失败和已受理请求。SC-05／09／13、A05／07 逐项注入故障。

| 故障点 | 断言 |
|---|---|
| received 或 admitted 失败 | 分别验证零上游分派、零明细执行 |
| prepared 失败 | 不释放结果，保留已发生的执行事实 |
| 准备后撤权或写出中断 | 撤权不交付，断连不记完整送达，OpenAPI 同查终态 |
| 重启或终态追加失败 | 可关联同一操作、解释未闭合记录，不盲目重执行业务 |

### F03 · P1 · 缺少大表查询护栏和连接级隔离的继承规则

[REQ-0208 D1–D4](../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md#L66-L69) 规定按原始用户过滤条件检查必选列，再执行连接熔断与容量准入。[mcp-proxy.ts:14890–14932](../../webui/server/proxy/mcp-proxy.ts#L14890-L14932) 使用 `originalUserFilters`，缺条件时退还问询准入预算。[query-guard.ts:270–299](../../webui/server/proxy/query-guard.ts#L270-L299) 区分关闭、提示和强制模式。0198 的查询规划与用例未明确继承这些行为。

**修订与复验**　T2／T3／T7／T8 明确检查顺序、REST 错误与修正提示、共享执行槽和退账边界。SC-03／06／13、A01／05／08 分别验指标、单次明细和续页。缺必选条件时零上游执行，行策略及续页下界不代替用户条件。补齐后原身份成交，warn 模式保留结果与提示。慢连接故障时，健康连接及合法 MCP 仍能查询并在恢复后复验。

### F04 · P1 · REST 配额与既有身份预算缺少共同判据

[Spec D1](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L155) 和 [Q4](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L384) 固定了协议侧初值，§2.4 已取各层有效行上限的最小值。相同 Agent 跨协议并发、目录续查、重复请求、超时和取消时，其余预算如何共同结算仍未写清。

主干 [query-limit-policy.ts:3–40](../../webui/server/proxy/query-limit-policy.ts#L3-L40) 的 interactive／integration 默认行上限分别为 1,000／10,000。[question-experience.ts:12–22](../../webui/server/proxy/question-experience.ts#L12-L22) 的默认问询和元数据次数为 60／200。[mcp-proxy.ts:12264–12309](../../webui/server/proxy/mcp-proxy.ts#L12264-L12309) 对 integration 另有豁免和影子计量。F4 共 53 页，叠加重试后需要可确定的耗尽与恢复行为。

**修订与复验**　T3／T8／T9 明列协议限频、共享 Token／Agent／连接／全局容量、问询预算适用性、目录与定义预算、字节和内存限额、超时起点及释放时点。SC-06／08／13、A04／05／08 用两类身份、双协议同窗请求和恢复对照检查扣减、退账、拒绝码与合法成交。改变既有预算语义的取舍按架构框架 §5 裁定。

### F05 · P2 · 生效语义版本缺少权威映射

[Spec §2.4:199](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L199) 要求 `semanticVersion` 唯一对应实际生效定义。[publish-authority.ts:195–219](../../webui/server/publish-authority.ts#L195-L219) 提供 generation、attemptId、releaseId、manifestDigest 和 servingGenerationId 等证据，[418–440](../../webui/server/publish-authority.ts#L418-L440) 排除仅靠 sourceMapVersion、权限版本或缓存认定发布。

**修订与复验**　T9 指定版本生产者、映射与内容覆盖范围，保证目录、执行和响应证明来自同一生效视图。SC-04／12／15、A01／02 加入发布已提交但未激活、查询期间换版、回退和同版本改定义的真实发布验证。若需改变发布权威，重估 [Plan:70](../plans/lucy-20261206-governed-semantic-data-api-plan.md#L70) 的 1–2 人日。

### F06 · P2 · SC-06 混压退化阈值缺少统一计算方法

[SC-06](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L358) 和 [Plan:97](../plans/lucy-20261206-governed-semantic-data-api-plan.md#L97) 已规定同窗压力和 20% 门槛。尚未在主干运行代码及脚本定位到直接对应的 KTX 队列深度采样实现。队列统计量、零基线、缺测样本及连接异常的判断方式仍不明确。

**修订与复验**　T3／T6、A08 明确采样点、窗口、频率、统计量、单位、配对条件及零基线规则。保留 20% 门槛与源库连接单列观察，缺测时不得判通过。按 [规模基线 §1.3](../qa/uat/scale-baseline.md#L126-L128) 分列 2C/2Gi 专项结果与 2C/4Gi 正式门禁，保留首败和恢复样本。

### F07 · P2 · 带分段的明细及续页缺少执行路径判定

[Spec:201–225](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L201-L225) 允许明细携带分段，并要求续页保留原谓词。[plain-mysql-detail-compile.ts:143–147](../../webui/server/proxy/plain-mysql-detail-compile.ts#L143-L147) 排除非空 segments，[published-plain-mysql-detail.ts:145–148](../../webui/server/proxy/published-plain-mysql-detail.ts#L145-L148) 返回 not_applicable。该适配器还在 [394–411](../../webui/server/proxy/published-plain-mysql-detail.ts#L394-L411) 复核交付条件。能否经其他语义执行路径维持逐行性和稳定顺序仍需证明。

**修订与复验**　T7／T8、SC-10–14、A03–05 分列普通 MySQL、带分段的 MySQL、KTX 可信粒度及不可证明粒度四种情况。逐项说明单查与分页的执行器、资格、拒绝码和恢复路径。补真实分段跨页正例与独立 SQL 对照，验证不丢分段、不折叠、不漏重。不能证明时诚实拒绝，保留合法单查与原 MCP 披露。

### F08 · P2 · 两处凭据列表与签发部分成功态覆盖不足

[交互合同:387–432](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L387-L432) 将部分成交标为不适用，并重点修改 Agent 详情。实际 [Tokens.tsx:461–469](../../webui/src/pages/admin/Tokens.tsx#L461-L469) 与 [AgentDetail.tsx:1650–1651](../../webui/src/pages/admin/AgentDetail.tsx#L1650-L1651) 都显示“最近 MCP 访问”。[NewToken.tsx:373–408](../../webui/src/pages/admin/NewToken.tsx#L373-L408) 有凭据生成但无法生成 MCP 配置的状态。[tokens.ts:884–898](../../webui/server/admin/tokens.ts#L884-L898) 的管理端配置生成依赖 MCP Endpoint。

**修订与复验**　T1／T6、A07 覆盖未启用 REST、仅 REST 且 MCP 地址不可用、双协议部分配置不可生成以及持久提交后运行未确认。按[术语规范](../../webui/docs/00-product-terminology-standard.md#L621-L622) 统一两页时间字段与协议标签，保持访问和业务使用的区别。保留现有导航，前台浏览器操作计时与 API 计时分列。

### F09 · P3 · 版本开线现值已变更

[发版记录](../releases/v0.46.0.json#L9-L12) 和[版本索引](../releases/README.md#L30) 已登记 Preview 开发中。[范围单:7–11](../releases/v0.46.0-scope.md#L7-L11) 同时保留待开线与开发中表述。Spec:13、Plan:10／45、Roadmap:39–45 仍有早期时点的文字。

**修订与复验**　保留原批准时间和授权边界，按版本治理规则在适用的现值入口或关联勘误标明 #349 已开线。版本开线与 0198 待 S3 授权分别登记。

### F10 · P3 · fixtures.md 缺少独立的档位和复用说明

[落盘清单第 23 条](../governance/spec-and-ledger-governance.md#L402) 要求 Spec、Plan 和 fixtures.md 均登记。前两者及 suite.md 已说明，[夹具文件](../qa/uat/suites/rest-semantic-api/fixtures.md#L1-L11) 尚缺该项。

**修订与复验**　F1–F5 默认 lean 小批量自建，F6 按确认任务保留原条件复建，A08 按 target-3m 先 check 并复用已有卷。区分数据水位和资源限额失败，按[档位规则](../qa/uat/scale-baseline.md#L15-L30)复核。

## 四、未发现问题与保留项

**方向和范围。** [愿景 §1](../governance/vision.md#L47-L49) 与 [§5](../governance/vision.md#L261-L264) 支持双模消费和共享治理。核对框架 v1.0、权限总纲 v1.0、治理面 v1.1 与 MCP v0.10-draft 的 ADJ-004／005 批准范围，未发现以草稿替代裁定。认可三端点、协议与数据授权分开、原 MCP 兼容、不新增 MCP 工具或导航、Phase 2 另立合同。

**明细与业务交付。** 保留有符号 INT32 单键、已发布主键与物理元数据及稳定声明三重核对、size+1 预读、最后交付键定位、逐页重验、15 分钟绝对期限与重启失效。动态源明确 live 边界。保留双语言独立首查、同名口径消歧、重复行核对、缺批与真零区分、独立渠道控制数以及失效弃批。读到末页不足以证明业务日完整。

**四画像复核。** 按[画像五问](../governance/user-personas.md#L226-L234)及 [Spec:89–100](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L89-L100) 核对，四类均涉及，未发现漏列画像。

| 画像 | 原有路径与拟议变化 | 最差子面及补偿 |
|---|---|---|
| P1 问数方 | 从 MCP 手工分片扩展到程序续读，原报告面不变 | 问数 ↑，报告 ＝，整体 ＝。SC-01／06／14–16 回归 |
| P2 治理方 | 从 MCP 凭据签发扩展到协议选择与只读识别 | ↑。F01、F08 需闭合，SC-02／07 复验 |
| P3 运维方 | 增加稳定键声明、部署及配额维护，新增分通道观察 | 交付运维 ↓，观察 ↑，整体 ↓。显式启用时声明不合格仅关闭对应分页，保留合法单查和 MCP，修正部署后重开。SC-11／12／14 |
| P4 管理层 | 从分散核对扩展到同口径复核和统一追溯 | ↑ 为设计预期，SC-04／09／16 验证，实际收益待证 |

P3 触发产品级复核。默认部署保持旧主路径，显式启用时有补偿设计，按合同可接受。实测若合法用户在同部署下无法恢复，退回复核。

## 五、补充验证与前置证据

### 评审时已执行的检查

以下为原审阅基线的检查结果，覆盖文档结构及登记。产品验收仍为 NOT RUN。

| 检查 | 结果 |
|---|---|
| `npm run lint:spec-suite` | 通过。UAT verdict 保留 36 项历史告警，anti-greenwash 无新增违规 |
| `npm run lint:inventory-stage` | 通过 |
| `lint:e2e-ledger`（随 spec-suite 执行） | 240 行，违规 0 |
| `npm run lint:version` | 通过，0.46.0 |
| Spec、Plan、Roadmap 分别执行 `node scripts/lint-spec-docs.mjs --file` | 三份均通过 |
| 产品运行、浏览器、双语言、专项 MIP 与全套 UAT | 未执行，未评 |

[需求台](../backlog/README.md#L267)、Spec 头部、[测试台](../qa/uat/INDEX.md#L90)及[勾连表](../governance/e2e-ledger.md#L43)的阶段和测试结论一致。共享授权、预算、响应提交属于高风险路径，保留已登记的受影响场景专项 MIP。

### 分阶段核对

| 检查点 | 已有证据与缺口 | 处置 |
|---|---|---|
| 开工前 | [三档恢复实测](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-split-profiles/report.md#L7-L32) 覆盖 split、WAL 只读和 Role 描述写入，完整 WAL 写档仅在清理时使用 | 在同一受支持配置核对进程隔离、Role 索引、WAL 权威读写、UDS 连续代次及保护确认、撤权发送屏障。核准资源并另获 S3 |
| 集成前 | [0171](../qa/uat/INDEX.md#L182) 局部 S5，CDP 整套 FAIL。[0143](../qa/uat/INDEX.md#L205) 为 S4，AWL 整套 FAIL | 按 [Spec §5](../specs/lucy-20261206-governed-semantic-data-api-spec.md#L331-L339) 核 CDP-01／04／07／08、同窗合法 MCP、写入与恢复。保留 171-F，不追加 0143 整套 S5、默认迁移或 Join Graph 为统一开工前置 |
| T9 复用 | [0252 目录补修](../qa/uat/INDEX.md#L65) 已更新为 PASS WITH FINDINGS。[catalog-page.ts:31–76](../../webui/server/proxy/catalog-page.ts#L31-L76) 位置容量 4,096，默认期限 300 秒 | 复核 REST 授权、排序及绑定。A01 验外层仍有效而内层过期或被淘汰，不返回伪末页，合法用户可重开 |
| 功能收口 | [F6](../qa/uat/suites/rest-semantic-api/fixtures.md#L17-L35) 已确认任务 0 项，覆盖率未知。F4 的 10,500 行为合成对照 | 建议 S3 前先做资格调查。正式执行缺样本记 BLOCKED，已核准任务无一按期成功记 FAIL。至少同一项真实任务保持原键型、权限和规模，两端均按时逐键无差异 |
| 资源 | [Plan:65–76](../plans/lucy-20261206-governed-semantic-data-api-plan.md#L65-L76) 估算复用时 6.9–7.9 人周，无法复用时 7.5–8.9 人周 | 8＋1 人周为规划预留，实际余量待核。发布权威或底座返工另估 |

## 六、建议推进顺序

1. 架构、权限与数据面负责人先闭合 F01–F04。让同一个输入在签发、准入、执行、发送与失败恢复各阶段都有可判定的结果。
2. 发布、查询、WebUI 和测试负责人补 F05–F08，明确执行分支、采样方法和双端恢复证据。
3. 文档负责人处理 F09–F10，保留 SC-01–16、A01–08、E1–32 和历次失败记录，新增断言可用子项或追加编号。
4. 版本负责人汇总同配置证据和实际容量，产品及源负责人追踪 F6。完成修订后独立复审，再决定是否申请 S3。F6 实测成功仍按既有裁定在功能收口时核验。

本次仅落盘独立评审报告。未修改合同、台账或运行代码。
