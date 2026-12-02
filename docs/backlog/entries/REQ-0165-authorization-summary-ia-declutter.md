# REQ-0165 授权摘要信息架构去重与渐进披露

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档） |
| 稳定 ID | `REQ-0165` |
| 版本 | v0.4 |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S2`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | —（下一期开发；本期只登记） |
| 授权边界 | 委托人于 2026-12-02 明示确权 v0.4 终稿。未获开发授权，测试台 not_registered |

## 来源与背景

- **提出日期／来源**：2026-12-02／委托人（xingchen）。
- **触发页**：`http://127.0.0.1:55176/admin/authorization-summary?kind=role&id=cscec8_debt_branch`（独立深链；亦可内嵌于 Agent／Role 详情「权限预览／概览」）。
- **现象**：授权摘要页信息过于混乱——重复、冗余，不够结构化与清晰。治理方难以在首屏抓住「能读哪些表／哪些工具／有无行约束」。
- **探查锚点（2026-12-02 demo）**：
  - Headline：「1 连接、35 表中的 5 张；0 张有行约束」。
  - 资源卡：5 表 × 3 工具各自「行边界：全部行」；每行 `constraintSummary`＝「仅本 Role 的行授予（不含 Agent 个人行限制）」；角色来源列恒为当前 Role id。
  - 工具分组：再列全集（含空「写入」组长说明）。
  - 行边界区块：再写一遍 Role 口径 +「没有带行约束的表」。
  - 操作列对 Role 全「—」。
- **实现来源**：L25-01／P1-2 已收口功能合同投影（`AuthorizationSummaryPanel` 竖排等权六段）；Spec §7 已写「资源树为主区；工具与技术详情渐进披露」，实现未兑现主次。

## 期望方向（非实现承诺）

- **一次结论 → 资源主表 → 按需展开**，不改授权／快照语义／API 契约。
- 前端按既有 `rowSummary` 展示 Agent 每表的最终行约束。指纹变化时仅显示「最终行约束已合成」，仍可从表行展开核对完整谓词。保留「与有效行授予一致」「最终行约束未合成」「行边界不可判定」三种状态。
- 表行默认指明受保护源上受阻的具体工具。Role 按工具行授予判断，Agent 按可证明的工具级最终行约束判断，覆盖仅由个人行限制触发的阻断。证据不足时明确提示判定缺口。
- 非空工具分组计数只在首屏的工具折叠头展示。行谓词和模板溯源从对应的表行直接展开。结论条保留授权路径数，旧 ACL 提示保持页级可见。
- 深链与内嵌遵循同一信息层级。Role 概览只有在宿主提供等价的 Agent 授权摘要直达入口时才可省略受影响 Agent 列表。
- 配对 Plan 覆盖前台浏览器与分列计时、行边界与降级夹具、候选预览回归及纯 MCP 合法问数。

## 受影响画像（池级摘要）

- `P2 治理方 · 权限授权面 ↑／语义口径面 ＝`
- `P1／P3／P4 ＝`（详见配对 Spec）

## 非目标与边界

- 本次完成文档确权。运行代码须待委托人另行授权。
- 不改 ACL 编译、`authorization-summary` API 快照身份字段语义、MCP 问数主路径。
- 不重开 L25-01 已关闭的 ASV 合同为「未收口」；本条是投影层体验修订。
- 不改主导航（本页本就不在侧栏）；测试台暂 `not_registered`。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[lucy-20261202-authorization-summary-ia-declutter-spec.md](../../specs/lucy-20261202-authorization-summary-ia-declutter-spec.md)（v0.4）
- 配对 Plan：[lucy-20261202-authorization-summary-ia-declutter-plan.md](../../plans/lucy-20261202-authorization-summary-ia-declutter-plan.md)（v0.4）
- 上游合同：[lucy-20261025-v0p25-access-authorization-summary-spec.md](../../specs/lucy-20261025-v0p25-access-authorization-summary-spec.md)（L25-01／P1-2，功能合同已收口）
- 正交：REQ-0164（Agent／Role 详情编辑布局，不覆盖本深链摘要投影）
- 测试台：not_registered
