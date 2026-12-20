# 纯明细查询同步索引引导与非误导性拒绝回执 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 纯明细查询同步索引引导与非误导性拒绝回执 Spec |
| 文档类型 | Spec |
| 版本 | v1.0 |
| 本次优化计划版本 | v0.44.0（2026-12-18 挂入 v0.44.0；2026-12-19 完成 S2 终稿确权并获 S3 运行代码开发授权） |
| 撰写日期 | 2026-12-18（2026-12-19 S2 终稿确权） |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 基于材料 | [REQ-0212 需求正文](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md)；[REQ-0183 明细 grain 与过滤引用诚实 Spec](lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md)；[REQ-0225 发布权威可观测与恢复 Spec](lucy-20261209-publish-authority-observability-and-recovery-spec.md)；[REQ-0235 语义执行世代观测修复 Spec](lucy-20261210-req0235-semantic-generation-observability-fix-spec.md)；[REQ-0284 排序维度别名与错误信封 Spec](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)；[REQ-0286 升级重启明细就绪自检 Spec](lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md)；[现场报告交叉验证记录](../reviews/2026-12-09-hive-partition-detail-field-investigation.md)；2026-12-18 Comate × Lucy 调用日志复盘（会话 `2b3d1e67`，11/11 纯明细拒绝 vs 15/15 聚合成功） |
| 适用范围 | WebUI 接入/发布引导面（管理侧）与 MCP Proxy 纯明细拒绝/解释回执（`lucy_query`、`lucy_explain_query` 及规范名 `data_query_run`、`data_query_explain`） |
| 输出位置 | `docs/specs/lucy-20261218-detail-query-sync-index-guidance-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | S5｜v1.0 功能合同已收口（联合跑次范围）：2026-12-20 随 REQ-0286 Wave 1/2 隔离 Docker lean UAT 覆盖共享发布权威引导与纯明细拒绝回执链路（URD-R0、01–04、07 PASS；D1/D2 修订后 URD-05/06 复验 PASS；REQ-0212 回归臂 10 文件 99/99）；报告 [Wave 1](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/report.md) · [Wave 2](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-urd05-06-rerun/report.md)；[收口记录](../reviews/2026-12-20-req0286-req0212-s5-closure-record.md)；独立 UAT-SUITE-DETAIL-SYNC-GUIDANCE 未单独执行；≠ 可上线。 |
| 关联需求 | [REQ-0212](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261218-detail-query-sync-index-guidance-plan.md) |
| 关联合同 | [REQ-0183](lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md)（fail-closed 既有契约） · [REQ-0225](lucy-20261209-publish-authority-observability-and-recovery-spec.md)（发布权威基线保护与只读 API） · [REQ-0228](lucy-20261209-ops-observability-control-surface-spec.md)（ops 探针分工） · [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)（公共失败信封载体） · [REQ-0286](lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md)（升级重启自检与零变更代次确认） |
| 测试台 | [UAT-SUITE-DETAIL-SYNC-GUIDANCE](../qa/uat/suites/detail-sync-guidance/suite.md)（独立套件 NOT RUN；收口依据 REQ-0286 联合 URD 跑次与回归臂） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在**不放宽 `REQ-0183` fail-closed 契约、不引入读时自动恢复**的前提下，补齐纯明细主路径的两端闭环：① 管理端在接入/改表保存后若发布权威未证明或索引未同步，明确展示状态提示与对应状态动作（`recovery_pending` 仅引导关闭恢复、禁止一键同步 CTA）；② MCP 侧 `lucy_query` 与 `lucy_explain_query`（含规范名 `data_query_run` / `data_query_explain`）在纯明细因发布权威/索引未就绪被拒时，去除误导性的 `Access denied` 前缀，返回脱敏细粒度原因码、`next_step.retryable: true`（`REQ-0236` 域语义：责任方处理后原请求有效，非立即重试）、面向管理员的恢复指引与 `trace_id`，避免 Agent 将其误判为字段权限问题而反复盲试字段组合。
- 本条出口：SC-01–SC-08（均为后续验收设计，本次不执行）。
- 不在本条出口：放宽 `field_exposure_unavailable` 拒绝语义或修改 ACL／字段暴露／行策略；读时自动触发 reindex 或启动时自动改写基线（委托人 2026-12-09 已裁定禁止）；升级/重启后明细就绪自检、零变更重索引（`updated=0`）显式代次确认文案与健康时间戳刷新（归同列车 `REQ-0286`）；ops 角色经 MCP 读取 reindex 状态/库存的只读探针（归 `REQ-0228`）；发布记录基线保护与只读诊断 API 本身（已由 `REQ-0225` 收口）；`runtime-status` 公共载体主责裁定（归 `REQ-0209`）；客户现场运维操作。
- 上线关系：本条收口不表示可上线。

## 1. 背景与现场证据

1. **既有根因（2026-12-06 / 2026-12-09）**：
   - `REQ-0183` D-G1 确立了无度量明细（detail-mode）查询的 fail-closed 契约：必须证明基线所指发布权威与语义执行代次已确认，否则拒绝并返回 `field_exposure_unavailable`。
   - `REQ-0225` 已补齐基线记录防挤出与 `GET /api/semantic-assets/publish-authority` 只读诊断接口，但明确将 **P3（管理侧 UI 提示/横幅）** 与 **P4/P5（面向 Agent 的拒绝文案、`next_step` 与 `retryable` 诚实性）** 划出出口，留待 `REQ-0212` 承接。
2. **新增现场证据（2026-12-18 Comate × Lucy 调用日志）**：
   - 会话 `2b3d1e67-6660-42cc-8d5a-61ff6ccf1d3e` 共 28 次 `lucy_query`：15 次带 `measures` 聚合查询 100% 成功；11 次不带 `measures` 纯明细查询 100% 在 512–777 ms 内返回纯文本 `Access denied: field_exposure_unavailable. The activated definition and execution generation could not be verified. Retry after recovery or a confirmed semantic reindex. This row request has not completed.`。
   - 由于拒绝文案以 `Access denied` 开头且缺少细粒度原因码与不可重试提示，Comate 客户端将其误判为「高基数/多维组合曝光拦截」，连续更换 11 组字段组合盲试，最终被迫改写为 6 次单维伪聚合查询硬拼结果，既额外浪费 11 次失败调用，也丢失了审批轨迹的逐行明细粒度。

## 2. 功能合同

### 2.1 管理侧（WebUI）：同步索引提示与发布权威状态入口（承接 REQ-0225 P3）

1. **来源级状态计算与后端接口（冻结；Plan 须拆出后端任务）**：
   - 提示不得仅凭全局发布权威状态推断某张刚保存的表是否已生效。新增/扩展后端接口（如 `GET /api/semantic-assets/publish-authority?connectionId=&sourceName=` 或响应内 `sources[]`），为当前 `(connectionId, schema, sourceName)` 返回：`pendingChanges` 摘要清单、**来源级提示摘要** `sourcePendingDigest`、全局确认摘要 `globalPendingDigest`（实际提交时锁内校验用）、**当前生效证明状态**（是否该来源已进入当前可执行代次/仍为旧发布生效）。全局状态不得当作某表的生效证明。
   - 按状态枚举分别展示：`no_pending_change`（无待发布变更：不显示「同步索引并生效」提示）、`index_not_synced`（待发布差异检测为真且当前生效代次未包含该变更）、`recovery_pending`、`execution_unconfirmed`、`generation_mismatch`、`state_unavailable`（只读提示，不给可点击同步按钮）。
   - **旧发布仍生效时不得一概宣告明细被拦截**：若当前生效代次仍包含该来源的旧发布且旧发布证明有效（REQ-0236“已知可用的活跃发布继续服务”），只提示存在待发布变更（不宣称当前明细查询必然失败，可按旧发布继续服务）；仅当该来源待发布变更未生效且不存在可服务证明时，才说明protected拦截。
   - 聚合对照不得无条件承诺成功：带 `measures` 的聚合仍需执行范围准入；验收选择满足准入的聚合作为正控，不满足时记 BLOCKED 不计成功。
   - **MCP 热路径缓存约束（冻结）**：MCP 查询/解释热路径**禁止**每次请求全量扫描 `readPublishPendingSnapshot`；来源级待发布差异须消费与当前 `generation`（及资产修改版本号）绑定的进程内只读缓存摘要，缓存失效或读取失败时 fail-closed 退回 `definition_or_generation_unavailable`（不附同步引导，不阻塞热路径）。
   - **权限与 `pendingDigest` 向后兼容（冻结）**：权限复用站点现有 `owner｜operator` 角色模型（具备语义发布/重建索引权限者见对应动作，普通登录用户/无发布权会话仅见只读提示且直接 POST 被 401/403 拒绝，不虚构“只读管理员”角色）。WebUI 确认页提交时携带 `globalPendingDigest` 并在发布锁内校验；对未携带 `pendingDigest` 的既有 API/脚本调用保持向后兼容（仅当请求显式提供 `pendingDigest` 且与当前锁内摘要不一致时返回 409 冲突）。
   - 点击来源级提示触发**全局发布确认流程**：确认页展示本次实际受影响范围（全部待发布来源及 `globalPendingDigest`），只有管理员明确确认后才调用既有 `POST /api/semantic-assets/reindex`；`recovery_pending`（`recovery_open`）状态**禁止展示一键同步按钮**，仅引导先关闭恢复流程（避免触发 409）；执行期间禁用重复点击；**未点击零自动 POST**。

### 2.2 MCP 侧（`lucy_query` / `data_query_run`）：非误导性拒绝文案与诚实回执（承接 REQ-0225 P4/P5）

1. **拒绝码与文案纠偏**：
   - 对外机器码保持 `reason: "field_exposure_unavailable"`（兼容既有监控与审计分类），但**用户/Agent 可读文案不得以 `Access denied` 开头**，改用中性、准确的运维态表述（例如：`Detail query unavailable (field_exposure_unavailable): semantic publish authority or index synchronization is not confirmed for row-level queries.`）。
   - 明确说明两点：① 该拦截不是字段权限不足或字段组合超限；② 请勿通过增减明细列反复盲试，可先向管理员确认对应处理（`index_not_synced`→执行「同步索引并生效」；`recovery_pending`→先关闭挂起恢复流程；`execution_unconfirmed`/`generation_mismatch`→确认发布执行状态与代次），或在不依赖逐行明细时改用带 `measures` 的聚合查询。
2. **脱敏细粒度原因码（`detail_reason`）**：
   - 在拒绝响应的结构化 `data` 中透出脱敏枚举 `detail_reason`（不泄露文件路径、内部密钥、未授权表名或进程拓扑）。**以 `REQ-0235`/`REQ-0236` 已收口语义为基线**，既有 `detail_reason`（`no_grain`、`row_identity_unproven`、`definition_invalid`、`grain_not_exposed`、`definition_or_generation_unavailable`、`detail_grain_internal_error` 等）与审计映射**全部保留不变**；`detail_grain_internal_error` 仍按 `REQ-0235` D2（仅限 `view_current_check` 等真实内部异常，`retryable:true`、内部异常审计 `internal_error`），**不**纳入本条新增同步引导子码；`PublishedContentUnavailableError`（`published_content_unavailable`）映射为 `definition_or_generation_unavailable`，**不得**归入 D2 `detail_grain_internal_error`。
   - 本条**仅**在发布权威未证明分支新增四个细化子码（穷举映射表见下，覆盖 `publish-authority.ts` 全部 31 个 `PublishAuthorityUnavailableReason` 与 `detail-grain.ts` **全部 9 个实际 stage**；无明确映射者保持 `definition_or_generation_unavailable` 且不附同步引导）：
     - `index_not_synced`（新表/变更尚未执行同步索引并生效）
     - `recovery_pending`（`recovery_open` 存在未关闭的恢复状态；引导先关闭恢复，不引导直接同步）
     - `execution_unconfirmed`（激活态或语义执行层状态未确认）
     - `generation_mismatch`（服务代次与基线不一致）
3. **诚实的恢复契约字段（对齐 `REQ-0236` 既有枚举与语义，`REQ-0284` v0.6-draft §2.6 联合冻结）**：
   - `recovery`：`{ owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed", traceId }`；携带同次 `trace_id`（与 `recovery.traceId`、`feedback.traceId` 同值）。不再输出扁平 `owner: "admin"`／`action: "sync_semantic_index"` 字段。
   - `retryable`：语义沿用 `REQ-0236`——**`next_step.retryable: true` 表示“责任方（管理员）完成处理后，原请求仍然有效”，不是立即重试**。上述四个子码使用 `next_step.retryable: true`；若顶层信封提供 `retryable` 字段则取同值 `true` 并与 `next_step` 一致。
   - `repair` / `next_step`：按子码给出诚实、可执行指引（`index_not_synced`/`execution_unconfirmed`/`generation_mismatch` 引导管理员在管理端确认/同步后再重试原请求；`recovery_pending` 明确引导先关闭挂起恢复流程、禁止直接触发同步；均提示不要立即反复重试或盲试字段）；`feedback.category: "governance"`。

2.5 **穷举输入→公开 `detail_reason` 映射表（冻结，覆盖全部枚举；实现以机器可校验 fixture 落盘）**：

下表覆盖 `webui/server/publish-authority.ts` 的 `PublishAuthorityUnavailableReason` 全部 31 个枚举、`detail-grain.ts` **全部 9 个实际判定 stage**（`source_unresolved`、`proof_not_proven`、`generation_mismatch`、`admission_denied`、`view_current_check`、`view_stale`、`manifest_absent`、`physical_table_mismatch`、`published_content_unavailable`）与内部异常 D2。`detail-grain.ts` 当前只返回 `proof.state`，实现须将底层 `proof.reason` 透传至规划/审计以命中本表（Task 1）。未在本表列出的原因不得推断同步引导，保持既有 `definition_or_generation_unavailable`。

| 输入（发布权威 `proof.reason` / 阶段 / 异常） | 公开 `detail_reason` | 旧码兼容 / 审计 | 同步引导与 recovery（仅下四子码） | explain 行为 |
|---|---|---|---|---|
| `baseline_missing`（仅当无已发布基线且来源级待发布/未同步事实为真；否则保持 `definition_or_generation_unavailable`） | `index_not_synced` | 原 proof reason 入审计 detail | 治理交接/同步引导 | 附 `detailExecutable:false` 与一致字段 |
| `attempt_reference_missing`、`release_reference_missing`、`attempt_missing`、`attempt_not_terminal`、`release_missing`（仅当来源级待发布差异检测为真：该来源存在未进入当前生效代次的待发布变更） | `index_not_synced` | 同上 | 治理交接/同步引导 | 同上 |
| `release_unpublished` | `execution_unconfirmed` | 同上 | 治理交接（发布终态/审计未确认，不直接等同于未同步） | 同上 |
| `covered_input_mismatch`、`manifest_digest_mismatch`、`attempt_reference_invalid`、`release_reference_invalid` | `definition_or_generation_unavailable`（既有完整性/引用损坏故障，不新增子码） | 既有审计/恢复；保留既有 `detail-recovery` 治理交接对象不变 | **不附**同步引导 | 既有 |
| `recovery_open` | `recovery_pending` | 同上 | 治理交接；**引导先完成/关闭恢复流程，禁止提供直接同步索引 CTA**（恢复未关闭时手动 reindex 返回 HTTP 409）；恢复关闭后再按状态引导 | 同上（`detailExecutable:false`） |
| `activation_unconfirmed`、`serving_view_missing`、`serving_view_unreadable`、`serving_view_not_open`、`execution_view_unconfirmed`、`execution_gate_armed`、`execution_gate_unreadable`、`release_ambiguous`、`release_attempt_ambiguous`、`attempt_unreadable`、`baseline_changed_during_read` | `execution_unconfirmed` | 同上 | 治理交接（执行/状态未确认；repair 引导管理员确认/同步后重试，不承诺同秒可重试） | 同上 |
| `attempt_generation_mismatch`、`attempt_release_mismatch`、`release_attempt_mismatch`、`serving_generation_mismatch` | `generation_mismatch` | 同上 | 治理交接（执行代次不一致，管理员处理后原请求重试） | 同上 |
| `identity_mismatch` | `definition_or_generation_unavailable`（既有，不新增子码） | 既有审计/恢复；身份/内容根不匹配不是执行代次问题 | **不附**同步引导；保留既有 `detail-recovery` 治理交接对象不变 | 既有 |
| `baseline_unreadable`、`state_file_invalid`、`state_io_error` | `definition_or_generation_unavailable`（既有，不新增子码） | 既有审计/恢复 | **不附**同步引导；保留既有 `detail-recovery` 治理交接对象不变 | 既有 `detailPlanning` 语义 |
| stage `source_unresolved`、`admission_denied`、`view_stale`、`manifest_absent`、`physical_table_mismatch`、`published_content_unavailable`（含 `PublishedContentUnavailableError`）、`table_definition_absent` | `definition_or_generation_unavailable`（既有，不新增子码）；仅 `table_definition_absent` 在来源级待发布差异检测为真时可判 `index_not_synced`；`published_content_unavailable` **绝不**归入 D2 `detail_grain_internal_error` | stage 仅入审计 | 仅具备正向待发布差异事实的 `table_definition_absent` 附同步引导；其余**不附** | 既有；命中 `index_not_synced` 时 `detailExecutable:false` |
| stage `proof_not_proven` | 按底层 `proof.reason` 命中上表对应行（须透传 `proof.reason`）；判定输入为四元组 `(proof 结果与 reason, stage/来源解析, generation 绑定来源级待发布缓存, 异常类型)`，缓存不可读时 fail-closed 落 `definition_or_generation_unavailable` | 原 reason 入审计 | 随映射行 | 随映射行 |
| stage `generation_mismatch`（serving generation ≠ proof generation） | `generation_mismatch` | 原 stage 入审计 | 治理交接 | 附 `detailExecutable:false` |
| stage `view_current_check` / 真实内部异常（`REQ-0235` D2） | `detail_grain_internal_error`（既有） | 既有 D2：`INTERNAL_ERROR_REASONS`→`internal_error`、`retryable:true`、独立内部台账 | **不附**同步引导/不改为治理交接 | 既有 |
| 既有 `no_grain`/`row_identity_unproven`/`definition_invalid`/`grain_not_exposed` 等 | 原既有 `detail_reason` 不变 | 既有审计/恢复 | 不附同步引导（`grain_not_exposed` 无 recovery） | 既有 |

### 2.3 `lucy_explain_query` 诊断一致性

- **仅当** `detailPlanning.available === false` 的原因命中 §2.2 映射表的上表四个发布权威子码行（`index_not_synced`/`recovery_pending`/`execution_unconfirmed`/`generation_mismatch`）时，携带与 `lucy_query` 一致的脱敏 `detail_reason`、`next_step.retryable: true`、`repair` 与同一 `recovery` 建议，并附 `detailExecutable: false`。其余原因（`grain_not_exposed`/`no_grain`/`definition_invalid`/`definition_or_generation_unavailable`/D2 等）保持既有 `detail_reason`/语义，不得统一解释为需要同步索引，也不附同步引导。
- 明确区分「权限检查通过」与「明细规划可执行」两层语义；`lucy_explain_query` 保持成功规划响应且 **`isError` 字段保持既有省略**（不新增、不强制写 `isError:false`），不得整体改写成执行失败信封。

## 核心流程（伪代码）

```text
function handleDetailModeQueryOrExplain(req, authCtx, publishAuthority):
  // 入口先经 REQ-0252 注册表/别名解析得到统一 capability_id（canonical/legacy 同名能力）
  capabilityId = resolveCapabilityId(req.tool)   // 例如 data_query_run / data_query_explain
  // 1. 先走既有表/列 ACL 与字段暴露检查（真实权限拒绝不进入本分支）
  aclResult = authorizeRequest(req, authCtx)
  if not aclResult.allowed:
    return aclResult.denial

  // 2. 仅无度量纯明细路径校验发布权威与语义执行代次（保持 REQ-0183 fail-closed，不自动触发 reindex）
  if isDetailMode(req):
    status = evaluatePublishAuthority(publishAuthority, req.connectionId)   // 返回 proof.reason / stage / 待发布差异检测
    if not status.proven:
      decision = mapDetailUnavailable(status, pendingChangeDetector, req)   // §2.2 判别联合：四子码/legacy/D2/table_definition_absent
      if decision.kind != "publish_sync_guidance": return existingDetailBranch(decision) // 未映射/完整性/身份/恢复未关闭不统一导同步
      detailReason = decision.detailReason
      // 发布权威细化子码白名单：index_not_synced | recovery_pending | execution_unconfirmed | generation_mismatch
      // 无明确映射的 proof reason 保持 definition_or_generation_unavailable；内部异常归 REQ-0235 D2 detail_grain_internal_error
      repairText = detailReason == "recovery_pending"
        ? "请勿重复盲试明细列或直接触发同步索引；请联系管理员先在 WebUI 关闭挂起的恢复流程后再重试原请求，或改用带 measures 的聚合查询。"
        : "请勿重复调整明细列盲试；请联系管理员在 WebUI 执行「同步索引并生效」后再用原请求重试，或在不依赖逐行明细时改用带 measures 的聚合查询。"
      payload = {
        reason: "field_exposure_unavailable",
        detail_reason: detailReason,
        message: "Detail query unavailable: semantic publish authority or index sync is not confirmed. Not a field permission error.",
        next_step: { retryable: true },   // REQ-0236 语义：责任方处理后原请求有效，不是立即重试
        recovery: {
          owner: "governance",
          action: "handoff",
          phase: "planning",
          executionStatus: "not_executed",
          traceId: req.traceId
        },
        repair: repairText,
        trace_id: req.traceId
      }
      if isExplainCapability(capabilityId): // lucy_explain_query / data_query_explain 统一按 capabilityId 路由
        return { ...explainBase, detailExecutable: false, detailPlanning: { available: false, ...payload } }  // isError 保持省略；早返回，不进入执行
      return failureEnvelope(payload)  // 经 REQ-0259 唯一投影（REQ-0284 §2.5）
  if isExplainCapability(capabilityId):
    return { ...explainBase }   // 正常 explain 规划结果，不进入 executeOnce
  return executeInPlanLayer(req)  // 唯一执行入口；不在此伪代码内直接 dispatch
```

## 3. 安全红线与非目标

- **严格 fail-closed**：未完成同步索引或发布权威未证明时，任何无度量纯明细请求仍必须被拒绝，零 SQL 下发。
- **禁止自动恢复**：不在查询路径或启动路径静默触发 reindex 或改写基线。
- **最小披露原则**：所有新增 `detail_reason` 与 `repair` 文案禁止暴露本地磁盘路径、基线文件名、未授权连接/表名或管理员凭据。
- **错误信封协同**：本条的 JSON 结构化拒绝回执需与同列车 `REQ-0284`（MCP 错误信封统一）及 `REQ-0252`（`originLayer` 中性化）保持字段同源。

## 4. 验收场景（设计期，本次不执行）

| 场景 | 验证要点 |
|---|---|
| SC-01 未同步仍严格拒绝 | 新启用表未点「同步索引并生效」时，纯明细 `lucy_query` 仍被拒绝，零 SQL 下发，同表带 `measures` 聚合查询成功 |
| SC-02 非误导文案与诚实回执 | 拒绝响应不再包含 `Access denied` 前缀，返回结构化 `reason: "field_exposure_unavailable"`、`detail_reason: "index_not_synced"`、`next_step.retryable: true`（责任方处理后原请求有效，非立即重试；顶层若含 `retryable` 同值不矛盾）、`recovery: { owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed" }`、`trace_id`、`feedback.category: "governance"` 及明确 `repair` |
| SC-03 细粒度原因码脱敏区分 | 分别构造未同步、恢复未关闭（`recovery_pending`）、执行层未确认（`execution_unconfirmed`）、代次不一致（`generation_mismatch`）四类发布权威夹具，均返回对应脱敏 `detail_reason`，且不含磁盘路径或未授权对象名；`detail_grain_internal_error` 按 `REQ-0235` D2 既有语义验证（不归入同步引导子码）；穷举 proof reason 映射表逐项断言，无映射者保持 `definition_or_generation_unavailable` |
| SC-04 `lucy_explain_query` 不误读 | 对未同步源执行 `lucy_explain_query`（无度量明细），返回一致的 `detail_reason` 与不可执行摘要，不误导为可直接成交 |
| SC-05 WebUI 提示与直达同步 | 启用表/保存 Manifest 后未同步时，WebUI 清晰展示状态横幅与「同步索引并生效」按钮；未点击前后台不自动触发 |
| SC-06 同步后主路径闭环恢复 | 管理员按提示点击「同步索引并生效」完成后，横幅消退，原纯明细 `lucy_query` 请求原样重试成功返回数据 |
| SC-07 非管理员视图隔离 | 无发布/索引权限用户不显示可点击的同步按钮，仅展示只读状态提示 |
| SC-08 既有权限拒绝零退化 | 真实无表权/列权/字段未暴露请求仍按原权限拒绝语义返回（如 `field_not_exposed` / `tool_forbidden`），不与本条混淆 |

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。按 4 画像与冻结子面逐行判定；主路径可用性复核：未放宽 fail-closed，新增提示与拒绝均给纯 MCP 可执行恢复/聚合替代路径，修复后原请求成交见 SC-06。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 未同步纯明细拒绝文本以 `Access denied` 开头，被误判权限/字段组合问题并盲试。 | 明确「非权限、非字段组合问题」；给出 `detail_reason`、同次 `trace_id`、可操作指引（通知管理员在管理端处理后原请求重试；或改用带 measures 且具备执行准入的聚合查询）。`next_step.retryable:true` 表示处理后原请求有效。**纯 MCP 用户只能发起管理员交接，不能自行完成管理端同步**。 | P1·问数面 ↑ / P1·报告面 ＝（未触碰） | SC-01、SC-02、SC-03、SC-04、SC-06、SC-08 | 交接可达（MCP 回执）；管理员确认并同步成功后原请求原样成交（SC-06）；聚合对照准入正控（SC-01/SC-06）；零自动 reindex（SC-05） |
| P2 治理方 | 发布权威失败笼统归因，无法区分同步/恢复/代次/权限。 | 脱敏细化原因码+穷举映射；未映射保持旧码不误导；管理端提示以来源级待发布差异、当前生效证明与全局确认范围为依据；确认页展示受影响范围并复用 `pendingDigest`/锁内校验。 | P2·语义口径面 ＝（发布流程新增提示/确认操作成本，同时减少误归因；按 DSG-05/06 验收）/ P2·权限授权面 ＝ | SC-02、SC-03、SC-05、SC-06、SC-08 | — |
| P3 运维方 | 管理端显示同步按钮条件不明、可能误触发。 | 明确状态枚举与确认/`pendingDigest`/并发保护；只读身份无入口；零自动 POST；不可用读取失败不误导同步。 | P3·交付运维面 ＝ / P3·运行观察面 ↑ | SC-05、SC-07 | — |
| P4 管理层 | 失败回执误导导致明细需求流失。 | 统计口径与成功数据/失败分母不变；明细主路径可恢复。 | P4·口径质量面 ＝ / P4·业务结果面 ＝ | SC-06、SC-08 | — |

## 6. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none（不新增产品概念或 WebUI 导航菜单项）

- 复用既有术语：`同步索引并生效`、`发布权威`、`纯明细查询`、`field_exposure_unavailable`、`detail_reason`、`recovery`、`next_step`、`traceId`/`trace_id`。
- 中文主术语：Trace ID 统一用“调用链路 ID”（字段名保持 `trace_id`/`traceId`）；`pendingDigest`、`detail_reason`、`recovery` 为机器字段名，展示时添加浏览器翻译防御。
- 新增子码（拟新增，须在 `inquiry-feedback.ts`/`audit-classification.ts`/`audit-trace-span.ts` 登记，未实现不得称已存在）：`index_not_synced`、`recovery_pending`、`execution_unconfirmed`、`generation_mismatch`；`detail_grain_internal_error` 为 `REQ-0235` 既有码，不列为新增。
