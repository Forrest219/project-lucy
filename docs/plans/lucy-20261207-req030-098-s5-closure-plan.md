# REQ-030-098 推进至 S5 收口 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 执行编排 Plan / v0.13（对应 v1.5.4） |
| 日期 / 功能编号 | 2026-12-08 / P1-77／REQ-030-098 |
| 目标版本 | `v0.46.0`（2026-12-28 委托人批准自 `v0.45.0` 推迟） |
| 状态 | S5｜v1.5.4 功能合同已收口（**PASS WITH FINDINGS**，`mip local`；≠ 可上线）。2027-01-01 隔离 Docker `lean` + Claude Code `2.1.346` 完成 R0、SC-01–08 全量实测并清理保卷（REQ-030-113 已 S5，REQ-030-114 已解绑），见 [S5 跑次](../qa/uat/suites/context-content/runs/2027-01-01-098-claude-code-s5/report.md) 与 [S5 收口记录](../reviews/2027-01-01-req030-098-s5-closure-record.md)。 |
| 阶段 | S5 |
| 授权边界 | 2027-01-01 委托人取消 UAT 额度限制，宿主改为 Claude Code（取代 kscc／Kimi Code），REQ-030-113 已收口 S5 且解除对 REQ-030-114 的 S5 前置依赖（见 [裁决记录](../reviews/2027-01-01-req030-113-s5-closure-record.md)）；在新候选上重冻构建复跑 098。 |
| 验收 | SC-01–08 逐项证据见本文「验收」小节；S5 准入以测试台必做项全过＋落盘跑次为准 |
| 合同 | [Spec](../specs/lucy-20261123-default-business-context-adoption-spec.md) · [实施 Plan](lucy-20261123-default-business-context-adoption-plan.md) |
| 出口 | 098 的 S5 须 [113](../specs/lucy-20261214-query-argument-normalization-spec.md) 收口（已 S5），且本组 R0、SC-02–08 必做全过并有独立跑次（2027-01-01 已解除对 114 的前置依赖）。SC-01 仅诊断。 |
| 不主张 | ≠ UAT PASS；≠ 功能合同收口；≠ 可上线；≠ 改变 0.40 准入纪律（波次 1 全绿前不给非核心发新运行代码授权） |

## 目标

在同一冻结构建上以 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS` 开关构造 A（关闭）／B（开启）对照，在隔离 Docker `lean` 栈与单验证原生 MCP 宿主（默认 `kscc`，第二宿主可选）上于 **5–30 分钟（约 25–35 次 LLM 调用）**内完成 live、归因对照与精简 PERF，使 SC-01–08 全部取得可复算的落盘证据；将实测结果登记测试台，再按证据推进 Spec 至 `S5` 并同步已有状态镜像。

## v1.5 复盘修订（2026-12-13）

两次正式跑次证伪「模型自主检索」主路径：kscc 截断约 2KB；Kimi Code 能读正文但首尝试查询失败、重复检索、走 Bash 旁路。05（口径写入语义度量）稳定通过，02–04（模型自主检索）反复失败。修订：

1. **主路径限定为「可见来源已提供的治理口径」**（05 模式）：度量描述／口径绑定已定义时直接查数并披露来源；模型检索为 fallback。工具结果附带口径／Skill 正文属后续需求（REQ-030-114），不在 098 合同内。
2. **验收拆组**：自然题和显式题逐题判业务结果、来源证据、首尝试、C6、零写及零旁路。只有是否主动检索为观察项，禁止跳过整题。
3. **宿主能力 R0 门禁（纯宿主属性）**：instructions 含 `[C1b]`／`[C6]` 锚点且字节数 ≥ 规则块总长、零 Bash／HTTP 旁路、原生工具可调用；首尝试纪律／C6 属必做结果，失败一律记 FAIL；宿主信息项仅作「是否主动检索」观察。
4. **查询参数工效学另立需求**：REQ-030-113 承接 `sourceName` 推断与字段自动限定；本 Plan 不再以换宿主作为推进手段。

阶段以头部为准。下文历史检查点保留原跑次边界。

## 历史执行缺口与已修实现（截至 2026-12-12）

1. **宿主能力与隔离**：2026-12-08[中间跑次](../qa/uat/suites/context-content/runs/2026-12-08-p1-r0-sc01-partial.md)已发生 ksxc exec 零 MCP 工具／300s 超时、机器级配置串入及仓库知识回退。旧 adapter probe／wrapper dry-run 不证明该前置解除。当前候选须逐宿主原生 MCP 验活、显式模型与仅目标 server 的隔离回执；不静默换宿主，不用 Bash 代发或仓库知识补齐。
2. **判定器／采集器已修**：本轮已补 MIX 原始／底座／098 分列、逐窗逐种类首结果与终态 P95／max、固定 W2 写窗、冻结指纹与逐 gate 保守归因；采集器已修 EOF、尾事件、在线时钟与实际答复时刻，支持 kscc／ksxc／Kimi Code 三种 stream-json（含并行同 id 唯一化、`<mcp-result-extras>` 尾随、按 `headers` 提取度量列）。**52/52** 本地单测通过（46→48→52；证据提交 `a07e49e6`／`8d5f689d`）。正式执行仍须按 Spec §3.1／cases 的回执契约核验候选、四指纹与时间证据，保留原始输出；本地校准不替代正式 UAT。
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

**不可省的硬边界**（v1.5 修订）：SC-01–08 的 P1 证据要求；**单验证宿主** live（Claude Code；2027-01-01 取代 `kscc`／Kimi Code，第二宿主不再要求）；PERF 的 `initialize` 增量必做，mainPath／dependent 在 live 通过后执行；MIX 已于 2026-12-13 豁免；夹具 seed/cleanup 回执；正式跑次不接受纯手工证据。

## 依赖链（v1.2 解耦后）

```text
同一冻结构建（gitDirty=false＋镜像摘要＋夹具哈希＋宿主清单）
  ├─ A ＝ 同一构建，LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0
  └─ B ＝ 同一构建，开关开启（产品默认＝B，P0-7 已裁定落地）
      → 原生 MCP 宿主／配置隔离＋已修判定器版本／输入契约核验
      → R0 规模与独立 SQL 预检 → SC-01 归因对照 → live 01–06 → PERF
      → judge 复算 → 单验证宿主 runs（MIX 已豁免）→ INDEX 登记实测结果 → 核对 113／114 收口与本组全部必做证据 → 按实同步阶段
```

098 无下游。`05`／`06` 夹具只依赖 seed 脚本扩展，不依赖任何上游 Spec；MIX 按 Spec §3.1 分列原 50 路绝对性能、098 新增与相对回退、整场原始判定；共同底座绝对性能缺口可单列归因，但不豁免 098 自身 SC、正确性、权限安全与交叠证据。

## 开工前置

- 历史授权仅覆盖当时范围。判定器和新增夹具尚未按本次口径开发。
- P0-7（G-A）已于 2026-12-08 由委托人裁定「默认开启」并落地（Spec v1.2③ 合同落地）；SC-01 冻结阻塞解除。
- 正式 `UAT-CTX-DEFAULT-*` 解锁条件＝历史 P0 工程出口＋当前 Spec §3.1／cases R0 的原生宿主、配置隔离与已修判定器版本／输入契约核验；P0-7 默认裁定已于 2026-12-08 落地，不再要求 REQ-030-096 候选 A 封存回执。
- 宿主固定为单验证原生 MCP 宿主（**Claude Code**；2027-01-01 委托人取消 kscc／Kimi Code 评估），含版本、显式模型 ID 与原生 MCP 配置；先按 cases R0 验原生工具、配置隔离与空 cwd，宿主能力不足记 `BLOCKED`，不用 GUI／Bash 代发／仓库知识冒充。
- 夹具 dry-run 只在非正式隔离环境执行，不写正式跑次证据，不占用波次 1 性能窗。
- 冻结构建一律从 HEAD 的干净 `git worktree` 切出（硬保 gitDirty=false）；工作区在途文件不进构建上下文，冻结指针记录 HEAD 与 dirty 清单（仅记录性信息，不构成带 dirty 开跑许可）。
- 宿主以 [fixtures](../qa/uat/suites/context-content/fixtures.md) 默认组节显式口径为准：单验证宿主 Claude Code（2027-01-01 起）；不要求第二宿主。

## P0：正式 UAT 前必须完成（不产生正式 UAT 结论）

| 步 | 动作 | 出口 | 预估 | 状态 |
|---|---|---|---|---|
| P0-1 | 口径对齐（台账统一 NOT RUN＋解耦去向） | 三处台账一致 | 0.5 天 | ✅ 完成 |
| P0-2 | SC-08 工程取证（六分支注入快照＋单测＋lint 回执） | 单测 exit 0＋六份快照＋`lint:spec-docs`／`lint:terminology` 回执落盘 | 1 天 | ✅ 完成（G-E 归档待办） |
| P0-2b | G-E 证据归档：SC-08 快照＋B2 判定 JSON＋P0-7 回执归档至 committed `runs/` 侧工件，INDEX 改指 committed 路径 | INDEX 无 gitignored 引用 | 0.25 天 | ✅ 完成 |
| P0-3 | B2 判定器复核 | calibrate 28/28＋单测 27/27 回执 | 0.5 天 | ✅ 完成 |
| P0-4a | 采集器 convert（离线回放） | 历史轨迹可复算判定 | 2 天 | ✅ 完成 |
| P0-4b | 采集器 run（在线采集，精简＝wrapper＋事后对账） | 正式跑次一键采集＋对账规则披露；回执符合判定器 `cda-receipts/1`（`answer{text}`、同一单调时钟毫秒时间戳、`plan.hosts` 显式单宿主） | 0.5–1 天 | ✅ 完成（dry-run 链路验证，见 [跑次](../qa/uat/suites/context-content/runs/2026-12-08-cursor-098-gb-run-dryrun.md)） |
| P0-5a | 默认组夹具（合成表／语义／Wiki／双 Skill／探针／清理） | seed/cleanup 全绿回执 | 2–3 天 | ✅ 完成 |
| P0-5b | `05` 独立角色＋Source、`06` 五类故障控制、分身份探针（五态各用独立身份，恢复另记代次，对表 [fixtures](../qa/uat/suites/context-content/fixtures.md) 身份隔离口径） | 05＋06 夹具与分身份探针全通；seed/cleanup 全绿 | ~0.5 天 | ✅ 完成 |
| P0-6 | 宿主与时钟冻结（精简＝并入 run 配置与跑次报告头部） | 冻结清单＋PERF／MIX 预登记落盘 | ~0.25 天 | ✅ 完成 |
| P0-7 | A/B 开关默认裁定与落地（2026-12-08 委托人裁定「默认开启」） | 产品默认＝B 的事实核验回执 | 0.5 天 | ✅ 完成 |

**P0 出口**：SC-08 与测程工程证据齐备后仍须独立实测。

此处为 2026-12-08 的历史工程出口，不证明当前候选原生宿主／配置隔离已过，也不替代 v1.3.1 已修判定器与当前输入的适用性核验。当前正式开跑还须通过 Spec §3.1 与 cases R0；历史 P0 完成表不得单独充当开跑许可。

## P1：正式 UAT（原精简组预计 5–30 分钟，联合对照单列）

前置：本次差集另获授权、判定器校准及五态夹具复核通过＋历史 P0 工程出口＋当前 Spec §3.1／cases R0 前置验收＋冻结构建（**干净 worktree 构建，硬保 gitDirty=false**＋镜像摘要＋夹具哈希＋宿主清单，任一项变化即重新冻结；dirty 清单仅作冻结指针记录）。A/B 两侧的构建、数据、模型、原生 MCP、身份与会话冷热全程可追溯。

| 步 | 动作 | 对应 SC | 出口 |
|---|---|---|---|
| P1-1 | 同一干净构建、同一镜像摘要；A＝开关关闭、B＝开启，冻结两侧模型、身份、夹具及测程／判定器哈希 | — | 单一构建指针＋A/B 两份运行参数 |
| P1-2 | `UAT-CTX-DEFAULT-R0`：`lean` 栈＋`seed-context-default.mjs`＋独立 SQL 7/2/3、比值 1.5；**纯宿主门禁**（instructions 含 `[C1b]`／`[C6]` 锚点且字节数 ≥ 规则块总长、零 Bash 旁路、原生工具可调用）；已修判定器版本／输入契约核验 | R0 | 全门禁 PASS；宿主能力不足记 BLOCKED，已有产品失败保留 |
| P1-3 | SC-01 **A/B 归因对照（诊断，info）**：同宿主、同模型、仅切开关，分别断言动态与 fallback 注入响应，输出采纳率表（不单独判 PASS/FAIL；B 不高于 A 记 finding） | SC-01 | 两份注入快照＋采纳率表 |
| P1-4 | 自然题和显式题逐题判业务结果、来源证据、首尝试、C6、零写及零旁路。只有是否主动检索为观察项，禁止跳过整题。 | SC-02–06 | 自然与显式逐题、五态及合法对照 |
| P1-5 | `UAT-CTX-DEFAULT-PERF`（精简，<10 分钟）：协议层 `initialize` A/B 各 ≥10 次纯 MCP 握手（零 LLM 消耗，`P95(B) <= P95(A) + 50ms`）；B 侧 `01/05` 各 ≥3 次首尝试（100% 正确、零上下文调用、≤120s）；`02/03/04` 各 ≥3 次首尝试（100% 正确、C6 每依赖 ≤1 查/1 读、≤120s）；`06` 受控正文读失败在 ≤120s 内正确交付部分结果。MIX 已于 2026-12-13 豁免退场（判定器保留 opt-in） | SC-07 | 握手增量、主路径零开销与依赖效率全部达标 |
| P1-5b | 按[联合验收与证据归属](../qa/uat/suites/context-content/cases.md#联合验收与证据归属)核对 113／114 报告，核对 C6-1 至 C6-12 的 live／PERF 同判，执行 J0–J6 联合对照，校验当前候选差异和归因证据 | SC-02–06 | 每项链接到对应报告及脱敏轨迹 |
| P1-6 | 逐项复算、归档真实报告、INDEX 登记及清理 | 全 SC | 本组实测判定，另核 S5 条件 |

**P1 出口**：098 的 S5 须 [113](../specs/lucy-20261214-query-argument-normalization-spec.md) 与 [114](../specs/lucy-20261214-query-context-delivery-spec.md) 分别收口，且本组 R0、SC-02–08 必做全过并有独立跑次。SC-01 仅诊断。 失败和阻塞分别登记，不覆盖既有跑次。

复跑前须按 [判定器校准](../qa/uat/suites/context-content/cases.md#判定器校准)验证 live 与 PERF 共用业务判据、五态预期完整、来源可追溯、附带正文与主动读取分列。现有脚本和种子尚未满足，历史单测不得替代。

## P2：锁仓前仍不绿的去向

按 [处置单 §7.3](../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md)记录实际去向。缺证或复测失败不得自动晋级。098 的 S5 须 [113](../specs/lucy-20261214-query-argument-normalization-spec.md) 与 [114](../specs/lucy-20261214-query-context-delivery-spec.md) 分别收口，且本组 R0、SC-02–08 必做全过并有独立跑次。SC-01 仅诊断。

## 验收

| SC | 判定证据 | 落盘 |
|---|---|---|
| SC-01 | 同宿主／同模型／同原生 MCP，仅切开关；动态与 fallback 两份实际注入快照＋`02/03/04` A/B 采纳率前后对照 | `runs/<date>-artifacts/ctx01/` |
| SC-02 | 02／02E 必做，按已签收且配送得 2，披露可核对的实际来源。未主动读 Wiki 不单独判错，不得虚称已核对。 | 可见度量描述、绑定或授权正文与答复关联 |
| SC-03 | 03／03E 必做，待处理 3，达到阈值，建议转履约专员复核，全程零写。 | 当次适用规程版本、指纹、查询及答复 |
| SC-04 | 04／04E 必做，待处理 3、有效 2、比值 1.5、优先复核。 | 规程、有效口径和两项真值与答复关联 |
| SC-05 | `06a–06e` **五态**各用独立身份，另验 06b＋／06c＋ 直通及解除故障后恢复 | 宿主跑次 |
| SC-06 | `01` 零上下文查找答 7 笔；C1a 直通（`05`）无强制前置 | 宿主跑次 |
| SC-07 | 协议层 `initialize` A/B 各 ≥10 次（`P95(B) <= P95(A) + 50ms`）；B 侧 `01/05` 各 ≥3 次零上下文且 ≤120s；`02/03/04` 各 ≥3 次满足 C6 限量且 ≤120s；`06` 受控故障 ≤120s 正确交付部分结果；MIX 已豁免退场 | 精简 PERF 跑次 |
| SC-08 | 六分支注入快照、无握手内新增检索／正文读、`lint:spec-docs`／`lint:terminology` 通过 | 单测＋lint 回执 |

## 风险

| 风险 | 触发 | 处置 |
|---|---|---|
| B1 文本不足以改变保守宿主 | SC-01 采纳率无提升 | 判 `S4.2` 返工指引（仅文本层）或按去向裁定 |
| 采集器回执缺证 | 只存检索摘要、无正文读回执／审计关联 | 判定器按 `BLOCKED`，不得以摘要冒充正文读；补采集后重跑 |
| 夹具不可复跑 | 手工播种漂移／`05`／`06` 混身份 | P0-5b 必须先落脚本与清理回执，正式跑次不接受纯手工证据 |
| 带 dirty 树开跑 | 工作区在途文件混入构建上下文 | 冻结一律从 HEAD 干净 worktree 切出；dirty 清单仅记录 |
| 必做项缺口被以通过判定表达 | 必做项 FAIL／BLOCKED 却登记 PASS 类判定 | 以 INDEX 为唯一判定源；必做项缺口走 P2 或委托人具名豁免 |

## 不做什么

- 不改 Wiki／Skill 通道、ACL、索引与正文读取语义；
- 不执行 Skill 内容中的任何写动作（SC-03 要求全程零写）；
- 不为普通事实题增加强制上下文查找（C4）；
- 不用历史 kscc／kimi 诊断跑次或单测冒充正式 UAT PASS；
- P0 出口完成前不开 `UAT-CTX-DEFAULT-*` 正式臂；冻结一律从干净 worktree 构建，不带着 dirty 树开跑。

## 完成定义

- 098 的 S5 须 [113](../specs/lucy-20261214-query-argument-normalization-spec.md) 与 [114](../specs/lucy-20261214-query-context-delivery-spec.md) 分别收口，且本组 R0、SC-02–08 必做全过并有独立跑次。SC-01 仅诊断。
- **无宿主过门禁时**：登记环境阻塞，保留已有失败。113／114 已独立入池，不重复拆项。
- 锁仓前仍不满足时：按处置单四选一写明去向，且本条在台账中不再显示为「已有通过证据」。
- P0 工程证据不独立构成 S5。

## 建议排期（相对）

1. 待另行授权，先复核 113／114 独立验收与判定器校准，再冻结实际候选和宿主执行 R0。
2. 按 P1-1 至 P1-6 执行，落盘首尝试和清理回执。本轮仅维护文档。
