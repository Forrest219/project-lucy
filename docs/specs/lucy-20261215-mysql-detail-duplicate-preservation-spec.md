# 普通 MySQL 明细保留重复行

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能修复 Spec / v1.2，2026-12-16 |
| 需求 | [REQ-0267](../backlog/entries/REQ-0267-mysql-detail-duplicate-preservation.md) · 建议 P1 · [v0.43.0](../releases/v0.43.0-scope.md) |
| 阶段 | S4.2 |
| 状态 | S4.2｜专项验收未通过（BLOCKED）。2026-12-17 候选 `36567168` 新增 MD-05 发布切代窗口、MD-06 单名额因果、MD-07 MySQL 六组通过（[推进](../qa/uat/suites/mysql-detail-duplicate-preservation/runs/2026-12-17-36567168/report.md)）；MD-07 原生 Doris/Hive、兼容代理与升级前端点清单仍缺证，未达 S5。 |
| 授权边界 | 2026-12-15 委托人授权 Claude Code 修复 e9613ea0 审核发现并回归，限 REQ-0267。2026-12-16 委托人批准按主干标准优化，含迁移、修复和[主干复验](../qa/uat/suites/mysql-detail-duplicate-preservation/runs/2026-12-16-75967c04/report.md)。同日授权并行优化和验证，见[复验记录](../qa/uat/suites/mysql-detail-duplicate-preservation/runs/2026-12-16-6c4952c1/report.md)。 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-10 · AUTH-11 |
| 工程回归 | [审核修复与验证记录](../reviews/2026-12-15-req0267-fix-verification.md) |
| 定稿依据 | [两轮 Kimi Code 评审与 Codex CLI 终审](../reviews/2026-12-15-req0267-design-review.md) |
| 配对 Plan | [实施计划](../plans/lucy-20261215-mysql-detail-duplicate-preservation-plan.md) |
| 验收 | [专项纯 MCP 套件](../qa/uat/suites/mysql-detail-duplicate-preservation/suite.md)，Docker lean，复用已核验卷或隔离小批量自建 |

## 闭口层级

- 层级：功能合同
- 本条承诺：合法身份用原有纯 MCP 请求读取普通 MySQL 单表明细时，按请求列顺序、有效行域及限额逐条返回记录，投影值相同的记录保留各自次数。
- 本条出口：SC-01 至 SC-08 全部成立，配对测试台留存同候选真实证据。
- 不在本条出口：开放原始 SQL、新增工具或取全资格、分页协议、跨来源联查、客户部署、整版发布取证和 [REQ-0268](../backlog/entries/REQ-0268-native-mysql-sentinel-evidence.md) 的另外两条连接取证。
- 上线关系：本条收口不表示可上线

## 问题与依据

[RG42-20 原请求](../qa/uat/suites/hive-partition-upgrade/v0.42-original-incident-inputs.json#L407-L428) 选 `start_time, app_name`，按 `month = '2026-09'` 过滤，limit 100。[同参数回执](../reviews/evidence/2026-12-14-v042-full.json#L4741-L4795)中规划通过，interactive 实查 HTTP 200 却只有 11 行。独立真值 12 行含一个重复副本。五列是扩展 SQL 的分组键，计数不能恢复每条物理记录。[APR-042-001](../releases/v0.42.0-hezhou-regression-checklist.md#apr-042-001) 只处理 0.42 发布风险。

主干候选 `75967c04` 在[转发前](../../webui/server/proxy/mcp-proxy.ts#L11618-L11659)处理符合条件的 MySQL 明细。外层超限时，[响应门禁](../../webui/server/security/response-commit.ts#L92)向[访问审计](../../webui/server/proxy/mcp-proxy.ts#L6635-L6655)传递实际错误响应大小。读取器和传输层分别验收，均维持默认上限。

历史问题基线 `adc4e158`，本段行号仅适用于该提交。旧版在 [mcp-proxy.ts:2915–2943](../../webui/server/proxy/mcp-proxy.ts#L2915-L2943) 合并粒度与投影并注入计数，[11510–11550](../../webui/server/proxy/mcp-proxy.ts#L11510-L11550) 校验激活视图后设置执行参数，[12200–12231](../../webui/server/proxy/mcp-proxy.ts#L12200-L12231) 转发后才尝试 Doris 读取。[路由:23–31](../../webui/server/proxy/plain-detail-source-routing.ts#L23-L31) 排除单库普通 MySQL，符合 [REQ-0255](lucy-20261212-plain-detail-source-routing-spec.md#L20) 边界。本条落实 [REQ-0124 的行语义](lucy-20261128-true-detail-query-no-groupby-padding-spec.md#L86-L87)，不把 MySQL 冒充 Doris，也不改 KTX。

## 受影响画像

| 画像 | 判定 | 前后及验证 |
|---|---|---|
| 问数方 | ↑ | 原请求少一行，修复后两列 12 行。拒绝可按原入口纠正重试，SC-01、05、06。 |
| 治理方 | ＝ | 沿用原发布、行列策略与授权，无需造唯一键或给用户额外列，SC-04、05。 |
| 运维方 | ＝ | 原连接与凭据继续适用，失败可按追踪号归因，SC-06、08。 |
| 管理层 | ↑ | 原先成功回执掩盖缺行，改为可独立对账且失败显式，SC-02、08。 |

## 路由合同

1. 仅处理原始 `lucy_query` 无业务度量、显式非空物理列、单一已发布普通 MySQL 表、既有 `grain_row_projection` 明细。保留没有显式投影的旧合同。真实度量（包括业务 COUNT）、显式复杂语义（计算维、粒度变换、关联、非空 segment）、取全、其他明确引擎沿各自旧入口，不声明其重复保留能力。原生 Doris、外部 Catalog 优先由既有来源归属判定，拒绝也不能转到 MySQL。
2. 路由须从原请求及权威发布映射判定，禁止靠生成 SQL 外形、表名或技术别名猜测。单库、driver=mysql、有效 engine=mysql、wireProtocol=mysql，精确匹配已启用的 `database.table`，排除 Hive、Catalog、显式 Doris、StarRocks 与其他引擎。[project.ts:450–481](../../webui/server/project.ts#L450-L481) 会从 driver 推断引擎，须核对原配置冲突及受信连接类型。兼容旧版仅 driver 的普通 MySQL 配置，按同一端点和原凭据验证 MySQL 服务身份及能力，不能只凭协议。缺证、冲突或运行代漂移须拒绝候选，不能掉回分组。
3. 支持普通物理列的类型化条件、强制行策略、既有列排序及限额。事故等值、范围、集合、NULL、策略组合、无过滤、升降序为最低必通集。目标请求遇到未知字段、解析不完整或无法等价编译时关闭执行并提示可恢复的既有问法。不得因内部编译失败、挂有未使用的关联定义、存在策略或无主键而改判复杂语义。任何基线合法调用可用性下降均阻断，先补等价支持再开放，不能靠收窄用例放行。

### 连接识别与兼容

- 冻结 [5.7、8.0 测试矩阵](../../deploy/compose/docker-compose.uat-mysql-matrix.yml) 和 [8.4 事故栈](../../deploy/compose/docker-compose.hezhou-042-site-v2.yml#L159-L165) 为强制兼容组，显式与仅 driver 各一份。版本号只作兼容性证据之一。已明确为其他引擎的连接走原路径。仅 driver 时不得要求用户修改配置。
- 从同一权威快照读取 host、port、database、driver、显式引擎及协议、TLS 选项、账号及受控文件凭据。禁止混用跨代信息。[catalog-show.ts:158–207](../../webui/server/catalog-show.ts#L158-L207) 将 TLS 列为不支持，不能原样复用此读取器完成 TLS。须在专用适配器中完整承接原校验选项，校验证书链和目标主机，凭据轮换、配置或发布变化均使旧绑定失效。原本要求 TLS 的连接绝不明文重试。
- 只在实际执行的专用会话中，先按原准入校验端点和账号，再读取只读元信息 `VERSION(), @@version_comment, @@server_uuid, DATABASE(), @@sql_mode, @@time_zone, @@character_set_connection, @@collation_connection`。库名、会话语义须与受信计划一致，服务 UUID 合法且版本及发行标志共同符合 MySQL 系列，排除 MariaDB、Doris、StarRocks 等兼容标志。要求同会话原生参数绑定和列类型元数据。复核实际目标表与发布结构对应，列名、类型、精度和可空性无冲突。此探测只证兼容性，不授予权限或替代端点信任，不读取业务行，不跨请求缓存。执行前重新核验绑定。
- 明确的兼容引擎沿其旧入口。普通 MySQL 候选缺证、信号冲突、探测失败或不明代理须显式中止，不降级，不借版本串扩权。以本机 Docker 验收基线的升级前实际合法端点清单为准，包含其他已用版本、代理及仅 driver 的兼容引擎。逐一配对原调用，存在原可用而新拒绝的配置时，阻断合入，先补受信等价识别或恢复已证明的非目标归属。故障负控不能充当兼容通过。

## 核心流程（伪代码）

```text
输入 原请求 R、原身份 I、请求截止时间 D、已激活视图 V
在首次资源申请前建立请求级终态守卫，初始无持有资源，获取即登记
try:
    P = 既有身份、工具、预算、语义解析、查询守卫、权限与明细规划(R,I,V)
    if P.denied: return 既有拒绝并记终态                            # SC-04/05
    if 明确属于其他路径(R,P): return 原子移交原路径处理及结算权        # SC-07
    claim = 绑定普通 MySQL 明细意图(R,P)                          # SC-01
    B = 校验来源与执行代并冻结授权作用域(I,V,P,claim)
    Q = 生成并复核单表只读计划(B, P, R, effectiveLimit(I,R))
    require 对象、字段、谓词、列序、预算与完整授权分支证明一致        # SC-03/04
    if 仅解释: return 经发送屏障提交只读规划，无数据库派发             # SC-01
    require 当前租约且允许建连(B,D)
    等待有界并发名额，重验后建立本请求专属连接并核对会话与元数据
    require 当前租约且允许派发(B,D)  # 所有异步等待之后，紧贴数据执行
    rows = 同连接身份下执行一次有界参数化 SELECT(Q,D)               # SC-02/06
    require 结果列、类型、行宽、完整性、行数及字节边界成立
    reply = 既有结果处理与原投影(rows,R,P)                         # SC-01/02/03
    等待审计准备完成，在真实发送前重验(B,I,V,D)，提交唯一终态(reply)              # SC-05/08
catch:
    取消剩余读取，销毁未发结果，按失败阶段返回受控错误或记断连
finally:
    若未移交，按持有清单逐项释放，按同一 trace 结算预算与审计一次
```

规划和意图绑定异常均走同一守卫。若移交失败，原守卫仍负责清理。拒绝、超时、断连和晚到回调以首次终态为准，重复回调只清理自身未交付资源。释放单项失败不得跳过其他项。已提交响应后不再改写，迟到错误仅记内部诊断。授权拒绝不附执行恢复信息。连接身份缺证或配置冲突按配置故障处理，沿用[受控恢复](../../webui/server/proxy/detail-recovery.ts#L47-L68)的运维交接，由运维方凭追踪号与治理方核验连接配置，修正后原调用者重试。公开信息不含探测值。记录上游未派发，直读按实际区分未发送、已发送及无法确认。

### 执行与权限不变量

- `6c4952c1` 将原权限代固定在首次预算内查询改写前，在建立连接、驱动准备后和响应放行前复核。审计准备完成到实际发送之间若发现凭据、端点、发布代或授权变化，丢弃原体，不重派。断连、审计拒绝和缓冲超限不得记为已返回行。用 MD-05、MD-08 同时核对客户端、访问审计、预算及唯一终态，恢复后重试须仍可得到 12 行。
- 现行 [执行容量控制](../../webui/server/runtime/mcp-execution-capacity.ts) 在满额时即时拒绝。单独记录占满拒绝与下一次合法请求，不能据此宣称已通过排队期间撤权。保留下述等待后复核的要求。

- [解释规划](../../webui/server/proxy/mcp-proxy.ts#L3179) 与执行共用同版本意图、字段、策略及本地计划校验。解释仅说明静态资格，保留既有授权与协议，不连接数据库或声称运行时校验成功，不展示分组、计数或未授权字段。既有 plan_only、executed=false、空结果槽不变。upstreamTool 仅为旧协议的逻辑工具映射，不充当实际派发证据。
- 只排队等并发名额，禁用跨请求物理连接复用。排队计入原截止时间。每次等待后重验再发起下一步，实际数据命令出站前的最终校验与出站之间不可再异步排队，含驱动预处理等待。预处理与元数据单列计数。中断、超时或取消时物理销毁会话，禁止回池或继续消费数据，正常完成也关闭。

- 在最终明细校验后、[上游派发前](../../webui/server/proxy/mcp-proxy.ts#L11651) 独立分支。只使用受信发布定义和本地编译结果，承接原有守卫、请求归一化、强制谓词、列可见性、会话所有权、并发排空、预算及结果治理。须列出并等价执行原先在上游完成的约束，缺任一证明即拒绝。SQL 只投影已获准的业务列，原内部粒度留作授权和规划校验，不为生成提示而补查。结果元数据和可核验信息按真实执行构造，所有载体均禁用未投影字段作为续查提示。禁止先跑分组查询再补查、从计数复制行或透传上游 SQL。
- 按[架构框架](../roadmap/lucy-20261212-product-architecture-framework.md#L58-L60)与[权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md#L37-L48)绑定主体、工作负载、连接、物理表、发布摘要、授权代、策略和有效配置代。使用现有完整授权分支计算行域，用户过滤与有效行域取交集。不得拆拼角色、丢掉强制谓词或先截断再过滤。策略专用列只参与受信策略，不能供调用者投影、过滤或排序。保留原内部粒度校验。空交集走现有合法空集语义。
- 仅从同一发布定义映射物理列，标识符逐段校验和引用，值按类型绑定，限额取平台现有有效正整数。最终语句只许一张已核准表的单条只读 SELECT，保留谓词树、绑定顺序、排序方向与 LIMIT，无 JOIN、子查询、DISTINCT、聚合、窗口或多语句。禁止字符串删改 GROUP BY。复核最终执行结构与预期计划逐项相等，任何遗漏或额外列均拒绝。
- 连接复用原端点准入、TLS 校验、凭据来源、库、字符集与时区，不引入降级或更宽账号。派发与发送均核验身份、发布、配置及权限代和租约，最终放行与首次写入之间没有异步间隙。超时、断连、撤权或重载后未提交结果全部丢弃，已派发未知不自动重试。并发请求不共享行缓存或请求状态。仅单次读取，不新增持久会话、恢复写入或补偿事务。
- 限额按 [query-limit-policy.ts](../../webui/server/proxy/query-limit-policy.ts#L24-L52) 取有效值 L。未触及字节上限时返回 min(匹配数,L) 行，按 [row-cap-disclosure.ts](../../webui/server/proxy/row-cap-disclosure.ts#L271-L310) 披露，恰好满额也仅表示可能有更多。沿用现行更严的响应体约束。专用读取器参照[已有明细读取字节度量](../../webui/server/proxy/detail-fetch-doris.ts#L229-L231)，按实际无损行 JSON 的 UTF-8 字节加每行 1 字节累计，超过 8 MiB 即停止并报受控失败，不送部分行。原可用请求若因此受损按兼容阻断处理。
- 成功按原顺序返回请求列，空集保留列头。逐格保留 NULL、空串、日期及精确数值，禁止经浮点往返。业务载荷各通道一致，遵循[原结果投影](../../webui/server/proxy/detail-result-projection.ts#L1-L44)与现行行数、体积和截断披露合同，不泄露技术计数、额外数据或凭据。无显式排序不承诺行序。既有显式拒绝优先，已接管执行失败复用 [raw_detail_execution_unavailable](../../webui/server/proxy/raw-detail-unavailable-rpc.ts#L43-L64) 及安全恢复提示，禁止把错误变成空成功或聚合成功。内部受控记录阶段、派发状态、耗时、实际行数、追踪号和终态，不写明文 SQL、行值或密钥。

## 验收

| 编号 | 必达结果 | 用例 |
|---|---|---|
| SC-01 | 原始两列、五列对照均 12 行，两身份独立通过，解释不读数据 | MD-01 |
| SC-02 | 完全重复、投影重复、NULL、空串、精确值及空集逐格对账 | MD-02 |
| SC-03 | 权限与筛选先于排序、限额，重复行占各自名额，体积与行数披露不变 | MD-03 |
| SC-04 | 行列限制、越表、跨角色、谓词完整性和合法对照成立 | MD-04 |
| SC-05 | 派发前及返回前变更均无旧权数据，同身份恢复后可用 | MD-05 |
| SC-06 | 受控失败不回退或重派，合法用户有可验证恢复路径 | MD-06 |
| SC-07 | 聚合、其他引擎、旧连接和复杂查询各守原边界 | MD-07 |
| SC-08 | 同候选证据可复算，单次执行、预算与审计一致，按显式与仅 driver 两组完成性能对照及受影响场景 MIP（`mip linked`） | MD-08 |

## Terminology Compliance

This feature follows [Lucy terminology standard](../../webui/docs/00-product-terminology-standard.md).
New terms: None. 沿用明细、度量、行权限和现有错误术语。纯 MCP，不变更页面、导航或公开工具。
