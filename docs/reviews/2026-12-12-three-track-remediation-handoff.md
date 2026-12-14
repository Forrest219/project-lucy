# 分区明细三线优化：首轮工程交接（历史快照）

本页冻结首轮离线准备时的事实，未随续轮改写回执；**当前结果以[续轮优化交接](2026-12-12-h42-optimization-round2.md)为准**。续轮已完成15来源物化、实际结构对账及四视图物理资格，统一镜像UAT仍未跑。下文“未物化／collector未实现／三个unknown”等均为首轮历史。

| 字段 | 内容 |
|---|---|
| 日期／批次 | 2026-12-12；承接已提交验证基线 `5b6d0237` |
| 编排 | [三线总 Plan](../plans/lucy-20261212-partition-detail-three-track-remediation-plan.md) |
| 工程阶段 | REQ-0255／0256 均为 S4.1；环境工具及离线资产已准备，实际物化和统一候选运行验收待执行 |
| 运行结论 | 新镜像构建／升级、原 47＋20、新套件及真实作者消费均 NOT RUN；没有发布例外审批 |
| 发布结论 | [0.42 checklist](../releases/v0.42.0-hezhou-regression-checklist.md)继续 FAIL；本页不改变旧跑次和必做分母 |

## 三线实际交付

| 工作线 | 已实施的变化与意义 | 工程证据 | 尚未证明 |
|---|---|---|---|
| 产品 | 普通原始明细支持旧 mysql＋catalog.database 的同 Catalog 跨 schema，以及显式 native Doris；保留精确启用来源、发布代、租约、行策略、AST 与标识符引用。接管失败不退回分组“成功” | [REQ-0255](../specs/lucy-20261212-plain-detail-source-routing-spec.md)；[134 项定向回归](evidence/2026-12-12-three-track-remediation/product-validation.json) | Q08／Q13／FE09 actual 的重复保真及 API15 引用问题须在新候选真实 MCP 复验；工程测试不能把这四题原 FAIL 改 PASS |
| UAT 环境 | 17 来源结构／原日期／原默认库计划，纯合成文件生成、受控物化 dry-run、候选只读前检、完整多重集和取全终态判定；最终 20 项工程回归通过 | [环境说明](../qa/uat/suites/hive-partition-upgrade/three-track-environment.md)；[工具入口](../../scripts/uat/hezhou-042/README.md)；[工程回执](evidence/2026-12-12-three-track-environment/engineering-receipt.json) | 14 来源 35,880 行是离线文件，未灌入数据库；三个精确结构 unknown，text 序列化及两个 native DDL／键待审；四个固定读视图均 NOT_VERIFIED；本地逐源结构采集尚未实现，前检该项恒 BLOCKED |
| 语义／Skill | 四作者及模板、物理契约静态校验和 canonical Eval 兼容；业务 grain、物理键、分页游标与快照资格分列。未知事实告警，不能靠编造键或强制度量消除 | [REQ-0256](../specs/lucy-20261212-partition-detail-authoring-compatibility-spec.md)；[17 来源清单](../qa/uat/suites/partition-detail-three-track/semantic-preparation/README.md)；[15 Python／2 Node／4 Skill 检查](../qa/uat/suites/partition-detail-three-track/semantic-preparation/implementation-receipt.json) | 七份私有最小候选未应用；尚无 Owner 业务确认、正式发布读回和目标身份真实消费证明 |

产品代码复用 Lucy 现有读取器，没有修改 KTX 源码。未改导航或 WebUI 页面，因此本轮没有页面通过主张。后续若实际验上传页面，仍须真实前台浏览器与页面／API 分列计时。

## 一手现场材料如何影响实现

[客户当前只读素材](2026-12-12-three-track-live-source-readonly.md)绑定了管理版本、发布／执行状态、连接和来源身份。管理端当前显示 **0.41.0**，与受测 0.42 镜像分列；`hive-1=mysql/hive.dw`、`doris-main=doris/chatbi` 为路由二分提供直接依据，不能通过改默认库规避跨 schema。

本轮取得 13 个当前 Doris／Hive 结构摘要、17 个 MCP effective 语义投影。tblu 只保留历史 DDL，另三个 MySQL 来源无精确结构；四个 MySQL 来源最新 scan 均缺失。本轮没有触发 ingest／scan，也没有重索引或修改客户配置。管理接口 `release_missing` 与执行证明不足是独立运维条件，不能全部归因于原始明细路由。

完整客户语义和候选仅在私有 inbox；Git 中只有必要结构／计数／哈希，没有凭据或业务行。纯合成作者前向证据已[独立归档](evidence/2026-12-12-three-track-remediation/authoring-forward-review/README.md)：初始六题 noop 全部 SKIPPED、业务 PASS 为零；最终文字独立复核没有阻塞，不升级为运行 PASS。

## 交叉审阅与检查的适用范围

产品线独立审阅环境工具发现七项问题，见[初审记录](evidence/2026-12-12-three-track-remediation/uat-cross-review.md)。修正及负例已经逐项独立核对，[终稿复核](evidence/2026-12-12-three-track-remediation/uat-cross-review-followup.md)确认七项代码问题关闭；最终为 20 项工程回归，不以中间 13／19 项代替。本地结构采集能力仍未实现，其假证明出口通过诚实 BLOCKED 关闭，不能解释成整个环境已就绪。合流检查及摘要登记在[集成回执](evidence/2026-12-12-three-track-remediation/integration-validation.json)。

产品 134 项定向回归已通过。产品线初次全工作树 TypeScript 检查有四项指标模块诊断，原失败保留在其回执；其他工作线更新后，根于合流阶段重新执行 `tsc --noEmit --incremental false -p tsconfig.json`，已通过，没有替其他会话修改指标代码。根测试注册采用独立临时 Git index 验证，不改共享真实暂存区；作者测试依赖 Python／PyYAML，当前 CI 未安装该依赖，不虚报已由 CI 覆盖。

## 下一阶段 Action 与责任

| 顺序／责任 | 必须采取的动作 | 满足后的可验证出口 |
|---|---|---|
| 1／环境负责人 | 补 `admin_vip-1/tj_app_vip_ac`、`finance/ods_hsap_cust_rec_headers`、`marketingapi/ad_report` 精确列类型／序／NULL／约束；核 text Serde／字段与行分隔／NULL 编码，审 native CREATE／键属性 | 17 目标的输入物理合同完整；历史与当前证据不混写，未知不能靠推断通过 |
| 2／环境负责人 | 补实现并验证本地逐源 DDL／类型／列序／分区采集对账；选择仓库内已审阅 Compose，创建独立 owned 数据副本；保留原连接 ID、driver／engine、默认库和 schema 路由；加载新合成文件／行并独立读回真值 | 真实本地结构证明可消费后才让 exact-target-structures 通过；当前 collector 恒 false，不能用手填 observations 或上游 verified 代替。另核分区、行数、NULL、重复、多重集和资源 |
| 3／环境负责人＋治理方 | 为主 DAU、词云、内页库存、视频库存创建固定只读来源；核 SHA、HMS LOCATION、reader 与全部父目录权限、来源及发布绑定 | 四来源的六个取全任务具备真实资格，随后验证 complete、累计、全局限额和重放；六个旧任务仍 FAIL，不能以 ORC 控制代替 |
| 4／语义 Owner＋治理方 | 当前完整管理导出与 effective 投影对账，仅确认必要差异；明确业务 grain／NULL／可加性／权限，审七份候选 | C1 可审阅且正式发布读回；四作者修订可绑定为 C2，工具及权限名来自实际实例 |
| 5／产品与版本负责人 | 合流独立工作线，按最终冻结 revision 重查适用门禁，锁定 Git 干净状态、镜像摘要和 Skill 摘要，保卷升级 | 候选身份、访问端口、发布权威、执行代和逐来源 canary 同时绑定，不能只认 health 200 |
| 6／测试负责人 | 先 5–10 分钟 Day-0 四失败族；通过后原 47＋20及[三线 SC](../qa/uat/suites/partition-detail-three-track/cases.md)，另补 DQC／故障／权限／类型和真实 Skill 消费 | 原题参数不变，新数据先建立 C0 真值；每个必做项都有实际结果或委托人逐项例外，才可提出 0.42 放行 |

C0 使用原受测 0.42 pre-release（image ID `sha256:6e33382768b8a0cbe10668b1838e95e01ed2695ce881106de2f2b8c610078b87`，runtime Git `6bd7d09e505c31261386d3fa42e22458cabb9227`），固定准备后的数据与原语义；客户现场 0.41.0 仅取材，不参与 C0 运行对照。C1 只换确认后的语义；C2 只换作者／Skill；产品对照只换镜像，最终组合另跑。新数据的真值只属于其数据指纹，不覆盖旧 1706／3411 等控制结果，也不能把数据／凭据／快照改善算成 Skill 成果。

FE-07 原三段字段合同边界仍保留技术 FAIL，需后续明确产品范围或委托人逐项例外。本批没有擅自批准。DQC 历史 Timeout 仍需代表性分区／文件数、扫描字节、缓存及并发证明，35,880 行 lean 夹具不证明其已修复。

## 恢复与复现

离线入口和参数见工具 README；输出使用不存在的新目录，失败回执和历史资产不覆盖。正式物化入口目前只有 DRY_RUN_ONLY，不能直接执行 INSERT 到旧基线。Docker 只用显式 Compose 项目、一次性 run --rm，结束 down 保留 named volume；资源水位不足不重灌。原测试项目已停、原卷保留，本阶段未新启容器。

如产品回归，撤回本次 Lucy 路由模块与调用改动，保留原配置／卷；如语义候选不获确认，继续使用原配置并保留待审差异。不得通过减少题目、改变默认库、伪造唯一键或把工程检查记成 UAT 来消除失败。
