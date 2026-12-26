# REQ-0289 v0.6.1 路线 A · 隔离 Docker `lean`（2C/4Gi）SC-04 O(N) 扫描 / 流式摘要优化复测

2026-12-26（上海） · **FAIL** · S4.2 · 候选 `d7829306` · [用例](../../cases.md) · [夹具](../../fixtures.md) · [首败报告](../2026-12-26-req0289-v061-lean-2c4g/report.md) · [上次复测](../2026-12-26-req0289-v061-lean-2c4g-retest/report.md)

**结论：FAIL。** 在包含最新 `HEAD=d7829306` 两处性能优化的干净镜像下，**SC-04 / Day-0 的 168h 104,978 条大集首屏**仍失败：

- 首次请求（宿主高负载 load≈16）返回 HTTP 503 `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded`（22,067.8 ms）；同轮无游标的 `export?pack=closure_v1` 首屏亦 503（22,745.1 ms）。
- 随后 4 次独立大集请求（含 3 次 `usage` 与 1 次未带游标的 `closure_v1`）均返回 HTTP 503 `RECONCILIATION_RESOURCE_LIMIT`：**`Worker terminated due to reaching memory limit: JS heap out of memory`**（9.1 / 16.1 / 8.4 / 11.6 s）。宿主负载回落到 load≈6.7 后仍稳定复现，说明 `usage` 未签发 `closureCursor` 不仅受宿主争用影响，还存在读 Worker 堆上限（L 档 `workerMaxHeapMb=192`）与大集单页全量装入的固有冲突。
- 因两端均未取得 200 首屏与后续游标，50 + 5×500 = 2,550 条逐页键集/S/时间窗/四维 9 组八桶/CSV sha256 核对与 `export` 首屏**未达执行条件**，不据 oracle 预计算或小集推断通过。

其余本次必测项通过：R0 候选/资源/卷完整性（除已知 `/api/health ktxRuntime.ready=false`）、105 条小集双链 50/50/5、P0-1 非 unknown 状态端口与八桶闭合、P0-2 `turnId` 回放筛选、400/401/409 契约、纯 MCP 对照（`initialize` + `tools/list` + `data_catalog_list`）、容器日志脱敏扫描与清场。大集窗口内 `memory.current` 峰值 517.4 MiB（<3072 MiB）、`OOMKilled=false`、`RestartCount=0`、无进程替换；`/api/livez` 119 次探针中 117 次 200、2 次失败（1.68%）。

## 候选身份、镜像与边界

| 项 | 实值 |
|---|---|
| 分支 / 提交 | `fix/req0289-v06-reconciliation` @ `d7829306c87357381312b9716a563c1c57fe5301`（工作区干净，未提交） |
| `/api/version` | `lucyVersion=0.44.2`、`gitSha=d7829306c87357381312b9716a563c1c57fe5301`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 镜像 | `project-lucy:req0289-v061-d7829306`，镜像 ID `sha256:bfa9b557cc30b943f42bcd2afd84f7057c75f2436f13367685cdbaf3d44d9013`，ARM64，5,659,684,801 B（在保留卷上按最新 HEAD 重新 `compose build`） |
| 构建身份 | 容器内 `/app/BUILD_REVISION=d7829306c87357381312b9716a563c1c57fe5301`；Node `v22.23.5`；镜像内已确认优化代码存在（`reconciliation-execution-core.ts` 中 `scanStmt.iterate(params)`，`reconciliation-cursor.ts` 中流式分项 SHA-256 哈希） |
| Compose | 复用 `inbox/uat-req0289-compose.yml`（仅更新 `LUCY_GIT_SHA` 与镜像 tag），项目名 `-p lucy-req0289-uat-v061`；`cpus: 2`、`mem_limit: 4g` 未变 |
| 数据卷 | 复用隔离卷 `lucy-req0289-uat-v061_lucy-uat-data`（清场后保留） |
| 容器资源 | `HostConfig.Memory=4294967296`、`HostConfig.NanoCpus=2000000000`（`CpuQuota/CpuPeriod=0`）；cgroup `memory.max=4294967296`、`cpu.max=200000 100000` |
| 运行平台 | 本机 macOS / Apple M4（arm64） / OrbStack，容器内 `node process.arch=arm64`，仅用合成数据、未触碰客户数据、未出包 |

### 保留卷夹具完整性

启动前 R0 通过容器内只读检查确认保留卷夹具未被破坏：`anchor=5`、`small=105`、`smallWindow=105`、`big=104,978`；`ledger_seq` 列存在且无隐藏列；`attribution_journal_baseline_seq=0`；审计/安全触发器均为 `[]`。未重灌数据、未改产品代码。

## R0 环境与候选核对

| 检查 | 实测 | 判定 |
|---|---|---|
| `/api/version` | 200；`gitSha=d7829306c87357381312b9716a563c1c57fe5301`、`gitDirty=false`、`lucyVersion=0.44.2`、`ktx=0.16.0` | PASS |
| `/api/health` HTTP | HTTP 200，但 `status=degraded`、`ktxRuntime.ready=false`、`status=error`、`detail="Command failed: ktx admin runtime status\n"`；轮询等待 120,267 ms 仍未就绪 | **FAIL**（如实记录，同首跑/上次复测） |
| `/api/readyz` | HTTP 200 | PASS |
| HostConfig | `Memory=4294967296`、`NanoCpus=2000000000`（`CpuQuota=0/CpuPeriod=0`） | PASS |
| cgroup | `memory.max=4294967296`、`cpu.max=200000 100000` | PASS |
| 镜像构建身份 | `BUILD_REVISION=d7829306c87357381312b9716a563c1c57fe5301`，与 `/api/version` 一致 | PASS |
| 账号 / 故障注入面 | owner 登录成功（`role=owner`）；`/api/admin/audit/test-faults` 200 | PASS |
| 审计库基线 | `ledger_seq` 存在、无隐藏列；`asof_meta.baseline=0`；`security_projection_cursor=327`、`security.maxSeq/count=328`；触发器 audit/security 均为 `[]` | PASS |
| 夹具计数 | `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978` | PASS |

`/api/health` degraded 原因同首跑：`ktx admin runtime status` 探测失败（detail 原样保留）；容器内实际 MCP Proxy 响应正常（见下方纯 MCP 对照），但 R0 按实测记 **FAIL**，不以 MCP 可用替代或豁免 `ktxRuntime.ready=true`。

## SC-04 & Day-0 · 168h 104,978 条大集抽样对账

独立 SQL 预言预计算成功：`total=104,978`、`keys=104,978`、`tsRange=2026-12-19T02:17:14.568Z..2026-12-25T08:17:14.568Z`、四维汇总 `summaryRows=9`、`rowsDigest=7da5e2fe5038…`。所有大集请求**不启用瞬时重试**（`noRetry`），保留首次真实结果：

| 序号 | 请求 | HTTP / 耗时 | 结果 |
|---|---|---|---|
| 1 | `usage?user=uat-big&hours=168&limit=50`（主脚本首屏） | **503** / 22,067.8 ms | `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded` |
| 1 | `export?pack=closure_v1&user=uat-big&hours=168&limit=50`（无 `closureCursor`，未带游标） | **503** / 22,745.1 ms | 同上 |
| 2 | `usage?user=uat-big&hours=168&limit=50`（独立重试 #1） | **503** / 9.1 s | `RECONCILIATION_RESOURCE_LIMIT`：`Worker terminated due to reaching memory limit: JS heap out of memory` |
| 3 | `usage?user=uat-big&hours=168&limit=50`（独立重试 #2） | **503** / 16.1 s | 同上 |
| 4 | `usage?user=uat-big&hours=168&limit=50`（独立重试 #3） | **503** / 8.4 s | 同上 |
| — | `export?pack=closure_v1&user=uat-big&hours=168&limit=50`（无游标独立重试） | **503** / 11.6 s | 同上 |

因此以下必测断言**均未达成 / 未执行**（不伪造）：

- `usage` 首屏 200、`returned=50`、`totalMatched=104978`、`partial_page`、`pagination_more.count=104928`、`closureCursor` 非空：**FAIL（未取得响应）**；
- 用 `closureCursor` 启动 `export?pack=closure_v1` 首屏 200：**未执行（无游标，且无游标请求亦 503）**；
- 双链各翻取 5 页 `limit=500`（覆盖 50 + 5×500 = 2,550 条）与 SQL 预言逐页核对键集/顺序、S/时间窗/快照、四维 9 组八桶闭合、CSV sha256 与行数：**未执行（0 页 / 0 条）**。

### 失败定位证据（优化效果与剩余阻断）

- **O(N²) 批量重扫已消除的实测旁证**：在容器内用只读 `better-sqlite3` 直接执行与产品一致的 36 列投影单游标 `iterate`（同窗口 `uat-big` 约 100,604–104,978 行），耗时 **2,616 ms**（宿主 load≈12 时测得）；而 `SELECT *` 全量 `all` 为 120,878 ms，说明单游标投影扫描本身已不再触发 210 批重复扫描，与原 22s 级预算失败相比有量级改善。
- **当前稳定阻断为读 Worker V8 堆 OOM**：`reconciliation-memory-budget.ts` 在 L 档（4Gi 容器）给出 `workerMaxHeapMb: 192`；`collectUsageRows` 单游标扫描先把命中窗口全部 104,978 条完整投影行压入 `rows` 数组，随后 `projectAttributionAsOfS` 再次 `rows.map(row => ({ ...row }))` 复制，单页内存需求超过 192 MiB old space，Worker 被终止并映射为 503 `RECONCILIATION_RESOURCE_LIMIT`。第 2–4 次及 `closure_v1` 重试在宿主负载回落到 load≈6.7 后仍 4/4 复现，非单纯环境争用可解释。
- **首轮预算失败的触发条件**：第 1 轮请求期间宿主 load average 约 16.36（10 核、20 users），容器内 Node 计算明显受限；优化后扫描本身在后续低负载下 ~2.6 s，但首轮在极端争用叠加后续证明/汇总阶段仍越过了 15 s 读事务预算。
- **内存门与进程未受容器 OOM 影响**：Worker 的 V8 堆 OOM 仅终止读 Worker，未触发容器级 OOM；容器 `memory.events` 保持 `oom 0 / oom_kill 0`，`memory.current` 峰值 517.4 MiB，进程零替换（见下表）。

同窗口运行、内存与环境观测：

| 项 | 实测 | 判定 |
|---|---|---|
| 进程替换 | 窗口内容器 PID `2088234→2088234`；`RestartCount 0→0`；`OOMKilled=false`；`webui-exit 0→0`、`webui-replace 0→0`；`/api/version` 仍为 `d7829306…`、`gitDirty=false` | PASS（窗口内零替换） |
| 内存门 | `memory.max=4294967296`；`memory.current` 峰值 `542,568,448 B`（517.4 MiB），低于 `3072 MiB` 门限，余量 2554.6 MiB；采样 39 次；结束回落 492,199,936 B；`memory.events` 无 oom/oom_kill 增长 | PASS |
| 资源硬限 | `memory.max=4294967296`、`cpu.max=200000 100000`（每次请求前后与 R0 一致） | PASS |
| 独立 `/api/livez` 探针 | 119 次：117 次 HTTP 200、**2 次失败**（失败率 1.68%）；p50 65.9 ms、p95 531.5 ms、max 1008.7 ms | **FAIL（2 次探针失败，如实记录）** |
| 请求失败 / 首屏 | 见上表：7 次大集请求全部 503（2 次预算、5 次 Worker 堆 OOM） | **FAIL** |

环境观测（用于解释第 1 轮条件，非免责）：复测期间宿主 load average 约 16.36 → 12.12 → 6.69（10 核、20 users）；容器 cgroup `cpu.stat` 观测到 `nr_throttled=3507/6192` 周期（2C 硬限下的节流），容器内存在周期性 `diagnostic-collector` 子进程。即便负载回落后，104,978 条大集仍因 Worker 192 MiB 堆上限稳定 OOM。

## 新 SHA 快速回归确认

| 项 | 实测 | 判定 |
|---|---|---|
| 105 条小集双链首/中/末页 | `usage` 与 `closure_v1` 均 3/3 HTTP 200；`returned=[50,50,5]`；`complete=[false,false,true]`；`status=[partial_page,partial_page,complete]`；`pagination_more=[55,55,null]`；`totalMatched=105`；末页 `nextCursor=null`；同 `S=332`、同快照 `d1cd04f0b198…`、同时间窗 `2026-12-25T13:17:14.568Z–14:17:14.568Z`，上下文/规则签名全程一致 | PASS |
| SQL 预言与 CSV | oracle `total=105`、逐页键集与 usage/closure 全匹配、唯一键 105；3 页 closure 汇总均与独立 SQL 预言一致；3 页 5 文件 `sha256`/`rowCount`/`manifest` 全部一致（首屏明细行 50/50/50/51、summary 13；摘要 `27410378c4fa…`、`0cf39d99fa7e…`、`3c9250ec8b51…`、`1a506ffc3a7f…`、`77b8f8e5fa28…`） | PASS |
| P0-1 状态端口 | summary 全组八桶闭合；非 unknown 桶合计 `[365,365,365]`；明细 `primaryStatus` 与 SQL 逐 unit 一致（0 mismatch）；全 8 桶均观测到：`succeeded/failed/denied/budget_stopped/cancelled/timeout/indeterminate/unknown`；unknown 均带 `not_collected` | PASS |
| P0-2 `turnId` 回放筛选 | 当前 DB `uat-v061-small-010`（id `105105`）`lucy_turn_id=uat-v061-turn-a`；`usage?turnId=uat-v061-turn-a` 200、10 条且**不含**该行，`turnId=uat-v061-turn-b` 200、10 条且**含**该行；两边 `oracle=10`；closure_v1 两查询均 200、明细 `turnId` 全匹配、summary 与 SQL 一致、CSV 校验通过 | PASS |
| 非法游标 | `usage?...&cursor=v1.aaaa.bbbb.cccc` → 400 `RECONCILIATION_CURSOR_INVALID`（27.5 ms） | PASS |
| 未登录 | 无 Cookie `usage` → 401 `AUTH_REQUIRED` | PASS |
| 单行缺证 | 注入 `uat-v061-anchor-fact-2` `ledger_seq=NULL` 后正式 `usage` → 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（750.7 ms），`fail_closed`，缺 `as_of_proof_missing_base_facts=1`、`as_of_proof_missing_aggregates=1`，`next.action=use_diagnostic`；恢复后 200（766.1 ms），故障清除且触发器 0 残留 | PASS |
| 纯 MCP 对照 | `initialize` HTTP 200 / 1,448.6 ms（`semantic-mcp-gateway`）；`notifications/initialized` 202；`tools/list` HTTP 200 / 575.9 ms（10 个工具）；只读 `data_catalog_list`（`demo-mysql`）HTTP 200 / 415.4 ms，`isError=null` 无 JSON-RPC error | PASS |
| 容器日志脱敏扫描 | 789 行 / 153,206 B：原始游标模式匹配 0；已知 Cookie（含 `lucy_admin_session=`）/owner 测试口令/引导令牌/demo token 明文命中 0；`Bearer ...` 0；Cookie/Authorization 头 0 | PASS |

## 未覆盖 / 已剥离项

- **因 SC-04 首屏 503 未执行**：104,978 条大集双链 6 页逐页核对（key/S/时间窗/快照/9 组八桶/CSV sha256 与行数）与两端 `limit=500` 翻页、以及需要 `closureCursor` 的 `export?pack=closure_v1` 首屏。
- 本次为针对 SC-04 优化与新 SHA 的定向复测，未重跑 SC-01a 三类 409 全矩阵、SC-02a/b 页间写入隔离、SC-03 角色/游标错配/重启换代/meta-audit 写失败、SC-05a 旧五类 CSV 兼容与断连恢复等完整矩阵；新 SHA 仅做上表快速回归。
- R0 `/api/health` 的 `ktxRuntime.ready=true` 仍为 **FAIL**（如实保留，未以探针替代或改配置绕过）。
- 按 v0.6.1 路线 A 已剥离的 S 档 2C/2Gi 控制面树门与校准、跨进程多写者撤权、F09 内存预留表/422 页全链压测等仍不在本次范围。

## 清场确认

执行 `docker compose -f inbox/uat-req0289-compose.yml -p lucy-req0289-uat-v061 down`（未加 `-v`，保留具名卷）。

- `down` 返回 0；`docker compose ... ps -a` 无任何容器；`docker ps -a --filter name=lucy-req0289-uat-v061` 无匹配。
- 具名卷 `lucy-req0289-uat-v061_lucy-uat-data` 保留；清场前容器状态 `running`、`OOMKilled=false`、`RestartCount=0`。
- 原始脱敏证据（checks/raw/logs）位于 `inbox/uat-req0289-v061/out-retest2/`（gitignored）；首败报告与上次复测报告均未改动。

**总判定：FAIL。** 通过面：R0 候选/资源/卷完整性（除 `/api/health ktxRuntime.ready`）、105 条小集双链与 P0-1/P0-2、400/401/409 契约、纯 MCP 对照、日志脱敏、内存门与零进程替换及清场。阻断项：**SC-04 / Day-0 104,978 条大集首屏持续 503**——优化已消除 O(N²) 重扫（投影单游标扫描实测约 2.6 s），但当前稳定受阻于读 Worker 192 MiB V8 堆上限下大集整页全量装入导致的 `JS heap out of memory`（高负载首轮另触发 15 s 读事务预算超限），未取得 `closureCursor` 与任何大集页；以及 R0 `/api/health` `ktxRuntime.ready=false`。
