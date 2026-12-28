# 受治理语义数据 API（Governed Semantic Data API）实施计划（0.46 核心功能）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 受治理语义数据 API（Governed Semantic Data API）实施计划 |
| 文档类型 / 版本 | 实施 Plan／v1.3 |
| 撰写日期 / 目标版本 | 2026-12-06（v0.3／v0.4 修订：2026-12-08；v1.0 S2 终稿确权：2026-12-25）／本 Plan 只覆盖 Phase 1：`v0.46.0`（核心功能，2026-12-28 自 `v0.45.0` 推迟）；Phase 2 随 `v0.50.0` 另立 Spec 与 Plan |
| 稳定 ID | REQ-0198（[需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md)） |
| 状态 | S2｜v1.3 经 [KSXC 三轮复审](../reviews/2026-12-29-req0198-ksxc-adversarial-review.md)定稿，设计冻结。[v1.2 终审](../reviews/2026-12-29-req0198-jtbd-review.md)仅覆盖原版。UAT：NOT RUN。 |
| 授权边界 | 2026-12-29 委托人批准 Phase 1 同时纳入无度量明细查询和受控游标分页，同日授权按 LUS-003 修订合同与验收设计，未获 S3 开发授权。 |
| 夹具档／复用 | 默认 lean 小批量自建。SC-06 使用 target-3m，先 check 并复用已有 named volume，资源不足不重灌。 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §1、§3 · [配对 Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · 治理面 §5 · AR-02 · AR-03 · AR-05 · ADJ-004 · ADJ-005 |
| 设计章节 | [表格](../../webui/docs/design-system/11-components-data-grid.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) · [布局](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 验收 | 对齐配对 Spec §6 `SC-01`–`SC-16`（含 §7 Q4 冻结的初始配额与 SC-06 退化 ≤ 20% 门槛）；交互合同 E1–E32 浏览器验证（`1920×1080`） |
| 配对 Spec | [Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md) v1.3 |

## 修订记录

- `v1.3`（2026-12-29）按委托人要求经 KSXC CLI 对抗性评审，补足定义与批次绑定、渠道独立复核和 F6 代表性分页任务。仅设计与验收修订，未授权运行实现。

- `v1.2`（2026-12-29）按 [LUS-003](../stories/LUS-003-programmatic-data-consumption.md) 补齐授权目录续查、字段角色与日报停止和恢复条件，新增 SC-15、SC-16。对应[验收套件](../qa/uat/suites/rest-semantic-api/suite.md) A01–A08。保留三端点、Q1–Q4、键型、实时读取边界与纯 MCP。

- `v1.1`（2026-12-29）：两项均为 Phase 1 必验能力。修订 D3、D4、§2.4、SC-01／03／04 及 SC-10–14，保留协议签发路径与配额。同日委托人将 Phase 1 由 0.46 弹性目标调整为核心功能，技术合同不变。v1.1 独立增量终审通过，原终审仅覆盖 v1.0。

- `v1.0`（2026-12-25）：随配对 Spec 升级至 S2 终稿确权（见[S2 增量终审记录](../reviews/2026-12-25-req0198-s2-incremental-review.md)），同步记录新术语登记、Q2–Q4 闭环冻结与交互评审 Q1–Q6 通过；设计冻结，待 S3 开发授权。
- `v0.4-draft`（2026-12-08）：随 Spec v0.4-draft 同步修订（吸收 KSXC 终审 F1–F5 与二次交叉审阅 N1–N4；仍为 S1，≠ 终稿确权，≠ 开发授权）：① T1 补 `AgentDetail.tsx` 行内「最近 MCP 访问」改为协议中性文案，浏览器验证扩充 `/admin/agents/:userId` 与 E25–E32；② T2 补 `segments` 支持、严格子集校验与分端点信封（`/openapi.json` 豁免 `meta`）；③ T4 取消存量历史行全表回填（改为 additive 列 + 读路径 `COALESCE`），补 `inferred_turns` 与 MCP-only 监控隔离，并落定鉴权前粗限流 429 汇总日志与指标端点；④ 验收补齐 `target-3m` 数据夹具档；任务表合计修正为 `3.2` 人周并注明与路线图弹性区间差异。
- `v0.3-draft`（2026-12-08）：随 Spec v0.3 交叉审阅修订。范围收窄为 Phase 1；补任务拆分、改动范围与估时；验收对齐 SC-01–SC-09；完成定义改按 Phase 1 计；终稿确权口径改为仓库定义；风险补充审计写入争用、伪造身份片段耗尽额度、配置写丢失 `protocols` 字段。同日随 Spec §7 Q1 初裁，T1 改为签发时设定 `protocols`。同日 Q1 修订为 WebUI 主路径：T1 含签发页协议多选与列表只读标签；浏览器验证改为触发态四行式。同日委托人批准本优化套件并交 KSXC CLI 独立审阅（仍为 S1；≠ 终稿确权；≠ 开发授权）。
- `v0.2-draft`（2026-12-06）：对齐飞轮路线图 v0.2 分波。

## 目标

沿用[配对 Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md) 的产品取舍与架构边界，权限与分页范围按 §2.4、验收按 §6。

在 0.40 单机控制面／数据面隔离底座（REQ-0171）之上，以最小架构债务挂出与 MCP 平级的只读 REST 语义数据接口（Phase 1），同时确保零逆向升级、不改 KTX 上游、不拖垮 MCP 在线问数主路径。治理方经 WebUI Token 凭据页选择接入协议签发凭据。Phase 2（固化语义端点）不在本 Plan 内，其输入约束见 Spec §5.1。

## 开工前置

1. **0.40 核心底座就位**：REQ-0171（控制面／数据面隔离、Role 索引求值、SQLite WAL 权威存储、UDS 连续代次同步）及 0.40 五道闸完成。
2. **版本与资源**：2026-12-29 委托人批准 Phase 1 纳入 0.46 核心及发版阻断项。开线前按[REST Semantic API 排期议题](../roadmap/lucy-20261229-rest-semantic-api-roadmap.md)复核前置与容量。v1.0 的 3.2 人周和路线图原估算不包含此次增量。若容量不足，提交范围和排期复核，不自行拆掉任一能力或顺延至 0.50。
3. **基线复核**：Q1–Q4、术语与 E1–E32 沿用 v1.0。核对当前架构裁定、数据面部署、KTX 实际行上限、目录主键证据、过滤与排序能力。受控分页不能以所有来源均不支持通过验收。
4. **授权边界**：v1.1 原终审不代替本轮复审。以下任务和实机验证均待另获 S3 开发授权。

## 任务拆分（Phase 1，原估 5.3 人周，T9 增量待核）

改动范围为指示性，以开工时的代码现状为准。

| # | 任务 | 指示性改动范围 | 估时 | 对应 SC |
|---|---|---|---|---|
| T1 | Token `protocols`：数据模型、缺省 `["mcp"]`、快照同步；签发 API 可选 `protocols`；`/mcp` 拒绝不含 `mcp` 的 Token；续期与配置写保真；WebUI 签发页「接入协议」多选、`/admin/tokens` 与 `AgentDetail` tokens Tab 只读标签（含将「最近 MCP 访问」改为协议中性「最近访问」）、成功页按协议展示样例；管理 API OpenAPI 与命令样例 | `webui/server/security/`、`webui/server/proxy/acl.ts`、`webui/server/admin/`、`webui/src/pages/admin/NewToken.tsx`、`Tokens.tsx`、`AgentDetail.tsx` | 0.7 人周 | SC-02、SC-07 |
| T2 | Data API 适配器：路由挂载、严格 schema（含 `segments`，拒 `{ expr }`／裸字符串 `filters`／指标缺少非空 `measures`）、目录浏览和单源字段发现分别校验目录与定义授权，分页提示另验查询权。catalog／query 复用 Policy Runtime 与字段暴露门禁、上游会话复用 §4.3 代持（`data_api` 默认会话、上限与 TTL）、断连取消、分端点响应与 `meta` 信封（`/openapi.json` 豁免 `meta`）、错误码表、CORS 关闭 | `webui/server/proxy/` 下新增 Data API 适配模块，复用 `lucy-query-normalization.ts`、`field-exposure.ts` | 1.0 人周 | SC-01、SC-03、SC-04、SC-05 |
| T3 | 两层限流与独立并发池：鉴权前全局与来源 IP 粗限流（1 分钟窗汇总日志 `[lucy-data-api-throttle]` + 指标端点计数）、可信反向代理配置、按 Token 分桶、并发上限按 KTX 容量封顶、`Retry-After` | 数据面进程配置与适配模块 | 0.3 人周 | SC-06、SC-09 |
| T4 | 审计与监控隔离：`access_log`（叠加 `endpoint_id='data-api-http'`）与 `auth_failure_log` 纯 additive 新增 `channel` 列（禁止全表回填，读路径 `COALESCE` 归类）；`inferred_turns` 重建与 MCP-only 调用监控默认视图排除 `data_api`；审计查询与导出支持按通道过滤 | `webui/server/proxy/audit.ts`、`ingress-registry.ts` 及审计查询导出 | 0.3 人周 | SC-09 |
| T5 | OpenAPI 3.1 由运行时 schema 生成、仓库内产物与漂移测试；Python 轻客户端（≤300 行）与 Java 生成 DTO 加薄封装，双端显式分页、重试与过期重开 | OpenAPI 生成脚本、客户端示例目录（开工时定位） | 0.6 人周 | SC-08、SC-14 |
| T6 | 隔离 Docker 验收 + WebUI 浏览器验证：权限等价（含 `segments`）、撤权、过载隔离（`target-3m` 口径）；按交互合同 E1–E32 取证；按已登记套件留证 | `scripts/uat/`、`docs/qa/uat/`、`docs/reviews/` 或 `docs/ui-ux-feedback/` | 0.9 人周 | SC-01–SC-16 |
| T7 | 接入显式明细模式，复用 `published-plain-mysql-detail` 与语义执行路径，验证技术计数与折叠拒绝、单源粒度、字段权限、分段、行策略、投影与单次截断披露。保持指标默认分支和 MCP 行为 | `webui/server/proxy/` 现有明细与 `row-cap` 适配逻辑、Data API 校验 | 0.4 人周 | SC-03、04、10 |
| T8 | 受控游标与逐页验证。加载部署只读稳定键声明、核对有效期及已发布与物理主键，声明撤回重启失效，实现资格检查、单键升序、谓词交集、预读、游标认证与版本绑定，补齐撤权与审计失败、内存和限流处置 | Data API 适配器、代理策略与审计边界，禁止改 KTX | 1.1 人周 | SC-05、06、09、11–14 |
| T9 | 按 §2.4 补目录列表续查、字段角色、口径说明、生效版本和分段，扩展双端首查及独立示例作业。依 Spec §6 匹配封存批次的可信凭证和独立渠道控制数，模拟交付，验证同版本改定义被拒、扩权重开及中途两类 422 分别弃批，含 F4 页间物理键失配后重新核验。不可恢复故障时丢弃临时批次，保留最后可信日期 | T2 适配器、T5 契约与样例、T6 场景验收 | 待复估 | SC-01、04、08、15、16 |

### 以用户任务安排复验

1. 设计复核时，产品与源负责人按[夹具与样本](../qa/uat/suites/rest-semantic-api/fixtures.md)登记目标业务问题、授权、键型、行数、完成时限、完整性来源与现行 MCP 成本。缺样本写待证。开线前核算 T9，不能沿用原总量承诺交期。
2. 获授权后先随 T1–T4 验 A01、A02 的协议和权限部分，预先冻结业务问题和预期输出，执行者不接触底表答案。再随 T7、T8 验 A03–A05 的服务端行为，分别记单次成功和分页资格。T9 贯穿 T2、T5、T6，随双语言和隔离环境复验 A01–A08。
3. 评审原始失败与恢复结果，分列协议正确性、业务可交付性、接入成本。目标任务全部被拒、仍依赖手写边界或无法核对批次时退回产品复核。新键型、快照与外部调度另作取舍，不得放宽权限换取成功。

**顺序与退出条件。** T1–T4 先验证默认 MCP、指标等价及配额。T7 验单次真明细，T8 再验分页并复查 T3／T4。T5 按最终 schema 生成双端示例，T6 汇总。任一阶段若须放宽权限、增加 KTX 上限或改变 MCP 工具语义才能继续，停止该路径并回评，不能以返回拒绝替代正例。回退时停用 Data API 入口，保留既有 MCP 权限、协议限制和审计记录，旧游标不得跨重启复用。

## 验收

| 验证批次 | 方法与证据 | 对应验收 |
|---|---|---|
| 契约与边界 | 同一份 schema 正反样本及生成漂移测试。固定时钟检查到期前、到期时、重复续读。故障注入覆盖预读异常、审计失败、写出前撤权 | SC-03–05、12–14 |
| 授权与行对账 | lean 隔离 MySQL demo，构造可信整型单键、复合粒度和无可信粒度三组，复放 REQ-0267 两列／五列 12 行反例，含目录与定义分权、拼权拒绝、键声明撤回、跨租户、重复投影、稀疏键与隐藏列。使用同一双协议 Token、独立 SQL 基准和纯 MCP。按 Spec 数量核对列、逐页键序、重复与缺失，另验变更中的源并保留失效后重开结果 | SC-01、02、10–13 |
| 双语言与回归 | 两端与 MCP 手动分片对照自编边界数和恢复步骤。Python、Java 分别记录首／续／末页行数、请求 ID、错误码、脱敏审计及退避。沿用 [REQ-0237 固定视图](../specs/lucy-20261210-hive-partition-complete-detail-retrieval-spec.md) 专用夹具回归 MCP 取全，不把其快照承诺移植到 REST | SC-07–09、14 |


- 先以 lean 跑 Day-0，覆盖协议签发、一次指标、真明细、两页续取、撤权、合法恢复及纯 MCP。再以自动化与隔离 Docker 逐条覆盖配对 Spec §6 `SC-01`–`SC-16`。
- `2C/2Gi` 隔离 Docker 与完整 `target-3m` 数据夹具档下按 REQ-0171 SC-01 口径并行运行 MCP 负载与 Data API 指标、明细及持续续页超配额压测，验证 MCP 主路径零非预期 `502/503`、零非预期 SSE 断连、零 `>30s` 超时，并记录 KTX 队列深度、源库连接占用与 MCP 审计写入延迟。执行 Spec Q4 的 ≤20% 门槛，源库占用另列。按共享鉴权、调度和审计高风险执行受影响场景的专项 [MIP 分级验收](../governance/spec-and-ledger-governance.md)，保留同环境无 API 基线、首败及复跑。
- WebUI 浏览器验证覆盖交互合同 E1–E32（见下节），真实前台操作即时计时与 API 耗时分列。
- [测试台](../qa/uat/INDEX.md)和[三台账](../governance/e2e-ledger.md)登记设计。获授权实测后按原判、恢复与遗留问题更新，未跑不得记通过。

## 浏览器验证

- 路由：/admin/tokens、/admin/tokens/new、/admin/agents/:userId/tokens/new、/admin/agents/:userId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32
- 证据：未执行

## 完成定义

- A04 的 F6 至少一项来源明确的代表性多页任务须在业务时限与游标期限内逐键对账成功。A05 的 DETAIL_UNAVAILABLE、PAGINATION_UNSUPPORTED 两种续页拒绝及恢复由双端分别留证。无样本记阻塞，全部失败回产品复审。A01–02 须区分同名口径并识别漂移，A06 另用授权上游凭证验证真零、缺批和渠道互换。

- Phase 1 的 `SC-01`–`SC-16` 在隔离 Docker 实机验证通过，Python／Java 轻客户端冒烟绿灯，且交互合同浏览器证据覆盖 E1–E32。
- 权限回归集与 MCP 主路径回归无退化；默认仅 MCP 的 WebUI 签发路径行为与现状一致。
- 本条功能合同收口不表示可上线。

## 风险

- 动态源逐页读可能错过旧键新增行。客户端须展示一致性范围，不能对外宣称完整快照。若源无法证明稳定单键或实际执行层静默截断，禁止开放该范围分页，保留单次明细。
- 游标到期或进程重启要求重开。失效后重开必须丢弃旧批临时结果和进度。仅同一遍历内的同页重试按稳定键防止重复接收，禁止跨批拼接。

- **定位漂移风险**：若后续需求试图引入原生 SQL 透传、跨源 Join、跨页快照全量导出或高并发 OLTP 缓存，会触发逆向升级；须以 Spec §1.3 四条硬边界拦截。
- **单机资源争用风险**：代理内独立并发池不能单独隔离 KTX 单进程队列、源库连接与 SQLite 审计写入；须在 SC-06 中实测并收紧默认并发与行上限，必要时关联 REQ-0139 多副本演进。
- **额度冒用风险**：若限流在鉴权前按客户端提供的身份片段分桶，攻击者可耗尽他人额度；须坚持鉴权前只按全局与来源 IP 限流（Spec D1）。
- **存量 Token 暴露面扩大风险**：必须坚持 `protocols` 缺省为 `["mcp"]`，且签发后不可修改；WebUI 默认勾选仅 MCP。
- **配置写丢字段风险**：续期、WebUI 或其他配置写路径若整体覆写 Token 条目，会静默丢失 `protocols`，导致第三方系统突然被拒；T1 须审查所有写路径，SC-02 覆盖。
- **成功页误导风险**：仅 `data_api` 的 Token 若仍展示 MCP 客户端片段，会诱导不可用配置；成功页须按协议切换样例（SC-02／E14／E22）。
