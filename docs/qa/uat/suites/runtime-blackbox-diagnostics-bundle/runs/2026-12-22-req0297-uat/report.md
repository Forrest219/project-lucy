# REQ-0297 进程生命周期黑匣子与一键诊断包 — UAT 跑次（2026-12-22）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0297 UAT 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-22 |
| 撰写人 | Claude（Cursor Agent 主会话） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.2](../../../../../specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md) · [用例](../../cases.md) · [夹具](../../fixtures.md) · 开发分支 `feat/req-0296-0297-audit-guardrails-blackbox` |
| 适用范围 | REQ-0297 S4→S5 测试台判定 |
| 输出位置 | `docs/qa/uat/suites/runtime-blackbox-diagnostics-bundle/runs/2026-12-22-req0297-uat/report.md` |

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE` |
| 栈 | 独立 Compose 项目 `lucy-req0296-0297`，cgroup 内存上限 2 GiB；WebUI `http://127.0.0.1:55296`，MCP `http://127.0.0.1:57896/mcp` |
| 终版镜像 | `project-lucy:req0296-0297`，image id `sha256:8587c53ba336…` |
| gitSha / dirty | `dfc0c8c4…`，`gitDirty=true` |
| 判定 | **PASS WITH FINDINGS** |

## 结论

lean 臂 RBDB-01–07 全部通过；真实浏览器复核诊断面板与诊断包导出通过。另有一处汇总口径观察项（宿主挂起被记为卡顿）转 [REQ-0303](../../../../../backlog/entries/REQ-0303-event-loop-stall-host-suspend-disambiguation.md)，不影响 SC 判定。

本轮 UAT 中发现并修复的缺陷（Spec v1.2）：

- RBDB-01：`SIGTERM` 排空期间周期心跳把 `cleanExit:true` 覆盖回 `false`，下次启动误报尸检。写入退出遗言时停止心跳定时器。
- RBDB-04：访问日志路径被占为目录（写入故障演练）时，`runtime-summary` 与诊断包读取抛 `EISDIR` 返回 500。读取前跳过非常规文件。
- 浏览器复核：窗口内有卡顿记录但无异常退出时，折叠徽标仍显示「无异常记录」，展开后空态文案与卡顿行并存，违反 E2。徽标改为「有卡顿记录」，空态仅在无异常退出且无卡顿时显示。

## 用例

| 用例 | Spec | 判定 | 证据要点 |
|---|---|---|---|
| R0 | 前置 | PASS | 心跳存在且新鲜（≤10s），`cgroupMemoryLimitMb=2048` |
| RBDB-01 | SC-01 | PASS | `docker kill -s TERM` 后 `process_exit`（`signal=SIGTERM`、`uptimeS`、`rssMb`、`cgroupMemoryLimitMb`、`inFlightCount`）；旧心跳 `cleanExit:true`，无对应尸检 |
| RBDB-02 | SC-02 | PASS | `SIGKILL` 后重启写 `unclean_exit_detected`（`prevRunId`＝被杀进程、`lastHeartbeatAt`、`lastRssMb`、`memoryUtilizationRatio`、在途摘要）；`runtime-heartbeat.prev.json` 保留 `cleanExit:false`；`runtime-summary` 暴露 `lastUncleanExit` |
| RBDB-03 | SC-03 | PASS | 磁盘无 Authorization／Cookie／秘密查询值；字段白名单（无 url／headers／query）；客户端中断记 `clientAborted=true` 且在途表清理；快速 `/api/livez` 不记 |
| RBDB-04 | SC-03 | PASS | 超 20 MiB 轮转到 `.1`，总量 ≤40 MiB；写入故障时业务请求 100% 200，`writeErrors` 递增，进程存活 |
| RBDB-05 | SC-04 | PASS | `kill -STOP` 注入 >1,000ms 冻结，`event_loop_stall` 带扁平证据；10s 内二次冻结被冷却；进程存活 |
| RBDB-06 | SC-05 | PASS | 未登录 401；管理员 200 gzip，`Content-Disposition` 文件名合规；包含 6 个约定文件；零明文秘密、无 `.env`／sqlite；`manifest.json` 逐文件计数与窗口；配置审计摘要含非提交行且脱敏 |
| RBDB-07 | SC-06／SC-07 | PASS | `hours=48` → 400 `DIAGNOSTIC_RANGE_EXCEEDED`；超许可并发 503 `DIAGNOSTIC_EXPORT_BUSY` + `Retry-After`；大访问日志 200 且 `truncated:true` + `retainedRange` |

## 真实浏览器（Chrome，1920×1080，dpr=1）

页面耗时自触发动作起轮询 DOM；API 耗时取 Resource Timing；每步之后 `/api/livez` 均为 200。

| 页面 | 元素 | 动作 | 页面 ms | API ms | 结果 |
|---|---|---|---|---|---|
| `/admin/audit` 运行时诊断 | E1 | 展开面板（2h） | 即时 | 2,402（`runtime-summary?hours=2`，与 24h 增强读并发） | PASS：进程 ID、启动时间、已运行时长 |
| 同上 | E9 | 同上 | — | — | PASS：卡顿次数与最长时长、5xx 与中断计数、上次正常退出（`SIGTERM`、运行时长、RSS） |
| 同上 | E2 | 切到近 1 小时 | <20 | — | 首轮 **FAIL**：卡顿 4 次时仍显示「当前窗口无异常记录」。修复后单测覆盖，终版镜像复核见下 |
| 同上 | E8／E6 | 导出诊断包 | 打包态快于工具往返未捕获 | 332 | PASS：`lucy-incident-bundle-20261222T025721Z.tar.gz`，`application/gzip`，41,764 字节 |
| 同上（终版镜像） | E1／E9 | RBDB-02 后展开（2h） | 5 | 198 | PASS：徽标「检测到异常退出」；RSS／cgroup「340.3 / 2048 MiB（17%）」、最后心跳时间、最长卡顿 75.76ms；截图 `browser/diag-panel-unclean.png` |

### 分列计时（浏览器耗时 vs API 耗时）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 5 ms | 198 ms |

> 代表值取上方明细表「终版镜像 E1／E9 展开面板」行（页面 5 ms，API 198 ms）；全量分步计时见明细表。

E3 打包中状态：按钮在请求期间 `disabled` 且文案为「打包中…」（代码与单测），导出 332ms 内完成，浏览器工具未能捕获中间态。E4 的 400／503 由 RBDB-07 接口判定，前端提示文案由单测覆盖。

## 发现与转出

| 编号 | 内容 | 处置 |
|---|---|---|
| F-1 | 开发机休眠后 Docker 虚拟机恢复，单调时钟随之前跳，探针把约 61 分钟挂起记为一次 `event_loop_stall`（`stallMs=3682018`，`inFlightCount=0`），`runtime-summary` 的 `maxStallMs` 被放大 | 观察项，[REQ-0303](../../../../../backlog/entries/REQ-0303-event-loop-stall-host-suspend-disambiguation.md)（P3，S0）；进程内无法与真实冻结区分，原始记录如实保留 |
| F-2 | 本次运行中黑匣子实测抓到真实卡顿：24h 增强读页面加载时 2,043ms，在途路由 `/api/admin/audit/turns` 等 | 正向证据；根因归 REQ-0296 缺口 [REQ-0301](../../../../../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md) |
| F-3 | REQ-0296 首轮浏览器触发的两次 OOM 崩溃均被记录为 `unclean_exit_detected`（18:39Z、18:56Z），24h 窗口 `runtime-summary` 可读 | 正向证据 |

## 证据

- `lean/`：终版镜像 RBDB 全部 JSON、诊断包样本 `RBDB-06-bundle.tar.gz`（已核无秘密）、`run.log`、`summary.json`
- `browser/diag-panel-unclean.png`
- 压测脚本：`scripts/uat/req0296-0297-lean-uat.mjs`
