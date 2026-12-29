---
name: lucy-business-skill-author
description: 从已确认业务规则、真实问法和可见来源起草 Lucy 业务 Skill（分析规程），用于多口径选源、分支核对、追问恢复或受限回答。简单单表查询无需创建规程。
metadata:
  authoring_revision: "20261229.1"
  runtime_compatibility: "pending-verification"
---

# 起草 Lucy 业务 Skill

为问数 Agent 编写可执行的核对步骤。输入至少包括任务和可引用的依据。仅有样本时列出假设、可能的反例和待确认人，不能把假设写成正式决策规则。将客户表名与规则留在客户自己的候选中。

1. 区分触发问法、无需规程的直查和需要澄清的情形。列出候选来源分别能证明与不能证明的事实。优先遵守用户指定的合法来源，无明确用途时分列口径或澄清。
2. 明确输入对象、粒度、原值与单位、适用范围、快照和条款时间窗。简称或模糊匹配只用于定位候选，最终按已确认标识与版本复核。缺少关联依据时不建立关系。
3. 分别写出目标匹配、非空但漏组合、零行、未取全、依赖不可见与连接失败的下一步。用户质疑时重新核对对象与用途。只披露已授权范围，不凭其他对象的结果代答。
4. 结尾规定输出依据、换算、未核条件及停止规则。操作只使用当次可见的只读工具，不能把 Wiki 清单当授权，不能要求 Agent 更改权限。对已知来源保留纯 MCP 直接查询。
5. 在候选目录写入 `skills/domains/<domain>/<name>.skill.md`，参考[完整脱敏规程](../lucy-semantic-reviewer/assets/demo/discount.skill.md)。禁止落入作者安装目录或生效内容目录。

保留示例的 frontmatter 字段。name 与 domain 使用稳定标识，version 为字符串，owner 是负责人文字标签，未知写空字符串。新建始终为 `status: draft` 和 `roles_allowed: []`，不得混用 Wiki 的 allowed_roles。依赖和 eval_cases 填实际引用，不需要的列表为空，不引入强制运行前置。既有对象只给差异，授权单独核对。

用[审查器](../lucy-semantic-reviewer/SKILL.md)检查来源、引用和新建权限。无本地依据时记录未核项，不编造配套资产。发布与可见性须另经治理方确认，在实际身份核对对象授权和读取通道。规程不会随作者文件自动加载。
