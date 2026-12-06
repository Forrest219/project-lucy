# REQ-0128：问询期 query-bind 失败可追溯与 Schema 漂移告警加固（MCP／审计同码关联）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0128` |
| 类型 | `需求`（运维／治理定位；结构漂移只读映射与问数失败可观测性） |
| 优先级 | `P1`（拟挂 `v0.40.0` 同列车非核心跟踪，不入 0.40 核心五道闸分母；锁仓未完自动滑入 `0.45`） |
| 阶段 | `S1`（Spec **v0.3-draft** ＋ 配对 Plan **v0.3-draft** 已落盘；终稿未确权；未获开发授权；波次 1 四条底座测试台全绿前不发开发授权） |
| 目标版本 | `v0.40.0`（同列车非核心跟踪，可无损滑入 `v0.45.0`） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未满足波次 1 绿灯、S2 终稿确权及委托人另发开发授权前禁止改运行代码 |

## 来源与背景

- 提出日期／来源：2026-11-28／委托人（xingchen）；在 `REQ-0126` 功能合同收口后裁定补齐问询期同码追溯；2026-12-06 结合《AtScale for AI: Technical Overview》v274 漂移检测对标与多视角对抗审阅升级为 `v0.3-draft`。
- 已核实缺口：
  1. `REQ-0126` 提供维护期 `QUERY_BIND_*`／确认链／release `riskDigest`，但 MCP `lucy_query` 失败路径不发射同族码（尤其遇到**发布后线上突发删表或列改名**时缺少与已激活 `sourceMeta` 的交叉归因），`semantic_publish` 审计 `newSummary` 亦未系统写入风险码；
  2. `REQ-0167` / Spec 190 的 `table-diff`（表消失/列数变化）与 `table-structure-diff`（列级深检，覆盖列改名）尚未纯内存只读映射至受影响的已激活 Overlay 与口径绑定清单。

## 期望方向（详见配对 Spec v0.3-draft）

- **双层只读漂移影响映射**：在 `table-diff`（粗粒度表消失/列数变化）与 `table-structure-diff`（精确检出列改名与列删除）返回纯内存只读 `driftImpact`，不自动改写磁盘 YAML、不连坐熔断兄弟好表。
- **问询失败双场景同码归因**：对与已激活 `sourceMeta` 吻合的表/列缺失失败挂载 `QUERY_BIND_*` 与可选 `riskDigest`（带病发布填对应 `riskDigest`，发布后线上突发漂移填 `null`）；非绑定类失败保持上游诚实，绝不伪造。
- **严守 0.40 边界**：复用 `audit.ts` 既有版本列，不在 `0.40` 盲加未冻结算法的 `query_fingerprint` 物理列（留归 `0.45 P1-1`）；不改WebUI 页面与主导航 IA。

## 非目标与边界

- 不重做 `REQ-0126` 发布门禁；不修改 `@kaelio/ktx` 上游源码；不自动修改 Overlay YAML；不改运行代码直至获 S3 开发授权。

## 关联

- Spec：[docs/specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md](../../specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md)（v0.3-draft）
- Plan：[docs/plans/lucy-20261128-query-bind-runtime-failure-trace-plan.md](../../plans/lucy-20261128-query-bind-runtime-failure-trace-plan.md)（v0.3-draft）
- 前序：[REQ-0126](REQ-0126-semantic-query-bind-guard.md)（发布期 query-bind 护栏，S5.func）· [REQ-0167](REQ-0167-continuous-discovery-webui-switch.md)（持续感知）
- 常青需求池：[docs/backlog/README.md](../README.md)
