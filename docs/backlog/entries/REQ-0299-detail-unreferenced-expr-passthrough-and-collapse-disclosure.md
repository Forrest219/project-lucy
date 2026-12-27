# REQ-0299：含未引用表达式列的明细原生直查放行与回退重复行显式披露

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0299` |
| 类型 | `事故修复` |
| 优先级 | `P0`（`v0.44.0` 发版阻断项；主路径可用性优先；不入既有核心分母） |
| 阶段 | `S1`（已开立 Spec，以 Spec 头部「阶段」格为唯一事实源） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入开发前须按 `DEVELOPMENT.md` 完成：需求澄清 → 独立 Spec → 配对 Plan → 终稿确权（S2）→ 委托人另发开发授权（S3） |

## 来源与背景

- 提出日期 / 来源：2026-12-22，源自 `v0.43.0` 升级打包前测试报告 `QA-043-290A6324`（`290a6324` 候选 P0-03 阻断项）及 `main`（`ba0b6b32`）源码核查。
- 现象或痛点：
  1. 在客户现网 Doris 表（`dm_uid_info_i_d`）及隔离代理复现用例（`D02`、`D05`）中，当表定义或 Overlay 含**未被本次查询选中的表达式列（`expr`）**时，`publishedPlainDetailCompileSourceDetailed()` 按“整张表”一刀切返回 `{ status: "complex" }`，导致 Doris 与 MySQL 原生无分组直查路径双双返回 `not_applicable` 并退回上游 KTX `GROUP BY + count(_lucy_detail_count)`。
  2. 随后 `projectDetailResult()` 静默裁剪 `_lucy_detail_count`，在非唯一粒度下把多条相同物理行压扁为 1 行，接口返回 HTTP 200 且 `mayHaveMore=false`，调用方与用户完全无法察觉漏行或首屏分页内容错误（预期 `[1, 1]` 实返 `[1, 2]`）。
  3. 源码核查确认 MySQL 明细直查（`published-plain-mysql-detail.ts`）复用同一判定函数，存在完全一致的静默合并重复行风险。

## 期望方向（非实现承诺）

- 改造 `detail-grain.ts` 的 `publishedPlainDetailCompileSourceDetailed()`：按本次查询实际引用的字段集合（含 `dimensions`、`filters`、`order_by`、`grain`、行权限 SQL 谓词，通过词法/AST 扫描识别）判定 `complex`；未被引用的 `expr` 派生列不再阻断 Doris / MySQL 原生无分组直查，且 Overlay 覆写已有物理列 `expr` 时须从物理列集合剔除。
- 在明细适配收口层（`projectDetailResult()` 之前）落地「能直查的绝不退回，退回的绝不静默」三层守卫：
  - 常规 Doris / MySQL 表命中原生直查，完整保留物理重复行；
  - 本应走原生直查但执行/编译异常仍保持 Fail-Closed（`unavailable`）；
  - 真正 `complex` 路径（如 `REQ-0293` 视图 `sql`、选中派生列、显式 `segments`）或非 Doris/MySQL 引擎走 KTX `GROUP BY` 回退时，不阻断 MCP 正常问询；若 `_lucy_detail_count === 1` 零打扰正常返回，若任意行 `_lucy_detail_count > 1` 则返回 HTTP 200 + 显式限制告警（`rowsCollapsed: true`、`returnedGroups`、`physicalRowsInReturnedGroups`）+ 每行重复次数披露。
- 将 `D01–D05` 及 Overlay 覆写、SQL 表达式引用派生列、`NULL` 重复行、守卫披露路径沉淀为常规回归单测。

## 非目标与边界

- 不修改 KTX 上游源码；不把视图（`sql`）、显式 `segments`、`filter`/`where`、`exclude_columns` 或隐藏字段强行塞入原生无分组直查。
- 本需求不替代最终候选直连原生 Doris 同快照逐组对账、行权限 `R02–R04` 双身份实测及整版发布取证。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md](../../specs/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md)
- 配对 Plan：[lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-plan.md](../../plans/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-plan.md)
- 关联既有需求：`REQ-0124`、`REQ-0255`、`REQ-0267`、`REQ-0293`
