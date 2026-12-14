# 后续 Spec／补验分解依据

本页来自本轮实际证据，主结论见[报告](report.md)。`HH42-Gxx` 是本次差距索引，不是新需求 ID 或开发授权；后续先与[需求池](../../../../../../backlog/README.md)已有合同对齐，再决定补原 Spec 还是新开。当前无例外审批。

| 差距 | 用户影响／类型 | 题号与证据 | 后续验收建议 |
|---|---|---|---|
| HH42-G01 原始明细回退为分组 | 已证实产品问题；重复次数丢失，Q08 2/3 行、Q13 1/2 行 | Q08、Q13、FE-09 actual、doris-main sentinel；[分组证据](evidence/site-diagnostics/q08-q13-grouped-observations.json) | 跨 schema 外部 Catalog 与原生 Doris 均保留原始行多重集、NULL 和列序；与既有 REQ-0124／0244／0246 合同核对。接管条件是源码解释，尚非唯一因果证明 |
| HH42-G02 保留字列查询失败 | 已证实产品问题；35 列明细无法编译 | API-15 两身份；[原矩阵](evidence/site-canonical-binding-67.json) | 对 `duplicate` 等标识符引用全链路验收，含外部表与 native 路由、非空重复／NULL 样本；不能只在控制 orc-fixed 路径通过 |
| HH42-G03 原来源取全不具支持配置 | 配置／资产交付差距；预览可用但取全 12 臂 unsupported | API-04/05/07/13/19/20；[取全回执](evidence/site-fetch-12.json) | 对齐 REQ-0237／0244 与 FDE 资产责任；原连接、原来源同快照固定视图、逐分区累计与多重集、双身份 complete；不能用 MAX 或控制夹具代替 |
| HH42-G04 导出凭据与消费路径不兼容 | 已观察到本地导出整合问题；首轮 raw detail 不可用 | [诊断](evidence/site-diagnostics/README.md)、[配对认证](evidence/site-diagnostics/credential-byte-probe-canonical-names.json) | 先区分维护工具和产品责任，核对 REQ-0217／0236／0235；规范生成文件与消费引用、尾换行处理、首次失败的可恢复提示及合法查询。测试副本手工适配不作为产品自动修复 |
| HH42-G05 限定字段格式差异 | 现合同拒绝可解释，原用户目标未通过 | FE-07 original FAIL；[短名伴随成功](evidence/site-supplemental.json) | 对齐 REQ-0239：选择扩展支持或明确保留边界并由委托人对该项审批；保留原拒绝和替代路径，不改原题期望 |
| HH42-G06 数据／物理结构代表性 | 验证资产差距；大量空集不能覆盖真实重复和扫描成本 | RG42-02/09/19/20；[独立真值索引](evidence/site-oracles/_index.json) | 补目标表类型／列序／分区／重复／NULL 差异和最低充分非空数据；marketingapi 需精确类型证据，不能认定客户原 `date='1'` 错误 |
| HH42-G07 DQC 稳定性证据不足 | 尚未验证；四组各三次小数据成功不能证明旧 Timeout 修复 | RG42-05–09；[12 次同形回执](evidence/site-supplemental.json) | 明确原日期缺失处置，恢复有代表性的扫描／并发／负载，对新会话首笔和两次独立重发逐值及计时对账；不回填历史精确重放 |
| HH42-G08 权限、故障与体验剩余矩阵 | 尚未验证；列限制、额外类型、发布／文件变化、权限收窄、响应丢失和原 site Agent 旅程缺证据 | RG42-10/13/15/16；[负控](evidence/boundary-negatives/assessment.json)、[重启](evidence/boundary-restart-resume.json) | 对既有合同补验；负控与合法用户完成主路径同时覆盖；同候选保留 Parquet 对照、重放、终态和计时 |

建议先处置 G01／G02 的已证实功能失败，再补 G03／G04 的原来源可运行资产；G06／G07 决定性能结论是否有代表性。G05 是需明确产品支持范围的差异，G08 是补验范围。不要为每个重复题另建一个 Spec，也不要将全部配置和夹具问题归为产品缺陷。

排除的误判：Q13 的 DATE 归一后同日，不登记时区偏移；原 schema grain 未阻止正式 reindex，不登记已证实 grain 迁移缺陷；API-16 内存首阻塞重试已通过；原来源 unsupported 不是已证实的令牌漏发；metadata 非空不等于完整字段合同通过。
