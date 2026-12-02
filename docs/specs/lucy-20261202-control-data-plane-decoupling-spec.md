# 控制面与数据面解耦、按角色索引求值与存储收敛 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 控制面与数据面解耦、按角色索引求值与存储收敛 |
| 文档类型 | Spec（功能合同） |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | 2026-12-02 架构复盘；[REQ-0143](lucy-20261201-authorization-write-liveness-spec.md) v1.0；[REQ-0134](../backlog/entries/REQ-0134-control-plane-domain-locks-and-ktx-bluegreen.md)；[REQ-0132](lucy-20261130-write-window-zero-503-and-io-relief-spec.md) |
| 适用范围 | 下一期迭代架构重构草案，供评审与排期。不授权改运行代码，不代表可上线 |
| 输出位置 | docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md |
| 稳定 ID | 待登记（建议下一连续号） |
| 阶段 | S1 |
| 状态 | S1｜v0.1 草案。终稿未确权。未获开发授权。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 本草案仅落盘供评审与下期排期。终稿确权与开发授权均未发生。未获开发授权前禁止改运行代码 |
| 配对计划 | [Plan](../plans/lucy-20261202-control-data-plane-decoupling-plan.md) |

## 修订记录

- v0.1（2026-12-02）。初稿。从第一性原理收敛控制面/数据面进程解耦、按角色索引求值、SQLite WAL 权威存储、流式 `O(1)` 撤权重验与结构化三进程监督器，作为下一期架构演进与解债基线。

## 背景与根因诊断

当前 Lucy 在单容器内围绕规模档（500+ Agent、2,000+ 表）叠加了多层运行时防御机制（宏任务切片、冷启动懒编译、展示快照 SWR 降级、RACS 落库前内存认领、撤权保护屏障、全局文件锁排队、Bash 父监管替换）。这些机制有效止血，但根源来自四个底层架构耦合：

1. **控制面与数据面共享单进程事件循环**：WebUI（5174）与 MCP Proxy（7879）同跑在 `webui/server/index.ts` 的一个 Node.js 进程里，任何配置编译、目录扫描或重查询都会直接阻塞在线 MCP 问数；控制面重启时 7879 同步断流。
2. **授权策略按 `Agent × Tool × Table` 笛卡尔预物化**：`webui/server/proxy/acl.ts` 将所有 Agent 的有效能力全量展开缓存在 `byUserId` 中，导致修改一个宽角色的耗时与内存随 Agent 数线性爆炸。
3. **单体 YAML 文件 + 全局 9 合 1 文件锁**：`access.yaml` 既是存储又是并发写对象，`publish-coordinator.ts` 用单文件锁串行全部 9 类写入，导致语义导入阻塞权限保存、权限保存阻塞列表读取，且写盘/审计/幂等分步落盘必须依赖恢复日志兜底。
4. **Bash 脚本承担复杂状态监督**：`scripts/runtime/docker-entrypoint.sh` 通过轮询文件管理 KTX 重载、WebUI 替换与断路器，状态脆弱且难以做确定性单测。

## 与既有合同的边界及解债范围

- **与 REQ-0143（0.35 止血）**：本条面向下一期迭代，不替代也不推翻 REQ-0143 在当前版本的交付与验收。待本条各阶段收口后，可按退场清单逐步移除 REQ-0143 引入的复杂防御代码。
- **与 REQ-0134（语义域锁与 KTX 蓝绿）**：本条彻底将权限域（`access`）移出全局 `publish-coordinator` 文件锁；语义域内部增量同步与 KTX 双实例蓝绿切换仍归 [REQ-0134](../backlog/entries/REQ-0134-control-plane-domain-locks-and-ktx-bluegreen.md)。
- **与 REQ-0139（多副本与 PostgreSQL 外置）**：本条严格保持**单机/单容器、零外部数据库依赖**的客户私有化交付形态，不引入 PostgreSQL；但通过将权限存储抽象为关系型事务仓库与只读数据面进程，为未来 REQ-0139 的水平扩展铺平边界。
- **与 REQ-0141（自愈归因与持久诊断）**：继续保留 REQ-0141 第 4 条（本地拥塞不触发 KTX 重载）与第 5 条（`.ktx-ui/causal-diagnostics.jsonl` 诊断格式与保留期）。
- **与权限代数合同（Spec 98/99/100、REQ-0142/0147）**：本条只改变编译索引与求值方式，**严禁改变任何权限裁决语义**（能力元组、多角色行策略 `OR`、Agent 行限制 `AND`、全库清单门禁与字段暴露裁决必须与现行行为逐条等价）。

## 闭口层级

- 层级：功能合同
- 本条承诺：单容器部署下，控制面与数据面物理进程隔离，权限改写耗时与内存复杂度降为 `O(1)`（按变更角色数而非 Agent 数），授权读写基于 SQLite WAL 实现事务一致与读写不互斥，在线 MCP 问数在控制面抖动或重启期间保持不中断。
- 本条出口：SC-01 至 SC-07 在本机隔离 Docker 2C/2Gi 规模档（≥500 Agent、≥2,000 已启用表）有完整跑次，且与现行权限裁决回归集 100% 等价。
- 不在本条出口：多实例/多 Pod 高可用、PostgreSQL 外置、KTX 源码修改、KTX 双实例蓝绿（归 REQ-0134）、WebUI 页面布局或导航改版、客户现场存量实例升级实施。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 控制面编译、目录扫描或 WebUI 重启会拖慢甚至中断 MCP 问数 | 数据面独立进程运行；控制面高负载或重启期间，已授权 MCP 问数零中断、延迟平稳；撤权毫秒级生效 | ↑ | SC-01、SC-02、SC-04 | — |
| P2 治理方 | 大角色保存慢、重叠保存排队或 409、与语义导入互相阻塞、列表偶发陈旧降级 | 角色/Agent 保存毫秒级提交，不受语义批量导入阻塞；列表直读 WAL 视图无写锁降级 | ↑ | SC-02、SC-03 | — |
| P3 运维方 | 单进程故障域混杂，Bash 监管脚本维护困难，启动与恢复耗时高 | 三进程故障域物理隔离，结构化监督器独立托管与单测，冷启动与局部恢复时间大幅下降 | ↑ | SC-01、SC-05、SC-06 | — |
| P4 管理层 | 概览与审计口径受写入期延迟或恢复态干扰 | 审计与配置变更在单事务内原子落库，口径保持既有产品合同 | ＝ | SC-03、SC-07 | — |

无 `↓` 项。

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 数据面（7879）禁止承载控制面写入与目录扫描，只消费已提交不可变策略 | 控制面崩溃、重启或高压写入期间，已授权 MCP 问数持续成交，零 503/断连 |
| 内存不再预物化全量 `byUserId` 笛卡尔积，改为按 Role 索引 + 请求期 `O(1)` 求值 | 编辑影响 500+ Agent 的宽角色只需编译 1 个 Role，启动无需等待全员预热 |
| 权限权威存储迁入 SQLite WAL，`access.yaml` 降级为兼容导入/导出投影 | 存量实例启动自动幂等迁移并核对摘要；运维仍可通过 CLI/API 导出完整可读 YAML |

## 目标架构与功能合同

### 1. 三进程物理隔离与单容器拓扑

容器内由轻量结构化监督器（PID 1）独立托管三个子进程，故障域完全隔离：

| 进程 | 端口 | 职责 | 禁止事项 |
|---|---|---|---|
| `ktx-daemon` | `127.0.0.1:7878` | 语义编译与 SQL 执行引擎 | 不改 KTX 源码 |
| `lucy-mcp-proxy`（数据面） | `0.0.0.0:7879` | Token 鉴权、ACL `O(1)` 求值、行策略注入、字段暴露门禁、上游代理、异步审计落盘 | 禁止承载 WebUI 路由、配置写入、YAML 全量扫描或展示快照构建 |
| `lucy-control-plane`（控制面） | `0.0.0.0:5174` | WebUI、管理 API、权限事务写入、语义发布、目录扫描与诊断读面 | 崩溃或重启不得连带停止 7879 或 7878 |

- 健康探针职责分离：对外 `/api/readyz` 区分数据面就绪与控制面就绪；控制面重启期间，7879 端口保持监听并正常响应合法 MCP 请求。

### 2. 按 Role 索引编译与请求期 `O(1)` 求值

废弃按全量 Agent 展开的 `byUserId: Map<string, EffectivePermissions>` 预物化结构，改为两层不可变索引：

- **角色策略层（`RolePolicyIndex`）**：每个 Role 仅编译一次，生成不可变结构：
  - `dataPlaneTools: ReadonlySet<string>`、`metaTools: ReadonlySet<string>`、`opsGrants: readonly OpsGrant[]`
  - `sourceGrants: ReadonlyMap<CanonicalSourceKeyString, RowGrant>`
  - `compileStatus` 与 `RoleCompileStep[]` 诊断（保留 Spec 177 诊断契约）
- **主体轻量层（`AgentMetaIndex`）**：每个 Agent 仅保存 `enabled`、`roleIds`、`legacyAllow`、`agentConstraintsBySource` 与 `tokens` 哈希索引，不存储展开后的表与能力元组。
- **请求期求值**：单次 `authorizeAndRewrite(identity, tool, args)` 仅对当前请求的 `(tool, canonicalSourceKey)` 遍历 `agent.roleIds`（通常 1–3 个），执行 `O(1)` 哈希查表，按既有代数规则合并 `RowGrant`（多 Role 取 `OR`，再与 `AgentConstraints` 取 `AND`）。
- **管理面按需投影**：单 Agent 详情页的权限预览、授权摘要与 `lucy_catalog` 仅针对被查看或当前调用的那 1 个 Agent 即时汇总，不再在每次写提交时为全部 500 个 Agent 预计算。

### 3. SQLite WAL 权威存储与域级事务解耦

- **权威存储收敛**：将 `roles`、`agents`、`tokens`、`row_policy_templates`、`policy_revisions`、`config_change_log` 与 `idempotency_keys` 统一收敛到启用 WAL 模式的 SQLite 数据库（单写多读、MVCC 隔离）。
- **单事务原子提交**：一次角色或 Agent 保存（含对象级 CAS 版本号 `object_version` 与 `operation_id`）在**同一个 SQLite `BEGIN IMMEDIATE` 事务**内原子完成：
  1. 校验 `UNIQUE(operation_id)` 幂等记录（已存在同摘要直接重放，异摘要/异账号按既定 409/403 拒绝）；
  2. 校验目标对象 `object_version`（CAS 冲突直接返回 409）；
  3. 写入目标 Role/Agent 变更与最新 `policy_rev = policy_rev + 1`；
  4. 写入 `config_change_log` 终态记录。
- **读写无锁与域解耦**：
  - 角色列表、Agent 列表与权限统计直读 SQLite WAL 索引，写事务不阻塞读事务，不再触发 `DISPLAY_SNAPSHOT_BUSY`。
  - 权限写入不再获取 `publish-coordinator.ts` 的全局文件锁，彻底消除 `batch_import` 与角色/Agent 保存的互相阻塞。
- **存量 `access.yaml` 平滑迁移与兼容**：
  - 首次升级启动时，若 SQLite 尚未初始化权限表且存在 `access.yaml`，控制面在开放监听前执行幂等导入并校验能力摘要一致，随后将原文件归档标记为已迁移。
  - 提供只读 YAML 导出能力与受控导入接口，满足既有 GitOps/运维排障习惯。

### 4. 不可变代次同步与流式 `O(1)` 撤权重验

- **增量同步**：控制面提交新 `policy_rev` 后，通过本机轻量通知通道（Unix Domain Socket / 本地通知信号 + WAL 轮询兜底）唤醒 `lucy-mcp-proxy`；数据面只增量重编译本 `policy_rev` 变更的 Role（或更新变更的 Agent 元数据），原子替换内存中的不可变 `PolicySnapshot` 指针。
- **零差分流式撤权**：在途 MCP 请求与 SSE 流绑定已校验的 `(agentId, tokenHash, tool, canonicalSourceKeys, rowGrantDigests)`；每次发送响应或流片段前，直接拿该元组对当前最新 `PolicySnapshot` 执行一次 `O(1)` 重验：
  - 若纯增补或未收窄：重验等价，放行成交（彻底消除合法问数 403 误拒）；
  - 若权限被撤或行范围收窄：立即终止上游并切断流响应。
- **退场复杂状态机**：不再需要槽外预编译差分、持久化收窄保护元数据、回滚按代次解绑与重启保护重建逻辑。

### 5. 结构化轻量监督器

- 用独立静态编译的轻量监督器（如 Go 实现或 `s6-overlay`）取代 `docker-entrypoint.sh` 中约 500 行 Bash 监管循环，统一负责：
  - 分别拉起与监督 `ktx-daemon`、`lucy-mcp-proxy`、`lucy-control-plane`；
  - 独立健康探针与单进程重启退避（滚动 30 分钟断路器状态持久化，可单测）；
  - KTX 重载请求处理（沿用 Spec 191 协议，保持零停机或最小窗）；
  - 优雅关停顺序：先排空 `lucy-mcp-proxy` 与 `lucy-control-plane`，最后停止 `ktx-daemon`。

## 架构解债清单（完成后可退场的历史补丁）

| 历史补丁机制 | 原归属 | 退场时机 |
|---|---|---|
| `byUserId` 全量预物化、100ms 编译宏任务切片、128 MiB 槽外候选预算 | REQ-0117 / REQ-0143 | Wave 1 收口后退场 |
| 冷启动活跃集预热、`policy_lazy_compiling` / `policy_runtime_preparing` | REQ-0133 / REQ-0143 | Wave 1 收口后退场 |
| RACS 落库前内存认领、写代次 fencing、`ACCESS_RECOVERY_REQUIRED` 半写恢复门闩 | P1-59 / REQ-0143 | Wave 3 收口后退场 |
| 预编译撤权差分、收窄保护持久化与回滚解绑 | REQ-0143 | Wave 1 + Wave 3 收口后退场 |
| `access` 域占用 `publish-coordinator` 全局锁与 15s 排队 409 | REQ-0117 / REQ-0143 | Wave 3 收口后退场 |
| 500 行 Bash 子进程监管循环 | Spec 191 / REQ-0143 | Wave 2 收口后退场 |

## 核心流程（伪代码）

```text
# 1. 控制面授权写（单事务 ACID，无全局文件锁）
onAdminAccessMutation(actor, opId, objectKind, objectId, expectedVersion, patch):
  validateAuthAndSchema(actor, patch)
  tx = sqlite.beginImmediate():
    if existing = findIdempotency(opId):
      return replayOrReject(existing, actor, digest(patch))
    current = loadObject(objectKind, objectId)
    if current.version != expectedVersion:
      return 409 VERSION_CONFLICT
    nextObj = applyPatch(current, patch)
    compileOneTargetForValidation(nextObj, currentSourceMap)
    newRev = incrementPolicyRev()
    saveObject(nextObj, version = expectedVersion + 1, policyRev = newRev)
    saveAuditAndIdempotency(opId, actor, digest(patch), newRev, committed)
  tx.commit()
  notifyDataPlane(policyRev = newRev, changedRoleIds, changedAgentIds)
  return 200 { policyRev: newRev, runtimeAck: awaitDataPlaneAck(newRev, budgetMs) }

# 2. 数据面增量同步（O(1) 重编单个变更 Role）
onPolicyRevNotification(newRev, changedRoleIds, changedAgentIds):
  nextRoles = cloneMapShallow(currentSnapshot.roles)
  for roleId in changedRoleIds:
    nextRoles.set(roleId, compileSingleRole(loadRoleFromWal(roleId), sourceMap))
  nextAgents = updateAgentMetaShallow(currentSnapshot.agents, changedAgentIds)
  currentSnapshot = freeze({ rev: newRev, roles: nextRoles, agents: nextAgents })
  ackPolicyRev(newRev)

# 3. 数据面 MCP 请求与流式 O(1) 重验
onMcpToolCall(identity, tool, args):
  snap = currentSnapshot
  decision = evaluateO1(snap, identity, tool, args)   # iterate agent.roleIds (1..3), O(1) lookup
  if not decision.allowed:
    return deny(decision.reason)
  stream = openUpstreamWithForcedFilters(decision.forcedFilters)
  for chunk in stream:
    if not isStillEquivalentO1(currentSnapshot, identity, tool, args, decision):
      abortUpstream(stream)
      return cutOrDeny("authorization_revoked")
    emit(chunk)

# 4. 结构化三进程监督器
supervisorLoop():
  superviseIndependent("ktx-daemon", port=7878)
  superviseIndependent("lucy-mcp-proxy", port=7879, dependsOn="ktx-daemon")
  superviseIndependent("lucy-control-plane", port=5174)
  # control-plane crash/restart never stops or drains mcp-proxy or ktx-daemon
```

## 验收标准

验证环境：本机隔离 Docker 2C/2Gi，规模档下限 ≥500 个 Agent 引用同一被编辑角色、≥2,000 张已启用表（有 `target-3m` 用更严档）。

| 编号 | 验收标准 | 验证方式 |
|---|---|---|
| SC-01 | 控制面进程（5174）被强制 `SIGKILL` 并由监督器重启期间，数据面（7879）持续响应合法 MCP 问数，零断连、零 503，KTX 进程 PID 不变 | Docker 故障注入 + 连续 MCP 采样 |
| SC-02 | 修改被 500+ Agent 引用的 2,000 表宽角色，编译与事务提交 P95 ≤ 200ms，内存增量 ≤ 16 MiB；冷启动无需全量 Agent 预编译即可服务 | 2C/2Gi 规模档压测 |
| SC-03 | 并发执行 `batch_import`（语义域）与多笔不同角色/Agent 保存（权限域），两者互不阻塞、零 409/503；同对象并发保存返回 409 版本冲突；同 `operation_id` 并发重放至多提交一次 | 并发集成测试 + 规模档压测 |
| SC-04 | 纯增补角色表/工具期间，同角色与无关角色在途合法 MCP 零 403；撤权或行策略收窄提交后，数据面在 100ms 内切换 `policy_rev`，在途流与新请求立即拦截，未收窄范围继续成交 | MCP 并发流 + 撤权正反对照 |
| SC-05 | 权限裁决等价性：全量既有 ACL 单测/集成测试（Spec 98/99/100、REQ-0142/0147、多角色并集、模板、`catalog_bound`、`AgentConstraints`）在 `O(1)` 求值器上 100% 通过 | 自动化等价回归套件 |
| SC-06 | 存量 `access.yaml` 升级迁移幂等无损，迁移前后全量 Agent 能力摘要 100% 一致；支持随时导出等价 `access.yaml` | 升级迁移集成测试 |
| SC-07 | 结构化监督器独立单测覆盖三进程拉起、单进程假死替换、滚动 30 分钟断路器与有序排空关停，全部通过 | 监督器单测 + Docker 演练 |

## 开放决策项（S1 评审待裁定）

| 编号 | 待裁定项 | 候选方案 |
|---|---|---|
| OQ-1 | `access.yaml` 兼容定位 | A：升级迁移后仅按需导出/导入（推荐）；B：每次写入异步镜像落盘一份只读 `access.yaml.export` |
| OQ-2 | 控制面 → 数据面 `policy_rev` 通知通道 | A：本机 Unix Domain Socket 推送 + 1s WAL 版本号兜底（推荐）；B：纯 SQLite `PRAGMA data_version` 轮询 |
| OQ-3 | 容器内结构化监督器选型 | A：内置极简 Go 静态二进制监督器（约 300 行，零外部依赖、易单测）；B：引入 `s6-overlay` |
| OQ-4 | 分阶段合入节奏 | 建议 Wave 1（`O(1)` 求值）→ Wave 2（三进程拆分 + 监督器）→ Wave 3（SQLite WAL + 拆锁 + 删旧补丁）按三个独立 PR/验收波推进 |

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: None. 本条为服务端进程拓扑、求值数据结构与存储引擎重构，不新增任何用户可见产品术语。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面，仅重构服务端进程隔离、策略求值数据结构与底层事务存储。
- 不改变：所有既有页面路由、导航、列表与表单控件、按钮及状态文案均保持现行合同不变。
