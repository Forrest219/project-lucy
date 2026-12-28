# E1～E150 前台观察记录

2026-12-28，前台 Chrome。使用真实管理页面和登录会话，在浏览器网络层按 monitor.v1 向量注入可控返回。首访、等待、空态、503、部分和未授权分轮执行。动作验证覆盖键盘焦点及目标，切换尝试、清空、进入详情和批次等实际动作另见[主报告](report.md)。未授权时旧页面检查隐藏关联区，新深链检查联系管理员及返回路径。此表只记录执行的断言，不能替代业务审批或生产来源取证。受控首访包含人为等待，不用于性能评价。

| 编号 | 路由 | 合同状态 | 前台观察 |
|---|---|---|---|
| E1 | `/modeling/products` | 首访 | 已观察 · 首访 497ms，含受控加载 |
| E2 | `/modeling/products` | 空 | 已观察 · 有权空态 |
| E3 | `/modeling/products` | 加载 | 已观察 · 局部 aria-busy |
| E4 | `/modeling/products` | 错误 | 已观察 · 503 局部错误 |
| E5 | `/modeling/products` | 0 条 | 已观察 · 空筛选可恢复 |
| E6 | `/modeling/products` | 成功 | 已观察 · 正常返回且内容可见 |
| E7 | `/modeling/products` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E8 | `/modeling/products` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E9 | `/modeling/products` | 决定信息 | 已观察 · 核对 消费发布 |
| E10 | `/modeling/products` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E11 | `/modeling/products/:productId` | 首访 | 已观察 · 首访 138ms，含受控加载 |
| E12 | `/modeling/products/:productId` | 空 | 已观察 · 有权空态 |
| E13 | `/modeling/products/:productId` | 加载 | 已观察 · 局部 aria-busy |
| E14 | `/modeling/products/:productId` | 错误 | 已观察 · 503 局部错误 |
| E15 | `/modeling/products/:productId` | 0 条 | 已观察 · 空筛选可恢复 |
| E16 | `/modeling/products/:productId` | 成功 | 已观察 · 正常返回且内容可见 |
| E17 | `/modeling/products/:productId` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E18 | `/modeling/products/:productId` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E19 | `/modeling/products/:productId` | 决定信息 | 已观察 · 核对 候选 |
| E20 | `/modeling/products/:productId` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E21 | `/modeling/runs` | 首访 | 已观察 · 首访 127ms，含受控加载 |
| E22 | `/modeling/runs` | 空 | 已观察 · 有权空态 |
| E23 | `/modeling/runs` | 加载 | 已观察 · 局部 aria-busy |
| E24 | `/modeling/runs` | 错误 | 已观察 · 503 局部错误 |
| E25 | `/modeling/runs` | 0 条 | 已观察 · 空筛选可恢复 |
| E26 | `/modeling/runs` | 成功 | 已观察 · 正常返回且内容可见 |
| E27 | `/modeling/runs` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E28 | `/modeling/runs` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E29 | `/modeling/runs` | 决定信息 | 已观察 · 核对 unique_region |
| E30 | `/modeling/runs` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E31 | `/modeling/runs/:runId` | 首访 | 已观察 · 首访 161ms，含受控加载 |
| E32 | `/modeling/runs/:runId` | 空 | 已观察 · 有权空态 |
| E33 | `/modeling/runs/:runId` | 加载 | 已观察 · 局部 aria-busy |
| E34 | `/modeling/runs/:runId` | 错误 | 已观察 · 503 局部错误 |
| E35 | `/modeling/runs/:runId` | 0 条 | 已观察 · 级别筛选无结果可切回 |
| E36 | `/modeling/runs/:runId` | 成功 | 已观察 · 正常返回且内容可见 |
| E37 | `/modeling/runs/:runId` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E38 | `/modeling/runs/:runId` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E39 | `/modeling/runs/:runId` | 决定信息 | 已观察 · 核对 KEY_NOT_UNIQUE |
| E40 | `/modeling/runs/:runId` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E41 | `/overview` | 首访 | 已观察 · 首访 670ms，含受控加载 |
| E42 | `/overview` | 空 | 已观察 · 有权空态 |
| E43 | `/overview` | 加载 | 已观察 · 局部 aria-busy |
| E44 | `/overview` | 错误 | 已观察 · 503 局部错误 |
| E45 | `/overview` | 0 条 | 已观察 · 待办链接保留筛选并可清空 |
| E46 | `/overview` | 成功 | 已观察 · 正常返回且内容可见 |
| E47 | `/overview` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E48 | `/overview` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E49 | `/overview` | 决定信息 | 已观察 · 核对 失败 1 次 |
| E50 | `/overview` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E51 | `/ops/calls` | 首访 | 已观察 · 首访 321ms，含受控加载 |
| E52 | `/ops/calls` | 空 | 已观察 · 有权空态 |
| E53 | `/ops/calls` | 加载 | 已观察 · 局部 aria-busy |
| E54 | `/ops/calls` | 错误 | 已观察 · 503 局部错误 |
| E55 | `/ops/calls` | 0 条 | 已观察 · 空筛选可恢复 |
| E56 | `/ops/calls` | 成功 | 已观察 · 正常返回且内容可见 |
| E57 | `/ops/calls` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E58 | `/ops/calls` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E59 | `/ops/calls` | 决定信息 | 已观察 · 核对 23 毫秒 |
| E60 | `/ops/calls` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E61 | `/admin/ops-steps` | 首访 | 已观察 · 首访 925ms，含受控加载 |
| E62 | `/admin/ops-steps` | 空 | 已观察 · 有权空态 |
| E63 | `/admin/ops-steps` | 加载 | 已观察 · 局部 aria-busy |
| E64 | `/admin/ops-steps` | 错误 | 已观察 · 503 局部错误 |
| E65 | `/admin/ops-steps` | 0 条 | 已观察 · 空筛选可恢复 |
| E66 | `/admin/ops-steps` | 成功 | 已观察 · 正常返回且内容可见 |
| E67 | `/admin/ops-steps` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E68 | `/admin/ops-steps` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E69 | `/admin/ops-steps` | 决定信息 | 已观察 · 核对 重载完成 |
| E70 | `/admin/ops-steps` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E71 | `/connections` | 首访 | 已观察 · 首访 929ms，含受控加载 |
| E72 | `/connections` | 空 | 已观察 · 有权空态 |
| E73 | `/connections` | 加载 | 已观察 · 局部 aria-busy |
| E74 | `/connections` | 错误 | 已观察 · 503 局部错误 |
| E75 | `/connections` | 0 条 | 已观察 · 空筛选可恢复 |
| E76 | `/connections` | 成功 | 已观察 · 正常返回且内容可见 |
| E77 | `/connections` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E78 | `/connections` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E79 | `/connections` | 决定信息 | 已观察 · 核对 接入许可 |
| E80 | `/connections` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E81 | `/connections/enabled-tables` | 首访 | 已观察 · 首访 359ms，含受控加载 |
| E82 | `/connections/enabled-tables` | 空 | 已观察 · 有权空态 |
| E83 | `/connections/enabled-tables` | 加载 | 已观察 · 局部 aria-busy |
| E84 | `/connections/enabled-tables` | 错误 | 已观察 · 503 局部错误 |
| E85 | `/connections/enabled-tables` | 0 条 | 已观察 · 空筛选可恢复 |
| E86 | `/connections/enabled-tables` | 成功 | 已观察 · 正常返回且内容可见 |
| E87 | `/connections/enabled-tables` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E88 | `/connections/enabled-tables` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E89 | `/connections/enabled-tables` | 决定信息 | 已观察 · 核对 核验来源甲 |
| E90 | `/connections/enabled-tables` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E91 | `/catalog` | 首访 | 已观察 · 首访 668ms，含受控加载 |
| E92 | `/catalog` | 空 | 已观察 · 有权空态 |
| E93 | `/catalog` | 加载 | 已观察 · 局部 aria-busy |
| E94 | `/catalog` | 错误 | 已观察 · 503 局部错误 |
| E95 | `/catalog` | 0 条 | 已观察 · 空筛选可恢复 |
| E96 | `/catalog` | 成功 | 已观察 · 正常返回且内容可见 |
| E97 | `/catalog` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E98 | `/catalog` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E99 | `/catalog` | 决定信息 | 已观察 · 核对 数据截至 |
| E100 | `/catalog` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E101 | `/metrics` | 首访 | 已观察 · 首访 394ms，含受控加载 |
| E102 | `/metrics` | 空 | 已观察 · 有权空态 |
| E103 | `/metrics` | 加载 | 已观察 · 局部 aria-busy |
| E104 | `/metrics` | 错误 | 已观察 · 503 局部错误 |
| E105 | `/metrics` | 0 条 | 已观察 · 空筛选可恢复 |
| E106 | `/metrics` | 成功 | 已观察 · 正常返回且内容可见 |
| E107 | `/metrics` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E108 | `/metrics` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E109 | `/metrics` | 决定信息 | 已观察 · 核对 v2 |
| E110 | `/metrics` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E111 | `/publish/workbench` | 首访 | 已观察 · 首访 1130ms，含受控加载 |
| E112 | `/publish/workbench` | 空 | 已观察 · 有权空态 |
| E113 | `/publish/workbench` | 加载 | 已观察 · 局部 aria-busy |
| E114 | `/publish/workbench` | 错误 | 已观察 · 503 局部错误 |
| E115 | `/publish/workbench` | 0 条 | 已观察 · 空筛选可恢复 |
| E116 | `/publish/workbench` | 成功 | 已观察 · 正常返回且内容可见 |
| E117 | `/publish/workbench` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E118 | `/publish/workbench` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E119 | `/publish/workbench` | 决定信息 | 已观察 · 核对 审批范围 |
| E120 | `/publish/workbench` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E121 | `/publish/history` | 首访 | 已观察 · 首访 1019ms，含受控加载 |
| E122 | `/publish/history` | 空 | 已观察 · 有权空态 |
| E123 | `/publish/history` | 加载 | 已观察 · 局部 aria-busy |
| E124 | `/publish/history` | 错误 | 已观察 · 503 局部错误 |
| E125 | `/publish/history` | 0 条 | 已观察 · 空筛选可恢复 |
| E126 | `/publish/history` | 成功 | 已观察 · 正常返回且内容可见 |
| E127 | `/publish/history` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E128 | `/publish/history` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E129 | `/publish/history` | 决定信息 | 已观察 · 核对 approver_demo |
| E130 | `/publish/history` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E131 | `/admin/audit` | 首访 | 已观察 · 首访 376ms，含受控加载 |
| E132 | `/admin/audit` | 空 | 已观察 · 有权空态 |
| E133 | `/admin/audit` | 加载 | 已观察 · 局部 aria-busy |
| E134 | `/admin/audit` | 错误 | 已观察 · 503 局部错误 |
| E135 | `/admin/audit` | 0 条 | 已观察 · 空筛选可恢复 |
| E136 | `/admin/audit` | 成功 | 已观察 · 正常返回且内容可见 |
| E137 | `/admin/audit` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E138 | `/admin/audit` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E139 | `/admin/audit` | 决定信息 | 已观察 · 核对 成功 |
| E140 | `/admin/audit` | 无权限 | 已观察 · 未获权入口及资源隔离 |
| E141 | `/admin/config-audit` | 首访 | 已观察 · 首访 254ms，含受控加载 |
| E142 | `/admin/config-audit` | 空 | 已观察 · 有权空态 |
| E143 | `/admin/config-audit` | 加载 | 已观察 · 局部 aria-busy |
| E144 | `/admin/config-audit` | 错误 | 已观察 · 503 局部错误 |
| E145 | `/admin/config-audit` | 0 条 | 已观察 · 空筛选可恢复 |
| E146 | `/admin/config-audit` | 成功 | 已观察 · 正常返回且内容可见 |
| E147 | `/admin/config-audit` | 部分 | 已观察 · 保留可见信息并说明缺口 |
| E148 | `/admin/config-audit` | 主动作 | 已观察 · 键盘焦点及精确动作目标 |
| E149 | `/admin/config-audit` | 决定信息 | 已观察 · 核对 submit_demo |
| E150 | `/admin/config-audit` | 无权限 | 已观察 · 未获权入口及资源隔离 |
