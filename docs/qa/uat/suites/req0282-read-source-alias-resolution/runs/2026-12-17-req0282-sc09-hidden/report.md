# UAT-SUITE-REQ0282-READ-SOURCE-ALIAS — 2026-12-17 SC-09 隐藏列＋并发臂

| 元数据 | 内容 |
|---|---|
| 文档类型 | Test Report（SC-09 局部） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-17 |
| 撰写人 | KSXC Agent |
| 委托人 | xingchen（2026-12-17 批准跑 SC-09） |
| 基于材料 | [Spec v1.1](../../../../../../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) · [SC-09 说明](../../sc-09-joint.md) · [REQ-0278 套件](../../../row-policy-scoped-metadata/suite.md) |
| 适用范围 | 隔离 Docker `lean`＋HiveServer2 4.0.0＋真实纯 MCP；`row_access: scoped`；隐藏列与并发发布注入 |
| 输出位置 | `docs/qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-17-req0282-sc09-hidden/report.md` |

## 0. 环境

| 项 | 值 |
|---|---|
| Hive 栈 | `lucy-hive-demo`（HS2 `4.0.0`，MCP `:57897`，WebUI `:55198`）；`hive_east` scoped 角色 |
| KTX 栈 | `lucy-uat-req0282`（`project-lucy:demo`，MCP `:57992`，WebUI `:55382`）；`demo_readonly` |
| 隐藏列 | Hive：`customer_id`；KTX：`region`（`semantic-layer/<conn>/_exposure/<source>.yaml` 台账） |
| 收尾 | 两栈均已 `docker compose down`（保留 named volume，0 残留容器） |

## 1. 总判定

- **Hive 出口：PASS**（隐藏列 + 并发发布注入，9/9）。
- **KTX 出口：BLOCKED**（隐藏列臂被 SAG 口径绑定门禁拒绝，详见 §3）。
- **SC-09 整体仍 NOT RUN**：KTX 隐藏列 Docker 臂未通过；状态保持 **S4.1**。

> 2026-12-18 注：本跑次为历史记录；其中「SC-09 整体仍 NOT RUN／状态保持 `S4.1`／继续阻断 `v0.43.0` 发布」的判断已作废，不得当作现值——SC-09 已于 [2026-12-18 联合跑次](../2026-12-18-req0282-sc09-joint/report.md) PASS，功能合同已收口 `S5`。

## 2. Hive 出口（9/9 PASS）

以官方 `persistServingGeneration` 合并 `customer_id` 隐藏台账（保留真实语义定义/索引摘要）并重启：

| 用例 | 结果 | 实测摘要 |
|---|---|---|
| `SC09-HIDDEN-semantic` | **PASS** | 66.92 ms；`columns=[order_id,amount,dt,region]`（`customer_id` 已剔除） |
| `SC09-HIDDEN-physical` | **PASS** | 45.66 ms；同一列集 |
| `SC09-HIDDEN-conn-source` | **PASS** | 49.89 ms；同一列集 |
| `SC09-HIDDEN-namekind-source` | **PASS** | 40.04 ms；同一列集 |
| `SC09-HIDDEN-namekind-table` | **PASS** | 38.10 ms；同一列集 |
| `SC09-HIDDEN-identical` | **PASS** | 五种写法响应体 `uniqueBodies=1`；`partitionKeys` 原生对象 2 项 |
| `SC09-HIDDEN-concurrent-publish` | **PASS** | 20/20 请求相干（`coherent=20`、`failClosed=0`、`mixed=0`）；发布窗口内无跨代混读 |
| `SC09-HIDDEN-cleanup` | **PASS** | 台账/快照恢复，容器重启 |

零泄露断言：响应体不含 `rows`／`sample_values`／`enum_values`；`jdbcInvokeCount=0`。

## 3. KTX 出口（BLOCKED）

通过官方台账（`semantic-layer/demo-mysql/_exposure/superstore_orders.yaml`）+ 容器内 `persistServingGeneration` 保留真实代次摘要并重启，五种写法均被 SAG 门禁以 `caliber_binding_unresolved`（governance）拒绝；`lucy_begin_question` 在 demo 角色下返回 `invalid_arguments`，夹具无法建立 trimmed 口径绑定。

证据：[ktx-blocked-evidence.json](ktx-blocked-evidence.json)。KTX 载体的隐藏列投影由 `req-0278-row-policy-scoped-metadata.test.ts` 单测覆盖（含新增 `partitionKeys` 隐藏列用例）。

## 4. 结论

| 面 | KTX | Hive |
|---|---|---|
| 名称解析（语义/物理/`conn.source`/`nameKind`） | PASS（[KTX 臂](../2026-12-17-req0282-sc09-ktx/report.md)） | PASS（[Hive 臂](../2026-12-17-req0282-sc09-hive/report.md)） |
| 隐藏列剥离 | **BLOCKED**（SAG 口径绑定） | PASS |
| 并发发布注入 | 单测臂 | PASS（20/20 相干） |
| 未授权连接/工具负控 | PASS | PASS |

`SC-09` 完整通过前，`REQ-0282` 保持 `S4.1`，`SC-09` 继续阻断 `v0.43.0` 发布。（该判断已作废，不得当作现值；见文首 2026-12-18 注。）
