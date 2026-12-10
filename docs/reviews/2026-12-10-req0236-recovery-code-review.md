# REQ-0236 恢复字段代码评审

| 项 | 记录 |
|---|---|
| 日期 | 2026-12-10 |
| 范围 | `lucy-v0.41`，以 `eb1461a8` 为基线的工作区实现。评审了 MCP Proxy、恢复字段映射、握手指引及相应测试。 |
| 结论 | 有待修正项。执行状态和旧错误字段修正后再封存正式 UAT 候选。 |
| 关联 | [恢复 Spec](../specs/lucy-20261210-hive-partition-detail-recovery-spec.md) · [下一步计划](../plans/lucy-20261210-hive-partition-detail-recovery-plan.md) · [升级 UAT](../qa/uat/suites/hive-partition-upgrade/suite.md) |

| ID | 严重度 | 发现 | 所需回归 |
|---|---|---|---|
| CR-01 | P1 | 上游读取完整请求后立即断开，MCP 实测返回 `failed`。当前分支仅凭异常文本判出 `source_timeout`，把其余异常映射为失败，丢失是否已发送与是否获得失败凭据。连接前失败与请求发出后的断开不能共用同一执行结论。[捕获位置](../../webui/server/proxy/mcp-proxy.ts#L9493) · [映射](../../webui/server/proxy/detail-recovery.ts#L52) | 同一请求分别验证建立连接前失败、读到请求后断开、超时及绝对时限，按真实发送与响应证据区分。对有回执的取消核对 `unknown`；客户端已离线时核对原调用审计。 |
| CR-02 | P1 | 上游 HTTP 200 返回截断 JSON，MCP 实测返回 `failed`。恢复映射读取的是代理装配失败信封，把代理生成的错误当作上游已确认的失败。映射助手直接接收截断 JSON 时虽然返回 `unknown`，写回助手无法给无效 JSON 添加字段。[装配失败](../../webui/server/proxy/mcp-proxy.ts#L5106) · [恢复投影](../../webui/server/proxy/mcp-proxy.ts#L5219) | 以原上游观测确定执行状态。在有效 JSON-RPC 信封回传 HTTP 200 截断正文、HTTP 504 和异常根值，保留原发布失败的权限约束与可关联审计。 |
| CR-03 | P2 | 旧 JSON-RPC `error.data` 为字符串时，MCP 实测把原诊断值替换为仅含 `recovery` 的对象。数组和其他非对象值同样走替换分支。旧客户端失去原错误信息或类型。[字段写回](../../webui/server/proxy/detail-recovery.ts#L108) | 覆盖对象、字符串、数组、空值及已含扩展的信封。保留原值和类型；没有兼容载体的旧形态须按已核定的兼容方案处置。 |

现有七个定向测试文件共 93 项通过。另用隔离的真实 MCP Proxy 和受控上游回执执行三个探针，上表三项均得到与合同不符的响应。本次 CR 没有运行 Docker Doris→Hive UAT，也没有变更产品代码、测试台判定或阶段。

## 修复复核

- CR-01／02：用连接和请求字节观测区分发出前失败与发出后无确认；用原上游响应而非代理包装错误判定执行。永久代理回归覆盖连接拒绝、发出后断开、超时、截断 JSON、异常根值和 HTTP 504。
- CR-03：原错误 `data` 是非对象值时原样保留。有效上游 RPC 错误保留原信封，避免走成功结果的核对块装配。
- 同批修正两处基线回归：0221 分批指引只引用当前会话可用的续查路径，0222 目录投影单独序列化裁剪后的结果，消除基线 TS2322。
- 限制为两个 Vitest worker 复跑，12 个测试文件共 182 项通过。WebUI TypeScript 检查及文档、测试台和勾连门禁通过。
- Docker 候选已封存并执行正式 UAT。HDR-01／02／03 通过，HDR-04 核心判据通过并记录输入提示缺口；委托人 2026-12-10 裁定豁免 UAT-MIP 后，HDR-05 按功能回归重判为 PASS WITH FINDINGS，阶段保持 S4.1。[正式跑次](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/report.md)。[S5 与 0.41 合并计划](../releases/v0.41.0-scope.md#hive-s5-merge-plan)
