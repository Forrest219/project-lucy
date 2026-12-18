# 问询原文与追问采集 Spec（问数身份可见 `lucy_begin_question`＋主工具可选 `question`）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 问询原文与追问采集 Spec |
| 文档类型 / 版本 | Spec / v1.4（0.43 开发交接修订；原 v1.2 合同 SC-01–12；0.45 P1-B 草案独立保留） |
| 后继设计增量计划版本 | v0.45.0（仅 P1-B 的 SC-13–15；未授权后继提案，不随本批迁车） |
| 后继设计增量批次 | P1-B |
| 本次优化授权边界 | 2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Grok Build Agent） |
| 委托人 | xingchen |
| 基于材料 | 委托人 2026-12-09 两条原则（Lucy 不承担 Langfuse；Lucy 自身输入输出应记尽记）与三项决策（采集方式 A＋B 并存、只留记录不留数、热库 365 天）；[基线证据记录](../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)；`webui/server/proxy/mcp-proxy.ts`、`question-experience.ts`、`turn-correlation.ts`、`audit.ts`、`audit-privacy.ts`、`usage-classification.ts`、`webui/server/admin/audit-inquiry-serial.ts`、`daily-question-kpi.ts`、`webui/server/trace/evidence.ts`、`proxy/acl.ts`、`proxy/source-ambiguity-journey.ts`、`proxy/source-ambiguity-gate.ts` 源码审计；委托人 2026-12-09 对 O1、O4 的裁决与定稿授权；[Codex 对抗评审记录](../reviews/2026-12-09-inquiry-trace-suite-codex-review.md)（含提交 `ca2f9cd0` 后对抗审阅的核实处置） |
| 适用范围 | 交互式宿主经 Lucy MCP Proxy 问数时，用户原始问题与追问关系的采集、归属与存储 |
| 与既有 Spec 的关系 | 在 [问询种类 Spec](lucy-20261102-audit-inquiry-kind-spec.md) 的已上报问询上增加采集路径，来源值与种类判定不变；不改 [问询预算](lucy-20261122-question-budget-mainpath-escape-spec.md) 的计数、续窗与逃生语义；不改 [Trace Span Ledger Spec](lucy-20261116-trace-span-ledger-spec.md) 依赖的 trace kernel 黑名单；接入类别复用 [查数 limit 分档 Spec](lucy-20261205-mcp-query-limit-user-autonomy-spec.md) 的 `workloadClass` 与现行评测标记规则；「近 N 真实问询」等用量指标口径不变 |
| 姊妹条目 | [REQ-0219 Lucy 输入输出完整留痕](lucy-20261209-lucy-io-full-record-spec.md)（负责全部审计表的保留与清理、「不留数」字段边界）；[REQ-0220 访问日志问询追踪升级](lucy-20261209-audit-inquiry-trace-upgrade-spec.md) |
| 输出位置 | `docs/specs/lucy-20261209-inquiry-question-capture-spec.md` |

| 字段 | 内容 |
|---|---|
| 阶段 | S4 |
| 状态 | S4｜v1.2 终稿已确权；开发授权已获得；实现已合入 `lucy-v0.41`（`5e1cc4f8`），待 UAT 验收（测试台 2026-12-18 第二轮隔离栈执行 BLOCKED：live driver 已接入，IQC-R0／IQC-03 live PASS、其余 11 项 BLOCKED（缺夹具/基线），[第二轮报告](../qa/uat/suites/inquiry-question-capture/runs/2026-12-18-lucy-iqc-v043-second-round/report.md)；首轮全 13 项 BLOCKED，[首轮报告](../qa/uat/suites/inquiry-question-capture/runs/2026-12-18-lucy-iqc-v043-first-round/report.md)）。2026-12-12 委托人计划迁入 v0.43.0，并授权补齐本次开发交接文档 v1.4；原授权范围仍为 SC-01–12，P1-B SC-13–15 不在本版出口；≠ 功能合同收口；≠ 可上线 |
| 关联需求 | [REQ-0218](../backlog/entries/REQ-0218-inquiry-question-capture.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261209-inquiry-question-capture-plan.md) |
| 测试台 | [UAT-SUITE-INQUIRY-QUESTION-CAPTURE](../qa/uat/suites/inquiry-question-capture/suite.md) |
| 目标版本 | `v0.43.0`（2026-12-12 委托人计划迁入，见 [v0.43.0 范围单](../releases/v0.43.0-scope.md)） |

### 版本列车计划（2026-12-12）

委托人计划将 REQ-0218／REQ-0219 未完成范围／REQ-0220 这批问询追踪能力迁入 `v0.43.0`。本次登记只调整目标列车，原开发授权保持有效，不新增功能授权或导航授权；本条仍为 S4、UAT NOT RUN。`v0.42.0` 范围尚未定稿，本次登记不构成随 0.42 交付的主张。

## 0.43 开发交接合同冻结（2026-12-12）

本次按委托人「补齐 Spec 套件，达到可交付开发」授权补齐文档：0.43 行为与验收范围为已确权 v1.2 的 D1–D17、SC-01–12；本次 v1.4 仅澄清共享字段及可执行验收要求，不将 P1-B 的别名、snake_case 或 begin 替代草案纳入本版。SC-13–15 仍是 0.45 后继设计，不继承原运行授权。测试台结果继续 NOT RUN。

### 问询级类别的创建时快照（D15 实施澄清）

- 新增 `inquiry_base_access_class TEXT NULL`，合法新值为 `interactive`／`integration`；问询创建事务以已解析身份 `workloadClass` 写一次，参数路径、仅登记 begin、active begin 使用同一规则。旧行保持 NULL，不读取当前 Agent 配置推断历史身份，不批量回填。
- `inquiry_access_class` 继续表示当前物化类别；关联 probe 调用可将其升为 probe。base 字段不被 probe、后续身份变化或反复读取覆盖；与当前类别不同是合法事实，不是数据错误。
- REQ-0220 的历史水位视图只能读取 `id <= watermark.maxCallId` 的关联调用：有 probe 则 probe，否则取不可变 base；base 为 NULL 的 legacy 问询保持未分类。无调用的新问询也由 base 决定，不把后来调用产生的 probe 提前带入旧快照。列表、total、hidden、facets 与翻页共用 REQ-0220 冻结算法。
- 共用列由 REQ-0219 的审计 schema owner 串行合入；存储在问询实体及其现有详情读模型中，序号映射只引用，不另建问询事实表。推断问询无原采集身份时 base 为 NULL；新推断聚合/旧关联重建按 REQ-0220 的 membershipGeneration 失效规则处理。
- SC-10 增加同号子断言：列表返回后追加 probe，旧水位仍显示原类别；刷新后类别变为 probe。新建无调用问询、旧问询 base=NULL、重启/身份 workloadClass 改变均不能覆写 base。SC-07 覆盖重启持久化；SC-09/REQ-0219 SC-09 覆盖父子清理。

开发顺序、owner、基线与独立结果槽见 [Trace 开发交接 Plan](../plans/lucy-20261212-trace-development-handoff-plan.md)；身份、输入、oracle、待交付脚本及退出码见 [IQC 夹具与执行合同](../qa/uat/suites/inquiry-question-capture/fixtures.md)。这些链接的脚本列是开发交付要求，不能据此主张脚本或 UAT 已完成。

## v0.45.0 P1-B 优化设计（2026-12-12）

- 计划版本：**v0.45.0**；批次：**P1-B**；文档版本：**v1.3-draft**。2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。
- 现值与历史边界：阶段保持 S4。v1.2 确权、旧开发授权、5e1cc4f8 已合入及 UAT 待验事实保留；v1.3-draft 差集尚未实现／验收，旧授权不自动覆盖它。
- 设计依据：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5、§3。既有四画像定义不变，下表是故事／异议与本条差集的映射，不表示新增角色权限。

### 四类核心用户与故事／异议

| 核心用户 | 总纲场景 | 本条收益与边界 | 增量验收 |
|---|---|---|---|
| CIO | STORY-05／CIO-02／CIO-04 | 原话、凭据、身份会话与历史归因边界可查。 | SC-15 |
| 系统运维 | STORY-06／SYS-04 | 区分采集故障和查询失败，按结构化下一步恢复。 | SC-13／SC-14 |
| 数据部门 Ops | STORY-03／OPS-03 | 追溯原问题与显式追问，不把留痕变成口径变更。 | SC-13／SC-15 |
| Explorer | STORY-07／EXP-02／EXP-04 | 无额外登记往返，漏原话不阻断取数，合法续查可达。 | SC-13／SC-14 |

### Before／After 与工具边界

| 维度 | Before：原设计 | After：本次拟优化设计 |
|---|---|---|
| 任务与成本 | begin 与内联 question 两条采集路径并存；只比较字段容易混淆记录问询、真正预算开题、口径绑定及显式追问。 | 优先搭载已有数据调用采原话，不增加用户登记步骤；原话／归属、预算生命周期、口径绑定、followUp 四种语义各自保持。begin 全部职责取得同部署可达替代合同与证据前不删；留痕不等于代宿主保存完整推理上下文。 |
| 工具与协议 | 保留本文件原工具、参数及历史实现范围。 | 新旧名／snake_case 只在协议边界按精确表映射；采集字段先与执行参数分离，原始调用名、采集路径和稳定问询身份分开记录，不因归一化开窗、错挂或重复问询。 |

### 独立 SC 差集（SC-13–SC-15，仅设计、未执行）

顺延本 Spec 未占用编号；原编号、波次、出口和历史判定不变。本增量是拟新增出口，须终稿确权及另行开发／测试授权后实施；本次不改测试台、不用旧通过代填新差集。

| 编号 | 拟新增验收承诺 | 证据设计 |
|---|---|---|
| SC-13 | 同题 begin／内联 question 及新旧名成对对照：采集归属遵守 D1–D17，数据结果、授权、预算计数和口径绑定逐项不变；未带原话仍完成原合法任务。 | 原参数／原身份成对回放 |
| SC-14 | 覆盖 active、inactive、unknown 和已有 active 预算作用域，区分仅登记、真正开题、followUp；按原 next_step 完成合法 continue／new_question／begin。完整替代确权且通过前不隐藏或删除 begin。 | 生命周期矩阵及同部署逃生 |
| SC-15 | 重试、别名、同／异身份会话和重启保持原去重与归属；原话只进原获准位置，不新增执行指纹／摘要／trace 泄露；历史调用原名和原操作者不回写。 | 隐私／幂等／归因设计 |

### 增量流程（设计伪代码）

```text
识别精确工具并分离采集字段 → 原身份会话登记／归并 → 执行参数进入既有授权、绑定与预算链 → 原样处理 next_step；登记不变真正开题，缺原话也不阻断原取数。
```

### 计划／验收设计与最低充分夹具

- 配对 [Plan](../plans/lucy-20261209-inquiry-question-capture-plan.md) 承接差集；先冻结生命周期、采集边界与精确协议映射，设计新增断言；未来获授权后才改实现及复验，保留请求、问询行、预算快照和合法成交对照。
- 最低充分档与复用：lean；复用 Docker named volume，少量身份／会话／普通来源及参与度夹具。原 SC-01–SC-12 的 stable／legacy、并发、重启、隐私臂不缩减，不以小样本代替原分母。纯 MCP 不强制浏览器。 水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。未来 Compose 须显式项目名，一次性容器 `run --rm`，结束 `down` 保留可复用卷。本批不启容器、不生成运行证据。
- 本轮只做文档形态与差集映射校验。既有术语、交互合同／豁免、设计系统和画像小节继续适用，新增公开字段／文案在实现前复核。

文档修订记录：2026-12-12，v1.2 → v1.3-draft，新增 v0.45.0 P1-B 设计与独立 SC 差集；阶段、旧授权及证据边界保留。


## 闭口层级

- 层级：功能合同
- 本条承诺：交互式宿主经 Lucy MCP Proxy 问数时，Lucy 能以 `lucy_begin_question` 或问询承载工具的可选参数 `question` 拿到用户原始问题全文，写入现有问询记录（与执行侧问询预算、口径旅程分离），并在校验身份与会话后把同一会话的后续调用归到该问询；宿主显式声明的追问记录为追问，其余只记同会话前序；原文与关系按 365 天保留；采集不改变任何查数结果、权限、行权限、选表、口径绑定、问询预算或用量指标口径，不传原文不阻断。
- 本条出口：SC-01–SC-12；测试台 `UAT-SUITE-INQUIRY-QUESTION-CAPTURE`。
- 不在本条出口：工具入参、SQL、输出摘要与交付终态留痕，以及全部审计表的清理执行（归 REQ-0219）；访问日志呈现（归 REQ-0220）；用量页指标改口径或按接入类别拆分；宿主大模型生成过程与最终答复；自动判定追问的语义推断；参与度为 `unknown` 时开放 begin；修改 KTX 上游源码；导航 IA 改动；可上线。
- 上线关系：本条收口不表示可上线

## 1. 背景与问题

样本数字见 [基线证据记录](../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)（单页导出样本，不外推全量）。

| 编号 | 现状 | 依据 |
|---|---|---|
| Q-1 | 样本 1,036 条问询全部是推断问询；10,000 条调用入参中没有问题字段 | 证据 E-01、E-02 |
| Q-2 | `lucy_begin_question` 只在口径绑定参与度为 `active` 时出现在 `tools/list`；`inactive` 调用返回 `begin_not_available`，`unknown` 返回 `caliber_binding_unresolved`；两个拒绝发生在通用工具 ACL 之后。样本只调用 2 次（观察，不据此推断可见身份比例） | `mcp-proxy.ts` `shouldHideBeginQuestion` 与 begin 处理分支；证据 E-03 |
| Q-3 | begin 的 `question` schema 上限 2,000 字符，`intentSummary` 必填 | `mcp-proxy.ts` `lucyBeginQuestionTool` |
| Q-4 | 预算开启时，begin 成功调用 `beginQuestion`：清零查数次数、耗时与待用续窗凭证，已有问询时推进轮次，即 begin 同时是预算入口；预算的重开提示所用 `canBegin` 取自 ACL 编译出的工具列表 | `question-experience.ts` `beginQuestion` 与预算停止提示；`mcp-proxy.ts` 预算计算 |
| Q-5 | 现有归属在内存执行注册表中校验关联键与身份、会话，只有双方都带会话且不同才判冲突；审计会话字段优先取客户端自报的 `x-lucy-session-id`，准入身份校验使用 `mcp-session-id`；样本调用中 9,992 条 `unassigned`、8 条为空 | `turn-correlation.ts`；`mcp-proxy.ts` `correlationMeta`；`admission.ts`；证据 E-04 |
| Q-6 | 有原文时只存脱敏预览、摘要与哈希，30 天后三者置空；`LUCY_STORE_QUESTION_PREVIEW` 控制是否存预览 | `audit.ts` `purgeExpiredConversationTurns`；`audit-privacy.ts` |
| Q-7 | trace kernel 黑名单禁止 `full_question_payload` 进入 trace 路径 | `trace/evidence.ts` |
| Q-8 | 问询已有用户可见的数字「问询 ID」与库存「关联键」的持久映射 | `audit-inquiry-serial.ts` |
| Q-9 | 自动化管道（单一客户端 4,949 次调用）与只连接会话（9.7%）混在问询里 | 证据 E-06、E-08 |
| Q-10 | `active` begin 除口径匹配外，还经 `upsertJourneyOnBegin` 把原话写入选表旅程 JSON 文件；选表歧义闸门之后从该文件的意图摘要与原话抽取业务词 | `source-ambiguity-journey.ts`；`source-ambiguity-gate.ts` |
| Q-11 | 通用工具 ACL 的拒绝原因区分「角色未授予」（`tool_forbidden`）与全局禁用、绝对拒绝、Agent 停用、全局降级、策略准备中等；`lucy_continue_question` 已有先例：计费问数身份在 ACL 判定处被放行 | `acl.ts` `aclCheck`；`mcp-proxy.ts` ACL 分支 |
| Q-12 | 预算停止提示只在预算作用域的续查策略为 `active` 时指向 begin；该策略只由真正的 `beginQuestion` 置为 `active` | `question-experience.ts` 停止提示与 `beginQuestion` |
| Q-13 | `aclCheck` 在三处返回同一原因 `tool_forbidden`：查无 Agent、角色工具授予未含该工具、通配授权下的未知工具 | `acl.ts` `aclCheck` |
| Q-14 | 选表闸门用双向子串匹配（来源字段包含词，或词包含来源字段），并在请求指定来源时按命中集合决定放行、容忍或拒绝；词的增减不保证结论单调 | `source-ambiguity-gate.ts` `sourceHit`、`gateForRequestedSources` |
| Q-15 | 已知存量问题（本条不改、不恶化）：作用域以真正 begin 开窗后，若参与度变为 `inactive`，预算停止提示仍指向 begin，而 begin 返回 `begin_not_available`、`new_question` 返回 `use_begin_question`，该作用域只能等运维清桶。建议另行入池 | `question-experience.ts` `stopFrom`、`declareContinuation`；`mcp-proxy.ts` begin 分支 |

## 2. 设计决策

| 编号 | 决策 | 说明 |
|---|---|---|
| D1 | 复用问询记录，执行分离 | 原文写入现有问询表（`conversation_turns`）的一行，沿用现有来源值 `reported`，新增列 `capture_path`（`begin`／`param`），新行必填；用户可见的「问询 ID」与关联键沿用 `audit-inquiry-serial.ts` 的映射。`active` 身份的 begin 维持现状：其执行 turn 的关联键即该行关联键。`active` begin 的原文与新列随现有 begin 路径的同一条插入写入（`writeConversationTurn` 扩参），不走通用登记、不另建 `lucy_rec_` 行；插入失败按现状返回 `persist_failed`，清洗、截断在插入前完成，前序读取与插入在同一事务内，不新增失败面；追问关系按 D9 同一规则计算，不做 D8 归并（每次 begin 照旧新开一行）；重发与现状相同（每次 begin 照旧开题），登记请求记录不适用于 `active` begin。参数上报与「仅登记」begin 生成前缀为 `lucy_rec_` 的关联键，不写入内存执行注册表，不调用 `beginQuestion`，不做口径绑定，不写选表旅程 |
| D2 | 「可登记」与「可预算开题」分开 | 「可登记」同时满足四条：① 参与度为 `inactive`；② 本次请求的预算作用域续查策略不是 `active`。作用域按现有预算规则解析：`stable` 为身份键＋现有审计会话值（`lucySessionId`，优先 `x-lucy-session-id`，缺失时取 `mcp-session-id`），`legacy` 为请求头所带执行 turn 的作用域，无 turn 时为兜底作用域；这与 D6 的留痕会话值是两个不同的键。作用域内已有真正 begin 开窗的，begin 一律走现有路径，行为与改前相同。问询预算整体关闭（`LUCY_QUESTION_BUDGET=off`）时不读预算状态，② 视为满足：此时现有 begin 也跳过预算开题（`mcp-proxy.ts` 开题处同一开关），不存在需要让路的开窗作用域，预算存储未装配也不影响登记。预算开启时，预算状态读取失败或处于不可用状态视为不满足：不列出、按现状拒绝，与现有 begin 可见性在异常时隐藏的方向一致，参数路径不受影响；③ 身份可见任一计费问数工具（`lucy_query`、`lucy_read_source`、`lucy_freshness`、`lucy_explain_query`）；④ 对 begin 执行同一个 `aclCheck`，结果为允许，或为在「角色工具授予」这一步给出的拒绝。为区分这一步，`aclCheck` 在该分支的拒绝结果上增加结构化字段 `denialStage: "tool_grant"`，拒绝原因码 `tool_forbidden` 不变；同码的另两处（查无 Agent、通配授权下的未知工具）不带该字段，照常拒绝（Q-13）。其余拒绝原因（全局禁用、绝对拒绝、Agent 停用、全局降级、策略准备中、懒编译中等）照常拒绝；「ACL 显式拒绝 begin」即指全局禁用或绝对拒绝。放行点与 `lucy_continue_question` 先例相同，位于现有 ACL 判定处；`tools/list` 与 `tools/call` 在同一次钉住的 ACL 代次内用同一判定。ACL 编译结果与 `canBegin` 不变。由 ② 与「仅登记不改变续查策略」，预算停止提示指向 begin 的作用域永远走现有 begin 路径，提示不会落到「仅登记」上（Q-12）；Q-15 的存量死路不因本条改变。矩阵见 §2.1 |
| D3 | schema | begin 的 `question` 上限由 2,000 提到 8,000 字符，新增可选布尔 `followUp`，`intentSummary` 仍必填；「仅登记」begin 与现有 begin 用同一参数校验，校验失败返回现有参数错误。承载工具 inputSchema 新增可选 `question`（声明上限 8,000）与 `followUp`。服务端不因 `question` 超长拒绝调用，超出部分按 D12 截断记录 |
| D4 | 问询承载工具 | `lucy_query`、`lucy_read_source`、`lucy_freshness`、`lucy_explain_query`、`lucy_catalog`、`wiki_search`、`lucy_skill_search`（以会话实际可见为准） |
| D5 | 采集分流点 | 入参解析后、任何摘要、指纹、ACL、规范化、日志与转发之前，把 `question`、`followUp` 取出放入独立采集上下文。执行参数从此不含这两个键；`args_summary`、拒绝指纹、查询审计、异常日志、trace 与证据包都只看执行参数。`active` begin 的 `question` 仍按现状传入口径匹配逻辑；写入选表旅程文件的副本按 D12a 处理 |
| D6 | 归属规则 | 留痕用的会话值只取经准入身份校验的 `mcp-session-id`，不取客户端自报的 `x-lucy-session-id`（预算与现有审计会话字段不变）。顺序：① 本次带 `question`：按 D8 判定归到会话当前问询或新开一条，本次请求头里的关联键只作前序参考，不覆盖新原文；② 请求头带关联键（`lucy_` 或 `lucy_rec_`）：对留痕问询行统一在审计库按身份键＋留痕会话值校验，缺会话值记 `session_missing`，身份或会话不匹配、问询已过期或已删除记 `conflict`，均不挂到该行；`lucy_` 键在内存执行注册表中的现有校验只服务预算与执行，不变；③ 都没有，归到会话当前问询（`session_bound`）；④ 会话内没有已上报问询，沿用现有推断问询逻辑。会话键含身份键，携带他人的会话 ID 也只能命中本身份自己的问询；不依赖内存中的会话归属表；Proxy 未见过的会话 ID 按普通值处理 |
| D7 | 会话边界 | 会话键＝身份键＋留痕会话值。「当前问询」＝同会话最近一条已上报问询，距其最后活动不超过 30 分钟，且距其创建不超过 24 小时；从审计库读取，重启后仍成立。三种情形：客户端沿用同一会话 ID 继续调用为同一会话；Proxy 重启后若接受客户端原会话 ID，仍为同一会话；客户端重新 `initialize` 得到新会话 ID 为新会话，与旧会话不建前序。`active` begin 现有的握手行回填（`bindPriorSessionCalls`：只回填同身份、同现有审计会话值、尚未归属的协议握手行，不回填数据调用）保持现有匹配键，另加 24 小时下界，与上界一致；它不使用留痕会话值。无会话值：`question` 只登记为单次问询，标 `session_missing` |
| D8 | 去重与并发 | 比较键＝NFC、去首尾空白、连续空白合并后的哈希，只用于比较。未声明 `followUp` 且比较键与当前问询相同：归到当前问询。显式 `followUp=true` 或 `false`：总是新开一条。宿主重试幂等与问询行分开：每次登记（含归并到当前问询）都写一条请求记录（会话键、JSON-RPC 请求 ID、请求签名＝工具、采集路径、比较键与 `followUp` 的哈希 → 结果问询），有效 30 分钟；同键同签名返回原结果，同键不同签名视为请求 ID 复用、按新请求处理。同一会话的「读请求记录与当前问询—判定—写入」在一个 SQLite 写事务（`BEGIN IMMEDIATE`）内完成，活动窗口在事务内按写入时间比较。隐私开关关闭时没有比较键，不按文本归并，只靠请求记录去重；请求签名＝工具、采集路径、`followUp` 与原文码点长度的哈希；同请求 ID、同签名而原文不同的情形会被当作重试，接受此限制 |
| D9 | 追问关系 | 新问询（参数路径、仅登记 begin 与 `active` begin 同一规则）持久记录 `prev_inquiry_id`（同会话上一条已上报问询的关联键，无则空）、`prev_inquiry_no`（写入时该前序的数字问询 ID 快照，前序被清理后页面用它显示）与关系：`new`（无前序或 `followUp=false`）、`follow_up`（`followUp=true`，记 `follow_up_of`＝前序）、`unspecified`（有前序、未声明）。Lucy 不猜测追问 |
| D10 | 参数只用于记录 | 带不带 `question`／`followUp`，规范化后的上游参数（不含 JSON-RPC `id`）一致，返回数据、ACL、行权限、选表与口径绑定一致 |
| D11 | 不触碰问询预算 | 参数上报与「仅登记」begin 不重置、不新开、不续期问询预算，不改变自动逃生、续窗凭证与 `lucy_continue_question` 的可用性；`stable`、`legacy` 两种预算作用域行为均与改前一致 |
| D12 | 原文存储 | 写入新列 `question_text`，经独立写入路径，不经 trace kernel。存储值＝原文（不做空白规范化，保留换行与排版）→ 专用凭据清洗（裸 `sk-`／`Bearer` 令牌、`password=`／`token=` 键值、嵌套 JSON 中的同类键）→ 按 Unicode 码点截断到 8,000。另记 `question_truncated`、原始码点长度、清洗命中次数。不套用现有预览脱敏规则；是否追加业务内容脱敏见 O1。原文中出现的取值按 REQ-0219 §2.1 原样保留（O5 已裁决） |
| D12a | 选表旅程中的原话 | 闸门从旅程的意图摘要与原话抽词（Q-10），且词的增减不保证结论单调（Q-14），因此不以删词代替原话。规则：① 隐私开关打开时，旅程 `question` 写 D12 的同一存储值（凭据清洗后截断到 8,000 码点），另记写入时间 `question_written_at`；② 隐私开关关闭时，旅程文件不写 `question`，原话的同一存储值只保留在本进程内存中、按作用域与代次索引，供闸门读取；进程重启后该作用域闸门只用意图摘要，直到下一次 begin；③ 两态在进程存活期间闸门输入相同；与改前的差别只有凭据形态的词与第 8,000 码点之后的词不再参与匹配；④ 意图摘要是 Agent 生成的执行参数，按现状写入旅程，不受隐私开关约束，instructions 提示宿主不要把原话照抄进摘要；⑤ 清理：`question` 按 `question_written_at` 满 365 天移除（不因候选快照、确认等更新而顺延），整个文件按最后更新时间满 365 天删除，均由 REQ-0219 执行 |
| D13 | 隐私开关 | `LUCY_STORE_QUESTION_PREVIEW` 关闭时不写 `question_text`，只记 `question_text_suppressed=true` 与长度，去重比较键也不落库（只在事务内使用），请求签名按 D8 关闭态口径；选表旅程按 D12a。旧列 `question_preview`／摘要／哈希的写入与 30 天置空保持现状 |
| D14 | 保留 | 原文与关系列随问询行保留，保留截止按问询最后活动计；因 D7 的 24 小时上界，一组记录的跨度有上界。到期由 REQ-0219 统一清理；旧行没有新列时视为「改造前记录」 |
| D15 | 接入类别 | **调用级**：在写入调用流水投影时统一计算一次（REQ-0219 同一写入点），输入为规范化后的执行参数、已解析的来源（没有则为空）与 Token 评测标记：满足现行评测标记规则（Token 评测标记与来源／参数特征同时满足）为 `probe`；否则按身份 `workloadClass`：`integration` 或 `interactive`。协议调用、begin、被拒与早退调用走同一函数（来源为空）。客户端自报名称不参与。**问询级**：创建时写不可变 `inquiry_base_access_class`（interactive／integration；legacy=NULL）；当前物化类别中任一调用为 `probe` 则为 `probe`，否则取 base；与调用关联在同一事务内更新。按水位历史读取须从水位内调用重算，不能直接读当前物化类别，详见「0.43 开发交接合同冻结」。改造前的行为空（「未分类」）。问询记录按问询级、调用流水按调用级筛选，混合问询在两处的计数可以不同 |
| D16 | 用量指标不变 | 「近 N 真实问询」、每问询查数、问询活跃 Agent 等指标口径不变；两种采集路径都写来源 `reported`，计入已落库原文问询，与改前 begin 上报一致 |
| D17 | instructions 引导 | `webui/config/data-qa-instructions.md` 与动态 instructions 按参与度写：`active` 身份仍以 begin 开题（口径绑定与预算开题照旧），原话在 begin 上传；其余身份在每个新问题的第一次数据工具调用上带 `question`（不增加往返）；用户追问时传 `followUp=true`。两条路径只在「采集原话」上等价；不得把「仅登记」begin 写成开窗或预算重开手段，预算硬停一律按结构化 `next_step` 执行，静态说明中「begin 可见即可重开预算」的表述同批改为按 `next_step`。写成建议，不写成硬要求 |

### 2.1 begin 可见与可调用矩阵

| 身份情形 | `tools/list` | 调用 begin 的结果 | 问询预算 | 口径绑定 |
|---|---|---|---|---|
| 可见计费问数工具，参与度 `active` | 列出（现状） | 现状行为 | 现状行为 | 现状行为 |
| 可见计费问数工具，参与度 `inactive`，作用域续查策略不是 `active`，begin 的 ACL 判定为允许或 `tool_grant` 阶段拒绝 | 列出（新） | 成功，仅登记（新） | 不触碰 | 不执行 |
| 同上，但作用域续查策略为 `active`（曾真正开窗） | 现状 | 现状（`begin_not_available` 等，Q-15） | 现状 | — |
| 可见计费问数工具，参与度 `inactive`，begin 的 ACL 判定为其他拒绝原因（含不带 `tool_grant` 的 `tool_forbidden`） | 不列出 | 现有拒绝（原因不变） | 不触碰 | — |
| 可见计费问数工具，参与度 `unknown`（O4 已裁决：不开放） | 不列出（现状） | 现有拒绝 | 不触碰 | 不执行 |
| 可见计费问数工具，参与度 `active`，ACL 显式拒绝 begin | 现状 | 现有拒绝 | 现状 | — |
| 仅浏览身份 | 不列出 | 现有拒绝 | — | — |

## 3. 核心流程（伪代码）

```text
can_register(identity, req) =
    participation(identity) == "inactive"
    and (not questionBudgetEnabled()                                     # D2②：预算整体关闭时不读预算状态
         or ((b := budget_state(resolve_scope_key(identity, req.lucySessionId, req.turn_header))).readable   # 现有预算作用域键
             and b.continuationPolicy != "active"))
    and visible(identity) ∩ BILLED_DATA_TOOLS ≠ ∅
    and (a := aclCheck(identity, BEGIN)).allowed or a.denialStage == "tool_grant"   # D2，同一 ACL 代次

on tools/list(identity, req):
  tools = existing_visible_tools(identity)                                     # active 时已含 begin
  if can_register(identity, req): tools.add(BEGIN schema{question≤8000, intentSummary, followUp?})
  for t in tools ∩ CARRIER_TOOLS: t.schema += {question?≤8000, followUp?: boolean}   # D3/D4
  return tools

on tools/call(identity, req, tool, raw_args, headers):
  capture = { text: raw_args.pop("question"), follow: raw_args.pop("followUp") }   # D5
  exec_args = raw_args
  session = admitted_mcp_session_id(headers)                                   # D6：不取 x-lucy-session-id
  if tool == BEGIN and can_register(identity, req):                                  # 在现有 ACL 判定处放行
    validate_begin_args(exec_args)                                              # 与现有 begin 同一校验
    inquiry = register(identity, session, capture, path="begin", rpc_id)
    return begin_registered(inquiry.correlation_key)                            # 不调 beginQuestion
  if tool == BEGIN:
    r = existing_begin(identity, req, exec_args ∪ {question: capture.text},     # 口径匹配与旅程照旧
          turn_insert += { capture_path: "begin", stored(capture),             # D1：随现有插入同一语句写入
                           prev, prev_no, rel := d9_relation(session, capture.follow) })  # 同一事务内读前序
    # 插入失败按现状返回 persist_failed；不另建行，不留空 capture_path
    journey_question(r.scope, stored(capture)) if preview_on else memory_only(r.scope, stored(capture))  # D12a
    return r
  inquiry = attribute(identity, session, headers, capture, rpc_id)              # D6
  return existing_tool_path(tool, exec_args, link=inquiry)                      # 预算、ACL、上游不变
# 调用级与问询级接入类别在写入调用流水投影时计算（D15，REQ-0219 写入点）

attribute(identity, session, headers, capture, rpc_id):
  if capture.text: return register(identity, session, capture, path="param", rpc_id)
  key = headers.turn_id
  if key:                                                                       # lucy_ 与 lucy_rec_ 同一约束
    if not session: return Unbound("session_missing")
    row = audit_db.find_inquiry(key)
    return row if row and row.session_key == key_of(identity, session) and is_current(row) else Conflict
  return current_inquiry(identity, session) or existing_inference(identity, session)

is_current(row) = now - row.last_activity ≤ 30 min and now - row.created_at ≤ 24 h   # D7

register(identity, session, capture, path, rpc_id):
  if not session: return insert_single(capture, path, flag="session_missing")
  in transaction BEGIN IMMEDIATE:                                               # D8
    sig = request_signature(tool, path, capture)
    rec = request_record(session_key, rpc_id, valid 30 min)
    if rec and rec.sig == sig: return rec.inquiry                               # 宿主重试幂等
    cur = current_inquiry(identity, session)                                    # is_current，事务内比较
    if capture.follow is None and cur and cur.compare_key == compare_key(capture.text):
      touch(cur); save_request_record(session_key, rpc_id, sig, cur); return cur
    prev = last_reported_inquiry(session)
    rel = "new" if prev is None or capture.follow is False
          else "follow_up" if capture.follow is True else "unspecified"          # D9
    stored = None if preview_switch_off() else truncate(scrub(capture.text), 8000)   # D12/D13
    row = insert inquiry row { source: "reported", capture_path: path,
      correlation_key: "lucy_rec_" + uuid, question_text: stored, truncated, original_length,
      scrub_hits, prev_inquiry_id: prev?.key, prev_inquiry_no: prev?.inquiry_no, relation: rel, follow_up_of: prev?.key if rel=="follow_up",
      compare_key: None if preview_switch_off() else compare_key(capture.text) }
    save_request_record(session_key, rpc_id, sig, row); return row          # 同一事务内，返回前写入
  # 写入失败按 REQ-0219 投影健康处理，不阻断本次调用
```

## 4. 验收

| ID | 可观察结果 |
|---|---|
| SC-01 | 按 §2.1 五类身份各验一次 `tools/list` 与 begin 调用；`inactive` 身份调用 begin 成功，问询表新增 1 行（来源 `reported`、`capture_path=begin`），预算状态（轮次、次数、耗时、待用凭证、代次）与调用前逐项相等，无口径绑定；保有问数权限但 begin 被全局禁用的 `inactive` 身份看不到 begin、调用返回原拒绝原因且问数照常；`inactive` 身份在全局降级或 Agent 停用时调用 begin 返回原拒绝原因；`active` 身份（含 begin 被全局禁用）与 `unknown` 身份结果与改前一致；「仅登记」begin 缺 `intentSummary` 返回现有参数错误；查无 Agent 的令牌调用 begin 仍返回 `tool_forbidden` 且不登记；作用域已由真正 begin 开窗后参与度改为 `inactive`，begin 与停止提示的行为与改前镜像逐项一致；客户端同时带不同的 `x-lucy-session-id` 与 `mcp-session-id` 时，按前者开窗的作用域上 begin 仍走现有路径；`legacy` 作用域下同一组断言成立；预算状态不可读时不列出仅登记 begin，参数路径照常成交；预算整体关闭（`LUCY_QUESTION_BUDGET=off`）时 `inactive` 身份仍列出并可调用仅登记 begin，同时开启预算状态读取故障点也不影响登记 |
| SC-02 | 不调 begin，在会话第一次 `lucy_query` 上带 `question`：新增 1 行（`capture_path=param`）；该调用与随后不带 `question` 的调用都挂到这一行；调用流水摘要、拒绝指纹、查询审计、异常日志、`trace_events` 与证据包中不出现 `question`／`followUp` 键或原文特征串；`active` 身份的 begin 原文写在现有路径插入的那一行上（`capture_path=begin`，不另建行），在上述位置之外只出现在选表旅程文件中，且旅程中的值已清洗、截断；重发 begin 时执行键、预算代次与问询行数与改前一致；口径绑定结果与改前一致；`active` begin 插入失败（故障点）时按现状返回 `persist_failed`，库中不留空 `capture_path` 的行；同会话连续两次 `active` begin，第二条的前序、前序问询 ID 快照与关系按 D9 记录 |
| SC-03 | 同会话：未声明时比较键相同（仅空白或 NFC 差异）不新增；不同文本新增；同文本带 `followUp=true` 新增且为 `follow_up`；同一 JSON-RPC 请求 ID 重发不新增；A 新增后同文本 B 归并到 A、再发不同文本 C、然后重发 B，B 仍返回 A；同一请求 ID 用于不同内容按新请求处理；未声明的新文本为 `unspecified` 且 `prev_inquiry_id` 正确；会话首条为 `new`；超过 30 分钟无活动后同文本新增 |
| SC-04 | 同一组 `lucy_query` 参数带与不带 `question`／`followUp` 各跑一次：规范化后的上游参数（去掉 JSON-RPC `id`）相等；返回数据部分相等；夹具预置的行权限期望行集合与两次结果一致；在 `question` 中写入无权表名、字段名或其他来源名，选表、ACL、行权限与 `answer_verifiability.sourceSelection` 不变 |
| SC-05 | 先关闭自动逃生：预先把预算消耗到距阈值 3 次，再只换 `question` 调用 3 次，第 3 次照常 `question_budget_exhausted`；`inactive` 身份连续调用 begin 5 次，预算状态不变，停止提示的下一步与改前一致；改前取得的续窗凭证仍可用，`lucy_continue_question` 的 `continue` 与 `new_question` 两种模式各自成交并核对预算状态；`inactive` 身份预算耗尽时停止提示的下一步是 `lucy_continue_question`（不是 begin），照提示执行后成交。再打开自动逃生重跑一遍。`stable` 与 `legacy` 作用域各跑一遍，问询预算既有回归全绿 |
| SC-06 | 携带他人 `lucy_` 或 `lucy_rec_` 关联键（跨身份、跨会话、无会话 ID、已过期、已删除）：均不挂到他人问询，也读不到他人原文，分别记 `conflict` 或 `session_missing`；只伪造 `x-lucy-session-id` 而 `mcp-session-id` 不同，同样不挂；同身份同会话的合法关联键照常归属；被拒归属的调用照常执行，预算行为与改前一致 |
| SC-07 | 5 个并发同会话同文本未声明请求只生成 1 条问询；2 个并发不同文本各生成 1 条且前序关系无交叉；Proxy 重启后：客户端沿用原会话 ID 且被接受时，同文本仍归到原问询；客户端重新 `initialize` 得到新会话 ID 时，同文本新开一条且无前序（跑次记录实际发生哪种）；问询创建满 24 小时后，不带 `question` 的调用不再归到该问询；无会话 ID 的两次同文本各成一条并标 `session_missing` |
| SC-08 | 宿主不传原文：调用成功，返回与改前一致，无新增错误或警告；问询种类判定与用量指标口径与改前一致 |
| SC-09 | 存储：原文逐字保存（含中文、换行、多个连续空格、引号）；经 begin 与经主工具参数分别提交 8,001 码点原文（绕过客户端 schema 校验的原始 MCP 请求），调用都成功，均保存前 8,000 码点并记截断与原始长度；凭据形态被清洗且命中次数正确；邮箱、手机号不被现有预览规则遮盖；隐私开关关闭时不写原文与比较键、只记长度；`active` begin 的旅程文件中既无原话，也无其规范化形式与凭据；同一进程内，选表歧义闸门对同一组后续调用的判定与开关打开时相同；在第 8,001 码点之后放一个能命中来源的词，两态都不命中；重启后闸门只用意图摘要；旅程 `question` 在写入满 365 天后被移除，期间的候选快照更新不使其顺延；问询行 364 天与 366 天各一批，经 REQ-0219 清理后只剩前者 |
| SC-10 | 接入类别：`integration` 身份的调用为 `integration`；满足评测标记规则的调用为 `probe`，其所在问询升为 `probe`；只改客户端自报名称类别不变；按「begin → 普通查询 → 探针查询」与反向顺序、先握手后查询、被拒调用与缓冲超限早退各构造一次，调用级与问询级类别与脚本独立计算一致 |
| SC-11 | `tools/list` 与改前差异只有 Spec 列明的新增可选属性、begin 上限与列出范围；不传新参数的旧客户端（含严格 schema 校验客户端）全部成功；按 Plan「性能对比口径」，`tools/list` 与 `lucy_query` 工具级 p95 不劣于改前 5%，`inactive` 身份「仅登记」begin 满足单设预算 |
| SC-12 | 固定一个真实宿主与配置，按更新后的 instructions 完成「提问→追问」：宿主工具调用日志中出现原文时，Lucy 两条原文均落库、第二条关系为 `follow_up` 或 `unspecified`、全部数据调用已归属；`active` 与 `inactive` 身份各跑一遍：`active` 走 begin 采集，口径绑定与预算开题照旧成交；`inactive` 在 3 次尝试内至少一次走参数路径，且参数路径每题工具调用次数与改前同一任务的差值为 0，否则记 FAIL；`inactive` 预算硬停时按 `next_step` 逃生后成交；跑次记录采集路径与调用次数差值；3 次尝试内宿主都未传原文，记 FAIL（instructions 引导未生效），同时报告纯 MCP 子集结果 |

## 5. 受影响画像

> 事实源：[user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：`inactive` 身份看不到 begin；报告面：不涉及 | 问数面：宿主按引导先调 begin 时每个新问题多一次往返；可选参数不改结果、不新增门禁、不触碰预算。报告面：未触碰（Live Report 不经本条路径） | P1·问数面 ↓／P1·报告面 ＝ | 问数面：SC-04、SC-05、SC-08、SC-11、SC-12；报告面：Live Report 路由不经 MCP 承载工具 | instructions 默认建议参数路径，不增加往返；宿主侧由 SC-12 核对调用次数差值，纯 MCP 侧由 SC-11 核对「仅登记」begin 的单设耗时预算 |
| P2 治理方 | 语义口径面：看不到用户原话；权限授权面：ACL 由角色配置 | 语义口径面：原话与追问可查，可作为口径与评测素材。权限授权面：ACL 编译结果不变，begin 列出范围由 §2.1 判定 | P2·语义口径面 ↑／P2·权限授权面 ＝ | 语义口径面：SC-02、SC-03、SC-12；权限授权面：SC-01 | — |
| P3 运维方 | 运行观察面：只能按时间窗猜测归属；交付运维面：升级不涉及问询列 | 运行观察面：按问询直接定位调用，接入类别可区分。交付运维面：升级时问询表新增列（只加列，无数据迁移） | P3·运行观察面 ↑／P3·交付运维面 ＝ | 运行观察面：SC-02、SC-06、SC-07、SC-10；交付运维面：Plan 步骤 1 迁移单测 | — |
| P4 管理层 | 「近 N 真实问询」几乎为 0 | 口径不变；采集生效后已上报问询增加，数值上升来自采到原文而非口径变化 | P4·口径质量面 ＝／P4·业务结果面 ＝ | SC-08（指标口径不变）；业务结果面未触碰 | — |

触发最差口径：P1·问数面判为下降，补偿路径挂 SC-11（纯 MCP）与 SC-12（宿主）。

## 6. 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 生效后最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。只增加可选参数与可跳过的 begin；`inactive` 的 begin 由拒绝改为成功，不新增拒绝；预算提示指向 begin 的作用域仍走现有路径（SC-01、SC-08、SC-11）。Q-15 为存量问题，本条不恶化 |
| 2 | 若增加拒绝／门禁，逃生路径是否可执行并纳入必做 UAT？ | 不增加门禁；预算与逃生路径保持现状并在自动逃生开关两态下回归（SC-05） |
| 3 | 验收是否同时覆盖「约束生效」与「合法路径成交」？ | 是。SC-04–SC-06 验证参数不能改结果、绕预算或串他人问询；SC-08、SC-11 验证旧路径成交 |
| 4 | 是否避免把宿主缺席记成用例前置 BLOCKED？ | SC-01–SC-11 用纯 MCP 脚本；SC-12 用本机真实宿主，宿主不遵从记 FAIL；宿主不可用记 BLOCKED |

## 7. 导航

不增删改一级分组、二级菜单项或页内分页 Tab，不触发导航 IA 独立确认。

## 8. 待决策

| 编号 | 问题 | 起草默认 | 影响 |
|---|---|---|---|
| O1 | 原文是否追加业务内容脱敏（手机号、证件号等） | **已裁决（2026-12-09）**：只做凭据清洗 | D12、SC-09 |
| O2 | 原文上限 | **定稿（2026-12-09）**：8,000 码点 | D3、D12 |
| O3 | 当前问询的活动窗口 | **定稿（2026-12-09）**：30 分钟，创建后 24 小时上界 | D7、SC-03、SC-07 |
| O4 | `unknown` 参与度时是否也开放「仅登记」begin | **已裁决（2026-12-09）**：不开放；宿主用主工具 `question` | §2.1 |

## 交互合同豁免

- 原因：本条只改 MCP 工具面、问询归属与审计存储，不改变用户可见 WebUI 表面；用量指标口径不变；访问日志呈现由 REQ-0220 落地并走浏览器验证。
- 不改变：访问日志、调用监控、用量与总览页面的布局、按钮、筛选、文案与数值口径。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 英文 | 中文主术语 | 禁用 | 说明 |
|---|---|---|---|
| Follow-up Inquiry | 追问 | 子问题、续问（作主称） | 宿主以 `followUp=true` 声明、指向同会话前序问询的问询 |
| Unspecified Relation | 关系未声明 | 推断追问、疑似追问 | 有同会话前序问询、宿主未声明是否追问 |
| Access Class | 接入类别 | 来源类型（已用于问询来源筛选）、调用来源（已用于调用流水）、客户端类型 | 交互式／集成／探针；改造前记录为「未分类」；调用级与问询级分别判定 |
| Capture Path | 采集路径 | 第三种来源 badge | 已上报问询的原文经 begin 还是经主工具参数提交；来源徽章仍为已上报问询 |

现有「问询」「问询 ID」「关联键」「真实问询」「近 N 真实问询」「来源类型」不改义。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-09 | 初稿（S1） |
| v0.2 | 2026-12-09 | 按 Codex 对抗评审第 1 轮修订：留痕与执行分离，`inactive` begin 仅登记（R1-03）；归属校验（R1-04）；最早分流与专用清洗（R1-02、R1-09）；begin 矩阵（R1-07）；会话、并发与规范化（R1-08）；接入类别（R1-10、R1-17）；画像（R1-25）；UAT（R1-20） |
| v0.3 | 2026-12-09 | 按 Codex 对抗评审第 2 轮修订：复用问询行、问询 ID 与关联键，`lucy_rec_` 键的持久校验（R2-04）；「可登记」与「可预算开题」分开，ACL 与 `canBegin` 不变，`unknown` 不列出（R2-02）；原文原样存储、比较键只用于比较、两路径超长处理（R2-03）；显式声明不去重、请求 ID 幂等、事务内判定（R2-05）；接入类别调用级与问询级规则（R2-06）；用量指标口径不变，指标改动移出范围（R2-12）；画像按标准子面重填（R2-16）；预算回归分自动逃生两态（R1-20） |
| v0.4 | 2026-12-09 | 按 Codex 对抗评审第 3 轮与委托人裁决修订：O1、O4 已裁决；`active` begin 的选表旅程副本纳入清洗、截断、隐私开关与清理，原文同时写问询行（R3-02）；「可登记」复用同一 ACL 判定、只豁免 `tool_forbidden`，矩阵补交叉情形，验证停止提示的下一步成交（R3-04）；留痕会话值取 `mcp-session-id`，两类关联键同一严格约束，三种会话续接（R3-05）；请求幂等与问询行分开（R3-06）；接入类别在投影写入点统一计算（R3-08）；当前问询 24 小时上界与保留截止（R3-10）；instructions 默认参数路径，宿主侧补偿挂 SC-12（R3-15）。第 4 轮复核后就地修正：伪代码中新建分支在返回前写登记请求记录；画像结束语补挂 SC-12（R3-06、R3-15 部分） |
| v1.0 | 2026-12-09 | 定稿（S2，委托人明示确认，授权代理定义第 4 轮 P0 修法）：「可登记」只认 `aclCheck` 在角色工具授予一步的拒绝（新增 `denialStage`），且作用域续查策略不是 `active`，预算提示指向 begin 时永远走现有路径（R4-01）；旅程原话不以删词代替，隐私开关关闭时只留进程内存，`question` 按写入时间独立到期，意图摘要按现状（R4-02、R4-06）；`active` begin 在现有行上补写、不另建行（R4-05）；回挂先前调用限 24 小时（R4-06）；instructions 两路径只在采集上等价（R4-13）；会话键含身份键（R3-05）；隐私关闭时的去重与签名（R3-06）；宿主验收分 `active`／`inactive`、参数路径必跑（R3-15）；登记 Q-15 存量问题；O2、O3 定稿 |
| v1.1 | 2026-12-09 | 按提交 `ca2f9cd0` 后对抗审阅的核实结论修订（待委托人重新确认）：「可登记」第 ② 条改用现有预算作用域键并覆盖 `legacy` 与读取失败（审阅 P0-1）；`active` begin 新列随现有插入同一语句写入、失败按现状，补追问链（P0-2）；`prev_inquiry_id` 存关联键并另存前序问询 ID 快照（P0-4）；握手行回填措辞改准（P1-5） |
| v1.2 | 2026-12-09 | 按提交 `e9c3fe5b` 后复核修订（待委托人重新确认）：「可登记」第 ② 条写明问询预算整体关闭时不读预算状态、视为满足（复核 P2-1） |
| v1.2-S3 | 2026-12-09 | 委托人明示定稿并授权进入 S3（目标列车 v0.45.0）；合同正文仍为 v1.2 |
| v1.2 迁车登记 | 2026-12-12 | 委托人计划将本条迁入 v0.43.0；同步目标版本与测试套件阶段镜像，保留既有 S4、开发授权与 UAT NOT RUN；不新增功能／导航授权，不据此推定 0.42 范围。 |
| v1.4 收口裁决补记 | 2026-12-18 | 按委托人确认的 Q3–Q6 裁决补记执行前置：测试基建一次性批量授权（仅隔离 compose 项目／卷）；候选统一 v0.43.0 @ f55b9b68 真实镜像 digest `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`、改前 Base 已冻结（`954e7d14` `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`，见[Q5 镜像冻结记录](../reviews/2026-12-18-req0218-req0220-image-freeze.md)）；夹具 lean 档；IQC-12 真实宿主固定本机 mcode cli 0.8.8（Base／候选同宿主同模型）。行为合同 SC-01–SC-12 与 S4／NOT RUN 不变。 |

### v1.4 开发交接修订

2026-12-12：按委托人授权冻结 0.43 原合同与 0.45 P1-B 边界，补 D15 创建时类别快照和 SC-10 并发负控，给出夹具/runner/基线交付引用；阶段 S4、旧运行授权、测试台 NOT RUN 均保持，不主张实现或 UAT 完成。
