# REQ-0327 腾讯云单实例日测独立终审

2026-12-27，v0.4，结论为 S2 通过。评审基线为远端 main `efbd44c94` 与本条文档。委托人明确只保留一个 Lucy，每日用最新 main 平滑升级。

[需求](../backlog/entries/REQ-0327-tencent-daily-deploy-continuous-qa.md) · [Spec](../specs/lucy-20261227-tencent-daily-deploy-continuous-qa-spec.md) · [Plan](../plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md) · [UAT](../qa/uat/suites/req0327-tencent-daily-qa/suite.md)

## 结论与限制

主负责人以只读 SSH 核实现场。两名 Agent 分别核查升级与测试源码，由未参与编写的独立 Agent 完成静态初审与复审。初审暂缓，修订后五项实质阻断全部闭合。复审的补充建议已纳入开闸前 CI 校验与 TQ-06。首次文档检查指出交互豁免与章节格式缺项，已修订并通过文档套件检查。

## 逐项复核

| 初审发现 | 闭合证据 |
|---|---|
| 同一镜像此前未晋升可能重复重启 | SC-02 和 TQ-02 分开 SAME、REVERIFY 和 CHANGE，未知漂移阻断，人工只读不晋升 |
| main 推进与恢复后可能继续使用旧候选 | 核心流程在锁内最多重建一次，二次漂移停止。快照或候选失败均终止正常路径，TQ-03、06 检验 |
| 回退结论存在两种口径 | SC-06 与 Plan F 统一为 RED，恢复事实及缺证独立记录 |
| 维护起算和最晚时刻不一致 | SC-04 和 Plan D 在首次影响用户时起算，180/300 秒为共同起点的默认门槛，含开闸检查，最晚 02:55 开始 |
| stop 退出码可能掩盖排空超时 | 对照 scripts/runtime/docker-entrypoint.sh 第 1481–1557 行，区分外层写保护、TERM、内部 ACK、退出与强杀，TQ-05、07 拦截假成功 |

## 未执行

开发、首次切换、主机配置、真实恢复、定时启用、七天验收、正式 L3 及发布均未执行。真实维护预算、受控入口、持久数据恢复、可信构建与浏览器资格须在实施时取证。本记录只确认合同设计。
