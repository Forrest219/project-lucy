# UAT-SUITE-REQ0282-READ-SOURCE-ALIAS — 2026-12-17 SC-09 KTX 联合臂

| 元数据 | 内容 |
|---|---|
| 文档类型 | Test Report（SC-09 局部） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-17 |
| 撰写人 | KSXC Agent |
| 委托人 | xingchen（2026-12-17 批准跑 SC-09） |
| 基于材料 | [Spec v1.1](../../../../../../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) · [SC-09 说明](../../sc-09-joint.md) · [REQ-0278 套件](../../../row-policy-scoped-metadata/suite.md) |
| 适用范围 | 隔离 Docker `lean`＋真实纯 MCP；`row_access: scoped` 身份；**仅 KTX 出口** |
| 输出位置 | `docs/qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-17-req0282-sc09-ktx/report.md` |

## 0. 环境

| 项 | 值 |
|---|---|
| 候选 SHA | `4237dece17c275d59a59178c81ce8e53c2fe4f82`（干净工作树，含 `REQ-0278` 基线 `c3036a8b`） |
| 镜像 | `project-lucy:demo`（`LUCY_GIT_DIRTY=0`，`lucyVersion=0.43.0`，KTX `0.16.0`） |
| 栈 | `lucy-uat-req0282`（demo MySQL 8.4 + 真实 bundled KTX）；一次性容器 `--rm` 内运行 |
| 身份 | `scoped`（`row_access: scoped`，`region = 'East'`，仅 `superstore_orders`）＋ `all` 控制组 |
| 收尾 | 跑次结束 `docker compose down`（保留 named volume） |

## 1. 总判定

**PASS（仅 SC-09 KTX 臂）**：10/10 用例通过。**SC-09 整体仍未完成**——Hive 出口、隐藏列/样本暴露快照、鉴权与投影间并发变更注入未在本联合跑次覆盖；按 Spec §3.4.3 状态保持 **S4.1**，不得宣称 `S5`。

> 2026-12-18 注：本跑次为历史记录；其中「SC-09 整体仍 NOT RUN／状态保持 `S4.1`／继续阻断 `v0.43.0` 发布」的判断已作废，不得当作现值——SC-09 已于 [2026-12-18 联合跑次](../2026-12-18-req0282-sc09-joint/report.md) PASS，功能合同已收口 `S5`。

## 2. 用例结果

| 用例 | 结果 | 实测摘要 |
|---|---|---|
| `SC09-KTX-semantic` | **PASS** | 语义名 200 非错误（108.55 ms） |
| `SC09-KTX-physical` | **PASS** | 物理名 `dataforai.superstore_orders` 200（49.74 ms） |
| `SC09-KTX-conn-source` | **PASS** | `demo-mysql.superstore_orders` 200（41.93 ms） |
| `SC09-KTX-namekind-source` | **PASS** | `nameKind:"source"` 200（38.95 ms） |
| `SC09-KTX-namekind-table` | **PASS** | `nameKind:"table"` 200（38.26 ms） |
| `SC09-KTX-identical` | **PASS** | 五种写法响应体 `uniqueBodies=1`（递归白名单投影一致） |
| `SC09-KTX-unknown` | **PASS** | 未发布名 → `source_not_found`（`feedback.category=input`） |
| `SC09-KTX-schema-miss` | **PASS** | 显式 `schema:"ops"` → 统一 `source_not_found` |
| `SC09-KTX-bad-namekind` | **PASS** | 非法 `nameKind` → `invalid_arguments`，零上游 |
| `SC09-KTX-query-scoped` | **PASS** | `lucy_query` 聚合仅返回 `East`（与 MySQL 黄金值一致） |

断言的零泄露项：响应体不含 `rows`／`data`／`sample_values`／`sampleValues`／`enum_values`／`distinct_values`。

## 3. 未覆盖（阻断 `S5`）

| 缺口 | 原因 | 补齐方式 |
|---|---|---|
| Hive 出口 | demo 模板只有 `demo-mysql` 连接；`hive_orders` 合成源未入库 | 需在联合候选上接入 Hive bridge（`context.readAuthorizedSource`）并重跑四种写法 |
| 隐藏列／样本暴露快照 | 仓库无 `serving-generation.json` 隐藏列夹具（`margin_secret` 仅见套件描述） | 需构造 trimmed 字段暴露快照，断言隐藏列与样本零泄露 |
| 鉴权与投影间并发变更 | 联合跑次未注入发布窗口 | 复用 `readSourceBundleTestHooks` 的单测臂＋联合候选注入 |

上述三项全部通过前，`REQ-0282` 保持 `S4.1`；`SC-09` 继续阻断 `v0.43.0` 发布。（该判断已作废，不得当作现值；见文首 2026-12-18 注。）
