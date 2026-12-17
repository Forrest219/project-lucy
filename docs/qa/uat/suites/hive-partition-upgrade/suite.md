# UAT-SUITE-HIVE-PARTITION-UPGRADE

| 项 | 内容 |
|---|---|
| 需求 | [REQ-0236 查询恢复](../../../../backlog/entries/REQ-0236-hive-partition-detail-recovery.md) · [REQ-0237 全量取数](../../../../backlog/entries/REQ-0237-hive-partition-complete-detail-retrieval.md) |
| 合同 | [P0 查询恢复](../../../../specs/lucy-20261210-hive-partition-detail-recovery-spec.md) · [P1 全量取数](../../../../specs/lucy-20261210-hive-partition-complete-detail-retrieval-spec.md) |
| 验收面 | Docker lean，Doris 外部 Catalog＋Hive，真实纯 MCP；REQ-0236 `mip exempt`（不主张问询热路径压测） |
| 夹具 | [共享夹具](fixtures.md) |
| 判定 | [正式跑次](runs/2026-12-10-formal-hive-upgrade/report.md) **PASS WITH FINDINGS（scoped REQ-0236）**；[REQ-0237 HPT 跑次](runs/2026-12-10-req0237-orbstack/report.md) **PASS WITH FINDINGS**（功能 S5），见[测试台](../../INDEX.md) · [S5 收口](../../../../reviews/2026-12-10-req0236-s5-closure-record.md) |

## 0.42 三批发布验收

tblu 的[原两列请求](v0.42-original-incident-inputs.json#L410-L428)与 [11/12 失败](../../../../reviews/evidence/2026-12-14-v042-full.json#L4754-L4795)保留。[REQ-0267 专项套件](../mysql-detail-duplicate-preservation/suite.md) MD-01 [2026-12-15 复测](../mysql-detail-duplicate-preservation/runs/2026-12-15-e9613ea0-dirty/report.md)双身份均为 12/12。当日专项 BLOCKED。[主干复验](../mysql-detail-duplicate-preservation/runs/2026-12-16-75967c04/report.md)双身份仍为 12/12，专项因 MD-08 失败记 FAIL，历史 FAIL 保留。
[发布 checklist](../../../../releases/v0.42.0-hezhou-regression-checklist.md) · [47题冻结输入](v0.42-frozen-cases.json) · [原事件补充输入](v0.42-original-incident-inputs.json)。2026-12-12 [授权候选跑次](runs/2026-12-12-v042-three-batch/report.md) **FAIL**：完整任务合并36PASS／11FAIL，20项横向4PASS／6FAIL／10BLOCKED，原来源取全及代表性等差距未闭合。仅纯MCP实测，不主张WebUI或UAT-MIP通过；既有功能合同范围的历史结论保留。

2026-12-17 [REQ-0263 S5 功能合同收口跑次](runs/2026-12-17-req0263-s5/report.md)：干净统一镜像 `ccf00a41`（lean，纯 MCP）SC-01–SC-04 PASS；2026-12-12 历史 FAIL 保留不改写，本条只闭合 schema 前缀规范化功能合同，不代勾发版门禁（[收口记录](../../../../reviews/2026-12-17-req0263-s5-closure-record.md)）。

## 现场历史调用补充取证

后续编排见[产品、语义与 UAT 三线补齐计划](../../../../plans/lucy-20261211-hezhou-detail-gap-closure-plan.md)。新增 ORC／真实键／NULL／保留状态升级夹具已完成REQ-0244本机验收；既有结果仍按各自候选与范围读取。

2026-12-11 [本地测试与客户现场三类差距](runs/2026-12-11-hezhou-customer-update-probe/gap-analysis.md)：已确认 integration／interactive 限额不同、客户黄金题原表均 ORC（本地取全绿证为 Parquet 固定视图）、真实主测组合键不唯一且含 NULL。制品与生效配置尚未同一绑定；不将这些差距冒充当前 FE 的单一根因。此分析不改变原限定范围的功能合同判定。

2026-12-11 [客户更新后只读探查](runs/2026-12-11-hezhou-customer-update-probe/report.md)：公开管理版本 0.41.0／`7ac49f8a…`，20 道黄金场景的当前明细目标 **FAIL**（18 FE、2 聚合只返回 1000×9）。新 rowCap 限制披露有效；Doris 主测黄金复核未变。完整题集与证据按委托人要求追加 WIP，仓库仅摘要和校验引用。新会话首笔也失败；MCP 构建与配置仍须绑定，原 hezhou DQC 稳定性门禁未执行。

委托人指定 hezhou MCP 的[2026-12-10 历史调用复现](runs/2026-12-10-hezhou-history-replay/report.md)：六张真实历史失败原表，同形态补入日期，5 成功、1 Timeout（DQC 抽检 FAIL）；原日期被脱敏，精确原参数重放 BLOCKED。此项独立于下述 HDR/HPT 功能合同验收，不改写既有 scoped 结论。

## 执行顺序与结果

本轮锁定 Doris `2.0.14`。先核对现有 OrbStack 环境，只对该版本支持且在验收范围内的缺失夹具用 `lucy-scale-init` 补齐，环境复验通过后执行下列用例。 [共享夹具](fixtures.md)

1. 先跑原请求恢复的 Day-0，记录复现基线、保卷升级候选和同一身份原请求的结果。P0 为「这次 Hive 事故已恢复」的产品验收口径。现场故障归因未确认时，独立记录 LUCY-017 状态。
2. 复用同一次数据源、身份、Doris 真值和对照回执，完成适用的既有 FUP。各 FUP 保持原用例 ID 与判定，按对应套件归档引用。相同条件且断言齐全的原始证据可复用。
3. REQ-0237 的本机固定读视图夹具已通过，可用于 HPT 的数据与 Doris 真值准备。正式 HPT 已通过含 `lucy_fetch_detail` 的隔离候选，完整 UAT-MIP 属于 0.41 发布门禁。附录为零种支持且工具已交付时，执行拒绝取全及原预览可用性验证。组合报告分别记录 P0、P1 和各 FUP 的状态及证据链接。

## 共用取证与责任

| 证据或断言 | 职责与引用规则 |
|---|---|
| 发布证明缺失与再索引恢复 | 已知机制按 [REQ-0225](../../../../specs/lucy-20261209-publish-authority-observability-and-recovery-spec.md) 原合同取证。HDR-02 追加同一个原业务请求的红绿与升级验证。 |
| 内部错误分类、外部兼容原因、审计 | [REQ-0235 D2／SC-03](../../../../specs/lucy-20261210-req0235-semantic-generation-observability-fix-spec.md#5-验收标准sc-01sc-05) 拥有内部分类。REQ-0236 不吸收 D2。候选不含 D2 时，HDR-04 的内部异常臂记 SKIPPED，不判 0236 失败。候选含 D2 时引用同次证据，并核对公开 `recovery` 没有 D2 审计 stage。D1 与 SC-05 按 0235 原合同推进。 |
| 行数、分区、权限、宽行和 Agent | [REQ-0221 FUP](../mcp-row-cap-disclosure-fup/suite.md) 的 F03／F05／F06／F07／F09 与 [REQ-0222 FUP](../doris-external-hive-partition-guard-fup/suite.md) 的 F03／F05／F06／F07／F08 提供普通查询对照。F05 的真实 Agent 证据由该 FUP 单独保有。HPT 另验显式取全的自动缩批、组合键、恢复与终态。 |
| 兼容对照 | 既有批次按 RCD-F09 对同权限基线做完整 `tools/list` 对照。P1 的允许差异只有新增工具 `lucy_fetch_detail`；`lucy_query` 的名称、参数和返回不变。用旧客户端实证原查询。两批结果分别注明候选、配置、授权和支持形态附录。 |
| 性能 | REQ-0236（P0）不要求 UAT-MIP／MCP-PERF／`optimization-ab`（委托人 2026-12-10 裁定；本条验收分区明细可查与恢复，不验收大规模吞吐）。REQ-0237（P1）若开发，自记首批／续取／缩批／完成时间；若另主张问询热路径性能，再单独挂 UAT-MIP，不回溯绑架 0236。 |

## P0｜原请求恢复

| 用例 | REQ-0236 | 操作与预期 |
|---|---|---|
| HDR-01 | SC-01 | 集成身份、连接 `doris-hive-part`、来源 `detail_dt`、字段 `id`／`city`／`amount`、无度量。`dt=2026-12-07` 取 1 行和 1,000 行，`dt=2026-12-06` 取 500 行。按 `id` 与 Doris 直查核对。 |
| HDR-02 | SC-02 | 分别复现发布证明缺失、重建索引漏确认，采红证后用原身份原请求验证恢复。补健康发布、重载与保卷升级。仍未归因的触发条件单独记录。 |
| HDR-03 | SC-03 | 无合法颗粒度、未授权表／列、受行策略限制的对照与合法查询并跑。 |
| HDR-04 | SC-04 | 配置缺失、发布待核验、Doris 可解析失败、隔离夹具中的执行状态未知，分别核对 `recovery` 五字段且 `traceId` 与审计一致。未知臂区分发出前失败、发出后断开和截断回执，并核对 HTTP 504。取消时以原调用的剩余回执或审计为准。内部异常臂不含 D2 时 SKIPPED。授权拒绝响应没有 `recovery`。 |
| HDR-05 | SC-05 | 复用同窗普通查询的预览、聚合、围栏与守卫功能对照（0221／0222 FUP）。不挂 UAT-MIP。 |
| HDR-06 | SC-06 | 触及发布协调或授权写时，干净写窗加表或 MCP 工具，验证保存与合法查询。 |

## P1｜显式取全

| 用例 | REQ-0237 | 操作与预期 |
|---|---|---|
| HPT-01 | SC-01 | 取完 20,000 行单分区和合计超过 10,000 行的两分区，逐行核对 Doris 真值与终态。 |
| HPT-02 | SC-02 | 空、短、满、上游截断，分别判断结束。普通预览引用 HDR-05。 |
| HPT-03 | SC-03 | 原位置自动缩批、单行超限、响应丢失、并发重试和重启，验证断点及去重。 |
| HPT-04 | SC-04 | 组合键、分区间局部键重叠、业务值重复、排序差异与不具备取全条件的来源。 |
| HPT-05 | SC-05 | 读视图变化、授权收窄、凭据过期、跨身份、篡改参数，覆盖旧页重放。 |
| HPT-06 | SC-06 | 复用 HDR-05 的普通查询对照。`tools/list` 只多 `lucy_fetch_detail`。旧客户端原 `lucy_query` 行为不变。附录为零支持时本臂仍跑，并断言取全返回 `unsupported`。 |
| HPT-07 | SC-07 | 预算不足后从已确认进度续取，直到确认完成。 |
| HPT-08 | SC-08 | 取全首批、页时与完成时间自记。不因本套件 P0 挂载 UAT-MIP；若主张问询热路径性能另挂。 |

跑次记录各臂 Git SHA、夹具档、配置、原请求、独立真值、脱敏结果和环境恢复。兼容候选与取全候选不同的，分开记载。缺少稳定读视图的必做用例记 BLOCKED。

## REQ-0244 ORC 增量验收

[Spec](../../../../specs/lucy-20261211-hezhou-detail-gap-closure-spec.md) 的 SC-01–08 为本批新增矩阵：原始重复行、真实ORC、20题、六类取全、身份/授权/视图变化、中断恢复、保状态升级与同候选取证。执行状态：**PASS（REQ-0244 SC-01–08）**，见[同一候选跑次](runs/2026-12-11-req0244-orbstack/report.md)；不得引用原Parquet跑次代替。夹具初始化统一走 lucy-scale-init 持久target，详见 [fixtures](fixtures.md#req-0244-orc-持久夹具)。
