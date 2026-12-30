# REQ-0284：`lucy_query` 排序维度别名支持与 MCP 错误信封一致性

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0284` |
| 类型 | 事故修复 |
| 优先级 | P0 · 升级阻断 |
| 阶段 | S5｜功能合同已收口（v1.0 / LUCY-058；实机 33/33 PASS + 回归 14 套件 303/303 PASS；≠ 可上线） |
| 目标版本 | [v0.45.1 增补](../README.md#p0-0451) |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1 并定稿。本轮开发授权已获得，含代码修复、验证与 CI，按实测逐项推进至 S5。未授权出包或生产部署。 |
| 本次合同 | LUCY-058 · [Spec](../../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) · [Plan](../../plans/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md) · [UAT](../../qa/uat/suites/orderby-alias-error-envelope/suite.md) · [终审](../../reviews/2026-12-30-v0451-contract-review.md) · [S5 跑次](../../qa/uat/suites/orderby-alias-error-envelope/runs/2026-12-30-req0284-v0451-s5/report.md) · [收口记录](../../reviews/2026-12-30-req0284-v0451-s5-closure.md) |
| 历史判定 | v0.6-draft · v0.44.0 · S4.1，PR #160 已合入，原 UAT NOT RUN，原独立签字缺口保留，本次不追认旧跑次 |

## 来源与背景

### 2026-12-30 · 财务分组聚合排序与可恢复错误回执

- 任务：按资产负债项目汇总金额并按业务顺序读取前 N 项，保持分组、金额及行列权限。
- 依据：分组结果按未分组裸列排序时缺少确定性。用固定限制和数据快照验证获准排序、不确定排序及合法修正。
- 决定：沿原维度别名与统一失败投影补充真实排序列的分组校验。禁止静默删除排序、自动扩充分组、任取 MIN/MAX 或改变用户度量。 [核心样例](../../qa/uat/suites/orderby-alias-error-envelope/cases.md#upgrade-0451)。可合法执行的排序按独立真值返回原粒度有序 Top N。语义不确定时给出可执行修正并由原身份完成，禁止循环重试。若固定 limit 后无排序也失败，转查公共执行链并保留原阻断。

### 原版背景与决定（按当时版本保留）

- 提出日期 / 来源：2026-12-18，Comate × Lucy MCP 工具调用日志复盘（会话 `2b3d1e67-6660-42cc-8d5a-61ff6ccf1d3e`，共 28 次 `lucy_query`）。
- 现象或痛点：
  1. **`orderBy` 别名行为不对称（日志 #05 vs #06）**：#05 使用度量别名（`measures[].name = "单据数"`）排序成功；#06 使用维度别名（`dimensions[].name = "流程类型"`）排序，在耗时 2,214 ms 走到下游执行引擎后报错 `ORDER BY field '流程类型' is not a recognized measure or dimension in this query`。`lucy_query` 的 Tool Schema 描述也未说明这一限制。
  2. **MCP 错误载荷契约分裂（日志 #06、#07、#10–#25）**：代理层护栏拦截（如 #07 `ambiguous_field`）返回结构化 JSON（`{"reason", "repair", "failureDimension"}`），而下游透传错误（#06）与明细预检拒绝（#10–#25）在宿主侧显示为纯文本（部分为宿主包装前缀 `MCP tool failed:`，须以原始 JSON-RPC 回包为准，不将宿主展示当作代理线上固定返回形状），客户端无法用统一结构解析错误码、可重试性与修复建议。

## 期望方向（非实现承诺）

- 在 `lucy_query` / `lucy_explain_query` 参数解析层支持 `orderBy[].field` 引用当前查询已声明的 `dimensions[].name` 别名，并在权限校验与下发前还原为规范源字段，与 `measures[].name` 行为对齐；同步补全 Tool Schema 说明。
- 统一 MCP 代理层与上游透传错误的返回信封为结构化 JSON（含 `reason`、`repair`、`retryable`、`failureDimension`、`trace_id`，对齐 `REQ-0252` 中性化契约）。

## 非目标与边界

- 单来源查询下裸字段自动限定（如日志 #07）由同列车 `REQ-030-113` 承接，本条不重复实现。
- 不修改下游 KTX 引擎内部查询语法，不放宽任何 ACL、行权限或字段暴露检查。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 0.44 范围单：[docs/releases/v0.44.0-scope.md](../../releases/v0.44.0-scope.md)
- 配对 Spec：[lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md](../../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)
- 配对 Plan：[lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md](../../plans/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md)
- 评审记录：[第一轮](../../reviews/2026-12-18-req0284-spec-adversarial-review-r1.md) · [第二轮](../../reviews/2026-12-18-req0284-spec-adversarial-review-r2.md) · [第三轮](../../reviews/2026-12-18-req0284-spec-adversarial-review-r3.md) · [第四轮](../../reviews/2026-12-18-req0284-spec-adversarial-review-r4.md) · [第五轮 Codex](../../reviews/2026-12-18-req0284-spec-adversarial-review-r5-codex.md) · [第五轮 tl](../../reviews/2026-12-18-req0284-spec-adversarial-review-r5-tl.md)（均 BLOCKED，维持 S1）
- 协同条目：`REQ-030-113`（查询参数推断与歧义修复）、`REQ-0252`（工具注册表与错误信封 `originLayer` 中性化）、`REQ-0212`（纯明细拒绝回执）、[`REQ-0291`](REQ-0291-query-filter-field-validation-and-segment-misuse.md)（过滤字段前置校验与非列过滤误用归因；现场 `trace_4a856143` 证据）
