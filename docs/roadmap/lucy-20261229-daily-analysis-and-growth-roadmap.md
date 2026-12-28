# Lucy 跨版本路线图｜从一次问数到可复核的经营判断

| 元数据 | 内容 |
|---|---|
| 文档类型 | 产品路线图 · 跨版本用户任务与能力对标 |
| 版本 / 日期 | v0.1 / 2026-12-29 |
| 状态 | S0｜规划草案。建议版本未排期，既有版本以[发布索引](../releases/README.md)及[范围勘误](../backlog/README.md#scope-errata-20261228)为准 |
| 授权边界 | 本轮仅授权文档登记、关联和方案比较。未授权开发、导航变更、实际接入、部署或发布 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](lucy-20261212-product-architecture-framework.md) v1.0 · [准确率路线图](lucy-20261206-ai-accuracy-flywheel-roadmap.md) · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) |
| 架构对齐 | MCP §6.3 · AUTH-06 · AR-01 · AR-02 · AR-04 · AR-05 · AR-06 |
| 追溯 | [需求池](../backlog/README.md) · [测试台](../qa/uat/INDEX.md) · [联合计划](https://github.com/Forrest219/project-lucy/blob/621482c176639f8065d79785f316c30748321bf5/docs/roadmap/lucy-20261228-lus001-joint-iteration.md) · [能力矩阵](https://github.com/Forrest219/project-lucy/blob/c98d46c0401baddd0d2832feb3c33724164f00f4/docs/design/design-2026-12-28-growth-monetization-capability-assessment.md) |
| 对侧 | project-moz 的 `docs/roadmap.md#story-roadmap` · [S-005](https://github.com/Forrest219/project-moz/blob/b0da8996434bdbce26e716964367ef55dab2c224/docs/scenarios/s005-lucy-daily-analysis.md) · [S-006](https://github.com/Forrest219/project-moz/blob/a0ab44617fc607cc10697e61579a7210be0e63c8/docs/scenarios/s006-growth-monetization-e2e-benchmark.md) |

## 产品取舍

- 任务：经营分析师今天确认口径，次日由另一位同权限用户在新会话中据此判断经营变化。
- 取舍：保留纯 MCP 问数和人工审批，先验证每日成品复用，再扩展多源估值与看板。0.50 只验证交接、暂存与成品追溯，新增方向均待裁定。
- 可验证结果：退款缺批时暂缓净额判断，补齐后同口径复算净额减少 80 元。更换估值参数不改变原预测和历史实收。

[LUS-001](https://github.com/Forrest219/project-lucy/blob/621482c176639f8065d79785f316c30748321bf5/docs/stories/LUS-001-query-to-daily-analysis.md) 先验跨日复用，[LUS-002](https://github.com/Forrest219/project-lucy/blob/c98d46c0401baddd0d2832feb3c33724164f00f4/docs/stories/LUS-002-growth-monetization-platform.md) 再验同一份数据能否区分实收、预测和外推。两条故事都从纯 MCP 起步。托管看板是后续消费途径。

## 1. 版本安排

Lucy 负责理解问题、裁剪权限、确认用户意图、核准消费和解释结论。长期计算由 Moz 负责。下表只讨论两条故事牵引的增量，既有版本的其他工作仍按原范围。**已登记**只表示已有规划或合同，实际交付以运行与验收为准。每行的用户结果和退出条件是本路线图建议的复核方式。

| 版本与依据 | 用户得到什么 | 对应 Spec 与取舍 | 可判定的退出条件 |
|---|---|---|---|
| **[0.45.0](../releases/v0.45.0-scope.md) / 0.45.x · 沿用主线** | 今天可以独立核对净收款和获客成本 | [REQ-030-025](../specs/lucy-20261107-eval-source-selection-correctness-spec.md) 选表评测，复用 [REQ-0240](../specs/lucy-20261211-metric-catalog-schema-spec.md)、[REQ-0241](../specs/lucy-20261211-metric-webui-form-spec.md)、[REQ-0242](../specs/lucy-20261211-metric-binding-mcp-spec.md) 指标定义、维护和发现，[REQ-0253](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) 分授维护职责。建议两条故事各取一问作基线 | 在获准来源上能核对日期、单位、区域与分项。禁用加工后仍能首问。选表正确不能代替数值核对 |
| **0.46 · 已登记方向** | 看清取数范围，减少关联后多算 | [REQ-0199](../specs/lucy-20261225-req0199-ai-data-pruning-and-profiling-spec.md) 探查、[REQ-0116](../specs/lucy-20261126-auto-join-graph-inference-spec.md) 关联推断与防扇出提示、[REQ-030-098](../specs/lucy-20261123-default-business-context-adoption-spec.md) 口径核对。[REQ-0198](../specs/lucy-20261206-governed-semantic-data-api-spec.md) Phase 1 按 2026-12-29 委托人裁定为 0.46 核心功能与发版阻断项，程序化消费按 LUS-003 及配套合同 v1.3 复核 | 同一笔收款关联多笔退款，按业务粒度重算不重复计收入。关系证据不足时保留分项，不强行合并。API 在同权限同批次下对照 MCP，盲查目录、核对分项及静态明细，另验代表性多页任务，口径漂移或缺上游批次与分项证明时暂缓发报，重开不混批。该段不替代完整跨日复用验收 |
| **0.47 · 已登记候选，待评估** | 临时核对外部投放数据，不必先建仓 | [REQ-0207](../specs/lucy-20261227-api-source-mcp-spec.md) 上游只读 API。0.46 仅验证与修复，0.47 再评估纳入。[REQ-0208](../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md) 和 [REQ-0222](../specs/lucy-20261209-doris-external-hive-partition-guard-spec.md) 分别提供数据库查询护栏和特定目录的分区披露 | 上游迟到、拒绝访问或未满窗时只标记受影响指标。健康来源仍可问。需历史快照、定时对账或跨源计算时转交 Moz |
| **0.50.0 · 已规划能力测试** | 一次问数可以交接，获批成品可以找回 | [REQ-0248](../specs/lucy-20261211-moz-handoff-export-spec.md) 移交、[REQ-0249](../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md) 暂存与权限预填、[REQ-0250](../specs/lucy-20261211-moz-freshness-and-unified-journey-spec.md) 新鲜度与血缘。[REQ-0306](https://github.com/Forrest219/project-lucy/blob/1c64a121f2d4e5d5ad8d46950a60e64005351e46/docs/specs/lucy-20261223-data-modeling-async-orchestration-and-preview-spec.md) 为集成分支的预演候选，单独核验 | 交接不带凭据及原始明细。暂存不可见，审核后获准用户可查。关闭加工后禁止新建，已授权的既有问数仍可用。仅通过接口测试不能宣称故事完成 |
| **0.51 · 建议新增** | 下一次晨会无需重述公式，可识别缺批并解释净额下降 | 建议引入 [REQ-0350](https://github.com/Forrest219/project-lucy/blob/621482c176639f8065d79785f316c30748321bf5/docs/specs/lucy-20261228-daily-completeness-spec.md)、[REQ-0351](https://github.com/Forrest219/project-lucy/blob/621482c176639f8065d79785f316c30748321bf5/docs/specs/lucy-20261228-recurring-intent-spec.md)。补齐 [REQ-0352](https://github.com/Forrest219/project-lucy/blob/621482c176639f8065d79785f316c30748321bf5/docs/backlog/entries/REQ-0352-published-product-reuse.md) 的成品发现与复用合同。先验证单一 PostgreSQL、一个成品、两个业务日，不引入新的导航依赖 | 按 [联合用例](https://github.com/Forrest219/project-moz/blob/b0da8996434bdbce26e716964367ef55dab2c224/docs/runbooks/lus001-joint-acceptance.md) T1～T7 同版复演。次日盲问命中已发布成品，能说清线上少 120、直营网点多 40。缺退款时不报净额，补齐后能恢复 |
| **0.52 · 建议新增** | 增长分析师知道收入上涨为何仍不宜加价 | 用已发布的获准汇总，区分已兑现、原预测与外推。[REQ-0243](../specs/lucy-20261211-metric-flywheel-evals-spec.md) 是指标评测与审计反馈候选，沿用原 0.50／0.51 规划独立推进。建议按 REQ-0353 补齐预测快照、参数版本与模拟披露约定 | [LUS-002](https://github.com/Forrest219/project-lucy/blob/c98d46c0401baddd0d2832feb3c33724164f00f4/docs/stories/LUS-002-growth-monetization-platform.md) §3.1 同一批次展示三种回报。缺会员时保留授权分项。切换模拟情景后，历史实收和原预测均不变 |
| **0.53+ · 条件性建议** | 管理层可通过固定入口复核获准汇总 | [REQ-0304](../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) 已有 S2 合同，未排版本。先做声明式快照与独立查看资格。[REQ-0198](../specs/lucy-20261206-governed-semantic-data-api-spec.md) Phase 2 固化语义端点沿用 0.50 规划，须另立 Spec。0.53+ 仅建议评估在此场景复用。按人动态行权限、页内问答、台账写回分别评估 | 同一获准汇总快照与 MCP 在相同数据范围下可对账。撤销查看资格后不得继续分发。不能安全发布时保留受控 MCP 消费 |

**为什么不排满 0.48 和 0.49？** 现有范围没有为这两条故事单独指定这两个版本。可在 0.46～0.50 期间并行做单源数据对照和跨仓合同复核，暂不增设两次发布。若 0.50 联调未通过，后续先修复交接与权限问题，延后复杂模拟和托管。

## 2. 影响排期的三个事实

1. **先分清主干与集成分支。** 本次以 Lucy 主干 `8d01efbfb` 与 Moz 主干 `48c7c17` 为基线。Lucy 主干中，0248 为 S3，0249、0250 为 S2。[集成分支](https://github.com/Forrest219/project-lucy/blob/1c64a121f2d4e5d5ad8d46950a60e64005351e46/docs/backlog/README.md) 上 0249、0250、0306 已登记 S3，按分支证据单独核验。先在固定候选上核对可复用范围，不能直接用分支阶段改写主干结论。[0.50范围](../releases/v0.50.0-scope.md) 对 0248～0250 的定位是能力测试。
2. **现有界面不能作为前置。** [REQ-0342](../specs/lucy-20261228-modeling-observation-spec.md) 的 S5 仅记录隔离验收，[撤回记录](../reviews/2026-12-28-req0342-revert.md) 已明确从 0.45 撤回。首批确认、预演与定位异常先在获准的现有入口验证。若 T3 缺少可用的复核入口，记录阻塞并重新评估授权，不以直接查看后台数据替代业务验收。
3. **时效、可见范围与可信判断分别证明。** [REQ-030-028](../specs/lucy-20261109-physical-freshness-contract-spec.md) 描述物理截止，0350 消费业务日完整性证明。受限源表不能直接按 REQ-0304 进入加工空间。若汇总仍可反推敏感数据，先缩小交付范围，不能用“只读”代替查看授权。

<a id="proposals"></a>
## 3. 哪些能力还需裁定

| 建议窗口 | 复用的合同或新增概念 | 双仓接口与决策条件 |
|---|---|---|
| 0.50 联调期间可并行准备 | [REQ-0350](https://github.com/Forrest219/project-lucy/blob/621482c176639f8065d79785f316c30748321bf5/docs/specs/lucy-20261228-daily-completeness-spec.md) × [SPEC-015](https://github.com/Forrest219/project-moz/blob/b0da8996434bdbce26e716964367ef55dab2c224/docs/specs/spec-015-daily-completeness.md)、[REQ-0351](https://github.com/Forrest219/project-lucy/blob/621482c176639f8065d79785f316c30748321bf5/docs/specs/lucy-20261228-recurring-intent-spec.md) × [SPEC-016](https://github.com/Forrest219/project-moz/blob/b0da8996434bdbce26e716964367ef55dab2c224/docs/specs/spec-016-recurring-intent.md) | [首轮终审](https://github.com/Forrest219/project-lucy/blob/621482c176639f8065d79785f316c30748321bf5/docs/reviews/2026-12-28-lus001-round1-final-review.md) 仅确认 P0-1、P0-2 设计。均未排期、未授权开发。先分别用已有成品和受控首问复演，不将新能力列入 0.50 已定范围 |
| 0.51 候选 | [REQ-0352](https://github.com/Forrest219/project-lucy/blob/621482c176639f8065d79785f316c30748321bf5/docs/backlog/entries/REQ-0352-published-product-reuse.md) 已有 S0 需求，尚缺独立 Spec | [增量故事](https://github.com/Forrest219/project-moz/blob/b0da8996434bdbce26e716964367ef55dab2c224/docs/stories/lus001-daily-delivery.md) US-056 的逐组对账与 US-057 的截止交付尚待设计。成品已发布、权限有效、业务日期匹配三者都能核实，才算换人复用 |
| 0.52 候选 | [REQ-0353 估值口径披露](../backlog/entries/REQ-0353-valuation-basis-disclosure.md) · 新增 S0 | Moz 提供原预测、实收和外推的时间与版本，Lucy 负责区分和解释。先试已有语义配置 |
| 0.53+ 条件候选 | [REQ-0354 获准汇总与查看授权](../backlog/entries/REQ-0354-governed-summary-delivery.md) · 新增 S0 | [SPEC-005](https://github.com/Forrest219/project-moz/blob/48c7c1709af0c10bf93a409b3c99bb1868138fb1/docs/specs/spec-005-row-policy-preservation-and-lucy-export.md) 的行隔离键检查不授予查看权。不能证明汇总可安全分发时，停止托管，保留原授权问数 |
| 不预定版本 | [REQ-0355 情景假设与台账维护](../backlog/entries/REQ-0355-scenario-ledger-governance.md) · 新增 S0 | 先验证外部台账与只读模拟。只有明确的协作缺口才进入写回设计。看板内问答同样需先核实身份与授权，不预设新增入口 |

第一条故事与 0350～0352 参照联合分支，第二条故事参照 Lucy #309 和 Moz #31 的固定提交。以上建议均不修改原 Spec 的阶段、目标版本或发版分母。

**合入主干后核对**　两条故事分别进入本仓主干后，将本页及 REQ-0353～0355 正文中已合入的仓内文档引用改为相对路径。跨仓引用和特定版本的评审证据保留固定提交。合并[需求池](../backlog/README.md)顶部新增行时按稳定 ID 保留各分支条目，确认 REQ-0350～0355 各有一行，阶段和正文链接一致。

## 4. 跨仓验收顺序

### 每日复用

下表将[联合用例](https://github.com/Forrest219/project-moz/blob/b0da8996434bdbce26e716964367ef55dab2c224/docs/runbooks/lus001-joint-acceptance.md)映射到两仓。版本配对仅用于选择复演对象，两仓可以独立发布。T3 的逐组核对、T4 的截止交付、T5 的成品发现任一缺失，均不能宣称次日复用已完成。T7 每轮都要验证。

| 用例 | Lucy 依据 | Moz 依据 | 复核要点 |
|---|---|---|---|
| T1 首问 | 0.45.x 既有 MCP 问数 | 获准直读源 | 首日净额 950，用户可停在首问 |
| T2 交接 | REQ-0248、0351 | SPEC-004、016 | 重试只有一份草稿，不自动运行或扩权 |
| T3 首批核对 | REQ-0351、0306 候选 | SPEC-002、007 与 US-056 | 合计正确但两个渠道金额互换时拒绝交付 |
| T4 自动交付 | REQ-0249、0250 | SPEC-003、005、006、008 与 US-057 | 独立审批后次日按时触发，同日补跑不能替代 |
| T5 换人复用 | REQ-0352 待设计 | US-054、020、024 | 新会话不提供表名和历史答案，仍能解释下降 80 的原因 |
| T6 迟到恢复 | REQ-0350、0250 | SPEC-015、006 | 缺批保留前日，真零可报 1,100，补齐并重复处理后仍为 870 |
| T7 权限与退出 | REQ-0248、0249 与生效授权 | SPEC-005、011 | 跨区不可见，撤权后不可读。仅关闭加工时保留授权查询，时效无法证明则标未知 |

### 增长判断

沿用[能力矩阵](https://github.com/Forrest219/project-lucy/blob/c98d46c0401baddd0d2832feb3c33724164f00f4/docs/design/design-2026-12-28-growth-monetization-capability-assessment.md)的九项编号，指标定义和合成底稿以 [LUS-002](https://github.com/Forrest219/project-lucy/blob/c98d46c0401baddd0d2832feb3c33724164f00f4/docs/stories/LUS-002-growth-monetization-platform.md) 为准。每日复用通过前，建议仅用合成数据验证算法。

| 能力 | 建议配对 | 对照范围与待证问题 |
|---|---|---|
| 1 多源接入、2 大表和脏值 | Lucy 0.47 的查询候选 × Moz 0.14 | [REQ-0207](../specs/lucy-20261227-api-source-mcp-spec.md) 负责上游只读查询，另对照 REQ-0208、0222 与 SPEC-001、004、009。临时查询与持久化分别授权，两端读取指定大表前都要检查分区 |
| 3 业务规则、4 模型和参数 | Lucy 0.52 × Moz 0.14～0.15 | REQ-0242、[REQ-030-114](../specs/lucy-20261214-query-context-delivery-spec.md) 与 SPEC-002、014 可对照。REQ-0353 待证。预测与外推分开核对 |
| 5 双节奏刷新、6 双向交接 | Lucy 0.50 × Moz 0.12 先测交接，Moz 0.16 再验多源 | REQ-0248～0250 与 SPEC-004～006、015、016。区分首次批准、日常刷新和版本变更，轻刷不得覆盖综合判断的完整日 |
| 7 托管看板、8 台账与模拟、9 身份与追问 | Lucy 0.53+ × Moz 0.16，写回另议 | [REQ-0198](../specs/lucy-20261206-governed-semantic-data-api-spec.md) 面向下游只读消费，Phase 2 固化端点须另立 Spec。REQ-0304、[REQ-0251](../specs/lucy-20261212-ops-duty-separation-spec.md) 与 SPEC-005、011。隔离键、查看资格、问数授权分别核验。REQ-0354、0355 待证，先对比只读情景 |

**R5 事件前置**　Moz 0.15～0.16 的候选验收不依赖 [REQ-0355](../backlog/entries/REQ-0355-scenario-ledger-governance.md) 的台账写回（P2 建议，未排期）。归因前可只读核查获准的外部台账，确认事件与对比期和影响范围匹配。证据不足或无权查看时，Lucy 只报告获准差额并标明「原因待核实」，不得推断原因或披露受限事件。

## 5. 下一次产品评审

对同一项已发布汇总做两次盲问。第一次只改变退款批次是否完整，比较用户是否仍会误报增长。第二次只改变提问者的获准区域，复核信息隔离与合法问数。若既有语义配置足以稳定命中正确成品，先复用并记录依据，缩小 0352 的新增范围。

- **每日复用**　按 T1～T7 逐步复演。收款增加 100、退款增加 180 时，净额应由 950 降到 870。若用户必须重贴口径或系统绕回源表临算，就不能判为复用成功。
- **增长判断**　同批次复核实收、原预测和外推 ROAS 分别为 40%、120% 和 80%。未补齐会员数据时只回答可核对分项，补齐后恢复判断。以上为合成预期，未作联合实测。
- **价值衡量**　次日可信复用率为按时交付、无需人工搬运或重述、正确命中获准成品且答对的任务日数除以约定应交付并安排复问的任务日数。另记缺批误判、越权披露和恢复时间。
