# 纯明细查询同步索引引导与非误导性拒绝回执 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 纯明细查询同步索引引导与非误导性拒绝回执 Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 本次优化计划版本 | v0.44.0（2026-12-18 委托人批准自 S0 激活并挂入 v0.44.0，推进至 S1） |
| 撰写日期 | 2026-12-18 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 |
| 基于材料 | [REQ-0212 需求正文](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md)；[REQ-0183 明细 grain 与过滤引用诚实 Spec](lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md)；[REQ-0225 发布权威可观测与恢复 Spec](lucy-20261209-publish-authority-observability-and-recovery-spec.md)；[REQ-0235 语义执行世代观测修复 Spec](lucy-20261210-req0235-semantic-generation-observability-fix-spec.md)；[现场报告交叉验证记录](../reviews/2026-12-09-hive-partition-detail-field-investigation.md)；2026-12-18 Comate × Lucy 调用日志复盘（会话 `2b3d1e67`，11/11 纯明细拒绝 vs 15/15 聚合成功） |
| 适用范围 | WebUI 接入/发布引导面（管理侧）与 MCP Proxy 纯明细拒绝/解释回执（`lucy_query`、`lucy_explain_query`） |
| 输出位置 | `docs/specs/lucy-20261218-detail-query-sync-index-guidance-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft。2026-12-18 委托人批准挂入 `v0.44.0` 并起草 Spec 推进至 S1；终稿未确权；未获运行代码开发授权；UAT：NOT RUN。 |
| 关联需求 | [REQ-0212](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261218-detail-query-sync-index-guidance-plan.md) |
| 关联合同 | [REQ-0183](lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md)（fail-closed 既有契约） · [REQ-0225](lucy-20261209-publish-authority-observability-and-recovery-spec.md)（发布权威基线保护与只读 API） · [REQ-0228](lucy-20261209-ops-observability-control-surface-spec.md)（ops 探针分工） |
| 测试台 | [UAT-SUITE-DETAIL-SYNC-GUIDANCE](../qa/uat/suites/detail-sync-guidance/suite.md)（NOT RUN） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在**不放宽 `REQ-0183` fail-closed 契约、不引入读时自动恢复**的前提下，补齐纯明细主路径的两端闭环：① 管理端在接入/改表保存后若发布权威未证明或索引未同步，明确展示状态提示与「同步索引并生效」直达动作；② MCP 侧 `lucy_query` 与 `lucy_explain_query` 在纯明细因发布权威/索引未就绪被拒时，去除误导性的 `Access denied` 前缀，返回脱敏细粒度原因码、与既有 `recovery`／`next_step` 公开契约对齐的不可盲试标记（`next_step.retryable: false`）、面向管理员的恢复指引与同次 `traceId`，避免 Agent 将其误判为字段权限问题而反复盲试字段组合。
- 本条出口：SC-01–SC-08（均为后续验收设计，本次不执行）。
- 不在本条出口：放宽 `field_exposure_unavailable` 拒绝语义或修改 ACL／字段暴露／行策略；读时自动触发 reindex 或启动时自动改写基线（委托人 2026-12-09 已裁定禁止）；ops 角色经 MCP 读取 reindex 状态/库存的只读探针（归 `REQ-0228`）；发布记录基线保护与只读诊断 API 本身（已由 `REQ-0225` 收口）；`runtime-status` 公共载体主责裁定（归 `REQ-0209`）；客户现场运维操作。
- 上线关系：本条收口不表示可上线。

## 1. 背景与现场证据

1. **既有根因（2026-12-06 / 2026-12-09）**：
   - `REQ-0183` D-G1 确立了无度量明细（detail-mode）查询的 fail-closed 契约：必须证明基线所指发布权威与语义执行代次已确认，否则拒绝并返回 `field_exposure_unavailable`。
   - `REQ-0225` 已补齐基线记录防挤出与 `GET /api/semantic-assets/publish-authority` 只读诊断接口，但明确将 **P3（管理侧 UI 提示/横幅）** 与 **P4/P5（面向 Agent 的拒绝文案、`next_step` 与 `retryable` 诚实性）** 划出出口，留待 `REQ-0212` 承接。
2. **新增现场证据（2026-12-18 双环境复现）**：
   - **Comate × Lucy 调用日志（会话 `2b3d1e67-6660-42cc-8d5a-61ff6ccf1d3e`）**：共 28 次 `lucy_query`，15 次带 `measures` 聚合查询 100% 成功，11 次不带 `measures` 纯明细查询 100% 返回纯文本 `Access denied: field_exposure_unavailable. The activated definition and execution generation could not be verified...`。因前缀为 `Access denied` 且缺细粒度原因码与不可重试提示，客户端误判为字段组合曝光拦截，连续换 11 组字段盲试，最终被迫改写为伪聚合查询。
   - **腾讯云 `v0.43.0` 升级 MCP 探查（C-03）**：在另一套独立升级实例上，对源描述为空的 `test.dm_fin_pl_fact` 执行无度量仅维度查询同样触发 `activated definition and execution generation could not be verified` 执行前拦截，而加上合法度量 `count(dm_fin_pl_fact.account_name)` 立即正常返回 10 行——进一步验证无度量明细拦截的根因细分、非误导回执与空描述/未同步源诊断边界为跨环境共性痛点。

## 2. 功能合同

### 2.1 管理侧（WebUI）：同步索引提示与发布权威状态入口（承接 REQ-0225 P3）

1. **触发与展示位置**：
   - 在数据源接入/启用表/Schema Manifest 保存成功后的反馈区，以及语义资产/发布管理顶部区域，直接消费 `REQ-0225` 既有只读诊断接口 `GET /api/semantic-assets/publish-authority`（不新增第二套判定逻辑）。
   - 当接口判定发布权威未证明（如未同步索引、存在待生效变更、基线记录缺失或执行层状态未确认）时，展示清晰的状态横幅，明确说明「当前带度量聚合查询不受影响，但无度量纯明细查询将处于保护性拦截状态，需完成『同步索引并生效』后方可用」。
2. **可操作动作与权限隔离**：
   - 仅对具备语义发布/重建索引权限的管理员展示「同步索引并生效」直达按钮；点击后调用既有 `POST /api/semantic-assets/reindex` 并实时刷新权威状态，**禁止后台静默自动触发**。
   - 非管理员角色仅查看只读提示与「联系管理员执行同步索引」指引，不暴露无权操作入口或内部路径。

### 2.2 MCP 侧（`lucy_query`）：非误导性拒绝文案与诚实回执（承接 REQ-0225 P4/P5）

1. **拒绝码与文案纠偏**：
   - 对外机器码保持 `reason: "field_exposure_unavailable"`（兼容既有监控与审计分类），但**用户/Agent 可读文案不得以 `Access denied` 开头**，改用中性、准确的运维态表述（例如：`Detail query unavailable (field_exposure_unavailable): semantic publish authority or index synchronization is not confirmed for row-level queries.`）。
   - 明确说明两点：① 该拦截不是字段权限不足或字段组合超限；② 请勿通过增减明细列反复盲试，可先向管理员确认「同步索引并生效」，或在不依赖逐行明细时改用带 `measures` 的聚合查询。
2. **脱敏细粒度原因码（`detail_reason`）**：
   - 在拒绝响应的结构化 `data` 中透出脱敏枚举 `detail_reason`（不泄露文件路径、内部密钥、未授权表名或进程拓扑），严格区分：
     - `index_not_synced`（新表/变更尚未执行同步索引并生效）
     - `recovery_pending`（存在未关闭的恢复状态）
     - `execution_unconfirmed`（激活态或语义执行层状态未确认）
     - `generation_mismatch`（服务代次与基线不一致）
     - `detail_grain_internal_error`（对齐 `REQ-0235` D2 内部校验异常）
   - **证据可证明映射与中性回落**：上述枚举必须由现有证据可证明地映射得到，不得臆测。对应关系固定为：`generation_mismatch` ← `detail-grain.ts` 的 `stage: "generation_mismatch"`；`recovery_pending` ← `PublishAuthorityUnavailable.reason === "recovery_open"`；`execution_unconfirmed` ← `execution_view_unconfirmed`／`execution_gate_armed`／`execution_gate_unreadable`／`activation_unconfirmed`／`serving_view_*`／`serving_generation_mismatch`／`admission_denied`／`view_stale` 等执行层未确认原因；`index_not_synced` 仅在可独立证明存在未发布/待同步变更（如发布工作台 `pendingDigest` 非空且对应语义输入有变更）时使用；`detail_grain_internal_error` ← `captureDetailGrainView.reason === "internal_error"` 或 `resolvePublishedDetailGrain` 内部校验异常阶段。**其余不可归类原因一律回落到中性码 `definition_or_generation_unavailable`（保留既有公开码，不臆测「未同步」）**。为此需把 `proof.reason`（现有 `captureDetailGrainView` 只透传 `proof.state === "unavailable"`）透传到 `mcp-proxy` 的映射层（见 Plan Task 1）。
   - **不改动既有其他明细拒绝分支**：`no_grain`／`row_identity_unproven`／`definition_invalid`（仍为 `detail_true_rows_unavailable`）与 `grain_not_exposed`（`field_not_exposed`）的既有机器码与语义保持不变，仅本条 `field_exposure_unavailable` 分支适用上述纠偏。
3. **与既有 `recovery` 公开契约对齐的诚实回执（不新增表外枚举或字段）**：
   - 沿用 `REQ-0236`／`REQ-0259` 已公开的 `recovery` 契约与白名单枚举，**不引入** `owner: "admin"`、`action: "sync_semantic_index"`、顶层 `trace_id` 或顶层 `retryable` 等表外形状：
     - `data.recovery`：当 `detail_reason` 属于治理交接族（`index_not_synced`／`recovery_pending`／`execution_unconfirmed`／`generation_mismatch`，以及回落码 `definition_or_generation_unavailable`）时，必须输出既有契约形状 `{ owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed", traceId: <同次 traceId> }`（即 `detail-recovery.ts` `recoveryForPlanningDenial` 的现有治理交接输出；`traceId` 为 camelCase，`PUBLIC_OWNER_ENUM`／`PUBLIC_ACTION_ENUM` 无需扩枚举）；`detail_grain_internal_error` 维持既有不输出 `recovery` 的行为，由 `next_step.message` 指向运维并携带 `traceId`。
     - `data.next_step.retryable`：在 `index_not_synced`／`recovery_pending`／`execution_unconfirmed`／`generation_mismatch` 场景下为 `false`（管理员未完成对应处置前，原样或微调字段重试均无意义）；`detail_grain_internal_error` 维持现有 `true`。这是相对 `mcp-proxy.ts` `detailFailureData` 现状（对 `definition_or_generation_unavailable` 也为 `true`）的**显式合同变更**，须同步更新既有断言与调用方文档。
     - `data.next_step.message`（修复指引）：按 `detail_reason` 诚实指向管理员/运维处置（如 `index_not_synced` 指向管理端「同步索引并生效」；`recovery_pending` 指向治理/运维处理恢复状态）；已授权诊断 `data.next_step.calls` 保持既有 `REQ-0183` 契约（不删减），但指引文案不得鼓励 Agent 反复盲试字段或重复调用。
   - **枚举登记义务**：实现若引入新 `detail_reason` 字符串，必须同步登记到现有分类入口并保持投影等价，不得让既有 `recovery`／分类静默缺失：`detail-recovery.ts` 的 `HANDOFF_REASONS`（否则 `recovery` 变 `undefined`）、`mcp-proxy.ts` 的 `governanceReasons`（否则拒绝类别落到 `input`）、`inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY`（否则反馈类别退化 `unknown`）以及 `audit-privacy.ts` 的公开码允许表；并补对应单测。

### 2.3 `lucy_explain_query` 诊断一致性

- 当 `detailPlanning.available === false` 时，`detailPlanning` 必须携带与 `lucy_query` 同值同源的脱敏 `detail_reason`、`next_step.retryable`、`next_step.message` 与 `recovery`（治理交接族为 `{ owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed", traceId }`；`detail_grain_internal_error` 维持不输出 `recovery`；沿用既有公开契约字段名与枚举，不新增 `trace_id` 或顶层 `retryable`）。
- 明确区分「权限检查通过」与「明细规划可执行」两层语义：在 `detailPlanning.available === false` 时补充 `detailExecutable: false`，降低调用方看到顶层 `allowed: true` 就误判纯明细可成交的风险；不改变现有规划判定与拒绝逻辑。

## 核心流程（伪代码）

```text
function handleDetailModeQueryOrExplain(req, authCtx, publishAuthority):
  // 1. 先走既有表/列 ACL 与字段暴露检查（真实权限拒绝不进入本分支）
  aclResult = authorizeRequest(req, authCtx)
  if not aclResult.allowed:
    return aclResult.denial

  // 2. 仅无度量纯明细路径校验发布权威与语义执行代次（保持 REQ-0183 fail-closed，不自动触发 reindex）
  if isDetailMode(req):
    status = evaluatePublishAuthority(publishAuthority, req.sourceRef)
    if not status.proven:
      detailReason = mapToRedactedDetailReason(status) // 按证据映射表；不可归类回落 definition_or_generation_unavailable
      // 枚举白名单：index_not_synced | recovery_pending | execution_unconfirmed | generation_mismatch | detail_grain_internal_error
      governanceHandoff = ["index_not_synced", "recovery_pending", "execution_unconfirmed", "generation_mismatch", "definition_or_generation_unavailable"].includes(detailReason)
      recovery = governanceHandoff
        ? { owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed", traceId: req.traceId }
        : undefined // detail_grain_internal_error 维持既有不输出 recovery
      nextStep = {
        action: "diagnose_source",          // 既有已授权诊断 calls 契约保持不变
        calls: existingAuthorizedCalls(req),
        message: repairHintFor(detailReason, req.traceId),
        retryable: detailReason === "detail_grain_internal_error" // 其余四类 false
      }
      payload = {
        reason: "field_exposure_unavailable",
        detail_reason: detailReason,
        message: "Detail query unavailable: semantic publish authority or index sync is not confirmed. Not a field permission error.",
        ...(recovery ? { recovery } : {}),
        next_step: nextStep
      }
      if req.tool == "lucy_explain_query":
        return { ...explainBase, detailExecutable: false, detailPlanning: { available: false, denyReason: "field_exposure_unavailable", ...payload } }
      return respondWithPublicFailure(payload, req.traceId) // 复用既有 renderFailureBody / 反馈投影，不新建信封

  return proceedToExecution(req)
```

## 3. 安全红线与非目标

- **严格 fail-closed**：未完成同步索引或发布权威未证明时，任何无度量纯明细请求仍必须被拒绝，零 SQL 下发。
- **禁止自动恢复**：不在查询路径或启动路径静默触发 reindex 或改写基线。
- **最小披露与载荷红线**：所有新增 `detail_reason` 与 `repair` 文案禁止暴露本地磁盘路径、基线文件名、未授权连接/表名或管理员凭据；拒绝响应须遵守同列车 `REQ-0284` 载荷最小披露约束，**严禁**附带全量连接清单或全量 source 列表（单条错误 `data` 载荷 ≤ 4 KB）。
- **错误信封协同（加法合同）**：本条的拒绝回执继续经既有公开反馈投影（`REQ-0259`）下发，不重建或替换现有字段；同列车 `REQ-0284` 的 MCP 错误信封统一为**加法式信封**（保留既有 `content[0].text` 可见文案与 `data.recovery`／`next_step`／`feedback`／`_meta.lucy` 等可信子树，仅补齐缺失的结构化字段，`traceId` 沿用既有 camelCase 命名），`REQ-0252` 的 `originLayer` 中性化字段由同源构造器注入。

## 4. 验收场景（设计期，本次不执行）

| 场景 | 验证要点 |
|---|---|
| SC-01 未同步仍严格拒绝 | 新启用表未点「同步索引并生效」时，纯明细 `lucy_query` 仍被拒绝，零 SQL 下发，同表带 `measures` 聚合查询成功 |
| SC-02 非误导文案与诚实回执 | 拒绝响应不再包含 `Access denied` 前缀，返回结构化 `reason: "field_exposure_unavailable"`、`detail_reason: "index_not_synced"`（夹具须可独立证明存在待同步变更）、`data.recovery: { owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed", traceId }`、`data.next_step.retryable: false`、`data.next_step.message` 及同次 `traceId`；不得出现表外 `owner: "admin"`／`action: "sync_semantic_index"`／顶层 `trace_id`，且不得附带全量连接或全量 source 清单 |
| SC-03 细粒度原因码脱敏区分 | 分别构造未同步（含空描述源如 `dm_fin_pl_fact` 形态）、恢复未清零（`recovery_open`）、执行层未确认、代次不一致与内部异常五类夹具，均返回对应脱敏 `detail_reason`，且不含磁盘路径或未授权对象名；不可归类原因返回中性回落码 `definition_or_generation_unavailable` 而非臆测 `index_not_synced` |
| SC-04 `lucy_explain_query` 不误读 | 对未同步源执行 `lucy_explain_query`（无度量明细），`detailPlanning` 返回与 `lucy_query` 同值的 `detail_reason`、`next_step.retryable`、`next_step.message` 与 `recovery`，并带 `detailExecutable: false`，不误导为可直接成交 |
| SC-05 WebUI 提示与直达同步 | 启用表/保存 Manifest 后未同步时，WebUI 清晰展示状态横幅与「同步索引并生效」按钮；未点击前后台不自动触发 |
| SC-06 同步后主路径闭环恢复 | 管理员按提示点击「同步索引并生效」完成后，横幅消退，原纯明细 `lucy_query` 请求原样重试成功返回数据 |
| SC-07 非管理员视图隔离 | 无发布/索引权限用户不显示可点击的同步按钮，仅展示只读状态提示 |
| SC-08 既有权限拒绝零退化 | 真实无表权/列权/字段未暴露请求仍按原权限拒绝语义返回（如 `field_not_exposed` / `tool_forbidden`），不与本条混淆 |
