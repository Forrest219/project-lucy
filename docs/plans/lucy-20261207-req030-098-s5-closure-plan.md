# REQ-030-098 推进至 S5 收口 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 执行编排 Plan / v0.1 |
| 日期 / 功能编号 | 2026-12-07 / P1-77／REQ-030-098 |
| 状态 | v0.1 草案；本 Plan 只编排测程／夹具补齐与正式 UAT 顺序，不新发运行代码授权 |
| 阶段 | **开发台 S4.1**｜测试台默认组 **NOT RUN**（2026-11-30 wave3 记 **BLOCKED**；上游 096 候选 A 未封存） |
| 授权边界 | 本文件只编排「已有开发授权范围内」的测程／夹具补齐与后续正式 UAT 执行顺序；不新发运行代码授权，不改 Spec 阶段码，不替代 UAT 判定。正式 `UAT-CTX-DEFAULT-*` live／PERF／MIX 仍受 [C／D 授权 D5](../reviews/2026-11-29-c-d-scale-uat-authorization.md) 约束：无 P1-75 候选 A 的 G1／G2 封存回执不得开正式臂。 |
| 验收 | SC-01–08 逐项证据见本文「验收」小节；S5 准入以测试台必做项全过＋落盘跑次为准 |
| 合同 | [Spec v1.1](../specs/lucy-20261123-default-business-context-adoption-spec.md) SC-01–08 · [实施 Plan v1.1](lucy-20261123-default-business-context-adoption-plan.md) · [UAT 用例](../qa/uat/suites/context-content/cases.md#默认使用业务上下文) · [夹具](../qa/uat/suites/context-content/fixtures.md#默认使用业务上下文夹具) |
| 出口 | SC-01–08 全部通过并落盘双宿主跑次、PERF／MIX 证据与注入快照后，登记 [INDEX](../qa/uat/INDEX.md#默认使用业务上下文) 并推进 `S5`；锁仓前仍不绿则按 [处置单 §7.3](../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md) 写明去向 |
| 不主张 | ≠ UAT PASS；≠ 功能合同收口；≠ 可上线；≠ 改变 0.40 准入纪律（波次 1 全绿前不给非核心发新开发授权） |

## 目标

在 P1-75／REQ-030-096 候选 A 封存后，用同一冻结构建叠加本条的候选 B，完成双宿主 live、归因对照、PERF 与 MIX，使 SC-01–08 全部取得可复算的落盘证据并登记测试台 `S5`；同时把当前可先行但缺失的采集器与默认组夹具补齐，避免候选 A 解封后二次阻塞。

## 进展探查（2026-12-07，`lucy-v0.40 @ dd28cea5`）

### 已完成

| 项 | 事实 | 证据 |
|---|---|---|
| B1 同源指引 | 完整动态指引与 fallback md 共用 `[C1a]`–`[C4]`／`[C6]` 核心规则；六种注入分支已有断言 | `webui/server/proxy/mcp-proxy.ts:2761`、`webui/config/data-qa-instructions.md:44`、`webui/server/__tests__/mcp-proxy-instructions.test.ts:1314`；提交 `19b1c314` |
| B2 判定器 | 2026-12-07 本机实测 `calibrate` 28/28（exit 0）、`node --test scripts/uat/context-default-adoption.test.mjs` 27/27 pass | `scripts/uat/context-default-adoption.mjs`、`scripts/uat/context-default-adoption.test.mjs`；历史 2026-11-30 跑次登记为 27/27 校准 |
| SC-08 单测 | 2026-12-07 本机实测 `mcp-proxy-instructions.test.ts` 33/33 pass | `npm --prefix webui test -- server/__tests__/mcp-proxy-instructions.test.ts` |
| 测程骨架 | 可接受 `receipts.json` 并判 `PASS／FAIL／BLOCKED`，覆盖工具类型、正文读回执、首尝试失败／超时、重复调用、PERF／MIX 分侧 | 同上 `judge`／`calibrate` |
| 改前基线 | 自然问句 02／03／04 在保守宿主 FAIL、显式 02E／03E／04E PASS，复现「需提示才可用」 | [`2026-11-23-kscc-ctx-default.md`](../qa/uat/suites/context-content/runs/2026-11-23-kscc-ctx-default.md)；诊断对照 [`kimi`](../qa/uat/suites/context-content/runs/2026-11-23-kimi-ctx-default.md) |
| R0 规模预检 | 2026-11-30 `target-3m`／2C·2Gi 规模预检 PASS | [`2026-11-30-cursor-wave3-098-ctx-default.md`](../qa/uat/suites/context-content/runs/2026-11-30-cursor-wave3-098-ctx-default.md) |

### 未完成（真实缺口）

| 编号 | 缺口 | 影响 |
|---|---|---|
| G1 | **正式 live 从未开跑**：B 候选的 `01–06` 双宿主、PERF、MIX 均无跑次 | SC-02–07 无证据，不能判 S5 |
| G2 | **采集器缺失**：`context-default-adoption.mjs` 只有 `calibrate／judge`，无「宿主轨迹＋MCP 请求响应＋审计关联 → `receipts.json`」的采集入口；`package.json` 无入口 | 正式跑次无法产出可复算回执，必然 BLOCKED |
| G3 | **默认组夹具播种未脚本化**：`seed-context-content.mjs` 只覆盖原「真读真用与 ACL」组；默认组合成表／语义发布／Wiki／两个 Skill／`05` 独立角色与 Source／`06` 故障控制仍靠 2026-11-23 手工产品 API 序 | 每次复跑不可重复、易漂移；`05`／`06` 分身份证据不稳 |
| G4 | **硬前置未封存**：P1-75／REQ-030-096 为 S4.2 FAIL（107 Skill 20 路并发 P50 268 ms＞200 ms），G1 余项／G2（07）／09-C–F／SC-10 未封存 | Spec「候选 A」不存在，B 无从叠加 |
| G5 | **上游再前置**：096 需在 `REQ-0171` 分进程候选上复测，而 0171 现为 S4／CDP FAIL（CDP-01 注入面 BLOCKED） | 0171 → 096 → 098 三级串联，预计是锁仓期最可能「来不及」的链 |
| G6 | **状态口径漂移**：`pm:gaps`／checklist／处置单第 2 节写 098 为「S4.1／PASS WITH GAP」，而 [测试台 INDEX](../qa/uat/INDEX.md#默认使用业务上下文) 与 Spec 头部为 `NOT RUN／BLOCKED` | 有被误读为「已有通过证据」的风险，须按 INDEX/Spec 事实对齐 |

### 依赖链

```text
REQ-0171（分进程候选，CDP-01 BLOCKED）
  → REQ-030-096（G1／G2／09-C–F／SC-10 封存，P50 ≤200 ms）
    → 候选 A（同一冻结构建＋镜像摘要＋夹具哈希）
      → REQ-030-098 叠加为 B（双宿主 01–06 → SC-01 → PERF → MIX）
```

098 无下游。批 2A（`0171`／`0172`／`0173` 全绿）出口 → 批 2B 内 `096` 封存后紧随 `098` 复测，与 [S5 批次计划 §3 批 2B](../roadmap/lucy-20261206-v040-s5-batch-plan.md) 一致。

## 开工前置

- 本条测程／夹具开发授权已于 2026-11-23 随 Spec／Plan／UAT 获批；波次 1 全绿前不得为本条追加新的运行代码授权。
- 正式 `UAT-CTX-DEFAULT-*`（含 PERF／MIX）必须等 `REQ-030-096` 的候选 A 取得 G1 全项＋G2 封存回执；未封存只能做 P0 的工具、夹具与工程门禁自检。
- 双宿主固定为 Claude Code CLI 与 Cursor Agent CLI，各含版本、模型 ID 与原生 MCP 配置；缺一宿主时该半边记 `BLOCKED`，不用 GUI 冒充。
- A／B 两侧的构建、镜像摘要、资源档、夹具哈希、身份与会话冷热必须可追溯；任一项变化即重新冻结。
- P0 的夹具 dry-run 只在非正式隔离环境执行，不得写入正式跑次证据，也不得占用波次 1 的性能窗。

## 推进思路

把工作拆成「不依赖候选 A 的前置」与「依赖候选 A 的正式 UAT」两段。前者可在波次 1 阻塞期间完成，并把正式跑次从「手工长流程」压成「一键可复跑」，避免解冻后仍因缺工具／缺夹具二次阻塞。

## P0：候选 A 解封前可完成（不产生正式 UAT 结论）

| 步 | 动作 | 产出／出口 | 预计 |
|---|---|---|---|
| P0-1 | **口径对齐**：按 INDEX／Spec 事实统一 098 的台账表述为 `S4.1｜NOT RUN（BLOCKED）`；修正 checklist／处置单中「PASS WITH GAP」的旧口径；e2e-ledger P1-77 行补「正式默认组 NOT RUN」现状句 | 三处台账文字一致，`pm:gaps` 不再输出「已有证据」误判 | 0.5 天 |
| P0-2 | **SC-08 工程取证**：跑 `npm --prefix webui test -- server/__tests__/mcp-proxy-instructions.test.ts server/__tests__/mcp-proxy-data-qa-instructions.test.ts server/__tests__/mcp-proxy-ux-resilience.test.ts server/__tests__/mcp-proxy-skills.test.ts`；保存六分支（完整／全空／动态截止／容量满／构建失败／本地协议回退）实际 `initialize` 注入快照 | 单测 exit 0＋六份快照落 `runs/<date>-artifacts/`；支撑 SC-08 前半 | 1 天 |
| P0-3 | **B2 判定器复核**：`node scripts/uat/context-default-adoption.mjs calibrate`、`node --test scripts/uat/context-default-adoption.test.mjs`；固定 exit code 与用例数 | calibrate 28/28＋单测 27/27 的当日回执 | 0.5 天 |
| P0-4 | **补齐采集器 G2**：新增 `scripts/uat/context-default-adoption-run.mjs`（或同目录等价入口），输入宿主轨迹＋MCP 请求／响应＋审计关联键，输出符合判定器 schema 的 `receipts.json`；加 `package.json` 入口 | 用 2026-11-23 历史轨迹离线回放，判定器能判出 `02／03／04 FAIL`、`02E／03E／04E PASS`；正式跑次可一键采集 | 2 天 |
| P0-5 | **补齐默认组夹具播种 G3**：脚本化 `uat_ctx_orders_<run>` 9 行、语义 Source 发布、Wiki「有效订单」、积压晨检／履约晨报两个 Skill、`05` 独立角色＋Source、`06` 五类故障控制，及按序清理；全部走产品 API，禁止写 tracked `wiki/`／`skills/` | 三身份探针可读正文标记、独立 SQL 7／2／3 与比值 1.5 自检通过，产出 `seed-default-evidence.json` | 2–3 天 |
| P0-6 | **宿主与时钟冻结**：探针 `claude`／`agent` 版本、模型 ID、原生 MCP 配置路径；预登记 PERF 的 A 侧 E 题冻结口径与 MIX 的 12 会话×3 窗负载矩阵 | 宿主清单＋预登记表；缺一宿主则该半边记 BLOCKED | 0.5 天 |
| P0-7 | **链路口径核验**：确认 0171 分进程候选的复测入口与 096 的 G1／G2 封存清单可被同一候选复用 | 与 096／0171 负责人对齐的候选指针模板 | 0.5 天 |

**P0 出口**：SC-08 与判定器工程证据齐；夹具与采集器可一键复跑；台账无漂移。**≠ UAT PASS**，不改变 S4.1。

## P1：候选 A 封存后的正式 UAT（判 S5）

前置：`REQ-0171` 分进程候选在批 2A 转绿 → `REQ-030-096` 在该候选上封存 A（G1 全项＋G2／07＋09-C–F＋SC-10，P50 ≤200 ms）。A 封存回执须含构建、镜像摘要、夹具哈希与判定 JSON。

| 步 | 动作 | 对应 SC | 出口 |
|---|---|---|---|
| P1-1 | 以 A 为基线叠加 098 得 B；冻结两侧构建、资源、数据、模型、原生 MCP、身份、会话冷热 | — | A／B 双冻结构建指针 |
| P1-2 | `UAT-CTX-DEFAULT-R0`：`target-3m`／2C·2Gi、独立 SQL 7／2／3、Wiki／Skill 已 published、双宿主探针、初始化指引与目录快照 | R0 | 全门禁 PASS，否则受影响项 BLOCKED |
| P1-3 | **SC-01 归因对照**：同宿主、同模型、同原生 MCP，仅切换指导版本（A vs B）；分别断言动态与 fallback 两种实际注入响应，输出自然问句口径／规程采纳率前后对照 | SC-01 | 两份注入快照＋采纳率表 |
| P1-4 | 双宿主 live `01–06`：先全部自然问句，再 `02E／03E／04E` 显式对照；逐题新进程新 session，关联「查找→正文读→`lucy_query`→答复」 | SC-02–06 | 双宿主逐题判定 |
| P1-5 | `UAT-CTX-DEFAULT-PERF`：`01／05` 每宿主 2 区块×≥20 对交错 A/B；`02–04` 以 A 侧 `02E／03E／04E` 冻结 P95 与最大耗时，B 自然题同分母≥20 次首尝试 | SC-07 | 首条正确结果与最终答复 P50／P95 无回退 |
| P1-6 | `UAT-CTX-DEFAULT-MIX`：复用已通过 096 G2 的 50 路分母，加 12 条独立上下文会话×3 窗；真实浏览器分列前台与 API 计时，逐窗证明交叠与撤权对照 | SC-07 | 原门槛继承通过且追加旅程首尝试全对 |
| P1-7 | `judge` 复算＋双宿主 `runs/*-ctx-default.md`＋`INDEX` 默认组登记＋S5 收口记录 | 全 SC | `S5` |

**P1 出口**：SC-01–08 全绿 → 登记 INDEX 并推进 `S5`；任一必做 FAIL → 维持 `S4.1`（缺陷需改代码则 `S4.2`，修后回 P1-3 起的对应步复验）。

## P2：锁仓前仍不绿的去向

按 [处置单 §7.3](../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md) 四选一，不得无记录滑入下一列车：

- 复测 PASS → `S5`；
- 代码缺陷 → 降 `S4.2` 并写明修复计划；
- 来不及 → 写明去向（可 `S5.defer` 或按 0.45 飞轮路线图登记改挂）；
- 不再做 → `S5.wont`。

**不建议**用 0171 未定稿的分进程候选或 lean demo 开「缩水版」正式跑次：合同明确 A 必须是「单独通过 P1-75 G1／G2 的同一冻结构建」，否则结论不可登记。

## 验收

| SC | 判定证据 | 落盘 |
|---|---|---|
| SC-01 | 同宿主／同模型／同原生 MCP，仅切指导版本；动态与 fallback 两份实际注入快照＋采纳率前后对照 | `runs/<date>-artifacts/ctx01/` |
| SC-02 | `02` 自然问句读 Wiki 正文、答 2 笔并披露口径；新增纯 MCP 已治理直通用例不降级 | 双宿主跑次 |
| SC-03 | `03` 自然问句读 Skill 正文、答 3 笔、转履约专员复核；全程零写调用 | 双宿主跑次＋审计 |
| SC-04 | `04` 自然问句 Wiki＋Skill 双依赖、比值 1.5、列入优先复核 | 双宿主跑次 |
| SC-05 | `06` 五类故障子场景，四态可区分，可答子结论仍正确 | 双宿主跑次 |
| SC-06 | `01` 零上下文查找答 7 笔；C1a 直通无强制前置 | 双宿主跑次 |
| SC-07 | PERF 的 `01／05` 无回退；`02–04` 以 A 侧 E 题冻结基线，B 的 P95／最大耗时达标；MIX 原门槛＋12 路追加负载通过 | PERF／MIX 跑次 |
| SC-08 | 六分支注入快照、无握手内新增检索／正文读、`lint:spec-docs`／`lint:terminology` 通过 | 单测＋lint 回执 |

## 风险

| 风险 | 触发 | 处置 |
|---|---|---|
| 三级链在锁仓前不绿 | 0171 CDP-01 长期 BLOCKED | 提前把 098 去向预案写入处置单；不为 098 破 0.40 准入纪律 |
| B1 文本不足以改变保守宿主 | SC-01 采纳率无提升 | 判 `S4.2` 返工指引（仅文本层）或按去向裁定 |
| 采集器回执缺证 | 只存检索摘要、无正文读回执／审计关联 | 判定器按 `BLOCKED`，不得以摘要冒充正文读；补采集后重跑 |
| 夹具不可复跑 | 手工播种漂移／`05`／`06` 混身份 | P0-5 必须先落脚本与清理回执，正式跑次不接受纯手工证据 |
| 状态再漂移 | 台账继续写「PASS WITH GAP」 | P0-1 后以 INDEX 为唯一判定源，Spec 状态句同句 |

## 不做什么

- 不改 Wiki／Skill 通道、ACL、索引与正文读取语义；
- 不执行 Skill 内容中的任何写动作（SC-03 要求全程零写）；
- 不为普通事实题增加强制上下文查找（C4）；
- 不用历史 kscc／kimi 诊断跑次或单测冒充正式双宿主 PASS；
- 不在 096 候选 A 封存前开 `UAT-CTX-DEFAULT-*` 正式臂。

## 完成定义

- 满足 S5 准入：双宿主 `UAT-CTX-DEFAULT-*` 必做项全过（`PASS`／`PASS WITH GAP`／`PASS WITH FINDINGS`），SC-01–08 证据落盘，`INDEX` 默认组同句更新，并产出 S5 收口记录；相关 Spec 头部、常青池阶段与目标版本镜像同步。
- 锁仓前仍不满足时：按处置单四选一写明去向，且本条在台账中不再显示为「已有通过证据」。
- 仅完成 P0（采集器、夹具、SC-08 工程证据）不构成 S5，也不改变 `S4.1`。

## 建议排期（相对，不含等待上游）

1. **P0-2／P0-3**（1.5 天）→ 先拿到 SC-08 与判定器当日证据；
2. **P0-1**（0.5 天）→ 同步台账，消除误读；
3. **P0-4／P0-5**（4–5 天，可并行）→ 采集器与默认组夹具可一键复跑；
4. **P0-6／P0-7**（1 天）→ 宿主冻结与候选指针模板；
5. 待 `0171 → 096` 链转绿，按 P1-1…P1-7 串行执行；PERF 与 MIX 各留独立性能窗，不与 IRR 压测同窗。
