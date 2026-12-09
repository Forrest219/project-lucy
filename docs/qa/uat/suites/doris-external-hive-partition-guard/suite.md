# UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD — Doris 外部 Catalog 上 Hive 分区表的分区元数据与分区谓词披露

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD` |
| 总账 | REQ-0222 |
| 合同版本 | Spec／Plan v0.4（S2 终稿；一期范围，二期 `require` 不在本套件） |
| 关联 | [Spec](../../../../specs/lucy-20261209-doris-external-hive-partition-guard-spec.md) · [Plan](../../../../plans/lucy-20261209-doris-external-hive-partition-guard-plan.md) · [正文](../../../../backlog/entries/REQ-0222-doris-external-catalog-hive-partition-guard.md) · [11 月 Spike 证据评审](../../../../reviews/2026-11-26-external-catalog-partition-bound-spike-evidence-review.md) |
| 环境 | 隔离本机 Docker：Doris／SelectDB 外部 Catalog＋Hive 外部表（独立 compose 项目与卷，不触碰 demo 数据卷）；真实纯 MCP；不要求浏览器 |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict` |
| 结果 | **NOT RUN**（S2｜v0.4 终稿已确权（委托人 2026-12-09 明示「授权定稿」，无 Codex 终审；v0.4 三轮评审后未再复审）；未获开发授权。套件已登记，尚未执行。登记≠执行。≠ 功能合同收口；≠ 可上线） |

## 夹具与执行前置

开发授权获得后在隔离本机 Docker 构造。标「基建」的夹具需另获测试基建授权。缺任一项，依赖它的用例记 BLOCKED，整套不得 PASS。令牌只存本机私有位置，跑次中只写令牌标签。

| 代号 | 定义与独立 oracle | 缺失时 |
|---|---|---|
| ID-I | `workloadClass=interactive` 的问数身份，可见并有权查询夹具来源，且先证明对分区键 `dt` 可返回且可过滤 | 整套 BLOCKED |
| ID-V | 字段可见性夹具的身份：分区键对其隐藏、或可见但不可过滤（各一枚） | PGD-06 可见性臂 BLOCKED |
| ID-A | 管理员身份，用于读取表结构、发布与审计读取 | PGD-01、PGD-03 BLOCKED |
| M | 模式切换入口：以 Spec OQ-5 裁定的配置入口切换 `off`／`warn` | 模式切换臂 BLOCKED（注明 OQ-5 未裁定） |
| T-1 | 单级分区外部表，分区键 `dt`，四分区 500／1000／5000／20000 行 | 整套 BLOCKED |
| T-2 | 两级分区外部表（如 `dt`、`region`），含分区值特殊字符的分区 | PGD-01、PGD-07 BLOCKED |
| T-S | 两来源同查夹具：分区表与普通维表（或两个都含 `dt` 的来源） | PGD-07 多来源臂 BLOCKED |
| T-0 | 非分区外部表 | PGD-01 非分区臂 BLOCKED |
| T-E | 已建分区但无任何数据的空分区表 | PGD-01 空分区臂 BLOCKED |
| T-N | 非 Hive 的外部 Catalog 表，及权限不足账号读到的表 | PGD-02 BLOCKED |
| T-F | 使 `SHOW CREATE TABLE` 失败、超时或输出无法解析的受控场景 | PGD-02、PGD-04 BLOCKED |
| T-H | 合成高分区基数夹具：单表注册 Plan 冻结数量的分区（空分区目录即可，不需大数据） | PGD-04 高基数臂 BLOCKED |
| L | 上游查询独立调用记录：数据库语句日志，按请求计上游查询次数 | PGD-08 BLOCKED |
| O | 独立 oracle：数据库直查行数与结果集，不取自被测接口返回值 | 整套 BLOCKED |
| B | 改前镜像（同夹具），用于 `off` 与零退化对照 | PGD-04、PGD-05、PGD-06、PGD-08 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| PGD-R0 | 前置 | 记录镜像 ID、gitSha（含 dirty 标记）、KTX 版本、Doris 版本、MCP 地址、身份标签；Docker healthy 且 health 数据真实 ready |
| PGD-01 | SC-01 | T-2 两级键序正确且特殊字符不影响解析；读取 T-1、T-0、T-E 表结构：候选 Manifest 分别为有序对象数组 `partition_keys=[{name:dt, position:0, type}]`／`unpartitioned`／空分区表仍为 `partitioned`（由 `PARTITIONED BY` 判定，不由分区行数判定） |
| PGD-02 | SC-02 | T-N（非 Hive 形态）、权限不足、T-F 的失败／超时／无法解析／元数据不一致一律 `unknown` 且读取表结构不被阻塞；白名单回归：放行集合恰为现有允许集加 `SHOW CREATE TABLE`，其余语句仍被拒，既有 `DESC`／`SHOW COLUMNS` 仍可用 |
| PGD-03 | SC-03 | 预览结果经「校验、上传、重载、reindex」进入同一 Manifest；存量表在显式刷新前不变；重新探测失败不覆盖旧证据且预览标出失败；采集不自动刷新，管理入口 `REFRESH CATALOG` 前后分列取证；重启后同一请求判定相同 |
| PGD-04 | SC-04 | 批量读取总预算、并发上限与取消生效，客户端取消后不再继续枚举；T-F 与超预算的表记 `unknown`，其余表照常读取；T-H 上元数据读取耗时不超过 Plan 冻结上限；新增探测不改变既有预览的完成时间、延后集合、拒绝数（前后对比，取消后无新探测启动） |
| PGD-05 | SC-05 | `off`：T-1 同请求在 B 与候选镜像相同、无 `partitionScan`；存量与新建连接默认均为 `off`；采集后未设 `warn` 无任何披露 |
| PGD-06 | SC-06 | `warn`：T-1 不带分区谓词的明细与聚合照常成交，`partitionScan.status=unfiltered`；带 `dt` 过滤为 `filtered`；三载体一致；披露不含过滤值与分区取值；ID-V 臂只给 `status` 不回显键名；`lucy_catalog` 与 `kx_catalog`（缓存与非缓存）在 `off` 时与 B 逐项相同、`warn` 时只含可见且可过滤的键，限权身份与有权身份各验；T-0 与 `off` 无块；`unknown` 有块且 `status=unknown`；成交结果与 O 一致 |
| PGD-07 | SC-07 | 以用户原始 `filters` 为输入：`or`、字符串过滤无法解析、表达式、别名、列对列、`segments`、空 `IN`、多级分区表一律 `unknown`，多来源取最弱；开发授权前枚举的顶层合取比较形态为 `filtered`；成对「合法」「不合法」写法；无法判定从不为 `unfiltered`；行策略注入谓词不被当作用户显式谓词 |
| PGD-08 | SC-08 | 同请求在 B 与候选镜像：行集合、ACL／行策略拒绝与放行、行数上限、REQ-0119 背压既有回归一致；Hive 直连类型回归全绿；新增拒绝为零（基线已有拒绝比较错误信封与调用次数）；L 证明 `warn` 请求的上游查询次数与 B 相同 |
| PGD-09 | SC-09 | 支持矩阵 §4.2 备注、`09-lucy-r1-mcp-tool-contract.md`、数据源手册、answer-verifiability Spec §5 口径一致；未把本条写成组合 `verified`；明写二期边界与 11 月 Spike 承接 |
| PGD-10 | SC-10 | 静态与文档门禁全绿 |

## 执行与 oracle

1. 先 R0，再 Day-0（PGD-01 单级、PGD-02 的 T-F 降级与白名单回归、PGD-05、PGD-06），随后 PGD-03、PGD-07、PGD-08、PGD-09、PGD-10；PGD-04 的高基数臂与长时间用例排在第二梯队，不抢先。
2. 期望行数与结果集由 O 独立计算，不从被测接口返回值复制。
3. PGD-05 至 PGD-07 在同一夹具、同一数据快照下执行；快照变化时重跑，不放宽判据。

## 二期（`require`）说明

`require` 不在本套件。二期启用前的证据（客户现网 H1／H2／H4、高分区基数与大体量夹具上的计划剪枝、实际扫描分区数与耗时）与委托人 Go 裁定，及「同令牌同模式的纯 MCP 逃生」必做用例，待 Spec 修订后另行补入。

## 判定纪律

- 修前基线可记 FAIL（证明缺陷存在，即分区表不带谓词无任何披露）；Code Review 或单测不得写成 PASS。
- PGD-06、PGD-07 中相对基线新增的拒绝即 FAIL（一期不得出现新增拒绝；基线本就非法的写法比较错误信封）。
- PGD-04 的高基数臂缺失只影响该臂，须如实记 BLOCKED，不得用少量分区夹具冒充。
- 基建夹具与 OQ-5 配置入口未就绪时，对应用例记 BLOCKED 并注明原因，不得改为可选。
- 任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP。

## 跑次

尚无。
