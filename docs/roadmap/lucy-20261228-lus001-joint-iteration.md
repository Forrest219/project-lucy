# LUS-001 从首次问数到次日复用 · Lucy × Moz 联合迭代计划

| 元数据 | 内容 |
|---|---|
| 文档类型 | 跨产品路线图 |
| 版本 | v0.1，2026-12-28 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) · [架构框架](lucy-20261212-product-architecture-framework.md) |
| 架构对齐 | MCP §6.3 · AUTH-06 · AR-02 · AR-05 · 治理面 §2 |
| 状态 | S0｜联合规划，未排版本 |
| 授权边界 | 仅登记、拆解与验收设计。具体能力依原合同或新增需求另行确权和授权 |
| 关联 | [故事](../stories/LUS-001-query-to-daily-analysis.md) · [评估](../reviews/2026-12-28-lus001-value-review.md) · [需求池](../backlog/README.md) · [验收](../qa/uat/suites/lus001-daily-analysis/suite.md) |
| 对侧 | project-moz 的 `docs/plans/2026-12-28-lus001-joint-iteration.md` 和 `docs/runbooks/lus001-joint-acceptance.md` |

## 产品取舍

- 任务：经营分析师今天确认计算口径，明天另一位同权限分析师在全新 MCP 会话中直接复用。
- 取舍：保留人工确认、独立审批和纯 MCP 问数，先验证日常复用，推迟跨库接入与复杂自动建模。
- 可验证结果：T5 能解释收款增加但净收款减少 80 元并定位线上退款，T6 在退款缺批时暂缓判断。

试点限一个已获准直读的 PostgreSQL 来源、一个每日成品、两个业务日与两种区域身份。华东、华南、07:00 启动和 09:00 晨会是演练条件。投入开发前需确认试点来源、分工、时区、业务完整信号和截止约定。

## 六项 P0 由谁承接

按本次用户价值排序，保留既有需求的全局优先级、阶段、目标版本与授权。箭头右侧为新增需求。没有箭头的条目直接复用，同一编号可跨多个步骤。

| 顺序与用户结果 | Lucy 承接 | Moz 承接 | 增量与验收 |
|---|---|---|---|
| P0-1 不因缺数误判 | [REQ-030-028](../specs/lucy-20261109-physical-freshness-contract-spec.md)、[REQ-0250](../backlog/entries/REQ-0250-moz-freshness-and-unified-journey.md) → [REQ-0350](../backlog/entries/REQ-0350-daily-completeness.md) | US-024、US-036 → US-055 | 识别业务完整日，区分未到、未知和真零。T5、T6 |
| P0-2 只说一次口径 | [REQ-0248](../backlog/entries/REQ-0248-moz-handoff-export.md) → [REQ-0351](../backlog/entries/REQ-0351-query-to-recurring-intent.md) | US-019、US-025 → US-056 | 确认原查询与滚动规则，带回获准对照，避免重复发起。T1、T2 |
| P0-3 能证明每组正确 | [REQ-0351](../backlog/entries/REQ-0351-query-to-recurring-intent.md)、[REQ-0342](../backlog/entries/REQ-0342-modeling-ui.md) | US-026、US-054 → US-056 | 同快照逐项对账，拦截合计相同的错组。T3 |
| P0-4 晨会前自动可用 | [REQ-0250](../backlog/entries/REQ-0250-moz-freshness-and-unified-journey.md)、[REQ-0342](../backlog/entries/REQ-0342-modeling-ui.md) | US-028、US-029、US-030、US-037 → US-057 | 明确本地时区、下一次运行和截止交付。T3、T4 |
| P0-5 换人仍能直接分析 | [REQ-0249](../backlog/entries/REQ-0249-moz-publish-staging-and-acl-prefill.md)、[REQ-0250](../backlog/entries/REQ-0250-moz-freshness-and-unified-journey.md) → [REQ-0352](../backlog/entries/REQ-0352-published-product-reuse.md) | US-020、US-024、US-054 | 只给业务问题，核对实际使用的成品、业务日与差额。T4、T5 |
| P0-6 持续按权限使用 | [REQ-0248](../backlog/entries/REQ-0248-moz-handoff-export.md)、[REQ-0249](../backlog/entries/REQ-0249-moz-publish-staging-and-acl-prefill.md)、[REQ-0342](../backlog/entries/REQ-0342-modeling-ui.md) | US-020、US-026、US-039、US-040、US-054 | 沿用已有交接、发布、行权和观察能力，追加连续验收，覆盖 T1～T7，重点 T7 |

**在途工作的边界**　Lucy REQ-0306（异步编排与预演）见集成分支 `integration/lucy-moz-sync-20261228` 的需求正文。REQ-0344 与 Moz US-044～048（受管批次）见两仓 `docs/managed-batch-20261228` 工作区。前者与 T2、T3 对照，后者可借鉴快照、恢复及审批前后对照。它们没有作为本次主干已验能力计入，合入后按实际范围复核，避免重复制作。独立文件批次和日常数据库刷新分别验收。

## 迭代顺序与交付条件

优先级以用户损失排序，实施按依赖推进。先防误判，同步建立首问对照，再验证一次交付和次日复用。P0-6 的权限对照贯穿每一步。责任按角色分配，未指定个人或上线日期。

| 阶段 | 谁负责、从哪里开始 | 可验收的交付结果 | 后续条件 |
|---|---|---|---|
| 预备 · 固定对照 | 业务负责人确定来源、成功日、退款归属、完整批次信号和截止时间。两仓维护者固定配对提交、镜像、角色和测试数据 | T1 首问及人工基线。先用已有成品单独复现 T6，区分源端不完整和消费端误读 | 若已有成品可完全满足需求，优先验证复用。必须跨库时先单独评估 US-027，不默认授权 |
| 第一轮 · 数字可信 | Moz 证明每个产品覆盖的业务日及缺批情况，Lucy 向问数方说明可用时点。并行验证首问交接 | P0-1、P0-2。T2 的受理和确认可区分，T6 的无关来源、缺失、真零与恢复均可区分 | 没有可信依据时保留未知或上一完整日，不能以调度成功替代完整性 |
| 第二轮 · 首次交付 | 业务负责人确认，Moz 协作人制作、复核人独立对账，运维激活，Lucy 治理方批准消费 | P0-3、P0-6。T3 逐项一致且权限收窄有效，T7 完成首次正反对照 | 确认生效版本、生产运行、可见范围、时区和下次触发，任一缺失时标出责任环节 |
| 第三轮 · 次日独立复用 | Moz 运维验证自动刷新。Lucy 由另一位同权限分析师盲问。双方验收人联合复核 | P0-4、P0-5、P0-6。T4、T5 命中同一产品的更新结果，按相同候选串行复验 T1～T5，另验 T6、T7 | 全部七项满足才能主张本故事通过。局部通过仅记相应步骤，产品上线另行裁决 |

## 价值与证据

- 主指标为次日可信复用率。分母为约定应交付且安排复问的任务日数，分子为按时交付、零人工搬运、零重述公式、零手动刷新、命中正确授权成品且日期和数字均正确的任务日数。漏测、失败、迟到留在分母。缺批对照另记，不能将正确拒答计为到时交付。分母为零时不报比例。
- 对同一角色和输入记录原做法与候选的首问至可查耗时、用户补充次数、复问耗时及异常恢复耗时。首轮目标是完整样例次日 1/1，缺批误报、越权和重复计数各 0，不由一次成功推算长期表现。
- 每次交接用一条脱敏记录关联两仓提交与镜像、来源快照、首问、交接号、任务、产品、生效版本、运行、发布批次、消费身份和次日查询对象。保留首次失败、恢复条件与复验。原始业务明细与凭据不进入报告。
- 本阶段允许获准人员参与首次制作与独立审批。自动制作复杂模型、泛化跨库、看板及主动推送均后置。触及原合同的变更先复核其授权范围，不能从本表推导开发或发布许可。

## 愿景与架构对齐

按[产品愿景](../governance/vision.md) §1、§5、§6，消费侧 Agent 保持纯 MCP 可用，治理侧审核来源、访问和发布。加工与调度在 Moz 执行，Lucy 沿用单来源问数。保留加工关闭时的独立查询。四类[用户画像](../governance/user-personas.md)分别看决策依据（问数方 T1、T5）、授权收窄（治理方 T3、T7）、调度与恢复（运维方 T4、T6）和晨会结论（管理层 T5、T6）。

按[产品架构框架](lucy-20261212-product-architecture-framework.md) AR-01～06 核对三类接口。能力声明沿用已登记的目录、查询、移交、状态、预演及暂存入口，本轮未新增 MCP 工具、导航或角色。授权与裁决分别核对查询、加工、独立审批和消费，不靠交接号授予权限。生效与证据分别核对运行、发布、查询及撤权。若实施需要修改现有协议，先列明旧客户端降级与授权差集，沿用既有评审流程。原合同归各 REQ，双方计划按价值顺序与 T 编号同步，联合判定只查[测试台](../qa/uat/INDEX.md)。

## 第一轮设计范围

[REQ-0350](../specs/lucy-20261228-daily-completeness-spec.md) [P0-1 计划](../plans/lucy-20261228-daily-completeness-plan.md) · [REQ-0351](../specs/lucy-20261228-recurring-intent-spec.md) [P0-2 计划](../plans/lucy-20261228-recurring-intent-plan.md) · [共同合同](../design/lus001-round1-contract.md) · [独立终审](../reviews/2026-12-28-lus001-round1-final-review.md)

先判昨天是否可信，再让本人把首问交给协作人。A、B 独立协商和撤回，B 直接使用受控首问，无须等待 A 的产品建成。本轮到需求确认和对照可定位为止。P0-3 另立首批核对设计，P0-4～6 沿原规划。未排版本，未授权开发。
