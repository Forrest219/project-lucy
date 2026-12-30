# UAT-SUITE-REQ0282-READ-SOURCE-ALIAS — 字段读取声明、授权分派与单源结果一致性

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-REQ0282-READ-SOURCE-ALIAS` |
| 总账 ID | REQ-0282 · P0 · v0.45.1 · LUCY-044 |
| 合同回链 | [Spec v1.3](../../../../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) · [Plan v1.3](../../../../plans/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-plan.md) · [终审](../../../../reviews/2026-12-30-v0451-contract-review.md) |
| 当前判定 | **PASS** · v1.3 增量 S5 功能合同已收口（[2026-12-30 S5 跑次](runs/2026-12-30-req0282-v0451-s5/report.md) · [UAT-MIP](../mcp-inquiry-performance/suite.md)） |
| 历史判定 | v1.2 · v0.43.0 · S5，SC-01～09 原跑次 PASS，仅限历史候选 |
| 必做面 | lean 纯 MCP 双 Profile，原 KTX／Hive 联合臂 · strict · mip linked |
| 用例与夹具 | [用例](cases.md#upgrade-0451) · [夹具](fixtures.md#upgrade-0451) · v1.3 · SC-01～09 + SRC-10～12 |

## 本版前置与判定

以产品合同和合成夹具为依据，另含合同负控与性能对照。严格客户端只依据当前 tools/list 即可读到被授权的单个来源定义，无需猜测参数或额外申请权限。限隔离测试环境。基线与候选固定身份类别、入口、数据快照和配置，逐笔记录原任务、状态、语义真值、耗时及调用成本。对照为上一版本，候选留完整 SHA、镜像摘要、运行版本和策略代。换身份、改参、修正配置和替代路径单列，不能覆盖首败。

原 SC-01～09 全保留，增量 SRC-10～12 必做。按实际改动核验。局部对照按相同问题、角色与快照交替各 10 轮。本版涉及共享授权或执行路径，另须关联专项实测。本版性能要求优先于下方旧说明。失败记 FAIL，仅缺前提或证据记 BLOCKED，未执行记 NOT RUN。归档到本套件 runs/ 下独立批次，保留首败和同条件复验。证据脱敏，禁止凭据、客户明细或原始 SQL。专属 Compose 项目与卷，结束后 down 保卷，撤销临时凭据。不以本版结果重写原版跑次。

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
