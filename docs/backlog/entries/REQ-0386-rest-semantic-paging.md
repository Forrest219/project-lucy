# REQ-0386 · 受控明细分页与批量对账

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0386 |
| 类型 | 需求 |
| 优先级 | 待 F6 资格确认后决定优先级和版本 |
| 目标版本 | —（0.48.0 候选，待 F6） · [2027-01-02 规划](../README.md#plan-046-0102) |
| 阶段 | S1 |
| 授权边界 | 2026-12-31 委托人批准按用户结果拆分和调整 0.46.0 范围。仅修订文档及三台账，未授权开发、运行验证、发布或交付。 |

## 任务与决定

- 任务　对账程序读取超过单次上限的静态授权集，避免手写分片条件、漏读预读行或把重跑混进旧批。
- 证据　[既有双端对照](../../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)。历史两端以 11 个分片完成 10,500 行合成订单。该结果只支持分片成本，尚无真实 F6 任务。
- 决定　待证。F6 通过投入前核对后再决定排期。至少一项真实任务两端均在时限内逐键零差异，手写边界为零。否则不得收口。

## 独立边界

不提供快照、聚合分页、异步导出或新键型。保留授权范围、撤权、逐次审计、资源限制及合法纯 MCP。各自取得独立复审、开发授权及本项验收证据。功能收口不承诺上线。

[LUS-003](../../stories/LUS-003-programmatic-data-consumption.md) · [交付路线图](../../roadmap/lucy-20261229-rest-semantic-api-roadmap.md) · [需求台拆分裁定](../README.md#req0198-split) · [Spec](../../specs/lucy-20261231-rest-semantic-paging-spec.md) · [Plan](../../plans/lucy-20261231-rest-semantic-paging-plan.md) · [UAT](../../qa/uat/suites/rest-semantic-paging/suite.md)

同一故事下的交付顺序为 [REQ-0198 受治理语义指标 API](../../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [REQ-0385 受治理原始明细单次查询](../../specs/lucy-20261231-rest-semantic-detail-spec.md) · [REQ-0386 受控明细分页与批量对账](../../specs/lucy-20261231-rest-semantic-paging-spec.md)。

历史来源为 [REQ-0198](REQ-0198-governed-semantic-data-api.md) 原 Phase 1，2026-12-31 批准独立拆出。原项确权不转移。

## F6 资格决定

产品负责人收集脱敏多页任务，源负责人核准原始有符号 INT32 单列主键、物理约束、不可更新和不可复用依据、授权投影、静态集合、行数、有效上限、业务时限与独立基准。版本负责人最迟在 2027-01-07 或 REQ-0386 的 S3 决策前（取早者）汇总。当前已确认 0 项，覆盖率未知。至少一项可行才建议申请本项开发。缺证则记录补证人和期限，均不适配则比较保留 MCP、扩键、改变任务或调整版本的成本，交委托人裁定。仅暂停本项投入，资格判断不能代替双端实测。
