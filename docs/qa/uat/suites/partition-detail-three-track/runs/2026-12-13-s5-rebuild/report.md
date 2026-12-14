# 分区明细三线 S5 重建复验跑次

2026-12-13；承接 [续轮交接](../../../../../reviews/2026-12-12-h42-optimization-round2.md)。本轮重建统一候选镜像，保卷启动 Hive／Doris 数据栈，执行 0255 产品路由核心臂与 0256 作者静态基线；MIP 按委托人不作为强制执行项。

**当前判定：PASS WITH GAP（0255／0256 功能合同收口）。** 可执行的产品路由臂通过；4 个来源（admin_vip／tblu 历史 DDL、finance／marketingapi 未知）与固定视图发布／完整取全／真实作者消费仍为 gap，不冒充通过。

## 候选与环境

- 镜像：`project-lucy:three-track-44426d91`（image ID `sha256:34a7ca43…`），Git `44426d91`。
- 数据栈：`lucy-h42-site-v2`，Hive 4.0.0＋Doris 2.0.14＋MySQL 8.4；保留 `hdfs-data`／`metastore`／`fe-meta`／`be-data`／`mysql-data` 五卷。
- 候选：`lucy-h42-candidate`，`127.0.0.1:19480/api`＋`19481/mcp`；`LUCY_SELF_HEAL=off` 消除长查询期间的健康检查重启。
- 数据：15/17 来源物化（ORC 11、native 3、text 1）；finance／marketingapi 仍 unknown；admin_vip／tblu 为历史 DDL。

## 执行结果

| 用例 | 结果 | 证据 |
|---|---|---|
| 0255 Q08 跨 schema 原始明细 | PASS（5 行，保留重复） | [q08.json](q08.json) |
| 0255 Q13 native Doris 原始明细 | PASS（5 行，保留重复） | [q13.json](q13.json) |
| 0255 FE-09 跨引擎无度量明细 | PASS（5 行，含 NULL 与重复 uid） | [fe09.json](fe09.json) |
| 0255 API-15 35 列保留字明细 | PASS（10 行，35 物理列，无 `duplicate` 编译错误） | [api15.json](api15.json) |
| 0255 API-20 16 列完整明细 | PASS（16 物理列，1000 行首页；取全状态机 `complete=false` 并返回续取凭据） | [api20.json](api20.json) · [api20-fetch.json](api20-fetch.json) |
| 0256 作者静态基线 | PASS（Python 15／Node 2／Skill quick_validate 4；17 源静态 0 error） | [implementation-receipt.json](../../semantic-preparation/implementation-receipt.json) |
| 0256 真实作者生成／发布／消费 | NOT RUN（gap） | — |

## 观察与 gap

1. **行数与 oracle 差异**：oracle 的 Q08／Q13／FE-09 为 3／2／2 行，本轮合成夹具为 5 行；产品保留全部物理行、NULL 与重复，未发生 GROUP BY 合并。差异属夹具行数，不是产品少行。
2. **API-15**：SQL 正确引用 `duplicate`、`update` 等保留字列，35 列投影可执行；`_lucy_detail_count` 为内部明细计数列，不计入物理列。
3. **API-20 取全**：`lucy_fetch_detail` 首页 1000 行、`complete=false`、返回 `resumeToken`；完整续取循环未在本轮跑完，明列为 gap。
4. **4 个来源未就绪**：admin_vip／tblu 仅历史 DDL；finance／marketingapi 缺精确结构。四固定视图未正式发布，原身份未消费。
5. **0256 真实作者消费**：仅静态检查通过；真实作者生成→发布读回→原身份消费 NOT RUN。
6. **MIP／DQC／性能**：按委托人不强制；未以墙钟冒充 P95 或 DQC 通过。

## 收尾

- 未修改客户生效配置；未重灌数据卷；候选与数据栈保留以便复跑。
- 证据只含脱敏 SQL、列名、行数与来源，不含客户业务行或凭据。
- 本跑次判定 **PASS WITH GAP**；S5 收口记录见 [2026-12-13-req0255-0256-s5-closure-record.md](../../../../../reviews/2026-12-13-req0255-0256-s5-closure-record.md)。
