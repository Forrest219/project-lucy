# REQ-0232：行数度量约定（语义技能默认注入 `row_count`）与计数修复提示改为可执行

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec |
| 稳定 ID | `REQ-0232` |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S5`（2026-12-11 委托人裁定以 `adc5bbbc` 单测及[交叉验证记录 §14](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md) 真实客户端验证收口；无独立 Spec 与独立 UAT 套件，现行合同写在本条与 [Spec 162](../../../webui/docs/162-customer-query-experience-and-usage-evidence-spec.md) SC-15 修订；≠ 可上线） |
| 目标版本 | `v0.41.0`（2026-12-11 委托人裁定，同列车非核心跟踪，不入五道闸分母） |
| 授权边界 | 登记≠终稿确权；开发授权来自委托人上述明示，范围限 A、B 两项 |

## 背景与证据

KTX 不要求预定义度量：明细由 Lucy 注入 `_lucy_detail_count`，聚合可用 `sum(source.列)`、`count(source.列)`（lab 与真实客户端实测，见[交叉验证记录 §12–§13](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md)）。但无度量源上，Agent 询问「有多少行」时：`count(*)` 被拒，修复提示 `row_count(source)` 指向不存在的度量，Agent 反复试错（真实客户端 `ksxc` 对 Hive 分区表：12／8／5 次调用、6／5／2 次失败）。源上声明 `row_count`＝`count(1)` 后降为固定 1 次失败，且回答主动提示分区条件。

## 范围

- **A 语义技能约定**：`lucy-semantic-author` 为新生成的每个独立源文件默认声明度量 `row_count`（`expr: count(1)`，描述以「行数：」开头，写明是表记录数而非业务对象去重数，分区表提示带分区条件）；源已有同名度量或同名物理列时跳过并在 README 列出。
- **B 计数修复提示可执行**：`count(*)`／`count(1)` 无来源时的修复文案不再推荐不存在的 `row_count(source)`，改为带来源前缀的可执行形态（`count(<来源>.<列>)`，已声明行数度量则用 `<来源>.row_count`）；参数里能唯一推断来源时把示例填实。无来源前缀的字段／度量被拒时，提示须写成「来源.名称」。数据问答指引同步补一句。

## 非目标

- 不批量改存量语义文件（度量变更会触发执行层重载与逐源读回，大规模前须另案评估）。
- 不改 KTX；不新增内建度量；不改 REQ-0222 分区守卫范围。
- 未测项：大分区表无分区条件 `count(1)` 的扫描代价；存量源批量补度量的耗时。

## 关联

- [REQ-0212](REQ-0212-detail-query-needs-sync-index-guidance.md)（P4 Agent 引导）· [REQ-0229](REQ-0229-agent-guidance-interaction-contract.md) · [REQ-0225](REQ-0225-publish-authority-observability-and-recovery.md) · [REQ-0223](REQ-0223-data-qa-regression-gate.md)

## 实现与验证（2026-12-09）

| 项 | 落点 | 验证 |
|---|---|---|
| A 技能约定 | `.cursor/skills/lucy-semantic-author/SKILL.md`「默认行数度量」；`scripts/lint-semantic-yaml.py` 缺 `row_count` 报错、同名列放行 | lint 样例通过／失败各一；真实客户端 §13 S2 |
| B1 提示可执行 | `question-experience.ts` `rowCountRepairHint`；`query-guardrails.ts` 唯一来源推断 | `count-repair-hint.test.ts`；真实容器直调填实来源名；真实客户端 S0 失败 6／5／2 → 1／1／1 |
| B2 拒绝文本 | `question-experience.ts` `qualifiedReferenceTip`；`mcp-proxy.ts` 拒绝文本追加 | 同上测试；真实容器直调 |
| B3 数据问答指引 | `webui/config/data-qa-instructions.md` 与 `mcp-proxy.ts` `staticCoreRuleLines` 同句 | `initialize` 指令实测含新句；真实客户端 S1 |
| Spec | [Spec 162](../../../webui/docs/162-customer-query-experience-and-usage-evidence-spec.md) §7.3 说明与 SC-15 修订注记 | `lint:spec-docs` |

真实客户端结果见[交叉验证记录 §14](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md)。**未测**：大分区表扫描代价；存量源批量补度量耗时。`query-guardrails.test.ts`「runs the guard before lucy_query is rewritten for forwarding」在纯 `HEAD` 导出上同样失败（`expected -1 to be greater than …`，源码顺序断言），不是本条引起，根因未查、未改。

## 来源与背景

### 2026-12-29 · Comate 问询 20525 补证

- 任务：用户探查映射来源行数时需修复计数表达式。
- 证据：188964 的 count(*) 被 count_without_source 拒绝，客户端记有可执行修复提示。188975 换用带来源的列计数成功，按维度分组返回 10 行，不能据此推断表的总行数。
- 决定：停止按计数守卫故障归因。保留已定义行数度量或非空键计数路径，前置说明见 [REQ-0329](REQ-0329-mcp-aggregate-recovery.md)。
