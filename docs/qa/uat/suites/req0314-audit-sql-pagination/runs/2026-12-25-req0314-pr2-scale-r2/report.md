# REQ-0314 PR2 UAT 报告 — Retest R2：隔离 Docker `scale`（2C/2Gi，复用 100 万行卷）+ 真实前台 Chrome（`E10`–`E18`）

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR2 范围：`ASPG-08`–`ASPG-11`，`SC-08`–`SC-12`、`E10`–`E18`） |
| 运行 ID | `2026-12-25-req0314-pr2-scale-r2` |
| 执行时间 | 2026-12-25（UTC 01:30–02:13 采集；其后收尾与取证） |
| 分支 / HEAD | `feat/req0314-pr2-site-wide-large-window` / `74fc44bd9515bcf36a8f57b0a86416469075c773`（短 SHA `74fc44bd`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0314-pr2-74fc44bd`，ID `sha256:77566ff61acd5fe119c1ad152aaec65063540c088b817cc6edc4ce29e2fc50f3`（5,639,083,552 B，arm64；`/app/BUILD_REVISION` = `74fc44bd9515bcf36a8f57b0a86416469075c773`） |
| 产品版本 | `0.44.2`（`/api/health` `lucyVersion`；`gitSha=74fc44bd9515bcf36a8f57b0a86416469075c773`、`gitDirty=false`） |
| 环境档位 | 隔离 compose 项目 `lucy-uat-req0314`，WebUI `127.0.0.1:55291`，Proxy `127.0.0.1:57991`，复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`（**未重灌**） |
| **最终判定** | **FAIL** — `ASPG-08` **PASS**；`ASPG-09` 严格 10 连调 P95 3,504 ms（冷 Worker 启动）≥ 200 ms；`ASPG-10` 命中 v1 未让出全表扫握手查询（2 次 `confirmed_stall` + 泄漏临时 ZIP）与 v2 约 9.79 s 主循环阻塞（第 3 次 `confirmed_stall`）；`ASPG-11` 命中 monitor Worker 30 s 超时 `503`、governance `/api/livez` P99 527 ms、reconciliation 主循环阻塞（第 4 次 `confirmed_stall`，替换预算耗尽致 WebUI 停机 15 分 42 秒）。全程 **4 次 `confirmed_stall`**（期望 0）、**2 个泄漏临时 ZIP**（期望 0）。按硬约束 8 如实判定 **FAIL**。 |

## 1. 隔离环境、候选镜像与启动

### 1.1 构建与镜像

| 项 | 实测 |
| --- | --- |
| 构建命令 | `docker --context=default buildx build --builder default --load --platform linux/arm64 --build-arg KTX_VERSION=0.16.0 --build-arg TARGETPLATFORM=linux/arm64 --build-arg TARGETARCH=arm64 --build-arg LUCY_GIT_SHA=74fc44bd9515bcf36a8f57b0a86416469075c773 --build-arg LUCY_GIT_DIRTY=0 -t project-lucy:uat-req0314-pr2-74fc44bd .`（`BUILD_EXIT=0`） |
| 镜像 | `project-lucy:uat-req0314-pr2-74fc44bd`，`sha256:77566ff6…`，5,639,083,552 B，arm64 |
| `/app/BUILD_REVISION` | `74fc44bd9515bcf36a8f57b0a86416469075c773` |
| `/api/health` | `status=degraded`、`gitSha=74fc44bd…`、`gitDirty=false`、`lucyVersion=0.44.2`；`policy.healthy=false`（`degradedAgents=[demo_agent,east_agent]`，与复用卷授权夹具一致）；`ktxRuntime=ready` |

### 1.2 复用卷、认证重置与启动

- 复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`，**未重灌**；仅重置 WebUI 认证状态：删除 `/data/lucy/webui/config/admins.yaml`，将 `security.sqlite` 的 `bootstrap_state` 置为 `open`（`consumed_at/consumed_by_uid` 置空），清空 `admin_sessions` / `pending_operations` / `auth_rate_buckets`；`audit.sqlite` 与 `access.yaml` 完整保留（重置前 `audit.sqlite` mtime 保持为 2026-12-25 00:54）。临时 bootstrap token 引导临时 owner `uatowner-pr2r2`：**200 @ 227 ms**，`/api/auth/me` role=owner，`/api/auth/status` authMode=required。
- 启动轮询（2026-12-25T01:30:20.202Z 起，250 ms 间隔）：首个 `/api/livez` 200 于 **46,484 ms**（01:31:06.987Z）；首个 `/api/readyz` 200 于 **48,143 ms**（01:31:08.387Z）。
- 启动后确认 `ensureAuditTraceIndexes` 在后台自动创建新索引 **`idx_al_assoc_ts`**：

| 事件 | 时间戳（容器日志） | 说明 |
| --- | --- | --- |
| 后台索引调度 | `2026-12-25T01:30:20.162Z` | `scheduling background indexes [idx_al_assoc_ts]` |
| 首次尝试开始 | `01:30:20.232Z` | — |
| 首次尝试失败 | `01:30:32.659Z` | `failed idx_al_assoc_ts: database or disk is full`（容器/宿主瞬时空间） |
| 自动重试调度 | `01:30:35.461Z` | — |
| 重试开始 | `01:30:39.895Z` | — |
| 重试完成 | `01:30:41.505Z` | `background indexes ready in 6954ms: idx_al_assoc_ts`（`complete … in 6953ms`） |
| Fastify WebUI `Server listening` | `01:31:06.569Z` | 索引完成后 **25.06 s** |
| `Lucy WebUI listening` | `01:31:08.658Z` | — |

结论：首次建索引因瞬时磁盘空间失败后自动重试成功（日志 6,954 ms）；索引完成早于 Fastify 监听 25.06 s，**未阻塞**启动/`/api/livez`/`/api/readyz`。`sqlite_master` 确认 `idx_al_assoc_ts`（`CREATE INDEX idx_al_assoc_ts ON access_log(association_status, ts, id)`）、`idx_als_ts`、`idx_al_ts` 均存在；`access_log`/`access_log_sources`/`conversation_turns`/`inferred_turns` 索引合计 **36**。`audit.sqlite` 由 `1,291,018,240 B` 增至 `1,329,324,032 B`。

### 1.3 容器限额（`docker inspect lucy-uat-req0314-lucy-1`）

| 字段 | 期望 | 实测 |
| --- | --- | --- |
| `NanoCpus` | `2000000000`（2.0 CPU） | `2000000000` |
| `Memory` | `2147483648`（2 GiB） | `2147483648` |
| `MemorySwap` | — | `4294967296` |
| `RestartCount` / `OOMKilled` | `0` / `false` | `0` / `false`（全程） |
| `StartedAt` | — | `2026-12-25T01:30:16.419553108Z` |
| WebUI 进程代际 | — | gen1→gen4 因 `confirmed_stall` 被替换/终止；第 4 次替换预算拒绝后 WebUI 停机；`cooldown_elapsed` 于 `02:05:02.879Z` 启动 gen5（pid 51075），`02:05:13.949Z` 恢复 listening |

## 2. 夹具水位与查询计划

| 计数项 | 实测 |
| --- | --- |
| `access_log` 总数 / 近 30 天（720h） | **1,000,000** / **250,000** |
| `access_log_sources` | **83,467** |
| `conversation_turns`（总 / 30 天） | 30,000 / 30,000 |
| `inferred_turns`（总 / 30 天） | 3,773 / 3,773 |
| `sqlite_stat1` | 54 行（未重跑 `ANALYZE`） |
| `ledger_seq IS NULL`（`access_log`） | **1,000,000**（全部为空） |
| `access_trace_span` | **0** 行 |
| `idx_al_assoc_ts` / `idx_als_ts` / `idx_al_ts` | `true` / `true` / `true`；索引合计 36 |

**`EXPLAIN QUERY PLAN`**（1M 库、30 天窗口，容器内只读 `better-sqlite3`）：

| 查询 | 计划（实测） | 结果行数 | 直接 SQL 耗时 |
| --- | --- | --- | --- |
| `AUDIT_SOURCES_RECORDED_SQL` | `SEARCH als USING INDEX idx_als_ts (ts>? AND ts<?)` + `SEARCH al USING INTEGER PRIMARY KEY (rowid=?)` + `USE TEMP B-TREE FOR GROUP BY` | 2 | 1,830.7 ms |
| `AUDIT_SOURCES_LEGACY_SQL` | `SEARCH al USING INDEX idx_al_trace_cover (ts>? AND ts<?)` + `CORRELATED SCALAR SUBQUERY` + `SEARCH als USING INDEX idx_als_log (access_log_id=?)` + `USE TEMP B-TREE FOR GROUP BY` | 8 | 590.1 ms |
| v1 握手回查（`loadLinkedHandshakeRowsByTurnIds`） | **`SCAN access_log`** + `LIST SUBQUERY` + `SCAN json_each` + `CORRELATED SCALAR SUBQUERY` + `SEARCH ital USING COVERING INDEX sqlite_autoindex_inferred_turn_access_logs_1` | — | 20 turn 块 5,484.5 ms（冷）/ 200 turn 块 1,648.7 ms |

`/api/admin/audit/sources` 两条 SQL 均走索引，**无 `SCAN access_log` 全表扫**；但 v1 握手回查对每个 400-turn 分块执行无时间窗 `SCAN access_log`，且分块循环内**无事件循环让出**，是 `ASPG-10` v1 停顿的直接根因。

**夹具授权观察（不重灌卷、不改夹具）**：复用卷 `ktx.yaml` 仅含 `lucy-ops` 连接，`semantic-layer/sqlite-demo/_schema/main.yaml` 为 `tables: {}` 占位；`access.yaml` 中 `demo_agent`/`east_agent` 的 `sqlite_full`/`sqlite_east` 角色解析失败（`role_resolution_failed:*`），`meta.grant.state=partial`，图节点 **0**、小时明细 **0 行**。该夹具前提影响 `E10`/`E15`/`E18` 的非空拓扑实况，但不改变 `ASPG-08`–`ASPG-11` 的缺陷判定。

## 3. 本地 Lean 回归证明

`cd webui && npx vitest run --maxWorkers=1 server/__tests__/req0314-pr2-site-wide-guardrails.test.ts src/__tests__/req0314-access-map-truncation.test.tsx`：**2/2 文件、21/21 用例通过**（7.30 s）。覆盖 T6–T9（read-only Worker、批量 `resolveTurnsBatch`、截断披露、`EXPLAIN`、默认窗口缓存、流式 ZIP/413、monitor `GROUP BY` 等价、governance `windowClamped`、对账分批）与 `E16` 截断/错误横幅 UI。

## 4. 用例结果（`ASPG-08`–`ASPG-11`）

| 用例 | 结果 | 核心实测 |
| --- | --- | --- |
| `ASPG-08` | **PASS** | 冷 30d `GET /api/admin/access-map?window=720h` **200 @ 8,150.4 ms**（`buildDurationMs=8090`）；暖 **200 @ 9.5 ms**（`fromCache=true`）；`view=table` **200 @ 3,136.4 ms**（build 3123）；**0 次 503**。100 ms `/api/livez` 采样 98 次：P50 9.7 / P95 65.8 / **P99 119.9** / max 119.9 ms，0 非 200；阶段内 0 `confirmed_stall`。真实前台 Chrome `E10`–`E18` 全通过（见 §5）。夹具 `grant.state=partial`、`nodes=0`、明细 0 行。 |
| `ASPG-09` | **FAIL**（严格全 10 次 P95） | 10 次默认窗口全 **200**、`effectiveWindow.defaulted=true`、结构与 `{connections:2, schemas:1, topTables:4, deniedTables:4, tables=topTables}` 一致；耗时 `[3504, 5, 4.3, 12.4, 4.4, 4.8, 8.4, 6.2, 5.3, 5]` ms。**P95(全 10)=3,504 ms ≥ 200 ms**（冷 Worker spawn/tsx）；**稳态调用 2–10 P95=12.4 ms**。32 天守卫 **400 `AUDIT_TIME_RANGE_EXCEEDED`**（`detail={maxDays:31, requestedDays:32}`）；两条 SQL 均走索引（§2）。100 ms livez：P99 123.4 ms，0 非 200。 |
| `ASPG-10` | **FAIL** | turns CSV **PASS**（200，33,773 行，26 列，12,974,037 B，SHA-256 `9aff61b9…a468`）。v1 `export-pack`（72h，`includeProtocol=1`）**仍停摆**：gen1 于 01:35:06 被 `confirmed_stall` 杀掉（status 0 @ 46,860.9 ms），泄漏临时 ZIP **10,116,999 B**；24h 探测复现（gen2 被杀，泄漏 **4,971,599 B**）。v2 `export-pack-v2` **200 @ 12,356.3 ms**、ZIP/manifest SHA-256/as-of 字段齐全，但阻塞事件循环约 **9.79 s** 触发 gen3 `confirmed_stall`；因全库 `ledger_seq=NULL`，0 行导出、`scopeComplete=false`、`diagnosticIncomplete` 31,979 项。问询包首次 503 `SERVICE_DRAINING`（gen3 替换中），重试 **200 @ 1,594.1 ms**，ZIP 有效。30 天 `413` 守卫**实跑通过**（413 @ 205,681.9 ms，中文时间切片提示，临时文件自清理）。容器 `/tmp/lucy-audit-export-*.zip` 终态 **2**（泄漏自 2 次 stall，期望 0）。RSS 峰值约 562.1 MiB / 2 GiB，无 OOM。 |
| `ASPG-11` | **FAIL** | `/api/eval/monitor/field?days=365` 未绑域 200 @ 271.9 ms（`bound:false`）；绑定临时域 `uat-pr2-r2-tmp` 后 **503 `EVAL_MONITOR_FIELD_BUSY` @ 30,141.3 ms**（gen5 复测 30,036.1 ms 仍 503），livez P99 368 / 219.9 ms；临时配置已还原。`governance/overview?hours=1000` **200 @ 21,551 ms**、`windowClamped=true`、`effectiveHours=720`；`agents?hours=720` 两次 **200 @ 20,988.5 / 1,082.1 ms**（缓存命中）；但 livez P99 **527 ms**、max 1,646.2 ms（≥200 ms 断言失败）。`reconciliation/usage?hours=168&mode=diagnostic` **status 0 @ 21,520.9 ms**，livez 4 次 5,005 ms 超时、P99 5,005.3 ms，触发 gen4 `confirmed_stall` 且替换预算拒绝致 WebUI 停机 15 分 42 秒；720/complete 跳过。 |

### 4.1 R1（`d561b96b`）→ R2（`74fc44bd`）对比

| 场景 | R1（`d561b96b`） | R2（`74fc44bd`） |
| --- | --- | --- |
| ASPG-08 冷 30d access-map | 3/3 次 **503** @ 10,635.1 / 15,860.3 / 12,885.7 ms | **200 @ 8,150.4 ms**（build 8,090）；暖 200 @ 9.5 ms；table 200 @ 3,136.4 ms |
| ASPG-08 `/api/livez` P99 | 356.7 ms | **119.9 ms**（0 非 200） |
| ASPG-09 默认 10 连调 | 全 miss，1,627.1–6,431.0 ms；P95 6,431 ms | 全部 200；冷 3,504 ms；调用 2–10 **4.3–12.4 ms**（稳态 P95 12.4 ms）；严格全 10 P95 仍 3,504 ms |
| ASPG-10 turns CSV | 200 @ 36,712.8 ms（33,773 行） | 200 @ 25,195.5 ms（gen1）/ 68,349.6 ms（gen4 干净重跑），同 33,773 行 / 同 SHA-256 |
| ASPG-10 v1 export-pack | 连接中断 + 泄漏 2.37 MB ZIP | **仍中断**：gen1 被杀（`includeProtocol=1` 未被当作 true → 无让出 `SCAN access_log` 握手回查）；泄漏 10,116,999 B；24h 复现泄漏 4,971,599 B |
| ASPG-10 v2 export-pack-v2 | 未及执行（WebUI 已停） | **200 @ 12,356.3 ms**，ZIP/SHA-256/as-of 字段通过，但阻塞 9.79 s 触发 gen3 `confirmed_stall` |
| ASPG-10 问询包 / 413 | 未及执行 | 问询包重试 200 @ 1,594.1 ms；413 **413 @ 205,681.9 ms**（中文时间切片指引，临时文件自清理） |
| ASPG-11 monitor bound | 200 @ 15,759.8 ms（阻塞触发第 4 次 stall） | **503 @ 30,141.3 ms**（Worker 30 s 超时；gen5 复测 30,036.1 ms 仍 503；不再阻塞主循环） |
| ASPG-11 governance | 挂起 26.8 s，触发 stall | **200 @ 21,551 ms**（`windowClamped=true`、`effectiveHours=720`）；agents 20,988.5 / 1,082.1 ms；livez P99 527 ms |
| ASPG-11 reconciliation | 挂起 15.9 s，触发 stall | **仍挂起**：status 0 @ 21,520.9 ms，触发 gen4 `confirmed_stall`，预算拒绝致 WebUI 停机 |
| 全程 `confirmed_stall` | 4 次 | **4 次**（gen1–gen4）；另替换预算拒绝后 WebUI 停机 15 分 42 秒（02:05 冷却恢复 gen5） |
| 泄漏临时 ZIP | 1 个（2,371,641 B） | **2 个**（10,116,999 B + 4,971,599 B） |

### 4.2 `ASPG-08` 明细

| 请求 | 状态 | 耗时（ms） | 服务端 build / 备注 |
| --- | --- | --- | --- |
| `GET /api/admin/access-map?window=720h`（冷 30d） | **200** | 8,150.4 | build 8,090 ms；nodes 0 / edges 0 / `grant.state=partial` / `meta.truncation.truncated=false` |
| `GET /api/admin/access-map?window=720h`（暖） | **200** | 9.5 | `fromCache=true`，build 0 |
| `GET /api/admin/access-map?window=720h&view=table` | **200** | 3,136.4 | build 3,123 ms；`detail.rows=0`, `totalRowCount=0`, `truncated=false`, `cap=2000` |
| 100 ms `/api/livez` 采样（阶段全程） | 200 × 98 | P50 9.7 / P95 65.8 / **P99 119.9** / max 119.9 | 0 非 200，0 `confirmed_stall` |

只读 Worker 证据：`access-map-read-worker.mjs` 以 `readonly:true, fileMustExist:true` 打开审计库；`access-map-read-worker-core.ts` 用 `resolveTurnsBatch` 替代逐 `callId` `resolveTurn()`；`INDEXED BY idx_al_assoc_ts` + `CROSS JOIN` 命中新索引；生产路径跳过 `SELECT DISTINCT user_id` 同步重建扫描（单测覆盖并 21/21 通过）。

### 4.3 `ASPG-09` 明细

| 调用 | 状态 | 耗时（ms） | 备注 |
| --- | --- | --- | --- |
| 默认窗口 #1 | 200 | **3,504.0** | 冷 audit-sources Worker spawn/tsx |
| #2–#10 | 200 | 5 / 4.3 / 12.4 / 4.4 / 4.8 / 8.4 / 6.2 / 5.3 / 5 | 全部命中 30 s 默认缓存键 `${dbPath}\|default\|30d` |
| 统计 | — | min 4.3；P50 5.3；**P95(全 10) 3,504.0**；P95(2–10) 12.4；max 3,504.0 | 严格 P95 断言失败；稳态通过 |
| 32 天守卫 | **400** | 5.3 | `AUDIT_TIME_RANGE_EXCEEDED`，`detail={maxDays:31, requestedDays:32}` |
| `/api/livez` 采样 | 200 | P50 5 / P95 97.5 / P99 123.4 | 0 非 200 |

返回结构（10 次一致）：`connections=2`、`schemas=1`、`topTables=4`、`deniedTables=4`、`tables==topTables`、`effectiveWindow.defaulted=true`。

### 4.4 `ASPG-10` 明细

| 导出 | 状态 | 耗时（ms） | 结果 |
| --- | --- | --- | --- |
| `GET /api/admin/audit/turns/export?hours=720`（gen1） | **200** | 25,195.5 | CSV 33,773 数据行 + 26 列表头，12,974,037 B，SHA-256 `9aff61b987a1be4ae203966d3247f677a20d0aa2b8413d207f3e11bba17fa468` |
| 同上（gen4 干净重跑） | **200** | 68,349.6 | 同 33,773 行 / 26 列 / 12,974,037 B / 同 SHA-256；livez 200 ms 采样 P99 750.8 / max 806.6 ms，0 非 200 |
| v1 `export-pack?since=72h&until=now&includeProtocol=1` | **0（被杀）** | 46,860.9 | gen1 `confirmed_stall`（01:35:06.367Z，exit 137）；泄漏 `lucy-audit-export-fbef4e7f-7aff-44e6-ae88-ab1ef181dd59.zip` **10,116,999 B** |
| v1 同路径 24h 探测（补充诊断） | **0（被杀）** | 52,009.5 | gen2 `confirmed_stall`（01:38:31.039Z）；已写 15,736 行（末行 id 984265 / ts 2026-12-24T01:38:50.223Z）后卡在握手回查；泄漏 ZIP **4,971,599 B** |
| v2 `export-pack-v2?from=72h&until=now&mode=diagnostic&confirmDiagnostic=true` | **200** | 12,356.3 | ZIP 1,315,918 B；`testzip()` 通过；`calls-v2.csv` 47 列 0 行；`manifest.json` 与提取 CSV SHA-256 一致且所有 manifest 文件哈希一致；`asOf=43`、`ledgerUpperSeq=43`、`spans.ledgerUpperSeq=43`、`projectionComplete=true`、`scopeComplete=false`；`diagnosticIncomplete` 31,979 项；**阻塞 ~9.79 s 触发 gen3 `confirmed_stall`** |
| `export-inquiry-pack?turnId=lucy_req0314_t_29999` | 首次 503 / 重试 **200** | 21.0 / 1,594.1 | 首次 `SERVICE_DRAINING`（gen3 替换中）；重试 ZIP 4,625 B，`testzip()` 通过，条目 `turns.csv`(769 B) + `calls.csv`(3,646 B)，SHA-256 `4da6f099…d488` |
| 30 天 `export-pack?since=30d&until=now&includeProtocol=1`（64 MiB 守卫） | **413** | 205,681.9 | `ERR_AUDIT_EXPORT_TOO_LARGE`：`导出内容超过 67108864 字节上限（约 64 MiB），请按时间切片缩小筛选范围后重试`；临时 ZIP 计数 2→2（自清理）；livez 541 采样 0 非 200，P50 108.5 / P95 548.6 / P99 1,200.3 / max 4,422.7 ms |

- **v1 根因**：路由判定 `const includeProtocol = q.includeProtocol === "true" || callSource === "playground"`；任务要求的 `includeProtocol=1` 被判为 `false`，于是 `!includeProtocol` 分支执行 `loadLinkedHandshakeRowsByTurnIds`。该函数对 `turnIds` 以 400 个为一块循环、循环内无 `yieldToEventLoop`，每块 SQL 计划为 **`SCAN access_log`**（20-turn 冷 5,484.5 ms；200-turn 1,648.7 ms）——72h 导出约 80 块，直接阻塞主循环超过 `confirmed_stall` 阈值。即使不传 `includeProtocol`（默认导出）同样会走该分支。
- **临时文件与内存**：容器 `/tmp/lucy-audit-export-*.zip` 终态 **2**（`fbef4e7f…` 10,116,999 B + `77d703c5…` 4,971,599 B，均为 stall 被 SIGKILL 后未及清理）；v1/v2/问询/413 成功或 413 中止路径自身均未新增残留。`docker stats`：gen1 导出前 562.1 MiB / 2 GiB → 导出后（替换后）234 MiB；gen4 turns 后 467 MiB；v2 后 379.9 MiB；413 前 438.8 MiB → 后 391.9 MiB；全程 `RestartCount=0`、`OOMKilled=false`。

### 4.5 `ASPG-11` 明细

- **`/api/eval/monitor/field?days=365`**：未绑域 **200 @ 271.9 ms**（`bound:false`，`尚未为该评测域绑定角色`，`rows:[]`）。通过 `PUT /api/eval/monitor/config` 绑定临时域 `uat-pr2-r2-tmp`（`roleIds:["sqlite_full"]`，200）后：**503 `EVAL_MONITOR_FIELD_BUSY` @ 30,141.3 ms**（`评测现场统计任务较多，请稍后重试`）；livez P50 33.1 / P95 189.7 / **P99 368.0** / max 418.2 ms，0 非 200、无 stall。恢复后 gen5 复测：绑定成功，**503 @ 30,036.1 ms**；livez P50 10.5 / P95 186.3 / **P99 219.9** / max 448.4 ms，0 非 200、无 stall。两轮临时配置均已精确还原（`configAfterMatchesBefore=true`）。
- **`/api/admin/governance/overview?hours=1000` + `/agents?hours=720`**：overview **200 @ 21,551 ms**，响应显式 `windowClamped=true`、`effectiveHours=720`、`windowHours=720`；agents 第 1 次 **200 @ 20,988.5 ms**（3 agents），第 2 次 **200 @ 1,082.1 ms**（30 s 缓存命中）。100 ms livez 采样：P50 39.7 / P95 210 / **P99 527** / max 1,646.2 ms，0 非 200、无 stall（P99 ≥ 200 ms 断言失败）。
- **`/api/admin/audit/reconciliation/usage?hours=168&mode=diagnostic`**：请求 01:49:09.999Z 发起，**status 0 @ 21,520.9 ms**；100 ms livez 采样 42 次：**4 次 5,005 ms 超时**、P99 **5,005.3 ms**；主循环阻塞触发 **gen4 `confirmed_stall`**（TERM 01:49:25.333Z、KILL 01:49:31.192Z，exit 137）。因 30 分钟窗口内已有 3 次替换，`webui-replace: budget denied reason=confirmed_stall`（`nextAllowedAtMs=1798164300415` = 02:05:00.415Z），`waiting for safe replacement; KTX retained`，WebUI 自 **01:49:31.895Z 停机至 02:05:13.949Z**（15 分 42 秒），随后 supervisor 以 `cooldown_elapsed` 启动 gen5 自动恢复。`hours=168` complete 与 `hours=720` diagnostic 因 168h 已不健康而跳过。

### 4.6 WebUI 进程 `confirmed_stall` 事件全记录

容器级 `RestartCount=0`、`OOMKilled=false`，但容器内 supervisor 因主事件循环连续缺失进度探针，4 次终止 WebUI 进程：

| 代 | 触发请求 | TERM | KILL / 退出 | 结果 |
| --- | --- | --- | --- | --- |
| gen1 pid 396 | `GET /api/admin/audit/export-pack?since=72h&includeProtocol=1` | `01:35:00.748Z` | KILL `01:35:05.933Z`，exit **137** `confirmed_stall`（`01:35:06.367Z`） | gen2 pid 10897 启动；泄漏 10,116,999 B ZIP |
| gen2 pid 10897 | `export-pack` 24h 探测（`includeProtocol=1`） | `01:38:25.508Z` | KILL `01:38:30.825Z`，exit **137** `confirmed_stall`（`01:38:31.039Z`） | gen3 pid 16988 启动；泄漏 4,971,599 B ZIP |
| gen3 pid 16988 | `export-pack-v2` 72h diagnostic | `01:45:06.352Z` | KILL `01:45:11.820Z`，exit **137** `confirmed_stall`（`01:45:12.049Z`） | 响应 200 @ 12,356.3 ms 在 TERM 后完成；livez 间隔 01:44:57.228Z→01:45:07.019Z（9,791 ms）；gen4 pid 35437 启动 |
| gen4 pid 35437 | `reconciliation/usage?hours=168&mode=diagnostic` | `01:49:25.333Z`（**budget denied**） | KILL `01:49:31.192Z`，exit **137** `confirmed_stall`（`01:49:31.724Z`） | `waiting for safe replacement; KTX retained`；WebUI 停机 15 分 42 秒；02:05:02.879Z `cooldown_elapsed` 启动 gen5 pid 51075，02:05:13.949Z 恢复 listening |

## 5. 真实前台 Chrome（`ASPG-08` / `E10`–`E18`）

浏览器：Playwright `chromium`，`channel:"chrome"`，`headless:false`，`viewport 1920×1080`，`deviceScaleFactor:1`，`timezoneId:"Asia/Shanghai"`；页面实测 `innerWidth=1920, innerHeight=1080, dpr=1, timezone=Asia/Shanghai`，UA `Chrome/159.0.0.0`。`pageerror=0`；`console.error` 共 2 条，均为 `E13` 非法 `window=bogus` 的预期 400 网络日志（初始加载 + 重试），**0 条非预期 console.error**。

| 元素 | 覆盖场景 | 结果 | 浏览器耗时（ms） | 独立同窗 API 耗时（ms） | 截图 |
| --- | --- | --- | --- | --- | --- |
| `E10` | `/admin/access-map` 默认 168h 首访；空节点图态渲染常驻决定行 | **PASS** | **8,712** | 独立 API **193.9**（暖/缓存）；页面 API 5,361（build 5,155） | `01-access-map-default.png` |
| `E11` | 非匹配 `agent=__uat_nonexistent_agent__` → 筛选空态，无错误横幅 | **PASS** | **2,122** | 独立 API **384.6**；页面 API 2,073（build 2,016） | `05a-access-map-filter-empty.png` |
| `E12` | 点击「近 30 天」切换 `window=720h` → 200，空节点图态含决定信息 | **PASS** | **9,428** | 独立 API **50.7**（缓存）；页面 API 9,365（build 9,181）；ASPG-08 冷 30d 8,150.4 | `02-access-map-30d.png` |
| `E12_table` | 30 天数据表小时明细 → 200，0 行空态提示 | **PASS** | **7,621** | 独立 API **145.4**（缓存）；页面 API 7,591（build 7,567） | `02b-access-map-30d-table.png` |
| `E13` | 非法 `window=bogus` → 中文错误横幅 + `access-map-error-retry`（重试再 400） | **PASS** | **359** | 独立 API **58.8**（400 `INVALID_ACCESS_MAP_PARAMETER`）；页面 400 106 / 17 | `04-access-map-error.png` |
| `E14` | 168h + 非匹配 agent 的 0 行小时明细 → `access-map-table-empty` 专用提示 | **PASS** | **1,689** | 独立 API **2,638.2**（冷 build，detail rows 0）；页面 API 1,602（build 1,454） | `05b-access-map-filter-table-empty.png` |
| `E15` | 30 天 >5 万行拓扑与小时明细（夹具授权面 partial → 0 节点/0 行） | **PASS（加载/契约；夹具观察）** | 同 `E12` **9,428** | 30d API 200（冷 8,150.4 / 暖 9.5）；table 200（3,136.4） | `02-access-map-30d.png`、`02b-access-map-30d-table.png` |
| `E16` | 截断披露：受控 `page.route` 注入 `truncated:true`（列 42/24/24 + 明细 2001/2000/1） | **PASS（受控+单测）** | **625** | 未发真实请求（`routeHits=1` 受控注入）；lean 单测 21/21 | `03-access-map-truncation.png` |
| `E17` | 时间窗切换、视图 Tab、筛选/Layer/审计深链控件组 | **PASS** | 同 `E12` **9,428** | 独立 API 50.7；审计深链 `hours=720` | `02-access-map-30d.png` |
| `E18` | 决定信息：窗口范围 / 快照哈希 / 覆盖率 / 计数 / 截断标志 / 上限说明 | **PASS** | 1,689（默认）–7,621（30d 表） | 独立 API 50.7–145.4；E16 受控截断提示 | `02b-access-map-30d-table.png`、`03-access-map-truncation.png` |

- `E16` 受控注入说明：真实 30 天在复用卷夹具授权面 `partial` 下节点 0、明细 0 行，无法自然触发截断；通过 `page.route` 注入 `meta.truncation={truncated:true, columns:[{column:"agent", depth:0, totalCount:42, displayedCount:24, cap:24}]}` 与 `detail={rows:[1 row], totalRowCount:2001, truncated:true, totalCount:2001, cap:2000, displayedCount:1}`，页面同时渲染 `[data-testid="access-map-truncation-notice"]`（`图列节点超过上限（每列最多 24 个），已折叠并截断显示：Agent 实际 42 个，显示 24 个（上限 24 个）`）与 `[data-testid="access-map-detail-truncation-notice"]`（`小时明细共匹配 2001 条，超过单页上限 2000 条，已按上限截断显示：当前页展示 1 条。`）。
- `E18` 说明：本次修复后，`nodes=0` 的空节点图态在默认 168h 与 30d 均渲染 `access-map-resident-line`（关联口径、窗口起止、快照覆盖率、`config 77448f019bae92df · policy 46a63229…`）；table 视图同样渲染。默认/30d 正常响应的截断标志为 `false`，截断提示由 `E16` 受控注入 + 单测验证。
- `E14` 独立 API 说明：浏览器脚本首次独立请求路径漏写 `/api` 前缀（返回 SPA HTML 200），已由恢复后 `gen5` 对正确路径 `/api/admin/access-map?window=168h&agent=__uat_nonexistent_agent__&view=table` 的实测（200 @ 2,638.2 ms，`detail.rows=0`、`totalRowCount=0`、`truncated=false`）修正；页面内真实请求 1,602 ms 有效。

## 6. WebUI 证据（机器可读汇总）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 9428 ms | 9365 ms |

> 代表值：前台 Chrome `E10`–`E18` 最大浏览器耗时 `9428 ms`（`E12` 30d 切换）与同窗口页面 API `9365 ms`；独立同窗 API 缓存命中 `50.7 ms`（冷 30d API 为 ASPG-08 的 `8150.4 ms`）。全量范围：浏览器 `359–9428 ms`、独立 API `50.7–2638.2 ms`，详见 §5。数值不含千分位逗号。

## 7. 观察项（供修复排期）

| 编号 | 级别 | 说明 |
| --- | --- | --- |
| `OBS-PR2-R2-01` | P1 | `ASPG-09`：冷 audit-sources Worker 启动/tsx 耗时 **3,504 ms**（启动未预热），严格 10 连调 P95 失败；连续调用 2–10 命中默认缓存 4.3–12.4 ms（稳态 P95 12.4 ms）。 |
| `OBS-PR2-R2-02` | P0 | `ASPG-10` v1：`includeProtocol=1` 未被识别（仅 `=== "true"`），进入无让出 `loadLinkedHandshakeRowsByTurnIds`；每 400-turn 分块 `SCAN access_log`（200-turn 1,648.7 ms、20-turn 冷 5,484.5 ms），触发 2 次 `confirmed_stall` 并泄漏 2 个临时 ZIP（10,116,999 B + 4,971,599 B）；默认导出同样暴露。 |
| `OBS-PR2-R2-03` | P0 | `ASPG-10` v2：72h diagnostic 返回 200 且 ZIP/manifest SHA-256 与 as-of 字段通过，但阻塞事件循环约 9.79 s（01:44:57.228Z→01:45:07.019Z）触发 gen3 `confirmed_stall`；复用卷全库 `ledger_seq=NULL`，导出 0 行、`scopeComplete=false`、`diagnosticIncomplete` 31,979 项（manifest 1.3 MB）。 |
| `OBS-PR2-R2-04` | P1 | `ASPG-10` 413 守卫实跑有效（205.7 s 后 413、中文时间切片提示、临时 ZIP 自清理、livez 0 非 200），但 30 天扫库期间 livez P99 **1,200.3 ms**（max 4,422.7 ms），响应性未达 200 ms 目标。 |
| `OBS-PR2-R2-05` | 观察 | `ASPG-10` 问询包首次调用遇 gen3 替换中 `503 SERVICE_DRAINING`，重试 200 且 ZIP 有效。 |
| `OBS-PR2-R2-06` | P1 | `ASPG-11` `/api/eval/monitor/field` 绑定域后 Worker 365 天 `GROUP BY` 超过 30 s 超时，返回 `503 EVAL_MONITOR_FIELD_BUSY`（30,141.3 ms；gen5 复测 30,036.1 ms）；livez P99 368 / 219.9 ms。 |
| `OBS-PR2-R2-07` | P1 | `ASPG-11` governance `overview?hours=1000` 200 且 `windowClamped/effectiveHours` 正确（21.6 s），`agents` 缓存命中 1.08 s；但 livez P99 **527 ms**、max 1,646.2 ms（≥200 ms）。 |
| `OBS-PR2-R2-08` | P0 | `ASPG-11` `reconciliation/usage?hours=168&mode=diagnostic` 仍阻塞主循环（status 0 @ 21.5 s，livez 4 次 5,005 ms 超时），触发 gen4 `confirmed_stall`；替换预算拒绝，WebUI 停机 **15 分 42 秒**（01:49:31.895Z→02:05:13.949Z）后冷却自动恢复。168h complete 与 720h diagnostic 未执行。 |
| `OBS-PR2-R2-09` | 运维 | WebUI 替换预算为 30 分钟内 3 次；第 4 次 `confirmed_stall` 后停止 WebUI 直至冷却到期，容器级 `RestartCount=0`/`OOMKilled=false` 无法反映进程级停机。 |
| `OBS-PR2-R2-10` | 运维 | 首次后台 `idx_al_assoc_ts` 创建因 `database or disk is full` 12.4 s 失败，自动重试 6,954 ms 成功；未阻塞启动/`/api/livez`/`/api/readyz`（就绪早于 Fastify 监听 25.06 s）。 |
| `OBS-PR2-R2-11` | 夹具 | 复用卷授权面 `partial`（2 个 Agent `role_resolution_failed`），节点 0 / 明细 0；`access_log.ledger_seq` 全 1,000,000 行为 NULL、`access_trace_span` 为空。未重灌或篡改卷。 |
| `OBS-PR2-R2-12` | 浏览器 | `E10`–`E18` 在真实前台 Chrome 1920×1080 全部通过；`E18` 空节点图态常驻决定行修复已验证；`pageerror=0`，2 条 `console.error` 均为 `E13` 预期 400 网络日志。 |

## 8. 收尾与脱敏

- 已执行 `docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml down`（容器与网络删除）；`docker ps -a --filter name=lucy-uat-req0314` 容器数为 **0**；named volume `lucy-uat-req0314_lucy-sqlite-demo-data` **保留**，未重灌。
- 已删除 `inbox/req0314-secrets`、`inbox/req0314-tmp`、`inbox/docker-compose.req0314-scale.override.yml`（含临时脚本、凭据、会话 Cookie、导出临时文件、构建日志与容器日志）。
- 本目录 `report.md`、`evidence.json` 与 7 张截图不包含任何密码、bootstrap token、会话 Cookie、`Bearer`、JWT、密钥或 `readToken` 原文；已用 `scripts/gates/evidence-redaction-gate.mjs` 的 `scanBuffer` 对本目录全部文件扫描，**0 findings**。

## 9. 判定

**FAIL**。按硬约束 8 如实判定，不放宽任何硬断言：

1. `ASPG-09`：默认 30 天 10 连调严格 P95 = **3,504 ms ≥ 200 ms**（冷 Worker 启动；稳态调用 2–10 P95 12.4 ms）。
2. `ASPG-10`：v1 `export-pack`（`includeProtocol=1`）仍触发未让出 `SCAN access_log` 握手回查，2 次 `confirmed_stall`（gen1/gen2）并泄漏临时 ZIP **2 个**（10,116,999 B + 4,971,599 B）；v2 72h diagnostic 虽 200 且 ZIP/SHA-256/as-of 字段通过，但阻塞约 9.79 s 触发第 3 次 `confirmed_stall`；turns CSV、问询包（重试）、413 守卫与 manifest 校验本身通过。
3. `ASPG-11`：monitor field 绑定域两次均 **503 @ ~30 s**（Worker 超时）；governance 返回 200 且 `windowClamped=true/effectiveHours=720`，但 livez P99 **527 ms ≥ 200 ms**；reconciliation 168h diagnostic 仍阻塞并触发第 4 次 `confirmed_stall`，替换预算耗尽导致 WebUI 停机 15 分 42 秒。
4. 全程 `/api/livez` 响应性仅 `ASPG-08` 达标（P99 119.9 ms）；`ASPG-10` 导出与 `ASPG-11` 阶段多次 P99 ≥ 200 ms，并出现 **4 次 `confirmed_stall`**（期望 0）与 **2 个泄漏临时 ZIP**（期望 0）。
5. `ASPG-08` 全部通过，`E10`–`E18` 真实前台 Chrome 全部通过；但 PR2 范围 `ASPG-08`–`ASPG-11` 未全部通过，故不满足 `PASS WITH GAP` 条件，判定 **FAIL**。
