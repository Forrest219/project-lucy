# 单机控制面与数据面隔离、按角色索引求值与存储收敛 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 单机控制面与数据面隔离、按角色索引求值与存储收敛 |
| 文档类型 | Spec（功能合同） |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | 2026-12-02 架构复盘、v0.1 独立评审与 v0.2 独立复审；[REQ-0143](lucy-20261201-authorization-write-liveness-spec.md) v1.0；[REQ-0161](lucy-20261202-lucy-config-control-plane-role-spec.md) **v0.5 §5.2.1**；[P1-78](lucy-20261123-mcp-inquiry-performance-baseline-spec.md) v1.0；[规模基线](../qa/uat/scale-baseline.md)；[REQ-0134](../backlog/entries/REQ-0134-control-plane-domain-locks-and-ktx-bluegreen.md)；[REQ-0139](../backlog/entries/REQ-0139-state-externalization-and-multi-replica-ha.md)；[503 事故复盘](../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md)；v1.1：[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) v1.0、Codex CLI 复审 r14（2026-12-09） |
| 适用范围 | 单机故障隔离一期功能合同，附企业级容量目标与 REQ-0139 分阶段验收预案。v1.1 起由 `lucy-v0.41` 承接（G-DAY0、CDP-06／07 已在 v0.41 实跑）；授权边界原文不改，v0.41 线的开发授权以委托人另发为准 |
| 输出位置 | docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md |
| 稳定 ID | REQ-0171 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（scoped：§5／§6 监督器与辅助进程合同；[收口记录](../reviews/2026-12-10-req0171-s5-closure-record.md)；证据挂 RWD [2026-12-10-w1a-s5](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-10-w1a-s5/report.md)）。I-171-CAT 随 RWD-FUP-04 延后；CDP 整包套件 INDEX 仍记既有 FAIL 分项，不以本 scoped 代替。 |
| 收口范围 | §5／§6（监督器连续采样／drain 不计熔断／辅助进程串行化与同窗零替换复验）；不含 I-171-CAT 与 CDP 其余用例 |
| 授权边界 | 委托人已授权在 `lucy-v0.40` 独立 worktree 实施 REQ-0171，使用本机 KSXC 分任务开发并逐项审查。企业级多副本按 REQ-0139 独立立项与授权。v1.1 W1c：委托人 2026-12-09 授权在 `lucy-v0.41` 当前工作树实施 I-171-CAT，逐单元独立代码审查，Docker 重建与验证统一后置。 |
| 配对计划 | [Plan](../plans/lucy-20261202-control-data-plane-decoupling-plan.md) |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-C |
| 本次文档授权 | 2026-12-12 委托人批准 P0／P1 Spec 套件优化；仅设计与 CR，不实现、不构建镜像、不执行 UAT；原阶段、历史证据与独立授权保持 |

## 修订记录

- 修订（2026-12-09 晚，委托人授权「基于最新测试更新 Spec／套件」；不改阶段与状态行；**不授权改运行时代码**）。依据 [W1a v1.1 KScc 跑次](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-09-w1a-v11/report.md) 与同日进程级实测（控制面树 1 秒／进程 RSS）：登记 §5 监督器合同与实现缺口、§6 后台辅助进程串行化与暂停／替换事件 `procBreakdown` 观测合同；阈值 576／640 MiB 不变。修复与验收归 REQ-0173 后续项 **RWD-FUP-07**（另待开发授权）。
- v1.1（2026-12-09，D5；不改阶段与状态行，不授权开发）。依据[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) v1.0（Codex CLI 复审 r14 `READY WITH NITS`）对齐：资源档口径（`2C/4Gi` 为测试台通用门禁档，本 Spec 特指 `2C/2Gi` 的历史合同分项独立判定）；§1 加数据面零扫盘与 split 读路由登记；§2 加接口增量 I-171-CAT；§5 加监督器替换策略，原 REQ-0143 熔断并入；新增 §6 统一准入、§7 重型读预算与协作中止、§8 数据面分道准入、§9 后台软门与写尾静默窗，逐字承接 REQ-0213 SC-03、SC-02、SC-06、SC-12；SC-01、SC-04 同步；新增 SC-10 至 SC-15；D171-07、D171-06 正文已由 REQ-0173 SC-09、SC-10 取代，本 Spec 保留判定指针。
- 修订（2026-12-07，委托人已明示确权 B2；不改本 Spec 阶段与状态行）。承接 [REQ-0213](../backlog/entries/REQ-0213-high-pressure-hardening.md) 的 `SC-07`、`SC-08`，新增「高压加固补充合同（D171-07／D171-06）」一节。
- v1.0／TB-D2（2026-12-03）。Batch 4：共同提交边界与 SC-05 不再按「仅 Wave-1／W-A」单独判首次；消费 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 三组统一预期（含扩权不重复整钥吊销、失权重授与恢复围栏）。不升阶段；≠ G-DOC-B1。
- v1.0（2026-12-02）。Codex CLI 独立终审通过，按同一候选正文确权为 S2。
- v1.0-rc1（2026-12-02）。登记 REQ-0171。冻结 SQLite 权威存储与按需 YAML 投影、Unix Domain Socket IPC 和 Go 静态监督器。补齐控制面资源预算、高压分母、保护确认与下游排空的超时及恢复边界。
- v0.5（2026-12-02）。按委托人给定的活跃 Agent 水位与 20–30 秒平均在途时间，增加企业级容量目标和分阶段验收预案。将单机 SC-09 的 WebUI 故障隔离和高压有效吞吐 `≥90%` 门槛带到企业级负载档。
- v0.4（2026-12-02）。委托人批准增加 SC-09。常态与 WebUI 故障按相同并发档配对，分别测定并发水位。控制面持续高压时，MCP 按时返回正确结果的吞吐须达到健康对照的 90%。
- v0.3（2026-12-02）。按 v0.2 独立复审闭合三项授权一致性 P0、一项双回执／回退 P1 及性能硬门槛：
  1. 修正收窄保护生命周期：先认领 `operationId` 并复核幂等、对象底稿、提交者权限与依赖代次，再安装保护；明确确认未提交时仅释放本操作保护、结果不明时保留保护并进入恢复、切换成功后须待受影响旧流取消或退出再释放保护；
  2. 修正跨进程增量同步缺口：增量消息必须携带基准代次 `baseRev`，遇缺口（`baseRev != currentRev`）强制从权威源补齐连续变更或重建同代次完整快照与保护，完整应用后才确认激活；
  3. 明确跨对象共同提交校验边界：覆盖多角色并发移除同一权限导致的净撤权，以及 REQ-0161 §5.2／§5.2.1 首次授予控制面写权限与普通 Token 签发的并发竞争（历史用语「W-A」；现按通用写权谓词）；
  4. 补齐 `persisted=true, runtimeAck=false` 与「写者已提交、转发回包丢失」的核对／恢复合同，以及 SQLite 回退对已吊销 Token、未完成保护与操作回执的前置条件；
  5. 将 SC-01、SC-02 转为可判定的通过／失败门槛（引用完整 `target-3m` 基线、P1-78 D8 相对退化阈值与 §5.1 绝对预算、保存收敛／激活／恢复时限及故障注入负载强度）。
- v0.2（2026-12-02）。按独立评审修订定位与合同：明确一期定位为「单机故障隔离」，诚实界定容器资源争用与 KTX 单点边界；补齐跨进程撤权受理前保护与双回执；补齐 7879 纯 MCP 配置转发与依赖代次绑定；改写复杂度承诺为角色编译去重不变式；SQLite WAL 改为事务外编译、事务内短提交并补迁移回滚；补齐治理页交互合同与 Day-0 浏览器验证。
- v0.1（2026-12-02）。初稿。提出单容器三进程解耦、按角色索引求值、SQLite WAL 权威存储与结构化监督器方向。

## 背景与定位边界

[503 事故复盘](../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md)与现网日志已证实：宽角色保存占满共享事件循环，会导致 WebUI 治理页与 MCP 在线问数同时失败，而健康检查仍返回 200。

本条定位为**单机故障隔离一期方案**，目标是切断「控制面重负载／编译／重启 → 拖死 MCP 数据面」的故障传播路径，并消除宽角色修改按引用 Agent 数重复编译的线性放大。

必须诚实声明本条的物理边界：

- 即使本条全部验收通过，证明的仍是**单机／单容器内的故障隔离与写读性能改进**；
- 同容器内的 CPU／内存资源争用、语义发布锁争用（归 REQ-0134）与 KTX 执行引擎单点仍然存在；
- 本文的企业级容量目标用于单机容量摸高，并作为 [REQ-0139](../backlog/entries/REQ-0139-state-externalization-and-multi-replica-ha.md) 的决策和后续验收输入。多副本水平吞吐与跨副本故障接管归 REQ-0139，其触发门槛以需求台正文为准。

## 企业级容量目标

日常按 **200+ 活跃 Agent** 规划，以 **200** 作为常态验收起点。高峰按 **300–500 活跃 Agent** 规划，分别验收下界和上界。活跃 Agent 指观测窗内按业务节奏发起问数的独立身份。一个在途问数从发起计到终态，可经过多次 MCP 工具调用。

暂按**每个活跃 Agent 平均每 30 秒发起一笔问数**、**平均在途 20–30 秒**估算。发起量＝活跃 Agent 数 × 2 笔/分钟，平均在途量＝每秒发起量 × 平均在途秒数，取整如下。

| 负载档 | 活跃 Agent | 计划发起量 | 估算平均在途问数 | 初始有效观察窗 |
|---|---:|---:|---:|---:|
| 日常 | 200 | 400 笔/分钟 | 133–200 路 | ≥30 分钟 |
| 高峰下界 | 300 | 600 笔/分钟 | 200–300 路 | ≥30 分钟 |
| 高峰上界 | 500 | 1,000 笔/分钟 | 333–500 路 | ≥10 分钟 |

发问节奏是初始测算假设，以实际业务样本校准并记录。20–30 秒用于问数在途定容，各题型通过线仍引用 [P1-78 §5](lucy-20261123-mcp-inquiry-performance-baseline-spec.md#5-首版绝对预算设计值待实测冻结)。端到端问数、MCP 工具占用以及 KTX／源库执行分别计时。表中的平均在途问数用于规划，真实瞬时峰值、每连接占用及资源上限以跑次为准。

## 与既有合同的边界及退场原则

- **与 REQ-0143（0.35 止血）**：本条面向下一期迭代，不替代 REQ-0143 在当前版本的交付。**所有旧保护机制必须在新替代方案通过故障注入验收之后才可退场**，禁止先删旧保护再建新通道。
- **与 REQ-0161（纯 MCP 控制面配置）**：保持 `7879` 端口、既有 MCP 客户端与 Token 用法不变；纯 MCP 配置写工具转交唯一控制面写者执行，并严格继承 REQ-0161 §5.2 共同提交窗口与 [§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 通用写权转换谓词（禁止再按「仅 Wave-1」单独判首次；扩权／失权重授／恢复围栏同节）。
- **与 REQ-0134（语义域锁与 KTX 蓝绿）**：本条将权限域（`access`）迁出全局 `publish-coordinator` 文件锁，同时把目录／启用表／模板的已确认代次显式绑定到策略快照；语义域内部增量发布与 KTX 蓝绿切换仍归 REQ-0134。
- **与 REQ-0141（自愈归因与诊断）**：保持 REQ-0141 第 4 条（本地拥塞不触发 KTX 重载）与第 5 条（`.ktx-ui/causal-diagnostics.jsonl` 格式与保留期）。
- **与权限代数合同（Spec 98/99/100、REQ-0142/0147）**：严禁改变任何权限裁决语义（能力元组、多角色行策略 `OR`、Agent 行限制 `AND`、全库清单门禁与字段暴露裁决必须与现行行为逐条等价）。

## 闭口层级

- 层级：功能合同
- 本条承诺：在单容器 2C/2Gi 规模档下，切断控制面重负载或重启对在线 MCP 业务问数的故障传播；消除宽角色保存按引用 Agent 数重复编译的线性放大；在跨进程拆分与 SQLite WAL 存储收敛下保持受理起撤权保护、跨对象提交一致、连续代次同步、纯 MCP 配置转发可用、事务短提交与可安全回退。
- 本条出口：SC-01 至 SC-09 在本机隔离 Docker 规模档（完整 `target-3m`、`2C/2Gi` 门禁，另附 `4C/8Gi` 容量摸高）有完整跑次，满足全部性能与故障注入硬门槛，含 Day-0 前台浏览器与同窗纯 MCP 验证，且与现行权限裁决回归集 100% 等价。分别报告常态与 WebUI 故障／高压时的最高达标并发档和有效吞吐。v1.1 新增 SC-10 至 SC-15 同属本条出口，按统一架构合同 §10 的波次门禁独立判定，门禁前记 `BLOCKED`，不以既有 SC 代替。资源档按「验收标准」中的资源档口径分列判定。
- 不在本条出口：多副本水平扩展与跨主机故障接管（归 REQ-0139）、PostgreSQL 外置、KTX 源码修改与 KTX 蓝绿（归 REQ-0134）、WebUI 导航或布局改版、客户现场存量实例升级实施。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 控制面编译、目录扫描或 WebUI 重启拖慢甚至中断 MCP 问数 | 数据面独立进程运行；控制面高负载或重启期间已授权 MCP 业务问数继续成交；撤权从受理起受保护且不因提交失败残留误拒 | ↑ | SC-01、SC-02、SC-04、SC-09 | — |
| P2 治理方 | 宽角色保存慢、与语义导入互相阻塞、列表偶发陈旧降级；纯 MCP 配置与问数同进程相互牵连 | 宽角色编译次数与引用 Agent 数解耦，保存与列表读取显著提速；权限写不与语义导入争用全局锁；纯 MCP 配置支持幂等核对并在控制面异常时给出明确重试路径 | ↑ | SC-02、SC-03、SC-06 | — |
| P3 运维方 | 单进程故障域混杂，Bash 监管难以单测，升级与故障恢复链路长 | 三进程故障域单机隔离，双端就绪独立可观测，结构化监督器可单测，存储迁移与回退具备明确安全前置条件 | ↑ | SC-01、SC-07、SC-08 | — |
| P4 管理层 | 概览与审计口径受写入期延迟或恢复态干扰 | 审计与配置变更在单事务内原子落库，口径保持既有产品合同 | ＝ | SC-06、SC-07 | — |

无 `↓` 项。

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 数据面（7879）不直接写配置、不做全量目录扫描，配置写统一转交唯一控制面写者 | 控制面故障时，在线业务问数继续成交；纯 MCP 配置调用返回明确可重试错误，并可凭原幂等键核对已提交结果 |
| 跨进程撤权须先认领操作 ID 并复核底稿，再建保护；确认未提交只释放本操作保护，切换后待受影响旧流退出再释放 | 通知丢失、漏代次或提交后退出都不会放行旧权限；提交冲突或失败不会残留保护误拒合法查询 |
| 权限权威存储迁入 SQLite WAL 且事务外编译、事务内按共同提交边界做短提交 | 读不阻塞写、写不阻塞读；跨对象并发不会产生未受保护的净撤权或绕过 [0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 写权转换／吊销规则；回退有明确状态承接前置条件 |

## 目标架构与功能合同

### 1. 单机三进程拓扑与纯 MCP 配置转发

单容器内由结构化监督器（PID 1）独立托管三个子进程，但对外端口、客户端配置与 Token 用法完全兼容：

| 进程 | 端口 | 职责 | 故障域与边界 |
|---|---|---|---|
| `ktx-daemon` | `127.0.0.1:7878` | 语义编译与 SQL 执行引擎 | 单点边界显式保留；退出时按 `≤60s` 恢复时限与客户端重试路径处理 |
| `lucy-mcp-proxy`（数据面） | `0.0.0.0:7879` | Token 鉴权、业务问数 ACL 求值、行策略注入、字段暴露门禁、上游代理、纯 MCP 配置转发 | 唯一 7879 入口；**不直接写配置**；自身故障按 `≤15s` 恢复时限重启并在恢复前先加载完整快照、已吊销 Token 与活跃保护 |
| `lucy-control-plane`（控制面） | `0.0.0.0:5174` | WebUI、管理 API、唯一配置写者、语义发布、目录扫描、权限事务提交 | CPU 高负载、内存压力或重启不得中断 7879 业务问数与 7878 KTX |

- **纯 MCP 配置入口转发（兼容 REQ-0161）**：当 `7879` 收到控制面配置工具调用（如 `lucy_ops_*` 管理启用表、导入等）时，数据面将其转发给唯一控制面写者（`lucy-control-plane`），由写者复核调用方身份、授权边界与幂等键（`operationId`／`idempotency_key`）后执行。当控制面不可用或重启时，配置写返回明确可重试的结构化错误及重试指引，**同时保持业务问数工具不受影响**。
- **独立就绪探针**：拆解现有 `index.ts` 双端就绪耦合——控制面就绪与数据面就绪分别暴露并独立判定；控制面重启期间，7879 持续响应既有 SSE 会话与新业务问数请求。
- **数据面零扫盘（v1.1）**：数据面不做全量目录扫描，含 `lucy_explain_query`。现状偏差：`lucy_explain_query` 取 source map（`proxy/mcp-proxy.ts:2344` → `acl.ts:874-882` 的 `extractSourceRefs` → `acl.ts:398-404` 的 `loadSourceMap` 重建，`60d2b7ae`）。数据面改为只消费控制面激活的已提交目录索引，须 W1b 三项门禁（I-171-CAT、`G-172-B2`、`G-171-FENCE`，统一架构合同 §10）通过后验收；门禁前保留现状严格路径，SC-14 记 `BLOCKED`。
- **split 读路由登记（v1.1）**：统一架构合同 §2.2 轻读端点清单与三页页面依赖的 GET，在各运行剖面全部登记可达，与 REQ-030-096 附录 A 的 503 分类对齐；未登记的 GET 不得以默认拒绝 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`（`webui/server/index.ts:1136-1139`）呈现给页面。现状：`splitWalWrite` 剖面已把 `GET /api/connections`、`GET /api/admin/mcp-tools`、`GET /api/admin/roles/:id/context-access` 列入附加白名单，`GET /api/connections` 另有 Hive 运行时特例（`webui/server/index.ts:1037-1043,1097-1121`）；默认 503 只发生在其余剖面或未列入的 GET。
- **控制面资源预算**：控制面及其辅助任务遵守 §5 的单逻辑 CPU 亲和性、低调度优先级、Node.js 堆上限和进程树 RSS 监督阈值。Proxy 与 KTX 独立启动和监测。SC-01／SC-09 以控制面自身预算为压力分母。
- **IPC 选型**：配置工具转发、保护确认与策略代次同步统一使用本机 Unix Domain Socket。监督器创建仅受信进程可访问的私有目录和 socket，不暴露 TCP 管理端口。保护与策略通知携带操作 ID 和对应代次，权威存储负责重启恢复与缺口重建。正常问数使用已确认快照及本地保护，不同步等待控制面 IPC。

### 2. 按 Role 索引编译、跨对象共同提交边界与可验证复杂度承诺

废弃全量展开的 `byUserId: Map<string, EffectivePermissions>` 预物化结构，改为不可变两层索引：

- **角色策略索引（`RolePolicyIndex`）**：每个 Role 编译为不可变对象，包含 `dataPlaneTools: ReadonlySet`、`metaTools: ReadonlySet`、`opsGrants`、`sourceGrants: ReadonlyMap<CanonicalSourceKey, RowGrant>` 及 Spec 177 诊断步骤。
- **主体轻量索引（`AgentMetaIndex`）**：每个 Agent 仅保存 `enabled`、`roleIds`、`legacyAllow`、`agentConstraintsBySource` 与 Token 哈希索引。
- **跨依赖与跨对象共同提交校验边界（闭合拆锁后并发不变量）**：
  - 每份不可变 `PolicySnapshot` 显式绑定已确认依赖代次（`policyRev`、`catalogRev`、`sourceMapVersion`、`enabledTablesDigest`、`rowPolicyTemplateRev`）。语义发布、启用表变更或行策略模板变更必须推进对应依赖代次；拆锁后严禁按旧目录或旧启用表校验并发布新权限。
  - **接口增量 I-171-CAT（v1.1，W1c 交付）**：`PolicyDependencies` 增加可选字段 `catalogIndexDigest`；`CapturedPreparation` 增加 `catalogIndex`，`sourceMap` 由它派生，不另存一份（现行定义见 `access-store/policy-revisions.ts:2-7`、`acl.ts:5278-5296`）。`CatalogIndex` 本身归 REQ-0173。本项是 REQ-0172 v2 INV-06 数据面零扫盘与本条 SC-14 的前置门禁之一（统一架构合同 §10）。
  - `Role`、`Agent`、`Token` 与 `row_policy_templates` 共享同一**权限域共同提交校验边界（`accessCommitRev`）**：
    1. **多角色并发移除同一权限**：事务外计算受影响 Agent 的实际权限差分与收窄范围时，必须读取最新已提交的关联角色、Agent 绑定、模板与目录代次，并记录所有参与计算的跨对象版本／代次集合 `participatingRevs`；安装保护前复核收窄范围与提交者权限，短提交事务内再次校验 `participatingRevs` 均未变化。若并发的另一笔角色修改已先提交导致参与代次变化，必须中止提交并返回 `409 DEPENDENCY_CHANGED`（要求重新预览或重新校验），严禁基于陈旧快照各自判定「另一角色仍保留权限」而合并出未受保护的净撤权。
    2. **控制面写权转换与普通 Token 签发并发竞争（继承 REQ-0161 §5.2／[§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)）**：Token 签发／续期／吊销、Agent 绑定／启停／删除与 Role 授权写共享同一提交窗口。写权判定按 Agent **完整授权集**上全部有效且 `write: true` 的控制面能力聚合（含 Wave-1 连接写与已登记概念写；仅概念只读／`write: false` 不算已有写权）——**禁止**再按「仅 Wave-1／旧称 W-A」单独判首次。
       - **组 1（首次获写）／组 3（失权重授）**：任一受影响 Agent 从「无任何有效控制面写」变为「可写」（或多 Agent 共享 Role 须一次原子满足全部受影响 Agent）时，转换前已签发 Token（含到期与停用 Agent）必须已持久化进入 `revoked_tokens` 后才可授予；普通凭据先提交则后续首次授予须失败直至新 Token 亦吊销；授予先提交则并发 Token 操作须在事务内重命中所有者门禁（`403 OWNER_REQUIRED`）。
       - **组 2（已有有效写权后扩权）**：属所有者复核扩权，**不**重复整钥吊销；原有效单钥在复核生效后可继续用于新增写面。本条事务校验不得把扩权误标为首次并强制吊销。
       - **恢复围栏**：部分失败／待恢复时，未确认写权与受影响的概念写调用受与 §5.2.1 第 3 组同一围栏约束；已吊销 Token 不复活。
- **可验证的性能与复杂度承诺**：
  - **角色编译去重不变式**：固定角色内容，将引用该角色的 Agent 数量从 50 增至 500+ 时，单次角色编辑触发的 `compileRole` 次数保持为 **1**（与引用 Agent 数无关）。
  - **求值与尾延迟分别计量**：请求期按 Agent 绑定的角色列表、涉及数据源与行策略求值（`lucy_catalog` 按当前调用主体即时生成清单）；验收分别测量**事务提交耗时**、**端到端保存收敛耗时**、**跨进程激活耗时**与**业务请求 P95／P99 尾延迟**，并与 REQ-0143 同负载基线及 P1-78 门槛对照。
  - **行授权等价性复核**：在途流重验时，若新旧 `rowGrantDigest` 相同可快判等价；若摘要变化，**不得直接误判撤权或盲目放行**，须进一步校验原查询涉及的表、工具与行范围是否仍完全被新授权保留（如多角色 `OR` 增补新分支导致摘要变化但原分支仍在），无法证明保留时保守拦截。

### 3. 跨进程撤权保护生命周期、连续代次同步与双阶段回执

消除「先提交后通知」「失败残留保护」与「跨代次漏变更」三类一致性漏洞：

- **先认领与复核底稿，再安装保护（防失败残留误拒）**：
  1. 收到管理写请求后，**先在存储中认领 `operationId`**（若已存在则按同人同摘要幂等重放或异摘要拒绝），并基于最新权威状态复核对象版本（`expectedVersion`）、提交者权限、依赖代次与 `participatingRevs`；若此阶段即发生幂等重放、版本冲突、依赖变更或鉴权失败，直接返回，**绝不提前创建收窄保护**。
  2. 仅当底稿与权限复核通过且存在撤权／收窄时，才写入归属于该 `opId` 的持久化收窄保护并同步数据面激活屏障；**仅当数据面确认保护已生效（或进入安全关闭）后，控制面才进入提交并对外报告已受理**。
     - 保护通知及重试共享 **3 秒**单调时钟预算，自首次发送起计。确认绑定 `opId`、写入代次和 Proxy 进程代次。到期即关闭该操作的提交资格，迟到确认不得重新开启。核对权威状态并记录 `not_committed` 后，只释放该操作及代次的保护，返回 `503 ACCESS_GUARD_SYNC_UNAVAILABLE` 并提供原操作回执。Proxy 失联时，重新连通或启动按持久终态清理该保护。若无法确认未提交或无法落下终态，保留保护并按既有 `ACCESS_RECOVERY_REQUIRED` 进入恢复。
  3. **三类终态分支严格闭环**：
     - **确认未提交**（例如保护同步失败、或短提交事务因并发 `409 VERSION_CONFLICT`／`409 DEPENDENCY_CHANGED`／`403` 回滚且权威状态已核实 `opId` 未提交）：核对权威状态后**仅释放本 `opId` 的保护**，不影响其他并发操作的保护，避免残留保护误拒合法查询。
     - **结果不明**（例如事务提交结果未知、提交途中进程崩溃且无法核对权威终态）：**保留该 `opId` 保护并转入访问恢复态（fail-closed）**，直至恢复流程核对权威状态完成收敛。
     - **提交成功且新策略切换完成（`runtimeAck=true`）**：自收到策略切换确认起，等待旧流排空最多 **2 秒**。排空指命中收窄的所有旧流已在 Proxy 切断客户端响应并停止后续业务输出，含丢弃尚未写入传输的缓冲。保护激活后即阻止任何新业务输出，切断动作不用等待下一段上游数据。Proxy 确认排空后仅释放对应 `opId` 及代次的保护。KTX 取消异步处理，超过 5 秒未确认记诊断，继续按上游生命周期回收资源。若 2 秒内未能证明下游已截断，保留该保护并触发范围受限的恢复，按 SC-01 的 Proxy 恢复时限核对旧进程退出及新进程加载保护，避免无限等待。
- **连续代次同步与缺口自愈（闭合漏中间变更）**：
  - 每条发往数据面的增量同步消息必须显式携带基准代次 `baseRev` 与目标代次 `newRev`（以及 `changedRoleIds`、`changedAgentIds`、`deps`、活跃保护水位）。
  - 数据面仅当 `baseRev === currentPolicySnapshot.rev` 时才执行增量套用；若 `newRev <= currentPolicySnapshot.rev` 则判定迟到／重复消息并直接忽略。
  - 若发生代次缺口（例如数据面停留在 `rev 10`，漏收 `rev 11`，收到 `baseRev=11, newRev=12` 的增量），**严禁把 `rev 12` 增量直接套在 `rev 10` 上**；数据面必须向权威存储按序补齐 `(currentRev, newRev]` 之间的全部连续变更（含 Token 吊销、角色移除与绑定变更），或直接从权威存储重建 `newRev` 的完整快照与活跃保护列表。**仅当目标 `newRev` 的完整连续状态原子生效后，数据面才返回 `ack(newRev)`**。
  - 数据面进程启动或重启后，在开放 7879 业务流量前必须先从权威源加载最新完整快照、`revoked_tokens` 与全部未释放收窄保护。
- **双阶段回执与中间态核对合同**：
  - 管理写响应显式分列 `persisted: boolean`（权威存储已提交）与 `runtimeAck: boolean`（数据面已确认切换至目标 `policyRev`）。
  - **当返回 `persisted: true, runtimeAck: false`**（数据面同步超时但存储已提交）：
    - WebUI 保留原 `operationId`，前端按 `1s` 间隔轮询已鉴权操作回执接口直至 `runtimeAck: true` 或满 `15s` 收敛上限；超过 `15s` 仍未确认时，界面转入明确恢复态提示并给出诊断入口，后台由控制面／数据面恢复链路继续收敛（期间收窄保护保持生效，不放行旧权限）。
    - 纯 MCP 配置写（`7879 → 5174`）透传同一 `idempotency_key`／`operationId`；若出现**「写者已提交、转发回包丢失」**（7879 到 5174 超时、连接中断或客户端断连），调用方使用原 `idempotency_key` 重试或查询回执时，唯一控制面写者直接返回已落盘的权威回执（含 `persisted: true`、最新 `runtimeAck` 与 `policyRev`），绝不重复提交或误报未生效。

### 4. SQLite WAL 权威存储、短提交与迁移回滚合同

- **权威存储归属**：将 `roles`、`agents`、`tokens`、`revoked_tokens`、`row_policy_templates`、`policy_revisions`、`revocation_guards`、`idempotency_keys` 与 `config_change_log` 统一收敛到 WAL 模式 SQLite，作为单机唯一权威源；RACS 操作回执与配置审计同库同事务落盘。
- **YAML 投影选型**：SQLite 切换后，`access.yaml` 只用于显式导入、按需导出及经校验的旧版本回退。导入走唯一控制面写者的正常授权校验、事务与回执，导出以确认的一致快照生成。运行时以 SQLite 为权威，保存时无需同步生成 YAML 镜像，旧文件也不作为运行时热更新入口。
- **事务外编译、事务内短提交**：
  - SQLite WAL 允许单机并发读，但仍只允许**一个并发写事务**。严禁在 `BEGIN IMMEDIATE` 事务内执行角色编译、目录扫描或权限差分。
  - 写路径固定为：**事务外**认领操作 ID、读取依赖与跨对象快照、执行校验与角色编译 → 必要时安装并确认收窄保护 → **事务内**仅执行 `UNIQUE(operation_id)` 幂等复核、对象 `object_version` CAS、跨对象 `participatingRevs` 与 REQ-0161 §5.2／[§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 写权不变量校验、写入目标行与递增 `policy_rev`／`access_commit_rev`、落盘审计终态，将锁表时长压到毫秒级。
- **可移植存储接口**：控制面与数据面通过抽象 `AccessStore` 仓库接口访问存储（不把 `better-sqlite3` SQL 散落在路由与 ACL 热路径），为未来 REQ-0139 切换共享权威存储预留同一契约面。
- **迁移、备份与安全回退前置条件合同**：
  - **幂等迁移与中断恢复**：首次启动检测到 `access.yaml` 存在且 SQLite 权限表为空时，先生成带时间戳的只读备份文件 `access.yaml.pre-migration.bak`，在单事务内完成配置与既有 `revoked_tokens`／恢复状态的解析、全量能力摘要校验与导入，写入迁移完成标记；若中途崩溃，事务自动回滚，重启后可幂等重试，绝不留半迁移态。
  - **切换后回退的完整状态承接与安全前置条件**：YAML 投影仅覆盖角色／Agent 配置，不足以独立代表全部安全运行态。回退至旧版本前必须同时核验三类运行态——**已吊销 Token（`revoked_tokens`）**、**未完成收窄保护（`revocation_guards`）**与**近期操作回执（`idempotency_keys`／`config_change_log`）**：
    1. 若切换后尚未产生任何新写入、Token 吊销或活跃保护，允许按备份回退；
    2. 若切换后**已产生新写入或 Token 吊销**，严禁直接覆盖回旧 `access.yaml.pre-migration.bak`（防静默丢写与已吊销 Token 复活），必须通过回退工具将当前 SQLite 最新权威状态导出为旧版本可读取的 `access.yaml` 与 `revoked_tokens` 载体并核对全量摘要；
    3. **安全回退前置条件**：若目标旧版本无法承接活跃收窄保护或未收敛的操作回执，则**存在未释放保护或 `persisted=true, runtimeAck=false` 操作时禁止执行回退**，必须先待所有在途操作收敛至 `runtimeAck=true` 且活跃保护数为 `0`、再完成配置与已吊销 Token 导出与摘要校验后，方可切换回旧版本并验证已吊销 Token 仍被拒绝。

### 5. 结构化轻量监督器

由 Go 静态二进制担当容器 PID 1，取代 `docker-entrypoint.sh` 中的 Bash 监管循环。入口脚本在完成既有初始化后 `exec` 监督器。监督器负责信号转发与回收退出的子进程。

- 独立托管 `ktx-daemon`、`lucy-mcp-proxy` 与 `lucy-control-plane` 三个子进程，各自维护独立探针、退避与滚动 30 分钟断路器状态文件（原 REQ-0143 的 WebUI 替换熔断并入此断路器，见下文「监督器替换策略」）；
- 控制面假死、达到下列 RSS 停止阈值或因自身 V8 堆耗尽退出时，仅替换控制面，保持 `lucy-mcp-proxy` 与 `ktx-daemon` 进程身份不变；
- KTX（`≤60s`）或 Proxy（`≤15s`）自身故障按各自独立恢复时限重启，并向客户端提供明确的恢复路径与诊断入口；
- 关停时按「排空数据面与控制面 → 停止 KTX」顺序执行。

**单容器控制面资源预算（`2C/2Gi` 历史门禁档；资源档口径见「验收标准」）**

| 资源 | 运行合同 | 取证 |
|---|---|---|
| CPU | 启动时将控制面、线程及其子进程限制在同一许可的逻辑 CPU 上，默认 `nice +10`。Proxy、KTX 和 PID 1 保持独立调度。监督器在监听前核对实际亲和性与优先级 | 控制面进程树累计 CPU 时间 ÷ 窗口墙钟。高压注入须达到其单核预算的 `≥90%`（`≥0.9` 核）并持续 `120s` |
| 内存 | 控制面启动显式启用 `--max-old-space-size=384`（MiB）。监督器以控制面进程树 RSS `640 MiB` 为停止阈值，达到 `576 MiB` 时暂停接收新的重治理任务，达到 `640 MiB` 时按下文「监督器替换策略」终止并替换控制面 | 持续内存压力在控制面进程树 RSS 的 `576–640 MiB` 区间取证，不向整容器注入额外分配。单独越 `640 MiB` 取证，核对只替换控制面以及 Proxy／KTX PID 和 MCP 成交 |

V8 参数只限制老生代堆，RSS 阈值由监督器执行。须同时记录控制面进程树 RSS、容器峰值及 OOM 事件。在验收规定的控制面高压或越阈值场景，若 Proxy、KTX 或容器被连带停止，判失败。无法确认资源约束已生效时，相应用例记 `BLOCKED`。`4C/8Gi` 摸高记录实际配额，并以同一配额配对。整容器 OOM 归共同故障域。

**监督器替换策略（v1.1，本条为唯一所有者；统一架构合同 §6）：** 连续 2 次采样进程树 RSS ≥ `640 MiB` 才替换控制面（采样周期现为 2 s，`supervisor/monitor.go:21`）；启动宽限 ≤ 90 s，宽限内越线只暂停、不替换；替换后退避 1 s 起倍增至 16 s；原 REQ-0143 的 WebUI 替换熔断（每 30 分钟 3 次）与本条逐子进程断路器合并为一套。数值由 CDP 跑次实测校准，只允许收紧。

**现状缺口（2026-12-09 实测；合同上文不变）：** 工作树 `decideRSS`（`scripts/runtime/lucy-supervisor/supervisor/budget.go`）对 ≥ `640 MiB` **单次采样即 `Replace`**，未见「连续 2 次」计数与「启动宽限 ≤ 90 s」实现；暂停／替换事件 `Detail` 仅含 `rssTreeBytes`／`procs`，无逐进程分解。W1a KScc 10 路同窗：`budget_admission_pause`（586.1 MiB，procs=3）后约 2.5 s 单次采样触发 `budget_rss_replace`（655.4 MiB，procs=4）。同日 1 秒按进程采样（`target-3m`／`2C/4Gi`，镜像 `92806a4e`）将树成员定为：主进程（中位约 343／峰值约 435 MiB）、常驻 esbuild（约 19 MiB）、诊断采集器短命子进程（约 99 MiB，约每 10 s）、`ktx admin runtime status` 短命子进程（约 110 MiB，约每 60 s）。最坏瞬时叠加可越过 576／640；触发为概率事件（同水位另两轮 10 路可 0 次新 `budget_*`）。修复归 **RWD-FUP-07**（补齐连续采样与宽限；后台辅助进程串行化；事件带 `procBreakdown`≤16），**不提高** 576／640 阈值。验收见 [RWD cases RWD-09 第 4 步](../qa/uat/suites/runtime-work-deduplication/cases.md#rwd-09-整份文档读路径去重sc-09-读路径分项)。

**实施记录（2026-12-10）：** 上述缺口已在工作树实现（连续 2 次采样替换、90 s 启动宽限只暂停、`procBreakdown`≤16、诊断采集与 ktx 刷新单槽互斥且不再强制并行 fork），Go 单测与 `target-3m` 初步实测见 [W1a 报告 FUP-07](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-09-w1a-v11/report.md)；576／640 阈值未变；本条不改阶段与状态行，未提交、未收口。

### 6. 统一准入（v1.1，本条为唯一所有者；承接 REQ-0213 SC-03）

现状三套池子互不协调：REQ-030-083 的重任务许可（`runtime/heavy-work-capacity.ts:11-19`，总运行 2）；REQ-0213 的交互重型通道（只在分支上，`lucy-20261207-high-pressure-hardening-spec.md:120`）；576 MiB 暂停对治理读一律返回 429（`webui/server/index.ts:1108-1120`）。REQ-0213 SC-03 的交互重活通道（运行 2、等待 8、等待上限 5 秒）并入下表重型读类；其暂停覆盖逐字承接：split 剖面 576 MiB `controlAdmissionPaused` 期间，除既有治理 GET 外，对重治理 POST／变更（`preview-row-policy`、`setup-wizard`、`.../preview`、`SPLIT_WAL_ROLE_DESCRIPTION_WRITE`、`SPLIT_WAL_MUTATIONS`）同样返回 `429 WORKLOAD_CAPACITY_BUSY`＋`Retry-After`，不拦登录／引导、`access-write-status` 查询、探针与纯 MCP 数据面。

统一为五类负载加探针豁免入口，每个控制面进程一套计数：

| 类 | 例 | 平时上限 | 576 MiB 暂停时 | 超限响应 |
|---|---|---|---|---|
| （豁免）探针 | `livez`、`readyz`、`health` | — | 不受影响 | — |
| 轻读 | 统一架构合同 §2.2 清单 | 在途软上限 64，超出排队 ≤ 1 s | **有余量时放行**（见下），否则 429 | 429 `WORKLOAD_CAPACITY_BUSY`，`reason=capacity` 或 `paused`，带 `Retry-After` |
| 重型读 | 统一架构合同 §2.3 | 运行 2、等待 8、等待 ≤ 5 s | 429 | 等待超时或队满：429 `reason=capacity`（暂停时 `paused`）；已受理后执行超预算：408 `REQUEST_BUDGET_EXCEEDED`（§7） |
| 重任务 | 审计导出与重建、Schema 发现、批量导入 | 运行 2（沿用 REQ-030-083 许可生命周期） | 429 | 等待超时或队满：429 `reason=capacity`（暂停时 `paused`）；不定义 408，执行期行为沿用 REQ-030-083 |
| 写 | Agent、角色、令牌保存，签发，续期 | 单写者队列 2 | 429（与 REQ-0213 SC-03 已确权口径一致） | 写忙 409 `ACCESS_WRITE_BUSY`（REQ-0143 SC-01）；暂停 429 |
| 安全动作 | 令牌吊销；登录与引导 | 吊销在单写者队列中有优先位，不因写忙返回 409 | **不拦截**（委托人 2026-12-09 裁定） | 不因暂停或容量返回 429；只按既有鉴权与业务错误返回 |
| 后台 | 诊断采集、ktx status、统计预取 | **单槽互斥**（`runtime/background-slot.ts`）：诊断采集器 fork 与 `ktx admin runtime status` 子进程**不得并行**；槽位忙时保持上次快照／缓存，**不得**在延迟期满后强制并行 fork；暂停期不得启动新的辅助子进程 | 推迟；不得以强制 fork 越过单槽 | — |

**后台辅助进程与观测（RWD-FUP-07 合同增量，2026-12-09）：** 上述单槽互斥是为把进程树最坏瞬时叠加收敛为「主进程 + 常驻 esbuild + 至多一个短命辅助」，避免仅因两类辅助瞬时重合越过 576／640。`budget_admission_pause` 与 `budget_rss_replace` 事件 `Detail` 须含 `procBreakdown`（≤16 项：pid、角色／cmdline 摘要、RSS），供 UAT 归因；缺该字段的跑次不得主张「已定位 RSS 来源」。

重型读与重任务合并计入总运行上限 3。暂停期不拦截：安全动作（令牌吊销、登录与引导）、`access-write-status` 查询、探针、纯 MCP 数据面（REQ-0213 SC-03）。

**暂停期内存余量账（统一架构合同 D4）：**
- **可准入字节**在每次准入判定时计算：`A = 640 − S_safe − R_safe − 当前进程树 RSS − Σ 在途预留`。其中 `S_safe = 16 MiB`；`R_safe = 4 MiB`，为安全动作保留；`当前进程树 RSS` 取最近一次监督器采样。
- **在途预留**覆盖进入暂停前已受理、仍在运行的全部工作。各类预留按其所有者的估算值引用，不另定数值：
  - 重型读：REQ-0172 SC2-01 的单次峰值增量；
  - 写候选：REQ-0143 候选估算字节；
  - 读模型构建：REQ-0172 读模型增量估算；
  - 轻读：每个 2 MiB；
  - 安全动作：每个 2 MiB。

  预留在工作实际退出时归还，不在响应写出时归还。
- **轻读：** 暂停期间仅当 `A ≥ 2 MiB` 且轻读在途数 < 16 时受理；否则 429 `reason=paused`。浏览器发出的轻读与脚本请求一样计入在途数。
- **安全动作：** 令牌吊销、登录与引导只消耗 `R_safe`，不与轻读争用。`R_safe` 用尽时仍然执行，不返回 429，记结构化日志 `admission_overdraft {class, rssBytes, reservedBytes}`。吊销只提交吊销记录（不编译权限），按 §3 在数据面生效；吊销的审计记录允许异步补写（有界重试，失败可告警），但吊销本身的提交与生效不等审计。保留量被占用时的计量细节在统一架构合同 §12 X-05 冻结，不改变本条的公开行为。
- **其它类别：** 暂停期间不启动新的读模型构建、写候选准备、重型读或重任务（写返回 429 `reason=paused`，与 REQ-0213 SC-03 已确权口径一致）。进入暂停前已在途的工作按原预算完成，其预留计入 `A`。
- **撤回条件：** 豁免生效期间，连续 2 次采样进程树 RSS ≥ 608 MiB，即自动关闭轻读豁免，直到连续 30 s 低于 560 MiB 再恢复。
- **归因：** 每个 429 写结构化日志 `admission_reject {class, reason, rssBytes, reservedBytes, admissibleBytes, inflight}`。`reason=paused` 只在暂停或撤回生效时出现，`reason=capacity` 只在非暂停的类上限触顶时出现，两者可从日志独立归因。
- **回滚联动：** 配置开关可单独关闭轻读豁免，恢复为暂停期一律 429。W2 读模型回滚（REQ-0172 Plan R5）时豁免自动关闭，因为统一架构合同 AC-07 前提不再成立。
- **合同要求（SC-10，GOV3-03 合同判据，UAT 过审时细化）：** 576 MiB 暂停窗内：
  - 令牌吊销实际生效：被吊销 Token 的纯 MCP 请求被拒，同一 Agent 的另一有效 Token 与其它 Agent 的请求同窗成交（正反对照）；
  - 登录成功；
  - 余量内的合法轻读成交，超出余量时 429 `reason=paused` 并在解除后重试成交；
  - 纯 MCP 数据面不受影响。
- **实施前冻结：** 预留的获取、归还与采样过期规则，重任务、后台 helper、回执查询与新旧读模型并存的预留口径，字节换算，以及 RSS 已占用保留量时安全动作的行为，均在统一架构合同 §12 X-05 冻结。冻结并终审通过前，W3 不启用轻读豁免，暂停期维持现行一律 429。
- 以上数值均为提案，由 GOV3-03 的 X0 跑次实测校准，只允许收紧。

### 7. 重型读预算与协作中止（v1.1，本条为唯一所有者；承接 REQ-0213 SC-02）

预览与模板批量（统一架构合同 §2.3 重型读）按以下预算执行：准入等待 ≤ 5 s，未受理即 429；受理后执行 ≤ 20 s，超出返回 `408 REQUEST_BUDGET_EXCEEDED`（Lucy JSON，带 `Retry-After` 与请求编号）；服务端合计 ≤ 25 s，浏览器截止 35 s，网关 60 s（统一架构合同 §5.1 预算阶梯）。选 `408` 以免计入网关 `502/503/504` 哨兵。单次预览的内存峰值增量数值归 REQ-0172 SC2-01，本条只引用。

- 两个出口互斥：准入前（排队超时或队满）只返回 429；准入后不再返回 429，可返回 200、408，或该端点既有的业务错误（400、403、409 等，含统一架构合同 §8 错误表）。
- 408 为 Lucy JSON，带 `Retry-After` 与请求编号。写出后，任务在下一个让出点（逐角色集、逐来源循环）检查中止信号并退出；任务退出 ≤ 2 s；控制面进程树 RSS 在 30 s 内回落到注入前 ± 20 MiB（REQ-0213 SC-02 原判据）。
- **408 的适用边界与保存路径（委托人 2026-12-09 裁定：限定支持规模）：** v1 B-1 不变，保存仍须完整预览签发的完整确认对象（REQ-0172 附录 V1「凭据线格式和生命周期（B-1）」；`proxy/row-policy-preview.ts:2013`、`src/pages/admin/RoleDetail.tsx:1263`）。为使合法草稿总能取得该对象：
  - **支持规模内空载不得 408：** 支持规模为 REQ-0172 SC2-03 的 target-10k 夹具（`uat_role_wide_5k`）及以下，在 2C/4Gi、无并发负载时，合法完整预览冷态与暖态都不得返回 408，出现即判 FAIL（SC2-03 预览暖态 P95 ≤ 1,200 ms，远低于 20 s 执行预算）。
  - **负载下的 408：** 保留草稿，「重试」在负载解除后成交，随后取得完整确认对象并保存（REQ-0172 v2 §3 P-1）。
  - **超出支持规模的空载 408：** 作为已知限制在发布说明与面板文案中披露，不承诺该草稿的保存路径。这不是主路径回退：变更前同一请求没有执行预算，以网关 504 或进程替换告终。
  - **缩小范围预览只用于查看（承接 REQ-0213 第 41、64 行）：** 面板保留只预览屏上表的 `requestedOnly` 入口（`src/components/RoleRowPolicyPanel.tsx:204-214`），按重型读准入；它不签发覆盖完整影响面的确认，不能用于保存。
  - **验收（GOV3-09b，本条 SC-11）：** 空载臂：target-10k 夹具的合法完整预览零 408，并完成确认与保存；负载臂：408 → 草稿保留 → 负载解除后「重试」成交 → 完整确认后保存成交；缩小范围预览成交且不产生可用于保存的确认对象。
- 所有终态（200、408、业务错误、客户端断开）都在任务实际退出后归还许可与 §6 的预留，不在响应写出时归还；退出超时记诊断，许可继续占用直至退出。同键单飞时，单个订阅者取消只结束其等待，共享任务的退出与归还规则在统一架构合同 §12 X-06 冻结。
- 客户端断开或前端 `AbortSignal` 中止（含 `templates/batch`，REQ-0213 SC-01 前端部分归 REQ-030-096）时，服务端以请求关闭事件触发同一中止路径。
- 验收要点（供 GOV3-09b 在 UAT 过审时细化）：先占满全部运行槽与等待队列；在被中止任务的退出日志与许可计数上证明退出与归还；再以同一草稿手动重试一次并成交；纯 MCP 同窗成交。

### 8. 数据面分道准入（v1.1，本条为唯一所有者；承接 REQ-0213 SC-06）

- **合同**：MCP 上游按 `initialize`／目录、查询、读表分道准入，加每 Token 并发上限与排队预算；排队超时返回结构化可重试错误，不占上游。不做引擎池化（归 REQ-0139）。
- **现状**：`mcp-proxy.ts` 仅 `UPSTREAM_INITIALIZE_MAX_CONCURRENT=20`、`QUESTION_BUDGET_ABS_EXEC_MS=120_000`（REQ-0213 §1，`lucy-v0.40` 核对）；`initialize` 叠加 38–148 秒。
- **主路径**：不得降低单 Token 合法单并发的成功率。每 Token 上限与排队预算的数值在实施 Plan 中登记，由 HWS-04 实测校准。

### 9. 后台软门与写尾静默窗（v1.1，本条为唯一所有者；承接 REQ-0213 SC-12）

- **合同**：连续负载 RSS 越线诊断归因，并收口写尾 helper 保护：写响应关闭后设 5 秒静默窗；`background-slot` 在 split 主进程自身 RSS 达软上限 450 MiB 时延后周期性 helper 子进程（受既有 `MAX_DEFERRED_TICKS` 防饿死兜底约束）。
- **现状**：fix6／fix7 跑次两次进程替换，仅记为风险，无同编排对照（REQ-0213 §1）。

## 高压加固补充合同（D171-07／D171-06，REQ-0213 提案）

本节经委托人 2026-12-07 对 B2 明示确权生效。v1.1 起两项正文按统一架构合同 §7 唯一所有者矩阵移交 REQ-0173，本节只保留判定指针，原文见本 Spec v1.0（`60d2b7ae`）。验收映射 [REQ-0213 Spec](lucy-20261207-high-pressure-hardening-spec.md) 的 `SC-07`、`SC-08` 与套件用例 `HPH-07`、`HPH-08`。证据见 [单次 PATCH 分段剖析](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-patch-stage-profile/report.md) 与缺陷登记 [REQ-0171 D171-06／D171-07](../backlog/entries/REQ-0171-control-data-plane-decoupling.md)。

### D171-07 写入只读一次、只解析一次权威快照（`SC-07`）

> 已由 [REQ-0173](lucy-20261202-runtime-work-deduplication-spec.md) SC-09「整份文档读写去重」取代（统一架构合同 §7.1）；原合同与验收逐字承接于该 SC。判定指针：REQ-0173 SC-09；REQ-0213 `SC-07`／`HPH-07` 作参照。

- **与 REQ-0172 快确认的关系**：本项先于快确认。快确认只在本项完成后 HWS-02 并发写仍排队超时时才开工。

### D171-06 冷启动预热分批让出（`SC-08`）

> 已由 [REQ-0173](lucy-20261202-runtime-work-deduplication-spec.md) SC-10「冷启动分批与编译后 manifest」取代（统一架构合同 §7.1）；原合同与验收逐字承接于该 SC，含「冷启动峰值 RSS 记录并与 D171-06 登记值（640–730 MiB）对照」。判定指针：REQ-0173 SC-10；REQ-0213 `SC-08`／`HPH-08` 作参照。

## 核心流程（伪代码）

```text
# 1. 控制面授权写（先认领与复核底稿 → 再装保护 → 事务内共同提交校验 → 分支释放／排空）
onAdminAccessMutation(actor, opId, objectKind, objectId, expectedVersion, patch):
  validateAuthAndSchema(actor, patch)

  # Step 1: 先认领 operationId 并复核底稿与跨对象依赖，失败直接返回，不提前建保护
  claim = claimOrReplayOperation(opId, actor, digest(patch))
  if claim.isReplay:
    return claim.cachedReceipt
  if claim.isConflict:
    return 409 IDEMPOTENCY_DIGEST_MISMATCH

  snapshot = readLatestAuthoritativeBaseline(objectKind, objectId)
  if snapshot.object.version != expectedVersion:
    markOperationAborted(opId, "VERSION_CONFLICT")
    return 409 VERSION_CONFLICT
  if not verifySubmitterAuthority(actor, snapshot, patch):
    markOperationAborted(opId, "FORBIDDEN")
    return 403 FORBIDDEN

  # 事务外编译与收窄计算，记录全部参与计算的依赖与跨对象代次
  participatingRevs = snapshot.captureParticipatingRevs()   # catalogRev, enabledTablesDigest, templateRev, linkedRoleRevs, agentRev, revokedTokenRev
  compiled = compileTargetOutsideTx(objectKind, objectId, patch, snapshot)
  narrowing = computeEffectiveNarrowingOutsideTx(compiled, snapshot)

  # Step 2: 仅当底稿复核通过且存在收窄时，安装本 opId 专属保护并等待数据面生效
  guardInstalled = false
  if narrowing.hasRevocation:
    guard = persistRevocationGuard(opId, narrowing, participatingRevs)
    ackGuard = awaitDataPlaneGuardActive(guard, deadline = monotonicNow() + 3s)
    if not ackGuard:
      fenceOperationAgainstCommit(opId, guard.writeGeneration)
      if confirmAndRecordNotCommitted(opId, guard.writeGeneration):
        releaseSingleOperationGuard(opId, guard.writeGeneration)
        return 503 ACCESS_GUARD_SYNC_UNAVAILABLE { operationId: opId }
      enterAccessRecoveryMode(opId)
      return 503 ACCESS_RECOVERY_REQUIRED { operationId: opId }
    guardInstalled = true

  # Step 3: 短提交事务（仅校验 CAS、跨对象共同提交边界与 REQ-0161 §5.2／§5.2.1，不做编译）
  commitOutcome = tryCommitInImmediateTx(opId, objectKind, objectId, expectedVersion, participatingRevs, patch):
    reverifyIdempotency(opId)
    reverifySubmitterAuthorityInTx(actor)
    if loadObjectVersion(objectKind, objectId) != expectedVersion:
      return { status: "CONFIRMED_NOT_COMMITTED", code: 409, reason: "VERSION_CONFLICT" }
    if participatingRevsChangedInTx(participatingRevs):
      return { status: "CONFIRMED_NOT_COMMITTED", code: 409, reason: "DEPENDENCY_CHANGED" }
    if violatesReq0161JointCommitRuleInTx(objectKind, objectId, patch):
      return { status: "CONFIRMED_NOT_COMMITTED", code: 409, reason: "WA_GRANT_REQUIRES_TOKEN_REVOKE" }
    baseRev = readCurrentPolicyRev()
    newRev = incrementPolicyRev()
    saveObjectAndAuditAndReceipt(opId, actor, digest(patch), expectedVersion + 1, baseRev, newRev, patch)
    return { status: "COMMITTED", baseRev, newRev }

  # Step 4: 按提交结果严格处理保护生命周期
  if commitOutcome.status == "CONFIRMED_NOT_COMMITTED":
    if guardInstalled:
      verifyNotCommittedInStore(opId)
      releaseSingleOperationGuard(opId)                     # 仅释放本 opId，绝不误删并发操作保护
    return commitOutcome.code

  if commitOutcome.status == "UNCERTAIN":
    # 结果不明：保留保护并转入恢复态（fail-closed）
    enterAccessRecoveryMode(opId)
    return 503 COMMIT_OUTCOME_UNCERTAIN

  # 已确认持久化：同步数据面并等待受影响旧流退出后再释放保护
  runtimeAck = awaitDataPlaneSwitch(
    baseRev = commitOutcome.baseRev,
    newRev = commitOutcome.newRev,
    changedRoleIds, changedAgentIds, deps, budgetMs
  )
  if runtimeAck and guardInstalled:
    drained = awaitAffectedClientOutputCutoff(opId, commitOutcome.newRev, timeout = 2s)
    if drained:
      releaseSingleOperationGuard(opId, guard.writeGeneration)
    else:
      enterScopedAccessRecoveryMode(opId) # 权威提交已确认，保留保护，接管只等待下游截断证据
      return 503 ACCESS_RECOVERY_REQUIRED { persisted: true, runtimeAck, operationId: opId }
  return 200 { persisted: true, runtimeAck, policyRev: commitOutcome.newRev, operationId: opId }

# 2. 数据面请求分发（业务问数直跑；纯 MCP 配置透传幂等键转发给唯一控制面写者）
onMcpRequest(identity, tool, args, idempotencyKey):
  if isControlPlaneConfigTool(tool):
    return forwardToControlPlaneWriter(identity, tool, args, idempotencyKey)

  snap = currentPolicySnapshot
  if isTokenRevoked(snap, identity.tokenId) or blockedByActiveGuard(identity, tool, args):
    return deny("authorization_revoked")
  decision = evaluateByRoleIndex(snap, identity, tool, args)
  if not decision.allowed:
    return deny(decision.reason)

  stream = openUpstreamWithForcedFilters(decision.forcedFilters, openedAtRev = snap.rev)
  for chunk in stream:
    if isTokenRevoked(currentPolicySnapshot, identity.tokenId) or blockedByActiveGuard(identity, tool, args):
      abortUpstream(stream); return cutOrDeny("authorization_revoked")
    if not isScopeRetained(currentPolicySnapshot, identity, tool, args, decision):
      abortUpstream(stream); return cutOrDeny("authorization_revoked")
    emit(chunk)

# 3. 数据面连续代次同步（携带 baseRev；遇缺口必须补齐或全量重建后才确认激活）
onPolicySync(baseRev, newRev, changedRoleIds, changedAgentIds, deps, activeGuards):
  if newRev <= currentPolicySnapshot.rev:
    return ack(currentPolicySnapshot.rev)

  if baseRev != currentPolicySnapshot.rev:
    # 检测到代次缺口（例如在 rev 10 漏收 rev 11，收到 baseRev=11, newRev=12）
    # 严禁跳过中间代次；从权威存储补齐连续变更或重建 target rev 完整快照与活跃保护
    rebuilt = rebuildAuthoritativeSnapshotAndGuards(targetRev = newRev)
    if not rebuilt.ok or rebuilt.rev < newRev:
      return nack("GAP_RECOVERY_PENDING")
    currentPolicySnapshot = freeze(rebuilt.snapshot)
    replaceActiveGuards(rebuilt.activeGuards)
    return ack(currentPolicySnapshot.rev)

  nextRoles = updateChangedRoles(currentPolicySnapshot.roles, changedRoleIds, deps)
  nextAgents = updateChangedAgents(currentPolicySnapshot.agents, changedAgentIds)
  currentPolicySnapshot = freeze({ rev: newRev, deps, roles: nextRoles, agents: nextAgents })
  syncActiveGuards(activeGuards)
  return ack(newRev)
```

## 验收标准

门禁环境：本机隔离 Docker，采用 [规模基线](../qa/uat/scale-baseline.md) §1.3 完整 `target-3m` 数据档（`≥12` 连接、`≥40` Schema、`≥3,200` 已启用表（含至少 1 个 2,500–3,000 表宽角色）、`≥200` RLS 表、`≥200` 正式角色、`≥500` Agent、`≥1,500` Token、`≥500` Wiki、`≥120` Skill、`≥100 万` 审计行、`≥55 万` 轨迹行），并叠加**「500+ Agent 共用同一被编辑宽角色」**压测工况。`CPU ≤ 2C / RAM ≤ 2Gi` 为本 Spec 的历史门禁档（见下方资源档口径）；`4C / 8Gi` 为容量摸高测量档。每轮验收先跑 Day-0（前台浏览器给宽角色加表／工具 + 同窗纯 MCP 真实问数，页面与 API 耗时分列），再跑并发与故障注入。

**资源档口径（v1.1；总实施计划 `lucy-20261203-v040-architecture-integration-plan.md:73`）：** 测试台通用门禁档为 `2C/4Gi`（2026-12-03 起）。本 Spec 特指 `2C/2Gi` 的历史合同分项——闭口层级「本条承诺」「本条出口」、§5 单容器控制面资源预算、本节门禁环境、SC-02 验证方式、SC-09「判定和报告」、企业级容量分阶段验收预案第 1、2 步——沿用独立判定，证据按资源档分列：不以 `2C/4Gi` 结果代替这些分项，也不以 `2C/2Gi` 结果代替通用门禁档。v1.1 新增的 SC-10 至 SC-15 在通用门禁档判定。

| 编号 | 验收标准（硬通过／失败门槛） | 验证方式 |
|---|---|---|
| SC-01 | 连续业务问数负载（`≥10` 条并发 SSE 会话 + 每 `2s` 发起新 `initialize` 与业务问数，持续 `≥10 min`）期间，分别向控制面注入 `SIGKILL`（×3）、§5 控制面 CPU 自身预算高压（`≥0.9` 核持续 `120s`）、RSS 预算高压与越阈值替换、并发语义发布争用（越阈值替换按 §5「监督器替换策略」判定：连续第 2 次采样越线时只替换控制面，启动宽限内越线只暂停）。7879 业务问数返回事实行，**`0` 次非预期 502/503、`0` 次非预期 SSE 断连、`0` 次 `>30s` 超时**，7879 `readyz` `100% 200`，Proxy／KTX PID 不变。单独注入 Proxy 与 KTX 自身故障，Proxy 自恢复 `≤15s`、KTX 自恢复 `≤60s`，客户端按既定路径重试成交 | 隔离 Docker 故障注入 + 控制面资源取证 + 连续 MCP 采样 |
| SC-02 | 固定角色内容，引用 Agent 数从 50 增至 500+ 时，单次宽角色编辑 `compileRole` 次数恒为 **1**。对照 REQ-0143 同负载基线，硬门槛如下：① 符合 [P1-78](lucy-20261123-mcp-inquiry-performance-baseline-spec.md) D8（MCP P95 增幅 `>20%` 且 `>50ms` 判 `FAIL`；Agent 中位或 P95 增幅 `>20%` 且 `>2s` 判 `FAIL`；缺失基线字段判 `BLOCKED`）与 §5.1 绝对预算（热 `initialize` `P50 ≤ 200ms`、`P99 ≤ 2s`、`>30s = 0`；预期拒绝 `P95 ≤ 500ms`、`P99 ≤ 2s`；`simple` 首次正确结果 `P95 ≤ 5s`、热态全链路 `P95 ≤ 10s`；`complex` 首次正确结果 `P95 ≤ 30s`、热态全链路 `P95 ≤ 30s`）；② 宽角色保存事务提交 `P95 ≤ 200ms`，端到端保存收敛 `P95 ≤ 2s`，跨进程策略激活 `P95 ≤ 500ms`（`P99 ≤ 1s`）；③ `stability-sentinel.mjs --mode=gate` 退出码 `0`（无连续 3 次 `eventLoop.p99Ms > 250ms` 或单次 `maxMs > 1000ms`）。另在 `4C/8Gi` 留存容量摸高数据 | 基线对照压测（`2C/2Gi` 门禁 + `4C/8Gi` 摸高） |
| SC-03 | 7879 纯 MCP 配置工具（REQ-0161 启用表／导入）经唯一控制面写者复核身份、授权与幂等后成交；覆盖「写者已提交、7879 转发回包丢失」场景——凭原 `idempotency_key` 重试返回权威回执且不重复写入；控制面故障时，纯 MCP 配置写返回可执行重试提示，同窗业务问数继续成交 | 纯 MCP 配置与问数混压 + 控制面／转发故障注入 |
| SC-04 | 纯增补期间合法在途 MCP 零 403。撤权或行策略收窄按 §3 的确认、提交、停止旧流输出、保护释放顺序执行，回执分列 `persisted` 与 `runtimeAck`。覆盖通知丢失、提交后控制面退出、旧代次迟到、漏代次补齐、提交冲突无残留、结果不明和回执超时恢复，以及 Proxy 重启先加载安全状态。另验证保护确认超过 `3s` 时配置未提交且迟到 ACK 无效；KTX 取消卡住时 `2s` 内切断客户端旧流并按时释放，若切断无法确认则保护不提前释放。所有撤权场景均回证未收窄范围的合法请求继续成交。授权变化期间三条出口分别判定、互不合并（统一架构合同 §5.2，与 REQ-0143 SC-03 同口径）：① 已证明纯增补，已有授权继续返回事实行、零 403；② 受影响范围无法核验，返回无业务数据的可重试 JSON-RPC 错误（`data.reason: policy_scope_unverified`、`data.retryable: true`），核验完成后按原身份重试成交；③ 真实撤权与收窄按上文拦截，未收窄范围继续成交 | 跨进程撤权故障注入 + 正反对照 |
| SC-05 | 权限裁决等价性：全量既有 ACL 回归集（Spec 98/99/100、REQ-0142/0147、多角色 `OR`、模板、`catalog_bound`、`AgentConstraints`、行摘要变更但原范围保留）100% 通过；依赖代次（目录／启用表／模板）变更时不会按旧目录发布新权限；覆盖**两角色并发移除同一权限**与**控制面写权转换×普通 Token 签发并发**（消费 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)）：至少含组 1 首次获写两顺序、组 2 扩权不重复整钥吊销对照、组 3 失权重授／共享 Role 多 Agent 中与共同提交相关的子项；不得按「仅 Wave-1」单独判首次 | 自动化等价回归 + 跨对象并发竞争测试 |
| SC-06 | 并发执行 `batch_import`（语义域）与多笔不同角色／Agent 保存（权限域），两者互不阻塞；`BEGIN IMMEDIATE` 事务内不含编译工作且锁表耗时满足 SC-02 提交门槛；同对象并发保存返回 409 版本冲突；跨对象共同提交边界冲突返回 `409 DEPENDENCY_CHANGED` 并要求重新预览；同 `operation_id` 并发重放至多提交一次 | 并发压测 + 事务耗时埋点 + 跨对象冲突验证 |
| SC-07 | 存量 `access.yaml` 升级迁移幂等无损，迁移前后全量 Agent 能力摘要 100% 一致；覆盖迁移中断恢复、只读备份保留；验证安全回退前置条件——存在活跃保护或未确认操作时拒绝回退，待收敛后导出最新 `access.yaml` 与 `revoked_tokens` 载体回退旧版本，核验新写入不丢失且已吊销 Token 仍被拒绝 | 升级与回退故障注入测试 |
| SC-08 | 前台 Chrome（1920×1080）完成 Day-0 与 E1 至 E30 浏览器验证（角色／Agent 编辑保存与三类列表在并发写入下的真实体验），页面耗时与 API 耗时分列；结构化监督器单测覆盖三进程拉起、单进程替换、断路器与排空关停 | 真实浏览器验证 + 监督器单测 |
| SC-09 | 同一候选按 C20 → C35 → C50 对比常态、WebUI 卡死／重启及 WebUI 持续高压。对常态达标的并发档，WebUI 单独卡死或重启期间，合法问数须满足 SC-02 的绝对延迟预算，且零非预期 SSE 断连、零非预期 502/503。各持续高压工况的有效吞吐须分别达到同档常态的 **90% 或以上**，同时满足 SC-02 的绝对延迟预算和 SC-01 的连续性要求 | 按下节配对压测，分别记录常态与故障容量 |
| SC-10 | 统一准入（§6）。原验收逐字承接 REQ-0213 SC-03：6 路并发宽角色预览，超限者 `429`＋`Retry-After`、已受理者均 `200`；暂停标记置位时重 POST／PATCH 返回 `429`、清除后恢复 `200`；同窗列表读 `DISPLAY_SNAPSHOT_BUSY` = 0；单用户串行零 `429`。另按 §6 合同判据：576 MiB 暂停窗内令牌吊销实际生效（被吊销 Token 的纯 MCP 请求被拒，同一 Agent 的另一有效 Token 与其它 Agent 同窗成交）；登录成功；余量内的合法轻读成交，超出余量时 `429 reason=paused` 并在解除后重试成交；纯 MCP 数据面不受影响；每个 429 可由 `admission_reject` 日志独立归因。轻读暂停豁免臂以 REQ-0172 GOV3-07 控制面分项 PASS 与统一架构合同 §12 X-05 终审为前置，前置未齐时该臂记 `BLOCKED`、暂停期维持一律 429 | GOV3-03、CDP 新编号（UAT 过审时编号）；REQ-0213 HPH-03 作参照 |
| SC-11 | 重型读预算与协作中止（§7）。原验收逐字承接 REQ-0213 SC-02：超大夹具下零网关 504；中止后控制面 RSS 在 30 秒内回落；合法 200 表预览仍 200 且不被预算误杀。保留缩小范围出口（单表 `requestedOnly`，只用于查看，不产生可用于保存的确认对象）。新增两臂：支持规模内（REQ-0172 SC2-03 的 target-10k 夹具、`2C/4Gi`、无并发负载）合法完整预览冷暖态零 408，并完成确认与保存；负载下 408 → 草稿保留 → 负载解除后「重试」成交 → 完整确认后保存成交。先占满全部运行槽与等待队列，在被中止任务的退出日志与许可计数上证明退出 ≤ 2 s 与归还；纯 MCP 同窗成交 | GOV3-09b、CDP 新编号；REQ-0213 HPH-02 作参照 |
| SC-12 | 数据面分道准入（§8）。原验收逐字承接 REQ-0213 SC-06：HWS-04 的 C20→C50 数据面 `502/503/504` = 0，故障窗吞吐保有率 ≥ 90%；单 Token 合法单并发成功率不降 | CDP 新编号；REQ-0213 HPH-06 作参照 |
| SC-13 | 后台软门与写尾静默窗（§9）。原验收逐字承接 REQ-0213 SC-12：归因报告指明替换阶段与归属；写后静默窗与 RSS 软门控单测通过；「预览暴发后底线 → 严格保存」同编排对照下写尾不再叠启 helper 子进程（追踪行固定 ≤ 500,000） | CDP 新编号；REQ-0213 HPH-12 作参照 |
| SC-14 | 数据面零扫盘（§1）。数据面进程在 GOV3／CDP 全程的全量目录扫描（含 `lucy_explain_query` 的 source map 重建）计数为 0，与 REQ-0172 INV-06、GOV3-07 数据面分项同一判定。须 W1b 三项门禁（I-171-CAT、`G-172-B2`、`G-171-FENCE`）通过后验收；门禁前数据面保留现状严格路径，本项记 `BLOCKED`，不以控制面分项代替 | 扫盘计数埋点＋GOV3／CDP 联合跑次 |
| SC-15 | split 读路由登记（§1）。统一架构合同 §2.2 轻读端点清单与三页页面依赖的 GET 在各运行剖面均可达；页面业务读零 A 类 503；未登记的 GET 不以默认拒绝 503 `ACCESS_GUARD_SYNC_UNAVAILABLE` 呈现给页面（503 分类以 REQ-030-096 附录 A 为准） | 各剖面路由可达性检查＋真实浏览器三页 |

### SC-09 MCP 并发与 WebUI 故障联合验收

- **配对条件。** 在完整 `target-3m` 下，以同一构建、资源档、控制面资源预算、题组、身份、并发配额和到达节奏逐档加压。每档先测健康对照，再在稳态负载上分别注入仅 WebUI 事件循环卡死、进程被杀后重启，以及 SC-01 的控制面自身 CPU 压力、RSS 压力和发布争用。故障前建立已有 SSE 会话，故障期间继续发起新 `initialize` 和业务问数。记录连接分布、并发配额和实际在途量，测试专用配额随结果单独标注。
- **计量窗口。** 每个注入工况与其健康对照使用等长观察窗。高压工况从压力生效开始计量，恢复段单列。对窗内发起的合法业务问询按首次发起时间归窗，允许在原时限内排空。有效吞吐＝在对应题型的暖态完整 MCP 旅程预算内返回正确结果的唯一逻辑问询数 ÷ 窗口分钟数。保留全部尝试及重试明细，同一问询最多计一次。健康对照有效吞吐缺失、测程未按计划发出负载或配对条件不一致时，该档记 `BLOCKED`。系统返回的错误、限流与超时按实记录。
- **判定和报告。** 在 `2C/2Gi` 门禁档，常态按 SC-02 的绝对延迟预算和 P1-78 的结果正确性与失败判据判定并发档。每个常态达标档再分别判定各 WebUI 注入工况。任一必测工况未达门槛，该档联合验收失败。测量有效且常态无达标档时，SC-09 判失败。分别报告常态最高达标档和全部 WebUI 工况均达标的最高档。每档列出实际并发、有效吞吐、P95／P99、超时、限流、502/503、断连和高压吞吐保有率。`4C/8Gi` 用同法摸高并单列结果。Proxy 和 KTX 自身故障按 SC-01 独立取证。

### 企业级容量分阶段验收预案

1. **单机功能门禁。** 在 `target-3m`、`2C/2Gi` 按 SC-01 至 SC-09 验收，保留 `C20 → C35 → C50` 的健康对照与 WebUI 故障配对。以已通过的最高档为后续摸高起点。
2. **单机容量摸高。** 候选在 `2C/2Gi` 和 `4C/8Gi` 两档使用相同业务组合，按日常 200、高峰 300、高峰上界 500 个活跃 Agent 逐档加载。若达到瓶颈，记录首个失败档、最高达标吞吐及 Proxy、KTX、源库、资源或配额中最先饱和的位置。将两档结果按 REQ-0139 现行条件提交扩容判断。
3. **企业级容量验收。** 在 REQ-0139 满足触发条件并获授权后，先测单副本，再在隔离 Docker 环境测 `1 → 2 → N` 的有效吞吐、尾延迟和资源占用，以实测决定副本数。企业级出口覆盖表中全部三个负载档。报告掉一个副本时的可承载业务量、受影响会话与恢复时间，供 REQ-0139 的故障接管合同判定。

企业级各负载档使用独立 Agent 身份和真实 Public MCP 问数，固定题型比例、连接分布、缓存状态和并发配额。按预定到达节奏发出问数，完整计入排队、限流、错误、超时和原计划未发出的尝试。独立记录集中发问的突发工况。复用 P1-78 的题组、正确性和延迟判据，分别记录纯 MCP 与真实宿主 Agent 旅程。确需新增测程档或夹具时，按 P1-78 D13 和 D17 在归属处登记，作为后续验收准备。

各企业级负载档先通过常态判据，再与同一候选、同一档的 WebUI 故障／高压工况配对。WebUI 单独卡死或重启期间，已有合法会话须零非预期断连，新问数须零非预期 502/503 并满足延迟预算。以该拓扑实际生效的控制面自身 CPU 和内存预算为压力分母，CPU、内存和发布争用分别取窗口，按 SC-09 计算各自的有效吞吐，均须达到同档健康对照的 **90% 或以上**。报告常态与 WebUI 故障下各自最高达标的活跃 Agent 档、实测在途量和每分钟按时返回的正确结果数。

## 企业级扩容决策边界

以单机双资源档实测和企业级容量目标复核 REQ-0139 现行触发条件。多副本的会话归属、预算共享与接管判据由 REQ-0139 后续确权。

## 交互合同

- 路由：/admin/roles、/admin/roles/:roleId、/admin/agents、/admin/agents/:userId、/connections
- 基准页：/admin/agents
- 一件事：治理方在规模档与并发写入下完成角色／Agent 授权保存，三类列表保持可用且快速反映新范围
- 状态：首访：正常加载并展示最新列表或编辑底稿，尚无数据时展示正在加载或面板内原因；空：不适用：本条不改变没有数据时的既有空态；加载：读取或提交期间保留既有加载态或既有安全快照降级提示；错误：断网、鉴权失败或服务不可用时面板内写明原因并用该页既有重试；0 条：不适用：本条不改变零条的含义；成功：提交取得持久与运行时确认后展示新授权范围；部分：不适用：本条不引入部分成功
- 主动作：不新增 primary。不做新的页头按钮。保存与重试沿用各页既有主动作与重试入口
- 决定信息：列表可辨识当前最新范围或既有降级提示；编辑页可见保存进度、持久／生效结果及冲突重试原因
- 术语：角色、Agent、连接、数据可能不是最新、正在加载…、保存结果待确认均已登记
- 台账：无新台账
- 状态维度：列表读取态、编辑保存进度、面板内错误与版本冲突分开呈现。同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles｜首访｜主列表｜展示最新角色列表或明确加载状态
- E2｜/admin/roles｜加载｜主列表｜写入期间保持列表可用，无 503 中断
- E3｜/admin/roles｜错误｜主列表面板｜断网、鉴权失败或不可用时写明原因并用既有重试
- E4｜/admin/roles｜成功｜主列表｜快速展示保存后的新授权范围
- E5｜/admin/roles｜主动作｜页头｜不新增主按钮，不做新按钮
- E6｜/admin/roles｜决定信息｜主列表｜可辨识当前列表状态与可刷新入口
- E7｜/admin/agents｜首访｜主列表｜展示最新 Agent 列表或明确加载状态
- E8｜/admin/agents｜加载｜主列表｜写入期间保持列表可用，无 503 中断
- E9｜/admin/agents｜错误｜主列表面板｜断网、鉴权失败或不可用时写明原因并用既有重试
- E10｜/admin/agents｜成功｜主列表｜快速展示保存后的新授权范围
- E11｜/admin/agents｜主动作｜页头｜不新增主按钮，不做新按钮
- E12｜/admin/agents｜决定信息｜主列表｜可辨识当前列表状态与可刷新入口
- E13｜/connections｜首访｜主列表｜展示最新连接列表或明确加载状态
- E14｜/connections｜加载｜主列表｜权限写入期间不受写锁阻塞，保持可用
- E15｜/connections｜错误｜主列表面板｜断网、鉴权失败或不可用时写明原因并用既有重试
- E16｜/connections｜成功｜主列表｜展示最新连接与启用表范围
- E17｜/connections｜主动作｜页头｜不新增主按钮，不做新按钮
- E18｜/connections｜决定信息｜主列表｜可辨识当前列表状态与可刷新入口
- E19｜/admin/roles/:roleId｜首访｜角色编辑区｜呈现最新角色底稿或明确加载状态
- E20｜/admin/roles/:roleId｜加载｜保存区｜确认即进入提交态并防重复点击
- E21｜/admin/roles/:roleId｜错误｜保存区｜版本冲突或暂不可用时保留草稿并提示重新预览或重试
- E22｜/admin/roles/:roleId｜成功｜保存区｜取得持久与运行时确认后展示新权限
- E23｜/admin/roles/:roleId｜主动作｜保存区｜沿用保存权限配置和确认保存
- E24｜/admin/roles/:roleId｜决定信息｜保存区｜连接中断或未完成运行时确认时显示保存结果待确认，恢复后按原操作 ID 核对
- E25｜/admin/agents/:userId｜首访｜Agent 编辑区｜呈现最新 Agent 底稿或明确加载状态
- E26｜/admin/agents/:userId｜加载｜保存区｜确认即进入提交态并防重复点击
- E27｜/admin/agents/:userId｜错误｜保存区｜版本冲突或暂不可用时保留草稿并提示重新预览或重试
- E28｜/admin/agents/:userId｜成功｜保存区｜取得持久与运行时确认后展示新权限
- E29｜/admin/agents/:userId｜主动作｜保存区｜沿用既有 Agent 权限保存动作
- E30｜/admin/agents/:userId｜决定信息｜保存区｜连接中断或未完成运行时确认时显示保存结果待确认，恢复后按原操作 ID 核对

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: None. 沿用既有「数据可能不是最新」「正在加载…」「保存结果待确认」及治理页既有术语。

## v0.45.0 / P1-C：四类核心用户设计增量（仅文档）

> 设计事实源：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5／§3；职责后继 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)。四类是核心读者，不新增站点角色或用户画像。

**增量边界：** 仅补后继职责／工具协议变化的兼容设计与正反证据要求。S5 仍仅 scoped §5／§6；CDP 其余历史 FAIL、I-171-CAT 及 Wave 4a 余量保持原归属，不修改当前已授权实现或旧保护退场顺序。

### Before / After 与四类用户故事

| Before：当前不足 | After：后续可观察行为 |
|---|---|
| 监督器与辅助进程分项已收口，但不等于整个 CDP、WAL 或多副本完成；后继职责与工具名变化可能影响已有配置转发、撤权和回执路径。 | 在后继功能接入时，以原 Token 和原合法请求验证单机写者、保护代次、配置转发及监督器证据仍成立；职责包不变成新的数据面硬门禁。 |

| 核心用户 | 本条承接的故事 | 后续应取得的证据 |
|---|---|---|
| CIO | 权限收窄生效且未授权范围不被合并工具扩大 | 同代权威、净撤权和合法对照 |
| 系统运维 | 知道已验证的监督器范围及未验证余量 | 分项证据与恢复责任 |
| 数据部门 Ops | 正常增补授权／配置仍可提交并查询回执 | 纯 MCP转发及明确双回执 |
| Explorer | 控制面变更与未受影响问数同窗可用 | 原身份、原参数成交 |

### 本次增量的规范顺序

1. 职责、场景名与新旧工具名映射只改变消费适配，不绕过唯一控制面写者、共同提交、增量代次或撤权保护；不引入第二个可写配置进程。
2. 原工具名／参数与后继别名的鉴权、回执和幂等须语义等价；不凭字符串改名生成新的 operation 身份或重放副作用。具体规范化归统一工具合同，本条仅消费并回归。
3. 未受影响合法请求继续成交；受影响但权威未确认时按既有可重试信封恢复，真实撤权仍拒绝。171-F 仍按统一架构硬序退场；不启动 WAL 迁移、守卫 v2、REQ-0139 或新部署支持。

这些要求是待定稿的后继设计；与本条已有确权／已实施范围不同的行为，须先冻结增量合同及迁移，再取得独立运行开发授权。本次不通过包名、模型指引或重启改变现有权限。

### SC 增量（尚未实施／尚未执行）

| 编号 | 可打假的正向与负向判据 | 设计验证面 |
|---|---|---|
| SC-16 | 后继职责／工具适配前后，同一既有 MCP Token 的配置转发、状态及回执可达；未授新能力直调拒绝，不因模板名放行。 | 协议兼容正反对照 |
| SC-17 | 纯增补、受影响范围未确认、真实撤权三类分开判定；未收窄范围在同窗继续成交，恢复后原身份按原参数成功。 | 既有故障矩阵的消费侧回归 |
| SC-18 | 回包丢失后新旧名称重试引用同一逻辑操作与持久回执，不双写、不复活已吊销凭据。 | 幂等／撤权回归设计 |
| SC-19 | 报告逐项引用 §5／§6 已收口证据，其他 CDP／I-171-CAT／Wave 4a 仍按原状态；不从本项推出多副本或全 CDP PASS。 | 范围归属静态核查 |

新增编号不倒灌为旧 S4／S5 出口或历史跑次结果；后续新增／收窄行为由其增量授权与测试台实际跑次判定。仅方法、兼容或证据要求不重开已收口业务合同。

### 最低充分夹具与验证边界

本增量局部正反语义设计默认 **lean**，小批量专属身份／状态样本，优先复用已有 named volume；需要冷启动或恢复时用独立副本，不清共享卷。原合同的规模、资源、性能和故障注入硬门槛保持，不能用 lean 代替；需要规模时按 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) 先 check、复用最低充分档，资源不足只调限额不重灌。

纯 MCP 验约束与同入口合法恢复；涉及既有 WebUI 可见面时另做真实前台浏览器＋即时计时，并与 API 耗时分列，不新增导航或移动端范围。本轮只修文档，不启动 Compose、不造数、不执行测试台用例；未来执行会话按治理 down 保卷。
