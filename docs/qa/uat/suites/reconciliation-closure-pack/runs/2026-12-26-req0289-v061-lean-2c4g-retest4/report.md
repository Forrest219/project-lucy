# REQ-0289 v0.6.1 路线 A · 隔离 Docker `lean`（2C/4Gi）SC-04 复测（retest4）

2026-12-26（上海） · **FAIL** · S4.2 · 候选 `dd9adbb5` · [用例](../../cases.md) · [夹具](../../fixtures.md) · [首败报告](../2026-12-26-req0289-v061-lean-2c4g/report.md) · [第一次复测](../2026-12-26-req0289-v061-lean-2c4g-retest/report.md) · [第二次复测](../2026-12-26-req0289-v061-lean-2c4g-retest2/report.md) · [第三次复测](../2026-12-26-req0289-v061-lean-2c4g-retest3/report.md)

**结论：FAIL。** 本轮按 `HEAD=dd9adbb51927a95b20c84184ae75e04d41c1b385` 重建镜像，在保留卷 `lucy-req0289-uat-v061_lucy-uat-data` 与 2C/4Gi 硬限上执行 retest4。相对上次候选 `88891242`，本轮提交仅改动 `docs/qa/uat/INDEX.md` 与 retest3 报告（`docs/qa/uat/suites/reconciliation-closure-pack/runs/2026-12-26-req0289-v061-lean-2c4g-retest3/report.md`），运行代码一致；R0 本轮**全部 PASS**（含 `/api/health status=ok`、`ktxRuntime.ready=true`，等待 12,761 ms）。但 **SC-04 / Day-0 168h 104,978 条大集首屏仍失败**：

- `usage?user=uat-big&hours=168&limit=50` 首屏返回 HTTP 503 `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded`（17,186.0 ms）；
- 无游标的 `export?pack=closure_v1&user=uat-big&hours=168&limit=50` 首屏同样返回 HTTP 503（19,066.2 ms），同一错误码与消息；
- 因两端均未取得 200 首屏与 `closureCursor`，50 + 5×500 = 2,550 条双链逐页核对（键集/顺序、S、时间窗、快照、四维 9 组八桶闭合、CSV sha256 与行数）与 `export` 游标链**未执行（0 页 / 0 条）**；不以 oracle 预计算或小集结果推断通过；
- 同窗口内存峰值 623.7 MiB（<3072 MiB）、`oom 0 / oom_kill 0`、`OOMKilled=false`、`RestartCount=0`、进程零替换、`/api/livez` 118 次探针全部 200；但容器空闲时 cgroup CPU 实测约 1.84 core / 2C（3 秒内 CPU 使用 5.52 s，35 个周期中 19 个被节流），读 Worker 可用算力被挤压，36 列投影扫描 104,978 行超过 15 s 读事务预算；
- 另观测到 SC-04 与回归之后 `/api/health` 再次回落到 `degraded`、`ktxRuntime.ready=false`（`detail="Command failed: ktx admin runtime status\n"`），等待 10 s 后仍未恢复；该现象发生在 R0 通过之后，如实记录，不替代 R0 的通过结论。

其余本轮必测项通过：R0 全部核对项（候选/镜像/资源/卷完整性/`/api/health` 就绪）、105 条小集双链 50/50/5、SQL 预言与 CSV 校验、P0-1 非 unknown 状态端口与八桶闭合、P0-2 `turnId` 回放筛选、400/401/409 契约、纯 MCP 对照（`initialize` + `tools/list` + `data_catalog_list`）、容器日志脱敏扫描与清场。

## 候选身份、镜像与边界

| 项 | 实值 |
|---|---|
| 分支 / 提交 | `fix/req0289-v06-reconciliation` @ `dd9adbb51927a95b20c84184ae75e04d41c1b385`（工作区干净，未提交；相对 `88891242` 仅 docs 改动） |
| `/api/version` | `lucyVersion=0.44.2`、`gitSha=dd9adbb51927a95b20c84184ae75e04d41c1b385`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 镜像 | `project-lucy:req0289-v061-dd9adbb5`，镜像 ID `sha256:2938181bc904dba5e18b2d1567fed587860d5f896467e6a5ef6c9dec3da0fc2b`，ARM64，5,659,671,206 B（在保留卷上按 `HEAD=dd9adbb5` 重新 `compose build`） |
| 构建身份 | 容器内 `/app/BUILD_REVISION=dd9adbb51927a95b20c84184ae75e04d41c1b385`；Node `v22.23.5` |
| Compose | 复用 `inbox/uat-req0289-compose.yml`（仅将忽略目录内 `LUCY_GIT_SHA` 与镜像 tag 更新为 `dd9adbb5`），项目名 `-p lucy-req0289-uat-v061`；`cpus: 2`、`mem_limit: 4g` 未变 |
| 数据卷 | 复用隔离卷 `lucy-req0289-uat-v061_lucy-uat-data`（清场后保留） |
| 容器资源 | `HostConfig.Memory=4294967296`、`HostConfig.NanoCpus=2000000000`（`CpuQuota/CpuPeriod=0`）；cgroup `memory.max=4294967296`、`cpu.max=200000 100000` |
| 运行平台 | 本机 macOS / Apple M4（arm64，Mac mini / 16 GB） / OrbStack，容器内 `node process.arch=arm64`，仅用合成数据、未触碰客户数据、未出包 |

### 保留卷夹具完整性

启动前 R0 通过容器内只读检查确认保留卷夹具未被破坏：`anchor=5`、`small=105`、`smallWindow=105`、`big=104,978`；`ledger_seq` 列存在且无隐藏列；`asof_meta.baseline=0`；审计/安全触发器均为 `[]`。未重灌数据、未改产品代码。

## R0 环境与候选核对

| 检查 | 实测 | 判定 |
|---|---|---|
| `/api/version` | 200；`gitSha=dd9adbb51927a95b20c84184ae75e04d41c1b385`、`gitDirty=false`、`lucyVersion=0.44.2`、`ktx=0.16.0` | PASS |
| `/api/health` HTTP | HTTP 200，`status=ok`、`ktxRuntime.ready=true`、`status=ready`、`detail="status: ready"`，轮询等待 12,761 ms 就绪 | PASS |
| `/api/readyz` | HTTP 200 | PASS |
| HostConfig | `Memory=4294967296`、`NanoCpus=2000000000`（`CpuQuota=0/CpuPeriod=0`） | PASS |
| cgroup | `memory.max=4294967296`、`cpu.max=200000 100000` | PASS |
| 镜像构建身份 | `BUILD_REVISION=dd9adbb51927a95b20c84184ae75e04d41c1b385`，与 `/api/version` 一致 | PASS |
| 账号 / 故障注入面 | owner 登录成功（`role=owner`）；`/api/admin/audit/test-faults` 200 | PASS |
| 审计库基线 | `ledger_seq` 存在、无隐藏列；`asof_meta.baseline=0`；`security_projection_cursor=398`、`security.maxSeq=399`、`count=399`；触发器 audit/security 均为 `[]` | PASS |
| 夹具计数 | `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978` | PASS |

注：R0 就绪后执行 SC-04 与回归期间，`/api/health` 再次变为 `status=degraded`、`ktxRuntime.ready=false`、`status=error`、`detail="Command failed: ktx admin runtime status\n"`（回归结束后 10 s 复探仍为 degraded）；该现象在 R0 之后发生，不影响上表 R0 判定，但在失败定位中一并保留。

## SC-04 & Day-0 · 168h 104,978 条大集抽样对账

独立 SQL 预言预计算成功：`total=104,978`、`keys=104,978`、`tsRange=2026-12-19T02:17:14.568Z..2026-12-25T08:17:14.568Z`、四维汇总 `summaryRows=9`、`rowsDigest=7da5e2fe5038…`。所有大集请求**不启用瞬时重试**（`noRetry`），保留首次真实结果：

| 序号 | 请求 | HTTP / 耗时 | 结果 |
|---|---|---|---|
| 1 | `usage?user=uat-big&hours=168&limit=50`（首屏） | **503** / 17,186.0 ms | `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded` |
| 1 | `export?pack=closure_v1&user=uat-big&hours=168&limit=50`（无 `closureCursor`） | **503** / 19,066.2 ms | 同上 |

因此以下必测断言**均未达成 / 未执行**（不伪造）：

- `usage` 首屏 200、`returned=50`、`totalMatched=104978`、`partial_page`、`pagination_more.count=104928`、`closureCursor` 非空：**FAIL（未取得响应）**；
- 用 `closureCursor` 启动 `export?pack=closure_v1` 首屏 200：**未执行（无游标，且无游标请求亦 503）**；
- 双链各翻取 5 页 `limit=500`（覆盖 50 + 5×500 = 2,550 条）与 SQL 预言逐页核对键集/顺序、S/时间窗/快照、四维 9 组八桶闭合、CSV sha256 与行数：**未执行（0 页 / 0 条）**。

### 失败定位证据（15 s 读事务预算仍被突破；容器空闲算力占用为当前主因）

- **前次 Worker V8 堆 OOM 未再出现**：本次 2 次大集请求（`usage`/`export` 首屏）均返回 `read_transaction_budget_exceeded`，容器日志中 `JS heap out of memory` 命中 0；窗口内存峰值 623.7 MiB、`memory.events` 保持 `oom 0 / oom_kill 0`、PID 不变，256 MiB L 档 Worker 堆仍非当前阻断。
- **当前阻断仍为 15 s 读事务预算**：`reconciliation-read-worker.mjs` 固定 `READ_TXN_BUDGET_MS=15_000`，`collectUsageRows` 在单游标扫描 104,978 行期间每 500 行调用 `assertReadTxnBudget`。请求总耗时 17.2–19.1 s，Worker 在 15 s 预算点抛出 `read_transaction_budget_exceeded`。
- **容器内实测空闲 CPU 占用**（SC-04 与回归后，只读）：3 秒窗口内 cgroup `cpu.stat` `usage_usec` 由 `413,757,878` 增至 `419,280,036`（+5,522,158 µs，折合约 **1.84 core / 2C**）；`nr_periods` 2,351→2,386（35 个周期），`nr_throttled` 1,617→1,636（**19 个周期被节流**），`throttled_usec` +2,592,527 µs。容器进程列表中主服务 `node --import /app/scripts/runtime/webui-exit-monitor.mjs --import tsx server/index.ts` 在 3 分 53 秒内累计 CPU 时间 1 分 48 秒；另见 `diagnostic-collector-worker.ts` 与周期性 liveness curl。读 Worker 在 104,978 行扫描期间只获剩余约 0.1–0.2 core，36 列投影扫描无法在 15 s 内完成。
- **宿主环境观测**（不替代 SC-04 失败结论）：本轮开始前宿主 load average 为 `8.26 / 5.78 / 5.17`，结束后为 `9.29 / 8.46 / 6.99`（10 核 / 16 GB）；采样时 OrbStack Helper 约 108.6% CPU，另有 k8s Pod/其他容器与桌面进程占用。宿主并非完全空闲，且容器自身空闲算力占用已足以压缩 2C 配额。

同窗口运行、内存与环境观测：

| 项 | 实测 | 判定 |
|---|---|---|
| 进程替换 | 窗口内容器 PID `2950897→2950897`；`RestartCount 0→0`；`OOMKilled=false`；`webui-exit 0→0`、`webui-replace 0→0`；`/api/version` 仍为 `dd9adbb5…`、`gitDirty=false` | PASS（窗口内零替换） |
| 内存门 | `memory.max=4294967296`；`memory.current` 峰值 `653,979,648 B`（623.7 MiB），低于 `3072 MiB` 门限，余量 2448.3 MiB；采样 43 次；结束回落 `458,899,456 B`；`memory.events` `oom 0 / oom_kill 0` | PASS |
| 资源硬限 | `memory.max=4294967296`、`cpu.max=200000 100000`（请求前后与 R0 一致） | PASS |
| 独立 `/api/livez` 探针 | 118 次：118 次 HTTP 200、**0 次失败**（失败率 0.00%）；p50 41.5 ms、p95 206.9 ms、max 325.8 ms | PASS |
| 请求失败 / 首屏 | 见上表：2 次大集请求均 503（`read_transaction_budget_exceeded`） | **FAIL** |

## 新 SHA 快速回归确认

| 项 | 实测 | 判定 |
|---|---|---|
| 105 条小集双链首/中/末页 | `usage` 与 `closure_v1` 均 3/3 HTTP 200；`returned=[50,50,5]`；`complete=[false,false,true]`；`status=[partial_page,partial_page,complete]`；`pagination_more=[55,55,null]`；`totalMatched=105`；末页 `nextCursor=null`；同 `S=402`、同快照 `df52b6e4f5a9…`、同时间窗 `2026-12-25T13:17:14.568Z–14:17:14.568Z`，上下文/规则签名全程一致 | PASS |
| SQL 预言与 CSV | oracle `total=105`、逐页键集与 usage/closure 全匹配、唯一键 105；3 页 closure 汇总均与独立 SQL 预言一致；3 页 5 文件 `sha256`/`rowCount`/`manifest` 全部一致（首屏明细行 50/50/50/51、summary 13；摘要 `6e58724dce25…`、`1e6cf5a04483…`、`c2a562ec0948…`、`ed03c394b3ca…`、`be00daf7bb60…`） | PASS |
| P0-1 状态端口 | summary 全组八桶闭合；非 unknown 桶合计 `[365,365,365]`；明细 `primaryStatus` 与 SQL 逐 unit 一致（0 mismatch）；全 8 桶均观测到：`succeeded/failed/denied/budget_stopped/cancelled/timeout/indeterminate/unknown`；unknown 均带 `not_collected` | PASS |
| P0-2 `turnId` 回放筛选 | 当前 DB `uat-v061-small-010`（id `105105`）`lucy_turn_id=uat-v061-turn-a`；`usage?turnId=uat-v061-turn-a` 200、10 条且**不含**该行，`turnId=uat-v061-turn-b` 200、10 条且**含**该行；两边 `oracle=10`；closure_v1 两查询均 200、明细 `turnId` 全匹配、summary 与 SQL 一致、CSV 校验通过 | PASS |
| 非法游标 | `usage?...&cursor=v1.aaaa.bbbb.cccc` → 400 `RECONCILIATION_CURSOR_INVALID`（136.6 ms） | PASS |
| 未登录 | 无 Cookie `usage` → 401 `AUTH_REQUIRED` | PASS |
| 单行缺证 | 注入 `uat-v061-anchor-fact-2` `ledger_seq=NULL` 后正式 `usage` → 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（1,702.4 ms），`fail_closed`，缺 `as_of_proof_missing_base_facts=1`、`as_of_proof_missing_aggregates=1`，`next.action=use_diagnostic`；恢复后 200（1,901.7 ms），故障清除且触发器 0 残留 | PASS |
| 纯 MCP 对照 | `initialize` HTTP 200 / 1,852.6 ms（`semantic-mcp-gateway 0.16.0`，protocol `2024-11-05`）；`notifications/initialized` 202 / 931.5 ms；`tools/list` HTTP 200 / 662.7 ms（10 个工具）；只读 `data_catalog_list`（`demo-mysql`）HTTP 200 / 718.3 ms，`isError=null` 无 JSON-RPC error | PASS |
| 容器日志脱敏扫描 | 306 行 / 59,046 B：原始游标模式匹配 0；已知 Cookie（含 `lucy_admin_session=`）/owner 测试口令/引导令牌/demo token 明文命中 0；`Bearer ...` 0；Cookie/Authorization 头 0 | PASS |

## 未覆盖 / 已剥离项

- **因 SC-04 首屏 503 未执行**：104,978 条大集双链 6 页逐页核对（key/S/时间窗/快照/9 组八桶/CSV sha256 与行数）与两端 `limit=500` 翻页、以及需要 `closureCursor` 的 `export?pack=closure_v1` 首屏（本次 0 页 / 0 条）。
- 本次为 SC-04 定向复测与新 SHA 快速回归，未重跑 SC-01a 三类 409 全矩阵、SC-02a/b 页间写入隔离、SC-03 角色/游标错配/重启换代/meta-audit 写失败、SC-05a 旧五类 CSV 兼容与断连恢复等完整矩阵。
- R0 `/api/health` 本轮已通过；但 SC-04/回归后回落到 `degraded`（`ktxRuntime.ready=false`）为新增观测，未作为 R0 失败项，亦未以探针替代或改配置绕过。
- 按 v0.6.1 路线 A 已剥离的 S 档 2C/2Gi 控制面树门与校准、跨进程多写者撤权、F09 内存预留表/422 页全链压测等仍不在本次范围。

## 清场确认

执行 `docker compose -f inbox/uat-req0289-compose.yml -p lucy-req0289-uat-v061 down`（未加 `-v`，保留具名卷）。

- `down` 返回 0；`docker compose ... ps -a` 无任何容器；`docker ps -a --filter name=lucy-req0289-uat-v061` 无匹配。
- 具名卷 `lucy-req0289-uat-v061_lucy-uat-data` 保留；清场前容器状态 `running`、`OOMKilled=false`、`RestartCount=0`。
- 原始脱敏证据（checks/raw/logs）位于 `inbox/uat-req0289-v061/out-retest4/`（gitignored）；首败报告与前三份复测报告均未改动。

**总判定：FAIL。** 通过面：R0 全部核对项（含 `/api/health status=ok` 与 `ktxRuntime.ready=true`）、105 条小集双链与 P0-1/P0-2、400/401/409 契约、纯 MCP 对照、日志脱敏、内存门与零进程替换及清场。阻断项：**SC-04 / Day-0 104,978 条大集首屏持续 503 `read_transaction_budget_exceeded`**——256 MiB Worker 堆稳定（峰值 623.7 MiB、`oom 0 / oom_kill 0`、零进程替换），但 2C 容器空闲时 cgroup CPU 实测约 1.84 core、35 个周期中 19 个被节流，读 Worker 仅余约 0.1–0.2 core，36 列投影扫描 104,978 行仍超过 15 s 读事务预算，未取得 `closureCursor` 与任何大集页；另记录 SC-04/回归后 `/api/health` 回落 `degraded`（`ktxRuntime.ready=false`）。
