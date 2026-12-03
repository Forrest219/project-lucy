# 客户配置作者 Skill 升级与最佳实践 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 客户配置作者 Skill 升级与最佳实践 Plan |
| 文档类型 | Plan |
| 版本 | v0.3 |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Codex |
| 委托人 | Forrest |
| 稳定 ID | REQ-0180（旧草稿撞号 REQ-0172-customer-authoring；正式池 0172＝宽角色，不变） |
| 状态 | S1｜v0.3 修订草案。按审查收缩为 Wave A；待独立复核、终稿确权及开发授权。UAT：NOT RUN。≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 本轮仅修订文档；作者、runner、脚本、CI 和手册正文均未实施 |
| 验收 | [Spec](../specs/lucy-20261203-customer-authoring-skills-spec.md) Wave A 的 11 项 SC；[UAT](../qa/uat/suites/customer-authoring-skills/suite.md) 同号 CAS；交互 E1–E45 均必做、均未执行 |
| 基于材料 | Spec v0.3、用户对抗审查、实际 runner／页面源码与 DEVELOPMENT |
| 适用范围 | 仓库维护源→新 kit；首次上传四资产链及 Wiki-only 小例 |
| 目标版本 | —（未排发版）；验证基线为 Lucy 0.40.0，正式候选摘要／revision 单独冻结 |
| 输出位置 | docs/plans/lucy-20261203-customer-authoring-skills-plan.md |

## 1. 目标与范围拆分

Wave A 只实现仓库四作者到五作者独立包，验证一个数据库四资产完整案例、一个无库 Wiki 小例和既有问数非回归。兼容方案 B 固定，不声称未知历史客户包平滑升级。

Wave B 的 SC-04、11、12、13、14 转入 [REQ-0181](../backlog/entries/REQ-0181-authoring-skills-extended-compatibility.md)，不计本条分母、不填写 A 的 PASS；后继需独立合同与 UAT。分波次不删除来源编号，也不将 A 收口称为整个作者工具升级项目完成。

## 2. 开工前置

1. 独立复核 v0.3 的 runner、指纹、交互和白名单；正式六问当前未评，设计自查不代替交互评审；Spec 终稿确权和开发授权分别取得。
2. 在确权时附非空冻结清单：维护责任人、获包具体位置／渠道及制品标识、Claude Code 实际版本、本地依赖版本、验收镜像摘要／revision；缺项保持 S1，不能延后到开发中再补。正式执行时核对同一清单，不从发版名或 latest 推导兼容。
3. 验收角色固定为当前实例新建的普通正式 Role：cas_allow、cas_no_object、cas_no_channel；管理员单独。不能替换成模板、Admin／Ops／Explorer 或 lucy_config。
4. 依据 Spec §6.1 在实现前核对任务 diff；本条不得改公共 runner、Proxy、initialize、data-qa-instructions 或运行时配置。白名单外先修订，运行面变更撤销 MIP exempt。
5. 客户历史包 GAP-01 保持未取证，只有 REQ-0181 的真实盘点可以关闭；本条不把文字排除当成迁移验收。

## 3. 实施步骤（本轮不执行）

| 步骤 | 工作范围 | 硬出口 |
|---|---|---|
| 1 固定来源与候选 | 仓库作者及引用文件清单、固定首期宿主／实例版本 | SC-01；只承诺仓库源到新包 |
| 2 五作者单一源 | 新 authoring-skills、五个生成的 .cursor 兼容副本、独立制品 | SC-02；文件集合＋逐字节摘要门禁，本地／打包／CI 共用只读检查器 |
| 3 首次上传作者 | 语义独立 source、Wiki-only 及 ACL 预检说明、Skill SOP、编排 | SC-03／05／06；其他两模式必须明确 unsupported_mode |
| 4 专用 Eval | 新 authoring-skills/scripts/run-authoring-eval.mjs；当前 canonical YAML＋摘要绑定 sidecar；不改 scripts/eval | SC-08／09；真实平台导入、精确名映射、成功结果和服务端对应，六组反例均失败 |
| 5 单条最佳实践 | Spec §4.6 四行夹具、两阶段指纹与结果；一个 Wiki-only 小例 | SC-07／08；原始输入输出、语义／上下文实际使用 |
| 6 手册与操作合同 | 指定手册／指南范围，五路由既有页面使用步骤 | SC-15；E1–E45、Q1–Q6、命令和版本范围一致 |
| 7 真实验收 | 单宿主、隔离 Docker、正式 Role 与纯 MCP 对照 | A 的 11 项 SC 和全部元素证据；SC-10／16 同时拒绝和合法成交 |

新增 root scripts 固定为 authoring:check／authoring:pack／authoring:eval；authoring:check 追加到现有 daily CI spec-and-webui job，不调用模型。拟建命令和 CI 的登记见 [测试门禁文档](../governance/test-layers-and-release-gates.md) 的 REQ-0180 计划表；登记不表示命令已经存在。本轮不改 package.json 或 workflow。

## 4. 验收策略

### 4.1 固定分母与证据

A 的 11 项为 SC／CAS-01、02、03、05、06、07、08、09、10、15、16；其他编号保留为 B 来源，不以 SKIPPED／可选通过混入 A。开跑前逐一核对 11 个 A 编号，禁止按全部 CAS 标题扫描调度；误纳 B 先停止纠正。任一 A 必做缺失为 NOT RUN／BLOCKED，断言失败为 FAIL，全部通过才有整套 PASS。

- SC-02 要求单独改一个副本 reference、删除和增加文件后检查失败；显式生成后才允许变绿。检查必须在本地命令、打包前和 CI 中可定位，源副本一致不代表源码契约自动防失修。
- SC-08 必须用 cas_demo／cas_orders 的两阶段结构等值和 SHA 指纹、两次正确工具结果及最终 27.5%；抄标记不算采用。
- SC-09 runner 路径和 schema 按 Spec §4.5 固定；禁止使用公共旧 runner 的退出码 PASS，也禁止名称正则、动态去前缀和缺失断言默认通过。
- SC-10／Day-0 只修改 cas_no_channel 这一普通正式 Role 的上下文工具，回执后用 cas_agent_c 纯 MCP 验证；不把管理员可见当作消费者可用。
- SC-16 同题前后工具序列对照：简单题不必读 SOP；明确请求采用 SOP 后可选上下文路径仍成交。本条不能改初始化指引强行触发 SOP。

### 4.2 环境与执行顺序

本机隔离 Docker demo lean，记录实际规模水位，不清理共享规模档。工具包置于仓库外含空格目录，以真实 Claude Code 生成。模型或宿主不可用则 BLOCKED，不准人工代写冒充作者执行。

先 Day-0：首次语义上传、Wiki／SOP 授权读取、一笔正式 Role 添加上下文工具并确认保存、纯 MCP 正常问数及运行健康。通过后执行余下必做局部反例，不启动长周期／全库压力。

五路由均前台浏览器 1920×1080，E1–E45 逐项记录。/help 按公开手册无缓存首载及重试，不套用预检／授权／回执，内容合同为 E44–E45；导航／关键内容可见 wall 与同场 API 分列，无请求保留零请求机证。正式六问未评，disposition 仅为设计自查，浏览器证据未执行；完整交互自查理由见[审查处理记录](../reviews/2026-12-03-req0172-adversarial-review-disposition.md)。

消费者不持有 WebUI 会话；对象／通道／状态均有真实拒绝与合法对照。MIP exempt 依赖 Spec 的严格 diff 白名单，不能凭 mcp 面只读的文字豁免运行改动。

### 4.3 恢复与证据等级

作者工具只生成本地候选；导入／授权／发布由操作者经既有入口执行，验收清单不导出成自动运维 Skill。失败后读回实际状态，仅恢复本次夹具，不宣称四资产原子回滚。

静态、引用、模型执行、服务端调用及答案正确性分层记录；前一层通过不能替代后一层。保留原始 wall、人工澄清和修正次数；无改前对照只报告实测值，不宣称节约百分比。

## 5. 完成定义

1. v0.3 独立复核、终稿确权、开发授权和候选冻结均有记录；当前仍为 S1。
2. 单源一致性／打包／CI 硬门禁及专用 Eval runner 实现，白名单检查通过；不含其他任务的脏改动。
3. 11 项 A 必做、E1–E45 均有真实同次证据；SC-08／09 的反例不能靠放宽断言通过。
4. INDEX／本套件 runs／验收面与 e2e-ledger 同步；Spec 收口和测试台结论分别登记。
5. B 五项仍在 REQ-0181 未实施，旧历史包缺口不改写为关闭，全部宿主／所有模式不能写已支持。

## 6. 风险与边界

| 风险 | 处理 |
|---|---|
| 来源排除成为历史兼容后门 | 方案 B 的窄承诺写入所有镜像；SC-11 独立出分母，不得借 SC-01 关闭 |
| 验证器退出 0 假通 | 配对原始工具结果与服务端记录；结构、指纹、结果和禁用工具共同判定 |
| 高频决策面漏验 | 五路由合同及 45 元素覆盖预检、空／全角色、覆盖授权和保存确认 |
| 多工作流同分母失控 | A 只首次上传与单宿主；B 五项有独立需求，未来另开合同 |
| CI 和脚本越权扩面 | 只改指定 scripts、单一 CI 检查步骤，不改公共依赖／runtime；越界先修订 |

## 浏览器验证

- 路由：/publish/workbench、/wiki、/skills、/admin/roles/:roleId、/help
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32、E33、E34、E35、E36、E37、E38、E39、E40、E41、E42、E43、E44、E45
- 证据：未执行

## 7. 文档自查与本轮验证

同名 Spec／Plan、阶段 S1、需求台、两个索引、测试台 strict 三面与 e2e-ledger 逐项同步；Spec 含伪代码、四画像、术语、设计系统四段式、五路由合同及元素清单。导航清单不变，无菜单／Tab 开发授权主张。

Q1–Q6 正式字段回置未评，设计自查依据另列 disposition；P1／P4 持平，P2／P3 是待验目标。Day-0 在先，真实浏览器与计时是执行必做。本轮 lint 及机械对应检查的原始输出见[验证记录](../reviews/2026-12-03-req0172-v03-validation.md)，未执行项不填通过。v0.1 无持久输出的自查句已被本记录取代，不能冒充历史运行凭证。
