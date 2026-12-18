# 纯明细查询同步索引引导与非误导性拒绝回执 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-18 |
| 稳定 ID | REQ-0212 |
| 目标版本 | v0.44.0（2026-12-18 委托人批准激活并挂入 v0.44.0，推进至 S1） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P1（主路径可用性缺口；不入既有核心分母） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 |
| 状态 | S1｜配对 Spec 草案；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 授权边界 | 本次仅获 Spec／Plan 文档起草授权（推进至 S1）；禁止在取得终稿确权（S2）与开发授权（S3）前修改运行时代码或执行 UAT |
| 验收 | [Spec](../specs/lucy-20261218-detail-query-sync-index-guidance-spec.md) SC-01–SC-08；全部未执行 |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0212-detail-sync-guidance`、PR 回 `main`）落地 `REQ-0212`：在坚守 `REQ-0183` fail-closed 契约与「不自动恢复」裁定的前提下，补齐 WebUI「同步索引并生效」主路径提示与 MCP 侧非误导性、可诊断的纯明细拒绝回执。

## 开工前置

1. 须先完成 Spec 终稿确权（`S2`）并由委托人另发运行代码开发授权（`S3`）。
2. 从最新 `origin/main` 拉取基线并记录完整 SHA，确认 `REQ-0225` 与 `REQ-0235` D1/D2 已在基线就位；若 `REQ-0252` Step A 已合入，直接复用其统一错误信封基座。
3. 核对共享热点文件 `webui/server/proxy/mcp-proxy.ts` 与 `webui/server/proxy/detail-grain.ts` 的近期变更，避免覆盖 `0.43` 已收口主路径。

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/detail-grain.ts`（与同列车 `REQ-0252` 工具注册表/错误信封中性化、`REQ-0284` 错误信封统一交叉）。
- **建议合入波次**：排在 `REQ-0252` Step A（内部注册表与错误信封基座）之后，与 `REQ-0284` 保持错误载荷字段同源，避免在 `mcp-proxy.ts` 反复合并冲突。

## 实施任务拆分（待 S2 确权与 S3 开发授权后执行）

1. **Task 1：细分并透传脱敏 `detail_reason`**
   - 位置：`webui/server/proxy/detail-grain.ts`、`webui/server/publish-authority.ts`、`webui/server/proxy/mcp-proxy.ts`。
   - 内容：以 `REQ-0235`/`REQ-0236` 既有 `detail_reason` 映射为基线保留既有码（含 `detail_grain_internal_error` 按 REQ-0235 D2 不变），仅对发布权威未证明分支新增四个脱敏细化子码（`index_not_synced` / `recovery_pending` / `execution_unconfirmed` / `generation_mismatch`）并维护覆盖全部 `PublishAuthorityUnavailableReason` 与 detail-grain stage 的穷举映射表（无映射者保持 `definition_or_generation_unavailable`），零路径/内部标识泄露。
2. **Task 2：改造 `lucy_query` 与 `lucy_explain_query` 明细拒绝回执**
   - 位置：`webui/server/proxy/mcp-proxy.ts`。
   - 内容：移除 `field_exposure_unavailable` 面向调用方文案中的 `Access denied` 前缀；按 `REQ-0284` v0.3-draft §2.6 与 `REQ-0236` 既有语义补齐 `recovery={owner:"governance",action:"handoff",phase:"planning",executionStatus:"not_executed",traceId}`、`next_step.retryable:true`（责任方处理后原请求有效，非立即重试；顶层若含 `retryable` 同值不矛盾）、`repair` 与同次 `trace_id`；`lucy_explain_query` 仅在发布权威未证明原因下附 `detail_reason`、`detailExecutable:false`（`isError` 保持省略）；真实字段权限拒绝不带 `detail_reason`/`recovery`；同步寻找/登记测试台（INDEX、`suite-faces.json`、e2e-ledger）。
3. **Task 3：WebUI 发布权威横幅与「同步索引并生效」直达引导**
   - 位置：`webui/src/` 语义资产/数据源接入与发布页面（复用 `GET /api/semantic-assets/publish-authority` 与 `POST /api/semantic-assets/reindex`）。
   - 内容：启用表或保存 Manifest 后若发布权威未证明，展示状态横幅与管理员直达同步入口；非管理员仅见只读提示；禁止自动触发。
4. **Task 4：单测与隔离 Docker UAT 套件**
   - 新增 `UAT-SUITE-DETAIL-SYNC-GUIDANCE`，覆盖 SC-01–SC-08（含未同步仍拒绝、同步后恢复、四类原因码脱敏与真实权限拒绝零退化）。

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
