# 三线优化：客户当前只读素材

2026-12-12，按委托人补充要求，使用现有 Doris、Lucy 管理端与 MCP 访问渠道补充一手材料。仅取必要来源的配置／语义／物理结构，不修改客户数据、配置或发布状态，不将客户实例结果当成本地 0.42 新候选验收。

## 新取得的事实

| 事实 | 当前观察 | 对优化的用途 |
|---|---|---|
| 管理端版本 | `0.41.0`，Git `7ac49f8afc90381a61e4646ebb56d41ec56d22d1`，dirty=false，KTX 0.16.0 | 与本地受测 0.42 镜像分列；不能把现场旧构建当作修复候选 |
| 发布权威 | 认证只读接口返回 unavailable／release_missing | 后续升级／复验必须核对发布证明和实际执行代，不能只切镜像；本轮没有重索引客户现场 |
| 连接配置 | 13 连接；hive-1 是 mysql engine、默认 hive.dw；doris-main 是显式 doris engine、默认 chatbi | 新路由必须兼容旧 mysql＋catalog.database，同时避免把普通单段库 MySQL 误当 Doris |
| 目录与执行 | 配置13连接，目录仍含3个历史别名；执行activation=current，status=unknown，部分连接缺实际执行证明 | 逐来源canary和当代摘要必须分列，reload成功不代表所有来源已验证 |
| MCP 语义读取 | 17目标effective投影均可读 | 校准逐表最小差异；投影不等于完整管理员导出，metadata可读不等于发布／查询成功 |
| Doris访问 | MySQL协议9030首次受控尝试超时；HTTP8030可用，限定13个Doris/Hive目标取得DDL | 复用HTTP只读结构材料补本地物理契约；不把9030失败写成数据库整体不可达 |
| 数据库版本字段 | SELECT VERSION()回传5.7.99 | 这是兼容协议值，不据此声明Doris真实引擎版本 |
| 四个 MySQL 来源的 scan 元数据 | 使用文档允许的表显示字符串后，entity_details 均返回 scan_missing；未触发 ingest／scan | MCP 最新扫描快照不能补齐这四项当前精确类型；三个未知目标继续 unknown，tblu 仍只用历史 DDL 依据 |

Lucy公共及受保护只读元数据见[public metadata](evidence/2026-12-12-three-track-live-source/lucy-public-metadata.json)与[authenticated metadata](evidence/2026-12-12-three-track-live-source/lucy-authenticated-metadata.json)。初次在MCP域名读取管理API得到404也保留，随后使用已有独立管理域名；匿名401和认证后200分列，不是产品故障。

四来源扫描回执见[MySQL scan metadata](evidence/2026-12-12-three-track-live-source/mysql-scan-metadata.json)。首次 canonical object ref 请求在现场代理返回 `explicit_table_required:<empty>`，改为同一工具文档允许的表显示字符串后得到明确 `scan_missing`；前者不能推断为这四张表的实际权限不足。没有反复重试，也没有按工具提示启动扫描或改现场状态。

## 使用边界

- 只存去密后的来源／结构摘要、计数与哈希；不存凭据、会话或客户业务行。完整私有语义投影仍在本机inbox，不进入Git。
- 发布权威缺失与三线要修复的明细路由是不同条件，不能将现场所有失败都归到后者。现场当前只用于优化素材；下一阶段在受测候选上重建同类状态并验证正式恢复路径。
- 全列grain是需要业务审阅的现象，不单凭它判配置非法；业务grain、物理键与取全游标资格分别确认。
- 不同来源／不同时间的结构、语义和数据材料不拼成共同快照。每项保留时间、来源和证据级别，不能从历史候选After推断客户已改配。
- 本轮只读取材不替代统一候选Day-0、原47＋20、代表性DQC与真实Skill消费验收。

对应实施入口：[三线总Plan](../plans/lucy-20261212-partition-detail-three-track-remediation-plan.md)。各Agent补充的结构／语义摘要由统筹在工程交接时统一索引；尚未验证的类型、业务事实或资格保留unknown。
