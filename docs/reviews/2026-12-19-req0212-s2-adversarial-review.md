# REQ-0212 Spec 套件 S2 对抗性评审与 S3 确权记录

| 元数据 | 内容 |
|---|---|
| 评审日期 | 2026-12-19 |
| 评审目标 | 针对 `REQ-0212`（`v0.3-draft`）执行 S2 终稿前对抗性评审，检验是否达到 S2 终稿确权与 S3 开发授权标准 |
| 评审对象 | [Spec](../specs/lucy-20261218-detail-query-sync-index-guidance-spec.md) · [Plan](../plans/lucy-20261218-detail-query-sync-index-guidance-plan.md) · [UAT Suite](../qa/uat/suites/detail-sync-guidance/suite.md) · [Cases](../qa/uat/suites/detail-sync-guidance/cases.md) · [Fixtures](../qa/uat/suites/detail-sync-guidance/fixtures.md) · [需求正文](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md) |
| 评审结论 | **PASS（经委托人 2026-12-19 批准 S2 终稿确权并授予 S3 运行代码开发授权，升级至 `v1.0`）** |
| 评审方法 | 只读核对运行代码（`webui/server/proxy/detail-grain.ts`、`webui/server/proxy/mcp-proxy.ts`、`webui/server/index.ts`、`webui/server/publish-authority.ts`、`webui/server/proxy/inquiry-feedback.ts`、`webui/server/proxy/audit-classification.ts`、`webui/server/proxy/audit-trace-span.ts`、`webui/src/pages/`）、架构裁决台账与三本台账 |

## 1. 对抗性核验要点与实现落地防线

对照运行代码核查 `v0.3-draft` 合同，确认 Spec 与 Plan 合同边界无内部矛盾、未放宽 `REQ-0183` fail-closed 契约且与 `REQ-0225` / `REQ-0284` / `REQ-0286` 职责清晰。实现阶段须严守以下 5 项代码级防线：

| 编号 | 核验项 | 代码证据与落地要求 | 风险等级 |
|---|---|---|---|
| R-1 | 条件性 `index_not_synced` 须接入 generation 绑定源级待同步缓存 | `mcp-proxy.ts` 调用 `mapDetailUnavailableToGuidance` 必须传入 `hasPendingChanges`（由 generation 绑定的源级 pending diff 内存缓存提供），否则 `baseline_missing` / `release_missing` 等 6 个条件性 `proofReason` 会退化为 `definition_or_generation_unavailable` | P0 |
| R-2 | `respondInvalidArguments` 不得覆盖 `recovery`、不得错归 `input`、不得带 `Access denied:` 前缀 | `mcp-proxy.ts:8525-8545` 须将 4 个发布同步子码（`index_not_synced` / `recovery_pending` / `execution_unconfirmed` / `generation_mismatch`）纳入 `governanceReasons`，优先保留 `data.recovery` 并透传 `traceId`，且拒绝文本去除误导性 `Access denied:` 前缀 | P0 |
| R-3 | `lucy_explain_query`（含 `data_query_explain`）与审计分类一致 | `mcp-proxy.ts:3399` 对 4 类发布同步子码输出 `detailExecutable: false` 与脱敏 `detail_reason` / `recovery`；`inquiry-feedback.ts`、`audit-classification.ts`、`audit-trace-span.ts` 同步登记 4 类新子码 | P1 |
| R-4 | 源级 `publish-authority` API 收敛 `recovery_pending` 动作 | `GET /api/semantic-assets/publish-authority` 须支持源级查询并输出 `sourcePendingDigest` / `globalPendingDigest`；处于 `recovery_open`（`recovery_pending`）时禁止返回 `action: "run_sync_index"` | P0 |
| R-5 | WebUI 权限隔离与 CTA 禁点 | 前端引导横幅/状态卡消费源级 `publish-authority`；`recovery_pending` 禁止渲染一键「同步索引并生效」按钮；非 `owner`/`operator` 角色仅见只读引导，不渲染操作按钮 | P1 |

## 2. 边界与安全核查

- **fail-closed 不放宽**：未同步索引、恢复未关闭、执行未确认或代次不一致时，无度量明细仍严格拒绝，不引入读时自愈或自动 reindex。
- **零信息泄漏**：所有对外 `detail_reason`、`recovery` 与 `publish-authority` 字段均经白名单脱敏，不暴露磁盘路径、内部凭据或未授权表名。
- **验证边界**：本轮 CR 在宿主机完成单测、集成测试、前端组件测试、`tsc`/`vite build` 与全量文档/规范门禁；Docker 镜像运行态 UAT（`UAT-SUITE-DETAIL-SYNC-GUIDANCE`）保持 `NOT RUN`，留待独立 UAT 窗口执行。

## 3. 终稿确权与开发授权（S2 → S3）

- 2026-12-19 经委托人明确批准：完成 `REQ-0212` S2 终稿确权（Spec/Plan 升级为 `v1.0`）并授予 S3 运行代码开发授权（含后端、MCP 与 WebUI），目标完成 CR（不重建 Docker）。
