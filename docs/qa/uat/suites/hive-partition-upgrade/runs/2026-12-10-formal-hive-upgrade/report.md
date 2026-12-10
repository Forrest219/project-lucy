# Hive 分区明细升级｜2026-12-10 正式 UAT 跑次

| 项目 | 本轮记录 |
|---|---|
| 套件 | UAT-SUITE-HIVE-PARTITION-UPGRADE |
| 判定 | **PASS WITH FINDINGS（scoped REQ-0236）**。分母＝HDR-01–06／SC-01–06；`mip exempt`。HPT-01–08／REQ-0237 剔出本条分母（仍 BLOCKED）。[收口记录](../../../../../../reviews/2026-12-10-req0236-s5-closure-record.md) |
| 环境 | OrbStack Docker lean，`lucy-doris-sim`，Doris 2.0.14 外部 HMS Catalog，KTX 0.16.0，真实纯 MCP |
| 版本边界 | 本轮锁定 Doris `2.0.14`。更高 Doris 版本上的 Iceberg 场景不列入本轮 UAT。 [共享夹具](../../fixtures.md) |
| 基线 | `2cc268e804d7f79477abcda76f8db3eecb43c608`，原已验证镜像 `uat-0221-0222-v041`，镜像记录 `gitDirty=true` |
| 候选 | 从隔离 Git 快照以仓库 Dockerfile 完整构建。源 SHA `3445b52b30f276755dd69239c9cc8fb1755a727e`，健康回执 `gitDirty=false` |
| 候选镜像 | `project-lucy:uat-0236-hive-candidate`，`sha256:a2d490fc3c6b27f6910652df09ce833c3231f89310ec5454c622256b557d2f85`（arm64） |
| 升级 | 重建 Lucy 容器，复用 `lucy-doris-sim_lucy-demo-data`。未重灌夹具。临时发布失配已恢复；行策略专用 Agent 和角色已删除。 |

## 分合同判定

| 项 | 结果 | 证据 |
|---|---|---|
| HDR-01 原请求 | **PASS** | 原集成身份指定 `dt`，三臂 1／1,000／500 行。按 `id` 比对 `id`、`city`、`amount`，三列差异均为零。Doris 空值与 MCP 空值使用同一比较表示。[候选](evidence/hdr-full.json) · [基线](evidence/hdr-baseline-normalized.json) |
| HDR-02 失配与恢复 | **PASS** | 两类可控故障分别显示 `release_missing` 和 `execution_view_unconfirmed`，同一业务查询被拦截，审计无 SQL。保留故障时执行 Lucy 重建索引，发布证明恢复为 `proven`，原身份的原请求在清理夹具前即返回 1 行。健康重建、重载和保卷升级也已取证。[直接恢复](evidence/hdr02-direct-recovery.json) · [健康重建与重载](evidence/hdr02-operations.json) · [基线](evidence/hdr02-baseline.json) |
| HDR-03 权限 | **PASS** | 未授权身份被拒。行策略预览和保存后，同源授权分区返回 2 行，另一分区返回 0 行。受控激活列裁剪后，实际存在的 `city` 被拒，响应无 `recovery`，审计无 SQL，改查可见列仍成功。撤去颗粒度证明后返回 `row_identity_unproven`，审计无 SQL。两组夹具均已还原，原查询成功。[表与行策略](evidence/hdr03-full.json) · [列可见性](evidence/hdr03-active-exposure.json) · [颗粒度](evidence/hdr03-unproven-identity.json) |
| HDR-04 恢复字段 | **PASS WITH FINDINGS** | 配置缺失及发布待核验的公开五字段与审计一致。在隔离候选中临时关闭该候选通往真实 Doris 的转发口，原请求收到连接拒绝和 `operations/retry_same_request/executing/failed`，追踪号匹配审计。转发恢复后同一请求再次成功。隔离上游的断开、504 和截断等 22 项回归通过。候选缺少 REQ-0235 D2，内部异常臂 SKIPPED。另测真实 Doris 日期转换错误，回执同样建议原样重试，修正输入的提示缺口留在当前跑次。[Doris 不可用](evidence/hdr04-doris-outage.json) · [配置缺失](evidence/hdr03-unproven-identity.json) · [发布未核验](evidence/hdr02-direct-recovery.json) · [容器隔离回归](evidence/candidate-recovery-faults.log) · [日期错误](evidence/hdr04-doris.json) |
| HDR-05 兼容与功能回归 | **PASS WITH FINDINGS** | 委托人 2026-12-10 裁定：REQ-0236 必做分母移除 UAT-MIP／MCP-PERF／`optimization-ab`；本臂只验收分区明细相关功能回归。全量构建候选上行数与分区核心回归 T1–T10 全通过，分区守卫恢复 warn。[核心回归](evidence/rowcap-partition-summary.json) · [守卫恢复](evidence/guard-restored.json)。R1 兼容冒烟仅 `toolSurface`／`toolSchemas`／`beginQuestion` 命中 REQ-0205 已登记漂移，其余通过。改前镜像 `6d736881` 工具定义对照：9 个工具、完整 Schema 无差异，原查询两侧均 1 行。[改前工具定义对照](evidence/hdr05-old-tools.json) · [兼容摘要](evidence/rcd-f09-smoke-summary.json)。FUP 功能证据见下节（含宽行临界仍待验证、Doris BE 抖动后剩余复测）。历史上为 MIP 启动的参考栈与 `optimization-ab` 预检**不再计入本条判定**，证据文件保留备查。[预检](evidence/mip-preflight.txt) · [专项](evidence/mip-fixture-post-restart.txt) |
| HDR-06 授权写通路 | **条件核对** | 本修复投影失败回执，未新增发布协调或授权写路径。HDR-03 已通过真实预览、保存及清理验证权限夹具。 |
| HPT-01–08 取全 | **BLOCKED** | REQ-0237 当前未开发。委托人确认当前只有普通 Hive 分区表。普通 Hive Parquet 夹具无法绑定版本，HDFS 未配置可核验快照路径，暂无获证支持形态。委托人裁定继续等待真实来源。[只读支持形态取证](../../../../../../reviews/2026-12-10-req0237-hive-support-shape-spike.md) |

## FUP 共用证据

- `PGD-F05` 分区守卫隔离对照。省略配置默认为 `off`。默认或显式 `off` 下，分区过滤、无过滤、总量与分组聚合、权限拒绝和目录投影均与改前镜像一致。切换到 `warn` 后，成功结果保持一致，额外披露分区状态和授权目录的分区字段。首次基线总量聚合曾返回工具错误，原始原因未捕获；第二轮相同请求成交并对账一致。候选的一次 `warn` 请求触发 Doris 内存低水位（`MEM_LIMIT_EXCEEDED`），重跑后恢复正常，结果与基线一致。 [改前与候选对照](evidence/pgd-f05-isolated-comparison.json)
- `PGD-F09` 文档核对完成。支持矩阵、MCP 合同、数据源手册和公开回执合同已对齐 `off`／`warn`、`partitionScan`、适用身份和二期边界。[支持矩阵](../../../../../../governance/database-support-matrix.md#42-doris--selectdb-外部-catalog) · [MCP 合同](../../../../../../../webui/docs/09-lucy-r1-mcp-tool-contract.md#answer_verifiabilitypartitionscanreq-0222) · [数据源手册](../../../../../../user-guide/data-sources.html) · [回执合同](../../../../../../specs/lucy-20261107-answer-verifiability-spec.md#51-顶层键与版本)
- `PGD-F10` 静态检查通过。Spec/Plan lint、术语检查、WebUI TypeScript 和 `git diff --check` 已执行。[静态输出](evidence/pgd-f10-static.txt)
- `RCD-F03` 聚合对照通过。按城市分组的同一查询在 `limit=2` 和 `limit=20` 分别返回 2 组及 7 组，顺序、空值与空串、组计数均和 Doris 直查一致。触顶组提示可能有更多，短页判无更多，两组均未发布续查指令。三载体一致，实测载荷在字节预算内。受控代理复测通过截断、行数未知及注入失败时的最小载荷。相同候选源码的 55 项定向测试通过，真实宽行临界仍待验证。 [聚合证据](evidence/rcd-f03-aggregate.json) · [受控代理测试](evidence/fup-controlled-assertions.log)
- `RCD-F03` 授权视图臂及 `PGD-F07` 行策略臂通过。交互身份请求 5,000 行，行数上限钳制为 1,000。行策略实际只准许 500 行，整组 ID 对账一致。Lucy 报告 `mayHaveMore=false`，查询未显式带分区条件时披露 `unfiltered`，MCP 回执的 SQL 含策略注入的分区条件。显式查询权限外分区返回 0 行，临时身份及策略已删除。 [授权视图与分区判定](evidence/fup-policy-window.json)
- `RCD-F08` 文档与握手文本已核对。正式候选和同源隔离代理实际返回的完整、基础及回退指引均包含行数与游标规则，以及预算耗尽后的续查或部分交付指引。7 项受控握手测试通过。 [指引核对](evidence/rcd-f08-instructions.json) · [测试结果](evidence/rcd-f08-tests.log)
- `RCD-F09` 工具定义对照通过。另将本候选实测的 1 行和 1,000 行回执交给改前版本的两套解析函数。含 `rowCap` 和 `partitionScan` 时，两套解析均保留行和值。[工具对照](evidence/hdr05-old-tools.json) · [旧解析器](evidence/hdr05-legacy-parser.json)

追加 FUP 查验期间，Doris 直接查询曾返回 `No available backends`，Docker 同窗记录 BE 内存不足和退出事件，随后观察到 BE 再次启动。已完成的查询证据保留，剩余用例须在稳定环境复测。独立性能参考采样无最终结果，REQ-0236 按已裁定的 `mip exempt` 收口。 [环境状态](evidence/doris-fup-worker-state.json)

## Findings（scoped 0236 不挡 S5）

- HDR-04：真实 Doris 日期转换错误仍提示 `retry_same_request`，缺 `fix_input`。
- HDR-05／RCD-F03：真实宽行临界未验（归 0221 FUP 余量，非 0236 规划器合同）。
- LUCY-017 客户现场根因仍单列。
- 内部异常臂 SKIPPED（候选无 REQ-0235 D2，按 Spec）。

本机环境更新及核心回归见 [OrbStack 夹具复验](../2026-12-10-orbstack-fixture-recheck/report.md)。

## 阶段边界

REQ-0236 升 **S5**（scoped P0；`mip exempt`）。套件主行总判定 **PASS WITH FINDINGS（scoped REQ-0236）**。REQ-0237 保持 S2，HPT 仍 BLOCKED，不在本条分母。此跑次未作发版放行判定。
