# 无度量明细限定字段引用止血

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 版本 | v1.0 |
| 阶段 | S5 |
| 状态 | S5｜v0.41.0 最小止血功能合同已收口，见 [OrbStack 跑次](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-req0239-orbstack/report.md) |
| 目标版本 | v0.41.0 |
| 需求 | [REQ-0239](../backlog/entries/REQ-0239-mcp-qualified-detail-field-reference.md) |
| 配对 Plan | [实施计划](../plans/lucy-20261210-mcp-qualified-detail-field-plan.md) |
| 验收 | [FQ-01–07](../backlog/entries/REQ-0239-mcp-qualified-detail-field-reference.md#orbstack-验收矩阵) · [UAT-SUITE-HIVE-PARTITION-UPGRADE](../qa/uat/suites/hive-partition-upgrade/suite.md) |
| 授权边界 | 2026-12-10 委托人确认按已登记的最小止血方案开发。验收限 OrbStack，长期方案保留 |

## 用户合同

R1 的短源名 `sourceName.field` 继续可用。仅对 `lucy_query` 与 `lucy_explain_query` 已形成的无业务度量明细请求处理结构化维度、过滤、排序和现有解析器可识别的字符串过滤字段。格式拒绝保留 JSON-RPC tool error 信封，返回 `invalid_arguments:<tool>:field_reference_format_unsupported` 和 `asker/fix_input/not_started/not_executed`，追踪号与同次审计一致。授权拒绝继续由既有授权路径裁决。仅当同连接短名唯一并匹配原完整来源时给出短名重试建议。否则建议通过 `lucy_catalog` 查询已授权唯一入口，必要时联系治理方。回执不带未授权候选、查询结果或执行 SQL。合法 explain 继续输出 `executionMode=plan_only`、`executed=false`。

真正的发布证明缺失和粒度缺失沿用 REQ-0236。已有同名处理策略、行列策略、聚合、取全和客户现场均在本次变更范围之外。三段式成功执行为 REQ-0239 的长期提案。

## 核心流程（伪代码）

```text
validate request and apply existing tool, connection, source, and field authorization
if authorization denies: project the existing denial
if call is an eligible detail query or explain:
    read only the field references in supported argument positions
    if a qualified field is present:
        prove safe short-name advice using the committed connection-scoped source map
        return format error and input recovery before any upstream dispatch
continue with existing semantic recovery, detail planning and query or explain
```

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 |
|---|---|---|---|---|
| 问数方 | 合法短名可查，FE-07 误报发布世代问题 | 原短名可查，合法引用有可执行的格式修正提示 | ↑ | FQ-01／02／07 |
| 治理方 | 需从世代错误辨别输入问题 | 格式与发布失配分开，同名访问仍按权限裁决 | ↑ | FQ-03–06 |
| 运维方 | FE-07 可能触发无效发布恢复 | 同次追踪号定位到格式拒绝且无执行 SQL | ↑ | FQ-06 |
| 管理层 | 原纯 MCP 结果及围栏 | 同一合法请求仍取得相同结果 | ＝ | FQ-07 |

## 验收与完成定义

以需求正文 FQ-01–07 的 0.41 列为验收口径。使用 OrbStack Docker lean，共用可复用的 HMS／Doris/HDFS 夹具及小型专属哨兵数据。记录候选指纹、各臂回执和同次审计。纯 MCP 修复，免 WebUI 交互合同及浏览器验证。功能收口以 FQ-01–07 全通过为准，发布门禁继续按发布台账判定。

## 闭口层级

- 层级：功能合同
- 本条承诺：纯 MCP 明细的格式修正与原授权回归
- 本条出口：FQ-01–07 的 0.41 验收臂
- 不在本条出口：三段式成功执行与客户现场联验
