# 数据问答默认采用业务上下文实施 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施计划 / v1.5 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-B |
| 本次优化授权边界 | 2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。 |
| 日期 / 功能编号 | 2026-11-23 / P1-77／REQ-030-098 |
| 状态 | S3｜**开发授权已获得**（2026-12-13 委托人定稿并授权开发落地与 UAT，最多 3 次迭代）。两次正式跑次（kscc／Kimi Code）均 FAIL：规则可见性已修复（`[C1b]` 274B、`[C6]` 1268B，SC-08 33/33，`initialize` `ΔP95=-2.03ms`），但首尝试查询纪律、C6 去重与零非原生旁路仍不满足；05（服务端口径）稳定通过，02–04（模型自主检索）反复失败。据此退回 S1 重开设计，未获开发授权，不主张 UAT 通过。 |
| 授权边界 | 2026-12-12 委托人后续明确授权「实现落地」，覆盖本轮发现的 MIX 分列及相对判定、宿主采集与计时缺陷和本地回归；本轮不做镜像验证。前轮 v1.3 的「仅文档」限制仅适用于当次套件维护，不覆盖本轮后续授权；既有正式 UAT 与宿主替换边界不变。 |
| 后续实现授权 | 2026-12-12 委托人后续明确授权「实现落地」，覆盖本轮发现的 MIX 分列及相对判定、宿主采集和计时缺陷与本地回归；不宣称真实宿主能力已验。本轮执行代码修复、独立代码 CR 与本地测试，不做镜像验证；此前「仅文档」描述前轮套件维护。详 [实现修复记录](../reviews/2026-12-12-three-p0-implementation-fixes-cr.md)。 |
| 验收 | [Spec](../specs/lucy-20261123-default-business-context-adoption-spec.md) SC-01–SC-08，挂 [UAT-SUITE-CONTEXT-CONTENT](../qa/uat/suites/context-content/suite.md) 默认使用业务上下文组。 |
| 架构对齐 | MCP §6.3 · AUTH-06 · 治理面 §2 · AR-04 · ADJ-001 |

## v0.45.0 P1-B 优化设计（2026-12-12）

- 计划版本：**v0.45.0**；批次：**P1-B**；文档版本：**v1.4-draft**。2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。
- 现值与历史边界：**该 P1-B 节已被 v1.5 重开设计取代**；阶段为 `S1`（草案）。v1.3.1 的 MIX／宿主采集计时修复保留为历史证据；v1.4-draft 的 P1-B 差集（SC-09–11）仍为设计项，不并入 098 的 S5 准入。
- 设计依据：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5、§3。既有四画像定义不变，下表是故事／异议与本条差集的映射，不表示新增角色权限。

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

### 计划步骤与验收设计（本轮仅文档）

1. **本轮文档**：冻结 [主 Spec](../specs/lucy-20261123-default-business-context-adoption-spec.md) v1.4-draft 的 SC-09–SC-11 差集与四用户收益，执行单文件严格文档校验，不启动实现／UAT。
2. **后续前置**：本增量终稿确权、具体开发与测试授权、测试台差集登记另行完成。计划版本不代替授权，不取消旧前置与暂停。
3. **后续顺序**：先补业务任务／独立参考及成本字段，再映射原 SC；未来获授权后先局部 Day-0，再按原合同双宿主 A/B、PERF、MIX。本轮不启宿主、不建镜像、不产跑次。
4. **后续收口**：原 SC 与差集分列，保存候选、身份、输入、终态和独立对照；旧单测、旧跑次和文档 lint 均不能代填新差集。

| 新增验收 | 未来证据／检查设计 | 本次事实 |
|---|---|---|
| SC-09 | 真实任务及独立 oracle | 未执行；主 Spec 同号 |
| SC-10 | 同构对照及全分母成本 | 未执行；主 Spec 同号 |
| SC-11 | 依赖失败及恢复对照 | 未执行；主 Spec 同号 |

### 最低充分夹具与复用

lean 用于局部任务与四类失败设计，复用 Docker named volume。正式双宿主／PERF／MIX 沿用 context-content 原夹具和同窗分母，不用 lean 局部对照替代原规模，不默认 target-10k。纯 MCP／宿主测程不新增 WebUI 面。 水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。未来 Compose 须显式项目名，一次性容器 `run --rm`，结束 `down` 保留可复用卷。本批不启容器、不生成运行证据。

### 完成定义与风险边界

本轮完成仅表示 REQ-030-098 的 Spec／Plan 差集、四用户收益、验收和夹具设计可 review，严格文档校验有结果；不表示实现、UAT 或上线完成。原状态与授权段只描述原范围。防止将旧授权扩大为本差集、用工具数替代任务收益、或让合法用户无可达下一步。

文档修订记录：2026-12-12，配对文档同步至 v1.4-draft，计划 v0.45.0／P1-B；阶段、旧授权和暂停不变，本次仅文档。


## 目标

独立验证默认指引能否让双宿主仅在缺必要口径或规程时读取授权上下文，保持普通问询速度；不再等待 P1-75／REQ-030-096 的候选封存。MIX／采集器代码差集已修复；先完成原生 MCP 宿主能力与隔离的当前候选 R0，再执行本组正式 UAT。

## 开工前置

- **v1.2 解耦**：不再以 P1-75 批次 A 为前置。以一个干净候选（`gitDirty=false` 冻结构建）为 A／B 共同基座：A＝`LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0` 关闭本条指引，B＝同一构建叠加本条。封存该构建、镜像摘要与夹具哈希；宿主为 `kscc`／`ksxc`（adapter 已有实现，正式能力由 R0 验证）。
- 双宿主为 kscc／ksxc，分别显式钉住模型。2026-12-08 ksxc exec 阻塞见[中间记录](../qa/uat/suites/context-content/runs/2026-12-08-p1-r0-sc01-partial.md)：当前候选先通过原生 MCP 工具调用、仅目标 server、仓库外空目录、无仓库知识／Bash 旁路的预检；adapter probe／dry-run 通过不等于该前置通过。
- 先按 [Spec §3.1](../specs/lucy-20261123-default-business-context-adoption-spec.md#31-正式验收的前置分项证据与归因) 核清 MIX 分列与相对时延判定能力。本轮 46 项本地回归已通过，正式执行时按 cases 的新回执字段、原始输出和分列归因核对适用性，不允许手工消除失败或用本地回归代替正式证据。
- 冻结两种宿主及模型、原生 MCP 接入、身份、端口和隔离 Docker 夹具。每题的正文标记、独立 SQL 核对值、工具 ACL 及四类缺失控制条件按 [UAT 夹具](../qa/uat/suites/context-content/fixtures.md#默认使用业务上下文夹具) 和用例核对。用 A 收集显式正确路径样本，封存逐题时限后执行 B 正式测试。
- 共用构建、测试账号、夹具及脱敏证据字段。各 Agent 独立写自己的实现与自动化测试，协调 Agent 负责合流、正式性能窗和测试台登记。局部回归使用独立端口和卷，正式性能窗与浏览器占用串行。

## 并行任务与合流

### B1 双指引与真实注入

- **写入范围** · `webui/config/data-qa-instructions.md`、`webui/server/proxy/mcp-proxy.ts` 的 A2 指引装配段、`webui/server/__tests__/mcp-proxy-instructions.test.ts` 和 `webui/server/__tests__/mcp-proxy-data-qa-instructions.test.ts`。
- **执行** · 在 A 的同源核心规则中增加 C1–C4／C6，覆盖已治理直通、依赖缺失才补查、同题同依赖一次查找一次读取、失败时部分交付。保留授权工具发现、问询上报、预算逃生和角色化目录。归因只用同一冻结构建切开关的 A/B 隔离实例或顺序阶段；两个不同构建不能组成正式对照。
- **测试** · `npm --prefix webui test -- server/__tests__/mcp-proxy-instructions.test.ts server/__tests__/mcp-proxy-data-qa-instructions.test.ts server/__tests__/mcp-proxy-ux-resilience.test.ts server/__tests__/mcp-proxy-skills.test.ts`。逐一匹配真实 initialize 的动态、全空、动态截止、容量满、构建失败及本地协议回退响应。断言同源片段、无本条新增握手内检索／正文读、合法路径继续成交和隐藏工具不泄露。交付注入快照及测试结果，供 B2 关联。

### B2 宿主质量、性能测程与判定

- **写入范围** · `scripts/uat/context-default-adoption.mjs` 与 `scripts/uat/context-default-adoption.test.mjs`（已具工程基线，见[归档](../qa/uat/suites/context-content/runs/2026-12-08-artifacts/README.md)）。在线采集入口 `scripts/uat/context-default-adoption-run.mjs` 及 `context-default-adoption-run.test.mjs` 亦在本轮修复范围，已补本地采集与计时回归；复用 A3 的逐次回执和既有 [夹具入口](../../scripts/uat/seed-context-content.mjs)。现行 [真读真用与 ACL 判定器](../../scripts/uat/judge-context-content.mjs) 继续服务原用例。
- **执行** · v1.3.1 已修 MIX 分列／相对判定、原生事件解析与采集时钟；在线采集器单测／dry-run 仍不能替代双宿主原生 MCP 验活。分开封存普通题路径与正确显式题时限。通过 MCP 请求、对应响应与宿主答复关联查找、正文、SQL、首条正确结果与最终答复。B1 提供候选后，再跑两种宿主的自然／显式／缺依赖控制，以及真实 Proxy 上的 MIX 并发。
- **测试** · `node --test scripts/uat/context-default-adoption.test.mjs scripts/uat/context-default-adoption-run.test.mjs`：本轮 46/46 通过，含原始 FAIL 保留、归因反例、固定写窗、缺证与产品失败并存、KSXC 事件、EOF 和答复／退出计时。判定器应拒绝只有检索全文、缺正文读回执、工具重复、错误值、规则违背、首超时后重试成功、性能超线及缺失的混合负载交叠。用正常回执验证通过分支，用缺证回执验证 `BLOCKED`。真实宿主执行 `UAT-CTX-DEFAULT-R0／01–06／PERF`，另按 MIX 产出 A/B 逐窗证据。

### 合流验收

1. 协调 Agent 确认两个任务的文件归属、基线及测试结果，合成候选 B（同一构建开关对照）。归因时仅切换开关，按宿主分别保存完整和基础指引的实际响应及正文／查询关联。
2. 依 [PERF](../qa/uat/suites/context-content/cases.md#uat-ctx-default-perf) 复算普通题、已治理题及依赖题耗时（开关 A/B 交错）。依 [MIX](../qa/uat/suites/context-content/cases.md#uat-ctx-default-mix) 使用真实前台浏览器、自带 50 路基础负载与追加上下文会话：追加负载旅程全部首尝试正确、交叠与安全证据齐、相对 A 不劣化才通过；50 路原门槛、098 分项、整场原始判定三列保留，底座绝对性能缺口按 Spec §3.1 归因，不豁免本条必做项。
3. 默认开关仍遵循既有裁定（unset＝B；显式 `0`／`false`＝A），本轮实现修复不切换产品默认配置。必做失败记 FAIL、缺证记 BLOCKED，按归属修复并重新冻结对应 A/B；不得把切 A 当正式修复或验收通过。只有 SC-01–SC-08 自身必做项全部实测通过才可申请 S5，原 50 路底座缺口另列，不抹去原始整场判定。

## 验收与完成定义

- 归档每批提交或补丁、测试命令、退出码、样本分母、首尝试结果、镜像和测程哈希。原始超时和重跑分开记录。
- 执行 `npm run lint:spec-docs`、`npm run lint:spec`、`npm run lint:terminology`、`npm run lint:ia-boundary` 和 `node scripts/uat/check-e2e-ledger.mjs`。若全仓检查已有失败，按冻结基线核对并记录差集。由协调 Agent 按实际跑次登记 [INDEX](../qa/uat/INDEX.md#默认使用业务上下文)。P1-75 的独立验收与叠加后的 P1-77 判定各指向自己的跑次。

## 风险

- 模型推理和网络波动可能掩盖 MCP 等待。固定宿主及模型，按用例交错采样，并分列 MCP 工具与端到端耗时。
- Skill 使用按需加载，真实工具链可能出现队列放大。MIX 与宿主题组都保留实际读取和查数证据；同窗越线保留首失败，按底座／新增负载分项归因，不因失败自动更改产品默认。
- kscc／ksxc 缺原生请求轨迹或隔离失败时如实 BLOCKED；旧 Claude／Cursor 口径属于原 ACL 组，不能临时替代本组已冻结宿主。换宿主须另获批准并重冻对照。
