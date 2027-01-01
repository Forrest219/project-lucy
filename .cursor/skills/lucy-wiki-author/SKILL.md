---
name: lucy-wiki-author
description: >-
  Generates Lucy Business Wiki Markdown playbooks (Chinese) with sl_refs to
  semantic sources for /wiki upload. Use when the user asks to 生成 Wiki、业务
  口径文档、playbook.md、wiki/global, or document metric definitions and
  pitfalls for Lucy Agent retrieval.
metadata:
  authoring_revision: "20261229.8"
  lucy_target: "instance-verification-required"
  runtime_compatibility: "pending-verification"
---

# Lucy Wiki 作者

修订已有 Wiki 时保留原始头部及 allowed_roles、visibility、sl_refs。单独核对引用、原可读角色与未授权身份，正文变化也要人工审阅。见[存量维护](../lucy-semantic-reviewer/references/maintenance.md)。

基于已生成（或已有）语义 YAML + 业务说明，生成可上传到 `/wiki` 的中文 playbook。

新 Wiki 的 frontmatter 填写有实际内容的 title 和 summary，摘要说明口径边界。经授权采用后检查索引任务内部成功状态和业务身份的搜索、读取结果。索引失败时保留错误并修正草稿。

## 中文硬性要求（本 Skill 强制）

完整规范：[chinese-copy-rules.md](references/chinese-copy-rules.md)

1. 标题、正文、表格说明、常见错误、回答策略 **全部中文**。
2. 允许嵌入英文关键词：指标缩写、字段名、公式、`sl_refs` 路径。
3. 禁止整段英文 playbook；禁止中英混杂导致口径歧义。
4. 交付前自检：正文中文为主；代码块内字段名可英文。

## 输入

- 有语义引用时读相应 Manifest 和 source，核对字段与度量。纯业务材料可独立起草，缺少来源时 sl_refs 置 []
- 按需提供 connectionId（写 `sl_refs`）
- 可选：业务问答样例 / Owner 口径
- output_dir

## 工作流

```text
- [ ] 读中文规范与 playbook 模板
- [ ] 有引用时从 overlay 收集 grain / measures / segments / 注释中的勾稽
- [ ] 从业务材料补同义词、禁止项、脏数规则
- [ ] 写 wiki/global/<playbook>.md（中文）
- [ ] 核对 sl_refs = <connection>/<schema>/<source>
- [ ] 中文自检
```

## 输出路径

```text
<output_dir>/wiki/global/<domain>-playbook.md
```

Frontmatter：

```yaml
---
visibility: private
allowed_roles: [] # 新候选默认无人可见；由治理方确认普通 Role，勿从 sl_refs 推断
sl_refs:
  - <connectionId>/<schema>/<source_name>
---
```

## 正文结构（必须中文标题）

按模板 [playbook-template.md](references/playbook-template.md) 填写：

1. 何时使用  
2. 表角色与粒度  
3. 同义词与过滤规则  
4. 单位与量纲  
5. 核心口径与公式（随数据而动，不写死样本日）  
6. 跨表关联键与成本类公式（如有）  
7. 推荐 measure  
8. 常见错误  
9. 回答策略  

## 多口径与证据

按“问法、适用依据、粒度与时间、能证明的结论、未核条件”列出选源表。区分同义词和同名多义，不能把所有相近问法绑定到同一列。写出明确指定来源时的直查路径、未指定用途时的澄清条件及映射不完整时的回答范围。样本推断与批准规则分列。多步操作交给[业务 Skill 作者](../lucy-business-skill-author/SKILL.md)，Wiki 只保留定义和依据。

有换算时把公式两边的单位、比例的分母及零分母例外写在一起。分别举一条正向和反向口径，用户只说百分比时不得默认支付或优惠。

在多对象口径表中列出主体与属性各自的标识、可替换条件和不能互推的事实。按来源区分原值与展示单位、快照与适用时点。缺少映射、日期或日内条件时说明能回答到哪一层，不能将名称未匹配解释为业务未发生。

## 硬约束

- 公式用字段名；日期/国家由用户问题过滤。
- 与语义 YAML 的 source 名、measure 名一致。
- 明确「禁止 AVG 预计算比率」「跨端 sum 去重风险」等陷阱（中文表述）。
- Wiki 对象 ACL 使用 `allowed_roles`，业务 Skill 才使用 `roles_allowed`；`visibility` 和 `sl_refs` 不授予权限。既有对象维护先保留原 ACL，按当前预检／采用流程处理，不把空模板覆盖既有授权。普通业务用户不必每次提供全套角色。
- 分区明细规程按需引用 [分区明细合同](../lucy-semantic-author/references/partition-detail-contract.md)，说明来源覆盖、分区／业务日区别、NULL 桶和预览／取全边界；缺业务依据时保留待确认。
- 发布、Role 工具通道和原身份实际可读分验；作者目录的 Markdown 生成成功不等于 Lucy 业务上下文已发布或被采用。
- **上下文容量约束（与 WebUI 导入同口径）**：按 `estTokens = ceil(UTF-8 字节 / 3)` 估算，单篇 Wiki 建议 `≤ 4,000 estTokens`（约 12 KB），超限拆分为入口摘要页 + 同目录子页；超过 `16,000 estTokens`（约 48 KB）存在主流 Agent 客户端截断风险，交付前经 `review.py --wiki` 或 `npm run capacity:check` 核验。
