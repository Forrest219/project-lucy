# 分区守卫 FUP｜2026-12-10 Hive 共用取证

| 项 | 记录 |
|---|---|
| Suite | `UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD-FUP` |
| 判定 | **FAIL**，PGD-F06 隐藏分区键子用例失败，另有必做项待验证 |
| 环境 | OrbStack Docker，Doris 外部 HMS Catalog，真实纯 MCP；候选 `3445b52b30f276755dd69239c9cc8fb1755a727e` |
| 共用跑次 | [Hive 0.41 升级 UAT](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/report.md) |

| 用例 | 本轮判定 | 证据或剩余项 |
|---|---|---|
| PGD-F01／02／03 | 待补 | 两级、非分区、空分区、非 Hive、解析失败形态，以及结构采集与发布链的完整矩阵。 |
| PGD-F04 | 待补 | 高分区基数上的预算、取消和既有预览耗时。 |
| PGD-F05 | 通过 | 省略和显式 `off` 均与改前行为一致。`warn` 成功回执仅增加分区状态与授权目录键；Doris 一次内存低水位拒绝后，原样重跑成功。 [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/pgd-f05-isolated-comparison.json) |
| PGD-F06 | FAIL（隐藏分区键臂） | OrbStack 追加实测：字段裁剪生效后，显式过滤隐藏字段被拒绝，合法查询继续成功。三个 `partitionScan` 载体和 `lucy_catalog` 仍返回隐藏键名。两种目录模式对照已有证据，非分区及未知来源仍待验证。 [实测证据](../../../hive-partition-upgrade/runs/2026-12-10-orbstack-fixture-recheck/evidence/pgd-f06-hidden-partition.json) |
| PGD-F07 | 部分 | 行策略注入分区过滤后，未显式指定分区的请求仍披露 `unfiltered`，限定范围内查询成交。受控测试覆盖空 IN、segments 与多级规则，待补真实多来源请求。 [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/fup-policy-window.json) [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/fup-controlled-assertions.log) |
| PGD-F08 | 待补 | Hive 直连回归及改前改后上游语句次数。 |
| PGD-F09／10 | 通过 | 支持矩阵、用户手册和 MCP 合同已勾对。Spec、术语与 TypeScript 检查通过。 [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/pgd-f10-static.txt) |
