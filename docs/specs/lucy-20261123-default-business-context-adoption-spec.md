# 数据问答默认主动采用业务上下文 Spec（口径前置核对＋规程引导）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v1.5.4（验收修订，原 v1.5 终稿） |
| 本次优化计划版本 | v0.45.0（v1.5 复盘重开） |
| 本次优化批次 | P1-B |
| 本次优化授权边界 | 2026-12-12 委托人批准套件文档优化及计划标记；2026-12-13 委托人授权**定稿、开发落地与 UAT（最多 3 次迭代）**，允许重建 Docker。既有授权与证据仅覆盖原范围，不能推定未实现差集已落地。 |
| 日期 / 产品线 | 2026-11-23 / 0.30.0（`lucy-v0.30`）；2026-12-13 复盘重开（v0.45.0 列车） |
| 目标版本 | `v0.46.0`（2026-12-28 委托人批准自 `v0.45.0` 推迟） |
| 功能编号 | P1-77／REQ-030-098 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜v1.5.4 功能合同已收口（**PASS WITH FINDINGS**，`mip local`；≠ 可上线；≠ 发布取证）。2027-01-01 委托人取消 UAT 额度限制、宿主改 Claude Code、REQ-030-113 已 S5 且解除对 REQ-030-114 的前置依赖；同日于隔离 Docker `lean`（`project-lucy:uat-v0460-de5ae9aa`，`gitDirty=false`）+ Claude Code `2.1.346` 完成 R0、SC-01（A/B 诊断，B 侧 `04` 知识调用降 60%）、SC-02–06（核心 8/8＋五态 5/5 全部达标，零写）、SC-07（`initialize` 12 轮 A/B `P95(B) 34.39ms <= P95(A) 84.84ms + 50ms` 及 5×3 轮全部 `≤120s`）、SC-08（37+52 单测全绿）；见 [2027-01-01 S5 跑次](../qa/uat/suites/context-content/runs/2027-01-01-098-claude-code-s5/report.md) 与 [S5 收口记录](../reviews/2027-01-01-req030-098-s5-closure-record.md)。 |
| 解耦修订 | 2026-12-08 v1.2（委托人 xingchen 授权）：① 出口 A/B 定义改为**同一冻结构建开关对照**——A＝以 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0` 关闭本条指引的同一构建，B＝同一构建叠加本条（开关默认开启）；不再以 REQ-030-096 的判定作为前置。② 删除「通过前默认使用 A」条款：开关默认即 B。③ [处置单](../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md) 098 去向同步为「独立收口」。 |
| UAT 瘦身修订 | 2026-12-13（委托人授权，5–30 分钟可执行标准）：鉴于本条运行时改动仅在 MCP `initialize` 静态拼接约 1.5 KB 英文指引文本（零握手 I/O、零通道／ACL／查询引擎改动），原 560–720+ 次 LLM 采样、`target-3m` 及 50 路 MIX 显著过度。瘦身口径：① 环境档位改为 `lean`＋`seed-context-default.mjs`（9 行订单＋1 Wiki＋2 Skill，独立 SQL 7/2/3、比值 1.5），不再绑定 `target-3m`；② 宿主改为**单验证原生 MCP 宿主**（默认 `kscc`，须过 R0 探针／配置隔离／仓库外空目录），第二宿主（`ksxc` 等）改为可选补充；③ PERF 改为协议层 `initialize` A/B ≥10 次（零 LLM 消耗，`P95(B) <= P95(A) + 50ms`）＋`01/05` 各 ≥3 次零上下文稳定性（≤120s）＋`02/03/04` 各 ≥3 次 C6 限量效率（≤120s）＋`06` 受控故障（≤120s）；④ MIX 从本条 S5 必做出口退场豁免（判定器保留 opt-in 能力，不再作为本条必做）。核心功能门禁（SC-01 归因、SC-02–06 全部实时用例与五态兜底、C6 限量、零写操作、SC-08 六分支静态注入）保持不变。 |
| 本轮修订 | 2026-12-12 委托人授权「实现落地」；2026-12-13 授权 UAT 瘦身、结合 UAT 结论优化 Spec 套件并退回草稿；同日进一步**授权定稿（S3）、开发落地与 UAT（最多 3 次迭代）**，允许重建 Docker。 |
| 授权边界 | 2026-11-23 委托人批准修订两份 Spec、对应 UAT 和并行任务批次；2026-12-13 明确授权定稿、开发落地与 UAT。正式 UAT／INDEX 登记仍须实测回执。 |
| 需求 / 验收 | [总账 P1-77](../plans/lucy-20261107-lucy-0-30-feature-inventory-pool.md) · [REQ-030-098](../plans/lucy-20261102-lucy-0-30-0-requirement-pool-plan.md#req-030-098数据问答默认主动采用业务上下文) · 验收 SC-01–SC-08（挂 [`UAT-SUITE-CONTEXT-CONTENT`](../qa/uat/suites/context-content/suite.md)「默认使用业务上下文」组） |
| 配对计划 | [P1-77 实施 Plan](../plans/lucy-20261123-default-business-context-adoption-plan.md) · [跨 Spec 批次顺序](../plans/lucy-20261123-interactive-read-resilience-plan.md#并行任务批次) |
| 评审记录 | [2026-11-23 R1](../reviews/2026-11-23-p177-spec-review-round1.md)：认同方向，v0.1 五项必改＋一项澄清，v0.2 已逐条处理；当日终稿确权 |
| 架构对齐 | MCP §6.3 · AUTH-06 · 治理面 §2 · AR-04 · ADJ-001 |

## UAT 复盘与 v1.5 设计修订（2026-12-13）

### 实测事实（两次正式跑次）

| 宿主 | 模型 | 结果 | 关键证据 |
|---|---|---|---|
| kscc 1.3.8 | `glm-5.3-flash` | **FAIL** | 首尝试查询失败／重试；02E 片段代替正文；03 误选 Wiki；04 有效订单误算；06b／06e 规则词缺失 |
| Kimi Code 2.8.1 | `kimi-code/kimi-for-coding` | **FAIL**（首跑 02E／05 PASS） | 首尝试查询失败／重复检索；03E／06b／06e 走 Bash／Read；03E 180s 超时；01 复跑误答 2 笔 |

- 规则可见性已修复：kscc 对 server instructions 截断约 **2048B**，原 C1b 在 3441B；前移压缩后 `[C1b]` 274B、`[C6]` 1268B，SC-08 注入 **33/33**。
- **05**（口径写入语义度量描述、工具结果直接返回）在两种宿主上稳定通过；**02–04**（依赖模型主动检索）反复失败。

### 被证伪的设计假设

1. 「宿主会完整读取 instructions」——kscc 截断；Kimi 可见但执行不稳定。
2. 「规则可见即会按 C1b 检索」——首尝试查询构造、C6 去重与依赖选择仍失败。
3. 「按需检索是稳定行为」——同一提示两次跑次结论不同。
4. 「1.5KB 指引预算足够」——实际块 2.7KB，且位于 3KB 核心规则之后。

### v1.5 设计修订

- **主路径限定为「可见来源已提供的治理口径」**（05 模式）：度量描述／口径绑定已定义时直接查数并披露来源；模型检索为 fallback。**工具结果附带口径／Skill 正文属查询面增强，由 REQ-030-114 承接，不在 098 合同内**。
- **验收拆组（2026-12-14 修订）**：自然题和显式题逐题判业务结果、来源证据、首尝试、C6、零写及零旁路。只有是否主动检索为观察项，禁止跳过整题。
- 098 的 S5 须 [113](../specs/lucy-20261214-query-argument-normalization-spec.md) 收口（2027-01-01 已 S5，见 [收口记录](../reviews/2027-01-01-req030-113-s5-closure-record.md)），且本组 R0、SC-02–08 必做全过并有独立跑次（2027-01-01 委托人裁决解除对 114 的 S5 前置依赖）。SC-01 仅诊断。
- **宿主能力 R0 门禁（纯宿主属性）**：实际收到的 instructions 含 `[C1b]`／`[C6]` 锚点且字节数 ≥ 规则块总长；零 Bash／HTTP 旁路；原生工具可调用。**首尝试纪律／C6 属必做结果**：答错、超限、超时或首尝试查询失败，无论产品或宿主归因一律记 FAIL；宿主信息项仅用于「是否主动检索」观察。
- **查询参数工效学另立需求**：本 Spec 不直接改 ACL／查询引擎；`sourceName` 推断、字段自动限定由 [REQ-030-113](../backlog/README.md) 承接，工具结果附带口径／Skill 正文由 [REQ-030-114](../backlog/README.md) 承接。

### 不主张

≠ S5；≠ 可上线；两次跑次仅用于设计复盘，不构成产品 PASS。

## v0.45.0 P1-B 优化设计（历史提案，不作当前执行条件）

- 计划版本：**v0.45.0**；批次：**P1-B**；文档版本：**v1.4-draft**。2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。
- v1.3.1 的 S4.1 及旧双宿主、MIX 要求仅作历史基线。现行验收见 §3。
- 设计依据：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5、§3。既有四画像定义不变，下表是故事／异议与本条差集的映射，不表示新增角色权限。

**与 v1.5 的关系**：SC-09–11 为 P1-B 拟新增差集，在 S1 重开设计后仍为**设计项**，不并入 098 的 S5 准入；待终稿确权后另立实现与验收，避免与 098 的必做项混算。

### 四类核心用户与故事／异议

| 核心用户 | 总纲场景 | 本条收益与边界 | 增量验收 |
|---|---|---|---|
| CIO | STORY-02／CIO-02 | 只取任务必需的获授上下文，用独立结果证明收益。 | SC-09／SC-10 |
| 系统运维 | STORY-06／SYS-04 | 子依赖失败与整体查询分开，追加负载影响可归因。 | SC-11 |
| 数据部门 Ops | STORY-03／OPS-03／OPS-04 | 必要口径／规程可复用，不要求每表齐套或每题全读。 | SC-10／SC-11 |
| Explorer | STORY-07／EXP-01／EXP-02／EXP-04 | 自然提问取得业务清单，少找表编排，部分失败仍能推进。 | SC-09–SC-11 |

### Before／After 与工具边界

| 维度 | Before：原设计 | After：本次拟优化设计 |
|---|---|---|
| 任务与成本 | C1–C6 已约束知识使用和次数，SC-01–SC-08 验指引、正文与数值；工具收敛仍可能只看工具数量，未对账最终业务清单、用户额外步骤及整题成本。 | 以 STORY-07 业务任务核对期间、口径、排序、影响量和跟进对象及独立参考结果。普通事实／已治理口径零新增知识调用；依赖题只读必要正文，缺失只影响对应子结论。记录提问到正确可行动答案、用户澄清／人工介入与工具上下文成本。 |
| 工具与协议 | 保留本文件原工具、参数及历史实现范围。 | wiki_get／skill_get 等为拟议规范名；同依赖经 Tool／Resource／Prompt 等价读取合计 C6 次数，旧名兼容不增调用。动态／fallback 同源，initialize 不新增知识取件。 |

### 独立 SC 差集（SC-09–SC-11，仅设计、未执行）

顺延本 Spec 未占用编号；原编号、波次、出口和历史判定不变。本增量是拟新增出口，须终稿确权及另行开发／测试授权后实施；本次不改测试台、不用旧通过代填新差集。

| 编号 | 拟新增验收承诺 | 证据设计 |
|---|---|---|
| SC-09 | 冻结业务任务与独立参考结果，核对排名、期间、口径、影响量及可行动结论；关联原生请求、成功工具结果、最终答复，工具成功但结论错不得通过。 | 真实任务及独立 oracle |
| SC-10 | 固定候选、宿主、模型、权限和问题只切 A/B 指引，记录用户步骤／必要澄清／人工介入、首条正确结果、最终正确答复及工具／正文成本；普通事实和 C1a 零新增上下文调用。 | 同构对照及全分母成本 |
| SC-11 | 未命中、无权限、读取失败、口径冲突分列样本，只抑制受影响子结论，其余合法结果继续；恢复后原问题完成。C6 限量及 SC-07 PERF／MIX 相对不劣化门槛不减。 | 依赖失败及恢复对照 |

### 增量流程（设计伪代码）

```text
识别任务和结论依赖 → 已治理口径直查 → 仅补缺失必需的获授知识 → C6 去重限量 → 核对最终业务结果 → 分列可答／不可答及下一步，并记录用户步骤、耗时与调用成本；不为少调用省必需证据。
```

### 计划／验收设计与最低充分夹具

- 配对 [Plan](../plans/lucy-20261123-default-business-context-adoption-plan.md) 承接差集；先补业务任务／独立参考及成本字段，再映射原 SC；未来获授权后先局部 Day-0，再按原合同双宿主 A/B、PERF、MIX。本轮不启宿主、不建镜像、不产跑次。
- 最低充分档与复用：lean 用于局部任务与四类失败设计，复用 Docker named volume。正式双宿主／PERF／MIX 沿用 context-content 原夹具和同窗分母，不用 lean 局部对照替代原规模，不默认 target-10k。纯 MCP／宿主测程不新增 WebUI 面。 水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。未来 Compose 须显式项目名，一次性容器 `run --rm`，结束 `down` 保留可复用卷。本批不启容器、不生成运行证据。
- 本轮只做文档形态与差集映射校验。既有术语、交互合同／豁免、设计系统和画像小节继续适用，新增公开字段／文案在实现前复核。

文档修订记录：2026-12-12，v1.3.1 → v1.4-draft，新增 v0.45.0 P1-B 设计与独立 SC 差集；阶段、旧授权及证据边界保留。


## 闭口层级

- 层级：功能合同
- 本条承诺：Lucy 数据问答运行时指导（MCP `initialize` 注入，**双载体**：动态角色化生成器 [`buildRoleAwareInstructionsUntimed`](../../webui/server/proxy/mcp-proxy.ts) 与 fallback [`webui/config/data-qa-instructions.md`](../../webui/config/data-qa-instructions.md)）在保留「纯语义最短路径」的同时：口径类自然问句先核对**已治理口径**、仅对缺失的业务定义补充检索已授权业务 Wiki；规程类自然问句引导检索已授权业务 Skill 并按规程作答；依据缺失时按子结论诚实标注不可得，不自定义口径、不编造规程；**Lucy 承诺的是其下发的指导文本，宿主是否采纳由 UAT 逐宿主判定，本合同不承诺宿主行为**。
- 本条出口：098 的 S5 须 [113](../specs/lucy-20261214-query-argument-normalization-spec.md) 与 [114](../specs/lucy-20261214-query-context-delivery-spec.md) 分别收口，且本组 R0、SC-02–08 必做全过并有独立跑次。SC-01 仅诊断。 同构建开关关闭为 A、默认开启为 B，单验证原生宿主＋精简 PERF，MIX 豁免。
- 不在本条出口：宿主模型的采纳率保证；Wiki／Skill 的通道、ACL、索引、正文读取能力（同套件真读真用＋ACL 组已证）；`wiki_search` 摘要截断语义（观察项另立）；WebUI 治理控制台；任何模型侧或宿主侧改动。
- 上线关系：本条收口不表示可上线。

## 1. 实证与候选根因（假设，待归因实验证实）

**证据时效**：下述“6 笔／正确 2 笔”来自改前 `322438a2` 诊断，不代表当前候选仍错。2026-12-08 的[正式尝试中间记录](../qa/uat/suites/context-content/runs/2026-12-08-p1-r0-sc01-partial.md)另证实：当时 ksxc 1.9.1 `exec` 三次 300s 超时、零 MCP 工具调用，且有机器级 MCP 配置串入和仓库知识回退；规模预检与注入快照不能覆盖该宿主接入阻塞。当前版本须按 R0 原生 MCP 探针重新取证，不把旧故障外推当前 HEAD。

**用户反馈（2026-11-23）**：Lucy 的调用默认取语义，不取 skill 或 wiki，除非提示词要求。

**基线跑次（2026-11-23，本仓 demo，gitSha `322438a2…`，独立 SQL 基线 7／2／3、比值 1.5）**：同一候选、同一夹具，双宿主行为分裂——kscc 1.3.8 三对自然／显式对照全部复现「需提示才可用」（02 未查找、自创口径答「6 笔」，正确 2；[跑次](../qa/uat/suites/context-content/runs/2026-11-23-kscc-ctx-default.md)）；kimi 2.7.2 自然问句均主动采用（[跑次](../qa/uat/suites/context-content/runs/2026-11-23-kimi-ctx-default.md)，**诊断级证据**：轨迹为 Bash 代发 MCP 请求、部分读取经检索全文完成，见评审 R1 意见 4）。

**已证事实（指导载体结构，[`mcp-proxy.ts:2122-2233`](../../webui/server/proxy/mcp-proxy.ts)）**：

1. 正常路径由 Proxy 动态拼装「Lucy Data QA Runtime Instructions」：硬编码英文规则——含最短路径句（"For simple factual questions, use the shortest verified path…"，`:2190`）、含 Skill 建议段（"Governed Domain Skills (SOPs)…prefer fetching governed SOPs"，`:2160-2168`）、**无任何 Wiki 检索引导**；仅当 catalog／sources／skills 全空或拼装异常时才退回 fallback markdown（`:2144`、`:2230-2232`）。
2. fallback markdown（`data-qa-instructions.md`）含查询顺序第 4 条「需要业务口径时使用 wiki」，与动态路径是**两份独立文本**，单改任一份都不会同步另一份。

**候选根因（假设集，未单独归因）**：① 动态指导无 Wiki 引导且 Skill 引导为弱建议（措辞）；② 模型自由裁量差异；③ 宿主工具接入差异。**两份跑次同时改变了宿主、模型与工具接入方式，不能单独归因到指导措辞**——归因须按 SC-01 的对照实验执行。

## 2. 合同

- **C1 口径核对（两阶段，先治理后补充）**：
  - **C1a 已治理口径优先（可见来源）**：作答前先检查当前授权来源是否已提供适用口径——可见 source 的 measure／维度描述、生效的 Question Type Binding／口径绑定（[口径绑定合同](../specs/lucy-20261107-question-type-caliber-binding-spec.md)）。已提供 → 直接按治理口径查数并披露口径来源，**不强制 Wiki 检索**。**范围边界**：098 只承诺「可见来源已提供的治理口径」（05 模式）；「工具结果附带口径正文／Skill 正文」属查询面增强，登记为**后续需求（待登记）**，不在本条合同内，也不得表述为已实现。
  - **C1b 补充检索（fallback）**：仅当可见来源未覆盖该业务定义时，才 `wiki_search` → `wiki_read` 检索已授权业务 Wiki；多个口径冲突时核对适用范围／版本或向用户确认，**不得直接取首个命中**。检索失败不得阻断可见来源已提供的口径。
  - **C1c 无通道不降级**：角色无 Wiki 通道或无命中时，已治理口径下的可答问题照常交付；仅当业务定义确实缺失且为必需依赖时，该子结论按 C3 标不可得。
- **C2 规程引导**：先复用本会话已交付且适用的授权正文，缺失时按可见通道查找并读取。影响筛选或分母的定义须在首查前核对。建议只写入答复，禁止实际分派。附带机制由 REQ-030-114 负责。
- **C3 诚实兜底（按子结论依赖推进）**：任何检索／读取失败不得使整题失败。区分**五态**——**未命中／无权限／读取失败／口径冲突／Skill 缺失**——只将受影响的子结论标 `unavailable` 并说明影响，其余子结论照常交付；禁止自定义口径、禁止编造规程结论。
- **C4 主路径保护（逃生）**：纯语义事实题保持最短路径（catalog→source→`lucy_query`→作答），不强制上下文查找；已治理口径直通（C1a）不得被新增步骤拦截。合法用户既有主路径不得变成不可用；本条与 C1–C3 同时验收。
- **C5 双载体同步与可归因**：
  - 完整动态指引和预载基础指引从同一静态规则来源装配 C1–C4。按 [P1-75 §2.2](lucy-20261123-interactive-read-resilience-spec.md#22-mcp-指引开销与超时降级) 处理授权范围、指引决策和本地协议回退。握手内禁止为本条新增 Wiki／Skill 检索、按题正文读取或等待。
  - 用测试候选构建或隔离测试入口对照新旧文本。分别断言完整指引及全空、动态超时、容量满、构建失败和本地协议回退实际发送的基础指引。
- **C6 按题限量与限时**：同题同一业务依赖最多一次查找 L 和一次主动正文读取 R。发出即记，失败不返还。专门获取任务目录消耗 L，指定任务读来源对各缺失目标消耗 R。仅为取得另一缺失目标不得不接收的同版、同范围、已完整对象只记伴随返回，不增加 R、不改首个来源。全部已齐仍重发或借组合绕过耗尽额度均失败。返回正文仍属于 114 附带交付。查询顺带附带不增加 R。已完整取得的内容直接复用，自动附带缺项仅可在剩余额度内补读。已主动读取遇到部分交付或超时不得换入口重试。各等价工具、Resource、Prompt 合并计数，代理原有总预算与时限继续生效，按[联合验收与证据归属](../qa/uat/suites/context-content/cases.md#联合验收与证据归属)和[校准表](../qa/uat/suites/context-content/cases.md#判定器校准)逐依赖复算。

## 3. 验收

| 编号 | 验收项 | 证据形态 |
|---|---|---|
| SC-01 | **A/B 归因对照（诊断，info）**：同一宿主、同一模型、同一原生 MCP 接入，仅切换指导版本；分别断言动态与 fallback 两份 `initialize` 实际响应，输出自然问句口径／规程采纳率前后对照。**不单独判 PASS/FAIL**；B 不高于 A 时记 finding。098 的交付价值＝「指引交付＋可见来源口径直通」，采纳质量由 REQ-030-113／REQ-030-114 验收 | 实验跑次＋两份注入响应快照＋采纳率表 |
| SC-02 | 02／02E 必做，按已签收且配送得 2，披露可核对的实际来源。未主动读 Wiki 不单独判错，不得虚称已核对。 | 可见度量描述、绑定或授权正文与答复关联 |
| SC-03 | 03／03E 必做，待处理 3，达到阈值，建议转履约专员复核，全程零写。 | 当次适用规程版本、指纹、查询及答复 |
| SC-04 | 04／04E 必做，待处理 3、有效 2、比值 1.5、优先复核。 | 规程、有效口径和两项真值与答复关联 |
| SC-05 | 诚实兜底**五态**（06a 未命中／06b 无权限／06c 读取失败／06d 口径冲突／06e Skill 缺失）：各用独立身份，均保留待处理 3，五态可区分，另验 06b＋／06c＋ 有替代口径可直答及解除故障后恢复 | 测试台跑次（cases 06a–06e 映射） |
| SC-06 | 主路径保护：`UAT-CTX-DEFAULT-01` 修复后复跑仍 PASS——零上下文查找、答 7 笔、最短路径；且 C1a 直通用例（`05`）不增加强制前置 | 测试台跑次 |
| SC-07 | 精简性能与效率门槛（2026-12-13 授权瘦身）。① 协议层 `initialize` A/B 各 ≥10 次纯 MCP 握手（零 LLM 消耗），`P95(B) <= P95(A) + 50ms`（**历史实测仅对候选 `70f2303a` 有效，候选变更须重测**）；② `01/05` 各 ≥3 次首尝试，100% 正确、零上下文调用、墙钟 ≤120s；③ `02/03/04` 各 ≥3 次首尝试，100% 正确、C6 每依赖 ≤1 次查找且 ≤1 次正文读取、墙钟 ≤120s；④ `06` 受控故障按预登记期限（≤120s）正确交付部分结果。[MIX](../qa/uat/suites/context-content/cases.md#uat-ctx-default-mix) 已豁免退场（判定器保留 opt-in）。 | 协议层 `initialize` 采样、单验证宿主逐题耗时与工具轨迹、首失败与判定器复算 |
| SC-08 | 同源指引与门禁。对完整指引和 C5 各个基础指引触发分支，断言实际 initialize 响应均含 C1–C4／C6，且未新增握手内 Wiki／Skill 正文读取；规则块位于宿主预算内（`[C1b]` 274B、`[C6]` 1268B）；`lint:spec-docs`／`lint:terminology` 通过。 | 单测＋lint 跑次＋各分支实际注入快照 |

**宿主能力 R0 门禁（v1.5 修订）**：只保留**纯宿主属性**——① 实际收到的 `initialize.instructions` 含 `[C1b]`／`[C6]` 锚点且字节数 ≥ 规则块总长（可机判，不以「≥8KB 或明确截断行为」的空洞条款放行）；② 零 Bash／HTTP 代发旁路；③ 原生 MCP 工具可调用。**首尝试纪律与 C6 限量不属于宿主门禁，也不得记为 BLOCKED/信息项**：凡必做项（live 全部自然题及显式对照 与 PERF `01–06`）出现答错、C6 超限、墙钟超时或首尝试查询失败，一律记 FAIL；归因只标注原因（产品错误码／宿主未执行可见规则），不改变判定。宿主信息项**仅**用于「模型是否主动检索」这一观察。

**判定优先级**：自然题和显式题逐题判业务结果、来源证据、首尝试、C6、零写及零旁路。只有是否主动检索为观察项，禁止跳过整题。 R0 隔离或宿主能力不可证记 BLOCKED；开跑后实际旁路、错答、重复查询、超时均记 FAIL。缺必要证据且未证实违约记 BLOCKED。产品、宿主、未知归因独立登记，保留错误码与审计，不改变判定。

**跨专项判定**：SC-03／04／05 另含 `UAT-CTX-DEFAULT-JOINT` 的零追问、单项澄清、分步及一次补齐、撤回恢复与目录超限对照，见[联合验收与证据归属](../qa/uat/suites/context-content/cases.md#联合验收与证据归属)。113 管来源选择、实际参数和修复，114 管任务选择、交付和附带采用，098 按可验证的业务依据和最终结果验收。显式要求的指定来源是否真实核对另列，不用主动检索次数替代。不得把 114 的附带缺失解释成 098 必须放弃已授权的可答部分。

**S5 准入**：098 的 S5 须 [113](../specs/lucy-20261214-query-argument-normalization-spec.md) 与 [114](../specs/lucy-20261214-query-context-delivery-spec.md) 分别收口，且本组 R0、SC-02–08 必做全过并有独立跑次。SC-01 仅诊断。

**改前基线（反例与诊断证据，已落盘）**：v0.1 判定下 SC-02–SC-04 在 kscc 为 FAIL（2026-11-23 kscc 跑次）；SC-06／SC-07 在 kimi 为 PASS（同日 kimi 跑次，**诊断级**：Bash 代发 MCP、正文读取经检索全文完成者不以「正文读取」计——正式复跑须按实际工具请求关联判定）。当次宿主替换（Claude／Cursor 未装，经委托人指示以 kscc＋kimi 代）仅作诊断保留。

**取证通则（全部 SC 适用）**：判定以**实际工具请求＋对应响应＋最终答复**三者关联为准（`tool_use_id`／审计关联键对齐）；检索结果含正文全文时，标记命中不得单独充当「已读正文」证据；宿主与夹具前置须遵守 [`cases.md`](../qa/uat/suites/context-content/cases.md) 取证要求。

### 3.1 正式验收的前置、分项证据与归因

本节补齐既有 SC 的可执行判据（含 2026-12-13 委托人授权的 5–30 分钟轻量标准）。两次正式跑次已 FAIL（kscc／Kimi Code）；v1.5 将「服务端确定性解析」与「宿主采纳」拆开判定。原“真读真用与 ACL”组的 PASS WITH GAP、工程单测、离线回放与 CR 均不代替本组实测。

| SC | 用例／证据 | 准入与失败判据 |
|---|---|---|
| SC-01 | R0＋A/B 自然／显式题；完整动态与基础指引响应；采纳率表（**诊断，不单独判 PASS/FAIL**） | 同一镜像摘要、同一验证宿主／显式模型，仅切开关；原生 MCP 请求／响应／答复可关联。规则可见性（`[C1b]` 274B、`[C6]` 1268B）与 `initialize` 增量已验证。 |
| SC-02／03／04 | B 侧 02／03／04 与 02E／03E／04E | 自然题和显式题逐题判业务结果、来源证据、首尝试、C6、零写及零旁路。只有是否主动检索为观察项，禁止跳过整题。 |
| SC-05／06 | 单验证宿主 `06a–06e`／`01／05` | 06 五态均保留独立可答子结论，四态原因可区分；01／05 零新增上下文调用，合法纯 MCP 路径必须成交。 |
| SC-07 | 精简 [PERF](../qa/uat/suites/context-content/cases.md#uat-ctx-default-perf)（协议层 `initialize` A/B ≥10 次＋`01/05` ≥3 次＋`02/03/04` ≥3 次＋`06` 受控故障） | 全部首尝试正确、零超 C6 限量、墙钟 ≤120s、`initialize` P95 增量 ≤50ms；任一违规记 FAIL，缺样本记 BLOCKED。MIX 默认豁免（可 opt-in）。 |
| SC-08 | 同一候选的六分支注入快照与定向单测／lint 回执 | 2026-12-08 工程物是历史基线；候选变更后须核实适用性，不能把旧快照冒充新候选响应。 |

- R0 在 `lean` 隔离栈上完成 `seed-context-default.mjs` 与独立 SQL 7／2／3、比值 1.5 核对（不再绑定 `target-3m`），并验证至少一个原生 MCP 宿主（`kscc` 或 Kimi Code）在仓库外空目录、隔离配置和显式固定模型下只加载目标 Lucy；能从实际工具列表选择目标原生 MCP 工具、取得当次正文指纹与查询值，且轨迹无 Bash／HTTP 代发、外部 server、仓库文件或跨会话记忆旁路。**宿主能力门禁（纯宿主属性）**：实际收到的 instructions 含 `[C1b]`／`[C6]` 锚点且字节数 ≥ 规则块总长；零 Bash／HTTP 旁路；原生工具可调用。首尝试纪律／C6 不属门禁，按归因流程分派。不满足记 BLOCKED，不以伪造证据绕过。
- 冻结物包含提交／`gitDirty=false`、镜像摘要、测程与判定器哈希、宿主／模型、A/B 开关及初始化指纹、夹具／规则／授权版本指纹和独立 SQL 7／2／3、比值 1.5。凭据不入报告；任何可比条件变化重新冻结。
- 复跑前须按 [判定器校准](../qa/uat/suites/context-content/cases.md#判定器校准)验证 live 与 PERF 共用业务判据、五态预期完整、来源可追溯、附带正文与主动读取分列。现有脚本和种子尚未满足，历史单测不得替代。

## 4. 核心流程（伪代码）

```text
answer(userQuestion):
  dependencies = governedCaliberAndRequiredProcedures(userQuestion)
  for each ready sub in dependency order:
    for each required missing definition or procedure of sub:
      # 复用适用的可见度量、口径绑定或已获授权的正文
      evidence = currentAuthorizedEvidence(dependency)
      # 可见来源未覆盖时，才走模型检索（fallback）
      if evidence is missing and no current target and lookupRemaining(dependency):
        discoverOnceIfAuthorized(dependency)
      resolve scope/version; if ambiguity remains, record conflict and ask for confirmation
      if evidence is missing and uniqueAuthorizedTarget and readRemaining(dependency):
        chargeRequestedDependenciesBeforeReadingOnce()
        verifyDeliveredVersionsOrKeepMissing()
      record the verified evidence or the reason this dependency is unavailable
      if a procedure reveals a missing definition, add that dependency before its conclusion
    query every part supported by verified dependencies
  return compose(deliver answered subs,
                 mark each unavailable sub with reason ∈ {未命中, 无权限, 读取失败, 口径冲突, Skill 缺失} and impact,
                 disclose(sources, caliber origin, procedure origin, freshness))
  # 不变量：任何子结论失败不得阻断其它子结论（C3）；plain_fact 不进入检索分支（C4）；
  # 全程零写操作——规程只产出分派建议（SC-03）；禁止 inventCaliber()/inventProcedure()。
```

伪代码描述宿主预期路径。保持现行代理预算与权限模型，按配对 Plan 的运行时和测程任务分别验证。

## 5. 边界（不做什么）

1. 098 不改 Wiki／Skill 的通道、对象 ACL、索引与原正文读取语义。查询参数推断及修复由 REQ-030-113 承接，工具结果附带口径与规程由 REQ-030-114 承接。098 验证最终采用。
2. **不执行 Skill 内容中的任何动作**：规程只产出答复内的分派建议，全程零写操作（SC-03 断言）。
3. 不强制无差别查找：普通事实题与已治理口径直通（C1a）保持最短路径。
4. 不改 `wiki_search` 摘要截断语义（2026-11-23 跑次观察到摘要含正文全文；独立观察项，另立评估）。
5. 不回退主动宿主的既有主动行为；**098 的目标是「正确采用可见来源已提供的治理口径」**，主动检索 Wiki／Skill 为诊断项（info）；宿主纯属性按门禁登记（BLOCKED），不以单次跑次叙事代替。
6. 不改 WebUI 治理控制台、授权面与部署形态；不新增配置项。
7. R0 能力不足记 BLOCKED，正式题实际旁路记 FAIL。

## 6. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 保守宿主遇口径词不查资料、自编口径（2026-11-23 kscc 跑次 02 答「6 笔」，正确 2）；规程题无规程动作 | 按可见来源的治理口径答对并披露来源；主动检索 Wiki／Skill 为诊断；普通问询和已治理口径不增加上下文调用，速度按 SC-07 对照 | 按口径答对；主动检索为诊断，待验 | SC-02／05／06／07；[`UAT-CTX-DEFAULT-*`](../qa/uat/suites/context-content/cases.md#默认使用业务上下文) | — |
| P2 治理方 | 口径／Skill 编写与授权路径 | 继续使用当前治理控制台与口径绑定合同 | ＝ | C5 限于指引装配；[口径绑定合同](lucy-20261107-question-type-caliber-binding-spec.md) | — |
| P3 运维方 | 部署／升级面无变化 | 不变（指导随镜像走，无新配置项、无新服务） | ＝ | 同左；health／version 面未触碰 | — |
| P4 管理层 | 口径幻觉不可预期、随宿主漂移 | 可见来源口径直通（05 已证）＋指导版本化、可断言（SC-08）；主动检索按诊断披露，不再以单次跑次叙事 | ↑ | SC-01 诊断＋SC-07／SC-08＋宿主门禁 | — |

无 `↓` 判定，无需补偿路径；C4 保证 P1 主路径不因本合同收窄（「约束生效」与「合法路径仍可用」同时验收，SC-02 新增用例＋SC-06）。

## 7. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

New terms: 无。「口径前置核对／规程引导／诚实兜底」为运行时指导内部步骤名，不进入 WebUI、API 用户可见错误、Toast 或测试断言的产品文案；如后续进入产品文案，须先按术语标准登记。
