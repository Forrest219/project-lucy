---
name: lucy-eval-author
description: >-
  Generates Lucy eval case YAML (Chinese questions and explanations) that test
  metric logic, units, joins, and reconciliation—not frozen sample dates. Use
  when the user asks to 生成 eval、评测集、回归 case、quiz cases, or turn a
  business Q&A doc into Lucy evals paired with semantic/wiki assets.
metadata:
  authoring_revision: "20261229.8"
  lucy_target: "instance-verification-required"
  runtime_compatibility: "pending-verification"
---

# Lucy Eval 作者

存量回归对照覆盖旧值冲突、权限收窄与扩大、关联和过滤丢失、未选表变化、同值零差异。每次基于最新原件单表预览，另列实际问答行为。见[存量维护](../lucy-semantic-reviewer/references/maintenance.md)。

基于语义 YAML、可选 Wiki 与问答样例生成口径／勾稽和原用户任务的 Eval。保留真实事件的冻结问法、日期和参数；另外设计可参数化用例，不能用新参数成功覆盖原失败。

为多来源题增加未提供来源名的首答对照、点名后恢复及缺词反例，分别记目录召回、问答结论、空查与实际调用数。页内预览缺项与完整回包缺项单独判定。

## 中文硬性要求（本 Skill 强制）

完整规范：[chinese-copy-rules.md](references/chinese-copy-rules.md)

1. `question`、`explanation`、quiz `stem` / `options[].text`、`tool_assertions[].reason` **用中文**。
2. 允许保留字段名、measure 名、当前工具名（如 `lucy_query`）等英文标识。
3. 禁止整题英文；禁止只有英文 explanation。
4. 交付前自检：每条 case 的 question/explanation 含中文。

## 输入

- 语义 overlays（measures / grain / 别名）
- 可选 Wiki playbook（题目依赖的口径与陷阱）
- 可选：`AI 友好型问答` 类样例（抽取题型，不绑死其日期）
- 抽样查询（用于填 expected 时可选；逻辑题可不写死数字）
- domain、output_dir

## 工作流

```text
- [ ] 读中文规范与 case 模板
- [ ] 从 Wiki/语义列出必测逻辑点（单位、双口径、留存定义、JOIN、去重、脏数）
- [ ] 保留脱敏原题与追问，另写「参数化」问法（日期/国家用占位或「任取有数日」）
- [ ] 编写 cases（中文 question/explanation）+ 必要 tool_assertions
- [ ] 可选 quiz_cases（中文）
- [ ] 中文自检 + YAML parse
```

采用 [canonical v1 模板](references/case-template.md) 的 `eval_schema_version`、`kind`、`suite_id` 等必需字段（旧 `lucy_eval_schema_version`／`lucy_eval_suite` 兼容读取）。Lucy 主面工具名取实际 `tools/list`，分别记录服务器名和客户端完整调用名；不使用旧 `sl_query`，不靠通配或正则去前缀接受未知别名。没有运行实例时映射明确待验，不能假称兼容。

分区明细任务按需读 [分区明细合同](../lucy-semantic-author/references/partition-detail-contract.md)。至少分开预览、聚合诊断和取全终态，验证重复／NULL／空集、两身份围栏、权限拒绝与合法路径。只有 `complete=true` 才满足取全目标；unsupported 可以证明正确拒绝，不能满足原取全题。

## 输出路径

```text
<output_dir>/evals/<domain>/eval/<domain>-eval-cases.yaml
```

## 选源与恢复回归

参考[合成单轮与多轮用例](../lucy-semantic-reviewer/assets/demo/cases.yaml)。另保留原始多轮顺序，首问和质疑阶段不泄漏用户最后给的表名。记录首次独立命中、追问恢复、给表后恢复。单轮模拟题不能代替真实会话。

有多口径风险时覆盖指定来源直达、非空漏组合、零行、截断、权限受限及合法对照、同名多码、版本与时窗。对照值相同但来源或单位错误的反例。分别核对来源、对象、原值及单位、推断边界、返回依据。缺独立真值时只标候选，不让生成者自证。报告调用次数与返回量，不推算未采集成本。

需要前文的追问写成同一个 `case_type: multi_turn`。按原顺序填写 `turns`，每轮用从 1 递增的整数 `turn_id` 和非空 `user`，至少两轮。独立题用 `single_turn` 与 `question`。引用业务规程的用例将 `skill_version` 与所测规程版本对齐。逐轮投递并检查实际会话，若执行器合并提示导致后文泄漏，不计自主成功。

按适用性加对照。只给属性与补齐主体、完整名与相似长名、简称与同名多码、特殊字符与空输入、未知时段与已知时段、零行与空值、换主体或改权限后的追问。期望同时标注应答事实和不应发生的查询。先澄清或纯换算可预期零次事实查询，不为工具断言强迫查数。

涉及折扣时成对测试同一百分比的支付与优惠、反推零分母及仅问折数。含时间窗时补窗内、窗外、未知端点、跨日次日。歧义反例要核实夹具确有多个候选，零行不能代替多码。无效标识或纯计算的预期同时约束事实查询次数和答复披露。可用[离线复核说明](../lucy-semantic-reviewer/references/discount-check.md)抽查折扣算式和不应查数的用例。

## 命题原则

| 要测 | 不要测 |
|---|---|
| 单位（人 vs % vs 美元/人） | 写死某一天的唯一正确答案作为唯一价值 |
| 服务器 ≥ AF 等勾稽 | 依赖库中未必存在的国家/日期 |
| 留存率必须有分母 | 与语义 measure 名不一致的题干 |
| JOIN KEY、跨表 CPI | 需要写库的 DML |
| 跨端 sum 去重风险 | |
| 留存率 >100% / 留存>DAU 脏数意识 | |

有抽样数时：可给「当前库可回归」的精确题，但 explanation 须写清公式，换日可重算。

## Case 最小字段

见 [case-template.md](references/case-template.md)。对齐仓库现有 `evals/*/eval/*-eval-cases.yaml` 风格；包含 `skill_version`（可用 `v0.1`）。

确实依赖业务 Wiki 的题才填 `context_required.keys`；简单查数题不强加上下文依赖。语法/parser 接受、工具调用成功与业务断言通过分列；需要查数的断言必须有成功 tool_result 和独立真值，Agent 正常退出或自称取完不代表 PASS。

自然问答对照按[宿主隔离步骤](../lucy-semantic-reviewer/references/host-isolation.md)分身份执行。固定原问题，新开会话，变更前后分别记核心答案、额外断言、权限、错误请求、每题全部工具调用与预检成本。明示携带业务摘录与宿主自动读取分组。
