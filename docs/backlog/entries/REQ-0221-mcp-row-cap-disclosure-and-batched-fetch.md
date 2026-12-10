# REQ-0221：MCP 行数围栏披露与分批取数指引

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0221` |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S5`（开立 Spec 后以 Spec 头部「阶段」格为唯一事实源；2026-12-10 scoped 核心收口） |
| 目标版本 | 待委托人裁定 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入开发前须完成：Spec／Plan 评审 → 终稿确权 → 委托人另发开发授权。委托人 2026-12-09 授权起草 Spec／Plan／UAT 套件；**2026-12-09 委托人明示「授权使用 KSCC 完成 221、222 的开发」**（KSCC 实施，Cursor 负责拆解、评审与验收） |

## 来源与背景

- 提出日期 / 来源：2026-12-09，[现场报告交叉验证记录](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md)（客户 `v0.40.0` 取证报告 Q4 与 lab 复现）。
- 现象：
  1. 交互身份请求 `limit=2000` 或 `5000`，生成 SQL 为 `LIMIT 1000`。lab 复核（E8，`gitSha 6d4df3de`）：`content` 与 `structuredContent` **没有显式的截断提示**，仅 `sql` 字段里隐含可见 `LIMIT 1000`；显式披露只在 `_meta.lucy.guardrails.effectiveLimit` 与 `_meta.lucy.result.truncated`。模型和多数客户端看不到 `_meta`，容易把 1000 行当作完整结果。
  2. 行数上限是全局的，不是每分区。客户把两个分区放进同一查询，全局上限加 `ORDER BY` 只会取到先排序的分区，且无任何提示。
  3. `lucy_query` 没有 `offset`／`cursor`（[REQ-0192](REQ-0192-mcp-query-limit-user-autonomy.md) 已将其列为非目标）。大结果的取法没有写进数据问答指引。lab 实测游标分批可用：`order_by` 主键升序，下一批用 `主键 > 上批最后值` 过滤，5000 行分区 5 页取完，无重复无遗漏。
- 第一性原理关联：合法用户不应在不知情时拿到被截断的「完整」结果；主路径（取数）不得因披露改动变得更难用。

## 期望方向（非实现承诺）

- 在已有的 `answer_verifiability` 块内以可选字段 `rowCap` 披露：请求值、生效值、是否被下调、返回行数、是否可能还有更多（沿 `sourceSelection` 先例，三载体投影与「不得省略」指令现成）。
- 对已发布单列主键的明细结果，触顶时给出游标分批取数的指引；复合键、无主键与聚合结果不提供分页指令。
- 把「用户指定分区的明细按该分区过滤并分批取数、跨分区汇总保留原跨分区查询」「按主键游标分批」「触顶不得声称完整」写进数据问答运行时指导（`webui/config/data-qa-instructions.md`）。

## 非目标与边界

- 不新增服务端 `offset`／`cursor` 分页协议；不改任何行数上限与分档（REQ-0192）；不放宽 REQ-0119 字节背压与并发限流。
- 不改变聚合查询的结果与语义；不改既有审计口径；`rowCap` 一期不进入持久审计。
- 不修改 KTX 源码。

## 2026-12-09 第二次现场回报补充

- 全局上限与分区偏置在客户 `v0.40.0` 现网被现场复现（两分区 `limit=1000/2000` 均只返回 1000 行且全落在先排序的分区），不再只是 lab 与转述，本条的 D2／D5 披露与指引缺口成立。
- 客户 7 张样本表：单列颗粒度 3 张、复合 4 张；Manifest 是否声明 `pk` 经 MCP 不可观察（取证时的「无 pk」按描述文字匹配，已更正），须读客户 Manifest。复合 4 张不会出游标提示。因此本条对该客户的价值主要在**触顶披露**与**指引**，游标提示是附加项。是否调整见 Spec OQ-7。
- 本条游标功能仍依赖无度量明细路径；该路径在客户现网同时被 [REQ-0212](REQ-0212-detail-query-needs-sync-index-guidance.md) 所述情形拒绝，需先恢复。
- 证据见 [交叉验证记录 §8](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md)。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 关联需求：[REQ-0192](REQ-0192-mcp-query-limit-user-autonomy.md)（分档，已 S5）· [REQ-0183](REQ-0183-mcp-detail-grain-and-filter-ref-honesty.md)（明细颗粒度）· [REQ-0212](REQ-0212-detail-query-needs-sync-index-guidance.md)
- 配对 Spec / Plan：[Spec](../../specs/lucy-20261209-mcp-row-cap-disclosure-spec.md) · [Plan](../../plans/lucy-20261209-mcp-row-cap-disclosure-plan.md) · [UAT 核心](../../qa/uat/suites/mcp-row-cap-disclosure/suite.md) · [UAT FUP](../../qa/uat/suites/mcp-row-cap-disclosure-fup/suite.md)
