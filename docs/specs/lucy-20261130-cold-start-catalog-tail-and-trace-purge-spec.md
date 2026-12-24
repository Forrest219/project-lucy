# 大目录冷启动、独立 `lucy_catalog` 长尾与审计追踪分片清理 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 大目录冷启动、独立 `lucy_catalog` 长尾与审计追踪分片清理 Spec |
| 文档类型 / 版本 | Spec（功能合同）／**v1.0**（终稿已确权） |
| 日期 / 目标版本 | 2026-11-30／`v0.43.0`（2026-12-12 配套修复／补证跟踪，见 [范围单](../releases/v0.43.0-scope.md)） |
| 功能编号 / 优先级 | **REQ-0133**／**P0**。补齐规模评估中历史已复现但无对应修复的三处单机长尾黑洞（冷编译 83.63s、独立 `lucy_catalog` 77–87s、50 万行 `trace_events` 同步清理抖动）。**三条失败域分期出口，禁止捆绑宣称整条 S5** |
| 台账号 | 无。挂常青需求池 `REQ-0133` |
| 阶段 | S5.func |
| 状态 | S5.func｜**v1.0；保留 2026-11-30 功能合同收口登记**。UAT-CSCP 首轮 **PASS WITH FINDINGS**（[跑次](../qa/uat/suites/cold-start-catalog-trace-purge/runs/2026-11-30-kscc-cscp-first.md)；[收口](../reviews/2026-11-30-req0133-s5-closure-record.md)）。**S5 证据缺口**：Phase A 快照命中、Phase C 慢盘实时清理与管理员诊断 HTTP 端点待补；2026-12-12 复现的`maxBytes` 门禁已由 `08d9ec20` 修复，[单测通过，正式补证待执行](../qa/uat/suites/cold-start-catalog-trace-purge/suite.md)。既有登记不构成全合同已通过；本次不重开全部 Phase，不新增 UAT 判定。≠ 可上线 |
| 需求来源 | 委托人 2026-11-30：3 个月 500+ Agent / 3,000+ 表 / 200 RLS 表 / 万级日调用评估，以及 `docs/lessons/2026-11-20-agent-summary-cold-compile-cost.md`、`docs/lessons/2026-11-23-roster-busy-and-mcp-latency.md` |
| 实施主体 | 策略编译与启动预热模块（`webui/server/proxy/`）、`lucy_catalog` 富化与缓存模块（`webui/server/proxy/mcp-proxy.ts` 等）、`webui/server/trace/evidence.ts` 及运行指标暴露；不改 KTX 源码；不改导航 IA |
| 配对计划 | [`docs/plans/lucy-20261130-cold-start-catalog-tail-and-trace-purge-plan.md`](../plans/lucy-20261130-cold-start-catalog-tail-and-trace-purge-plan.md) |
| 测试台 | [`UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE`](../qa/uat/suites/cold-start-catalog-trace-purge/suite.md)（既有首轮 **PASS WITH FINDINGS**；v0.43.0 修复／补证尚未执行；Phase A/B/C 独立记账；正式 Phase C 慢盘用例缺合同夹具＝BLOCKED） |

## v0.43.0 配套修复／补证跟踪（2026-12-12）

本条作为 [v0.43.0](../releases/v0.43.0-scope.md) 问询追踪三条主 Spec（[REQ-0218](lucy-20261209-inquiry-question-capture-spec.md)／[REQ-0219](lucy-20261209-lucy-io-full-record-spec.md)／[REQ-0220](lucy-20261209-audit-inquiry-trace-upgrade-spec.md)）的配套基线，沿用既有 SC 与授权边界，不新发功能合同，也不把既有 S5 自动扩大为全部实测通过。

| 跟踪项 | 已核实事实与本次边界 |
|---|---|
| Phase A 复核留痕 | 首轮只观察暖重启健康；快照命中 `displayReady ≤10s` 未单独实测（F-2）。本版按既有SC-01复核已有证据与缺口留痕，不自动重开全部Phase A，不以Phase B成绩替代，也不把未验事实销项。 |
| Phase C 补证 | 首轮有 55 万行在库与代码／单测证据，慢盘实时清理的 readyz／事件循环门禁尚待正式跑次；SC-04 保护语义与中断恢复仍按现行合同。 |
| 管理员诊断端点 | 首轮 F-1 记录指标函数已实现、HTTP 路由未挂；按既有 SC-05 核实现状并补齐接口／鉴权证据，不能用函数存在冒充端点通过。 |
| `maxBytes` 修复 | 2026-12-12 只读审计独立复现：内存 SQLite 实际 40,960 B、5 条新 trace，在 `maxBytes=1`、未超行数／年限时清理返回 `noop`、`hasMore=false`，5 行全留。`selectPurgeCandidates` 先创建活跃 `.iterate()`，再读 `PRAGMA page_count`；后者抛 busy 异常，被估算函数折算为 0。记录见 [审计报告](../reviews/2026-12-12-trace-spec-worktree-audit.md)。仅修复现行容量门禁并补回归，不改变容量、保留或保护规则。 |
| 淘汰披露风险 | 核对 `runtime/trace-maintenance-worker.mjs`、Proxy lazy purge 与 `audit-retention.ts` 三条真实清理路径：直接调 helper 的路径是否也记录提前淘汰区间／条数。日志语义由 REQ-0219 D12 负责，页面由 REQ-0220 D9 只读呈现；本条不另建第二套日志合同。 |

正式 Phase C 慢盘补证继续使用原合同水位；字节门禁缺陷回归可用最低充分的小夹具，两者不得互相替代。修复时同时核对整库文件字节数与辅助 trace 可回收量，避免靠提前删除 365 天义务记录满足容量；审计写 Worker 队列与冷热分层仍归未授权的 REQ-0136。

### 本版开发与验收关口

`G-043-CSCP-C` 是本版执行标记，**不是新增产品 SC**：同一候选须完成下表两个局部断言组及原 SC-03／04／05，才可放行 REQ-0219 的清理／淘汰披露相关 UAT 与 REQ-0220 的完整性呈现相关 UAT。其余不依赖本门的开发、纯 MCP Day-0 可先行；前置未满足时，只把相关 gate／用例记 `BLOCKED`，不得借此改写历史 S5 或套件判定。

| 具名断言组 | 最低充分夹具与可打假条件 |
|---|---|
| `CSCP-BYTES`（SC-03／04 局部回归） | lean 隔离 SQLite，小量未过期且未超行数的新 trace；以独立 `page_count × page_size`／文件信息确认仅字节超限，冻结 trace 与保护行清单。复现活跃 iterator 场景后，`reason` 应为 `max_bytes`（或确有多原因时 `mixed`），有可回收候选时不得返回 `noop`；删除数与前后行集差一致。读取容量失败不得折算 0 冒充达标；清理后仍超限则 `hasMore=true`。另跑未超限负控及全保护／无可回收量负控，后者允许不删但必须如实披露仍超限，不得无限删除义务记录追求文件缩小。 |
| `CSCP-EVICT`（对齐 REQ-0219 D12） | 分别从维护 Worker、Proxy lazy purge、统一 retention **真实入口**触发一次提前淘汰；每臂预先列 trace／evidence 行集、时间范围与保护清单，独立前后差集须与维护日志的区间、条数、原因一致。实际发生删除的入口不得无日志；重跑无新增删除不得重复记账。供 REQ-0220 读取的值须来自同份日志，不用 helper 返回值或测试脚本自造日志替代。 |

每臂均核对 `reviewer_override`／`promoted`／`protectedTraceIds` **零误删**，并逐键确认未到期的调用、问询、span、SQL／诊断等 REQ-0219 365 天义务记录未被辅助 trace 容量清理删除。若整库体积由义务表或空闲页主导，记录文件大小、可回收辅助 trace 量与未达标原因，不扩展本条删除对象。字节小夹具不能证明 SC-03 慢盘门；SC-03／04／05 仍须原合同环境与管理员 HTTP 端点实测。

Phase A 的 SC-01 本版只复核已有证据与缺口并留痕，不自动重开全部冷启动验收；其快照命中／等价性未验事实继续保留，不因此阻塞上述 Phase C 相关门，也不因此消除原 S5 证据缺口。Phase B 非本次自动重开范围。2026-12-12 本次只补文档可执行性；原授权内修复沿既有边界，发现需改容量／保护／保留语义或其它超授权运行修复时另列差集，相关 gate 保持 `BLOCKED`，不得自动扩权。

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 本版执行关口 | 2026-12-12 文档补齐 `G-043-CSCP-C`、`CSCP-BYTES` 与 `CSCP-EVICT`；冻结 Phase C 对主套件的前置关系、三入口披露与义务保护断言。SC-01 本版仅复核留痕；不新增产品 SC、运行授权或 UAT 结果，历史阶段与证据缺口不变。 |
| v1.0 配套跟踪登记 | 2026-12-12 纳入 v0.43.0 修复／补证跟踪；保留 S5.func 与原 SC，披露 Phase A/C、诊断端点的证据缺口及已复现 `maxBytes` 缺陷；不新增测试结果或扩大开发授权。 |
| v0.1-draft | 2026-11-30 初稿：对齐 v2 终稿，定义策略冷编译持久化/懒编译、`lucy_catalog` 增量富化缓存与 `purgeTraceEvidence` 分片清理合同；不改 P1-78 冻结预算；未获开发授权。 |
| v0.2-draft | 2026-11-30 评审优化：冻结 Phase A/B/C 独立出口；补指纹覆盖清单与懒编译首请求语义；`lucy_catalog` 缓存键含权限代次；未命中冷启动给可打假数字；P95≤2s 标为工程目标待 D13；引用 REQ-0132 §2.4 `catalogEpoch`；新增 §6 评审闭合项。仍为 S1；未获开发授权。 |
| v0.3-draft | 2026-11-30 交叉审阅修订：对齐 REQ-0132 §2.4 正交双纪元（`catalogEpoch` × `permissionGeneration`）；Phase A 补原子写+内容校验和、MCP 单飞有界等待与 WebUI `pending` 原因码登记要求、冻结 SC-01 活跃预热占比（20%）；Phase B 拆共享 L1 表富化缓存与有界 LRU L2 权限视图缓存防 OOM；Phase C 补 `auto_vacuum=INCREMENTAL` 核查与管理员鉴权诊断端点边界。仍为 S1；未获开发授权。 |
| v1.0 | 2026-11-30 **终稿确权（S2→S3）**：委托人明示「授权」＝本条终稿确权＋开发授权同批获得；同批立配对 Plan（Phase A/B/C 独立验收门）。实现进行中；≠ 功能合同收口；≠ UAT PASS；≠ 可上线。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 500+ Agent、200 Role、3,000+ 表与 200 张 RLS 表规模下，按 **Phase A/B/C** 分别：（A）显著缩短容器重启/发布后的冷编译就绪窗口且权限等价；（B）消除独立 `lucy_catalog` 全量描述富化长尾且零越权；（C）将 `audit.sqlite` 追踪表触顶后的清理改为不阻塞事件循环与 readyz 的分片清理并暴露诊断指标。
- 本条出口：各 Phase 仅关闭其对应 SC（见 §2.0／§5）。**任一 Phase 通过 ≠ 整条功能合同收口**；整条标 S5 须 A+B+C 全部关闭且有收口记录。
- 不在本条出口：修改 P1-78 现行冻结预算（`lucy_catalog` 新预算须待 Phase B 实测收敛后另走 P1-78 D13 审批）；审计日志 Worker 异步写队列与 365 天冷归档（归 `REQ-0136`）；修改 KTX 源码。
- 上线关系：本条收口不表示可上线；单 Phase 合入亦不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 本条不新增任何用户可见产品术语或菜单项；策略编译快照缓存、`lucy_catalog` 分片缓存与清理指标均为内部工程字段。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 重启/发布后长冷启动窗；独立 `lucy_catalog` 偶发数十秒长尾；审计清理期请求抖动 | 冷启动窗口大幅缩短，`lucy_catalog` 响应平稳，清理期无事件循环卡顿 | ↑ | SC-01／SC-02／SC-03 | Phase A 懒编译：未就绪 Agent MCP 首请求走单飞有界等待，超时返回可重试错误，**禁止**未编译当无权限放行（§2.1） |
| P2 治理方 | 升级或配置重启后需长时间等待展示就绪（`displayReady`） | 启动更快进入可用态；名册允许「部分 Agent 编译中」时必须可观测，不得伪装全员就绪 | ↑ | SC-01 | 半热态须有可核对标记或等价诊断 |
| P3 运维方 | 50 万行触顶时同步大事务清理可能拖垮 readyz 探针（3s 超时）引发 K8s 摘流 | 分片清理让出事件循环，且暴露事件循环/WAL/清理可观测指标 | ↑ | SC-03／SC-04／SC-05 | — |
| P4 管理层 | — | 报表与概览统计口径不变 | ＝ | — | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。加速冷启动、目录检索与后台维护，且不改变权限判定与查询语义 |
| 2 | 拒绝／门禁是否有同部署逃生？ | 策略快照缓存校验失败（如配置摘要不匹配或文件损坏）必须自动删除坏快照并回退全量编译，严禁使用过期/错位权限快照（fail-closed）；未编译 Agent 不得放行查询 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。同时验证冷启动后权限判定与全量编译 100% 等价、`lucy_catalog` 返回与未缓存一致、清理保护 `reviewer_override`/`promoted` 证据不被误删 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。使用 P1-78 同夹具确定性 MCP 对照与真实 Docker `2C/2Gi` 慢盘压测取证 |

## 1. 已核实根因与问题定义

| # | 依据 | 已核实瓶颈 | 3 个月目标水位下风险 |
|---|---|---|---|
| G1 | `docs/lessons/2026-11-20-agent-summary-cold-compile-cost.md` | 仅 71 Agent / 15,240 capabilities 在 2C/4Gi 下冷编译即达 `policy init 41.36s`、`displayReady 83.63s` | 500 Agent / 200 Role / 200 RLS 表下，每次发版、重启或探针恢复都会产生超过分钟级的不可用/降级窗口 |
| G2 | `docs/lessons/2026-11-23-roster-busy-and-mcp-latency.md` | 独立 `lucy_catalog` 在 0.30.0 生产曾达 **77–87s**；P1-75 将描述富化移出握手，但独立 `lucy_catalog` 仍执行全量富化 | 3,000+ 表下 Agent 调用 `lucy_catalog` 极易击穿 30s 端到端 SLA |
| G3 | `webui/server/trace/evidence.ts:137-138` 及 `purgeTraceEvidence` | `TRACE_MAX_ROWS = 500,000`、`TRACE_MAX_BYTES = 1 GiB`；`purgeTraceEvidence` 在单次同步事务中循环 `DELETE` 全部候选 `trace_id` 并执行 `incremental_vacuum` | 万级日调用（3–6 万+ MCP 工具调用/日）下数天即触顶 50 万行，单次大事务同步删除易阻塞主事件循环超过 readyz 探针 3s 超时引发 K8s 摘流 |

## 2. 功能合同与技术方案

### 2.0 分期出口（冻结）

| Phase | 范围 | 关闭的 SC | 独立回滚 |
|---|---|---|---|
| **A** 冷启动 | 策略编译指纹快照 + 活跃优先／懒编译 | SC-01 | 可单独回退快照加载，不影响 B/C |
| **B** `lucy_catalog` | 共享 L1 语义富化 + 有界 LRU L2 权限视图缓存 | SC-02 | 可单独关闭缓存走未缓存路径 |
| **C** 追踪清理 | 分片 purge + 诊断指标 | SC-03／SC-04／SC-05 | 可回退同步清理（接受抖动）或暂停清理并告警 |

禁止用 Phase A 的 `displayReady` 改善冒充 Phase B／C 已交付。

`catalogEpoch`（纯目录代次）与 `permissionGeneration`（权限代次）语义唯一引用 [REQ-0132 §2.4](lucy-20261130-write-window-zero-503-and-io-relief-spec.md) 的正交双纪元合同（本条不另起第三套代次）。若 0132 尚未落地，Phase A/B 实现须内嵌**同构**递增事件表，并在 0132 合入时归并。

### 2.1 Phase A — 冷启动策略编译提速（快照持久化 + 懒编译）

1. **编译输入指纹化**：对下列输入计算确定性 SHA-256 指纹（覆盖清单，漏项＝正确性缺陷）：
   - `access.yaml` 全文（或等价规范化序列化）
   - 活跃语义摘要／启用表索引（与策略编译实际读取集合同范围）
   - `catalogEpoch` 与 `permissionGeneration`（或 0132 未落地时的同构双代次）
   - 快照格式版本号、编译器／索引算法版本号
2. **安全快照复用与原子落盘**：将编译后的策略索引与摘要写入 `.ktx-ui/` 本地校验快照（含输入指纹 + 快照内容自身 SHA-256 校验和），落盘必须走**原子写（写临时文件 + `fsync` + `rename`）**以防容器终止写出半截文件；重启时仅当输入指纹、版本号与内容校验和全部匹配才加载快照；任一校验失败或文件损坏时 **fail-closed** 删除坏快照并自动回退全量编译，**严禁**使用过期/错位权限快照。
3. **非活跃 Agent 懒编译**：
   - 启动期优先编译最近活跃或显式预热的 Agent/Role；其余按需首次访问时编译并缓存（或后台低优先级分片预热，每片让出事件循环）。
   - **首请求语义（冻结）**：
     - **MCP 路径**：并发首访同一未编译 Agent 走**单飞（single-flight）有界同步等待**（默认 2–5s）；预算内编译完成则直接成交，超时未完成再返回明确的 JSON-RPC 可重试错误，**禁止**将该 Agent 视为「无权限／空目录」放行。
     - **WebUI 管理读路径**：未编译完成时返回 P1-75 既有 `200 pending`（`X-Lucy-Display-State: pending`），原因码（如 `policy_lazy_compiling`）须在升 S2 时同步登记进 P1-75 §2.5.1／附录 A，不得返回未登记 503。
4. **`displayReady` 半热态**：若就绪探针在全量 Agent 编译完成前变绿，名册／统计必须可区分「已编译／编译中」；不得把半热态叙述成「全部 Agent 已就绪」。

### 2.2 Phase B — 独立 `lucy_catalog` 两层增量富化缓存

1. **两层缓存防 OOM（冻结）**：
   - **L1（跨 Agent 共享表级语义富化缓存）**：缓存表描述、grain 与字段语义，键仅为 `(catalogEpoch, connectionId, schema, sourceName)`（上限 ≈ 启用表总数 ~3,000 条），**不含** `agentId`/`permissionGeneration`；因 `access.yaml` 变更仅递增 `permissionGeneration` 而不递增 `catalogEpoch`，改权限不会误杀 L1，也避免 500 Agent × 3,000 表复制引发 `2C/2Gi` OOM。
   - **L2（可选，有界 LRU 权限视图响应缓存）**：若缓存按角色裁剪后的响应，键必须包含 `(catalogEpoch, permissionGeneration, roleId/agentId, filterHash)` 并设硬上限（最大条目数／字节上限 LRU 淘汰）。
2. **按角色视图裁剪**：`lucy_catalog` 先按当前 Agent 授权与过滤条件（connection/schema/query）收敛目标表集合，再按需读取 L1 富化，不先全量富化 3,000 张表再过滤。
3. **越权门禁**：缓存命中路径与未缓存路径对同一 Agent 返回的 source 集合必须 100% 一致；撤权触发 `permissionGeneration += 1` 后首次调用不得返回已撤 source。
4. **预算治理约束**：本条不擅自新增或修改 P1-78 门禁。SC-02 中「P95 ≤ 2s」为**工程目标**，实测固化后另按 P1-78 D13 决定是否升为正式预算；D13 前不得以该数字否定其它已冻结 P1-78 门槛。

### 2.3 Phase C — `purgeTraceEvidence` 小批量分片清理与生产观测指标

1. **分片清理**：改造 `webui/server/trace/evidence.ts` 的 `purgeTraceEvidence`，支持有界批次上限（每次事务删除 ≤ 500–1,000 行或 ≤ 50 个 `trace_id`），批次间通过 `setImmediate` / 定时器让出 Node.js 事件循环，并配合小步长 `PRAGMA incremental_vacuum(16–32)`。升 S2 Plan 时须核实存量 `audit.sqlite` 的 `auto_vacuum` 模式（若当前为 `NONE` 则需明确迁移或在窗口外处理，避免 `incremental_vacuum` 成为空操作）。
2. **保护语义不变**：严格保留对 `reviewer_override`、`promoted` 及 `protectedTraceIds` 的零误删保护。
3. **赶不上写入时**：若持续触顶且分片清理速率 < 写入速率，必须暴露可观测积压／告警，并在诊断中标明「清理落后」；不得静默丢保护行。彻底异步写队列归 `REQ-0136`。
4. **生产观测指标暴露**：仅在**需管理员鉴权的诊断指标端点**（严禁放宽公开无鉴权探针的暴露边界）暴露 `eventLoop.p99Ms`、`auditSqliteWalBytes`、`traceRowsCount`、`lastPurgeDurationMs` 与 `catalogCacheHitRate`，为生产告警接入提供数据源。

## 3. 交互与导航 IA 约束

- 本条纯服务端与诊断指标改动，不涉及任何 WebUI 页面布局或导航 IA 变更。

## 4. 非目标

- 不将 `access_log`/`trace_events` 改为 Worker 异步写队列（归 `REQ-0136`）。
- 不调整 `QUESTION_BUDGET_*` 预算或 `Visible Scope` 握手内容（归 `REQ-0135`）。
- 不修改 KTX 上游源码。
- 不在未走 D13 前修改 P1-78 冻结预算表。

## 5. 验收标准（SC）

| ID | Phase | 可打假验收条件 | 验证方式 |
|---|---|---|---|
| SC-01 | A | 在 Target-3M 夹具（500 Agent / 200 Role / 3,200 表 / 200 RLS）+ `2C/2Gi` 门禁档下：（1）命中有效快照的重启 `displayReady` ≤ **10s**；（2）**未命中快照**且冻结启动优先编译前 **20%（100 个）活跃 Agent** 口径下，冷启动 `displayReady` 较改造前基线下降 ≥ **40%**（并同记全量后台预热收敛总耗时，防缩小活跃集刷数）；（3）权限编译结果与全量编译逐 Agent 100% 等价，损坏快照自动删除并 fail-closed 回退；（4）未编译 Agent MCP 首请求走单飞有界等待，超时返可重试错误且绝不空权限放行 | Docker 冷/暖重启 A/B 实测 + 等价性校验脚本 |
| SC-02 | B | 同夹具下独立 `lucy_catalog`（宽权限与中等权限 Agent）P95 较改造前显著下降（**工程目标** ≤ 2s，D13 前不作 P1-78 正式门禁）；L1 共享缓存条目数受启用表数上界约束且改 `access.yaml` 不清 L1；返回字段与未缓存基线 100% 等价；撤权后零越权泄露 | P1-78 同夹具 A/B 对照 + 权限与内存单测 |
| SC-03 | C | 在预置 550,000 行 `trace_events`/`evidence_events`（超过 `TRACE_MAX_ROWS=500,000`）的慢盘 Docker 环境下触发分片清理，全程 readyz 探针 100% 返回 200、`eventLoop.p99Ms ≤ 250ms`、`maxMs ≤ 1000ms` | 慢盘 Docker 压测 + `stability-sentinel --mode=gate` |
| SC-04 | C | 清理过程严格保留带 `reviewer_override`/`promoted` 或受保护 ID 的全部 trace，且异常中断后可幂等续跑 | 单测 + 集成中断恢复测试 |
| SC-05 | C | 生产诊断指标仅在管理员鉴权诊断端点暴露，可正确反映事件循环、SQLite WAL 体积、追踪表行数与缓存命中率，且不泄露任何 Token、凭据或客户明细 | 指标接口单测 + 鉴权与脱敏校验 |

## 6. 评审闭合项（v0.3）

| ID | 裁定 |
|---|---|
| OQ-1 打包过宽 | **冻结** Phase A/B/C 独立出口；禁止捆绑 S5 |
| OQ-2 指纹与落盘 | §2.1 清单含双纪元；快照原子写（临时文件+`fsync`+`rename`）+ 内容校验和 |
| OQ-3 懒编译首请求 | MCP 走单飞有界同步等待（超时返可重试错误，禁空权限放行）；WebUI 走 P1-75 `200 pending` 并登记原因码 |
| OQ-4 L1/L2 缓存防 OOM | **冻结**共享 L1 仅认 `catalogEpoch`；权限视图 L2 认 `(catalogEpoch, permissionGeneration, ...)` 且有界 LRU |
| OQ-5 未命中冷启动 | SC-01 冻结前 20%（100 个）活跃 Agent 预热口径，要求 ≥40% 改善并记全量收敛耗时 |
| OQ-6 P95≤2s | 工程目标；升正式预算走 P1-78 D13 |

## 核心流程（伪代码）

```text
on startupPolicyInit():
  digest = sha256(accessYaml, semanticIndexDigest, catalogEpoch, permissionGeneration, snapshotFormatVersion, compilerVersion)
  if snapshot = tryLoadVerifiedSnapshot(digest):        # checks input digest + content checksum
    hydratePolicyRuntime(snapshot)                      # fast path
  else:
    compileActiveAgentsFirstAndLazyLoadRest()           # single-flight per agent; top 20% warm
    persistSnapshotAtomically(digest, contentChecksum)  # temp + fsync + rename

on firstMcpAccess(agentId):                             # Phase A (MCP)
  if not compiled(agentId):
    ok = awaitSingleFlightCompile(agentId, budgetMs=3000)
    if not ok:
      return retryableBusyError(agentId)                # never empty-allow
  return serve(agentId)

on handleLucyCatalog(agent, filter):                    # Phase B
  l2Key = (catalogEpoch, permissionGeneration, agent.roleId, agent.id, hash(filter))
  if cached = l2BoundedLruCache.get(l2Key):
    return cached
  scopedSources = filterAuthorizedSources(agent, filter)
  enriched = scopedSources.map(s =>
    l1SharedEnrichmentCache.getOrLoad(                  # shared across all agents; <= ~3,000 entries
      catalogEpoch, s.connectionId, s.schema, s.sourceName
    )
  )
  resp = formatCatalogResponse(enriched)
  l2BoundedLruCache.set(l2Key, resp)
  return resp

on scheduledTracePurgeTick():                           # Phase C
  deleted = purgeTraceEvidenceBatch(maxTraces=50, maxRows=1000, protectOverrides=true)
  if deleted.hasMore:
    scheduleNextTickWithYield(delayMs=100)              # yield event loop for readyz & MCP
```
