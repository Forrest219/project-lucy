# REQ-0199 实现与 REQ-0116 消费链复核

## 结论

2026-12-27。以主干合并 eb00bfe3b 为基线，交叉审阅 T1–T4 后在联验提交 37cf7a435 复核。下表中的功能阻断项均已修订。问询链路涉及共享策略、暴露、发布与问数恢复，保留两项合同的 mip linked 风险档，按实测分别判定。参见 [ADPP 联验](../qa/uat/suites/req0199-ai-data-pruning-profiling/runs/2026-12-27-integration.md)、[Join 联验](../qa/uat/suites/auto-join-inference/runs/2026-12-27-aj-adpp.md) 与 [Join 实现复核](2026-12-27-req0116-implementation-review.md)。

## 审阅基线与限制

各分工独立工作树。由非原作者交叉检查引用、缓存、授权及界面，集成人核查提交差异和实测。原始分工及审阅笔记保存在本机 inbox/20261227-ai-s5。以下路径以 webui 为根。审阅未改 KTX，未增菜单或页签。仅本地开发验收，未生成客户制品。

## 发现列表

| 范围 | 首轮风险 | 修订与复验 |
|---|---|---|
| T1 引用与发布 | 行策略选择器省略连接时可能漏判。缺损的生效快照可能造成无关表排除集丢失 | 4aab7fada、68814984a。在 server/governance/exposure-references.ts 和 exposure-publish.ts 校验隐式范围、期望台账及生效代次。服务回归覆盖缺损拒绝，实测双端读写、发布和清空恢复 |
| T2 画像 | 换数据库身份可能命中旧缓存，只读别名判断不全，返回净表可能含隐藏列，预算漏掉重读和投影 | d5bd80516、238f7849f。在 server/governance 下核查配置指纹、profiling-engine.ts 只读声明、table-profiling-service.ts 到期检查和隐藏列过滤。三库预览及画像、真实慢查取消与 Join 双向消失通过 |
| T3 权限和审计 | 读操作可能被写证明拦住。同名主体串用回执，拒绝追踪矛盾，参数可能进入审计 | 53c05ac45、394664678。server/runtime/ops-authority-seam.ts 读写分流，server/proxy/mcp-proxy.ts 使用受控摘要。校验撤权、无写证明读和双端越权，核对审计标记 |
| T4 编辑 | 单项拒绝误伤授权，保存说明或跳转丢失待提交编辑，采纳后仍使用旧引用 | 08d8107ca、0c4e38bc9。在 src/pages 下核对 TableEditor、semantic/useFieldPruning、semantic/FieldPruning 和 connections/TableWhitelist。加入独立权限、未保存修改及保存中保护。表头保存、勾选后离开、取消跳转与恢复授权均有前台实测 |

## 未发现问题

本轮未发现保存草稿直接改变线上代次、探查写入业务源或合法单表问数被误拦。审计检查按本轮身份与已知样本标记进行。现有通用离开保护覆盖页面链接和卸载，未单独验证浏览器历史前进、后退。控制通道 12 秒超时时调用方应保留原幂等键，响应未另附原键提示。

## 补充验证

最终集成 tsc 通过，Vitest 单并发 26 个文件 328/328 通过。界面真实前台 Chrome 159，1920×1080。首轮失败、重试、夹具范围、即时计时和 MIP 结果见两份联验记录。

## 真实问询复核补记

2026-12-27，性能复验 F 使用同一 37cf7a435。MCP 绝对线和该测程的稳定性通过。真实宿主追问中出现多次工具失败、轮内反复查询和超时，功能合同维持阻断。详细分组与时限见 [联验跑次](../qa/uat/suites/auto-join-inference/runs/2026-12-27-aj-adpp.md)。

- **审计抽样**。2026-12-27 06:57:00.794–07:59:42.185 UTC。只读测试主体 uat_compat_demo_readonly，来自隔离栈的 access_log，按请求计。1192 条记录中 897 条为 lucy_query，成功 162、错误 712、拒绝 23。原因包括 upstream_error 290、invalid_dimension_field 261、invalid_measure_field 43、field_exposure_unavailable 25、invalid_filter_field 22。范围未覆盖整个跑次，包含会话内重试，不能作为用户问题成功率。未提取宿主对话或 SQL。
- **曝光相关信号**。第一批 18 个 field_exposure_unavailable 中 11 个定义或代次不可用，7 个索引未同步。扩大到上述窗口后合计 25 个。通过 trace_id 对应 trace_events 的受控分类，17 个 definition_or_generation_unavailable，8 个 index_not_synced。均出现 planning 和 not_sent。此夹具的 serving-generation.json 与 expected-ledgers.json 均不存在。server/proxy/detail-execution-diagnostics.ts:96–109 将多类明细失败归入 view_stale。server/proxy/detail-grain.ts:87–123 在读暴露代次前也会因源解析、发布证明失败而拒绝。仅凭外层码不能断言修剪写坏台账，也不能排除产品问题。
- **独立源码复核**。对比 eb00bfe3b 与 37cf7a435。server/proxy/question-experience.ts:1849–1893 与 query-guardrails.ts:423–425、532–538 对无来源计数给修正建议。server/proxy/mcp-proxy.ts:3048–3049、3095–3096、3133–3141 校验筛选标识和度量形状。与前置主干相同，数据问答指引未变。本次四个治理工具在 governance/pruning-tools.ts 识别，未改通用查询参数校验。合法对照成功不足以证明已有回退与候选无关，未做主干往返配对，未豁免。
- **后续定位**。由问询与兼容测程负责人以同一题、同一权限和相同宿主指纹对照主干与候选，分开复核工具参数、定义与发布证明、上游错误以及会话续接。若定位到本批改动，按相应需求修复。重新满足绝对预算、连续性、正确性及证据要求后再判断功能收口。不得用宽松参数、替换身份或删掉失败轮次换取通过。

## 2026-12-27 真实 Agent 专项复验

[主干与候选同模型复验](../qa/uat/suites/auto-join-inference/runs/2026-12-27-agent-comparison.md)保留此前失败。只读夹具缺少语义定义读取，默认工具说明缺少字段限定指引，两项均在主干复现。独立静态复核 `e72e09959`、`6790199c2`、`8be6e6f09` 和 `bef77b936` 未发现代码阻断，范围限定为三表的合成只读夹具和默认工具描述。修复候选 MCP 340/340，正式 Agent 6 个会话正确、5 个失败、4 个未核实，两项稳定性监测均通过。主干两次 MCP 均 340/340，稳定性门槛拦截后续测程。合同仍为 S4.2，UAT FAIL。

## 2026-12-27 执行语义与来源复核

[执行语义与同模型复测](../qa/uat/suites/auto-join-inference/runs/2026-12-27-execution-fix.md)保留历次首败和复测。固定主干 `07e78da14` 与本地候选 `9418ea176`。候选在特批镜像中通过 9 种关联分组对照和整月环比核验。按工具调用 ID 匹配来源后，候选 15 个真实会话中6 个正确、9 个失败、0 个未核实。关联问询门禁未通过，两项维持 S4.2。

独立交叉复核覆盖 `d01d63cf4` 的本地构建开关、内部元数据、行权限、基数与回退，以及 `249377733`、`aee6d2f6a` 的计算和参数。发现追问别名和 Hive 旁路未明确处理，`9418ea176` 已拆出两种追问拼写、拒绝冲突，Hive 显式标记不可计算。MySQL 的正负例已走公开 MCP，Hive 分支仅做静态检查与类型检查。仅对单事实、无歧义的直接非扩行关联启用补丁，基数依赖已发布声明。默认镜像关闭，未向上游提交，未发布。
