# 0.42 分区明细：续轮优化结果与统一复验交接

日期：2026-12-12。承接[三线总 Plan](../plans/lucy-20261212-partition-detail-three-track-remediation-plan.md)和委托人“授权你开始优化，可以让 Claude Code 协助你完成一部分工作”。本页是续轮现值；[首轮交接](2026-12-12-three-track-remediation-handoff.md)及所有旧回执保留为历史。

**产品修复、独立 Docker 数据资格和语义取材已推进；尚未构建或升级统一 Lucy 镜像，未重跑原 47＋20，也未执行新套件运行 UAT。REQ-0255／0256 均保持 S4.1；[0.42 发布 checklist](../releases/v0.42.0-hezhou-regression-checklist.md)仍 FAIL，无逐项例外审批。** 工程检查、数据库多重集一致与固定视图物理资格是后续复验输入，不代填产品运行结果。

## 三层结果与剩余差距

| 层 | 本轮已完成 | 仍需行动／可核对出口 |
|---|---|---|
| 产品能力 | 首轮普通明细跨 schema／显式 native Doris 修复保留；本轮补固定取全的同 Catalog 跨默认 schema 路由 SC-07，覆盖原 hive.dw→rpt 的 API-20 条件；保留旧同默认 schema 的完整两／三段身份、Unicode／引号合法来源。当前续轮定向测试 90/90，完整 TypeScript 检查通过 | 冻结统一镜像后，实际 MCP 先验 Q08／Q13／FE09 actual／API15，再验 API20 和四来源六取全任务；逐项对完整多重集。未扩 native 取全或三段字段合同；FE07 仍待范围决定或委托人逐项例外 |
| UAT 环境 | 15/17 精确目标已在独立 owned Compose 中物化并读回，35,892 行纯合成数据；最终独立只读结构对账 15 项通过。四来源、八分区固定只读导出及真实产品 helper 对 HDFS 校验通过 | finance／marketingapi 仍缺精确 DDL，不能以推断类型造通过。四视图配置尚未正式发布，原问数身份未消费；另需发布／执行代、故障／权限／类型及代表性 DQC。不能称整个 17 来源环境已就绪 |
| 语义与 Skill | 四作者维护至 `authoring_revision=20261212.2`，明确 grain／物理键／游标不同，默认库与来源 schema 分列；七源管理 GET 7/7 成功、110 列，核已公布管理构建的字段合成逻辑；形成七份私有最小待审计划 | 完整管理原文件导出仍为 0；业务 Owner、原文件 hash、正式发布读回和原身份消费未闭环。六份 grain 提案没有直接覆盖依据；TBL031 两处描述叶子也待确认。候选应用数 0 |

产品没有删除来源启用、ACL、行策略、发布代、租约、HS2、reader、文件和会话检查；未修改 KTX 源码。90 项续轮测试与首轮 134 项有交叉，不能相加为 224 个独立验收。代码与测试绑定见[SC-07 最终工程回执](evidence/2026-12-12-three-track-remediation/product-sc07-canonical-validation.json)。

## 环境事实与可复现边界

[环境总回执](evidence/2026-12-12-h42-optimization-round2/environment-summary.json)及[逐源实际结构证据](evidence/2026-12-12-h42-optimization-round2/local-structures-v6-all.json)绑定真实 Compose 标签、容器 ID／镜像／启动时刻／挂载和数字回环端口，没有读取客户业务行。

| 子集 | 目标数 | 本地合成行 | 实际证明 |
|---|---:|---:|---|
| Hive ORC | 11 | 35,850 | 原身份、默认库、原请求日期、HMS 分区／HDFS 文件 hash 与完整 typed multiset 一致 |
| 原生 MySQL／Doris | 3 | 36 | 每源 12 行；完整多重集一致；已完成来源再执行进入只读分支，没有重插入。Doris 保留 DUPLICATE(dt,uid)、HASH(uid) BUCKETS 2，411 个 RANGE 分区定义读回一致 |
| Hive text | 1 | 6 | 原 35 列、LazySimple Serde、U+0001／LF；相同文件的 STRING-id 诊断表也读回一个 NULL，排除“BIGINT 转换失败才为 NULL”的歧义；保留重复一次 |
| 仍缺精确结构 | 2 | 0 | finance/ods_hsap_cust_rec_headers、marketingapi/ad_report：明确 BLOCKED，没有借用其他表类型 |

15 个物理合同中，13 个来自当前客户 Doris／Hive 只读结构，admin_vip／tblu 两个为历史客户提供 DDL，不能写成 15 个当前现场合同。最终本地结构中 13 个原始类型精确匹配，两个 MySQL 来源仅整数显示宽度在实际绑定 MySQL 8.4.13 下作 canonical 等价；原 expected／observed 类型均保留，DECIMAL 精度、VARCHAR 长度、unsigned、zerofill 和 tinyint(1) 不借此放宽。整数显示宽度与数值存储范围不同，依据 [MySQL 8.4 类型属性](https://dev.mysql.com/doc/refman/8.4/en/numeric-type-attributes.html)及[官方移除显示宽度工作项](https://dev.mysql.com/worklog/task/?id=13528)。

Native RANGE(dt) 曾被仅识别 Hive PARTITIONED BY 的准备解析遗漏，v3 物理 manifest 已纠正。通用采集器只证明分区键，不证明全部分区定义／唯一约束／数据快照；411 定义来自独立 native 实际核验。准备 v2 文件与资产没有被偷偷重写，元数据修正单独留痕。MySQL 主键表没有强造完全重复，合成主键保持唯一。

四固定视图覆盖 DAU 12,004、词云 14、内页库存 8,458、视频库存 15,254 行，共 35,730 行，**包含在 35,892 总数内**。实际命名快照／导出、文件 SHA、八个 HMS LOCATION、reader 对文件及全部父目录无写权限均已验证；真实 `readFrozenDetailSources`、`verifyFrozenPartitionView`、`createFrozenWebHdfs` 对 owned HDFS 的探针通过。见[固定视图回执](evidence/2026-12-12-h42-optimization-round2/fixed-views-summary.json)。配置仅为候选，没有发布；没有运行六任务完整 MCP 取全。STRING-id 和整数显示宽度诊断表均不计入 17 个目标，不加入启用来源。

text 仅证明这一份已绑定六行合成文件的本地读取资格；客户真实文件同构、客户 NULL 默认及空串／字面 NULL 的运行覆盖仍未证明。35,892 行 lean 夹具也不证明历史 DQC Timeout 修复，仍缺分区／文件数、扫描字节、缓存、HMS 延迟和并发负载代表性。

## 语义归因的证据修正

七源本轮 API 证据和解释见[语义回执](evidence/2026-12-12-h42-round2-semantic/README.md)。已核对管理端此前公布的构建 `7ac49f8afc90381a61e4646ebb56d41ec56d22d1` 的本地 Git object：`rawYaml` 来自 manifest 与部分 overlay 合成，会剥离列级 pk／nullable，并非原文件完整导出。尚未证明此前 MCP 与管理端是同一运行制品。

六个来源在 API 合成面未见显式 grain，而此前 MCP effective 投影含全列 grain。**因此撤销把这些投影直接归因为“用户手工配置了全列 grain”的判断；也不能反向认定磁盘没有 grain。** 必须分别记录 API 观察、effective 输出与原文件／推导机制未知。产品仍应正确完成合法原始明细，不能要求用户拼造主键、删 NULL／重复或加 row_count 来消除产品少行。

七源静态 project 检查为 0 error／6 个 grain 未提供 WARN；列名和列序与本轮材料一致。六份 grain 计划仅为 Owner 提案，原字段替换依据不足；TBL031 只保留 status 描述两个叶子差异。七份计划均不可直接应用，私有原响应及计划目录 0700／文件 0600，正式仓库仅元数据／hash。没有客户写入、scan、reindex 或业务行查询。作者静态通过、未知 grain 的 WARN 和业务确认是不同判定。

## 过程中发现并修正的工具问题

| 首败／误判 | 已核实原因与处理 | 保留的限制 |
|---|---|---|
| Doris 返回 Unknown database | HMS 实际报 Java URI hostname 错误，Compose 网络名中的下划线进入主机名；改为显式连字符网络，逐源重新核验 | 未通过 SWITCH 或改原默认库规避，原失败账保留 |
| HDFS 一次启动退出 255 | 初始自动 down 导致该次退出容器日志未保留；随后独立启动读回既有 VERSION／17 blocks，safe mode 退出后继续 | **255 根因未知**，不能写成已证实 OOM 或 readiness 问题；没有 format／重灌 |
| text 末端运行身份不一致 | Docker Mounts 枚举顺序变化；对完整挂载字段作稳定排序，正控重排等价、实际挂载变化仍拒绝；重新绑定并重验所有证据 | 原失败与旧 review 字节保留，没有继承旧 PASS 或重灌 |
| 清理命令退出 0 仍残留 MySQL | 服务属于 native-mysql profile；补 `--profile '*' down --remove-orphans` 并按项目标签独立确认 | 生命周期必须覆盖所有已启 profile，不能只认退出码 |

历史 native／text 回执记录了当时的 collector SHA，但其完整旧源码字节未归档，存在历史重放限制；不得用旧 review 对新源码直接 apply。最终 15 来源结构取证使用已冻结的新 collector，后续修改代码／Compose／输入须重新生成 review、核指纹并重读，不复用旧 PASS。现场、旧候选、宿主当前代码的证据范围分列。

## 统一镜像升级前后的 Action

| 优先级／责任 | 下一步 | 完成证据 |
|---|---|---|
| P0／产品与版本负责人 | 合流当前授权修复，冻结 Git revision、Skill 摘要和镜像实际 ID；生成与最终代码一致的新环境 review，保卷启动 | 候选身份、端口、挂载、17 来源覆盖及 publication／execution 摘要同时绑定；当前数据已停栈，旧 receipt 不是实时 ready 证明 |
| P0／环境与数据 Owner | 补 finance／marketingapi 精确列序／类型／NULL／DDL；分别确认 admin_vip／tblu 历史结构是否仍代表目标；完成凭据与正式四视图发布绑定 | 未知两源完成实际结构和数据核验；四视图发布读回及原身份 canary。不能用别名、改默认库或控制 ORC 代替原来源 |
| P0／语义 Owner＋治理方 | 只取得拟改原文件及 hash，确认六源业务 grain 与 TBL031 描述；保留可合法省略 grain 的路径 | 经确认的最小差异、发布读回、执行代一致；原身份消费，C1 只变语义、C2 只变 Skill |
| P0／测试负责人 | 新数据先用原候选／原语义建立 C0；代码对照只换镜像。统一候选先 Day-0 四失败族，再原 47＋20、SC-01–07 和真实 Skill 消费 | 原参数、身份、preview／full、query／explain、首次／恢复分别留证；完整多重集和明确 complete 终态，无失败覆盖 |
| P0／委托人与产品负责人 | 决定 FE07 三段字段范围；若保留现合同差异，需明确逐项例外 | 原技术 FAIL 保留；没有审批则不放行 |
| P1／测试与环境负责人 | 按最低充分档补 DQC、列 ACL／额外类型、响应丢失、文件／发布变化、权限收窄、S1／S3 旅程 | 新候选下代表性运行结果；不可用小数据成功推断超时已修复 |

当前适用检查：环境工具 101/101 PASS（工程 22＋结构 25＋ORC 11＋固定视图 16＋native 17＋text 10）；产品续轮 90/90 和全量 TypeScript PASS；四作者最新维护保留 Python 15／Node 2／Skill 4 检查，完整校验入口与字节见本轮[证据索引](evidence/2026-12-12-h42-optimization-round2/README.md)。这些数量不与旧 UAT 分母混算。

本轮 owned 项目 `lucy-h42-site-v2` 和探针项目均零残留容器，5 个 named volume 保留，`vm.max_map_count` 恢复 262144；用户原 demo 两容器仍运行且 health API 200。见[清理回执](evidence/2026-12-12-h42-optimization-round2/cleanup-verification.json)。没有页面或浏览器验收主张。

Claude Code CLI 仅对完全合成 `demo.events` SQL 提供测试设计，实际配置后端为 MiniMax-M3.1-Flash，关闭工具／MCP，建议由本地 Agent 复核后取用。自动审批拒绝向该外部目的地发送私有源码，原因是缺少目的地披露授权；改用合成材料完成协助，没有成功发送私有源码或客户资料。详见[协助回执](evidence/2026-12-12-h42-optimization-round2/claude-assistance-receipt.json)。
