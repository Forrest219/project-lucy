# 纯明细查询同步索引引导与非误导性拒绝回执 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 | 2026-12-18（2026-12-19 S2 终稿确权） |
| 稳定 ID | REQ-0212 |
| 目标版本 | v0.44.0（2026-12-18 激活挂入；2026-12-19 完成 S2 确权并推进至 S3） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P1（主路径可用性缺口；不入既有核心分母） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 |
| 状态 | S5｜配对 Spec v1.0，功能合同已收口（联合跑次范围）：随 REQ-0286 Wave 1/2 隔离 Docker lean UAT 覆盖共享链路并回归 99/99；独立 UAT-SUITE-DETAIL-SYNC-GUIDANCE 未单独执行；≠ 可上线 |
| 授权边界 | 后端、MCP 与 WebUI 运行代码已合入 `main`（PR #155 `8d65fdf4` + PR #160 `5da0a30b`）；2026-12-20 随 REQ-0286 联合跑次收口 S5（独立 DSG 套件未单独执行）；≠ 可上线 |
| 验收 | [Spec](../specs/lucy-20261218-detail-query-sync-index-guidance-spec.md) SC-01–SC-08；2026-12-20 联合 URD 跑次覆盖共享链路＋回归单测 99/99（独立 DSG 套件未单独执行） |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0212-detail-sync-guidance`、PR 回 `main`）落地 `REQ-0212`：在坚守 `REQ-0183` fail-closed 契约与「不自动恢复」裁定的前提下，补齐 WebUI「同步索引并生效」主路径提示与 MCP 侧非误导性、可诊断的纯明细拒绝回执。

## 开工前置

1. 须先完成 Spec 终稿确权（`S2`）并由委托人另发运行代码开发授权（`S3`）。
2. 从最新 `origin/main` 拉取基线并记录完整 SHA，确认 `REQ-0225` 与 `REQ-0235` D1/D2 已在基线就位；错误信封基座为已收口的 `REQ-0259` 失败投影（`REQ-0252 Step A` 提供注册表/能力标识解析，`REQ-0284` 提供信封增量，本条不自建第二生产者）。
3. 核对共享热点文件 `webui/server/proxy/mcp-proxy.ts` 与 `webui/server/proxy/detail-grain.ts` 的近期变更，避免覆盖 `0.43` 已收口主路径。

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/detail-grain.ts`（与同列车 `REQ-0252` 工具注册表/错误信封中性化、`REQ-0284` 错误信封统一交叉）。
- **建议合入波次**：排在 `REQ-0252` Step A（注册表/能力标识）与 `REQ-0284` §2.5 信封增量之后，共享 `inquiry-feedback.ts`/`REQ-0259` 唯一投影；避免在 `mcp-proxy.ts` 反复合并冲突。

## 实施任务拆分（待 S2 确权与 S3 开发授权后执行）

1. **Task 1：细分并透传脱敏 `detail_reason`**
   - 位置：`webui/server/proxy/detail-grain.ts`、`webui/server/publish-authority.ts`、`webui/server/proxy/mcp-proxy.ts`。
   - 内容：以 `REQ-0235`/`REQ-0236` 既有 `detail_reason` 映射为基线保留既有码（含 `detail_grain_internal_error` 按 REQ-0235 D2 不变），仅对发布权威未证明分支新增四个脱敏细化子码（`index_not_synced` / `recovery_pending` / `execution_unconfirmed` / `generation_mismatch`）并维护覆盖全部 `PublishAuthorityUnavailableReason` 与 detail-grain stage 的穷举映射表（无映射者保持 `definition_or_generation_unavailable`），零路径/内部标识泄露。
2. **Task 2：改造 `lucy_query` 与 `lucy_explain_query`（按 `capabilityId` 路由）明细拒绝回执**
   - 位置：`webui/server/proxy/mcp-proxy.ts`。
   - 内容：移除 `field_exposure_unavailable` 面向调用方文案中的 `Access denied` 前缀；按 `REQ-0284` v0.6-draft §2.6 与 `REQ-0236` 既有语义，按 §2.2 判别联合逐分支输出：覆盖 `detail-grain.ts` 全部 9 stages（`PublishedContentUnavailableError`、`attempt_reference_invalid`、`release_reference_invalid` 归 `definition_or_generation_unavailable`，不归入 D2 或同步引导）；仅四类发布权威子码附 `recovery={owner:"governance",action:"handoff",phase:"planning",executionStatus:"not_executed",traceId}`、`next_step.retryable:true`、`repair`（`recovery_pending` 引导先关闭恢复、禁同步引导）、`trace_id`；`detail_grain_internal_error` 保持 REQ-0235 D2；`lucy_explain_query`/`data_query_explain` 按 `capabilityId` 早返回且仅四类子码附 `detailExecutable:false`（`isError` 保持省略）；`grain_not_exposed` 保留既有 `detail_reason` 且无 recovery；真实权限拒绝零回归。
3. **Task 3：来源级发布状态、MCP 热路径缓存与全局发布确认后端接口**
   - 位置：`webui/server/index.ts`、`webui/server/publish-authority.ts`、`webui/server/publish-workbench-state.ts` 及既有 reindex 路由。
   - 内容：提供按 `(connectionId, schema, sourceName)` 的待发布差异、`sourcePendingDigest`/`globalPendingDigest`、当前生效证明状态；MCP 热路径使用 generation 绑定来源级只读缓存（禁每次查询全扫 `readPublishPendingSnapshot`，失效 fail-closed 退回 `definition_or_generation_unavailable`）；确认页展示实际受影响全部来源；reindex 锁内校验权限、显式传入的 `pendingDigest`（未传保持向后兼容）、恢复状态与并发；`recovery_open` 拒绝（409）并提示先关闭恢复；只读/普通用户直接 POST 被拒（401/403 零写入）；旧发布仍可用时仅提示待发布变更。
4. **Task 4：WebUI 发布权威横幅与「同步索引并生效」直达引导**
   - 位置：`webui/src/` 语义资产/数据源接入与发布页面（消费新来源级诊断接口，复用 `POST /api/semantic-assets/reindex` 与全局确认流程）。
   - 内容：按来源级状态枚举展示横幅；`recovery_pending` 仅引导关闭恢复、不显示一键同步按钮；管理员（`owner｜operator`）确认页展示受影响范围并带全局 `pendingDigest`；普通登录用户/无管理员权限会话只读提示无按钮；旧发布继续可用时不误报拦截；禁止自动触发。
5. **Task 5：单测与隔离 Docker UAT 套件**
   - 复用已登记 `UAT-SUITE-DETAIL-SYNC-GUIDANCE`（Spec 用例 DSG-R0/01–08）并补：来源级状态后端接口与热路径缓存、全局确认页受影响范围/global digest、跨来源并发变更/摘要冲突/直接越权 POST/重复点击/`recovery_open` 禁同步 CTA 与 409 拒绝/旧版本继续可用/聚合准入不足 BLOCKED 规则；WebUI 真实前台浏览器与分列计时。

## 验收

- 必过单元测试：覆盖 5 类 `detail_reason` 映射、无 `Access denied` 前缀、脱敏断言、`lucy_explain_query` 不可执行摘要与 WebUI 权限隔离渲染。
- 必过隔离 Docker UAT（`UAT-SUITE-DETAIL-SYNC-GUIDANCE`）：SC-01–SC-08 全量通过，重点验证「未同步仍 fail-closed 拒绝」与「点击同步后同请求纯明细原样跑通」双轨。

## 完成定义

- 所有改动通过单任务短分支 `feat/req0212-detail-sync-guidance` PR 合入 `main`，不改 `VERSION`，不建 `lucy-v0.44` 分支。
- 必检全绿：`npm run lint:spec-suite`、`npm run lint:version`、`spec-and-webui`、`docker-smoke`、`k8s-static`、`k8s-upgrade-gate`、`ci-required`。
- 配对 UAT 套件实跑 PASS 并落盘收口记录后，方可申请升级至 `S5`。

## 风险

- **文案改动破坏旧监控/断言**：部分既有单测或外部脚本可能匹配 `Access denied` 字样。应对：保持机器码 `reason: "field_exposure_unavailable"` 不变，并在单测改造中显式切换为按 `reason` 与 `detail_reason` 断言。
- **热点文件冲突**：`mcp-proxy.ts` 与 `REQ-0252`、`REQ-0284` 高度重叠。应对：严格按波次串行合入，并在开线前同步最新 `origin/main`。
- **误引入静默自动触发**：WebUI 若在页面加载或保存时自动调用 `reindex` 将违反 2026-12-09 裁定。应对：明确约束仅由管理员显式点击触发并在单测中断言零自动 POST。
