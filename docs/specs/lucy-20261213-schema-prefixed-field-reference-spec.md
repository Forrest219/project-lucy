# schema 前缀钉选字段引用支持

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 版本 | v1.0 / 2026-12-13 |
| 阶段 | S4.1 |
| 状态 | S4.1｜规范化模块、代理接线与 6 项定向单测完成（tsc 通过）；FE-07 已在 fix11q-rc1 候选（含 REQ-0263 规范化补丁，对应提交 `9b35d897`）真实纯 MCP 实测通过（2026-12-13；[验证报告](../reviews/2026-12-13-v042-eleven-question-fix-verification.md)，统一 47＋20 复验 67/67 臂 PASS），统一镜像正式跑次与发布核对勾选待发布复验流程，不宣称 S5 |
| 需求 | [REQ-0263](../backlog/entries/REQ-0263-schema-prefixed-field-reference.md)；目标 v0.42.0；承接发布 checklist FE-07（HH42-G05） |
| 授权边界 | 委托人 2026-12-13 授权基于 11 题三维归因完成优化（含起草新 Spec／代码）；本条仅改字段引用规范化，不改字段可见性、行策略、ACL 或 KTX 源码 |
| 测试台 | [Hive 套件](../qa/uat/suites/hive-partition-upgrade/suite.md)（FE-07 原题保留）；验收在统一镜像升级后的真实纯 MCP 上执行 |
| 证据基线 | [47 题矩阵](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/case-matrix.md) FE-07 FAIL；[11 题三维归因](../reviews/2026-12-13-v042-remaining-11-questions-three-gap-analysis.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：`schema.table.column` 钉选式字段引用在 ACL 通过后规范化为 `table.column`，FE-07 原参数真实 MCP 可完成；不扩授权面、不改字段可见性。
- 本条出口：SC-01–04 定向单测与后续统一镜像真实纯 MCP 验收。
- 不在本条出口：三段以上（catalog 前缀）扩展、普通 MySQL 等额外引擎的原始明细支持、完整作者工具包、客户升级。

## 问题与最小变更

FE-07 原请求以 `app.app_user_tail_dau_new_i_d.dt` 钉选 schema 前缀，命中 `field_reference_format_unsupported` 显式拒绝；短名派生请求可完成但不得回填原请求成功。现有 `qualifiedDetailFieldHint` 已能解析 schema 前缀并给出建议，说明解析素材存在，缺的是受控改写。

新增集中、可单测的规范化：在 ACL 通过后、口径门禁前，把 `schema.table.column` 改写为 `table.column`。改写条件全部满足才生效：

1. 前缀恰好两段（`schema.table`）；三段以上（catalog 前缀）不放宽。
2. `table` 经权威 `sourceMap` 解析为该连接上的唯一 canonical source。
3. 解析出的 canonical schema 与前缀完全一致（大小写不敏感，形态一致）。
4. 全部引用字段（dimensions／filters／order_by／segments，含字符串过滤器）整体可解析；成形明细查询中任一前缀不可解析 → 维持既有显式拒绝，不部分改写。

聚合查询（带业务 measures）遇不可解析前缀保持原样交由上游既有行为；不新增拒绝面。合法两段引用、来源可见性、行策略与 KTX 语义执行不变。

## 核心流程（伪代码）

```text
ACL 允许 lucy_query／lucy_explain_query 后：
  遍历 dimensions/filters/order_by/segments 的字段引用
  引用为 schema.table.column 且 schema.table 能唯一解析：
    canonical schema == 前缀（大小写不敏感） → 改写为 table.column
    否则 → unresolvable
  成形明细请求含 unresolvable → 维持 field_reference_format_unsupported 拒绝
  聚合请求含 unresolvable → 原样透传（既有行为）
  全部可解析 → 以改写后参数继续口径门禁、守卫、规划与执行
```

本条不读取任意 SQL，不跳过 sourceMap／ACL／字段曝光；规范化仅删除与权威解析一致的冗余 schema 前缀。

## 验收标准

| ID | 出口 |
|---|---|
| SC-01 | FE-07 原参数（`app.app_user_tail_dau_new_i_d.*` 钉选）在真实候选上返回行级明细；短名路径与钉选路径结果一致 |
| SC-02 | 前缀与 canonical schema 不一致、来源不存在、catalog 三段前缀、来源不在授权集合时维持显式拒绝；不产生部分改写 |
| SC-03 | 合法两段引用、聚合查询、行策略与既有明细路由（REQ-0255）不回归；审计 execution args 与入参摘要分列 |
| SC-04 | FE-04 同格式的 explain 钉选请求可用，且 explain 未执行语义不变 |

工程出口：规范化单测（匹配改写、字符串过滤器保字节、不匹配拒绝、未知来源拒绝、四段拒绝、聚合透传、两段直通）与 `tsc` 通过。运行出口：统一镜像升级后 Day-0 先验 FE-07 原参数，再入原 47＋20 复验；不以 UT 宣称收口。

## 最低充分夹具

lean；复用 hezhou-042 站点载具既有语义来源，不新增数据。FE-07 原参数来自冻结输入，不改原期望。

## 受影响画像

| 画像 | 体验判定 | 依据 |
|---|---|---|
| 问数方 | ↑ | 带 schema 前缀的原始问法可直接完成，不再被格式拒绝 |
| 治理方 | ＝ | 字段可见性与授权判定不变；规范化仅等价改写 |
| 运维方 | ＝ | 无新增配置面；审计入参与执行参数分列可追溯 |
