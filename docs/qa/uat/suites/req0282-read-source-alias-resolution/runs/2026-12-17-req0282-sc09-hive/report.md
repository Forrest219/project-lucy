# UAT-SUITE-REQ0282-READ-SOURCE-ALIAS — 2026-12-17 SC-09 Hive 联合臂

| 元数据 | 内容 |
|---|---|
| 文档类型 | Test Report（SC-09 局部） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-17 |
| 撰写人 | KSXC Agent |
| 委托人 | xingchen（2026-12-17 批准跑 SC-09） |
| 基于材料 | [Spec v1.1](../../../../../../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) · [SC-09 说明](../../sc-09-joint.md) · [REQ-0278 套件](../../../row-policy-scoped-metadata/suite.md) |
| 适用范围 | 隔离 Docker `lean`＋HiveServer2 4.0.0＋真实纯 MCP；`row_access: scoped` 身份；**仅 Hive 出口** |
| 输出位置 | `docs/qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-17-req0282-sc09-hive/report.md` |

## 0. 环境

| 项 | 值 |
|---|---|
| 候选 SHA | `19e8342e`（含 SC-09 发现的投影修复；`LUCY_GIT_DIRTY=0`） |
| 镜像 | `project-lucy:hive-demo`（`lucyVersion=0.43.0`，HiveServer2 `4.0.0`，KTX `0.16.0`） |
| 栈 | `lucy-hive-demo`：`deploy/compose/docker-compose.hive-demo.yml`，WebUI `:55198`，MCP `:57897`，HS2 `:55197` |
| 身份 | `hive_east`（`row_access: scoped`，`region = 'East'`）＋ `full`／`none` 控制组（`examples/hive-demo/provision.mjs`） |
| 收尾 | 跑次结束 `docker compose -p lucy-hive-demo down`（保留 named volume） |

## 1. 总判定

**PASS（仅 SC-09 Hive 臂）**：11/11 用例通过。**SC-09 整体仍未完成**——隐藏列/样本暴露快照与鉴权→投影间并发变更注入未在联合 Docker 跑次覆盖；状态保持 **S4.1**。

> 2026-12-18 注：本跑次为历史记录；其中「SC-09 整体仍 NOT RUN／状态保持 `S4.1`／继续阻断 `v0.43.0` 发布」的判断已作废，不得当作现值——SC-09 已于 [2026-12-18 联合跑次](../2026-12-18-req0282-sc09-joint/report.md) PASS，功能合同已收口 `S5`。

## 2. 跑次中发现并修复的真实联合缺陷

首次实跑时，scoped 身份下 Hive 出口的 `lucy_read_source` 对**全部**写法 fail-closed（`scoped_metadata_projection_failed`）。以临时诊断打印定位到 `Invalid partitionKey '[object Object]'`：

- Hive 原生 `lucy_read_source` 载荷的 `partitionKeys` 是 `[{ name, position, type }]`；
- `REQ-0278` 的 `scoped-read-source-projection.ts` 只接受裸字符串，导致 Hive 出口整条主路径不可用。

修复（`19e8342e`）：按固定顺序校验 `name`（安全标识符）、`position`（0–1024 整数）、`type`（安全类型），隐藏列从 `partitionKeys` 中剔除，并保持原生对象形状；新增单测（16/16）。

## 3. 用例结果

| 用例 | 结果 | 实测摘要 |
|---|---|---|
| `SC09-HIVE-semantic` | **PASS** | 语义名 200（69.91 ms） |
| `SC09-HIVE-physical` | **PASS** | 物理名 `lucy_hive_demo.orders_part`（44.74 ms） |
| `SC09-HIVE-conn-source` | **PASS** | `hive-demo.lucy_hive_demo_orders_part`（28.97 ms） |
| `SC09-HIVE-namekind-source` | **PASS** | `nameKind:"source"`（27.4 ms） |
| `SC09-HIVE-namekind-table` | **PASS** | `nameKind:"table"`（21.8 ms） |
| `SC09-HIVE-identical` | **PASS** | 五种写法响应体 `uniqueBodies=1` |
| `SC09-HIVE-unknown` | **PASS** | `source_not_found`（`feedback.category=input`） |
| `SC09-HIVE-schema-miss` | **PASS** | 显式 `schema:"ops"` → 统一 `source_not_found` |
| `SC09-HIVE-bad-namekind` | **PASS** | 非法 `nameKind` → `invalid_arguments` |
| `SC09-HIVE-unauthorized-tool` | **PASS** | `none` 角色（未授权工具）强拒，零上游 |

零泄露断言：响应体不含 `rows`／`data`／`preview_rows`／`sample_values`／`sampleValues`／`enum_values`／`distinct_values`，且 `jdbcInvokeCount === 0`。

## 4. 未覆盖（阻断 `S5`）

| 缺口 | 说明 |
|---|---|
| 隐藏列／样本暴露快照 | demo 无 trimmed `serving-generation.json`；当前隐藏列行为仅由投影单测覆盖（含新增 `partitionKeys` 隐藏列用例） |
| 鉴权与投影间并发变更注入 | 仅单测臂（`readSourceBundleTestHooks`）；未在联合 Docker 候选上注入发布窗口 |

`SC-09` 完整通过前，`REQ-0282` 保持 `S4.1`，`SC-09` 继续阻断 `v0.43.0` 发布。（该判断已作废，不得当作现值；见文首 2026-12-18 注。）
