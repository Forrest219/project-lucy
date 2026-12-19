# REQ-0200 MCP 工具授权门禁与参数校验顺序不一致（白名单外工具拒绝形状分裂）

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0200 |
| 类型 | 事故修复 |
| 优先级 | P1（不入既有核心分母） |
| 来源 | G-SUITE closure C 步 LCR 取证发现 F1（2026-12-06） |
| 阶段 | S5｜功能合同已收口 |
| 目标版本 | v0.44.0（计划标签） |
| 授权边界 | 2026-12-18 委托人批准定稿并推进 Wave 1–4 落地至 S5；2026-12-19 委托人确认 Wave 4 实机验证并批准 S5 收口（`68e209a6` / `4716b9f3` / [S5 收口记录](../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)）；≠ 可上线；≠ 发布取证 |

## 现象（2026-12-06，WAL 权威候选 `750f43bc` 实测）

普通问数 Agent（`uat_qa_tester`，role `demo_readonly`）调用白名单外工具时，拒绝形状不统一：

| 调用 | 返回 | 层 |
|---|---|---|
| `lucy_catalog` | `Access denied: tool_forbidden` | 工具级拒绝（正确） |
| `wiki_search` | `Access denied: tool_forbidden` | 工具级拒绝（正确） |
| `lucy_query`（空参） | `invalid_arguments:lucy_query:connection_required` | **参数校验层**（误导：工具已入执行器） |

配置 Agent（`uat_config_tester`，role `lucy_config`）调用 `lucy_ops_semantic_source_upsert` 返回 `tool_unclassified`（本波未注册，正确）。

## 判据

- 主路径可用性第一性原理：授权判定应在参数校验之前；无权调用的返回必须是 `tool_forbidden`／`ops_not_granted:<tool>` 一层形状，不得由参数校验错误暗示「补齐参数可能放行」。
- 同类(ops/data)工具的拒绝形状应一致，错误码可与 `tool_forbidden`/`ops_not_granted` 既有术语对齐（`docs/qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-06-gday0-c-subset/report.md` F1）。

## 收口口子

- 经 MCP 入口统一：授权门禁前置（或统一错误码包装为 `tool_forbidden`）；对 `lucy_query`／`lucy_ops_*` 等所有受白名单约束的工具同样生效。
- UAT 断言补一条「无权调用 `lucy_query` 返回工具级拒绝而非参数校验错误」。

## 2026-12-12 套件优化现值

本条已形成独立 [Spec](../../specs/lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md)／[Plan](../../plans/lucy-20261212-mcp-tool-auth-guard-order-consistency-plan.md)，阶段 S1；计划版本 v0.44.0（2026-12-17 自 v0.45.0 统一调入），批次 P0。原观察及证据保留，现行合同以该 Spec 为准；未执行运行实现或 UAT。
