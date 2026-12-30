# REQ-0310 大目录问数、管理并发与索引切换的服务连续性 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.1 |
| 修订日期 | 2026-12-30 |
| 稳定 ID | REQ-0310 |
| 台账号 | 无 |
| 目标版本 | [v0.45.1 增补](../backlog/README.md#p0-0451) · P0 · LUCY-043 |
| 阶段 | S5 |
| 状态 | S5｜v1.1 功能合同已收口（4 GiB 日间 UAT PASS，≠ 可上线） |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2～4 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · 治理面 §4 · 治理面 §5 · 治理面 §6 · AR-02 · AR-05 |
| 设计章节 | [状态呈现](../../webui/docs/design-system/16-patterns-states.md) · [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1 并定稿。本轮开发授权已获得，含代码修复、验证与 CI，按实测逐项推进至 S5。未授权出包或生产部署。 |
| 终稿确权 | [四项终审与确认依据](../reviews/2026-12-30-v0451-contract-review.md) |
| 关联 | [需求正文](../backlog/entries/REQ-0310-runtime-stability.md) · [Plan](../plans/lucy-20261224-req0310-runtime-stability-plan.md) |
| 验收 | [套件](../qa/uat/suites/req0310-runtime-stability/suite.md) · [用例](../qa/uat/suites/req0310-runtime-stability/cases.md#upgrade-0451) · [夹具](../qa/uat/suites/req0310-runtime-stability/fixtures.md#upgrade-0451) · v1.1 · RS-00～13 + 日间 RS-14～16 · [2026-12-30 PASS](../qa/uat/suites/req0310-runtime-stability/runs/2026-12-30-req0310-s5-arm64/report.md)（8h 夜间与正式 MIP 归发布取证） |
| 历史判定 | v1.0 · v0.44.2 · S3，原开发授权与历史专项证据限原范围，RS-00～13 整套 NOT RUN |


**2026-12-30 稳定性增补**　S-M 研发验收使用 4 GiB。日间按原业务规模、权限、时延、恢复与审计要求逐项验收，完成后直接交接。REQ-0310 / RS-16 的[连续 8 小时混合负载](../qa/uat/suites/req0310-runtime-stability/cases.md#night-observation)另排夜间独立观察，不占用日间研发验收窗口。升级前分列复核日间结果与夜间证据，保留历史跑次及首败。夜间观察 NOT RUN，未授权云端部署。

## 产品取舍

任务：管理人员重建索引时，业务用户仍能读取已授权定义并继续问数，进程能区分负载停顿与受控排空。

取舍：复用 0316 的审计维护与保留进程机制、0319 的有界等待及 0317 的连续性判据。优先消除同步解析，禁止关闭监管、修改探针阈值或增加重放。

可验证结果：同代读源与查询结果等价，正向窗口 D4 零违约，故障注入按 D3 计时。若其余卡顿在禁用该热点的对照仍出现，保留失败并按阶段重新归因。

<a id="upgrade-0451"></a>

## v0.45.1 增量 · LUCY-043

大目录的同步解析可能阻塞主线程。共享索引切换与内层执行重载需要统一准入，并记录监管判据以区分停顿和排空。

本次沿用原需求和套件。下文旧版日期、版本、授权、跑次和排期仅作历史记录，未变的功能、约束与负控继续执行。当前范围以本节及头表为准。RS-00～13 与 RS-14～16 均须在同一候选验收，旧版通过不能抵扣；单项失败即阻断升级。

- **SC-14 单源读取**。读入完整文件集后以实读字节摘要、解析模式和格式版本校验复用资格。普通清单可命中常驻或已编译对象，配置和覆盖文件不得写入编译库。单文件 ≥128 KiB 未命中交现有受限 YAML Worker。小文件沿原路径，批量处理仍须让出事件循环。Worker 失败、队满或超时不能退回主线程同步解析大文件，旧 Worker 晚到事件不能结算新任务。前后文件集、内容摘要、发布代与当前授权均须重验。缓存只共享解析事实。
- **SC-15 切换**。持发布锁冻结受管模式与变化集，执行确认、等待队列完成和重载回执只用同一个判定。受管空变更也要核验。非受管空变更跳过。删除最后一个度量时该来源仍进入 changed，acceptedBySource 对应空数组，须读回同代空集。失去同代证明、读回失败或异常时不得放行旧定义。沿用 0319 队列上限 256 和取消规则，普通重载默认 4 秒。共享索引的两段屏障合计只给一次 40 秒入队预算。显式配置的 1～10 秒和更短在途重载截止优先，客户端超时仍算失败。排队不提前派发，唤醒按新代重做权限和来源校验，已派发或终态不明不重放。只阻断受影响范围，无法证明范围时保持原保护屏障。
- **SC-16 监管与恢复**。按启动批次和代际关联监管决定、心跳、终态及网关观测，保留预算拒绝、应用主动 503、网关 502/503 和工具失败的区别。复现期只记受控阶段、耗时、计数和关联号。缺栈不能用最后一个在途请求定责。拒绝预算时不得停活进程，真实连续故障仍遵循 0316 熔断与恢复。

### 增量判定流程

```text
needsReload = managedAtLock || changed.count > 0 || described.count > 0
executionSettlement = needsReload ? settleOnce() : undefined
settled = !needsReload || confirmedForThisGeneration(executionSettlement)
finishSwitch(settled ? ready : failed)  # 异常、取消走 failed，终态只写一次
return { triggeredExecutionReload: needsReload, executionSettlement }
```

**验收映射**　SC-14～16 依次对应 [RS-14～16](../qa/uat/suites/req0310-runtime-stability/cases.md#upgrade-0451)。mip linked。按实际改动核验。本项含共享准入、执行或全局热路径，须关联受影响的专项 MIP 实测。

## 闭口层级

- 层级：功能合同
- 本条承诺：约定负载内，单实例合法问询与管理读取可持续完成，单次异常退出后服务能安全恢复并留下可核对的记录。
- 本条出口：新增 SC-14～16 及 RS-14～16，与以下基线同验。SC-01 至 SC-13 的真实进程对照、观测负控、目录成本、混合场景校准、局部故障注入、权限负控、前台浏览器和受影响问询性能实测。
- 不在本条出口：三版本整包混合负载长测、整包升级与回退、正式发布性能和客户部署验证由补丁范围单负责。
- 上线关系：本条收口不表示可上线。

## 目标与证据限度

第九次进程更替期间有外部 HTML 502 和 503，应用同期没有记录 5xx。三次退出与相似查询序列同窗，也存在相同序列完整成功的反例。先将可重复故障与可重复资源异常分开，不能仅凭 RSS 斜率判定泄漏，不能用一条成功查询否定事故。单进程、单可写副本，不修改 KTX。

依据[架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §1，MCP v0.10-draft 保留工具注册与兼容面，权限 v1.0 保留完整授权分支、行域、字段与发送前复核，治理面 v1.1 沿用准入和预算归属。未新增协议、角色或跨代缓存。终审前复核总纲版本及 [ADR](../governance/arch-decisions.md)。

## D1 查询资源与异常隔离

1. 在相同输入下分段测量鉴权、可见源构建、查询护栏、执行、响应转换、授权复核、审计和释放。逐进程采 RSS、heapUsed、heap_size_limit、external、arrayBuffers、在途与租约数，容器独立采 memory.current、memory.events 及限额。缺字段记未知，禁止把重叠内存项相加。
2. 先以单变量实验定位放大点。优先消除同一请求内重复解析、重复复制和结算后残留引用。仅复用本请求的不可变输入，不把授权结论跨请求或跨策略代复用。未证实的模块不随包重写。
3. 沿用现有 Token、Agent、连接、全局与工作负载容量顺序及原截止时间。新分配须受现有字节、时间和并发预算约束。预算不足在派发前按既有容量语义拒绝，保留错误原因、可重试性和等待提示。禁止无界排队、降低结果上限、以压力为由跳过权限或返回半份成功。若需新增阈值，先给同负载分布、单位和负控，修订合同后实施。
4. 客户端断开时注销下游监听，向真实工作传播取消。上游尚未停稳时仍计占用。完成、拒绝、超时、取消及发送失败共用幂等清理点。释放前校验客户端仍可写、当前授权代及发送屏障，拒绝时不得外发受保护数据。保留审计最终状态，未知执行结果不得重放。
5. 分开测访问关系图、连接结构读取、差异计算及审计增强读，检查并发乘积、同步热点与任务退出。仅把实测热点移入已有受限执行设施。Worker 异常须收束到原任务，空闲及销毁竞态也要处理错误。不得吞主进程异常后继续接单。

## D2 异常与正常结束的证据

- 父进程在首次回收旧 PID 时保存真实 wait 状态，含主动替换、启动超时、意外退出和实例停止分支。意外退出先取状态再做替换决定。主动替换在发信号前按原规则检查预算，同一动作只计一次，停止不触发重启，禁止二次 wait 覆写。持久化启动批次、代际、PID、时间、动作及原因、原始状态、是否由父进程发送信号。仅凭 128+n 不判定内核杀进程，不明来源保留未知。
- 未捕获异常监视器使用预先准备的最小同步写，单条不超过 2 KiB，仅含时间、代际、事件来源、固定错误类别和关联标识。禁止序列化任意错误对象、消息和堆栈。保留默认异常退出行为，不写 cleanExit=true。正常排空仍使用原终止流程。原生崩溃及强杀依赖父进程，父子同时丢失时保留未知。
- 每代用独立记录，父进程事件与子进程事件分文件，按启动批次和代际关联，PID 只作辅助。父进程启动前生成批次标识传给子进程。旧版本缺字段时不猜测。按事件 ID 幂等并入现有诊断包，跨重启保留最近 32 代，单代新增持久化上限 64 KiB，临时文件原子替换、权限 0600。写失败不阻塞拉起，计数并输出固定降级标识。
- 沿用在途注册与响应结束钩子。对路由模板、方法、阶段、耗时及服务端生成的关联号做有界采样，最多 64 项，写入周期按现有心跳，另记溢出数及观测截止。缺少完成记录的请求标作状态未知。只允许原诊断权限读，禁写原始路径、外部请求头、凭据、原始 SQL、结果内容和客户标识。

## D3 恢复与重载

以外部单调钟记录故障注入时刻、父进程发现、预算决定、启动、监听、就绪、合法管理读及纯 MCP 实际成功。保留语义日志恢复、控制面收敛、审计库初始化和策略生效屏障。仅对实测耗时的非必要预热做可取消的限量延迟加载，首访照常验收。保留现有 30 分钟最多 3 次替换保护，禁止修改探针阈值或伪造就绪。

普通恢复在 KTX 身份不变、预算允许、依赖健康时测量。每秒并行探测，连续三轮 readyz、授权管理读和新会话合法纯 MCP 结果均符合真值，取这三轮首轮相对故障注入的耗时。10 个独立样本，中位数 ≤15 秒且每次 ≤30 秒。未恢复按失败计，禁止以新进程启动时间重置起点。冷却、依赖失效、不可决恢复单列，须拒绝不安全写入、披露原因，并在条件消除后重测恢复。

执行层重载与意外退出分开。保留 HWS-07 既有等待和执行层重载拒绝语义。已确认未派发的连接重建按服务端提示或 3、10、30 秒有界退避并加入抖动，仅重建连接。已派发、结果不明或有副作用的调用均不得自动补发。第三方客户端仅验证协议与手动重连路径。

## D4 连续性与错误归属

正向窗口从负载开始前取基准，覆盖预热、实测、排空和延迟事件核对。processRunId、心跳 pid、startedAt 与监管代际保持不变。新增 unclean_exit_detected、OOM kill、计划外退出、网关或应用任意 HTTP 5xx、连接重置、超时、合法请求拒绝、工具错误及错误结果均为零。HTTP 200 仍核对业务语义。独立采样网关和直连，核对真实管理读与纯 MCP。容器存活、单个健康端点或应用日志无错均不足以判定。

压力拒绝、撤权、断连、Worker 故障、重载、退出与保护拒绝各设单独负控。事前限定请求、时段、目标、错误类别及次数，逐条对账。未发生预期行为也失败。不得豁免整个时间段，正向样本不扣除失败或用重试覆盖首败。已见违约判 FAIL，证据缺失且无已知违约判 BLOCKED。

## D5 普通问数的目录成本与授权

沿实际 lucy_query 记录授权证明状态、护栏决策与回退原因，区分目录遍历、文件读取、解析、命中、并发合并、淘汰、按权限过滤和组装。严格路径可能复用文件解析结果。只有同指纹单变量实验证实放大且不损害正确性才改动。不得以跳过证明、延长缓存有效期、跨身份共享可见集合或放宽失效检查换取性能。修改、删除、撤权和证明失效时必须重新校验，不得沿用旧授权或输出越权数据。

## D6 同栈混合场景

在同一隔离栈同时加载大目录、百万审计、慢元数据与真实代理。分别校验已证明、保护阻断两种初态和独立的零变更重建场景。保护态允许的业务必须成功，受保护明细按原规则阻断且无派发。各臂独立记录初态、运行中和终态，禁止先重建洗掉未证明条件。功能出口验证夹具、负载和判定器有效，整包时长、异地实测与发布约束见[范围单](../releases/v0.44.2-scope.md)。

## 核心流程（伪代码）

```text
onRequest:
  registerBounded(serverId, routeTemplate, generation)
  try:
    authenticate and apply existing authorization, guard and reload rules
    if denied or no budget: finalize denial and return existing error before dispatch
    acquire existing leases, dispatch once under original deadline
    on disconnect: detach downstream and request cancellation
    on result: recheck policy at existing send barrier, deny stale scope
    finalize audit and response through existing commit path
  finally:
    attach exactly-once release to actual work settlement, or release now if never dispatched
    end request observation once, preserve unfinished work accounting

onFatal: syncMinimalRecordBestEffort(), preserve default termination
onChildExit:
  capture first wait status once, persist generation outcome best effort
  if stopping: stop without replacement
  if dependency changed or budget denied: retain existing protection and explain
  else: start one successor, run mandatory recovery gates before admission
  if gates fail: remain unavailable for unsafe work, report reason
  correlate prior heartbeat and evidence, preserve unknowns, measure real recovery
```

## 验收标准

| 编号 | 必须成立的结果 | 用例 |
|---|---|---|
| SC-01 | 合成八笔查询多轮完整返回，无意外退出、超时、隐式截断或业务结果漂移 | RS-01 |
| SC-02 | 取消、超时与发送失败均无租约泄漏或过早归还，稳态内存达标 | RS-02 |
| SC-03 | 过载有界、拒绝与合法恢复可核对，撤权后不泄漏 | RS-03 |
| SC-04 | 管理读取及 Worker 失败不拖垮探针、问数和无关页面 | RS-04 |
| SC-05 | 正常停止、未捕获异常、强杀及主动替换能区分，有缺口明确记未知 | RS-05 |
| SC-06 | 重启及诊断异常下记录有界、权限正确、幂等、脱敏 | RS-06 |
| SC-07 | 普通恢复达到 D3 的双阈值，合法客户端确实恢复 | RS-07 |
| SC-08 | 冷却与恢复屏障不可绕过，不重复写、不重复拉起 | RS-08 |
| SC-09 | 重载期拒绝和连接恢复符合原协议，调用不重复执行 | RS-09 |
| SC-10 | 受影响高风险问询通过专项 MIP，前台与 API 计时分列 | RS-10 |
| SC-11 | 双路径采样能发现容器内换代及业务失败，正向窗口满足 D4，预期错误逐笔匹配 | RS-11 |
| SC-12 | 普通问数在四档目录下成本可归因，冷、热、并发及失效时真值与授权正确 | RS-12 |
| SC-13 | 已证明、保护阻断和重建三臂完成同栈混合校准，负载、初态及证据可核对 | RS-13 |

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 周期问数会中断 | 合法请求连续完成，纯 MCP 可独立恢复 | ↑ | SC-01、03、09、11、12 | — |
| P2 治理方 | 管理读与问数同时受阻 | 重读隔离，既有授权与语义规则保留 | P2·权限授权面 ↑／P2·语义口径面 ＝ | SC-03、04、08、12、13 | — |
| P3 运维方 | 异常无退出状态且恢复时点不清 | 可关联跨代记录并度量恢复 | P3·运行观察面 ↑／P3·交付运维面 ↑ | SC-05 至 08、11、13 | — |
| P4 管理层 | 现有报表依赖服务可用性 | 结果及指标口径保持 | ＝ | SC-01、10 | — |

## 交互合同豁免

- 原因：服务端修复，不改变用户可见 WebUI 表面。
- 不改变：导航、页面结构、交互和术语。原有页面仍以真实浏览器验证。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: None

## 夹具与证据

局部故障最小档 lean，规模复现最低 scale，复用现有数据卷的隔离副本。详见[夹具](../qa/uat/suites/req0310-runtime-stability/fixtures.md)。缺复现或等价因果证据时保持调查中，不以新日志或单次冒烟收口。
