# Skill 在线维护与 Eval 质量评测全域 MCP Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-13 |
| 稳定 ID | REQ-0265 |
| 目标版本 | v0.50.0 |
| 本次优化计划版本 | v0.50.0 |
| 优先级 | P1（`v0.50+` 远期高阶域扩展） |
| 状态 | S1｜配对 Spec 草案；委托人 2026-12-13 批准挂入 v0.50+ 并授权起草套件；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 架构对齐 | MCP §1.6 · MCP §4.5 · MCP §6.1 · MCP Phase 3 · AUTH-02 |
| 授权边界 | 本次仅获远期 Spec／Plan 文档起草授权；在 `v0.45.0` 工具注册表（`REQ-0252`）与职责分授（`REQ-0251`）闭环前不启动运行开发 |
| 验收 | [Spec](../specs/lucy-20261213-ops-skill-and-eval-domain-mcp-spec.md) SC-01–SC-12；全部未执行 |

## 目标

在 `v0.50+` 基于 `ToolRegistry` 与职责分授底座，封装既有 `webui/server/skills/writer.ts` 与 Eval 后端，交付 `gov_skill_apply`、`obs_eval_get`、`obs_eval_trend_get`、`gov_eval_suite_apply` 与 `gov_eval_run_start`，打通无头治理质量闭环。

## 开工前置

1. `v0.45.0` 的 `REQ-0252`（单一工具注册表）与 `REQ-0251`（职责分授）已完成功能合同收口。
2. 本条配对 Spec 通过终稿确权（S2），并另获委托人运行代码开发授权（S3）。
3. 最低充分夹具档 `lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），准备小批量 Skill 与 Eval Suite 专属夹具。

## 后续实施步骤（开发授权后执行）

| 步骤 | 范围 | 对应验收 |
|---|---|---|
| 1 | 在 `ToolRegistry` 声明注册 5 个规范工具与 `OpsGrant` 域范围（`skill_scope` / `suite_scope`），落实读写与异步动作分授 | SC-01、SC-12 |
| 2 | 实现 `gov_skill_apply` 封装 `webui/server/skills/writer.ts`（`preview → commit`、静态校验、锁内复核、幂等与审计） | SC-02、SC-03、SC-04 |
| 3 | 实现 `obs_eval_get` 与 `obs_eval_trend_get`（分页、截断与 ODC 诚实披露信封） | SC-05、SC-06 |
| 4 | 实现 `gov_eval_suite_apply` 与 `gov_eval_run_start`（并发/速率限流、角色 ACL 隔离、异步状态与取消）及端到端质量闭环验收 | SC-07–SC-11 |

## 浏览器验证

不适用：本条为纯 MCP 控制面工具，不修改 WebUI 界面（既有页面回归若纳入 UAT 时另按前台浏览器规范执行）。

## 验收

按配对 Spec SC-01–SC-12 逐项取证；Day-0 优先验证 Skill 修改与 Eval 触发的纯 MCP 正反路径及越权/并发限流保护。

## 完成定义

- 当前阶段（本轮）：落盘 `REQ-0265` 需求条目、Spec 与 Plan，挂入 `v0.50.0-scope.md`，通过文档形态与术语门禁；不改运行代码、不产生 UAT 结果。
- 功能收口阶段（远期授权实施后）：SC-01–SC-12 取得完整自动化与 Docker 纯 MCP 落盘证据后推进至 `S5`。本条收口不表示可上线。

## 风险

| 风险 | 缓解与验收约束 |
|---|---|
| 频繁触发 `gov_eval_run_start` 导致执行层资源耗尽 | 显式动作授权 + 服务端并发槽位与速率限制保护，超限拒绝不阻塞正常问数（SC-08、SC-11） |
| 通过 Eval Suite 间接探测未授权业务数据 | 被测身份严格走目标角色真实 ACL，禁止调用者指定高于自身或未获授的提权身份（SC-09） |
