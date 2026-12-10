# Hive 分区明细查询恢复实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 | v1.3 |
| 状态 | S5｜v1.3 功能合同已收口（2026-12-10，scoped P0）。测试台 [PASS WITH FINDINGS](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/report.md)；[收口记录](../reviews/2026-12-10-req0236-s5-closure-record.md)。`mip exempt` |
| 授权边界 | 2026-12-10 委托人授权开发。同日裁定本条不要求 UAT-MIP／MCP-PERF／optimization-ab。 |
| 配对 Spec | [功能合同](../specs/lucy-20261210-hive-partition-detail-recovery-spec.md) |
| 验收 | [UAT-SUITE-HIVE-PARTITION-UPGRADE](../qa/uat/suites/hive-partition-upgrade/suite.md) |
| 代码评审 | [2026-12-10 CR](../reviews/2026-12-10-req0236-recovery-code-review.md) |
| 双合同推进 | [S5 与 0.41 合并计划](../releases/v0.41.0-scope.md#hive-s5-merge-plan) |

## 目标

恢复原纯 MCP 入口的合法单分区明细查询，并按 Spec 的 `recovery` 字段把阶段、执行状态和可执行动作交给正确的人。

## 开工前置

开发授权另发后才能改运行代码。同形请求、身份类型和 Doris 真值以 Spec「同形请求」为准，开跑前只核对夹具仍是这四分区。不实施 REQ-0235 D2，也不把内部故障从 `definition_or_generation_unavailable` 里拆出。夹具档 `lean`，复用 Docker 隔离栈现有卷，只自建小型故障夹具。

## 实施顺序

1. **复现并归因。** 用未修基线执行 UAT HDR-01／02，请求体使用 Spec 冻结形态。保全复现请求、响应和对应审计。对照 `webui/server/proxy/detail-grain.ts` 与 `webui/server/proxy/mcp-proxy.ts`，确认是在定义读取、发布证明、校验或数据源执行失败。已知两类故障及未归因现象分别记录。未归因不阻断本条按 REQ-0225 做恢复回归。
2. **回归优先，必要时修复。** 已知分支由既有发布恢复路径覆盖；候选应以原请求从红到绿，直接复用产品实现。如果出现确定的剩余成因，先增加对应定向回归，再最小化修正共享规划或现行恢复链。单独评审所有影响放行条件的改动。
3. **投影恢复字段。** 在 `webui/server/proxy/mcp-proxy.ts` 的既有失败响应上附加 `result.data.recovery`，映射表以 Spec 为准。`executionStatus` 只读既有执行凭据（`notExecuted`／`verifiedFailure`／两者都没有）。授权拒绝不写 `recovery`。不修改 `detail_reason` 枚举，不读取 D2 审计 stage。核对 `webui/config/data-qa-instructions.md`：Agent 按 `owner` 与 `action` 交接或重试，不把 `definition_or_generation_unavailable` 解释成内部故障已分开。
4. **回归并升级复测。** 在共享 UAT 中执行 HDR-01–06。HDR-04 的内部异常臂按 Spec 记 SKIPPED。两个 FUP 的功能断言共用同场证据，独有断言按各自用例跑。先跑 Day-0。不采集 UAT-MIP／MCP-PERF／`optimization-ab`（委托人 2026-12-10 裁定豁免）。保留已发布数据和现有卷。

## 验收

定向路径：在 `webui/` 运行 `npx vitest run server/__tests__/publish-authority.test.ts server/__tests__/sqlite-detail-grain-publish.test.ts server/__tests__/mcp-proxy-ux-resilience.test.ts server/__tests__/semantic-execution-reload-gate.test.ts`。此命令验证现有合同。`recovery` 四臂映射另加断言，文件随实现放在现有 proxy 测试旁。真实验收以 UAT 按 ID 落盘为准。

## 下一步计划（2026-12-10 CR 后）

CR-01–03 已修，含续查工具可见性和目录投影回归。Docker Day-0 已封存候选并证明原请求、恢复、权限和 Doris 不可用的回执符合预期。委托人 2026-12-10 裁定：从本条必做分母移除 UAT-MIP／MCP-PERF／`optimization-ab`；第 4 步只核对同候选 0221／0222 FUP 功能证据。跑次另记录 Doris 日期输入被拒后仍提示原样重试的缺口。[修复复核](../reviews/2026-12-10-req0236-recovery-code-review.md#修复复核) · [正式跑次](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/report.md)

| 顺序 | 动作 | 交付与通过条件 |
|---|---|---|
| 1 · 修复 CR-01／02 | 在 `mcp-proxy-ux-resilience.test.ts` 将收到完整请求后断开、HTTP 200 截断体写成真实代理回归。先确认失败。然后在 `mcp-proxy.ts` 及恢复助手中复用实际发送、响应解码和审计事实，按这些事实投影状态。 | 连接前失败、收到明确 Doris 失败、发出后断开和无完整回执各得正确状态。覆盖 HTTP 504、发出后取消及无可用客户端信道，核对原请求的追踪号和执行证据。无需调用 REQ-0235 内部分类。 |
| 2 · 修复 CR-03 | 在 `detail-recovery.test.ts` 及代理入口覆盖包含对象、标量、数组或空值的旧错误信封。核对成功、授权拒绝、带度量查询与旧客户端。 | 保持原 `error.data`／`result.data` 值和类型，在可兼容信封追加字段。原授权拒绝继续不携带恢复字段。定向测试通过后提交复审。 |
| 3 · 封存候选，跑 Docker Day-0 | 复用 lean 卷。记录基线和候选 Git SHA、数据库后端就绪及既有数据。先跑 HDR-01／02／03，用冻结的集成身份原请求对照 Doris。补 HDR-04 的四臂和 CR 回归，HDR-06 仅在触及协调或授权写时执行。 | 一个干净候选证明原请求可从故障恢复，字段逐行对账正确。各响应的恢复字段与审计追踪号对应，未归因情况保持记录。测试台落真实跑次。 |
| 4 · 合并回归与状态登记 | HDR-05 只引用同候选的 0221／0222 FUP 功能证据并分别登记；不挂 UAT-MIP。按候选是否含 REQ-0235 D2 记录内部异常臂。 | 核对本条必做项（不含 MIP／MCP-PERF）后再更新阶段和测试台。遇必做 UAT 失败记 S4.2 并记录复测项。 |

CR 红绿复查在 `webui/` 执行：`npx vitest run server/__tests__/detail-recovery.test.ts server/__tests__/mcp-proxy-ux-resilience.test.ts server/__tests__/mcp-proxy-row-cap.test.ts server/__tests__/partition-guard.test.ts server/__tests__/publish-authority.test.ts server/__tests__/sqlite-detail-grain-publish.test.ts server/__tests__/semantic-execution-reload-gate.test.ts`。

## 完成定义

合法原请求在同形故障及恢复对照后返回正确业务值，负控仍成立。`recovery` 与审计 `traceId`、执行凭据一致。内部异常臂为 SKIPPED 或（仅当候选已含 D2 时）引用 0235 证据且未泄露审计 stage。测试台有真实候选跑次；套件登记 `mip exempt`（本条不主张问询热路径压测）。未复现的原事故机制按待核实记录。

## 浏览器验证

不适用：本计划只验证纯 MCP 用户入口和诊断证据，交互合同豁免见配对 Spec。

## 风险

同一错误可由多种原因触发，禁止以一次健康夹具成功替代同形对照。`definition_or_generation_unavailable` 在 D2 缺席时仍然混合了发布未确认和被吞掉的内部故障。恢复动作可能触发发布协调，故障注入只在隔离栈执行并清理。`unknown` 用受控上游收到请求后断开、超时和返回截断体作对照。行级与列级权限使用同源负控验证。
