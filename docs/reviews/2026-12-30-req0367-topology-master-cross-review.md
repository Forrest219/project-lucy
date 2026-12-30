# REQ-0367：可扩展运行时拓扑总纲与现有三份总纲交叉核对记录

| 元数据 | 内容 |
| :--- | :--- |
| 文档类型 / 版本 | Design Review（总纲跨域交叉核对） / v1.0 |
| 日期 | 2026-12-30 |
| 关联需求 | [REQ-0367](../backlog/entries/REQ-0367-scalable-runtime-topology-architecture.md) |
| 核对对象 | [可扩展运行时拓扑总纲 v0.1-draft](../design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md) 对照：① [权限与授权体系总纲 v1.0](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · ② [治理面统一架构合同 v1.1](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) · ③ [MCP 能力体系总纲 v0.10-draft](../design/design-2026-12-11-mcp-capability-architecture-spec.md) |
| 核对结论 | **2026-12-30 委托人批准全部修正**：4 项跨域取舍已正式登记为 [`ADJ-015`–`ADJ-018`](../governance/arch-decisions.md)，全部 10 项核对结论已回写至[拓扑总纲 v0.2-draft](../design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md) 并同步[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)；待 S2 独立终审后升格 `v1.0` |
| 证据边界 | 纯文档条款逐条交叉核对与裁定落盘；未修改既有三份总纲正文、未改运行代码或执行 UAT |

---

## 1. 核对总览

本次核对严格按[产品架构框架 §2（AR-01–06）与 §5](../roadmap/lucy-20261212-product-architecture-framework.md) 执行：检查规则所有权是否重叠、安全与可用性不变量在多节点集群态下是否会被打破、以及对既有单机合同是否存在隐式破坏。

| 对照总纲 | 核对项数 | 实质冲突（需 ADJ 裁定） | 接口对齐约束（补入总纲正文） |
| :--- | :---: | :---: | :---: |
| **权限与授权体系总纲 v1.0** | 4 | **2**（`C-TOPO-01`、`C-TOPO-02`） | 2（`I-TOPO-03`、`I-TOPO-04`） |
| **治理面统一架构合同 v1.1** | 3 | **1**（`C-TOPO-05`） | 2（`I-TOPO-06`、`I-TOPO-07`） |
| **MCP 能力体系总纲 v0.10-draft** | 3 | **1**（`I-TOPO-09` 会话与无状态冲突） | 2（`I-TOPO-08`、`I-TOPO-10`） |
| **合计** | **10** | **4（拟 `ADJ-015`–`ADJ-018`）** | **6** |

---

## 2. 逐条交叉核对明细

### 2.1 对照「权限与授权体系总纲 v1.0」

| 编号 | 冲突 / 接口点 | 权限总纲原文边界 | 拓扑总纲 v0.1-draft 现状 | 风险与拟议裁定 |
| :--- | :--- | :--- | :--- | :--- |
| **C-TOPO-01**<br>（拟 `ADJ-015`） | 单实例单副本边界 vs 多节点扩展 | §1.1 & §8.4：*“当前仍按单实例单副本边界设计……仅按当前单进程共同锁边界设计；引入多写者、分布式锁或多副本由单独架构合同承接。”* | `TOPO-01`/`TOPO-03` 引入 `query`/`worker` 多副本横向扩展 | **裁定建议**：不推翻单写者假设。**控制面 `control` 保持单活（Active-Standby）+ 单写者事务**，不引入多写者并发冲突与分布式锁；多副本仅发生在无状态只读消费（`query`）与租约任务消费（`worker`）。T1 单机原合同完全不变。 |
| **C-TOPO-02**<br>（拟 `ADJ-016`，**高危必改**） | 撤权即时屏障（`AUTH-08`）vs 异步拉取 `PolicyBundle` | §8.2（`AUTH-08`）：*“成功确认收窄、停用或吊销前，完成其持久安全状态、失效与受影响请求／流处理……成功确认后不能安排新的越权输出。”* | §4.2 仅写“各 `query`/`worker` 节点通过轻量轮询或 `LISTEN/NOTIFY` 感知新 `generation` 拉取包” | **高危漏洞**：纯异步拉取存在数十至数百毫秒延迟窗，撤权返回成功确认后，其他 `query` 节点仍可能用旧缓存放行越权请求，**直接违反 `AUTH-08`**。<br>**裁定建议**：将发布分轨——① 普通语义/资产发布允许异步拉取切换 `PolicyBundle`；② **安全撤权/收窄/停用动作**在返回确认前，必须写入 `StateStore` 单调 `revocation_seq` 并完成**集群保护确认**（等待活跃 `query`/`worker` 节点 ACK，或节点侧心跳超时自动 `fail-closed` 拒绝新请求，沿用 `REQ-0171` 3 s 保护确认语义），同时敏感输出/流块发送前校验 `revocation_seq`。 |
| **I-TOPO-03** | `worker` 后台任务执行身份与派生物撤权（`AUTH-05`/`06`/`10`） | §5.3 & §9：*“不得借后台身份、作者身份或服务账号补齐消费者缺权……后台任务须注明实际执行身份、对象范围、策略版本……跨产物撤权传播暂列 `GAP-PERM-01`。”* | `worker` 统一承担 Moz 治数、评测、看板定时刷新、大明细导出 | **对齐约束**：`worker` 节点**禁止持有全局超级凭据**；每条任务租约必须显式绑定最小执行身份（导出绑发起人、看板刷新绑专用报表 SA、评测绑受限评测身份）及 `policy_rev`/`revocation_seq`；任务启动前与写产物前均复核授权。`ArtifactStore` 快照元数据统一承载 `GAP-PERM-01` 的授权摘要校验。 |
| **I-TOPO-04** | 敏感释放前耐久审计（`AUTH-10`） | §6.2 & §9：*“durably prepare this required sensitive release/audit; fail closed if unavailable”* | T2/T3 多 `query` 节点并行处理敏感数据释放 | **对齐约束**：集群态下，**必须耐久的义务审计记录（`prepare`/`commit`/`delivered`）直写共享 `StateStore`（PostgreSQL）**，维持 fail-closed；仅辅助大体积 IO/trace 允许异步缓冲落 `ArtifactStore` 冷归档，不得以异步缓冲替代义务 `prepare`。 |

---

### 2.2 对照「治理面统一架构合同 v1.1」

| 编号 | 冲突 / 接口点 | 治理面合同原文边界 | 拓扑总纲 v0.1-draft 现状 | 风险与拟议裁定 |
| :--- | :--- | :--- | :--- | :--- |
| **C-TOPO-05**<br>（拟 `ADJ-017`） | `runtimeAck` 本地 IPC 通道 vs 跨节点数据面确认 | §2 & §2.4：控制面提交后，进程内同步发布读模型（`readModelRev ≤ 2 s`），并通过本地 IPC 向数据面发 `PolicyRevisionNotice` 获取 `runtimeAck`。 | T2/T3 下 `control` 与多个 `query` 节点跨机部署，无本地 IPC | **裁定建议**：保留三回执严格分离（`persisted` / `runtimeAck` / `readModelRev` 互不复用）。T1 单机维持本地 IPC；T2/T3 集群将 IPC 抽象为 `StateStore` 通知＋节点状态表，`runtimeAck` 语义升级为**“全部在线且未摘流的 `query` 节点已确认切换或已进入 `fail-closed` 屏障”**。 |
| **I-TOPO-06** | 草稿预览缓存（`previewId`）与多节点路由 | §2.3：草稿预览编译结果存控制面内存（5 分钟 TTL 不续期），翻页带 `previewId` 命中缓存。 | 若 `control` 多活会导致翻页频繁 409 `PERMISSION_PREVIEW_STALE` | **对齐约束**：与 `C-TOPO-01` 一致，T1–T3 均明确 **`control` 节点采用单活（Active-Standby）**，避免为低频管理面引入 Redis 等额外缓存中间件，同时 100% 保留 `previewId` 内存缓存与反乘法准入账本语义。 |
| **I-TOPO-07** | 安全动作准入优先权（§4） | §4：吊销等“安全动作”单列准入类，不被普通重任务挤掉。 | T1 单机 `role=all` 含轻 `worker`；T2/T3 拆出独立 `worker` | **对齐约束**：T2/T3 通过物理拆分天然满足隔离；T1 单机档下，`role=all` 内的轻 `worker` 任务必须受治理面 §4 内存余量账与准入配额约束，**严禁挤占或饿死安全动作**。 |

---

### 2.3 对照「MCP 能力体系总纲 v0.10-draft」

| 编号 | 冲突 / 接口点 | MCP 总纲原文边界 | 拓扑总纲 v0.1-draft 现状 | 风险与拟议裁定 |
| :--- | :--- | :--- | :--- | :--- |
| **I-TOPO-08** | 单副本边界诚实披露（STORY-08） | §1.3 & STORY-08：*“当前单实例单副本，不将部署在容器平台上说成已具备多副本高可用。”* | `TOPO-08` 提出按部署档位分级披露 | **对齐约束**：完全一致。T1 档继续诚实披露单副本；T3 档必须通过专门的多节点故障切换 UAT（单 `query` 宕机自愈、单 `worker` 宕机租约超时接管）后，方可对外宣称对应角色高可用。 |
| **I-TOPO-09**<br>（拟 `ADJ-018`，**必补契约**） | MCP 会话状态与 `query` 无状态水平扩展 | MCP 协议（Streamable HTTP）及 `REQ-0319` 依赖 `Mcp-Session-Id` 维系会话级状态（`canonical`/`legacy` profile、初始化状态、断线自愈）。 | `TOPO-03` 写 `query` 节点完全无状态水平扩展 | **架构隐患**：若 LB 将同一 `Mcp-Session-Id` 请求随机路由到不同 `query` 节点，将触发频繁会话丢失或重建风暴。<br>**裁定建议**：分两阶段明确契约——① **T2/T3 首期**：`gateway` 对 `/mcp` 启用基于 `Mcp-Session-Id` 的粘性路由（Sticky Session），单节点故障时由 `REQ-0319` 无感重建会话；② **T3 进阶**：将轻量会话元数据（`sessionId`、`agentId`、`profile`、`generation`）外置至 `StateStore`，实现任意 `query` 节点无粘性接管。 |
| **I-TOPO-10** | 系统运维探针 `obs_status_get` 的多节点视图 | `ADJ-005`（ADR-03）：`obs_status_get` 为系统运维（李四）提供脱敏健康与运行状态。 | T2/T3 引入多节点角色与队列状态 | **对齐约束**：严守 MCP 总纲不膨胀工具数量原则，不新增平行集群运维工具；未来 T2/T3 扩展时，在现有 `obs_status_get` 响应中追加可选脱敏 `topology` / `nodes[]` 摘要（仅含角色、心跳存活、生效 `generation` 与队列积压数，不泄露凭据或业务数据）。 |

---

## 3. 待委托人裁定的 4 项拟议 ADJ 摘要

以上 10 项核对中，6 项接口约束可直接补入总纲正文；以下 **4 项实质边界取舍**建议经委托人确认后正式写入 [`docs/governance/arch-decisions.md`](../governance/arch-decisions.md)，再升级总纲至 `v0.2-draft` 并进入独立终审：

1. **拟 `ADJ-015`（对应 `C-TOPO-01` & `I-TOPO-06`）**：`control` 节点在 T1–T3 均保持**单活单写者（Active-Standby）**，不引入多写者分布式锁与 Redis；横向水平扩展聚焦于 `query` 与 `worker` 节点。
2. **拟 `ADJ-016`（对应 `C-TOPO-02`）**：集群态下**普通发布与安全撤权分轨**；安全撤权/收窄在返回确认前必须完成 `StateStore` 单调 `revocation_seq` 落盘与活跃消费节点保护确认（超时节点自动 `fail-closed`），确保集群态 100% 守住 `AUTH-08`。
3. **拟 `ADJ-017`（对应 `C-TOPO-05`）**：治理面合同的三回执（`persisted` / `runtimeAck` / `readModelRev`）语义保持分离；T2/T3 集群将 `runtimeAck` 从单机 IPC 扩展为“全部在线且未摘流的 `query` 节点已确认切换或进入保护屏障”。
4. **拟 `ADJ-018`（对应 `I-TOPO-09`）**：`/mcp` 在 T2/T3 首期采用 `gateway` 按 `Mcp-Session-Id` 粘性路由 + `REQ-0319` 故障重建；T3 进阶再将轻量会话元数据外置至 `StateStore`。
