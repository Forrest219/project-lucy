# REQ-0278：行权限受限源只读元数据主路径打通与拒绝文案修正

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0278` |
| 类型 | `事故修复` |
| 优先级 | `P0`（第一性原理：主路径可用性优先；2026-12-16 委托人指定纳入 `v0.43.0` 升级核心能力，防 0.43 升级后行权限用户元数据路径彻底断路） |
| 阶段 | `S5`（功能合同已收口；阶段以 Spec 头部为唯一事实源；2026-12-17 lean Docker 实跑、6 套 Vitest 139/139 与 `mip local` 局部对照全 PASS；≠ 可上线；≠ 发布取证） |
| 目标版本 | `v0.43.0`（核心能力／发版阻断项） |
| 授权边界 | S5 功能合同已收口，证据见 [2026-12-17 报告](../../qa/uat/suites/row-policy-scoped-metadata/runs/2026-12-17-req0278-lean-docker/report.md)；≠ 可上线；≠ 发布取证 |

## 来源与背景

- 提出日期 / 来源：2026-12-16，源自 `REQ-0247`（工单 P1-1）现场取证及本机隔离 Docker 对照实验（[实验报告](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md) 实验 A／B／C）。
- 现象与一手实证：
  1. **元数据主路径死循环**：在 `row_access: scoped` 源上，唯一官方的字段/口径读取工具 `lucy_read_source`（及 `lucy_freshness`）被 `webui/server/proxy/acl.ts:6089-6096`（`ROW_POLICY_UNWRAPPED_TOOLS`）以 `row_policy_requires_wrapped_tool` 直接拒绝；而全域元数据工具（`discover_data`、`entity_details`、`dictionary_search`、`sl_validate`）被 `unscoped_metadata_requires_full_inventory` 隐藏并拒绝，其拒绝文案又把 Agent 导回「下一跳：`lucy_catalog` → `lucy_read_source` → `lucy_query`」；`lucy_catalog` 只返回表名与描述，不返回列与度量。对照组（无行权限角色）`lucy_read_source` 正常返回完整 YAML，证实断点仅由行权限门禁触发。
  2. **拒绝文案自相矛盾**：`lucy_read_source`（`row_policy_requires_wrapped_tool`）与 `measures[].expr`（`invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`）的拒绝文案均输出「可用来源：`superstore_orders`。请改用当前角色已授权的来源：`superstore_orders`」，且被分类为通用权限拒绝。
  3. **`next_tools` 指向死路**：越界查询返回的 `scope_intersection_empty.next_tools` 推荐 `lucy_read_source` 与 `lucy_freshness`，两者在受限角色下均被同一门禁拒绝。
  4. **0.43 升级断路风险**：生产 `v0.40.0` 上受限 Agent 靠向 `lucy_query` 传 `__probe__` 借 KTX 报错的 `Available:` 清单绕过死循环；最新 `main`（含 `REQ-0259`）已将 KTX 报错包装为通用中文「失败原因尚未确认…请重试同一请求」，不再回显 `Available:`。若不先打通行权限源的只读元数据路径，升级 `v0.43.0` 后行权限受限用户将失去所有获取表列/度量的路径。

## 期望方向（非实现承诺）

- 打通 `row_access: scoped` 源的 `lucy_read_source`（及评估 `lucy_freshness`）只读元数据读取主路径：元数据读取不暴露未授权业务行数据、遵守列级可见性裁剪，并确保合法受限角色能顺畅走完 `lucy_catalog` → `lucy_read_source` → `lucy_query`。
- 修正 `row_policy_requires_wrapped_tool` 与 `measures_expr_forbidden_on_scoped` 的错误分类与自相矛盾文案；确保 `scope_intersection_empty.next_tools` 只推荐当前身份实际可用的工具。
- 验收须同时覆盖「行权限约束仍强制生效」与「合法受限用户（含纯 MCP）主路径可用」。

## 非目标与边界

- 不放宽行权限对实际业务行数据的强制过滤（`forced_filters` 必须继续强制注入）。
- 不改 WebUI 导航 IA；不在此条中混入管理端仿真界面（归 `REQ-0280`）或越界无维度聚合提示/确定性错误归因（归 `REQ-0279`）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 一手对照实验证据：[2026-12-16-req0247-rowperm-capability-gap-experiments.md](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md)
- 关联事故与姊妹条目：[REQ-0247](REQ-0247-ktx-probe-column-compiler-leak-fix.md) · [REQ-0279](REQ-0279-row-policy-scope-explainability-and-field-error-attribution.md) · [REQ-0280](REQ-0280-admin-row-policy-runtime-verification-and-view-consistency.md)
- 目标版本范围单：[v0.43.0 发版范围单](../../releases/v0.43.0-scope.md)
- 配对 Spec / Plan：[Spec](../../specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md)（v1.0，S2 终稿已确权）· [Plan](../../plans/lucy-20261216-row-policy-scoped-metadata-main-path-plan.md)（v1.0）· [UAT](../../qa/uat/suites/row-policy-scoped-metadata/suite.md)（NOT RUN）
