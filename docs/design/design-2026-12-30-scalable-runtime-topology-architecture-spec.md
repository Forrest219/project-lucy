# 可扩展运行时拓扑与进程角色架构总纲（提案草稿）

| 元数据 | 内容 |
| :--- | :--- |
| 文档名称 | 可扩展运行时拓扑与进程角色架构总纲（Scalable Runtime Topology & Process-Role Architecture） |
| 文档类型 / 版本 | Architecture & Governance Specification（全平台第四份同级总纲） / v0.2-draft |
| 日期 | 2026-12-30（v0.2-draft：吸收与三份既有总纲 10 项交叉核对结论及 `ADJ-015`–`ADJ-018` 裁定） |
| 关联需求 | [REQ-0367](../backlog/entries/REQ-0367-scalable-runtime-topology-architecture.md)（架构总纲统筹，无独立功能 Spec） |
| 状态 | **v0.2-draft（已完成跨域交叉核对与 `ADJ-015`–`ADJ-018` 裁定登记）**；已纳入产品架构框架为第四份同级总纲，待 S2 独立终审；不构成运行代码开发授权 |
| 授权边界 | 2026-12-30 委托人批准增设本总纲并批准全部 10 项交叉核对修正与 `ADJ-015`–`ADJ-018`；不修改既有三份总纲正文，不改变既有 Spec／Plan／测试台现值，不授权任何运行代码或配置改动 |
| 框架入口 | [产品架构框架与 roadmap 对齐](../roadmap/lucy-20261212-product-architecture-framework.md)（已登记为第四份同级总纲） |
| 核对记录 | [三总纲交叉核对记录](../reviews/2026-12-30-req0367-topology-master-cross-review.md) · [ADJ-015–018](../governance/arch-decisions.md) |
| 同级总纲（拟协同） | [MCP 能力体系总纲](design-2026-12-11-mcp-capability-architecture-spec.md) · [权限与授权体系总纲](design-2026-12-12-permission-authorization-architecture-spec.md) · [治理面统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) |
| 关联设计参考 | [Lucy 产品愿景](../governance/vision.md) · [REQ-0304 加工空间与看板托管架构](design-2026-12-22-agent-workspace-and-dashboard-hosting.md) · [架构冲突裁定台账](../governance/arch-decisions.md) |

---

## 1. 背景、定位与为什么应作为全局总纲扩展

### 1.1 问题背景：无业务数仓存储 ≠ 低计算与消费负载

Lucy 虽然不存储企业原始业务数仓，但在完整的 `Data for AI` 飞轮（**接数 → 治数与调度 → 问询与 API 消费 → 成果托管与反馈回流**）中，承载了五类高资源消耗负载：

1. **WebUI 控制与治理面**：万表规模下的语义/权限编译、读模型投影与审批；
2. **MCP 在线问询网关**：低延迟、高并发的一线交互式 Agent 查询与策略裁决；
3. **Semantic Data API / 批量提取**：大吞吐、长连接、高内存占用的机器数据消费；
4. **Moz 数据治理、评测与定时调度**：周期性突发高 CPU/IO、长耗时异步任务（探查、漂移检测、Canary 评测、定时刷新）；
5. **应用与看板托管（Workspace + Dashboards）**：隔离副本计算、视图加工、快照生成与分发渲染。

如果持续在单进程/单容器内叠加上述负载，会出现两难困境：
- **中小企业**会被沉重的外部中间件与高起步配置劝退；
- **万表级大企业**会在高并发问询、后台治数与定时刷新争抢下频繁出现主线程停顿与 503，无法形成稳定的业务飞轮。

### 1.2 与现有三份总纲的边界分工（为什么是第四份同级总纲）

探查当前[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)可见，现有三份同级总纲分别覆盖了能力、权限与治理面三页读写，但**全平台尚未建立“运行时拓扑与横向扩展”的全局总纲**：

| 同级总纲 | 唯一负责的主题 | 明确不拥有 |
| :--- | :--- | :--- |
| **MCP 能力体系总纲** | 产品能力域、协议原语、工具粒度、命名、注册与兼容接口 | 进程角色拆分、集群状态存储与跨节点调度 |
| **权限与授权体系总纲** | 身份职责、执行授权、数据/知识范围、组合、发权/撤权与跨通道安全不变量（当前基线写明单实例单副本） | 跨节点部署拓扑与存储引擎选型 |
| **治理面统一架构合同** | Agent／角色／令牌三页的读写模型、提交/发布、准入、容量与反乘法资源规则（明确不扩成全平台通用执行引擎） | 跨平面进程隔离、后台 Worker 集群与对象存储分发 |
| **本总纲（拟新增）** | **全平台进程角色划分、单机到多节点集群演进拓扑、状态与产物存储抽象、任务租约调度、跨节点生效与故障隔离不变量** | 具体工具命名（归 MCP）、权限语义与发权规则（归权限总纲）、三页读写状态机细节（归治理面合同） |

将其确立为第四份同级总纲，可避免 `REQ-0198`（Semantic Data API）、`REQ-0304`（加工空间与看板托管）、`REQ-0318`（异步导出）以及 Moz 治数调度各自演进出互不兼容的进程模型、本地状态和调度器。

---

## 2. 架构设计原则与八条不变量（`TOPO-01`–`TOPO-08`）

本架构参考 **Tableau Server 的“单机开箱即用 + 多节点按进程角色横向扩展”** 思想，同时结合现代容器化实践，**舍弃其自研重型集群协调器（TSM / ZooKeeper）与节点间点对点 File Store 同步**，改用数据库租约与对象存储抽象实现轻量集群。

| 规则 | 主题 | 核心要求 |
| :--- | :--- | :--- |
| **TOPO-01** | 单镜像多角色 | 同一套应用镜像通过启动角色配置（`LUCY_NODE_ROLE`）运行在单机合体模式或任意独立角色模式；业务代码不区分“单机版”与“集群版”。 |
| **TOPO-02** | 在线消费与后台重任务物理可隔离 | 借鉴 Tableau“Backgrounder 与 VizQL 严格分离”铁律：所有异步/定时/批处理重任务统一归入 `worker` 角色，集群态可部署至独立子服务器，严禁抢占在线 `query` 节点的 CPU 与事件循环；T1 单机 `role=all` 内的轻 `worker` 须严格服从治理面合同 §4 准入配额与内存余量账，不得饿死吊销等安全动作。 |
| **TOPO-03** | 计算节点无状态，状态与产物双层抽象 | `query`、`worker` 等计算节点不持有不可丢失的本地权威状态；所有持久化能力收口为 `StateStore`（结构化状态）与 `ArtifactStore`（不可变大产物/快照）两层接口。`control` 节点保持单活单写者（`ADJ-015`）；`/mcp` 会话态按 `ADJ-018` 分阶段承接（首期粘性路由 + `REQ-0319` 重建，进阶外置至 `StateStore`）。 |
| **TOPO-04** | 不可变版本化编译产物分发 | 控制面在提交期完成语义与策略编译，产出带单调代次（`generation`）的不可变 `Policy/Semantic Bundle` 写入 `ArtifactStore`；所有消费与后台节点按代次拉取并本地只读缓存，消除多节点重复编译风暴。 |
| **TOPO-05** | 跨节点撤权即时屏障与发布分轨 | 遵循 `ADJ-016` 将发布分轨：普通语义/资产更新允许异步拉取切换 `PolicyBundle`；**安全撤权/收窄/停用动作**返回确认前须将单调 `revocation_seq` 落盘 `StateStore` 并完成活跃 `query`/`worker` 节点保护确认（超时未 ACK 节点自动 `fail-closed` 拒绝新请求，沿用 `REQ-0171` 3 s 保护确认语义），敏感输出/流块发送前校验 `revocation_seq`，确保集群态仍严格满足 `AUTH-08`。 |
| **TOPO-06** | 持久化任务租约，零自研协调器 | Moz 治数、评测、漂移巡检、看板定时刷新与异步导出统一走持久化任务表＋租约领取（集群态基于 PostgreSQL `FOR UPDATE SKIP LOCKED`），不引入 ZooKeeper 等重型协调服务，不写死进程内裸定时器。 |
| **TOPO-07** | 单机起步底线不退化 | 中小企业默认单机档（`T1`）保持 **`2C / 4Gi` 单容器 + SQLite + 本地卷**，零外部数据库或对象存储依赖；所有扩展角色默认关闭，不得为兼容集群而抬高中小企业起步门槛。 |
| **TOPO-08** | 故障单向隔离与诚实降级 | 后台 `worker` 满载、空间 `workspace` 宕机或对象存储短暂抖动不得击穿核心在线 MCP 问数；高可用与多副本能力按实际部署档位诚实披露（单机档继续遵循 MCP 总纲 STORY-08 不虚标高可用）。 |

---

## 3. 五类标准进程角色（Process Roles）

借鉴 Tableau Server 的进程角色分工，将 Lucy 全链路负载拆为 5 个清晰角色：

| 进程角色 | 对应 Tableau 概念 | 核心职责 | 负载特征 | 扩展与隔离策略 |
| :--- | :--- | :--- | :--- | :--- |
| **`gateway`** | Gateway | 统一入口、TLS 终结、按路径路由（`/mcp`、`/api/v1/data/*`、`/dashboards/*`、`/admin/*`）与限流；T2/T3 首期对 `/mcp` 启用 `Mcp-Session-Id` 粘性路由（`ADJ-018`） | 低计算、高连接并发 | 复用标准反向代理（Nginx / K8s Ingress），无状态多副本 |
| **`control`** | Application Server | WebUI 控制台、配置写入、Diff 审批、提交期编译不可变 `PolicyBundle`、读模型构建、草稿预览缓存（`previewId`）与撤权登记 | 写低频、编译阶段 CPU/内存尖峰 | **单活单写者（Active-Standby，`ADJ-015`）**；提交期编译一次、读取期 O(页大小) 投影，零 Redis 依赖 |
| **`query`** | VizQL Server | **一线数据消费平面**：MCP 在线问询网关、Semantic Data API 批量取数、托管看板只读渲染与查看鉴权 | 延迟敏感（MCP）与吞吐敏感（Data API）并存 | **无状态横向多节点扩容**；节点内对 MCP 与 Data API 设独立并发舱壁，必要时可拆为 `query-mcp` 与 `query-api` 子角色 |
| **`worker`** | Backgrounder | **后台计算与调度平面**：Moz 数据治理探查、Canary 质量评测、结构漂移巡检、看板定时刷新、大明细异步导出与冷归档 | 周期性突发高 CPU/IO、长耗时 | **拆到独立子服务器横向扩容**；**禁止持有全局超级凭据**，每条任务租约显式绑定最小执行主体与 `policy_rev`/`revocation_seq`（`AUTH-05`/`06`/`10`），支持按任务类型设并发配额、随时暂停或降级 |
| **`workspace`** | Data Engine (Hyper) | **可选加工与托管计算引擎**：隔离空间数据库（首期 PostgreSQL / 大规模演进 StarRocks）、受限视图试算与副本存储 | 有状态、强磁盘 IO 与内存 | 可选独立部署（参考 [REQ-0304 架构](design-2026-12-22-agent-workspace-and-dashboard-hosting.md)）；停用或宕机时不影响核心问数 |

---

## 4. 双层存储与跨节点协同机制

### 4.1 双层存储适配器（同接口，按部署档位切换实现）

| 抽象层 | 承载内容 | T1 单机档实现 | T2/T3 集群档实现 |
| :--- | :--- | :--- | :--- |
| **`StateStore`** | 配置与授权元数据、单调 `generation` 与撤权序号（`revocation_seq`）、节点心跳状态表、任务队列与运行租约、**必须耐久的义务审计（`prepare`/`commit`/`delivered`，保持 fail-closed）**与消费计量账本 | 内置 **SQLite（WAL）** | 外部 **PostgreSQL**（支持 `SKIP LOCKED` 任务租约与多节点事务一致性） |
| **`ArtifactStore`** | 不可变语义/策略编译产物（`PolicyBundle@gen`）、带授权摘要元数据的托管看板不可变快照（`Snapshot@rev`，承接 `GAP-PERM-01`）、导出结果文件与辅助大体积 IO/trace 冷归档 | 本地持久化卷（Local Volume） | **S3 兼容对象存储（S3 / MinIO / OSS / COS）** + 节点本地只读缓存 |

### 4.2 跨节点协同数据流（无点对点同步，无协调器）

1. **普通发布与热生效**：`control` 提交非撤权类资产或语义变更 → 编译不可变 `PolicyBundle@gen+1` → 写入 `ArtifactStore` → 在 `StateStore` 原子推进生效 `generation`；各 `query`/`worker` 节点通过 `LISTEN/NOTIFY` 或轻量轮询拉取不可变包至本地缓存，原子切换内存指针。
2. **安全撤权与 `runtimeAck` 保护屏障（`ADJ-016` / `ADJ-017`）**：令牌吊销、Agent 停用、角色收权或分发上限收缩时，`control` 将单调 `revocation_seq` 写入 `StateStore` 并向活跃 `query`/`worker` 节点广播保护通知，在返回撤权确认前等待节点 ACK（沿用 `REQ-0171` 3 s 保护确认语义；超时未确认节点自动进入 `fail-closed` 拒绝新请求）；T2/T3 下 `runtimeAck` 语义为“全部在线且未摘流的 `query` 节点已确认切换或进入保护屏障”，与 `persisted`、`readModelRev` 严格分离。
3. **后台任务调度与最小身份（`I-TOPO-03`）**：`worker` 子服务器按任务类型权重竞争 `StateStore` 中的待执行任务租约（含心跳续租与超时回收）；每条任务显式绑定最小执行身份与 `policy_rev`/`revocation_seq`，启动前与写入 `ArtifactStore` 前复核当前授权，失败自动隔离且不覆盖已生效快照。
4. **集群健康观测（`I-TOPO-10`）**：不新增平行集群运维 MCP 工具；T2/T3 扩展时在现有 `obs_status_get`（`ADJ-005`）响应中追加可选脱敏 `topology`/`nodes[]` 摘要（角色、心跳存活、生效 `generation` 与队列积压数）。

---

## 5. 一套代码，三档渐进式部署拓扑

```mermaid
flowchart TB
  subgraph T1["T1 轻量单机档（中小企业 / 仅配 Lucy）"]
    N1["单容器 lucy (role=all)<br/>WebUI + MCP + 轻 Worker<br/>2C/4Gi 起步 · SQLite + 本地卷 · 扩展默认关闭"]
  end

  subgraph T2["T2 分离增强档（成长企业 / 开启飞轮）"]
    LB2["入口网关"] --> C2["Control + Query 节点"]
    W2["独立 Worker 子服务器<br/>(Moz 治数 / 评测 / 刷新)"]
    WS2["Workspace 子服务器<br/>(空间计算 PG)"]
    C2 --- ST2[("SQLite/PG + 本地卷/对象存储")]
    W2 --- ST2
    W2 --> WS2
  end

  subgraph T3["T3 横向集群档（万表大企业 / 完整高并发飞轮）"]
    LB3["负载均衡 / Ingress"] --> Q3["Query 节点集群 1..N<br/>(MCP + Data API + 看板渲染)"]
    LB3 --> C3["Control 节点<br/>(WebUI + 提交期编译)"]
    W3["Worker 子服务器集群 1..M<br/>(Moz 治数 / 评测 / 导出 / 定时刷新)"]
    WS3["Workspace 引擎集群<br/>(空间 PG / StarRocks)"]

    C3 --> PG3[("外部 PostgreSQL<br/>元数据 / 撤权账本 / 任务租约")]
    Q3 --> PG3
    W3 --> PG3
    C3 --> S3[("S3 / MinIO 对象存储<br/>不可变语义包 / 快照 / 归档")]
    Q3 --> S3
    W3 --> S3
    W3 --> WS3
  end
```

| 档位 | 适用客户 | 节点形态 | 典型资源 | 支撑能力 |
| :--- | :--- | :--- | :--- | :--- |
| **T1 轻量单机档** | 中小企业、PoC、单一问数场景 | 1 容器（`role=all`），SQLite + 本地卷 | `2C/4Gi`–`4C/8Gi` | 接数、治理、纯 MCP 问数；开箱即用，零外部依赖 |
| **T2 分离增强档** | 成长型企业、开启治数与看板飞轮 | 主节点（`control`+`query`）+ 独立 `worker` / `workspace` 子服务器 | 按节点独立配额 | 在线问数与后台治数/刷新物理隔离，单点重负载不拖垮一线消费 |
| **T3 横向集群档** | 万表级大企业、高并发多 Agent 消费 | 外部 PG + 对象存储；`query` 1..N 水平扩缩；`worker` 1..M 水平扩缩；`workspace` 独立演进 | 弹性多机 / K8s | 万表治理、高并发 MCP & Data API、大规模定时刷新看板与完整飞轮 |

---

## 6. 与现有总纲及核心 REQ 的对齐与差集

按[产品架构框架 §4–§5](../roadmap/lucy-20261212-product-architecture-framework.md)要求，显式列出与现有总纲的衔接与待裁定差集：

1. **与权限与授权体系总纲（v1.0）**：
   - 现状：其 §1.1/§8.4 写明“当前仍按单实例单副本边界设计”；§8.2（`AUTH-08`）要求撤权确认后不得安排新的越权输出；§9 要求敏感释放前耐久审计并标注 `GAP-PERM-01`。
   - 已裁定衔接（`ADJ-015` / `ADJ-016`）：`control` 保持单活单写者；集群态安全撤权与普通发布分轨，引入单调 `revocation_seq`＋活跃节点保护确认（超时 `fail-closed`）；义务审计直写共享 PG；`worker` 严禁持超级权限，任务租约绑定最小执行身份；`ArtifactStore` 快照元数据统一承接 `GAP-PERM-01`。
2. **与治理面统一架构合同（v1.1）**：
   - 现状：确立了三页“提交期编译、读取期投影”、`previewId` 内存缓存、三回执分离及 §4 安全动作准入优先权。
   - 已裁定衔接（`ADJ-015` / `ADJ-017`）：`control` 单活保证 `previewId` 内存缓存与反乘法准入账本原样成立；T2/T3 下 `runtimeAck` 升级为跨节点确认语义，三回执继续严格分离；T1 单机内轻 `worker` 服从 §4 准入配额，不饿死安全动作。
3. **与 MCP 能力体系总纲（v0.10-draft）**：
   - 现状：STORY-08 要求诚实披露单副本边界；Streamable HTTP 依赖 `Mcp-Session-Id`；`ADJ-005` 收敛运维探针为 `obs_status_get`。
   - 已裁定衔接（`ADJ-018`）：T1 继续诚实披露单副本，T3 须经多节点故障切换 UAT 后方可宣称高可用；`/mcp` 首期通过 `gateway` 粘性路由 + `REQ-0319` 重建承接，T3 进阶外置轻量会话元数据至 `StateStore`；集群拓扑健康复用 `obs_status_get` 脱敏扩展，不新增平行运维工具。
4. **对后续核心飞轮需求的统一约束**：
   - **`REQ-0198`（Semantic Data API）**：必须以无状态契约实现于 `query` 角色，与 MCP 共享 `PolicyBundle@gen` 但使用独立并发舱壁。
   - **`REQ-0304`（加工空间与看板托管）**：复用 `worker` 租约调度与 `ArtifactStore` 快照分发、`workspace` 可选引擎边界，不另造私有调度或存储协议。
   - **`REQ-0318`（大明细异步导出）**：导出作业走统一 `worker` 任务租约，导出产物走 `ArtifactStore`。
   - **Moz 数据治理与评测飞轮**：探查、CoModel 起草、Canary 评测与漂移巡检全部作为标准 `worker` 任务类型接入，不占用在线 `query` 资源。

---

## 7. 分阶段演进路径（不打断当前发版节奏）

本总纲**不要求暂停当前版本去重写系统**，而是分四波渐进落地，每波都可独立验证：

| 波次 | 目标 | 关键交付 | 对中小企业 T1 的影响 |
| :--- | :--- | :--- | :--- |
| **Wave 0：契约与边界止血** | 防止新增耦合 | 冻结 5 角色边界、定义 `StateStore` / `ArtifactStore` / `TaskLease` 内部接口；新需求禁止直接依赖进程内共享内存与裸 `setInterval` | 零影响，零新增依赖 |
| **Wave 1：角色可分拆** | 先解决“后台打爆在线” | 支持按 `LUCY_NODE_ROLE` 将 `control`、`query`、`worker` 拆分为独立容器进程（延续现有 split runtime 演进） | 默认仍可 `role=all` 单容器运行 |
| **Wave 2：状态外置与横向集群** | 解锁多副本水平扩展 | 实现 `StateStore(PostgreSQL)` 与 `ArtifactStore(S3/MinIO)` 适配器；支持 `query` 多节点无状态扩展与 `worker` 子服务器独立扩容 | T1 继续默认 SQLite + 本地卷，完全不受影响 |
| **Wave 3：全飞轮规模认证** | 万表 + 完整闭环 | 在 T2/T3 拓扑上完成万表高并发压测、故障切换 UAT，并承载 `REQ-0304` 看板托管与 Moz 治数全量飞轮 | 可按需平滑从 T1 升级至 T2/T3 |

---

## 8. 接入全局总纲的后续治理动作（待委托人确认）

依[产品架构框架 §5](../roadmap/lucy-20261212-product-architecture-framework.md)与仓库三台账治理规范，若确认将本提案升级为全局第四份同级总纲，建议按以下顺序推进：

1. **登记常青需求池**：在 `docs/backlog/README.md` 新建稳定 `REQ`（统筹需求，类比权限总纲的 `REQ-0258`），阶段置 `S0/S1`；
2. **交叉核对与冲突登记**：与现有三份总纲做逐条交叉核对（重点是权限总纲 §1.1 单实例边界、撤权延迟窗口 SLA、治理面合同读模型发布协议），将明确差集记入 [`docs/governance/arch-decisions.md`](../governance/arch-decisions.md)；
3. **注册进产品架构框架**：更新 [`docs/roadmap/lucy-20261212-product-architecture-framework.md`](../roadmap/lucy-20261212-product-architecture-framework.md) §1 总纲分工表，登记本总纲的主题、版本、依赖接口与批准状态；
4. **独立终审与确权（S2）**：完成独立架构终审后再作为后续 `REQ-0198`、`REQ-0304`、Moz 治数调度等专项 Spec 的硬性“架构对齐”依据。

---

## Terminology Compliance

This proposal follows `webui/docs/00-product-terminology-standard.md`.

New terms: 本稿为架构设计提案草稿，`TOPO-01`–`TOPO-08` 与进程角色标识（`gateway`/`control`/`query`/`worker`/`workspace`）仅用于部署与架构治理，暂不新增面向最终用户的产品术语或导航入口；若后续转正并引入用户可见配置项，须按术语规范另行登记。
