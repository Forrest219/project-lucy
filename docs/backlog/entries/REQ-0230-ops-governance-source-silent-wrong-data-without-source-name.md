# REQ-0230：lucy-ops 治理投影源在查询不带 `sourceName` 时静默返回错误数据（空表 0／多代叠加翻倍）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**草稿**；**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0230` |
| 类型 | `事故修复`（缺陷候选；由回归门在隔离 lab 发现，非客户现场报告） |
| 优先级 | `P1`（草稿暂记；**静默返回错误数据且 agent 会自信引用**，建议委托人评估是否升 `P0`；不入既有核心分母） |
| 阶段 | `S4.1`（开发授权已获得；代码已交付；UAT NOT RUN；现值见 Spec 头部） |
| 目标版本 | v0.45.0（本次设计计划；影响版本与回补另行核定） |
| 交付安排 | 2026-12-28 [委托人批准](../README.md#offline-20261228)保留 v0.45.0 已合入修复，专项 UAT 独立跟进，不阻断 20261228-r1 出包。Docker 验证仍暂缓 |
| 授权边界 | **终稿确权 ≠ 开发授权**。2026-12-09 明示入池做草稿；2026-12-12 委托人授权起草 Spec 套件；2026-12-18 修订至 v0.4-draft；2026-12-19 委托人正式确权推进至 S2（`v1.0`），设计冻结。2026-12-24 委托人授权 S3 运行代码开发，严格按 Spec／Plan 推进到 CR 并进入 UAT 状态，暂不进行 Docker 验证；UAT NOT RUN；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-09，数据问答回归门（[REQ-0223](REQ-0223-data-qa-regression-gate.md) 附录二，观察 7）在隔离 lab 对 `lucy-ops` 连接用 `lucy_ops_reader` 角色做 ops 统计问答时发现。
- 现象：对 `ops_agents`、`ops_question_kpi_agents`、`ops_table_adoption` 等**治理投影源**，用 Lucy 指引推荐的 `source.measure` 写法（如 `measures:["ops_agents.agent_count"]`，**不带** `sourceName`）查询，返回的是底表而不是当次快照：
  - 实例冷启动、尚无人物化过快照时：返回 **0**（实际配置 9 个 Agent）。
  - 之后每多一代快照：返回 9 的整数倍（同一 lab 重启后实测 18，随后 27、36）。
  - 同一查询**带** `sourceName:"ops_agents"`（或 `source`）返回正确的 9。
  - 无报错、无披露：结果看起来是正常的可信数字。
- 代码线索（2026-12-12 只读复核）：`webui/server/proxy/mcp-proxy.ts` 处理 `lucy_query` 时，只有请求里显式的 `sourceName`／`source_name`／`source`／`table` 才会被识别为治理源并触发 `rebuildGovernanceSnapshotAtomic` 与 `snapshot_id` 过滤注入；仅从 `measures` 前缀推断的 source 不触发，此漏口已由代码确认。多代行持久存在、无绑定可聚合多代的机制有代码依据；历史每次错数的 SQL／代际因果链未本轮重跑。旧代不保证仅留在 TTL 内，GC 效果另待核，不靠清库解决本条。
- 验证范围：仅在隔离 lab（`project-lucy:demo`，当日构建的工作区代码）验证；**未在客户 `v0.40.0` 实例或 `debug-main` 对照镜像上验证**，影响版本范围待核。

## 用户可见后果（实测）

- ops 角色问「现在配置了多少个 Agent？可用 Token 多少？」：真实 agent 客户端答「27 个 Agent、24 个可用 Token」（正确 9、8），并写明「来自 Lucy 治理快照」；另有答 36、32 的。回归门 3 次重复：O1 通过 1/3、O2（启用／停用分布）0/3、O9（授权／访问路径数）2/3。
- 候选影响面：依赖治理投影源且省略来源的 ops 统计问答（[题库](../../roadmap/lucy-20261209-platform-ops-askable-question-bank.md) 中 `OPS-A-01`、`OPS-A-02`、`OPS-T-01`、`OPS-D-03`、`OPS-S-01`／`S-02`、`OPS-G-01` 等）；尚未逐题逐源证明均受影响。事故受损体验含运维方／管理层；修复后的四画像判定见独立 Spec。
- 同一题 3 次重复结果不一（O1 通过 1/3），即**结果随 agent 的写法而异**，更难在日常发现（通过那次是否因带了 `sourceName` 未逐条核对）。

## 期望方向（非实现承诺）

- 先核实：根因（识别条件、是否多代叠加、GC 时机）与影响版本（`v0.40.0`、`debug-main`）。
- 候选方向（任选其一或组合，由 Spec 评审决定）：① 从 `measures`／`dimensions`／`segments` 的 source 前缀推断治理源；② 治理源在缺 `sourceName` 且无 `snapshot_id` 过滤时**拒绝并给出可执行指引**，而不是读底表；③ 让底表在无快照绑定时不可读。
- 验收方向：`O-nosource:*` 保留原始事故形状，独立 Spec 补冷启动／多代与独立真值，不能只以两种写法同值认定正确；同时覆盖既有显式调用与纯 MCP 合法恢复。完整 Agent O1／O2／O9 稳定性由候选版本发布取证跟进，不作为本条局部功能出口。

## 非目标与边界

- 不改 `lucy_query` 对非治理连接的行为；不修改 KTX 上游源码；不借此改变 ops 角色的授权范围。
- 本条不判定「快照滞后」类观察（见 REQ-0223 附录二观察 10，agent 二手陈述，未核实）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 发现与复现：[REQ-0223](REQ-0223-data-qa-regression-gate.md)（回归门 `ops-askable` profile 的 `O-nosource:*`、O1／O2／O9）；[Runbook](../../runbooks/data-qa-regression-gate.md) §11。
- 上游需求：`REQ-0226`／`REQ-0228`（ops 可问面与可观测面；仅以编号引用，其正文由其他会话维护）。
- 配对 [Spec](../../specs/lucy-20261212-ops-governance-query-snapshot-spec.md)／[Plan](../../plans/lucy-20261212-ops-governance-query-snapshot-plan.md)：2026-12-12 起草，2026-12-18 经首轮评审、S2 对抗性评审与复核校正修订至 v0.4-draft，2026-12-19 正式确权推进至 **S2（`v1.0`）**；本次设计计划版本 v0.45.0，P1 暂记未变；影响版本与回补另行核定。静态暴露候选与待核版本矩阵见 Spec §1，不等于逐版实证。
- 测试台：[UAT-SUITE-OPS-GOVERNANCE-QUERY-SNAPSHOT](../../qa/uat/suites/ops-governance-query-snapshot/suite.md)；[INDEX](../../qa/uat/INDEX.md) 为结果真源，本稿未执行跑次。
- [起草核查记录](../../reviews/2026-12-12-req0230-draft-evidence-review.md)：历史证据／代码事实／待核分列。
- [首轮评审记录](../../reviews/2026-12-18-req0230-spec-suite-review.md)：v0.1-draft 的 P0／P1 与 v0.2-draft 修订回写。
- [S2 对抗性评审记录](../../reviews/2026-12-18-req0230-s2-adversarial-review.md)：v0.2-draft 阻塞项、v0.3-draft／v0.4-draft 复核闭环与 2026-12-19 S2 终稿确权登记。
