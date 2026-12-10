# 0.41 上的现场语义导出回放

2026-12-10，OrbStack 隔离 Compose `hezhou-v041-lab`。Lucy 0.41.0 功能候选 `3445b52b`，KTX 0.16.0，镜像以完整 SHA-256 锁定。Doris 2.0.14、Hive 4 HMS、HDFS Parquet。测试期间分支 HEAD 新增 REQ-0238 版本端点提交，运行镜像保持固定。 [候选指纹](evidence/candidate.json)

## 角色恢复

403 审计定位到 `selector_zero_match`。原集成角色暂时匹配不到 `doris-hive-part/repro_part/detail_dt`。后续有效权限视图重新列出该源，原角色和原凭据恢复可用。本次未改原角色、选择器或权限。冷启动后，原集成身份可枚举工具并执行授权查询，访问新连接仍被拒绝。策略健康，执行层汇总当时为 `unknown`。原先导致选择器匹配为零的更新时序尚未稳定复现。 [拒绝审计](evidence/role-selector-denials.json) · [冷启动权限复验](evidence/cold-role-check.json)

## 导入和对照

从现场 Admin 导出的完整 Schema Manifest 中提取题集涉及的 12 张表，保留其条目及已有 overlay。保留三条连接的逻辑 ID，连接指向隔离 Doris。11 张 Hive 外表和 1 张 Doris 原生表按导出列形态放入合成数据，沿用原请求表名、字段和过滤值。分区列和数据类型依据导出与题集构建，现场物理表形态、数据倾斜、行策略、曝光台账和客户端执行预算未带入。回放使用只授权这 12 张表的本地交互身份，验证实际 MCP 工具调用及连续会话。 [导入文件摘要](evidence/export-shas.json)

- **第一轮**使用导出配置，发布权威 `proven`、世代 53。27 道原题 19 道通过、8 道被拒。四道重点 DQC 各三次，12/12 对账通过。全部 15 次 DQC 调用 337–464 ms，计时包含本机 MCP 往返。 [第一轮逐次记录](evidence/exported-results.json)
- **第二轮**只补一条本地 overlay 粒度，经 Doris 直查证明合成表上 `(dt, group_id)` 的两列非空且组合全量唯一。发布权威 `proven`、世代 54。27 道原题 26 道通过，FE-07 仍失败。 [本地最小差异](evidence/local-grain-evidence.json) · [第二轮逐次记录](evidence/local-grain-results.json) · [发布世代](evidence/published-generation.json)

## 逐题结果

MCP 查询与同分区 Doris 直查比对行数及结果，查询没有显式排序时按返回集合核对。Q13 的 Doris `DATE` 在两端分别序列化为日期与零点 UTC，按日期值对账。成功的 explain 核对规划可用，审计均没有生成执行 SQL。两个 LIMIT 题按本地交互身份 1,000 行围栏判定。

| 题号 | 导出配置 | 本地补粒度后 |
|---|---|---|
| FE-01 | `row_identity_unproven`（60 ms） | 100 行，对账一致（437 ms） |
| FE-02 | `row_identity_unproven`（75 ms） | 1,000 行，对账一致（447 ms） |
| FE-03 | `row_identity_unproven`（49 ms） | 100 行，对账一致（384 ms） |
| FE-04 | `row_identity_unproven`（58 ms） | 规划可用（51 ms） |
| FE-05 | `row_identity_unproven`（67 ms） | 1,000 行，对账一致（397 ms） |
| FE-06 | `row_identity_unproven`（51 ms） | 100 行，对账一致（377 ms） |
| FE-07 | `definition_or_generation_unavailable`（66 ms） | `definition_or_generation_unavailable`（46 ms） |
| FE-08 | 规划可用（80 ms） | 规划可用（61 ms） |
| FE-09 | 规划可用（85 ms） | 规划可用（58 ms） |
| CTRL-MEAS-01 | 2 行，对账一致（443 ms） | 2 行，对账一致（416 ms） |
| CTRL-READ-01 | 读源成功（45 ms） | 读源成功（30 ms） |
| LIM-01 | 1,000 行，对账一致（427 ms） | 1,000 行，对账一致（389 ms） |
| LIM-02 | 1,000 行，对账一致（420 ms） | 1,000 行，对账一致（402 ms） |
| Q01 | 读源成功（50 ms） | 读源成功（32 ms） |
| Q02 | `row_identity_unproven`（70 ms） | 5 行，对账一致（414 ms） |
| Q03 | 计数 1,300，对账一致（457 ms） | 计数 1,300，对账一致（390 ms） |
| Q04 | 计数 1,800，对账一致（389 ms） | 计数 1,800，对账一致（369 ms） |
| Q05 | 计数 1,800，对账一致（403／464／412 ms），3/3 | 计数 1,800，对账一致（341 ms） |
| Q06 | 计数 1,800，对账一致（408 ms） | 计数 1,800，对账一致（364 ms） |
| Q07 | 读源成功（38 ms） | 读源成功（48 ms） |
| Q08 | 5 行，对账一致（387 ms） | 5 行，对账一致（430 ms） |
| Q09 | 计数 1,800，对账一致（367／376／337 ms），3/3 | 计数 1,800，对账一致（408 ms） |
| Q10 | 计数 25,000，对账一致（375／387／415 ms），3/3 | 计数 25,000，对账一致（389 ms） |
| Q11 | 计数 25,000，对账一致（386／374／371 ms），3/3 | 计数 25,000，对账一致（416 ms） |
| Q12 | 计数 1,800，对账一致（385 ms） | 计数 1,800，对账一致（394 ms） |
| Q13 | 5 行，对账一致（398 ms） | 5 行，对账一致（396 ms） |
| Q14 | 计数 1,300，对账一致（379 ms） | 计数 1,300，对账一致（400 ms） |
| FE-07-SHORT | — | 50 行，对账一致（396 ms） |
| FE-07-EXPLAIN | — | `definition_or_generation_unavailable`（43 ms） |

## 产品与 FDE 分工

| 归属 | 观察与处理 |
|---|---|
| FDE，缺少有效行粒度 | FE-01–06 和 Q02 在导出配置下明确返回 `row_identity_unproven`，仅补一条本地已证实粒度并发布后全部恢复。FDE 与数据所有者核验现场真实行粒度、字段可见性和当前发布权威，有证据再补 overlay 并发布。合成数据的键不能直接用于现场。 |
| 产品，FE-07 的 schema 限定名 | 同一候选、身份和已证明粒度下，`schema.source.column` 的 query 和 explain 均被归为世代不可用。只移除列引用的 schema 前缀即返回正确的 50 行。应复核规划器的连接内源名解析及错误分类，资格判定必须继续保留连接与 schema 边界。 |
| FDE，FE-08／09 和 Q08／13 | 导出已有粒度的两张源在本地规划并出数。FDE 核对现场实际消费的发布世代、请求级曝光与角色。若均正确而原请求仍失败，Trace ID 转产品。 |
| FDE 与数据方，DQC | 旧请求形态在两轮合成表上均得到正确计数，未重现现场超时。现场应补证原调用的权限、日期、真实分区键、扫描 Profile 和取消方。直查正常且 Lucy 链路单独失败时归产品定位。 |
| 产品能力，LIMIT 对照 | 两题都符合 1,000 行交互围栏。固定读视图取全由 REQ-0237 另验，当前锁定镜像的回放仅覆盖普通查询。 |

本次记录为本地功能取证。发布测试台 `hezhou-dqc-e2e` 和 `hezhou-detail-e2e` 继续为 **NOT RUN**。现场端点、配置和数据未访问。临时凭据已撤销，隔离 Compose 已关闭并保留测试卷。原始请求及响应、SQL 对账和回放脚本保存在本机 `inbox/hezhou-v041-replay/`。
