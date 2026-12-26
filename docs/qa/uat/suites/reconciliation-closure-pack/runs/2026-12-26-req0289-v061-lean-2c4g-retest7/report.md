# REQ-0289 v0.6.1 路线 A · 隔离 Docker `lean`（2C/4Gi）SC-04 复测（retest7 · Worker 预打包免 tsx）

2026-12-26（上海） · **FAIL** · S4.2 · 候选 `4b610f67` · [用例](../../cases.md) · [夹具](../../fixtures.md) · [首败报告](../2026-12-26-req0289-v061-lean-2c4g/report.md) · [第一次复测](../2026-12-26-req0289-v061-lean-2c4g-retest/report.md) · [第二次复测](../2026-12-26-req0289-v061-lean-2c4g-retest2/report.md) · [第三次复测](../2026-12-26-req0289-v061-lean-2c4g-retest3/report.md) · [第四次复测](../2026-12-26-req0289-v061-lean-2c4g-retest4/report.md) · [第五次复测](../2026-12-26-req0289-v061-lean-2c4g-retest5/report.md) · [第六次复测](../2026-12-26-req0289-v061-lean-2c4g-retest6/report.md)

**结论：FAIL。** 本轮在 `HEAD=4b610f675d3880ea78959aa92689193411eee48b`（`perf(req0289): pre-bundle reconciliation worker runtime via esbuild to skip per-page tsx cold start`）上重建镜像，在保留卷 `lucy-req0289-uat-v061_lucy-uat-data` 与 2C/4Gi 硬限上执行 retest7。R0 全部 PASS（`/api/version` 为最新 `gitSha` 且 `gitDirty=false`、`/api/health status=ok` 且 `ktxRuntime.ready=true`、2C/4Gi 硬限与 cgroup 一致、Worker 预打包产物存在且环境变量已导出）。夹具时间窗已按任务要求校准：`uat-big` 104,978 条全部平移进当前 `hours=168` 窗口，首屏 `totalMatched=104978`、`pagination_more.count=104928` 基线满足。105 条小集双链 50/50/5、P0-1、P0-2、400/401/409 契约、纯 MCP 对照、容器日志脱敏、回归后 `/api/health` 与清场全部 PASS。

**阻断项仍在 SC-04 读事务预算**：

- **干净尝试 1**（宿主 load average `10.86 / 10.93 / 10.23`）：`usage` 首屏 200（19,514.8 ms，`returned=50`、`totalMatched=104978`、`partial_page`、`pagination_more.count=104928`、`closureCursor` 非空、`asOfProof.ok=true`、`S=508`）；同 S `closure_v1` 首屏在 15,631.9 ms 后返回 **HTTP 503 `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded`**。双链在首屏即中断，后续 10 页与独立 SQL 逐页核对/CSV 核对未执行。
- **干净尝试 2**（紧接尝试 1，宿主 load average 降至 `5.16` 后重测）：`usage` 首屏与 `closure_v1` 首屏**均**返回 **HTTP 503 `read_transaction_budget_exceeded`**（16,120.3 ms / 15,764.3 ms，容器持续饱和约 1.87 / 1.79 core，节流 131/164 与 103/161 周期），两链均在首屏失败。
- 两次尝试中 `usage-1`/`closure-1` 的页内 cgroup 实际 CPU 分别为 34.92 / 28.24 CPU·s（尝试 1）与 30.10 / 28.13 CPU·s（尝试 2），远超 15 s 读事务预算可容纳的工作量；retest6 中 `closure-1` 在 100,603 条窗口下为 20.00 CPU·s / 12,314.9 ms 且 200，本轮 104,978 条（+4.35%）与更高的宿主争用下 `closure-1` 触及 15 s 预算。读 Worker 事务内预算 `READ_TXN_BUDGET_MS=15_000` 在 Worker 内 `BEGIN` 后开始计时（预打包主要消除 Worker 冷启加载 `tsx` 的开销，不提高该事务内 15 s 上限）；R0 已确认本次运行时确实具备预打包产物并导出了 `LUCY_RECONCILIATION_WORKER_BUNDLE`，但该优化不足以让 104,978 条首屏在 2C 配额内落入读事务预算。

## 候选身份、镜像与边界

| 项 | 实值 |
|---|---|
| 分支 / 提交 | `fix/req0289-v06-reconciliation` @ `4b610f675d3880ea78959aa92689193411eee48b`（工作区干净；相对 `e9483a87` 为 Worker 预打包提交） |
| `/api/version` | `lucyVersion=0.44.2`、`gitSha=4b610f675d3880ea78959aa92689193411eee48b`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 镜像 | `project-lucy:req0289-v061-4b610f67`，镜像 ID `sha256:c185f2ef861ef872b6815abab44f531500a6f9965525c3895adec8d6c5c105db`，linux/arm64，5,659,682,489 B（按 `HEAD=4b610f67` 重新 `compose build`） |
| 构建身份 | 容器内 `/app/BUILD_REVISION=4b610f675d3880ea78959aa92689193411eee48b`；Node `v22.23.5` |
| Compose | 复用 `inbox/uat-req0289-compose.yml`（仅将忽略目录内 `LUCY_GIT_SHA` 与镜像 tag 更新为 `4b610f67`），项目名 `-p lucy-req0289-uat-v061`；`cpus: 2`、`mem_limit: 4g` 未变 |
| 数据卷 | 复用隔离卷 `lucy-req0289-uat-v061_lucy-uat-data`（清场后保留） |
| 容器资源 | `HostConfig.Memory=4294967296`、`HostConfig.NanoCpus=2000000000`；cgroup `memory.max=4294967296`、`cpu.max=200000 100000` |
| 运行平台 | 本机 macOS / Apple M4（arm64）/ OrbStack；仅用合成数据、未触碰客户数据、未出包。SC-04 干净尝试 1 前宿主 load average `10.86 / 10.93 / 10.23`；尝试 2 前 `5.16 / 9.13 / 9.62`（10 核 / 16 GB，非独占） |

## 夹具时间窗校准（仅平移合成大集时间戳）

按要求在启动测试前将保留卷中 `user_id='uat-big'` 的合成大集 `ts` 整体平移到当前时间之前的 150h 区间内，保持 24 个时间桶、104,978 行及除 `ts` 外全部字段不变。

| 项 | 平移前（实测） | 平移后（实测） |
|---|---|---|
| 行数 | 104,978 | 104,978 |
| 时间范围 | `2026-12-19T02:17:14.568Z` .. `2026-12-25T08:17:14.568Z`（跨度 150h） | `2026-12-19T13:37:21.273Z` .. `2026-12-25T19:37:21.273Z`（跨度 150h） |
| 时间桶 | 24 桶，计数 `4375,4375,4374×22` | 24 桶，计数 `4375,4375,4374×22`（逐桶一致） |
| 相对当前时间（`now=2026-12-26T05:44:11.679Z`） | 最早桶已滚出 `hours=168`（窗口起点 `2026-12-19T05:44Z`），仅命中 100,603 条 | 最早桶距今 **160.114h**、最晚桶距今 **10.114h**，全部位于 `hours=168` 窗口（起点 `2026-12-19T05:44:11.679Z`）内 |
| 非 `ts` 字段摘要 | `sha256=0c1dfc91dbb54103…`（137 列除 `ts` 外按 id 排序） | `sha256=0c1dfc91dbb54103eb497dcdaea37d456b267adf3d91b49c2e178a15648133e3`（与平移前完全一致） |
| 关联来源 | `access_log_sources` 2 行（id 17/18） | 同步平移 `ts`/`created_at` 至 `2026-12-23T15:26:55.186Z`（与大集对应桶一致） |
| 序号/账本 | `ledger_seq` 全部为 0（min=max=0），触发器 `[]` | 不变（min=max=0，触发器 `[]`） |

校准过程备注（如实留档）：第一次平移脚本误用“按 id 排序的首尾行”而非 `MIN(ts)/MAX(ts)` 计算偏移，首次平移后的区间为 `2026-12-25T13:00:49.278Z..2026-12-31T19:00:49.278Z`（超出当前 168h 窗口）；随后以真实 `MIN/MAX(ts)` 做第二次整体平移纠正为最终区间，并重启 `lucy` 容器清空内存态后才开始 R0 与测试（两次平移之间未发起任何对账测试请求）。最终校准由只读流式校验确认：`count=104,978`、24 桶、`allInWindow=true`、非 `ts` 摘要与平移前一致（`digestMatchesFirstShift=true`）。证据见 `out-retest7/raw/fixture-shift.json`、`out-retest7/raw/fixture-verify.json`。

## R0 环境与候选核对

| 检查 | 实测 | 判定 |
|---|---|---|
| `/api/version` | 200；`gitSha=4b610f675d3880ea78959aa92689193411eee48b`、`gitDirty=false`、`lucyVersion=0.44.2`、`ktx=0.16.0` | PASS |
| `/api/health` | HTTP 200、`status=ok`、`ktxRuntime.ready=true`、`status=ready`、`detail="status: ready"`（R0 脚本执行时容器已就绪，`waitedMs=0`；预检冷启首次就绪 46,576 ms、重启后就绪 13,410–29,235 ms） | PASS |
| `/api/readyz` | HTTP 200 | PASS |
| HostConfig | `Memory=4294967296`、`NanoCpus=2000000000` | PASS |
| cgroup | `memory.max=4294967296`、`cpu.max=200000 100000` | PASS |
| 镜像构建身份 | `BUILD_REVISION=4b610f675d3880ea78959aa92689193411eee48b`，与 `/api/version` 一致 | PASS |
| 账号 / 故障注入面 | owner 登录成功（`role=owner`）；`/api/admin/audit/test-faults` 200 | PASS |
| 审计库基线 | `ledger_seq` 存在、无隐藏列；`asof_meta.baseline=0`；`security_projection_cursor=506`、`security.maxSeq=507`、`count=507`；触发器 audit/security 均为 `[]` | PASS |
| 夹具计数 | `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978`（`synthetic=105,088`、`access_log_total=105,117`） | PASS |
| Worker 预打包产物 | 容器内 `/app/webui/node_modules/.cache/lucy-reconciliation-worker-runtime.mjs` 存在，**178,103 B**（约 174 KiB） | PASS |
| Worker 环境变量 | webui 进程（pid 299，`node --import …tsx server/index.ts`）`/proc/299/environ` 中存在 `LUCY_RECONCILIATION_WORKER_BUNDLE=/app/webui/node_modules/.cache/lucy-reconciliation-worker-runtime.mjs` | PASS |

## SC-04 & Day-0 · 168h 104,978 条大集抽样对账

独立 SQL 预言预计算两次尝试均成功：`total=104,978`、`keys=104,978`、`tsRange=2026-12-19T13:37:21.273Z..2026-12-25T19:37:21.273Z`、四维汇总 `summaryRows=9`、`rowsDigest=f68bee9a4208…`。所有大集请求**不启用瞬时重试**（`noRetry`）。

### 干净尝试 1（首次真实结果）

| 序号 | 请求 | HTTP / 耗时 | 返回与校验摘要 | cgroup CPU / 节流 | 判定 |
|---|---|---|---|---|---|
| 1 | `usage?user=uat-big&hours=168&limit=50` 首屏 | **200** / 19,514.8 ms | `returned=50`、`complete=false`、`partial_page`、`totalMatched=104978`、`pagination_more.count=104928`、`closureCursor` 非空、`asOfProof.ok=true`、`S=508`、窗口 `2026-12-19T05:47:08.599Z..2026-12-26T05:47:08.599Z` | 34.92 CPU·s（约 1.79 core）；throttled 118/199 | 200 与协议/数量形态 PASS |
| 1 | `export?pack=closure_v1&user=uat-big&hours=168&limit=50&cursor=<closureCursor>` 首屏 | **503** / 15,631.9 ms | `RECONCILIATION_RESOURCE_LIMIT`：`对账工作量超限：read_transaction_budget_exceeded` | 28.24 CPU·s（约 1.81 core）；throttled 82/163 | **FAIL** |

### 干净尝试 2（尝试 1 后宿主 load 回落重测）

| 序号 | 请求 | HTTP / 耗时 | 返回与校验摘要 | cgroup CPU / 节流 | 判定 |
|---|---|---|---|---|---|
| 1 | `usage?user=uat-big&hours=168&limit=50` 首屏 | **503** / 16,120.3 ms | `RECONCILIATION_RESOURCE_LIMIT`：`read_transaction_budget_exceeded` | 30.10 CPU·s（约 1.87 core）；throttled 131/164（80%） | **FAIL** |
| 1 | `export?pack=closure_v1…&cursor=<closureCursor>` 首屏 | **503** / 15,764.3 ms | `RECONCILIATION_RESOURCE_LIMIT`：`read_transaction_budget_exceeded` | 28.13 CPU·s（约 1.78 core）；throttled 103/161（64%） | **FAIL** |

两次尝试均在首屏（尝试 1 为 `closure-1`，尝试 2 为 `usage-1`/`closure-1`）触发 15 s 读事务预算，双链中断。以下必测断言**未达成 / 未执行**（不伪造）：

- 同 S `closure_v1` 首屏 200：**FAIL**（尝试 1 503；尝试 2 503）；
- 两端各连续翻取 5 页（`limit=500`，共覆盖首屏 50 + 5×500 = 2,550 条，共 12 页 200）：**未达成 / 未执行**（无任何后续页请求）；
- 与独立 SQL 预言逐页核对键集/顺序、S/时间窗、四维 9 组八桶闭合、CSV sha256 与行数：**未执行**（链路首屏即中断，脚本仅在整链完成后才做逐页核对；两轮共仅发出 4 个大集请求，均记于上表）。

同窗口运行、内存与环境观测（尝试 1 为准，尝试 2 附注）：

| 项 | 实测 | 判定 |
|---|---|---|
| 进程替换 | 窗口内容器 PID `3139624→3139624`；`RestartCount 0→0`；`OOMKilled=false`；`webui-exit 2→2`、`webui-replace 0→0`；`/api/version` 仍为 `4b610f67…`、`gitDirty=false` | PASS |
| 内存门 | 尝试 1 峰值 **710,832,128 B（677.9 MiB）** < 3072 MiB（余量 2394.1 MiB），采样 57 次，`memory.events` `oom 0 / oom_kill 0`，结束回落 476,340,224 B；尝试 2 峰值 709,554,176 B（676.7 MiB），采样 32 次 | PASS |
| 资源硬限 | `memory.max=4294967296`、`cpu.max=200000 100000`（请求前后一致） | PASS |
| 独立 `/api/livez` 探针 | 尝试 1：127 次，127 次 200、**0 失败**（0.00%），p50 16.2 ms、p95 101.4 ms、max 219.2 ms；尝试 2：93 次，90 次 200、3 次失败（3.23%，>1000 ms 探针超时），p50 39.8 ms、p95 331.7 ms、max 1006.4 ms | 尝试 1 PASS；尝试 2 3 次探针超时 |
| 诊断收集延期 | 尝试 1：页面在途期间 `collectorStartsDuringPage=0`、`collectorActivityDuringPage=0`、`closesDuringPage=0`；尝试 2：`startsDuringPage=0`、`activityDuringPage=0`、`closesDuringPage=1`（`abortedClosesDuringPage=1`，页面开始前已在途被 SIGKILL） | PASS |
| 请求失败 / 首屏基线 | 尝试 1 `usage-1` 200 且 `totalMatched=104978`、`pagination_more.count=104928`（满足任务基线）；`closure-1` 503；尝试 2 两首屏 503 | **FAIL** |

## 新 SHA 快速回归确认

| 项 | 实测 | 判定 |
|---|---|---|
| 105 条小集双链首/中/末页 | `usage` 与 `closure_v1` 均 3/3 HTTP 200；`returned=[50,50,5]`；`complete=[false,false,true]`；`status=[partial_page,partial_page,complete]`；`pagination_more=[55,55,null]`；`totalMatched=105`；末页 `nextCursor=null`；同 `S=512`、同快照 `c206a2d5256f…`，上下文/规则签名全程一致 | PASS |
| SQL 预言与 CSV | oracle `total=105`、逐页键集与 usage/closure 全匹配、唯一键 105；3 页 closure 汇总均与独立 SQL 预言一致；3 页 5 文件 `sha256`/`rowCount`/`manifest` 全部一致；摘要 digest `52647e3ce83f…` | PASS |
| P0-1 状态端口 | summary 全组八桶闭合；非 unknown 桶合计 `[365,365,365]`；明细 `primaryStatus` 与 SQL 逐 unit 一致（0 mismatch）；全 8 桶均观测到：`succeeded/failed/denied/budget_stopped/cancelled/timeout/indeterminate/unknown` | PASS |
| P0-2 `turnId` 回放筛选 | 当前 DB `uat-v061-small-010`（id `105105`）`lucy_turn_id=uat-v061-turn-a`；`usage?turnId=uat-v061-turn-a` 200、10 条且**不含**该行，`turnId=uat-v061-turn-b` 200、10 条且**含**该行；两边 `oracle=10`；closure_v1 两查询均 200、明细 `turnId` 全匹配、summary 与 SQL 一致、CSV 校验通过 | PASS |
| 非法游标 | `usage?...&cursor=v1.aaaa.bbbb.cccc` → 400 `RECONCILIATION_CURSOR_INVALID`（91.1 ms） | PASS |
| 未登录 | 无 Cookie `usage` → 401 `AUTH_REQUIRED` | PASS |
| 单行缺证 | 注入 `uat-v061-anchor-fact-2` `ledger_seq=NULL` 后正式 `usage` → 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（1,477.5 ms），缺 `as_of_proof_missing_base_facts=1`、`as_of_proof_missing_aggregates=1`，`next.action=use_diagnostic`；恢复后 200（800.7 ms），触发器 0 残留 | PASS |
| 纯 MCP 对照 | `initialize` HTTP 200 / 1,866.8 ms（`semantic-mcp-gateway`）；`notifications/initialized` 202；`tools/list` HTTP 200 / 633.5 ms（10 个工具）；只读 `data_catalog_list`（`demo-mysql`）HTTP 200 / 156.8 ms，`isError=null` 无 JSON-RPC error | PASS |
| 回归后健康状态 | `/api/health` HTTP 200、`status=ok`、`ktxRuntime.ready=true`、`detail="status: ready"`；`/api/version` 仍为 `4b610f67…`、`gitDirty=false` | PASS |
| 容器日志脱敏扫描 | 1,467 行 / 282,944 B：原始游标模式匹配 0；已知 Cookie/owner 测试口令/引导令牌/demo token 明文命中 0；`Bearer ...` 0；Cookie/Authorization 头 0 | PASS |

## 未覆盖 / 已剥离项

- **因 SC-04 首屏 503 未完成**：104,978 条大集双链首屏之后的全部页面、双链各 6 页共 2,550 条与独立 SQL 预言的逐页键集/顺序、S/时间窗/快照、四维 9 组八桶闭合、CSV sha256 与行数完整核对。
- 本次为 SC-04 定向复测与新 SHA 快速回归，未重跑 SC-01a 三类 409 全矩阵、SC-02a/b 页间写入隔离、SC-03 角色/游标错配/重启换代/meta-audit 写失败、SC-05a 旧五类 CSV 兼容与断连恢复等完整矩阵。
- 按 v0.6.1 路线 A 已剥离的 S 档 2C/2Gi 控制面树门与校准、跨进程多写者撤权、F09 内存预留表/422 页全链压测等仍不在本次范围。
- 夹具校准存在一次先错后纠的等量平移（详见上文「夹具时间窗校准」备注），最终夹具状态已验证为 104,978 行、24 桶、原区间整体平移约 +11.34h 后全部落在当前 168h 窗口内，非 `ts` 字段摘要与校前一致。
- 两次干净尝试的原始脱敏证据分别留档于 `inbox/uat-req0289-v061/out-retest7/`（尝试 1 + R0/回归/清场）与 `inbox/uat-req0289-v061/out-retest7-attempt2/`（尝试 2，gitignored）。

## 清场确认

执行 `docker compose -f inbox/uat-req0289-compose.yml -p lucy-req0289-uat-v061 down`（未加 `-v`，保留具名卷）。

- `down` 返回 0；`docker compose ... ps -a` 无任何容器；`docker ps -a --filter name=lucy-req0289-uat-v061` 无匹配。
- 具名卷 `lucy-req0289-uat-v061_lucy-uat-data` 保留；清场前容器状态 `running`、`oomKilled=false`、`restartCount=0`。
- 首败报告与前七份复测报告未改动；本轮测试过程未改产品代码，仅新增本报告并同步更新 `docs/qa/uat/INDEX.md`。

**总判定：FAIL。** 通过面：R0 全部核对项（最新 `gitSha`、`gitDirty=false`、`/api/health status=ok`、`ktxRuntime.ready=true`、2C/4Gi 硬限与 cgroup 一致、Worker 预打包产物 178,103 B 存在且 `LUCY_RECONCILIATION_WORKER_BUNDLE` 已导出）、夹具时间窗校准（104,978 条全部落入 `hours=168`、24 桶与全部非 `ts` 字段不变）、尝试 1 `usage` 首屏 200 且 `totalMatched=104978`/`pagination_more.count=104928`（尝试 2 为 503）、诊断收集在页面在途期间零新起零活动、105 条小集双链 50/50/5、P0-1/P0-2、400/401/409 契约、纯 MCP 对照、内存门（峰值 677.9 MiB < 3072 MiB）、零进程替换、回归后 `/api/health`、日志脱敏与清场。阻断项：**SC-04 104,978 条大集双链在首屏即失败——干净尝试 1 `closure-1`、尝试 2 `usage-1`/`closure-1` 均返回 HTTP 503 `RECONCILIATION_RESOURCE_LIMIT`（`read_transaction_budget_exceeded`，页内约 28–35 CPU·s、2C 配额持续打满 64%–80% 周期节流），Worker 预打包优化未使读事务预算内的扫描/汇总降至 15 s 以内，12 页逐页实测与 SQL/CSV 对照未达成。**
