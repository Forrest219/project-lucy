# Trace 0.43 开发交接与验收执行计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 批次实施 Plan / v1.2.1 |
| 日期 | 2026-12-12 |
| 状态 | 原五条合同v1.0开发交接已通过独立终审；v1.2将REQ-0257补为企业Agent数据消费报告所需的采集/埋点/轻加工底座，保持S1待CLI终稿评审授权（自动审批拦截，见本轮复核）。本批实现与测试基建部分已按 Q3–Q6 推进，IQC-v043／ATU-v043 2026-12-18 多轮隔离栈执行均为 BLOCKED（IQC 第二轮：IQC-R0／IQC-03 live PASS、其余 11 项 BLOCKED；ATU 第三轮：expected／resolved 已补齐并 46/46 独立审计 AUDIT_PASS≠UAT PASS，但 0.43 必做 15 项 runner exit 2 全 BLOCKED、E1–E20 全 BLOCKED，G1–G11 夹具缺口披露），各需求现行阶段以其Spec头部为准 |
| 授权边界 | 委托人已授权补齐Spec套件，并明确本期只做数据采集、埋点与轻加工底层支持，不做看板。本轮落实设计合同、登记与复核；原运行授权不变，新增REQ-0257不推定已获运行开发授权。不新增UI/导航、费用换算、镜像构建或UAT执行 |
| 需求归属 | 原REQ-0218、REQ-0219、REQ-0220、配套REQ-0133/REQ-030-057（P1-36）；新增独立REQ-0257，六条Spec，容量6/5按治理仅软提醒 |
| 合同入口 | [0.43 范围单](../releases/v0.43.0-scope.md)；[采集](../specs/lucy-20261209-inquiry-question-capture-spec.md)、[留痕](../specs/lucy-20261209-lucy-io-full-record-spec.md)、[呈现](../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) |
| 验收 | 文档出口＝本 Plan、各 Spec/Plan/suite/fixtures/cases互相可追、独立复核与文档门禁通过；开发出口＝各主合同本版必做集合与下表依赖门同候选通过，本文不代写 UAT 判定 |
| 最低充分档 | IQC/IOR语义与故障局部默认lean；ATU、清理和各性能用例沿原套件最低充分档。复用现有named volume的独立克隆，先check；资源不达只改限额，不重灌。SOT：[scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) |

## 目标

把三条既有合同交给两个开发工作树后，字段、快照、生命周期、保留和失败语义保持一致，并能从一个冻结候选得到明确的0.43结论。原五条保留原SC；新增[REQ-0257采集底座](../specs/lucy-20261212-question-cost-capture-foundation-spec.md)独立SC，不借原编号/历史通过覆盖新出口。所有拟交付文件在实现前均不算已有工具或运行证据。

本 Plan 是批次施工编排，不新增产品行为事实源。字段/DTO归对应Spec；本版用例清单和结果以各suite及测试台INDEX为准；本版依赖门是执行标签，不是新产品SC。

## 版本与合同冻结

| 需求 | 0.43 必做集合 | 历史/后继边界 | 本版结果槽 |
|---|---|---|---|
| REQ-0218 | IQC-R0、IQC-01–12，含旧SC-10的base类别/并发水位子断言 | 保留已继承实现和S4；0.45 P1-B SC-13–15排除 | IQC-v043：BLOCKED（2026-12-18 第二轮 IQC-R0／IQC-03 live PASS、其余 11 项 BLOCKED；首轮全 13 项 BLOCKED） |
| REQ-0219 | IOR-R0、IOR-01–22；旧0.41子集作同候选回归；SC-10峰值、SC-11 Base文件体哈希、SC-12/18性能均按原门槛 | 0.41窄范围S5及原跑次保留；0.45 SC-23–26排除 | IOR-v043：NOT RUN |
| REQ-0220 | ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E（E1–E20汇总）共15项（2026-12-18 Q1：ATU-10 移出本版延至 v0.44／独立任务）；夹具 scale 档不抬 target-10k；浏览器/API分列计时和并行合法MCP | 阶段 S4.1；0.45 SC-14–17与导航提案排除 | ATU-v043：BLOCKED（2026-12-18 第三轮 expected／resolved 已补齐并 46/46 独立审计 AUDIT_PASS≠UAT PASS；官方 seed 实写 185 行；15 项必做 runner exit 2 全 BLOCKED、E1–E20 全 BLOCKED（G1–G11 夹具缺口，缺 case-level 驱动证据）；第二轮与首轮同样全 BLOCKED；[第三轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-third-round/report.md)） |
| REQ-0133 | G-043-CSCP-C；Phase A原合同证据差集独立归档 | 不重开全部A/B；Phase A本版只复核，不因本批补证伪造原S5全合同证据 | CSCP-v043：NOT RUN |
| P1-36 | G-043-TRC-REG（变更触发）、PRIVACY、PERF、COMPLETE；原未触及的已验子集仍按套件记录 | 原scoped S5不扩大；本版局部门与整套TRACE-LEDGER结论分开 | TRC-v043：NOT RUN |
| REQ-0257 | QCF-R0、QCF-01–13；原精确计量/模型port/轻加工/迁移与新增消费者、typed资产、动作、版本和覆盖元数据 | 未来企业数据消费报告基础；不做看板/报告渲染、费用换算、模型路由、外部适配器或完整问答结束采集 | QCF-v043：NOT RUN |

同一Suite ID保留历史结果，在INDEX对应行单列本版结果槽；不得新增一个重复权威Suite或把旧narrow/PASS借给新槽。单个需求保留原阶段不是本版已经完成；任一必做缺失、FAIL/BLOCKED/SKIPPED/NOT RUN均不能给本版通过。更新本版槽时必须挂本版runs与候选身份。

## 开工前置

1. 本次交接的已提交基线为 `6318230a2123b7980befc323a9c529e3b21676bb`（其相对`5b6d0237`仅新增已提交的0.45文档；运行代码仍继承`3cf3d0ea`，`5b6d0237`为0.42既有测试证据）。现有0.45草案不进入本版SC白名单，也不取得实施授权。执行时记录实际HEAD差异；0.42未定稿不是本批准备工作的等待条件。
2. 文档快照按本文「交接快照」验证并受控应用到新worktree；主工作区其他未提交工作不得整包带入。0.43当前未创建分支；本轮只提供施工合同。
3. 各owner确认原Spec授权范围；后继P1-B/P1-C和REQ-0128/0136不进入本版施工。各Plan「测试基建授权」逐项标已具备/待补/证据，不能用缺新增故障点授权阻断不依赖它的原功能开发。
4. 共享DTO以REQ-0220「0.43共享读模型」附录为准；补证任务状态以REQ-0219为准；`inquiry_base_access_class`由0218定义、0219 schema owner合入、0220只读消费。字段和错误码不得各自复制成第二套语义。
5. 所有拟交付命令先实现离线manifest/用例集合校验和失败退出，注册必要工具回归到`root-test-registry.json`，再进入隔离运行；工具不存在、参数不支持、缺必做case均退出2，不能以旧命令空跑代替。
6. REQ-0257以独立Spec为新增事实源。`cost_capture_json`与内部usage表由同一后端schema owner串行合入；真实工具/协议/probe分类复用原分类，禁止用新埋点另建名单或将历史占位零值当真实消耗。其纯后端采集不依赖UI工作树。

## 分工、worktree与合流

本次交接责任绑定到本会话真实任务名；这是文档/合同owner，后续运行开工由集成人在run-manifest记录实际agent/session、分支和租用窗口，改派须留记录，不允许无主共享工作树。

| owner | 当前交接任务名 | 建议施工分支 / worktree | 独占合入范围 |
|---|---|---|---|
| 集成与台账 | `/root` | `lucy-v0.43` / `/private/tmp/lucy-v043-integration` | 接口裁决、共享索引、候选冻结、文档快照、最终合入；确认每个session的实际角色 |
| 后端/IOR | `/root/trace_impl_audit` | `feat/v043-trace-runtime` / `/private/tmp/lucy-v043-trace-runtime` | audit.ts/mcp-proxy.ts、schema/迁移、保留、诊断、IQC/IOR共改点；与0.42修改串行合入 |
| API/UI | `/root/trace_spec_audit` | `feat/v043-trace-ui` / `/private/tmp/lucy-v043-trace-ui` | admin/audit.ts、DTO适配与Audit页面；admin接线与后端owner串行合入，共享契约先行 |
| 配套与QA | `/root/worktree_audit` | 按候选SHA的专属验收工作树 | CSCP/P136夹具与预期清单、环境租用、正式跑次；不直接改另一个owner的事实/枚举 |

功能分支只向0.43集成；0.42稳定修复按需向0.43同步，0.42冻结候选/tag后再合并冻结基线并重跑受影响门。0.43整分支不反灌0.42；必要的最小止血修复独立回移/验收。已有采集/IO代码按祖先继承，不重复cherry-pick，不为迁车回退schema。旧0.45 trace分支只选择性回流旧证据。

## 开发工作包

| 包 | owner / 依赖 | 必须交付到代码审查的产物 | 可打假的验收 |
|---|---|---|---|
| WP-01 共享事实/DTO | 后端+API；无产品UAT前置 | 不可变base列与旧行NULL迁移；单一归属/枚举；readToken、membershipGeneration、有界live历史与ledger/asOf冻结读取、DTO mapper；类型/JSON示例对应单测 | probe追加不改旧水位类别；身份变化不回写base；清理/重建失效；无SOP推进的在途退出/结算跨时仍一致；live历史溢出显式失效；无权/boot/筛选不匹配不复用；旧客户端兼容 |
| WP-02 清理/证据基线 | 配套+后端；可与01并行 | maxBytes窄修复、三个purge入口的淘汰记录、保护/继续清理、管理员诊断端点；TRC/A1现端点映射 | G-043-CSCP-C、TRC-REG/PRIVACY/COMPLETE；Phase A只输出证据差集 |
| WP-03 原话采集验收包 | 后端+QA；schema依赖01 | `iqc-fixtures.mjs`、`iqc-suite-runner.mjs`、`iqc-host-capture.mjs`，各输入/退出码见IQC fixtures；身份/预算/旅程故障清单、独立expected生成器 | IQC-R0/01–12，stable/legacy×自动逃生双臂；真实宿主active/inactive；无原话合法MCP继续成交 |
| WP-04 IO余项/执行器 | 后端；01后，清理臂等02 | 原SC差集实现；独立`ior-v043-runner.mjs prepare-baseline/check/run --profile v043`包装器与13–22逐臂编排（旧runner只作历史用途）；性能和完整Base哈希；只在测试开关下的Docker回执注入 | IOR-R0/01–22，原窄子集同候选回归；性能不能SKIP、Base不能INFO代PASS |
| WP-05 页面/管理读 | API/UI；可在01字段冻结后并行开发；正式完整性UAT依赖02/04 | ATU expected manifest/种子与故障点；列表/facets/详情和复制下载；`atu-fixtures.mjs`与`atu-suite-runner.mjs`（待交付，入口见ATU suite） | ATU-R0/01–13+ATU-D/ATU-E（E1–E20汇总）；追加probe/清理/迟到终态与续页竞态；真实前台计时，合法MCP并行 |
| WP-06 同候选验收/回流 | QA+集成；01–05及07开发与对应基建就绪 | run-manifest、Base/候选两臂、用例集合摘要、raw回执/计时/哈希、清理记录；三台回链 | 下表所有本版必做门、三主槽与QCF增量均通过；不能用不同候选成绩拼成一次结论 |
| WP-07 企业消费采集底座 | 后端+QA；依赖01共享schema/归属接线，可与UI开发并行 | REQ-0257独立Plan的计量列、内部usage写入口、consumption有界块/实际producer观察、迁移清理、轻加工与白名单夹具；无新HTTP/MCP入口或页面 | QCF-R0/01–13同候选；无宿主仍正常问数；资产多对多不倍增成本，决定/版本不事后猜填，8KiB共享裁剪可见；准备量不冒充送达，未知不补0 |

待交付文件是开发工作包，不是本轮已有执行器；新命令先登记 [测试门禁命令表](../governance/test-layers-and-release-gates.md) 的待开发区，实际实现时再升入Current Commands并注册工具回归。runner不读Spec文字自行推断case集合，而是有独立版本化精确清单和漏项负控。

## 本版依赖门与完成次序

| 门 | 确切必做 | 依赖者 / 未通过时 |
|---|---|---|
| G-043-CSCP-C | CSCP-BYTES、CSCP-EVICT三入口、原CSCP-03/04/05，同候选 | IOR清理/淘汰与ATU完整性相关UAT暂不放行，其他开发/Day-0可继续；CSCP-01本版只复核留痕，不混入C门 |
| G-043-TRC-REG | 改writeLog/span/阶段/导出触发TRC-01/02/03/05+EQ-01/02 | 对应改动不能合入本版验收候选；未触发需代码diff依据，不能默认豁免 |
| G-043-TRC-PRIVACY | TRC-07原合同真实可达子项、TRC-08五场景 | 记录/来源相关候选不可通过；原sl_query/hdfs证据边界逐项保留，不以mock冒充真实 |
| G-043-TRC-PERF | 同候选query/initialize专项测程，原增量≤5ms/≤3ms且成功率不降 | 不以IQC/IOR相对5%替代绝对门；样本/基线缺失为BLOCKED |
| G-043-TRC-COMPLETE | A1实际v2端点与manifest/spans映射，complete正向/失败关闭、同权限diagnostic逃生与无读权负控 | F-02未证明被A1覆盖时该门BLOCKED；超出现授权的新修复须先回写原合同与授权，不以诊断包代正式完整 |
| G-043-QCF | REQ-0257 SC-01–13与QCF-R0/01–13；同候选Docker lean后端验证 | 企业消费采集底座未通过不声明该增量交付；不因缺外部宿主usage阻断Lucy计量或普通问数，不借原五条PASS或v0.1内部复核代填 |

本版门只定义0.43执行出口，不自动把整套TRACE-LEDGER历史结论改PASS；整套仍按原R0/TRC-01–11要求。0133 Phase A未补齐则保留其历史S5证据缺口，不能因C门通过写全合同已通过。

先Day-0，再规模/故障/长周期：IQC无原话兼容/预算合法逃生；IOR普通留痕与交付终态、超时F0/F3；ATU列表、步骤与并行普通问数。Day-0未绿不先开批量高压；长窗口IOR-21真实10分钟截止单列，不以时钟回拨替代。

## 基线、环境和运行输入

准备与正式运行分阶段，避免尚未生成的产物阻止准备动作：

1. `prepare-manifest.json`先冻结声明输入：profile/case集合与文档版本、owner/session、源码/构建输入、隔离namespace/目标、Base源码定位、宿主/模型选择、授权引用、seed/oracle版本、故障默认值、恢复及清理策略。此时允许镜像digest/fixtureDigest/Base附件尚未生成；prepare/seed/oracle只检查自身所需输入，不能要求未来候选样本。
2. 经授权完成build、seed、oracle、Base导出/宿主/性能采样后，生成不可变`run-manifest.resolved.json`：引用prepare摘要，并解析实际镜像/KTX/compose/卷/fixture/expected/配置、Base附件与恢复checkpoint。正式check/run只接受resolved文件；缺实值或身份冲突退出2并列出case依赖。prepare不回写，变更输入另建新准备轮次。
3. 候选调用、性能样本、计时、回执、失败与cleanup是运行输出，写append-only `evidence-index.jsonl`，每条引用resolved manifest摘要及前条摘要。结束生成独立result摘要，不能回写冻结manifest或把尚不存在的候选成绩要求为运行前置。

秘密不入任一公共manifest；源码SHA不替代镜像digest，声明值不替代inspect/实际回执。字段生成阶段和缺失行为见各fixtures；改变镜像/模型/fixture则新建runId和resolved文件，不覆盖原跑次。

| 实物 | 冻结/生成规则 |
|---|---|
| 原合同Base源码起点 | `434b0caa51e5dc2bca52b972136ce48ef1e6cf2f`，由已继承trace合流的两个父分支merge-base得到；构建前核对原功能缺失/旧schema与捆绑KTX，不能从当前0.42直接冒称改前。源码点不是已存在镜像，digest必须构建后实填 |
| 继承回归Base | 交接基线`6318230a`（运行代码与`5b6d0237`相同）；0.42冻结后登记最终SHA/digest并向0.43同步；与原合同Base不同用途，不合并结果 |
| 性能两臂 | 同机器、同配置/夹具/宿主/KTX与资源限制、仅镜像不同；IQC/IOR原各工具每侧≥100成功样本，IOR积压臂≥30次成交；保留失败、未发、截尾与预热原样本，按原Plan规则计算 |
| CSV Base | 原镜像写入冻结旧行，固定绝对since/until与导出时间；calls所有续页与inquiry CSV逐文件/规范全量流SHA-256、路由、行数、列集合、Base卷/镜像身份；候选只读同一克隆；不能用冻结表头守卫INFO代实机全文 |
| 真实宿主 | IQC首选已观测的Codex CLI 0.175.0；执行时固定实际二进制/模型/配置/instructions摘要，两臂相同；具体model作为manifest必填运行输入，禁止default/latest或临时换模型后拼成绩 |
| 普通ATU/语义栈 | 项目`lucy-v043-trace`，候选端口55243/57943/MySQL53343，启动前核占用；显式独立可写卷、SHA标签镜像，禁止共享demo标签或0.42配置/安全/审计卷 |
| IOR故障/迁移 | helper目前固定`lucy-ior-uat`/`lucy-ior-mig`，必须独占租用；未参数化前不能只改-p并跑。实际compose解析的显式name/external卷逐项核查；用例故障只作用于manifest允许的隔离对象 |
| 恢复与清理 | 清理/迁移/故障前快照独立卷和配置，恢复后核内容根与checkpoint，先check+合法MCP Day-0；旧镜像回退不能恢复删掉的行。会话结束compose down保卷，一次性run --rm，弃用数据另确认后删卷 |

上述镜像digest、原始样本、实际session/端口租用是运行时产物，不伪造为当前事实；其生成命令与必填字段已确定，缺失时只能阻断相应执行，不能在文档交接时假装已实测。

## 交接快照

- 原五条v1.0快照保留在[原开发交接证据](../reviews/evidence/2026-12-12-trace-development-handoff/)，其终审仅覆盖原范围，不自动覆盖新增计量。
- 当前v1.2在最初43文件快照上提供[企业消费采集增量](../reviews/evidence/2026-12-12-trace-agent-consumption-handoff/)，记录baseDocumentSetDigest和受控patch；完整替代早期v0.1成本底座二十文件草案包，不在其上叠加。必须先应用原43文件包，再应用本最新版；旧草案包仅历史，不改写原证据。均只含文档，不含运行代码。
- 精确文档正文可由同目录快照附件回放；新worktree先核manifest再应用。共享README/backlog/INDEX/e2e仅应用本批ID的受控片段，不复制其他会话的未提交条目。应用前核原片段摘要，冲突即停止由owner合并，不强制覆盖。
- 此快照解决本批文件尚未提交导致新worktree缺文档的问题；开发合流时仍按仓库正常提交/审核，禁止绕过hooks。正式候选记录应用的文档集摘要，不把inbox临时文件当唯一交付物。

## 验收

文档检查逐文件严格lint、引用/片段验证、范围/需求台对齐、UAT判定、端到端勾连、术语和IA静态门禁。原五条见[原复核](../reviews/2026-12-12-trace-development-handoff-review.md)，本次消费维度差集见[本轮复核](../reviews/2026-12-12-enterprise-agent-consumption-foundation-review.md)。报告方向见[问题映射](../design/2026-12-12-enterprise-agent-data-consumption-report-foundation.md)，不是另一套字段合同。机器门禁不证明产品或UAT通过。

产品验收见六个本版结果槽；所有必做由同候选、同文档集、相应最低充分档支撑。原0220 WebUI仍须真实前台浏览器+即时页面/API分列计时；新增0257无WebUI，走后端/纯MCP，不主张用户端到端性能；不主动加移动端或客户部署任务。

## 完成定义

- 文档交接完成：六类缺口有唯一合同落点、具体owner/工作包/依赖/交付/验收；没有影响开工的未决行为；待生成运行输入有确切生成和失败规则；原授权/历史收口/后继草案不混用；严格校验与独立复核落盘。
- 开发完成/功能收口：按各Spec和本版矩阵实测通过，再由开发台/测试台按治理登记。文档可交付开发不代表实现、UAT或上线完成。

## 风险

| 风险 | 可执行处理 |
|---|---|
| 同一Spec混有0.45草案 | 三主合同均列本版SC白名单，runner精确集合检查；后继SC不受旧授权覆盖 |
| 列表类别/元数据原地改变 | 冻结base、按水位重算；旧关联/清理提升generation，交付按asOf/ledger/live序号重算，live历史有界溢出显式409；409最多自动刷新一轮，二次保留已见列表可操作和手动刷新；不新增问数门禁 |
| 0.42并行改共享文件 | 一个owner串行接线，冻结后单向同步，记录最小回移；文档快照只应用本批片段 |
| 清理入口绕过维护记录 | 三入口独立预期对账；未证明一致则不放行相关IOR/ATU门，不删除365天义务记录释放空间 |
| 后继补证状态被误认已执行 | evidence task status只表示可得状态，沿IOR四值；无回执不得obtained，生产无上传闭环；Docker正控注入另有隔离开关 |
| 旧SKIP/INFO被聚合绿 | v043严格profile拒绝缺case、SKIP与Base替代，保留全部原始样本；历史报告不改写 |
| 夹具被故障污染 | 独立卷快照恢复、内容根核验、Day-0合法路径；不得通过清空共享卷或换旧镜像掩盖丢行 |

## 变更

- 2026-12-12 v1.0：按委托人授权补齐开发交接文档，冻结原合同与后继边界、DTO/快照、0.43独立验收、执行器与基建差集、配套gate、并行owner、基线与受控快照。实现、镜像和UAT未执行。
- 2026-12-12 v1.1：委托人明确本期只做采集/埋点/轻加工；新增独立REQ-0257与QCF槽、后端WP-07及增量交接，明确无看板/费用计算/外部宿主接入。六条容量软提醒，原五条合同/SC/阶段与历史证据不改。
- 2026-12-12 v1.2：按企业内部Agent数据消费报告定位补0257 v0.2，原十SC保留并增11–13，捕获消费者/typed资产/动作/事件时版本与覆盖；共享8KiB、先调用去重再资产关联，维持无看板/路由/费用。最新包替代旧0257草案包，原43文件包冻结。
- 2026-12-18 v1.2.1：按 Q1–Q6 裁决更新 REQ-0220 0.43 必做集合为 15 项（ATU-10 移出本版，延至 v0.44／独立任务）；REQ-0218 补 Q3–Q6 执行前置（lean 档、候选 v0.43.0 @ f55b9b68、IQC-12 宿主 mcode cli 0.8.8、测试基建批量授权）；其余合同、阶段与 0.45 边界不变。2026-12-18 Q5 镜像冻结：候选 `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`、IQC 改前 Base `954e7d14` `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`、ATU 改前 Base `v0.42.3` @ `cdca3651` `sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3`（[Q5 镜像冻结记录](../reviews/2026-12-18-req0218-req0220-image-freeze.md)）。
