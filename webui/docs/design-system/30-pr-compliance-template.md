# Design System Compliance 模板

| 元数据 | 内容 |
|---|---|
| 文档名称 | Design System Compliance 模板 |
| 文档类型 | Checklist |
| 版本 | v1.2 |
| 撰写日期 | 2026-08-05（v1.2：2026-12-28） |
| 撰写人 | Composer |
| 委托人 | zhangxingchen |
| 基于材料 | `docs/governance/DEVELOPMENT.md` Design System 约束、`webui/docs/design-system/*` 章节；Spec 101 按钮 PR 勾选增补 |
| 适用范围 | PR 描述、交付说明、评审记录中的规范符合性说明 |
| 输出位置 | `webui/docs/design-system/30-pr-compliance-template.md` |

保留以下四个小节，填入实际引用和验证结果。不适用项可删除。无可见面变更时写明原因。管理台新页先核对[蓝图](25-new-page-blueprint.md)和[页头规则](20-patterns-page-layout.md#page-header)，`/help` 和 `/start` 按各自适用章节评审。

## 模板（可直接复制）

```md
## Design System Compliance

### Referenced Specs
- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/<chapter>.md` §<章节>

### What This Change Follows
- [ ] 视觉层级与交互语义一致，并列维护动作同级。选中态不使用 `primary` 或 `danger`
- [ ] 管理台页头无独立时区、纯计数、重复筛选条件或侧栏已有的兄弟页入口。保留的关键徽章及原因：____
- [ ] 页头可见按钮和链接合计 ≤ 3，其中 `primary` ≤ 1。工具动作优先用 `pl-icon-btn`，提供中文可访问名称和悬浮、聚焦提示
- [ ] 时间含义与必要时区清楚，刷新反馈紧邻动作。加载、失败、空结果和恢复后无孤立时区、分隔符或空徽章行
- [ ] 颜色使用语义 token，状态文字使用 `*-strong` 并满足对比度要求。网格、间距与字阶符合规范
- [ ] 如有列表 KPI，使用共享 `MetricCard`，口径说明非空，副文按需展示，默认不承担筛选操作
- [ ] 文案符合术语标准。专业术语和对象名保留大小写并同时使用 `translate="no"` 和 `notranslate`
- [ ] 键盘可用且焦点可见。受前置条件限制的控件已提供可访问的禁用原因
- [ ] 区分无记录、无匹配和权限受限，区域加载失败可重试，刷新失败不冒充成功
- [ ] 导航变更独立批准记录（如触发）：____
- [ ] 可见面实测：前台导航至关键内容可见 ____ ms，对应 API ____ ms，场景及证据 ____

### Exceptions (If Any)
- None / <例外、原因、适用范围、负责人、失效条件与治理登记链接>

### Follow-up Needed
- None / <需要后续补齐的规范章节或回归项>
```

## Reviewer 速查要点

- 是否引用了实际使用的章节？临时决策是否按[治理规范](99-governance.md)登记升级期限和后续回归计划？
- 能否说明每个徽章如何影响判断？移除重复信息后，用户是否仍能辨认关键状态和时间口径？
