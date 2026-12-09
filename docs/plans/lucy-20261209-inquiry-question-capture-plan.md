# 问询原文与追问采集 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 问询原文与追问采集 Plan |
| 文档类型 | Plan |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Grok Build Agent） |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261209-inquiry-question-capture-spec.md) v1.2；[Codex 对抗评审记录](../reviews/2026-12-09-inquiry-trace-suite-codex-review.md) |
| 适用范围 | 配对 Spec（REQ-0218）的实施与取证计划 |
| 输出位置 | `docs/plans/lucy-20261209-inquiry-question-capture-plan.md` |
| 稳定 ID | REQ-0218 |
| 状态 | S3｜v1.2 终稿已确权；开发授权已获得（委托人 2026-12-09 明示「授权定稿 spec 套件进入下个阶段，目前计划 0.45 版本进行开发升级」）。目标版本列车 v0.45.0；测试台 NOT RUN；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 当前只授权起草文档。未获终稿确权（S2）与开发授权（S3）前禁止改运行代码；`0.40` 核心五道闸锁仓前不启动 `0.45` 运行代码；不改导航 IA；不修改 KTX 上游源码 |
| 验收 | SC-01–SC-12；[UAT-SUITE-INQUIRY-QUESTION-CAPTURE](../qa/uat/suites/inquiry-question-capture/suite.md) |

## 目标

按 Spec D1–D17，让交互式宿主的原始问题与追问关系写入现有问询记录并确定性归属调用；记录与执行分离，带不带原文时查数结果、权限裁决、口径、问询预算与用量指标口径都不变。

## 开工前置

1. Spec v1.2 终稿已确权；开发授权已获得（S3，委托人 2026-12-09）；§8 O1–O4 已闭合。
2. 委托人对 `0.45` 范围的取舍已纳入本条；开发授权（S2→S3）另行明示，范围取舍不代替授权；版本列车容量水位只作提醒。
3. 与 REQ-0219 约定共用的问询表新列、调用流水投影写入点（接入类别在此计算）与清理归属（REQ-0219 D3、D13）。
4. 记录改前基线：「性能对比口径」中的改前测程；问询预算既有回归用例在 `stable` 与 `legacy` 作用域、自动逃生开关两态下的结果。
5. 需测试基建授权的项（与运行代码授权分开申请）：上游请求观测（隔离栈记录 Lucy 发往 KTX 的请求体）、审计表与选表旅程时间字段回填与清理手动触发（与 REQ-0219 共用）、参与度与 begin 权限的运行时切换夹具、产品专项工具测程 runner。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 问询表加列：`capture_path`、`question_text`、截断、原始长度、清洗命中、隐私开关抑制、比较键、`prev_inquiry_id`、`prev_inquiry_no`、关系、`follow_up_of`、问询级接入类别；新增登记请求记录表（会话键、请求 ID、请求签名、结果问询、时间）；调用流水加调用级接入类别 | `webui/server/proxy/audit.ts` | 迁移单测（新旧库升级、只加列与新表、幂等） |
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
