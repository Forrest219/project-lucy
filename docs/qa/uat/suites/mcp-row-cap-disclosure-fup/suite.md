# UAT-SUITE-MCP-ROW-CAP-DISCLOSURE-FUP — 外延臂（Agent／负控／背压／基线）

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-ROW-CAP-DISCLOSURE-FUP` |
| 总账 | REQ-0221（后续；不另开 REQ） |
| 合同版本 | Spec／Plan v0.4 外延 SC；委托人 2026-12-10 批准自核心套件拆出；**目标列车 `v0.41.0`（2026-12-10 委托人裁定自 v0.45.0 改挂回 v0.41.0 同列车非核心跟踪）** |
| 关联 | [核心套件](../mcp-row-cap-disclosure/suite.md) · [Spec](../../../../specs/lucy-20261209-mcp-row-cap-disclosure-spec.md) · [拆套记录](../../../../superpowers/plans/2026-12-10-req0221-0222-uat-suite-split.md) · [v0.41 范围](../../../../releases/v0.41.0-scope.md) |
| 环境 | 同核心 lab 或等价隔离 Docker；纯 MCP；ksxc 行为臂需 H |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict` |
| 结果 | **BLOCKED**（v0.41.0 同列车非核心跟踪。聚合、指引与旧客户端兼容已取证，复合键、宽行临界与真实 Agent 仍待补） |

## 范围

承接 Spec **SC-03 剩余臂、SC-05、SC-06、SC-07、SC-08 文档全量勾对、SC-09**。核心套件已证项不再重复作为本套件通过条件。

**列车归属：** 2026-12-10 委托人裁定自 `v0.45.0` 改挂回 `v0.41.0`（同列车非核心跟踪，不入五道闸分母）；仍须与核心套件分开记账。

## 夹具与执行前置

| 代号 | 定义 | 缺失时 |
|---|---|---|
| P-C | 已发布复合键来源 | RCD-F06 复合键臂 BLOCKED |
| P-N | 无可信行标识来源 | RCD-F06 无键臂 BLOCKED |
| P-W | 宽行临界夹具 | RCD-F07 BLOCKED |
| R | 行策略使授权视图行数 ＜ 请求上限 | RCD-F03 授权臂 BLOCKED |
| H | `ksxc` 可导出工具调用日志 | RCD-F05 BLOCKED（不得脚本冒充） |
| B | 改前基线镜像（同夹具） | 依赖 B 的臂 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| RCD-F03 | SC-03 余臂 | 授权视图 R；聚合有／无触顶；截断标记／行数不可得／`rowCap` 注入失败最小载荷 |
| RCD-F05 | SC-05 | 跨分区合计触顶；ksxc 3 次内不把截断当完整；主键与 O 一致；去重／Top-N 不拆分求和 |
| RCD-F06 | SC-06 | P-N 仍 `detail_true_rows_unavailable` 无放行；P-C→`batchHintUnavailable=composite_key`；无数据值泄漏；与 B 零退化 |
| RCD-F07 | SC-07 | 单载体 ≤600／三载体 ≤1800；P-W 背压与 B 错误合同一致；超长标识符降级 |
| RCD-F08 | SC-08 文档臂 | `data-qa-instructions.md`／`staticCoreRuleLines`／09／mcp-reference／AV §5／`CLAUDE.md` 勾对 |
| RCD-F09 | SC-09 | `lucy-r1-mcp-contract-smoke` 必过项；`tools/list` 与 B 无差异；旧解析容忍可选字段 |

## 判定纪律

- Hive 升级的共享证据与工具发现兼容对照，见[升级 UAT](../hive-partition-upgrade/suite.md#共用取证与责任)。本 FUP 的原用例 ID 和判据继续适用。
- 基建缺失 → 对应用例 BLOCKED，不得改可选。
- 本套件未 PASS 不得主张 Spec 全量出口关闭。
- 核心套件已 PASS 不自动导出本套件任何用例 PASS。

## 跑次

已执行用例使用同一 Hive 正式跑次，仍按本套件判据分别验收。

Hive 正式跑次补齐 `RCD-F03` 的聚合、授权视图及受控注入臂、`RCD-F08` 的文档及握手文本、`RCD-F09` 工具定义和改前解析器兼容对照，并记录冒烟中 REQ-0205 的既有差异。 [分用例跑次](runs/2026-12-10-hive-upgrade-shared/report.md)
