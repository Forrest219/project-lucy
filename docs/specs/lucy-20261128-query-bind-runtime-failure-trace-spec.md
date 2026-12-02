# 问询期 query-bind 失败可追溯 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 问询期 query-bind 失败可追溯（MCP／审计同码关联）Spec |
| 文档类型 / 版本 | Spec（功能合同草案）／**v0.1-draft** |
| 日期 / 目标版本 | 2026-11-28／`—`（可调；未挂发版列车） |
| 功能编号 / 优先级 | **REQ-0126**／**P1**。**不入核心分母**。承接 [REQ-0126](lucy-20261128-semantic-query-bind-guard-spec.md) 发布期护栏之后的**问询期定位**缺口 |
| 台账号 | 无。挂常青需求池 `REQ-0128` |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft。需求已入池；**仅登记方向，不做详细设计／不立 Plan**；终稿未确权；未获开发授权；测试台 `not_registered`；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 需求来源 | 委托人 2026-11-28：REQ-0126 收口后确认——维护期已有 `QUERY_BIND_*`／`riskDigest`，但 MCP 问询失败仍多为上游 SQL／KTX 原文，缺少与既有 query-bind 风险／已确认 digest 的同码关联，排障易盲找 |
| 实施主体 | 待升 S2／设计后确定（预计涉及 MCP Proxy 失败回显、审计／release 关联检索；不改 KTX 源码；**不改导航 IA**，除非后续设计另获 IA 独立确认） |
| 配对计划 | **未立**（本阶段按委托人指示不做详细设计与 Plan；升 S2 前再立同号 Plan） |
| 测试台 | `not_registered` |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-11-28 初稿：入池＋方向登记；明确不做详细设计／不立 Plan／不改运行代码。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：当语义配置异常或仓侧漂移导致问询失败时，运维／治理方可在失败现场或可检索审计中看到与 REQ-0128 同族的定位信息（风险码／物理对象／可选 riskDigest 或等价关联），避免仅凭上游报错盲找。本草案仅登记方向，细节升 S2 再定。
- 本条出口：升稿后补齐 SC 与测试台套件；本草案不冻结验收编号。
- 不在本条出口：重做 REQ-0128 的 L1／L2 门禁与确认链；默认硬拦库差；改 KTX；Wave 3 smoke；完整度硬拦；详细 API／审计 schema／UI 设计（本阶段明确不做）。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 沿用 REQ-0128：`queryBindRisks`／`riskDigest`／`QUERY_BIND_*`／`queryBindAcknowledged`。本草案不新增一级菜单名；若升稿引入用户可见新词，须先补术语标准或本小节。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验（方向） | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | MCP 失败多为上游原文 | 失败回显若挂 query-bind 关联，少绕路猜配置 | ↑（预期） | 待 SC | — |
| P2 治理方 | 发布确认与问询失败两套叙事 | 可用同码／digest 回查已确认风险 | ↑（预期） | 待 SC | — |
| P3 运维方 | 审计难按 query-bind 检索 | 可检索失败↔风险关联 | ↑（预期） | 待 SC | — |
| P4 管理层 | — | 无概览／导航默认变更 | ＝ | — | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。本条为失败可观测性增强，不得把合法问询打成无逃生不可用 |
| 2 | 拒绝／门禁是否有同部署逃生？ | 本条默认不新增硬拦；若升稿加关联失败披露，不得取消既有合法成交路径 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 升稿后须同时验「坏配置失败可定位」与「好配置问询仍成交」 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。测试台未登记前不得主张 UAT PASS |

## 1. 已核实缺口（相对 REQ-0128）

| # | 事实 | 影响 |
|---|---|---|
| G1 | validate／publish／WebUI 确认面已有 `QUERY_BIND_*` 与 `riskDigest` | 维护期可定位 |
| G2 | 确认成交 release 可含 `queryBindAcknowledged`／`queryBindRiskDigest` | 有部分发布侧痕迹 |
| G3 | MCP／`lucy_query` 失败路径**不**发射 `QUERY_BIND_*`，亦无失败↔digest 自动关联 | 问询期仍易盲找 |
| G4 | `semantic_publish` 配置审计 `newSummary` **未**系统写入风险码列表 | 运维侧检索不齐 |

## 2. 需求方向（非实现承诺）

1. **失败现场**：在合适的 MCP／Proxy 错误或 `_meta`／`next_step` 类回显中，于可判定为 query-bind 类失败时挂载同族风险码与物理对象摘要（精确映射规则升稿再定）。
2. **可检索痕迹**：审计或等价落盘须能按连接／source／风险码／digest（或发布关联键）找回「曾确认／曾告警」与「本次失败」的关系。
3. **诚实边界**：探针不可达、ACL、预算、无事实行等**非** query-bind 失败不得伪造成 `QUERY_BIND_*`。
4. **与 REQ-0126 关系**：发布期护栏仍以 0123 为 SOT；本条只补问询期／审计追溯，不削弱 0123 确认链语义（确认≠已验证可查）。

## 3. 非目标（本草案冻结）

- 不做详细设计、不立 Plan、不改运行代码、不挂 UAT 套件。
- 不把「已确认风险」改写成「已验证可查」。
- 不默认把全部上游 SQL 错误重写成 query-bind 码。

## 核心流程（伪代码）

```
# 升 S2／设计后再细化；本阶段仅占位意图：
on lucy_query_or_read_failure(err, source):
  if classifiable_as_query_bind(err, source_config):
    attach_or_log(QUERY_BIND_code_or_correlation, riskDigest_if_known)
  else:
    keep_upstream_error_honest()
```
