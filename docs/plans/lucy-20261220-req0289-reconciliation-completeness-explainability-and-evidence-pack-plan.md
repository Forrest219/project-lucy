# REQ-0289 正式对账完整性可解释与关单证据包 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.2 终稿，附 v0.4 修复草案 |
| 日期 | 2026-12-20 起草，2026-12-24 定稿 |
| 稳定 ID | REQ-0289（现场 P0–01 / LUCY-021） |
| 目标版本 | —（原排期，实际发布见下） |
| 本次优化计划版本 | 待排期 |
| 优先级 | P1（现场 P0–01 关闭证据按 P0 执行；不入既有核心分母） |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-10 |
| 状态 | S4.2｜v0.2 终稿已确权，合同内补缺与复验已获授权。0.44.2 r3 源码与本地候选均未通过。[v0.4 大窗口修复草案与复审](../reviews/2026-12-24-req0289-v04-review.md)，独立复审要求修订，本轮仅文档 |
| 授权边界 | 2026-12-24 原授权限 v0.2 合同内补缺与复验。此次仅批准沿用 REQ-0289 构建套件，新增方案待评审及单独确认，未授权调整执行架构 |
| 验收 | Spec SC-01–SC-05（完整性可解释、关单证据包、fail-closed 与权限不退化、P0–01 关单覆盖、既有回归与可观测）。复用历史证据，按授权补齐缺口 |
| 2026-12-24 复核 | [终稿确权与授权记录](../reviews/2026-12-24-req0289-contract-review.md) · [历史时间线](../reviews/2026-12-24-req0289-authorization-history.md) · [验收用例](../qa/uat/suites/reconciliation-closure-pack/cases.md) |
| 主 Spec | [lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md) |
| 关联 Plan | [Wave 2 P0 收口计划](lucy-20261220-wave2-p0-closure-plan.md) · [Wave 3 P0 取证核对](../reviews/2026-12-20-wave3-p0-triage.md)；复用 [v0.25 对账展示 Spec](../specs/lucy-20261024-v0p25-audit-reconciliation-view-spec.md)／[v2p5 审计增量 Spec](../specs/lucy-20261020-v2p5-audit-increment-spec.md) |

## 目标

在保持 as-of S 证明与 fail-closed 语义不变的前提下，以最小增量补齐管理端只读对账的可解释性与关单证据能力：统一 `completenessExplanation` 说明 `complete=false`／409 的覆盖范围、缺失原因与下一步（明确区分分页未翻完与证明失败），并在冻结上下文下按业务方／助手／表／资产输出可复核的汇总与明细证据包，供现场 P0–01 关闭核对使用。

## 开工前置

1. **S2 终稿确权**。委托人确认 v0.2 §2.1–2.2，保留三类 409 并统一解释，冻结跨页时间与 S，按当页计算未覆盖数。
2. **S3 开发授权**。同日另行授权合同内的后续补缺与复验。以实际候选 SHA 核对变更，先保留首败与对照。
3. **边界核对**：复核 `webui/server/admin/audit-reconciliation-routes.ts`、`reconciliation*.ts`、`reconciliation-csv.ts` 现有合同与测试，确认不新增第二套事实源／查询口径，不改变既有三项端点字段语义。
4. **现场证据对齐**：只读引用 12-16 V1.2 与 12-18 QA–043–B6EE54B1 证据；确认 P0–01 现场逐项对账由 QA 执行，所需四维口径与现场数据字段可对账；不在仓库保存凭据。

## 实施任务（原计划与复核范围）

#174 已交付主要实现。先对照[现有证据](../qa/uat/suites/reconciliation-closure-pack/evidence.md)定位未覆盖项，下列清单不要求重复开发。限已授权范围处理。先复现整列缺失时三处解释丢失，分开验证单行缺值。逐键比对 D1 字段，含 `covers.course` 的声明和实际输出。对跨页上下文恢复、并发写入和游标错配分别取证，避免把静态风险写成实测失败。

1. **Task 1 — 完整性解释**：实现 `completenessExplanation` 构造器与固定原因码枚举；接入 `usage`／`inquiries/:turnId`／`export` 成功响应与正式 409 `error.detail`；区分 `partial_page` 与 `diagnostic_incomplete`／`fail_closed`；保留既有字段兼容；补单测与真实 HTTP 集成测试（SC-01、SC-03）。
2. **Task 2 — 关单证据包**：复用现有 CSV/Manifest 生成器与冻结上下文，增加业务方／助手／表／资产四维汇总与明细、unknown 桶、空值原因、完整性 manifest 与游标分页；正式/诊断严格分列，沿用权限＋meta-audit 与脱敏/防注入（SC-02、SC-03）。
3. **Task 3 — 回归与可观测**：跑既有五类 CSV、三端点与 v0.25 回归测试；将 `status`/原因码脱敏接入既有审计/可观测面（不新建采集口径）；验证无第二套事实源、无页面/导航改动（SC-05）。
4. **Task 4 — 隔离 Docker 验证与收口**：按 Spec SC-04 在隔离 lean Docker 用现场同构夹具（含 168h 分页 `returned=50/totalMatched=104978/complete=false` 语义）验证解释与证据包闭合；生成脱敏证据报告并同步三台账。

## 验收

- Spec SC-01–SC-05 全部满足：`pagination_more` 与证明失败明确分列；正式 409 仍 fail-closed；诊断模式显式不完整；四维证据包计数闭合、完整表身份保留、unknown 不补造；权限与 meta-audit 不退化；既有回归测试全绿。
- UAT 只认测试台 INDEX＋runs 落盘证据；现场不可达部分记 BLOCKED，不以单测或隔离夹具冒充现场 PASS。

## 完成定义

- 按 v0.2 和 Task 1–4 对照各项交付，仅补实际缺口并复验。
- 新增/更新测试文件、隔离 Docker 跑次报告与脱敏证据落 `docs/qa/uat/` 对应套件/runs；更新 Spec／Plan／backlog／e2e-ledger 状态。
- 既有 `usage`／`inquiries/:turnId`／`export` 旧字段与五类 CSV 无回归，V01–V12 历史边界不被改写。

## 风险

- **状态语义混淆**：`calls.complete=false` 是分页字段，不得写成证明失败；新解释必须把 page 与 proof 状态分列。
- **口径漂移**：证据包若另起查询可能与 `/usage`／`/export` 的 S、规则版本或过滤不一致；必须复用同一冻结上下文与派生函数。
- **隐私越权**：四维分组与 CSV 可能放大敏感身份；沿用既有审计权限、meta-audit、脱敏、null 保留与公式注入防护，缺身份入 `unknown`。
- **权限/性能**：大窗口证据包可能超时或超内存；设计有界分页并沿用现有预算，不以放宽 as-of S 或截断冒充完整。

## 浏览器验证

不适用：本条仅管理端只读对账 API 与 CSV／Manifest 证据包合同，不改变用户可见 WebUI 表面；无新增页面、按钮或导航 IA。若后续在页面展示完整性解释或证据包下载入口，另立 UI 增量并补齐真实前台浏览器验证与计时。

## 2026-12-24 第三批实施记录

三类 409、跨页冻结及停用账号后的拒绝复验通过，SC-04 大集双入口第 23 组导出 503。[跑次与首败](../qa/uat/suites/reconciliation-closure-pack/runs/2026-12-24-codex-lean/report.md)记录了 `a3c25537` 的复验范围。全量对账未完成，现场 P0–01 保持开放。

### 调用与复验要点

- 用 `usage` 首次响应的 `data.calls.closureCursor` 启动同范围的 `export?pack=closure_v1`，把该值作为 `cursor` 传入，保留原筛选、窗口和模式。之后两侧各取自己的 `nextCursor`。独立重开导出会重新捕获水位。游标签发密钥只在本进程有效，收到 `400 RECONCILIATION_CURSOR_INVALID` 必须从首页重取两侧，禁止拼接。
- 本次将 `covers.course` 解释为请求模式。诊断包即使已遍历完页面，`manifest.completeness.status` 仍为 `diagnostic_incomplete` 且 `complete=false`。完整性解释单列证明与分页状态，不凭 `page.complete` 关单。
- 后续先量化 SQL 取行、归属回放、证明、排序、汇总、序列化耗时与探针时延。待单独评审隔离重计算的方案后，再复验 SC-04 的完整键集和进程稳定性。保留既有只读、权限和审计约束，任何换代都重新从首页取证。

## v0.4 修复计划草案 · 先验证正确性和资源上限

本轮限文档与[复审](../reviews/2026-12-24-req0289-v04-review.md)。上文第三批调用方式对应未合入候选，r3 没有同 S 导出启动凭据。见[版本核查](../reviews/2026-12-24-req0289-0442-repair-review.md)、[Spec §8](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md)、[用例矩阵](../qa/uat/suites/reconciliation-closure-pack/cases.md)。保留 S4.2 和三次首败，修复版本待排期。

### 1. 方案与实现边界

**B 作为首选实验，A 作为同条件对照。** B 每页冷启单线程任务，页内分片、去重复回放，显式打开只读连接。A 在主进程用独立只读连接和显式事务，扫描、回放、证明、归组、排序与输出各段均须能细分让出，不能依赖阶段末让出或同步事务回调跨 await。两者均不得跨请求保留事务或汇总缓存。没有合格方案就保留失败。若要引入暖池、跨页缓存或异步导出，重审版本失效、逐出、授权和恢复，另行裁定。

| 实施责任（获准后） | 核对路径（相对 webui/server）与退出条件 |
|---|---|
| 对账维护者 · R1、R2 | `admin/audit-reconciliation-routes.ts:479–565,771–821,939–945`、`admin/reconciliation-context.ts:353–369,422–497`。先拆开许可前轻校验与许可后重查询，消除分别读问询、证明及重复回放。S 取自可信账本，投影写入由原受控执行器分段完成，逐段查截止与取消。确定性规则和范围 DTO 由主进程传给 Worker，线程复核覆盖与边界。禁止借用 `admin/audit.ts:653–669` 的写连接 |
| 读执行器维护者 · R2、R3 | 参照 `admin/audit-trace-read-worker.mjs:20–34,92–102` 的连接纪律，不照搬其超时和堆。抽取 `index.ts:4692–4695` 对等的只读状态装配，覆盖 `admin/reconciliation.ts:138–159,190–193` 默认端口。逐键与生产口径对照，包含端口缺失反例。分批限制 SQLite 结果、单字段字节、组数、资产展开、排序和输出，避免构造全量 JSON、CSV 双份副本 |
| 运行时维护者 · R3 | `runtime/heavy-work-capacity.ts:450–485` 将真实停止承诺接入 registerSettle，区分 result 与 settle。`index.ts:1383–1414` 的 finish 与本项停工做联合结算，断连显式登记放弃，避免排空票早退或悬挂。响应仅在 Worker 已退出且复核通过后提交。接排空起点通知，禁止等全局取消才停工 |
| 权限维护者 · R4 | `auth/routes.ts:687–696`、`auth/account-state.ts:57–81` 复用实时 UID、授权代次和会话判定，冻结 actor 引用不能代替实时复核。检查 `index.ts:1127` 访问日志及错误序列化，在首个日志钩子前消去敏感 URL 参数。共享日志、排空、许可与权限改动须在授权清单中逐项列出，权限裁定见 SC-03c |

### 2. 预算表与拒绝语义

以下区分现有约束与**待校准的实验上限**。数字不代表已测能力、线上承诺或调整平台阈值的许可。基准是隔离 Docker lean，固定应用容器 2 vCPU、4 GiB，记录 cgroup 实际限额和进程布局。未限额、资源采样缺失均不得主张预算通过。

| 边界 | 上限与测量 | 越界动作 |
|---|---|---|
| 许可（现行协调器参数，接入方式待审） | 同进程重任务总运行 2，每类 1，总等待 16，同身份同类等待 4，等待 5 s，调度观测容差 100 ms。三路两模式及旧包共用 `audit_export` 的 1 个运行位，按稳定账户计数。复用一次许可，无嵌套和私队列 | 满、超时、暂停或预留不足均 429 `WORKLOAD_CAPACITY_BUSY`，Retry-After 1 s，区分 capacity 与 paused，不能延长准入期限或内部重试 |
| 单页时钟（拟） | 从收到请求起单调硬截止 90 s。前置身份、审计与轻校验合计 2 s，等待 ≤5 s，追平 ≤60 s（原窗口），冷启到退出 ≤15 s（含启动 ≤2 s），主进程校验、复核与传输合计 ≤5 s，取消清理 ≤2 s。各段取自身上限与总剩余减清理预留的较小值，不重置总钟 | 投影安全返回未覆盖按 §2.1。执行超时拟 503 `RECONCILIATION_EXECUTION_TIMEOUT`，读异常沿用 500 `RECONCILIATION_READ_FAILED`，安全账本取界失败沿用 503 `RECONCILIATION_SECURITY_STORE_UNAVAILABLE`。HTTP 已提交则中断，绝不事后补码 |
| 任务增量（拟，MiB） | 原子预留 384，含 Worker old generation 192（maxOldGenerationSizeMb）、其余 V8/栈及运行时 48、SQLite/原生和临时缓冲 64、转移及响应 64、主线程额外 16。总 IPC 结果 ≤32，最终编码 ≤32，单片 ≤1，转移所有权并背压。进程 RSS 含线程，不重复相加。容器 memory.current 加未消费预留及本次预留 ≤3072，留 1024 给突发及其他负载 | 预检与开工复查，消费按批核算，10 ms 采样辅助核验。堆限制无法封顶原生内存。必须给出每批最坏分配证明并先检查再分配。超出执行上限拟 503 `RECONCILIATION_RESOURCE_LIMIT`，无截短包。未能约束单行、原生查询或峰值则方案失败 |
| 工作量及 WAL（拟） | 每页最多 125,000 调用、各维 125,000 个组、全维合计 750,000 成员，扫描每批 ≤500 行且 ≤1 MiB，单行 ≤1 MiB，单页读事务 ≤15 s。数据库卷可用 ≥1 GiB，读期间 WAL 增量 ≤128 MiB，临时排序空间 ≤128 MiB。超限停止读，测同负载无读基线和解锁后回落 | 不得改小必测集、静默截断或长持 WAL。无法事前限制的锁等待、排序、原生调用必须有独立有界证明。清理后 5 s 内确认无本项 reader 且可 checkpoint，不由 Worker 写库 |
| 主线程与退出（拟） | 主线程连续同步段 ≤50 ms（含投影、签发、拷贝和序列化），外部每秒探针各 <1 s。排空、断连或截止立即取消，100 ms 未合作则 terminate，2 s 内真实停工。保留守护 1 s 探测、2 s 间隔、3 次判定和 TERM 后 5 s 强杀。通用 20 s 排空不作为本项宽限 | 排空中 503 `SERVICE_DRAINING`。超时未停工隔离且判失败。不得宣称 Worker 可打断任意原生调用。进程替换、OOM、活性失败或影响其他合法业务均阻断 |
| 连续读取（拟） | 追平初态，首请求也计时。正常轮两端各自端到端 P95 ≤12 s、最大 ≤20 s，422 次串行墙钟 ≤90 min。P95 取按耗时排序第 ceil(0.95n) 个。记录冷首、后续、每阶段 CPU/墙钟、峰值及全程趋势 | 任一超标保留首败，调优后新跑次从首页开始。含故障或投影追平长尾另轮计，不能冲抵正常轮 |

**分离部署条件**。若目标受[控制面预算](../specs/lucy-20261202-control-data-plane-decoupling-spec.md) §重任务约束，另以 2C/2 GiB 验证。遵守重型读与重任务合计 ≤3、控制进程树 RSS ≥576 MiB 暂停、640 MiB 替换线，以及 `A = 640 − 16 − 4 − 树 RSS − Σ在途预留`。本项还要求 A ≥384 且树 RSS 加全部预留和本项预留 <576，取各门交集。由运行时负责人先核实归类、采样新鲜度及所有预留。若常态无法接纳 384 MiB，则 B 在该档不可用，退回重设执行边界并复审。不能用 lean 结果替代，也不能靠长期 429 达标。

### 3. 门禁与顺序

1. **当前仅独立复审**。委托人另行裁定 R1–R4、预算、SC-03c、共享影响与执行方案，分别记录终稿及开发授权。实施前复核目标 main、生产拓扑、请求链上游超时、真实挂载与只读依赖，按共享调度和问询影响评定 MIP，列出合法纯 MCP 与管理主路径对照。
2. 获准才从届时 main 独立开工，逐项比对 ca8037ab、bd365701、a3c25537 的对账差异。先过 SC-01a、02a–c、03a–d 和 05a。不能照搬未合入补丁或修改其他需求。
3. 同源种子比较 A/B，各先采冷首及后续 10 页，再做极值和故障试验。校准预算须另留原值、测量与裁定。同条件选满足所有门且总成本低的一案。候选冻结后重新交验 S4.1，Day-0 的 5–10 分钟仅做拒绝、合法恢复、小集和大集前两组冒烟。**另跑完整 SC-04a–c**，不把冒烟算全量。若逐页全扫，每轮至少 104,978 × 422 = 44,300,716 行次。
4. 必测失败保留前缀、回 S4.2，必要时撤回候选并废弃其续读链，保留既有缺陷说明。全项核验并更新三台账后另判阶段和发布。页面行为受影响时加真实前台和 API 分列计时。
