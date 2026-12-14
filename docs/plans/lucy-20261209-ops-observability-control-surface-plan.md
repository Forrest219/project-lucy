# 平台运维可观测与操控面实施计划

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v1.0 / 2026-12-09 |
| 状态 | S5｜功能合同已收口（首批＝A1／A2／B＋UAT PASS WITH FINDINGS；A3 后续；C 单列）。v1.0 终稿已确权（随 Spec v1.0；委托人 2026-12-09 明示；Codex 四轮均 BLOCK、第 4 轮修订未复核，如实记录）；**开发授权已获得（切片 A1、A2、B 与 UAT 套件注册；委托人 2026-12-09 明示「先启动 A1」「继续 A2」及 21:06「授权……使用本机 kscc 开发及测试……协同推进至 S5」；同日明示把 A3 拆到后续切片，本次 S5＝A1／A2／B＋UAT）**；后续 A3 与切片 C（带副作用动作）不在授权内，须另行授权；目标版本 `v0.41.0`；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | **终稿已确权（委托人 2026-12-09 明示）。开发授权见本行后述，原始记录为切片 A1**（A1.0–A1.7；委托人 2026-12-09「先启动 A1」）；「做，你来安排」仍只是排期授权。**授权演进**：A2（「继续 A2」）；2026-12-09 21:06 委托人再明示：授权统一文档、编排计划、code review 与阶段推进验收，并使用本机 kscc（Claude Code 调用模式）开发与测试、与 Cursor Agent 协同推进至 S5——**据此将授权范围解读为再含切片 B 与 UAT 套件注册；同日明示把 **A3 拆到后续切片**，本次 S5＝A1／A2／B＋UAT**。**后续 A3 与切片 C（带副作用动作；Plan C.0 合同表须先过对抗评审）未含，不得改对应运行代码，须另行授权** |
| 验收 | Spec [`SC-01`–`SC-14`](../specs/lucy-20261209-ops-observability-control-surface-spec.md)（切片 A、B）；切片 C 为 `SC-C1`–`SC-C3`（`SC-C4` 随 C3 解锁），单列 |
| 关联 | [Spec](../specs/lucy-20261209-ops-observability-control-surface-spec.md) · [需求正文](../backlog/entries/REQ-0228-ops-observability-and-control-surface.md) · [整体评审](../reviews/2026-12-09-ops-spec-suite-holistic-review.md) · [Codex 对抗评审](../reviews/2026-12-09-req0228-codex-adversarial-review.md) · 统计线 REQ-0226 历史统计线引用（所指文件当前工作树缺失；仅作历史，不据此推定新能力） |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-C |
| 本次文档授权 | 2026-12-12 委托人批准 P0／P1 Spec 套件优化；仅设计与 CR，不实现、不构建镜像、不执行 UAT；原阶段、历史证据与独立授权保持 |

## 目标

按 Spec §9.4 顺序，分切片交付 ops 角色经 MCP 可用的运维能力，并保证主路径不退化：

- **切片 A（只读探针）**：6 个按授权域拆分的只读工具，**通道归属**的题数以 Spec §1.2 的 G1＋G2＋G3 为准；**首批完整覆盖的题数少于通道归属数**，混合题以 Spec §1.3 的子事实状态为准（`covered`／`partial`／`unproven`），不得按整问计入，也不得写成「覆盖 N 问」。
- **切片 B（诊断）**：`lucy_ops_diagnose`，首批收窄为带授权范围的因果记录查询（K-09 首批不覆盖）。
- **切片 C（受控动作）**：**活动动作＝Spec D8 的三项（canary、catalog reload、skill reload）**；须先补逐动作合同表；**暂缓项单列**：C3 运行时 reload（解锁条件见 D8）、独立手动 reindex（尚无 owner，Spec OQ-16）。
- **并行（统计线）**：REQ-0226 按自有 Plan 推进；本计划只约束披露合同、榜名分离（D13）与覆盖水位对接，不改其 A-03 首切片，**不改默认用量谓词**。

范围边界：不改 KTX 源码；不改 WebUI 用户可见面与导航；不自动恢复；不把活态写入 `ops_*` 快照表；**不修改 `lucy_ops_reader`**。

## 开工前置

1. **文档前置（切片 0，不改运行代码）**
   - Spec 经 Codex CLI 对抗评审（原定至多三轮，委托人特批第 4 轮，**四轮已用尽**）并修订。**终稿确权按 AGENTS.md：Codex CLI 终审，或无 Codex 时委托人明示确权**；第 4 轮特批只是评审轮次安排。**终稿确权已于 2026-12-09 由委托人明示（Codex 第 4 轮 BLOCK 的 J1–J9 修订未复核，如实记录）**；开发授权须委托人另发。
   - **OQ 状态、责任与唯一阻塞对象以 Spec §8 单表为准，本计划只引用，不另列**：OQ-15 已闭合；OQ-16 只阻塞独立 reindex 候选动作；OQ-8 留统计线、不阻塞 A；OQ-17 只阻塞 A2 缓存字段；OQ-10 的运行时降级（工具可返回 `unready`）与 A3 退出（须稳定字段）分开。
2. **实现前核实（只读调查，须在切片 A 动手前完成并记录）**
   - **OQ-13**：**仅核实**既有等价 Role API 与权限路径（角色页 UI 对 `allow.ops` 只给摘要，属已知缺口，不在本条）。**新工具成交（创建探针角色→绑定→同一 Token 成交）归 A1 的 SC-03**，不是开工前置（角色保存会拒绝尚未登记的工具）。
   - **OQ-2**：Admin 各路由对「运维」与「所有者」的放行范围。
   - **OQ-17**：N-02／N-11 缓存读口与跨进程归属（探针与缓存是否同进程）。
   - （OQ-14 默认用量议题**不阻塞**：本条不改谓词。）
3. **授权前置**：~~Spec 终稿确权~~ 已完成（2026-12-09）；委托人**另发**开发授权（可按切片分别授权）；UAT 套件注册在其授权后进行。
4. **依赖前置**：**切片 A1 不依赖 REQ-0220**。切片 A3 的覆盖水位依赖 REQ-0220 字段稳定。**切片 C 的活动动作（canary、catalog／skill reload）不依赖 REQ-0176**，但逐动作合同表须先补齐；独立手动 reindex 待认领（OQ-16，只阻塞该候选）；C3 运行时 reload 暂缓。

## 实施步骤

> 每步格式：步骤 → 验证方式。TDD：先写失败测试再实现。文件触点为预期，以实现时代码为准。

### 切片 0：文档与核实

| 步骤 | 验证方式 |
|---|---|
| 0.1 Spec 对抗审（四轮已用尽，含特批第 4 轮）并修订 | 评审记录入 `docs/reviews/`；Spec 头部状态更新 |
| 0.2 完成 OQ-2／13 核实（OQ-8 留统计线、OQ-17 只限 A2 缓存字段，不在切片 0 前置） | 核实记录（证据文件与行）；Spec 开放问题回写 |

### 切片 A1：`runtime_status` ＋ `publish_status`

| 步骤 | 验证方式 |
|---|---|
| A1.0 **三处接线**：登记表、`opsToolDescriptors()`、只读分派按工具名路由到各自 handler（现分派把所有非写工具送进概念处理器），每工具先过完整 grant；**`tools/list` 可见性与成交判定同一函数**；新探针的未授权拒绝**结构化** | 单测：新工具可发现、直调、合法成交；未登记仍 `tool_unclassified`；`kind_not_covered`、错域 grant 不列出且直调拒绝（SC-03） |
| A1.1 `lucy_ops_runtime_status`、`lucy_ops_publish_status` 的 handler，**只接无现算副作用的读取**（peek／缓存读） | SC-04：冷缓存下对 KTX 零出网、零客户库调用、零诊断文件写入 |
| A1.2 披露合同（§2.1 真值表）封装：**唯一 Item 构造点**、逐项超时与故障隔离、`requested` 独立构造、整体截止 `not_returned`；**真实 MCP 响应抓取固定三层线级错误样本** | 固定 JSON 负控；任一实时来源注入失败 → 该项 `unready`、`as_of:null`、不回退旧值、其余成交（SC-01／02／03） |
| A1.3 发布权威复用 `readPublishAuthority` | 负控：发布记录已确认但基线证明失败 → 不得 `normal`（SC-07） |
| A1.4 **独立只读探针角色**（`lucy_ops_probe_reader`，`instance_scope:"read_only"`）：模板＋**Owner 经既有 Role API 创建正式角色**；不自动 ensure、不自动绑 Agent、不依赖统计连接；同名冲突拒绝并反馈；不改 `lucy_ops_reader`。**默认叠加形态，专用探针 Agent 可选，两臂各自独立授权** | 仅模板绑定失败；创建后同一真实 Token 成交；统计连接故障时仍可配置；**双角色 Agent**：Operator 普通改绑与不改角色集的提交式变更均被拒＋Owner 代办成交＋原 Token 查数／探针不受影响；**专用形态迁移后旧 Token 探针被拒（撤权负控）、新 Token 统计被拒**；未绑 Agent 与 reader 管理路径不变（SC-03／09） |
| A1.5 **默认用量不回归＋榜名分离**：不改谓词；保留既有「业务用量」＝默认榜；新增**独立命名**的「不含控制面调用榜」，排除集＝`CONTROL_PLANE_TOOLS` 登记名的显式集合（不用 `LIKE`）；探针工具 ID 在 `ops_calls` 可见可过滤；新名称先登记术语标准 | SC-14 四项断言：相同历史输入的基线一致、加入探针流水后的预期增量、过滤榜三条固定流水的精确结果（含通配符负控）、不可算分支 |
| A1.6 脱敏与只读断言 | 前后快照、响应扫描、冷开本地审计库对照（SC-04／05） |
| A1.7 lucy-ops Skill／Wiki 路由（R3 混合问题拆分） | 真实纯 MCP 客户端复核（SC-10：**只验路由组件与已交付活态子题**，含 `diagnose` 的混合题留 B.3）；`CLAUDE.md` 无运维规则正文（SC-12） |

**A1 实施记录（2026-12-09）**：A1.0–A1.7 代码与测试已落地，偏差与未覆盖项见 Spec Changelog「v1.0 · A1 实施记录」。新增测试：`ops-probe-odc`、`ops-probes`、`ops-probe-mcp-wiring`、`ops-probe-usage-and-routing`，并扩 `control-tool-channel`／`admin-roles` 测试。**未做**：UAT 套件注册、真实纯 MCP 宿主复核（SC-10）、`audit_coverage`／`image_digest`／`reindex` 的真实来源（`unready`）。

A1 的正确性以**独立夹具清单**核对（SC-06），Admin 对照仅作兼容性检查。**各切片必过 SC 见 Spec §4.1**（A1：SC-01 两工具、02、03、04、05、06、07、09、12、14）。

### 切片 A2：连接、库存类

| 步骤 | 验证方式 |
|---|---|
| A2.1 `connection_status`（`governance`）：只读已存连通结果与已验证缓存；**无 `on_demand`**；先定缓存读口与跨进程归属（OQ-17） | SC-11：无缓存 → `unready`；跨进程不可达 → `cache_not_reachable`；传 `on_demand` 被拒 |
| A2.2 `semantic_inventory`、`skill_inventory` | 夹具核对；域粒度授权（SC-03） |
| A2.3 `wiki_inventory`：**按 D12 直接实现**（列表含无权页与冻结页，绝无正文与角色名；**枚举完整度与冻结投影完整度分开**；逐目录隔离枚举；错误分类保留结构化） | SC-13 分项断言（冻结投影不可读／子目录不可读／坏 ACL／读取失败／敏感名称）；响应无正文；`wiki_search`／`wiki_read` 对他人行为不变 |

**A2 实施记录（2026-12-09）**：A2.1–A2.3 代码与测试已落地，偏差与未覆盖项见 Spec Changelog「v1.0 · A2 实施记录」。新增测试 `ops/__tests__/ops-probes-a2.test.ts`（33 项），扩 `ops-probe-mcp-wiring`、`admin-roles` 与前端权限草稿镜像测试。**未做**：UAT 套件注册、真实纯 MCP 宿主复核、OQ-2 单独核实；`last_test_result` 仅在缓存属主进程可读（OQ-17 的取舍）。

### 切片 A3：`runtime_status.audit_coverage`

| 步骤 | 验证方式 |
|---|---|
| A3.1 按**事件源、窗口、快照代次**分列覆盖状态；复用 REQ-0220 字段；缺源 → `unready` | 对照 REQ-0220；SC-02 |
| A3.2 与 REQ-0226 覆盖水位对接（A-03 保持同代 `unknown`） | REQ-0226 回归不退化（SC-07／09） |

### 切片 B：`diagnose`

| 步骤 | 验证方式 |
|---|---|
| B.1 登记 `lucy_ops_diagnose`（`governance`），**复用 A1.0 的接线与逐工具授权**；入参 `request_id`｜`time_window`（**须有上下界**），无 `connection_id`（实例级工具，全实例白名单字段） | 越界 → `invalid_arguments`；授权与分派用例同 A1.0；另一仅持 `governance` 其他工具的身份被拒 |
| B.2 **新增只读读口**（带 `request_id` 过滤、`until`、ENOENT 与读失败区分、坏行计数、`truncated`、可选淘汰边界；不改既有诊断路由）；**首批不产出 `not_found`**；无淘汰边界字段时保持 `unknown` | SC-08：仅 `request_id` 不返回他请求、ENOENT／读失败／超时、全坏行、超留存且空、截断、并存缺口、淘汰不可区分的保守输出 |
| B.3 R3 路由与后续统计指引 | SC-10 |

**B 实施记录（2026-12-09）**：B.1–B.3 代码、只读读口 `readCausalDiagnosticsV2` 与 Skill／Wiki 路由已落地，新增测试 `ops/__tests__/ops-probes-b.test.ts` 并扩 `ops-probe-mcp-wiring`；偏差与未覆盖项（真实环无淘汰边界、diagnose 不入探针角色模板、SC-10 真实宿主未跑）见 Spec Changelog「v1.0 · B 实施记录」。

### 切片 C：受控动作（另行开发授权后）

| 步骤 | 验证方式 |
|---|---|
| C.0 **补逐动作合同表**（主体、允许目标、**再次授权**、执行入口、效果凭据、回执丢失后的恢复）；确认 split-WAL 控制通道如何放行新动作 | 合同表过对抗审后才开工 |
| C.1 **专用零 Token 动作 Agent**：Owner 创建→绑动作角色→（含 owner-only 动作时）建立有效委托→签发 Token（不给读 Agent 多发 Token） | SC-C1：**三个活动动作**授权下合法成交；旧读 Token 继续成交 |
| C.2 `lucy_ops_runtime_canary`（`blocked` 显式披露；旧证据披露时效；目标隔离；速率上限） | SC-C3；SC-C2 按裁剪理由逐项验（撤权后提交、回执丢失恢复不得整体免验） |
| C.3 `lucy_ops_catalog_reload`／`lucy_ops_skill_reload` | SC-C2：**对每个活动动作（含 canary，按裁剪理由）分别验** preview／commit 分列；并发重放、同键异参、撤权后提交、效果后重启 |
| C.4 `lucy_ops_runtime_reload`：**暂缓，不排期，不在活动出口内**——MCP 内包装现有 reload 会自阻塞；解锁条件＝跨进程排空、提交请求自身排除、终态可查询、排空失败不停执行层（关联 REQ-0204） | SC-C4 随 C3 解锁，**不计入当前出口** |
| C.5 独立手动 reindex：**不实现**，待 REQ-0176 认领（OQ-16） | — |

### 统计线对接（不属本计划实现）

| 事项 | 归属 |
|---|---|
| A-03 及后续生命周期投影 | REQ-0226 Plan |
| actor 切片（A-12／T-10／K-07，D11） | REQ-0226 后续 Spec；须独立受权 Source、显式列白名单 |
| 写路径落 `config_change_log` 的接口要求（OQ-9） | REQ-0176／0177／0178 各自 Spec 认领 |

## 实现期验证归属（Codex 第 4 轮结论 C；文档阶段不要求实现已存在）

下列项**不在文档阶段闭合**，归属对应切片实现期验证；未取得证据时一律用约定的降级结果披露，**不得写成已覆盖**。

| 切片 | 实现期必须验证的事项 | 缺证据时的降级 |
|---|---|---|
| A1 | N-05 严格历史读取（区分 `no_history`／结构损坏／不可读）；N-06 当前摘要与验证证据绑定；真实 MCP 的三层线级错误样本抓取；探针授权成交；「最近 reindex 结果」记录类型指定 | `unproven`／`unready`，整问 `partial` |
| A2 | N-02／N-11 缓存来源与跨进程可达性（OQ-17）；N-10 各分项来源、资产范围与失败降级；wiki 冻结投影故障与逐目录隔离枚举 | `unready:no_verified_cache`／`cache_not_reachable`；分项 `partial`／`unproven` |
| A3 | REQ-0220 稳定读接口与各水位字段的独立夹具（OQ-10） | `unready`，A3 不退出 |
| B | B.2 新只读读口、记录质量、已知缺口、双凭据宿主 | 保守 `unknown`，不产出 `not_found` |
| C（另行授权后） | 三动作的再次授权、重放、回执丢失恢复；逐动作合同表 | 不开工 |
| 统计线 | E-07／E-08 事件分母、E-08 恢复关联、各写路径审计连续性 | 由 REQ-0226 线或各写路径 Spec 认领；本条保持 `unproven` |

## 编排与协作（2026-12-09 21:06 起；kscc × Cursor Agent）

**分工原则：写代码的不验收自己的代码。** 2026-12-09 22:16 委托人裁定：**kscc 收工**，改由 Cursor Agent 开多 agent（Builder／Reviewer／Tester）接替推进至 S5。A1／A2 的独立评审已由 kscc 完成（`APPROVE WITH CONDITIONS`，M1／m1／m3 已修）；切片 B 起由 Cursor Builder 开发、另一 agent 评审。

| 阶段 | 内容 | 执行者 | 出口（可核对） |
|---|---|---|---|
| P0 | 授权记录与 Plan／Spec／范围表／需求池镜像统一；本编排 | Cursor Agent | `lint:spec-docs`、`lint:inventory-stage` 通过 |
| P1 | A1／A2 独立 code review（只读，报告落 `inbox/`）；BLOCKER／MAJOR 逐条核实并修复，修复后复评 | kscc 评审→kscc 修（Cursor Agent 核实）→Cursor Agent 复核 | 无未关闭 BLOCKER／MAJOR；相关单测与 `tsc` 通过 |
| P2 | UAT 套件登记（`suite.md`＋用例＋夹具，状态 `NOT RUN`；纯 MCP 臂，不要求浏览器） | Cursor Agent | `INDEX.md` 登记；`lint:e2e-ledger` 勾连 |
| P3 | 切片 B（`lucy_ops_diagnose`，B.1–B.3）开发与单测，SC-08 全分项 | kscc 开发；Cursor Agent 评审 | SC-01／02／03／04／05／08／09／12／14 对应单测；独立评审无 BLOCKER |
| P4 | 本机 Docker demo 平滑升级（保留数据，按 `lucy-docker-cache-rebuild` 入口），Owner 建探针角色→绑 Agent→真实纯 MCP 调用全部探针 | Cursor Agent | 新镜像 ID、真实 ready、SC-10 真实宿主跑次落盘 |
| P5 | UAT 跑次、`runs/` 证据、测试台判定 | Cursor Agent | `INDEX.md` 判定；失败项回流 P3 |
| P6 | S4→S5 验收：S5 准入三条（套件实测 PASS／PASS WITH GAP／PASS WITH FINDINGS、`runs/` 证据、收口记录） | Cursor Agent 核对；终稿确权口径按 AGENTS.md | 收口记录；Spec 状态行与镜像同步 |

**已知阻塞与已裁定项**

1. **A3 已拆出（委托人 2026-12-09 明示）**：A3 依赖 REQ-0219／0220（目标 `v0.45.0`）字段稳定；本次 S5 首批出口＝**A1／A2／B＋UAT**，不含 A3。`audit_coverage` 首批保持诚实 `unready:scope_not_defined`，不得写成已覆盖。A3 开发待 REQ-0220 字段就绪后再授权。
2. **切片 C 未授权**，单列，不计入 S5。
3. 终稿确权此前由委托人明示，Codex 第 4 轮修订未复核；S5 的「终稿确权」仍按该口径，不因本次协作变更。

## 验收

- 单测与门禁命令：`npm run lint:spec-docs`、`npm run lint:inventory-stage`；实现期另跑 ops／proxy 相关单测与 `lint:e2e-ledger`。
- 场景验收：按配对 UAT 套件执行（套件 `UAT-SUITE-OPS-OBSERVABILITY` 已于 2026-12-09 登记，当前 `NOT RUN`）；纯 MCP 臂，不要求 WebUI 会话。
- 回归锚点：既有 `lucy_query` 查 `ops_*`（Q1–Q6／W0）与 REQ-0226 SC 在每个切片后复跑，不得退化（SC-07／09／14）。
- 非 WebUI：默认不强制浏览器测试。

## 完成定义

- A1／A2／B 各自独立退出（必过 SC 与正向夹具见 Spec §4.1，缺源夹具不得自证）；**首批整体出口**＝三者全部独立退出且测试台为 PASS，SC-13 计入。三台账各自保留状态来源，勾连走指针（`e2e-ledger`），不互相抄状态。
- **后续切片 A3**（`audit_coverage` 新增字段）：不计入本次 S5；解锁条件＝REQ-0220 字段稳定＋每字段独立夹具（OQ-10）；另单列宣称。
- 切片 C：**活动出口＝SC-C1–SC-C3**（canary、catalog／skill reload）；SC-C4（C3）与独立 reindex 各自保留解锁条件，**不计入**；单列宣称。
- 功能合同收口 ≠ UAT PASS ≠ 可上线；波次出口不得相互冒充。

## 风险

| 风险 | 缓解／止损 |
|---|---|
| 分派未接线，新工具登记后仍 `tool_not_control_plane` 或不在 `tools/list` | A1.0 先行；同一真实 Token 验证发现／直调／成交 |
| 空域工具无法保存（Admin 拒绝空 `asset_kinds`） | 不用空域，归 `governance`（OQ-1） |
| 默认状态读取主动探测 KTX／写诊断文件 | 首批只接无副作用读取；SC-04 以源调用观测核对 |
| 已绑探针角色的 Agent，Operator 的任何提交式变更须 Owner（既有门禁，对象版本协议下含不改角色集） | 独立探针角色保住 reader 与未绑 Agent；已绑 Agent 由 Owner 代办或改用专用探针 Agent；专用形态迁移后验凭据边界；SC-09(b1／b2／b3) |
| 探针调用抬高运维 Agent 的**默认榜**名次（既有 `lucy_ops_*` 本就计入默认用量；W1 聚合已丢工具维度） | **不改谓词、不改「业务用量」名称**；答复披露「含控制面调用」并提示独立命名的「不含控制面调用榜」（显式登记集排除，不用 `LIKE`）；议题 OQ-14 另立（SC-14 四项断言） |
| wiki 库存披露无权页键／目录（已由委托人接受） | 仅随显式 `wiki` 域 grant；无正文、无角色名；SC-13 负控 |
| 缺源／缓存读被读成正常 | §2.1 真值表；`as_of:null`、`stale`、`coverage_unknown`；SC-01／02 |
| 动作类：入口无预览与幂等、split-WAL 挡新动作；运行时 reload 自阻塞 | 先补合同表；SC-C2；C3 暂缓 |
| actor 暴露被解读为个人问责 | D11 独立 Source、白名单、`local-admin` 只按入口汇总 |
| **回滚** | 探针均为新增只读工具。回滚顺序：①吊销动作授权并结清在途动作；②**清理持久化 grant 中的新工具名**（未知工具名会使 Owner 下次保存角色被拒）；③移除登记与模板；④复验旧 Token 与角色编辑。动作类默认不授权，撤权即停用 |

## v0.45.0 / P1-C：四类核心用户设计增量（仅文档）

> 设计事实源：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5／§3；职责后继 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)。四类是核心读者，不新增站点角色或用户画像。

**增量边界：** 仅优化未实施的 A3 与切片 C。首批 A1／A2／B 的 S5、历史 PASS WITH FINDINGS 和工具合同保持；本次不重开首批、不执行动作、不解除运行时 reload 的暂缓条件。

### 目标与开工前置

以 [Spec 的本次增量](../specs/lucy-20261209-ops-observability-control-surface-spec.md) 为唯一行为来源，落实“A3 按生产方可证信号披露审计缺口；C 的 canary、catalog reload、skill reload 逐动作授权并给出效果、失败与回执恢复。健康可读不隐含原文、Wiki 库存或主动动作权限。”。本轮完成的是设计、差集与可审阅的验收步骤；不得按下表启动实现或 UAT。原终稿、运行授权、测试状态和失败记录不被本表替换。

后继行为开工前须逐项确认增量终稿、迁移补偿、职责权限表达与运行授权；已授范围沿原合同，不把新规划版本当成已获实施或发布许可。

### 设计与后续实施步骤

| 步骤 | 本轮应形成的可审阅产物 | 执行边界 |
|---|---|---|
| P1-C-1 | 冻结 A3 生产信号字段与敏感视图授权矩阵，逐项挂生产方合同。 | 本轮只设计；实现／跑次未启动 |
| P1-C-2 | 为三项活动动作补 C.0 的主体、目标、权威复核、幂等、限速、效果及失联恢复，不实施运行时 reload。 | 本轮只设计；实现／跑次未启动 |
| P1-C-3 | 把新增验收映射到后续套件草案；正式跑次须另获授权，本次仅保留设计。 | 本轮只设计；实现／跑次未启动 |

### 验收设计与完成定义

- 对照 Spec SC-15–SC-18，逐条列出请求身份、操作范围、独立真值、失败注入点、拒绝后的合法下一步及证据槽。当前均尚未执行，不生成 PASS、镜像或运行报告。
- 四类用户的 Before／After 记录同任务、同身份、同夹具／制品指纹下的正确性、错误类别、调用数、耗时和人工步骤；无法比较时保留缺口，不以工具总数代替收益。
- 最低充分档为 lean 局部夹具／已有卷复用；原 Spec 规模与性能必做分母不变。浏览器验证仅在未来触及 WebUI 时按前台＋分列计时设计，纯 MCP 保留无后台账号路径。
- 本轮完成定义：Spec／Plan 的增量范围、故事、SC 和步骤互相映射，文档门禁与 CR 完成；不表示功能实现、UAT 或发布取证完成。

### 风险与回退边界

重点防止借增量重开已收口范围、静默收窄合法权限、把缺证写成正常或把历史证据当新候选证据。出现合同冲突先标差集并修设计，不通过修改运行配置、放宽校验或删历史 FAIL 回避。升级／恢复、多副本与新部署支持保持其各自授权边界。
