# REQ-0289 v0.6.1 路线 A · 隔离 Docker `lean`（2C/4Gi）首败项干净镜像复测

2026-12-26（上海） · **FAIL** · S4.2 · 候选 `154d6496` · [用例](../../cases.md) · [夹具](../../fixtures.md) · [首败报告](../2026-12-26-req0289-v061-lean-2c4g/report.md)

**结论：FAIL。** 干净镜像（含 `HEAD=154d6496` 的两处小修）下，首败核心项 **SC-04 / Day-0 的 168h 104,978 条大集首屏** 仍失败：`usage?user=uat-big&hours=168&limit=50` 共 3 次独立尝试均返回 HTTP 503 `RECONCILIATION_RESOURCE_LIMIT`（`对账工作量超限：read_transaction_budget_exceeded`，耗时 24,809.5 / 20,999.4 / 19,157.1 ms）；因 `usage` 未签发 `closureCursor`，`export?pack=closure_v1` 首屏（未带游标）亦 503（21,854.5 ms）。未取得任何大集页，故 50 + 5×500 条逐页键集/四维汇总/CSV sha256 核对**未达执行条件**，不据 oracle 预计算或小集推断通过。

其余本次必测项均通过：**SC-05a 客户端断连取消恢复 3/3 轮**（250 ms abort 后间隔 2.5 s 发合法请求均 200，无孤立隔离槽位），新 SHA 快速回归（105 条小集双链首末页、P0-1 非 unknown 状态端口、P0-2 `turnId` 回放、400/401/409 契约、纯 MCP 对照、容器日志脱敏扫描）全部通过。**R0 `/api/health` 仍为 degraded、`ktxRuntime.ready=false`**（同首跑，如实记 FAIL）。

## 候选身份、镜像与边界

| 项 | 实值 |
|---|---|
| 分支 / 提交 | `fix/req0289-v06-reconciliation` @ `154d64962d5ae8eca3932eed36becbfc47abf9b4`（工作区干净） |
| `/api/version` | `lucyVersion=0.44.2`、`gitSha=154d64962d5ae8eca3932eed36becbfc47abf9b4`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 镜像 | `project-lucy:req0289-v061-154d6496`，镜像 ID `sha256:04b7da5414bee9d87b793422697a0c5fc891e23adb0a711f8d388402f6c6d18d`，ARM64，5,659,672,258 B（在保留卷上用 `compose build` 重新构建，依赖层缓存复用、源码/构建层按 HEAD 重建） |
| 构建身份 | 容器内 `/app/BUILD_REVISION=154d64962d5ae8eca3932eed36becbfc47abf9b4`；Node `v22.23.5`；镜像内已确认两处小修代码存在（`estimateRowBytesUpperBound` 与 `reply.raw.destroyed` 预断连检测） |
| Compose | 复用 `inbox/uat-req0289-compose.yml`，项目名 `-p lucy-req0289-uat-v061`；宿主端口 `127.0.0.1:55330`（WebUI）/ `127.0.0.1:57930`（MCP）/ `127.0.0.1:53330`（MySQL demo）；临时文件仅更新 `LUCY_GIT_SHA`/镜像 tag，资源限额未动 |
| 数据卷 | 复用隔离卷 `lucy-req0289-uat-v061_lucy-uat-data`（清场后保留） |
| 容器资源 | `HostConfig.Memory=4294967296`、`HostConfig.NanoCpus=2000000000`（CpuQuota/CpuPeriod=0）；cgroup `memory.max=4294967296`、`cpu.max=200000 100000`；compose `cpus: 2`、`mem_limit: 4g` |
| 运行平台 | 本机 macOS / Apple M4（arm64） / OrbStack，容器内 `node process.arch=arm64`，仅用合成数据、未触碰客户数据、未出包 |

### 保留卷数据完整性与夹具准备

- 启动前检查保留卷：`anchor=5`、`big(user_id=uat-big)=104,978` 完整；`small` 窗口为 106 条（上一跑 SC-02a 的页间插入 2 条 `210182/210183`，且删除了旧链成员 `uat-v061-small-029` id `105124`，原 105 条剩 104 条）。
- 为满足本次“105 条小集快速回归”，在隔离卷内**仅还原本套件夹具**：删除 `uat-v061-insert-*` 两条并恢复 `uat-v061-small-029`（id `105124`，按夹具公式重建原字段）；复核 `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978`，`ledger_seq` 列存在、无残留触发器、`attribution_journal_baseline_seq=0`。**未重灌大集、未改产品代码**。
- 上一跑清理后 `inbox/uat-req0289-v061/out/state.json` 与 `secrets/` 不存在；为启动隔离栈重新生成 `secrets/webui-bootstrap-token` 文件，并在隔离卷 `admins.yaml` 中为 `uat-owner` 重设本地测试口令（仅用于本次 owner 会话，未改角色/其他账号状态）。这些属于隔离夹具准备，不改变候选代码或资源限额。

## R0 环境与候选核对

| 检查 | 实测 | 判定 |
|---|---|---|
| `/api/version` | 200；`gitSha=154d64962d5ae8eca3932eed36becbfc47abf9b4`、`gitDirty=false`、`lucyVersion=0.44.2`、`ktx=0.16.0` | PASS |
| `/api/health` HTTP | HTTP 200，但 `status=degraded`、`ktxRuntime.ready=false`、`status=error`、`detail="Command failed: ktx admin runtime status\n"`；轮询等待 122,008 ms 仍未就绪 | **FAIL**（如实记录，同首跑） |
| `/api/readyz` | HTTP 200 | PASS |
| HostConfig | `Memory=4294967296`、`NanoCpus=2000000000`（`CpuQuota=0/CpuPeriod=0`） | PASS |
| cgroup | `memory.max=4294967296`、`cpu.max=200000 100000` | PASS |
| 镜像构建身份 | `BUILD_REVISION=154d64962d5ae8eca3932eed36becbfc47abf9b4`，与 `/api/version` 一致 | PASS |
| 账号 / 故障注入面 | owner 登录成功（`role=owner`）；`/api/admin/audit/test-faults` 200 | PASS |
| 审计库基线 | `ledger_seq` 列存在、无隐藏列；`access_log_asof_meta.attribution_journal_baseline_seq=0`；`security_projection_cursor=287`，`security_events.maxSeq/count=288`（差值 1 为本次 owner 登录事件，后续对账请求已追平）；触发器 audit/security 均为 `[]` | PASS |
| 夹具计数 | `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978` | PASS |

`/api/health` degraded 原因同首跑：`ktx admin runtime status` 探测失败（detail 原样保留）；容器内实际 MCP Proxy 响应正常（见下方纯 MCP 对照），但 R0 按实测记 **FAIL**，不以 MCP 可用替代或豁免 `ktxRuntime.ready=true`。

## SC-04 & Day-0 · 168h 104,978 条大集抽样对账

独立 SQL 预言预计算成功：`total=104,978`、`keys=104,978`、`tsRange=2026-12-19T02:17:14.568Z..2026-12-25T08:17:14.568Z`、四维汇总 `summaryRows=9`、`rowsDigest=7da5e2fe5038…`。所有大集请求本次**不启用瞬时重试**（`noRetry`），保留首次真实结果：

| 尝试 | 请求 | HTTP / 耗时 | 结果 |
|---|---|---|---|
| 1 | `usage?user=uat-big&hours=168&limit=50`（主脚本首屏） | **503** / 24,809.5 ms | `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded` |
| 1 | `export?pack=closure_v1&user=uat-big&hours=168&limit=50`（因 `usage` 未返回 `closureCursor`，未带游标） | **503** / 21,854.5 ms | 同上 |
| 2 | `usage?user=uat-big&hours=168&limit=50`（独立重试 #1） | **503** / 20,999.4 ms | 同上 |
| 3 | `usage?user=uat-big&hours=168&limit=50`（独立重试 #2） | **503** / 19,157.1 ms | 同上 |

因此以下必测断言**均未达成 / 未执行**（不伪造）：

- `usage` 首屏 200、`returned=50`、`totalMatched=104978`、`partial_page`、`pagination_more.count=104928`、`closureCursor` 非空：**FAIL（未取得响应）**；
- 用 `closureCursor` 启动 `export?pack=closure_v1` 首屏 200：**未执行（无游标）**；
- 双链 5 页 `limit=500`（覆盖 50 + 5×500 = 2,550 条）与 SQL 预言逐页核对键集/顺序、S/时间窗/快照、四维 9 组八桶闭合、CSV sha256 与行数：**未执行（0 页 / 0 条）**。

同窗口运行、内存与环境观测：

| 项 | 实测 | 判定 |
|---|---|---|
| 进程替换 | 窗口内容器 PID `1969424→1969424`；`RestartCount 0→0`；`OOMKilled=false`；`webui-exit 0→0`、`webui-replace 0→0`；`/api/version` 仍为 `154d6496…`、`gitDirty=false` | PASS（窗口内零替换） |
| 内存门 | `memory.max=4294967296`；`memory.current` 峰值 `586,289,152 B`（559.1 MiB），低于 `3072 MiB` 门限，余量 2512.9 MiB；采样 40 次；结束回落 489,676,800 B；`memory.events` 无 oom/oom_kill 增长 | PASS |
| 资源硬限 | `memory.max=4294967296`、`cpu.max=200000 100000`（每次请求前后与 R0 一致） | PASS |
| 独立 `/api/livez` 探针 | 132 次：132 次 HTTP 200、**0 失败**（失败率 0.00%）；p50 71.5 ms、p95 320.1 ms、max 516.7 ms | PASS（本次探针 0 失败） |
| 请求失败 / 首屏 | 见上表：3 次 `usage` 与 1 次 `closure_v1` 均 503 | **FAIL** |

环境观测（用于解释失败条件，非免责）：复测期间宿主 load average 约 10.2–12.4（20 users）；容器内 Node 100M 简单循环 1,227 / 1,276 ms，宿主同循环 109 ms（约 11× 差距）；容器空闲期观测到周期性 `diagnostic-collector` 子进程（tsx worker 与 `ktx admin runtime status`）持续占用 cgroup CPU（3 s 窗口增量约 1.0–1.9 CPU）。在这些条件下，15 s 读事务预算仍在第 1 页即被触发；本次小修代码确已进入镜像，但**未使首屏在本环境通过**。

## SC-05a · 客户端断连取消恢复（3 轮）

请求形态：`usage?user=uat-big&hours=168&limit=500`；发请求后 250 ms 客户端主动 abort（`AbortError`），abort 确认后等待 **2,500 ms** 再发合法 anchor 请求（`usage?since=…&until=…&turnId=uat-v061-turn-ok&limit=50`）。

| 轮次 | abort 时刻 | 客户端结果 | 等待 | 合法恢复请求 | 结果 |
|---|---:|---|---:|---|---|
| 1 | 270.3 ms | `AbortError` | 2,500 ms | HTTP **200** / 6,738.1 ms | 无 429 |
| 2 | 255.8 ms | `AbortError` | 2,500 ms | HTTP **200** / 4,878.9 ms | 无 429 |
| 3 | 252.9 ms | `AbortError` | 2,500 ms | HTTP **200** / 4,048.6 ms | 无 429 |

- 3/3 恢复 HTTP 200、无 `WORKLOAD_CAPACITY_BUSY` 残留；`/api/livez` 200；容器日志 `slot isolated` / `stop_unconfirmed` 命中 0 行（无孤立隔离槽位）；**PASS**。
- 注：3 次被取消的大集请求本身均用于断连取消路径，未要求完成；恢复请求均为合法小集请求。

## 新 SHA 快速回归确认

| 项 | 实测 | 判定 |
|---|---|---|
| 105 条小集双链首/中/末页 | `usage` 与 `closure_v1` 均 3/3 HTTP 200；`returned=[50,50,5]`；`complete=[false,false,true]`；`status=[partial_page,partial_page,complete]`；`pagination_more=[55,55,null]`；`totalMatched=105`；末页 `nextCursor=null`；同 `S=297`、同快照 `c936b7c940e3…`、同时间窗 `2026-12-25T13:17:14.568Z–14:17:14.568Z`，上下文/规则签名全程一致 | PASS |
| SQL 预言与 CSV | oracle `total=105`、逐页键集与 usage/closure 全匹配、唯一键 105；3 页 closure 汇总均与独立 SQL 预言一致；3 页 5 文件 `sha256`/`rowCount`/`manifest` 全部一致（首屏明细行 50/50/50/51、summary 13） | PASS |
| P0-1 状态端口 | summary 全组八桶闭合；非 unknown 桶合计 `[365,365,365]`；明细 `primaryStatus` 与 SQL 逐 unit 一致（0 mismatch）；全 8 桶均观测到：`succeeded/failed/denied/budget_stopped/cancelled/timeout/indeterminate/unknown`；unknown 均带 `not_collected` | PASS |
| P0-2 `turnId` 回放筛选 | 当前 DB `uat-v061-small-010`（id `105105`）`lucy_turn_id=uat-v061-turn-a`；`usage?turnId=uat-v061-turn-a` 200、10 条且**不含**该行，`turnId=uat-v061-turn-b` 200、10 条且**含**该行；两边 `oracle=10`；closure_v1 两查询均 200、明细 `turnId` 全匹配、summary 与 SQL 一致、CSV 校验通过 | PASS |
| 非法游标 | `usage?...&cursor=v1.aaaa.bbbb.cccc` → 400 `RECONCILIATION_CURSOR_INVALID`（134.8 ms） | PASS |
| 未登录 | 无 Cookie `usage` → 401 `AUTH_REQUIRED` | PASS |
| 单行缺证 | 注入 `uat-v061-anchor-fact-2` `ledger_seq=NULL` 后正式 `usage` → 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（4,362 ms），`fail_closed`，缺 `as_of_proof_missing_base_facts=1`、`as_of_proof_missing_aggregates=1`，`next.action=use_diagnostic`；恢复后 200（3,531.7 ms），故障清除且触发器 0 残留 | PASS |
| 纯 MCP 对照 | `initialize` HTTP 200 / 2,772.6 ms（`semantic-mcp-gateway 0.16.0`）；`tools/list` HTTP 200 / 420.6 ms（10 个工具）；只读 `data_catalog_list`（`demo-mysql`）HTTP 200 / 372.5 ms，`isError=null` 无 JSON-RPC error | PASS |
| 容器日志脱敏扫描 | 905 行 / 174,927 B：原始游标模式匹配 0；已知 Cookie（含 `lucy_admin_session=`）/owner 测试口令/引导令牌/demo token 明文命中 0；`Bearer ...` 0；Cookie/Authorization 头 0 | PASS |

## 未覆盖 / 已剥离项

- **因 SC-04 首屏 503 未执行**：104,978 条大集双链 6 页逐页核对（key/S/时间窗/快照/9 组八桶/CSV sha256 与行数）与两端 `limit=500` 翻页、以及需要 `closureCursor` 的 `export?pack=closure_v1` 首屏。
- 本次为针对首败项与两处小修的复测，未重跑首跑已通过的 SC-01a 三类 409 全矩阵、SC-02a/b 页间写入隔离/删旧链成员、SC-03 角色/游标错配/重启换代/meta-audit 写失败、SC-05a 旧五类 CSV/429 并发/排空等完整矩阵；新 SHA 仅做上表快速回归。
- R0 `/api/health` 的 `ktxRuntime.ready=true` 仍为 **FAIL**（如实保留，未以探针替代或改配置绕过）。
- 按 v0.6.1 路线 A 已剥离的 S 档 2C/2Gi 控制面树门与校准、跨进程多写者撤权、F09 内存预留表/422 页全链压测等仍不在本次范围。

## 清场确认

执行 `docker compose -f inbox/uat-req0289-compose.yml -p lucy-req0289-uat-v061 down`（未加 `-v`，保留具名卷）。

- `down` 返回 0；`docker compose ... ps -a` 无任何容器；`docker ps -a --filter name=lucy-req0289-uat-v061` 无匹配。
- 具名卷 `lucy-req0289-uat-v061_lucy-uat-data` 保留；清场前容器状态 `running`、`OOMKilled=false`、`RestartCount=0`。
- 原始脱敏证据（checks/raw/logs）位于 `inbox/uat-req0289-v061/out-retest/`（gitignored）；首败报告 `runs/2026-12-26-req0289-v061-lean-2c4g/report.md` 未改动。

**总判定：FAIL。** 通过面：R0 候选/资源/卷完整性（除 `/api/health ktxRuntime.ready`）、SC-05a 客户端断连 3/3 恢复、105 条小集双链与 P0-1/P0-2、400/401/409 契约、纯 MCP 对照、日志脱敏与清场。阻断项：**SC-04 / Day-0 104,978 条大集首屏持续 503 `read_transaction_budget_exceeded`**（含 `closureCursor` 链路未取得），以及 R0 `/api/health` `ktxRuntime.ready=false`。
