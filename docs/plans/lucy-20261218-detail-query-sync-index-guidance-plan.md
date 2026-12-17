# 纯明细查询同步索引引导与非误导性拒绝回执 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-18 |
| 稳定 ID | REQ-0212 |
| 目标版本 | v0.44.0（2026-12-18 委托人批准激活并挂入 v0.44.0，推进至 S1） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P1（主路径可用性缺口；不入既有核心分母） |
| 状态 | S1｜配对 Spec 草案；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 授权边界 | 本次仅获 Spec／Plan 文档起草授权（推进至 S1）；禁止在取得终稿确权（S2）与开发授权（S3）前修改运行时代码或执行 UAT |
| 验收 | [Spec](../specs/lucy-20261218-detail-query-sync-index-guidance-spec.md) SC-01–SC-08；全部未执行 |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0212-detail-sync-guidance`、PR 回 `main`）落地 `REQ-0212`：在坚守 `REQ-0183` fail-closed 契约与「不自动恢复」裁定的前提下，补齐 WebUI「同步索引并生效」主路径提示与 MCP 侧非误导性、可诊断的纯明细拒绝回执。

## 开工前置

1. 须先完成 Spec 终稿确权（`S2`）并由委托人另发运行代码开发授权（`S3`）。
2. 从最新 `origin/main` 拉取基线并记录完整 SHA，确认 `REQ-0225` 与 `REQ-0235` D1/D2 已在基线就位；若 `REQ-0252` Step A 已合入，直接复用其加法式错误信封基座（保留既有可信子树，仅补结构化字段）。
3. 核对共享热点文件 `webui/server/proxy/mcp-proxy.ts` 与 `webui/server/proxy/detail-grain.ts` 的近期变更，避免覆盖 `0.43` 已收口主路径。

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/detail-grain.ts`（与同列车 `REQ-0252` 工具注册表/错误信封中性化、`REQ-0284` 错误信封统一交叉）。
- **建议合入波次**：排在 `REQ-0252` Step A（内部注册表与错误信封基座）之后，与 `REQ-0284` 保持错误载荷字段同源，避免在 `mcp-proxy.ts` 反复合并冲突。

## 实施任务拆分（待 S2 确权与 S3 开发授权后执行）

1. **Task 1：按证据细分并透传脱敏 `detail_reason`**
   - 位置：`webui/server/proxy/detail-grain.ts`、`webui/server/publish-authority.ts`、`webui/server/proxy/mcp-proxy.ts`。
   - 内容：让 `captureDetailGrainView`／`resolvePublishedDetailGrain` 透传可证明原因（含 `PublishAuthorityUnavailable.reason`；当前仅透传 `proof.state === "unavailable"`）；在 `mcp-proxy` 增补「现有 reason/stage → 公开 `detail_reason`」白名单映射表（`index_not_synced` / `recovery_pending` / `execution_unconfirmed` / `generation_mismatch` / `detail_grain_internal_error`，映射关系以 Spec §2.2 第 2 条为准），不可归类原因回落到中性码 `definition_or_generation_unavailable`，零路径/内部标识泄露；保留 `no_grain` / `row_identity_unproven` / `definition_invalid` / `grain_not_exposed` 既有分支与机器码不变。
   - 契约登记：将新增 `detail_reason` 值同步登记到 `detail-recovery.ts` 的 `HANDOFF_REASONS`、`mcp-proxy.ts` 的 `governanceReasons`、`inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY` 与 `audit-privacy.ts` 的公开码允许表，确保 `recovery`、拒绝分类与反馈类别投影不缺失。
2. **Task 2：改造 `lucy_query` 与 `lucy_explain_query` 明细拒绝回执**
   - 位置：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/detail-recovery.ts`（复用既有投影）。
   - 内容：移除 `field_exposure_unavailable` 面向调用方文案中的 `Access denied` 前缀并改为中性运维态表述；**沿用既有 `recovery` 契约**输出 `data.recovery = { owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed", traceId }`（治理交接族；`detail_grain_internal_error` 维持不输出 `recovery`），`data.next_step.retryable` 对 `index_not_synced`／`recovery_pending`／`execution_unconfirmed`／`generation_mismatch` 为 `false`、`detail_grain_internal_error` 维持 `true`，`data.next_step.message` 按 `detail_reason` 给出对应管理员/运维处置指引；既有已授权诊断 `next_step.calls` 保持不删减；**不引入** `owner: "admin"`、`action: "sync_semantic_index"`、顶层 `trace_id` 或顶层 `retryable` 等表外字段。`lucy_explain_query` 在 `detailPlanning` 中以同源函数投影相同 `detail_reason`／`next_step`／`recovery`，并补 `detailExecutable: false`。
   - 既有断言更新：`sqlite-detail-grain-publish.test.ts` 等对旧 `detail_reason` 与 `next_step.retryable` 的断言须按公开契约逐项更新并补齐 `recovery` 契约测试。
3. **Task 3：WebUI 发布权威横幅与「同步索引并生效」直达引导**
   - 位置：`webui/src/` 语义资产/数据源接入与发布页面（复用 `GET /api/semantic-assets/publish-authority` 与 `POST /api/semantic-assets/reindex`）。
   - 内容：启用表或保存 Manifest 后若发布权威未证明，展示状态横幅与管理员直达同步入口；非管理员仅见只读提示；禁止自动触发。
4. **Task 4：单测与隔离 Docker UAT 套件**
   - 新增 `UAT-SUITE-DETAIL-SYNC-GUIDANCE`，覆盖 SC-01–SC-08（含未同步仍拒绝、同步后恢复、五类原因码脱敏＋中性回落码与真实权限拒绝零退化）。

## 验收

- 必过单元测试：覆盖 5 类 `detail_reason` 映射与中性回落码、无 `Access denied` 前缀、脱敏断言、公开 `recovery` 契约形状（`{ owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed", traceId }`，且不出现表外 `owner:"admin"`／`action:"sync_semantic_index"`／顶层 `trace_id`）、`next_step.retryable` 逐值断言、`lucy_explain_query` 同源投影与 `detailExecutable: false`、以及 WebUI 权限隔离渲染。
- 必过隔离 Docker UAT（`UAT-SUITE-DETAIL-SYNC-GUIDANCE`）：SC-01–SC-08 全量通过，重点验证「未同步仍 fail-closed 拒绝」与「点击同步后同请求纯明细原样跑通」双轨。

## 完成定义

- 所有改动通过单任务短分支 `feat/req0212-detail-sync-guidance` PR 合入 `main`，不改 `VERSION`，不建 `lucy-v0.44` 分支。
- 必检全绿：`npm run lint:spec-suite`、`npm run lint:version`、`spec-and-webui`、`docker-smoke`、`k8s-static`、`k8s-upgrade-gate`、`ci-required`。
- 配对 UAT 套件实跑 PASS 并落盘收口记录后，方可申请升级至 `S5`。

## 风险

- **文案改动破坏旧监控/断言**：部分既有单测或外部脚本可能匹配 `Access denied` 字样。应对：保持机器码 `reason: "field_exposure_unavailable"` 不变，并在单测改造中显式切换为按 `reason` 与 `detail_reason` 断言。
- **热点文件冲突**：`mcp-proxy.ts` 与 `REQ-0252`、`REQ-0284` 高度重叠。应对：严格按波次串行合入，并在开线前同步最新 `origin/main`。
- **误引入静默自动触发**：WebUI 若在页面加载或保存时自动调用 `reindex` 将违反 2026-12-09 裁定。应对：明确约束仅由管理员显式点击触发并在单测中断言零自动 POST。
- **公开恢复/反馈白名单漂移**：若新增 `detail_reason` 未同步登记进 `HANDOFF_REASONS`、`governanceReasons` 与 `LOCAL_REASON_CATEGORY`，`recovery` 会静默消失或拒绝类别误落 `input`／`unknown`。应对：把枚举登记列为 Task 1 必过项，并以公开信封契约单测锁定 `recovery`、`next_step.retryable` 与 `detail_reason` 的逐值对应。
