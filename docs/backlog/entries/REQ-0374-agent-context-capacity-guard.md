# REQ-0374 Agent 上下文容量基线与导入门禁

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0374 |
| 类型 | 需求 · 运维与使用引导 |
| 优先级 | P0（2026-12-31 委托人裁定，不入既有核心分母） |
| 阶段 | S5 |
| 目标版本 | 0.46 第一期（[范围勘误](../README.md#req0374-errata)） |
| 授权边界 | 2026-12-31 委托人裁定 P0、并入 0.46 第一期；2027-01-01 获授权完成 S2 定稿、S3 开发、方案 A 三组 Agent 正式采集及 T7 隔离栈 UAT 收口（[S5 收口记录](../../reviews/2027-01-01-req0374-s5-closure-record.md)；≠ 可上线） |

## 来源与背景

- 现象　历史上 wiki、skill 与配置 YAML 体积过大，Agent 与模型难以消费。用户以为已导入有效，实际被 Lucy 或主流 Agent 加 LLM 拒绝或截断，平台可信度受损。
- 现状核查（源码推断，2026-12-31）　现有上限只管传输与防滥用：语义 YAML 单文件 8 MiB、整包 16 MiB、wiki 上传 1 MiB（`webui/server/semantic-limits.ts`、`webui/server/wiki.ts`）。skill 写入无大小校验（`webui/server/skills/validator.ts`）。`scripts/gates/` 无资产体积门禁。内置 `skills/lucy-ops/ops-questioning.md` 约 10 KB，无容量指引。
- 决定　先测后定。用实测得出"Agent 能可靠消费"的容量，再把结论固化为 ops skill 指引和产品门禁。

## 目标

用户在导入或保存前就知道"这份资产能否被 Agent 有效消费"，不再出现"上传成功但实际无效"。给 Agent 的上下文短而必要，不写长篇说明。

## 范围

1. **探查方法（先做）**　为每类资产（skill 入口、wiki 页、表级 YAML、整源 manifest）建立容量探针。固定夹具，递增体积，观测：
   - 度量　字节、字符、估算 token（至少两种分词口径）、行数、YAML 条目数。
   - 消费结果　Lucy 工具返回是否截断，主流 Agent（至少 Claude Code、Codex CLI、Gemini CLI）与至少三个 LLM 的读取成功率，针对资产内末尾事实的召回正确率，以及一次读取占上下文窗口的比例。
   - 判定　以召回正确率拐点和窗口占比定"建议值"（软）与"拒收值"（硬）。每个取值重复多次，报告样本数与置信区间。
   - 复用　沿用 `docs/qa/uat/scale-baseline.md` 的 `lean` 夹具与 `2C/4Gi` 基线，不重灌大卷。
2. **产品门禁**　导入预览与保存时分三档显示：正常、建议拆分（软提示，附一句拆分建议）、拒收（硬拒绝并说明原因与处理办法）。预览与最终结果必须口径一致，不得出现"预览通过、入库失效"。门禁覆盖 wiki、skill、语义 YAML 的上传、编辑与整包导入。
3. **ops skill 集成**　`lucy-ops` 增加简短容量指引，并让 Agent 在生成、修改资产前调用同一套校验。内置 skill 与 wiki 先瘦身到建议值内，并纳入 CI lint，防止回涨。
4. **主路径保护**　存量超限资产不得被静默删除或失效。要给出补偿路径（拆分指引、只读保留、豁免登记）。验收需同时覆盖"门禁生效"与"合法用户仍可用"（含纯 MCP 画像，见 `docs/governance/user-personas.md`）。

## 验收要点（待 Spec 细化）

- 探针报告落 `docs/reviews/`，含方法、样本、分词口径、模型与 Agent 版本、阈值推导。
- 阈值由配置承载并引用报告，不硬编码魔法数字。
- 正反用例：软提示、硬拒绝、预览与入库一致、存量资产不受损。
- 导航 IA 不变。若需新增页面或 Tab，须另获委托人独立确认。

## 委托人裁定（2026-12-31）

- 阈值取**最保守值**，不分档。取"主流模型与主流 Agent"中表现最差者，范围清单随报告登记。
- 探针**定期复测**，随主流模型与 Agent 升级迭代，频率待 Spec 定。
- 优先级 P0，意向并入 0.46。

## 待决问题

- 2026-12-31 委托人同意拆期并授权勘误，已登记于[需求池勘误](../README.md#req0374-errata)，范围单原件不改。0.46 只做第一期：探针与报告、ops skill 与内置 wiki 瘦身、CI lint、软提示。硬拒绝与存量迁移放后续版本，因硬门禁依赖实测阈值，且要有存量补偿路径。
- 存量超限资产的迁移节奏与豁免规则（二期线索已独立登记为 [REQ-0398](REQ-0398-agent-context-capacity-guard-phase2.md)，阶段 `S0` 草稿，不入 `v0.46.0`）。

[常青需求池](../README.md) · [Spec](../../specs/lucy-20270101-agent-context-capacity-guard-spec.md) · [Plan](../../plans/lucy-20270101-agent-context-capacity-guard-plan.md) · [UAT](../../qa/uat/suites/req0374-agent-context-capacity-guard/suite.md) · [二期草稿 REQ-0398](REQ-0398-agent-context-capacity-guard-phase2.md)
