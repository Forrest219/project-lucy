# Lucy 运行路径的重复计算与读取治理 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy 运行路径的重复计算与读取治理 |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Codex |
| 委托人 | xingchen |
| 基于材料 | [配对 Spec](../specs/lucy-20261202-runtime-work-deduplication-spec.md)；[REQ-0171 实施计划](lucy-20261202-control-data-plane-decoupling-plan.md)；[REQ-0172 实施计划](lucy-20261202-wide-role-cartesian-elimination-plan.md)；[v0.1 草案评审](../reviews/2026-12-03-req0173-v01-spec-review.md) |
| 适用范围 | 0.40 运行路径去冗余、同镜像验证与既有合同回归 |
| 输出位置 | docs/plans/lucy-20261202-runtime-work-deduplication-plan.md |
| 稳定 ID | REQ-0173 |
| 状态 | S4｜实现已落地，待验收（v1.0，[Codex CLI 独立终审](../reviews/2026-12-03-req0173-v1-final-review.md)）。后端／脚本静态代码与独立 CR（[S4-B0](../reviews/2026-12-05-s4-b0-static-code-review.md)、[CR-T5b](../reviews/2026-12-05-s4-b2-t5b-static-cr.md)）已 PASS；WebUI／Docker／统一验证后置；≠ UAT PASS；≠ 功能合同收口；≠ 可上线。 |
| 授权边界 | 按[总实施计划](lucy-20261203-v040-architecture-integration-plan.md)在 `lucy-v0.40` 实施和验收，KSXC CLI 分任务开发，Codex 审查与监督。 |
| 验收 | [UAT 套件](../qa/uat/suites/runtime-work-deduplication/suite.md) · [执行用例](../qa/uat/suites/runtime-work-deduplication/cases.md)，覆盖 Day-0 与 SC-01 至 SC-08 |

## 目标

沿用 Lucy 现有 MCP 与 WebUI 入口，消除规模下的同代重复构建、重复读取、逐项全量扫描及重复数据库访问。用按代次共享的目录、按请求共享的解析结果及真实对照固定正确性和性能边界。

## 开工前置

配对 Spec 完成终稿确权并取得开发授权后，在 `lucy-v0.40` 独立工作树和 REQ-0171 隔离 Docker 项目推进。复用已有隔离镜像、端口、数据卷与测试身份，沿用本机 KSXC 分任务和逐项审查方式。同机正式跑次与开发分时。

各任务开工前冻结 Git SHA、镜像摘要、已集成的 171／172 变更、夹具、资源档、冷暖条件与固定请求。基线与候选应只有当次受测的 173 增量。遇到共享代码或目录证据，先在任务表记录单一文件负责人、已审查接口和基线，串行合入。T01 复用 172 B-2 的发布证据合同及现有发布基线／按摘要读取入口，记录实际共用的生产模块。没有成套可验证证据的场景照常验严格重验分支，共享构建的正式分项挂具体 `BLOCKED`。不以 171／172 的整套完成作为开工门槛。

按 [候选能力矩阵](../qa/uat/suites/runtime-work-deduplication/suite.md#候选能力矩阵) 预检每个构建。正式候选须具备 RWD-D0 所需写能力和本轮分项实际使用的 WebUI／API／MCP 入口。当前只读分进程校准候选仅收集可达读路径的探索证据，不能替代正式候选。T07 和 T08 的 Ops 场景分别点验两项工具、正式 Role 的精确连接授权以及所有者签发的测试凭据。隔离卷可沿用满足 REQ-0161 合同的既有 Role 或当期正式种子。分进程候选须验证每项工具公共 MCP 到控制面实际落盘及回执，入口缺失按涉及用例逐项记 `BLOCKED`，可写兼容载体的独立证据单列。

## 实施顺序

| 工作单元 | 依赖及修改入口 | 验证与集成出口 |
|---|---|---|
| T00 基线复现 | 跑 RWD-R0，冻结配对档、操作与独立时钟。记录源码筛查的实际计数、200 Schema 两类真实源和 500 Agent 审计窗口的配对基线 | 留存原始证据、源端完整计数和监测配置。缺失的真实源或样本按具体分项登记 |
| T01 MCP 问数护栏 | `webui/server/proxy/query-guardrails.ts`、`source-ambiguity.ts`、`mcp-proxy.ts`。复用 172 B-2 已验证发布证明，绑定 171 激活与撤权围栏，分别接入普通加载和恢复后严格重验 | SC-01。兼容载体／WAL，20/20 同代冷调用，合法重试、跨 Schema 和连接同名、发布指针先换但终态未确认、持久与激活回执分离、在途撤权、取消及旧代迟到。真实纯 MCP 通过 |
| T02 语义依赖解析 | `webui/server/semantic-identity.ts` 及 `publish-impact.ts` 等调用方。阶段内复用规范路径和解析或失败事实，锁内按当前证据核验 | SC-02。每阶段共享 Manifest 的读取与解析尝试分别计数，测试闭包、共享 Overlay 冲突、改盘、坏文件、删除和跨 Schema |
| T03 MCP 目录描述 | `webui/server/proxy/source-descriptions.ts`。冻结原回退和归因金样本，健康与损坏 Overlay 都走同一次反向索引 | SC-03。200 个健康 Overlay、损坏分支均零全扫，真实 `lucy_catalog` 的描述、范围和提示等价 |
| T04 启用表页面 | `webui/src/pages/connections/TableWhitelist.tsx` 和 `webui/src/lib/enabled-table-identity.ts`。复用既有规范化和运行回执，用集合一次应用批量操作 | SC-04。1,500／3,000 规模计数，SQL Server 名称、异常目录、反选、确认保存和前台证据；承接 REQ-0158／0162 |
| T05 外部目录 | `webui/server/live-catalog.ts`、`catalog-show.ts` 及连接页既有刷新入口。接入单连接、探测绝对截止、当前轮次回执及旧请求取消，保留队列代次隔离 | SC-05。健康真实源与同源慢基线配对，1 次直连返回 200 Schema 完整计数；前台点击到结果或重试反馈上限 185 秒。验证清理、晚到隔离、缓存与合法重试 |
| T06 使用概况完整明细 | `webui/server/admin/governance-observability.ts`。完整 API 与排行分路，冻结窗口、Default Usage Call 行量与分布 | SC-06。500 Agent、至少 40 个冷响应，验证精确 P95、冷耗时与事件循环门、同窗审计写和排行零 P95 SQL |
| T07 Ops 批量 | `webui/server/ops/ops-ktx-batch.ts`、`ops-source-batch.ts`。计划、执行及恢复以各自的当前输入复用并计数，组内目标走索引 | SC-07。两种真实 MCP 入口分别验证授权、漂移、一次写入、重放、组内恢复和分组审计 |
| T08 局部并压验收 | T01–T07 与通过 Day-0 的同一基线／候选。用 RWD-08 固定 173 的治理和问数负载 | SC-08。受影响操作正确、纯 MCP 成交、回执收敛与相对性能各自判定。最终镜像与 REQ-0171／0172 可交叉关联跑次 |

首批为 T01–T04，第二批为 T05–T07。不同任务复用现有自动化的正常入口，专项计数和负控绑各自阶段。权限和问数的回归结论通过后再合并任务，最后统一构建候选。

## 验收

每个改后镜像重建成功并核验摘要后，先按 RWD-D0 做约 5–10 分钟的前台浏览器和纯 MCP 快验。保留规模，在干净写窗加一张表或一个 MCP 工具并确认保存，检查保存回执、运行态和纯 MCP 问数，并跑受影响入口最短合法路径。Day-0 判定后再启动长时间或高频验证。

按 [cases.md](../qa/uat/suites/runtime-work-deduplication/cases.md) 执行 RWD-R0、RWD-D0 与 RWD-01 至 RWD-08。分时使用同一规模与输入。浏览器在各页采导航到关键内容可用和动作到结果可见，API 单列。外部目录按入队、探测起跑、关闭连接和结果到达记时。完整 API 按固定审计窗口分布统计冷响应、稳定性与并发审计提交。正式证据写入具名跑次，按用例登记 PASS、FAIL 或 BLOCKED。

## 浏览器验证

- 路由：/publish/workbench、/connections/enabled-tables、/connections、/admin/usage
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32、E33、E34、E35、E36
- 证据：未执行

## 完成定义

在 `2C/2Gi` 隔离 `target-3m` 栈通过 Day-0 与 SC-01 至 SC-08，各任务原始计数、功能对照、前台时钟和纯 MCP 证据齐全。`4C/8Gi` 探索单列。共享最终候选时，在测试台关联 171／172 和发布取证的具名跑次。171 的系统故障窗和高压吞吐门由 171 或相应发布取证判定。

## 风险

- 目录换代交错时，旧构建可能覆盖新值。对照订阅撤权、生成中发布、旧代迟到和取消后重试。
- 共享文件解析可能吞掉损坏状态或偏离发布基线。保留阶段内校验、提交前新事实与恢复审计，验证共享 Overlay 和磁盘变更。
- 大表索引可能把不同的别名合并，P95 SQL 可能增加 SQLite 临时排序。以身份、别名和顺序等价拦截前者，以冷响应回退门、事件循环门、执行计划、RSS 和并发审计检测后者。
- 外部目录的一次总截止会约束慢源。保留空队列健康源的全量成功测量，并分别验证排队、超时、权限、超限和配置换代，确认合法重试可达。
