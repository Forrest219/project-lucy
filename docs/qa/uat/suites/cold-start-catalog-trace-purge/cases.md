# Cases — UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE

规模前置与慢盘红线见 [fixtures.md](fixtures.md) 与 [scale-baseline.md §1.3](../../scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138)。全部必做用例须在隔离栈 **`target-3m` + 550,000 追踪行 + 慢盘 + `2C/4Gi`** 下执行。缺水位、缺 `REQ-0138` 造数／断言、或对应 Phase 开发未落地 → 记 **`BLOCKED`**，禁止缩夹具凑绿。Phase A／B／C **独立记账**，禁止互相冒充。

双纪元语义对齐 Spec v0.3：`catalogEpoch`（目录）× `permissionGeneration`（权限）正交；引用 REQ-0132 §2.4，本套件不另起第三套代次。

## UAT-CSCP-R0 — 环境与 `target-3m`＋超限追踪库前置

1. 核对容器限额 `CPU ≤ 2C / RAM ≤ 4Gi`，慢盘 blkio 限速（参考 `cold-start-slow-disk`：读 30MB/s、写 30MB/s、读 300 / 写 100 IOPS），记录 `gitSha`、`gitDirty`、`lucyVersion`。
2. 核对目录水位：≥12 连接、≥40 Schema、≥3,200 **启用**表、≥200 张 RLS 表、≥200 Role、≥500 Agent。优先 `node scripts/uat/check-uat-scale-baseline.mjs --profile target-3m`；未落地则手核 COUNT——任一项不足＝整套 **`BLOCKED`**。
3. 核对 `audit.sqlite`：`trace_events + evidence_events ≥ 550,000`（超过 `TRACE_MAX_ROWS=500,000`），其中 ≥100 条带 `reviewer_override`／`promoted` 或受保护 `trace_id`。
4. 启动 `scripts/uat/stability-sentinel.mjs --mode=gate`（15s 采样）伴随全程。

## UAT-CSCP-01 — Phase A：冷/暖重启策略编译与权限等价性（SC-01）

1. **暖重启（命中有效快照）**：确认快照经原子写＋内容校验和可用后重启；计时启动到 `displayReady`／readyz 首次 200，要求 **`displayReady ≤ 10s`**。
2. **冷重启（未命中／指纹失效）**：破坏或删除快照／使指纹失效后重启。冻结启动优先编译前 **20%（100 个）活跃 Agent** 口径；冷启动 `displayReady` 较同夹具改前基线下降 **≥ 40%**，并**同记**全量后台预热收敛总耗时（防缩小活跃集刷数）。损坏快照须自动删除并 fail-closed 回退全量编译。
3. **等价性**：导出全量 500 Agent 的有效权限与 RLS 编译摘要，与无快照全量编译基线逐 Agent 比对，要求 **100% 等价**。
4. **MCP 首请求语义**：对尚未编译完成的 Agent 发 MCP 首请求——须走单飞有界等待；超时返回可重试错误；**禁止**未编译当无权限放行。WebUI／诊断须可观测半热态／`pending` 原因码（不得伪装全员就绪）。

## UAT-CSCP-02 — Phase B：独立 `lucy_catalog` 两层缓存 A/B（SC-02）

1. 选取 2 个宽权限 Agent（授权 ≥2,000 表）与 2 个中等权限 Agent（授权 200–500 表），经 Public MCP 各自发起 ≥20 次独立 `lucy_catalog`（含按连接/Schema 过滤与全范围）。
2. 记录冷态首次与暖态命中后的 P50/P95/max，与同夹具改前基线 A/B（工程目标暖态 P95 ≤ 2s；**D13 前不作 P1-78 正式预算**，不得以该数字否定其它已冻结门槛）。
3. **L1／L2**：确认 L1 共享表富化条目数受启用表数上界约束；仅改 `access.yaml`（递增 `permissionGeneration`）**不清 L1**；L2 权限视图为有界 LRU，键含权限代次；内存不得因 Agent 数无界膨胀（OOM／RSS 异常记 FAIL 或 `BLOCKED` 若无法观测）。
4. 返回 source／字段与未缓存基线 **100% 等价**；撤权后首次调用 **0 越权表泄露**。

## UAT-CSCP-03 — Phase C：慢盘 55 万行分片清理（SC-03）

1. 在慢盘限速与并发 MCP 轻查询背景流量下，触发 `purgeTraceEvidence` 分片清理，将总行数从 ≥550,000 降至 `TRACE_MAX_ROWS` 以下。
2. 期望：`stability-sentinel --mode=gate` 退出码 **0**；readyz **100%** 200；无连续 3 轮 `eventLoop.p99Ms > 250ms`；无单次 `maxMs > 1000ms`。

## UAT-CSCP-04 — Phase C：保护行零误删与中断幂等续跑（SC-04）

1. 核对清理后预置保护行 **100% 完整保留（0 误删）**。
2. 分片清理中途 `SIGTERM`／`SIGKILL` 后重启：清理可幂等续跑；`PRAGMA integrity_check = ok`。

## UAT-CSCP-05 — Phase C：生产观测指标与脱敏（SC-05）

1. 调用**管理员鉴权**诊断端点，确认返回 `eventLoop.p99Ms`、`auditSqliteWalBytes`、`traceRowsCount`、`lastPurgeDurationMs`、`catalogCacheHitRate`（及 Spec 登记的等价字段）。
2. 无鉴权公开探针不得暴露上述敏感诊断；扫描响应体确认 **0 Token、0 数据库凭据、0 客户明细行**。
3. 若运行时 SQLite 可查：核对追踪库 `auto_vacuum` 为 `INCREMENTAL`（或 Spec 登记的等价增量回收配置）；不可查则记观测／`BLOCKED` 子项，不得静默跳过。
