# REQ-0314 PR1 UAT 报告 — Retest R2：隔离 Docker `scale`（2C/2Gi，复用 100 万行卷）+ 真实前台 Chrome

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR1 范围：`ASPG-R0`、`ASPG-01`–`ASPG-07`） |
| 运行 ID | `2026-12-25-req0314-pr1-scale-r2` |
| 执行时间 | 2026-12-25（UTC 2026-12-24 19:29–19:52 采集，后续收尾） |
| 分支 / HEAD | `feat/req0314-pr1-audit-sql-pagination` / `7eb2d0b1c2a5097005ded7cfafb495ced91d783c`（短 SHA `7eb2d0b1`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0314-pr1-7eb2d0b1`，ID `sha256:8c0950509ea59954327a38d641384e14f51e9c7406971eaf72dc4dad02cb7510` |
| 产品版本 | `0.44.2`（`/api/health` 的 `lucyVersion`） |
| 环境档位 | 隔离 compose 项目 `lucy-uat-req0314`，WebUI `127.0.0.1:55291`，Proxy `127.0.0.1:57991`，复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`（**未重灌**） |
| **最终判定** | **FAIL** — Day-0 在真实前台 Chrome `ASPG-07` 命中真实产品缺陷：点击问询页签「近 30 天」后，30 天问询首屏请求返回 `503 AUDIT_QUERY_BUSY` 或长时间挂起（`正在加载问询记录…`），`E3`/`E6`/`E8`/`E9` 失败。按「遇真实产品缺陷即停」纪律未继续 `E2`/`E4`/`E5`/`E7` 与第二梯队 `ASPG-06`。`ASPG-08`–`ASPG-12` 属 PR2/PR3，不在本次 PR1 范围。 |

> 与任务书预期判定 `PASS WITH GAP` 的偏差：任务书基于提交说明假设 `7eb2d0b1` 已修复冷 Worker 30 天问询超时。实测表明，该修复只覆盖了 `ASPG-02` 的**无显式 `since`** 请求形状；真实 `Audit.tsx` 始终发送显式 `since`，会落入 `loadWindowCallCountsFor` 的未优化回退查询，触发本轮新发现的 P0 性能缺陷（见 §5）。因此据实记为 **FAIL**，未伪造通过。

## 1. 隔离环境、升级路径与容器限额

### 1.1 升级路径（复用 1,000,000 行卷，不重灌）

| 项 | 实测 |
| --- | --- |
| 复用卷 | `lucy-uat-req0314_lucy-sqlite-demo-data`（`audit.sqlite` 约 1.19 GB；**未重新播种**） |
| 认证重置（仅 WebUI 认证文件） | 删除 `/data/lucy/webui/config/admins.yaml`，将 `security.sqlite` 的 `bootstrap_state` 重置为 `open` 并清理 `admin_sessions`/pending bootstrap；`audit.sqlite` 与 `access.yaml` 保留；通过新临时 bootstrap token 引导临时 owner `uatowner-r2` |
| 容器 `StartedAt` | `2026-12-24T19:29:25.400Z` |
| 后台索引调度 | `19:29:28.864Z`：`scheduling background indexes [idx_al_ts_duration, idx_al_probe_turn, idx_al_probe_id] for large access_log` |
| 后台索引完成 | `19:29:42.212Z`：**13,244 ms**（`idx_al_ts_duration`, `idx_al_probe_turn`, `idx_al_probe_id` 全部创建） |
| `/api/livez` / `/api/health` 就绪 | 轮询起约 **39.55 s** 返回 200；Fastify `Server listening` 在 `19:30:08.558Z`（距容器启动约 43 s） |
| 是否被 `CREATE INDEX` 阻塞 | **否** — 后台索引在 server 监听前 26.3 s 已完成；启动耗时来自应用自身 boot。带索引重启后 `/api/livez` 就绪 **24.34 s**，且不再调度索引维护 |
| `ANALYZE` | 首轮计划检查发现 3 个新索引缺少 `sqlite_stat1` 统计信息，遂按 R0「必要时运行」手动执行一次 `ANALYZE`（**97,404.9 ms**）；执行后统计已生成，但回退慢计数查询计划仍为 `idx_al_duration`（见 §5） |
| 索引存在性 | `idx_al_ts`、`idx_ct_created`、`idx_it_started`、`idx_al_access_class_ts`、`idx_al_ts_duration`、`idx_al_probe_turn`、`idx_al_probe_id` 全部为 true |

### 1.2 容器限额（`docker inspect lucy-uat-req0314-lucy-1`）

| 字段 | 期望 | 实测 |
| --- | --- | --- |
| `NanoCpus` | `2000000000`（2.0 CPU） | `2000000000` |
| `Memory` | `2147483648`（2 GiB） | `2147483648` |
| `MemorySwap` | — | `4294967296` |
| `cgroup cpu.max` | `200000 100000` | `200000 100000` |
| `RestartCount` / `OOMKilled` | `0` / `false` | `0` / `false` |
| `/api/health` `gitSha` / `gitDirty` | `7eb2d0b1…` / `false` | `7eb2d0b1c2a5097005ded7cfafb495ced91d783c` / `false` |
| KTX runtime | ready | `ready` |
| `docker stats` 采样 | — | R0 收集时 `435.3 MiB / 2 GiB`、`156.73%` CPU；ASPG-02 后 `408.6 MiB / 2 GiB`、`79.06%` CPU |

## 2. 夹具水位与查询计划（`ASPG-R0` 数据面）

| 计数项 | 实测 |
| --- | --- |
| `access_log` 总数 | **1,000,000** |
| 近 30 天 `access_log` | **250,000** |
| `conversation_turns`（30 天） | 30,000 |
| `inferred_turns`（30 天） | 3,773 |
| 近 30 天问询合计（同 R1 水位） | **33,773** |

`EXPLAIN QUERY PLAN`（完整见 `evidence.json`）：

| 查询 | 计划 |
| --- | --- |
| Calls 30d 首页/计数 | `SEARCH access_log USING COVERING INDEX idx_al_ts_duration (ts>? AND ts<?)`（首页另有 `USE TEMP B-TREE FOR LAST TERM OF ORDER BY`） |
| `conversation_turns` 30d | `SEARCH ct USING INDEX idx_ct_created (created_at>? AND created_at<?)` + `USE TEMP B-TREE FOR LAST TERM OF ORDER BY` |
| `inferred_turns` 30d | `SEARCH it USING INDEX idx_it_started (started_at>? AND started_at<?)` + `USE TEMP B-TREE FOR LAST TERM OF ORDER BY` |
| `p95LatencyMs` 30d | `SEARCH access_log USING COVERING INDEX idx_al_ts_duration (ts>?)` + `USE TEMP B-TREE FOR ORDER BY` |
| `loadWindowCallCountsFor` 快路径 | `SEARCH access_log USING COVERING INDEX idx_al_ts_duration (ts>?)` |
| `probeExists` reported | `SCAN ct USING COVERING INDEX sqlite_autoindex_conversation_turns_1` + `SEARCH al EXISTS USING INDEX idx_al_probe_turn (lucy_turn_id=? AND id<?)` |
| `probeExists` inferred | `SCAN it USING COVERING INDEX sqlite_autoindex_inferred_turns_1` + `SEARCH ital USING COVERING INDEX …` + `SEARCH al USING INTEGER PRIMARY KEY (rowid=?)`（`idx_al_probe_id` 存在但该查询走 PK） |
| **`loadWindowCallCountsFor` 回退（显式 `since`/user）** | **`SEARCH access_log USING INDEX idx_al_duration (duration_ms>?)`（非覆盖，缺陷根因）** |

## 3. 本地回归门禁（`ASPG-R0` 部分）

| 门禁 | 结果 |
| --- | --- |
| `npx tsc --noEmit`（`webui/`） | **exit 0** |
| `npm run lint:design-system` | **exit 0** — `Design system lint passed (DS-R1=0 DS-R2=0 DS-R3=0 DS-R4=0 DS-R5=0).` |
| Vitest（REQ-0314 + REQ-0301 + contract + watermark + UI） | **5 文件、41/41 通过**（17.48 s）：`req0314-audit-sql-pagination.test.ts` 10、`req0301-audit-trace-read-worker.test.ts` 9、`audit-inquiry-trace-contract.test.ts` 11、`audit-inquiry-trace-watermark.test.ts` 6、`req0314-audit-ui-pagination.test.tsx` 5 |

Lean 单测证明（`ASPG-03` / `ASPG-04`，均 passed）：
- `ASPG-03`：`REQ-0314 T2 — operation_id beyond 20,000 keeps newest call/turn delivery outcomes accurate with >20,500 distinct operation_ids`（735 ms）
- `ASPG-04`：`REQ-0314 T4 — readToken paging stability under concurrent writes keeps calls and turns pages duplicate-free and complete when rows append mid-pagination`（358 ms）

## 4. 用例结果

| 用例 | 结果 | 关键实测 |
| --- | --- | --- |
| `ASPG-R0` | **PASS** | `gitSha=7eb2d0b1…`、`gitDirty=false`、`NanoCpus=2000000000`、`Memory=2147483648`、`cgroup cpu.max=200000 100000`；1M / 30d 250,000 / 30d 问询 33,773；7 个关键索引齐全；核心查询计划走索引；本地门禁 41/41、tsc/lint 0 |
| `ASPG-01` | **PASS** | Calls 30d `total=250,000`、`totalExact=true`、`partialScan=false`；`offset=0/50/200/450` 全部 `200`，每页 50 条，200 唯一 ID、0 重复；耗时 **7758.5 / 178.4 / 151.3 / 170.0 ms**（翻页较 R1 的 2,001–6,078 ms 提升约 11–40×；首页冷 Worker 7.76 s 已接近 8 s 超时，记为风险） |
| `ASPG-02` | **PASS（仅限任务书指定 URL 形状）** | 容器重启后首个审计请求即冷 Worker 30d Turns：`hours=720&accessClass=all`（无显式 `since`）返回 **`200`**、耗时 **7171.0 ms**（R1 为 `503` @8036.68 ms）、`total=33773`、`totalExact=true`、50 条、`p95Ms=1351`；携带 `readToken` 翻页 `offset=50/200/450` 全部 `200`（**616.6 / 305.9 / 166.0 ms**），200 唯一 ID、0 重复，`docker stats` 408.6 MiB。**注意：真实 UI 形状带显式 `since` 时失败，见 `ASPG-07` 与 §5。** |
| `ASPG-03` | **PASS** | Live：`/api/admin/audit` 与 `/api/admin/audit/turns` 32 天窗口均 `400 AUDIT_TIME_RANGE_EXCEEDED`（`detail={maxDays:31, requestedDays:32}`，13.2 / 8.9 ms）；lean `>20,500 operation_id` 单测 passed |
| `ASPG-04` | **PASS** | Live：上述 32 天双端点均 `400`；`/api/admin/audit/turns?turnId=lucy_nonexistent_check&limit=1` 返回 `200`（`total=0`，未误拦）；lean 并发写 `readToken` 稳定性单测 passed |
| `ASPG-05` | **PASS** | 30d Calls 7 原生 facets 全部 `200` + `status:"ready"`，计数和均 = `250000`（accessClass 1775.0 / outcome 1965.4 / tool 1557.6 / questionState 3356.3 / truncated 2123.8 / sqlSent 3507.4 / sqlExec 2042.5 ms）；`deliveryState` 返回 **`200` + `status:"unavailable"` + `reason:"timeout"` + `values:null`**（2031.6 ms）符合有界降级。30d Turns 7 原生 facets 全部 `200` + `ready`（69.6–1140.1 ms）；单值维度 `accessClass`/`questionState` 和 = `33773`（多值维度按调用级计数，天然不等于问询总数） |
| `ASPG-06` | **NOT RUN（阻塞）** | 第二梯队仅在 Day-0 100% PASS 后执行；本轮 Day-0 在 `ASPG-07` 失败，未执行 5 分钟并发稳态压测 |
| `ASPG-07` | **FAIL** | 真实前台 Chrome（`channel:"chrome"`, `headless:false`, `1920×1080`, `dpr=1`, `Asia/Shanghai`，实测 `innerWidth=1920/innerHeight=1080/dpr=1/Asia/Shanghai`）`E1` PASS；点击问询页签「近 30 天」后正确 30d 请求 `503 AUDIT_QUERY_BUSY`（3,257.7 ms）或挂起超 10 s（`正在加载问询记录…`），`E3`/`E6`/`E8`/`E9` FAIL；按纪律停止 `E2`/`E4`/`E5`/`E7` |
| `ASPG-08`–`ASPG-12` | 范围外 | 属 PR2/PR3 |

### 4.1 R1 vs R2 延迟对比

| 场景 | R1（`9a1a3efa`） | R2（`7eb2d0b1`） | 备注 |
| --- | --- | --- | --- |
| ASPG-01 Calls 30d 首页 | 6608.1 ms（200） | 7758.5 ms（200） | 冷 Worker；仍临近 8 s 超时 |
| ASPG-01 Calls page 2/5/10 | 2000.7 / 6077.9 / 4253.1 ms | **178.4 / 151.3 / 170.0 ms** | 120 s 快照聚合缓存生效 |
| ASPG-02 Turns 冷 Worker 首页（任务书 URL） | **503** @8036.68 ms | **200 @7171.0 ms** | 无显式 `since` 时 R1 缺陷场景已修复 |
| ASPG-02 Turns page 2/5/10 | 未跑（诊断 1102/1119/1157 ms） | **616.6 / 305.9 / 166.0 ms** | `p95Ms` 恒为 1351 |
| 真实 UI 形状 Turns 30d（显式 `since`） | 未执行 | **冷态 503 @8016.7 ms；暖态 200 @1766.6 ms** | 缺陷根因见 §5 |
| 后台新索引创建 | — | **13,244 ms**（不阻塞启动） | `ANALYZE` 97.4 s（未能修正回退查询计划） |

## 5. 缺陷详情（阻塞 `ASPG-07` — 新发现，R1 缺陷未对真实 UI 闭环）

**缺陷 ID**：`REQ0314-PR1-UAT-ASPG07-EXPLICIT-SINCE-SLOW-FALLBACK`

### 5.1 现象

真实前台 Chrome 打开 `/admin/audit`（默认 24 h 问询）后，点击时间范围「近 30 天」：

1. 首次复现（`19:39:56.165Z`）：一次点击同时发出**两条** `/api/admin/audit/turns` 请求：
   - 旧 `since`（`2026-12-23T19:00:00.000Z`，沿用 24 h 值）+ `hours=720`：`200`，耗时 **4,708.9 ms**；
   - 新 `since`（`2026-11-25T16:00:00.000Z`，正确的 30 天窗口）+ `hours=720`：**`503`**，耗时 **3,257.7 ms**（`AUDIT_QUERY_BUSY`）。
   - 页面最终状态：`audit-query-error-notice` =「统计任务并发许可已用满，请 3 秒后重试。」；列表区 `async-region-error` =「问询记录加载失败：审计查询任务较多，请稍后重试。」；`rows=0`，分页 `1 / 1`。截图：`02-turns-30d-FAIL-query-busy.png`。
2. 干净复现（容器重启、等待 E1 facets 完成、空闲 35 s 后点击「近 30 天」，`19:42:38.836Z`）：
   - 旧 `since` 请求 `200` @2,310.6 ms；正确 30 天请求 `req-1x` 在 10 s 观测窗口内未完成（客户端关闭前无响应），页面停在「正在加载问询记录…」。截图：`02-turns-30d-FAIL-timeout-loading.png`。
3. 受控 API A/B（同一筛选 `accessClass=interactive&source=all&hours=720`，`19:49`）：
   - **带显式 `since`**（UI 形状）→ `503 AUDIT_TRACE_READ_TIMEOUT`，**8,016.7 ms**；
   - **不带 `since`**（对照）→ `200`，1,698.6 ms（`total=13248`, `p95=1351`）；
   - 带显式 `since` 再次暖态请求 → `200`，1,766.6 ms。

### 5.2 根因（两处叠加）

1. **回退慢计数查询走非覆盖索引（主因）**
   - `webui/server/admin/audit-inquiry-trace-query-core.ts:961` 的优化分支条件为 `p95Ms > 0 && slowSince === totalSince && !user`；真实 UI 始终发显式 `since`（`Audit.tsx:2532` `since: localDateTimeValueToIso(since)`，按本地整点/日界截断），与 `asOfMs - 720h` 计算的 `totalSince` 不相等，故落入 `:980` 回退分支：
     ```sql
     SELECT COUNT(*) AS cnt FROM access_log WHERE ts >= ? AND duration_ms > ?
     ```
   - SQLite 对该语句选择 `SEARCH access_log USING INDEX idx_al_duration (duration_ms>?)`（非覆盖索引，约 50,686 条 `duration_ms > 1351` 行逐行回表），未选择覆盖索引 `idx_al_ts_duration(ts, duration_ms)`。
   - 实测耗时：冷页缓存 **16,242.5 ms**（ANALYZE 前）/ **25,907.3 ms**（ANALYZE 后，ANALYZE 耗时 97,404.9 ms 且计划未变）；暖缓存 **301.6–1,944.5 ms**；而覆盖索引单次扫描仅 **56.3 ms**。
   - 该耗时直接超过「trace 读 Worker」默认 **8,000 ms** 超时（`audit-trace-read-worker-client.ts:88`），导致 `503 AUDIT_TRACE_READ_TIMEOUT`。同一回退查询也作用于 UI 默认 24 h 问询请求：干净复现时初始 `/admin/audit` 的 24 h 请求 `req-r` 服务端耗时 **6,700.0 ms**（已接近超时）。
2. **切换时间预设触发双并发请求 + 单许可排队超时（放大器）**
   - `Audit.tsx:2373` `applyTimePreset("30d")` 只更新 `range` 而未同步 `since`；`Audit.tsx:2294` 的 `useEffect` 在渲染后才 `setSince(sinceForRange(range))`，导致旧 `since` 与新 `since` 两个查询键几乎同时发起（服务端日志两请求时间戳相差 <1 ms：`req-52`/`req-53`、`req-9k`/`req-9l`、`req-1w`/`req-1x`）。
   - `audit_trace_read` 重任务同类并发上限为 1（`heavy-work-capacity.ts:14` `HEAVY_MAX_RUNNING_PER_CLASS = 1`），等待期限 3,000 ms（`audit-inquiry-trace-read.ts:1107` `deadlineMs: 3_000`）。旧 `since` 请求因回退查询耗用许可 >3 s，后到的正确 30 天请求排队超时 → `503 AUDIT_QUERY_BUSY`。

### 5.3 结论与修复方向

- R1 报告的冷 Worker 30 天问询超时，在**任务书指定的无 `since` API 形状**下已修复（`ASPG-02` PASS）；但真实 `Audit.tsx` 始终发送显式 `since`，仍命中未优化的回退慢查询，并叠加预设切换双请求，导致真实 UI 仍出现 503/挂起。**属于 PR1 交付路径的真实 P0 缺陷**。
- 修复方向：让 `ts >= ? AND duration_ms > ?` 走覆盖索引（如使用 `INDEXED BY idx_al_ts_duration` 或改写查询/新增合适覆盖索引，避免优化器选 `idx_al_duration` 回表），并消除 `applyTimePreset` 的旧 `since` 双请求（在同一次 URL/状态更新中同步 `since` 或派生窗口，不保留陈旧查询键）。

## 6. WebUI 证据（`ASPG-07` / `E1`–`E9`）

浏览器：Playwright `chromium`，`channel: "chrome"`，`headless: false`，`viewport: 1920×1080`，`deviceScaleFactor: 1`，`timezoneId: "Asia/Shanghai"`；页面实测 `innerWidth=1920, innerHeight=1080, dpr=1, timezone=Asia/Shanghai`，UA `Chrome/159.0.0.0`。`pageerror = 0`，`console.error = 0`（失败前 E1 阶段）。

| 元素 | 覆盖场景 | 前台 | 浏览器耗时 | 独立 API 耗时 | 截图 |
| --- | --- | --- | --- | --- | --- |
| `E1` | `/admin/audit` 默认窗口首访（turns 24h，453 条，50 行，facets 全 ready） | **PASS** | **1831 ms** | **210.8 ms**（同 URL 重放；冷缓存复现实测服务端 6,700 ms） | `01-turns-default.png` |
| `E2` | 0 行空态 | NOT RUN（遇缺陷停止） | — | — | — |
| `E3` | 30 天切换/加载态 | **FAIL/PARTIAL**：loading 占位出现，但切换未完成 | —（交互卡在加载/报错） | 8,016.7 ms（503 冷） / 1,766.6 ms（暖） | `02-turns-30d-FAIL-timeout-loading.png` |
| `E4` | 双视图 400 横幅 + 65s 停轮询 | NOT RUN（遇缺陷停止） | — | 13.2 ms（32d guard API 对照） | — |
| `E5` | 0 条与分页保留 | NOT RUN（遇缺陷停止） | — | — | — |
| `E6` | 30 天 >5 万行首屏与翻页 | **FAIL**：Turns 30d 首屏未渲染（503 BUSY / 挂起），无法验证翻页 | — | 8,016.7 ms（503 冷） | `02-turns-30d-FAIL-query-busy.png` |
| `E7` | `partialScan` 弱提示 / facets 降级 | NOT RUN（API 层 ASPG-05 已验证 `deliveryState` 有界降级） | — | — | — |
| `E8` | `readToken` 翻页与冻结窗口 | **FAIL**：未能进入 Turns 30d 第 2 页；点击后出现旧/新 `since` 双请求 | — | 1,766.6 ms（暖） | — |
| `E9` | 生效窗口/总数/计数状态 | **FAIL**：总数/分页未渲染，显示错误横幅或加载占位 | — | — | `02-turns-30d-FAIL-query-busy.png` |

未产生的截图：`03-turns-30d-page2.png`、`04-calls-30d-page1-facets.png`、`05-calls-30d-partial-scan.png`、`06-turns-400-banner.png`（因 `ASPG-07` 真实缺陷阻塞而未执行）。

## 7. 收尾与脱敏

- 已执行 `docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml down`；`docker ps -a --filter name=lucy-uat-req0314` 容器数为 **0**；named volume `lucy-uat-req0314_lucy-sqlite-demo-data` **保留**（未重灌）。
- `inbox/req0314-secrets`、`inbox/docker-compose.req0314-scale.override.yml`、`inbox/req0314-r2-tmp` 与临时文件已删除。
- 本目录下 `report.md`、`evidence.json` 与截图不包含任何密码、bootstrap token、会话 Cookie、`Bearer`、JWT 或 `readToken` 原文；`readToken` 仅记录 `present/length`。已用 `scripts/gates/evidence-redaction-gate.mjs` 的 `scanBuffer` 对本目录全部文件扫描，**0 findings**。

## 8. 判定

**FAIL**。`ASPG-R0`、`ASPG-01`–`ASPG-05` 通过（其中 `ASPG-02` 仅对任务书指定无 `since` API 形状通过）；`ASPG-07` 在真实前台 Chrome 的 30 天问询切换中命中真实产品缺陷（显式 `since` 触发 `idx_al_duration` 回退慢计数查询 + 时间预设双请求 + 单许可排队超时），导致 `E3`/`E6`/`E8`/`E9` 失败，`E2`/`E4`/`E5`/`E7` 按「遇真实产品缺陷即停」纪律未执行；`ASPG-06` 因 Day-0 未全绿而未执行。修复后需重新执行 `ASPG-07` 全部 `E1`–`E9` 与 `ASPG-06`。
