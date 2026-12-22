# REQ-0296 管理端审计查询护栏与配置编译防阻塞 — UAT 跑次（2026-12-22）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0296 UAT 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-22 |
| 撰写人 | Claude（Cursor Agent 主会话） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.2](../../../../../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md) · [用例](../../cases.md) · [夹具](../../fixtures.md) · 开发分支 `feat/req-0296-0297-audit-guardrails-blackbox` |
| 适用范围 | REQ-0296 S4→S5 测试台判定 |
| 输出位置 | `docs/qa/uat/suites/admin-audit-guardrails-compile-relief/runs/2026-12-22-req0296-uat/report.md` |

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF` |
| 栈 | 独立 Compose 项目 `lucy-req0296-0297`（`deploy/compose/docker-compose.demo.yml` ＋ 本地 override，cgroup 内存 2 GiB）；WebUI `http://127.0.0.1:55296`，MCP `http://127.0.0.1:57896/mcp` |
| 终版镜像 | `project-lucy:req0296-0297`，image id `sha256:8587c53ba336…`（lean 臂、AAGC-03-timeout、浏览器复核）；规模臂在同源早一版镜像 `sha256:2287894f…`（差异仅为注释清理与诊断面板徽标修复，不触及本套件规模路径）|
| gitSha / dirty | `dfc0c8c4…`，`gitDirty=true`（工作区未提交，镜像如实打标）|
| 判定 | **PASS WITH GAP** |

## 结论

lean 臂 9/9 通过（含 AAGC-03 超时降级与改订后的 AAGC-07）；规模臂 AAGC-04（legacy 列表＋汇总路径）与 AAGC-06 通过；真实浏览器 E1–E18 复核通过。缺口：页面增强读路径（`traceSchema=1`）24h 视图在 100 万行夹具上 `/api/livez` P99 为 153–318ms，按委托人 2026-12-22 决定另立 [REQ-0301](../../../../../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md)。

本轮 UAT 中发现并修复的缺陷：

- 真实浏览器在 100 万行夹具上点「近 30 天」，增强读路径把整窗调用读入主线程致 JS 堆溢出，看护重启两次后预算耗尽，WebUI 不可用（`unclean_exit_detected` 两条，18:39Z／18:56Z）。新增增强读 20,000 行上限（Spec v1.2 D1.6），复测 7d／30d 均返回 400 `AUDIT_TRACE_WINDOW_TOO_LARGE`，进程无重启。
- 规模臂首跑 AAGC-04 P99 281ms（FAIL）：列表 `COUNT(*)` 在主线程约 90ms。改为随汇总在 Worker 内计算（Spec v1.2 D1.4），复测 P99 47ms（c=8）／4ms（c=2）。

## 用例

| 用例 | Spec | 档 | 判定 | 证据要点 |
|---|---|---|---|---|
| R0 | 前置 | lean | PASS | health 200、`gitSha` 已记录、livez 200 |
| AAGC-01 | SC-01 | lean | PASS | 不带 `since`／`until` 默认 24h 并回显 `effectiveWindow.defaulted=true`（`traceSchema=1` 同样收窗）；`total` 与直连 SQLite 24h 计数一致（175）；缺省不带汇总；空窗口 200、计数为 0 |
| AAGC-02 | SC-02 | lean | PASS | 32 天 → 400 `AUDIT_TIME_RANGE_EXCEEDED`（`maxDays: 31`）；恰 31 天 200；导出 32 天 400 |
| AAGC-03 | SC-03 | lean | PASS | 8 并发 `includeSummary=1`：5 个 200 带汇总、3 个 503 `AUDIT_QUERY_BUSY`（`Retry-After: 3`）；同窗重复命中缓存（59ms → 3ms）；突发后 livez 200 |
| AAGC-03-timeout | SC-03 | lean（`LUCY_AUDIT_SUMMARY_TIMEOUT_MS=1` 临时 override，跑后移除） | PASS | 200、列表 20 条完整、`total=1660`、`summaryDegraded=true` |
| AAGC-04 | SC-04 | scale（1,001,238 行，8 并发 60s） | PASS（legacy＋汇总） | livez 307/307 200，P50 2ms／P99 47ms／max 59ms；无 502、无重启；超许可 503 为设计内背压（30,146 次，压测端无退避）；2 并发复测 P99 4ms |
| AAGC-04-trace | SC-04（v1.2 增强读判据） | scale | **GAP → REQ-0301** | 24h 窗：c=1 P99 220ms、c=2 153ms、c=4 318ms；三档 livez 均 100% 200、无重启；7d／30d 均 400 超限拒绝 |
| AAGC-05 | SC-05 | lean | PASS | `writeStatus` 过滤含 failed／pending／rolled_back，`errorReason` 脱敏（`Bearer [REDACTED] password=[REDACTED]`） |
| AAGC-06 | SC-06 | scale（3,515 源） | PASS | 进入监听后 565 次探针全 200、max 23ms；无 `event_loop_stall`；心跳 `eventLoopMaxMs` 72.8ms；运行时 ready |
| AAGC-07 | SC-07（v1.2） | lean | PASS | 间隔连续 5 次新建全 200；每次编译记录 `requests`／`runs`／`compileMs`；实时策略版本（`/api/admin/policy-runtime`）＝第 5 次回执＝末次编译；livez 185/185 200；100ms 突发 5 次全部 503 `EXECUTION_RUNTIME_NOT_LOADED`（观察项，REQ-0302） |
| AAGC-08 | SC-08 | lean | PASS | 既有调用不带新参数：`/api/admin/audit`、`/api/admin/config-audit`（仅 committed）、两种导出均 200 |

AAGC-07 首次在终版镜像上判 FAIL：压测端读 `/api/health` 取策略版本，而该端点返回后台刷新的诊断快照（`diagnostics.ageMs` 约 18s），落后于实时策略。直接读 `/api/admin/policy-runtime` 确认实时版本＝第 5 次回执；改读实时端点后复跑 PASS。首跑记录保留为 `lean/AAGC-07.health-snapshot-lag.json`。

## 真实浏览器（Chrome，1920×1080，dpr=1）

页面耗时自触发动作起轮询 DOM 至目标文本出现；API 耗时取 Resource Timing，两列分开记录。每步之后 `/api/livez` 均为 200。

| 页面 | 元素 | 动作 | 页面 ms | API ms | 结果 |
|---|---|---|---|---|---|
| `/admin/audit` 问询记录 | E1 默认 24h | 打开 `?range=24h` | ≈500 | 498（turns，`traceSchema=1`） | PASS：开始时间自动回填 |
| `/admin/audit` 调用流水 | E6／E9 | 切换标签 | <50 | 列表 725／汇总 615 | PASS：共 9,822 条，窗口回显 |
| `/admin/audit` 调用流水 | E3 | 7d 加载中快照 | — | 716／593 | PASS：列表与汇总分别加载 |
| `/admin/audit` | E8（v1.2） | 输入 Agent 筛选 | <50 | 13 | PASS：筛选即查询，无独立查询按钮 |
| `/admin/audit` 两标签 | 增强读上限 | 近 7 天 | <50 | 593（400） | PASS：「所选时间窗内约有 95611 条调用，超过单次查询上限 20000 条…」＋重试 |
| `/admin/audit` 两标签 | 增强读上限 | 近 30 天 | <50 | 8–42（400） | PASS：约 197,757 条，拒绝；进程未崩溃 |
| `/admin/audit` | 恢复 | 切回近 24 小时 | ≈2 | — | PASS：共 9,822 条 |
| `/admin/audit` | E4 | 自定义 60 天 | <100 | 2（400） | PASS：31 天上限提示，输入保留，不自动重试 |
| `/admin/audit` | E5／E2 | 不存在的 Agent | <50 | 13／105 | PASS：共 0 条、计数为 0、无报错 |
| `/admin/audit` | 旧链接 | `?hours=168` | <50 | — | PASS：近 7 天按下，命中上限提示 |
| `/admin/config-audit` | E10 | 首访 | <50 | 6／5 | PASS：默认「已提交」、近 24 小时 |
| `/admin/config-audit` | E15／E18 | 选「失败」并展开行 | 13（展开） | 5／6 | PASS：「失败原因：agent_compile_failed」；脱敏原因亦见 CSV |
| `/admin/config-audit` | E15 | 待定／已回滚 | <20 | — | PASS：各 1 条，徽标正确 |
| `/admin/config-audit` | E16 | 全部状态＋全部时间 | <50 | — | PASS：59 条＝55+2+1+1；徽标色区分（绿／红） |
| `/admin/config-audit` | E11／E14 | 失败＋无匹配资产域 | <20 | — | PASS：「当前「失败」状态下无配置写入记录」 |
| `/admin/config-audit` | E12／E17 | 导出 CSV（failed） | 下载完成 | 120 | PASS：请求带 `writeStatus=failed`；双击只发 1 次（`ApiDownloadLink` 重入保护＋`aria-busy`） |
| `/admin/config-audit` | E13 | `?writeStatus=bogus` | <50 | — | PASS（API 层）：页面下拉回落默认；直连 API 返回 400 `INVALID_WRITE_STATUS` 并列出允许值 |

### 分列计时（浏览器耗时 vs API 耗时）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 500 ms | 498 ms |

> 代表值取上方明细表 E1「默认 24h」行（页面 ≈500 ms，API 498 ms）；全量分步计时见明细表，均按同一口径实测记录。

截图：会话中 `browser_take_screenshot` 因窗口隐藏多数超时，状态以无障碍快照与 DOM 原文取证；REQ-0297 套件存有一张 CDP 截图。

## 发现与转出

| 编号 | 内容 | 处置 |
|---|---|---|
| G-1 | 增强读 24h 视图主线程开销（P99 153–318ms） | 缺口，[REQ-0301](../../../../../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md)（P1，S0） |
| F-1 | 新建连接 1 秒内并发被既有重载单飞 503，策略落后磁盘 | 观察项，[REQ-0302](../../../../../backlog/entries/REQ-0302-connection-create-policy-lag-after-reload-503.md)（P2，S0） |
| F-2 | `/api/health` 的 `policy.policyVersion` 为后台快照，非实时 | 既有设计，记录；实时状态以 `/api/admin/policy-runtime` 为准 |

## 证据

- `lean/`：终版镜像 lean 臂全部 JSON、`run.log`、`summary.json`
- `scale/legacy-c8`、`scale/legacy-c2`：AAGC-04 legacy 路径
- `scale/trace-c1|c2|c4`：AAGC-04 增强读路径（缺口）
- `scale/aagc06`：AAGC-06 冷启动测量、播种日志、已加载源清单
- 压测脚本：`scripts/uat/req0296-0297-lean-uat.mjs`、`scripts/uat/req0296-0297-scale-uat.mjs`、`scripts/uat/req0296-aagc06-coldstart.mjs`

夹具收尾：100 万行审计库已恢复为播种前备份；AAGC-06 的 3,500 源已还原；栈 `down` 保留卷。
