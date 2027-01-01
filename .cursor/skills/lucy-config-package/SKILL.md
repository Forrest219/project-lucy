---
name: lucy-config-package
description: >-
  编排 Lucy 配置作者工具，从数据库结构或已有资料按需生成语义 YAML、Wiki、业务 Skill 和 Eval 草稿，
  并审查新旧定义。适用于生成上传候选、增量维护、覆盖风险与权限审查、跨资产核对和 Ops 离线治理。
metadata:
  authoring_revision: "20261229.8"
  lucy_target: "instance-verification-required"
  runtime_compatibility: "pending-verification"
---

# Lucy 配置包编排（分析师作者 Skill）

依据数据库结构和业务材料编排必要作者，产出可审阅的 Lucy 候选文件夹。按用户任务选择语义、Wiki、业务 Skill、Eval；已有资产继续复用，不将全套齐备变成简单问数前置。

跨来源发现时先由业务负责人冻结共同问词、各来源用途与依据。把独立目录规则连同字段规则交给[审查入口](../lucy-semantic-reviewer/SKILL.md)，另存候选。发布后按原业务身份核对索引结果、检索命中、单源定义与查询权限。只读报告不能证明实例已采用。

## 必读规范

1. [中文文案硬性要求](references/chinese-copy-rules.md) — **全程强制**
2. [上传包目录约定](references/package-layout.md)
3. 子 Skill（按需执行并读取其 `SKILL.md`）：
   - [lucy-semantic-author](../lucy-semantic-author/SKILL.md)
   - [lucy-wiki-author](../lucy-wiki-author/SKILL.md)
   - [lucy-business-skill-author](../lucy-business-skill-author/SKILL.md)
   - [lucy-semantic-reviewer](../lucy-semantic-reviewer/SKILL.md)
   - [lucy-eval-author](../lucy-eval-author/SKILL.md)

## 输入（先复用已有上下文，只补缺失且影响生成的项）

| 项 | 说明 |
|---|---|
| connection | 需要语义时取已有连接名/id 或 Lucy connectionId；Wiki-only 不要求数据库 |
| schema | 需要语义时确认，如 `chatbi`；Wiki-only 不要求数据库 |
| tables | 需要语义时确认表清单；不自动遍历整个 schema |
| domain | 短名，用于目录/eval 名，如 `chatbi_intl` |
| output_dir | 默认 `~/Desktop/lucy_upload_<domain>` |
| 业务材料 | 可选：问答样例 docx/md、Owner 口径说明 |

## 从原问题确定范围

- 宿主验收先做[连接隔离与轨迹核对](../lucy-semantic-reviewer/references/host-isolation.md)。有效连接或身份范围无法确认时停止发题。仅核对离线草稿无需连接。

- 存量改动前先按[备份、恢复和分权验收](../lucy-semantic-reviewer/references/recovery.md)另存原件。需要回退、检查说明能否被不同身份读取或验证实际问答时，按该文核对全过程。仅问数时无需运行作者工具。

- 已存在同名表、业务规程或 Wiki 时，先走[存量维护](../lucy-semantic-reviewer/references/maintenance.md)。冻结原件和权限摘要，逐表生成说明变更，校验实际预览并复读。只给出差异和待核项，禁止以新建模板覆盖。批量维护 ZIP 的修改、发布或工程部署不在此工具范围。
- 按原问、追问和用户给来源后恢复三个阶段记录。先确定哪些业务判断需要负责人确认，按 A/B/C/D 分级。证据规则单独存放在语义目录外。不得从生成稿反推依据。
- Ops 使用者只读取本次获准材料，客户自助可用本地脱敏定义。两者都输出独立草稿，不自动发布或改授权。实际兼容性、可见工具和版本待目标实例核验。

## 新建候选执行顺序

复制清单并按所需资产勾选；未选的作者标为不适用：

```text
- [ ] 读中文规范与包布局
- [ ] 复用已有物理材料；需补证且已授权时才连库读取所选表结构和限定范围画像，无实例时输出待绑定候选
- [ ] 需要语义时跑 semantic-author → Manifest + overlays（含 JOIN 决策：禁止 many_to_many）
- [ ] 含语义产物时跑 semantic lint：python3 <semantic-author目录>/scripts/lint-semantic-yaml.py <output_dir>
- [ ] 任务需要 Wiki 时跑 wiki-author → playbook.md（sl_refs 对齐已确认来源）；否则标不适用
- [ ] 复杂选源、分支或核对任务用 business-skill-author 起草业务 Skill
- [ ] 需要回归题时跑 eval-author → eval-cases.yaml；只引用题目确实依赖的 Wiki／业务定义
- [ ] 有语义时用 semantic-reviewer 对照独立规则和本次所需草稿。无依据时明确 REVIEW；Wiki-only 不要求语义或无关产物
- [ ] 写中文 README（导入步骤、每项依据、未确认事项、版本及还原方式）
- [ ] 中文自检清单全部通过
- [ ] 向用户汇报：输出路径 + 导入顺序 + 各项实际状态（含不适用、未测与未通过）
```

分区明细或取全任务先读 [分区明细合同](../lucy-semantic-author/references/partition-detail-contract.md)，分清业务语义与运维固定视图资产。候选不代签 Owner 口径、不自动发布或改权限；保留原请求、原失败及最小 diff。

将检查结果分列为静态、物理材料覆盖、业务确认、发布／执行生效、原问数身份消费。记录作者 revision、文件 SHA256、Lucy 候选、宿主及实际工具名；静态通过不等于已导入、生效或客户可用。

## 首次离线试用

先按[安装和验证](references/offline-check.md)核对版本及独立目录，再按任务选用作者。业务产物与作者安装、物理依据、独立规则和审查报告分别存放。生成后对照每一列的原名、物理类型、口径及单位，按来源清点遗漏和额外列。没有语义输入时不能宣称已完成来源审查。

## 宿主复核

仅对本次涉及的资产和可核实身份执行。先冻结用途、主体、来源字段、单位、时窗和独立预期。用两组新会话对照。自然组仅限定测试连接，不点名规程、来源或答案。指定组可先读规程，单独统计。逐轮记录首次读取规程的位置、实际错误、空查、调用总数及答复依据。未读取规程的正确答案只算宿主命中。按整题含追问与失败尝试核对约定预算。无权限、未取全、断连与未命中分列。

交给 Ops 时列明待人工确认项、适用实例与回退方法。评估客户自助时另验独立安装、陌生业务生成、原身份自然提问及权限反例。未通过的场景保留限制，不将指定规程的结果外推为默认表现。

## 硬约束

- **逻辑随数据而动**：不把样本日期写死进口径；公式用字段名。
- **用户可见文案中文**：见中文规范；术语关键词可英文。
- **新建语义契约**（存量预览按上方专用流程）：`joins[].relationship` 仅 `many_to_one|one_to_many|one_to_one`；事实↔事实期间对齐不写 joins。完整规则见 [lucy-semantic-author/references/schema-lint-rules.md](../lucy-semantic-author/references/schema-lint-rules.md)。交付前 **必须** 跑 `lint-semantic-yaml.py`，失败不得交付。
- **上下文容量同口径核验**：语义 YAML、Wiki、业务 Skill 统一按 `estTokens = ceil(UTF-8 字节 / 3)` 核对（建议值 `≤ 4,000`，截断风险线 `> 16,000`）；`lint-semantic-yaml.py` 与 `review.py` 输出的 `CAPACITY_ADVISE` / `CAPACITY_CLIFF_RISK` 须写入交付 README 与拆分建议，与 WebUI 导入口径保持一致。
- **不写 secrets**：不把密码、token 写入任何产出文件。
- **不直接改生产 PVC**：默认只写新的候选目录，报告与依据另置；用户确认后再说如何在 WebUI 导入。

## 完成时回复用户（中文）

1. 产出目录路径  
2. 文件清单（语义 / Wiki / 业务 Skill / Eval / 审查报告）
3. 按实际选定资产说明导入顺序；未选 Wiki／Eval 不新增步骤，无实例则标待绑定／待验证
4. 已知假设与待 Owner 确认的口径点  
