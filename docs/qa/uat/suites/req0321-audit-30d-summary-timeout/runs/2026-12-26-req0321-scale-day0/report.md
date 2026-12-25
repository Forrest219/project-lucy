# REQ-0321 隔离 Docker `scale` 规模 UAT 与真实前台浏览器验收报告（2026-12-26）

| 项目 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-REQ0321-AUDIT-30D-SUMMARY-TIMEOUT`（[suite.md](../../suite.md) · [cases.md](../../cases.md) · [fixtures.md](../../fixtures.md)） |
| 关联需求 | `REQ-0321`（管理端审计 30d 汇总超时降级、主线程回退与缓存穿透治理） |
| 候选提交 | `6534318ef4b352565910aa60b383334982b043e1`（基准提交，工作区含 S3 未提交实现，`gitDirty=true`） |
| 候选镜像 | `project-lucy:req0321-uat` = `sha256:63e914d326ea46fd971c99293a4500ed9446bace89535fbb00d04432fa4aabc6`（`linux/arm64`，`v0.44.2`，KTX `0.16.0`，`BUILD_REVISION=6534318e...-dirty`） |
| 环境档位与卷 | 隔离 Docker `scale`（`lucy-req0321-scale`，全新隔离 named volume `lucy-req0321-scale_lucy-demo-data`，由仓库 `scripts/uat` 脚本初始化；未复用/触碰其他栈卷），`2C / 2Gi`，WebUI `55321`、MCP `57921` |
| 总判定 | **FAIL（条件性验证）**：`AST-R0`、`AST-01`、`AST-05`、`AST-06` 正常态通过；`AST-02`、`AST-03`、`AST-04` 与 `AST-06` 降级态受本机 OrbStack 容器 CPU 降速（实测 ~10–30×）及两处既有 UI/契约缺口阻塞，未达绝对时延/可用性门禁；详见第 4、5 节 |

> **重要环境事件（须由编排方知悉）**：本跑次进行中，worktree 目录 `/Users/forrest/GitHub/project-lucy/inbox/wt-req0321-audit-30d-summary-timeout` 被外部删除（git worktree 元数据与分支引用一并移除）。候选镜像是删除前基于完整工作区构建的，包含 S3 全部未提交实现；目录删除后本会话从 `6534318e` 重建了同名 worktree 以继续操作 seeds 与落盘本跑次证据，原 S3 未提交源文件与 Spec/Plan 未在重建 worktree 中恢复（仅恢复了三份套件定义文档）。本报告数值均来自删除前构建的候选镜像与同一隔离卷，代码侧以镜像内 `BUILD_REVISION` 与 `/api/version` 为证。

## 1. 环境指纹与运行条件

| 项 | 值 |
|---|---|
| 宿主 | Apple M4（4P+6E / 10 核），macOS Darwin 27.0.0，16 GiB RAM，OrbStack 29.8.2 |
| 容器 | `lucy-req0321-scale-lucy-1`（`HostConfig.NanoCpus=2000000000`、`Memory=2147483648`），`lucy-req0321-scale-demo-db-1`（MySQL 8.4） |
| 卷 | `lucy-req0321-scale_lucy-demo-data`（全新隔离卷；未复用 `lucy-uat-*` 卷；未操作任何其他运行中容器） |
| 镜像构建 | `docker compose -p lucy-req0321-scale -f deploy/compose/docker-compose.demo.yml -f /private/tmp/lucy-req0321-scale-override.yml build lucy`，`LUCY_GIT_SHA=6534318e…`、`LUCY_GIT_DIRTY=1`、`TARGETPLATFORM=linux/arm64` |
| 数据初始化 | `scripts/uat/ensure-scale-baseline.mjs`（MySQL 1201 表 + `w=1000` 宽表、200 角色 / 503 Agent / 1509 凭据、301 Wiki / 101 Skill）；audit 1,001,238 行由 `scripts/uat/seed-scale-audit-rows.mjs` 灌入（因宿主包装进程超时，容器内 inserter 以相同确定性生成序列续跑完成，最终分布与 `scale-baseline` 校准值一致；最终 `audit.sqlite` 820,748,288 B，WAL checkpoint 截断） |
| **本机容器 CPU 降速（关键）** | 容器内 `node` 基准较宿主慢约 10–30×：纯 JS 浮点循环容器 ≈2.9–3.5 s vs 宿主 ≈0.21–0.23 s；SHA-256 1M 容器 ≈9.1 s vs 宿主 ≈0.36 s；容器内导入 `webui/server/index.ts` CPU ≈32 s（无缓存）→ 单进程冷启动即超过默认 55 s `startup_deadline`。宿主 `uptime` 负载 11–14（另有 UAT 容器并行占用，按红线未触碰）。 |
| 环境适配（仅隔离 override/只读挂载，不改候选镜像） | 1) 以只读 bind 将 `/app/scripts/runtime/docker-entrypoint.sh` 的 `startup_deadline` 由 **55,000 ms 放宽到 240,000 ms**；2) `healthcheck.disable: true`（原 30 s 健康检查会在降速容器上与启动争抢 CPU）；3) `LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS=60000`（供 `/admin/audit` 列表 `traceSchema=1` 路径在降速容器上完成）；4) 浏览器实测使用 `user=uat_agent_001` 过滤（见 §4 AST-06 说明）。以上均记入本节，不改变候选镜像/应用端点代码。 |
| 端口 | WebUI `127.0.0.1:55321`；MCP `127.0.0.1:57921`；MySQL `127.0.0.1:53321` |

## 2. 用例执行结果总览

| 用例 ID | 关键实测 | 判定 |
|---|---|---|
| `AST-R0` | `/api/version` = `0.44.2 / 6534318e… / gitDirty=true`；`/api/health` 200 `ok=true`；`/api/livez` 200；容器限额 `NanoCpus=2e9`、`Memory=2GiB`；`check-uat-scale-baseline.mjs` **退出码 0**（MySQL 1201 表、`w_1000=1000`、角色 200、Agent 503、凭据 1509、Wiki 301、Skill 101、`access_log` 全量 **1,001,238**、30d 窗 **200,211**、30d 活跃 Agent 499）；`idx_al_ts_summary_cover` 在删索引后由启动预热自动重建；稳态冷启动（2C/2Gi，设备降速下）`/api/health` 200 @159.0 s、`/api/readyz` 200 @183.1 s，`[lucy-audit] schema ready in 111ms (foreign_key_check 3454ms)`，0 次 `webui-replace`。 | **PASS** |
| `AST-01` | 目标单测 4 文件 **23/23 PASS**（`req0321-audit-30d-summary.test.ts` 覆盖 SC-01/02/04/05/06/08/09 的 EXPLAIN 覆盖索引、单趟/三查询等价、ceil 写后即读、单飞与断连隔离、503 负控、`closeAuditSummaryWorker()`；另含 `admin-audit-worker-permit.test.ts`、`admin-audit-worker-real.test.ts`、`req0296-audit-guardrails.test.tsx`）；`tsc --noEmit --incremental false -p tsconfig.json` **退出码 0**。 | **PASS** |
| `AST-02` | 24h/7d/30d `includeSummary=1` 冷/热读全部 HTTP 200、`summaryDegraded=false`、`totalDegraded=false`、`summary!==null`、`total` 精确（`30d total=200,165`）；但 30d 冷读 **4,926 ms**（硬门禁 ≤1,500 ms，目标 ≤800 ms），24h/7d 紧邻热读 **358 / 243 ms**（门禁 ≤150 ms）；30d 同桶热读 **127 ms** 命中缓存。原始 SQL 直测 `EXPLAIN QUERY PLAN` 命中 `SEARCH access_log USING COVERING INDEX idx_al_ts_summary_cover (ts>? AND ts<?)`，在降速容器上单趟 SQL 本身即 ~1.4–3.2 s。 | **FAIL**（绝对时延门禁受容器降速阻断；功能字段与 30d 热读缓存命中通过） |
| `AST-03` | `24h,7d,30d`、4 并发、60 s，共 **44** 次 audit 调用（显式毫秒滚动 + 开放右边界双形态）：`200×35`、`503×9`（均为 `AUDIT_QUERY_BUSY`）、`502×0`；24h/7d/30d p50=`3,734 / 6,232 / 7,796 ms`；`/api/livez` 171/171 全部 200，P50=`110 ms`、P95=`621 ms`、**P99=`946 ms`**、max=`1,415 ms`；`processRunId` 恒定（`12038d6b-…`）、容器 `RestartCount=0`、`uncleanExitCount=0`。 | **FAIL**（9×503 与 livez P99 >200 ms；单次 30d 查询在降速容器 >5 s 等待预算，见 §5） |
| `AST-04` | `LUCY_AUDIT_SUMMARY_TIMEOUT_MS=1`：首次 30d 请求 HTTP **200**、`summaryDegraded=true`、`summary=null`、`total=null`、`totalDegraded=true`、`entries=50`，耗时 **840 ms**（未执行主线程 `countSql` 回退——30d `SELECT COUNT(*)` 直测 ~3.3 s 且 `total=null`）；紧邻冷却窗二次请求同字段降级，耗时 **634 ms**；期间 `/api/livez` 13/13 200，P50=`47 ms`、P99=`676 ms`。结构/诚实降级通过；`<50 ms` 冷却时延与 livez P99 未过门禁（主线程列表查询在降速容器即 ~0.6–0.8 s）。 | **FAIL**（仅时延门禁） |
| `AST-05` | 恢复 `LUCY_AUDIT_SUMMARY_TIMEOUT_MS=5000` 重启（同项目同卷）后，30d `includeSummary=1` 首次 **2,491 ms**、HTTP 200、`summaryDegraded=false`、`totalDegraded=false`、`summary!==null`、`total=200,167`（精确）；说明常驻 Worker 可重建并恢复完整汇总。 | **PASS**（注：重启后首个未预热请求曾 5.62 s 触发超时降级，OS/DB 页缓存预热后备注见 §4） |
| `AST-06` | 真实前台 Chrome（`headless:false`、`channel=chrome` v159.0.8154.113、view 1440×900、`document.hasFocus=true`、前台可见）访问 `/admin/audit?view=calls`：正常态 24h/7d/30d 汇总卡片完整渲染、无 `audit-summary-degraded-notice`（分列浏览器渲染/API 耗时见 §4）；降级负控态（`LUCY_AUDIT_SUMMARY_TIMEOUT_MS=1`）展示 `audit-summary-degraded-notice`（“汇总统计暂缓，已先展示明细列表”）、明细列表 50 行可用；**分页不可用**：点击“下一页”后 trace 列表页 2 返回 `400 AUDIT_TRACE_QUERY_INVALID`，分页显示 `1 / 804 → 2 / 1`、行数 0。 | **正常态 PASS / 降级态 FAIL**（整体 FAIL） |

## 3. 数据水位与镜像/启动证据（AST-R0）

- `ast-r0-baseline-check.log`：`check-uat-scale-baseline.mjs` 退出码 `0`，2 项 Hive 维度 `SKIPPED`（未起 Hive 栈，global profile 允许）。
- `ast-r0.json`：镜像 ID、`/api/version`、`/api/health`、容器限额、`access_log` 计数、`idx_al_ts_summary_cover` 索引与 `index_xinfo`、30d 窗口计数、启动测量对象。
- 覆盖索引首次构建/启动耗时：在稳态重建前显式删除 `idx_al_ts_summary_cover`，启动预热自动重建；启动 `/api/health` 首次 200 ≈ 159.0 s、`/api/readyz` 首次 200 ≈ 183.1 s（降速容器），`schema ready in 111 ms (foreign_key_check 3454 ms)`；删除索引后的首次冷启动测量另存于 `r0-startup-cold-index.json`（`health 200 @246.9 s`，`schema ready 126 ms / fk 3426 ms`，因降速容器上未改 entrypoint 时触发 55 s 启动替换）。
- WAL：初始化后 `PRAGMA wal_checkpoint(TRUNCATE)` 截断（`walSize` 仅 ~74 KiB，无残留大 WAL）。

## 4. 浏览器臂（AST-06）分列计时与截图

浏览器：真实桌面 Chrome，`headless=false`（headed）、窗口/视口 `1440×900`、`devicePixelRatio=1`、`document.hasFocus()=true`、`visibilityState=visible`（非 headless 冒充）。因 REQ-0301 增强读 `traceSchema=1` 默认 `LUCY_AUDIT_TRACE_MAX_ROWS=50000`，在 `scale` 数据上无筛选 7d≈98k、30d≈200k 行会返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE` 且汇总查询不启用；故按 UI 支持的 Agent 过滤 `user=uat_agent_001`（30d 40,161 行 / 7d 39,557 / 24h 5,310，均 ≤50k）实测 30d 窗汇总卡片与降级横幅；该过滤行为与 50k 上限为既有产品边界，记入 §5。

### 正常态（`ast-06-browser.json` → `normal`，verdict PASS；截图 `audit-30d-normal.png`）

| 窗口 | 过滤 | 前台渲染 browserMs（导航/切换→汇总卡片+总数就绪） | API 耗时 apiMs（`includeSummary=1` 响应） | API status | summaryDegraded / totalDegraded | total | 汇总卡片 | 降级横幅 |
|---|---:|---:|---:|---:|---|---:|---|---|
| 24h | `user=uat_agent_001` | 11,309 ms | 242 ms | 200 | false / false | 5,310 | 完整渲染（含八桶主状态） | 无 |
| 7d | `user=uat_agent_001` | 23,346 ms | 4,452 ms | 200 | false / false | 39,557 | 完整渲染 | 无 |
| 30d | `user=uat_agent_001` | 23,736 ms | 1,142 ms | 200 | false / false | 40,161 | 完整渲染（`audit-primary-status-summary`） | 无（`audit-summary-degraded-notice` 计数 0） |

> 说明：API 耗时与前台渲染耗时已分列记录；`browserMs` 含真实 Chrome 首屏资源、列表 trace 查询（受 `LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS=60000` 约束）与 React 渲染，在降速容器上显著拉长，不作为绝对性能门禁，仅按合同分列取证。

### 降级负控态（`ast-06-browser.json` → `degraded`，verdict FAIL；截图 `audit-30d-degraded.png`）

| 项 | 实测 |
|---|---|
| 窗口 / 过滤 | 30d / `user=uat_agent_001`，`LUCY_AUDIT_SUMMARY_TIMEOUT_MS=1` 实例 |
| API 响应 | HTTP 200，`summaryDegraded=true`、`summary=null`、`total=null`、`totalDegraded=true`、`entries=50` |
| 降级提示 | `audit-summary-degraded-notice` 可见，文案 `汇总统计暂缓，已先展示明细列表` |
| 前台渲染 browserMs | 41,188 ms（导航→降级横幅可见） |
| API 耗时 apiMs | 1,291 ms（`includeSummary=1` 响应） |
| 明细列表 | 首页 50 行正常渲染（`rowsBefore=50`） |
| 分页 | 首页显示 `1 / 804`、“下一页 ›” 可点击；点击后页 2 请求 `offset=50&traceSchema=1` 返回 **400 `AUDIT_TRACE_QUERY_INVALID`**，UI 显示 `2 / 1` 且表格 0 行（`rowsAfter=0`）→ 分页不可用，判定 FAIL |

## 5. 失败项根因与阻断说明

1. **容器 CPU 降速（环境级阻断，影响 AST-02/03/04 及浏览器耗时）**：本机 OrbStack 内 `linux/arm64` 容器实测较宿主原生 Node 慢约 10–30×（见 §1 基准），导致：30d 单趟覆盖索引 SQL 直测即 1.4–3.2 s（宿主同 SQL 远低于此）；`HEAVY_WAIT_DEADLINE_MS=5000` 等待预算与 `HEAVY_MAX_WAITING_PER_IDENTITY_CLASS=4` 在 4 并发混合压力下更易触发 503（AST-03 9×503）；主线程列表查询本身在降速下耗时数百毫秒，直接击穿 AST-02 热读 ≤150 ms、AST-04 冷却 <50 ms 与 `/api/livez` P99 <200 ms（AST-03 期间 P99 946 ms、max 1,415 ms）。**结论：绝对性能门槛需在原生（非降速）2C/2Gi 环境复跑确认；功能/合同字段、索引计划、诚实降级、Worker 恢复与 `processRunId` 恒定/unclean=0 均已实测成立。**
2. **REQ-0301 行数上限与 AST-06 30d 的交互（既有契约）**：`traceSchema=1` 默认 `LUCY_AUDIT_TRACE_MAX_ROWS=50,000`，在 `scale` 基线（30d≈20 万调用、7d≈9.8 万）下无筛选列表返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`，且 `callsSummaryQuery` 仅在 `callsQuery.isSuccess` 后触发，故无筛选时 UI 无法进入 30d 汇总卡片。本跑次以 `user=uat_agent_001` 过滤（30d 40,161 行）完成正常态与降级态正/负控验证；建议套件或产品侧明确：浏览器臂要么在夹具说明中写明使用收窄筛选，要么为 30d 汇总提供独立于列表的启用路径，或明确调整上限/分页策略。
3. **Trace 分页缺少 `readToken`（既有契约缺口，AST-06 降级分页 FAIL 直接原因）**：`Audit.tsx` 的 `callsQuery` 分页沿用 `offset=50` 直连 `traceSchema=1`，未携带首屏响应 `traceRead.readToken`；服务端契约要求 `offset>0` 必须带 token（`AUDIT_TRACE_QUERY_INVALID`）。故任何窗口第 2 页都会 400；此问题与 REQ-0321 服务端汇总改动无关，但阻断 AST-06“分页可用”验收项，需另单修复或调整套件口径。
4. **启动/后台维护在降速容器上的开销（观察项）**：默认 55 s `startup_deadline` 与 5 s `diagnostic_collect` 子进程期限在降速容器上无法满足 `webui/server/index.ts` 冷导入（~32 s CPU）与 10s 周期诊断子进程；本跑次以只读挂载放宽 deadline 完成启动，并在 `r0-startup-*.json` 留存时间。此非 REQ-0321 功能缺陷，但说明本机降速环境不宜直接作为启动时限类门禁的取证机。

## 6. 原始证据文件清单（本目录）

- `report.md`（本文件）
- `ast-r0.json`、`ast-r0-baseline-check.log`
- `ast-01.json`、`ast-01-vitest.log`、`ast-01-tsc.log`
- `ast-02.json`（最终同桶对齐测次）、`ast-02-cold-start.json`（启动后首次冷测，含跨桶导致 30d 热读误判为 miss 的记录）
- `ast-03.json`
- `ast-04-05.json`
- `ast-06-browser.json`、`audit-30d-normal.png`、`audit-30d-degraded.png`
- 辅助启动测量：`/private/tmp/lucy-req0321-logs/r0-startup-steady.json`、`r0-startup-cold-index.json`、`r0-startup-timeout1.json`、`r0-startup-5000.json`（宿主临时日志，未入仓；关键值已摘录于 `ast-r0.json`）
