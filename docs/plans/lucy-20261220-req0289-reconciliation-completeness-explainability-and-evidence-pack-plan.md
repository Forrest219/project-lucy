# REQ-0289 正式对账完整性可解释与关单证据包 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.6.1 终稿（路线 A） |
| 日期 | 2026-12-20 起草，2026-12-26 路线 A 定稿 |
| 稳定 ID | REQ-0289（现场 P0–01 / LUCY-021） |
| 目标版本 | —（原排期，实际发布见下） |
| 本次优化计划版本 | 待排期 |
| 优先级 | P1（现场 P0–01 关闭证据按 P0 执行；不入既有核心分母） |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-10 |
| 状态 | S3｜v0.6.1 路线 A 终稿已由委托人明确确权（最低配置 `2C/4Gi`），2026-12-24 / 2026-12-26 开发授权已获得，实施中。[S3 授权登记](../reviews/2026-12-24-req0289-s3-authorization.md)。0.44.2 r3 源码与本地候选历史 FAIL 保留，增补验收进行中 |
| 授权边界 | 2026-12-24 / 2026-12-26 委托人明示「授权修正仓库规范最低配置为 2C/4Gi、确认选路线 A、授权修复 spec 套件后进入开发，推进至 S5，授权调用 Claude Code 完成开发与 UAT，CR 与验收确认后 commit 并推送 PR」；仍受[授权登记](../reviews/2026-12-24-req0289-s3-authorization.md)所列红线约束 |
| 验收 | Spec SC-01–SC-05（完整性可解释、关单证据包、fail-closed 与权限不退化、P0–01 关单覆盖、既有回归与可观测）。复用历史证据，按授权补齐缺口 |
| 2026-12-24 复核 | [终稿确权与授权记录](../reviews/2026-12-24-req0289-contract-review.md) · [历史时间线](../reviews/2026-12-24-req0289-authorization-history.md) · [验收用例](../qa/uat/suites/reconciliation-closure-pack/cases.md) |
| 主 Spec | [lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md) |
| 关联 Plan | [Wave 2 P0 收口计划](lucy-20261220-wave2-p0-closure-plan.md) · [Wave 3 P0 取证核对](../reviews/2026-12-20-wave3-p0-triage.md)；复用 [v0.25 对账展示 Spec](../specs/lucy-20261024-v0p25-audit-reconciliation-view-spec.md)／[v2p5 审计增量 Spec](../specs/lucy-20261020-v2p5-audit-increment-spec.md) |

## 目标

在保持 as-of S 证明与 fail-closed 语义不变的前提下，以最小增量补齐管理端只读对账的可解释性与关单证据能力：统一 `completenessExplanation` 说明 `complete=false`／409 的覆盖范围、缺失原因与下一步（明确区分分页未翻完与证明失败），并在冻结上下文下按业务方／助手／表／资产输出可复核的汇总与明细证据包，供现场 P0–01 关闭核对使用。

## 开工前置

1. **S2 终稿确权**。2026-12-24 委托人正式确权 v0.6。继承 §2.1–2.2 和 SC-01–05，纳入 Spec §8、下方修复计划和配套验收矩阵。
2. **S3 开发授权**。本版暂不授权实施。下列任务和验证步骤须待另行授权后执行，先核对实际候选 SHA 并保留首败与对照。
3. **边界核对**：复核 `webui/server/admin/audit-reconciliation-routes.ts`、`reconciliation*.ts`、`reconciliation-csv.ts` 现有合同与测试，确认不新增第二套事实源／查询口径，不改变既有三项端点字段语义。
4. **现场证据对齐**：只读引用 12-16 V1.2 与 12-18 QA–043–B6EE54B1 证据；确认 P0–01 现场逐项对账由 QA 执行，所需四维口径与现场数据字段可对账；不在仓库保存凭据。

## 实施任务（原计划与复核范围）

#174 已交付主要实现。先对照[现有证据](../qa/uat/suites/reconciliation-closure-pack/evidence.md)定位未覆盖项，下列清单不要求重复开发。获另行授权后仅处理授权清单内的缺口。先复现整列缺失时三处解释丢失，分开验证单行缺值。逐键比对 D1 字段，含 `covers.course` 的声明和实际输出。对跨页上下文恢复、并发写入和游标错配分别取证，避免把静态风险写成实测失败。

1. **Task 1 — 完整性解释**：实现 `completenessExplanation` 构造器与固定原因码枚举；接入 `usage`／`inquiries/:turnId`／`export` 成功响应与正式 409 `error.detail`；区分 `partial_page` 与 `diagnostic_incomplete`／`fail_closed`；保留既有字段兼容；补单测与真实 HTTP 集成测试（SC-01、SC-03）。
2. **Task 2 — 关单证据包**：复用现有 CSV/Manifest 生成器与冻结上下文，增加业务方／助手／表／资产四维汇总与明细、unknown 桶、空值原因、完整性 manifest 与游标分页；正式/诊断严格分列，沿用权限＋meta-audit 与脱敏/防注入（SC-02、SC-03）。
3. **Task 3 — 回归与可观测**：跑既有五类 CSV、三端点与 v0.25 回归测试；将 `status`/原因码脱敏接入既有审计/可观测面（不新建采集口径）；验证无第二套事实源、无页面/导航改动（SC-05）。
4. **Task 4 — 隔离 Docker 验证与收口**：按 Spec SC-04 在隔离 lean Docker 用现场同构夹具（含 168h 分页 `returned=50/totalMatched=104978/complete=false` 语义）验证解释与证据包闭合；生成脱敏证据报告并同步三台账。

## 验收

- Spec SC-01–SC-05 全部满足：`pagination_more` 与证明失败明确分列；正式 409 仍 fail-closed；诊断模式显式不完整；四维证据包计数闭合、完整表身份保留、unknown 不补造；权限与 meta-audit 不退化；既有回归测试全绿。
- UAT 只认测试台 INDEX＋runs 落盘证据；现场不可达部分记 BLOCKED，不以单测或隔离夹具冒充现场 PASS。

## 完成定义

- 按 v0.6、Task 1–4 和下方修复计划对照各项交付，仅补实际缺口并复验。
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

## v0.6 修复计划终稿 · 先验证正确性和资源上限

本轮完成[定向独立终审与终稿确权](../reviews/2026-12-24-req0289-v06-review.md)。上文第三批调用方式对应未合入候选，r3 没有同 S 导出启动凭据。见[版本核查](../reviews/2026-12-24-req0289-0442-repair-review.md)、[Spec §8](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md)、[用例矩阵](../qa/uat/suites/reconciliation-closure-pack/cases.md)。保留 S4.2 和三次首败，修复版本待排期。

### 1. 方案与实现边界

**B 作为首选实验，A 作为同条件对照。** B 每页冷启单线程任务，页内分片、去重复回放，显式打开只读连接。A 在主进程用独立只读连接和显式事务，扫描、回放、证明、归组、排序与输出各段均须能细分让出，不能依赖阶段末让出或同步事务回调跨 await。两者均不得跨请求保留事务或汇总缓存。没有合格方案就保留失败。若要引入暖池、跨页缓存或异步导出，重审版本失效、逐出、授权和恢复，另行裁定。

| 实施责任（获准后） | 核对路径（相对 webui/server）与退出条件 |
|---|---|
| 对账维护者 · R1、R2 | `admin/audit-reconciliation-routes.ts:479–565,771–821,939–945`、`admin/reconciliation-context.ts:353–369,422–497`。先拆开许可前轻校验与许可后重查询，消除分别读问询、证明及重复回放。S 取自可信账本，投影写入由原受控执行器分段完成，逐段查截止与取消。确定性规则和范围 DTO 由主进程传给 Worker，线程复核覆盖与边界。禁止借用 `admin/audit.ts:653–669` 的写连接 |
| 读执行器维护者 · R2、R3 | 参照 `admin/audit-trace-read-worker.mjs:20–34,92–102` 的连接纪律，不照搬其超时和堆。抽取 `index.ts:4692–4695` 对等的只读状态装配，覆盖 `admin/reconciliation.ts:138–159,190–193` 默认端口。逐键与生产口径对照，包含端口缺失反例。分批限制 SQLite 结果、单字段字节、组数、资产展开、排序和输出，避免构造全量 JSON、CSV 双份副本 |
| 运行时维护者 · R3 | `runtime/heavy-work-capacity.ts:450–485` 将真实停止承诺接入 registerSettle，区分 result 与 settle。`index.ts:1383–1414` 的 finish 与本项停工做联合结算，断连显式登记放弃，避免排空票早退或悬挂。响应仅在 Worker 已退出且复核通过后提交。在 `runtime/process-drain.ts:312–338` 切换 DRAINING 时接同步通知，不能等 onDraining 或全局截止 |
| 权限维护者 · R4 | `auth/routes.ts:687–696`、`auth/account-state.ts:57–81` 复用实时 UID、授权代次和会话判定，冻结 actor 引用不能代替实时复核。检查 `index.ts:1127` 访问日志及错误序列化，在首个日志钩子前消去敏感 URL 参数。共享日志、排空、许可与权限改动须在授权清单中逐项列出，权限裁定见 SC-03c |

### 2. 预算表与拒绝语义

以下区分现有约束与**待校准的实验上限**。数字不代表已测能力、线上承诺或调整平台阈值的许可。基准是隔离 Docker lean，固定应用容器 2 vCPU、4 GiB，记录 cgroup 实际限额和进程布局。未限额、资源采样缺失均不得主张预算通过。

| 边界 | 上限与测量 | 越界动作 |
|---|---|---|
| 许可（现行协调器参数，本版接入合同已确权） | 同进程重任务总运行 2，每类 1，总等待 16，同身份同类等待 4，等待 5 s，调度观测容差 100 ms。三路两模式及旧包共用 `audit_export` 的 1 个运行位，按稳定账户计数。复用一次许可，无嵌套和私队列 | 满、超时、暂停或预留不足均 429 `WORKLOAD_CAPACITY_BUSY`，Retry-After 1 s，区分 capacity 与 paused，不能延长准入期限或内部重试 |
| 单页时钟（拟） | 从收到请求起单调硬截止 90 s。前置身份、审计与轻校验合计 2 s，等待 ≤5 s，追平 ≤60 s（原窗口），冷启到退出 ≤15 s（含启动 ≤2 s），主进程校验、复核与传输合计 ≤5 s，取消清理 ≤2 s。各段取自身上限与总剩余减清理预留的较小值，不重置总钟 | 投影安全返回未覆盖按 §2.1。执行超时拟 503 `RECONCILIATION_EXECUTION_TIMEOUT`，读异常沿用 500 `RECONCILIATION_READ_FAILED`，安全账本取界失败沿用 503 `RECONCILIATION_SECURITY_STORE_UNAVAILABLE`。HTTP 已提交则中断，绝不事后补码 |
| 任务增量（拟，MiB） | 采用下方分档向量，单任务消耗不得超出各自分项。总 IPC 结果 ≤32，最终编码 ≤32，单个转移片段 ≤1，输出块 ≤64 KiB，转移所有权并背压。进程 RSS 含线程，不重复相加 | 开工前预留，消费按批核算，10 ms 采样辅助验证。堆限制不能封顶原生分配，先证每批最坏分配再读。执行越限拟 503 `RECONCILIATION_RESOURCE_LIMIT`，不得截短。无法约束单行、原生查询或峰值则方案失败 |
| 工作量及 WAL（拟） | 每页最多 125,000 调用、各维 125,000 个组、全维合计 750,000 成员，扫描每批 ≤500 行且 ≤1 MiB，单行 ≤1 MiB，单页读事务 ≤15 s。数据库卷可用 ≥1 GiB，读期间 WAL 增量 ≤128 MiB，临时排序空间 ≤128 MiB。超限停止读，测同负载无读基线和解锁后回落 | 不得改小必测集、静默截断或长持 WAL。无法事前限制的锁等待、排序、原生调用必须有独立有界证明。清理后 5 s 内确认无本项 reader 且可 checkpoint，不由 Worker 写库 |
| 主线程与退出（拟） | 主线程连续同步段 ≤50 ms（含投影、签发、拷贝和序列化），外部每秒探针各 <1 s。排空、断连或截止立即取消，100 ms 未合作则 terminate，2 s 内真实停工。保留守护 1 s 探测、2 s 间隔、3 次判定和 TERM 后 5 s 强杀。通用 20 s 排空不作为本项宽限 | 排空中 503 `SERVICE_DRAINING`。超时未停工隔离且判失败。不得宣称 Worker 可打断任意原生调用。进程替换、OOM、活性失败或影响其他合法业务均阻断 |
| 连续读取（拟） | 追平初态，首请求也计时。正常轮两端各自端到端 P95 ≤12 s、最大 ≤20 s，422 次串行墙钟 ≤90 min。P95 取按耗时排序第 ceil(0.95n) 个。记录冷首、后续、每阶段 CPU/墙钟、峰值及全程趋势 | 任一超标保留首败，调优后新跑次从首页开始。含故障或投影追平长尾另轮计，不能冲抵正常轮 |

#### 2.1 分档预检与资源准入

撤销统一 384 MiB 预留。先按实际进程布局识别平台保护，再按容器限额取档，两者独立，分离控制面即使运行在 4 GiB 也须守树 RSS 门。以下是实验候选上限，**未验证前不得部署**。

| 档位 | 容器门（MiB） | 单次预留向量与硬限（MiB） |
|---|---|---|
| L · 独立 lean 2C/4 GiB | M=4096，余量 1024，含预留 ≤3072 | 最多 384 = old generation 192 + 其他 V8/栈/加载器 48 + SQLite、原生与临时缓冲 64 + IPC 及响应 64 + 主线程额外 16 |
| S · 分离控制面，含 2C/2 GiB 合同档 | 2 GiB 时 M=2048，余量 512，含预留 ≤1536。4 GiB 时沿用 3072 容器门 | 最多 192 = 64 + 24 + 24 + 64 + 16，同序。必须独立证明实际堆、原生查询、冷启及辅助进程可容纳，不继承 L 结论 |

- **先校准再启用**。授权后先在目标档采集 5 分钟空载和 5 分钟典型共载（含常驻辅助、周期任务和其他重类）树 RSS、memory.current、在途预留及波动，保留逐样本。再在一次性隔离副本按同档上限预检、按批推导保守最坏值，在准入门内做 A/B 探索。两案同档同上限，A 的执行堆也计入对应增量。预检不容纳则停该档。每分项须同时覆盖静态最坏估算及实测增量峰值的 1.2 倍，向上取整到 MiB。未估清、超分项、P95 或连续读取失败均退回方案评审，不可把预留压低到恰好通过。正式验收仍预留整档 R，不能拿全链首败重新标定后宣称原轮通过。
- **预留算法**。令 C=容器当前用量，T=控制进程树 RSS，Pc、Pt 为各域其他在途预留总额（保守计全额，含未消费部分，同票一次），R=本项档位总额。仅当 `C + Pc + R ≤ 0.75M` 才可开工。分离控制面还须满足[控制面合同](../specs/lucy-20261202-control-data-plane-decoupling-spec.md)的合计运行 ≤3、未暂停、`640 − 16 − 4 − T − Pt ≥ R` 且 `T + Pt + R < 576`。不调整 576/640 和现有探针。S 档 T+Pt=383 时投后 575，384 时正好 576 拒绝。历史 343 MiB 为另一档主进程中位，不作为目标树样本。
- **所有者**。主进程容量协调器在出队重验后以同一临界区读取有效样本、核对剩余时间、票据和资源版本，校验各门并登记唯一 jobId 的预留后才允许工作。若协调器先占运行位，重验失败须原路归还，不能持位等待内存。所有竞争者必须进入同一计数域或提供保守固定预留，无法核全禁止启用。容器取本地即时读，树样本年龄 ≤2 s，超龄、缺样、代次漂移或容量不足拒绝开工，按 429 paused 记录具体内因。预留归还仅依 R3。所有内存门以字节计算，MiB 用 2^20 换算，不先四舍五入。树采样与开工间的峰值变化要用有界增量纳入 Pt，不能证明则按样本失效处理。校准时按空载和共载各自最大占用验证可用性。常态不能接纳、保护暂停、未限额或核算失真均判该档失败，保留现有版本并阻止候选上线，不向合法用户长期返回 429。
- **投影**。在既有可信写路径按 `security/projector.ts:306–342` 每次最多 1 批，从小批起校准，批间让出并查终因。检查显式失败返回、锁等待、模式初始化、镜像写和最终水位。单批或同步库等待超 50 ms 即失败，不以 Worker 掩盖主进程阻塞。

#### 2.2 任务结算与权限检查

| 终因和观察点 | 尚未提交的 HTTP | 停止与证据 |
|---|---|---|
| 有效会话被撤销或到期 | 401。认证状态不可读 503 AUTH_STATE_UNAVAILABLE，配置不可用 503 AUTH_CONFIG_UNAVAILABLE | 先作废结果和凭据，已提交后中断，不再发送下一块 |
| 主动排空（新入、已排队、重验、执行） | 503 SERVICE_DRAINING。入队超时或容量满先于排空生效仍 429 | 在 DRAINING 切换处同步登记，再执行 stopScheduling。内部 499 或队列拒绝不能覆盖已锁定终因 |
| 执行超时、资源超限、读异常 | 按预算表分别 503、503、500。隔离中同类新任务 429 paused | 冷启动抛错需区分是否已创建线程。活线程先协作取消再强制终止。已退出不得重复 terminate |
| 客户端断开或已开始发送 | 断开无可发状态码。传输中止保留已提交状态和已发字节，禁止追加错误 | 仅取消仍活跃工作，发送期只停写，已完成不回滚。框架收到的异常必须转换成对外合同 |

- 主进程在同一任务登记表维护终因、投影停止、线程是否创建、关闭或异常核验、输出完成或放弃和各资源归还位。执行 run 的第一步同步挂接 `registerSettle`，仍在等待队列时由全局排空票覆盖。真实停工前不让 `actuallySettledAndResourcesClosed` 通过或抛错，清理异常由外层捕获并隔离。容量与排空回调引用同一完成信号，无互等。断连显式触发 retireWhenSettled，按位幂等。2 s 内要有退出和可归属的连接、读锁与辅助进程释放证据，否则保持隔离并判失败。隔离副本再做 5 s checkpoint 验证，不能替代停工确认。运行栈不能可靠观察异常释放时 B 不合格。
- `auth/account-state.ts:57–81` 有异步刷新间隙。沿用现行身份规则，配置新鲜读取在先，最后对 `security/store.ts:436–448` 所用会话及账户记录做同一条只读联合查询或同一新快照，比较请求原 UID、epoch 和会话，禁止两次独立查询拼成授权结论。以该快照读取作为 Spec R4 每次放行的顺序点。入口认证之后的状态校验只读，不以轮询刷新空闲寿命。对撤权通知不得只依赖轮询。受理时订阅现有可观测撤销源，无法即时获得跨进程通知时，以出队、签发及各块判定保证不越权，运行中按 ≤100 ms 检查。截止时间相撞按 §2.3 E 判定，禁止迟到成功重新启动。响应经过所有异步钩子、序列化和压缩后再检查，覆盖第一次写头、每块及背压恢复。记录判定与撤权提交的实际次序，无法证明次序时不判通过。
- 在 `index.ts:1127` 创建 logger 时即用请求序列化白名单，保护原始 URL 和错误对象。不能在 onRequest 之后补脱敏或改写解析输入。保留 `runtime/http-access-log.ts:113–166` 的白名单与模板路径。

#### 2.3 终稿的五项执行约束

**A. 后台进程与对账双向准入（F09）。** 运行时负责人核对 `runtime/background-slot.ts:3–25` 与 `index.ts:1238–1250,4999–5005`，列出诊断采集、状态探测、trace 维护及冷启动辅助任务。单槽只约束辅助任务相互排斥。分离控制面及其他有周期任务的布局一律按下述规则处理。

- 优先共用 §2.1 的单一预留表。辅助任务启动前将拟新增量 H 代入同一容器门及适用的树门（用 H 替代本次 R），在 Pc、Pt 中保留已准入对账的 R。反向亦然。H 按各域静态最坏值与同档隔离峰值 ×1.2 的较大值向上取整。新增量、样本年龄、调度代次与槽状态在同一串行操作内验证并登记，禁止在最终检查和登记间 await。先取得槽却未获预留须立即退槽，不得 fork。启动失败或真实退出后按唯一票归还。
- 无法参与表的生产者必须在两域常驻固定预留。已验证全生命周期互斥的一组按 max(H) 计，可能重叠则求和。同一票不重复加入固定和动态项。现占用仍按原始读数保守计算。未知上界、绕开任一启动入口或档位不能同时满足合法路径，阻断该档。若实际实现只能固定预留，必须以固定预留重算预检，禁止删掉常驻项凑足空间。
- 对账受阻按 429 paused。后台受阻仅延期，不阻塞安全动作。释放时优先重试最早到期且被本项推迟的辅助任务，再放下一页。没有其他阻塞时，辅助任务须在本项释放后 2 s 内获得一次调度机会，且至少一个完整周期内实际取得进展。若影响基准链或造成饥饿则判失败。S 档若只能互斥，必须用正常轮实测证明调度能兼顾两者，不能靠注入长期拒绝满足保护门。示例 T=380、Pt=0、R=192 时投后 572，辅助 H=110 不得再启动。反向先占 H 也须拒绝新增 R。这是边界示例，不是实测峰值。

**B. 排空先于等待（F10）。** 在 `runtime/process-drain.ts:314` 赋值后、exitTestament 与 writeDrainAck 的第一个 await 前，由进程级同步回调关闭本项新启动入口，锁定所有未终止请求的 SERVICE_DRAINING 并触发本项摘队或取消。先统一阻止调度，再发取消，取消回调不得启动下一单。只设置状态和传递信号，不在此等待退出或网络。逐任务隔离通知异常，另在重验、签发和首字节前查全局阶段。随后沿用现有停调度与通用排空。已先确定的终因和已提交响应按 §2.2。

**C. 会话时钟与身份（F11）。** 按 `auth/account-state.ts:67–83` 区分入口认证的合法 touch 和后续只读判定。`security/store.ts:436–448` 只提供部分判据。每次重验用同一快照中的会话及账户记录，另查 `absolute_expiry ≤ now || last_seen_at + SESSION_IDLE_MS ≤ now`（`auth/session.ts:10` 当前 30 分钟）。每块仍查 UID、会话、epoch、启用与撤销。此处不用 touchSession 或 revokeSession。鉴权时钟与任务截止独立。open 下有有效管理员时保留该主体，仅无凭据的匿名本地请求走 local-admin，身份域不相互回退。失效凭据 401，清除后重新发起。配置读取失败、会话库故障按 §2.2，入口和刷新阶段分别取证。

**D. 限制 SQLite 等待（F12）。** `security/instance.ts:29–33` 默认打开 `security/store.ts:31,227–251` 的 2000 ms 等待连接。`admin/audit-reconciliation-routes.ts:247–261` 的 appendEvent 为同步写。不能在上述默认等待期间依赖主线程定时器取消。

- 入口守卫前识别本项路径，认证、必要的入口会话写、审计、取 S、投影和最后权限快照均走同库、同规则、仅限本项的有界访问。使用受信主进程预先准备的专用句柄，锁忙立即返回（busy timeout 0），不修改共享连接或全局阈值，不在请求内初始化库、DDL 或重开默认句柄。保留原审计唯一事件、WAL、FULL 持久性及允许的会话和投影写入。句柄及缓存计入基线或预留，未就绪拒绝，不允许投影或 Worker 替代审计。
- 主进程每一同步段总计 ≤50 ms（含连续处理多个请求或块的累计时间，批间让出事件循环）。锁忙不在原栈反复重试。身份不可判 503 AUTH_STATE_UNAVAILABLE，审计写入未确认 503 RECONCILIATION_READ_REFUSED，安全账本取 S 失败按原专码。投影只有在可安全核实尚未覆盖时才走 D1，底层读取异常沿用 500。输出开始后按中断处理。Worker 私有连接同样禁秒级忙等，锁忙读异常 500。只读快照不跨网络，取消与截止不能因等待锁而重置。
- 零锁等待不能约束磁盘刷写、查询或原生调用时长。测冷启动、锁争用、慢盘和正常负载。如果同步段、撤权间隔或活性任一不满足，阻断候选，另审隔离方式。不得跳过审计、降低同步等级或伪报成功。

**E. 出队重验和真实停工（F13）。** `runtime/heavy-work-capacity.ts:376–420,474–487` 在进入 run 前会等待可选 revalidate，此时计时器已清除。本项不向该前置回调提交异步工作。用 submitHeavyWork 的 run 入口登记只完成不拒绝的停工承诺，并同步返回分离的 result 与 actuallySettledAndResourcesClosed。不得用以结果代替停工的通用便捷封装。

1. 占位后先登记、再检查终因与单调截止。重验截止取入队 +5 s、占位 +500 ms、请求硬截止减清理预留三者最早值。重验计入等待预算，不额外叠加。先到 5 s 或两者相等按 429 capacity，独立 500 ms 先到且认证未完成按 503 AUTH_STATE_UNAVAILABLE，请求硬截止优先按执行超时。全局排空或已观察到的撤权先发生则按 §2.2。100 ms 调度容差不能扩展启动资格。
2. 重验为无副作用、可取消的有界读取，开销计入预置基线，未通过前无大任务预留。任务控制器独立设置单调计时器，时钟到界即失去启动资格，不能仅在异步返回时才判断。读取返回、计时器和外部取消争用同一终因，先比较已过的截止，再处理尚未锁定的当前事件。截止或取消先作废任务代次，立即结束对外结果，取消读取，禁止晚到成功触发预留、投影或启动线程。取消未证实则保留占位和排空票，2 s 未停进入隔离，只有收到可归属的停止确认或旧进程真实退出才解除。不能只等待超时竞速中的第一个承诺后归还许可。
3. 重验通过且无终因才按 §2.1 登记资源。全部任务（含重验失败）把实际使用过的读取、写入、线程和传输纳入同一停工确认，未创建的分项明确记为不适用。抢占重验、隔离、迟到确认与重启均保存实际时间线。

### 3. 门禁与顺序

1. **当前已确权，暂不实施**。R1–R4、预算与执行方案的验证要求已纳入终稿。SC-03c 按现有管理员模型验收，无 ACL 增量。后续开发授权须单独列明共享影响和实施范围。实施前复核目标 main、生产拓扑、请求链上游超时、真实挂载与只读依赖，按共享调度和问询影响评定 MIP，列出合法纯 MCP 与管理主路径对照。
2. 获准才从届时 main 独立开工，逐项比对 ca8037ab、bd365701、a3c25537 的对账差异。先过 SC-01a、02a–d、03a–d 和 05a。不能照搬未合入补丁或修改其他需求。
3. 先做 SC-04d 分档预检，再同源种子比较 A/B，各采冷首及后续 10 页，再做极值和故障试验。校准预算须另留原值、测量与裁定。同条件选满足所有门且总成本低的一案。候选冻结后重新交验 S4.1，Day-0 的 5–10 分钟仅做拒绝、合法恢复、小集和大集前两组冒烟。**另跑完整 SC-04a–d 和 F01–F13**，不把冒烟算全量。若逐页全扫，每轮至少 104,978 × 422 = 44,300,716 行次。
4. 必测失败保留前缀、回 S4.2，必要时撤回候选并废弃其续读链，保留既有缺陷说明。全项核验并更新三台账后另判阶段和发布。页面行为受影响时加真实前台和 API 分列计时。

## 2026-12-24 S3 第一批实施记录（进行中，未收口）

开工基线 `f824e664`（v0.6 终稿文档合入 `main`），分支 `fix/req0289-v06-reconciliation`。授权登记见 [S3 授权登记](../reviews/2026-12-24-req0289-s3-authorization.md)。

- 已完成（本地提交 `5f0806aa`，定向 vitest 82/82 + `tsc --noEmit` 通过，尚无隔离 Docker HTTP 证据）：
  - R1 跨页冻结与游标：新增 `webui/server/admin/reconciliation-cursor.ts`（AES-256-GCM 进程密钥封存游标、进程代次、实例/入口/包型/模式/稳定身份/筛选/窗口/规则版本绑定、排他位置切片与成员校验、AUTOINCREMENT＋`sqlite_sequence` 行上界 B、库文件身份与进程内代次、版本化稳定摘要）；续页只恢复首屏 S/B/时间窗/快照，不再新捕获水位或时间；篡改、旧格式、错入口/筛选/身份/模式/规则/换代/非法位置一律 400 `RECONCILIATION_CURSOR_INVALID`；续页重建原集合并核对摘要，不符时正式 409、诊断 200 且不续发。
  - R1.3：usage 首屏签发 `data.calls.closureCursor`，仅启动同范围同模式 `closure_v1` 第 1 页；closure 页面游标只续本端；`closure_v1` 诊断包 manifest 恒 `complete=false`。
  - SC-01a 部分：`covers.course` 补齐；三端点整列缺 `ledger_seq` 的 409 均带 `completenessExplanation` detail；诊断模式解释显式列 `ledger_seq_unavailable`。
  - 新增测试：`webui/server/__tests__/audit-reconciliation-routes.test.ts` 追加 v0.6 R1/R2 用例（页间新增 S+1 与 id>B 调用不混入旧链、新首页可见、游标错配/篡改/跨模式 400、成员删除后续页 409/诊断不续发、usage→closure 同 S 链、整列缺列解释、无 AUTOINCREMENT 500）。
- 已完成（本地提交 `05780697`，定向 vitest 92/92 + `tsc --noEmit` 通过）：
  - R4：对账读取路由在 meta-audit 之前实时复核权威身份：单一联接快照核对会话撤销、绝对到期、空闲到期（`last_seen_at + SESSION_IDLE_MS ≤ now` 即拒，等号拒绝）、账户存在/启用、epoch 与 UID 绑定（`security/store.ts` 新增只读 `validateSessionForAuditRead`，不触碰 last_seen_at、不写撤销）；新鲜读取 admins 配置并比对启用/角色；required 模式缺 UID 或管理员不可用 401，配置不可用 503 `AUTH_CONFIG_UNAVAILABLE`，认证状态不可用 503 `AUTH_STATE_UNAVAILABLE`；open 模式携带失效 Cookie 不降级为 local-admin。
  - SC-05a：新增 `webui/server/runtime/log-redaction.ts`，在 `index.ts` 创建 Fastify logger 时接入 `req` 序列化器：对账路径查询参数仅保留安全枚举（`pack=closure_v1`、`mode`、`hours`、`includeProtocol`），游标/身份/筛选值及其他路径的 token/password/secret 等一律 `[redacted]`；日志不再出现原游标或凭据。
  - R1.1：续页遇 `sqlite_sequence` 回退/序号重置 → 400 拒旧链（首屏才 500）。
  - Plan §2.3 B：`process-drain.ts` 在 DRAINING 切换同一 tick 内同步调用进程级排空监听器并停止重任务调度，先于 `exitTestament`/`writeDrainAck` 首个 await；新增 `registerDrainingSyncListener` 与顺序/隔离测试。
- 已完成（本地提交 `af4cb96d`，定向 vitest 127/127 + `tsc --noEmit` 通过，含真实文件库 Worker 用例）：
  - R2 单页只读 Worker：新增 `reconciliation-execution-core.ts`（usage／export／closure_v1／inquiries 纯核心，主进程与 Worker 共用）、`reconciliation-read-worker.mjs`（每页冷启、`readonly:true, fileMustExist:true`、`busy_timeout=0`、`query_only=ON`、显式事务、结束关闭连接；消息不含签发密钥/会话）、`reconciliation-read-worker-client.ts`（`audit_export` 许可 → run 入口先登记停工承诺 → ≤500 ms 有界重验 → 内存准入预留 → 启动 Worker → 真实退出后释放；映射 429 `WORKLOAD_CAPACITY_BUSY`（区分 capacity/paused、Retry-After 1）、503 `RECONCILIATION_EXECUTION_TIMEOUT`/`RECONCILIATION_RESOURCE_LIMIT`、500 `RECONCILIATION_READ_FAILED`、494→499 取消）。
  - 三端点与问询详情全部经许可客户端执行；客户端断开触发 AbortController；open 上下文不再在许可外跑 COUNT（快照标识改由实例/筛选/S/B 决定）。
  - Plan §2.1 内存准入初版：`reconciliation-memory-budget.ts`（L/S 档 384/192 MiB、`C+Pc+R ≤ 0.75M`、预留表按 jobId 幂等归还、分离控制面近似树门 576/640、容器限额/用量读 cgroup 或测试环境变量、不可读拒绝启用）。
  - 新增测试 `reconciliation-worker.test.ts`：真实文件库冷启 Worker 产出摘要与证明、非法位置 cursorInvalid、超时错误、取消终止、L 档边界（等于可进、+1 字节拒）、Pc 在途预留竞争、S 档 383/384 树门、无容器限额拒绝。
- 已完成（本地提交 `ad6010df`，定向 vitest 131/131 + `tsc --noEmit` 通过）：
  - R2 主进程校验：Worker 将结果序列化一次并限定 ≤32 MiB，按 ≤1 MiB `ArrayBuffer` 分片经 `transferList` 传输，先发 `meta{totalBytes,totalChunks,sha256}` 再发 `chunk`/`done`；主进程逐帧校验序号/重复/越界/字节累计、分片数与总字节、sha256 摘要、JSON、schema、范围绑定（S/B/snapshot/metricUnit）、分页计数与 ≤125,000 工作量上限，未通过不交付并映射 500/503；内存库测试传输适配器复用同一校验器。
  - 核心结果新增 `scopeBinding`，摘要不符时强制 `complete=false` 且不续发 `nextPosition`。
  - R3 隔离回收：新增 `reconciliation-isolation.ts`（隔离登记幂等、计数、解除、告警日志，`LUCY_RECONCILIATION_STOP_CONFIRM_MS` 默认 2 s、`confirmReconciliationStop`）；任务在 2 s 内未确认真实退出时保留许可/预留/排空票、标记隔离槽位，新同类任务 429 `WORKLOAD_CAPACITY_BUSY`（paused, gate=slot_isolated），迟到退出确认仅释放一次并解除隔离；隔离期间不交付成功结果；客户端断开 499 不向已关闭/已提交响应追加错误体。
  - 新增测试：校验器接受真实核心产出并拒绝 kind/范围/S/B/工作量/分页溢出/摘要/证明上界篡改；隔离幂等、隔离中 429 paused、迟到解除；停工确认 true/false；断开错误不写已关闭响应路径。
- 已完成（本地提交 `b6cb190a`，定向 vitest 133/133 + `tsc --noEmit` 通过）：
  - R2 工作量上限：`collectUsageRows` 改为 keyset 分批扫描（每批 ≤500 行、按平均行宽自适应贴合 ≤1 MiB、单行 >1 MiB 拒绝、全页 >125,000 调用拒绝、批间检查读事务 ≤15 s）；closure 汇总校验每维组数 ≤125,000、总成员 ≤750,000；未定位行数越限拒绝；超限统一 503 `RECONCILIATION_RESOURCE_LIMIT`。
  - Worker 预算：读前检查数据库卷可用 ≥1 GiB、`temp_store=MEMORY`、`cache_size=-8192`、读期 WAL 增量 ≤128 MiB（前后对比）、把 15 s 读事务预算传入核心。
  - F12 专用句柄：`security/instance.ts` 新增 `getReconciliationSecurityStore`/`closeReconciliationSecurityStore`（同库同规则，`busyTimeoutMs: 0`，懒准备并随主句柄关闭）；对账路由的实时身份复核、meta-audit、取 S 与投影改用该句柄，锁忙立即失败映射 503 而非阻塞事件循环。
  - 测试：单行 >1 MiB、读事务超预算均抛 `RECONCILIATION_RESOURCE_LIMIT`；专用安全库句柄 `busy_timeout=0`。
- 已完成（本地提交 `25bbca82`，定向 vitest 141/141 + `tsc --noEmit` 通过）：
  - F09 双向准入初版：`reconciliation-memory-budget.ts` 新增 `tryReserveBackgroundHelper`（默认 H=110 MiB，可用 `LUCY_BACKGROUND_HELPER_RESERVE_BYTES` 覆盖），与对账共用同一容器门 `C+Pc+H ≤ 0.75M` 与分离控制面树门（以 H 替代 R），共用预留表双向计入 Pc；`withBackgroundSlot` 取得槽后先申请预留，拒绝则立即退槽按原步长重试，绝不 fork；`index.ts` 诊断采集器在取得后台槽后同样申请预留，拒绝抛 `WorkloadCapacityBusyError`。
  - 投影追平分批：`waitUntilProjectionCovers` 每次只执行 1 批（`maxBatches: 1`），批间 `setImmediate` 让出并重查 60 s 截止；游标无进展时回落原轮询间隔；仍保留正式/诊断 fail-closed 语义。
  - 新增测试：先对账后后台/先后台再对账双向边界（R=192、H=110 恰等可进、+1 字节拒）、分离控制面树门（T=466+H=110 拒绝）、`withBackgroundSlot` 在额度被对账占满时不启动、释放后在重试内推进、永久无额度返回 false 且槽位不泄漏。
- 已完成（本地提交 `0ef13485`，定向 vitest 144/144 + `tsc --noEmit` 通过）：
  - R2/F13 投影与重验控制：`openReconciliationContext` 新增可选 `catchUp`；路由统一经 `runReconciliationControlPermit`（`audit_export` 许可 + 同步停工登记 + ≤500 ms 重验 + 截止/取消）执行投影追平，`waitUntilProjectionCovers` 支持 `AbortSignal`（取消返回 `cancelled`）；重验截止按 `min(入队+5 s, 占位+500 ms, 硬截止−2 s 清理预留)` 取最早值，分别映射 429 capacity / 503 `AUTH_STATE_UNAVAILABLE` / 503 `RECONCILIATION_EXECUTION_TIMEOUT`；迟到成功不启动 Worker/不占预留。
  - F11 预交付复核：任务运行期间每 ≤100 ms（`LUCY_RECONCILIATION_AUTH_RECHECK_MS` 可调）异步重验权限，失效立即取消 Worker；交付前再做一次权威复核，失效返回 401/503 且不交付结果。当前响应为单次 JSON（非分块流式），块级 ≤64 KiB 边界需适配裁定。
  - F10 运行中排空：活动对账任务登记 AbortController；进程 DRAINING 同步监听器立即取消它们，未提交响应映射 503 `SERVICE_DRAINING`（监听按排空协调器实例安装，测试重置后可恢复）。
  - 测试：`LUCY_RECONCILIATION_REVALIDATE_BUDGET_MS`/`AUTH_RECHECK_MS` 环境可调；交付前失效 401、重验悬停 503 AUTH_STATE_UNAVAILABLE 且预留归零、排空先于完成 503 SERVICE_DRAINING 且预留归零。
- 已完成（本地提交 `e20dd400`）：
  - F09 接线补全：诊断采集器在所有路径（不再仅 split-plane 测试模式）执行前先申请 `tryReserveBackgroundHelper("diagnostic_collector")`，拒绝即不 fork 并释放后台槽（若持有）；生产者清单初核：ktx 状态探测与 trace 维护经 `withBackgroundSlot` 已接预算；诊断采集已接；投影调度在主线程分批写；其余 on-demand Worker（trace-read/agent-statistics/yaml-parse/audit-summary/rebuild）目前走各自 heavy-work 类或请求路径，尚未接入本预留表（列为余项）。
  - Plan §2.1 分档校准工具：新增 `reconciliation-budget-calibration.ts`（窗口采样汇总、P95、静态最坏向量 L=384/S=192 MiB、实测峰值增量×1.2 向上取整到 MiB 推导、超档位上限判该档失败）与 `scripts/calibrate-reconciliation-budget.ts` CLI；新增 6 个校准单测。
  - 冒烟：本地 macOS 短窗（1 s 空载 + 1 s 共载、250 ms 采样）CLI 可产出 `req0289-budget-calibration/v1` 报告，推导 L 档 384 MiB withinCeiling=true；此仅验证工具链路，**不是**正式 5 min 分档校准证据（容器 memory.current 不可读，notes 已标注）。
- 已完成（本地提交 `e06670ea` 及后续小改，定向 vitest 通过）：
  - F09 余项接线：trace-read Worker（预留 256 MiB，Worker 真实停工后释放）、audit-summary Worker、diagnostic_bundle、旧 audit_export 均改为先申请共享预留、完成/失败后释放，拒绝映射既有 heavy-work 忙响应；仍余 agent-statistics Worker/yaml-parse/WAL 写 fork 未接入（列下表）。
  - R2 截止：单页 Worker 超时 = 总剩余 − 2 s 清理预留。
  - **L 档正式分档校准（首败）**：隔离容器 2 vCPU/4 GiB 运行 5 min 空载 + 5 min 共载（隔离 compose 项目名 `lucy-req0289-calib`，容器 Node 22.23.5，cgroup limit 4294967296 可读，denied=0）；结果推导 560 MiB > L 上限 384 MiB，`withinCeiling=false`，按 Plan §2.1 保留首败、**停 L 档**、退回口径/方案评审；S 档未校准。详见 [L 档校准首败记录](../reviews/2026-12-25-req0289-tier-calibration-L.md)。
- 已完成（本地提交 `5f376734` 及本记录）：
  - 评审后校准口径 v2：`reconciliation-budget-calibration.ts` 将共载样本按 `reservedBytes` 拆分为页活跃/辅助基线，基线取 P50，任务增量取树 RSS 与容器 current 峰值增量的较大者 ×1.2 向上取整到 MiB，静态最坏兜底，并独立核对容器门 `基线 P95 + R ≤ 0.75M`；报告 schema 升至 `req0289-budget-calibration/v2`；单测更新（缺失页活跃/基线样本、超上限、容器门越线均判失败）。
  - 按 v2 口径重跑 L 与 S 档 5 min 空载 + 5 min 共载（独立容器 2vCPU/4GiB 与 2vCPU/2GiB，并发、独立 cgroup，denied=0）：**L 401 MiB > 384、S 222 MiB > 192，两档均 FAIL 停档**；容器门两档均通过。详见 [L/S 档重跑首败记录](../reviews/2026-12-25-req0289-tier-calibration-L-S-v2.md)。未启用任何分档准入，SC-04d 未通过。
- 未完成（仍阻断 SC-04a–d、F01–F13 与 S5）：
  - R2 尚欠：投影追平与单页 Worker 目前是先后两个 `audit_export` 许可（顺序不嵌套），未做到同一许可覆盖投影+读页；90 s 内各分段独立计时与取消仅部分（整页硬截止 + 重验/读事务检查点，清理预留未单独计时）；首批 fetch 大小在未知行宽时可能超过 1 MiB（后续自适应）；磁盘门依赖平台 statfs（不可用时为未验证）；JSON 元数据字节由分片总字节上限兜底而非独立预算。
  - R3 尚欠：`queued→admitted→…→settled` 显式状态机枚举与对外可观测时序记录、终因首次锁定的完整矩阵、隔离状态的监督端接管/跨进程退出核验、Worker 强制终止合作性细粒度观测、F05/F08/F10/F13 并发故障矩阵与真实隔离注入用例。
  - F09 尚欠：其他 on-demand heavy-work 类（trace-read/agent-statistics/diagnostic_bundle/audit_summary/audit_rebuild、yaml-parse、WAL 写 fork）尚未共用本内存预留表（现仅后台槽、诊断采集与对账共用）；按实测 H 校准与真实周期重叠观测未做；F11 运行期 ≤100 ms 复核与交付前复核已补；块级交付（≤64 KiB/背压/恢复重验）因当前三端点返回单次 JSON 尚未实现，需先出适配裁定（是否流式分块或按单块≤? 证明）；F12 已补安全库专用零等待句柄（认证读取、审计写、取 S、投影源读），但审计目标库写连接仍为既有共享连接（未做专用零等待写句柄），同步段 ≤50 ms 未量化验证；`runtime/background-slot.ts` 等生产者清单未接。
  - R4 required 模式实时 UID/授权代次、会话绝对与空闲到期单一快照、交付顺序、访问日志白名单脱敏已完成初版；缺按块复核与流式交付边界。
  - R1.1 完整摘要尚需纳入来源/修订有效版本的逐键编码与高 ID 依赖判定；inquiries 入口尚无链式续读契约验证。
  - Plan §2.1 分档校准、A/B 对照、SC-04a 422 页全链（104,978×422）与并发故障矩阵尚未执行；测试台仍为历史 FAIL。
