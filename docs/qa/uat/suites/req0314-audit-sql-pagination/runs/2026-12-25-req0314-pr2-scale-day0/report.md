# REQ-0314 PR2 UAT 报告 — 隔离 Docker `scale`（2C/2Gi，复用 100 万行卷）+ 真实前台 Chrome（`E10`–`E18`）

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR2 范围：`ASPG-08`–`ASPG-11`，`SC-08`–`SC-12`、`E10`–`E18`） |
| 运行 ID | `2026-12-25-req0314-pr2-scale-day0` |
| 执行时间 | 2026-12-25（UTC 2026-12-24 00:29–00:55 采集；其后收尾与取证） |
| 分支 / HEAD | `feat/req0314-pr2-site-wide-large-window` / `d561b96bb659d21626264db11491a942a6b4a301`（短 SHA `d561b96b`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0314-pr2-d561b96b`，ID `sha256:648d93a1589defedc7021f1cbe620b33687f422809cdf11258478fc2c74db549`（5,694,986,681 B，arm64；`/app/BUILD_REVISION` = `d561b96bb659d21626264db11491a942a6b4a301`） |
| 产品版本 | `0.44.2`（`/api/health` `lucyVersion`；`gitSha=d561b96bb659d21626264db11491a942a6b4a301`、`gitDirty=false`） |
| 环境档位 | 隔离 compose 项目 `lucy-uat-req0314`，WebUI `127.0.0.1:55291`，Proxy `127.0.0.1:57991`，复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`（**未重灌**） |
| **最终判定** | **FAIL** — `ASPG-08`、`ASPG-09`、`ASPG-10`、`ASPG-11` 均在 2C/2Gi `scale` 档命中真实产品缺陷（见 §4）：冷态 30 天访问关系图 `503 ACCESS_MAP_READ_TIMEOUT` 且 `/api/livez` P99 356.7 ms；`/api/admin/audit/sources` 默认窗口 P95 6,431 ms；流式导出与治理/对账/评测监控阻塞主事件循环，触发 4 次 `confirmed_stall` 进程替换、泄漏临时 ZIP，并在替换预算耗尽后导致 WebUI 停止服务。按硬约束 8 如实判定 **FAIL**，未放宽任何断言。 |

## 1. 隔离环境、候选镜像与启动

### 1.1 构建与镜像

| 项 | 实测 |
| --- | --- |
| 构建参数 | `DOCKER_CONTEXT=default BUILDX_BUILDER=default TARGETPLATFORM=linux/arm64 TARGETARCH=arm64 LUCY_GIT_SHA=d561b96bb659d21626264db11491a942a6b4a301 LUCY_GIT_DIRTY=0` |
| 构建备注 | 首次在当前 `orbstack` context 直接使用 `BUILDX_BUILDER=default --builder default` 报 `use docker --context=default buildx`；改用 `docker --context=default buildx build --builder default` 成功（`BUILD_EXIT=0`）。 |
| 镜像 | `project-lucy:uat-req0314-pr2-d561b96b`，`sha256:648d93a1589defedc7021f1cbe620b33687f422809cdf11258478fc2c74db549`，5,694,986,681 B，arm64 |
| `/app/BUILD_REVISION` | `d561b96bb659d21626264db11491a942a6b4a301` |
| `/api/health` | `gitSha=d561b96bb659d21626264db11491a942a6b4a301`，`gitDirty=false`，`lucyVersion=0.44.2`（`status=degraded`，KTX runtime `missing/not_cached`，与 PR1 R3 同档位） |

### 1.2 容器限额（`docker inspect lucy-uat-req0314-lucy-1`）

| 字段 | 期望 | 实测 |
| --- | --- | --- |
| `NanoCpus` | `2000000000`（2.0 CPU） | `2000000000` |
| `Memory` | `2147483648`（2 GiB） | `2147483648` |
| `MemorySwap` | — | `4294967296` |
| cgroup `cpu.max` | `200000 100000` | `200000 100000` |
| `RestartCount` / `OOMKilled` | `0` / `false` | `0` / `false`（全程；但 WebUI 子进程被容器内 supervisor 以 `confirmed_stall` 替换 4 次，见 §4.5） |
| `StartedAt` | — | `2026-12-25T00:29:23.610225788Z` |

### 1.3 复用卷与认证重置

- 复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`，**未重灌**；只重置 WebUI 认证状态：删除 `/data/lucy/webui/config/admins.yaml`，将 `security.sqlite` 的 `bootstrap_state` 置为 `open`，清空 `admin_sessions` / `pending_operations` / `auth_rate_buckets`；`audit.sqlite` 与 `access.yaml` 完整保留。通过临时 bootstrap token 引导临时 owner `uatowner-pr2`（bootstrap 200 @1,862.8 ms，`/api/auth/me` role=owner，authMode=required）。
- 启动后确认 `ensureAuditTraceIndexes` 在后台自动创建新索引 **`idx_als_ts`**：

| 事件 | 时间戳（容器日志） | 相对时间 |
| --- | --- | --- |
| 后台索引调度 | `2026-12-25T00:29:29.569651065Z` | container start 后 5.96 s |
| 索引开始 | `2026-12-25T00:29:29.997755001Z` | — |
| 索引完成（`idx_als_ts`） | `2026-12-25T00:29:30.604780132Z` | **623 ms** |
| Fastify WebUI `Server listening` | `2026-12-25T00:30:08.145050130Z` | 索引完成后 **37.54 s** |
| 外部轮询首个 `/api/livez` 200 | 轮询起点后 **43,818 ms**（`2026-12-25T00:30:08.1Z` 附近） | — |
| 外部轮询首个 `/api/readyz` 200 | 轮询起点后 **45,125 ms** | — |

结论：`idx_als_ts` 在后台 623 ms 完成，创建过程**未阻塞**启动/`/api/livez`/`/api/readyz`；`audit.sqlite` 大小由 `1,288,257,536 B` 增至 `1,291,014,144 B`。

## 2. 夹具水位与查询计划

| 计数项 | 实测 |
| --- | --- |
| `access_log` 总数 / 近 30 天 | **1,000,000** / **250,000** |
| `access_log_sources` | **83,467** |
| `conversation_turns`（总 / 30 天） | 30,000 / 30,000 |
| `inferred_turns`（总 / 30 天） | 3,773 / 3,773 |
| `sqlite_stat1` | 54 行（未重跑 `ANALYZE`） |
| `idx_als_ts` | 启动后存在（`sqlite_master` 查询确认）；`access_log`/`access_log_sources`/`conversation_turns`/`inferred_turns` 索引合计 35 |

`EXPLAIN QUERY PLAN`（`AUDIT_SOURCES_RECORDED_SQL` / `AUDIT_SOURCES_LEGACY_SQL`，1M 库、30 天窗口；2C/2Gi 隔离 helper）：

| 查询 | 计划（实测） | 结果分组行数 | 直接 SQL 耗时 |
| --- | --- | --- | --- |
| `AUDIT_SOURCES_RECORDED_SQL` | `SEARCH als USING INDEX idx_als_ts (ts>? AND ts<?)` + `SEARCH al USING INTEGER PRIMARY KEY (rowid=?)` + `USE TEMP B-TREE FOR GROUP BY` | 2 | **722.7 ms** |
| `AUDIT_SOURCES_LEGACY_SQL` | `SEARCH al USING INDEX idx_al_trace_cover (ts>? AND ts<?)` + `CORRELATED SCALAR SUBQUERY` + `SEARCH als USING INDEX idx_als_log (access_log_id=?)` + `USE TEMP B-TREE FOR GROUP BY` | 8 | **790.7 ms** |

两条查询均为索引范围查找，**无 `SCAN access_log` 全表扫**。

**夹具配置观察（不重灌卷、不改夹具）**：复用卷 `ktx.yaml` 的 `connections` 仅含 `lucy-ops`（缺少 `sqlite-demo`），且 `semantic-layer/sqlite-demo/_schema/main.yaml` 为 `tables: {}` 占位；`access.yaml` 中 `demo_agent`/`east_agent` 引用的 `sqlite_full`/`sqlite_east` 角色在 `loadGrantSide` 中编译为 `role_resolution_failed:sqlite_full` / `role_resolution_failed:sqlite_east`，`meta.grant.state = partial`、图节点 **0**、小时明细 **0 行**。这影响 `E10`/`E15`/`E18` 的“非空拓扑”实况，但**不改变**本轮 `ASPG-08`/`09`/`10`/`11` 的失败结论（`503`、P95、事件循环卡顿均独立于该配置复现）。

## 3. 本地 Lean 回归证明

`cd webui && npx vitest run --maxWorkers=1 server/__tests__/req0314-pr2-site-wide-guardrails.test.ts src/__tests__/req0314-access-map-truncation.test.tsx`：**2/2 文件、19/19 用例通过**（5.59 s）。覆盖并证明：

- T6：`resolveTurnsBatch` 批量等价且无逐 `callId` `resolveTurn()` N+1；只读 Worker `readonly:true` + `fileMustExist:true`；小时明细/图列截断披露。
- T7：`/api/admin/audit/sources` `EXPLAIN QUERY PLAN` 命中 `idx_als_ts`/索引查找、默认窗口与 32 天守卫、30s 缓存单测。
- T8：流式 STORE ZIP CRC32 + SHA-256 + 清理；v1 `export-pack` >10k 行；v2 `export-pack-v2` >10k 行与 **64 MiB `413`**；turns CSV 游标分批流。
- T9：`/api/eval/monitor/field` SQL `GROUP BY user_agent, outcome` + `clientFamily()` 折叠与原 JS 100% 等价；`/api/admin/governance/overview` `windowClamped`/`effectiveHours` 与 p95 Worker/缓存；对账分批游标与 as-of S 证明等价。
- `E16` 截断提示与错误横幅 UI 单测。

> 本地单测全绿，但 `scale` 档实跑暴露多处集成/性能/事件循环缺陷（见 §4）。

## 4. 用例结果（`ASPG-08`–`ASPG-11`）

| 用例 | 结果 | 核心实测 |
| --- | --- | --- |
| `ASPG-08` | **FAIL** | 冷态 30 天 `GET /api/admin/access-map?window=720h` 连续 3 次 **503 `ACCESS_MAP_READ_TIMEOUT`**（10,635.1 / 15,860.3 / 12,885.7 ms）；空筛选/`detailLimit=2000` 30 天探测亦 503；独立 100 ms `/api/livez` 采样 390 次：**P99 356.7 ms（≥200 ms）**、P95 126.1 ms、P50 25.4 ms、max 453 ms、0 次非 200。暖态 30 天偶发 200 但 buildDuration 8,183 / 9,801 / 9,940.8 ms，贴近 10 s Worker 超时。 |
| `ASPG-09` | **FAIL** | 默认 30 天窗口连续 10 次调用全 200、结构与 `effectiveWindow.defaulted=true` 一致，但耗时 **1,627.1–6,431.0 ms**，**P95 6,431.0 ms（断言 <200 ms 失败）**；根因是缓存键包含毫秒级新 `until`，默认连续调用每次 miss。固定 `since/until` 时缓存命中 13.9–81.9 ms 可证明缓存本身生效；冷显式调用曾 503 @8,184.2/9,521.7 ms。32 天守卫 **PASS**（400 `AUDIT_TIME_RANGE_EXCEEDED`，`detail.maxDays=31`）。`EXPLAIN QUERY PLAN` 两条 SQL 均走索引无全表扫（§2）。 |
| `ASPG-10` | **FAIL** | turns CSV `?hours=720` 返回 **200**、**33,773 数据行**（26 列、12,974,037 B、36,712.8 ms、SHA-256 `9aff61b9…a468`），但 36.6 s 流式导出期间主事件循环阻塞（liveness 探针间隔 **00:43:09.875Z→00:43:17.908Z ≈ 8.0 s**），触发 `confirmed_stall`；随后 v1 `export-pack`（72h = 32,328 行）在 00:43:29.4 发起即被进程替换打断，客户端 **status 0 @6,872.1 ms**，容器 `/tmp` 残留 **`lucy-audit-export-fbb5a034-ea6d-4eec-b04e-75b80a0edf83.zip`（2,371,641 B，计数=1）**；v2、问询包、30 天 `413` 调用因 WebUI 正在重启全部 status 0，未能完成 ZIP/manifest SHA-256 实跑核验（lean 单测覆盖 v2 SHA-256 与 `413`）。 |
| `ASPG-11` | **FAIL** | `/api/eval/monitor/field?days=365`：未绑域 200 @129.2 ms（`bound:false`）；绑定临时域 `uat-pr2-tmp` 后 **200 @15,759.8 ms**（`bound:true, rows:[]`，夹具 `role_ids` 全 NULL），同步查询阻塞主循环并触发第 4 次 `confirmed_stall`，WebUI 被 TERM 后因替换预算不足停止服务（已清理临时配置）。`/api/admin/governance/overview?hours=1000` 挂起 **26,835.6 ms**（status 0；`livez` 268 采样中 **266 次失败/5 s 超时**，仅前 2 次 200）；`windowClamped/effectiveHours` 从未返回，触发第 2 次 `confirmed_stall`。`/api/admin/audit/reconciliation/usage?hours=168` 挂起 **15,935.9 ms**（status 0），触发第 3 次 `confirmed_stall`；30 天/诊断模式未及执行。Lean 等价/缓存/windowClamped 单测均通过。 |

### 4.1 `ASPG-08` 30 天 3 次 API 与探测

| 请求 | 状态 | 耗时（ms） | 说明 |
| --- | --- | --- | --- |
| `GET /api/admin/access-map?window=720h`（cold map） | **503** | 10,635.1 | `ACCESS_MAP_READ_TIMEOUT`，`Retry-After:3` |
| `GET /api/admin/access-map?window=720h`（warm map） | **503** | 15,860.3 | 同上（超时后 Worker 重建） |
| `GET /api/admin/access-map?window=720h&view=table` | **503** | 12,885.7 | 同上 |
| `?window=720h&agent=__uat_nonexistent_agent__` | 503 | 10,912.6 | 同上 |
| `?window=720h&agent=__uat_nonexistent_agent__&view=table` | 503 | 12,738.6 | 同上 |
| `?window=720h&view=table&detailLimit=2000` | 503 | 6,161.9 | `AUDIT_QUERY_BUSY`（并发/背压） |
| `?window=bogus` | 400 | 147.2 | `INVALID_ACCESS_MAP_PARAMETER`（中文提示） |
| `?hours=720`（字面量对照） | 200 | 6,994.5 | **`hours` 非受支持参数**，实际返回默认 **168h** 窗口（build 6,813 ms，nodes=0） |

独立 `/api/livez` 采样（100 ms 间隔，覆盖上述 3 次 30 天请求期间）：390 样本，`non200=0`，P50 25.4 / P95 126.1 / **P99 356.7** / max 453 ms（P99 ≥ 200 ms，违反 `SC-08`）。

诊断剖析（2C/2Gi helper）：Worker 线程 `tsx` 就绪 **3,654.1 ms**；30 天读核在 Worker 内 **6,528.4 ms**（进程内直接跑 3,189.8 ms；独立 Worker 客户端 16,552.2 ms），合计超过默认 `LUCY_ACCESS_MAP_WORKER_TIMEOUT_MS=10,000`，解释冷态 503 与 `livez` CPU 争用抖动。暖态复测（重启后）30 天曾 200：buildDuration **8,183 ms / 9,801 ms / 9,940.8 ms**，后段暖态一次 2,955 ms；属于边界不稳定而非达标。

### 4.2 `ASPG-09` 精确延迟

| 调用 | 状态 | 耗时（ms） | 备注 |
| --- | --- | --- | --- |
| 默认窗口 #1 | 200 | 6,431.0 | 冷 Worker/冷缓存 |
| #2–#10 | 200 | 4,773.7 / 4,920.1 / 3,257.5 / 1,825.6 / 1,627.1 / 3,483.4 / 4,358.9 / 5,784.4 / 4,673.6 | **全部缓存 miss**（缓存键含毫秒 `until`） |
| 统计 | — | min 1,627.1；P50 4,358.9；**P95 6,431.0**；avg 4,113.5 | 断言 P95 < 200 ms **失败** |
| 固定 `since/until` #1–#5 | 503 / 503 / 200 / 200 / 200 | 8,184.2 / 9,521.7 / 7,776.5 / 81.9 / 25.6 | 第 4、5 次命中 30s 缓存；后续复测命中 32.4 / 16.8 / 13.9 ms |
| 32 天守卫 | 400 | 41.7 | `AUDIT_TIME_RANGE_EXCEEDED`，`detail={maxDays:31, requestedDays:32}` |

返回结构（10 次一致）：`connections=2`、`schemas=1`、`topTables=4`、`deniedTables=4`、`tables` 与 `topTables` 相等、`effectiveWindow.defaulted=true`。

### 4.3 `ASPG-10` 导出与 413

| 导出 | 状态 | 耗时（ms） | 结果 |
| --- | --- | --- | --- |
| `GET /api/admin/audit/turns/export?hours=720` | **200** | 36,712.8 | CSV 33,773 数据行 + 1 表头（26 列），12,974,037 B；SHA-256 `9aff61b987a1be4ae203966d3247f677a20d0aa2b8413d207f3e11bba17fa468`；导出本身拖住事件循环 ~8 s，触发 `confirmed_stall` |
| v1 `export-pack?since=72h&until=now&includeProtocol=1`（32,328 行） | **0（连接中断）** | 6,872.1 | 请求 00:43:29.4 发起，WebUI 于 00:43:30.8 TERM / 00:43:36.1 KILL；未返回 200；临时 ZIP 泄漏 **2,371,641 B** |
| v1 `export-pack-v2` 字面 `mode=diagnostic` | 0 | 71.8 | WebUI 替换中不可达（未取得 400/200 响应体） |
| v2 `export-pack-v2?...&confirmDiagnostic=true` | 0 | 7.9 | 同上 |
| `export-inquiry-pack?turnId=lucy_req0314_t_29999` | 0 | 3.5 | 同上 |
| 30 天 `export-pack`（64 MiB `413` 实跑） | 0 | 7.6 | 同上；`413` 仅由 lean 单测覆盖 |

`docker stats` 采样：导出前 `448.9MiB / 2GiB`；turns CSV 后 `533.9MiB / 2GiB`（PIDs 67）；v1 崩溃后内存降至 `192.3MiB`（进程被替换）；`RestartCount=0`、`OOMKilled=false`。容器 `/tmp/lucy-audit-export-*.zip` 终态计数 **1**（泄漏文件见上）。

### 4.4 `ASPG-11` 明细

- **`/api/eval/monitor/field`**：`?days=365`（无 domain）→ 200 @129.2 ms，`{bound:false, message:"尚未为该评测域绑定角色", rows:[]}`；临时域 `uat-pr2-tmp`（`roleIds:["sqlite_full"]`）→ **200 @15,759.8 ms**，`{bound:true, rows:[]}`（夹具 `access_log.role_ids` 全 NULL，无匹配行）。该同步 365 天查询期间 liveness 探针连续 3 个间隔未完成，supervisor 在 `00:54:45.822Z` 发出 TERM（早于 200 响应完成），第 4 次 `confirmed_stall`。临时配置 `/data/lucy/.ktx-ui/eval/monitor-config.json` 已删除。
- **`/api/admin/governance/overview?hours=1000`**：挂起 26,835.6 ms 后客户端放弃（status 0）；`/api/livez` 268 样本中 266 失败（每请求 5 s 超时），仅最初 2 次 200（41.5 ms / 15.5 ms）；`windowClamped`/`effectiveHours` 未返回；后续 `agents?hours=720` 两次与 `overview?hours=720` 均 status 0（进程替换中）。触发第 2 次 `confirmed_stall`（gen2 pid 30564，00:49:25.432Z TERM → 00:49:30.856Z KILL）。
- **`/api/admin/audit/reconciliation/usage?hours=168`**：status 0 @15,935.9 ms；触发第 3 次 `confirmed_stall`（gen3 pid 35088，00:53:54.724Z TERM → 00:54:00.206Z KILL）；内存 383.1 MiB → 269.1 MiB。`hours=720` 与 `mode=diagnostic` 未及执行。
- **Lean 证明**：`req0314-pr2-site-wide-guardrails.test.ts` T9 三个用例与 UI 截断用例全部 passed（见 §3）。

### 4.5 WebUI 进程 `confirmed_stall` 事件全记录

容器级 `RestartCount` 保持 **0**、`OOMKilled=false`，但容器内 `lucy` supervisor 因主事件循环连续 3 个 2 s 间隔未完成探针，4 次触发进程替换：

| 代 | 触发请求 | TERM | KILL / 退出 | 结果 |
| --- | --- | --- | --- | --- |
| gen1 pid 379 | turns CSV 导出期间 liveness 间隔 ~8 s / v1 export | `00:43:30.805Z` | KILL `00:43:36.116Z`，exit status **137** `confirmed_stall` | gen2 pid 30564 启动，`00:43:55.339Z` listening |
| gen2 pid 30564 | `GET /api/admin/governance/overview?hours=1000` | `00:49:25.432Z` | KILL `00:49:30.856Z`，exit status **137** `confirmed_stall` | gen3 pid 35088 启动，`00:49:46.886Z` listening |
| gen3 pid 35088 | `GET /api/admin/audit/reconciliation/usage?hours=168` | `00:53:54.724Z` | KILL `00:54:00.206Z`，exit status **137** `confirmed_stall` | gen4 pid 46005 启动，`00:54:16.456Z` listening |
| gen4 pid 46005 | `GET /api/eval/monitor/field?days=365&domain=uat-pr2-tmp`（200 @15,589.8 ms 同刻） | `00:54:45.822Z` | exit status **0** `confirmed_stall`（`00:54:49.604Z`） | **替换预算拒绝**：`budget denied reason=confirmed_stall`（`nextAllowedAtMs=1798161210608`，`lastPid=35088`）；`waiting for safe replacement; KTX retained` → **WebUI 停止，livez=000** |

## 5. 真实前台 Chrome（`ASPG-08` / `E10`–`E18`）

浏览器：Playwright `chromium`，`channel:"chrome"`，`headless:false`，`viewport 1920×1080`，`deviceScaleFactor:1`，`timezoneId:"Asia/Shanghai"`；页面实测 `innerWidth=1920, innerHeight=1080, dpr=1, timezone=Asia/Shanghai`，UA `Chrome/159.0.0.0`。`pageerror=0`；聚焦轮次 `console.error=0`（首轮 2 条为 `E13` 注入/自然 400 的预期网络日志）。

| 元素 | 覆盖场景 | 结果 | 浏览器耗时（ms） | 独立 API 耗时（ms） | 截图 |
| --- | --- | --- | --- | --- | --- |
| `E10` | `/admin/access-map` 默认 168h 首访（只读 Worker 200；授权面 partial→0 节点，空态提示） | **PASS（加载）/ 夹具观察** | **2,343**（首轮冷 **4,276**） | 页面 build **3,836**（日志）；独立缓存 **58.9**；冷 API 3,585.7 | `01-access-map-default.png` |
| `E11` | 非匹配 `agent=__uat_nonexistent_agent__` → 空态说明，无错误横幅 | **PASS** | **2,740** | 独立缓存 **53.5**（build 2,406） | 证据见本地 JSON |
| `E12` | 切换「近 30 天」`window=720h`：冷 API **503**；暖态 200（空图），build 2,955 / 8,183 / 9,801 / 9,940.8 ms | **FAIL** | **3,107**（暖态；首轮响应 build **8,183**） | 独立 API：冷 **10,635.1（503）**；暖 9,940.8（200）；缓存 325.6 | `02-access-map-30d.png` |
| `E12_table` | 30 天「数据表」小时明细：200 但 `rows=0`、`totalRowCount=0`、`truncated=false` | **FAIL（空数据）** | **1,859** | 响应 **1,698**；缓存 **104.6** | `02b-access-map-30d-table.png` |
| `E13` | 非法 `window=bogus` → 中文错误横幅 + 重试按钮（重试再次 400） | **PASS** | **139** | **5.6（400）** | `04-access-map-error.png` |
| `E14` | 168h + 非匹配 agent 的 0 行小时明细 → `access-map-table-empty` 专用提示 | **PASS** | **2,554** | 独立缓存 **267.8**（build 2,297） | 证据见本地 JSON |
| `E15` | 30 天 >5 万行拓扑与小时明细 | **FAIL** | **3,107**（暖态） | 冷 503 @10,635.1；暖 200 但 0 节点/0 明细 | `02-access-map-30d.png`、`02b-access-map-30d-table.png` |
| `E16` | 截断披露：受控 `page.route` 注入 `truncated:true`（列 42/24/24 + 明细 2001/2000/1） | **PASS（受控 + 单测）** | **658** | 未发真实请求（受控注入）；base 168h table build 1,491 | `03-access-map-truncation.png` |
| `E17` | 时间窗切换、视图 Tab、筛选/Layer/审计深链控件沿用既有控件组 | **PASS（控件/切换）** | 同 `E12`（**3,107**） | 同 `E12` | `02-access-map-30d.png` |
| `E18` | 决定信息：窗口范围 / 快照哈希 / 节点边计数 / 截断标志 / 上限说明 | **FAIL（部分）** | 1,859（30d 表）/ 2,343（默认） | 缓存 104.6–325.6 | `02b-access-map-30d-table.png` |

`E16` 受控注入说明：`meta.truncation={truncated:true, columns:[{column:"agent", totalCount:42, displayedCount:24, cap:24}]}` 与 `detail={rows:[1], totalRowCount:2001, truncated:true, totalCount:2001, cap:2000, displayedCount:1}`；页面同时渲染 `[data-testid="access-map-truncation-notice"]`（`Agent 实际 42 个，显示 24 个（上限 24 个）`）与 `[data-testid="access-map-detail-truncation-notice"]`（`小时明细共匹配 2001 条，超过单页上限 2000 条…当前页展示 1 条`）。真实 30 天在冷态 503、暖态因夹具授权面 partial 而明细 0 行，无法自然触发截断；故如实记录为“受控路由 + UI 单测”验证。

`E18` 说明：在 `nodes=0` 的 map 空态下，页面不渲染 `access-map-resident-line`（窗口起止/快照哈希/计数缺失）；table 视图可见 `窗口起止：2026-11-25T00:53:14.656Z ~ 2026-12-25T00:53:14.656Z` 与 `config 77448f019bae92df · policy 46a63229…`；空数据下无截断标志可展示。

## 6. WebUI 证据（机器可读汇总）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 139–4276 ms | 5.6–10635.1 ms |

> 浏览器耗时取真实前台 Chrome `E10`–`E18` 实测范围（139 ms `E13` 至 4,276 ms `E10` 首轮冷加载；聚焦轮次 `E10` 2,343 ms、`E12` 暖态 3,107 ms、`E14` 2,554 ms、`E16` 受控 658 ms）。API 耗时取同窗口独立请求范围（5.6 ms `E13` 400 至冷 30 天 `503` 10,635.1 ms；暖态/缓存命中见 §4.1/§5）。数值不含千分位逗号。

## 7. 观察项（供修复排期）

| 编号 | 级别 | 说明 |
| --- | --- | --- |
| `OBS-PR2-01` | P0 | `access-map` 冷态 30 天：Worker `tsx` 就绪 ~3.65 s + 30 天读核 ~6.5 s 超过 10 s Worker 超时，稳定 `503 ACCESS_MAP_READ_TIMEOUT`；期间 `/api/livez` P99 356.7 ms > 200 ms。`hours=720` 不是 API 参数，必须用 `window=720h`。 |
| `OBS-PR2-02` | P1 | `/api/admin/audit/sources` 默认窗口缓存键含毫秒 `until`，连续默认调用全 miss，P95 6,431 ms；固定窗口缓存命中 13.9–81.9 ms 正常。冷显式调用另有 2 次 503（8.18/9.52 s）。 |
| `OBS-PR2-03` | P0 | 流式导出事件循环阻塞：turns CSV 36.7 s 期间 liveness 间隔 ~8 s，supervisor `confirmed_stall` 杀死 WebUI；v1 导出 connection abort（status 0）且泄漏 2.37 MB 临时 ZIP；v2/问询包/413 未及实跑（lean 单测覆盖 413/v2 SHA-256）。 |
| `OBS-PR2-04` | P0 | `/api/admin/governance/overview?hours=1000` 挂起 26.8 s、`livez` 266/268 失败、触发 `confirmed_stall`；`windowClamped/effectiveHours` 未返回。`agents?hours=720` 未及验证。 |
| `OBS-PR2-05` | P0 | `/api/admin/audit/reconciliation/usage?hours=168` 挂起 15.9 s 并触发 `confirmed_stall`；未取得 200/as-of S 输出。 |
| `OBS-PR2-06` | P1 | `/api/eval/monitor/field?days=365` 绑定域同步查询 15.8 s（200 `bound:true rows:[]`），阻塞主循环触发第 4 次 `confirmed_stall`；替换预算耗尽后 WebUI 停止。 |
| `OBS-PR2-07` | 夹具 | 复用卷 `ktx.yaml` 缺 `sqlite-demo` 连接且 `semantic-layer/sqlite-demo` 为占位 `tables:{}`，`access-map` 授权面 `partial`（2 个 Agent `role_resolution_failed`），节点 0 / 明细 0；未重灌或篡改卷。 |
| `OBS-PR2-08` | 契约 | `export-pack-v2` `mode=diagnostic` 需同时传 `confirmDiagnostic=true`（否则 400 `DIAGNOSTIC_REQUIRES_CONFIRM`）。 |
| `OBS-PR2-09` | UI | `nodes=0` 空图状态下 `AccessMap` 不渲染常驻决定信息行（窗口/快照/计数），仅 table 视图渲染，`E18` 在空态不完整。 |
| `OBS-PR2-10` | 运维 | 容器内 WebUI 替换预算只允许窗口内一次 `confirmed_stall` 替换；4 次事件后 supervisor 停止 WebUI 而保留 KTX 容器（容器级 `RestartCount` 仍为 0，易掩盖进程级故障）。 |

## 8. 收尾与脱敏

- 已执行 `docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml down`（exit 0）；`docker ps -a --filter name=lucy-uat-req0314` 容器数为 **0**；named volume `lucy-uat-req0314_lucy-sqlite-demo-data` **保留**，未重灌。
- 已删除 `inbox/req0314-secrets`、`inbox/req0314-tmp`、`inbox/docker-compose.req0314-scale.override.yml`（含临时脚本、凭据、会话 Cookie、导出临时文件与日志）。
- 本目录 `report.md`、`evidence.json` 及 5 张截图不包含任何密码、bootstrap token、会话 Cookie、`Bearer`、JWT、密钥或 `readToken` 原文；`readToken`/会话仅以存在性/长度记录。已用 `scripts/gates/evidence-redaction-gate.mjs` 的 `scanBuffer` 对本目录全部文件扫描，**0 findings**。

## 9. 判定

**FAIL**。PR2 `scale` 档 4 个 P0/P1 用例均未满足验收契约，且命中任务书 Hard Constraint 8 的明确失败条件：

1. `ASPG-08`：30 天访问关系图冷请求 `503 ACCESS_MAP_READ_TIMEOUT`（3/3 次），`/api/livez` P99 **356.7 ms ≥ 200 ms**；暖态亦达 8.2–9.9 s 贴边超时；`E12`/`E15`/`E18` 在真实前台 Chrome 中失败。
2. `ASPG-09`：`/api/admin/audit/sources` 默认 30 天 10 连调 P95 **6,431 ms ≥ 200 ms**（默认窗口缓存键毫秒化导致全 miss），另冷显式调用 2 次 503。
3. `ASPG-10`：流式导出阻塞主事件循环导致 `confirmed_stall` 进程替换；v1 ZIP 中断 status 0、**泄漏临时 ZIP 2,371,641 B**；v2/问询包/413 未能实跑核验。
4. `ASPG-11`：`governance/overview`、`reconciliation/usage` 挂起并触发 `confirmed_stall`；`monitor/field` 15.8 s 阻塞并耗尽替换预算致 WebUI 停止；`windowClamped/effectiveHours`、as-of S 输出均未取得。

共记录 **4 次 WebUI 子进程 `confirmed_stall` 替换**（gen1→gen4，最终预算拒绝停止 WebUI），容器级 `RestartCount=0`、`OOMKilled=false`。按硬约束 8 如实报告 **FAIL**，不弱化断言，供 PR2 返工修复后重跑本套件。
