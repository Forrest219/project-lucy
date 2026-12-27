# REQ-0314 PR1 UAT 报告 — 隔离 Docker `scale`（2C/2Gi，100 万审计行）Day-0

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR1 范围：`ASPG-R0`、`ASPG-01`–`ASPG-07`） |
| 运行 ID | `2026-12-25-req0314-pr1-scale-day0` |
| 执行时间 | 2026-12-25（UTC 2026-12-24 18:43–18:59） |
| 分支 / HEAD | `feat/req0314-pr1-audit-sql-pagination` / `9a1a3efaab7c36c9bcd14651bb9aeb0d6e7fd3bf`（短 SHA `9a1a3efa`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0314-pr1-9a1a3efa`，ID `sha256:bdb9b00aa15192e953d89634f2bf11e91bba4d1434ac31d4f4248fb36a91d741` |
| 产品版本 | `0.44.2`（`/api/health` 的 `lucyVersion`） |
| 环境档位 | 隔离 compose 项目 `lucy-uat-req0314`，WebUI `127.0.0.1:55291`，Proxy `127.0.0.1:57991`，named volume `lucy-uat-req0314_lucy-sqlite-demo-data` |
| **最终判定** | **FAIL** — Day-0 在 `ASPG-02` 命中真实产品缺陷（冷 Worker 30 天问询首页 `503 AUDIT_TRACE_READ_TIMEOUT`），按「遇真实产品缺陷即停」纪律中止后续用例；第二梯队 `ASPG-06` 未执行。`ASPG-08`–`ASPG-12` 属 PR2/PR3，不在本次 PR1 范围。 |

> 说明：任务书给出的构建参数 `LUCY_GIT_SHA=9a1a3efa`（短 SHA）会被 `scripts/release/lucy-build-revision.mjs` 拒绝（要求 40 位小写十六进制）。实际以完整 SHA `9a1a3efaab7c36c9bcd14651bb9aeb0d6e7fd3bf` 构建并打标；镜像内 `gitSha` 与 `gitDirty=false` 均已核验。

## 1. 隔离环境与容器限额

`docker inspect lucy-uat-req0314-lucy-1`：

| 字段 | 期望 | 实测 |
| --- | --- | --- |
| `NanoCpus` | `2000000000`（2.0 CPU） | `2000000000` |
| `Memory` | `2147483648`（2 GiB） | `2147483648` |
| `MemorySwap` | — | `4294967296` |
| `cgroup cpu.max` | `200000 100000` | `200000 100000` |
| `RestartCount` | `0` | `0`（运行期） |
| `OOMKilled` | `false` | `false`（运行期） |
| 镜像 `Image` | 候选镜像 | `sha256:bdb9b00a…91d741` |
| `/api/health` `gitSha` / `gitDirty` | `9a1a3efa…` / `false` | `9a1a3efaab7c36c9bcd14651bb9aeb0d6e7fd3bf` / `false` |
| KTX runtime | — | `ready` |
| 审计库 | `/data/lucy/.ktx-ui/audit.sqlite` | 约 **1.1 GB**（`access_log` 表约 300 MB，索引约 750 MB） |

容器启动后 `/api/livez` 返回 `200 {"ok":true}`；`/api/health` 返回 `200`。R0 采样时 `docker stats`：`485.9 MiB / 2 GiB`、`129.61%` CPU。

## 2. 夹具水位与查询计划

夹具 `FIX-ASPG-AUDIT-1M`（本机无既有 100 万行卷，按任务书 Step 2 在容器内播种；WAL + 分批事务 + `ANALYZE` + `wal_checkpoint(TRUNCATE)`）：

| 计数项 | 实测 |
| --- | --- |
| `access_log` 总数 | **1,000,000** |
| 近 30 天 `access_log` | **250,000** |
| `conversation_turns`（总数 / 30 天） | 30,000 / 30,000 |
| `inferred_turns`（维护器重建后） | 3,773（播种时 5,000，应用后台维护器按真实 30 天窗口重算为 3,773） |
| `inferred_turn_access_logs` | 10,000 |
| `access_log_sources` | 83,467 |
| `auth_failure_log` | 500 |
| 近 30 天问询合计（`conversation_turns` + `inferred_turns`） | **33,773** |

播种耗时 317,574 ms（显著高于任务书 15–25 s 预期；原因是播种期间应用的后台 `inferred_turn` 维护器即开始并发重算，且 1M 行表带 ~20 个索引）。

索引存在性（全部为 true）：`idx_al_ts`、`idx_ct_created`、`idx_it_started`、`idx_al_access_class_ts`。

`EXPLAIN QUERY PLAN`（完整原文见 `evidence.json`）：

| 查询 | 计划 |
| --- | --- |
| Calls 30d 首页 | `SEARCH access_log USING INDEX idx_al_ts (ts>? AND ts<?)` |
| `conversation_turns` 30d 首页 | `SEARCH conversation_turns USING INDEX idx_ct_created (created_at>? AND created_at<?)` + `USE TEMP B-TREE FOR LAST TERM OF ORDER BY` |
| `inferred_turns` 30d 首页 | `SEARCH inferred_turns USING INDEX idx_it_started (started_at>? AND started_at<?)` + `USE TEMP B-TREE FOR LAST TERM OF ORDER BY` |
| Calls 按 `call_access_class` 30d | `SEARCH access_log USING COVERING INDEX idx_al_access_class_ts (call_access_class=? AND ts>? AND ts<?)` |
| Calls 有界流式批扫 | `SEARCH access_log USING INDEX idx_al_ts (ts>? AND ts<?)` |

无 30 天调用/问询主路径的全表 `SCAN`。

## 3. 本地回归门禁（`ASPG-R0` 部分）

| 门禁 | 结果 |
| --- | --- |
| `npx tsc --noEmit`（`webui/`） | **exit 0** |
| `npm run lint:design-system` | **exit 0** — `Design system lint passed (DS-R1=0 DS-R2=0 DS-R3=0 DS-R4=0 DS-R5=0).` |
| Vitest（REQ-0314 + REQ-0301 + contract + watermark + UI） | **5 个测试文件、40/40 通过**（17.47 s）：`req0314-audit-sql-pagination.test.ts` 9、`req0301-audit-trace-read-worker.test.ts` 9、`audit-inquiry-trace-contract.test.ts` 11、`audit-inquiry-trace-watermark.test.ts` 6、`req0314-audit-ui-pagination.test.tsx` 5 |

Lean 单测证明（`ASPG-03` / `ASPG-04` 设计证明，均 passed）：

- `ASPG-03`：`REQ-0314 T2 — operation_id beyond 20,000 keeps newest call/turn delivery outcomes accurate with >20,500 distinct operation_ids`
- `ASPG-04`：`REQ-0314 T4 — readToken paging stability under concurrent writes keeps calls and turns pages duplicate-free and complete when rows append mid-pagination`

## 4. 用例结果

| 用例 | 结果 | 关键实测 |
| --- | --- | --- |
| `ASPG-R0` | **PASS** | `gitSha=9a1a3efa…`、`NanoCpus=2000000000`、`Memory=2147483648`；`access_log=1,000,000`、30d=`250,000`、30d 问询=`33,773`；4 个索引齐全；`EXPLAIN QUERY PLAN` 全部走索引；本地回归 40/40 通过 |
| `ASPG-01` | **PASS** | Calls 30d 总数 `250,000`，`totalExact=true`、`partialScan=false`；`offset=0/50/200/450` 全部 `200`、每页 50 行、跨页 200 唯一 ID、0 重复；耗时 `6608.1 / 2000.7 / 6077.9 / 4253.1 ms`；首页 `readToken` 存在（长度 511，证据中不落原文） |
| `ASPG-02` | **FAIL** | 30d Turns 首页（`hours=720&limit=50&offset=0&accessClass=all`）返回 **`503 AUDIT_TRACE_READ_TIMEOUT`**，服务端 `responseTime=8036.68 ms`，超过 Worker 默认 `8000 ms` 超时；**未继续翻页**（断言未放宽、未静默重试掩盖） |
| `ASPG-03` | **NOT RUN** | 因 Day-0 在 `ASPG-02` 命中真实缺陷而停止；lean 单测（>20,500 `operation_id`）已通过 |
| `ASPG-04` | **NOT RUN** | 同上；lean 并发写 `readToken` 稳定性单测已通过 |
| `ASPG-05` | **NOT RUN** | 同上（8 维 facets 未在本次 scale 容器实跑） |
| `ASPG-06` | **NOT RUN（阻塞）** | 第二梯队仅在 Day-0 100% PASS 后执行；本次不满足前置条件 |
| `ASPG-07` | **NOT RUN** | 真实前台 Chrome `1920×1080` / `E1`–`E9` 未执行；截图 `01`–`06` 未产生 |
| `ASPG-08`–`ASPG-12` | 范围外 | 属 PR2/PR3 |

## 5. 缺陷详情（阻塞 `ASPG-02`）

**现象**：在 2C/2Gi `scale` 容器、30 天窗口 33,773 条问询 / 250,000 条调用的数据水位下，`GET /api/admin/audit/turns?traceSchema=1&hours=720&limit=50&offset=0&accessClass=all` 在**首个冷 Worker** 请求上稳定（多次复现）触发 `503 AUDIT_TRACE_READ_TIMEOUT`，耗时约 `8.02–8.04 s`，紧贴甚至超过默认 8,000 ms 的 Worker 超时阈值（`webui/server/admin/audit-trace-read-worker-client.ts` 的 `auditTraceReadWorkerTimeoutMs()` 默认 `8_000`）。

**触发位置与耗时分解（容器内实测）**：

| 组成 | 冷进程/冷缓存 | 暖进程/暖缓存 |
| --- | --- | --- |
| Worker 启动 + `tsx` 注册 + 导入 query core | `541 + 906 = 1,447 ms` | （复用暖 Worker） |
| `p95LatencyMs` 30 天全量排序（无 `duration_ms` 可用覆盖索引，SQL `ORDER BY duration_ms` + 偏移） | `1,607–2,556 ms`（单 SQL 冷 `2,986 ms`） | `621 ms`（第二次起命中 30s 缓存，1–3 ms） |
| `runTurnsFastPath` 首页核心（含隐藏类计数 `GROUP BY` 的 `EXISTS probe` 探针、页键、`buildTurnPage`） | **`11,937 ms`**（冷进程首次） | `1,205–2,628 ms` |
| `loadWindowCallCountsFor`（30 天总数 + 慢调用计数） | `1,375 ms` | `583–641 ms` |
| 其中 `hiddenCounts` 关联 `EXISTS` 探针 `GROUP BY` | `1,873 ms` | — |
| 第 2 页核心（暖 Worker + p95 缓存） | — | `882–1,503 ms`（API `offset=50/200/450` 实测 `1,102/1,119/1,157 ms`） |

Worker 超时计时从 `postMessage` 起算，包含 Worker 线程启动与 `tsx` 编译导入；冷状态下「启动导入 + 未缓存 p95 全排序 + 30 天快速路径核心」之和越过 8,000 ms，故首页 503。一旦请求成功并保持 Worker 暖态（30 s 空闲回收前），p95 命中 30 s 缓存，首页降至 `968–1,397 ms`，翻页 `~1.1 s` 且 200 个 ID 无重复。

**复现矩阵**：

| 尝试 | Worker/缓存状态 | HTTP | 错误码 | 耗时 |
| --- | --- | --- | --- | --- |
| Day-0 `ASPG-02` 首次请求 | 冷 Worker / 播种后冷页缓存 | **503** | `AUDIT_TRACE_READ_TIMEOUT` | 8036.68 ms（服务端） |
| 手动重试 1 | 新 Worker / Calls 已预热 | 200 | — | 8020 ms（边缘通过） |
| 手动重试 2 | 暖 Worker（p95 缓存） | 200 | — | 968 ms |
| 手动重试 3 | 暖 Worker（p95 缓存） | 200 | — | 1397 ms |
| 空闲 35 s 后首请求 | 冷 Worker | **503** | `AUDIT_TRACE_READ_TIMEOUT` | 8032 ms |
| 超时后立即再请求 | 许可尚未释放 | **503** | `AUDIT_QUERY_BUSY` | 3341 ms |
| 同时段 Calls 首页 | 许可尚未释放 | **503** | `AUDIT_QUERY_BUSY` | 3122 ms |
| 再次空闲后首请求 | 冷 Worker | **503** | `AUDIT_TRACE_READ_TIMEOUT` | 8024 ms |
| 页缓存暖后冷 Worker | 冷 Worker / OS 缓存暖 | 200 | — | 4941 ms（total=33773, p95=1351） |
| 暖首页 + `readToken` 第 2/5/10 页诊断 | 冷 Worker→暖 Worker / OS 缓存暖 | 200 | — | 首页 5744 ms；翻页 `1102/1119/1157 ms`；p95 恒为 1351；4 页 200 唯一 ID |

**附带观察**：一次 `AUDIT_TRACE_READ_TIMEOUT` 之后约 3.1–3.3 s 内，后续审计请求（包括未超时的 Calls）返回 `503 AUDIT_QUERY_BUSY`，随后恢复；与超时作业的许可/Worker 终止结算窗口一致。

**结论**：该问题属于 PR1 交付路径在 2C/2Gi `scale` 水位下的真实冷启动超时缺陷（非断言过严、非测试脚本错误）。需要产品侧处理（例如为 30 天 `duration_ms` p95 引入可用索引/缓存预热、降低首屏 `hiddenCounts` 的逐 turn `EXISTS` 探针成本，或调整冷启动 Worker 超时/预热策略），再重跑 `ASPG-02` 及后续 Day-0 用例。

## 6. WebUI 证据（`ASPG-07` / `E1`–`E9`）

因 Day-0 在 `ASPG-02` 中止，真实前台 Chrome `1920×1080`（`headless:false`）未执行，`E1`–`E9` 证据与截图 `01-*.png`–`06-*.png` 均未产生。

| 元素 | 覆盖场景 | 前台 | 浏览器耗时 | 独立 API 耗时 | 截图 |
| --- | --- | --- | --- | --- | --- |
| `E1` | `/admin/audit` 默认窗口首访 | 未执行 | — | — | — |
| `E2` | 0 行空态 | 未执行 | — | — | — |
| `E3` | 30 天切换/加载态 | 未执行 | — | — | — |
| `E4` | 双视图 400 横幅 + 65s 停轮询 | 未执行 | — | — | — |
| `E5` | 0 条与分页保留 | 未执行 | — | — | — |
| `E6` | 30 天 >5 万行首屏与翻页 | 未执行 | — | — | — |
| `E7` | `partialScan` 弱提示 / facets 降级 | 未执行 | — | — | — |
| `E8` | `readToken` 翻页与冻结窗口 | 未执行 | — | — | — |
| `E9` | 生效窗口/总数/计数状态 | 未执行 | — | — | — |

## 7. 收尾与脱敏

- 已执行 `docker compose -p lucy-uat-req0314 … down`；`docker ps -a --filter name=lucy-uat-req0314` 容器数为 **0**；named volume `lucy-uat-req0314_lucy-sqlite-demo-data` **保留**。
- `inbox/req0314-secrets` 与全部临时脚本/中间 JSON 已删除。
- 本目录下 `report.md` 与 `evidence.json` 不包含任何密码、bootstrap token、会话 Cookie、`readToken` 原文、`Bearer` 或 JWT；`readToken` 仅记录 `present/length`。已用 `scripts/gates/evidence-redaction-gate.mjs` 的 `scanBuffer` 对本目录全部文件扫描，**0 findings**。

## 8. 判定

**FAIL**。`ASPG-R0`、`ASPG-01` 通过；`ASPG-02` 在 2C/2Gi `scale` 档冷 Worker 30 天问询首页命中 `503 AUDIT_TRACE_READ_TIMEOUT`（8,036.68 ms > 8,000 ms 默认超时），构成真实产品缺陷；按纪律停止后续 Day-0 用例与第二梯队 `ASPG-06`。`ASPG-03`–`ASPG-07` 记为 `NOT RUN`；`ASPG-08`–`ASPG-12` 属 PR2/PR3 范围。修复后需重新执行本次运行目录下的全部 Tier 1（含 `ASPG-07` 真实前台 Chrome 证据），再执行 `ASPG-06`。
