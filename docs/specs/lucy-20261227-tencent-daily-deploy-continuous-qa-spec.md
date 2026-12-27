# REQ-0327 腾讯云 Lucy 单实例每日平滑升级与持续回归 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能合同 Spec |
| 稳定 ID | REQ-0327 |
| 版本 | v0.4 |
| 阶段 | S3 |
| 状态 | S3｜开发授权已获得（仅升级保障） |
| 目标版本 | 待排期 |
| 授权边界 | 委托人于 2026-12-27 批准完善单实例方案及使用指定 SSH 主机。随后批准一次手动升级及回归。[本次旧版检查 RED](../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/manual-01/report.md)，未切换，未启用定时。2026-12-27 委托人批准三个并行专项，开发授权已获得，仅覆盖写保护、备份与隔离恢复演练。未解除实机变更冻结。 2026-12-27 追加授权三项升级保障开发、CR 和验收，包括宿主控制与回退。验收通过且现场保护条件成立后，获准一次腾讯云平滑升级及回归。未授权自动定时、正式发布或跳过现场保护要求。 2026-12-27 追加批准三项 P0 并行推进。A 先按 REQ-0314 复核问询追踪 503，B 接入宿主写入适配与独立证据采集，C 核对恢复介质并验证恢复。现场通过后再执行已批准的单次原地升级。 |
| 关联 | [需求](../backlog/entries/REQ-0327-tencent-daily-deploy-continuous-qa.md) · [Spec](../specs/lucy-20261227-tencent-daily-deploy-continuous-qa-spec.md) · [Plan](../plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md) |
| 验收 | [UAT-SUITE-REQ0327-TENCENT-DAILY-QA](../qa/uat/suites/req0327-tencent-daily-qa/suite.md) · TQ-01–16 · NOT RUN |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-11 |
| 架构对齐说明 | 只在宿主编排，保持权限、MCP 与配置治理边界，核对拒绝、恢复与证据，不改运行时协议。 |
| 独立终审 | [S2 评审记录](../reviews/2026-12-27-req0327-tencent-daily-s2.md) |
| 更新 | 2026-12-27 |

## 闭口层级

- 层级：功能合同
- 本条承诺：腾讯云始终只维护一套 Lucy。每天以上海时间开跑时的远端 main 为目标，先保护存量数据，再原地升级同一个服务，验证真实入口并留下可复核结论。
- 本条出口：SC-01–08 对应 TQ-01–16，须有成功换版、同版不重启、回退演练、漏跑检测和连续七天证据。
- 不在本条出口：产品修复、生产监控、全量压测、改导航、客户出包、正式 L3 签发及其他机器部署。
- 上线关系：本条收口不表示可上线。

## 1. 用户决策与边界

本版取代 2026-12-27 v0.3 的退役后新建净卷部署方案。目标为 SSH 别名 `kx-devops` 对应的现有 Compose 项目 `lucy`、服务 `lucy`。同一时间运行的 Lucy 应用实例数只能为 0 或 1，稳态必须为 1。保留原入口、实例逻辑身份、配置、权限、数据和访问关系。允许预构建镜像、保留旧镜像和加密恢复点。禁止并行启动第二个 Lucy、蓝绿栈、日测专用 Lucy、另起 demo、清库重灌或在宿主上启动写副本。网关与数据库单独识别，不随应用重建。

“平滑”指旧实例在线准备、受控排空、停止旧进程后启动候选、验证后恢复服务。切换可短时不可用，现存 SSE 可能断开。明确记录每笔 502/503、连接失败、首个失败到恢复时间和重连结果。未承诺零中断或会话跨版本无损。日常稳态中任何非预期 5xx 都保留首败。

## 2. 受影响画像

| 画像 | 影响与补偿 | 判定 | 验收 |
|---|---|---|---|
| P1 问数方 | 维护时可能断线。提前告知窗口，排空已接请求，原入口新建会话并确认合法纯 MCP 问数及拒绝边界，不自动重放非幂等调用 | ↓ | TQ-05、08、10 |
| P2 治理方 | 写操作受短暂维护影响。切换前冻结新写，等待在途保存终态，核对授权与发布版本，未确认的提交先对账 | ↓ | TQ-04、05、09 |
| P3 运维方 | 早报区分候选失败、当前服务恢复、证据不全及漏跑，有明确的上个可用镜像 | ↑ | TQ-06、11–16 |
| P4 管理层 | 可追踪每日变更与实际可用性，明确未测范围 | ↑ | TQ-14、16 |

## 3. 不变量与决策

### SC-01 唯一实例和运行资格（TQ-01、02）

调度器每日 02:00 Asia/Shanghai 触发，漏跑不在白天突发升级。手动入口使用相同互斥、权限和门禁，只允许立即核对最新 main 或对当前实例只读复测。按宿主、Docker context、项目、服务、Compose 文件集合、挂载与端口形成登记清单。另查非本项目的 Lucy 进程和容器，不能证明唯一或检测到其他运行实例则停止，绝不替用户清理。未授权、前一轮未收敛、依赖未知或可用资源不足仅做诊断。旧实例异常不得被新一轮覆盖。

### SC-02 每日最新 main 与可信身份（TQ-02、03）

锁内解析指定仓库的 `refs/heads/main` 完整 SHA，记录解析时间、CI 身份、源码树、依赖锁、平台和构建参数。仅从受信源独立确认的提交构建。失败可重试三次，退避 10、30、60 秒。归档兜底须独立校验与冻结提交的文件清单、内容和模式；同包自带摘要、手填版本号均不充分。取不到可信目标则保留旧服务，标 BLOCKED。禁止用旧 checkout、PR、任意 ref、可变 tag 或最近成功 SHA 冒充最新 main。

在最终停服前复核远端。若已推进，本轮不得切旧候选，允许在原窗口重新冻结并重做一次，仍漂移则 BLOCKED。切换开始后不追赶新提交。只有完整 SHA、干净标志、镜像 ID、有效部署清单和上次合格记录一致才走 SAME，仍跑全部日检。若同版身份全部可证、仅未晋升且无未决事务，走 REVERIFY，原地跑全部日检。SAME 与 REVERIFY 都不得重启。正常自动任务在完整 GREEN 后可晋升，人工只读复测无权晋升。不同版本与经单独核准的首次 dirty 基线走 CHANGE，其他身份不符或未知漂移一律 BLOCKED。

### SC-03 保全与恢复边界（TQ-03、04、09）

旧栈服务期间在独立目录构建，不覆盖运行目录、主机配置、密钥、数据或旧镜像标签。只使用冻结的受审宿主控制程序，不从候选加载有宿主权限的 hook、清场或判定规则。保留实际旧镜像 ID、可恢复镜像、渲染配置的脱敏指纹、挂载源与权限、入口映射和外部依赖版本。首次旧栈须通过可达、数据、权限和恢复性检查，作为单独的初始恢复点，不能声明其为干净 main。

切换前完成加密预备份、恢复演练与增量追平方案；新写冻结且在途操作有终态后，在旧服务停止的静止点封存最终一致快照，覆盖 SQLite 及 WAL、配置、授权、密钥引用、持久任务和外部依赖一致性。无法在预算内完成则恢复旧服务，不启动新版本。启动迁移、配置补写、异步任务和访问审计也属于写入。须证明旧程序能安全读写候选可能产生的状态、外部副作用可控、必要数据可核对。前向不可逆或兼容未知在停服前阻断。不得回灌旧快照覆盖新写入，外部数据库不自动恢复。无法证明安全时保全现场，隔离写入并人工处置。

### SC-04 排空与有限切换（TQ-05–07）

每日 02:00–03:30 为计划执行窗，只有实际切换段允许短暂停顿。先核准维护通知、入口写保护和管理旁路，防止已有直连绕过。无法安全阻止新写或不能从受控路径验证候选，不得停服。切换前最后一次复核旧身份、恢复点、宿主资源与截止时间。以首次影响用户的动作开始单调计时，排空、停止、快照、拉起和恢复都计入。沿用应用内部 20 秒排空与父进程 40 秒总预算，实际容器停止宽限至少 45 秒。首次存量容器也须显式保证停止等待。stop 触发内部排空，必须验证 ACK 及进程退出事实。超时强杀、写入终态不明或出现非预期退出均不得放行。

180 秒和 300 秒均从首次影响动作开始。默认候选 180 秒内通过最低恢复检查，至迟 300 秒恢复候选或旧版的完整服务，切换前须按 D、E、F 共预留至少 35 分钟，最晚 02:55 开始切换。按演练的回退上界预留恢复时间，早于 180 秒也应及时放弃候选。最低检查包括镜像与进程身份、三探针、数据与权限、真实业务页面、问数与连接恢复。恢复入口后从原访问路径验证读写入口策略已复原、合法读与重连，才结束计时。超限记 RED，持续恢复，不以计时到期停止救援。

### SC-05 503 与用户成功判据（TQ-07–11）

旧版、候选、回退版分别成窗，正常换版只允许对应计划启动事件。每窗核对容器启动时间、进程代次、退出与重启计数、OOM、事件循环和相同时间轴的网关与直连。切换期从门控前至少 30 秒到恢复后至少 60 秒逐秒采样，稳态工作负载期间持续采样。无探测、迟报或监控断档不得签发通过。排空期间仅允许预登记窗口、接口、原因、上限内可证明的受控拒绝，并单列用户可见中断。未知 HTML 502/503、非计划重启、错误授权、稳态超时不得被重试或探针绿掩盖。

候选最小检查通过后继续同实例全量页面、合法与受限 MCP、管理读同窗、只读对账、恢复观察。任何日检失败不得晋升。已开放写入后禁止无条件回切，按 SC-06 处置。受控专用账号、合成对象和真实拒绝均要核验，不以另一个身份代跑。

### SC-06 故障与中断恢复（TQ-06、09、12）

服务变更前将意图、epoch、旧/新身份和截止时间持久化，执行后读取真实状态并保存回执。定时、手动、故障恢复共用一把主机锁。断电或强杀后先核对实例数、镜像、挂载、进程和有无新写，再接续未完成动作。运行中旧版健康则保留，已启动的候选先验明再判，零实例只按已确认的恢复决策启动一个。不可判定则隔离并报警。失锁旧执行器不得继续操作。

切换前失败不动旧版。已停旧版且尚未放开写入，候选失败时仅在数据安全已证明的情况下原地恢复旧镜像及匹配配置，最多一次，复验同一入口与同一数据。写入已放开后失败优先保全新写，禁止自动还原旧快照；对权限或完整性风险立即收紧受影响入口并报警。凡已发起回退，本轮均记 RED，缺证原因及实际恢复状态另列。未关闭故障冻结后续自动变更，保留每日只读诊断，解除需记录负责人、处置证据和验收。

### SC-07 报告与身份（TQ-13–15）

提交事实分列 targetSha、before、candidate、serving、lastAccepted。日报必须回答今天尝试了什么、现在运行什么、是否发生停顿和 503、用户能否完成业务、与昨日相比哪些项目退化。依 [Plan](../plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md) 的唯一判定表。证据脱敏、清场及实际服务核验完成前不能发布 GREEN。缺报由独立观察器生成漏跑记录。

### SC-08 出口与发布取证（TQ-16）

七个连续自然日自动执行，均有完整到期检查与可复核终态，按 UAT 定义签收。每日验证采用 mip local，保留同输入升级前后 MCP 计时、调用数、错误及真值。候选本身的高风险 MIP、规模回归及正式发布条件独立执行。单实例不承载破坏性专项或 L3 写副本，另有合格环境前记 BLOCKED 或 NOT RUN。

## 核心流程（伪代码）

```text
if not acquireHostLock(): return recordConflictOnly()
try:
    if not reconcileOutstandingIntent(): return isolateAndAlert()
    old = attestSoleServiceAndRecoveryPoint()
    if manualReadOnly: return observeWithoutPromotion(old)
    for attempt in [1, 2]:
        target = freezeTrustedRemoteMain()
        mode = classify(old, target)
        if mode in [SAME, REVERIFY]: return observeWithoutRestart(old)
        if mode != CHANGE or not eligible(target): return blockWithOldLive()
        candidate = buildAndVerifyOffline(target)
        requireCompatibleAndReversible(old, candidate)
        if mainStillMatches(target): break
        discardCandidateReference()
        if attempt == 2: return blockWithOldLive()
    requireFreshBudgetIdentityAndCI()
    journalBeforeEachEffectAndReconcileAfter()
    if not fenceWritesThenStopAndVerifyDrainOfOld(): return reconcileOrEscalate()
    if not sealRecoveryPoint(): return recoverOldOnceIfSafeOrEscalate()
    if not startAndVerifyMinimum(candidate): return recoverOldOnceIfSafeOrEscalate()
    if not recheckCIForFrozenTarget(target): return recoverOldOnceIfSafeOrEscalate()
    if not reopenAndConfirmEntry(): return protectNewWritesAndEscalate()
    observeSteadyState(candidate)
finally:
    reconcileWithoutBlindRestart()
    redactAndCleanOnlyOwnedTemporaryFiles()
    finalizeVerdictAndServingIdentityAtomically()
    if verifiedGreen and not manualReadOnly: advanceAcceptedPointer()
    releaseHostLock()
```

## 交互合同豁免

- 原因：只涉及宿主执行与验收编排，不改变用户可见 WebUI 表面。
- 不改变：导航、路由、术语或用户控件。日测仍要求真实前台浏览器和 API 分列。

## 2026-12-27 升级保障验收进展

[三项保障 CR 与实测](../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/guard-integration/report.md) 记录本机和腾讯云隔离联测、旧服务 503 及预检阻断。S3，实际切换未执行，完整 UAT NOT RUN。

[三项 P0 复验](../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/p0-gates/report.md) 含审计查询对照、写入适配和异机恢复校验。实际写入接入、恢复介质与旧版业务仍未通过，未停服。

[首次接入与大表复验](../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/first-entry/report.md) 记录三线并行授权和后续保留旧服务的决定。只读检查包已安装，真实写入覆盖和独立恢复仍阻断。隔离复现旧版排队 503，主干合成复测通过。S3，未切换，完整 UAT NOT RUN。

[四路写入与超时复核](../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/write-paths/report.md) 记录委托人批准并行接入和复验、保留腾讯云旧服务。四路选定事务的隔离验证通过，未证明全站无旁路。主干月窗在资源争用下复现 8 秒级 503。S3，现场升级 BLOCKED，完整 UAT NOT RUN。
