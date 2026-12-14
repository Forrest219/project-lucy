# REQ-030-098 推进至 S5 收口 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 执行编排 Plan / v0.6（2026-12-12 实现回写；对应 Spec v1.3.1） |
| 日期 / 功能编号 | 2026-12-08 / P1-77／REQ-030-098 |
| 状态 | S4.1｜v1.3.1 实现修复（2026-12-12）。MIX 分列／相对时延、宿主采集与计时差集已代码修复，本地单测 46/46 通过；正式双宿主 live／PERF／MIX 仍 NOT RUN。原生 MCP 宿主能力与配置隔离待当前候选 R0 实测，不再依赖 REQ-030-096 封存。本轮执行代码修复、独立 CR 与本地回归，不做镜像验证，不主张 UAT 通过。 |
| 阶段 | S4.1 |
| 授权边界 | 2026-12-12 委托人后续明确授权「实现落地」，覆盖本轮发现的 MIX 分列及相对判定、宿主采集与计时缺陷和本地回归；本轮不做镜像验证。前轮 v1.3 的「仅文档」限制仅适用于当次套件维护，不覆盖本轮后续授权；既有正式 UAT 与宿主替换边界不变。 下文正式运行步骤不表示本轮已执行 UAT。本文件只编排已有授权范围内的测程／夹具补齐与正式 UAT 执行顺序。P0-7 开关默认裁定已于 2026-12-08 由委托人裁定「默认开启」并落地（Spec v1.2③ 合同落地，`adaac083`）；正式 `UAT-CTX-DEFAULT-*` 的解锁条件＝历史 P0 工程出口＋当前 Spec §3.1／cases R0 的原生宿主、配置隔离与已修判定器版本／输入契约核验，不再要求 REQ-030-096 候选 A 的封存回执。G-B…G-F 按 2026-12-08 委托人「授权精简」决议执行（见下节）；精简不改 SC-01–08 证据要求。`scripts/uat/` 测程与夹具补齐在既有 2026-11-23 授权范围内。 |
| 验收 | SC-01–08 逐项证据见本文「验收」小节；S5 准入以测试台必做项全过＋落盘跑次为准 |
| 合同 | [Spec v1.3.1](../specs/lucy-20261123-default-business-context-adoption-spec.md) SC-01–08 · [实施 Plan v1.3.1](lucy-20261123-default-business-context-adoption-plan.md) · [UAT 用例](../qa/uat/suites/context-content/cases.md#默认使用业务上下文) · [夹具](../qa/uat/suites/context-content/fixtures.md#默认使用业务上下文夹具) |
| 出口 | SC-01–08 全部通过并落盘双宿主跑次、PERF／MIX 证据与注入快照后，登记 [INDEX](../qa/uat/INDEX.md#默认使用业务上下文) 并推进 `S5`；锁仓前仍不绿则按 [处置单 §7.3](../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md) 写明去向 |
| 不主张 | ≠ UAT PASS；≠ 功能合同收口；≠ 可上线；≠ 改变 0.40 准入纪律（波次 1 全绿前不给非核心发新运行代码授权） |

## 目标

在同一冻结构建上以 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS` 开关构造 A（关闭）／B（开启）对照，完成双宿主 live、归因对照、PERF 与 MIX，使 SC-01–08 全部取得可复算的落盘证据；将实测结果登记测试台，再按证据推进 Spec 至 `S5` 并同步已有状态镜像。解封前先把采集器在线采集与 `05`／`06` 夹具补齐，把正式跑次从手工长流程压成一键可复跑。

## 当前执行缺口与已修实现（2026-12-12，未执行新跑次）

1. **宿主能力与隔离**：2026-12-08[中间跑次](../qa/uat/suites/context-content/runs/2026-12-08-p1-r0-sc01-partial.md)已发生 ksxc exec 零 MCP 工具／300s 超时、机器级配置串入及仓库知识回退。旧 adapter probe／wrapper dry-run 不证明该前置解除。当前候选须逐宿主原生 MCP 验活、显式模型与仅目标 server 的隔离回执；不静默换宿主，不用 Bash 代发或仓库知识补齐。
2. **判定器／采集器已修**：本轮已补 MIX 原始／底座／098 分列、逐窗逐种类首结果与终态 P95／max、固定 W2 写窗、冻结指纹与逐 gate 保守归因；采集器已修 EOF、尾事件、在线时钟与实际答复时刻，支持 KSXC 原生事件但不伪造宿主可用性。46/46 本地单测通过。正式执行仍须按 Spec §3.1／cases 的回执契约核验候选、四指纹与时间证据，保留原始输出；本地校准不替代正式 MIX。
3. **正式证据**：live、PERF、MIX 仍 NOT RUN。旧规模 R0 与 SC-01 注入快照不等于当前候选已通过；候选、宿主或夹具变更后重新冻结。改前“6／2”反例不证明当前代码仍错。旧 ACL 组独立结论保持。

## 进展探查（2026-12-08，`lucy-v0.40 @ adaac083`；历史工程基线）

### 已完成（P0 主链路）

| 项 | 事实 | 证据 |
|---|---|---|
| P0-1 台账对齐 | INDEX／台账／backlog 统一 `S4.1｜NOT RUN`，v1.2 解耦去向登记 | 提交 `04130ce2`、`33d80ce8` |
| P0-2 SC-08 | 六分支注入快照＋注入单测 log；单测 exit 0 | `inbox/uat-ctx-default-2026-12-08/`（`sc08-snapshots/`、`sc08-injection-tests.log`）；[INDEX 登记](../qa/uat/INDEX.md#默认使用业务上下文) |
| P0-3 判定器 | calibrate 28/28＋单测 27/27 当日回执 | 同上目录 `b2-calibrate.json`、`b2-unit.log` |
| P0-4 convert | 轨迹→回执转换器＋7 份合成轨迹夹具＋单测 3/3＋npm 入口 `uat:ctx-default:convert`；kscc 2026-11-23 轨迹离线回放判 02／03／04 FAIL、02E／03E／04E PASS | 提交 `a74d0d51`；`receipts-kscc-replay.json` |
| P0-5 默认组身份 | seed/cleanup 全绿：9 行合成表（7/2/3 独立 SQL 自检）、M17 manifest 读-合并-上传、overlay 发布、Wiki＋ACL preview/digest 流、积压晨检／履约晨报双 Skill、MCP 探针（region-only 查询值 8 正确、wikiMarker 命中）、按序清理（skills→wiki→agent→role＋enabled_tables 恢复＋表 drop）回执 | 提交 `a792b8a4`；`seed-default-evidence.json`、`cleanup-default.json` |
| 宿主 adapter | kscc／ksxc adapter probe 就绪 | `scripts/e2e/adapters/kscc.mjs`、`scripts/e2e/adapters/ksxc.mjs` |
| 开关机制 | `contextAdoptionInstructionsEnabled` 已实现并经注入单测覆盖 | `webui/server/proxy/mcp-proxy.ts:2743` |

### 剩余缺口（距 S5，按依赖序）

| 编号 | 缺口 | 性质 | 预估 |
|---|---|---|---|
| ~~G-A~~ | ✅ **已裁定并落地（2026-12-08）**：委托人裁定「默认开启，给 agent 输入上下文」；`contextAdoptionInstructionsEnabled()` 语义翻转为 unset＝B、显式 `0`／`false`＝A；契约单测 33/33 pass，回执 `inbox/uat-ctx-default-2026-12-08/p07-switch-default-ruling.md` | 已解除 SC-01 冻结阻塞 | — |
| ~~G-B~~ | ✅ **已实现并 dry-run 验证（2026-12-08）**：run wrapper（spawn 宿主 adapter stream-jsonl 直连 Proxy → 轨迹落盘 → 判定器 schema 回执）；审计关联＝事后对账（tool＋user_id＋用例时间窗，`access_log` 命中，规则随回执披露）；`npm run uat:ctx-default:run`；同时修复 convert 的 `answer{text}` schema 偏差与 kscc `${VAR}` 插值。链路证据见 [跑次](../qa/uat/suites/context-content/runs/2026-12-08-cursor-098-gb-run-dryrun.md) | 仅证明 wrapper／对账链路；宿主原生 MCP 前置仍见上方缺口 | — |
| ~~G-C~~ | ✅ **已完成（2026-12-08）**：05 独立 Source/角色（口径写入语义度量 `effective_order_count`；无 Wiki/Skill 工具通道）＋06 五态夹具（未命中/工具级无权限/读取失败 chmod 注入/冲突双页/Skill 缺失）＋分身份探针（05 effective＝3〔无日期窗〕、06 readFail isError＝true）；`expected-06.json` 生成。发布门根因（grain/measure 须声明源输出列）与 05 角色顺序问题已定位修复，见 [事故注记](../qa/uat/suites/context-content/runs/2026-12-08-artifacts/incident-gate-overlay-blocked.md) | seed 全绿（nonce `412bb34e`）＋cleanup 全 200 | — |
| ~~G-D~~ | ✅ **已完成（2026-12-08）**：宿主冻结＋PERF／MIX 预登记见 [runs/2026-12-08-098-host-freeze.md](../qa/uat/suites/context-content/runs/2026-12-08-098-host-freeze.md)；ksxc adapter 增 `LUCY_E2E_KSXC_MODEL`→`-m` 钉模型 | — | — |
| ~~G-E~~ | ✅ **已完成（2026-12-08）**：SC-08 快照＋B2 回执＋P0-7 回执＋回放回执＋expected-06＋事故注记归档至 [runs/2026-12-08-artifacts](../qa/uat/suites/context-content/runs/2026-12-08-artifacts/README.md)；INDEX 改指 committed 路径 | — | — |
| G-F | **冻结构建前置** → **精简实现**：`git worktree` 从 HEAD 切干净 checkout 出构建（其他席位在途文件不受影响）；冻结指针记录 HEAD＋dirty 清单（仅记录，不作带 dirty 开跑许可） | P1-1 输入 | ~0.25 天 |

### 2026-12-08 精简决议（委托人授权）

1. G-B 审计关联降为事后对账（对账规则须在跑次报告披露，否则判定器 `BLOCKED`）；
2. G-C `06` 的受控超时取「正文读失败」分支（cases.md 原文二选一）；
3. G-D 冻结物并入 run 配置与跑次报告，不另立文档；
4. G-E 只归档小文本工件；
5. G-F 用干净 worktree 构建，不等其他席位提交。

**不可省的硬边界**：SC-01–08 的 P1 证据要求、双宿主 live、PERF／MIX 实测；夹具 seed/cleanup 回执；正式跑次不接受纯手工证据。

## 依赖链（v1.2 解耦后）

```text
同一冻结构建（gitDirty=false＋镜像摘要＋夹具哈希＋宿主清单）
  ├─ A ＝ 同一构建，LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0
  └─ B ＝ 同一构建，开关开启（产品默认＝B，P0-7 已裁定落地）
      → 原生 MCP 宿主／配置隔离＋已修判定器版本／输入契约核验
      → R0 规模与独立 SQL 预检 → SC-01 归因对照 → live 01–06 → PERF → MIX
      → judge 复算 → 双宿主 runs → INDEX 登记实测结果 → Spec 推进 S5／状态镜像同步
```

098 无下游。`05`／`06` 夹具只依赖 seed 脚本扩展，不依赖任何上游 Spec；MIX 按 Spec §3.1 分列原 50 路绝对性能、098 新增与相对回退、整场原始判定；共同底座绝对性能缺口可单列归因，但不豁免 098 自身 SC、正确性、权限安全与交叠证据。

## 开工前置

- 测程／夹具开发授权已于 2026-11-23 随 Spec／Plan／UAT 获批；`scripts/uat/` 内补齐（P0-4b／P0-5b／P0-6 证据归档）不需要新授权。
- P0-7（G-A）已于 2026-12-08 由委托人裁定「默认开启」并落地（Spec v1.2③ 合同落地）；SC-01 冻结阻塞解除。
- 正式 `UAT-CTX-DEFAULT-*` 解锁条件＝历史 P0 工程出口＋当前 Spec §3.1／cases R0 的原生宿主、配置隔离与已修判定器版本／输入契约核验；P0-7 默认裁定已于 2026-12-08 落地，不再要求 REQ-030-096 候选 A 封存回执。
- 双宿主固定为 kscc 与 ksxc 两个宿主 CLI，各含版本、显式模型 ID 与原生 MCP 配置；先按 cases R0 验原生工具、配置隔离与空 cwd，缺一宿主或该前置失败则该半边记 `BLOCKED`，不用 GUI／Bash 代发／仓库知识冒充。
- 夹具 dry-run 只在非正式隔离环境执行，不写正式跑次证据，不占用波次 1 性能窗。
- 冻结构建一律从 HEAD 的干净 `git worktree` 切出（硬保 gitDirty=false）；工作区在途文件不进构建上下文，冻结指针记录 HEAD 与 dirty 清单（仅记录性信息，不构成带 dirty 开跑许可）。
- 双宿主以 [fixtures](../qa/uat/suites/context-content/fixtures.md) 默认组节显式口径为准：宿主 A＝kscc、宿主 B＝ksxc（已覆写旧表 claude/cursor 行）。

## P0：正式 UAT 前必须完成（不产生正式 UAT 结论）

| 步 | 动作 | 出口 | 预估 | 状态 |
|---|---|---|---|---|
| P0-1 | 口径对齐（台账统一 NOT RUN＋解耦去向） | 三处台账一致 | 0.5 天 | ✅ 完成 |
| P0-2 | SC-08 工程取证（六分支注入快照＋单测＋lint 回执） | 单测 exit 0＋六份快照＋`lint:spec-docs`／`lint:terminology` 回执落盘 | 1 天 | ✅ 完成（G-E 归档待办） |
| P0-2b | G-E 证据归档：SC-08 快照＋B2 判定 JSON＋P0-7 回执归档至 committed `runs/` 侧工件，INDEX 改指 committed 路径 | INDEX 无 gitignored 引用 | 0.25 天 | ✅ 完成 |
| P0-3 | B2 判定器复核 | calibrate 28/28＋单测 27/27 回执 | 0.5 天 | ✅ 完成 |
| P0-4a | 采集器 convert（离线回放） | 历史轨迹可复算判定 | 2 天 | ✅ 完成 |
| P0-4b | 采集器 run（在线采集，精简＝wrapper＋事后对账） | 正式跑次一键采集＋对账规则披露；回执符合判定器 `cda-receipts/1`（`answer{text}`、同一单调时钟毫秒时间戳、显式 `plan.hosts`＝[kscc, ksxc]，覆写判定器旧默认） | 0.5–1 天 | ✅ 完成（dry-run 链路验证，见 [跑次](../qa/uat/suites/context-content/runs/2026-12-08-cursor-098-gb-run-dryrun.md)） |
| P0-5a | 默认组夹具（合成表／语义／Wiki／双 Skill／探针／清理） | seed/cleanup 全绿回执 | 2–3 天 | ✅ 完成 |
| P0-5b | `05` 独立角色＋Source、`06` 五类故障控制、分身份探针（各用例独立身份或重置代次，对表 [fixtures](../qa/uat/suites/context-content/fixtures.md) 身份隔离口径） | 05＋06 夹具与分身份探针全通；seed/cleanup 全绿 | ~0.5 天 | ✅ 完成 |
| P0-6 | 宿主与时钟冻结（精简＝并入 run 配置与跑次报告头部） | 冻结清单＋PERF／MIX 预登记落盘 | ~0.25 天 | ✅ 完成 |
| P0-7 | A/B 开关默认裁定与落地（2026-12-08 委托人裁定「默认开启」） | 产品默认＝B 的事实核验回执 | 0.5 天 | ✅ 完成 |

**P0 出口**：SC-08 与判定器工程证据齐；夹具与采集器一键复跑；开关默认与 Spec v1.2 一致；台账无漂移。**≠ UAT PASS**，不改变 `S4.1`。

此处为 2026-12-08 的历史工程出口，不证明当前候选原生宿主／配置隔离已过，也不替代 v1.3.1 已修判定器与当前输入的适用性核验。当前正式开跑还须通过 Spec §3.1 与 cases R0；历史 P0 完成表不得单独充当开跑许可。

## P1：正式 UAT（判 S5）

前置：历史 P0 工程出口＋当前 Spec §3.1／cases R0 前置验收＋冻结构建（**干净 worktree 构建，硬保 gitDirty=false**＋镜像摘要＋夹具哈希＋宿主清单，任一项变化即重新冻结；dirty 清单仅作冻结指针记录）。A/B 两侧的构建、资源档、数据、模型、原生 MCP、身份与会话冷热全程可追溯。

| 步 | 动作 | 对应 SC | 出口 |
|---|---|---|---|
| P1-1 | 同一干净构建、同一镜像摘要；A＝开关关闭、B＝开启，冻结两侧资源、模型、身份、夹具及测程／判定器哈希 | — | 单一构建指针＋A/B 两份运行参数 |
| P1-2 | `UAT-CTX-DEFAULT-R0`：先 check 并复用 target-3m 卷／2C·2Gi、SQL 7/2/3；Wiki／Skill published；双宿主原生 MCP、显式模型、仅目标 server、仓库外空 cwd 与防知识旁路；已修判定器版本／输入契约核验 | R0 | 全门禁 PASS；前置缺失记受影响项 BLOCKED，已有产品失败保留 |
| P1-3 | SC-01 归因对照：同宿主、同模型、同原生 MCP，仅切开关；分别断言动态与 fallback 两种实际注入响应，输出自然问句口径／规程采纳率前后对照 | SC-01 | 两份注入快照＋采纳率表 |
| P1-4 | 双宿主 live `01–06`：先跑普通问数与全部自然问句，再 `02E/03E/04E` 显式对照；逐题新进程新 session，关联「查找→正文读→`lucy_query`→答复」 | SC-02–06 | 双宿主逐题判定 |
| P1-5 | `UAT-CTX-DEFAULT-PERF`：`01/05` 每宿主 2 区块×≥20 对交错 A/B；`02–04` 以 A 侧 E 题冻结 P95 与最大耗时，B 自然题同分母≥20 次首尝试；`06` 受控正文读失败（精简决议②；cases 原文亦允许受控超时）按预登记期限正确交付部分结果 | SC-07 | 首条正确结果与最终答复 P50/P95 无回退 |
| P1-6 | `UAT-CTX-DEFAULT-MIX`：当前候选上**自带** 50 路握手＋50 路独立问数与三窗，A/B 各跑相同额外上下文负载；每窗加 12 个独立已授权纯 MCP 会话（4 Wiki＋4 Skill＋4 组合旅程）；真实浏览器分列前台与 API 计时 | SC-07 | 追加旅程首尝试全对且相对 A 同窗不劣化；50 路原门槛照实测披露 |
| P1-7 | `judge` 复算＋双宿主 `runs/*-ctx-default.md`＋INDEX 默认组登记＋S5 收口记录＋按序清理回执（Wiki→Skill→Agent→角色→Source→合成数据） | 全 SC | `S5` |

**P1 出口**：SC-01–08 全绿 → 登记 INDEX 并推进 `S5`；必做实测 FAIL → 依治理规则登记 `S4.2`；缺证／宿主前置 BLOCKED → 保持 `S4.1`。修复后回对应前置与受影响分项复验，本轮不改阶段或测试台现值。

## P2：锁仓前仍不绿的去向

按 [处置单 §7.3](../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md) 四选一（复测 PASS → `S5`；代码缺陷 → `S4.2`＋修复计划；来不及 → 写明去向如 `S5.defer` 或改挂 0.45；不做 → `S5.wont`），不得无记录滑入下一列车。

## 验收

| SC | 判定证据 | 落盘 |
|---|---|---|
| SC-01 | 同宿主／同模型／同原生 MCP，仅切开关；动态与 fallback 两份实际注入快照＋采纳率前后对照 | `runs/<date>-artifacts/ctx01/` |
| SC-02 | `02` 自然问句读 Wiki 正文、答 2 笔并披露口径；纯 MCP 已治理直通用例不降级 | 双宿主跑次 |
| SC-03 | `03` 自然问句读 Skill 正文、答 3 笔、转履约专员复核；全程零写调用 | 双宿主跑次＋审计 |
| SC-04 | `04` 自然问句 Wiki＋Skill 双依赖、比值 1.5、列入优先复核 | 双宿主跑次 |
| SC-05 | `06` 五类故障子场景，四态可区分，可答子结论仍正确 | 双宿主跑次 |
| SC-06 | `01` 零上下文查找答 7 笔；C1a 直通无强制前置 | 双宿主跑次 |
| SC-07 | PERF 的 `01/05` 无回退；`02–04` 以 A 侧 E 题冻结基线，B 的 P95／最大耗时达标；`06` 受控正文读失败（精简决议②；cases 原文亦允许受控超时）按预登记期限正确交付部分结果；MIX 自带 50 路分母照实测披露，每窗追加 12 路负载旅程（三窗共 36）首尝试全对、相对 A 不劣化 | PERF／MIX 跑次 |
| SC-08 | 六分支注入快照、无握手内新增检索／正文读、`lint:spec-docs`／`lint:terminology` 通过 | 单测＋lint 回执 |

## 风险

| 风险 | 触发 | 处置 |
|---|---|---|
| B1 文本不足以改变保守宿主 | SC-01 采纳率无提升 | 判 `S4.2` 返工指引（仅文本层）或按去向裁定 |
| 采集器回执缺证 | 只存检索摘要、无正文读回执／审计关联 | 判定器按 `BLOCKED`，不得以摘要冒充正文读；补采集后重跑 |
| 夹具不可复跑 | 手工播种漂移／`05`／`06` 混身份 | P0-5b 必须先落脚本与清理回执，正式跑次不接受纯手工证据 |
| 带 dirty 树开跑 | 工作区在途文件混入构建上下文 | 冻结一律从 HEAD 干净 worktree 切出；dirty 清单仅记录 |
| MIX 运行时开销大 | 自带 50 路分母＋双侧执行 | 独立性能窗执行，不与 IRR 压测同窗；原 50 路绝对性能缺口按 Spec §3.1 分列；新增旅程、相对回退、安全与交叠仍为本条硬门槛 |
| 必做项缺口被以通过判定表达 | 必做项 FAIL／BLOCKED 却登记 PASS 类判定 | 以 INDEX 为唯一判定源；必做项缺口走 P2 或委托人具名豁免 |

## 不做什么

- 不改 Wiki／Skill 通道、ACL、索引与正文读取语义；
- 不执行 Skill 内容中的任何写动作（SC-03 要求全程零写）；
- 不为普通事实题增加强制上下文查找（C4）；
- 不用历史 kscc／kimi 诊断跑次或单测冒充正式双宿主 PASS；
- P0 出口完成前不开 `UAT-CTX-DEFAULT-*` 正式臂；冻结一律从干净 worktree 构建，不带着 dirty 树开跑；不用缩水构建或 lean demo 开「缩水版」正式跑次。

## 完成定义

- 满足 S5 准入：双宿主 `UAT-CTX-DEFAULT-*` 必做项全过——判定为 `PASS`／`PASS WITH FINDINGS`，或 `PASS WITH GAP` 且 GAP 全部落在可选项（依 [CONVENTIONS](../qa/uat/CONVENTIONS.md) `PASS WITH GAP`＝必做全过、可选项未覆盖的定义）；**必做项存在缺口时不得以任何通过判定登记**，走 P2 去向或委托人具名豁免。SC-01–08 证据落盘，INDEX 默认组同句更新，并产出 S5 收口记录；相关 Spec 头部、常青池阶段与目标版本镜像同步。
- 锁仓前仍不满足时：按处置单四选一写明去向，且本条在台账中不再显示为「已有通过证据」。
- 仅完成 P0（采集器、夹具、SC-08 工程证据）不构成 S5，也不改变 `S4.1`。

## 建议排期（相对）

1. 先复核当前候选双宿主原生 MCP 能力、配置隔离与模型；旧工程完成项只复用适用证据，不把历史 dry-run 当新通过。
2. 按已修判定器的新回执与三列输出契约核对适用性，重核 05／06 夹具和清理能力；本地 46/46 回归不替代正式证据。
3. 满足前置且获准执行后，按 P1-1…P1-7 串行；PERF／MIX 各留独立性能窗。本轮已完成限定实现修复、代码 CR 与本地回归，不构建镜像、不启动正式跑次。
