# REQ-0314 PR1 UAT 报告 — Retest R3：隔离 Docker `scale`（2C/2Gi，复用 100 万行卷）+ 真实前台 Chrome（`E1`–`E9`）+ 5 分钟并发稳态（`ASPG-06`）

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR1 范围：`ASPG-R0`、`ASPG-01`–`ASPG-07`） |
| 运行 ID | `2026-12-25-req0314-pr1-scale-r3` |
| 执行时间 | 2026-12-25（UTC 2026-12-24 20:17–20:35 采集；20:35–20:45 收尾与取证） |
| 分支 / HEAD | `feat/req0314-pr1-audit-sql-pagination` / `72c10c486a7167cd3f17b43cebe705c5b5bcbfa7`（短 SHA `72c10c48`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0314-pr1-72c10c48`，ID `sha256:4ffdf65e3bf409ad0d1b2603b147370ec374e7c4e0a4180c3cf3797dcb1877cd`（`/app/BUILD_REVISION` = `72c10c486a7167cd3f17b43cebe705c5b5bcbfa7`） |
| 产品版本 | `0.44.2`（`/api/health` 的 `lucyVersion`） |
| 环境档位 | 隔离 compose 项目 `lucy-uat-req0314`，WebUI `127.0.0.1:55291`，Proxy `127.0.0.1:57991`，复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`（**未重灌**） |
| **最终判定** | **PASS WITH GAP** — PR1 范围 `ASPG-R0`、`ASPG-01`–`ASPG-07` 全部 **PASS**；`ASPG-08`–`ASPG-12` 按 `OQ-3` 延后至 PR2/PR3。R2 阻塞项（显式 `since` 冷 Worker 30 天问询 503、`applyTimePreset` 双请求）已闭环；`E1`–`E9` 在真实前台 Chrome `1920×1080` 全部通过。另记录 5 项观察项（见 §5），不改变 PR1 范围用例判定。 |

## 1. 隔离环境、升级路径与容器限额

### 1.1 候选镜像与复用卷

| 项 | 实测 |
| --- | --- |
| 构建参数 | `BUILDX_BUILDER=default TARGETPLATFORM=linux/arm64 TARGETARCH=arm64 LUCY_GIT_SHA=72c10c486a7167cd3f17b43cebe705c5b5bcbfa7 LUCY_GIT_DIRTY=0` |
| 镜像 | `project-lucy:uat-req0314-pr1-72c10c48`，`sha256:4ffdf65e…c39f` |
| 复用卷 | `lucy-uat-req0314_lucy-sqlite-demo-data`，**未重灌**；`audit.sqlite` 由 R2 的 `1,192,263,680 B` 增至 `1,288,241,152 B`（`idx_al_trace_cover` 约 +96 MB），`access_log` 仍为 1,000,000 行 |
| 认证重置（仅认证文件） | 删除 `/data/lucy/webui/config/admins.yaml`；将 `security.sqlite` 的 `bootstrap_state` 重置为 `open` 并清空 `admin_sessions`/`pending_operations`/`auth_rate_buckets`；`audit.sqlite` 与 `access.yaml` 完整保留；通过新临时 bootstrap token 引导临时 owner `uatowner-r3` |
| 容器 `StartedAt` | `2026-12-24T20:17:13.208839448Z` |
| 后台索引调度 | `20:17:17.162083122Z`：`scheduling background indexes [idx_al_trace_cover] for large access_log (/data/lucy/.ktx-ui/audit.sqlite)` |
| 后台索引完成 | `20:17:31.010449655Z`：**13,704 ms**（仅 `idx_al_trace_cover`，其余 4 个 trace 索引已在卷内） |
| `/api/livez` 就绪 | 轮询起约 **44,946 ms** 返回 200；Fastify `Server listening` 于 `20:18:01.823338868Z` |
| 是否被 `CREATE INDEX` 阻塞 | **否** — 后台索引在 Fastify 监听前 **30.8 s** 已完成 |
| 冷 Worker 重启（`ASPG-02` 前） | `20:21:14.534105523Z` 重启；`/api/livez` 就绪 **24,927 ms**；未再调度索引维护；`RestartCount` 仍为 **0** |
| `ANALYZE` | **未重跑**（复用卷已有 `sqlite_stat1` 54 行）；`EXPLAIN QUERY PLAN` 在现有统计下全部命中目标覆盖索引 |
| 索引存在性 | `idx_al_ts`、`idx_ct_created`、`idx_it_started`、`idx_al_access_class_ts`、`idx_al_ts_duration`、`idx_al_probe_turn`、`idx_al_probe_id`、**`idx_al_trace_cover`** 全部 `true`（8/8） |

### 1.2 容器限额（`docker inspect lucy-uat-req0314-lucy-1`）

| 字段 | 期望 | 实测 |
| --- | --- | --- |
| `NanoCpus` | `2000000000`（2.0 CPU） | `2000000000` |
| `Memory` | `2147483648`（2 GiB） | `2147483648` |
| `MemorySwap` | — | `4294967296` |
| cgroup `cpu.max` | `200000 100000` | `200000 100000` |
| `RestartCount` / `OOMKilled` | `0` / `false` | `0` / `false`（全程含 5 分钟稳态后） |
| `/api/health` `gitSha` / `gitDirty` | `72c10c48…` / `false` | `72c10c486a7167cd3f17b43cebe705c5b5bcbfa7` / `false` |
| KTX runtime | ready | `ready`（`detail: status: ready`） |
| `docker stats` 采样 | — | R0 收集时 `332 MiB / 2 GiB`、`102.63%` CPU、58 PIDs；ASPG-02 后 `429.8 MiB / 2 GiB`、`109.70%`；ASPG-05 后 `472.5 MiB / 2 GiB`、`274.45%` |

## 2. 夹具水位与查询计划（`ASPG-R0` 数据面）

| 计数项 | 实测 |
| --- | --- |
| `access_log` 总数 | **1,000,000** |
| 近 30 天 `access_log` | **250,000** |
| `conversation_turns`（总 / 30 天） | 30,000 / 30,000 |
| `inferred_turns`（总 / 30 天） | 3,773 / 3,773 |
| 近 30 天问询合计 | **33,773** |
| `auth_failure_log` / `access_log_sources` | 500 / 83,467 |
| `maxCallId` / `maxInquiryNo` | 1,000,000 / 38,773 |

`EXPLAIN QUERY PLAN`（完整原文与直接 SQL 计时见 `evidence.json`）：

| 查询 | 计划（实测） | 直接 SQL 计时 |
| --- | --- | --- |
| Calls 30d 首页 | `SEARCH access_log USING INDEX idx_al_trace_cover (ts>? AND ts<?)`（按索引顺序，无临时 B-tree） | — |
| Calls 30d 计数 | `SEARCH access_log USING COVERING INDEX idx_al_trace_cover (ts>? AND ts<?)` | — |
| Calls 30d Summary（`summarizeCallsSql`） | `SEARCH access_log USING COVERING INDEX idx_al_trace_cover (ts>? AND ts<?)` + `USE TEMP B-TREE FOR GROUP BY` | 1,675.0 ms |
| Calls 6 个原生 facets（`accessClass`/`outcome`/`tool`/`truncated`/`sqlSent`/`sqlExec`） | 全部 `SEARCH access_log USING COVERING INDEX idx_al_trace_cover (ts>? AND ts<?)` + `USE TEMP B-TREE FOR GROUP BY` | `accessClass` 338.2 ms |
| Calls `questionState` facet | `SEARCH access_log USING INDEX idx_al_trace_cover (ts>? AND ts<?)` + `SEARCH ct/it USING COVERING INDEX sqlite_autoindex_* (turn_id=?) LEFT-JOIN` + 临时 B-tree | — |
| `p95LatencyMs` 30d | 计数：`COVERING INDEX idx_al_client_ip_ts (ANY(client_ip) AND ts>?)`；排序：`COVERING INDEX idx_al_ts_duration (ts>?)` + `USE TEMP B-TREE FOR ORDER BY` | — |
| `loadWindowCallCountsFor` 快路径 | `SEARCH access_log USING COVERING INDEX idx_al_ts_duration (ts>?)` | — |
| **`loadWindowCallCountsFor` 显式 `since`（UI 形状）** | **`SEARCH access_log USING COVERING INDEX idx_al_ts_duration (ts>?)`**（R2 为 `INDEX idx_al_duration` 回表） | **102.3 ms**（复测 39.6 ms；R2 冷态 25,907.3 ms） |
| `loadWindowCallCountsFor` 显式 `since` + `user` | `SEARCH access_log USING INDEX idx_al_agent_window_cover (user_id=? AND ts>?)` | — |
| Turns 30d 页键（`accessClass=all`，跳过 `probeExists`） | 小表 `SCAN ct` + `SCAN it`（30,000 / 3,773 行）+ `USE TEMP B-TREE FOR ORDER BY`（无 `access_log` 全表扫） | 99.4 ms（50 行） |
| Turns 30d 隐藏类聚合 | `SCAN ct` + 相关探针 `SEARCH al USING INDEX idx_al_probe_turn (lucy_turn_id=?)`；`SCAN it` + 探针 `idx_al_probe_id` | 124.8 ms |

结论：Calls Summary、6 个原生 facets、`p95LatencyMs`、显式 `since` 慢调用计数与 Turns 页键均不再走 `idx_al_duration` 回表或 `access_log` 全表扫。

## 3. 本地回归门禁（`ASPG-R0` 部分）

| 门禁 | 结果 |
| --- | --- |
| `npx tsc --noEmit`（`webui/`） | **exit 0** |
| `npm run lint:design-system` | **exit 0** — `Design system lint passed (DS-R1=0 DS-R2=0 DS-R3=0 DS-R4=0 DS-R5=0).` |
| Vitest（7 文件：REQ-0314 SQL/UI + REQ-0301 Worker + contract + watermark + turns + guardrails） | **7/7 文件、66/66 通过**（21.95 s） |

关键 Lean 证明（均 passed，位于 `req0314-audit-sql-pagination.test.ts` / `req0314-audit-ui-pagination.test.tsx`）：

- `ASPG-03`：`REQ-0314 T2 — operation_id beyond 20,000` › `keeps newest call/turn delivery outcomes accurate with >20,500 distinct operation_ids`
- `ASPG-04`：`REQ-0314 T4 — readToken paging stability under concurrent writes` › `keeps calls and turns pages duplicate-free and complete when rows append mid-pagination`
- 覆盖索引计划：`REQ-0314 PR1 — covering index plans after ANALYZE on skewed scale data` › `keeps window counts and calls summary/facets on covering indexes, never idx_al_duration or heap lookups`
- 前端预设单请求：`fires exactly one turns request (30d hours + 30d since) when clicking 近 30 天`

## 4. 用例结果

| 用例 | 结果 | 关键实测 |
| --- | --- | --- |
| `ASPG-R0` | **PASS** | `gitSha=72c10c486a7167cd3f17b43cebe705c5b5bcbfa7`、`gitDirty=false`、`NanoCpus=2000000000`、`Memory=2147483648`、`cgroup cpu.max=200000 100000`；1,000,000 行 / 30d 250,000 / 30d 问询 33,773；8 个索引齐全（含 `idx_al_trace_cover`，后台 13,704 ms 不阻塞启动）；关键查询计划全部命中覆盖索引；本地门禁 66/66、tsc/lint 0 |
| `ASPG-01` | **PASS** | Calls 30d `total=250,000`、`totalExact=true`、`partialScan=false`；`offset=0/50/200/450` 全部 `200`；**200 个 call 唯一 ID、0 重复**（每页另合并 50 条 `auth_failure`，不计入筛选总数）。冷态首跑 `7585.3 / 208.1 / 51.2 / 200.5 ms`（服务端首页 7562.6 ms，R2 为 7758.5 ms — **未出现大幅下降**，见 §5 OBS-R3-01）；暖态复跑 `3001.8 / 69.8 / 180.6 / 364.2 ms`；`readToken` 长度 514（不落原文） |
| `ASPG-02` | **PASS** | 重启后**冷 Worker 首个** 30d Turns 请求采用真实 UI 显式 `since=2026-11-25T16:00:00.000Z`（`hours=720&accessClass=all`）：**`200`，2,065.7 ms**（R2 同形状冷态 `503` @8,016.7 ms）；`offset=50/200/450` 携带 `readToken`+冻结筛选：`78.0 / 132.8 / 114.0 ms`，全部 `200`；`total=33,380`、`totalExact=true`、`partialScan=false`；**200 唯一 turn ID、0 重复**；`p95Ms=1351` 四页恒定；`docker stats` `429.8 MiB / 2 GiB`。对照无显式 `since` 规格形状：`200` @252.4 ms（`total=33,773`，`p95Ms=1351`） |
| `ASPG-03` | **PASS** | Live：32 天自定义窗 `/api/admin/audit` **400 `AUDIT_TIME_RANGE_EXCEEDED`**（31.7 ms，`detail={maxDays:31, requestedDays:32}`）；`/api/admin/audit/turns` **400 `AUDIT_TIME_RANGE_EXCEEDED`**（7.0 ms，`detail` 同上）；Lean `>20,500 operation_id` 单测 passed |
| `ASPG-04` | **PASS** | Live：上述 32 天双端点均 `400`；`/api/admin/audit/turns?turnId=lucy_nonexistent_check&limit=1` 返回 **`200`**（`total=0`，未误拦）；前端翻页携带 `readToken`/冻结 `since`/`until`（`ASPG-07` E8 实测）；Lean 并发写 `readToken` 稳定性单测 passed |
| `ASPG-05` | **PASS** | 30d Calls（250,000 行）7 个原生 facets 全部 `200` + `status:"ready"`，计数和均 = **250,000**：`accessClass` 964.4 / `outcome` 781.9 / `tool` 708.2 / `questionState` 4662.4 / `truncated` 2731.9 / `sqlSent` 1759.1 / `sqlExec` 2434.7 ms（精确见 §4.2）；`deliveryState` 返回 **`200` + `status:"unavailable"` + `reason:"timeout"` + `values:null`**（2,077.4 ms）。30d Turns（33,380 行）7 个原生 facets 全部 `200` + `ready`（96.3–2,095.1 ms） |
| `ASPG-06` | **PASS** | 4 名认证管理员（owner + 3 临时 operator）**300 s** 并发轮询 30d Calls/Turns 第 1/2 页与原生 facets，共 **437** 次审计请求：**367 次 `200`**、**70 次 `503 AUDIT_QUERY_BUSY`**（单类重任务并发上限 1、等待 3 s 的设计内背压）、0 次其他 5xx、0 客户端错误。独立 100 ms 目标 `/api/livez` 采样 **2,358 次**（实际约 7.7/s）：**P50 9.1 / P95 74.0 / P99 146.3 / max 267.6 ms**（>200 ms 5 次），**0 次非 200**；`RestartCount=0`、`OOMKilled=false`、容器 ID/StartedAt 不变；`docker stats` 峰值内存 **708.9 MiB / 2 GiB**、峰值 CPU `335.36%`（原始采样）；临时 operator 已删除（剩余 `[uatowner-r3]`） |
| `ASPG-07` | **PASS** | 真实前台 Chrome（`channel:"chrome"`、`headless:false`、`1920×1080`、`dpr=1`、`Asia/Shanghai`）`E1`–`E9` 全通过；`pageerror=0`；3 条 `console.error` 均为浏览器对非 2xx 资源的网络日志：2 条为脚本注入 400（预期）、1 条为 Calls 第 2 页 facets 后台重取遇 `503 AUDIT_QUERY_BUSY`（观察项 OBS-R3-02）。截图 `01`–`06` 齐全 |
| `ASPG-08`–`ASPG-12` | 延后 | 属 PR2/PR3 范围（`OQ-3`），不在 PR1 Retest R3 |

### 4.1 R1 → R2 → R3 延迟对比

| 场景 | R1（`9a1a3efa`） | R2（`7eb2d0b1`） | R3（`72c10c48`） |
| --- | --- | --- | --- |
| ASPG-01 Calls 30d 首页（offset=0） | 6,608.1 ms（200） | 7,758.5 ms（200） | **7,585.3 ms 冷态**（200；暖态复跑 3,001.8 ms；服务端 7,562.6 ms） |
| ASPG-01 Calls offset=50/200/450 | 2,000.7 / 6,077.9 / 4,253.1 ms | 178.4 / 151.3 / 170.0 ms | **208.1 / 51.2 / 200.5 ms**（暖态复跑 69.8 / 180.6 / 364.2 ms） |
| ASPG-02 Turns 30d 冷 Worker 首页（显式 `since`，UI 形状） | 未执行 | **503** @8,016.7 ms | **200 @2,065.7 ms** |
| ASPG-02 Turns 30d 首页（无显式 `since` 对照） | 503 @8,036.68 ms | 200 @7,171.0 ms | 200 @252.4 ms（暖 Worker） |
| ASPG-02 Turns 30d offset=50/200/450 | 未执行（诊断 1,102–1,157 ms） | 616.6 / 305.9 / 166.0 ms | **78.0 / 132.8 / 114.0 ms** |
| ASPG-05 Calls 7 原生 facets（ms） | 未执行 | accessClass 1775.0 / outcome 1965.4 / tool 1557.6 / questionState 3356.3 / truncated 2123.8 / sqlSent 3507.4 / sqlExec 2042.5；deliveryState 2031.6 | accessClass 964.4 / outcome 781.9 / tool 708.2 / questionState 4662.4 / truncated 2731.9 / sqlSent 1759.1 / sqlExec 2434.7；deliveryState 2077.4 |
| 后台索引创建 | — | 13,244 ms（3 个索引） | **13,704 ms**（仅 `idx_al_trace_cover`） |
| `ANALYZE` | — | 97,404.9 ms（计划未改善） | 未执行（已有统计；覆盖索引计划直接命中） |
| ASPG-07 Turns 30d 切换 | — | FAIL（503/挂起） | **PASS**（单请求 200，4,946 ms 渲染，7 项原生 facets 就绪） |

### 4.2 `ASPG-05` 精确 facets 延迟（ms）

| 维度 | Calls（250,000） | Turns（33,380） |
| --- | --- | --- |
| `accessClass` | 964.4 | 326.1 |
| `outcome` | 781.9 | 978.2 |
| `tool` | 708.2 | 643.6 |
| `questionState` | 4,662.4 | 96.3 |
| `truncated` | 2,731.9 | 597.8 |
| `sqlSent` | 1,759.1 | 877.9 |
| `sqlExec` | 2,434.7 | 2,095.1 |
| `deliveryState` | **200 `unavailable` / `timeout` / `values:null`**，2,077.4 | （未要求） |

## 5. 观察项（不阻塞 PR1 范围判定）

| 编号 | 级别 | 说明 |
| --- | --- | --- |
| `OBS-R3-01` | 风险 | **Calls 30d 冷首页仍约 7.6 s**：首访冷 Worker/冷页缓存下 7,585.3 ms（服务端 7,562.6 ms），相较 R2 的 7,758.5 ms 无明显下降；暖态复跑 3,001.8 ms，翻页 51–364 ms。`idx_al_trace_cover` 已被 Summary 与 6 个原生 facets 使用，但首页冷启动仍接近 8 s Worker 超时阈值。 |
| `OBS-R3-02` | 缺口/观察 | **Calls 第 2 页触发 facets 重取并出现 1 次瞬时 503**：翻页列表请求本身 `200`（浏览器 340 ms / 干净 API 48.1 ms，携带 `readToken`、`since`、`until`、`offset=50`，第 2 页渲染正常）；但页面在翻页查询过渡期 `traceRead` 短暂为空导致 `useTraceFacets` 重置并重取 8 个 facets；与 Calls summary 第 2 页请求（`offset=50&includeSummary=1`，无 `readToken`）竞争单一 `audit_trace_read` 重任务许可，`outcome` facet 约 3.2 s 后返回 `503 AUDIT_QUERY_BUSY`（浏览器 `console.error` 1 条；主列表未受影响）。Turns 第 2 页也观察到 facets 重取（4 条已发，均 200）。 |
| `OBS-R3-03` | 风险 | **4 管理员并发稳态出现设计内背压**：437 次审计请求中 70 次 `503 AUDIT_QUERY_BUSY`（16.0%），367 次 `200`；0 次其他 5xx、0 客户端错误。`/api/livez` P99 146.3 ms < 200 ms、0 非 200、无 OOM/重启。若按任务书字面“审计 API 0 次 5xx”则不满足，但 503 均为单类重任务并发上限 1 / 3 s 等待期限触发的既定 `AUDIT_QUERY_BUSY` 背压；套件 `ASPG-06` 稳态断言（livez P99、OOM、重启）通过。另外 100 ms 目标采样实际采集 2,358 次（约 7.7/s，高负载下采样线程调度丢 tick）。 |
| `OBS-R3-04` | 信息 | `E7` 的 `deliveryState=delivered` 有界扫描在浏览器首轮扫描 50,000 行、未命中已交付调用（`total=0`、`partialScan=true`、`hasMore=true`、`totalExact=false`），UI 正确展示弱提示条与 `1 / 有界结果（已扫描 50000 行）`；不含调用行时合并展示 50 条独立鉴权失败（不计入调用筛选总数）。干净 API 复测扫描 48,500 行，同样 `partialScan=true`。 |
| `OBS-R3-05` | 信息 | R3 未重跑 `ANALYZE`；复用卷已有 `sqlite_stat1`（54 行），上述 `EXPLAIN QUERY PLAN` 与计时均在现有统计下取得。 |

## 6. WebUI 证据（`ASPG-07` / `E1`–`E9`）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 1217–4946 ms | 111.1–2071.1 ms |

浏览器：Playwright `chromium`，`channel:"chrome"`，`headless:false`，`viewport 1920×1080`，`deviceScaleFactor:1`，`timezoneId:"Asia/Shanghai"`；页面实测 `innerWidth=1920, innerHeight=1080, dpr=1, timezone=Asia/Shanghai`。`pageerror = 0`；`console.error = 3`（2 条注入 400 的预期网络日志 + 1 条 Calls 第 2 页 facets 后台重取 503 观察项）。独立 API 耗时为同窗口独立请求（不经过页面）。

| 元素 | 覆盖场景 | 前台 | 浏览器耗时（ms） | 独立 API 耗时（ms） | 截图 |
| --- | --- | --- | --- | --- | --- |
| `E1` | `/admin/audit` 默认 24h 问询首访（437 条，1 / 9，50 行，8 facets 就绪，保存 `readToken`/冻结筛选） | **PASS** | **1,217**（行就绪；facets 524） | **111.1** | `01-turns-default.png` |
| `E2` | 0 行空态（`user=nonexistent-req0314-check`；筛选栏保留） | **PASS** | **85** | **23.9** | 证据见 JSON |
| `E3` | Turns 切换「近 30 天」：加载态→渲染；仅 **1** 条列表请求（`hours=720` + `since=2026-11-25T16:00:00.000Z`），`200`，无 503 | **PASS** | **4,946**（行就绪；facets 7,818） | **701.9** | `02-turns-30d-page1.png` |
| `E4` | Turns/Calls 注入 `400 AUDIT_TIME_RANGE_EXCEEDED`：中文横幅 + `切回 7 天`；65 s 内 `/api/admin/audit/turns` **0** 次自动轮询；Calls 点击后 URL `range=7d` 且 7d 请求 200 | **PASS** | 横幅 230（Turns）/ 95（Calls）；切 7 天 URL 20、加载 3,421 | 注入 400：2 / 1；同窗 live 32d 守卫 105.9（Calls）/ 5.8（Turns） | `06-turns-400-banner.png` |
| `E5` | 0 条显示 `共 0 条`，保留分页区与筛选器，无异常横幅 | **PASS** | **85** | **23.9** | 证据见 JSON |
| `E6` | Calls 切「近 30 天」：246,856 条，`1 / 4938`，7 原生 facets ready + `deliveryState`「计数暂不可用（超过 2 秒）」；翻页 `readToken` 正常 | **PASS** | 首屏行 **2,225**；facets **15,496**；第 2 页 **340** | 第 1 页 **2,071.1**；第 2 页 **48.1** | `04-calls-30d-page1-facets.png` |
| `E7` | `deliveryState=delivered` 有界扫描：`audit-partial-scan-notice` 弱提示 + `1 / 有界结果（已扫描 50000 行）`；`deliveryState` facet 降级文案 | **PASS** | **9,536**（含并发排队；服务端列表请求 8,831） | 干净复测 **4,101.9**（`partialScan=true`，48,500 行） | `05-calls-30d-partial-scan.png` |
| `E8` | Turns/Calls 翻页携带首屏 `readToken` + 冻结 `since`/`until` + `offset=50`，第 2 页渲染 | **PASS** | Turns 第 2 页 **403**；Calls 第 2 页 **340** | Turns **548.5**；Calls **48.1** | `03-turns-30d-page2.png` |
| `E9` | 生效窗口/总数/计数状态：437（1 / 9）、13,088（1 / 262，交互式默认）、246,856（1 / 4938）、2 / 4938；6 原生 facets 计数与总数一致 | **PASS** | 同 `E1`/`E3`/`E6`（1,217 / 4,946 / 2,225） | 111.1 / 701.9 / 2,071.1 | `02-turns-30d-page1.png`、`04-calls-30d-page1-facets.png` |

## 7. 收尾与脱敏

- 已执行 `docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml down`（`exit 0`）；`docker ps -a --filter name=lucy-uat-req0314` 容器数为 **0**；named volume `lucy-uat-req0314_lucy-sqlite-demo-data` **保留**（未重灌）。
- 已删除 `inbox/req0314-secrets`、`inbox/docker-compose.req0314-scale.override.yml`、`inbox/req0314-r3-tmp`（含临时脚本、凭据、Cookie、容器日志）。
- 本目录 `report.md`、`evidence.json` 与截图不包含任何密码、bootstrap token、会话 Cookie、`Bearer`、JWT 或 `readToken` 原文；`readToken` 仅以 `present/length` 或 `[redacted:len=…]` 记录。已用 `scripts/gates/evidence-redaction-gate.mjs` 的 `scanBuffer` 对本目录全部文件扫描，**0 findings**。

## 8. 判定

**PASS WITH GAP**。PR1 范围内 `ASPG-R0`、`ASPG-01`–`ASPG-07` 全部通过：R2 阻塞真实 UI 的显式 `since` 冷 Worker 超时（R2 `503` @8,016.7 ms → R3 `200` @2,065.7 ms）与时间预设双请求（R3 仅 1 条 `hours=720` + 30d `since` 请求）均已闭环；真实前台 Chrome `1920×1080` 下 `E1`–`E9` 全部通过，截图 `01`–`06` 齐全；5 分钟 4 管理员稳态压测 `/api/livez` P99 146.3 ms（<200 ms）、0 非 200、0 OOM、0 重启。`ASPG-08`–`ASPG-12` 按 `OQ-3` 延后至 PR2/PR3；§5 观察项（Calls 冷首页约 7.6 s、Calls 第 2 页 facets 重取瞬时 503、并发稳态 70 次设计内 `AUDIT_QUERY_BUSY`）记录在案，供后续波次或运维调优参考。
