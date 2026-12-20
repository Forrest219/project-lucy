# REQ-0279：行权限越界聚合披露与确定性字段校验错误归因

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0279` |
| 类型 | `体验修复` |
| 优先级 | `P1`（建议评估纳入 `v0.43.0` 或 `v0.45.0`） |
| 阶段 | `S0`（未立独立 Spec；待授权起草 Spec／Plan；未获开发授权） |
| 目标版本 | `—`（待排期确认） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入开发前须按 `DEVELOPMENT.md` 完成：需求澄清 → 独立 Spec → 配对 Plan → 终稿确权 → 委托人另发开发授权 |

## 来源与背景

- 提出日期 / 来源：2026-12-16，源自 `REQ-0247`（工单 P1-1）现场取证及本机隔离 Docker 对照实验（[实验报告](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md) 实验 B／C）。
- 现象与一手实证：
  1. **无维度越界聚合静默返回 `[[null]]`**：角色锁 `region = 'East'` 时，带维度的越界查询（`region = 'Southwest'`）会触发 `scope_intersection_empty`；但不带维度的聚合查询（如仅查 `total_sales` + `region = 'Southwest'`，贴近真实问句「某事业部有数吗？」）返回单行 `rows: [[null]]`、`totalRows: 1`，**不触发任何 `next_step` 或 `scope_intersection_empty`**，极易被误解为「业务上没数据」而非「不在行权限范围内」。
  2. **缺少受限用户行范围自查出口**：`answer_verifiability.caliber.systemConstraints` 仅声明「行权限注入 1 条强制过滤（值已省略）」（`omitted: true`），实际行范围取值反而间接出现在 `sql` 文本的 `WHERE` 子句中；用户/Agent 除主动调用诊断工具 `lucy_explain_query` 外，无清晰方式确认自己当前的行可见范围。
  3. **确定性字段/度量校验错误归 `upstream_error` 与 `retry_same_request`**：调用方传入不存在字段/度量触发 KTX 源校验错时，审计 `decision_reason` 仍记 `upstream_error`（污染运维故障率与工单归因）；在最新 `main`（`REQ-0259`）下，MCP 回执归为 `category: "unknown"` 且恢复建议为 `action: "retry_same_request"`，诱导 Agent 重复提交必然失败的同一请求。

## 期望方向（非实现承诺）

- 越界无交集检测覆盖无维度聚合查询（基于强制谓词与用户过滤条件交集判定，而不只依赖 `rows.length === 0`），给出清晰的行权限范围提示。
- 评估面向受限身份的安全行范围披露/自查口径（对齐权限最小暴露边界与 `answer_verifiability` 一致性）。
- 将上游 KTX 确定性字段/度量不存在校验错误从 `upstream_error` 与 `unknown / retry_same_request` 中剥离为调用方参数错，恢复指引指向（在 `REQ-0278` 修通后的）`lucy_read_source` / `lucy_catalog`。

## 非目标与边界

- 前置依赖 `REQ-0278` 打通 `scoped` 源只读元数据路径，避免恢复指引再次指向被拒工具。
- 不在此条中强行加脆弱的 `__probe__` 黑名单正则拦截，避免误杀合法双下划线业务列。
- 不改 WebUI 导航 IA。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 一手对照实验证据：[2026-12-16-req0247-rowperm-capability-gap-experiments.md](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md)
- 关联条目：[REQ-0247](REQ-0247-ktx-probe-column-compiler-leak-fix.md) · [REQ-0259](REQ-0259-inquiry-failure-explanation-and-recovery.md) · [REQ-0278](REQ-0278-row-policy-scoped-metadata-main-path.md) · [REQ-0280](REQ-0280-admin-row-policy-runtime-verification-and-view-consistency.md) · [REQ-0291](REQ-0291-query-filter-field-validation-and-segment-misuse.md)（过滤字段前置校验与非列过滤误用归因；现场 `trace_4a856143` 证据）
- 配对 Spec / Plan：待立项
