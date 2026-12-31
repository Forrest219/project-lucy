# REQ-0286 升级后多源明细恢复与就绪状态校准 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.3 |
| 修订日期 | 2026-12-30 |
| 稳定 ID | REQ-0286 |
| 台账号 | 无 |
| 目标版本 | [v0.45.1 增补](../backlog/README.md#p0-0451) · P0 · LUCY-027 |
| 阶段 | S5 |
| 状态 | S5｜v1.3 功能合同已收口（隔离 Docker lean + 真实前台 Chrome + mip local PASS WITH FINDINGS；≠ 可上线） |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2～4 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AR-02 · AR-05 |
| 设计章节 | [状态呈现](../../webui/docs/design-system/16-patterns-states.md) · [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1 并定稿。本轮开发授权已获得，含代码修复、验证与 CI，按实测逐项推进至 S5。未授权出包或生产部署。 |
| 终稿确权 | [四项终审与确认依据](../reviews/2026-12-30-v0451-contract-review.md) |
| 关联 | [需求正文](../backlog/entries/REQ-0286-upgrade-restart-detail-readiness-self-check.md) · [Plan](../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) |
| 验收 | [套件](../qa/uat/suites/upgrade-restart-detail-readiness/suite.md) · [用例](../qa/uat/suites/upgrade-restart-detail-readiness/cases.md#upgrade-0451) · [夹具](../qa/uat/suites/upgrade-restart-detail-readiness/fixtures.md#upgrade-0451) · [v1.3 跑次](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-30-req0286-v13-s5/report.md) · [S5 收口](../reviews/2026-12-30-req0286-v13-s5-closure.md) · v1.3 · URD-R0、01～10 + URD-11～13 · PASS WITH FINDINGS |
| 历史判定 | v1.2 · v0.44.1 · S5，原 URD-R0、01～10 PASS，历史浏览器及复测报告保留 |
| 原版撰写人 | Gemini Agent |
| 原版材料 | 见主干原版合同及其历史修订。 |
| 输出位置 | `docs/specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md` |
| 关联合同 | [REQ-0212](lucy-20261218-detail-query-sync-index-guidance-spec.md)（纯明细 MCP 回执与 WebUI 同步横幅） · [REQ-0225](lucy-20261209-publish-authority-observability-and-recovery-spec.md)（发布权威基线保护与只读 API） · [REQ-0235](lucy-20261210-req0235-semantic-generation-observability-fix-spec.md)（reload 验证后摘要戳对齐与 D2 内部异常） · [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)（统一失败信封） · [REQ-0209](../backlog/entries/REQ-0209-service-level-observability.md)（服务级可观测） |

## 产品取舍

任务：升级、索引同步及重启后，获授权用户能以原参数读到真实明细。管理员能识别阻塞所在阶段并执行正确恢复动作。

取舍：本条统筹原请求验收。0308、0309 分别约束连接选项与就绪快照，0236、0255 约束 Hive 和 Doris 路由，0299 约束重复行。0363 的逐源确认只证明装载，不能代替真实执行。

可验证结果：全部合成请求和独立对照逐源通过。若某组原配置非法，保留原拒绝，单列治理纠正后的原请求复测。缺配置等价证明或缺任一组恢复证据时阻断。

<a id="upgrade-0451"></a>

## v0.45.1 增量 · LUCY-027

已发布、连接已加载和真实明细成功是三个不同事实。分别验证配置、真实行粒度、分区和执行结果。

本次沿用原需求和套件。下文旧版日期、版本、授权、跑次和排期仅作历史记录，未变的功能、约束与负控继续执行。当前范围以本节及头表为准。URD-R0、01～10 与 URD-11～13 均须在同一候选验收，旧版通过不能抵扣；单项失败即阻断升级。

- **SC-11 定位与合法恢复**。同一身份先查发布权威和字段暴露，再验证路由、连接配置与真实行粒度，分别记录首次失败阶段、原因、直读和上游派发状态。管理员可见受控枚举，未知键保持 unknown。禁止猜测时区、透传任意驱动参数或降低 TLS 校验。配置取证仅用类型、受控选项类别和一致性结论。首次读与派发前复读不一致或不可读均拒绝，重新获取稳定快照后由原身份显式重试。原参数包含相同来源、列、筛选、顺序及限制。
- **SC-12 真实行与恢复**。分别验证原生 MySQL、分区 Hive、Doris 路由。沿既有授权、覆盖、粒度与执行代证明，不因可聚合就放行明细，禁止用 GROUP BY 或 DISTINCT 合并物理重复行。配置或证明不受支持时必须说明可执行的治理步骤，不能把保护拒绝算作合法恢复。治理人员修正后须按同条件重新授权校验并返回正确行集。已发出或未知结果禁止自动补发。
- **SC-13 只读诊断**。保留原 detailReadiness 三态及 detailImpact 的发布保护含义，零阻塞只能说明已知发布阻塞数。当前执行代未观测、配置拒绝和已核实可用分开解释。历史 verification 附时间与代际，代际不可证时只标历史。当前执行未核验时按既有未核验规则显示，不能复用历史成功。发布就绪也不得显示全源直读承诺。自检不新增查库、同步或写入。执行失败从受限审计读取，不让公开健康接口泄露连接名或原始错误。
- **管理端补充**。沿用 /overview 的轻提示及 /publish/history 诊断卡，§2.3 两个含“明细可用”的标题改为“执行层连接待核验”和“执行层待重载校验”，仅对本代有成功证据的来源提示已验证。原位置、加载态、折叠、权限和操作确认不变。无执行观测提示“尚未核验”，接口异常保留错误态。已定位连接配置错误应指向管理员核查配置，不提示反复同步索引。仅在受限诊断卡按当前发布代、来源与连接配置同一快照有界记录最近可信终态，恢复成功清除旧拒绝，换代或身份不明回到未核验，跨代晚到结果不得覆盖。

### 增量判定流程

```text
publication = readExistingReadinessSnapshot()
observation = currentExecutionEvidenceOrUnknown()
render(publication, observation, historicalVerification)  # 不主动查询
onDetail: authorizeAndCheckGeneration(); verifyRouteAndConfig()
if !canProveTrueRowsOrCurrentConfig: stopBeforeDispatch()
else: recheckGrantAndFence(); executeOncePreservingDuplicates()
```

**验收映射**　SC-11～13 依次对应 [URD-11～13](../qa/uat/suites/upgrade-restart-detail-readiness/cases.md#upgrade-0451)。`mip local`（本条 S5 收口采用真实前台/API 分列计时 + 10 轮交替局部 MCP 对照计时，并关联 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)；正式发布档 `UAT-MIP` 与跨多引擎整版同卷升级回退归 `v0.45.1` 发布取证，不阻断单条 Spec 推进 S5）。

## 闭口层级

- 层级：功能合同
- 本条承诺：在**绝不放宽 `REQ-0183` fail-closed 契约、绝不引入后台静默自动 reindex 或启动期偷改基线**的前提下，补齐升级/重启后明细主路径的就绪观测与恢复闭环：① 启动（含升级重启）或人工触发时执行**只读**明细就绪自检，统一核验发布权威与执行层重载状态；② 统一 `runtime-status` / 健康端点 / `publish-authority` 的状态解释，明确区分「聚合可用 vs 明细受限」、`reload_required` 原因、已加载/配置连接数及验证时间戳陈旧原因；③ 按委托人 D1 裁定保留零变更重索引（`updated=0`）推进基线代次，但在 API 响应、发布历史与 WebUI 显式标注「已重新确认代次；无内容变更」，并冻结确认完成后的健康态与 `verificationCheckedAt`/`reloadFinishedAt` 刷新语义；④ 与 `REQ-0212` 共享同一 `publish-authority` 事实源与 `detail_reason` 白名单，不在 WebUI 或服务端建立第二套状态口径。
- 本条出口：新增 SC-11～13 及 URD-11～13，与以下基线同验。SC-01–SC-07（v1.1 已于 2026-12-20 Wave 1/2 UAT PASS）；SC-08–SC-10（v1.2 热修出口，须含单测与真实前台浏览器＋即时计时验收）。
- 不在本条出口：放宽 `field_exposure_unavailable` fail-closed 拦截或修改 ACL／字段暴露／行策略；查询期或启动期自动触发 reindex 或改写基线（2026-12-09 裁定永久禁止）；MCP 侧 `lucy_query`/`lucy_explain_query` 的四类子码文案与穷举映射表本身（归 `REQ-0212` 持有，本条只消费同一白名单）；`REQ-0228` ops 只读 MCP 探针；生产客户现场操作。
- 上线关系：本条收口不表示可上线。

## 1. 背景与现场事实

2026-12-18 现场复测 QA–043–B6EE54B1（Lucy 0.43.0，KTX 0.16.0，`b6ee54b1f43b343508853f4d3607d60f35bddfd6`）记录了两类强耦合的运维与主路径断点：

1. **升级/重启后明细无声受阻且零变更重索引语义隐晦**：
   - 升级重启后（进程 uptime ~246s），三张 Hive 表、订单、员工、获客的无度量纯明细查询均在查库前被 `field_exposure_unavailable` 拦截，同表带度量汇总正常；此时待发布文件数为 0、`baselineState=ready`、`baselineGeneration=120`。
   - 人工执行 `POST /api/semantic-assets/reindex` 后，日志显示扫描 3,444、更新 0、删除 0、退出码 0，基线代次由 `120 → 121`，随后五张样表纯明细全部恢复；但响应与发布历史未显式说明「无内容变更但已重新确认代次」，造成运维与治理方困惑。
2. **健康端点与发布权威状态分裂、验证时间陈旧**：
   - 15:06 同步完成且明细已恢复后，健康端点仍报 `reload_required`，`verificationCheckedAt` 与 `reloadFinishedAt` 仍停留在 `2026-12-14T08:28:12Z`；健康响应列出 5 个已加载连接、8 个未知连接（而 12-14 记录为 14 个已加载），未能向管理员说明 `reload_required` 的原因、与明细拦截/恢复的关系以及为何验证时间未刷新。

## 2. 功能合同

### 2.1 升级/重启只读明细就绪自检（冻结）

1. **触发时机（只读，零写入副作用）**：
   - 进程启动完成初始化后自动运行一次只读自检（异步非阻塞、不阻塞进程存活探针，不修改任何磁盘基线、不触发 reindex、不触碰下游数据库查询）。
   - 支持管理员（`owner｜operator`）或既有只读诊断接口显式触发重新检测（`GET /api/semantic-assets/publish-authority` 扩展只读摘要字段或独立只读探针 `GET /api/semantic-assets/detail-readiness`，具体路径以单一事实源复用为准，不建立第二套计算逻辑）。
2. **只读自检判定输入与输出（冻结，与 `REQ-0212` 共享同一事实源）**：
   - **唯一事实源**：复用 `webui/server/publish-authority.ts` 权威评估与 `webui/server/proxy/detail-grain.ts` 的 9 个实际 stage（`source_unresolved`、`proof_not_proven`、`generation_mismatch`、`admission_denied`、`view_current_check`、`view_stale`、`manifest_absent`、`physical_table_mismatch`、`published_content_unavailable`），以及执行层重载就绪观测态（已加载连接数、配置连接数、未知连接数、`reloadStatus`、`verificationCheckedAt`、`reloadFinishedAt`）。
   - **机器可读输出（脱敏，零磁盘路径/内部密钥/未授权对象名）**：
     - `detailReadiness`: `"ready" | "protected_blocked" | "degraded_unverified"`
     - `detailImpact`: `{ aggregateAvailable: boolean, detailBlockedSourcesCount: number, blockedReasonCodes: DetailReason[] }`（`DetailReason` 严格复用 `REQ-0212` §2.2 白名单，不发明第二套子码）
     - `publishAuthoritySummary`: `{ baselineState, baselineGeneration, servingGeneration, proofState, proofReason?, recoveryOpen: boolean }`
     - `executionReloadSummary`: `{ status: "ready" | "reload_required" | "unverified", configuredConnections: number, loadedConnections: number, unknownConnections: number, reloadReasonCode: string, verificationCheckedAt: string | null, reloadFinishedAt: string | null, timestampStale: boolean, staleReason?: string }`
     - `selfCheckCheckedAt`: ISO-8601 UTC 时间戳（每次只读自检刷新，与历史 `reloadFinishedAt` 明确区分）
     - `recommendedAction`: `"none" | "close_recovery_first" | "reconfirm_generation_via_reindex" | "trigger_execution_reload_verify" | "inspect_integrity_error"`
3. **禁止行为（红线）**：
   - 自检过程**绝对禁止**自动调用 `reindex`、修改 `baselineGeneration`、清除 `recovery_open` 标记或放宽 `REQ-0183` fail-closed 判定。
   - 若发布权威状态文件不可读或状态异常（如 `proofReason: "state_io_error"`），按 fail-closed 输出 `detailReadiness: "protected_blocked"`、`recommendedAction: "inspect_integrity_error"` 与脱敏 `staleReason`，不臆断为 `"ready"`、不给盲目同步按钮；仅当自检聚合过程自身抛出未预期异常时输出 `detailReadiness: "degraded_unverified"` 与脱敏错误码。

### 2.2 零变更重索引（`updated=0`）显式代次确认与健康时间戳刷新（委托人 D1 裁定，冻结）

1. **保留推进代次并显式化（D1）**：
   - 当管理员显式触发 `POST /api/semantic-assets/reindex` 且本次扫描结果为 `updated === 0 && deleted === 0` 时，**保留既有推进基线代次语义**（例如 `baselineGeneration: 120 → 121`），同时在以下三处显式输出结构化标记与中文说明：
     - **HTTP API 响应**：新增 `reconfirmationMode: "generation_reconfirmed_no_content_change"`（内容有变更时为 `"content_updated"`）与 `summaryMessage: "已重新确认代次；无内容变更"`（附 `previousGeneration` 与 `newGeneration`）；
     - **发布历史记录（publish history / audit record）**：持久记录 `reconfirmationMode`、`updatedCount: 0`、`deletedCount: 0`、`previousGeneration`、`newGeneration` 及明确中文摘要「已重新确认代次；无内容变更」，禁止在历史列表中仅显示“更新 0”而不说明代次确认意图；
     - **WebUI 完成提示与历史视图**：成功回执与发布历史行明确展示「已重新确认代次（代次 120 → 121）；无内容变更」。
2. **恢复完成后健康态与验证时间戳刷新语义（冻结）**：
   - **明确区分两类时间与状态，禁止静默停留在陈旧时间戳**：
     - 每次 `reindex` 成功完成（包括 `updated === 0` 的零变更代次确认）且通过 `REQ-0225` P6/P8 发布权威确认后，**必须立即刷新只读自检摘要**（更新 `selfCheckCheckedAt` 与 `publishAuthoritySummary`），并在执行层验证回调完成时同步刷新 `verificationCheckedAt`；
     - **若本次零变更重索引按 `REQ-0225` P8 未触发执行层 reload**（无度量/描述变化，仅重新确认发布权威与代次），健康端点不得伪造 `reloadFinishedAt`（保留上次真实 reload 完成时间），但**必须同步更新 `verificationCheckedAt`**（记录本次对当前代次与连接就绪态的重新核验时间），并显式输出 `executionReloadSummary.status` 与 `reloadReasonCode`：
       - 若全部配置连接已确认加载且代次一致 → `status: "ready"`，清除过期的 `reload_required`；
       - 若仍有连接处于 `unknown` 或尚未完成执行层重载（如重启后 8 个连接未加载）→ 保持 `status: "reload_required"`，并在 `reloadReasonCode` 与 `staleReason` 明确指出「存在未加载/未验证连接（已加载 X / 配置 Y，未知 Z），不影响已确认代次的明细发布权威或已加载来源查询，需执行层重载校验」，**禁止**继续呈现“原因不明的 `reload_required` + 数日前陈旧 `verificationCheckedAt`”。
     - 若管理员触发显式执行层重载校验且通过，同步刷新 `reloadFinishedAt` 与 `verificationCheckedAt`（衔接 `REQ-0235` D1）。
     - **时间戳合并与状态防粘滞约束（`v1.2` / `LUCY-041`）**：
       - 只读自检在合并进程内缓存（`runtimeState.executionHealth`）与实时只读探针（`readReloadState` / `peekExecutionProbe`）的 `reloadFinishedAt` 与 `verificationCheckedAt` 时，**必须取两者中更晚的有效 ISO-8601 时间戳**（`pickLatestIsoTimestamp(cached, probe)`，不可解析字符串视为 `null` 且不抛错），禁止旧缓存以空值合并（`??`）屏蔽真实重载后的最新时间戳。
       - 合并 `executionHealth.status` 时禁止以旧缓存 `"ready"` 覆盖实时探针返回的 `"reload_required"`（配置变更后须诚实暴露重载需求）。
       - **重载校验通过后的就绪判定（遵循 Spec 191 §5.4 不伪造单连接观测）**：当 `reloadState.activation === "active"` 且 `reloadState.verification.state === "verified"` 且 `staleConnections === 0`（例如 `owner` 刚通过内联重载校验并得到 `reloadStatus === "succeeded"`）时，`executionReloadSummary.status` 判为 `"ready"`，只读自检可将 `detailReadiness` 转为 `"ready"`（`recommendedAction: "none"`），同时**仍诚实展示** `loadedConnections / configuredConnections / unknownConnections`，严禁伪造未查询连接的观测记录。

### 2.3 健康端点、发布权威诊断与 WebUI 引导的一致解释（冻结）

1. **三处口径一致**：`runtime-status`（健康端点）、`GET /api/semantic-assets/publish-authority`（发布权威诊断）与 WebUI 管理侧横幅/状态卡消费同一只读聚合函数 `buildDetailReadinessReport()`，禁止各自拼接不同状态词。
2. **WebUI 展示分层、首页信息层级与权限边界（`v1.2` 修订）**：
   - **`degraded_unverified` 语义与视觉分流（保持 API 枚举兼容）**：
     - **执行层待核验/待重载**（`detailReadiness === "degraded_unverified"` 且 `recommendedAction === "trigger_execution_reload_verify"` 且 `publishAuthoritySummary.proofState === "proven"`）：禁止使用危险红框（`danger`），统一降级为**信息提示态（`info`）**；按实际原因诚实区分文案，**禁止**出现「发布权威或连接状态读取异常，已按 fail-closed 降级保护」字样：
       - `executionReloadSummary.unknownConnections > 0`（重启冷态）：标题为「执行层连接待核验」，说明发布权威已确认且已加载来源查询不受影响，仅存在重启后尚未观测到的连接；
       - `executionReloadSummary.unknownConnections === 0` 且 `executionReloadSummary.status === "reload_required"`（配置变更待重载）：标题为「执行层待重载校验」，说明配置变更尚未完成执行层重载核验，不影响已确认代次的发布权威。
     - **真正读取异常**（`recommendedAction === "inspect_integrity_error"` 或诊断接口不可达）：保持危险态（`danger`），展示脱敏诊断摘要与 `trace_id`，不给盲目同步按钮。
   - **首页 `/overview` 信息层级下沉（常态隐身、阻断才浮现、技术细节下沉）**：
     - `ready` 态：首页 `/overview` **不渲染**独立明细就绪自检卡（释放首屏空间）；完整自检卡保留在 `/publish/history`。
     - 重启冷态/执行层待核验：首页 `/overview` **不渲染**独立大卡或红框，且**不计入**「待处理事项」计数；在「系统状态（`ServiceHealthSummaryView`）」底部附单行轻量 `info` 摘要与「前往发布历史核验」跳转链接（固定 `data-testid="overview-detail-readiness-cold-hint"`），完整卡片与重载操作保留在 `/publish/history`。
     - 真正阻断或读取异常（`protected_blocked` 或 `inspect_integrity_error`）：渲染位置**下移至全局「系统状态（`ServiceHealthSummaryView`）」之下、紧贴「待处理事项」顶部**（不得压在「系统状态」之上）；默认折叠基线/服务代次与三类英文时间戳（提供「查看诊断详情」展开），首屏仅保留「影响范围（聚合可用、纯明细受限）+ 唯一恢复按钮」。
   - **动作按钮与精确 RBAC 边界**：
     - `reconfirm_generation_via_reindex`：对 `owner｜operator` 展示「重新确认代次并同步索引」按钮（复用 `REQ-0212` 全局确认弹窗与 `pendingDigest` 校验，待发布为 0 时明确告知将推进基线代次且无内容变更）。
     - `close_recovery_first`（`recovery_open`）：**禁止展示一键同步按钮**，仅引导先完成/关闭挂起的恢复流程。
     - `trigger_execution_reload_verify`：对齐服务端 `POST /api/admin/mcp-runtime/reload` 的 `requireOwner` 约束（`webui/server/admin/mcp-runtime.ts:735`），**仅对 `owner` 展示**「执行层重载校验」内联按钮（点击经就地确认面板后调用重载接口；前端**必须**校验响应体 `data.reloadStatus === "succeeded"` 方可判定成功并自动执行一次只读自检回显结果；对 `reloadStatus` 为 `"failed"` / `"unsupported"` 或 HTTP `400 AUTH_NOT_CONFIGURED` / `403` 就地展示错误提示且不误报成功）；对 `operator` **禁止渲染**该按钮（避免点击 403），改为只读提示「仅所有者（owner）可执行执行层重载校验，请联系所有者处理」。
     - `inspect_integrity_error`：展示只读诊断摘要与 `trace_id`，不给盲目同步按钮。
   - 未登录或无效会话直接向写接口发 POST 被服务端 401/403 拒绝且零写入。独立的只读站点角色（如 `viewer`）不在本条范围；如需另行立项并同步扩展 auth／API／WebUI。
   - **页面加载与自检展示零自动 POST**：打开任何 WebUI 页面不得自动触发 `reindex` 或执行层 reload。

## 核心流程（伪代码）

```text
function pickLatestIsoTimestamp(cachedIso, probeIso):
  tCached = parseValidIsoMs(cachedIso) // 无效字符串返回 null，不抛错
  tProbe  = parseValidIsoMs(probeIso)
  if tCached == null: return tProbe == null ? null : probeIso
  if tProbe == null:  return cachedIso
  return (tProbe >= tCached) ? probeIso : cachedIso

function mergeExecutionHealth(cached, probe):
  // v1.2 / LUCY-041：时间戳取两者较晚有效值；禁止旧缓存 "ready" 覆盖探针 "reload_required"
  status = (probe.status == "reload_required")
    ? "reload_required"
    : (probe.status ?? cached.status)
  return {
    ...probe,
    status,
    verificationCheckedAt: pickLatestIsoTimestamp(cached.verificationCheckedAt, probe.verificationCheckedAt),
    reloadFinishedAt: pickLatestIsoTimestamp(cached.reloadFinishedAt, probe.reloadFinishedAt)
  }

function runStartupOrManualDetailReadinessSelfCheck(publishAuthority, executionHealth, catalog):
  // 纯只读自检：零磁盘写入、零自动 reindex、零下游 SQL
  checkedAt = nowUtcIso()
  try:
    pa = evaluatePublishAuthoritySnapshot(publishAuthority)        // 复用 REQ-0225 / REQ-0212 单一事实源
    grainSummary = summarizeDetailGrainStages(pa, catalog)         // 覆盖 detail-grain 9 个 stage
    probeReload = inspectExecutionReloadState(executionHealth, catalog)
    reload = mergeExecutionHealth(executionHealth, probeReload)
    blockedReasons = mapToReq0212DetailReasonWhitelist(pa, grainSummary)

    if pa.recoveryOpen:
      action = "close_recovery_first"                              // 禁止一键同步 CTA（避免 409）
      readiness = "protected_blocked"
    else if not pa.proven and isReconfirmableByReindex(pa, blockedReasons):
      action = "reconfirm_generation_via_reindex"                  // 含 updated=0 代次重新确认场景
      readiness = "protected_blocked"
    else if not pa.proven:
      action = "inspect_integrity_error"                           // 完整性/引用损坏，不导盲目同步
      readiness = "protected_blocked"
    else if reload.status == "reload_required" or (reload.status != "ready" and reload.unknownConnections > 0) or reload.status == "unverified":
      // 若 reloadState 已 verified 且无 staleConnections（reload.status == "ready"），不因未查询连接而滞留 degraded_unverified
      action = "trigger_execution_reload_verify"
      readiness = "degraded_unverified"
    else:
      action = "none"
      readiness = "ready"

    return {
      selfCheckCheckedAt: checkedAt,
      detailReadiness: readiness,
      detailImpact: { aggregateAvailable: true, detailBlockedSourcesCount: grainSummary.blockedCount, blockedReasonCodes: blockedReasons },
      publishAuthoritySummary: sanitizePublishSummary(pa),
      executionReloadSummary: explainReloadAndTimestamps(reload, checkedAt),
      recommendedAction: action
    }
  catch err:
    // fail-closed：读取失败不得报告 ready
    return failClosedUnverifiedReport(checkedAt, sanitizeErrorCode(err))

function handleManualReindexCompletion(reindexResult, publishAuthority, executionHealth):
  // 仅由管理员（owner|operator）显式 POST 触发，锁内执行
  reconfirmationMode = (reindexResult.updated == 0 and reindexResult.deleted == 0)
    ? "generation_reconfirmed_no_content_change"
    : "content_updated"
  summaryMessage = (reconfirmationMode == "generation_reconfirmed_no_content_change")
    ? "已重新确认代次；无内容变更"
    : "已同步索引并更新生效代次"
  recordPublishHistory({ ...reindexResult, reconfirmationMode, summaryMessage })

  // 立即刷新验证时间与只读自检；若未执行真实 reload 则保留 reloadFinishedAt 不伪造
  refreshVerificationCheckedAt(executionHealth, nowUtcIso(), { touchReloadFinishedAt: reindexResult.triggeredExecutionReload })
  readinessReport = runStartupOrManualDetailReadinessSelfCheck(publishAuthority, executionHealth, catalog)
  return { ...reindexResult, reconfirmationMode, summaryMessage, readinessReport }
```

## 3. 验收场景（v1.1 SC-01–SC-07 已 PASS；v1.2 SC-08–SC-10 原版已验收）

| 场景 | 类别 | 验证要点 |
|---|---|---|
| **SC-01** 升级/重启后只读自检与零静默写入 | 正向+负控 | 构造升级/重启后 `baselineState=ready` 但发布权威未证明或执行层存在未加载连接的状态；重启后自动运行一次只读自检：准确产出 `detailReadiness`、`blockedReasonCodes`（复用 `REQ-0212` 白名单）、`executionReloadSummary`（已加载/配置/未知连接数）与 `selfCheckCheckedAt`；断言磁盘基线代次未变、零自动 `reindex` 调用、零下游 SQL；纯明细查询仍 fail-closed 被拒。 |
| **SC-02** 零变更重索引（`updated=0`）显式代次确认（D1） | 正向 | 在待发布文件为 0 的受阻态下，管理员显式触发 `POST /api/semantic-assets/reindex`：`updated=0`、`deleted=0`、基线代次按 `N → N+1` 推进；断言 HTTP 响应、发布历史记录与 WebUI 完成提示/历史行均包含 `reconfirmationMode: "generation_reconfirmed_no_content_change"` 与「已重新确认代次；无内容变更」；随后原纯明细查询原样成交且与独立 SQL 真值一致。 |
| **SC-03** 恢复后健康态与时间戳刷新一致性 | 正向+负控 | 复现现场 QA–043–B6EE54B1 同构场景（存在陈旧 `verificationCheckedAt`/`reloadFinishedAt` 与 `reload_required`）：① 全连接已加载场景下完成零变更重索引后，`verificationCheckedAt` 刷新为当前时间、`status` 转为 `ready`，且未触发真实 reload 时 `reloadFinishedAt` 不被伪造；② 仍存在未知/未加载连接场景下，保持 `reload_required` 但 `verificationCheckedAt` 刷新且 `reloadReasonCode`/`staleReason` 清晰说明已加载/配置/未知连接数与明细影响边界，不再出现原因不明的陈旧状态。 |
| **SC-04** 三端状态口径一致与 `recovery_pending` 禁同步 CTA | 正向+负控 | 对照 `runtime-status`、`/api/semantic-assets/publish-authority` 与 WebUI 横幅/状态卡，验证同一时刻 `detailReadiness`/`recommendedAction`/`blockedReasonCodes` 三端完全一致；在 `recovery_open` 态下验证 `recommendedAction: "close_recovery_first"`、WebUI 禁止展示一键同步按钮（避免 409）。 |
| **SC-05** 脱敏与最小披露及读取异常 fail-closed | 对抗 | 自检报告（`detailReadinessReport`／`detailImpact`／`publishAuthoritySummary`／`executionReloadSummary`）、`publish-authority` 响应与 WebUI 自检提示零本地磁盘路径、零基线文件名、零内部凭据、零未授权表名（`/api/health` 与 `/api/admin/mcp-runtime/status` 既有 `contentLayout`／`config.projectRoot` 路径字段另案 F-03 评估，不计入本条新增字段）；注入发布权威状态文件不可读异常，断言自检 fail-closed 返回 `detailReadiness: "protected_blocked"`、`recommendedAction: "inspect_integrity_error"`（`proofReason: "state_io_error"`），不给盲目同步按钮，不臆断为 `ready`（仅自检聚合自身未预期异常时输出 `degraded_unverified`）。 |
| **SC-06** 角色权限隔离与零自动 POST（WebUI 前台） | 对抗 | 真实 Chrome 前台以管理员（`owner｜operator`）登录：见对应恢复动作且页面加载/刷新零控制面自动 POST（`reindex`／reload／publish 等；访问统计 `ui-usage/page-view` 不计控制面写动作）；未登录或无效会话直接向写接口发 POST 断言服务端 401/403 零写入。当前站点仅支持 `owner｜operator` 管理员角色；普通查看者只读站点角色另案立项。 |
| **SC-07** 回归与隔离环境清理 | 回归+治理 | 与 `REQ-0212` / `REQ-0225` / `REQ-0235` 既有回归臂全过；清理临时凭据、恢复测试配置、`docker compose down` 保卷、无遗留无主容器。 |
| **SC-08** 重启冷态视觉降级与 `owner` 内联重载闭环（`v1.2`） | 正向+权限对抗 | 构造 `proofState=proven` 且 `unknownConnections > 0`（及 `unknownConnections=0 && status=reload_required` 对照）：① 断言在 `/publish/history` 完整卡片渲染为 `info` 样式（非 `danger`），按原因分别提示「执行层连接待核验」或「执行层待重载校验」且不出现「读取异常/降级保护」；② `owner` 可见「执行层重载校验」按钮，取消零 POST，确认后内联调用 `POST /api/admin/mcp-runtime/reload`：仅 `data.reloadStatus === "succeeded"` 时自动重检转 `ready`（同时诚实保留未查询连接计数不伪造观测），`failed`/`unsupported`/400/403 时就地报错不误报成功；③ `operator` 不渲染重载按钮、显示联系所有者提示、零 403 请求；真实前台浏览器（1440×900）留存截图与 API/交互分列计时。 |
| **SC-09** `LUCY-041` 真实重载时间戳刷新与状态防粘滞回归（`v1.2`） | 回归+边界 | ① 预置进程内 `runtimeState.executionHealth` 含历史时间戳 `T0`（`reloadFinishedAt` 与 `verificationCheckedAt`），随后真实重载落盘新时间戳 `T1`（`T1 > T0`）；执行只读自检断言两项时间戳均更新为 `T1` 而非滞留 `T0`；② 仅执行零变更 `reindex`（未触发真实 reload）时，断言 `verificationCheckedAt` 刷新且 `reloadFinishedAt` 保持 `T1` 不被伪造；③ 预置旧缓存 `status="ready"` 且实时探针返回 `status="reload_required"` 时，断言合并结果不粘滞为 `"ready"`。 |
| **SC-10** 首页 `/overview` 信息层级下沉与渐进披露（`v1.2`） | 正向+UI | ① `ready` 态下首页 `/overview` 完全不渲染明细就绪卡；重启冷态下首页不渲染独立大卡或红框、不增加「待处理事项」计数，仅在 `ServiceHealthSummaryView` 底部展示单行 `info` 摘要链接（`overview-detail-readiness-cold-hint`）；② `protected_blocked` 或 `inspect_integrity_error` 态下，卡片渲染在「系统状态」之下、紧贴「待处理事项」顶部，且代次号与三类英文时间戳默认折叠，点击「查看诊断详情」后可展开；真实前台浏览器（1440×900）留存截图与计时。 |

## 4. 风险与门禁

- **与 `REQ-0212` 口径漂移**：若自检另写一套 `detail_reason` 映射将导致 WebUI 与 MCP 结论冲突。应对：强制调用 `REQ-0212` 同一映射函数与 31 proof reasons + 9 stages 事实源，单测双向锁死。
- **误将零变更重索引伪造为执行层 reload**：按 `REQ-0225` P8 无度量变更时不触发 reload。应对：仅刷新 `verificationCheckedAt` 与 `selfCheckCheckedAt`，`reloadFinishedAt` 仅在真实 reload 完成时更新（SC-03 显式断言）。
- **静默自动触发红线**：严禁在启动钩子或 WebUI 挂载生命周期调用 `reindex`。应对：单测与 UAT 网络监控双断言零自动 POST。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。按 4 画像与冻结子面逐行判定；未放宽 fail-closed，不引入任何主路径退化。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 升级/重启后纯明细在无预警下被拒，需等运维排查源码/日志才能解闸。 | 升级/重启后管理侧即时暴露明细受阻与明确恢复动作，管理员可快速重新确认代次，缩短纯明细恢复耗时；不改变问数语法与权限边界。 | P1·问数面 ↑ / P1·报告面 ＝（未触碰） | SC-01、SC-02、SC-07 | — |
| P2 治理方 | 看到待发布文件为 0、同步后 `updated=0` 却推进代次，难以解释变更来源与历史审计记录；重启后首页顶部被红框占屏。 | API 响应、发布历史与 WebUI 显式记录「已重新确认代次；无内容变更」与代次前后号；`recovery_open` 不再诱导 409 误点；首页常态隐身、冷态降级为轻量提示，`operator` 不渲染仅限 `owner` 的重载按钮避免 403 误点。 | P2·语义口径面 ↑ / P2·权限授权面 ＝（未改 ACL/曝光规则，对齐既有 `requireOwner`） | SC-02、SC-04、SC-06、SC-08、SC-10 | — |
| P3 运维方 | 重启后健康仍报 `reload_required`、时间戳停留在数日前、连接数与明细可用性脱节，排障困难；真实重载后自检时间戳仍被旧缓存遮蔽（`LUCY-041`）。 | 启动只读自检+三端统一口径，明确展示已加载/配置/未知连接数、时间戳取最新有效值不滞留且不伪造 `reloadFinishedAt`，`owner` 可在 `/publish/history` 内联完成重载校验闭环。 | P3·交付运维面 ↑ / P3·运行观察面 ↑ | SC-01、SC-03、SC-04、SC-05、SC-08、SC-09 | — |
| P4 管理层 | 升级后明细功能隐性中断，影响业务连续性判断。 | 成功业务数据与统计口径不变，升级后明细就绪态透明可控。 | P4·口径质量面 ＝ / P4·业务结果面 ＝ | SC-02、SC-07 | — |

## 交互合同

- 路由：/overview、/publish/history
- 基准页：/catalog
- 一件事：运维或治理管理员在总览与发布历史页查看升级/重启后的明细只读就绪自检态、零变更代次确认回执与连接加载状态，按推荐动作安全触发同步或重载校验
- 状态：首访：`/overview` 在 `ready` 与重启冷态下不渲染独立大卡，完整诊断卡常驻 `/publish/history`，仅真阻断或读取异常时在 `/overview` 「系统状态」下方浮现；空：`/overview` 无阻断时完全隐身，`/publish/history` 收起受阻告警并展示就绪摘要；加载：自检摘要或确认提交在途时显示加载态（`/overview` 静默加载不占首屏）并禁用重复触发，页面挂载零自动 POST；错误：发布权威状态文件读取失败时以 fail-closed 展示 `protected_blocked`／`inspect_integrity_error`（仅自检聚合自身异常为 `degraded_unverified` 且为 `danger`）与脱敏原因，不给盲目同步按钮；0 条：待发布文件为 0 且需重新确认代次时显式告知「待发布文件为 0，本次操作将推进基线代次以重新确认生效」；成功：零变更重索引或执行层重载（`reloadStatus === "succeeded"`）后回执与发布历史明确显示结果并刷新最新时间戳；部分：已确认代次但存在未知连接（重启冷态）或待重载时以 `info` 态提示明细可用且提供 `owner` 内联重载校验，不掩盖真实 `reloadFinishedAt`
- 主动作：复用既有确认弹窗，「重新确认代次并同步索引」（`owner｜operator`）或「执行层重载校验」（仅 `owner`）为唯一 primary，`recovery_open` 态下禁止渲染一键同步按钮，`operator` 在重载场景仅见只读提示不触发 403，不做导航增删改
- 决定信息：`/publish/history` 完整展示 `detailReadiness`、受阻来源计数、已加载/配置/未知连接数与三类时间戳；`/overview` 仅在阻断/异常时展示影响范围与恢复动作，底层代次与时间戳默认折叠在「查看诊断详情」内
- 术语：同步索引并生效、发布权威、纯明细查询已登记；拟新增内部状态字段见 §6 Terminology Compliance
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，发布权威代次确认状态、执行层连接加载状态与历史 `reloadFinishedAt` 分列表达，互不覆盖或混淆

## 元素清单

- E1｜/overview｜首访｜明细就绪提示区（下沉）｜位于「系统状态」下方、紧贴「待处理事项」顶部；`ready` 与重启冷态不渲染独立大卡，仅真阻断/读取异常时浮现，页面加载零自动 POST
- E2｜/overview｜空｜隐身态｜全部来源与连接就绪时首页不渲染该卡片，释放首屏空间（完整就绪摘要保留在 `/publish/history`）
- E3｜/overview｜加载｜静默加载｜首页首次拉取自检摘要时不渲染占位横幅以免首屏闪烁；手动重检或确认提交在途时禁用重复点击
- E4｜/overview｜错误｜诊断提示区｜仅 `protected_blocked`／`inspect_integrity_error`（或自检接口不可达）使用强提示与脱敏摘要，不渲染盲目同步按钮
- E5｜/overview｜0 条｜代次确认提示区｜待发布文件为 0 且处于 `reconfirm_generation_via_reindex` 时说明本次将推进基线代次且无内容变更
- E6｜/overview｜成功｜完成回执区｜代次确认或重载完成后展示中文回执并自动刷新只读自检与最新时间戳
- E7｜/overview｜部分｜冷态轻量提示｜`proofState=proven` 且存在未知连接或待重载时首页不弹红框大卡、不计入「待处理事项」，仅在 `ServiceHealthSummaryView` 底部以单行 `info` 摘要链接提示去 `/publish/history` 核验（`overview-detail-readiness-cold-hint`）
- E8｜/overview｜主动作｜操作栏｜`reconfirm_generation_via_reindex` 对 `owner / operator` 可见；`trigger_execution_reload_verify` 仅 `owner` 可见内联重载按钮（`operator` 仅见只读提示）；`recovery_open` 态隐藏一键同步
- E9｜/overview｜决定信息｜折叠诊断详情区｜代次前后号、连接加载比与三类英文时间戳在首页默认折叠于「查看诊断详情」，技术标识开启防翻译保护（`/publish/history` 默认展开）
- E10｜/publish/history｜首访｜发布权威横幅与历史表｜与总览消费同一 `buildDetailReadinessReport()` 口径，历史行显式标注零变更代次确认
- E11｜/publish/history｜空｜历史空态区｜尚无发布历史时展示清晰空态说明
- E12｜/publish/history｜加载｜提交确认弹窗｜点击确认后按钮进入提交中状态并禁止重复提交
- E13｜/publish/history｜错误｜提交失败提示区｜非管理员直接调用被 401/403 拒绝或发生 `pendingDigest` 漂移时就地提示且零写入
- E14｜/publish/history｜0 条｜待发布计数区｜待发布 0 条时明确区分「无变更但需代次重确认」与「已完全就绪」
- E15｜/publish/history｜成功｜发布历史行｜落盘并展示 `updated=0`、`deleted=0`、代次 `N → N+1` 及「已重新确认代次；无内容变更」
- E16｜/publish/history｜部分｜恢复挂起横幅｜`recovery_open` 态仅引导先关闭挂起恢复，禁用一键同步避免 409
- E17｜/publish/history｜主动作｜全局确认弹窗｜弹窗内确认提交为唯一 primary，取消不产生写入
- E18｜/publish/history｜决定信息｜影响说明区｜展示受阻原因白名单映射与代次变更摘要，零本地磁盘路径与内部凭据泄露

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 6. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none（不新增产品概念或 WebUI 导航菜单项）

- 复用既有术语：`同步索引并生效`、`发布权威`、`纯明细查询`、`field_exposure_unavailable`、`detail_reason`、`reload_required`、`baselineGeneration`。
- v1.1 已落地机器枚举与摘要字段（v1.2 保持枚举兼容，不新增机器枚举）：`reconfirmationMode`（`generation_reconfirmed_no_content_change` / `content_updated`）、`detailReadiness`（`ready` / `protected_blocked` / `degraded_unverified`）、`recommendedAction`、`selfCheckCheckedAt`、`timestampStale`。展示时对机器字段名添加翻译防御（`translate="no"`/`notranslate`）。

## 7. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v0.1-draft | 2026-12-18 | 首稿起草（S1）：承接 QA–043–B6EE54B1 现场复测与委托人 D1/D2/D3 裁定，冻结启动/人工只读自检、零变更重索引显式代次确认文案与历史记录、健康态与 `verificationCheckedAt`/`reloadFinishedAt` 刷新语义，并与 `REQ-0212` v0.3-draft / `REQ-0284` v0.6-draft 共享同一 `publish-authority` 事实源与 `detail_reason` 白名单。 |
| v1.1 | 2026-12-20 | Wave 2 委托人 D1/D2 裁定（最小改动方案 A）：① SC-05 澄清发布权威状态文件不可读时 fail-closed 输出 `protected_blocked`／`inspect_integrity_error`（`proofReason=state_io_error`），仅自检聚合自身异常才输出 `degraded_unverified`；脱敏范围限定本条自检新增字段与 WebUI 提示，健康/运行状态端点既有路径字段另案 F-03；② SC-06 对齐现有 `owner｜operator` 站点角色模型与未登录 401 零写入验证，普通查看者只读站点角色另案立项。运行代码不因本修订变更。 |
| v1.2 | 2026-12-22 | `v0.44.1` 热修设计优化（委托人批准，承接 2026-12-22 现场取证与 `LUCY-041`）：① 按 `recommendedAction` 拆解 `degraded_unverified` 呈现语义，将升级/重启冷态（`proofState=proven` 且 `unknownConnections>0`）从 `danger` 红框降级为 `info` 提示态并修正误导文案；② 首页 `/overview` 信息层级下沉：`ready` 与重启冷态隐身（完整卡片留 `/publish/history`），仅真阻断/读取异常时在「系统状态」下方浮现且默认折叠底层代次与时间戳；③ 补齐 `trigger_execution_reload_verify` 内联重载校验按钮与确认面板，并修正权限契约对齐服务端 `requireOwner`（仅 `owner` 可触发，`operator` 只读提示）；④ 明确时间戳合并取最新有效 ISO 时间，闭合 `LUCY-041`；新增 SC-08、SC-09、SC-10。 |
