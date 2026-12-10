# UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD — 一期核心（off／warn＋partitionScan）

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD` |
| 总账 | REQ-0222 |
| 合同版本 | Spec／Plan v0.4（S5 scoped）；**本套件＝一期核心切片**（委托人 2026-12-10 批准拆套）；二期 `require` 不在范围 |
| 关联 | [Spec](../../../../specs/lucy-20261209-doris-external-hive-partition-guard-spec.md) · [Plan](../../../../plans/lucy-20261209-doris-external-hive-partition-guard-plan.md) · [正文](../../../../backlog/entries/REQ-0222-doris-external-catalog-hive-partition-guard.md) · [FUP](../doris-external-hive-partition-guard-fup/suite.md) · [拆套记录](../../../../superpowers/plans/2026-12-10-req0221-0222-uat-suite-split.md) |
| 环境 | 隔离本机 Docker lab（Doris 外部 Catalog＋Hive 外表）；真实纯 MCP；无浏览器 |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict` |
| 结果 | 见 INDEX；核心 PASS WITH FINDINGS 支撑 S5 scoped；FUP 挂 v0.41.0；≠ 可上线 |

## 范围

**本套件只证一期核心目标：** 单级 Hive 外表识别 `partition_keys`；连接级 `off`／`warn`；`warn` 下 `partitionScan` 的 `unfiltered`／`filtered` 且查询照常成交；保守判定至少「字符串 OR → `unknown`」；`off` 无 `partitionScan` 块。

**不在本套件（归 FUP）：** T-2／T-0／T-E／T-H／T-N／T-F；保存发布全链；ID-V／D10 全臂；改前镜像 B＋上游次数 L；文档／静态门禁单列；二期 `require`。

## 夹具与执行前置

| 代号 | 定义 | 缺失时 |
|---|---|---|
| ID-I | interactive；可见且可过滤分区键 `dt` | 整套 BLOCKED |
| M | `PUT /api/connections/:id/partition-guard` 切换 `off`／`warn` | PGD-05 BLOCKED |
| T-1 | 单级分区外表 `dt`，含可过滤数据分区 | 整套 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| PGD-R0 | 前置 | 镜像 ID、gitSha、MCP／Doris 可达；health 真实 ready |
| PGD-01 | SC-01（T-1 臂） | T-1 候选／已发布 Manifest 含有序 `partition_keys=[{name:dt, position:0, type}]`，状态 partitioned |
| PGD-05 | SC-05（披露臂） | `PUT mode=off` 后同查询响应无 `partitionScan`；查询仍成交（本核心不强制相对 B 逐字段相等；B 对照归 FUP） |
| PGD-06 | SC-06（T-1 臂） | `warn`：无分区谓词 → `status=unfiltered` 且 `keys` 含 `dt`；带 `dt=` → `filtered` 且含 `dt`；查询成交；披露不含过滤值 |
| PGD-07 | SC-07（OR 臂） | 用户原始 filters 含字符串 `OR` → `status=unknown`，且不得判成 `unfiltered`；请求成交（一期无新增拒绝） |

## 判定纪律

- 任一必做 FAIL／BLOCKED → 整套不得 PASS／PASS WITH GAP。
- T-H／T-2／B／L **不是**本套件前置。
- 本套件 PASS／PASS WITH FINDINGS **不得**主张 Spec SC-02–SC-04／SC-08–SC-10 或 SC-06 全臂已关闭。

## 跑次

- [2026-12-10-v041-s5-core](runs/2026-12-10-v041-s5-core/report.md)（合入 lucy-v0.41 后；S5 证据）
- [2026-12-10-phase1-core](runs/2026-12-10-phase1-core/report.md)（分支镜像 day0；历史）
