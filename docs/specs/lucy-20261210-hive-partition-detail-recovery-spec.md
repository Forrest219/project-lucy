# Hive 分区明细查询恢复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 版本 | v1.3 |
| 阶段 | S5 |
| 状态 | S5｜v1.3 功能合同已收口（2026-12-10，scoped P0）。测试台 [PASS WITH FINDINGS](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/report.md)；[收口记录](../reviews/2026-12-10-req0236-s5-closure-record.md)。`mip exempt`。REQ-0237／LUCY-017 不在本条出口 |
| 目标版本 | v0.41.0 |
| 需求 | [REQ-0236](../backlog/entries/REQ-0236-hive-partition-detail-recovery.md)，P0 事故修复 |
| 配对 Plan | [实施计划](../plans/lucy-20261210-hive-partition-detail-recovery-plan.md) |
| 验收 | [UAT-SUITE-HIVE-PARTITION-UPGRADE](../qa/uat/suites/hive-partition-upgrade/suite.md) |
| 授权边界 | 2026-12-10 委托人授权修订并定稿，同日授权开发。同日裁定：本条不要求 UAT-MIP／MCP-PERF／optimization-ab。 |

## 用户任务与变更定性

业务系统用原集成身份通过 Lucy 查询一张 Doris 外部 Catalog 上的 Hive 表，指定分区和业务字段，取最多 1,000 行真实明细。原事故 LUCY-017 在生成 SQL 前拒绝无业务度量的明细请求。相同入口在发布状态正常的 Docker 夹具上已跑通。REQ-0225 已修复两类发布证明丢失问题。当前材料不足以将现场的持续拒绝归因到单一机制。[交叉验证](../reviews/2026-12-09-hive-partition-detail-field-investigation.md) · [REQ-0225 跑次](../qa/uat/suites/publish-authority-observability-and-recovery/runs/2026-12-09-cursor-pao-remeasure/report.md)

| 用户结果 | 定性 | 优先级 |
|---|---|---|
| 原合法请求恢复，语义发布或受控恢复后可原样重试 | 既有能力的事故修复；已被 REQ-0225 覆盖的成因复用既有恢复实现，只补同形回归 | v0.41.0 P0 |
| 用户知道请求是否完成、下一步由谁执行 | 既有 MCP 错误上的附加恢复字段 | 与本次故障同批 |
| 一次发起全量任务并持续取完 | 新增合同，不在本条 | [REQ-0237](lucy-20261210-hive-partition-complete-detail-retrieval-spec.md) |
| 世代校验内部故障与发布未确认的机器码细分 | REQ-0235 D2 拥有。本条不豁免其现网复核前置，也不把 D2 并入本次开发 | 不在本条出口 |

## 闭口层级

- 层级：功能合同
- 本条承诺：单分区无业务度量查询在合法配置和授权下可通过原 MCP 请求返回正确明细；失败时按本文恢复字段给出责任方、动作、阶段、执行状态和追踪号。
- 本条出口：SC-01–SC-06。
- 不在本条出口：现场配置修改及现场升级执行、整库旅程、全量任务协议、二期分区守卫、Hive 直连认证、REQ-0235 D1、以及 D2 的 `detail_grain_internal_error` 透传；UAT-MIP／MCP-PERF／`optimization-ab` 问询热路径压测。候选不含 D2 时，内部故障仍可能落在既有 `definition_or_generation_unavailable`，本条不把该码说成已完成内部分类。
- 上线关系：本条收口不表示可上线。2026-12-10 已获开发授权。

## 终稿裁决（2026-12-10）

| 项 | 裁决 |
|---|---|
| 与 REQ-0235 D2 的顺序 | 本条首期不等待、不吸收 D2。HDR-04 的「内部异常」臂在候选不含 D2 时记 SKIPPED，不作为本条失败。D2 合入后的候选只额外核对：公开字段没有抄写 D2 审计 stage。豁免 0235 前置 #4 不在本条授权内。 |
| 恢复字段落点 | 加在现有 JSON-RPC `result.data`，与 `detailFailureData` 同一对象。保留 `detail_reason`、`next_step`、`denyReason` 和 `content[].text`。 |
| 阶段与 D2 审计 stage | 公开 `recovery.phase` 只用下面三个枚举。D2 的 `source_unresolved`／`proof_not_proven`／`generation_mismatch`／`admission_denied`／`view_stale` 以及 `causeSummary` 只留在审计 `audit.detail`，不得写入 `recovery`。 |
| 追踪号 | 沿用本次调用已有 `traceId`。用户可见称谓为「追踪号」。不另发编号。 |
| 同形请求 | Docker 夹具形态冻结见「同形请求」。客户现场连接名与表名由 FDE 在 REQ 正文 Action 1 固定，不写进本仓库夹具。 |
| 性能／MIP | 本条验收分区明细可查与失败恢复，不验收大规模数据吞吐。委托人 2026-12-10 裁定：不要求 UAT-MIP、MCP-PERF 水位或 `optimization-ab`。问询热路径压测归 UAT-MIP／发版门，不挡本条 S5。HDR-05 只保留预览／度量／行数／分区守卫的功能回归（复用 0221／0222 FUP）。 |

## 用户可见合同

1. 接收原有 `lucy_query` 请求。使用已发布来源、已有字段和行授权，执行准确的分区条件。使用已证明的业务颗粒度返回真实明细。保留 REQ-0221 行数披露和 REQ-0222 分区披露。
2. 失败响应保留旧的线级字段，并在 `result.data.recovery` 附加下表。问数方能改正输入时 `action=fix_input`。需要治理或运维先处理时 `action=handoff`，用户在对方完成后用原请求重试。`next_step.retryable=true` 只表示原请求在责任方处理之后仍然有效，不表示立刻重试就会成功。
3. 已知可用的活跃发布继续服务。发布失败、状态未确认或无法证明请求仍使用当前生效且获授权的定义时，走既有拒绝及 REQ-0225 恢复。本条只消费当时已有的 `detail_reason`，不在运行时补做 D2 的三分。

### 恢复字段

位置：规划拒绝写在现有 JSON-RPC `result.data.recovery`。上游传输失败仍用既有 `error` 信封，`recovery` 写在 `error.data`，`reason` 原字段保留。原信封的 `data` 已存在且为非对象值时，原类型和值保持不变，客户端沿用原错误信息。授权拒绝（`detail_reason=grain_not_exposed`、列未授权、行策略拒绝）不附加 `recovery`。

| 字段 | 枚举或类型 | 含义 |
|---|---|---|
| `owner` | `asker`／`governance`／`operations` | 下一步由谁执行 |
| `action` | `fix_input`／`retry_same_request`／`handoff` | 可执行动作 |
| `phase` | `not_started`／`planning`／`executing` | 已确认到达的阶段 |
| `executionStatus` | `not_executed`／`failed`／`unknown` | 与既有执行凭据对齐，见下 |
| `traceId` | 字符串 | 本次 MCP 调用的既有追踪号，与审计中的 `traceId` 相同 |

`executionStatus` 只从既有执行凭据投影，不另做一套探测：

| 值 | 触发（闭集） | 不包含 |
|---|---|---|
| `not_executed` | 规划或校验在向上游发出执行请求之前拒绝；凭据为 `notExecuted` | 已写出请求字节之后的超时 |
| `failed` | 已读到可解析的上游失败（含 Doris／连接明确失败体）；凭据为 `verifiedFailure` | 无响应体的挂起 |
| `unknown` | 执行请求已发出，且凭据既不是 `notExecuted`、`verifiedSuccess`，也不是 `verifiedFailure`。闭集：代理或上游超时、连接在写出请求后中断、上游 HTTP 504、响应体截断到无法判定、发出后的 `notifications/cancelled` | 连接在发出请求前就失败（归 `failed` 或 `not_executed`，以凭据为准）；可解析的 SQL／连接错误（归 `failed`） |

`unknown` 的 `phase=executing`，`owner=operations`，`action=retry_same_request`。回执不得写成已完成，不得填写猜测的行数。

### 情形映射

| 可观察情形 | 既有线级字段（保持） | `owner` | `action` | `phase` | `executionStatus` |
|---|---|---|---|---|---|
| 配置或颗粒度缺失（`no_grain`／`row_identity_unproven`／`definition_invalid`） | 原 `detail_reason` 与 `denyReason` | `governance` | `handoff` | `planning` | `not_executed` |
| 发布未确认（`definition_or_generation_unavailable`） | 原码；在 D2 缺席时内部故障也落在此码 | `governance` | `handoff` | `planning` | `not_executed` |
| 分区值或字段输入不适用 | 原 `invalid_arguments:*` | `asker` | `fix_input` | `not_started` | `not_executed` |
| 数据源明确不可用 | 原上游错误文本 | `operations` | `retry_same_request` | `executing` | `failed` |
| 已发出但结果不能判定 | 原超时或传输失败文本，若有 | `operations` | `retry_same_request` | `executing` | `unknown` |
| 未授权来源、字段或行 | 既有权限拒绝，不附加 `recovery` | — | — | — | — |

## 同形请求

Docker 验收使用已有 `lucy-doris-sim` 夹具，不改客户表名。

| 项 | 冻结值 |
|---|---|
| 连接 | `doris-hive-part` |
| 来源 | `detail_dt`（物理表 `repro_part.detail_dt`） |
| 分区列 | `dt`（string） |
| 身份类型 | `integration` |
| 字段 | `detail_dt.id`、`detail_dt.city`、`detail_dt.amount`；无业务度量 |
| 1,000 行臂 | `dt = 2026-12-07`，`limit = 1000`（该分区 1,000 行） |
| 1 行臂 | 同一分区，`limit = 1` |
| 短分区臂 | `dt = 2026-12-06`，`limit = 500`（该分区 500 行，应完整返回） |

对照 Doris 直查时，双方按 `id` 排序后比较行和值。请求本身不新增 `order_by`。真值规则：`id = 20261207×1,000,000 + seq`（短分区换对应日期）。

## 核心流程（伪代码）

```text
收到原请求 → 验证请求与现行授权 → 授权拒绝时按既有最小披露返回（无 recovery）
→ 按共享明细规划器解析已发布定义与颗粒度
  定义不可用 → 读取既有 detail_reason → 按情形映射写 recovery → 结束
  参与规划的定义已失效 → 结束本次规划 → 同上，phase=planning，executionStatus=not_executed
→ 以原字段与分区条件执行既有明细查询
  可解析的执行失败 → executionStatus=failed，phase=executing
  已发出且无成功/失败凭据 → executionStatus=unknown，phase=executing
→ 返回真实行与现有 rowCap、partitionScan 披露
受控发布修复后重复同一入口、身份、分区与字段 → 对照 Doris 直查
```

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 合法明细可能止于笼统错误 | 原请求可成交；失败时能重试、改正或按追踪号交接 | ↑ | SC-01／02／04 | — |
| P2 治理方 | 难区分颗粒度与发布状态 | 可按 `detail_reason` 与 `owner=governance` 核对现有发布入口 | ↑ | SC-02／04 | — |
| P3 运维方 | 需自行分辨规划与数据源故障 | 用追踪号核对 `phase` 与 `executionStatus` | ↑ | SC-04 | — |
| P4 管理层 | 消费既有指标 | 继续按原授权和口径消费指标 | ＝ | SC-05 | — |

## 验收

| ID | 必做验收 |
|---|---|
| SC-01 | 用「同形请求」的集成身份，在 Docker Doris→Hive 上跑 1 行臂、1,000 行臂和 500 行短分区臂。返回上述三个业务字段的真实值。与 Doris 直查按 `id` 排序后核对行、值及分区。 |
| SC-02 | 同一原请求在可控发布失配基线上重现事故，分别覆盖基线证明缺失、手动重建索引执行确认缺失；候选按对应既有流程恢复，原身份原请求成交。另测正常发布、重载和已有已发布数据升级；以同一请求读通为判据。实际仍有未解释触发条件时，记录原因和对应复盘用例，保留 LUCY-017 未销项状态。 |
| SC-03 | 无合法颗粒度、未授权表／列、受行策略限制均按既有合同裁决。授权用户在同源同分区仍可查。禁止借明细或 `recovery` 透露隐藏数据。授权拒绝的响应里没有 `recovery`。 |
| SC-04 | 按情形映射核对配置缺失、发布未确认、数据源明确不可用、执行状态未知四臂的 `owner`／`action`／`phase`／`executionStatus`／`traceId`。`traceId` 与该次审计一致。内部异常臂：候选不含 REQ-0235 D2 时记 SKIPPED，不得判本条失败，也不得把 `definition_or_generation_unavailable` 写成已区分内部故障。候选含 D2 时引用其 SC-03 证据，并断言 `recovery` 未出现 D2 审计 stage 字符串。 |
| SC-05 | 既有纯 MCP 预览、带度量查询、行数围栏、warn／off 的功能对照通过。复用同候选同条件的 0221／0222 FUP 对照证据，沿用各套功能判据。不要求 UAT-MIP、MCP-PERF 或 `optimization-ab`（见终稿裁决「性能／MIP」）。 |
| SC-06 | 若修复涉及发布协调或授权写，在 Docker 隔离栈完成一笔加表或加 MCP 工具保存并验证合法 MCP 查询；记录清理。 |

夹具档为 `lean`。复用 `lucy-doris-sim` 现有 Docker 卷与四分区；用隔离的小型发布状态夹具复现失配。`unknown` 只在隔离夹具注入：上游接受连接并在写出请求后不返回完整 JSON-RPC 体，直到代理超时。数据库后端就绪后开跑。[选型](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)

## 交互合同豁免

- 原因：只改变纯 MCP 反馈与恢复行为，不改变用户可见 WebUI 表面。
- 不改变：既有发布、治理入口与导航。

## Terminology Compliance

This feature follows [Lucy Product Terminology Standard](../../webui/docs/00-product-terminology-standard.md).

New terms:

| 主术语 | 含义 |
|---|---|
| 执行状态未知 | 执行请求已经发出，但没有可判定的成功或失败凭据。机器字段为 `recovery.executionStatus=unknown`。 |

沿用明细、分区、发布状态。追踪号沿用术语标准中的 Trace ID 展示名，机器字段为既有 `traceId`。

## Changelog

| 版本 | 变更 |
|---|---|
| v1.3 | 2026-12-10 委托人授权 scoped P0 收口。测试台 PASS WITH FINDINGS；阶段 S4.1→S5。[收口记录](../reviews/2026-12-10-req0236-s5-closure-record.md)。 |
| v1.2 | 2026-12-10 委托人裁定：从本条必做分母移除 UAT-MIP／MCP-PERF／`optimization-ab`；SC-05 只保留分区明细相关功能回归。套件登记 `mip exempt`。阶段保持 S4.1。 |
| v1.1 | 2026-12-10 委托人授权开发。恢复字段落到规划拒绝的 `result.data` 和传输失败的 `error.data`。阶段 S2→S4.1。测试台 NOT RUN。 |
| v1.0 | 2026-12-10 委托人授权修订并定稿。补齐 `recovery` 字段、枚举、与旧 `detail_reason`／`next_step` 的映射；执行状态未知的触发闭集与隔离夹具注入；同形请求冻结；内部故障细分明确留在 REQ-0235 D2，不豁免其前置 #4。阶段 S1→S2。 |
| v0.2 草案 | 2026-12-10 初稿。恢复原请求，失败反馈仍为散文。 |
