# UAT Suite · REST Semantic API

| 字段 | 内容 |
|---|---|
| 套件编号 | `UAT-SUITE-REST-SEMANTIC-API` |
| 范围 | [REQ-0198](../../../../backlog/entries/REQ-0198-governed-semantic-data-api.md) · [Spec §6](../../../../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [Plan](../../../../plans/lucy-20261206-governed-semantic-data-api-plan.md) · v0.46.0 Phase 1 · 合同 v1.4 |
| 用户任务 | [LUS-003](../../../../stories/LUS-003-programmatic-data-consumption.md) · [用例](cases.md) · [夹具](fixtures.md) |
| 验证面 | api、webui、mcp。共享授权、预算及响应提交路径，mip linked，关联 [UAT-MIP](../mcp-inquiry-performance/suite.md) |
| 状态 | **NOT RUN**，仅登记设计，F6 待证，待开发及实测授权和可测版本。无实测结论。 |

## 执行与判定

1. 按[约定](../../CONVENTIONS.md)核对基线与候选提交、镜像、配置、身份、权限、固定业务日和输入校验值。按 [Spec §5](../../../../specs/lucy-20261206-governed-semantic-data-api-spec.md#phase1-dependencies)分别记录直接前置、启用状态及开工、集成、放行证据。正例使用显式 split＋WAL，普通升级只作未启用对照。隔离 Compose 用独立项目名，按[档位](../../scale-baseline.md)默认 lean，结束 down 保留卷。证据不含凭据、游标、原始行或受限名称。
2. Day-0 走真实签发、目录、指标、真明细、两页、撤权、恢复、纯 MCP。正式验收须完成 A01–A08 和 Spec SC-01–16 全部子项，按语言、身份、来源和失败条件拆行。A07 使用真实前台浏览器分列计时，A08 另用 target-3m。保留首次结果，复测不冲销失败。
3. 按[测试台](../../INDEX.md)登记结果，跑次留在本目录 runs/。分列入口、预期、实得、是否允许提交、证据路径、恢复和回退。缺前置与执行失败按约定区分。漏重、越权、错误发报、合法用户无恢复路径或原 MCP 退化均退回。无独立基准、无 F6 已确认的多页任务成功对账或缺必验面均不能判通过。

## 价值对照

同一执行者、业务题、权限范围和数据集，分别用当前 MCP 示例和候选 REST 示例。记录先后顺序与熟悉度，分别计凭据就绪至首次可核对结果耗时、无需协助成功数／尝试数、请求数、人工分片条件数、人工恢复步骤、错误交付次数和恢复耗时。保留失败及超时样本。执行时 F6 缺样本记 BLOCKED，已核准任务无一能按期对账则 FAIL 并回范围复审。A01–A06 要求双语言既定授权范围内独立完成正例，手写分片边界与错误交付均为零。计时改善与客户覆盖率单独报告，不用历史耗时或合成样本替代现场对照。
