# REQ-0289 · Kimi CLI 独立验收意见

**FAIL** · [复核报告](report.md) · [请求](requests.csv) · [守护](supervisor.csv) · [运行日志](runtime.txt)

以下保留 Kimi CLI 2.10.2 在追加重启测试前的独立意见，移除过程提示并整理缩进。原始输出 SHA-256 为 `0d2e89184f39a57ff9e8cdaf9c5ad319a918f38f3850c3d5118bcfee16e4f1e9`。文中日志名沿用执行时的临时文件名。functional、add、vitest 汇入 [functional.txt](functional.txt)，big、bigfail、recheck 的关键记录见 [scope.txt](scope.txt) 和 [requests.csv](requests.csv)。bench、split、watch 和 live 依次对应 [阶段测量](bench.csv)、[拆测](split.csv)、[守护状态](supervisor.csv)和[独立探针](live.csv)。

**Codex 复核注**　首屏导出于 10:49:23.019 UTC 完成，第三次探测失败落盘在此后 657 ms。能确定守护满足替换条件和准入关闭，不能仅凭探测超时和微基准证明进程内某个函数占用了该次请求的全部阻塞时间。没有直接捕获首次 TERM 时刻、GC 或 KTX 全程运行剖面，关于这些细节的推断仅作线索。SQL 复算脚本只验证成功响应和期望集，退出状态不作为全量通过信号。后续方案未授权。

---

基线 `680d0cb1`（`webui/server` 只读挂载入容器；容器内 entrypoint 与监督器 SHA-256 同当前工作区一致：`c5585252…`、`b6d0ecf4…`）。守护阈值未放宽（`STALL_INTERVALS=3`、探针超时 1s、周期 2s、TERM 后 5s 升 KILL）。**SC-04 必测中途失败，且 104,978 规模触发 WebUI 两次被替换，不能判功能闭口或升 S5。**

### 各 SC 实测
- **SC-01：通过。** 正常态三端点双模式 200/`complete`；投影滞后 409 `RECONCILIATION_PROJECTION_NOT_COVERED`（诊断 200），缺整列 409 `RECONCILIATION_LEDGER_SEQ_UNAVAILABLE`（`ledger_seq_unavailable`→`contact_governance`），三类证明故障及单行 `ledger_seq=NULL` 均 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（`base_facts`/`revisions`/`relations` 及派生 `aggregates`），整列缺失与单行缺值未混用。`add.log` 末行 `assertion_failures []`，已断言 `covers` 全键、`covers.course`（`complete`/`diagnostic`）、计数、next.action 与脱敏；聚合维只能随上游派生失败（`audit-as-of-proof.ts:296-300`）。恢复后 200。
- **SC-02：105 小集通过。** `usage` 与 `closure_v1` 各 50/50/5 三页，前两页 `partial_page`/`count=55`、末页 5 条 `complete`；页间插入 S 后新记录不混入（旧链 105 对独立 SQL 一致，新读 106）；S/快照/规则冻结，改筛选、坏游标 400。CSV sha256/行数、八桶闭合、表三元组分离、`unknown`+`not_collected`、公式转义（CSV 含 `'=evil`）、manifest 顶层 `relationKeys`（`reconciliation-closure-pack.ts:574`）及脱敏均通过。
- **SC-03：部分通过、未闭环。** 未登录 401；meta-audit 故障三端点 complete/diagnostic 均 503 `RECONCILIATION_READ_REFUSED`、恢复 200（`add.log:37-48`）；非法 pack 400；跨 actor/换筛选/篡改游标 400；禁用账号后旧会话续读 401、合法新读 200；事实表与配置哈希不变。**未证实项**：真正无权限身份被拒未覆盖（新建 `operator` 首读为 200，`functional.log:52`）；撤权用「禁用账号→401」替代纯权限收回；上下文失效未测重启后旧游标重放（进程随机 HMAC 密钥使重启必失效，`reconciliation-page.ts:6,23-34`），代码也无 TTL 过期机制。
- **SC-04：FAIL。** 168h、104,978 条首屏 `usage`（3103ms）与 `export`（8074ms）均 200、`50/104978`、`partial_page`、`asOfProof.ok=true`，S=103、快照一致、首 50 键哈希对独立 SQL 一致，四维首屏汇总/CSV 断言通过。第 2 页 `usage`（limit=500）200 且键哈希对 SQL 一致后，**第 2 页 export 返回 503 `SERVICE_DRAINING`**（期望 200），`result=1`，未到达全量键集核对与末页 `complete`。注入 1 行 NULL `ledger_seq` 后 `usage`/`export` 正式读取 409 拒绝（`bigfail.log`）符合预期。另：`recheck.log` 的「SQL match」和 `independent.py` 退出 0 **不能当通过**——前者对非 200 行 `continue`，后者 `digest(ids) in big` 命中了首屏行里打印的全量哈希。
- **SC-05：本次定向范围通过。** 旧五类 CSV 文件名/sha256/行数与三端点正常；定向 vitest **17 文件 251 用例全过**；133 条完整性日志仅含允许的 10 个键、`extra keys []`、`SQLITE_FULL 0`（实现仅记录脱敏枚举/水位，`audit-reconciliation-routes.ts:136-151`）；无第二事实源。

### 首败时间线与机制
- **首败**：10:49:28.821Z 发起第 2 页 export，31ms 后于 10:49:28.852Z 收 503 `SERVICE_DRAINING`（`big.log:13`，断言失败于 `ram-end-paired.mjs:60,94`）。此前的首次活性异常是 10:49:19.675Z 落盘的首个探针失败（`watch.log:36`）。
- gen1：10:49:14.945–23.019Z 的首屏 closure export 期间，状态文件 `probeFinished` 尾部分别于 **19.675、21.753、23.676** 变为 `…110`、`…100`、`…000`，满足连续 3 次不可调度（`eventLoopUnschedulableConfirmed`，`authorization-write-liveness.ts:695`），`replaceRecommended` 触发 `confirmed_stall` 替换（`webui-replace-supervisor.ts:101-110`）。替换先 TERM 使 gen1 进入 DRAIN，故 23.027Z 已受理的第 2 页 usage 于 28.820Z 正常完成，紧随的 export 被拒 503。gen1 未在 TERM 宽限内退出，被监督者 **KILL**：10:49:32.645Z `status=137 parentSignal=KILL`；10:49:32.666Z 拉起 gen2（`status.log:1-2`）。
- gen2：`control.log`（`live.mjs` 顺序压测）依次发出 usage 3178ms、export **8441ms**、usage 3128ms、export 在 104ms 后 `TypeError`。独立探针 `live.log` 同步记录 6 次 `TimeoutError`，守护 `probeFinished` 于 **10:50:14.866、16.906、18.990Z** 连续三次为 0（`watch.log:57-59`）。gen2 收到 TERM 后于 **10:50:21.677Z `status=0`** 退出，gen3 于 21.688Z 启动；`live.log` 在 21.489–22.768Z 出现 12 次连接 `TypeError`，**10:50:25.367Z 起恢复 gen3 的 200**（后续孤立的单 0 探针未达 3 连，未再替换）。
- **代码根因**：分页只切输出，**每页都全量重算 104,978 行**（`audit-reconciliation-routes.ts:823,830-842,1055-1080`）。扫描段每 250 行让出（`:798`，`yield-slices.ts:13`），微基准 `max_slice_ms` 仅 9–26ms，扫描本身没问题；但扫描后的 `scan.finish()`→`projectAndProveSelection` **一次性同步执行**（`audit-reconciliation-routes.ts:579,776-800`、`reconciliation.ts:395-415`）。`split.log` 将其拆明：`projectAttributionAsOfS` 占 **3137/3586ms**，而 `proveExactAsOfS` 仅 **232/285ms**。前者在 `audit-as-of-proof.ts:380-440` 一次性浅拷贝 10.5 万个宽行对象、建 `byRow` Map，并按 500 一批（`sqlite-in-chunks.ts:7`）做两轮各 210 次 `IN` 查询，全程无让出。closure 随后 `buildClosureSummary` 又同步遍历全集 **1133–1233ms**（`reconciliation-closure-pack.ts:328-360`）。这些同步段远超 1s 探针预算，而 `/api/internal/liveness-progress` 虽走 fast-path，仍在同一主事件循环应答（`probe-fast-path.ts:49-55`、`docker-entrypoint.sh:1250`），遂连续超时触发替换。每次读取还会写 meta-audit 推进水位（`reconciliation-page.ts:51`），非游标请求 S 因而从 103 变到 107。

### 因果确认边界与排除项
- **可确认**：主循环真实阻塞导致探针超时（独立 `live.log` 同现超时，非守护状态误读）；守护按规则判 `unschedulableConfirmed` 并主动替换；503 来自替换 TERM 后的排干闸，而非业务证明或权限拒绝；重启还会使旧游标 HMAC 失效，客户端只能重开首页。
- **仍不能确认**：`projectAttributionAsOfS` 内部「对象克隆/Map/GC」与「420 次分块 SQL 准备执行」各自耗时占比（无更细剖面）；第 1 次守护在第 3 个 0 落盘（23.676Z）到 TERM 之间约数秒开销的精确分布（`status.log` 未收 TERM/KILL 行，TERM 时刻只能由 5s KILL 预算与 28.821Z 排干响应夹逼在约 27.6s）；仅加让出而不降总工作量后能否全量跑完 210 页未验证。
- **排除项**：排除 OOM——cgroup `memory.max=max`（无内存限额），前后 `memory.events` 的 `max/oom/oom_kill/oom_group_kill` 全 0，`memory.current` 峰值约 1.36GiB 呈 GC 锯齿，137 有明确 `parentSignal=KILL` 记录；排除磁盘/tmpfs 满——768M 仅用 136M→144M，`SQLITE_FULL 0`；排除探针接口自身慢或 KTX 故障——KTX 保留未动、探针只读内存计数；排除游标/证明逻辑错导致首败——首败响应是排干 503 且已完成页证明与 SQL 键哈希一致。

### 建议下一步与未覆盖项
1. 优先治理同步段而非调守护阈值：回放/证明与汇总按片让出（分片须在私有只读连接上，勿挂起共享连接事务，参照 `audit-reconciliation-routes.ts:774-800`）；`projectAttributionAsOfS` 只克隆/映射确有改写的行，削减全行 spread 与 `byRow` 分配，并压掉 500×420 次占位查询开销；同步切分 `buildClosureSummary`、排序及 usage 后处理。非 `closure_v1` 的旧 export 在 `:1226-1270` 仍是整段 `withFrozenAuditSnapshot` 无让出循环，须一并改造。
2. 修复后重新全量复验 SC-04：从首页跟游标跑完 104,978 双端点全量键集对独立 SQL、末页 `complete`、逐页 CSV/清单、多值资产逐成员明细归属；不得用首屏或 `recheck.log` 替代。
3. 补 SC-03 真无权限身份（403/401）、纯权限收回后续读拒绝、重启后旧游标重放 400；补旧五类 CSV 在 104,978 规模下的表现及进程内剖析 `projectAttributionAsOfS` 内部耗时。复验前需重新拉起已 `down` 的隔离栈（本意见纯只读得出，未改任何文件）。

—— Kimi 独立验收人

## Kimi CLI 追加复验 · 进程重启

补充结论：本栈单服务 lucy 重启后，usage 与 export 两个旧游标均返回 400 `RECONCILIATION_CURSOR_INVALID`；随后从首页重新拉取均返回 200、每页 50 条、总计 105 条，脚本报告 `restart check OK`。SC03 缺口复验通过。

此处补测仅涵盖进程重启。

```text
before restart next 200 50
before restart next 200 50
2026-12-24T11:00:38.474Z restart isolated service
2026-12-24T11:00:58.477Z usage old 400 RECONCILIATION_CURSOR_INVALID
2026-12-24T11:00:58.495Z export old 400 RECONCILIATION_CURSOR_INVALID
fresh first 200 50 105
fresh first 200 50 105
restart check OK
```
