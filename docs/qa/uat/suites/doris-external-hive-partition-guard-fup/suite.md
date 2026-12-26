# UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD-FUP — 外延臂（矩阵／基建／零退化）

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD-FUP` |
| 总账 | REQ-0222（后续；不另开 REQ；仍不含二期 `require`） |
| 合同版本 | Spec／Plan v0.4 外延 SC；委托人 2026-12-10 批准自核心套件拆出；**目标列车 `v0.41.0`（2026-12-10 委托人裁定自 v0.45.0 改挂回 v0.41.0 同列车非核心跟踪）** |
| 关联 | [核心套件](../doris-external-hive-partition-guard/suite.md) · [Spec](../../../../specs/lucy-20261209-doris-external-hive-partition-guard-spec.md) · [拆套记录](../../../../superpowers/plans/2026-12-10-req0221-0222-uat-suite-split.md) · [v0.41 范围](../../../../releases/v0.41.0-scope.md) |
| 环境 | 同核心 lab 或等价隔离 Docker；纯 MCP |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict`、`mip linked`。D10 触及权限热路径、共享目录缓存和响应提交，按主干分级关联 [UAT-MIP](../mcp-inquiry-performance/cases.md) 的受影响 PR 档场景 |
| 结果 | **FAIL**（v0.41.0 同列车非核心跟踪。PGD-F06 隐藏分区键臂失败，[12-25 专项](runs/2026-12-25-codex-pgd-f06.md)复现目录泄露，PGD-F05、F09、F10 已取证，高分区基数、直连与上游语句对照等仍待补） |

## P1 · D10 目录权限（SC-06／PGD-F06）

[最新专项](runs/2026-12-25-codex-pgd-f06.md)复现于 0.44.2 主干测试镜像，原列车、核心 S5 与 FUP FAIL 保留。按[修复验收矩阵](d10-acceptance.md)分开记录修前观测、修后待验和整套判定。D10 补件已于 2026-12-25 经委托人[正式确权](../../../../reviews/2026-12-25-req0222-d10-kimi-review.md)。同日委托人明示「授权开发」，补件开发授权已获得。同日委托人要求按当前主干 UAT 要求修正验收口径：功能用 `lean` 纯 MCP，性能只跑受影响场景的 MIP PR 档。修后 D10-01–12 均为 NOT RUN。候选 `d1b74be8` 的 Day-0 主路径已观察，不改变本句判定。

## 范围

承接 Spec **SC-01 余臂、SC-02–SC-04、SC-05 相对 B、SC-06 余臂（ID-V／D10／T-0）、SC-07 余臂、SC-08–SC-10**。核心已证项不重复作为通过条件。二期 `require` 仍不在本套件。

**列车归属：** 2026-12-10 委托人裁定自 `v0.45.0` 改挂回 `v0.41.0`（同列车非核心跟踪，不入五道闸分母，仍不含二期 `require`）；仍须与核心套件分开记账。

## 夹具与执行前置

功能验收夹具档为 `lean`，复用已有卷或小批量自建。详见[夹具](fixtures.md)。MIP PR 档按主干 lite 夹具执行。不把 `scale` 或更高档列为本套件 D10 功能开跑前置。

| 代号 | 定义 | 缺失时 |
|---|---|---|
| T-2／T-0／T-E | 两级／非分区／空分区表 | 依赖臂 BLOCKED |
| T-N／T-F | 非 Hive／失败解析 | PGD-F02 BLOCKED |
| T-H | 合成高分区基数（空分区目录即可） | PGD-F04 BLOCKED（不得少分区冒充） |
| T-S | 多来源同查 | PGD-F07 多来源臂 BLOCKED |
| ID-V | 分区键隐藏或不可过滤身份 | PGD-F06 可见性臂 BLOCKED |
| B／L | 改前镜像；上游语句日志 | PGD-F05／F08 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| PGD-F01 | SC-01 余臂 | T-2 键序／特殊字符；T-0 `unpartitioned`；T-E 仍 `partitioned` |
| PGD-F02 | SC-02 | T-N／T-F→`unknown` 不阻塞；白名单仅加 `SHOW CREATE TABLE` |
| PGD-F03 | SC-03 | 校验→上传→重载→reindex；失败不覆盖；REFRESH 前后分列；重启同判定 |
| PGD-F04 | SC-04 | 预算／取消；T-H 耗时上限；新探测不恶化既有预览 |
| PGD-F05 | SC-05 余臂 | `off` 与 B 逐项相同；默认 `off`；未设 `warn` 无披露 |
| PGD-F06 | SC-06 余臂 | ID-V 只给 status；D10 目录裁剪；T-0／off 无块；`unknown` 有块 |
| PGD-F07 | SC-07 余臂 | segments／空 IN／多级／多来源最弱；行策略注入不计用户谓词 |
| PGD-F08 | SC-08 | 相对 B 零新增拒绝；Hive 直连回归；L 证明上游次数不变 |
| PGD-F09 | SC-09 | 支持矩阵／手册／09／AV §5 勾对；不写组合 verified |
| PGD-F10 | SC-10 | 静态与文档门禁 |

## 判定纪律

- Hive 升级的分区和权限证据复用，见[升级 UAT](../hive-partition-upgrade/suite.md#共用取证与责任)。本 FUP 的原用例 ID 和判据继续适用。
- T-H 缺失只 BLOCKED 该臂，不得用少量分区冒充。
- 核心套件已 PASS 不自动导出本套件任何用例 PASS。

## 跑次

已执行用例使用同一 Hive 正式跑次，仍按本套件判据分别验收。

Hive 正式跑次补采 `PGD-F05` 的 `off`／`warn` 改前对照、`PGD-F07` 的行策略臂，并完成 `PGD-F09` 文档核对和 `PGD-F10` 静态检查，其余 FUP 用例仍按本套件门槛推进。 [分用例跑次](runs/2026-12-10-hive-upgrade-shared/report.md)

### PGD-F06 首败与后续复测（2026-12-25 对账）

- [12 月 10 日首败](runs/2026-12-10-hive-upgrade-shared/report.md)中，隐藏字段过滤被拒，合法查询成功，但三个 `partitionScan` 载体及 `lucy_catalog` 均披露隐藏键名。
- [12 月 11 日专项复测](../hive-partition-upgrade/runs/2026-12-11-published-guard-golden/report.md)使用 `1ecb0c95` 加未提交改动。[原始回执](../hive-partition-upgrade/runs/2026-12-11-published-guard-golden/hidden.json)显示 `unfiltered`、隐藏键未返回、隐藏字段被拒、合法查询返回 1 行。回执没有逐个列出四个载体。
- 主干[改动](https://github.com/Forrest219/project-lucy/commit/3e2c1096e360ac2ba169b3ac39b3a859b4b2455f)在[生成分区提示前](../../../../../webui/server/proxy/mcp-proxy.ts#L6559)检查已发布键的可见性。基线 `09b9d225` 的[单测](../../../../../webui/server/__tests__/partition-guard.test.ts#L109)通过，验证 `visibleKeyNames=null` 时仅给状态。
- 仍需在干净候选上逐一留存三个载体和目录的裁剪结果、同令牌收权及合法查询对照，并补非分区与未知来源。PGD-F01–04 的形态和高基数预算、F07 的真实多来源、F08 的直连 Hive 与上游语句次数对照仍待补。保留 FUP **FAIL**。
