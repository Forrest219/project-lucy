# REQ-0289 v0.6.1 路线 A · 隔离 Docker `lean`（2C/4Gi）SC-04 复测（retest6）

2026-12-26（上海） · **FAIL** · S4.2 · 候选 `e9483a87` · [用例](../../cases.md) · [夹具](../../fixtures.md) · [首败报告](../2026-12-26-req0289-v061-lean-2c4g/report.md) · [第一次复测](../2026-12-26-req0289-v061-lean-2c4g-retest/report.md) · [第二次复测](../2026-12-26-req0289-v061-lean-2c4g-retest2/report.md) · [第三次复测](../2026-12-26-req0289-v061-lean-2c4g-retest3/report.md) · [第四次复测](../2026-12-26-req0289-v061-lean-2c4g-retest4/report.md) · [第五次复测](../2026-12-26-req0289-v061-lean-2c4g-retest5/report.md)

**结论：FAIL。** 本轮在 `HEAD=e9483a87f0aea3b525e927ea5304e241007dc16a`（`perf(req0289): defer periodic diagnostic collector tick while reconciliation page is active`）上重建镜像，在保留卷 `lucy-req0289-uat-v061_lucy-uat-data` 与 2C/4Gi 硬限上执行 retest6。R0 全部 PASS（`/api/health status=ok`、`ktxRuntime.ready=true`，等待 4,036 ms），105 条小集双链、P0-1/P0-2、错误契约、纯 MCP 对照与日志脱敏也全部 PASS。

**修复已生效，但 SC-04 仍未通过**：

- 容器日志证实对账页在途期间周期性诊断收集被延期：干净复测全程 `collectorStartsDuringPage=0`、`collectorActivityDuringPage=0`；`usage-1` 前已在途的一个 `diagnostic-collector` 子进程于 05:13:30.749 被 SIGKILL 后，直至页面结束（05:15:10.78）前再无任何 `[diagnostic-collector] closed` 事件（页面结束后 05:15:20.962 才恢复，节律与空闲时每 10 s 一次一致）。页内 cgroup CPU 不再由诊断收集抢占，但读 Worker 仍触及 15 s 读事务预算。
- 干净复测中 `usage` 与 `closure_v1` 双链前 7 页 HTTP 200：`usage-1` 15,478.8 ms（`returned=50`、`totalMatched=100603`、`partial_page`、`pagination_more.count=100553`、`closureCursor` 非空、`asOfProof.ok=true`），`closure-1` 12,314.9 ms（`returned=50`、同 S/快照）；`usage-2..4` 与 `closure-2..3` 均 200。**第 8 页 `closure-4` 在 29,117.7 ms 后返回 HTTP 503 `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded`**，双链在此中断，未取得后续 4 页（`usage-5/6`、`closure-5/6`），50 + 5×500 = 2,550 条逐页核对与全量 CSV sha256/行数核对未完成。
- **夹具窗口漂移（额外阻断）**：保留卷大集写入时间最早桶为 `2026-12-19T02:17:14.568Z`（seed 时刻约 `2026-12-25T18:17:14.568Z`），当前墙钟滚动 `hours=168` 窗口起点 `2026-12-19T05:13:28.353Z` 已越过该桶，故首屏 `totalMatched=100603`，比任务基线的 `104,978` 少 **4,375** 条（恰好为最早桶行数）；`pagination_more.count` 为 `100553` 而非 `104928`。本次未重灌/篡改保留卷数据，如实记为「预期 104,978 未满足」。

其余轮内必测项通过：R0 全部核对项、105 条小集双链 50/50/5、SQL 预言与 CSV、P0-1 非 unknown 状态端口与八桶闭合、P0-2 `turnId` 回放筛选、400/401/409 契约、纯 MCP 对照（`initialize` + `tools/list` + `data_catalog_list`）、容器日志脱敏扫描、回归后 `/api/health` 与清场。其中 `closure-4` 失败前的 7 页仅验证了 HTTP 协议/分页状态，完整独立 SQL 逐页预言与 CSV 核对因链路中断未执行（不以预计算结果推断通过）。

## 候选身份、镜像与边界

| 项 | 实值 |
|---|---|
| 分支 / 提交 | `fix/req0289-v06-reconciliation` @ `e9483a87f0aea3b525e927ea5304e241007dc16a`（工作区干净；相对 `e0fe2a93` 改动 `webui/server/index.ts`） |
| `/api/version` | `lucyVersion=0.44.2`、`gitSha=e9483a87f0aea3b525e927ea5304e241007dc16a`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 镜像 | `project-lucy:req0289-v061-e9483a87`，镜像 ID `sha256:a25f08461ae5c622d01a084ca973c0c4efc58149dbc499311643940040629694`，ARM64，5,659,673,775 B（按 `HEAD=e9483a87` 重新 `compose build`） |
| 构建身份 | 容器内 `/app/BUILD_REVISION=e9483a87f0aea3b525e927ea5304e241007dc16a`；Node `v22.23.5` |
| Compose | 复用 `inbox/uat-req0289-compose.yml`（仅将忽略目录内 `LUCY_GIT_SHA` 与镜像 tag 更新为 `e9483a87`），项目名 `-p lucy-req0289-uat-v061`；`cpus: 2`、`mem_limit: 4g` 未变 |
| 数据卷 | 复用隔离卷 `lucy-req0289-uat-v061_lucy-uat-data`（清场后保留） |
| 容器资源 | `HostConfig.Memory=4294967296`、`HostConfig.NanoCpus=2000000000`（`CpuQuota/CpuPeriod=0`）；cgroup `memory.max=4294967296`、`cpu.max=200000 100000` |
| 运行平台 | 本机 macOS / Apple M4（arm64）/ OrbStack；仅用合成数据、未触碰客户数据、未出包；干净 SC-04 前宿主 load average `4.86 / 6.12 / 6.91`（10 核 / 16 GB，非独占） |

### 保留卷夹具完整性

启动前 R0 通过容器内只读检查确认保留卷夹具未被破坏：`anchor=5`、`small=105`、`smallWindow=105`、`big=104,978`（`access_log_total=105,113`、`synthetic=105,088`）；`ledger_seq` 列存在且无隐藏列；`asof_meta.baseline=0`；`security_projection_cursor=463`、`security.maxSeq=464`、`count=464`；审计/安全触发器均为 `[]`。未重灌数据、未改产品代码。

## R0 环境与候选核对

| 检查 | 实测 | 判定 |
|---|---|---|
| `/api/version` | 200；`gitSha=e9483a87f0aea3b525e927ea5304e241007dc16a`、`gitDirty=false`、`lucyVersion=0.44.2`、`ktx=0.16.0` | PASS |
| `/api/health` HTTP | HTTP 200，`status=ok`、`ktxRuntime.ready=true`、`status=ready`、`detail="status: ready"`，轮询等待 4,036 ms 就绪 | PASS |
| `/api/readyz` | HTTP 200 | PASS |
| HostConfig | `Memory=4294967296`、`NanoCpus=2000000000`（`CpuQuota=0/CpuPeriod=0`） | PASS |
| cgroup | `memory.max=4294967296`、`cpu.max=200000 100000` | PASS |
| 镜像构建身份 | `BUILD_REVISION=e9483a87f0aea3b525e927ea5304e241007dc16a`，与 `/api/version` 一致 | PASS |
| 账号 / 故障注入面 | owner 登录成功（`role=owner`）；`/api/admin/audit/test-faults` 200 | PASS |
| 审计库基线 | `ledger_seq` 存在、无隐藏列；`asof_meta.baseline=0`；`security_projection_cursor=463`、`security.maxSeq=464`、`count=464`；触发器 audit/security 均为 `[]` | PASS |
| 夹具计数 | `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978` | PASS |

## 修复验证：诊断收集延期与空闲 CPU

| 检查 | 实测 | 判定 |
|---|---|---|
| 一次性预打包产物 | 容器内 `/tmp/lucy-webui-supervisor-tick.mjs` 存在，6,078 B | PASS |
| R0 后空闲 CPU（5,008 ms） | `+1,748,007 µs` → **0.35 core**（2C 配额）；`nr_periods+44`、`nr_throttled+4`、`throttled_usec+1,252,425`；无 `tsx` 入口 tick 冷启 | PASS |
| 对账页在途期间诊断延期 | 干净 SC-04 全程 22 个已记录 `diagnostic_collect` op：`collectorStartsDuringPage=0`、`collectorActivityDuringPage=0`；`closesDuringPage=1`（pid 13138，请求开始前已在途，05:13:30.749 被 SIGKILL，`abortedClosesDuringPage=1`）；此后至页面结束 05:15:10.78 无任何 `[diagnostic-collector]` 关闭事件；页面结束后 05:15:20.962、05:15:30.986 恢复（每 10 s 节律） | PASS |

## SC-04 & Day-0 · 168h 104,978 条大集抽样对账

独立 SQL 预言预计算成功：`total=104,978`、`keys=104,978`、`tsRange=2026-12-19T02:17:14.568Z..2026-12-25T08:17:14.568Z`、四维汇总 `summaryRows=9`、`rowsDigest=7da5e2fe5038…`。所有大集请求**不启用瞬时重试**（`noRetry`），保留首次真实结果。

### 时间窗漂移（夹具前提偏差）

保留卷大集按 24 个时间桶写入，最早桶 `2026-12-19T02:17:14.568Z` 含 4,375 行。本次请求上下文为 `S=467`、时间窗 `2026-12-19T05:13:28.353Z..2026-12-26T05:13:28.353Z`；滚动 168h 窗口起点已晚于最早桶约 2h56m，因此实际命中 **100,603** 条（104,978 − 4,375），不是任务基线的 104,978 条。该偏差与产品实现无关，源于保留卷夹具 seed 时间（约 2026-12-25T18:17Z）已超过 168h 全量覆盖门槛（2026-12-26T02:17Z）；本轮未重灌或改动夹具。

### 逐页结果（干净复测）

| 序号 | 请求 | HTTP / 耗时 | 返回与校验摘要 | cgroup CPU / 节流 | 判定 |
|---|---|---|---|---|---|
| 1 | `usage?user=uat-big&hours=168&limit=50` 首屏 | **200** / 15,478.8 ms | `returned=50`、`complete=false`、`partial_page`、`totalMatched=100603`、`pagination_more.count=100553`、`closureCursor` 非空、`proofOk=true`、`S=467` | 28.31 CPU·s（约 1.83 core）；throttled 92/159 | 200 与协议形态 PASS；`totalMatched=104978` 期望 **FAIL** |
| 1 | `export?pack=closure_v1...&cursor=<closureCursor>` 首屏 | **200** / 12,314.9 ms | `returned=50`、`partial_page`、`totalMatched=100603`、同 `S=467`、同快照 | 20.00 CPU·s（约 1.62 core）；throttled 46/126 | PASS |
| 2 | `usage` 第 2 页（`limit=500`） | **200** / 11,747.2 ms | `partial_page`、`watermarkSeq=467` | 21.71 CPU·s；throttled 85/121 | PASS |
| 2 | `closure_v1` 第 2 页（`limit=500`） | **200** / 10,059.0 ms | `partial_page`、`watermarkSeq=467` | 15.92 CPU·s；throttled 35/103 | PASS |
| 3 | `usage` 第 3 页（`limit=500`） | **200** / 5,975.3 ms | `partial_page`、`watermarkSeq=467` | 9.38 CPU·s；throttled 15/62 | PASS |
| 3 | `closure_v1` 第 3 页（`limit=500`） | **200** / 7,107.0 ms | `partial_page`、`watermarkSeq=467` | 10.69 CPU·s；throttled 16/73 | PASS |
| 4 | `usage` 第 4 页（`limit=500`） | **200** / 7,415.8 ms | `partial_page`、`watermarkSeq=467` | 11.34 CPU·s；throttled 18/77 | PASS |
| 4 | `closure_v1` 第 4 页（`limit=500`） | **503** / 29,117.7 ms | `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded` | 53.86 CPU·s（约 1.85 core）；throttled 207/295（70%） | **FAIL** |

因 `closure-4` 503 链路中断，以下必测断言**未达成 / 未执行**（不伪造）：

- `usage` 首屏 `totalMatched=104978`、`pagination_more.count=104928`：**FAIL**（首屏 200，但实际 100,603/100,553，见时间窗漂移）；
- 双链各连续翻取 5 页（`limit=500`，覆盖首屏 50 + 5×500 = 2,550 条）：**未完成**（仅前 7 页 200，`usage-5/6`、`closure-5/6` 未请求）；
- 与独立 SQL 预言逐页核对键集/顺序、S/时间窗、四维 9 组八桶闭合、CSV sha256 与行数：**未执行完整 12 页核对**（链路在 `closure-4` 中断，脚本在整链完成后才执行窗口预言与逐页核对；不以 oracle 预计算或前 7 页状态码推断通过）。

### 失败定位证据

- **诊断抢核已消除**：干净 SC-04 中诊断收集在页面在途期间被延期（见上节），页面结束后才恢复；`closure-4` 请求窗口 05:14:41.672–05:15:10.784 内日志无任何 `diagnostic_collect` 步骤，也无 `diagnostic-collector closed` 事件。
- **读事务预算仍是直接阻断**：`reconciliation-read-worker.mjs` 固定 `READ_TXN_BUDGET_MS=15_000`，`collectUsageRows` 每 500 行调用 `assertReadTxnBudget`。`closure-4` 请求总耗时 29,117.7 ms，响应 `read_transaction_budget_exceeded`；同窗口容器持续饱和 2C（53.86 CPU·s / 29.1 s ≈ 1.85 core，207/295 周期节流），Worker 未能在 15 s 内完成整页扫描/汇总。
- **CPU 构成观测（补充诊断，非判定依据）**：在不加额外容器内观测器的干净复测中，页面进行期间容器 1.50–1.85 core；另用只读线程采样诊断（该观测器本身耗 CPU，且容器内 Node 采样造成额外扰动，不用于判定）确认 Worker 线程与主进程/V8 后台线程共同触及 2C 配额，Worker 有效算力被 cgroup 节流挤压。
- **Worker 堆与内存门非阻断**：窗口 `memory.current` 峰值 **970,235,904 B（925.3 MiB）**，低于 3072 MiB 门限（余量 2146.7 MiB），采样 180 次；`memory.events` `oom 0 / oom_kill 0`（`memory-gate-and-oom` PASS），结束回落 576,106,496 B；容器日志无 `JS heap out of memory`。

同窗口运行、内存与环境观测：

| 项 | 实测 | 判定 |
|---|---|---|
| 进程替换 | 窗口内容器 PID `3037367→3037367`；`RestartCount 0→0`；`OOMKilled=false`；`webui-exit 0→0`、`webui-replace 0→0`；`/api/version` 仍为 `e9483a87…`、`gitDirty=false` | PASS |
| 内存门 | 峰值 925.3 MiB < 3072 MiB（余量 2146.7 MiB），`memory.max=4294967296`，`oom 0 / oom_kill 0` | PASS |
| 资源硬限 | `memory.max=4294967296`、`cpu.max=200000 100000`（请求前后一致） | PASS |
| 独立 `/api/livez` 探针 | 359 次：359 次 HTTP 200、**0 次失败**（失败率 0.00%）；p50 12.8 ms、p95 104.1 ms、max 447.8 ms | PASS |
| 请求失败 / 首屏基线 | `closure-4` 503 `read_transaction_budget_exceeded`；首屏 `totalMatched=100603` ≠ 104978 | **FAIL** |

## 新 SHA 快速回归确认

| 项 | 实测 | 判定 |
|---|---|---|
| 105 条小集双链首/中/末页 | `usage` 与 `closure_v1` 均 3/3 HTTP 200；`returned=[50,50,5]`；`complete=[false,false,true]`；`status=[partial_page,partial_page,complete]`；`pagination_more=[55,55,null]`；`totalMatched=105`；末页 `nextCursor=null`；同 `S=477`、同快照 `1dcc7441b8f4…`，上下文/规则签名全程一致 | PASS |
| SQL 预言与 CSV | oracle `total=105`、逐页键集与 usage/closure 全匹配、唯一键 105；3 页 closure 汇总均与独立 SQL 预言一致；3 页 5 文件 `sha256`/`rowCount`/`manifest` 全部一致；摘要 digest `52647e3ce83f…` | PASS |
| P0-1 状态端口 | summary 全组八桶闭合；非 unknown 桶合计 `[365,365,365]`；明细 `primaryStatus` 与 SQL 逐 unit 一致（0 mismatch）；全 8 桶均观测到：`succeeded/failed/denied/budget_stopped/cancelled/timeout/indeterminate/unknown`；unknown 均带 `not_collected` | PASS |
| P0-2 `turnId` 回放筛选 | 当前 DB `uat-v061-small-010`（id `105105`）`lucy_turn_id=uat-v061-turn-a`；`usage?turnId=uat-v061-turn-a` 200、10 条且**不含**该行，`turnId=uat-v061-turn-b` 200、10 条且**含**该行；两边 `oracle=10`；closure_v1 两查询均 200、明细 `turnId` 全匹配、summary 与 SQL 一致、CSV 校验通过 | PASS |
| 非法游标 | `usage?...&cursor=v1.aaaa.bbbb.cccc` → 400 `RECONCILIATION_CURSOR_INVALID`（25.6 ms） | PASS |
| 未登录 | 无 Cookie `usage` → 401 `AUTH_REQUIRED` | PASS |
| 单行缺证 | 注入 `uat-v061-anchor-fact-2` `ledger_seq=NULL` 后正式 `usage` → 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（755.4 ms），`fail_closed`，缺 `as_of_proof_missing_base_facts=1`、`as_of_proof_missing_aggregates=1`，`next.action=use_diagnostic`；恢复后 200（674.1 ms），故障清除且触发器 0 残留 | PASS |
| 纯 MCP 对照 | `initialize` HTTP 200 / 944.5 ms（`semantic-mcp-gateway`）；`notifications/initialized`；`tools/list` HTTP 200 / 72.0 ms（10 个工具）；只读 `data_catalog_list`（`demo-mysql`）HTTP 200 / 173 ms，`isError=null` 无 JSON-RPC error | PASS |
| 容器日志脱敏扫描 | 1,203 行 / 244,187 B：原始游标模式匹配 0；已知 Cookie（含 `lucy_admin_session=`）/owner 测试口令/引导令牌/demo token 明文命中 0；`Bearer ...` 0；Cookie/Authorization 头 0 | PASS |
| 回归后健康状态 | `/api/health` HTTP 200、`status=ok`、`ktxRuntime.ready=true`、`detail="status: ready"`；`/api/version` 仍为 `e9483a87…`、`gitDirty=false` | PASS |

## 未覆盖 / 已剥离项

- **因 `closure-4` 503 未完成**：104,978（实际 100,603）条大集双链后 4 页、双链各 6 页共 2,550 条与独立 SQL 预言的逐页键集/顺序、S/时间窗/快照、四维 9 组八桶闭合、CSV sha256 与行数完整核对。
- **夹具前提偏差未修复**：保留卷大集最早时间桶已滚出 `hours=168` 窗口，本轮未重灌数据；若需复测 `totalMatched=104978` 基线，需在 seed 后 8 小时内执行，或按认可流程更新夹具时间基线。
- 本次为 SC-04 定向复测与新 SHA 快速回归，未重跑 SC-01a 三类 409 全矩阵、SC-02a/b 页间写入隔离、SC-03 角色/游标错配/重启换代/meta-audit 写失败、SC-05a 旧五类 CSV 兼容与断连恢复等完整矩阵。
- 按 v0.6.1 路线 A 已剥离的 S 档 2C/2Gi 控制面树门与校准、跨进程多写者撤权、F09 内存预留表/422 页全链压测等仍不在本次范围。
- 本轮另有两次辅助运行不用于判定、原始证据留档于 `out-retest6/`：`sc04-attempt1-instrumented.log`（首轮自带每秒 `/proc` 采样器，有自扰动：`usage-1` 200/100603、`closure-1` 503）与 `diag-thread-usage*.log`（容器内只读线程采样观测器本身耗 CPU，仅作定位参考）。

## 清场确认

执行 `docker compose -f inbox/uat-req0289-compose.yml -p lucy-req0289-uat-v061 down`（未加 `-v`，保留具名卷）。

- `down` 返回 0；`docker compose ... ps -a` 无任何容器；`docker ps -a --filter name=lucy-req0289-uat-v061` 无匹配。
- 具名卷 `lucy-req0289-uat-v061_lucy-uat-data` 保留；清场前容器状态 `running`、`oomKilled=false`、`restartCount=0`。
- 原始脱敏证据（checks/raw/logs）位于 `inbox/uat-req0289-v061/out-retest6/`（gitignored）；首败报告、前五份复测报告及 `INDEX.md` 均未改动。

**总判定：FAIL。** 通过面：R0 全部核对项（含 `/api/health status=ok` 与 `ktxRuntime.ready=true`）、诊断收集延期修复（页内在途期间 0 新 fork、0 活动，页面结束后恢复）、`usage` 首屏 200 与 `closure-1` 及后续多页 200、105 条小集双链与 P0-1/P0-2、400/401/409 契约、纯 MCP 对照、日志脱敏、内存门、零进程替换、`/api/livez` 全绿及清场。阻断项：**SC-04 104,978 条大集双链在 `closure-4` 仍以 HTTP 503 `read_transaction_budget_exceeded` 失败（29,117.7 ms，2C 配额持续打满约 1.85 core、70% 周期节流；诊断子进程已确认被延期，读 Worker 仍无法在 15 s 读事务预算内完成整页扫描/汇总）**，且保留卷滚动 168h 窗口实际仅命中 100,603 条（最早 4,375 行桶已漂出），未满足 104,978 条与完整双链核对基线。
