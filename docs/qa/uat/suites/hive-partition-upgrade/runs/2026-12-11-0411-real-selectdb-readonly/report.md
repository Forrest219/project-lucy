# 0.41.1 镜像 → 真实 SelectDB：20 题只读重放

**FAIL（本次端到端路径未验通）；逐值对账 BLOCKED。** 2026-12-11 19:59:40（北京时间）开始，冻结 API-01–20 分别以 integration 与 interactive 身份通过隔离镜像的 Lucy MCP Proxy 执行，共 **40 次查询、40 次失败、0 次返回结果数组**。独立 SelectDB HTTP SELECT 最终取得 20 题的本次对照结果；不能把失败当作 0 行、成功空集或数据一致。

## 候选、入口与只读边界

- 关联：`UAT-SUITE-HIVE-PARTITION-UPGRADE`；REQ-0236／REQ-0239／REQ-0244 相关原题回放。此跑次不修改既有 scoped 功能合同状态，也不替代原 DQC 稳定性矩阵。
- 镜像：`project-lucy:uat-0.41.1-expanded`；`sha256:6cd1d9cb89838479da875d074e48d940cb3fab5131dbc0795bc2696118a9a58e`；实际 `/api/version` 为 **0.41.1**、`03b782f7fd857f39682b785d920e71a18d8a2b2f`、dirty=false、KTX 0.16.0。原生本机 arm64，不声称 amd64 制品已验。
- 无 `/app` 源码挂载、无镜像热补丁。纯 MCP 入口 `http://127.0.0.1:57911/mcp`；管理端仅绑定本机 `55196`。
- 独立 Compose project `lucy-0411-selectdb-readonly`；最低充分为 lean，不造数。既有本机数据卷只读克隆到专用卷；没有修改原 demo 卷。七张来源使用已采集的真实语义定义，保留 grain、列、度量及原物理表，连接名仍为 `hive-jd`／`hive-1`；不是 `_golden` 合成表。
- 本机测试配置中正式声明 `readonly: true`。`hive-jd` 的 database=`hive_jd.app`、engine=`mysql`、wire_protocol=`mysql`；`hive-1` 的 database=`hive.dw`，与导出契约对齐。账号凭据运行时从私有文件注入，未写入镜像或证据。
- 只在隔离本机实例中创建测试身份、导入语义并通过正式 reindex API 发布／重载。远端 SelectDB 只发 SELECT 和一次只读 SHOW FRONTENDS；后者因无 ADMIN/OPERATOR 权限被拒，未提权。未修改远端 Lucy、授权或业务数据。
- 执行的是冻结题集中的 `lucyArgs`，非重新让模型生成 SQL；原日期、投影、limit 和聚合对照原样保留。专用两种身份分别由服务端 workloadClass 决定，未伪造 clientName 提权。单身份并发不超过 4，MCP 请求只调用 `lucy_query`。

## 实际失败分布

两种身份的分类相同，每种身份：

| 类别 | 题数 | 回执 |
|---|---:|---|
| 明细执行不可用 | 12 | `Raw detail execution is unavailable…`；逐题约 11.7–12.6s |
| 连接超时 | 6 | `connect ETIMEDOUT`；逐题约 10.6–11.0s |
| 来源未装载 | 2 | ODS 两题拒绝：新口径尚未装载到问数面；约 44–67ms |

**确定的网络事实**：结束前再次实测，宿主机和同一 Lucy 容器均可连接真实库 `8030`，均无法在 4 秒内建立 `9030` TCP 连接。凭据文档记录 JDBC=9030、HTTP=8030。此前直查用的是 HTTP，不能推导 MySQL 协议可达。当前标准镜像的 MySQL 数据路径未打通；没有把测试改造成 HTTP 适配器，也没有绕过 Lucy 直接返回 HTTP 结果冒充 MCP 成功。

**归因边界**：网络不可达是已实测阻点，不将全部 40 次回执都归为同一个根因。12 题的通用执行错误没有逐题底层错误细分；ODS 两题另有本机来源装载拒绝。正式 reindex API 返回成功，但结束时发布权威仍为 `unavailable / execution_gate_armed`，所以“重索引成功”不等于所有来源均已可执行。后续必须先取得可达的真实 MySQL 入口，并闭合来源装载证明，再用同一题集验值；本次没有证明 0.41.1 对真实数据的明细取全正确或错误。

## 逐题结果

下表“直查”来自本次独立 HTTP SELECT。小 limit 场景只列实际请求范围；未宣称查全大表。两种 MCP 身份均失败且无行数组。API-17/18 为显式聚合对照，不计作原始明细成功。

| 题号 | 真实表／场景 | 本次直查（行×列） | integration / interactive | 对账 |
|---|---|---:|---|---|
| API-01 | app_user_tail_dau_new_i_d | 1×9 | 明细执行不可用 / 同左 | BLOCKED |
| API-02 | app_user_tail_dau_new_i_d | 100×9 | 明细执行不可用 / 同左 | BLOCKED |
| API-03 | app_user_tail_dau_new_i_d | 1000×9 | 明细执行不可用 / 同左 | BLOCKED |
| API-04 | app_user_tail_dau_new_i_d | 1706×9 | 明细执行不可用 / 同左 | BLOCKED |
| API-05 | app_user_tail_dau_new_i_d | 3411×9 | 明细执行不可用 / 同左 | BLOCKED |
| API-06 | app_user_tail_dau_new_i_d | 10×3 | 明细执行不可用 / 同左 | BLOCKED |
| API-07 | app_user_tail_dau_new_i_d | 205×9 | 明细执行不可用 / 同左 | BLOCKED |
| API-08 | app_user_tail_dau_new_i_d | 0×9 | 明细执行不可用 / 同左 | BLOCKED |
| API-09 | app_ad_inner_page_stock_i_d | 100×16 | 明细执行不可用 / 同左 | BLOCKED |
| API-10 | app_ad_inner_page_stock_i_d | 2000×16 | 明细执行不可用 / 同左 | BLOCKED |
| API-11 | rpt_feed_ad_video_stock | 100×16 | 连接超时 / 同左 | BLOCKED |
| API-12 | rpt_feed_ad_video_stock | 2000×16 | 连接超时 / 同左 | BLOCKED |
| API-13 | app_ad_feed_ad_word_cloud_i_d | 14×8 | 明细执行不可用 / 同左 | BLOCKED |
| API-14 | sdm_ad_all_user_roi_rven_i_d | 100×4 | 连接超时 / 同左 | BLOCKED |
| API-15 | ods_ocpx_register | 10×35 | 来源未装载 / 同左 | BLOCKED |
| API-16 | ods_ocpx_statistics | 10×36 | 来源未装载 / 同左 | BLOCKED |
| API-17 | app_user_tail_dau_new_i_d（聚合对照；独立聚合直查亦为 1706×9） | 1706×9 | 连接超时 / 同左 | BLOCKED |
| API-18 | app_user_tail_dau_new_i_d（聚合对照；独立聚合直查亦为 3411×9） | 3411×9 | 连接超时 / 同左 | BLOCKED |
| API-19 | app_ad_inner_page_stock_i_d | 8458×16 | 明细执行不可用 / 同左 | BLOCKED |
| API-20 | rpt_feed_ad_video_stock | 15254×16 | 连接超时 / 同左 | BLOCKED |

## 对照证据与未覆盖项

- 20 题本次真实直查均有行列、NULL、重复次数及多重集摘要；原始业务行只在内存中处理，未保存到仓库。当前主测为 1706×9／3411×9，pkg=NULL 子集为 205×9；内页全范围 8458×16，历史库存全范围 15254×16。
- API-01/02 首次 HTTP 返回服务端错误，原探针确认同类 `Timeout`；保留失败回执后，相同 SQL／服务器 query_timeout=15／客户端 40s 重试成功。
- API-20 前两次 HTTP 响应产生 `JSONDecodeError`；第三次同 SQL 同预算成功，HTTP 200、code=0、1,238,745 字节、15254×16。前两次未保存响应体，不能推定具体格式错误或服务端故障；保留真实失败记录，不能压成稳定通过。
- 对照是同一会话时窗的 live read，未证明共享固定快照；无 ORDER BY 的有限行查询，不能仅凭任意前 N 行摘要不同判错。本轮 MCP 无结果，未实施逐值／多重集比较。
- 未配置真实 HMS/HDFS 固定只读视图，`lucy_fetch_detail` 在本轮工具列表不可见，续取未执行；不能伪造文件证明、业务唯一键或用夹具取全代替原表取全。
- 开始时 demo 初始化把测试账号 YAML 插出重复键，首轮 tools/list／query 为 502。仅在测试配置预置 disabled demo_ops 避免重复插入后重跑，镜像源码未改；该失败单独留证，未计入正式 40 次查询。
- 纯 MCP／镜像任务，不涉及 WebUI 验收，无浏览器 PASS 声明。未跑独立 DQC 四样本三次稳定性门禁；不声明可上线或真实目标已通过。

## 清理与证据

本次 `docker compose … down` 已完成，专用容器及网络已删除，保留 named volume；既有 demo 未停止。临时驱动留在仓库 inbox，正式证据仅含脱敏回执与摘要。

[40 次 MCP 回执](evidence/mcp-results.json) · [20 题本次直查](evidence/oracles-final.json) · [候选／网络／配置绑定](evidence/provenance.json) · [API-20 第三次响应诊断](evidence/http20-diagnostic.json) · [最终本机发布与探针](evidence/setup.json) · [清理](evidence/cleanup.json) · [证据 SHA256](evidence/sha256.json)。冻结请求在 [cases.json](evidence/cases.json)。
