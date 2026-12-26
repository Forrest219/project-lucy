# REQ-0291 查询过滤字段校验的交付与授权时间线

2026-12-24 核对。当前 [v0.2 合同](../specs/lucy-20261224-query-filter-field-validation-spec.md) 已按 SC-01～06 在原候选完成验收，阶段为 S5。下列时间采用北京时间，历史交付、后续授权与验收分别记录。

## 2026-12-18 至 12-20 的交接与交付

- 12 月 18 日，`cf48acfa` 登记[需求](../backlog/entries/REQ-0291-query-filter-field-validation-and-segment-misuse.md)。排序维度别名及既有错误码随 [#160](https://github.com/Forrest219/project-lucy/pull/160) 合入，不能据此判定过滤字段验收通过。
- 12 月 20 日 17:26，本地交接稿 `f7e280b3` 记录 [Wave 4](../plans/lucy-20261220-wave4-execution-plan.md) 的 CC-3 裁定，0291 与 0279、0284 采用联合 PR。17:46 的 `2617fd29` 实现过滤字段校验。
- 19:05，[#175](https://github.com/Forrest219/project-lucy/pull/175) 从 `9fc1a3a9` 合入 `662110f1`，[CI](https://github.com/Forrest219/project-lucy/actions/runs/50615703983) 20 项成功。[v0.44.0 发布说明](../releases/v0.44.0-release-notes.md) 记录既有实现。后续补缺的目标版本仍为 `—`。
- 21:03，[联合设计表头](https://github.com/Forrest219/project-lucy/blob/9e6adc00/docs/plans/lucy-20261220-req0291-0279-0284-unified-validation-envelope-plan.md#L5-L10) 增加了仅文档与台账、未获开发授权等表述。该版本晚于合并，本地交接稿也未必在其他克隆中可达。未找到足以核验 12 月 20 日完整合同终审及原始 S3 授权对象、范围和时间的材料。保留缺口，不倒签授权。
- 12 月 22、23 日的 [FP-11](../qa/uat/suites/query-filter-field-validation/evidence.md) 仅作版本旁证。

## 2026-12-24 的三批工作

下列短提交号标识原本地批次，独立提取时保留这些证据来源。可直接核对本分支的[合同评审](2026-12-24-req0291-contract-review.md)、[配对 Plan](../plans/lucy-20261224-query-filter-field-validation-plan.md) 与[逐请求记录](../qa/uat/suites/query-filter-field-validation/runs/2026-12-24-codex-lean/requests.csv)。

1. 第一批 `b48e3f44` 以 `70c4ddc1` 为基线补立独立 Spec、Plan 和历史证据索引，登记 S1。
2. 第二批 `2a433f44` 分别记录下表中的两次明示答复。既有实现当时登记 S4.1，新套件当时为 NOT RUN。
3. 第三批 `dddf0b2d` 修复跨连接同名来源误判，`c42d3179` 登记 [SC-01～06 复验](../qa/uat/suites/query-filter-field-validation/runs/2026-12-24-codex-lean/report.md) 及 S5。结论限于本合同，不覆盖部署指导、其他需求或发布授权。

| 事项 | 委托人原始答复 | 对 REQ-0291 的效力 |
|---|---|---|
| S2 终稿确权 | 「两项按上述口径确权」 | 确认 v0.2。合法度量保留原校验路径。只有可见来源唯一、字段可判定时才拦截，歧义交原权限与解析链。采用委托人明示确权路径。 |
| S3 开发授权 | 「授权已确权项的后续补缺与复验」 | 自 12 月 24 日起限合同内补缺与复验，不追认历史授权，不含发布、部署或客户操作。 |

## 独立提取核对

在 `main@2a8feae9` 上仅提取该项的代码、测试与文档。校验模块和单测与 `dddf0b2d` 逐字节一致。`query-guardrails.ts` 在基线和提取后的 SHA-256 前缀分别为 `02bcedcd8654` 和 `a91e32937deb`，对应原跑次对照和候选。Node 22.20.0 下重新执行 10 文件定向回归，144/144 通过，WebUI 类型检查通过。原始报告及 152 条记录原样保留，本次未重跑 Docker MCP 验收。
