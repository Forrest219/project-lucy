# 问询原文与追问采集 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 问询原文与追问采集 Plan |
| 文档类型 | Plan |
| 版本 | v1.4 |
| 后继设计增量计划版本 | v0.45.0（仅 P1-B SC-13–15；不随本批迁车） |
| 后继设计增量批次 | P1-B |
| 本次优化授权边界 | 2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Grok Build Agent） |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261209-inquiry-question-capture-spec.md) v1.4（已确权原合同 SC-01–12，后继 P1-B 分列）；[Codex 对抗评审记录](../reviews/2026-12-09-inquiry-trace-suite-codex-review.md) |
| 适用范围 | 配对 Spec（REQ-0218）的实施与取证计划 |
| 输出位置 | `docs/plans/lucy-20261209-inquiry-question-capture-plan.md` |
| 稳定 ID | REQ-0218 |
| 状态 | S4｜v1.2 终稿已确权；开发授权已获得；实现已合入 `lucy-v0.41`（`5e1cc4f8`），待 UAT 验收（测试台 2026-12-18 第二轮隔离栈执行 BLOCKED：IQC-R0／IQC-03 live PASS、其余 11 项 BLOCKED，[第二轮报告](../qa/uat/suites/inquiry-question-capture/runs/2026-12-18-lucy-iqc-v043-second-round/report.md)；首轮全 13 项 BLOCKED，[首轮报告](../qa/uat/suites/inquiry-question-capture/runs/2026-12-18-lucy-iqc-v043-first-round/report.md)）。2026-12-12 委托人计划迁入 v0.43.0，并授权补齐本次开发交接文档 v1.4；原授权范围仍为 SC-01–12，P1-B SC-13–15 不在本版出口；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 开发授权已获得（2026-12-09，S3），实现已合入 `lucy-v0.41`（`5e1cc4f8`），现处待 UAT 验收（S4）；2026-12-12 委托人计划将目标列车迁为 v0.43.0，原授权保持有效；2026-12-18 委托人确认 Q3–Q6 裁决：隔离测试基建一次性批量授权、候选统一 v0.43.0 @ f55b9b68 真实镜像 digest `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`（改前 Base `954e7d14` `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`，见[Q5 镜像冻结记录](../reviews/2026-12-18-req0218-req0220-image-freeze.md)）、夹具 lean 档、IQC-12 宿主 mcode cli 0.8.8（同宿主同模型）；该授权不扩大产品运行代码范围；不改导航 IA；不修改 KTX 上游源码 |
| 验收 | 0.43 原合同 SC-01–SC-12，含创建时类别快照澄清；[UAT-SUITE-INQUIRY-QUESTION-CAPTURE](../qa/uat/suites/inquiry-question-capture/suite.md) |

## v0.45.0 P1-B 优化设计（2026-12-12）

- 计划版本：**v0.45.0**；批次：**P1-B**；文档版本：**v1.3-draft**。2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。
- 现值与历史边界：阶段保持 S4。v1.2 确权、旧开发授权、5e1cc4f8 已合入及 UAT 待验事实保留；v1.3-draft 差集尚未实现／验收，旧授权不自动覆盖它。
- 设计依据：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5、§3。既有四画像定义不变，下表是故事／异议与本条差集的映射，不表示新增角色权限。

### 四类核心用户与故事／异议

| 核心用户 | 总纲场景 | 本条收益与边界 | 增量验收 |
|---|---|---|---|
| CIO | STORY-05／CIO-02／CIO-04 | 原话、凭据、身份会话与历史归因边界可查。 | SC-15 |
| 系统运维 | STORY-06／SYS-04 | 区分采集故障和查询失败，按结构化下一步恢复。 | SC-13／SC-14 |
| 数据部门 Ops | STORY-03／OPS-03 | 追溯原问题与显式追问，不把留痕变成口径变更。 | SC-13／SC-15 |
| Explorer | STORY-07／EXP-02／EXP-04 | 无额外登记往返，漏原话不阻断取数，合法续查可达。 | SC-13／SC-14 |

### Before／After 与工具边界

| 维度 | Before：原设计 | After：本次拟优化设计 |
|---|---|---|
| 任务与成本 | begin 与内联 question 两条采集路径并存；只比较字段容易混淆记录问询、真正预算开题、口径绑定及显式追问。 | 优先搭载已有数据调用采原话，不增加用户登记步骤；原话／归属、预算生命周期、口径绑定、followUp 四种语义各自保持。begin 全部职责取得同部署可达替代合同与证据前不删；留痕不等于代宿主保存完整推理上下文。 |
| 工具与协议 | 保留本文件原工具、参数及历史实现范围。 | 新旧名／snake_case 只在协议边界按精确表映射；采集字段先与执行参数分离，原始调用名、采集路径和稳定问询身份分开记录，不因归一化开窗、错挂或重复问询。 |

### 计划步骤与验收设计（本轮仅文档）

1. **本轮文档**：冻结 [主 Spec](../specs/lucy-20261209-inquiry-question-capture-spec.md) v1.3-draft 的 SC-13–SC-15 差集与四用户收益，执行单文件严格文档校验，不启动实现／UAT。
2. **后续前置**：本增量终稿确权、具体开发与测试授权、测试台差集登记另行完成。计划版本不代替授权，不取消旧前置与暂停。
3. **后续顺序**：先冻结生命周期、采集边界与精确协议映射，设计新增断言；未来获授权后才改实现及复验，保留请求、问询行、预算快照和合法成交对照。
4. **后续收口**：原 SC 与差集分列，保存候选、身份、输入、终态和独立对照；旧单测、旧跑次和文档 lint 均不能代填新差集。

| 新增验收 | 未来证据／检查设计 | 本次事实 |
|---|---|---|
| SC-13 | 原参数／原身份成对回放 | 未执行；主 Spec 同号 |
| SC-14 | 生命周期矩阵及同部署逃生 | 未执行；主 Spec 同号 |
| SC-15 | 隐私／幂等／归因设计 | 未执行；主 Spec 同号 |

### 最低充分夹具与复用

lean；复用 Docker named volume，少量身份／会话／普通来源及参与度夹具。原 SC-01–SC-12 的 stable／legacy、并发、重启、隐私臂不缩减，不以小样本代替原分母。纯 MCP 不强制浏览器。 水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。未来 Compose 须显式项目名，一次性容器 `run --rm`，结束 `down` 保留可复用卷。本批不启容器、不生成运行证据。

### 完成定义与风险边界

本轮完成仅表示 REQ-0218 的 Spec／Plan 差集、四用户收益、验收和夹具设计可 review，严格文档校验有结果；不表示实现、UAT 或上线完成。原状态与授权段只描述原范围。防止将旧授权扩大为本差集、用工具数替代任务收益、或让合法用户无可达下一步。

文档修订记录：2026-12-12，配对文档同步至 v1.3-draft，计划 v0.45.0／P1-B；阶段、旧授权和暂停不变，本次仅文档。


## 0.43 开发工作包与交接入口

- 实施正文仍按原 D1–D17／SC-01–12；本次文档 v1.4 不授权 P1-B SC-13–15。共用 `inquiry_base_access_class` 创建时快照按主 Spec 冻结，REQ-0219 schema owner 合入后，REQ-0220 只读消费。
- 开发交付入口：[统筹 Plan](lucy-20261212-trace-development-handoff-plan.md) 的 WP-01／WP-03；[夹具与执行合同](../qa/uat/suites/inquiry-question-capture/fixtures.md) 定义 identity manifest、expected manifest、故障开关、真实宿主和命令。新增测试基建的施工/运行仍须符合该清单的授权格；本轮只补文档，不把拟交付命令当作已存在。
- `scripts/uat/iqc-fixtures.mjs` 与 `scripts/uat/iqc-suite-runner.mjs` 是明确的待交付文件，验收要求、参数和退出码已冻结；默认只读 check，任何 seed/故障/清理显式绑定隔离项目与 run manifest。
- SC-10 必须验证 base 创建时持久化、probe 不覆写、按旧水位重算以及刷新后升级类别；采用 REQ-0220 同一读模型，不在采集层另定义快照协议。

## 目标

按 Spec D1–D17，让交互式宿主的原始问题与追问关系写入现有问询记录并确定性归属调用；记录与执行分离，带不带原文时查数结果、权限裁决、口径、问询预算与用量指标口径都不变。

## 开工前置

1. Spec v1.2 终稿已确权；开发授权已获得（S3，委托人 2026-12-09）；§8 O1–O4 已闭合。
2. 当前按 2026-12-12 委托人计划迁入 `v0.43.0`；原终稿与开发授权保持有效，本次登记不新增功能／导航授权，不改变阶段与 UAT 结论。`v0.42.0` 范围尚未定稿；版本列车容量水位只作提醒。
3. 按主 Spec 和 REQ-0220 的冻结 DTO 对齐共用问询表列（含不可变 inquiry_base_access_class）、调用流水投影写入点（接入类别在此计算）与清理归属（REQ-0219 D3、D13）。
4. 记录改前基线：「性能对比口径」中的改前测程；问询预算既有回归用例在 `stable` 与 `legacy` 作用域、自动逃生开关两态下的结果。
5. 需测试基建授权的项（与运行代码授权分开申请）：上游请求观测（隔离栈记录 Lucy 发往 KTX 的请求体）、审计表与选表旅程时间字段回填与清理手动触发（与 REQ-0219 共用）、参与度与 begin 权限的运行时切换夹具、产品专项工具测程 runner。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 问询表加列：`capture_path`、`question_text`、截断、原始长度、清洗命中、隐私开关抑制、比较键、`prev_inquiry_id`、`prev_inquiry_no`、关系、`follow_up_of`、问询级接入类别；新增登记请求记录表（会话键、请求 ID、请求签名、结果问询、时间）；调用流水加调用级接入类别；问询实体新增不可变 inquiry_base_access_class，旧行 NULL、不按当前身份回填 | `webui/server/proxy/audit.ts` | 迁移单测（新旧库升级、只加列与新表、幂等） |
| 2 | 「可登记」判定：`aclCheck` 在角色工具授予一步的拒绝结果上加 `denialStage: "tool_grant"`（原因码不变）；在现有 ACL 判定处放行（同 `lucy_continue_question` 先例），另判本次请求的预算作用域续查策略不是 `active`（作用域按现有 `resolveScopeKey` 与 `lucySessionId` 解析，`stable`／`legacy` 同一规则；预算整体关闭时不读预算状态、视为满足；预算开启时读取失败或不可用则不可登记）；`tools/list` 与调用在同一 ACL 代次用同一判定；§2.1 矩阵含交叉情形；仅登记分支不调用 `beginQuestion`、与现有 begin 同一参数校验；ACL 编译结果与 `canBegin` 不变；schema 上限与服务端超长截断 | `webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/acl.ts`（只加结构化字段） | 矩阵各行 schema 快照与调用单测；查无 Agent 与通配未知工具不带 `denialStage`；各拒绝原因不变；作用域已开窗后参与度翻转时 begin 与停止提示同改前；预算停止提示快照不变；旧客户端回归 |
| 3 | 采集分流点；留痕会话值取 `mcp-session-id`，会话键含身份键；归属规则：两类关联键同一严格校验、本次原话优先于请求头、当前问询 30 分钟与 24 小时上界、`session_missing`；`active` begin 的握手行回填加 24 小时下界（匹配键不变）；`active` begin 的新列与追问链随 `writeConversationTurn` 同一插入写入，失败按现状 `persist_failed` | `webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/audit.ts`（`bindPriorSessionCalls`）、`webui/server/proxy/turn-correlation.ts`（执行侧不变） | 上游参数等价单测；摘要、指纹、异常日志、trace 不含键与原文；伪造 `x-lucy-session-id`、冲突与三种会话续接单测 |
| 4 | 比较键、显式声明不去重、登记请求记录（每次登记含归并都写，30 分钟有效，签名比对；隐私开关关闭时签名用长度、不按文本归并）、`BEGIN IMMEDIATE` 事务内判定与追问关系 | `webui/server/proxy/audit.ts` | 并发、重发、A→B 归并→C→重发 B、请求 ID 复用、窗口边界单测 |
| 5 | 原文原样存储、专用清洗与 8,000 码点截断；隐私开关；`active` begin 的原文写问询行；选表旅程按 D12a：开关打开时写清洗截断后的值与 `question_written_at`，关闭时只存进程内存；闸门读取同一存储值 | `webui/server/proxy/audit-privacy.ts`（新增专用函数，不改现有预览规则）、`webui/server/proxy/source-ambiguity-journey.ts`、`webui/server/proxy/source-ambiguity-gate.ts`（读取来源） | 单测：换行与空白保留、清洗命中、邮箱手机号不遮盖、开关关闭不写原文与比较键；旅程文件在关闭态无原话及其规范化形式；同进程两态闸门判定相同；重启后只用意图摘要；`question` 按写入时间到期 |
| 6 | 接入类别：在调用流水投影写入点统一计算调用级（规范参数、已解析来源、Token 评测标记），问询级在同一事务更新；协议、begin、被拒与早退同一函数；用量指标口径不变 | `webui/server/proxy/usage-classification.ts`、`webui/server/proxy/audit.ts` | 分类单测（多种调用顺序、被拒、早退）；`daily-question-kpi.ts` 既有单测不变 |
| 7 | instructions 按参与度：`active` 以 begin 开题，其余身份用参数路径；两路径只在采集上等价；预算硬停按 `next_step`；术语标准同批登记 | `webui/config/data-qa-instructions.md`、`webui/docs/00-product-terminology-standard.md` | `lint:terminology`；instructions 快照 |
| 8 | 隔离本机 Docker（独立 compose 项目与卷）执行测试台；跑 `UAT-MIP` `optimization-ab` 候选测程 | 测试台 `runs/` | SC-01–SC-12 |

## 性能对比口径

- 测程：在 `UAT-MIP` `optimization-ab` 跑次旁登记产品专项工具测程（确定性 MCP 客户端，不计入 MIP 的 Agent 分母），写清 runner、身份、并发 1、成功判据与原始时间戳；同机、同夹具、同规模档，单变量为镜像（改前 digest 对比候选 digest）。
- 同能力对比：`tools/list`、`lucy_query`（带与不带 `question`）每工具每侧 ≥ 100 次成功调用；候选 p95 ≤ 改前 p95 × 1.05。
- 新成功分支：`inactive` 身份「仅登记」begin 改前只有拒绝，不做相对比较，单设上限 p95 ≤ 100 ms（同机 MCP 测程）。
- 任一项超出为 FAIL；改前测程缺失或指纹不可比为 BLOCKED。

## 浏览器验证

不适用：本条只改 MCP 工具面、问询归属与审计存储，不改变用户可见 WebUI 表面（Spec 已登记交互合同豁免）；访问日志与用量页呈现归 REQ-0220。

## 验收

以 Spec SC-01–SC-12 为准。纯 MCP 用例在隔离本机 Docker 上执行；SC-12 用固定的真实宿主与配置。单测通过不代替 UAT PASS；MCP 面 PASS 须在跑次中链接 `UAT-MIP` 文档与两侧原始样本。

## 完成定义

- D1–D17 全部落地，单测与静态门禁全绿。
- 测试台必做用例全部 PASS，`optimization-ab` 对比通过。
- 有收口记录后方可推进 S5；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| 宿主不按 instructions 传原文 | 两条路径并存；SC-12 未上报即 FAIL 并单列；未上报问询照常可见 |
| 新增参数被用来绕问询预算 | D1、D11：记录与执行分离，参数路径与仅登记 begin 不触碰预算；SC-05 在两种作用域下专测 |
| 原文含业务敏感信息 | 只清洗凭据（O1 已于 2026-12-09 裁决）；查看权限与 REQ-0219 O1 同一决策；取值边界见 REQ-0219 §2.1 |
| 并发与重启导致重复或错挂问询 | D8 事务内判定与请求 ID 幂等；SC-03、SC-07 专测 |
| 与 REQ-0219 同改 `audit.ts` 与 `mcp-proxy.ts` | 开工前置第 3 条先约定共用列与计数；同批实施时串行合入 |

## 更新记录

| 日期 | 版本 | 说明 |
|---|---|---|
| 2026-12-12 | v1.2 迁车登记 | 委托人计划将本条由 v0.45.0 迁入 v0.43.0；保留已合入 lucy-v0.41、S4 待 UAT 与原开发授权；不新增功能／导航授权，不据此推定 0.42 范围。 |
| 2026-12-18 | 首轮隔离栈执行登记 | IQC-v043 官方 runner verdict=BLOCKED（IQC-R0 与 IQC-01–12 全 13 项 BLOCKED），[首轮报告](../qa/uat/suites/inquiry-question-capture/runs/2026-12-18-lucy-iqc-v043-first-round/report.md)；阶段 S4、原合同与 NOT PASS 边界不变。 |
| 2026-12-18 | 第二轮隔离栈执行登记 | live seed／live driver 落地；IQC-v043 官方 runner verdict=BLOCKED（IQC-R0／IQC-03 live PASS、其余 11 项 BLOCKED，[第二轮报告](../qa/uat/suites/inquiry-question-capture/runs/2026-12-18-lucy-iqc-v043-second-round/report.md)）；阶段 S4 与 NOT PASS 边界不变。 |
| 2026-12-18 | v1.4 收口裁决补记 | 按 Q3–Q6 裁决补记执行前置：测试基建一次性批量授权、候选统一 v0.43.0 @ f55b9b68 真实镜像 digest、夹具 lean 档、IQC-12 真实宿主固定 mcode cli 0.8.8（Base／候选同宿主同模型，先适配 host.invocation 与日志解析）；2026-12-18 Q5 镜像冻结：候选 `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`、改前 Base `954e7d14` `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`（见[Q5 镜像冻结记录](../reviews/2026-12-18-req0218-req0220-image-freeze.md)）；阶段 S4、SC-01–12 与 NOT RUN 不变。 |

### v1.4 开发交接修订

2026-12-12：补齐原合同/后继草案边界、base 类别字段、IQC 执行工作包与接口依赖；由统筹 Plan 记录 owner、基线与授权差集。未执行实现或 UAT。
