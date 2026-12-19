# SC-09 联合安全回归（与 `REQ-0278`）— 执行说明

> 状态：**SC-09 联合安全回归 PASS（2026-12-18，收口）**（与 `REQ-0278` 联合；`REQ-0278` 已合入 `main`）。KTX 名称解析臂 10/10（[跑次](runs/2026-12-17-req0282-sc09-ktx/report.md)）；Hive 名称解析臂 11/11（[跑次](runs/2026-12-17-req0282-sc09-hive/report.md)，修复 `partitionKeys` 对象误判）；Hive 隐藏列＋并发臂 9/9（[跑次](runs/2026-12-17-req0282-sc09-hidden/report.md)）；2026-12-18 联合收口跑次（[报告](runs/2026-12-18-req0282-sc09-joint/report.md)）在同一候选镜像上四臂 42/42 PASS：KTX＋Hive 两出口名称解析、隐藏列/样本零泄露、并发注入零混代、未授权连接/工具负控；KTX 隐藏列臂以 `row_access: scoped` 身份实跑通过。按 Spec §3.4.3 本条已收口 `S5`（功能合同）。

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

- 已执行（2026-12-18）：`REQ-0282` 的 Spec/Plan/backlog/INDEX/e2e-ledger 状态由 `S4.1` 改为 `S5`，并新增本套件 [联合跑次](runs/2026-12-18-req0282-sc09-joint/report.md) 与 `evidence.json`。
- 若联合跑次出现失败：回退 `S4.1` 并登记失败摘要与复现条件（该分支 2026-12-18 未触发）。
