---
name: fx-margin-trend
title: 毛利率趋势分析
version: 1.0.0
domain: fx_finance
status: published
owner: xingchen
roles_allowed: [demo_readonly, lucy_admin]
triggers:
  - 毛利率
  - 毛利润
  - 利润率趋势
  - 成本结构
description: fx_finance 默认财务场景。按报告期分组重算毛利率并描述趋势；只描述同步变化，不断言成本原因。
---

# 毛利率趋势分析

按报告期分组，用毛利润除以营业收入重算毛利率，禁止对各期毛利率求平均。趋势描述后注明缺少成本拆分时不能断言因果。
