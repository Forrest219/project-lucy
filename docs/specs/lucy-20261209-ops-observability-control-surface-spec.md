# 平台运维可观测与操控面（统计＋工具一体）Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 平台运维可观测与操控面（统计＋工具一体）Spec |
| 文档类型 / 版本 | 产品功能合同（lucy-ops 统计归属＋ops MCP 只读探针＋受控动作＋套件分工；伞形含分片）／**v1.0** |
| 日期 / 目标版本 | 2026-12-09／`v0.41.0`（委托人 2026-12-09 裁定；产品线 `0.41.0`／分支 `lucy-v0.41`） |
| 功能编号 / 优先级 | **REQ-0228**／**P1（不入既有核心分母）** |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（首批出口＝A1／A2／B＋UAT `PASS WITH FINDINGS`；A3 已拆后续切片；切片 C 单列未授权）。测试台 [`UAT-SUITE-OPS-OBSERVABILITY`](../qa/uat/suites/ops-observability-control-surface/suite.md) **PASS WITH FINDINGS**（[2026-12-09-cursor-ops-day0](../qa/uat/suites/ops-observability-control-surface/runs/2026-12-09-cursor-ops-day0/report.md)；[收口](../reviews/2026-12-09-req0228-s5-closure-record.md)）。Codex 第 4 轮修订仍未经复核（终稿确权为委托人明示）。≠ 可上线 |
| 撰写人 / 委托人 | Claude（Cursor Agent）／xingchen |
| 需求来源 | 委托人 2026-12-09 授权另建 Spec，统计与工具一并优化；同日授权对整套 Spec 做整体 review 与分工（[评审记录](../reviews/2026-12-09-ops-spec-suite-holistic-review.md)）；[题库 v1.2](../roadmap/lucy-20261209-platform-ops-askable-question-bank.md)；[SQLite gap](../roadmap/lucy-20261209-platform-ops-sqlite-gap-upgrade.md) |
| 基于材料 | `webui/server/ops/{control-plane,ops-grants}.ts`；`webui/server/proxy/acl.ts`；`webui/server/admin/role-templates.ts`；`webui/docs/03-api-spec.md`；上位合同 [运维问数可问治理面 Spec](lucy-20261101-ops-evidence-askable-governance-spec.md)；REQ-0226 历史统计线引用（所指文件当前工作树缺失；仅作历史，不据此推定新能力）；[配置助手 Program Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[企业管理员／运维／消费者角色 Spec](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) |
| 适用范围 | 运维（P3）经 MCP 获取统计与活态状态的归属裁决、披露合同、首批只读探针，以及本套 Spec 的分工；Docker／MCP |
| 输出位置 | `docs/specs/lucy-20261209-ops-observability-control-surface-spec.md` |
| 实施主体 | 预期：`webui/server/ops/control-plane.ts`（登记）、`webui/server/ops/ops-tools.ts`（descriptor 与只读分派）、`webui/server/ops/`（只读探针适配）、`webui/server/proxy/acl.ts`（分类）、`webui/server/admin/role-templates.ts`（**新增独立只读探针角色模板，不改 `lucy_ops_reader`**）、`semantic-layer/lucy-ops/*`＋`webui/config/ops-evidence/` 镜像、lucy-ops Skill／Wiki 路由 |
| 实施计划 | [Plan](../plans/lucy-20261209-ops-observability-control-surface-plan.md) |
| 需求正文 | [REQ-0228](../backlog/entries/REQ-0228-ops-observability-and-control-surface.md) |
| 测试台 | `UAT-SUITE-OPS-OBSERVABILITY` **PASS WITH FINDINGS**（见 [INDEX](../qa/uat/INDEX.md)；[跑次](../qa/uat/suites/ops-observability-control-surface/runs/2026-12-09-cursor-ops-day0/report.md)） |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-C |
| 本次文档授权 | 2026-12-12 委托人批准 P0／P1 Spec 套件优化；仅设计与 CR，不实现、不构建镜像、不执行 UAT；原阶段、历史证据与独立授权保持 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-09 初稿。归属裁决；披露合同；`status`／`diagnose` 提案；动作类后置；43 问归属表。 |
| v0.2-draft | 2026-12-09 整体 review 后修订：**披露合同拆为三条独立轴**，消除与上位 D14（`unready`）及 REQ-0226 D5（`coverage_status=unknown`）的术语冲突（D3）；去掉 `worst_state` 标量，改分段清单；E-07／E-08 改判 R1 待核（G4 缩为 2 问）；D7 补 `allow.ops` 只读 grant 的现行约束（`write:false` 不计首次写权、`instance_scope:read_only`、授权变更属 Admin 高危）；新增 §9 套件分工（信号生产方／读面／统计投影）与对外依赖；开放问题增至 OQ-10。 |
| v0.3-draft | 2026-12-09 委托人裁定四项并授权安排：①**actor 标识可暴露**（不含 IP／UA／会话／diff／凭证）；②**放开 wiki**（库存元数据、非正文；委托人已确认，见 OQ-11）；③`status` **按授权域拆成小工具**（核实授权模型要求工具的全部资产域被 grant 全覆盖，聚合工具无法段级授权，推翻 v0.2「聚合一个」默认）；④**动作类要做**，安排为切片 C（canary／catalog reload／skill reload／运行时 reload），**reindex 触发归 REQ-0176**。新增 D11／D12、§10 裁定记录；配对 [Plan v0.1](../plans/lucy-20261209-ops-observability-control-surface-plan.md)。 |
| **v0.4-draft** | Codex 第 1 轮对抗评审（VERDICT: BLOCK，14 条）后修订。**阶段码 S0→S1**（已入活跃主表且有独立 Spec）。主要改动：①D2 增「三处接线」前置（登记＋descriptor＋只读分派；现分派会把所有非写工具送进概念处理器）；②**弃用空域**（Admin 保存拒绝空 `asset_kinds`），`runtime_status`／`diagnose` 暂归 `governance` 域；③首批探针只接**无现算副作用**的读取，**首批不含 `on_demand`**；④**不扩 `lucy_ops_reader`**，改**独立只读探针角色**（扩了会让该角色此后的管理都须 Owner），并定 W0 排除探针调用（D13）；⑤D12 明示 wiki 库存**有意跨对象 ACL 披露页面键／目录**（待确认 OQ-15），分列 `corrupt`／`unreadable`；⑥ODC 增真值表、`checked_at`、`as_of:null`、`summary.coverage_unknown`；⑦§1.3 混合题子事实登记，多题降为 `partial`；⑧`diagnose` 收窄，`not_found` 仅限可证实已读窗口，K-09 首批不覆盖；⑨**更正**：REQ-0176 Spec 未承诺独立手动 reindex，不再写「归 REQ-0176」，列 OQ-16；⑩动作类须先补「逐动作合同表」，SC-C2／C4 补并发、重放、排空；⑪验收去自证（SC-06 改独立夹具）；⑫画像分 A／B 与 C。 |
| **v0.5-draft** | Codex 第 2 轮（VERDICT: BLOCK；F1–F14 复核 1 CLOSED／12 PARTIAL／1 OPEN；新发现 G1–G10）后修订。主要改动：①**双角色 Agent 管理合同**：已绑探针角色的 Agent 此后角色集变更须 Owner（既有门禁，不改），P2 判 `↓`（仅限这类 Agent）并给补偿；可选「专用零 Token 探针 Agent」；②探针角色**由 Owner 经既有 Role API 创建**，不自动 ensure、不依赖统计连接（G2）；③**撤回 D13「改 W0 谓词」**：查明既有 `lucy_ops_*` 控制面调用本就计入默认用量，改共享谓词会拆散 W0／W1／Q1–Q6 合同（G3）；改为披露＋独立议题（OQ-14）；④D12 补冻结页与错误分类，退路改「明细只列可见页＋聚合类别计数」（G4）；⑤§2.1 重写：旧值可交付用 `ok`＋`stale`，不可交付用 `unready`；`partial` 只属覆盖轴；列线级错误映射表（G5）；⑥`diagnose` 无写入水位与淘汰边界，**不再产出 `not_found`**，改 `no_entries_observed`＋`coverage unknown`；E-09 拆两半（G6）；⑦§1.3 逐行改正 `covered` 误判（G7）；⑧**C3 运行时 reload 暂缓**（MCP 包装会让提交 RPC 等自己的重载回执）；动作类按「专用零 Token 动作 Agent→委托→签发」落地（G8）；⑨§4 重排并增切片×必过 SC 表、拆 preview／commit（G9）；⑩OQ-5 作废、OQ-16 仅作候选动作前置、终稿确权按 AGENTS.md（G10）。 |
| **v1.0 · A1 实施记录** | 2026-12-09 切片 A1 实现完成（**不改合同条款，只记录与合同假设的偏差**）。①**线级载体实测**：探针经 proxy 的结果 `result.data` 为信封数据或 `{code, message, detail:{tool,…}}`，错误置 `isError=true`；ACL 阶段原为纯文本拒绝，A1 为探针补结构化 `data`（§2.1 的 `{code,tool}` 假设以实测形态为准，基线由 `ops-probe-mcp-wiring` 断言固定）。②L3 稳定码登记为 `control_plane_unavailable`（`detail.retryable:true`），仅探针使用；写工具与概念读仍沿用 `ACCESS_CONTROL_WRITER_UNAVAILABLE`。③**诚实 `unready` 项**：`audit_coverage`（`scope_not_defined`，P-05 无定义范围，留 A3）、`image_digest`（`source_not_defined`）、`reindex`（`record_type_not_specified`，N-05 记录类型仍未指定）；`public_entry_configured`（H-04）未纳入——未找到不触发探测的配置读取点，H-04 保持 partial。④新增 `lucy_ops_probe_reader` 模板（两条 `read_only` grant，不改 `lucy_ops_reader`）；前端 `CONTROL_PLANE_TOOL_NAMES` 镜像同步两个新工具名。⑤「不含控制面调用榜」已登记术语标准；Skill／Wiki 三份拷贝同步并追加旧摘要入 stock 白名单。⑥**未覆盖**：SC-10 仅验路由组件，无真实纯 MCP 宿主跑通；L3 的 401／503／无响应超时未单独抓样；UAT 套件未注册。 |
| **v1.0 · A2 实施记录** | 2026-12-09 切片 A2 实现完成（**不改合同条款，只记录与合同假设的偏差**）。①**`connection_status`**（`governance`）三项：`inventory`（白名单字段＋计数）、`last_test_result`（N-02）、`column_drift`（N-11）。**OQ-17 解法**：最近连通结果只存在于 Admin 路由所在进程的内存，探针仅在**该进程**可读，其他进程一律 `cache_not_reachable`，**未新增持久化**；无结果 → `no_cached_result`，代次变化 → `generation_changed`；只返回状态／延迟／退出码白名单。`column_drift` 读取已落盘的快照边车文件（跨进程可读），按进程内展示代次过滤；缺失或旧代次 → `no_verified_cache`，坏 JSON／形状 → `corrupt_cache`，IO 错 → `state_io_error`，无代次 → `generation_unknown`；覆盖恒为 `partial` 并披露 `no_baseline`。②**`semantic_inventory`／`skill_inventory`** 只给**总数**（清单文件数、overlay 数、连接目录数、不可读目录数；Skill 另分「非 Skill Markdown」），不返回名称或路径；子目录不可读 → `partial`，根不可读 → `unready`。③**`wiki_inventory`**（`wiki`）按 D12 实现：列出含无权页与冻结页的页面键／目录，绝无正文与角色名；`list_completeness`（`complete`｜`partial`，`partial` 时 `total:null`）与 `hold_projection`（`ok`｜`unreadable` → `held:"unknown"`）相互独立；ACL 状态六类 `missing／empty／all／roles／corrupt／unreadable`；行数上限 2000 并披露 `rows_truncated`。④**探针角色模板**增 `connection_status`／`semantic_inventory`／`skill_inventory` 三条 `read_only` grant，**刻意不含 `wiki_inventory`**（跨 ACL 披露，须 Owner 在复制出的正式角色里显式追加 `wiki` 域）；前端 `CONTROL_PLANE_TOOL_NAMES` 镜像同步。⑤`display-http` 新增只读窥视 `peekProbeResult` 与「缓存属主」标记（`buildServer` 启动即标记），读取不触发任何探测或写入；所有库存探针只用纯路径解析，**项目树前后字节一致**（SC-04 断言）。⑥Skill／Wiki 三份拷贝排除集与路由同步，旧摘要入 stock 白名单。⑦**未覆盖**：无真实纯 MCP 宿主跑通；UAT 套件未注册；OQ-2（OPS 与 Owner 的 Admin 路由权限差异）未单独核实记录；`defaultWikiInventoryDeps` 在安全库不存在时视冻结投影为「可用且为空」；`diffTableLists` 调用处有类型断言（`tsc` 通过）。 |
| **v1.0 · A1／A2 评审与修复记录** | 2026-12-09 kscc 独立对抗式评审（**APPROVE WITH CONDITIONS，无 BLOCKER**；报告 `inbox/kscc-review-a1a2-report.md`——inbox 为临时目录，结论摘要已如实收录本行）。**M1（修复）**：N-02「最近连通结果」的真实接线此前零测试、正向夹具为自造 fake；已补真实接线集成测试 `webui/server/ops/__tests__/ops-probes-n02-wiring.test.ts`（真实 `markProbeCacheOwner`／`rememberProbeResult("test", projectRoot, connId, testConnection 真实返回形状)` 经真实 `invokeOpsTool`／`defaultConnectionStatusDeps`，覆盖缓存存在 → `ok`＋`stale:true`＋`stale_cache`＋白名单字段（仅 `status`／`latency_ms`／`exit_code`）、`stdout`／`stderr`／`command`／`reason` 一律不出现在序列化响应、`cache_not_reachable`、`no_cached_result`、`generation_changed`，以及 `buildServer()` 后 `isProbeCacheOwner()` 为 true）；接线核对未发现 key 不对齐或形状映射 bug。**m1（修复）**：`invokeProbeTool` 中 `buildDefs` 抛出不再把异常 message 带出响应、不再产生非稳定码——捕获后所有 requested 项按统一 `unready`（`reasons:["read_failed"]`）处理（沿用逐项 unready 构造），并有单测（含路径的 Error 文本不出现在响应、码稳定）。**m3（修复）**：`wiki_inventory` 在安全库不存在时保持 `hold_projection:"ok"`，data 新增布尔 `hold_store_present`（`false`＝冻结库不存在、冻结投影未经验证；其余情形 `true`）。**m2（登记，不改码）**：三个库存探针（`semantic_inventory`／`skill_inventory`／`wiki_inventory`）对「根目录 ENOENT」按**合法空**返回（计数 0＋normal）的解释边界在此登记；非 ENOENT 读失败仍如实 `unready`。**m4／n1–n5**：登记为已接受的后续项，不改代码。本行不改合同条款、不改状态行与阶段码。 |
| **v1.0 · 首批出口修订** | 2026-12-09 **委托人明示**：把 A3 拆到后续切片，REQ-0228 先以 **A1／A2／B＋UAT** 收口到 S5。合同变更：①**首批整体出口**＝A1／A2／B 全部独立退出且测试台为 PASS（SC-13 计入）；②**A3**（`runtime_status.audit_coverage` 新增字段）改为**后续切片**，解锁条件＝REQ-0219／0220 字段稳定且每字段有独立夹具（OQ-10），**不计入**本次 S5；③首批期间 `audit_coverage` 继续诚实 `unready:scope_not_defined`，不得写成已覆盖；④切片 C 仍单列、须另行授权。落点：§4.1、§9.4、§10、Plan 完成定义与编排、UAT 套件范围、需求池与 `v0.41.0` 范围表。 |
| **v1.0 · S5 收口** | 2026-12-09 首批出口（A1／A2／B＋UAT）达成 S5 准入：测试台 PASS WITH FINDINGS、runs 落盘、[收口记录](../reviews/2026-12-09-req0228-s5-closure-record.md)。阶段码 S3→S5。Findings：OPS-08／OPS-10 未跑；L3 503／超时未抓样；A3／C 不计入。≠ 可上线。 |
| **v1.0 · B 评审与修复记录** | 2026-12-09 Cursor Reviewer 独立评审（**APPROVE WITH CONDITIONS，无 BLOCKER**；报告 `inbox/cursor-review-b-report.md`）。已修：①`readCausalDiagnosticsV2` 对非有限 `limit` 回落默认上限（防 `slice(0, NaN)`）；②补「`request_id` 存在但无匹配行／文件存在 → `ok＋no_entries_observed`」夹具；③MCP wiring 补写入记录后的 `ok` 白名单成交臂；④`truncated＋no_entries_observed` 注释。MINOR 的 truncated 保守误报与 NIT 动态 import 列为已接受后续项。 |
| **v1.0 · B 实施记录** | 2026-12-09 切片 B（`lucy_ops_diagnose`）实现完成（**不改合同条款，只记录与合同假设的偏差**）。①**登记与接线**：`governance` 域、`probe:true`、`write:false`、实例级，沿用 A1.0 通用探针分派；探针 handler 新增可选自定义入参（`request_id`｜`time_window`），既有六探针的 `items` 合同不变。②**B.2 只读读口** `readCausalDiagnosticsV2`（与既有 `readCausalDiagnostics` 并列，**既有读口与 Admin 诊断路由未改**）：`request_id` 显式传入并精确匹配、含 `until` 上界、ENOENT→`store_missing`、其它读错→`read_failed`、坏行计数、`truncated`（返回条数上限或扫描上限命中）；**现有记录环无法证明淘汰边界，读口不返回该字段**，故 `retention_limited` 只在注入式读口夹具中出现，真实环一律 `unknown`＋`no_write_watermark`。③**入参上限**：窗口须同时给 `since`／`until`，上限 24 小时（＝记录环留存）；返回条数上限 100；二者写入信封 `limits`（信封 `limits` 允许工具追加键）。窗口早于留存期不拒绝，按「超留存且空」返回 `no_entries_observed`＋`unknown`。④白名单行只含 `kind`／`faultDomain`／`ts`／`requestId`；`no_entries_observed` 放在 `data.result`，不进 `reason` 数组。⑤**未放进 `lucy_ops_probe_reader` 模板**（逐工具授权：全实例诊断记录须 Owner 显式追加 grant）；前端 `CONTROL_PLANE_TOOL_NAMES` 镜像同步；Skill／Wiki 各三份拷贝增加排除集与 B.3 诊断混合题路由，旧摘要入 stock 白名单。⑥**未覆盖**：SC-10 真实纯 MCP 宿主的诊断混合题未跑；SC-09／SC-14 只复跑既有回归，未加新夹具；UAT 仍 `NOT RUN`。 |
| **v1.0** | 2026-12-09 **委托人明示终稿确权**，阶段码 S1→S2。**定稿内容＝v0.8-draft 全文**，仅改版本号、状态与确权记录，不改合同条款。确权基础：Codex 四轮评审（均 BLOCK；第 4 轮 6 项关闭、J1–J9 新发现）→ J1–J9 已按文档可修项修订，**修订未经 Codex 复核**；委托人知悉三项已裁定方案的代价（§10）。**S2 ≠ 开发授权**：进入开发须委托人另发；实施前核对清单见 Plan「实现期验证归属」与 OQ-2／OQ-13 核实。 |
| **v0.8-draft** | 第 4 轮（VERDICT: BLOCK；新关闭 H7／F3／F10／F11／G3／G8；新发现 J1–J9）后**文档可修项**修订（**未经复核**）。①**J1**：响应信封由**独立请求项集合**构造，`not_returned` 并入 `unready`，`diagnose` 补 `stale`，旧缓存可交付条件与失败回退条件互斥并写明，线级错误按**三层**固定载体与稳定码（SC-03 以实际响应抓取的固定 JSON 为基准）；②**J2**：`diagnose` 显式传 `request_id`，ENOENT／读失败／超时分开，「容量淘汰」与「从未写入」不可区分时保持 `unknown`；③**J3**：wiki 拆**枚举完整度**与**冻结投影完整度**，SC-13 分项断言；④**J4**：pending 无可证正数时 `null`，原因拆 `scan_truncated`／`scan_error`／`baseline_unverified`，N-06 `stale_verification` 的字段固定；⑤**J5**：保留既有「业务用量」＝默认榜，过滤榜**独立命名**为「不含控制面调用榜」，排除集用登记工具集合而非 `LIKE`；⑥**J6**：D7 表尾改逐工具判断，SC-09 b3 增迁移后凭据边界与旧 Token 撤权负控，仅在无其它 `allow.ops`／委托时承诺 Operator 恢复；⑦**J7**：A1.7 只验已交付活态臂，每个新增工具需可读正控，A3 每字段独立夹具，共享回归并入同一矩阵，REQ 的「25 问」改为通道归属数；⑧**J8**：Plan 目标引用 D8 三动作，SC-C2 逐动作；⑨**J9**：OQ 状态与唯一阻塞对象单表，Plan 只引用，第 4 轮特批同步；目标版本 `v0.41.0`。 |
| **v0.7-draft** | 2026-12-09 委托人裁定：**运维可看 wiki 列表（含无权页与冻结页），不可看正文**。D12 改为直接采跨 ACL 列表；SC-13a 作废、SC-13b 转正；OQ-15 闭合；其余同 v0.6（仍**未经 Codex 复核**，D12 的改动尤其未复核）。 |
| **v0.6-draft** | Codex 第 3 轮（VERDICT: BLOCK；F1–F14＋G1–G10 复核 4 CLOSED／20 PARTIAL／0 OPEN；新发现 H1–H9）后**文档可修项**修订（**未经复核**）。①**ODC 单一响应信封**与 §3 伪代码对齐，补逐项失败／超时／禁止／未返回及线级错误全集（H3）；②`diagnose` 补重叠优先级、截断与窗口上下界（H4）；③**活动动作集固定为 canary／catalog reload／skill reload 三项**，C3 与独立 reindex 各自保留解锁条件，Spec／Plan／REQ／SC 统一（H7）；④D7 如实：对象版本协议下，已绑探针角色的 Agent 的**任何提交式变更**（含不改角色集）Operator 均被拒，补专用探针 Agent 的完整迁移步骤与双凭据验收（H2）；⑤D13 补**业务排名合同**与三条固定流水，清除 W0 排除残留（H1）；⑥D12 拆**两个分支**：未经 OQ-15 批准**默认走收敛分支 Y**（只列可 discover 页，不给隐藏计数），跨 ACL 分支 X 须委托人批准（H5）；⑦§1.3 N-05／N-06／N-10 收紧、pending `complete:false` 固定合法组合（H6）；⑧§4.1 逐切片补 SC 与正向夹具，SC-04 分开归因（H8）；⑨OQ 逐项标唯一阻塞对象，§9.4 去掉 W0 前置（H9）。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：把运维问题的答案按**事实性质**分到统计（`lucy-ops` SQLite）或活态探针（ops MCP 只读工具），为两面定义同一套披露合同，并作为本套 Spec 的**分工 SOT**（§9）；首批交付只读探针，使 ops 角色不借 admin 凭据即可读到实例、发布、连接、库存、审计覆盖与故障诊断的活态状态。
- 本条出口：SC-01–SC-14（切片 A、B；各切片必过 SC 见 §4.1）。动作类切片 C 的活动验收为 SC-C1–SC-C3（SC-C4 随暂缓的 C3 解锁），**单列，不在本条首批出口**。
- 不在本条出口：REQ-0226 已定稿的 OPS-A-03 及其后续统计投影；动作类工具的实现与上线（切片 C，D8；已裁定要做，但须另行开发授权）；独立手动 reindex 触发（**尚无 owner**，见 D8／OQ-16；REQ-0176 只承诺整批发布与索引）；运行时 reload（C3，**暂缓**）；信号**生产**（归 §9 各 owner）；升级、备份、回滚（runbook）；wiki 正文开放；Admin UI 改版；导航 IA。
- 上线关系：本条收口不表示可上线；功能合同收口 ≠ UAT PASS。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：业务查数未触碰。**报告面**：未触碰 | 同前；探针不进入 `lucy_query` 业务路径。**注**：探针调用与既有 `lucy_ops_*` 一样计入默认用量（D13），问数面业务用量排名须披露此点 | P1·问数面 ＝／P1·报告面 ＝ | `SC-09`、`SC-14` | — |
| P2 治理方 | **语义口径面**：未触碰。**权限授权面**：授权 ops 角色只能靠 `allow.tools` | **权限授权面（A／B）**：`lucy_ops_reader` 及其管理路径不变；探针角色由 Owner 经既有 Role API 创建并绑定（高危发权，沿既有门禁）。**已绑探针角色的 Agent**：对象版本协议下 Operator 对其的**任何提交式变更**（含不改角色集）均被拒，须 Owner。**（C）**：动作角色须 Owner，绑独立身份 | P2·语义口径面 ＝／P2·权限授权面 ＝（未绑 Agent）；**↓（仅限已绑探针角色的 Agent）** | `SC-03`、`SC-09`(b1／b2)、`SC-10` | Owner 经管理会话代办；或用**专用探针 Agent**（Owner 建 Agent→绑 Role→签发→宿主配两个 MCP 连接→验两臂→从旧 Agent 解绑→验 Operator 恢复原管理），代价是混合题需两个凭据 |
| P3 运维方 | **运行观察面**：只能靠 admin 凭据或 runbook 判断是否 ready、是否需 reindex、故障原因，纯 MCP 的运维 Agent 无从读起。**交付运维面**：未触碰 | **运行观察面**：持授权的探针角色经 MCP 读到活态状态与（有证据时的）诊断，每项带 `as_of`／缓存时效，**缺源如实 `unready`**，覆盖不全如实 `partial`／`unknown`。**交付运维面**：A／B 未触碰（升级／备份仍 runbook）；C1／C2 有探测成本、受速率上限；**C3 运行时 reload 暂缓** | P3·运行观察面 ↑／P3·交付运维面 ＝ | `SC-01`–`SC-08` | — |
| P4 管理层 | **口径质量面**：运维相关数字来源不明。**业务结果面**：未触碰 | **口径质量面**：统计与活态读数统一披露 `as_of`／覆盖／缓存时效；业务用量排名按 D13 合同走业务事件集或披露不可算；**业务结果面**：未触碰 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-02`、`SC-10`、`SC-14` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。仅新增只读工具与披露字段；`lucy_query`、`lucy_read_source`、既有 `ops_*` 查询合同不变；探针失败不影响问数。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否可执行且纳入 UAT？ | 新工具默认不授予；未授权身份行为与今天完全相同；**不改 `lucy_ops_reader`**，其管理路径不被收紧（`SC-09`）。逃生＝Owner 经既有 Role API 创建并绑定探针角色（`SC-03`），或继续用既有 Admin 管理台。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-03` 同时验未授权拒绝与已授权成交；`SC-02` 验不可读不得伪装为正常。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。目标＝纯 MCP（自备令牌／隔离 Docker）；不要求 WebUI 会话。缺夹具／缺令牌 → BLOCKED。 |

---

## 1. 为什么一并做，以及怎么分

### 1.1 耦合点（为什么不拆两条独立优化）

| # | 耦合 | 后果（若分开做） |
|---|---|---|
| C1 | 同一运维问题横跨两类事实：例「最近异常」＝调用统计（`ops_calls`）＋运行诊断（因果记录）；「是否需 reindex」＝活态 pending＋历史 reindex 结果 | 两边各答一半，用户拼不出结论 |
| C2 | REQ-0226 D5 的覆盖水位本切片只能是 `coverage_status=unknown`；降级为可信只有活态探针（物化最近成功、审计连续性）能提供 | 统计永远只能诚实地说「不知道」 |
| C3 | 同一授权身份：`lucy_ops_reader` 同时要授 `ops_*` 表与 ops 工具 | 两套授权／ensure／升级路径，易出现表授了工具没授 |
| C4 | 同一诚实规则：不可读≠正常、未覆盖≠0 | 统计守规矩、工具说「一切正常」，整体仍误导 |
| C5 | 同一事实两处实现 | 口径漂移（例：pending 数在 SQLite 与 Admin 两个值） |

**反向约束**：两类事实的**性质不同**。统计＝已提交历史事实，快照物化，可在 SQL 中聚合；活态＝此刻状态，不可聚合、会过期。把活态塞进快照表会陈旧，把聚合塞进工具会重复实现 SQL。所以「一并优化」＝**统一合同、归属与分工**，不是合并实现。

### 1.2 归属裁决与 43 问分配

> 下表给的是**归属**，不是「首批完整覆盖」。混合题的子事实与覆盖状态以 §1.3 为准。

| 规则 | 事实性质 | 归属 | 答案载体 |
|---|---|---|---|
| R1 | 已提交历史、聚合、趋势、名单 | `lucy-ops` SQLite | `lucy_query` 查 `ops_*`（REQ-0226 线） |
| R2 | 此刻状态、健康、待处理、库存 | ops 只读探针 | 本条 `status`／`diagnose` |
| R3 | 混合问题 | 拆成两个子答案 | 各自带 `as_of`；**不得合成单一数** |
| R4 | 改变状态的动作 | 控制面写类工具 | preview→commit；默认不授权（D8，后置） |
| R5 | 宿主特权操作 | runbook／脚本 | 不进 MCP |
| R6 | 一个事实一个权威源 | 另一面只能引用 | 例 pending 数以探针为准，统计不另造 |

题库 v1.2 中 **43 问**（admin 20、channel_other 19、deferred 4）按本规则分配。**本表是 43 问「拟归通道」的 SOT，与题库「拟归通道」列冲突时以本表为准。**

| 分组 | 归属 | 题库 ID | 条数 |
|---|---|---|---|
| G1 实例状态 | R2 `status.instance` | H-01、H-02、H-03、H-04、H-09（部分，OQ-6）、P-03、P-08 | 7 |
| G2 发布／连接／库存 | R2 `status.publish`／`connections`／`inventory` | N-01、N-02、N-03、N-05、N-06、N-07、N-08、N-10、N-11、S-03 | 10 |
| G3 审计覆盖／运维步骤 | R2 `status.audit_coverage`（桥接统计） | P-07、P-05、A-08、K-04、K-05、K-08 | 6 |
| G4 故障诊断 | R2 `diagnose` | E-09、K-09 | 2 |
| G5 统计线 | R1，归 REQ-0226 线 | A-12、A-13、T-08、T-09、T-10、C-12、S-07、K-07；**E-07、E-08（R1 待核）** | 10 |
| G6 runbook | R5 | H-05、N-09、X-01、X-03、X-04、X-05、X-06、X-08 | 8 |
| 合计 | | | 43 |

说明：
- **E-07／E-08 改判（v0.2）**：上游不可用与预算耗尽是访问日志 `decision_reason`（`question_budget_exhausted` 等已在审计分类中使用），频次是历史聚合，应属 R1。**待核**：`ops_calls` 默认用量视图是否可见这些事件；核实路由后可升为 `covered`。
- **N-10／N-11 移交**：REQ-0226 原把二者列为后续统计切片。它们是活态读数，归 G2；若将来要库存或漂移趋势，才作为 R1 快照投影，并引用探针口径（R6）。REQ-0226 正文已按本分工同步（见评审记录）。
- G5 中 A-12、T-10、K-07 需要 actor：**委托人已裁定可暴露**（D11）；落地须独立受权 Source、显式列白名单，见 D11。
- **覆盖水位按事件源、窗口、快照代次分别给出**（Codex F9）：REQ-0220 D9 读问询投影写入失败与小时对账、REQ-0136 管访问与追踪写入，二者健康**不能**证明配置审计里 A-03 窗内每条创建路径都被记录；A-03 保持同代 `unknown`，后续凭各写路径的连续证据升级。
- **E-07／E-08 拆事实**：E-07 分「传输状态」与「已入账上游错误」（存在 HTTP 200 承载 RPC 上游错误的分支，按 `decision_reason` 不能还原全部入口与 503／504）；E-08 分「停机」「声明续问」「后续数据调用恢复」，后者所需关联证据不在 W0 投影。各自单列分母与丢失条件，核实前不升 `covered`。

### 1.3 混合题子事实登记（覆盖状态：`covered`／`partial`／`unproven`；Codex F7／G7）

| 题 | 子事实 | 权威来源／工具 | 首批状态 |
|---|---|---|---|
| H-02 | 版本、gitSha | health | covered |
| H-02 | 实际运行镜像摘要 | **来源未定义** | `unready`（`source_not_defined`），整问 `partial` |
| H-04 | 公开入口**已配置** | 仅从**配置**读取布尔值（health 无此字段；整条复用运行时状态读取会触发执行层探测，被 D4 禁止） | covered（仅配置态） |
| H-04 | 公开入口真实可达 | 内部 KTX 可达**不能替代**；公开入口实测未设计 | 不覆盖，整问 `partial` |
| H-09 | 代表性只读问数能否成交 | 需真实执行（OQ-6） | 首批不含，整问 `partial`，**不得按整问计入覆盖** |
| N-05 | 最近 reindex 结果 | 发布历史读口；**「最近一次 reindex 结果」对应的记录类型须在 A1 前指定** | 记录类型指定前 `unproven`；指定后区分 `no_history`／结构损坏／不可读 |
| N-05 | 最近 catalog reload 结果 | 既有 catalog reload 读取源；**缺记录（`no_history`）、文件结构损坏（`unready:corrupt_history`，不得归一为空历史）、不可读须三分** | covered（若来源可读且结构有效）；否则 `unready` |
| N-06 | 执行层 activation／verification | **只在 `runtime_status` 产出一次**（R6）；**仅当当前摘要可读且验证证据与该摘要绑定**才 covered；当前摘要不可读 → `unready`（`summary_unreadable`），**不得沿用旧 activation**；**旧验证** → `ok`＋`stale:true`＋`reason:["stale_verification"]`＋`verified_at`（**不带 `cache_age_seconds`**，该字段只属 `stale_cache`），降为 `partial` | `partial`（依证据绑定） |
| N-10 | 语义／Wiki 分源计数 | `semantic_inventory`（Manifest 文件数、overlay 文件数）、`wiki_inventory`（Wiki 文档数）；**计量源与时间＝各工具的 `as_of`**；证据不足的分项标 `partial`／`unproven` | covered（分项各自成立才算） |
| N-10 | 各源 pending 数 | 首批仅有同步待办**总量**。**无可证正数时不得给数**：`pending_total:null`；仅在证据可证下界时给 `lower_bound:n`（并标明）。**原因拆三类，各自固定组合**：`scan_truncated`→`ok`＋`attention`＋`coverage partial`；`baseline_unverified`→`ok`＋`attention`＋`coverage partial`；`scan_error`→`unready`。三类各有独立夹具；**不得报 0、不得当精确计数、不得把基线待验证错报成扫描问题** | `partial` |
| N-11 | 漂移表数与清单 | 仅读**已验证缓存**；无缓存 → `unready`（`no_verified_cache`）；缓存读口与跨进程归属见 OQ-17 | `partial`（依缓存可用性） |
| A-08 | 「无记录」与「审计不可读」区分 | 问询投影水位**无法**区分某 Agent 缺创建记录与配置审计不可读 | `unproven` |
| A-08 | `created_at` 未知的 Agent 名册 | REQ-0226 线（R1） | 非本条 |
| P-05 | 审计库字节／行数 | **计量范围未定义**（表集合、热库／归档、WAL）；现有 trace 维护函数只数两张表，估算失败会返回 0 | `unproven`（须先定义范围，且估算失败不得为 0） |
| P-05 | 增长趋势 | R1 统计 | 非本条 |
| K-04 | 进行中／失败运维步骤 | `runtime_status.ops_steps`（入口待核） | `unproven` |
| K-05 | 窗内版本冲突／CAS 失败次数 | 无已证明事件源 | `unproven` |
| K-08 | 未终态审计意图残留 | 无已证明事件源 | `unproven` |
| E-07／E-08 | 各子事实（传输状态／已入账上游错误／停机／声明／恢复） | 分母与丢失条件未定（OQ-8） | 首批均 `unproven`，不计覆盖 |
| E-09 | 已记录的最早异常与定位键 | `diagnose`（因果记录环） | `partial`：见 D5，无写入水位，不能证明起点 |
| E-09 | 影响面（入口／连接／合法调用）、实际起点、下一步 | 记录结构无稳定连接／入口／影响集合 | 首批不覆盖 |
| 发布权威 | 基线所指发布是否已证明 | **`readPublishAuthority`**（继承 REQ-0225 证据链）；发布记录状态接口只返回指定记录，**不能**证明问数侧基线权威 | covered；须有「发布记录已确认但基线证明失败」负控（SC-07） |

---

## 2. 关键设计裁决

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 归属** | 采用 §1.2 R1–R6。新增的活态状态**不得**写入 `ops_*` 快照表；新增的历史聚合**不得**由工具临算。 | 违反＝口径漂移缺陷（C5）。 |
| **D2 工具形态与接线** | 沿用控制面登记表（`CONTROL_PLANE_TOOLS` 单一事实源）：新探针为 `lucy_ops_*` 只读工具（`write:false`、`connectionScoped:false`，实例级）；授权经 `allow.ops` 精确 grant（工具×`asset_kinds`），建议带 `instance_scope:"read_only"`。未登记的 `lucy_ops_*` 仍在 ACL 阶段 `tool_unclassified` 拒绝。**仅登记不够，须三处接线**（Codex F1）：① 登记表；② `opsToolDescriptors()`（决定 `tools/list` 是否发布）；③ 只读分派——现分派把全部非写控制面工具送进**概念只读处理器**并返回 `tool_not_control_plane`，须改为按工具名路由到各自 handler，且**每个工具先过完整 grant 再调 handler**。 | 禁 `*` 通配；禁止跨 grant 拼接。验收：同一真实 Token 能发现（`tools/list`）、直调、合法成交（SC-03）。 |
| **D3 统一披露合同（ODC）** | 三条**独立**轴：① `read_state`∈{`ok`,`unready`,`forbidden`}；② `finding`∈{`normal`,`attention`}（仅 `ok`）；③ `coverage_status`∈{`observed`,`partial`,`unknown`}（沿用 REQ-0226 D5，仅用于依赖审计连续性的答案）。**`partial` 只属覆盖轴，绝不作为 `read_state`。** 另带 `source_kind`、`as_of`、`checked_at`；`reason` 在 `read_state≠ok`、`stale=true` 或 `coverage_status≠observed` 时必填，其余选填。组合与线级错误映射见 §2.1。 | 统计另带 `snapshot_id`／窗界（上位 D26）；探针不带窗。 |
| **D4 探针工具集（按授权域拆分；提案名）** | 授权判定要求 grant 的 `asset_kinds` **覆盖工具登记的全部 `managedAssetKinds`**，聚合工具只能全有或全无（`matchOpsGrantForTarget`），故按域拆分，均 `write:false`、`connectionScoped:false`。**首批只接「无现算副作用」的读取**：不得走会向 KTX 发 `initialize`／`tools/list` 或追加诊断文件的默认状态读取，须用 peek／缓存读并披露时效（Codex F3）。<br>① `lucy_ops_runtime_status`（域 `governance`，OQ-1）：instance（就绪、版本、执行层状态〔**唯一产出点**〕、内部 MCP 可达；镜像摘要与公开入口实测见 §1.3）、audit_coverage（审计库当前字节／行、最新行时间、治理快照最近物化、写入健康与缺口、按事件源分列的覆盖状态）、ops_steps（待核）。<br>② `lucy_ops_publish_status`（`publish`）：最近 reindex 结果、catalog reload 结果（待核）、同步待办总量、发布权威（复用 `readPublishAuthority`）。<br>③ `lucy_ops_connection_status`（`governance`）：连接清单／引擎、已发现表与启用表、**最近一次已存**连通结果、**已验证缓存**中的列漂移。<br>④ `lucy_ops_semantic_inventory`（`semantic`）。⑤ `lucy_ops_wiki_inventory`（`wiki`，D12）。⑥ `lucy_ops_skill_inventory`（`skill`）。<br>每个工具独立授权、超时、失败；**不设顶层 `ok`、不设标量 `worst_state`**；返回结构见 §2.1。 | 与 Admin 同一读函数（不 HTTP 回环、不重写判定）；判定口径归 §9 owner。 |
| **D5 `diagnose`（提案名 `lucy_ops_diagnose`，域 `governance`）** | 只读，**实例级工具**：因果记录环是全实例记录，持 `governance` 域 grant 的身份读取全部（白名单字段：`kind`、`faultDomain`、时间、`requestId`；不含路径、摘要、堆栈、凭证、SQL）；授权只在是否授予本工具，删去连接过滤**不构成**授权边界。<br>**入参与搜索范围**：`request_id`｜`time_window`，**至少给一个，都不给 → `invalid_arguments`**；窗口须有上下界且有上限；**仅给 `request_id` 时搜索范围＝记录环全部可读行（受读口条数上限，上限命中即 `truncated`）并按 ID 精确匹配**，不得返回别的请求；二者同给取交集；排序按时间降序，条数有上限；**`request_id` 显式传入读口，不得只传窗口。**<br>**状态与覆盖的优先级**：记录文件不存在（ENOENT）→ `unready`（`store_missing`）；**其他读失败 → `unready`（`read_failed`）；超时 → `unready`（`item_timeout`）**；**仅读成功才 `ok`**。读成功时覆盖＝已知缺口存在则 `partial`，否则 `unknown`；**已知缺口只有读口能证明的两类**：`rows_skipped`（读口返回坏行计数）与 `retention_limited`（**仅当 B.2 读口提供可证的淘汰边界字段**才出现）；无该字段时「容量淘汰」与「从未写入更早记录」不可区分，**一律保持 `unknown`** 并带 `no_write_watermark`。`reason` 为原因码数组，按 `rows_skipped > retention_limited > no_write_watermark` 排序；`no_entries_observed` 可与任何已知缺口并存。**首批不产出 `not_found`。**<br>**截断与「最早」**：`truncated:true` 时**不得声称起点**，`earliest_at` 只表示已返回样本的最早时间（`earliest_scope:"returned_sample"`）。**B.2 须新增只读读口**（带 `request_id` 过滤、`until`、文件缺失与读失败区分、坏行计数、`truncated`、可选淘汰边界；不改既有诊断路由），或把合同收窄到现有读口能证明的结果。E-09 拆两半（§1.3）；K-09 首批不覆盖。 | 条数与窗上限写入 `limits`；越界 → `invalid_arguments`。不新增分类（归 REQ-0209）。 |
| **D6 重探针：首批只读缓存，不含 `on_demand`** | N-02 只返回**最近一次已存结果**＋时效；N-11 只读**已验证缓存**，无缓存 → `unready`（`no_verified_cache`）。**首批不提供 `on_demand` 现算**（现算会触达客户库与 KTX，且 REQ-0128 未给缓存读接口）；待目标授权键、速率与并发合同另立后再加。 | 探针不得成为对客户库的隐形负载；冷缓存下零出网／零数据库调用（SC-04）。 |
| **D7 授权、角色与交付路径** | 授权主体是 **MCP 身份**。**粒度＝工具×域（D4）**；`tools/list` 可见性与成交判定须**同一函数**（工具名∈`grant.tools` **且**域被覆盖才列出）。<br>① `write:false` 不计首次写权。② **不修改 `lucy_ops_reader`**。<br>③ **探针角色由 Owner 经既有 Role API 创建**（提案名 `lucy_ops_probe_reader`，`instance_scope:"read_only"`）；仅有模板**不足以绑定**；**不自动 ensure、不自动绑 Agent、不依赖统计连接**；同名已存在 → 拒绝并反馈。<br>④ **已绑探针角色的 Agent 的管理合同**（已核代码）：对象版本协议提交时，只要该 Agent 的角色集触及控制面（任一角色带非空 `allow.ops`），**即使未改角色集**，Operator 的提交式变更也须 Owner；改角色集同样须 Owner。Owner 经管理会话可代办。<br>⑤ **两种形态**：**叠加形态**（探针角色绑在同一 Agent，单凭据，混合题最简，代价如④）；**专用形态**（专用探针 Agent，统计 Agent 管理路径不变，代价是宿主配置两个 MCP 连接）。专用形态迁移：Owner 建 Agent→绑 Role→签发→宿主配置→验两臂→从旧 Agent 解绑探针角色→验凭据边界（见 SC-09 b3）。**Operator 恢复管理仅在旧 Agent 已无其它 `allow.ops`、也无有效委托时才承诺**；否则管理仍须 Owner（既有基线，不改）。两臂**各自独立授权**：统计 Token 不得因专用形态获得探针，探针 Token 不得获得统计。<br>⑥ Owner 发权入口＝既有 Role API；角色页 UI 对 `allow.ops` 只给摘要为已知缺口，不在本条。⑦ 站点 Ops 不能自授；ensure 不改既有角色（D22）。 | 工具授了而域未覆盖（或反之）→ **该探针**逐工具判 `forbidden`，不静默空，也不影响同身份已授权的其他工具；专用探针 Token 的**本臂**（探针）仍须可用。 |
| **D8 动作类（切片 C；委托人：要做）** | 全部有副作用，`preview→commit`＋`plan_id`／`confirm_digest`／`idempotency_key`，审计可区分 MCP 来源；**默认不授权**。<br>**活动动作集固定为三项：C1 canary、C2a catalog reload、C2b skill reload。** **C3 运行时 reload 暂缓**；**独立手动 reindex 未归属**——二者各有解锁条件，**不在活动出口内**。<br>**独立动作身份的落地顺序**（Role 与 `delegated_from` 都属于 Agent，给读 Agent 多发 Token 不能隔离能力）：Owner 创建**零 Token 专用动作 Agent**→绑动作角色→（若含 owner-only 动作）建立有效委托→签发 Token；验旧读 Token 继续成交。<br>**逐动作合同表是 C 的定稿前置**：主体、允许目标、再次授权、执行入口、效果凭据、回执丢失后的恢复。已核事实：三动作的 Admin 入口走站点管理员会话、无额外 Owner 校验；Admin 入口**无**预览与幂等；split-WAL 控制通道**只放行 Wave A 既有写工具**，新动作须显式放行；现有 canary 的 `query` 项只引用既有成功证据或返回 `blocked`，canary 本体会强制探测（有成本，受速率上限）。<br>**C3 解锁条件**：定义跨进程排空、**提交请求自身排除**、终态可查询、排空失败不停止执行层（MCP 内直接包装会让提交 RPC 等自己的重载回执而自阻塞；分进程时控制面计数看不到 Proxy 在途请求；内部转发 3 秒超时短于排空上限；关联 REQ-0204）。<br>**独立 reindex 解锁条件**：REQ-0176 认领或本条列候选 C4（OQ-16）；REQ-0176 Spec 只承诺 `lucy_ops_semantic_publish` 的整批发布与索引。 | C1／C2 不依赖 REQ-0176；须另行开发授权。 |
| **D9 R3 混合问题路由** | lucy-ops Skill／Wiki 将混合问题拆为「统计子答案（`lucy_query`）＋活态子答案（探针）」，各带 ODC；答复不得把两者合成单一结论数。 | 路由失败（只答一半）须披露「另一半未取」。 |
| **D10 范围外** | 统计投影本体（REQ-0226 线）、信号生产（§9 owner）、runbook 类、wiki 正文、actor IP／UA／会话／diff／凭证、KTX 源码。 | — |
| **D11 actor 暴露（委托人 2026-12-09 裁定）** | 允许统计线后续切片（A-12、T-10、K-07）暴露 **`actor_id`**。**仍禁**：`client_ip`、`user_agent`、`session_id`、`diff`、`old_summary`／`new_summary`、Token／凭证。注意（Codex F12）：现有硬禁列清单**不含** `actor`，也**未列**这些配置审计字段，故**不能靠该检查约束新投影**——须**独立受权 Source**，固定**显式列白名单**，并给出脱敏来源分类（`webui`／`mcp`／`system`）以区分 MCP 与 WebUI 写。**披露语义**：`local-admin` 仅表示本机管理入口、不具备多人问责；对 `local-admin` **只按入口汇总，不做个人排序**；K-07 在无个人排序时的答案形态由 REQ-0226 后续 Spec 定义。**不改 REQ-0226 首切片**（A-03 的 D7 仍不投影 actor）。 | 不得用 actor 推断「谁是人」。 |
| **D12 wiki 放开（委托人 2026-12-09 裁定：运维可以看到列表，但不可以看到正文；OQ-11、OQ-15 均已闭合）** | `lucy_ops_wiki_inventory`（`wiki` 域）：对持 `wiki` 域 grant 的身份**列出全部页面清单，含其无权读取的页与冻结页**：每行＝页面键、目录、更新时间、ACL 状态类别（`missing`／`empty`／`all`／`roles`／`corrupt`／`unreadable`，**不返回角色名**）、`sl_refs` 是否缺失、`held`；**绝不返回正文**。页面键与目录可能含业务词，这是委托人已接受的披露范围，**仅随显式 `wiki` 域 grant**。<br>**两个独立的完整度**（Codex J3）：①**枚举完整度** `list_completeness`∈{`complete`,`partial`}，附 `enumerated_count`；②**冻结投影完整度** `hold_projection`∈{`ok`,`unreadable`}。<br>- **枚举完整＋冻结投影不可读**：保留全部行与**精确 `total`**，每行 `held:"unknown"`，`hold_projection:"unreadable"`。<br>- **子目录不可读**：保留已枚举行，`list_completeness:"partial"`，`enumerated_count` 为已枚举数，`total:null`（不声称总数），另给 `unreadable_dirs_count`；**单个子目录失败不得丢掉整次枚举**（现行递归读取须改为逐目录隔离）。<br>- **坏文件**：以一行出现，`acl_state` 取 `corrupt`（ACL／YAML 解析失败，**不得折成 `missing`**）或 `unreadable`（文件读取失败），**计入 `enumerated_count`**。须复用保留结构化错误的读取（现行页面读取助手把异常折成 `undefined`）。<br>**边界不变**：正文读取仍走 `wiki_read`，其可见性与 `wiki_search`／`wiki_read` 对他人的行为**不因此改变**。原「收敛分支 Y」作废，仅在委托人撤回此裁定时恢复。 | 实现：A2.3 按本条直接做。 |
| **D13 探针调用与默认用量（撤回 v0.4 的「改 W0 谓词」）** | 默认用量谓词只排除协议事件与评测探针，**既有 `lucy_ops_*` 控制面调用本就计入默认用量**（已独立复核）；探针沿同一口径。改共享谓词会拆散 W0、W1 与 Q1–Q6 且违反 REQ-0226 v1.0 冻结合同，故**不改谓词**。<br>**两个榜、两个名字**（Codex J5）：①**「业务用量」＝既有默认榜**（术语标准已登记，名称与口径**不变**；含控制面调用）。问法「业务用量／调用量排行」仍答默认榜，**答复须披露「含控制面调用」，并提示可问「不含控制面调用榜」**。②**「不含控制面调用榜」**＝新增、**独立命名**，仅在用户明确要求排除控制面／运维调用时触发；数据源＝`ops_calls` 明细，**排除集＝控制面登记工具名的显式集合（取自 `CONTROL_PLANE_TOOLS`），不使用 `LIKE 'lucy_ops_%'`**（`_` 是通配符）；答复带窗口、分组与事件范围；来源无法分离时披露「不可算」。W1 的 Token／Agent 聚合已丢工具维度，**不得**用于该榜。新名称须先登记术语标准再用于 UI／Skill 文案。<br>「默认用量是否应排除控制面调用」另立议题（OQ-14，归 REQ-0226 线），**不阻塞本条**。 | 风险：轮询抬高运维 Agent 的**默认榜**名次；以披露＋独立榜缓解，不以改谓词缓解。 |

### 2.1 ODC 真值表、响应信封与线级错误映射（Codex F6／G5／H3／J1）

**单一响应信封（七个工具共用）**：`{tool, checked_at, requested:[项ID], returned:[项ID], items:{项ID:Item}, summary:{unready, attention, forbidden, coverage_unknown}, limits?}`。

- **`requested` 由独立的请求项集合构造**：＝该工具登记的项目录∩调用入参选定的项（与项处理结果无关）；**`items` 必须含每个 `requested` 项**。
- **`returned`**＝`read_state=ok` 的项 ID（有数据交付的项）；`unready`／`forbidden` 的项在 `items` 中存在但不在 `returned` 中。
- **`not_returned` 不再是独立状态**：整体截止时间到达或响应上限命中而未处理的项，一律以 `unready`＋`reason:["not_returned"]` 写入 `items`。
- **`summary` 由 `items` 推导**（各计数＝对 `items` 逐项统计），**空 `summary` 不代表健康**，客户端须读每项。
- `diagnose` 为同一信封下的单项 `causal_records`；其 `result`、`entries`、`earliest_at` 等放在 Item 的 `data` 内。

**Item 真值表**

| `read_state` | `finding` | `as_of` | `stale` | `coverage_status` | `reason` | 数据 |
|---|---|---|---|---|---|---|
| `ok`（读到当前值） | 必填 | 数据时点 | `false` | 覆盖敏感项必填 | 选填（`coverage≠observed` 时必填） | 有 |
| `ok`（可交付的旧缓存） | 必填 | **原数据**时点 | `true`＋`cache_age_seconds` | 同上 | **必填**，含 `stale_cache` | 有 |
| `ok`（验证旧于当前摘要，仅 N-06） | 必填 | 当前摘要时点 | `true`＋`verified_at`（无 `cache_age_seconds`） | 同上 | **必填**，含 `stale_verification` | 有 |
| `unready`（无可交付数据） | **禁止** | **`null`**；可选 `last_known_as_of` **仅作提示，不构成数据** | — | 覆盖敏感项为 **`unknown`** | 必填 | **无** |
| `forbidden` | **禁止** | **`null`** | — | **禁止** | 固定 `not_granted` | 无 |

- 所有项带 `source_kind`、`checked_at`。**`partial` 只属覆盖轴**，绝不作为 `read_state`。`reason` 在 `read_state≠ok`、`stale=true` 或 `coverage≠observed` 时必填，可为原因码数组。
- **旧缓存可交付与失败回退互斥，规则唯一**：只有登记为 `cacheDeliverable` 的项（N-02 最近一次已存结果、N-11 已验证缓存）在**缓存存在**时才可 `ok`＋`stale`；**实时来源（peek 当前值）读失败一律 `unready`，不得回退成旧值**。SC-02 与此一致。
- **`diagnose` 成功项也必须带 `stale:false`**；`finding`：`entries` 非空 → `attention`，否则 `normal`。
- 「已观测 0＋`unknown`」是合法组合（REQ-0226 D5），覆盖敏感项必带 `coverage_status`，**即使该项 `unready`**。
- 项级失败：逐项超时 → `unready`（`item_timeout`）；项级 ACL → `forbidden`；其余读失败 → `unready`＋具体原因码。

**线级错误映射（三层，Codex J1）**

| 层 | 稳定码 | 载体 | 客户端呈现 |
|---|---|---|---|
| L1 ACL／分类阶段 | `tool_unclassified`；`ops_not_granted`（工具无授权）；`ops_grant_unmatched`（工具已授权但域不覆盖） | `tools/call` 结果的结构化错误内容。**现状：`ops_not_granted` 为文本 `ops_not_granted:<工具>`；新探针必须结构化（稳定码＋工具名）**，不靠文本匹配 | 未登记→「该能力在此实例不可用」；后两者→`forbidden` |
| L2 工具内校验 | `invalid_arguments` | 同上 | 修正参数重试，不得当无数据 |
| L3 控制面／传输 | 控制面权威不可用（split-WAL 不可用等）：**稳定码由 A1 登记（`control_plane_unavailable`，`retryable:true`）**；身份无法确认（401）；HTTP 503；无响应／断连超时 | 控制面工具结果（IPC 失败可能被包装为 HTTP 200 的工具错误）；或 HTTP 状态；或无响应体 | 「暂不可用，可重试」；401→「身份失效，需重新授权」；**都不得呈现为 `forbidden` 或空数据** |

**载体的真值基准**：A1 须以**真实 MCP 响应抓取**固定每类错误的实际 JSON／状态样本，SC-03 以此为基准断言；本表只固定语义与稳定码，不假设现有载体字段。

---

## 3. 核心流程（伪代码）

```text
ON lucy_ops_<tool>(args):                                    // 七个工具各有 handler（D2 三处接线）
  spec   = registry[tool]
  grants = collectOpsGrants(identity.roles)
  auth   = authorizeOpsTargets(grants, spec, [{id:"probe:"+tool, connectionId:""}])  // 逐工具、域须全覆盖
  IF NOT auth.ok: RETURN L1_error("ops_grant_unmatched" | "ops_not_granted")        // §2.1 L1，结构化
  validate(args) else RETURN L2_error("invalid_arguments")
  requested = spec.items ∩ args.items                        // 独立于处理结果
  items = {}
  PARALLEL FOR id IN requested, each with own timeout, under overall deadline:
    items[id] = buildItem(id)                                // 所有分支经同一构造
  FOR id IN requested WHERE id NOT IN items:                 // 整体截止／响应上限
    items[id] = unready(id, reason:["not_returned"])
  RETURN {tool, checked_at:now, requested, returned: [id | items[id].read_state=="ok"],
          items, summary: tally(items)}                      // 无顶层 ok

FUNCTION buildItem(id):                                      // 唯一的 Item 构造点
  TRY:
    IF itemForbidden(id): RETURN {read_state:"forbidden", reason:["not_granted"], as_of:null, checked_at:now, source_kind}
    raw = readNoSideEffect(id)                               // peek；禁止现算、禁止写诊断文件
    IF raw.liveReadFailed:                                   // 实时来源失败：不回退旧值
      RETURN unready(id, reason: raw.reasons)
    IF raw.cacheDeliverable AND raw.cacheExists:             // 仅 N-02／N-11
      stale = true;  reason += ["stale_cache"];  cache_age_seconds = raw.age
    ELSE IF raw.verificationOlderThanSummary:                // 仅 N-06
      stale = true;  reason += ["stale_verification"];  verified_at = raw.verifiedAt
    RETURN {read_state:"ok", finding: classify(raw), as_of: raw.as_of, stale: stale ?? false,
            cache_age_seconds, verified_at,
            coverage_status: spec.coverageSensitive(id) ? raw.coverage : undefined,
            reason: needsReason(raw, stale) ? reason+reasonsOf(raw) : undefined,
            source_kind: raw.kind, checked_at: now, data: redact(raw)}
  CATCH Timeout:          RETURN unready(id, reason:["item_timeout"])
  CATCH Unreadable(code): RETURN unready(id, reason:[code])

FUNCTION unready(id, reason):                                // 覆盖敏感项恒带 unknown
  RETURN {read_state:"unready", reason, as_of:null, source_kind, checked_at:now,
          coverage_status: spec.coverageSensitive(id) ? "unknown" : undefined}

ON lucy_ops_diagnose(request_id?, time_window?):             // 同一接线、授权与信封；单项 causal_records
  ...前置同上...
  IF request_id AND time_window both absent: RETURN L2_error("invalid_arguments")
  requested = ["causal_records"]
  TRY:
    res = causalReadV2({request_id, since, until, limit})    // B.2 新增只读读口；显式传 request_id
  CATCH ENOENT:  items.causal_records = unready(reason:["store_missing"])
  CATCH Timeout: items.causal_records = unready(reason:["item_timeout"])
  CATCH ReadErr: items.causal_records = unready(reason:["read_failed"])
  ELSE:                                                      // 仅读成功才 ok
    gaps = [res.rowsSkipped>0 ? "rows_skipped",
            res.evictionBoundary present ? "retention_limited"]   // 仅读口可证的缺口
    cov  = gaps nonempty ? "partial" : "unknown"
    reason = gaps + ["no_write_watermark"]
    data = res.entries empty
             ? {result:"no_entries_observed"}
             : {entries: whitelist(res.entries), truncated: res.truncated,
                earliest_at: res.earliest, earliest_scope:"returned_sample"}
    items.causal_records = {read_state:"ok", finding: res.entries empty ? "normal" : "attention",
        as_of, stale:false, coverage_status:cov, reason, data, source_kind:"live", checked_at:now}
  RETURN envelope("lucy_ops_diagnose", requested, items)

// 混合问题（R3）：Skill 层并行发起 lucy_query(ops_*) 与 lucy_ops_status/diagnose，
// 分别附 ODC，禁止合成单一数。
```

---

## 4. 验收标准

| 编号 | 验收条款 | 验证方式 | 切片 |
|---|---|---|---|
| **SC-01** | 七个工具（六探针＋`diagnose`）均返回 §2.1 **同一信封**；组合只落真值表内；无顶层 `ok`、无标量 `worst_state`；**`requested` 独立于处理结果构造，`items` 含每个 `requested` 项；`returned`＝`ok` 项；`summary` 与 `items` 逐项一致**；`unready` 项 `as_of=null` 且覆盖敏感项带 `coverage_status:unknown`；`partial` 不出现在 `read_state`；`diagnose` 成功项带 `stale:false`；逐项超时、项级禁止、整体截止 `not_returned` 各有固定 JSON 正例。 | 纯 MCP；固定 JSON 正负例 | A、B |
| **SC-02** | 诚实性：任一**实时来源**读失败 → 该项 `unready`＋原因码，**不得**回退旧值，也不得返回 `ok`／0／`ready:true`／「无待同步」；其余项照常；`coverage_status=unknown` 不得呈现为「没有」；**只有 `cacheDeliverable` 项（N-02／N-11）在缓存存在时**可 `ok`＋`stale:true`＋`cache_age_seconds`＋`stale_cache`；**pending 三类固定夹具**：`scan_truncated`→`ok`＋`attention`＋`coverage partial`、`baseline_unverified`→同、`scan_error`→`unready`；三类均 `pending_total:null`（或带明示的 `lower_bound`），**不得为 0**；N-05 catalog 文件结构损坏 → `unready:corrupt_history`，不得为空历史；N-06 当前摘要不可读 → `unready:summary_unreadable`，旧验证 → `ok`＋`stale:true`＋`stale_verification`＋`verified_at`。 | 故障注入＋固定 JSON | A、B |
| **SC-03** | 授权与交付：未绑探针角色的身份 → 工具不在 `tools/list` 且直调被拒；**仅有模板未创建正式角色时绑定失败**；Owner 经 Role API 创建正式角色并绑定后，**同一真实 Token** 能发现、直调、合法成交；统计连接故障时探针仍可配置；**错域 grant 不列出且直调拒绝**；`kind_not_covered` 负控；空 `asset_kinds` 保存被拒；只授 `wiki` 域不得读到其他域工具；站点 Ops 自授被拒；只读探针授予**不**触发首次写权转换；**§2.1 三层线级错误**（L1 未登记／无工具授权／错域；L2 无效参数；L3 控制面不可用、401、503、无响应超时）**逐类以真实 MCP 响应抓取的固定 JSON／状态样本为基准**断言稳定码与客户端呈现，**不靠错误文本匹配**。 | MCP＋授权写路径＋固定 JSON | A、B |
| **SC-04** | 只读且无副作用：调用前后 `config_change_log` 无新行、`ktx.yaml` 摘要不变、无 reindex／reload；**冷缓存下**对 KTX 零 `initialize`／`tools/list`、零客户库调用、零诊断文件写入；**冷审计库**：**探针读路径自身**不创建目录／不执行 DDL、无后台探测；**标准访问审计写入单独归因并允许**（不得与读路径混算）。 | 前后快照＋源调用观测＋分别归因 | A、B |
| **SC-05** | 脱敏：响应不含文件系统路径、`ktx.yaml` 摘要、Token／密钥、堆栈、SQL 明文；**wiki 页面键／目录仅出现在 `wiki_inventory`（D12 授权字段）**；skill 仅计数。 | 响应扫描＋负控 | A、B |
| **SC-06** | 正确性：探针读数与**独立夹具清单**逐项核对（字段、时点、计数）；Admin API 对照仅作**兼容性**检查。 | 夹具对照＋兼容检查 | A |
| **SC-07** | 归属不漂移：`ops_*` 无新增活态表；既有 Q1–Q6／W0／W1／REQ-0226 回归不退化；同步待办总量只有探针一处权威；**响应与实际权威调用链逐项对照**（不止 schema 检查）；**负控**：发布记录已确认但基线证明失败 → `unready`／`attention`，不得 `normal`。 | 回归＋调用链对照＋负控 | A |
| **SC-08** | `diagnose`：**仅给 `request_id` 不得返回其他请求**（含另一请求在窗内的负控）；都不给 → `invalid_arguments`；已知 `request_id` → 因果记录；**ENOENT → `unready:store_missing`；其他读失败 → `unready:read_failed`；超时 → `unready:item_timeout`**；窗内无记录 → `ok`＋`no_entries_observed`＋`unknown`（**不产出 `not_found`**）；**全坏行、超留存且空、最早匹配被截断（`truncated`，不得声称起点）、`no_entries_observed` 与已知缺口并存（原因数组按优先级）**各一例；**读口无淘汰边界时「容量淘汰」与「从未写入」同样输出 `unknown`**（此为保守输出的断言，不要求区分）；读口提供淘汰边界字段时才出 `retention_limited`；越界 → `invalid_arguments`；另一仅持 `governance` 其他工具、无诊断授权的身份被拒；不含 PII／堆栈；不引入新分类。 | MCP＋单测＋负控 | B |
| **SC-09** | 主路径：（a）持既有 `lucy_ops_reader` 的身份查 `ops_*` 行为不变，探针故障不影响 `lucy_query`；**（b1）未绑探针角色的 Agent 及 `lucy_ops_reader` 的管理路径不变**；**（b2）已绑探针角色的 Agent：Operator 的普通改绑**与**不改角色集的提交式变更**均被拒并指引 Owner 代办，Owner 代办成交，前后原 Token 查数与探针仍成交；**（b3）专用形态迁移**：Owner 建 Agent→绑 Role→签发→宿主配置→验两臂→从旧 Agent 解绑探针角色；**迁移后凭据边界**（同一宿主）：旧 Token 查数成功、探针**被拒（撤权负控）**；新 Token 探针成功、**未授予的统计被拒**；**Operator 对旧 Agent 的管理恢复仅在旧 Agent 无其它 `allow.ops`、无有效委托时断言**；否则断言仍须 Owner（既有基线）。 | 回归＋前后对照＋基线对照 | A、B |
| **SC-10** | 混合问题：切片 A 只验**路由组件与已交付活态子题**（统计子答案＋`runtime_status` 等已交付探针），各带 `as_of`；不合成单一数；缺一半时披露「另一半未取」；**含 `diagnose` 的真实诊断混合题（「最近异常从何时开始？」）留切片 B**；**叠加形态与专用形态都在同一真实纯 MCP 宿主验证**（专用形态：两套凭据各自成交；缺一枚凭据时披露「另一半未取」）。 | 真实纯 MCP 宿主 | A、B |
| **SC-11** | 重探针：N-02 返回最近已存结果＋时效；N-11 无已验证缓存 → `unready`；**无 `on_demand` 参数**，传入被 `invalid_arguments` 拒绝；缓存读口跨进程不可达 → `unready:cache_not_reachable`（OQ-17）。 | 单测＋MCP | A |
| **SC-12** | 文档同步：Skill／Wiki／Manifest 路由、`CLAUDE.md` 无运维规则正文；§1.2 分配表为 43 问归属唯一来源，题库／REQ-0226 正文与之无矛盾。 | 文档＋digest | A、B |
| **SC-13a**（原分支 Y） | **已作废**（委托人 2026-12-09 裁定列表跨 ACL 可见）；仅在裁定被撤回时恢复。 | — | — |
| **SC-13**（现行；原 SC-13b） | 库存含无权页与冻结页，**响应任何字段均不含正文，也不含角色名**。**分项断言**：①冻结投影不可读（枚举完整）→ 全部行保留、`total` 精确、每行 `held:"unknown"`、`hold_projection:"unreadable"`；②单个子目录不可读 → 已枚举行保留、`list_completeness:"partial"`、`enumerated_count` 为已枚举数、`total:null`、`unreadable_dirs_count`，**其余子树仍返回**；③坏 ACL／坏 YAML → 该行 `corrupt`（非 `missing`）并计入 `enumerated_count`；④文件读取失败 → 该行 `unreadable` 并计入；⑤带敏感名称的无权页与冻结页各一例。**正文门禁**：同一页面对无 `wiki` 域身份的 `wiki_search`／`wiki_read` 行为不变；持 `wiki` 域 grant 但无该页读权限的身份调 `wiki_read` 仍被拒；无 `wiki` 域 grant 的身份调用本工具被拒。 | MCP＋负控 | A |
| **SC-14** | 默认用量不回归与榜名分离：本条**不改**默认用量谓词与既有「业务用量」名称。**四项断言**：①**相同历史输入**下 W0／W1／Q1–Q6 输出与基线逐项一致（兼容性）；②**加入探针流水后**默认榜的计数按预期增加（预期增量由固定流水给出），答复披露「含控制面调用」并提示「不含控制面调用榜」；③**「不含控制面调用榜」**对三条固定流水（仅轮询 Agent、业务与轮询混跑 Agent、既有控制面调用）给出精确结果，排除集为 `CONTROL_PLANE_TOOLS` 登记名的显式集合（含对 `_` 通配符的负控：名称相近但非控制面的工具不被误排除）；④来源无法分离时披露「不可算」；W1 聚合不得用于该榜。 | 固定流水＋Skill 路由 | A |

### 4.1 切片 × 必过 SC（独立退出；Codex G9／H8／J7）

**退出规则（唯一一份）**：①**每个新增工具至少一个实际可读的正向夹具**（只验证「正确报 `unready`」不构成退出）；②**A3 每个承诺新增的水位字段有独立夹具**，条件字段按夹具所在条件验；③**每切片共享回归**＝SC-07 的回归部分＋SC-09（a）（b1）；④缺源夹具不得自证。

| 切片 | 工具与字段范围 | 必过 SC |
|---|---|---|
| A1 | `runtime_status`（instance，audit_coverage 的**可得部分**）＋`publish_status` | SC-01（两工具）、02、03、04、05、06、07、09、10（**仅路由组件与已交付活态子题**）、12、14 |
| A2 | `connection_status`、`semantic_inventory`、`skill_inventory`、`wiki_inventory`（D12：列表跨 ACL、无正文） | SC-01（四工具）、**02、04**、03（域粒度）、05、06、11、13 ＋共享回归 |
| A3（**后续切片**；不计入本次 S5） | `runtime_status.audit_coverage` 的**新增字段**（依赖 REQ-0220） | **SC-01（新增字段结构）**、02、**04（只读开库）**、06（**每字段**独立水位夹具）、07 ＋共享回归；解锁条件见 OQ-10 |
| B | `diagnose` | SC-01（diagnose）、02、03、04、05、08、**09、12、14（回归）**、10（含 `diagnose` 的真实诊断混合题） |
| C | 三个活动动作（canary、catalog／skill reload） | SC-C1–SC-C3；SC-C4 随 C3 解锁 |

**首批整体出口** ≠ 各切片退出：整体出口＝**A1／A2／B** 全部独立退出且测试台为 PASS（SC-13 计入）。**A3 已拆为后续切片**（委托人 2026-12-09 明示），不计入本次 S5；首批期间 `audit_coverage` 保持诚实 `unready`，不得写成已覆盖。

**切片 C 验收（单列；须另行开发授权后才计入出口）**

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-C1** | 动作类默认不授权；动作角色只在**专用动作 Agent** 下可见；**三个活动动作（canary、catalog reload、skill reload）在授权身份下均可合法成交**；读 Token 与探针角色持有时不可见、直调被拒；旧读 Token 继续成交。 | MCP |
| **SC-C2** | **对每个活动动作（canary、catalog reload、skill reload）分别断言**：**preview**：不要求 `confirm_digest`／`idempotency_key`，只出预览；**commit**：缺 `plan_id`／`confirm_digest`／`idempotency_key` 拒绝；**并发重放**只执行一次；**同键异参**拒绝；**撤权后提交**拒绝；**效果后进程重启、回执丢失**时按定义认定并可安全重放；审计可区分 MCP 来源；split-WAL 控制通道放行新动作。canary 的上述项以其「只读检查＋速率上限」语义裁剪并**逐项写明裁剪理由**，不得整体免验。 | MCP＋审计＋故障注入 |
| **SC-C3** | canary：返回分项结果；证据不足态为 **`blocked`**（现行语义）并显式披露，**不得**呈现为通过；`query` 项复用旧成功证据时披露证据时效；目标隔离（只可检授权范围内的 Agent 与连接）；受速率上限；不改配置。 | MCP |
| **SC-C4** | （**C3 暂缓，不在活动出口；解锁条件＝跨进程排空、提交请求自身排除、终态可查询、排空失败不停执行层**）运行时 reload：非 owner／无有效委托拒绝；预览显示影响；无并发时成功；有在途时成功排空；**提交后撤委托**拒绝；超时但动作状态仍可查询；纯 MCP 重试有证据；窗口外主路径可用。 | MCP＋故障注入 |

---

## 5. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:（须在实施前补入术语标准或在此登记）
- **活态探针**：返回此刻状态的只读运维工具（区别于 `lucy-ops` 的历史统计）。
- **探针角色**：只读、仅持 `allow.ops` 探针 grant 的独立角色模板，不并入 `lucy_ops_reader`。
- **披露合同（ODC）**：运维答案按 `read_state`／`finding`／`coverage_status` 三轴加 `source_kind`／`as_of`／`reason` 披露的统一规则。
- 工具名（`lucy_ops_runtime_status` 等六个探针、`lucy_ops_diagnose`、`lucy_ops_probe_reader` 角色）为提案名，实施前须经术语核对；工具 ID、表名、路径做翻译防御。

## 6. Design System Compliance

### Referenced Specs
- 无（本条不改 WebUI 用户可见面）

### What This Change Follows
- 不适用：纯 MCP／语义，无前台组件

### Exceptions (If Any)
- 本条无 WebUI 变更，不勾选前台合规清单

### Follow-up Needed
- None

## 7. 交互合同

- 触发：否（无 WebUI 路由／控件变更）。
- 豁免：非 WebUI；浏览器验证不适用。

## 8. 开放问题（供委托人／评审；**状态、责任与唯一阻塞对象的单一事实源——Plan 只引用，不另列**）

| ID | 问题 | 默认（本 draft） |
|---|---|---|
| OQ-1 | ~~空域登记~~ **已弃用空域**：Admin 保存拒绝空 `asset_kinds`。`runtime_status`／`diagnose` 归 `governance`。是否新增 `runtime` 域（改 `OpsAssetKind` 枚举）需裁定 | 默认 `governance`，不增域 |
| OQ-2 | Admin 各路由对「运维」与「所有者」账号的放行范围逐条核对（首批不含 `on_demand`） | 未核 |
| OQ-3 | ~~N-10／N-11 归属~~ 已按委托人整体分工授权调整（2026-12-09）：移交 G2 探针 | 已调整 |
| OQ-4 | ~~聚合还是拆分~~ 已裁定按授权域拆分（D4） | 已定 |
| OQ-5 | ~~手动 reindex 触发归属~~ **作废**（原「已安排归 REQ-0176」有误），见 OQ-16 | 作废 |
| OQ-6 | H-09 需真实执行一次查询，属 canary 或 REQ-0209 的授权探测 | 首批不含，标「未实测」 |
| OQ-7 | ~~wiki／skill 计数泄露~~ 由 D12 取代 | 已取代 |
| OQ-8 | E-07／E-08 拆事实后各自的分母、允许入账事件与丢失判定 | **统计线**核实；**不阻塞 A**；核实前均 `unproven` |
| OQ-9 | 统计生命周期（A-03 起）完整性依赖各写路径都落 `config_change_log` 且来源可区分；须各写路径 Spec 声明；未证明前覆盖保持 `unknown` | 见 §9.3 |
| OQ-10 | `audit_coverage` 是否复用 REQ-0220 的写入健康来源（其「已授权开发」指 REQ-0220，非本条） | 默认复用；**运行时**：缺字段时工具返回 `unready`（可降级）；**A3 退出**：须 REQ-0220 字段稳定且每字段有独立夹具。委托人 2026-12-09 明示 A3 拆为后续切片后，OQ-10 **只阻塞后续 A3 切片**，**不阻塞**本次 S5（A1／A2／B＋UAT） |
| OQ-11 | 「放开 wiki」＝库存元数据（不含正文） | **已确认** |
| OQ-12 | actor 列是否随独立 Source／独立列授权 | 已由 D11 定为独立 Source＋白名单 |
| OQ-13 | Owner 发权入口＝既有 Role API；角色页 UI 对 `allow.ops` 只给摘要（已知缺口） | 开工前**仅核实**既有等价 Role API 与权限路径；新工具成交归 **A1 的 SC-03** |
| OQ-14 | 「默认用量是否应排除控制面调用」：上位合同议题，改谓词会拆散 W0／W1／Q1–Q6 | 归 REQ-0226 线；**不阻塞本条**；本条按 D13 榜名分离处理（保留「业务用量」＝默认榜，另设独立命名的「不含控制面调用榜」） |
| OQ-15 | ~~wiki 库存是否跨对象 ACL 披露无权页与冻结页~~ | **已闭合**（委托人 2026-12-09：运维可看列表、不可看正文；采分支 X，D12） |
| OQ-16 | 独立手动 reindex 触发尚无 owner：REQ-0176 认领，或本条列候选 C4 | **只阻塞**该候选动作 |
| OQ-17 | N-02／N-11 缓存读口与跨进程归属 | **只阻塞** A2 中依赖缓存的字段（N-02／N-11）；首批无可读缓存 → `unready` |

## 9. 套件分工（整体 review 结论）

> 评审过程与逐条处置见 [评审记录](../reviews/2026-12-09-ops-spec-suite-holistic-review.md)。本节是**分工 SOT**；各条目正文只引用，不另写第二套。

### 9.1 角色定义

| 角色 | 含义 |
|---|---|
| **信号生产方** | 产生状态／指标／判定口径的条目；口径变更只在这里改 |
| **MCP 读面** | 把已有信号以只读方式暴露给 ops 角色，不重算、不另造口径 |
| **统计投影** | 把已提交历史事件物化进 `lucy-ops` SQLite，经 `lucy_query` 回答 |

### 9.2 分工矩阵

| 能力域 | 信号生产方 | MCP 读面 | 统计投影 | 备注 |
|---|---|---|---|---|
| 统一披露合同、归属裁决、探针授权形态 | **REQ-0228（本条）** | REQ-0228 | — | 其余条目引用，不重写 |
| Agent／Token 生命周期、配置变更、用量（含 D11 后的 actor 切片） | `config_change_log`／`access_log`（既有） | — | **REQ-0226**（A-03 起各切片） | G5 |
| 发布权威判定、基线保护、手动重建索引状态显示（管理侧） | **REQ-0225** | REQ-0228 `status.publish` | — | 判定口径只在 0225 |
| 服务级可用性指标、授权探测、故障归因分类 | **REQ-0209**（概念，S0） | REQ-0228 `diagnose`／`status.instance` | — | 0209 立项前，读面只读既有 `diagnostics/causal` 与 health，不造分类 |
| Schema 漂移影响映射（N-11） | **REQ-0128**（S1，`driftImpact`） | REQ-0228 `status.connections`（读缓存） | — | 读面不触发现算（D6） |
| 审计写入健康、历史缺口、丢审计指标 | **REQ-0220**（写入健康／缺口展示，S3）／**REQ-0136**（异步写，S0） | REQ-0228 `status.audit_coverage` | — | OQ-10 |
| 问询追踪时间线（WebUI） | **REQ-0218／0219／0220** | REQ-0228 `diagnose`（只读同一数据，不做 UI） | — | 不重复实现 UI |
| 运维动作（canary、catalog／skill／运行时 reload；切片 C） | **REQ-0228** | — | — | 独立动作角色包与独立身份；须先补逐动作合同表；须另行开发授权 |
| 独立手动 reindex 触发 | **未归属**（OQ-16） | — | — | REQ-0176 只承诺整批发布与索引 |
| 配置助手写面（整批发布与索引、Agent／Token 写、授权写） | **REQ-0176／0177／0178／0182** | — | — | 本条不做任何写 |
| 角色、授权规则、高危发权 | **REQ-0170**／上位 D22 | — | — | 本条遵守，不改 |
| 误拒与问数侧拒绝文案诚实性 | **REQ-0212** | — | — | 面向 Agent，不含探针 |
| runbook 类（升级、备份、回滚、镜像） | 交付 runbook | — | — | R5，不进 MCP |

### 9.3 对外依赖与接口要求（本条不改对方正文，登记待其 Spec 认领）

| 依赖方 | 本套的要求 | 若不满足 |
|---|---|---|
| REQ-0176／0177／0178／0171 split-WAL | 其 MCP／WAL 写入必须落 `config_change_log` 且来源可与 WebUI 区分 | REQ-0226 生命周期统计 `coverage_status` 保持 `unknown`（OQ-9） |
| REQ-0225 | 暴露「基线所指发布是否已证明」的稳定读接口：现为 **`readPublishAuthority`**（发布记录状态接口只返回指定记录，不能证明基线权威） | `status.publish` 该项 `unready` |
| REQ-0176 | 认领「独立手动 reindex」或明示不做；整批发布与索引的 D8 交接 | 本条候选 C4，未排期（OQ-16）；**只阻塞该候选动作** |
| REQ-0209 | 立项后给出故障分类与探测结果载体 | `diagnose` 仅限既有因果记录 |
| REQ-0220 | 写入健康与历史缺口的来源字段稳定 | `audit_coverage` 该项 `unready`（OQ-10） |
| REQ-0128 | `driftImpact`／`table-structure-diff` 结果可缓存读取 | `connections` 漂移项 `unready` |

### 9.4 推进顺序（提案；均≠开发授权；任务分解见 [Plan](../plans/lucy-20261209-ops-observability-control-surface-plan.md)）

1. 先把本分工与披露合同定稿（文档）；Codex 对抗评审原定至多三轮，委托人 2026-12-09 特批第 4 轮，**四轮已用尽**；终稿确权已由委托人 2026-12-09 明示（见 §10）。
2. 实现前核实：OQ-2、OQ-13（仅核实既有 Role API 与权限路径）；OQ-17 只影响 A2 缓存字段；OQ-8 留统计线；OQ-14 不阻塞。
3. 切片 A1：`runtime_status`＋`publish_status`（P0 题 H-01～03、N-05／06 最先；**A1 不依赖 REQ-0220**）。
4. 切片 A2：`connection_status`、三个 `*_inventory`。
5. 切片 B：`diagnose`（与 A1／A2 同属本次 S5 首批出口）。
6. **后续切片 A3**：`runtime_status.audit_coverage` 的覆盖水位与缺口（依赖 REQ-0220 字段稳定；**不计入本次 S5**，委托人 2026-12-09 明示拆出）。
7. 切片 C：C1／C2 **不依赖 REQ-0176**，补齐逐动作合同表并另行授权后进行；**C3 运行时 reload 暂缓**（待跨进程屏障设计）；独立手动 reindex 待认领（OQ-16）。
8. REQ-0226 后续统计切片按其自有节奏，不被本条阻塞，也不阻塞本条。

## 10. 委托人裁定记录（2026-12-09）

| 议题 | 裁定 | 落地 |
|---|---|---|
| actor 是否暴露 | 暴露 | D11；仅 `actor_id`，禁 IP／UA／会话／diff／凭证；须披露 `local-admin` 语义；不改 REQ-0226 首切片 |
| wiki 是否放开 | 放开 | D12；**已确认**：库存元数据，非正文（OQ-11） |
| `status` 聚合还是拆分 | 「你建议」 | 建议并采纳：**按授权域拆分**（D4），依据授权模型的全覆盖规则 |
| （修正）W0 | — | v0.4「排除探针」已撤回：既有 `lucy_ops_*` 调用本就计入默认用量，改谓词会拆散既有合同；改为披露＋独立议题（D13／OQ-14） |
| （修正）reindex 归属 | — | 2026-12-09 此前写「归 REQ-0176」有误：其 Spec 只承诺整批发布与索引。现为**未归属**（OQ-16） |
| 动作类做不做 | 做，由本条安排 | D8 切片 C；独立手动 reindex 未归属（OQ-16）；默认不授权、独立动作角色包与身份 |
| wiki 列表可见范围 | 运维可看列表（含无权页与冻结页），不可看正文 | D12；OQ-15 闭合；SC-13 现行，SC-13a 作废 |
| 首批出口是否含 A3 | **不含**；A3 拆到后续切片 | §4.1／§9.4；本次 S5＝A1／A2／B＋UAT；`audit_coverage` 首批保持诚实 `unready` |
| 探针角色怎么给 | Owner 手工创建（采纳推荐） | D7③；不自动 ensure |
| 探针角色默认形态 | 叠加到现有运维 Agent，专用探针 Agent 可选（采纳推荐） | D7⑤；P2 对已绑 Agent 的 ↓ 与补偿路径不变 |
| 探针调用是否改默认用量谓词 | 不改（采纳推荐） | D13；OQ-14 保持归 REQ-0226 线、不阻塞本条 |
| 首批是否含 `on_demand` | 否，只读缓存（采纳推荐） | D6 |
| 独立 reindex 归属与 C3 | 维持现状：reindex 未归属、C3 暂缓（采纳推荐） | D8；OQ-16 仍只阻塞该候选动作 |
| 评审与终稿确权（已完成） | **授权再跑一轮 Codex 复核 v0.7**（突破原三轮上限，仅此一轮） | 第 4 轮已跑：**BLOCK**，结果记入评审记录；终稿确权仍待委托人明示 |
| 委托人知悉的代价（2026-12-09 认同 Codex 第 4 轮结论） | 知悉并接受三项已裁定方案的可见代价：①跨 ACL 的 wiki 列表会暴露页面存在性与键／目录中的业务词；②叠加形态使已绑探针角色的 Agent 的提交式变更须 Owner 代办；③探针轮询进入默认用量，可能改变默认榜名次（以披露与独立榜缓解，D13） | D12／D7／D13；**不撤回已裁定方案**。同时认同 Codex 结论：第 4 轮 **BLOCK、不予终稿确权**；确权须在修订后另行明示 |
| 开发授权（切片 A1） | **2026-12-09 委托人明示「先启动 A1」** | 阶段码 S2→S3；**授权范围仅 Plan A1.0–A1.7**（`runtime_status`＋`publish_status`＋探针角色模板＋三处接线＋披露合同＋榜名分离文案＋Skill／Wiki 路由）；A2／A3／B／C 另行授权；UAT 套件注册另行授权；记录 [终稿确权记录](../reviews/2026-12-09-req0228-final-confirmation.md) |
| 终稿确权 | **2026-12-09 委托人明示终稿确权**（对话原话：「终稿确权，将 spec 套件提升到对应漏斗级别，并检查前后一致性」） | 阶段码 S1→S2；Spec v1.0；确权为委托人明示（Codex 第 4 轮 BLOCK 的 J1–J9 修订未复核，如实记录）；**不是开发授权**；记录 [终稿确权记录](../reviews/2026-12-09-req0228-final-confirmation.md) |

## v0.45.0 / P1-C：四类核心用户设计增量（仅文档）

> 设计事实源：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5／§3；职责后继 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)。四类是核心读者，不新增站点角色或用户画像。

**增量边界：** 仅优化未实施的 A3 与切片 C。首批 A1／A2／B 的 S5、历史 PASS WITH FINDINGS 和工具合同保持；本次不重开首批、不执行动作、不解除运行时 reload 的暂缓条件。

### Before / After 与四类用户故事

| Before：当前不足 | After：后续可观察行为 |
|---|---|
| 只读探针已能提供部分活态信号，但 audit_coverage 仍有未就绪项；敏感库存、技术诊断与动作不能按 Ops 名称一并授予。 | A3 按生产方可证信号披露审计缺口；C 的 canary、catalog reload、skill reload 逐动作授权并给出效果、失败与回执恢复。健康可读不隐含原文、Wiki 库存或主动动作权限。 |

| 核心用户 | 本条承接的故事 | 后续应取得的证据 |
|---|---|---|
| CIO | 确认李四只获技术范围，张三的授予资格不自动变成全量审计读取 | 敏感视图负控及合法健康对照 |
| 系统运维 | 凭版本、执行层、连接及审计写入健康定位技术环节 | 未就绪原因、时点及可执行下一步 |
| 数据部门 Ops | 将口径问题与运行问题分开，复用获授治理能力 | 技术故障与口径异常各自移交 |
| Explorer | 健康探针或某项动作失败时，未受影响问数继续成交 | 同窗合法问数与恢复后重试 |

### 本次增量的规范顺序

1. A3 只消费已定义范围、时点和覆盖的审计生产信号；缺源为 unready／unknown，不把无记录当零缺口。其字段冻结仍依赖 REQ-0219／0220，不伪称首批已覆盖。
2. 敏感库存与原问询读取单独匹配工具／动作、域、对象范围；同一条 grant 完整覆盖目标，不跨 grant 拼接，不由整个 Observe 域推导默认授权。
3. C 保留专用动作 Agent、默认不授权、既有 preview→commit 与幂等恢复合同。同一读 Agent 多签 Token 不提供动作隔离；运行时 reload 继续暂缓，独立 reindex 不在本次活动出口。

这些要求是待定稿的后继设计；与本条已有确权／已实施范围不同的行为，须先冻结增量合同及迁移，再取得独立运行开发授权。本次不通过包名、模型指引或重启改变现有权限。

### SC 增量（尚未实施／尚未执行）

| 编号 | 可打假的正向与负向判据 | 设计验证面 |
|---|---|---|
| SC-15 | 仅健康 grant 可读授权状态；请求原文、跨 ACL Wiki 库存及未授动作不可见或直调拒绝；拒绝不影响该身份已授状态读取。 | 双身份／逐视图正反对照 |
| SC-16 | A3 以独立生产夹具构造已知缺口、无源、旧缓存和恢复；时间、覆盖与未知分别披露，不把 unknown 写成 0。 | 生产信号真值＋读面核对 |
| SC-17 | 每个活动动作在专用授权身份中完成预演、提交及效果核对；重复提交复用回执，回包丢失可查；旧读 Token 与未受影响问数仍可用。 | 动作局部故障与纯 MCP |
| SC-18 | 运行时 reload／未认领 reindex 保持不开放；无动作授权的拒绝给可达下一步，不建议扩大为全库或重启绕过。 | 暂缓负控＋合法读对照 |

新增编号不倒灌为旧 S4／S5 出口或历史跑次结果；后续新增／收窄行为由其增量授权与测试台实际跑次判定。仅方法、兼容或证据要求不重开已收口业务合同。

### 最低充分夹具与验证边界

本增量局部正反语义设计默认 **lean**，小批量专属身份／状态样本，优先复用已有 named volume；需要冷启动或恢复时用独立副本，不清共享卷。原合同的规模、资源、性能和故障注入硬门槛保持，不能用 lean 代替；需要规模时按 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) 先 check、复用最低充分档，资源不足只调限额不重灌。

纯 MCP 验约束与同入口合法恢复；涉及既有 WebUI 可见面时另做真实前台浏览器＋即时计时，并与 API 耗时分列，不新增导航或移动端范围。本轮只修文档，不启动 Compose、不造数、不执行测试台用例；未来执行会话按治理 down 保卷。
