---
name: lucy-config-package
description: >-
  Orchestrates Lucy upload-package authoring for analysts: runs semantic YAML,
  Wiki Markdown, and Eval YAML generation from a DB connection, then writes a
  ready-to-import folder. Use when the user asks to 配置 Lucy、生成上传包、
  从数据库生成语义/Wiki/Eval、一键导入包, or mentions lucy-config-package /
  lucy-semantic-author / lucy-wiki-author / lucy-eval-author together.
metadata:
  authoring_revision: "20261212.2"
  lucy_target: "0.42.x"
  runtime_compatibility: "pending-verification"
---

# Lucy 配置包编排（分析师作者 Skill）

依据数据库结构和业务材料编排必要作者，产出可审阅的 Lucy 候选文件夹。按用户任务选择语义、Wiki、Eval；已有资产继续复用，不将全套齐备变成简单问数前置。

## 必读规范

1. [中文文案硬性要求](references/chinese-copy-rules.md) — **全程强制**
2. [上传包目录约定](references/package-layout.md)
3. 子 Skill（按序执行并读取其 `SKILL.md`）：
   - [lucy-semantic-author](../lucy-semantic-author/SKILL.md)
   - [lucy-wiki-author](../lucy-wiki-author/SKILL.md)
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

## 执行顺序

复制清单并按所需资产勾选；未选的作者标为不适用：

```text
- [ ] 读中文规范与包布局
- [ ] 复用已有物理材料；需补证且已授权时才连库读取所选表结构和限定范围画像，无实例时输出待绑定候选
- [ ] 跑 semantic-author → Manifest + overlays（含 JOIN 决策：禁止 many_to_many）
- [ ] 跑 semantic lint：python3 <semantic-author目录>/scripts/lint-semantic-yaml.py <output_dir>
- [ ] 任务需要 Wiki 时跑 wiki-author → playbook.md（sl_refs 对齐已确认来源）；否则标不适用
- [ ] 需要回归题时跑 eval-author → eval-cases.yaml；只引用题目确实依赖的 Wiki／业务定义
- [ ] 写中文 README（导入步骤）
- [ ] 中文自检清单全部通过
- [ ] 向用户汇报：输出路径 + 导入顺序 + lint 已通过
```

分区明细或取全任务先读 [分区明细合同](../lucy-semantic-author/references/partition-detail-contract.md)，分清业务语义与运维固定视图资产。候选不代签 Owner 口径、不自动发布或改权限；保留原请求、原失败及最小 diff。

将检查结果分列为静态、物理材料覆盖、业务确认、发布／执行生效、原问数身份消费。记录作者 revision、文件 SHA256、Lucy 候选、宿主及实际工具名；静态通过不等于已导入、生效或客户可用。

## 硬约束

- **逻辑随数据而动**：不把样本日期写死进口径；公式用字段名。
- **用户可见文案中文**：见中文规范；术语关键词可英文。
- **语义契约**：`joins[].relationship` 仅 `many_to_one|one_to_many|one_to_one`；事实↔事实期间对齐不写 joins。完整规则见 [lucy-semantic-author/references/schema-lint-rules.md](../lucy-semantic-author/references/schema-lint-rules.md)。交付前 **必须** 跑 `lint-semantic-yaml.py`，失败不得交付。
- **不写 secrets**：不把密码、token 写入任何产出文件。
- **不直接改生产 PVC**：默认只写 `output_dir`；用户确认后再说如何在 WebUI 导入。

## 完成时回复用户（中文）

1. 产出目录路径  
2. 文件清单（语义 / Wiki / Eval）  
3. 按实际选定资产说明导入顺序；未选 Wiki／Eval 不新增步骤，无实例则标待绑定／待验证
4. 已知假设与待 Owner 确认的口径点  
