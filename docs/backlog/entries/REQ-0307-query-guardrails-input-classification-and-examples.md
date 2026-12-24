# REQ-0307：0.44.x 查询护栏前置校验、LUCY-037 输入错误归类与 explicit_table_required 示例/维度修复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0307` |
| 类型 | `事故修复` |
| 优先级 | `P0`（`v0.44.0` 现网 UAT 唯一不通过项 FP-16 + FP-12 明确缺陷；不入既有核心分母） |
| 阶段 | `S5`（PR #202 已合入 `main`，2026-12-23 完成隔离 Docker `lean` 纯 MCP UAT PASS 与功能合同收口；以 Spec 头部「阶段」格为唯一事实源） |
| 目标环境 | Lucy MCP Proxy（目标列车 `v0.44.1`） |
| Spec | [0.44.x 查询护栏前置校验、LUCY-037 输入错误归类与 explicit_table_required 示例/维度修复 Spec](../../specs/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-spec.md)（`v1.0`） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未完成 S2 独立终审与 S3 开发授权前，禁止修改运行代码 |

## 来源与背景

- 提出日期 / 来源：2026-12-23，源自 `0.44.0` 现网能力修复验证（`FP-16 / LUCY-037` 失败用例 `FP16-02 / 03 / 04`、复核漏捕项 `FP16-01`，以及 `FP-12 / REQ-030-113` 观察项 `infer_unique / infer_ambiguous`）。
- 现象或痛点：
  1. **U-01（`LUCY-037`）**：查询引用不存在的 `measures` 或 `dimensions`、或在 `measures[].expr` 中传入子查询时，请求直通上游失败后落入 `upstream_query_error: "unknown"`，返回 `feedback.category = "unknown"` 并诱导“请重试同一请求”；且 `granularity_type_mismatch`（`FP16-01`）虽在本地护栏拦截成功，但漏配于 `inquiry-feedback.ts`、`detail-recovery.ts` 与 `audit-classification.ts`，导致 `feedback.category` 仍为 `"unknown"`。
  2. **U-05（`REQ-030-113`）**：宽权限角色带 `connectionId` 缺 `sourceName` 触发 `explicit_table_required:<empty>` 时，`mcp-proxy.ts` 未按 `connectionId` 过滤候选来源即 `.slice(0, 6)`，导致 `examples` 混入跨连接表且缺失 `sourceName`、不可重放；同时硬编码 `failureDimension: "权限拒绝"`，与 `category=input` 及 `failure-dimension.test.ts` 既有合同（`"用法与语义"`）冲突。

## 期望方向（非实现承诺）

- 以本地语义清单前置校验为主路径拦截不存在的 `measures` / `dimensions` 与 `measures[].expr` 子查询，统一归类为 `feedback.category = "input"`、`retryable = false`、`recovery.action = "fix_input"`，彻底消除确定性输入错误的误导性重试。
- 补齐 `granularity_type_mismatch` 及新增本地 reason 码在 `inquiry-feedback.ts`、`detail-recovery.ts`、`audit-classification.ts` 的三处映射一致性。
- 修正 `explicit_table_required:<empty>` 的 `examples` 严格按 `connectionId` 过滤并补齐可重放参数，修正 `failureDimension` 为 `"用法与语义"`（仅 `explicit_table_required:<table>` 保持 `"权限拒绝"`）。

## 非目标与边界

- 不放宽 RLS 受保护表既有查询形态限制（`REQ-0137` 默认关闭边界保持不变）。
- 不以正则解析不可信上游错误正文作为主归因机制。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本：[v0.44.1 补丁范围](../../releases/v0.44.1-scope.md)
- 关联既有需求：[REQ-030-113](REQ-030-113-query-argument-normalization.md)
