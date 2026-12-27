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
