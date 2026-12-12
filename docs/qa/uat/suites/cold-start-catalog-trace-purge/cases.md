# Cases — UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE

规模前置与慢盘红线见 [fixtures.md](fixtures.md) 与 [scale-baseline.md §1.3](../../scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138)。原 Phase 必做用例须在隔离栈 **`target-3m` + 550,000 追踪行 + 慢盘 + `2C/4Gi`** 下执行。缺水位、缺 `REQ-0138` 造数／断言、或对应 Phase 开发未落地 → 记 **`BLOCKED`**，禁止缩夹具凑绿。`CSCP-BYTES`／`CSCP-EVICT` 是本版具名局部断言，可用 lean 小夹具，不能替代正式慢盘用例。Phase A／B／C **独立记账**，禁止互相冒充。

本版 `G-043-CSCP-C` 只按下述局部断言及原CSCP-03／04／05判定；CSCP-01仅复核已有证据与缺口留痕，未实测子项继续未验，历史S5证据缺口不因登记消失。gate未通过只阻塞0219清理／淘汰与0220完整性相关UAT，不重开全部Phase。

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
2. 期望：`stability-sentinel --mode=gate` 退出码 **0**；readyz **100%** 200；全部有效采样 `eventLoop.p99Ms ≤ 250ms`、`maxMs ≤ 1000ms`（原SC-03阈值）。哨兵自身的连续轮次告警规则不放宽原SC的逐样本阈值；保留原始采样，不删失败样本。

## UAT-CSCP-04 — Phase C：保护行零误删与中断幂等续跑（SC-04）

1. 核对清理后预置保护行 **100% 完整保留（0 误删）**。
2. 分片清理中途 `SIGTERM`／`SIGKILL` 后重启：清理可幂等续跑；`PRAGMA integrity_check = ok`。

## UAT-CSCP-05 — Phase C：生产观测指标与脱敏（SC-05）

1. 调用**管理员鉴权**诊断端点，确认返回 `eventLoop.p99Ms`、`auditSqliteWalBytes`、`traceRowsCount`、`lastPurgeDurationMs`、`catalogCacheHitRate`（及 Spec 登记的等价字段）。
2. 无鉴权公开探针不得暴露上述敏感诊断；扫描响应体确认 **0 Token、0 数据库凭据、0 客户明细行**。
3. 若运行时 SQLite 可查：核对追踪库 `auto_vacuum` 为 `INCREMENTAL`（或 Spec 登记的等价增量回收配置）；不可查则记观测／`BLOCKED` 子项，不得静默跳过。

## CSCP-BYTES — 本版字节容量局部回归（SC-03／04 断言组）

1. 在独立小库创建少量未过期trace及evidence，冻结行数、创建时间、保护ID与365天义务记录的逐键清单；行数上限设得足够高。独立读取 `page_count × page_size`／文件体积，设 `maxBytes` 仅让字节超限；至少一条辅助trace可回收。记录SQLite版本、iterator打开状态、参数与容量读数。
2. 在已知修前候选复现活跃iterator时容量被折算0的反例；修后同夹具执行，断言 `reason=max_bytes`（确有其它原因才允许 `mixed`）、删除差集非空且等于返回条数，不能 `noop / hasMore=false` 假通过。读取失败不得被记成0或达标。
3. 再跑未超限负控（无删除）与全保护／无可回收量负控（保护零误删）。每次独立复测清理后的实际字节数，仍超限须 `hasMore=true`；`maxBytes=1`不要求SQLite最小文件缩到1 B，也不得改删义务表以凑数。
4. 核对 `reviewer_override`／`promoted`／`protectedTraceIds`及未到期调用、问询、span、SQL／诊断等义务记录逐键不变；重复执行无新增删除时不重复入账。原始反例、修后读数、前后差集落正式跑次附件。

## CSCP-EVICT — 三真实入口淘汰披露（对齐 REQ-0219 D12）

1. 使用互相隔离的同构库快照，分别由维护 Worker、Proxy lazy purge、统一 retention 的实际入口触发提前淘汰；逐臂记录候选trace／evidence行集、创建时间、保护集合和独立预期删除清单。不得只调用helper或仅跑retention替代另外两臂。
2. 实际删除的行数、最早／最晚时间、原因与维护日志逐项一致，且可由0219读模型查回；只返回helper结果却无维护日志即相关gate不通过。0220随后读取同一事实源，不自造日志。
3. 每臂核保护集合和未到期365天义务记录零误删；删除后再次触发，无新增删除不得重复记录淘汰。中断恢复后核 `integrity_check=ok`、无重复区间/条数与孤儿义务记录。
4. 原SC-03／04／05及两局部断言均同候选通过后，交接 `G-043-CSCP-C`。缺夹具、未可达入口、契约偏离或需超授权新修复时记相关gate `BLOCKED`；不生成新PASS、不改历史runs或S5。
