# p012 区域订单数 · 隔离环境回放（2026-12-28）

**S3 部分验证。** 同一个 p012 在隔离环境中完成了回推、模拟审批、授权问数、刷新和开关恢复。四个区域分别对账，差异为零。原受管任务、独立人员审批、真实调度与正式 UAT 仍待验证。[前一批记录](2026-12-28-lucy-moz-p012.md)中的失败和单机候选结论保留。

## 对象与边界

- Lucy 候选 `155179457`，分支 `integration/lucy-moz-sync-20261228`。最后一轮使用该提交重新构建的 PostgreSQL demo 镜像和空白 Lucy 配置卷，未挂载替换运行代码。Moz 候选 `44d7135`，分支 `fix/p012-managed-acceptance-20261228`，基线为 main `322c388`。两边均未合入。测试档为 lean。
- [已确认的产品卡](https://github.com/Forrest219/project-moz/blob/322c388c561f1b76506b209b3bff71c492f1ae5a/products/p012-ho-20261226-1e20d07f/card.yml)直接读取 demo 源表。没有原始队列文件，按卡片还原最小交接请求，复用 `ho_20261226_1e20d07f`。未从真实首次问询重建全程，不据相同任务号认定恢复原队列。
- Linux 六个测试身份分别承担版本服务、检查、提审、评审、激活和运行。执行原生运行器的 prod 目标只连接隔离演示库。Moz 评审与 Lucy 管理员操作均为测试模拟，不代表任何人的批准。未启用调度。
- 原生版本 `rev_18424cf818fb099359a6efbabd5425f8c45f5b7439f908b787832bcc391024de`，本轮激活序号 1。最终验收卷只有批次 `stg_20261228_9fddc627`。前序诊断卷不计入该批。

## 回放和结果

| 检查 | 观测 |
|---|---|
| 交接、Worker、检查 | POST /spi/handoffs 首次 accepted，重放 duplicate，均为 job_f862f393850a。两轮 Worker 后仍绑定 p012。dw check p012 通过，重复提审沿用原版本，自审拒绝。隔离评审、激活和冻结版本运行成功 |
| 暂存前后 | Lucy MCP 的 data_modeling_preview 返回 4 行，仅核验结构与数量。无权身份调用状态和预览均为 tool_forbidden。首次 dw notify-lucy 经 /mcp 的 gov_staging_submit 返回 HTTP 200，sync_state 从 not_pushed 变为 staged。审批前分析师查成品返回 table_forbidden |
| 发布与回执 | 隔离管理员只授予 analyst，批准响应 reloaded=true，KTX 校验通过。按交接单查 MCP 及管理接口均显示 published。运行器原键 --force 回查获得 published，未建新批 |
| 结果与最小权限 | 同一快照下，data_query_run 分别按 region 查询 superstore_orders.order_count（源表订单号去重）和 ads_demo__regional_order_count.total_order_count。各 4 组，组键唯一、集合相同、各组计数相等。两次 MCP 调用分别为 339 ms、276 ms，非浏览器计时。未获权对照仍被拒绝且原有问数可用 |
| 血缘与时效 | derived_from 为 p012 和 demo-postgres.dataforai.superstore_orders。直接读源，没有可用的同步水位，freshness_state=unknown，data_as_of=null。未拿运行时间替代数据时间 |
| 刷新与恢复 | 同一生效版本再运行成功，通知去重，仍为一批，四组结果一致。关闭加工模块并重建 Lucy 服务后加工工具不可用，成品仍可查。重新开启后预览、血缘及 published 恢复。停止 Moz SPI 后状态和预览报告服务不可用。三种情形下四组对账都通过，未授权查询仍被拒 |
| 测试 | Lucy 11 个文件 232 项通过，类型检查与设计系统检查通过。Moz 518 项通过，2 项 Excel DAG 容器场景按环境跳过，Ruff、SQLFluff、dw standards 和文档检查通过。已关闭两个 Compose 项目并保留命名卷 |

## 失败记录与修复

1. 原权限测试把所有目标限定在个人开发 schema，切换到 dws、ads 后运行失败。改用本次 ref 解析的视图对象检查 schema、视图类型和所有权，保留源列授权、超时和结果校验。补上订单数 bigint 类型，避免导出成字符串而丢失指标。
2. 诊断批次 `stg_20261228_51ee3cd5` 返回批准成功，但缺少新视图的物理清单，目标角色出现 role_resolution_failed。Lucy 对原生 PostgreSQL 版本按连接精确读取视图列，核对名称和类型，不以草稿推断物理结构。
3. 第二批 `stg_20261228_f9371729` 恢复既有查询，但运行目录未同步，且 KTX 拒绝列覆盖中的 type。批准时仅同步本批文件，类型留在物理清单，运行层校验通过后才写授权。补测缺列、多列、类型漂移和执行层拒绝回滚。第三批 `stg_20261228_62b3b2dd` 首次自动完成对账。
4. 运行器的私有回执不可由只读 SPI 工作区直接读取。Lucy MCP 参照发布工作台按产品与交接单核对本地入驻状态，显式批次或版本不匹配时不用该回执。Moz 工作区仍报告 in_review / not_pushed，Lucy 加工阶段保留 in_review。published 仅表示 Lucy 本地已批准，不能证明生产调度已执行。

## 尚未完成的验收

原受管环境需核对原始任务、重做检查、提审及独立审批，再按真实授权核对激活和消费。产品卡 schedule 为空，本次重复运行不计作次日调度。尚缺真实水位推进、超 SLA 及独立复核证据。未验证前台浏览器与整套发版门禁，也未执行跨库抽取。阶段维持 S3。
