# REQ-0327 单实例宿主控制器

[实施计划](../../../docs/plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md) · [验收合同](../../../docs/qa/uat/suites/req0327-tencent-daily-qa/cases.md)

## 安装与操作边界

仅适用已完成独立审查的 Linux 宿主安装。命令行从固定位置加载，禁止把分支 checkout、容器应用目录或上传的候选挂到控制器路径。root 专用目录权限 0700，普通策略和密钥文件 0600。宿主依赖包括 Python 3.9+、cryptography 42+、Docker Compose v2+ 与本机 default context。先在隔离树运行下列合同测试。

```sh
python3 -B scripts/qa/daily/test_host.py -v
```

- /opt/lucy-daily 存放可信控制器、恢复验证器、备份和写闸模块。观察者独立部署并持有签名私钥。控制器只读 /etc/lucy-daily/observer.pub 的原始 32 字节公钥、backup.key 的 32 字节归档密钥与策略。禁止将宿主密钥注入候选。
- /var/lib/lucy-daily 为持久化控制根。预置独立加密 scratch、已接入所有写者的 fence 账本、可用恢复介质与足够空间。不能用测试密钥、合成探针或空账本授权真实变更。
- 宿主维护通知、值守、时窗、主机锁、受控旁路、外部依赖一致性、可恢复的旧镜像和已审目标镜像、独立只读快照、全入口写保护、独立签名观察与事故通知均须先验证。缺任何条件时停止。控制器不自动安装或修改系统服务、防火墙、网关和写入方，不提供内置信任豁免。旧程序未接入写闸时不能升级。
- 仅允许固定宿主程序 `python3 -I -B /opt/lucy-daily/host.py inspect` 查询当前部署与最近阶段。`reconcile` 只比对持久意图与 Docker 事实。`apply` 由已获授权的可信调度者在批准时窗内调用。`recover` 仅由值守恢复者按下文处理。下文全部操作共用同一个 lock。宿主命令完成不代表日检 GREEN。

## v0.5 调度与离线复核

固定入口为受审安装的 `python3 -I -B /opt/lucy-daily/host.py <action>`。同时安装同批审查的 scheduling.py、回放模块和冻结输入。没有默认许可，不提供安装或启用定时器的命令。仅在另获启用授权后由受管调度者于上海时间 02:00 触发 timer，不补跑。apply、correct、timer 仅在 02:00 至 03:30 维护窗口内运行，首次影响不晚于 02:55:00，另须满足许可时窗、剩余预算与见证。人工只读按批准时窗执行。

| action | 权限与结果 |
|---|---|
| readonly | 先分流，仅做身份、事务和未决写核验、获准的只读观察和本地留证。零实例、在途意图或未决写立即交接，不恢复、不改交易、不晋升。 |
| apply、timer | 分别绑定单次人工和已启用的定时许可。主干、CI、受审镜像、旧实例与合格记录一致走 SAME，仅缺合格记录走 REVERIFY。两者原地观察。只有不同提交或经单批的首次 dirty 基线进入 CHANGE。冻结时须明确授权 diagnostics 才能降为 DIAGNOSTIC，不排队补换。 |
| correct | 仅人工一次，须同时绑定活动故障及隔离修复证明。重取新目标时旧许可立即失效。 |
| inspect、reconcile、recover | 分别用于查询、核对与独立值守恢复。前两者禁止修复，后者仅接续原意图，不能重放换版。 |

受保护的 /etc/lucy-daily/dispatch.json 由独立授权者提供。recover 使用独立的 recovery-dispatch.json。缺失、撤销或不匹配即拒绝。授权文件由宿主 root 控制，授权管理方需原子替换或移除，禁止来自候选或命令行。字段如下。

- enabled 必须为真，timerEnabled 仅对 timer 为真。action、instance、epoch、runId、正整数 attempt、policySha256 绑定本次和整份 policy.json 的规范摘要。startMs 含起点，endMs 不含终点，均为 Unix 毫秒。incident 为有效故障号或 null。诊断需 diagnostics 为真。
- correct 还必须有 target、image、proofSha256。签名 attest 中的 correction 须匹配许可的实例、故障、runId、attempt、目标、镜像与证明摘要，并确认 reproduced、fixed、isolated、approved。无故障应答必须有 incident=null、noFreeze=true，故障时须为同一编号且 noFreeze=false。不得通过伪造无故障绕开纠正。恢复后 RED 的解冻材料 closure 绑定 failedRunId、incident、owner、fixSha、regressionSha256、continuitySha256 与 decision=released。恢复许可另需 originalGrantSha256 和原 attempt。
- 首次访问实例前先做本地授权和判定器自检，持独占锁后写 dispatch 意图并刷盘。一次性任务按 runId 消费，timer 按上海日期消费。未完成也不重发。现场动作前重读授权，候选准备后再查主干、同一故障、证明与冷样本。CI 漂移阻断旧候选，受信取源端在原窗口最多重建一次，必须重新绑定策略、许可与证明。失锁或意图不明交值守，不自动重试。

### CHANGE 的签名冷启动证据

attest 中 profile 精确包含 bindDeltaBytes、walBytes、sqliteVersion、rowClass、missingIndexes、migrationsHash、ktxReindex、limitsHash。站点见证者独立核对数据档、资源与迁移清单。cold 绑定 profileSha256、target、image、rehearsal 及 rollbackMeasuredMs，要求 isolated 与 emptyCache 均为真。upperMs 为同一隔离冷演练的保守上界时间轴，各阶段用相对首次影响的毫秒区间表示。fence、drain、stop、sync、recreate 顺序执行，indexes、ktx、webui、mcp 可并行，全部结束后才是 minimum、open。缺索引时 indexes 必须有正耗时，未知档、热缓存及过期证明不得顶替。

放弃线取 180000 与 300000 减 rollbackUpperMs 及 marginMs 两者中较小值。按首次影响的单调时钟重估，最低验证须严格早于放弃线，完整入口恢复最晚 300000 毫秒。开闸后观察失败保留 RED 和已放写事实，不自动回退。观察回执、首败与业务恢复仍须独立验证。

离线执行 `python3 -B scripts/qa/daily/test_scheduling.py -v`。测试使用临时账本、假时钟、假 Compose 和假见证，覆盖许可、撤销、冻结、恢复及冷样本边界。测试结果不证明已部署调度、已取得现场授权、实机冷演练达标或完成真实回归。

## 策略和制品

`/etc/lucy-daily/policy.json`通过受保护渠道逐轮配置。epoch 是递增整数，runId 使用字母、数字、下划线与连字符。target 是经独立验证的 main 40 位提交 SHA。instance 是逻辑实例摘要，oldContainer 是在服容器完整 ID。oldImage、candidateImage 为不可变本地 amd64 镜像 ID 去除 sha256 前缀。config 是原两份 Compose 配置按 config --format json 输出解析后经 restore_guard.encoded 计算的 SHA-256。mounts、external、rehearsal、timing 使用 restore_guard.validate_policy 的字段约定。collectorSha256 来自独立审查的站点采集器。策略不能携带宿主脚本或命令行。

6B 追加两个受 `restore_guard.validate_policy` 校验并绑定 anchor 身份的策略字段：

- `minimumReadAllowlist`：`{"methodPaths":[{"method":"GET|POST","path":"/..."}],"mcpMethods":["initialize","notifications/initialized","ping","tools/list"]}`。路径不得含查询串、`..` 或非 ASCII；`mcpMethods` 只能是这四个值。关闸时 `Fence` 以它决定 `read` 应答，`open()` 的 `minimum` 事实必须给出 `facts.minimumRead`（HTTP 条目与 `POST /mcp` + `mcpMethod` 条目），且全部落在该清单内并分别覆盖 HTTP/MCP 两类（清单非空时）。清单外的请求在关闸期保持 503。
- `facts.minimumRead` 由 `checks` provider 随 6B 同步产出；`site_preflight.py` 会探测其 `{"op":"capabilities","role":"checks"}` 是否含 `minimumRead`。若 provider 过旧，`host.open()` 报 `checks-provider-too-old`（区别于路径越线的 `minimum-read`）。只读探针的 access log 写入被显式跳过并带 `x-lucy-read-only-probe: omitted` 标记。
- `requiredMigrationManifests`：sha256 列表。关闸期候选经 `background.sock` 申请对应迁移租约并在开闸前提交终态；`reopen(policy)` 要求每项 completed 且无 pending，缺失/失败/策略漂移均阻断。
- 当前候选迁移清单摘要由 `scripts/qa/daily/migration-manifest.json` 固定为 `sha256(steps 以 LF 拼接)`，宿主策略须显式列出该摘要；候选启动经 `withDailyMigration` 申请租约，应用侧只读白名单见 `webui/server/runtime/daily-read-allowlist.json`。
- 回退前提：`minimum` 需要被验镜像在关闸期提供受控只读准入（HTTP 页面/API 与 MCP 只读方法）。若回退目标是尚未包含 6B 只读准入的旧镜像，`open()` 的 `minimum` 无法通过；首次启用 6B 日测前须先确认旧版具备该能力，或由新一轮策略显式处置，禁止在关闸期为回退提前放写。

每个镜像需要一份固定的 /etc/lucy-daily/镜像ID.json，内容只允许 services.lucy.image 等于 sha256 加冒号及完整镜像 ID，services.lucy.stop_grace_period 等于约定宽限秒数加 s。独立核对原项目、/home/ubuntu/lucy 工作目录、docker-compose.yml 和 deploy/compose/docker-compose.customer-config.yml 的顺序、镜像和渲染差异。旧容器 stop 必须显式传 timeout，父进程和 WebUI 排空、退出码、无强杀与零实例另验。仅对原服务执行不构建、不拉取、不替换依赖的重建。旧版恢复只换程序与已核配置，不回灌数据。

## 证据协议

`/run/lucy-daily/observer.sock`逐请求使用本机 Unix stream，单行 JSON、最多 1 MiB，序列化由 restore_guard.encoded 定义。请求字段为 op、nonce、policy（策略摘要）及 context（含 runId、epoch）。应答 body 包含请求摘要 request、issued 与 expires 毫秒、ok 及 facts，signature 是 Ed25519 对 PREFIX 与规范化 body 拼接签名的标准 Base64。每次新随机数，拒绝过期、串轮、缺失或重放。站点采集器必须独立量测，不得将调用方主张回显为事实。

| op | 主控验证 |
|---|---|
| ci | 仓库、main、Lucy CI 文件、提交、触发类型、历史处置、runId、attempt、scope、selected 与 required。用实际矩阵作业名比对四档全集。开闸前只按已冻结的目标复验。若停服前主干漂移立即阻断，由受信取源端另轮重取。 |
| attest、maintenance | 初始身份、审批、可信干净制品、CI 资格、窗口、旁路、监护、恢复能力和全部写入路径。不能仅按镜像标签或 dirty 标记判断。 |
| snapshot、probe、guard | 冻结源策略和 source 绝对路径、实际无副作用探针、签名证明。主控调用 backup.create 和 Fence，核对增量基线、签名内外两层、现场写闸与实际时钟。 |
| effect、minimum、entry | 动作前独立核对授权、唯一性、孤儿命令及写入保护，开闸前核对身份、页面、权限、数据、问数和重连，开闸后从原入口复验。 |
| rollback、recovery、observe | 独立复核数据可逆性、未放写、停止证据、值守授权，或同版日检。完整字段参见 host.py。 |

## 失败与交接

持久 ledger 为 transaction.json。控制器在动作前刷盘意图，随后核实实际状态并写回执。持锁子命令继承同一描述符，独立调用者不可并发接管。下一轮留存前一份记录。恢复点留存、保护、外部处置与到期清理归站点保管方。

- 无在途动作的 SAME、REVERIFY 不重启。CHANGE 仅说明动作完成。切换后实栈验收、证据脱敏、清场与晋升另行决定。
- 确认关闸后出错且旧程序仍在时先验证旧版再恢复入口。停止后封存失败或候选最低检查失败，仅在独立证明数据安全且未写入后允许一次回退。恢复旧程序也记 RED 并冻结下一轮。
- recover 只接管同一 boot、相同策略与完全匹配实际身份的 fenced、stop-done、snapshot-intent、snapshot-done 或 start-done 状态。必须拿到独立恢复许可，禁止计时器自动放写。无法判明 docker 命令终态、重复回退、开闸后失败、系统重启或人工停机时，不盲发命令。ISOLATE-AND-ALERT 交独立守护和值守人员，先核实旧命令、写入、进程和快照，保留现场。
- 现场与独立恢复证明缺失时不得据控制器测试签收真实切换。test_host.py 采用假控制面测状态机、故障与回执，未启动真实目标服务。

## 独立见证与预检

先执行 `python3 -I -B site_preflight.py`。仅核对约定位置的文件类型、属主和访问权限等元数据。返回 BLOCKED 时保留在服实例。INVENTORY_ONLY 也不授权停机。现场另须验收适配器来源、写入覆盖、独立只读快照、加密临时介质和恢复演练。不得为通过检查创建占位文件。

在受信任的独立安装中，`python3 -I -B /opt/lucy-daily/observer.py` 使用专用 0700 目录 /run/lucy-daily，核对 observer.key 与 observer.pub 的原始 Ed25519 密钥配对，仅允许本机 root 发送请求。控制器和观察者属于同一个受信宿主，进程分离不防御已失陷的 root。轮换策略后须重新核对并启动对应轮次的见证服务。若遗留套接字，先查明原进程与交易状态，禁止自动抢占。

固定执行文件 /opt/lucy-daily/site-collector 必须由站点独立提供、审查和固定摘要。通过标准输入接收上述请求，10 秒内输出单行 JSON。request 为规范请求摘要，at 为本次采集期间的 UTC Unix 毫秒，facts 为独立实测结果。guard 的 facts 是未签名的 restore_guard.check_receipt 正文，另含四路 coverage。见证端核对落盘策略、交易阶段、写闸、时间锚及实际停机区间，再签名。归档、恢复、维护窗口、CI 和外部副作用须从可信来源采集。不得让采集器将请求原样签回。snapshot 只引用已冻结、可验证的挂载，不在该调用中临时拷贝活库。

仓库提供采集器和写入适配接口，旧版站点仍须真正接入全部写入方。测试文件、临时目录、模拟器、SSH 登录权限和业务账号均不得代替上述信任来源。运行以下命令仅验证隔离合同。

```sh
python3 -B -m unittest discover -s scripts/qa/daily -v
```

## 预备份的异机恢复等待

当前站点采集器实现见 `site_collector.py`，受审安装固定命名为 `site-collector`。只读身份和日志检查可先用 `python3 -I -B site_collector.py --inspect`。安装和维护窗口仍需独立站点凭证、操作方、检查器和四条实际写入路径。预检必须区分文件存在、真实请求接入和应用恢复。

在可信策略 timing 里可设 restoreWaitMs。默认 0，最大 3,300,000 ms，现场剩余窗口和恢复预算另验。主控持锁并保持旧版开放。仅当采集器返回独立签名的 pendingRestore 为 true 且仅含一致的 archiveSha256 与 policySha256 时，才每五秒再次查询维护证明。等待限额从首次查询起算，使用同一启动周期的单调时钟。无回应、串轮、重启、超时、归档漂移或旧实例改变均阻断。完成后重新核验主干与 CI。实际恢复、传输与签发在独立受信恢复机执行，不能卡在单次见证 RPC 内。停服后没有此等待路径。

## v0.5 日报接口与本地验收

本版本仅交付代码、未启用的 [模板](templates/) 与本地验收。没有给任何主机派发。入口、备份、独立见证、授权签发与异机巡检分离，不能以本地工作树替代受审安装。

### 运行前

在固定安装目录加入 scheduling.py、replay.py、verdict.py、monitor.py 和 web-manifest.json。fixtures/ 下按 [历史目录](../../../docs/qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/) 原相对路径放 main-8443 全目录和 write-paths/turns-503.csv。自检固定 SHA-256、五段回放、日报正反例，失败不接触服务。策略必须提前冻结 monitorRounds（61–5400），覆盖整个观察窗口。授权与 main、镜像、冷启动和回退资格由受审的独立提供方给出。主干漂移只阻断本次，重建和重新绑定属于取源方职责。正式启用前，须由值守人验证冻结故障、策略生成、时钟、身份、独立介质及回执链。

### E → F

- [monitor](monitor.md) 两地采集，独立 checks 方执行 evaluate，保留原始配对证据。启动在影响用户之前，结束须覆盖业务、末次恢复及至少 60 秒观察。禁止把录制样本当作本轮数据。另用 [web](web.md) 在本轮代次的真实前台执行，故障由 guard 立即停止扩测。[faults](faults.md) 只验另案隔离回执。
- 沿用 site-checks.sock 签名协议。observe 的请求含 actual、mode、attempt，按策略、runId、epoch、attempt 幂等取结果。长任务在提供方独立执行，处理中仅返回 `{"pending":true}`，每轮应答均按新请求重新签发。控制器每两秒重读，最多 25 分钟。必须由提供方独立检查撤销和截止，不能靠轮询驱动第二次执行。
- 最终回执含 complete、generation、web（runWeb 输出）、monitor（evaluate 输出）、business。三部分均含 runId、整数 attempt、完整 sha、字符串 generation。business 另含 mode、result、startedMs、finishedMs、severity（none/P2/P1/P0）、firstFailure、ciFailure、ciPending、fluctuation，SHA-256 字段 sourceSha256、checksSha256、workloadSha256。指纹涵盖平台、工作负载、夹具和采集版本。CHANGE 另含 businessRecoveryMs。各独立证明按 [verdict.REQUIRED](verdict.py) 逐项给 PASS、FAIL 或 BLOCKED，原始身份、MCP、对账及日志的脱敏清单由 checksSha256 绑定，禁止仅签 complete。消息上限 1 MiB。
- 事务 CHANGE 仅描述实际切换。日报在宿主锁内先持久化 intent，最后生成四件套和 SHA256SUMS，daily.json 单独记录冻结、未完轮次及 lastAccepted。只读不晋升。冻结解除需带与上次失败 runId 对应的 closure。已登记故障的纠正许可另带 failedRunId，不因修复部署而自动解冻。手动与定时共用当天唯一 attempt，重跑换 runId。主机外的 [watchdog](watchdog.md) 只检查独立镜像和心跳。模板不含自动安装动作。
- 每日验收前仍需现场提供签名回执、前台浏览器、合法与拒绝身份、MCP、真实日志、备份与恢复资源、心跳镜像和告警值守。缺少这些依赖时只能做离线复核。

### 离线命令

在仓库根目录执行，临时 Unix 套接字与本地测试监听需可用。历史回放无需访问主机。

```sh
python3 -IB scripts/qa/daily/replay.py
python3 -B -m unittest discover -s scripts/qa/daily -p 'test_*.py'
node --test scripts/qa/daily/web.test.mjs
cd webui
./node_modules/.bin/vitest run server/__tests__/req0301-audit-trace-read-worker.test.ts server/__tests__/admin-audit-worker-permit.test.ts --maxWorkers=1 --no-file-parallelism
node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs --daily-month
```

最后一项仅用临时合成数据库和进程内 Fastify 注入，无远端目标参数。每个分支与访问类别使用同水位重建独立夹具。冷指新进程，热指同进程重复查询，未清理操作系统缓存。不能由此推断生产规模、鉴权或现场故障关闭。
