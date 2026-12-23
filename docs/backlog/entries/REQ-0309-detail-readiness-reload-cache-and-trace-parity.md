# REQ-0309：执行层重载同步刷新明细就绪缓存、单源受阻口径校准与 field_exposure_unavailable trace 补齐

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0309` |
| 类型 | `稳定性修复` |
| 优先级 | `P1`（合并 0.44.0 现网验证 U-04 P2 与 U-03 P1；不入既有核心分母） |
| 阶段 | `S5`（PR #204 已合入 `main`，2026-12-23 完成隔离 Docker `lean` UAT PASS 与功能合同收口；以 Spec 头部「阶段」格为唯一事实源） |
| 目标环境 | Lucy WebUI Server & MCP Proxy（目标列车 `v0.44.1`） |
| Spec | [执行层重载同步刷新明细就绪缓存、单源受阻口径校准与 field_exposure_unavailable trace 补齐 Spec](../../specs/lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-spec.md)（`v1.0`） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未完成 S2 独立终审与 S3 开发授权前，禁止修改运行代码 |

## 来源与背景

- 提出日期 / 来源：2026-12-23，源自 `0.44.0` 现网能力修复验证（`FP-14 / REQ-0295` 用例 `FP14-04`、`FP-10 / REQ-0212 / REQ-0286` 用例 `FP10-05 / 06`）。
- 现象或痛点：
  1. **U-04（重载缓存粘滞）**：`POST /api/admin/mcp-runtime/reload` 成功后未刷新 `detail-readiness-runtime.ts` 中的 `runtimeState.lastReport`，导致 `/api/health` 中 `detailReadiness` 仍滞留旧缓存 `degraded_unverified`，需额外调用 `publish-authority` 才刷成 `ready`。
  2. **U-03（单源受阻口径撕裂与 trace 缺失）**：`detail-readiness-self-check.ts` 在 `pa.proven === true` 时硬编码 `detailBlockedSourcesCount: 0`，无法反映单源定义/grain 不可用导致的实际受阻；同时 `field_exposure_unavailable` 拒绝路径未在 `mcp_tools_call` trace 中附着结构化 `detailExecution` 诊断字段。

## 期望方向（非实现承诺）

- 在 `POST /api/admin/mcp-runtime/reload` 成功收尾路径同步刷新一次 `detailReadiness` 缓存（避免在高频 `/api/health` 轮询中引入同步 I/O 重算）。
- 校准 `detail-readiness-self-check.ts` 中 `detailBlockedSourcesCount` 与 `blockedReasonCodes` 的单源口径，避免全局 `proven=true` 时掩盖单源受阻。
- 在 `field_exposure_unavailable`（含 `definition_or_generation_unavailable`）拒绝路径补齐 `mcp_tools_call` trace 的结构化 `detailExecution` 阶段与原因字段。

## 非目标与边界

- 不破坏 `REQ-0286 v1.2` 的 API 枚举兼容性与 Fail-Closed 契约；不改动 `webui/server/index.ts`（避免与在途 `REQ-0302` 冲突）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本：[v0.44.1 补丁范围](../../releases/v0.44.1-scope.md)
- 关联既有需求：[REQ-0286](REQ-0286-upgrade-restart-detail-readiness-self-check.md) · [REQ-0295](REQ-0295-lucy040-described-gate-clear-and-reload-fallback.md) · [REQ-0212](REQ-0212-detail-query-needs-sync-index-guidance.md)
