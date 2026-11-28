# REQ-0126 Spec／Plan／UAT 对抗评审记录

| 元数据 | 内容 |
|---|---|
| 评审对象 | Spec／Plan／UAT-SUITE-QUERY-BIND-BLAST／设计 v0.2 |
| 评审人 | Kimi Code（只读对抗；主会话落盘并修订） |
| 日期 | 2026-11-28 |
| 效力 | ≠ 开发授权；≠ UAT PASS；≠ 可上线 |
| 最终结论 | **Approve with nits**（轮次 2 后主会话闭合 B8；B1–B8 CLOSED；委托人授权定稿 S2） |

## 轮次 1

## 1. 结论

  **Request changes**。

  设计 v0.2 的裁定（OQ-1–6、爆炸半径底线、压测强制）本身自洽，与 P1-91 确认协议同向；但升出的 Spec／Plan／UAT 三件套存在两类硬伤：**(a) 自家机器门禁实测已红**（`lint:spec-docs` exit=1、`lint:uat-verdict` FAIL，非推测）；**(b) 合同主线「约束生效」半环零真实入口证据**，爆炸半径压测判定句可被串行放水绕过。当前形态若定稿， Wave 1／Wave 2 收口均不可判定。

  ## 2. 阻断表

  | B# | 级别 | 位置 | 问题 | 最小补丁意图 |
  |---|---|---|---|---|
  | B1 | 阻断（机检实测） | `docs/qa/uat/INDEX.md` REQ-0126 行 ↔ `docs/qa/uat/suite-faces.json` | INDEX 已挂 `UAT-SUITE-QUERY-BIND-BLAST`，但 suite-faces.json 未同步登记。实测 `npm run lint:uat-verdict` → `[FAIL:missing-faces-declaration] UAT-SUITE-QUERY-BIND-BLAST`，strict 违规 1，整体未通过。CONVENTIONS「INDEX 新增套件行必须同步登记」被违反，PR CI／pre-push 必红 | suite-faces.json 补登记：faces 至少 `["api","mcp"]`（若 QB-07 转必做则含 `webui`）、`tier: strict`；并按升级验收底线 #4 预写 `mip exempt` 理由（本条改 MCP 错误文案／删除对象行为，非问询热路径时延） |
  | B2 | 阻断（机检实测） | Spec 头部／Terminology Compliance／交互合同豁免／§4；Plan 头部 | 实测 `npm run lint:spec-docs` exit=1，本条新增 6 处违规：Spec 未被 `docs/README.md` 索引（`index`）；缺「核心流程（伪代码）」／「Core Algorithm」小节或伪代码豁免声明（`pseudocode`，现有「## 4. 伪代码（门禁核心）」节名不被识别）；Terminology Compliance 缺 "This feature follows" 句式与 "New terms:" 字段（`term-shape`×2）；交互合同豁免首列标签应为「原因」（`interaction-contract`）；Plan 未被 `docs/plans/README.md` 索引（`index`） | 按 lint 文法逐条修形：节名／句式／标签对齐；两个 README 索引补登记。均为文档形状修复，无设计变更 |
  | B3 | 阻断（假绿主线） | Spec SC-05/06／D4／OQ-2；suite.md 必做表；cases.md | **确认门禁全链零真实入口证据**：SC-05/06 仅「API 单测」，UAT 六条全是 MCP 爆炸半径臂——「validate 出 warning → publish 409 → `acknowledgeQueryBindRisk` → 成交 → 审计 `queryBindAcknowledged`」这一本条存在理由（原始投诉＝上传未拦截）无任何真实跑次用例；OQ-2 已裁 PUT／import／单表写同要求确认，但无 SC 封堵旁路。实现方只交 warning＋MCP 文案、publish 永不 409，现有 SC／UAT **无一变红** | 套件增必做用例（如 UAT-QB-08，API 全真臂）：坏配置 validate→断言 warning＋code→publish 无确认 409＋`pendingConfirmations`→确认成交→审计行可查；并加 PUT／import 旁路 409 断言。SC-05/06 证据列补「UAT-QB-08」 |
  | B4 | 阻断（主路径可用性） | Spec SC-12／交互合同豁免；cases.md QB-07 | **WebUI 逃生缺席且被写成可选**：实测 `webui/src` 对 `pendingConfirmations` **零匹配**，`SemanticAssetPublishDrawer.tsx` 仅硬编码 `confirmOverwrite` 复选框——query-bind 409 到达 WebUI publish 时无任何确认控件与下一步指引，治理方唯一逃生是绕开 UI 裸调 API。SC-12／QB-07 均为「若做／可选」，等于允许该状态收口，撞 DEVELOPMENT 第一性原理 #2（逃生同部署可达）／#3（拒绝须有可执行下一步） | 二选一写进合同：(a) SC-12 转必做，WebUI 确认控件纳入 Wave 1 范围；(b) 明示 Wave 1 WebUI publish 对 query-bind 409 的诚实阻断文案＋指向 API 确认的可执行 `next_step`，并将该文案纳入 QB-08 断言。不允许维持「可选」 |
  | B5 | 阻断（压测不可判定） | Spec SC-14／OQ-6；cases.md UAT-QB-06 | 判定句三重放水：(i) 阈值自称「Spec 冻结」但 Spec 只写「预裁」，冻结动作落空；(ii)「持续 ≥30s **或** ≥40 次合计成交」——40 次串行 3 秒刷完即满足，设计 §9.3 明文禁止的「单表串行冒充并发压测」从 cases 判定句复活；(iii)「失败率＝0 **或** 仅允许可归因瞬时网络错误且重试成功」＋「同 token 多 flight，按测程能力」——并发度与失败豁免均可自由裁量。另 SC-14「N 次矩阵」的 N 未定义；QB-06 期望「坏表查询可并行骚扰」在步骤中无对应操作 | 定稿时冻结单一判定：并发 ≥4 **且** 持续 ≥30s **且** 合计成交 ≥40（三者并集，删「或」）；失败率＝0，瞬时错误豁免须跑次内附逐条归因证据且重试成交；明确「多 flight」的并发判据（在飞请求数 ≥4 的测量方式）；「坏表并行骚扰」补进步骤或删出期望 |
  | B6 | 阻断（lint／hook 无落点） | Spec SC-13；Plan Task 4／文件影响面 | SC-13 是 Wave 1 收口门槛 A 的唯一载体，但落点全空：Plan 只写「`scripts/lint-*.mjs` 或扩展现有 lint」「CI／hook 配置」——无脚本名、无 npm script、无挂载点（pre-push？CI job 名？）；且「禁止 Schema／连接全局熔断」无可机检定义（lint 检查什么？错误码黑名单？词表快照？夹具断言？），设计 §9.1 A 层「爆炸半径不变量在夹具中可断言」与 Task 4「合同回退」表述亦不一致 | Plan 冻结：lint 脚本路径与 npm script 名、挂载点（pre-push hook 与 CI job 名）、机检规则清单（六个 warning code 词表快照；query 路径错误码／文案禁止词表；爆炸半径夹具断言的文件位置）。SC-13 证据列写具体命令 |
  | B7 | 阻断（SC 覆盖缺口） | Spec §3 SC 表 ↔ §2.1 D2/D6／§2.3 OQ-1 | 合同项无验收编号：D2 四 code 中 `QUERY_BIND_DIALECT_HINT`、`QUERY_BIND_IMPORT_DROPPED` 无 SC；D6 executionEvidence 诚实化无 SC；设计 §3「探针未跑通→不进入 `acknowledgeQueryBindRisk`」无 SC（探针超时被做成 50ms 即可让 L2 永不触发且文案合规，见反例 5）；OQ-1 已裁「batch 计划摘要必须可见风险」无 SC——batch 旁路的唯一防线不可验收 | 增补 SC（或并入既有 SC 断言）：方言 hint 已知引擎触发／未知引擎静默；import 丢键升 warning；probe 失败→`blocked_evidence` 且不产生确认项；batch validate 摘要含风险段。探针超时预算区间在 Spec／Plan 冻结 |

  ## 3. nit 表

  | N# | 位置 | 问题 |
  |---|---|---|
  | N1 | `docs/governance/e2e-ledger.md` REQ-0126 行；`scripts/uat/check-e2e-ledger.mjs` | 行内写 `UAT-QB-R0`–`06`，cases 实际编号为 `UAT-R0`＋`UAT-QB-01..06`，无 `UAT-QB-R0`；且 REQ-0126 未加入脚本 REQUIRED 清单（头注释要求与 §2 保持同步，实测脚本 PASSED 是因它不反向校验） |
  | N2 | Spec SC-03/04 证据列；cases.md QB-03 步骤 3 | 「单测＋demo」的「demo」不是 Plan 验收定义的三类证据（单测／lint／UAT 跑次）；QB-03 步骤 3 的 L2 warning 断言挂「（若 Wave 2 已实现）」条件句——QB-03 本属 Wave 2 强制，条件恒真，应改为强制步骤 |
  | N3 | Spec §4 伪代码／D4 | query-bind 409 的错误码未命名；与 overwrite／shadow 三门禁同时命中时的优先级及 `pendingConfirmations` 列序未定义（P1-91 已定双门禁优先级：`OVERLAY_MANIFEST_CONFLICT` 优先）；`riskDigest` 与既有 snapshot TOCTOU 复验、batch `planDigest` 的叠加关系未写 |
  | N4 | Spec §2.3 OQ-6；受影响画像表 | OQ-6 丢设计「可随 scale baseline 上调」口径；P3 运维方判定「↑／＝」双值，不符合 `↑／＝／↓` 单值判定惯例 |
  | N5 | cases.md QB-06 期望；fixtures.md 坏列臂 | 「坏表查询可并行骚扰」无对应步骤；坏列臂未指定具体被引用的 measure／grain 列名，跑次自由度偏大（建议 fixtures 冻结列名） |

  ## 4. 对抗反例摘要

  1. **门禁未接线假绿**：实现只交 L1/L2 warning＋MCP 文案，`publish` 永不返回 409（D4 未接线）。SC-01–04 单测绿、QB-01–06 全绿、INDEX 可主张 PASS——而原始投诉「错误 YAML 上传未拦截→MCP 失败」的上传半环依旧。现有材料中无任何用例会红（SC-05/06 是实现方自证的单测）。
  2. **串行冒充并发压测**：QB-06「≥30s **或** ≥40 次」＋「同 token 多 flight，按测程能力」＋「失败率＝0 **或** 可归因瞬时错误」——跑 40 次串行快查 3 秒收工即声称满足「≥40 次合计成交」。设计 §9.3 明文排除的情形，在 cases 判定句里复活。
  3. **batch 旁路零确认**：把含 `QUERY_BIND_REF_UNKNOWN` 的 source 塞进维护包 batch publish——OQ-1 已裁不走 409 确认链，唯一防线是「计划摘要必须可见风险」，但该句无 SC。实现连摘要都可不展示，风险配置零确认落盘，方案 B 形同虚设且无跑次变红。
  4. **WebUI 逃生缺席**：治理方在 WebUI publish 收到 409＋`pendingConfirmations:["acknowledgeQueryBindRisk"]`——实测 `webui/src` 无任何 `pendingConfirmations` 渲染，publish drawer 只认 `confirmOverwrite`。UI 内无控件、无下一步，唯一逃生是 curl。SC-12/QB-07「可选」使该状态可收口，直接违反第一性原理 #2/#3。
  5. **探针超时豁免化**：L2 只有「单表有界超时」无预算下限。实现把超时设为 50ms，全部 probe 永远 `blocked_evidence`「没验到」——L2 warning 永不产生、永不需确认，且文案完全合规（「没验到」≠「配置错」）。SC-03 只断「不伪造成 TABLE_MISSING」，不断探针预算合理性；B7 的 SC 缺口使此路径无判定。

  ## 5. 已核实防线（防复审重复）

  - **状态镜像一致**：Spec 头部／Plan 头部／INDEX 行／e2e-ledger 行／需求池 README 行五处均为 S1、开发未授权、NOT RUN，无冒充 PASS；`check-e2e-ledger.mjs` 实测 PASSED；`lint:terminology` 实测 PASS。
  - **防假绿文字已在位**：fixtures.md「实现未落地时」节明文「未落地保持 NOT RUN／BLOCKED，不得记 PASS」；cases.md 头部禁 CR／单测冒充、点名「假绿＝只验 warning 不验兄弟表成交」；设计 §9.3 三类不算压测证据。
  - **爆炸半径 MCP 侧判定句已在**：QB-03/04/05 期望均含「兄弟表成功」＋QB-03 禁「整连接／整 Schema 一律拒查」；QB-04 含「同表未引用路径（若有）」加测。
  - **与 P1-91 无协议冲突**：OQ-1 batch 不硬阻断与 P1-91 OQ-5 已裁口径一致；`pendingConfirmations` 组合确认、409 保留 snapshot、TOCTOU 复验均同构于 P1-91 既有协议（`confirmOverwrite`／`allowManifestShadow` 模式扩展）。
  - **唯一注入点真实存在**：`runSemanticTableCheck` 已被 publish 门禁（`semantic-assets.ts:2845`）、batch（`semantic-batch-routes.ts:313`、`semantic-batch-service.ts:683`）、importer 三通道共用，且有功能合同测试（`semantic-batch-functional-contract.test.ts:272-276`）断言共用关系——「禁止另开平行规则集」有既有机制承载。
  - **需求台已登记**：`docs/backlog/README.md` REQ-0126 行存在且阶段码 S1 与 Spec 同码；三台账勾连（需求池／Spec／Plan／套件／ledger）除 B1/B2 所列索引缺口外已建立。

  ---

  **复审触发条件**：B1–B7 修补后重跑 `lint:spec-docs`／`lint:uat-verdict` 应全绿；B3/B4 的用例与 SC 落位后，本轮反例 1–4 应各有至少一条会红的判定句。

## 轮次 2

**结论（Kimi）：Request changes（新增 B8）。** 主会话已按 B8 修补 Plan 验收口径 SC-01–SC-19、Task 2 认领 batch／UAT-QB-08／09、Task 7 Wave 1 强制跑次集、INDEX 去掉 QB-07 条件句。

### B1–B8

| # | 状态 |
|---|---|
| B1–B7 | CLOSED（Kimi R2 核实） |
| B8 | CLOSED（主会话修补 Plan／INDEX 后） |

### nit（R2，定稿时已跟进）

| N# | 处置 |
|---|---|
| N1 REQUIRED | CLOSED：`check-e2e-ledger.mjs` 已加 REQ-0126（无 latestRun） |
| N2 ledger 版本 | CLOSED：行内 S2｜v1.0 |
| N3 INDEX QB-07 | CLOSED：去掉条件句；Wave 1 强制 |
| N4 Spec UAT-QB-R0 | CLOSED：改为 UAT-R0／UAT-QB-01–09 |
| N5 fixtures 列名 | CLOSED：冻结 `superstore_orders.Sales` |
| N6 OQ-6 scale | CLOSED：可随 scale baseline 上调 |
| N7 Task 5 预算 | CLOSED：Plan Task 5 承载 SC-17 |
| N8 digest 叠加 | CLOSED：Spec D4 补 riskDigest／snapshot／planDigest |

### 终轮

**Approve with nits**。委托人 2026-11-28 授权「Kimi 两轮对抗＋定稿」→ Spec／Plan 升 **v1.0／S2 终稿确权**；**开发未授权**。

---

### Kimi R2 原文摘要

## 1. 结论

  **Request changes**（新增 B8 一条阻断）。

  B1–B7 七条修复全部属实、机检全绿，五处反例各有会红判定句。但复核发现 **Plan 与 Spec／suite 的 Wave 1 出口集断链**：Spec 已扩至 SC-19、suite 定 QB-07/08/09 为 Wave 1 收口强制，Plan 验收口径仍写「SC-01–SC-14」、任务分解无 batch 摘要落点、Task 7 跑次清单仅「UAT-QB-01–06」。两份合同对 Wave 1 必交集合各说各话，收口不可判定——与 R1 B3/B6 同类。修复成本极低（改两行＋补一个任务归属），但必须修。

  ## 2. B1–B7 逐条核实

  | B# | 状态 | 核实证据 |
  |---|---|---|
  | B1 | **CLOSED** | suite-faces.json:500-512 已登记：`faces:["api","mcp","webui"]`、`tier:strict`、`mip.exempt` 含理由；实测 `lint:uat-verdict` 全绿且无本套件 WARN |
  | B2 | **CLOSED** | 实测 `lint:spec-docs` blocking 列表 0 处命中本条（exit=1 系 `source-write-api-honesty`／`design-system` 等存量文件，与 REQ-0126 无关）；`docs/README.md:50`、`docs/plans/README.md:10` 均已索引；术语／伪代码节名／交互合同标签文法均过 |
  | B3 | **CLOSED** | QB-08 入必做表（suite「必做：UAT-R0、UAT-QB-01～09，可选：无」）；步骤含 validate warning→publish 409→确认成交→审计＋步骤 4「PUT／import 旁路」；SC-05/06/16 证据列均挂 UAT-QB-08；反例 1 已有会红判定 |
  | B4 | **CLOSED** | SC-12 转必做（「`/catalog` 上传／确认面必做；浏览器＋计时」，证据 UAT-QB-07）；Plan Task 4b 入 Wave 1；交互合同 `/catalog` 错误态含风险摘要＋`pendingConfirmations`＋`nextSteps`；第一性原理检查表 #2/#3 已答「是」 |
  | B5 | **CLOSED** | SC-14 冻结三元且联：「在飞≥4 **且** ≥30s **且** 成交≥40；失败率＝0」；QB-06 步骤 1 要求跑次记录 in-flight 测量方式、步骤 2 补坏表并行骚扰（≥10 次）、期望明写「不得串行刷满 40 次冒充并发」 |
  | B6 | **CLOSED** | `scripts/lint-query-bind-contract.mjs` 已落盘且 PASS；npm script `lint:query-bind-contract` 已挂 package.json:24；Plan Task 4 冻结 pre-push＋CI job `query-bind-contract` 及机检规则（8 词表＋熔断禁语＋不连坐语言），脚本与冻结口径一致 |
  | B7 | **CLOSED** | SC-15（方言 hint）／SC-16（import 丢键）／SC-17（probe 失败不进确认项＋超时预算 [2s,30s] 默认 10s）／SC-18（禁「本期不要求实库」掩盖）／SC-19（batch 摘要）全部增补；反例 3/5 已有判定句 |

  ## 3. 新阻断

  | B# | 级别 | 位置 | 问题 | 最小补丁意图 |
  |---|---|---|---|---|
  | B8 | 阻断（收口不可判定） | Plan 头部「验收」行＋§验收（plan.md:9、:101）↔ Spec §3（SC-15–19）；suite.md:23；plan.md:85 | 三方 Wave 1 出口集断链：①Plan 两处写「SC-01–**SC-14**」，Spec 本条出口已 SC-01–**SC-19**；②SC-19（batch 计划摘要可见 `queryBindRisks`）在 Plan 任务分解**零落点**（文件影响面无 batch 路由，Task 1–8 无一条认领）；③suite 明定「QB-07／08／09 为 **Wave 1 收口强制**」，而 Task 7 跑次清单仅「UAT-QB-01–06」，QB-08／09 无任何任务含跑次动作。实现方按 Plan 交付 Task 1–4b、依「SC-01–SC-14」主张 Wave 1 收口时，batch 摘要可零实现而两套合同无一处变红 | Plan 验收口径改「SC-01–SC-19」；SC-19 归位（Task 2 扩 batch 写入口或新增 Task，文件影响面补 `semantic-batch-routes.ts`／`semantic-batch-service.ts`）；Task 7 跑次清单补 UAT-QB-07／08／09（或注明 QB-07 归 Task 4b、QB-08 归 Task 2 跑次），使 suite 的 Wave 1 强制集与 Plan 一一对应 |

  ## 4. nit 表

  | N# | 位置 | 问题 |
  |---|---|---|
  | N1 | `scripts/uat/check-e2e-ledger.mjs:14` REQUIRED | R1 N1 前半已修（ledger 行编号改为 `UAT-R0`＋`UAT-QB-01–09`），但后半未修：REQ-0126 仍未加入 REQUIRED 清单（脚本头注释要求与 §2 同步） |
  | N2 | `docs/governance/e2e-ledger.md:32` | 行内仍写「S1｜**v0.1-draft**」，Spec／Plan／INDEX 均已 v0.2-draft，版本镜像滞后 |
  | N3 | `docs/qa/uat/INDEX.md:11` | 「QB-07 仅当有 WebUI 确认控件」为 B4 修订前的旧条件句，与 QB-07 现必做、SC-12 Wave 1 必做直接矛盾 |
  | N4 | Spec 闭口层级（spec:29） | 「**UAT-QB-R0**／01–09」——`UAT-QB-R0` 是不存在的编号（实际 `UAT-R0`），R1 N1 同类问题在 Spec 侧复现，SC↔用例回链断一格 |
  | N5 | fixtures.md 坏列臂 | 仍未冻结具体被引用列名（「一被 measure 引用的列」），QB-04 跑次自由度偏大（R1 N5 后半未修） |
  | N6 | Spec §2.3 OQ-6 | 仍缺设计稿「可随 scale baseline 上调」口径（R1 N4 前半未修；P3 判定已改单值，该半已修） |
  | N7 | Plan Task 5 ↔ Spec §2.2／SC-17 | probe 超时预算 [2s,30s] 默认 10s 仅冻结在 Spec，Task 5 内容未承载，实现方只读 Plan 会漏掉预算约束 |
  | N8 | Spec §4 伪代码 | `riskDigest` 与 P1-91 snapshot TOCTOU 复验、batch `planDigest` 三者的叠加／优先级关系仍无一句交代（R1 N3 残余） |

  ## 5. 残余反例

  R1 反例 1–5 复核均已有会红判定句（QB-08／SC-14 三元／SC-19＋QB-09／SC-12＋QB-07／SC-17 预算），无旧反例复活。**新增 1 条**：

  - **B8 反例**：实现方交 Task 1–4b，跑通 SC-01–14 单测＋lint，按 Plan「Wave 1：A＋B」「SC-01–SC-14」主张 Wave 1 收口。此时 batch 通道计划摘要可完全不含 `queryBindRisks`（SC-19 无任务认领）、UAT-QB-08／09 无跑次动作——suite 声称的 Wave 1 强制集与 Plan 验收范围无交集，委托人在两份文件之间无法裁决收口成立与否。这正是 R1 B3「收口不可判定」的失败类在 Plan 侧的残余。

  ---

  机检复跑基线（供 R3 直接引用）：`lint:query-bind-contract` exit 0；`lint:uat-verdict` exit 0、strict 违规 0；`lint:spec-docs` exit 1 但本条 0 命中（blocking 均为存量他条）；`check-e2e-ledger` PASSED。

