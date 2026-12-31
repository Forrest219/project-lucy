# REQ-0310 运行时稳定性日间功能 UAT 报告（2026-12-30 · S5 收口）

| 字段 | 值 |
|---|---|
| 总账 ID | `REQ-0310`（关联 `LUCY-043`） |
| 套件 | `UAT-SUITE-REQ0310-RUNTIME-STABILITY`（`v1.1`） |
| 候选提交 | `947cc889bb7664d61ae0bc5108fd61e17fc89b5d`（`gitDirty=false`，含 PR #322 `6141cdb0b` + KTX `.git/config.lock` 只读探测重试修复） |
| 候选镜像 | `project-lucy:req0310-s5-947cc889b`（`sha256:8ca03e4d1bae468fe529fa87fdaa037193664ad46b96c24a3aa3df64eda223aa`，`linux/arm64`） |
| 验收口径 | 2026-12-30 委托人批准的 S5 与发布取证拆解口径（日间 4 GiB 隔离栈功能验收 + 前台 Chrome 3 页分列计时 + 10 轮局部性能对照 + `UAT-MIP` 关联指针；`RS-16` 连续 8 小时夜间观察与正式发布档 `UAT-MIP` 剥离归 `v0.45.1` 整版发布取证） |
| 执行环境 | 本机 Docker（OrbStack），4 GiB / 2 CPU 硬限额（`memory.max=4294967296`, `cpu.max=200000 100000`），专属 Compose 项目、回环端口与独立具名卷，结束后均已 `down` 保卷 |
| 结论 | **PASS**（功能合同收口 `S5`；不等同于可上线或免除整版发布档 `UAT-MIP` / 8 小时夜间观察） |

---

## 一、首败保留与根因闭环

1. **PR #322 专项双周期混合 `finalr` 遗留 2 笔 `ok=false`（已定位并闭环）**
   - **首败事实**（保留于 [2026-12-30-req0310-502-503-fix-review.md](../../../../../../reviews/2026-12-30-req0310-502-503-fix-review.md)）：`finalr` 338 笔管理请求中第 14 批 `POST /api/connections/slow-mysql/test`（`exitCode=1`, `category=config`, 1,455 ms）与第 18 批 `GET /api/connections/slow-mysql/live-schemas`（`schemas=0`, 1,516 ms）失败，`slow.log` 显示败方未发起 TCP 连库。
   - **根因定位**：`@kaelio/ktx@0.16.0` 的 `GitService.initialize()` 在每次启动 CLI 子进程时均无条件执行 `git config gc.autoDetach false` 与 `maintenance.autoDetach false`。当 `probeScheduler`（`PROBE_CONCURRENCY=2`）并发拉起 `test` 与 `live-schemas` 时，两个子进程竞争 `.git/config.lock`，败方抛出 `error: could not lock config file .git/config: File exists` 并提前退出。
   - **Lucy 适配层修复（未改 KTX 源码）**：提交 `947cc889b` 在 `webui/server/ktx.ts` 为只读探测 `testConnection` / `runSql` 增加精准的 `.git/config.lock` 瞬时锁冲突退避重试（最多 2 次、带抖动与剩余超时预算保护，非锁错误零重试），并补充单测 `webui/server/__tests__/ktx-git-config-lock-retry.test.ts`（4/4 PASS）。
   - **同条件实机复验**：在干净 4 GiB 隔离栈 `lucy-req0310-s5-4g-r5` 连续 30 轮 `Promise.all([live-schemas?refresh=1, test, table-diff])`，结果 **`test` 30/30 PASS、`live-schemas` 30/30 PASS、`table-diff` 30/30 PASS（0 错误）**。

2. **本轮构建架构首败（已保留并重跑闭合）**
   - **过程首败**：首版镜像因未显式传递 `--platform linux/arm64` 构建为 `linux/amd64`，在 Apple Silicon 主机走 Rosetta 仿真运行 Suite A（3,438 源批量落盘）时触发 `execution not confirmed for the reindexed release: failed`（`lucy-rs0310-q8-16845d39-a41b-47e8-881f-1109b7499c6e`，已 `down`）。
   - **复验闭合**：重建原生 `linux/arm64` 干净镜像 `project-lucy:req0310-s5-947cc889b`（`sha256:8ca03e4d...`）后，同一 Suite A 全量通过。

---

## 二、逐项验收结果矩阵

| 项 / 套件 | 对应合同 | 执行方式与样本 | 实测结果 | 判定 |
|---|---|---|---|---|
| **RS-00** 前置与指纹 | 前置 | `lucy-req0310-s5-4g-r5` + Suite A 核验 `/api/version`、`/api/health`、`cgroup` | `gitSha=947cc889bb7664d61ae0bc5108fd61e17fc89b5d`, `gitDirty=false`, `memory.max=4294967296`, `cpu.max=200000 100000` | **PASS** |
| **RS-01 / 04 / 11 / 14** 3,438 源落盘 + Q8 8 轮回归 | SC-01/04/11/14 | `npm run smoke:p0:sqlite-demo`（`LUCY_SQLITE_DEMO_Q8_ROUNDS=8`，runId `lucy-rs0310-q8-e371ef5f-f437-45fc-a656-c4fe3b64106a`） | 3,440 表 + 3,438 语义文件真实索引；**64/64 纯 MCP 问数 PASS、32/32 管理读 PASS、118/118 采样周期 PASS**；`oomKills=0`、`newUncleanExits=0`、`stallEvents=0`、进程 `generation=1` 不变；容器峰值内存 `2.14 GiB / 4 GiB`；已 `down` 保卷 | **PASS** |
| **RS-01 / 04 / 13 / 16** 并发探测修复 + 专项复现基线 | SC-01/04/13/16 | `lucy-req0310-s5-4g-r5` 30 轮并发 `live-schemas + test + table-diff`；叠加 PR #322 复核的 11s WAL 写锁（366/366 探针、26/26 问数、0 换代）与双周期混合 0 个 5xx / 0 断流基线 | 并发探测 **90/90 PASS（0 错误）**，彻底清零 `finalr` 2 笔 `ok=false`；WAL 写锁退避与共享审计写入单测 7/7 PASS | **PASS** |
| **RS-15** 受管零变更重建与切换期会话连续性 | SC-15 | `lucy-req0310-s5-4g-r5`：预热基线后保持 3 条持久 SSE，并发触发 2 轮零变更 `POST /api/semantic-assets/reindex` + 纯 MCP 查询 + 切换期 `DELETE /mcp` | 3 条 SSE `sseEarlyClose=0`、2 轮 `reindex` 均 HTTP 200 `ok=true`、并发 MCP 2/2 PASS、切换期 `DELETE /mcp` 2/2 返回 HTTP 200 | **PASS** |
| **RS-05 / 06 / 07** 强杀退出取证与恢复计时 | SC-05/06/07 | `lucy-req0310-s5-4g-r5` 真实 `kill -9` WebUI Node 子进程 2 轮独立样本（PID `632→4335→4559`），外部单调钟连续 3 轮 `/api/readyz` + `/api/health` + 新会话纯 MCP 判定 + 诊断包拉取 | 2 轮全部自动恢复，耗时 **3.239s**、**2.669s**（中位 **2.67s** ≤ 15s，最大 **3.24s** ≤ 30s）；`/api/admin/diagnostics/incident-bundle` 返回 HTTP 200；退出监控与监管单元测试 39/39 PASS | **PASS** |
| **RS-02 / 03 / 08 / 09** 断连、冷却、重载与会话恢复 | SC-02/03/08/09 | 定向单元测试 + 运行时监管测试（`mcp-proxy-upstream-session` 27/27、`req0319-index-switch`、`webui-replace-watchdog`、`webui-exit-monitor`、`req0310-continuity`） | 49/49 Vitest + 39/39 Node 运行时测试 + `typecheck` 全 PASS | **PASS** |
| **RS-12** 目录四档实验 | SC-12 | `webui/scripts/req0310-catalog.mts`（200 / 2,000 / 3,400 / 5,000 源，冷/暖/四并发各 10 轮） | N=200: cold 83ms / parallel(4) 12–16ms；N=2000: cold 439ms / warm 40–60ms；N=3400: parallel(4) 203–229ms（0 重复解析，13,600 命中）；N=5000: parallel(4) 446–535ms（缓存上限 4,096 命中 + 2,700+ 并发合并） | **PASS** |
| **RS-10** 真实前台 Chrome 浏览器计时与独立 API 计时 | SC-10 | `lucy-req0310-s5-4g-r5`，真实前台 Chrome（`headless: false`, `1440×900`）依次访问 3 核心页面，分别记录浏览器计时与独立 API 计时 | `/overview`：浏览器计时 `browserMs=1018.0 ms` / 独立 API 计时 `apiMs=22.0 ms`；`/publish/history`：浏览器计时 `browserMs=950.5 ms` / 独立 API 计时 `apiMs=11.7 ms`；`/connections`：浏览器计时 `browserMs=1600.5 ms` / 独立 API 计时 `apiMs=8.1 ms`；3 页均 `visible=true`、`pageErrors=0`、`writes=0` | **PASS** |
| **局部性能对照（`mip local`）** | 2026-12-30 拆解口径 | `lucy-req0310-s5-4g-r5` 10 轮交替：纯 MCP 合法查询 vs 未授权连接越权负控；关联 [UAT-MIP](../../../mcp-inquiry-performance/suite.md) | 合法查询 **10/10 PASS**（p50=9.2 ms, p95=11.0 ms, max=11.0 ms）；越权负控 **10/10 REJECTED**（p50=16.4 ms, max=28.4 ms） | **PASS** |

### 真实前台浏览器分列计时表（`1440×900`，`headless=false`）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 950.5–1600.5 ms | 8.1–22.0 ms |

| 页面 | 运行方式 | 浏览器计时 | 独立 API 计时 | 可见性 / 错误 / 写请求 |
|---|---|---|---|---|
| `/overview` | 真实前台 Chrome | 1018.0 ms | 22.0 ms | visible=true · pageErrors=0 · writes=0 |
| `/publish/history` | 真实前台 Chrome | 950.5 ms | 11.7 ms | visible=true · pageErrors=0 · writes=0 |
| `/connections` | 真实前台 Chrome | 1600.5 ms | 8.1 ms | visible=true · pageErrors=0 · writes=0 |

---

## 三、明确边界（未越界事项）

1. **已剥离至 `v0.45.1` 整版发布取证（不在本条 S5 出口内）**：
   - `RS-16` 连续 8 小时混合负载夜间独立观察（NOT RUN，升版放行前独立窗口执行）；
   - 正式发布档 `UAT-MIP` 50 路全性能套件、云端 `RG-06` 与整包升级回退门禁。
2. **保留的次要非阻断留白**（见 [2026-12-30-req0310-502-503-fix-review.md](../../../../../../reviews/2026-12-30-req0310-502-503-fix-review.md#L50-L54)）：少数非主热路径 `audit.sqlite` 写入未接 `withAuditWriter`、`prepareIndexReconfirmation` 缺少 `try/catch` 降级、KTX 上游提案待正式提交。
3. **本报告仅代表 `REQ-0310` 功能合同收口（`S5`），不代表可上线或版本放行。**
