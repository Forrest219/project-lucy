# 语义查询 SQL 编译与独立授权 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.1 |
| 稳定 ID | REQ-0377 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（UAT PASS WITH GAP，见 [S5 收口记录](../reviews/2026-12-31-req0377-s5-closure-record.md)） |
| 独立终审 | [原审](../reviews/2026-12-31-req0377-contract-review.md) → [对抗性评审退回](../reviews/2026-12-31-req0377-adversarial-review.md) → [v1.1 复审通过](../reviews/2026-12-31-req0377-reassessment.md) |
| 日期 | 2026-12-31 |
| 目标版本 | v0.46.0 · P1 · 0.46-MCP 非核心 |
| 授权边界 | 2026-12-31 委托人批准恢复至 S2 并授权使用 Claude Code 完成 S3→S5 推进与提交。 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §3–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) |
| 架构对齐 | MCP §6.2 · MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · AR-05 |
| 设计章节 | [状态](../../webui/docs/design-system/16-patterns-states.md) · [布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [字体](../../webui/docs/design-system/03-foundations-typography.md) |
| 验收夹具 | [lean](../qa/uat/suites/query-compile/fixtures.md)，复用已有隔离卷，小批量自建 |
| 基于材料 | [原始诉求](../backlog/entries/REQ-0377-query-compile.md#来源与背景) · [0.46 裁定](../backlog/README.md#req0198-b0) |
| 验收 | [UAT-SUITE-QUERY-COMPILE](../qa/uat/suites/query-compile/suite.md) · SC-01～18 · PASS WITH GAP（[2026-12-31 跑次](../qa/uat/suites/query-compile/runs/2026-12-31-claude-docker-lean/report.md)） |
| 配对 Spec | [功能合同](../specs/lucy-20261231-query-compile-spec.md) |

## 产品取舍

任务：让消费侧业务系统按[同编号 Spec](../specs/lucy-20261231-query-compile-spec.md#产品取舍)获得可自行执行的 SQL，治理方能单独授予该能力。

取舍：优先覆盖 MJ 同一 FE 的 internal 与两个外部 Catalog。单表直接 SUM 支持等值和日期半开区间。MySQL 8.4 独立对照，保留正常查询与管理授权流程。不扩展 HTTP 数据接口。

可验证结果：在同一合成数据快照上，分别核验编译期间零业务查询、独立执行结果等价、仅编译身份无法取数和原授权问数可用。

## 目标

从角色显式授权到业务系统收到最终 SQL，证明生成、交付及外部执行各自的责任。原查询不增加编译前置调用。以下步骤均为未来实施设计。

## 开工前置

1. [现场历史证据](../reviews/2026-12-31-req0377-reassessment.md#mj-evidence)已确认 SelectDB Doris 内核与典型查询形态。S3 前核实目标执行会话的实际版本、sql_mode、时区、目录限定支持、外部身份数据范围、发布定义与一条目标请求。确认基表和策略披露许可。未核实不得把本设计当作现场验证或进入开发。
2. 对照 [REQ-0252](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md) 核实新工具显式授予、通配例外和回滚路径。复核 [REQ-0198](../backlog/entries/REQ-0198-governed-semantic-data-api.md) 的协议隔离。若与 REQ-0376 同版，检查身份摘要与实际工具集一致，不以摘要代替鉴权。
3. 文档终审结论见头部回链。S2 后另获开发授权才进入 T1。届时核对主干、独立工作树与 PR 目标，复核共享权限、查询调度差异和 MIP 级别。无导航调整。
4. 仅文档阶段执行单文件、索引、阶段和三台账校验。下列开发和 UAT 任务都未启动。

## 批次、依赖与工作量

| 批次 | 依赖及责任 | 工作与出口 | 人日 | 对应验收 |
|---|---|---|---:|---|
| T0 | 产品、架构 | 对照 MJ 样本、手工真值、容量及独立终审，明确 S3 剩余条件 | 1～2 | SC-18 |
| T1 | T0、S3 明示授权后，MCP 与权限 | 先写授权四象限、四处通配、选择器、别名与旧配置负例。接入注册表、canonical 入口、明确角色与来源判定、严格 Schema。未齐不暴露工具 | 2～3 | SC-03、04、05、10 |
| T2a | T1 后，元数据 | 将 live-tables 完整同步与 Doris 目录证据绑定，补刷新、过期及失效传播。固定三段/两段路由和分区证据。无运行时探测 | 2～3 | SC-06、13、15 |
| T2b | T2a 后，查询 | 先用实际编译桥验证可表达日期和直接 SUM，再实现双方言受限语法、AST 与预期计划全量对照、目标渲染、模式矩阵。扩展桥取消、启动期命令解析、限额和清理 | 4～6 | SC-01、02、05、08、15、16 |
| T3 | T1 后与 T2 协同，治理 | 管理 API 和 RoleDetail 来源预览确认，RoleToolGrants 分组、预设、全选。版本化记录与角色原子写，覆盖两种存储、模板、策略 PATCH、复制、导入、委托、退版预检。写者变更前关闭准入，发布与类型变化按来源使摘要失效 | 3～4 | SC-03、07、09、12、14 |
| T4 | T2、T3 后，网关与发布 | 原始报文到实际发送全程隔离。接通异步快照、单调代次、单进程同步检查及 split＋WAL 成员 ACK、控制面失联、prepared 后再检查、access_log 逐列核对及取消清理 | 3～5 | SC-04、07、08、11、14、17 |
| T5 | T4 后，验收 | 先 Day-0，再四臂真值、全部 QC、前台、兼容、MIP 与隔离退版。按门禁留存差距，禁止只用 MySQL 代验 | 3～4 | SC-01～18 |

合计 **18～27 人日**，包括设计，不含等待客户、排期和环境重建。旧 10～14.5 人日和对抗性评审的 14～18 人日未覆盖当前三种 Doris 物理路径及双部署写屏障。T2b 若无法形成合规 AST，或 T4 无法证明所有写路径参加屏障，停止启用并退回方案评审，不能改用查询执行、放宽方言判定或绕过真实客户端。

## 版本范围与依赖

委托人批准纳入 v0.46.0 的 0.46-MCP 非核心范围。[需求池增补](../backlog/README.md#req0377-scope)保持 REQ-0198 唯一功能阻断项和原 8＋1 人周预留。六项基线再增本项已超五项提示线，尚未取得可用人日，缺口按 18～27 人日独立向版本负责人核算，不能挪用 0198 或自动改期。共享写者、撤权及语义发布先协调再分批，0198 与本条不互为上线前置。

main 已由 PR #349 开线至 0.46.0。按 [REQ-0331](../governance/DEVELOPMENT.md#future-version-merge-gate) 当前目标与 base 同 minor，原报告对 0.45.1 的越版判断已过时。提交 PR 时按实际 base、head 和全部版本声明重验。仅超前时需白名单账号绑定完整 head SHA 的确认，换 head 重验。不修改受保护范围原件、产品号或开线记录。

## 验收

- T1～T4 先建立失败断言再最小实现。分开核验公开工具清单、直接调用、上游与数据库实发次数、对照账号结果、策略谓词及错误信封。不得用返回值自证零执行。
- [套件](../qa/uat/suites/query-compile/suite.md) 先在隔离 lean 环境跑 5～10 分钟 Day-0。新增工具授权、保存、纯 MCP 编译、拒绝查询、原用户查数、撤销与重授全链贯通后，再跑并发、故障及长周期对照。
- 关联[问询性能专项](../qa/uat/suites/mcp-inquiry-performance/suite.md)的权限拒绝、合法恢复、基础问数和计时预算。功能样本与专项分开，沿用专项的样本量及已接受基线。按实际差异复核，不以单次快验替代。
- 计划执行仓库文档、权限、工具注册兼容与原问数回归，以及 `npm --prefix webui run lint:design-system`。面向客户实例的验收须另行授权。

## 浏览器验证

- 路由：/admin/roles/new、/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10
- 证据：已执行（2026-12-31，Google Chrome `159.0.8154.113` 真实前台 `headless=false`，1920×1080，页面错误 0）。E1–E10 全部实测通过；导航到 `primaryReady` `93 ms`，切换编译至披露预览可交互 `139 ms`，确认保存到回读 `4453 ms`；API 耗时分列（预览 `49–120 ms`、创建 `580 ms`、PATCH 确认 `565–709 ms`、回读 `2–300 ms`）；6 张脱敏截图与逐项实测见 [2026-12-31 跑次报告](../qa/uat/suites/query-compile/runs/2026-12-31-claude-docker-lean/report.md)。

由获授权角色管理员在真实前台浏览器操作，逐元素记录入口、截图、键盘焦点、可读提示及翻译防御。即时记录导航到 primaryReady、切换工具到可交互、保存到回读的耗时，候选、保存和回读 API 耗时分列。对照纯 MCP 身份，不能借用管理员凭据完成编译。

## 风险与恢复

| 触发 | 处理与复核 |
|---|---|
| 编译桥需要访问业务库、生成多语句或依赖隐藏策略 | 停止交付该形态，保留原查询。禁止执行后提取 SQL，禁止改 KTX 源码 |
| 添加注册项导致旧角色、预设或通配扩权 | 暂停启用，核查持久化前后和所有工具投影，保留旧权限基线 |
| 撤权、发布切换、编译超时或审计故障 | 关闭交付，释放任务并复核无迟发，恢复后使用新请求 |
| 需要退版 | 先停止新编译准入，排空或取消在途任务，经现有配置写流程仅撤销新增授权及配套确认记录，核验无残留后再回旧版本。若旧版不能读取，保持停用并前向修复，不覆盖并行角色编辑。复验原查询和拒绝路径 |

## 完成定义

SC-01～18 有逐例证据，E1～E10 与实测匹配，关联专项满足适用门禁。更新需求池、Spec、Plan、索引、测试台和端到端台账。失败保留原记录和复验结果，受阻项不计通过。功能收口、版本归入、发布取证分别裁定。
