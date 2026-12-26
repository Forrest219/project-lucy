# REQ-0289 v0.6.1 路线 A · 隔离 Docker `lean`（2C/4Gi）SC-04 复测（retest5）

2026-12-26（上海） · **FAIL** · S4.2 · 候选 `e0fe2a93` · [用例](../../cases.md) · [夹具](../../fixtures.md) · [首败报告](../2026-12-26-req0289-v061-lean-2c4g/report.md) · [第一次复测](../2026-12-26-req0289-v061-lean-2c4g-retest/report.md) · [第二次复测](../2026-12-26-req0289-v061-lean-2c4g-retest2/report.md) · [第三次复测](../2026-12-26-req0289-v061-lean-2c4g-retest3/report.md) · [第四次复测](../2026-12-26-req0289-v061-lean-2c4g-retest4/report.md)

**结论：FAIL。** 本轮在 `HEAD=e0fe2a93dfb3460210200645d4083fc99b17fa49`（`perf(runtime): pre-bundle supervisor tick once via esbuild to stop 2s tsx idle CPU burn`）上重建镜像，在保留卷 `lucy-req0289-uat-v061_lucy-uat-data` 与 2C/4Gi 硬限上执行 retest5。R0 全部 PASS（`/api/health status=ok`、`ktxRuntime.ready=true`，等待 6,166 ms）；修复已生效——容器内存在一次性预打包产物 `/tmp/lucy-webui-supervisor-tick.mjs`（6,078 B），空闲 cgroup CPU 由前次 **1.84 core / 2C** 降至 **0.43 core**（R0 后）/ **0.98–0.99 core**（回归后）；但 **SC-04 / Day-0 168h 104,978 条大集首屏仍失败**：

- `usage?user=uat-big&hours=168&limit=50` 首屏返回 HTTP 503 `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded`（18,778.8 ms）；
- 无游标的 `export?pack=closure_v1&user=uat-big&hours=168&limit=50` 首屏同样返回 HTTP 503（19,799.5 ms），同一错误码与消息；
- 因两端均未取得 200 首屏与 `closureCursor`，50 + 5×500 = 2,550 条双链逐页核对（键集/顺序、S、时间窗、快照、四维 9 组八桶闭合、CSV sha256 与行数）与 `export` 游标链**未执行（0 页 / 0 条）**；不以 oracle 预计算或小集结果推断通过；
- 同窗口内存峰值 613.3 MiB（<3072 MiB）、`oom 0 / oom_kill 0`、`OOMKilled=false`、`RestartCount=0`、进程零替换、`/api/livez` 127 次探针全部 200；
- 额外采样显示大集请求期间容器 2C 配额实际被打满（26.24 s 窗口平均 1.61 core、扫描段约 1.9–2.05 core、`nr_throttled` 171/263 周期），同时后台每 10 s 冷启一个 `tsx` 诊断收集子进程（`diagnostic-collector-worker.ts`），窗口内多个 tsx 子进程合计吃掉约 17.0 CPU·s，读 Worker 仍触及 15 s 读事务预算。

其余本轮必测项通过：R0 全部核对项、105 条小集双链 50/50/5、SQL 预言与 CSV 校验、P0-1 非 unknown 状态端口与八桶闭合、P0-2 `turnId` 回放筛选、400/401/409 契约、纯 MCP 对照（`initialize` + `tools/list` + `data_catalog_list`）、容器日志脱敏扫描与清场。回归结束后 `/api/health` 保持 `status=ok`、`ktxRuntime.ready=true`（未复现 retest4 的回落 `degraded`）。

## 候选身份、镜像与边界

| 项 | 实值 |
|---|---|
| 分支 / 提交 | `fix/req0289-v06-reconciliation` @ `e0fe2a93dfb3460210200645d4083fc99b17fa49`（工作区干净；相对 `dd9adbb5` 改动 `scripts/runtime/docker-entrypoint.sh` 与 retest4 报告） |
| `/api/version` | `lucyVersion=0.44.2`、`gitSha=e0fe2a93dfb3460210200645d4083fc99b17fa49`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 镜像 | `project-lucy:req0289-v061-e0fe2a93`，镜像 ID `sha256:57d4d4c995d6b8e3c86e58c9928d0cb89c02bd610ec64452168a5946f0148b58`，ARM64，5,659,672,504 B（在保留卷上按 `HEAD=e0fe2a93` 重新 `compose build`） |
| 构建身份 | 容器内 `/app/BUILD_REVISION=e0fe2a93dfb3460210200645d4083fc99b17fa49`；Node `v22.23.5` |
| Compose | 复用 `inbox/uat-req0289-compose.yml`（仅将忽略目录内 `LUCY_GIT_SHA` 与镜像 tag 更新为 `e0fe2a93`），项目名 `-p lucy-req0289-uat-v061`；`cpus: 2`、`mem_limit: 4g` 未变 |
| 数据卷 | 复用隔离卷 `lucy-req0289-uat-v061_lucy-uat-data`（清场后保留） |
| 容器资源 | `HostConfig.Memory=4294967296`、`HostConfig.NanoCpus=2000000000`（`CpuQuota/CpuPeriod=0`）；cgroup `memory.max=4294967296`、`cpu.max=200000 100000` |
| 运行平台 | 本机 macOS / Apple M4（arm64，Mac mini / 16 GB） / OrbStack，容器内 `node process.arch=arm64`；仅用合成数据、未触碰客户数据、未出包 |
| 宿主负载观测 | 本轮 SC-04 前宿主 load average `8.46 / 8.13 / 7.44`，SC-04 后 `8.78 / 8.36 / 7.57`（10 核 / 16 GB，非独占） |

### 保留卷夹具完整性

启动前 R0 通过容器内只读检查确认保留卷夹具未被破坏：`anchor=5`、`small=105`、`smallWindow=105`、`big=104,978`（`access_log_total=105,109`、`synthetic=105,088`）；`ledger_seq` 列存在且无隐藏列；`asof_meta.baseline=0`；`security_projection_cursor=430`、`security.maxSeq=431`、`count=431`；审计/安全触发器均为 `[]`。未重灌数据、未改产品代码。

## R0 环境与候选核对

| 检查 | 实测 | 判定 |
|---|---|---|
| `/api/version` | 200；`gitSha=e0fe2a93dfb3460210200645d4083fc99b17fa49`、`gitDirty=false`、`lucyVersion=0.44.2`、`ktx=0.16.0` | PASS |
| `/api/health` HTTP | HTTP 200，`status=ok`、`ktxRuntime.ready=true`、`status=ready`、`detail="status: ready"`，轮询等待 6,166 ms 就绪 | PASS |
| `/api/readyz` | HTTP 200 | PASS |
| HostConfig | `Memory=4294967296`、`NanoCpus=2000000000`（`CpuQuota=0/CpuPeriod=0`） | PASS |
| cgroup | `memory.max=4294967296`、`cpu.max=200000 100000` | PASS |
| 镜像构建身份 | `BUILD_REVISION=e0fe2a93dfb3460210200645d4083fc99b17fa49`，与 `/api/version` 一致 | PASS |
| 账号 / 故障注入面 | owner 登录成功（`role=owner`）；`/api/admin/audit/test-faults` 200 | PASS |
| 审计库基线 | `ledger_seq` 存在、无隐藏列；`asof_meta.baseline=0`；`security_projection_cursor=430`、`security.maxSeq=431`、`count=431`；触发器 audit/security 均为 `[]` | PASS |
| 夹具计数 | `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978` | PASS |
| 修复产物 | 容器内 `/tmp/lucy-webui-supervisor-tick.mjs` 存在，6,078 B；入口进程组不再出现每 2 s 冷启的 tsx tick（入口 bash 进程稳态 CPU 约 0.8–1.2%） | PASS |

## 修复后容器空闲 CPU 对比

| 采样时点 | 窗口 | cgroup CPU | 折合 core（2C 配额） | `nr_periods` / `nr_throttled` / `throttled_usec` | 判定 |
|---|---|---|---|---|---|
| retest4 前次（SC-04/回归后） | 3 s | `+5,522,158 µs` | **1.84 core** | 35 / 19 / `+2,592,527 µs` | 基线（FAIL 证据） |
| **retest5 R0 就绪后** | 5.043 s | `+2,188,088 µs`（user `+1,479,051`、system `+709,037`） | **0.43 core** | 50 / 1 / `+3,753 µs` | 已降低约 77% |
| **retest5 回归后** | 5.040 s | `+5,011,849 µs`（user `+3,853,164`、system `+1,158,685`） | **0.99 core** | 48 / 16 / `+2,348,371 µs` | 仍约 0.5 个 2C 核 |
| **retest5 回归后（复测）** | 10.025 s | `+9,849,029 µs`（user `+7,644,149`、system `+2,204,880`） | **0.98 core** | 98 / 30 / `+3,848,336 µs` | 与上一致 |

- 修复验证：`/tmp/lucy-webui-supervisor-tick.mjs` 仅生成一次（6,078 B），此后每 2 s 直接 `node` 执行；R0 后窗口进程列表无短生命周期 tsx tick，空闲占用降至 0.43 core。
- 残留占用观测（如实记录，不替代 SC-04 结论）：回归后窗口进程列表出现 `/usr/local/bin/node --import file:///app/webui/node_modules/tsx/dist/loader.mjs /app/webui/server/runtime/diagnostic-collector-worker.ts`，日志显示 `DiagnosticSnapshotService` 每 10 s 触发一次诊断收集、以 `tsx` fork 子进程执行，超时后周期性 `[diagnostic-collector] closed pid=… aborted=true code=null signal=SIGKILL` 与少量 `code=0`。该残余 tsx 冷启解释了回归后约 1 core 的空闲占用与节流；入口 tick 修复本身已消除每 2 s 的 tsx 冷启。

## SC-04 & Day-0 · 168h 104,978 条大集抽样对账

独立 SQL 预言预计算成功：`total=104,978`、`keys=104,978`、`tsRange=2026-12-19T02:17:14.568Z..2026-12-25T08:17:14.568Z`、四维汇总 `summaryRows=9`、`rowsDigest=7da5e2fe5038…`。所有大集请求**不启用瞬时重试**（`noRetry`），保留首次真实结果：

| 序号 | 请求 | HTTP / 耗时 | 结果 |
|---|---|---|---|
| 1 | `usage?user=uat-big&hours=168&limit=50`（首屏） | **503** / 18,778.8 ms | `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded` |
| 1 | `export?pack=closure_v1&user=uat-big&hours=168&limit=50`（无 `closureCursor`） | **503** / 19,799.5 ms | 同上 |

因此以下必测断言**均未达成 / 未执行**（不伪造）：

- `usage` 首屏 200、`returned=50`、`totalMatched=104978`、`partial_page`、`pagination_more.count=104928`、`closureCursor` 非空：**FAIL（未取得响应）**；
- 用 `closureCursor` 启动 `export?pack=closure_v1` 首屏 200：**未执行（无游标，且无游标请求亦 503）**；
- 双链各翻取 5 页 `limit=500`（覆盖 50 + 5×500 = 2,550 条）与 SQL 预言逐页核对键集/顺序、S/时间窗/快照、四维 9 组八桶闭合、CSV sha256 与行数：**未执行（0 页 / 0 条）**。

### 失败定位证据（2C 配额在请求期已打满；后台诊断 tsx 冷启仍挤占算力）

- **空闲 tick 修复有效但并非唯一 CPU 占用**：空闲平均 core 由 1.84 降至 0.43（R0 后）/ 0.98–0.99（回归后），但 SC-04 请求期容器仍持续触达 `cpu.max=200000 100000` 上限。
- **请求期 cgroup 采样**（额外诊断请求，`noRetry`，纯只读，不替代首次结果）：补充一次 `usage?user=uat-big&hours=168&limit=50` 返回 503，耗时 16.78 s。同窗口 26.24 s 采样（250 ms 间隔，99 样本）：
  - 容器总 CPU `42.35 CPU·s`，平均 **1.61 core**；扫描段（约 1–17 s）每 1 s 窗口实测 **1.72–2.05 core**，2C 配额被持续打满；`nr_periods +263`、`nr_throttled +171`（约 65% 周期被节流）、`throttled_usec +45.90 s`；
  - 主服务 + 读 Worker 线程所在进程（pid 307）窗口 CPU `13.76 CPU·s`（含主服务与 Worker Thread）；同时可见多个 `tsx` 诊断收集子进程（pid 9412/9491/9711/10014 等）分别消耗 `3.19 / 8.40 / 2.02 / 3.41 CPU·s`，合计 **17.02 CPU·s**，且日志在窗口内反复出现 `aborted=true … SIGKILL`；
  - 期间 `memory.current` 峰值 `668.5 MiB`；窗口外进程列表确认 `diagnostic-collector-worker.ts` 以 `--import tsx/dist/loader.mjs` 启动。
- **读事务预算**：`reconciliation-read-worker.mjs` 固定 `READ_TXN_BUDGET_MS=15_000`，`collectUsageRows` 在单游标扫描 104,978 行期间每 500 行调用 `assertReadTxnBudget`。请求总耗时 16.8–19.8 s（含 Worker 冷启/tsx 装配约数秒），Worker 仍在 15 s 预算点抛出 `read_transaction_budget_exceeded`。
- **Worker V8 堆仍非阻断**：容器日志中 `JS heap out of memory` 命中 0；窗口内存峰值 613.3 MiB、`memory.events` `oom 0 / oom_kill 0`、PID 不变，256 MiB L 档 Worker 堆未触及。
- **宿主环境观测**（不替代 SC-04 失败结论）：宿主 load average 约 8.5–8.8（10 核），非独占；容器自身空闲仍占约 0.43–0.99 core 且请求期触及 2C 上限。

同窗口运行、内存与环境观测：

| 项 | 实测 | 判定 |
|---|---|---|
| 进程替换 | 窗口内容器 PID `2992059→2992059`；`RestartCount 0→0`；`OOMKilled=false`；`webui-exit 0→0`、`webui-replace 0→0`；`/api/version` 仍为 `e0fe2a93…`、`gitDirty=false` | PASS（窗口内零替换） |
| 内存门 | `memory.max=4294967296`；`memory.current` 峰值 `643,051,520 B`（613.3 MiB），低于 `3072 MiB` 门限，余量 2458.7 MiB；采样 48 次；结束回落 `429,449,216 B`；`memory.events` `oom 0 / oom_kill 0` | PASS |
| 资源硬限 | `memory.max=4294967296`、`cpu.max=200000 100000`（请求前后与 R0 一致） | PASS |
| 独立 `/api/livez` 探针 | 127 次：127 次 HTTP 200、**0 次失败**（失败率 0.00%）；p50 38.9 ms、p95 150.1 ms、max 292.6 ms | PASS |
| 请求失败 / 首屏 | 见上表：2 次大集请求均 503（`read_transaction_budget_exceeded`） | **FAIL** |

## 新 SHA 快速回归确认

| 项 | 实测 | 判定 |
|---|---|---|
| 105 条小集双链首/中/末页 | `usage` 与 `closure_v1` 均 3/3 HTTP 200；`returned=[50,50,5]`；`complete=[false,false,true]`；`status=[partial_page,partial_page,complete]`；`pagination_more=[55,55,null]`；`totalMatched=105`；末页 `nextCursor=null`；同 `S=434`、同快照 `6a61640f63d6…`，上下文/规则签名全程一致 | PASS |
| SQL 预言与 CSV | oracle `total=105`、逐页键集与 usage/closure 全匹配、唯一键 105；3 页 closure 汇总均与独立 SQL 预言一致；3 页 5 文件 `sha256`/`rowCount`/`manifest` 全部一致；摘要 digest `52647e3ce83f…` | PASS |
| P0-1 状态端口 | summary 全组八桶闭合；非 unknown 桶合计 `[365,365,365]`；明细 `primaryStatus` 与 SQL 逐 unit 一致（0 mismatch）；全 8 桶均观测到：`succeeded/failed/denied/budget_stopped/cancelled/timeout/indeterminate/unknown`；unknown 均带 `not_collected` | PASS |
| P0-2 `turnId` 回放筛选 | 当前 DB `uat-v061-small-010`（id `105105`）`lucy_turn_id=uat-v061-turn-a`；`usage?turnId=uat-v061-turn-a` 200、10 条且**不含**该行，`turnId=uat-v061-turn-b` 200、10 条且**含**该行；两边 `oracle=10`；closure_v1 两查询均 200、明细 `turnId` 全匹配、summary 与 SQL 一致、CSV 校验通过 | PASS |
| 非法游标 | `usage?...&cursor=v1.aaaa.bbbb.cccc` → 400 `RECONCILIATION_CURSOR_INVALID`（101.9 ms） | PASS |
| 未登录 | 无 Cookie `usage` → 401 `AUTH_REQUIRED` | PASS |
| 单行缺证 | 注入 `uat-v061-anchor-fact-2` `ledger_seq=NULL` 后正式 `usage` → 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（2,544.5 ms），`fail_closed`，缺 `as_of_proof_missing_base_facts=1`、`as_of_proof_missing_aggregates=1`，`next.action=use_diagnostic`；恢复后 200（3,330.9 ms），故障清除且触发器 0 残留 | PASS |
| 纯 MCP 对照 | `initialize` HTTP 200 / 526.5 ms（`semantic-mcp-gateway`，protocol `2024-11-05`）；`notifications/initialized`；`tools/list` HTTP 200 / 110.4 ms（10 个工具）；只读 `data_catalog_list`（`demo-mysql`）HTTP 200 / 90.5 ms，`isError=null` 无 JSON-RPC error | PASS |
| 容器日志脱敏扫描 | 564 行 / 112,565 B：原始游标模式匹配 0；已知 Cookie（含 `lucy_admin_session=`）/owner 测试口令/引导令牌/demo token 明文命中 0；`Bearer ...` 0；Cookie/Authorization 头 0 | PASS |
| 回归后健康状态 | `/api/health` HTTP 200、`status=ok`、`ktxRuntime.ready=true`、`detail="status: ready"`（未复现 retest4 的退化） | PASS |

## 未覆盖 / 已剥离项

- **因 SC-04 首屏 503 未执行**：104,978 条大集双链 6 页逐页核对（key/S/时间窗/快照/9 组八桶/CSV sha256 与行数）与两端 `limit=500` 翻页、以及需要 `closureCursor` 的 `export?pack=closure_v1` 首屏（本次 0 页 / 0 条）。
- 本次为 SC-04 定向复测与新 SHA 快速回归，未重跑 SC-01a 三类 409 全矩阵、SC-02a/b 页间写入隔离、SC-03 角色/游标错配/重启换代/meta-audit 写失败、SC-05a 旧五类 CSV 兼容与断连恢复等完整矩阵。
- 按 v0.6.1 路线 A 已剥离的 S 档 2C/2Gi 控制面树门与校准、跨进程多写者撤权、F09 内存预留表/422 页全链压测等仍不在本次范围。

## 清场确认

执行 `docker compose -f inbox/uat-req0289-compose.yml -p lucy-req0289-uat-v061 down`（未加 `-v`，保留具名卷）。

- `down` 返回 0；`docker compose ... ps -a` 无任何容器；`docker ps -a --filter name=lucy-req0289-uat-v061` 无匹配。
- 具名卷 `lucy-req0289-uat-v061_lucy-uat-data` 保留；清场前容器状态 `running`、`OOMKilled=false`、`RestartCount=0`。
- 原始脱敏证据（checks/raw/logs）位于 `inbox/uat-req0289-v061/out-retest5/`（gitignored）；首败报告与前四份复测报告及 `INDEX.md` 均未改动。

**总判定：FAIL。** 通过面：R0 全部核对项（含 `/api/health status=ok` 与 `ktxRuntime.ready=true`）、入口 tick 预打包修复（产物 6,078 B，空闲 CPU 1.84→0.43 core / 回归后 0.98–0.99 core）、105 条小集双链与 P0-1/P0-2、400/401/409 契约、纯 MCP 对照、日志脱敏、内存门、零进程替换、`/api/livez` 全绿及清场。阻断项：**SC-04 / Day-0 104,978 条大集首屏持续 503 `read_transaction_budget_exceeded`**——请求期容器 2C 配额被打满（平均 1.61 core、扫描段约 2.0 core、171/263 周期节流），同时后台 `DiagnosticSnapshotService` 每 10 s 以 `tsx` fork 诊断收集子进程（窗口内多个子进程合计约 17 CPU·s，并反复被 5 s 截止/SIGKILL 中止），读 Worker 仅获部分算力，15 s 读事务预算内仍未完成 36 列投影 104,978 行扫描，未取得 `closureCursor` 与任何大集页。
