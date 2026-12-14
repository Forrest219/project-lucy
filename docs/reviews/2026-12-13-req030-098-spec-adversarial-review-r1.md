# REQ-030-098 v1.5-draft／S1 对抗性评审（R1）

| 字段 | 值 |
|---|---|
| 日期 | 2026-12-13 |
| 评审宿主 | Kimi Code 2.8.1（`kimi-code/kimi-for-coding`） |
| 评审对象 | [Spec v1.5-draft](../specs/lucy-20261123-default-business-context-adoption-spec.md)、[收口 Plan](../plans/lucy-20261207-req030-098-s5-closure-plan.md)、[实施 Plan](../plans/lucy-20261123-default-business-context-adoption-plan.md)、[Suite](../qa/uat/suites/context-content/suite.md)、[Cases](../qa/uat/suites/context-content/cases.md)、[Fixtures](../qa/uat/suites/context-content/fixtures.md)、[设计复盘](../../inbox/uat-ctx-default-2026-12-13/analysis/req030-098-spec-design-retrospective.md) |
| 结论 | **建议进入下一轮修订：是**；当前文本在「改哪一层、谁判责、S5 怎么算」未闭环 |

## P0 阻断

1. **「服务端确定性解析」与 §5.1 真矛盾，且合同承诺了不存在的机制**：C1a 写「v1.5 起服务端可在 `lucy_read_source`／`lucy_query` 结果中直接附带适用口径」，但实现面只有 `caliberBinding` 引用（status／bindingId／digest），无口径正文；现有 instructions 仍是模型自主 `wiki_search`。工具结果口径增强必然触及查询面（结果增强、Skill 正文 ACL 复核、问题→依赖映射），不是「不改查询引擎」能落地的。
2. **必做路径仍被 deferred 的查询工效学卡死，05 不构成 02–04 可过的证据**：02–04 需要首尝试正确构造 `sourceName`／字段限定、规程阈值与分派、双源比值；05 是无 Wiki 通道、单度量、无规程、无冲突态的直通题。把「模型自主检索」换成「模型自主正确查数」只是搬家。
3. **宿主能力门禁会把产品缺陷洗成 BLOCKED**：门禁含「首尝试纪律」「单依赖 ≤1 查／1 读」，而首尝试失败的部分根因是产品 `ambiguous_field`／`explicit_table_required`；C6 本是产品预算规则。把两者列入宿主门禁，会让产品缺陷从 FAIL 改记 BLOCKED。
4. **收口 Plan 内部与 12-13 决议直接冲突**：69 行「双宿主 live、PERF／MIX 实测」vs 单宿主／MIX 豁免；132–143 行验收表仍是旧 SC 定义；109／111／167 行残留 `S4.1`；实施 Plan 的 P1-B 节仍写「阶段保持 S4.1」。

## P1 高风险

1. **R0 门禁阈值空洞且不可测**：「≥8KB 或明确截断行为」对 kscc（约 2048B 截断）恒真放行；应改为「实际收到的 instructions 含 `[C1b]`／`[C6]` 锚点且字节数≥规则块总长」。「首尝试纪律」无量化定义；2 次采样无统计意义。
2. **S5 准入的 BLOCKED 语义未闭合**：门禁不过→不能 S5（无限期 hostage 于第三方宿主）；门禁过→仅协议层证据，端到端用户价值在任何真实宿主上都未展示。两条路都未写去向。
3. **SC 重定义造成追溯链断裂**：SC-01 原为 A/B 归因对照，v1.5 改为服务端解析，与 SC-08 职责重叠；SC-05「三子场景」与 cases 06「五态」不一致；「改前基线」仍引用旧定义。
4. **单测数字三处不一致**：52（Spec／Suite／Fixtures）、48（Cases）、46（收口 Plan）。
5. **SC-07①「已验证」有候选漂移风险**：数据来自 `dfc13243`／`70f2303a`；v1.5 必做项要求新实现，候选必变。

## P2 建议

- R0 门禁拆「预跑门禁」（预算／旁路／原生可调用）与「跑后信息项」（C6／首尝试统计）。
- 途径 C（`--append-system-prompt` 注入）作为测程可选项登记，明确不属产品交付。
- 清理 Spec 头部「v0.45.0／2026-11-23 0.30.0」版本列车残留。
- 声明 SC-09–11 与 v1.5 的关系（是否仍有效、是否重估）。

## 处置

| 编号 | 处置 |
|---|---|
| P0-1 | 将「工具结果口径增强」移出 098，登记为后续需求（待登记）；098 合同只承诺「可见来源已提供的治理口径」（05 模式） |
| P0-2 | 必做项改为「服务端/可见来源已提供的治理口径」；查询工效学作为 098 的**前置依赖**，未收口前 S5 不成立 |
| P0-3 | 宿主门禁只保留纯宿主属性；首尝试／C6 移出，改为产品 FAIL 与宿主信息项的归因流程 |
| P0-4 | 收口 Plan 全文一致性 pass；实施 Plan 的 P1-B 节标记「被 v1.5 取代」 |
| P1-1 | 预算项改为锚点断言；首尝试纪律与稳定性采样写死可机判规则 |
| P1-2 | S5 准入二选一：至少一宿主过门禁，否则按 P2 四选一登记 `S5.defer`／拆分 |
| P1-3 | 恢复 SC-01 原归因定义；SC-05 统一五态；补 cases 06 映射 |
| P1-4 | 三处统一为 52，并注 46→48→52 的提交与日期 |
| P1-5 | SC-07① 加注「仅对候选 `70f2303a` 有效」 |
