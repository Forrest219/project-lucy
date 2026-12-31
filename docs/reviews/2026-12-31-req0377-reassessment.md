# REQ-0377 对抗性评审复核与重新确权

## 结论

**独立复审 PASS，v1.1 重新确权至 S2。** 独立只读评审 Agent 未参与编写，复核 1d3c45955 下的 Spec、Plan、UAT、源码和委托人新选定的 MJ 范围。B1～B5、M1～M4 设计处置通过，剩余文档阻断项 0。交互合同及验收路径同步。产品验证和客户适配仍有前置条件，不表示 S3、UAT 或上线通过。

复审人指出四处修订点并再次核验：无关发布只需重试、夹具绑定来源摘要、管理拒绝身份与 Doris 臂分名、步骤 2 在启动编译前绑定撤权屏障。独立核验的 S1 修订稿 Git 内容指纹依次为 Spec 319d1fcd0、Plan c7ea3ae6f、suite 1f9611c41、cases 2d68d7587、fixtures c2c256902。复审后仅切换现值、补回链与校验记录。UAT NOT RUN，MIP 未评，未授权开发。

## 退回记录

2026-12-31，委托人批准按[对抗性评审原件](2026-12-31-req0377-adversarial-review.md) NO-GO 将 v1.0 从 S2 退回 S1。原[合同评审](2026-12-31-req0377-contract-review.md)仅为历史记录，不再作为当前准入依据。保留 v0.46.0 非核心归属。主干已开线不构成本条开发授权。

以 main 1d3c459558996f587a4633163a663f5afda1b3b0 恢复。归档六份跟踪差异可直接应用，七份未跟踪正文指纹全部匹配，评审原件逐字节一致。只改文档，未访问客户实例。

<a id="mj-evidence"></a>
## MJ 环境与典型用户证据

仅使用本机 WIP 的历史只读记录。未连接客户，未复制账号文件、原始 SQL 或业务值。环境、用户行为与产品目标分列。

| 材料与位置 | 事实 | 限制 |
|---|---|---|
| MJ 用户平台《环境基线》v0.7 README §3 L91–97、119–120 | 12 月 18 日 version_comment 识别 selectdb-doris-2.0.14-acfc2d45ad，12 月 25 日 FE 复核。兼容值 5.7.99。internal、hive、hive_jd 三个 Catalog，后者为 Kerberos HMS | 版本是历史现场记录。不能由驱动、连接名、测试镜像或兼容值推断原生 MySQL 8.4 |
| MJ UAT 多连接组合 20261211-customer-baseline/history/initial-discovery.md「协议」行 | doris-main 与 hive-1、hive-jd 均指向同一 FE。后两者用 MySQL 协议，分别路由 hive 与 hive_jd 外部目录 | 这是历史 Lucy 数据通道，不能证明业务系统外部执行账号的默认目录、会话 SQL 模式或权限 |
| Lucy 语义优化 20261215-hezhou-detail-grain-v01 README L3–5 及升级相关 60-用户日志 20261217 合并 CSV | 以 hezhou 与 claudecode-hz 为典型身份，按 user_id 忽略大小写精确匹配。12 月 4～17 日共 1878 行，工具为 lucy_query 或 data_query_run 且 generated_sql 非空有 489 行，均为 lucy_query、ok。按 args_summary.connectionId 分组，hive-jd 240、hive-1 201、doris-main 20、其他 28 | CSV SHA256 `9efc24b9b1a16e4889e816bdce0d0b2fbf6a0382dbcdf87b7cf8ee677bdca718`。调用次数包含可能的重试，441/489 仅反映外部目录调用占比。不能当成需求覆盖率、独立题数或引擎执行凭据 |

**脱敏形态对照。** 以下保留算子和日期边界，替换库表、字段与值，未重建未知入参。12 月 8 日 19:50:47、19:51:37 为同类题，19:52:19 为区间题，均来自 doris-main。以时间和连接回查受控原件。仅 28 次产物文本含 SUM 调用，不能据此宣称其余场景可用。

- MJ-A：`SELECT SUM(amount) FROM sample.orders WHERE dt = '2026-01-01' LIMIT 1`。
- MJ-B：`SELECT dt, SUM(amount) AS total FROM sample.orders WHERE dt >= '2026-01-01' AND dt < '2026-01-08' GROUP BY dt ORDER BY dt LIMIT 8`。
- MJ-C：将 A 的形态投到两个外部目录同名合成表，检验是否误用默认库。属于构造对照，不声称原题来自两个外部目录。

M2 的产品证据已有引擎基线与实际形态。本地环境基线、升级资料、语义及 UAT 资料未给出目标外部会话的 sql_mode，12 月 31 日原请求也未附具体查询。开工前核对目标会话、用户实际希望交付的请求和区间需求，不能默认采用实验室模式。未补齐不启动客户适配开发，也不把本次设计结论作为客户验收。

[仓内交叉证据](2026-12-20-req0137-security-owner-signoff-record.md#L44)也记录了 MJ FE 内核与两个外部 Catalog。委托人明确 hezhou 为典型用户，并选择三条 Doris 路径为主、保留 MySQL 8.4 对照。原先单方言等值范围不再代表当前目标。

## 发现列表与处置

以下源码行号均基于 1d3c45955。核实的是既有能力与设计差异，并未实施新增机制。详见[修订合同](../specs/lucy-20261231-query-compile-spec.md)、[实施计划](../plans/lucy-20261231-query-compile-plan.md)、[套件](../qa/uat/suites/query-compile/suite.md)、[用例](../qa/uat/suites/query-compile/cases.md)和[真值](../qa/uat/suites/query-compile/fixtures.md)。

| 项 | 基线核实 | 设计处置与可证伪条件 |
|---|---|---|
| B1 | 成立。[sidecar](../../webui/server/object-types-sidecar.ts#L172-L225) 有 24h 过期与大小写回退，[写入](../../webui/server/live-tables.ts#L950-L972)仅完整非空扫描且尽力写。旧语义映射不能证明基表 | T2a、QC-13/15。独立同步形成精确作用域证据，类型进入摘要，时间只判新鲜度。拒绝过期、弱推断、缺分区或目录不明。已知变更先停用，外部未通报 DDL 的观察间隙不作实时保证 |
| B2 | 成立。[Hive 词法](../../webui/server/hive/ast-check.ts#L125-L175)跳过块注释，[校验](../../webui/server/hive/ast-check.ts#L1513-L1635)不证完整计划。[编译桥](../../webui/server/hive/compile-bridge.ts#L515-L645)缺外部取消、缺省取最大值、每次启动进程。[入口](../../webui/server/proxy/mcp-proxy.ts#L9722-L9746)先拆捕获与翻译 | T1、T2b、QC-05/08/15/16。旧 Hive 解析器不得充当两方言证明。先检查原始信封，复核完整计划及目标限定，显式传工作负载默认上限，控制子进程和取消。误路由、过滤丢失或未关闭重占槽均失败 |
| B3 | 成立。[sendAdmission](../../webui/server/proxy/authorization-barrier.ts#L258-L272)只检查撤权与守卫。[账本](../../webui/server/security/ledger.ts#L145-L176)和[对账](../../webui/server/proxy/audit-reconcile.ts#L678-L691)不能独自证明发布与凭据当前有效 | T3、T4、QC-07/17。异步准备与同步发送分离，全部写源推进代次，含 split 成员关闭确认。prepared 后变更仍须阻止字节释放。未接入的写路径不得宣称支持 |
| B4 | 成立。[ACL](../../webui/server/proxy/acl.ts#L3302) 另见同文件 4897、6819、7432。四处分别涉及展开、可见与授权检查，并非四次同类展开。[角色白名单](../../webui/server/admin/roles.ts#L1060-L1138)及 acl.ts:2913 会拒绝旧版未知字段和工具 | T1、T3、QC-03/09/12。禁止混合动态选择，明确复制剥离、导入限制与委托保留。选择同事务持久化和退版机器预检；未清理或旧版不能实际编译原角色就停止切换 |
| B5 | 成立。[术语要求](../governance/DEVELOPMENT.md#L284-L298)、[既有列名](../../webui/docs/00-product-terminology-standard.md#L774)、[画像](../governance/user-personas.md#L176-L190)无法由 lint 绿灯替代 | 能力称 SQL 编译，列名保留生成 SQL。六列四画像、八子面，五问见下。QC-09/12/14 验补偿 |
| M1 | 原合同绑定发布版本，会把无关发布误作授权变化 | QC-14。来源语义摘要与并发版本分离，短期在途拒绝不要求全量重签，来源实变必须重签 |
| M2 | 原范围存在错配。上节给出典型用户真实形态和环境基线，缺目标外部会话模式 | QC-18。主路径与区间形态按委托人选择修订，客户会话核验仍为 S3 前置，不能以合成真值替代 |
| M3 | 成立。[角色 API](../../webui/server/admin/roles.ts#L4780-L4799)有版本、预览令牌与行策略确认。[组件](../../webui/src/components/RoleToolGrants.tsx#L49-L122)只维护选择。审计见 [access_log](../../webui/server/proxy/audit.ts#L1140-L1173)、[SQL 枚举](../../webui/server/audit/query-artifact-capture.ts#L159-L194) | QC-05/09/11/16。沿用创建和修改路由，写明确认边界、组件职责、JSON Schema、排序和数值限制以及审计列与统计口径 |
| M4 | 容量风险成立。原越版判断仅适用于旧基线。[当前 VERSION](../../VERSION) 与目标均 0.46.0 | T0～T5 估 18～27 人日。超额不挪用 0198，余量未核，未承诺交期。按实际 PR base/head 重验，不能将本次静态判断记成 PR 通过 |

## 画像五问与交互复核

1. 受影响面包括 P1 纯 MCP 问数、P2 语义与授权、P3 运行观察和交付恢复、P4 质量统计。证据为上述角色、编译、审计及退版路径。固定报告和业务叙事原入口不改。
2. P1 从必须执行到可独立编译，旧查询仍成交。P2 语义发布流程不变，新增对实际披露内容的确认。P3 增加退版检查并能区分编译和送达。P4 能剔除编译量，业务真值不变。见 Spec 六列对照。
3. P2 授权成本增加，WebUI 或管理 API 仅重签实变来源，纯 MCP 消费方原请求可恢复（QC-07/09/14）。P3 退版多预检，切换前可停止编译并保持原版正常查询，清理后旧加载器实验（QC-12）。
4. 按最差口径 P1 持平、P2 降低、P3 降低、P4 持平。P3 交付面触发产品级复核。仅允许在原问数持续可用时中止退版，不违反主路径原则；一旦连坐原查询即失败。
5. 已覆盖四画像八子面。外部业务执行者的消费职责归 P1，数据所有者与授权者归 P2，外部执行平台运维交接归 P3，不新增固定角色或画像。E1～E10 按真实前台、独立 API 计时及失败重试验收，未改导航。

## S2 终稿校验记录

2026-12-31，基线同上。终稿 Git 内容指纹（git hash-object 短值）为 Spec `82285d416`、Plan `aa996ef2f`、suite `fc24673f7`、cases `2d68d7587`、fixtures `c2c256902`。独立复审后用例与夹具正文未变。

| 校验项 | 终稿结果与边界 |
|---|---|
| Spec、Plan 分别运行 `node scripts/lint-spec-docs.mjs --file`，执行 `lint:inventory-stage`、`lint:spec-suite`、`lint:version` 和 `git diff --check` | 通过。UAT strict 违规 0，legacy 告警 36。三台账勾连 241 行，违规 0。防洗绿基线内历史违规 6 项，无新增 |
| 逐项检查 15 份文档与索引 | 核对 154 个本地链接目标路径、18 对 SC/QC、E1～E10 编号和评审原件字节。链接核对只覆盖路径，未校验锚点 |
| Ajv 2020 strict 编译 Spec 入参 Schema | 通过 3 条正例和 7 条反例。拒绝自然语言、原始 SQL、执行开关、空指标、未限定排序字段、零上限和超界数值。仅属静态 Schema 检查 |
| 本地版本判定 | Spec、Plan 和需求池共 4 处目标声明与 VERSION 0.46.0 同线，未运行真实 PR 门禁 |

以上仅确认合同及台账一致性。未开发，未运行查询、真实客户端或客户环境 UAT，未验证外部执行会话，未承诺版本容量。
