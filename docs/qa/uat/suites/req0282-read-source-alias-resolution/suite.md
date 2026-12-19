# UAT-SUITE-REQ0282-READ-SOURCE-ALIAS — `lucy_read_source` 已授权物理表名别名解析

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-REQ0282-READ-SOURCE-ALIAS` |
| 总账 ID | `REQ-0282`（P0，`v0.43.0` 发版阻断项） |
| 目标 | 证明合法调用方按已授权物理表名（`schema.table`）、`connectionId.sourceName`、标准语义名及可选 `nameKind` 钉选调用 `lucy_read_source` 时，在真实纯 MCP 路径上返回同一份表结构；未知/未授权/显式 Schema 不匹配走统一不可区分拒绝；参数非法 fail-closed 且零上游执行 |
| 合同回链 | [Spec v1.2](../../../../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md)（SC-01–SC-09）· [Plan v1.2](../../../../plans/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-plan.md) · 常青需求池 [REQ-0282](../../../../backlog/entries/REQ-0282-lucy-read-source-qualified-name-alias-resolution.md) · 勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| runs | [runs/](runs/) |

## 必做／可选

| 必做 | 可选 |
|---|---|
| R0、SC-08-semantic、SC-08-physical、SC-08-conn-source、SC-08-namekind-source、SC-08-namekind-table、SC-08-identical、SC-08-unknown、SC-08-unknown-category、SC-08-schema-miss、SC-08-bad-namekind、SC-08-conflict、SC-07-lucy-query | 无 |

## 边界

- 本套件只覆盖纯 MCP 面；不评 WebUI 页面、导航 IA 或浏览器计时（本条不触及用户可见页面）。
- **SC-09（与 `REQ-0278` 行权限受限源联合回归）** 的联合臂已落盘，见 [sc-09-joint.md](sc-09-joint.md) 与 [2026-12-18 联合跑次](runs/2026-12-18-req0282-sc09-joint/report.md)；本套件主必做集合仍为 SC-01–SC-08。
- 禁止用 vitest／CR／读代码冒充本套件 PASS；跑次不得写入 Bearer 明文。
- **≠** 可上线；**≠** 功能合同收口以外的发布门禁；登记本套件 **≠** 开发授权。

## 环境档位

`lean`（最低充分档；本机隔离 Docker `deploy/compose/docker-compose.demo.yml`，独立 Compose 项目名与端口，复用 demo 种子；不启用 `target-10k`）。会话结束必须 `docker compose down`（保留 named volume）。

## 当前判定

2026-12-18 `2026-12-18-req0282-sc09-joint`：**SC-09 联合安全回归 PASS**（与 `REQ-0278` 联合，候选源码 `93c5a3c8`／`gitDirty=false`；KTX＋Hive 两出口 `row_access: scoped` 下语义名／物理名／`conn.source`／`nameKind` 两向五种写法一致、隐藏列与样本零泄露、并发零混代、未授权强拒；四臂 42/42 PASS，[报告](runs/2026-12-18-req0282-sc09-joint/report.md)）。SC-01–SC-09 全部通过，功能合同已收口 `S5`（2026-12-18）；见[S5 收口记录](../../../../reviews/2026-12-18-req0282-s5-closure-record.md)。

2026-12-17 `2026-12-17-req0282-lean`：**PASS**（SC-01–SC-08 纯 MCP 面；`gitSha=2062db43`，`gitDirty=false` 镜像构建；16/16 用例 PASS）。

2026-12-17 `2026-12-17-req0282-sc09-ktx`：**SC-09 KTX 臂 PASS**（`gitSha=4237dece`，干净候选；`row_access: scoped` 下语义名／物理名／`conn.source`／`nameKind` 两向 10/10，响应体完全一致、零行/样本泄露）。**SC-09 整体仍 NOT RUN**：Hive 出口、隐藏列/样本快照、并发注入未覆盖；当时判定状态保持 `S4.1`——**已作废，不得当作现值**（2026-12-18 [联合跑次](runs/2026-12-18-req0282-sc09-joint/report.md) 后 SC-09 PASS、已收口 `S5`）。

2026-12-17 `2026-12-17-req0282-sc09-hive`：**SC-09 Hive 臂 PASS**（`gitSha=19e8342e`；HS2 4.0.0，`row_access: scoped` 下五种写法 11/11、响应体完全一致、`jdbcInvokeCount=0`、零行/样本泄露）。跑次发现并修复联合缺陷：投影层把 Hive 原生 `partitionKeys[{name,position,type}]` 当字符串校验导致全量 fail-closed。**SC-09 整体仍 NOT RUN**：隐藏列/样本快照与并发注入未覆盖；当时判定状态保持 `S4.1`——**已作废，不得当作现值**（见上方 2026-12-18 联合跑次）。

2026-12-17 `2026-12-17-req0282-sc09-hidden`：**Hive 隐藏列＋并发臂 PASS**（9/9：`customer_id` 五种写法一致剔除、`partitionKeys` 原生对象保留、20/20 并发请求相干零混代）；**KTX 隐藏列臂 BLOCKED**（SAG 口径绑定门禁，demo 夹具无法建立 trimmed 绑定；KTX 载体由单测覆盖）。**SC-09 整体仍 NOT RUN**；当时判定状态保持 `S4.1`——**已作废，不得当作现值**（见上方 2026-12-18 联合跑次）。
