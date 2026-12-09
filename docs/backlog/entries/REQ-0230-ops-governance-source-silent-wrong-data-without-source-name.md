# REQ-0230：lucy-ops 治理投影源在查询不带 `sourceName` 时静默返回错误数据（空表 0／多代叠加翻倍）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**草稿**；**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0230` |
| 类型 | `事故修复`（缺陷候选；由回归门在隔离 lab 发现，非客户现场报告） |
| 优先级 | `P1`（草稿暂记；**静默返回错误数据且 agent 会自信引用**，建议委托人评估是否升 `P0`；不入既有核心分母） |
| 阶段 | `S0`（草稿；无独立 Spec；仅登记占位） |
| 目标版本 | `—` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人 2026-12-09 明示「发现一入需求池，但制作草稿」。未获开发授权，禁改运行代码；须先核实根因 |

## 来源与背景

- 提出日期 / 来源：2026-12-09，数据问答回归门（[REQ-0223](REQ-0223-data-qa-regression-gate.md) 附录二，观察 7）在隔离 lab 对 `lucy-ops` 连接用 `lucy_ops_reader` 角色做 ops 统计问答时发现。
- 现象：对 `ops_agents`、`ops_question_kpi_agents`、`ops_table_adoption` 等**治理投影源**，用 Lucy 指引推荐的 `source.measure` 写法（如 `measures:["ops_agents.agent_count"]`，**不带** `sourceName`）查询，返回的是底表而不是当次快照：
  - 实例冷启动、尚无人物化过快照时：返回 **0**（实际配置 9 个 Agent）。
  - 之后每多一代快照：返回 9 的整数倍（同一 lab 重启后实测 18，随后 27、36）。
  - 同一查询**带** `sourceName:"ops_agents"`（或 `source`）返回正确的 9。
  - 无报错、无披露：结果看起来是正常的可信数字。
- 代码线索（只读核对）：`webui/server/proxy/mcp-proxy.ts` 处理 `lucy_query` 时，只有请求里显式的 `sourceName`／`source_name`／`source`／`table` 才会被识别为治理源并触发 `rebuildGovernanceSnapshotAtomic` 与 `snapshot_id` 过滤注入；仅从 `measures` 前缀推断的 source 不触发。**多代叠加的原因是推测**（旧代快照行在 TTL 内保留，无 `snapshot_id` 过滤的读取把各代相加），未经验证。
- 验证范围：仅在隔离 lab（`project-lucy:demo`，当日构建的工作区代码）验证；**未在客户 `v0.40.0` 实例或 `debug-main` 对照镜像上验证**，影响版本范围待核。

## 用户可见后果（实测）

- ops 角色问「现在配置了多少个 Agent？可用 Token 多少？」：真实 agent 客户端答「27 个 Agent、24 个可用 Token」（正确 9、8），并写明「来自 Lucy 治理快照」；另有答 36、32 的。回归门 3 次重复：O1 通过 1/3、O2（启用／停用分布）0/3、O9（授权／访问路径数）2/3。
- 影响面：ops 角色的**全部**治理类统计问答（[题库](../../roadmap/lucy-20261209-platform-ops-askable-question-bank.md) 中 `OPS-A-01`、`OPS-A-02`、`OPS-T-01`、`OPS-D-03`、`OPS-S-01`／`S-02`、`OPS-G-01` 等依赖这些源的题）。受影响画像：运维方（`↓`：把错误数字当结论）、管理层（`↓`）。
- 同一题 3 次重复结果不一（O1 通过 1/3），即**结果随 agent 的写法而异**，更难在日常发现（通过那次是否因带了 `sourceName` 未逐条核对）。

## 期望方向（非实现承诺）

- 先核实：根因（识别条件、是否多代叠加、GC 时机）与影响版本（`v0.40.0`、`debug-main`）。
- 候选方向（任选其一或组合，由 Spec 评审决定）：① 从 `measures`／`dimensions`／`segments` 的 source 前缀推断治理源；② 治理源在缺 `sourceName` 且无 `snapshot_id` 过滤时**拒绝并给出可执行指引**，而不是读底表；③ 让底表在无快照绑定时不可读。
- 验收（回归门已具备）：`O-nosource:*` 直连用例由 FAIL 转 PASS（冷启动与多代后都与带 `sourceName` 同值）；O1／O2／O9 稳定通过；同时覆盖「合法用户仍可用」——带 `sourceName` 的既有调用不变（主路径可用性优先）。

## 非目标与边界

- 不改 `lucy_query` 对非治理连接的行为；不修改 KTX 上游源码；不借此改变 ops 角色的授权范围。
- 本条不判定「快照滞后」类观察（见 REQ-0223 附录二观察 10，agent 二手陈述，未核实）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 发现与复现：[REQ-0223](REQ-0223-data-qa-regression-gate.md)（回归门 `ops-askable` profile 的 `O-nosource:*`、O1／O2／O9）；[Runbook](../../runbooks/data-qa-regression-gate.md) §11。
- 上游需求：`REQ-0226`／`REQ-0228`（ops 可问面与可观测面；仅以编号引用，其正文由其他会话维护）。
- 配对 Spec / Plan：待立项
