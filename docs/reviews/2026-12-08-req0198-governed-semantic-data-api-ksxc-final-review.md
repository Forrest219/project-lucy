# REQ-0198 受治理语义数据 API Spec 套件 KSXC CLI 独立终审报告

**修订后可交终稿确权。**

| 元数据 | 内容 |
|---|---|
| 审阅对象 | [REQ-0198 需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md)、[Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md)（v0.3-draft）、[Plan](../plans/lucy-20261206-governed-semantic-data-api-plan.md)（v0.3-draft）及索引镜像 [docs/README.md](../README.md)、[docs/backlog/README.md](../backlog/README.md)、[docs/plans/README.md](../plans/README.md) |
| 审阅时基线 | 工作区未提交改动（含）；HEAD `8806f0b2`；审阅期间并行会话对 `docs/backlog/README.md`、`docs/releases/v0.45.0-scope.md` 的瞬时改动经复核后与本套件镜像内容一致 |
| 审阅性质 | 文档级独立审阅（KSXC CLI 独立终审员）；**本次≠终稿确权；≠开发授权** |
| 审阅日期 | 2026-12-08 |
| 审阅参照 | `docs/governance/DEVELOPMENT.md`（主路径可用性优先、终稿确权≠开发授权、交互合同门禁、落盘清单）；`docs/governance/vision.md` §1.2／§4／§5；REQ-0171 Spec（`lucy-20261202-control-data-plane-decoupling-spec.md`）；`webui/docs/07-mcp-auth-proxy-spec.md` §4.3／§4.5；飞轮路线图 v0.2（P1-Stretch／P2-0 与 `CertifiedQueryContract`）；交互合同门禁 Spec（`lucy-20261107-ui-interaction-contract-gate-spec.md` §4 文法） |
| 只读代码核验 | `webui/src/pages/admin/NewToken.tsx`、`Tokens.tsx`；`webui/server/proxy/audit.ts`、`lucy-query-normalization.ts`、`field-exposure.ts`、`authorization-barrier.ts`；`webui/src/app/App.tsx`（路由）；`webui/server/admin/tokens.ts`、`openapi-document.ts`（签发 API）；`webui/server/proxy/mcp-proxy.ts`（`lucy_query` schema）。**未改任何运行代码** |
| 门禁结果 | `node scripts/lint-spec-docs.mjs --file docs/specs/lucy-20261206-governed-semantic-data-api-spec.md` → pass；同命令对 Plan → pass（各报 `1034 baseline exemptions`，基线存量豁免非本套件新增违规） |
| 审阅结论 | **修订后可交终稿确权**（无阻塞项；2 项中等级别契约精度缺口应在 S2 终稿确权前修订，3 项低级别随 S2 冻结一并处理） |

## 一、发现总表

| ID | 严重度 | 位置 | 事实与问题 | 建议处置 |
|---|---|---|---|---|
| F1 | 中 | Spec §2.1 D3；SC-01；REQ 正文「期望方向」 | D3 写明 `POST /api/v1/data/query`「只接受 `connectionId`、`measures`、`dimensions`、`filters`、`order_by`、`limit`」。但现行 `lucy_query` 输入 schema（`webui/server/proxy/mcp-proxy.ts` `semanticQueryInputProperties`）还支持 `segments`（字符串数组语义分段）。三份文档均未提及 `segments`。Phase 1 承诺「等价 `lucy_query` 的无状态结构化语义查询」的同时静默裁掉该字段，既不在 Non-Goals、也不在 §7 待裁定清单，构成契约覆盖缺口：Python／Java 客户端按 catalog 语义建模分段查询时会被 `400 INVALID_QUERY_CONTRACT` 拒绝且无文档依据 | S2 终稿确权前二选一并写入 D3：① 把 `segments` 补入 D3 字段清单与 SC-01 等价场景；② 显式裁定 Phase 1 排除 `segments`，在 D3 边界、闭口层级「不在本条出口」与 §7 各记一条，并在 catalog 返回或成功页样例中说明该限制 |
| F2 | 中 | Spec §2.1 D2；交互合同「路由」；元素清单 E1–E24；Plan 浏览器验证 | D2 明确改动面含「Agent 详情 Token 列表复用同一标签」，Plan T1 改动范围亦含 `AgentDetail.tsx`；但交互合同「路由」只列 `/admin/tokens`、`/admin/tokens/new`、`/admin/agents/:userId/tokens/new` 三条，元素清单 E1–E24 与 Plan「浏览器验证」均未覆盖 `/admin/agents/:userId`（tokens Tab 内新增只读协议标签）。该 WebUI 用户可见面因此逃出交互合同与浏览器证据要求，与 DEVELOPMENT 落盘清单第 13／18 条的覆盖意图不符 | S2 终稿确权前：把 `/admin/agents/:userId`（tokens Tab）纳入交互合同「路由」并补对应状态／主动作／决定信息元素行（如 E25 起），Plan「浏览器验证」同步补该路由与编号；或在合同内显式声明该面复用 `/admin/tokens` 的元素并由既有编号等价覆盖（须写明等价理由） |
| F3 | 低 | Spec §2.1 D7；§2.3 错误码表；SC-09；受影响画像 P3 | D7 规定鉴权前粗限流的 429「按时间窗汇总计数，避免限流风暴放大 SQLite 写入」，但未指明汇总计数的落点（内存指标、诊断日志、独立表或既有导出）。SC-09 将「鉴权前限流按时间窗汇总计数」列为必做验收，P3 运维面承诺「限流拒绝按时间窗汇总计数」，而观察途径未闭环，验收时无处取证 | S2 冻结前指明汇总计数的存储或导出方式（如诊断日志行、指标端点或审计旁表），并写进 SC-09 取证口径 |
| F4 | 低 | Spec §6 SC-06 | SC-06 负载口径引用 REQ-0171 SC-01（`≥10` 并发 SSE、每 `2s` 新 `initialize`、`≥10 min`，数值一致），但 REQ-0171 SC-01 的门禁定义在完整 `target-3m` 数据档上；SC-06 只写「隔离 Docker `2C/2Gi`」，未点名数据夹具档。「口径」是否包含夹具存在解读空间，S2 冻结阈值时可能产生口径漂移 | S2 冻结 SC-06 阈值时一并点名数据夹具档（完整 `target-3m` 或显式声明的等价子集），与 REQ-0171 口径逐字对齐 |
| F5 | 低 | Plan 任务拆分表；飞轮路线图 §3 Sub-wave 3 | Plan 六项任务估时合计 `2.7–3.2` 人周，路线图 P1-Stretch 写「弹性目标（约 2.5–3 人周）」，上限超出约 0.2 人周。两份治理文档数值不一致，虽都在弹性容差内，但 0.45 开线排期时可能被当作两套口径引用 | 0.45 开线拉入范围视图时对齐一处（建议以 Plan 细拆为准回写路线图或在 Plan 注明与路线图区间的差异原因） |

无阻塞项。

## 二、逐项审查意见

### 1. 合同一致性（Phase 1 闭口 ↔ SC-01–SC-09 ↔ E1–E24 ↔ Plan 任务）

| 审查点 | 结论 | 依据 |
|---|---|---|
| Phase 1 闭口承诺与出口一致 | ✅ 一致 | 闭口层级「本条承诺」覆盖三端点、WebUI／管理 API 协议开通、列表只读标签、既有吊销、等价治理链（Token 鉴权、Role 索引 ACL、字段暴露门禁、`forced_filters`、撤销屏障、先持久后释放审计）、`meta` 信封与两层限流隔离；「本条出口」SC-01–SC-09 与 §6 表逐条对应 |
| Phase 2 正确外置 | ✅ 到位 | Spec 目标版本、修订记录、§5 表与 §5.1 输入约束（门禁强制、语义发布漂移默认停用、权限实时求值）均把 Phase 2 限定为「另立 Spec」；闭口层级「不在本条出口」列明 `/api/v1/data/endpoints/:id/run`；REQ 正文 Phase 2 标注「另立 Spec」并指向 §5.1；Plan 全文不覆盖 Phase 2；路线图 P2-0 归属一致 |
| SC ↔ Plan 任务映射 | ✅ 覆盖完整 | T1→SC-02/07，T2→SC-01/03/04/05，T3→SC-06，T4→SC-09，T5→SC-08，T6→SC-01–SC-09 + E1–E24 取证；SC-07 由 T1（快照同步、管理写可重试）与 T2（数据面适配器）共同承载，映射成立 |
| 估时与路线图 | ⚠️ 轻微出入 | 合计 2.7–3.2 人周 vs 路线图约 2.5–3 人周（见 F5） |
| 契约字段与 `lucy_query` 规范形 | ⚠️ 有缺口 | `order_by` 规范形、`source.measure` 前缀、拒 `orderBy` 别名与未声明字段均为显式从严契约且写明（自洽）；但 `segments` 静默缺失（见 F1）。`lucy-query-normalization.ts` 现状证实 MCP 侧 `orderBy`→`order_by` 归一化与「按规范形归一化后等价」口径可操作 |

### 2. 权限协议（Token `protocols`）

| 审查点 | 结论 | 依据 |
|---|---|---|
| 签发时设定、签发后不可修改 | ✅ 一致 | Spec §7 Q1「已裁定（2026-12-08，同日修订）」；D2 边界「不新增修改 Token 属性的接口，WebUI 不提供编辑协议控件」；SC-02「不存在修改已签发 Token `protocols` 的接口或 WebUI 控件」；E7「无编辑协议入口」；REQ 正文同口径 |
| WebUI 主路径 | ✅ 成立 | D2 详细规定 `/admin/tokens/new` 与 `/admin/agents/:userId/tokens/new` 签发表单「接入协议」多选（至少一项、默认仅 MCP、含不可修改说明）、凭据表只读列、成功页按协议切换样例；两条路由在 `App.tsx` 均已登记；`NewToken.tsx` 现状「生成 Token」唯一 primary（L496–500）与「我已保存，关闭」成功页 primary（L310–311／361–362）与 E14/E15 假设吻合 |
| 管理 API 等价 | ✅ 成立 | D2 管理 API `POST /api/admin/agents/{userId}/tokens` 新增可选 `protocols`；该路由在 `webui/server/admin/tokens.ts`（L695 起）与 `openapi-document.ts` 均实存，现有请求体（`label`、`expires_at/expires_in`、`includeClientConfigs`）与 E9「Agent、标签、过期时间」描述吻合，增量兼容 |
| 缺省 `mcp` | ✅ 成立 | D2「缺省视为 `["mcp"]`，不得静默为存量 Token 扩大 REST 暴露面」；伪代码 Step 2 `identity.protocols or ["mcp"]`；SC-02 存量 Token 调 Data API `403 PROTOCOL_FORBIDDEN` 且 MCP 不受影响；E6 缺省存量行显示为 MCP；第一性原理检查第 1 问回答完整 |
| 对称拒绝 | ✅ 成立 | D2「`protocols` 不含 `mcp` 的 Token 访问 `/mcp` 也按 MCP 既有鉴权失败形状拒绝」；SC-02「仅 `data_api` 的 Token 调用 `/mcp` 被拒」 |
| 字段保真（防配置写丢失） | ✅ 成立 | D2「续期与其他配置写路径在重写 Token 条目时必须保留 `protocols`」；SC-02 覆盖续期与 WebUI 编辑保存所属 Agent 后标签不变；Plan 风险「配置写丢字段风险」单列且指派 T1 审查所有写路径 |
| 命名与撞名规避 | ✅ 成立 | 属性挂 Token 不挂 Role（权限 vs 协议分离）有明确理由；弃用「通道」避免与 Role 级 Wiki／Skill 通道撞名；Terminology Compliance 同步登记 `protocols`／`接入协议` 中文主术语 |

### 3. 隔离与 SC（两层限流、争用观测、可证伪性、字段暴露门禁）

| 审查点 | 结论 | 依据 |
|---|---|---|
| 两层限流与独立并发池 | ✅ 成立 | D1 三层结构：① 鉴权前全局＋来源 IP 令牌桶（不按客户端声称身份分桶；`X-Forwarded-For` 仅在可信反代配置下采信）；② 鉴权后按 Token 分桶；③ 独立并发信号量默认不超过 KTX 查询并发容量一半（S2 冻结数值）。与伪代码 Step 1／3 一致 |
| KTX／源库／审计争用如实入合同 | ✅ 成立 | D1 边界「代理内并发池不能单独证明隔离，SC-06 须同时观测 KTX 队列深度、源库连接占用与审计写入延迟」；D7 审计写入与 MCP 共用 SQLite 写者；Plan 风险「单机资源争用风险」对应；SC-06 把三项观测列为必做记录项 |
| SC-06 可证伪性 | ✅ 基本成立 | 硬门槛具体：`≥10 min`、MCP 侧 `0` 非预期 502/503、`0` 非预期 SSE 断连、`0` 次 `>30s` 超时；API 侧 `429` 带 `Retry-After`；伪造前缀不消耗被冒用 Token 额度（可构造断言）。KTX／源库／审计退化幅度「S2 冻结阈值内」符合 §6 草案骨架定位（与 REQ-0171 先冻结再验收的路径一致）；夹具档需点名（F4） |
| 字段暴露门禁入 Policy Runtime | ✅ 成立 | 架构图 Policy 节点、§1.3 硬边界 1、D3 裁决、伪代码 Step 5（`evaluateByRoleIndexAndRewrite` 含字段暴露门禁）四处一致；`field-exposure.ts`（`FIELD_NOT_EXPOSED`、`UPSTREAM_SEMANTIC_TOOLS` 等）实存并在 `mcp-proxy.ts` 查询链路接线；SC-01 覆盖「字段暴露门禁隐藏字段」场景，SC-03/§2.3 覆盖其 `403 ACCESS_DENIED` 拒绝路径 |
| 审计与现有表结构一致性 | ✅ 成立 | `access_log` 现无 `channel` 列，「只新增 `channel` 列」与 `audit.ts` 的 `ensureColumn` additive 迁移模式一致；`auth_failure_log` 实存且现无 `channel`，401 落 `auth_failure_log` 与现状写入路径一致；T4 同时给两表加列并回填 `mcp` 与 SC-09 对应 |
| 撤权屏障复用 | ✅ 成立 | D5 复用 REQ-0171 与 07 号 Spec §4.5：准入读版本、转发前复核、写出前复核、整包 JSON 无流式输出；`authorization-barrier.ts` 现状（`narrowAuthorization`、`AUTHORIZATION_REVOKED_DETAIL`、在途切断）具备该机制；SC-05 与 REQ-0171 撤权语义逐字一致 |
| 上游会话代持复用 | ✅ 成立 | D6 缓存键 `(Agent id, Token hash, data_api)` 与 07 号 Spec §4.3 的 `(Agent id, Token hash, downstreamSessionId)` 机制同构（Data API 无下游会话 ID 的合法特化），会话上限与 TTL、断连取消均有约定 |

### 4. 交互合同

| 审查点 | 结论 | 依据 |
|---|---|---|
| 文法合规（机器门禁） | ✅ 通过 | 交互合同小节 9 字段齐全且顺序正确；状态 7 段、`部分` 以「不适用：」注记；基准页 `/admin/tokens` 属合法枚举；`主动作` 同时含 primary 与「不做」；术语含「本条新增」；台账「无新台账」；元素清单 E1–E24 连续递增、每路由 8 元素（首访／空／加载／错误／0 条／成功＋主动作＋决定信息）、路由段与合同路由一致、无 `class=`／DOM／px；交互评审六问句式逐字一致且值均为「未评」（S1 合规）。`lint:spec-docs` 通过 |
| 路由合法性 | ✅ 成立 | 三条路由均在 `webui/src/app/App.tsx` 登记（`/admin/tokens/new`、`/admin/agents/:userId/tokens/new`、`/admin/tokens` 列表页） |
| Plan 浏览器小节一致性 | ✅ 通过 | 4 行结构、路由整串与合同一致、视口 `1920×1080`、状态整串恰为 E1–E24 各一次、证据「未执行」 |
| 导航 IA 触发判定 | ✅ 未错误触发 | 变更均为页内表格列／标签／表单字段，属 DEVELOPMENT「一般不必」清单（表格列、页内元素），不增删一级分组、二级菜单项或页内分页 Tab；Spec 明确写「无需导航 IA 独立确认」且未提案导航变更 |
| 覆盖完整性 | ⚠️ 有缺口 | D2 命名的 Agent 详情 Token 列表改动面未被合同路由与元素清单覆盖（见 F2） |

### 5. 索引镜像

| 审查点 | 结论 | 依据 |
|---|---|---|
| 常青需求池阶段码镜像 | ✅ 一致 | `docs/backlog/README.md` REQ-0198 行「阶段」列为 `S1｜`（合法 `CODE｜` 形式），与 Spec/REQ 头部「阶段 S1」同码；镜像句含 v0.3-draft、Phase 1 限定、终稿未确权、未获开发授权、≠ 可上线 |
| plans 索引 | ✅ 一致 | `docs/plans/README.md` 行写 `S1｜v0.3-draft 草案（只覆盖 Phase 1）`，与 Plan 头部状态同码镜像 |
| docs 索引 | ✅ 一致 | `docs/README.md` 行写 `S1｜v0.3-draft 草案（只承诺 Phase 1；未终稿确权，未获开发授权）`，与 Spec 头部一致 |
| 版本范围视图 | ✅ 一致 | `docs/releases/v0.45.0-scope.md` 已列 `REQ-0198`＝`0.45-W3 Stretch`（HEAD 已含，本次工作区未改该文件；Spec 授权边界「不改 scope 文件」成立） |
| 测试台与勾连 | ✅ 合规缺省 | `docs/qa/uat/INDEX.md` 与 `e2e-ledger.md` 无 REQ-0198 行；S1 阶段无 UAT 主张，Plan 写明「正式立项后登记」，无差集缺口 |
| project-overview | ✅ 合规缺省 | 无 REQ-0198 行，按「没有索引行就不新造」处理 |

### 6. 门禁结果

| 审查点 | 结论 | 依据 |
|---|---|---|
| 单文件 lint | ✅ pass | Spec 与 Plan 各自 `node scripts/lint-spec-docs.mjs --file <path>` 通过（含 `status-vocab`、`status-funnel`、`interaction-contract`、`close-layer`、`metadata`、`pseudocode`、`term-shape`、`index` 等机器规则） |
| 状态行纪律 | ✅ 通过 | Spec/Plan 头部「阶段」恰为 `S1`；「状态」行无英文禁用状态词、含「未终稿确权，未获开发授权」（S1 允许）；未出现「终稿已确权／开发授权已获得／UAT PASS／可上线」越权表述 |
| 术语登记状态 | ✅ 自洽 | `webui/docs/00-product-terminology-standard.md` 尚未登记「语义数据 API／接入协议」，与 Spec「待 S2 终稿确权前登记」表述一致；本工作区对该术语标准的改动属 REQ-0213 词汇，与本套件无关、无冲突 |

## 三、画像、第一性原理、术语与非目标补充意见

- **受影响画像**：4 画像逐行判定，全部 `↑`／`＝`，无 `↓`；P2 治理方验收编号（SC-01/02/03/05/09）与协议开通能力对应准确；P3 运维方「限流拒绝按时间窗汇总计数」的观察途径待 F3 闭环。画像依据均可核对，符合 `user-personas.md` 模板。
- **第一性原理**：四问全部可答「是」且逃生具体——`403 PROTOCOL_FORBIDDEN` 的下一步是签发新 Token（写明提示要求）；`429` 带 `Retry-After`；截断给可执行缩小范围提示；纯 MCP 通道不受 API 限流连带影响。第 4 问用隔离夹具消解宿主／凭据缺席。约束触发与合法路径成交在 SC-02／SC-03／SC-05／SC-06（约束）与 SC-01／SC-02／SC-06／SC-08（成交）双覆盖。
- **术语**：`语义数据 API`／`接入协议` 主术语与禁用文案（`万能 SQL 接口`／`直连网关`／`通道`）已声明；`Named Semantic Endpoint` 明确由 Phase 2 Spec 登记；技术标识 `translate="no"` 要求保留。
- **Non-Goals**：REQ 正文与 Spec 闭口层级互镜像（Phase 2、申请审批、导航、SQL 透传、联邦 Join、分页游标、OLTP、多副本、KTX 源码、出包）；`segments` 缺口补登后（F1）即闭环。

## 四、阻塞项修订出口

无阻塞项。两项中等级别发现（F1、F2）不阻塞本轮文档级审阅结论，但构成 S2 终稿确权前的必改项；修订出口如下：

- **F1**：在 Spec D3 增补 `segments` 至字段清单并把分段场景写入 SC-01；或在 D3 边界、闭口层级「不在本条出口」与 §7 显式登记「Phase 1 排除 `segments`」的裁定，并在 catalog 返回或成功页样例说明该限制。修订后同步核对 REQ 正文「期望方向」是否需要同句补记。
- **F2**：将 `/admin/agents/:userId`（tokens Tab）纳入交互合同「路由」并新增元素行（E25 起连续编号），Plan「浏览器验证」的路由与状态整串同步扩充；或在合同内写明该面由 `/admin/tokens` 元素等价覆盖并给出等价理由（两种出口任选其一，均须保持元素清单文法合规并复跑 `lint:spec-docs`）。

## 五、声明

- 权威文本仍为 `docs/specs/lucy-20261206-governed-semantic-data-api-spec.md` 与 `docs/plans/lucy-20261206-governed-semantic-data-api-plan.md` 的 **v0.3-draft（S1）**；本报告不构成权威文本。
- 本次审阅**未修改**任何运行代码与 Spec／Plan／REQ／索引文件，仅新增本报告。
- 本次**未执行** UAT，未主张任何 UAT PASS。
- 本次审阅**≠终稿确权**，**≠开发授权**；阶段仍为 S1，进入 S2 终稿确权与开发授权须按 `docs/governance/DEVELOPMENT.md` 漏斗另行完成。
