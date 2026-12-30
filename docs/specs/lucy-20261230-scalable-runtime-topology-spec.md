# 可扩展运行时拓扑与进程角色架构实施 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 架构底座功能 Spec / v0.1-draft |
| 日期 / 基线 | 2026-12-30 · main（以总纲 v0.2-draft 与 ADJ-015–018 为基线） |
| 稳定 ID | [REQ-0367](../backlog/entries/REQ-0367-scalable-runtime-topology-architecture.md) · [实施计划](../plans/lucy-20261230-scalable-runtime-topology-plan.md) |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft 套件起草完成，待 S2 独立终审与确权；未获运行代码开发授权 |
| 授权边界 | 仅 Spec／Plan／UAT 套件起草；未获 S2 终稿确权与 S3 开发授权，禁止改运行代码、部署配置或导航 IA |
| 目标版本 | —（跨版本架构底座演进，Wave 0–3 分波次合入，不入既有核心分母） |
| 台账号 | [UAT-SUITE-REQ0367-SCALABLE-RUNTIME-TOPOLOGY](../qa/uat/suites/req0367-scalable-runtime-topology/suite.md)（NOT RUN） |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [架构总纲](../design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md) · [产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [产品愿景](../governance/vision.md) · [三总纲交叉核对](../reviews/2026-12-30-req0367-topology-master-cross-review.md) |
| 架构对齐 | AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 · AUTH-05 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · 治理面 §4 · MCP §1.3 · ADJ-005 · ADJ-015 · ADJ-016 · ADJ-017 · ADJ-018 |
| 夹具档／复用 | `lean`（T1 单机底线与 T2/T3 角色隔离、撤权屏障、故障切换验证均使用隔离 Docker Compose `lean` 夹具及小批量自建，不将万表 `target-10k` 列为单功能必做出口；MIP linked） |

## 闭口层级

- 层级：功能合同
- 本条承诺：将[可扩展运行时拓扑总纲 v0.2-draft](../design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md) 落地为可验证的进程角色契约、双层存储接口（`StateStore` / `ArtifactStore`）、安全撤权与普通发布分轨屏障、持久化任务租约、MCP 粘性会话与多节点健康观测，实现同一镜像从 T1 单机（`2C/4Gi`）到 T2/T3 横向集群的平滑演进。
- 本条出口：SC-01–SC-14 的单测、集成测试与隔离 Docker Compose（T1 单机 + T2/T3 多节点模拟）正反 UAT 证据；Wave 0–3 按波次独立收口。
- 不在本条出口：客户 K8s / Helm 生产交付运维、自研集群协调器（ZooKeeper/TSM）、多活多写 `control` 节点、Redis 外部缓存引入、万表容量摸高（另归独立容量专项）、以及 `REQ-0198`/`REQ-0304`/`REQ-0318` 自身业务功能实现。
- 上线关系：本条功能合同收口 ≠ UAT PASS ≠ 可上线。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本 Spec 不新增或修改任何 WebUI 页面、路由、导航菜单项、Tab 或前端视觉组件；仅规范服务端运行时进程角色、存储适配层、跨节点协同协议及现有 `obs_status_get` 运维探针的可选脱敏 `topology` 扩展字段。
- 不改变：现有 WebUI 路由、导航 IA、页面布局、控件行为及前端术语。

## 产品取舍

- 任务：解决 Lucy 在承载 WebUI、MCP 问询、Semantic Data API、应用/看板托管与 Moz 治数调度五类高资源消耗负载时的单机资源争用瓶颈，支撑中小企业单机开箱即用与大规模企业按节点横向扩展，形成完整 Data-for-AI 飞轮。
- 取舍：借鉴 Tableau Server 按进程角色分治（`gateway`/`control`/`query`/`worker`/`workspace`）但舍弃重型协调器（TSM/ZooKeeper）与节点间文件同步；`control` 固定单活单写者（`ADJ-015`）以规避分布式锁与 Redis 复杂度；T1 默认保持 `2C/4Gi` 单容器 + SQLite + 本地卷零外部依赖（`TOPO-07`），仅在 T2/T3 切外部 PostgreSQL + 对象存储；不引入独立集群运维 MCP 工具（复用 `obs_status_get`）。
- 可验证结果：同一镜像在 T1 单机档纯 MCP 问数与管理面零回归；在 T2/T3 集群档实现 `worker` 满载不拖垮 `query` 在线问数（零 503）、撤权在全集群即时生效（`AUTH-08` 零越权放行）、单 `query` 或单 `worker` 节点宕机后可自愈或租约接管。

## 四画像判定

依据 [`docs/governance/user-personas.md`](../governance/user-personas.md)：

| 画像 | 判定 | 说明与补偿 |
|---|---|---|
| **问数方（Explorer / 纯 MCP）** | `↑` | 后台重任务拆至独立 `worker` 后在线问数延迟更稳、503 显著下降；T2/T3 通过 `gateway` 粘性路由 + `REQ-0319` 重建保持纯 MCP 零感知，不要求新增 WebUI 登录。 |
| **治理方（数据部门 Ops）** | `＝` | WebUI 控制面操作、三回执（`persisted`/`runtimeAck`/`readModelRev`）与草稿翻页（`previewId`）语义保持一致；单活 `control` 消除翻页 409 退化风险。 |
| **运维方（系统运维）** | `↑` | 同一镜像通过 `LUCY_NODE_ROLE` 从 T1 单机平滑演进至 T2/T3 集群；零 ZooKeeper/Redis 额外维护；通过 `obs_status_get` 脱敏 `topology` 视图观测各节点心跳、代次与队列水位。 |
| **管理层（CIO / Owner）** | `↑` | T1 到 T3 演进不破坏 `AUTH-08` 撤权即时屏障与 `AUTH-10` 义务审计 fail-closed；按实际档位诚实披露高可用边界，支撑企业级安全合规与飞轮扩张。 |

全四画像均无 `↓` 退化。

---

## 1. 进程角色与启动契约（`TOPO-01` / `TOPO-02` / `TOPO-07`）

### 1.1 标准角色枚举

通过环境变量 `LUCY_NODE_ROLE` 控制同一镜像启动的角色集合（默认 `all`）：

| `LUCY_NODE_ROLE` | 启用的模块 | 允许实例数 | 权威状态依赖 |
|---|---|---|---|
| `all`（默认，T1） | `control` + `query` + 轻 `worker` | 1（单机单副本） | SQLite（WAL）+ 本地卷 |
| `control` | WebUI 后端、配置写事务、提交期编译 `PolicyBundle`、读模型构建、`previewId` 缓存、撤权协调器 | **1 活（Active-Standby，`ADJ-015`）** | `StateStore`（PG）+ `ArtifactStore`（S3/本地） |
| `query` | MCP 问询网关、Semantic Data API、托管看板只读渲染与查看鉴权 | **1..N 无状态水平扩展** | 只读消费 `PolicyBundle@gen` + 校验 `StateStore` 撤权序号与义务审计直写 |
| `worker` | 后台任务租约消费者（Moz 治数、Canary 评测、漂移巡检、看板定时刷新、异步导出、冷归档） | **1..M 水平扩展** | `StateStore` 租约表 + `ArtifactStore` 写入产物 |
| `workspace` | 可选加工空间服务与空间引擎（对接 `REQ-0304` 边界） | 独立可选 | 独立空间 PG（与核心 `StateStore` 隔离） |

- 启动校验：若 `LUCY_NODE_ROLE` 非法或集群模式（非 `all`）下未配置共享 `StateStore`/`ArtifactStore` 连接参数，进程必须 **fail-fast 退出并给出明确中文/结构化诊断**，禁止静默回退到本地 SQLite 造成脑裂。
- T1 单机底线：未设置 `LUCY_NODE_ROLE` 或设为 `all` 时，不得要求配置外部 PostgreSQL 或 S3；`2C/4Gi` 资源下行为与现行单机合同完全一致，且内置轻 `worker` 受治理面 §4 准入配额约束，严禁饿死吊销等安全动作。

---

## 2. 双层存储抽象接口（`TOPO-03` / `TOPO-04`）

### 2.1 `StateStore` 接口契约

收口所有跨节点共享的结构化状态，禁止任何模块在非 `control` 节点直接读写本地配置或审计 SQLite 文件：
1. **配置与代次元数据**：当前生效 `policy_rev`、`generation`、单调 `revocation_seq`、不可变产物索引指针（`bundle_uri`、`sha256`）。
2. **节点状态与心跳表（`runtime_nodes`）**：记录 `node_id`、`role`、`applied_generation`、`applied_revocation_seq`、`last_heartbeat_at`、`draining` 状态。
3. **持久化任务租约表（`background_tasks`）**：字段含 `task_id`、`task_type`、`actor_principal`（最小执行身份，禁止全局超管）、`policy_rev`、`min_revocation_seq`、`lease_owner`、`lease_expires_at`、`status`、`idempotency_key`。
4. **义务审计写入端口（`AUTH-10`）**：`prepare`/`commit`/`delivered` 强制直写 `StateStore`，不可用时 fail-closed 拒绝释放敏感内容。

- T1 实现：`SqliteStateStore`（WAL 模式，单机进程内事务）。
- T2/T3 实现：`PostgresStateStore`（任务领取使用 `SELECT ... FOR UPDATE SKIP LOCKED`，事件通知使用 `LISTEN/NOTIFY` 辅以短周期兜底轮询）。

### 2.2 `ArtifactStore` 接口契约

收口所有不可变大体积产物（写一次、只读消费、带内容摘要 `sha256` 校验）：
- `PolicyBundle@gen`：控制面提交期编译产物（策略 IR + 脱敏目录索引 + 工具注册表快照）；
- `Snapshot@rev`：托管看板不可变快照及授权摘要元数据（承接 `GAP-PERM-01`）；
- 异步导出文件与辅助大体积 IO/trace 冷归档。
- T1 实现：`LocalFsArtifactStore`（原子写临时文件 + rename）；T2/T3 实现：`S3ArtifactStore`（兼容 AWS S3 / MinIO / OSS / COS）+ 节点本地 LRU 只读缓存。

---

## 3. 安全撤权屏障与跨节点 `runtimeAck`（`ADJ-016` / `ADJ-017`）

### 3.1 发布分轨协议

1. **普通发布（非撤权、非收窄）**：
   - `control` 提交事务 → 编译 `PolicyBundle@gen+1` 写入 `ArtifactStore` → 在 `StateStore` 推进 `generation` → 广播通知；
   - `query`/`worker` 节点异步拉取不可变包并校验 `sha256` 后原子切换内存指针，上报 `applied_generation`。
2. **安全撤权/收窄/停用（Token 吊销、Agent 停用、Role 收权、分发上限收缩）**：
   - `control` 在提交前/提交事务中推进 `StateStore` 单调 `revocation_seq`；
   - 向所有在线且未摘流的 `query`/`worker` 节点发送高优先级撤权屏障通知，等待节点更新本地 `applied_revocation_seq` 并返回保护 ACK（超时上限沿用 `REQ-0171` 3 s）；
   - **节点侧 fail-closed 保险丝**：每个 `query`/`worker` 节点维护 `StateStore` 心跳租约（如超过保护阈值未连上 `StateStore` 确认最新 `revocation_seq`），自动切换为 `fail-closed` 拒绝新受保护请求并中止在途敏感流块输出，避免脑裂放行；
   - `control` 仅在所有活跃节点确认或超期节点已确认摘流/进入 `fail-closed` 后，方返回撤权成功确认，严格守住 `AUTH-08`。

### 3.2 三回执分离（`ADJ-017`）

保持治理面合同 §2.4 三个字段互不复用：
- `persisted`：`StateStore` 权威事务已提交；
- `runtimeAck`：T1 为本地 IPC 数据面确认；T2/T3 为全部在线且未摘流的 `query` 节点已确认切换至目标 `generation`/`revocation_seq` 或已进入保护屏障；
- `readModelRev` / `readModelReady`：仍由单活 `control` 同步发布（≤ 2 s），语义不变。

---

## 4. MCP 会话、后台最小身份与集群运维观测（`ADJ-018` / `I-TOPO-03` / `I-TOPO-10`）

1. **MCP 会话粘性与故障自愈（`ADJ-018`）**：
   - T2/T3 首期由 `gateway` 按请求头 `Mcp-Session-Id` 做一致性粘性路由至固定 `query` 节点；当目标 `query` 节点宕机或摘流，请求落入健康 `query` 节点后触发 `REQ-0319` 无感会话重建，合法纯 MCP 问数可继续成交；
   - T3 进阶支持将轻量会话元数据（`sessionId`、`agentId`、`profile`、`generation`）持久化至 `StateStore`，消除粘性路由依赖。
2. **`worker` 最小执行身份（`I-TOPO-03`）**：
   - `worker` 进程不持有全局超级管理员 Token；
   - 每条任务启动前按 `actor_principal` + 当前 `revocation_seq` 复核执行授权；写入 `ArtifactStore` 前再次复核，撤权后立即终止任务并丢弃未提交产物。
3. **集群健康探针扩展（`I-TOPO-10`）**：
   - 不新增平行集群运维 MCP 工具；
   - 现有 `obs_status_get`（`ADJ-005`）在 T2/T3 模式下增加可选脱敏 `topology` 对象（`mode: "single" | "cluster"`、`nodes[]` 仅含 `nodeId`/`role`/`healthy`/`appliedGeneration`/`appliedRevocationSeq`、`pendingTaskCounts`），严格脱敏不返回连接串、凭据或业务数据。

---

## 5. 核心流程（伪代码）

```text
# 1. Control 安全撤权提交与跨节点屏障 (ADJ-016 / ADJ-017)
commitSecurityRevocation(op):
  acquireControlSingleWriterLock()
  tx = StateStore.begin()
  newSeq = tx.incrementRevocationSeq()
  tx.persistRevocation(op, newSeq)
  tx.commit()                                  # persisted = true
  activeNodes = StateStore.listActiveNodes(roles=[query, worker])
  broadcastRevocationBarrier(newSeq)
  ackResult = waitNodeAcksOrFailClosed(activeNodes, newSeq, timeout=3000ms)
  readModel = publishControlReadModel(timeout=2000ms)
  return { persisted: true, runtimeAck: ackResult.allProtected, readModelReady: readModel.ready }

# 2. Query 节点受保护请求执行 (TOPO-03 / TOPO-05 / AUTH-08 / AUTH-10)
handleQueryRequest(req):
  if StateStore.heartbeatAgeMs() > FAIL_CLOSED_THRESHOLD_MS:
    return 503("REVOCATION_BARRIER_UNAVAILABLE")
  bundle = LocalCache.getActiveBundle()
  subject = authenticate(req, bundle)
  if subject.revokedAtSeq <= LocalState.appliedRevocationSeq:
    return 401/403("REVOKED")
  result = executeGovernedQuery(req, subject, bundle)
  # 敏感输出前复核最新撤权屏障 + 义务审计直写 StateStore (fail-closed)
  if StateStore.currentRevocationSeq() > LocalState.appliedRevocationSeq:
    refreshRevocationBarrierOrReject()
  StateStore.durablyPrepareAudit(req, subject, result.meta)
  return releaseOutput(result)

# 3. Worker 节点租约任务执行 (TOPO-06 / I-TOPO-03)
workerLoop():
  task = StateStore.claimNextTaskWithSkipLocked(workerId, supportedTypes, leaseTtl)
  if !task: sleep(backoff); continue
  if !verifyTaskPrincipalStillAuthorized(task.actor_principal, task.policy_rev):
    StateStore.markTaskAborted(task.id, "AUTHORIZATION_REVOKED"); continue
  artifact = runTaskWithHeartbeatRenew(task)
  if !verifyTaskPrincipalStillAuthorized(task.actor_principal, task.policy_rev):
    discard(artifact); StateStore.markTaskAborted(task.id, "REVOKED_BEFORE_COMMIT"); continue
  uri = ArtifactStore.putImmutable(artifact, sha256)
  StateStore.markTaskCompleted(task.id, uri, sha256)
```

---

## 6. 验收标准（正反验收矩阵）

| 编号 | 波次 | 类型 | 验收场景与可核对出口 |
|---|---|---|---|
| **SC-01** | Wave 0 | 正向 | T1 默认 `role=all` 启动零外部依赖（无 PG/S3 环境变量），`2C/4Gi` 下纯 MCP 问数与管理面三页功能 100% 回归通过。 |
| **SC-02** | Wave 0 | 反向 | 非法 `LUCY_NODE_ROLE` 或非 `all` 角色缺失 `StateStore`/`ArtifactStore` 配置时，进程 fail-fast 退出并给出结构化错误，不静默回退本地 SQLite。 |
| **SC-03** | Wave 0 | 正向 | `StateStore`（SQLite/PG）与 `ArtifactStore`（LocalFS/S3）契约测试套全绿，产物 `sha256` 校验损坏时拒绝加载并保留上一有效代。 |
| **SC-04** | Wave 1 | 正向 | 隔离 Compose 按 `control` + `query` + `worker` 拆分独立容器运行，合法纯 MCP 问数、控制面发布与后台任务均端到端成交。 |
| **SC-05** | Wave 1 | 正反 | 压满 `worker` 容器 CPU/内存（模拟 Moz 治数/大导出突发负载），同期 `query` 容器纯 MCP 问数零 503 且 P95 延迟无显著劣化；停掉 `worker` 容器时 `query` 与 `control` 仍可用。 |
| **SC-06** | Wave 1 | 反向 | T1 单机 `role=all` 启用轻 `worker` 负载时，触发安全吊销动作仍优先获准并及时完成，不被后台重任务饿死（治理面 §4）。 |
| **SC-07** | Wave 2 | 正向 | T2/T3 接入 PostgreSQL + MinIO（S3 兼容），`control` 发布普通语义变更后，多个 `query` 节点按 `generation` 拉取不可变 `PolicyBundle` 热切换成功，零重启、零重复编译。 |
| **SC-08** | Wave 2 | 反向（高危） | 多 `query` 节点下执行 Token 吊销 / Role 收权：撤权返回成功确认后，立即向**全部** `query` 节点发起原凭据请求 100% 被拒（`AUTH-08`）；人工断网隔离其中一个 `query` 节点时，该节点超期自动 `fail-closed` 拒绝新请求，不放行越权。 |
| **SC-09** | Wave 2 | 正反 | 集群态下 `control` 返回的 `persisted`/`runtimeAck`/`readModelRev` 三字段语义准确独立；草稿翻页 `previewId` 在单活 `control` 下 100% 命中无异常 409。 |
| **SC-10** | Wave 2 | 反向 | 集群态模拟 `StateStore` 审计写入不可用时，`query` 节点 fail-closed 拒绝释放敏感内容（`AUTH-10`），不静默降级跳过义务审计。 |
| **SC-11** | Wave 2 | 正反 | 多 `worker` 节点并发竞争同一批任务，`SKIP LOCKED` 保证每条任务恰好被执行一次；击杀执行中 `worker` 后租约超时自动由另一 `worker` 接管完成；任务执行前/提交前主体被撤权则立即中止并丢弃未提交产物（`I-TOPO-03`）。 |
| **SC-12** | Wave 2 | 正反 | 2 个 `query` 节点前挂 `gateway` 粘性路由：纯 MCP 多轮追问连续成交；击杀承接该会话的 `query` 节点后，客户端重发触发 `REQ-0319` 无感重建并继续成交（`ADJ-018`）。 |
| **SC-13** | Wave 2 | 正向 | 系统运维角色调用 `obs_status_get` 返回脱敏 `topology` 节点角色、存活状态、生效代次与队列积压数；响应不含连接串、凭据或业务数据；非运维未授权主体调用仍被拒（`I-TOPO-10`）。 |
| **SC-14** | Wave 3 | 正向 | 在 T2/T3 拓扑上与 `REQ-0198`（Data API）或 `REQ-0304`（Workspace）挂接联调：扩展组件停机或过载时，核心 `query` 纯 MCP 主路径保持可用（`TOPO-08`）。 |

---

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 本 Spec 仅引入部署与架构治理内部标识（`LUCY_NODE_ROLE`、`gateway`/`control`/`query`/`worker`/`workspace`、`StateStore`/`ArtifactStore`、`PolicyBundle`、`revocation_seq`），不新增或变更任何 WebUI 面向最终用户的产品术语或菜单文案；`obs_status_get` 响应新增的 `topology` 字段为脱敏机器诊断结构。
