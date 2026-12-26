# REQ-0289 v0.6.1 路线 A · 隔离 Docker `lean`（2C/4Gi）SC-04 Worker 堆 OOM 修复后复测（retest3）

2026-12-26（上海） · **FAIL** · S4.2 · 候选 `88891242` · [用例](../../cases.md) · [夹具](../../fixtures.md) · [首败报告](../2026-12-26-req0289-v061-lean-2c4g/report.md) · [第一次复测](../2026-12-26-req0289-v061-lean-2c4g-retest/report.md) · [第二次复测](../2026-12-26-req0289-v061-lean-2c4g-retest2/report.md)

**结论：FAIL。** 在包含最新 `HEAD=88891242`（写时复制回放、`closure_v1` 跳过未使用的 10 万条 `usageRows`、L 档 `workerMaxHeapMb=256`）的干净镜像下，前次稳定的读 Worker `JS heap out of memory` 已不再出现，大集窗口内容器内存峰值 607.2 MiB、`oom 0 / oom_kill 0`、进程零替换；但 **SC-04 / Day-0 168h 104,978 条大集首屏仍失败**：

- `usage?user=uat-big&hours=168&limit=50` 首屏返回 HTTP 503 `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded`（19,630.6 ms）；
- 同轮无游标的 `export?pack=closure_v1&user=uat-big&hours=168&limit=50` 首屏同样返回 HTTP 503（17,704.7 ms）；
- 另做两次独立 `usage` 首屏重探（`noRetry`），分别 19.35 s / 17.60 s，均为同一 `read_transaction_budget_exceeded`；本次读 Worker 未再出现堆 OOM；
- 因两端均未取得 200 首屏与 `closureCursor`，50 + 5×500 = 2,550 条双链逐页核对（键集/顺序、S、时间窗、快照、四维 9 组八桶闭合、CSV sha256 与行数）与 `export` 游标链**未执行（0 页 / 0 条）**，不据 oracle 预计算或小集推断通过。

其余本次必测项通过：R0 候选/镜像/资源/卷完整性（除已知 `/api/health ktxRuntime.ready=false`）、105 条小集双链 50/50/5、P0-1 非 unknown 状态端口与八桶闭合、P0-2 `turnId` 回放筛选、400/401/409 契约、纯 MCP 对照（`initialize` + `tools/list` + `data_catalog_list`）、容器日志脱敏扫描与清场。大集窗口内 `memory.current` 峰值 636,731,392 B（607.2 MiB，<3072 MiB）、`OOMKilled=false`、`RestartCount=0`、无进程替换；`/api/livez` 113 次探针全部 200（失败率 0%）。

## 候选身份、镜像与边界

| 项 | 实值 |
|---|---|
| 分支 / 提交 | `fix/req0289-v06-reconciliation` @ `88891242cd8f7b6d552163bac028310b7503b5dd`（工作区干净，未提交） |
| `/api/version` | `lucyVersion=0.44.2`、`gitSha=88891242cd8f7b6d552163bac028310b7503b5dd`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 镜像 | `project-lucy:req0289-v061-88891242`，镜像 ID `sha256:fd3976d93a8976b6185b09a173d18c90cc65de298d1dd9eac6a47dbea02b0b49`，ARM64，5,659,671,699 B（在保留卷上按最新 HEAD 重新 `compose build`） |
| 构建身份 | 容器内 `/app/BUILD_REVISION=88891242cd8f7b6d552163bac028310b7503b5dd`；Node `v22.23.5` |
| Compose | 复用 `inbox/uat-req0289-compose.yml`（仅将忽略目录内 `LUCY_GIT_SHA` 与镜像 tag 更新为 `88891242`），项目名 `-p lucy-req0289-uat-v061`；`cpus: 2`、`mem_limit: 4g` 未变 |
| 数据卷 | 复用隔离卷 `lucy-req0289-uat-v061_lucy-uat-data`（清场后保留） |
| 容器资源 | `HostConfig.Memory=4294967296`、`HostConfig.NanoCpus=2000000000`（`CpuQuota/CpuPeriod=0`）；cgroup `memory.max=4294967296`、`cpu.max=200000 100000` |
| 运行平台 | 本机 macOS / Apple M4（arm64，Mac mini / 16 GB） / OrbStack，容器内 `node process.arch=arm64`，仅用合成数据、未触碰客户数据、未出包 |

### 保留卷夹具完整性

启动前 R0 通过容器内只读检查确认保留卷夹具未被破坏：`anchor=5`、`small=105`、`smallWindow=105`、`big=104,978`；`ledger_seq` 列存在且无隐藏列；`attribution_journal_baseline_seq=0`；审计/安全触发器均为 `[]`。未重灌数据、未改产品代码。

## R0 环境与候选核对

| 检查 | 实测 | 判定 |
|---|---|---|
| `/api/version` | 200；`gitSha=88891242cd8f7b6d552163bac028310b7503b5dd`、`gitDirty=false`、`lucyVersion=0.44.2`、`ktx=0.16.0` | PASS |
| `/api/health` HTTP | HTTP 200，但 `status=degraded`、`ktxRuntime.ready=false`、`status=error`、`detail="Command failed: ktx admin runtime status\n"`；轮询等待 120,394 ms 仍未就绪 | **FAIL**（如实记录，同首跑与两次复测） |
| `/api/readyz` | HTTP 200 | PASS |
| HostConfig | `Memory=4294967296`、`NanoCpus=2000000000`（`CpuQuota=0/CpuPeriod=0`） | PASS |
| cgroup | `memory.max=4294967296`、`cpu.max=200000 100000` | PASS |
| 镜像构建身份 | `BUILD_REVISION=88891242cd8f7b6d552163bac028310b7503b5dd`，与 `/api/version` 一致 | PASS |
| 账号 / 故障注入面 | owner 登录成功（`role=owner`）；`/api/admin/audit/test-faults` 200 | PASS |
| 审计库基线 | `ledger_seq` 存在、无隐藏列；`asof_meta.baseline=0`；`security_projection_cursor=364`、`security.maxSeq/count=364`；触发器 audit/security 均为 `[]` | PASS |
| 夹具计数 | `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978` | PASS |

`/api/health` degraded 原因同前：`ktx admin runtime status` 探测失败（detail 原样保留）；容器内实际 MCP Proxy 响应正常（见下方纯 MCP 对照），但 R0 按实测记 **FAIL**，不以 MCP 可用替代或豁免 `ktxRuntime.ready=true`。

## SC-04 & Day-0 · 168h 104,978 条大集抽样对账

独立 SQL 预言预计算成功：`total=104,978`、`keys=104,978`、`tsRange=2026-12-19T02:17:14.568Z..2026-12-25T08:17:14.568Z`、四维汇总 `summaryRows=9`、`rowsDigest=7da5e2fe5038…`。所有大集请求**不启用瞬时重试**（`noRetry`），保留首次真实结果：

| 序号 | 请求 | HTTP / 耗时 | 结果 |
|---|---|---|---|
| 1 | `usage?user=uat-big&hours=168&limit=50`（主脚本首屏） | **503** / 19,630.6 ms | `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded` |
| 1 | `export?pack=closure_v1&user=uat-big&hours=168&limit=50`（无 `closureCursor`） | **503** / 17,704.7 ms | 同上 |
| 2 | `usage?user=uat-big&hours=168&limit=50`（独立重探 #1，`noRetry`） | **503** / 19.35 s | 同上 |
| 3 | `usage?user=uat-big&hours=168&limit=50`（独立重探 #2，`noRetry`） | **503** / 17.60 s | 同上 |

因此以下必测断言**均未达成 / 未执行**（不伪造）：

- `usage` 首屏 200、`returned=50`、`totalMatched=104978`、`partial_page`、`pagination_more.count=104928`、`closureCursor` 非空：**FAIL（未取得响应）**；
- 用 `closureCursor` 启动 `export?pack=closure_v1` 首屏 200：**未执行（无游标，且无游标请求亦 503）**；
- 双链各翻取 5 页 `limit=500`（覆盖 50 + 5×500 = 2,550 条）与 SQL 预言逐页核对键集/顺序、S/时间窗/快照、四维 9 组八桶闭合、CSV sha256 与行数：**未执行（0 页 / 0 条）**。

### 失败定位证据（堆 OOM 已消除，剩余阻断为 15 s 读事务预算）

- **前次 Worker V8 堆 OOM 未再出现**：本次 4 次大集请求（含 2 次主脚本与 2 次独立重探）全部返回 `read_transaction_budget_exceeded`，容器与 Worker 日志中无 `JS heap out of memory`；大集窗口内容器内存峰值 607.2 MiB、`memory.events` 保持 `oom 0 / oom_kill 0`、进程 PID 不变，说明 256 MiB L 档 Worker 堆已容纳本次工作集，堆上限不再是当前阻断。
- **当前阻断为 15 s 读事务预算**：`reconciliation-read-worker.mjs` 固定 `READ_TXN_BUDGET_MS=15_000`，`collectUsageRows` 在单游标扫描 104,978 行期间每 500 行调用 `assertReadTxnBudget`。请求总耗时约 17.6–19.6 s，其中 Worker 在 15 s 预算点抛出 `read_transaction_budget_exceeded`。
- **容器内独立测量**（只读，与产品同窗口 `uat-big` 104,978 行、36 列投影、`ORDER BY ts ASC, id ASC` 单游标 `iterate`）：
  - 仅 `id` 覆盖索引扫描 104,978 行：497 ms；
  - 36 列投影 + 逐行字节上界估算 + 行数组：9,056–22,242 ms（随宿主争用波动），单次进程 CPU 最高约 13.7 s；
  - 宿主与容器同负载纯 CPU 对照（4×10⁷ 次循环）：宿主 user 120–137 ms，容器 user 430–525 ms（约 3.5–4× 慢）；`/proc/loadavg`（容器内可见共享 VM）约 11–18.8；
  - 容器空闲时 cgroup CPU 实测约 1.55 core / 2C：`webui-replace-supervisor-tick.ts` 每 2 s 由 `tsx` 启动一次，单次约 user 2.0 s + sys 0.5 s；另有周期性 `diagnostic-collector` 子进程。两者共同占用 2C 配额内约 1.5 core，读 Worker 在扫描期间仅获得剩余约 0.5 core；
  - 同窗口复测期宿主 load average 约 9.3–10.8（10 核 / 16 GB，宿主可用内存约 104 MB、swap 使用约 13.5 GB），VM 侧 CPU 吞吐明显下降，进一步放大 15 s 预算压力。以上为实测环境观测，不替代 SC-04 失败结论。

同窗口运行、内存与环境观测：

| 项 | 实测 | 判定 |
|---|---|---|
| 进程替换 | 窗口内容器 PID `2191310→2191310`；`RestartCount 0→0`；`OOMKilled=false`；`webui-exit 0→0`、`webui-replace 0→0`；`/api/version` 仍为 `88891242…`、`gitDirty=false` | PASS（窗口内零替换） |
| 内存门 | `memory.max=4294967296`；`memory.current` 峰值 `636,731,392 B`（607.2 MiB），低于 `3072 MiB` 门限，余量 2464.8 MiB；采样 41 次；结束回落 417,103,872 B；`memory.events` 无 oom/oom_kill 增长 | PASS |
| 资源硬限 | `memory.max=4294967296`、`cpu.max=200000 100000`（每次请求前后与 R0 一致） | PASS |
| 独立 `/api/livez` 探针 | 113 次：113 次 HTTP 200、**0 次失败**（失败率 0.00%）；p50 53.3 ms、p95 268 ms、max 499.5 ms | PASS |
| 请求失败 / 首屏 | 见上表：4 次大集请求全部 503（`read_transaction_budget_exceeded`） | **FAIL** |

## 新 SHA 快速回归确认

| 项 | 实测 | 判定 |
|---|---|---|
| 105 条小集双链首/中/末页 | `usage` 与 `closure_v1` 均 3/3 HTTP 200；`returned=[50,50,5]`；`complete=[false,false,true]`；`status=[partial_page,partial_page,complete]`；`pagination_more=[55,55,null]`；`totalMatched=105`；末页 `nextCursor=null`；同 `S=368`、同快照 `982f9162691c…`、同时间窗 `2026-12-25T13:17:14.568Z–14:17:14.568Z`，上下文/规则签名全程一致 | PASS |
| SQL 预言与 CSV | oracle `total=105`、逐页键集与 usage/closure 全匹配、唯一键 105；3 页 closure 汇总均与独立 SQL 预言一致；3 页 5 文件 `sha256`/`rowCount`/`manifest` 全部一致（首屏明细行 50/50/50/51、summary 13；摘要 `1a82ec4fcddf…`、`0bef0feb0fd5…`、`5470d38790e1…`、`86764160df8e…`、`9b94bc5c10ed…`） | PASS |
| P0-1 状态端口 | summary 全组八桶闭合；非 unknown 桶合计 `[365,365,365]`；明细 `primaryStatus` 与 SQL 逐 unit 一致（0 mismatch）；全 8 桶均观测到：`succeeded/failed/denied/budget_stopped/cancelled/timeout/indeterminate/unknown`；unknown 均带 `not_collected` | PASS |
| P0-2 `turnId` 回放筛选 | 当前 DB `uat-v061-small-010`（id `105105`）`lucy_turn_id=uat-v061-turn-a`；`usage?turnId=uat-v061-turn-a` 200、10 条且**不含**该行，`turnId=uat-v061-turn-b` 200、10 条且**含**该行；两边 `oracle=10`；closure_v1 两查询均 200、明细 `turnId` 全匹配、summary 与 SQL 一致、CSV 校验通过 | PASS |
| 非法游标 | `usage?...&cursor=v1.aaaa.bbbb.cccc` → 400 `RECONCILIATION_CURSOR_INVALID`（528.7 ms） | PASS |
| 未登录 | 无 Cookie `usage` → 401 `AUTH_REQUIRED` | PASS |
| 单行缺证 | 注入 `uat-v061-anchor-fact-2` `ledger_seq=NULL` 后正式 `usage` → 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（4,393.2 ms），`fail_closed`，缺 `as_of_proof_missing_base_facts=1`、`as_of_proof_missing_aggregates=1`，`next.action=use_diagnostic`；恢复后 200（4,394.9 ms），故障清除且触发器 0 残留 | PASS |
| 纯 MCP 对照 | `initialize` HTTP 200 / 1,728.8 ms（`semantic-mcp-gateway 0.16.0`）；`notifications/initialized` 202 / 260.3 ms；`tools/list` HTTP 200 / 117.6 ms（10 个工具）；只读 `data_catalog_list`（`demo-mysql`）HTTP 200 / 255.5 ms，`isError=null` 无 JSON-RPC error | PASS |
| 容器日志脱敏扫描 | 1,530 行 / 297,238 B：原始游标模式匹配 0；已知 Cookie（含 `lucy_admin_session=`）/owner 测试口令/引导令牌/demo token 明文命中 0；`Bearer ...` 0；Cookie/Authorization 头 0 | PASS |

## 未覆盖 / 已剥离项

- **因 SC-04 首屏 503 未执行**：104,978 条大集双链 6 页逐页核对（key/S/时间窗/快照/9 组八桶/CSV sha256 与行数）与两端 `limit=500` 翻页、以及需要 `closureCursor` 的 `export?pack=closure_v1` 首屏。
- 本次为针对 SC-04 Worker 堆修复与新 SHA 的定向复测，未重跑 SC-01a 三类 409 全矩阵、SC-02a/b 页间写入隔离、SC-03 角色/游标错配/重启换代/meta-audit 写失败、SC-05a 旧五类 CSV 兼容与断连恢复等完整矩阵；新 SHA 仅做上表快速回归。
- R0 `/api/health` 的 `ktxRuntime.ready=true` 仍为 **FAIL**（如实保留，未以探针替代或改配置绕过）。
- 按 v0.6.1 路线 A 已剥离的 S 档 2C/2Gi 控制面树门与校准、跨进程多写者撤权、F09 内存预留表/422 页全链压测等仍不在本次范围。

## 清场确认

执行 `docker compose -f inbox/uat-req0289-compose.yml -p lucy-req0289-uat-v061 down`（未加 `-v`，保留具名卷）。

- `down` 返回 0；`docker compose ... ps -a` 无任何容器；`docker ps -a --filter name=lucy-req0289-uat-v061` 无匹配。
- 具名卷 `lucy-req0289-uat-v061_lucy-uat-data` 保留；清场前容器状态 `running`、`OOMKilled=false`、`RestartCount=0`。
- 原始脱敏证据（checks/raw/logs）位于 `inbox/uat-req0289-v061/out-retest3/`（gitignored）；首败报告与前两次复测报告均未改动。

**总判定：FAIL。** 通过面：R0 候选/镜像/资源/卷完整性（除 `/api/health ktxRuntime.ready`）、105 条小集双链与 P0-1/P0-2、400/401/409 契约、纯 MCP 对照、日志脱敏、内存门与零进程替换及清场。阻断项：**SC-04 / Day-0 104,978 条大集首屏持续 503 `read_transaction_budget_exceeded`**——Worker 256 MiB 堆已消除前次 `JS heap out of memory`（峰值 607.2 MiB、`oom 0 / oom_kill 0`、进程零替换），但 2C 容器在当前宿主高争用与周期性 `tsx` supervisor/diagnostic 子进程占用约 1.5/2 core 的条件下，36 列投影扫描 104,978 行超过 15 s 读事务预算，未取得 `closureCursor` 与任何大集页；以及 R0 `/api/health` `ktxRuntime.ready=false`。
