# REQ-0149／REQ-0208 终稿确权评审记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0149／REQ-0208 终稿确权评审记录 |
| 文档类型 | Review（终稿确权评审，非收口记录） |
| 版本 | v1.4（含 Codex CLI 第 1–4 轮对抗性评审 R1–R14、N1–N7） |
| 撰写日期 | 2026-12-11 |
| 撰写人 | KSXC CLI（交叉评审整理）；Codex CLI 1.10.1（对抗性评审执行） |
| 委托人 | xingchen |
| 评审对象 | [REQ-0149 Spec v0.1→v0.4](../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md) · [Plan v0.1→v0.4](../plans/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-plan.md) · [REQ-0208 Spec v0.1→v0.4](../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md) · [Plan v0.1→v0.4](../plans/lucy-20261211-large-table-query-guard-and-source-isolation-plan.md) |
| 证据等级 | 静态只读代码核对（未跑 Docker、未跑真实 MCP、未执行 UAT）。本记录不把静态结论冒充运行时证据。 |
| 输出位置 | `docs/reviews/2026-12-11-req0149-req0208-final-review.md` |

## 1. 结论

| 需求 | v0.1 结论 | v0.2 处置 | 当前阶段建议 |
|---|---|---|---|
| `REQ-0149` | **BLOCK**（静态交叉评审）：D1 覆盖面不足、D2 数据来源不存在、D3 字段与真实合同不符、D4 鉴权与审计语义不可实现 | F1–F7 回写 v0.2；R1–R4 回写 v0.3；N1–N7 回写 v0.4；第 4 轮定向复核通过 | **S2｜v1.0 终稿已确权**（2026-12-12）；未获开发授权 |
| `REQ-0208` | **BLOCK**（静态交叉评审）：D3 与既有 P1-82 按连接容量重复、D1 配置落点未验证、D4 状态无界 | G1–G7 回写 v0.2；R5–R6 回写 v0.3；N1–N7 回写 v0.4；第 4 轮定向复核通过 | **S2｜v1.0 终稿已确权**（2026-12-12）；未获开发授权 |

**本记录不自行构成终稿确权。** 按 [DEVELOPMENT.md「功能闭口与发布取证」](../governance/DEVELOPMENT.md#功能闭口与发布取证)，终稿确权＝Codex CLI 终审，或无 Codex 时委托人明示确权。本轮由 KSXC CLI 做静态交叉评审；委托人确认后，才可把 Spec／Plan 阶段推进到 `S2`，再按 [开发授权申请](2026-12-11-req0149-req0208-authorization-request.md) 推进 `S3`。

## 2. 评审方法

1. 对照真实代码核对 Spec 的文件、类型、字段、错误码与调用链，而不是只看文档自述。
2. 逐条检查：主路径可用性、fail-closed、单一事实源、用户画像影响、导航 IA、Docker／夹具档位、UAT 可执行性。
3. 只做只读核对；未修改运行代码，未启动容器，未执行 UAT。

## 3. REQ-0149 评审发现

| # | 级别 | 发现 | 代码证据 | 处置（v0.2） |
|---|---|---|---|---|
| F1 | BLOCKER | v0.1 D1 声称“与上传路径既有校验对齐”，但既有上传校验只检查 YAML **顶层** `grain/measures/segments`；真实泄漏面在 `tables[*]` 条目内，仅对齐顶层会漏掉 P0-1 的度量。 | `webui/server/catalog-assets.ts` 的 `parseManifestUncachedAsync` 只对 `root` 做 `hasOwnProperty`；`webui/server/semantic-assets.ts` 的 `classifyYaml` 只识别 `tables` 形状，不检查条目键。 | 已改为“顶层＋`tables[*]` 条目”统一 helper，上传与正式发布共用；SC-01 增加条目级用例与两路径同码断言。 |
| F2 | BLOCKER | v0.1 D2 要求返回 `expectedDigest`、`ktxActualDigest`、`ktxConfigUpdatedAt`、`lastRetryAt`、`lastRetryError`，但门禁文件只存 `{releaseId, armedAt}`；这些字段没有事实来源。 | `webui/server/semantic-execution-settle.ts` 的 `StaleStore` 类型；`retrySemanticExecution` 只把失败细节写进 release 记录。 | v0.2 写死数据来源：门禁文件只读 `releaseId/armedAt`，重试字段读 release 记录，digest 从 `readReloadState` 与 `readKtxYamlDigest` 对账；SC-02 按此断言。 |
| F3 | HIGH | v0.1 D2 未定义门禁文件损坏时的行为；现行 `readStaleStore` 捕获所有异常并返回空 store，诊断接口会误报“0 条 stale / 健康”。 | `readStaleStore` 的 `catch { staleCache = { version: 1, sources: {} } }`。 | v0.2 新增 `stale_store_unreadable` 与 `summary.degraded=true`；SC-02 增加损坏文件负例。 |
| F4 | HIGH | v0.1 D3 使用 `verification.state === "verified"`，但 reload 路由返回的是 `McpRuntimeReloadResult`：`reloadStatus`、`configVerification`、`requestedDigest`、`actualDigest`；`verification.state` 属于另一类型，路由层不存在。 | `webui/server/admin/mcp-runtime-reload.ts` 的类型与 `webui/server/admin/mcp-runtime.ts` 的 reload 路由。 | v0.2 改为三条件（`succeeded`＋`verified`＋digest 相等），并列出 `failed/unverified/already_running/unsupported` 的禁止清除分支；SC-03 同步。 |
| F5 | HIGH | v0.1 D3 说“仅针对本轮 digest 对齐的源表”，但门禁文件没有每源期望 digest，无法计算“对齐”。 | 同 F2。 | v0.2 改为按 `releaseId` 去重后重跑 `retrySemanticExecution`，由重试函数重新从盘面读接受口径并比对；不再假装有 per-source digest。 |
| F6 | HIGH | v0.1 D4 要求“先落审计或回滚”，但 `recordConfigChange` 是 best-effort（调用点普遍 `.catch()` 后继续），不能承担事务语义；且无“清除失败补写 failed 审计”的路径。 | `semantic-execution-settle.ts` 的审计调用；`webui/server/admin/audit.ts`。 | v0.2 定义 intent→clear→cleared/failed 两阶段，审计抛错即拒绝清除；SC-05 增加审计失败与清除失败断言。 |
| F7 | MEDIUM | v0.1 D2／D4 写“仅 Admin/Ops”，但现行执行层重载是 Owner-only；仓库没有可复用的 `requireAdmin` 通用门禁。 | `webui/server/auth/guard.ts` 只有 `requireOwner`／`requireOwnerForOps`；`webui/server/admin/mcp-runtime.ts` 使用 `requireOwner`。 | v0.2 收紧为 Owner：只读状态用 `requireOwnerForOps`（open 模式放行），受控逃生用 `requireOwner`；若确需 Ops 只读，另开访问治理变更，不在本条夹带。 |

### 3.1 REQ-0149 残余风险（需委托人知悉）

- `force_clear` 的 `acknowledgeRisk` 是“知情放行”，不是“已修复”；审计必须能区分 `reverified`／`force_cleared`。
- 5s 联动预算可能与 reload 路由自身的 60s 截止时间竞争；实现时须取 `min(5000, remainingDeadline)`，超时只记录、不改变 reload 结果。
- Owner-only 会让 Ops 画像的“单一诊断 API 自助排障”降级为“Owner 代查”；若委托人不接受，需要单独批准 Ops 只读角色与访问治理变更。

## 4. REQ-0208 评审发现

| # | 级别 | 发现 | 代码证据 | 处置（v0.2） |
|---|---|---|---|---|
| G1 | BLOCKER | v0.1 D3 声称“未按 connection 维度隔离”，并计划新增 `ConnectionBulkhead`＋`LUCY_PER_CONNECTION_MAX_CONCURRENCY`＋`source_bulkhead_saturated`。事实是 P1-82 已有 `connection` 作用域、`LUCY_MCP_CONNECTION_MAX_INFLIGHT`、`agent < connection <= global` 不变量，`lucy_query` 也已传 `connectionId`。新增第二套会双重计数、双释放路径、双事实源。 | `webui/server/runtime/mcp-execution-capacity.ts` 的 `CapacityScopeName`／`tryAcquire`；`webui/server/proxy/mcp-proxy.ts` 的容量准入。 | v0.2 改为复用既有协调器，只增加 `ktx.yaml` 连接级 `mcp_capacity.max_inflight` 覆写；对外稳定码保持 `question_budget_concurrency_exceeded`，`source_bulkhead_saturated` 降为审计别名；SC-04 增加“不得出现第二套计数”。 |
| G2 | BLOCKER | v0.1 D1 把 `query_guard` 写进语义 overlay 源定义。overlay 由上游 KTX 解析，未知顶层键是否被接受未验证；Lucy 的 `sanitizeSemanticSourceYaml` 也不会剥离未知根键，若 KTX 严格校验会直接破坏发布。 | `webui/server/semantic-overlay-sanitize.ts` 只剥离列级 `pk/nullable`；overlay 原样进入 KTX。 | v0.2 把配置落到 `ktx.yaml` 连接级（与既有 `partition_guard` 同层），支持源级覆写；明确“不把新字段写进 overlay”；SC-01 增加非法配置 fail-closed。 |
| G3 | HIGH | v0.1 D2 未定义 filters 的解析口径；`lucy_query` 的 filters 可能是数组、JSON 字符串、`field/op/value(s)` 或表达式，且行策略／明细改写会改变最终过滤。只校验“显式 filters”若不写死阶段，会在改写后误判。 | `webui/server/proxy/partition-guard.ts` 已有 `field/op/value(s)` 归一化与 `unknown` 保守分支；`mcp-proxy.ts` 的明细／分区披露使用改写前 filters。 | v0.2 明确“原始用户 filters、改写之前”，复用 `partition-guard` 归一化；不可解析一律保守拒绝；SC-02 增加字符串／表达式负例。 |
| G4 | HIGH | v0.1 D4 未给熔断状态表设上界；`connectionId` 来自用户参数，随机值可让 Map 无限增长；半开探测也未定义单飞。 | 容量协调器的 `connections` Map 按 `connectionId` 增长；无熔断器实现。 | v0.2 增加 LRU ≤ 256、TTL 10 分钟、半开单飞；SC-05 增加随机 `connectionId` 洪泛与状态有界断言。 |
| G5 | MEDIUM | v0.1 第一性原理写“默认单连接并发上限 = `max(2, floor(global*0.5))`”，会改变所有既有部署的行为，并与 `agent < connection <= global` 的现行默认（32/48）冲突；D1 又说护栏默认 `off`，两处默认不一致。 | `DEFAULT_CAPACITY_LIMITS = { token: 8, agent: 16, connection: 32, global: 48 }`。 | v0.2 改为沿用既有默认 32，只有显式 `mcp_capacity.max_inflight` 才改变；SC-04 断言覆写生效且未配置连接行为不变。 |
| G6 | MEDIUM | v0.1 未定义“上游超时／aborted”的识别边界（HTTP 5xx？JSON-RPC error？`AbortError`？），也未定义半开成功判据；实现容易把业务错或 ACL 拒绝计入熔断。 | 代理已有上游错误分类与 `aborted` 处理，但未收敛为单一函数。 | v0.2 要求复用现有分类，明确只统计超时／连接中断／网络断开；SC-05 增加业务错／ACL／护栏拒绝不触发熔断。 |
| G7 | MEDIUM | v0.1 P4 画像写“前置收敛 129 次超时”，但该护栏只证明“过滤列存在”，不能证明过滤有选择性（`dt > '1970-01-01'` 也会通过）。 | 设计语义如此。 | v0.2 在 D2 与画像节明确“存在性护栏，不是选择性护栏”；收益表述不得超出该边界。 |

### 4.1 REQ-0208 残余风险（需委托人知悉）

- 连接级 `mcp_capacity.max_inflight` 是**行为变更**：未配置连接保持现状，配置后该连接的并发上限会下降；需要灰度与回滚说明。
- 熔断器是新增内存态；进程重启即清空，不跨副本，符合当前单实例边界，但不得被解读为 HA 能力。
- `query_guard` 只覆盖 `lucy_query`；`lucy_read_source` 只透出元数据，不拦截。若委托人要求元数据工具也拦截，需要另立合同。

## 5. 评审检查表

| 检查项 | REQ-0149 | REQ-0208 |
|---|---|---|
| 主路径可用性（合法用户仍可用） | 通过：正常源零额外开销；未验证语义仍 fail-closed | 通过：未配置表行为不变；`warn` 不改结果；`require` 有明确自愈指引 |
| fail-closed | 通过：门禁文件损坏、未知 release、审计失败均有明确失败态 | 通过：非法配置拒绝保存；不可解析 filters 保守拒绝 |
| 单一事实源 | 通过：门禁文件＋release 记录职责分离 | 通过：复用 `McpExecutionCapacity`，不新增第二套计数 |
| 用户画像 | P1／P3／P4 `↑`，P2 `＝`；Ops 自助受 Owner-only 限制已披露 | P1／P3／P4 `↑`，P2 `＝`；收益边界已收窄 |
| 导航 IA | 无变更 | 无变更 |
| Docker／夹具 | `lean` 足够 | `lean`＋双源慢源／故障源足够 |
| 浏览器验证 | 不适用（无 WebUI 面） | 不适用（纯 MCP 数据面） |
| UAT 可执行性 | 套件已登记，SC 可映射 | 套件已登记，SC 可映射 |

## 6. 下一步门禁

1. 委托人确认本评审记录与 v0.2-draft：将两份 Spec／Plan 推进到 `S2`（终稿已确权）。
2. 委托人按 [开发授权申请](2026-12-11-req0149-req0208-authorization-request.md) 明示开发授权：推进到 `S3`，允许改运行代码。
3. 开发落地后按 UAT 套件执行 Day-0，再进入长周期；UAT 通过前不得写 `S5`。
4. `REQ-0247` 现场取证并行，不阻塞上述两条。

## 7. 声明

- 本记录是**终稿确权评审材料**，不是终稿确权本身，也不是开发授权。
- 静态评审不替代运行时证据；UAT 未执行前不得主张功能合同收口。
- 功能合同收口 ≠ UAT 整套无缺口 ≠ 可上线。

## 8. Codex CLI 对抗性评审（第 1 轮）

| 项 | 内容 |
|---|---|
| 执行器 | KSXC standalone Codex CLI 1.10.1（`codex exec`，只读沙箱，`approval_policy="never"`） |
| 模型 / 会话 | `glm-5.3-flash`；session `01a265bd-77f2-7071-b5fb-bda8e1fb47ba` |
| 输入 | 两份 Spec/Plan v0.2-draft、需求正文、本评审记录 |
| 裁决 | **CONDITIONAL PASS**：方向成立，但存在 6 项 HIGH，当前 v0.2 **不可终稿确权** |
| 处置 | R1–R14 已回写 v0.3-draft；待第 2 轮复核 |

### 8.1 第 1 轮发现与处置

| # | 级别 | 发现 | 处置（v0.3） |
|---|---|---|---|
| R1 | HIGH | REQ-0149 D2 引用 `readReloadState` 不存在的 `verifiedDigest`/`requestedDigest`；`ktxConfigUpdatedAt` 无事实来源 | 改为 `verification.digest`（仅 verified 可信）与 `verification.checkedAt`；删除对 KTX `config.updatedAt` 的虚构；SC-02/SEG-02 同步 |
| R2 | HIGH | 门禁文件损坏时 `readStaleStore` 用空 store 覆盖既有快照并永久缓存，热路径 fail-open | D2 增加热路径裁决：保留最后一次成功快照、无快照时写 degraded 审计；SC-02/SEG-02 增加损坏负例 |
| R3 | HIGH | `settlementInFlight = true` 后首个 `updateReleaseRecord` 在 try 外，置位失败会永久卡死所有重试 | Plan Task 3 增列「置位与首个 updateReleaseRecord 纳入同一 try/finally」；SC-03 增加该路径单测 |
| R4 | HIGH | stale store 读-改-写无互斥，`force_clear` 与并发 arm 交错可抹掉新武装源或造成缓存/盘面不一致 | D4 增加模块级串行队列；SC-05 增加并发交错负例 |
| R5 | HIGH | UAT LTG-04 用 `max_inflight=1`，违反 `agent < connectionLimit`（agent 默认 16），用例不可执行 | LTG-04 改为 `LUCY_MCP_AGENT_MAX_INFLIGHT=1`＋`max_inflight=2`，并补 `max_inflight <= agent` 拒绝保存步骤 |
| R6 | HIGH | `ktx.yaml` 写后跨进程刷新机制未定义，LTG-04 写配置后立即断言会 flaky | D3 写死 `fs.watch`＋5s TTL mtime stat（只 stat 不解析），最大生效延迟 5s；LTG-04 增加等待 |
| R7 | MEDIUM | Plan Task 1 函数/文件归属错位；`SemanticAssetErrorCode` 不含 `OVERLAY_FIELD_IN_MANIFEST` | 修正为 `semantic-assets.ts` 的 `classifyYaml`/`validateSemanticAssets` 与 `catalog-assets.ts` 的 `parseManifestUncachedAsync`；增列扩枚举；以 `classification.kind` 判定 |
| R8 | MEDIUM | 审计两阶段未写 `writeStatus=pending` 与 `updateConfigChangeStatus` 终态，易触发 idempotency 去重 | D4 写死 pending→committed/failed 终态；SC-05 断言终态行 |
| R9 | MEDIUM | 联动重核实际只能异步，伪代码保留同步表述且无轮询/异常吞噬 | D3 改为仅异步＋linkage 标记＋轮询上限＋异常吞噬；SEG-03 同步 |
| R10 | MEDIUM | reverify 对不存在 release 无响应结构；`unknown` 无负例 | D4 定义逐源 outcome；SEG-02/SEG-04 补 `release_missing`/`unknown` |
| R11 | MEDIUM | REQ-0208 豁免「成功返回结构不变」与新增 `queryGuard` 字段冲突 | 改为「既有字段语义不变，新增可选 queryGuard，未配置时快照一致」 |
| R12 | MEDIUM | guard 相对熔断/舱壁顺序未定义；deny 预算退账未要求 | D2 固定 guard→熔断→舱壁；要求对称退账；SC-02 增加预算不扣断言 |
| R13 | MEDIUM | 熔断错误分类无单一函数；半开成功判据未定义 | D4 要求先收敛五类分类矩阵；半开收到完整响应即成功；Plan Task 3 增列子任务 |
| R14 | MEDIUM | open 模式下 `local-admin` 即 Owner，SEG-05.1 的 403 需 auth=required 前提 | SEG-R0 声明 auth=required；Spec 改为「不做 open 特判」 |

### 8.2 第 1 轮残余风险

- `ktxConfigUpdatedAt` 的可获得性未证实；v0.3 已降级为 `ktxVerifiedAt`，不再声称等于 KTX daemon 时间戳。
- stale 缓存与盘面存在写盘失败窗口；v0.3 以「保留最后一次成功快照＋degraded 审计」兜底，未把写盘失败伪装成成功。
- stale 源对应 release 状态落盘失败时，reverify 可能被 `not_failed` 挡死，仅 `force_clear` 兜底；该依赖链已在 D4 披露。
- `query_guard` 对 `lucy_explain_query` 是否拦截未定义；当前只覆盖 `lucy_query`。
- ktx.yaml 私有键的 KTX 兼容性以 `partition_guard` 先例推断，未做 KTX 版本回归清单。

### 8.3 第 2 轮复核

第 2 轮对 v0.3-draft 复核，裁决 **CONDITIONAL PASS**：R1–R14 在 Spec／Plan 层基本闭合，但新增 1 项 HIGH 与若干内部矛盾。

| # | 级别 | 发现 | 处置（v0.4） |
|---|---|---|---|
| N1 | HIGH | SC-04／LTG-04 用 `agent=1`＋单身份发 3 条，`capacityScope=connection` 数学上不可达（agent 检查必先于 connection 饱和）；源 B「同窗 100% 成功」也因同一 agent 槽被占而不可达 | SC-04／LTG-04 改为 3 个独立 MCP 身份 A1／A2／A3：A1、A2 各占 1 槽填满 connection=2，A1 第 3 条命中 connection scope，A3 向源 B 合法查询 |
| N2 | MEDIUM | D2 reasonCode 映射倒置（`!verified` 归入 `ktx_config_digest_lag`，而 SEG-02 期望 `reload_unverified`）；`reload_unverified` 仅在 else 分支可达；suite 写「4 种」vs SC-02「6 种」 | D2 扩为 7 个码并固定优先级（新增 `stale_clear_failed`）；SC-02／SEG-02 统一为 7 类现场 |
| N3 | MEDIUM | Spec D2「连接舱壁→全局/Agent 舱壁」＋Plan「逆序释放」与真实单租约原子 `tryAcquire`、Spec D3「不新增第二套释放路径」三方矛盾 | 统一为「guard → 熔断 → 单次 `tryAcquire` → 单租约释放」；删除逆序释放表述；`capacityScope` 以首个饱和作用域为准 |
| N4 | MEDIUM | D4「open 部署本机即 Owner」与 `requireOwner` 实际行为不符；degraded 审计未定义节流 | D4 改为 open 模式按既有 Owner 路由返回 400 `AUTH_NOT_CONFIGURED`；degraded 审计每进程每 5 分钟最多一条并按 sourceKey 去重 |
| N5 | LOW | UAT cases 版本滞后、残留 `verifiedDigest`；backlog／scope／授权申请版本未同步 | 全部同步为 v0.4-draft；SEG-02 改用 `verification.digest` |
| N6 | LOW | D1 伪代码用 `isSchemaManifestPath` 路径判定，与「内容分类」裁决矛盾 | 改为 `file.classification.kind === "schemaManifest"` |
| N7 | LOW | `retrySemanticExecution` 的 `not_failed` 无 outcome 映射；「release 非 failed 仅 force_clear 兜底」依赖链丢失 | D4 补 `not_failed → still_gated` 与依赖链披露；SEG-04 增加该臂 |

### 8.4 第 3 轮复核

第 3 轮对 v0.4-draft 做最后一轮增量复核，裁决 **CONDITIONAL PASS**：N2–N7 全部 CLOSED；N1 **未闭合（HIGH）**——v0.4 把 connection-scope 探测仍派给 A1，而 A1 在 `agent=1` 下已占满自身 agent 槽，`tryAcquire` 按 token→agent→connection→global 顺序返回首个饱和作用域，A1 的探测必然得到 `capacityScope=agent`，断言 `capacityScope=connection` 数学上不可达；探测必须由具备 agent 余量的 A3 发出。

### 8.5 第 3 轮后订正（已由第 4 轮定向复核确认）

因 3 轮授权已用尽，未再启动第 4 轮。已按第 3 轮给出的最小事实订正回写：

- `REQ-0208` SC-04 与 UAT LTG-04：探测改由 **A3** 发出（A3 的 agent 槽尚未占用），A1／A2 只负责占满 connection=2；后续 A3 向源 B 的合法查询不受影响（被拒探测不占槽）。
- Plan Task 2 的旧顺序表述与退账函数名同步为「guard → 熔断 → 单次 `tryAcquire` → 单租约释放」与 `refundQueryAdmission`（`lucy_query` 主池）。

该订正已由委托人授权的第 4 轮定向复核确认（见 §8.6），两条已于 2026-12-12 推进到 **S2｜v1.0 终稿已确权**；开发授权（S3）仍未获得。

### 8.6 第 4 轮定向复核（N1 闭合）

| 项 | 内容 |
|---|---|
| 执行器 | KSXC standalone Codex CLI 1.10.1（`codex exec`，只读沙箱） |
| 模型 / 会话 | `glm-5.3-flash`；session `01a265ee-1852-74a0-852a-04a6a5ba6f0e` |
| 输入 | REQ-0208 SC-04、LTG-04、`mcp-execution-capacity.ts`、`mcp-proxy.ts` |
| 裁决 | **PASS**：N1 CLOSED；无 BLOCKER/HIGH；**可终稿确权** |
| 证据 | `tryAcquire` 按 token→agent→connection→global 返回首个饱和作用域；agent 计数按 `request.agentId` 独立（`mcp-execution-capacity.ts`）；代理以 `identity.userId` 作 agentId（`mcp-proxy.ts:10438-10443`）。A1／A2 各占自身 agent 槽（1≥1）→ 其探测命中 `capacityScope=agent`；A3 agent active=0<1 通过 agent 检查，源 A 连接计数=2≥覆写限值 2 → 返回 `capacityScope=connection`，经 `_meta.lucy.capacityScope` 透出。被拒探测不 bump 任何计数，A3 随后向源 B 的查询可正常放行。断言可达，文档自洽。 |
