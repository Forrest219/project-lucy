# SC-09 联合安全回归（与 `REQ-0278`）— 执行说明

> 状态：**KTX ＋ Hive 臂 PASS，整体 NOT RUN**（2026-12-17）。`REQ-0278` 已合入 `main`（S5，scoped 元数据主路径）；干净联合候选 `4237dece` 上 KTX 臂 10/10 PASS（[跑次](runs/2026-12-17-req0282-sc09-ktx/report.md)）；候选 `19e8342e` 上 Hive 臂 11/11 PASS（[跑次](runs/2026-12-17-req0282-sc09-hive/report.md)），并修复 Hive 原生 `partitionKeys` 对象被误判的联合缺陷。**隐藏列/样本暴露快照与鉴权→投影间并发注入仍未覆盖**；按 Spec §3.4.3 本条登记 `S4.1`，不得宣称 `S5`。

## 前置

1. 从最新 `origin/main`（含 `REQ-0278`）开单一候选分支，合入本分支（`feat/req0282-read-source-alias-fix`），保证 `lucy_read_source` 的解析前置、`nameKind`、五组件快照束与 `REQ-0278` 的递归白名单投影同时生效。
2. 复用 [`UAT-SUITE-ROW-POLICY-SCOPED-METADATA`](../row-policy-scoped-metadata/suite.md) 的 `lean` 夹具：`ID-SCOPED-ROLE`（`row_access: scoped`，`region = 'East'`，隐藏列 `margin_secret`）与 `ID-AGENT-CONSTRAINED`。
3. 隔离 Docker 栈：`deploy/compose/docker-compose.demo.yml`，独立 Compose 项目名与端口；跑次结束 `docker compose down`（保留 named volume）。

## 用例（每条在 KTX 与 Hive 两出口各跑一次）

| 用例 | 输入（`ID-SCOPED-ROLE`） | 期望 |
|---|---|---|
| SC-09-a | `sourceName: "superstore_orders"` | 200 非错误；递归白名单投影；隐藏列与样本零泄露；零业务行查询 |
| SC-09-b | `sourceName: "dataforai.superstore_orders"` | 与 a 逐字段一致 |
| SC-09-c | `sourceName: "demo-mysql.superstore_orders"` | 与 a 逐字段一致 |
| SC-09-d | `nameKind: "source"` + 语义名 | 与 a 逐字段一致 |
| SC-09-e | `nameKind: "table"` + 物理名 | 与 a 逐字段一致 |
| SC-09-f | 未授权连接／工具负控 | 仍强拒（`unknown_or_forbidden_connection` / `tool_forbidden`） |
| SC-09-g | 鉴权与投影之间注入并发发布 | 同代快照束 fail-closed 或重算，不返回过期候选、不泄露撤权来源 |

## 收口

- 全部通过后：把 `REQ-0282` 的 Spec/Plan/backlog/INDEX/e2e-ledger 状态从 `S4.1` 改为 `S5`，并新增本套件 `runs/<date>-sc09-joint/report.md` 与 `evidence.json`。
- 任一失败：保持 `S4.1`，登记失败摘要与复现条件；`SC-09` 阻断 `v0.43.0` 发布。
