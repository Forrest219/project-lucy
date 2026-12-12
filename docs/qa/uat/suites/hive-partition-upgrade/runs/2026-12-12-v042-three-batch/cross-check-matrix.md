# 20 项横向发布矩阵

**4 PASS／6 FAIL／10 BLOCKED；总门禁未放行，例外审批 0。** 受共同结构及代表性缺口影响，原题的局部技术 PASS 不自动表示发布核对已完成。

| 检查项 | 技术结果 | 实际观察与证据 | 剩余差距／处置 |
|---|---|---|---|
| RG42-01 | **PASS** | 候选摘要、实际版本、配置及身份绑定完成；0.41.1仅引用既有分析，没有假作本轮重测。 [final-runtime-binding.json](evidence/final-runtime-binding.json) · [final-config-binding.json](evidence/final-config-binding.json) · [final-authority-execution.json](evidence/final-authority-execution.json) | 无；实测通过 |
| RG42-02 | **BLOCKED** | site与ORC分列，有映射和局部DDL/真值；原物理类型、列序、NULL及扫描代表性未全部闭合。 [_index.json](evidence/site-oracles/_index.json) · [README.md](evidence/fixture-recovery/README.md) | 补精确结构和非空数据差异；metadata可读不足以通过完整合同；未放行：待补验/修复或委托人明确审批 |
| RG42-03 | **FAIL** | ORC六任务双身份12/12完整多重集通过；原来源12臂均unsupported、complete=false。 [boundary-fetch-12.json](evidence/boundary-fetch-12.json) · [site-fetch-12.json](evidence/site-fetch-12.json) | 原来源六任务完成或逐项审批；未放行：待补验/修复或委托人明确审批 |
| RG42-04 | **PASS** | 20黄金题双身份全部执行；ORC40臂身份/上限/披露一致，clientName伪装不提权。查询成功另在原题判定。 [boundary-golden-40.json](evidence/boundary-golden-40.json) · [rowcap-carrier-review.md](evidence/rowcap-carrier-review.md) · [assessment.json](evidence/boundary-negatives/assessment.json) | 仅支持本轮两身份及已执行载体范围；实测通过 |
| RG42-05 | **BLOCKED** | 221380同形3/3新会话首笔成功，独立COUNT一致；日期重建/小数据不代表历史超时。 [site-supplemental.json](evidence/site-supplemental.json) | 补历史参数处置和代表性扫描/负载；未放行：待补验/修复或委托人明确审批 |
| RG42-06 | **BLOCKED** | 221381同形3/3新会话首笔成功；原性能结论未证实。 [site-supplemental.json](evidence/site-supplemental.json) | 同RG42-05；未放行：待补验/修复或委托人明确审批 |
| RG42-07 | **BLOCKED** | 207929同形3/3新会话首笔成功；原性能结论未证实。 [site-supplemental.json](evidence/site-supplemental.json) | 同RG42-05；未放行：待补验/修复或委托人明确审批 |
| RG42-08 | **BLOCKED** | 212700同形3/3新会话首笔成功；原性能结论未证实。 [site-supplemental.json](evidence/site-supplemental.json) | 同RG42-05；未放行：待补验/修复或委托人明确审批 |
| RG42-09 | **BLOCKED** | DQC与明细分判已做；原日期已脱敏，实际扫描成本和并发/资源代表性未满足。 [site-supplemental.json](evidence/site-supplemental.json) · [_index.json](evidence/site-oracles/_index.json) | 不得勾选历史Timeout已修复；未放行：待补验/修复或委托人明确审批 |
| RG42-10 | **BLOCKED** | 11个核心负控断言通过，含表/行/跨身份及合法用户对照；列限制身份缺失。 [assessment.json](evidence/boundary-negatives/assessment.json) | 补列权限/隐藏字段的适用矩阵；未放行：待补验/修复或委托人明确审批 |
| RG42-11 | **FAIL** | 首次缺Catalog和首次缺发布证明保留，正式reindex/凭据适配后预览恢复；原来源取全仍未完成。 [day0-boundary-initial.json](evidence/day0-boundary-initial.json) · [site-first-after-raw-import.json](evidence/site-first-after-raw-import.json) · [site-reindex-raw.json](evidence/site-reindex-raw.json) · [site-after-credential-binding-first.json](evidence/site-after-credential-binding-first.json) · [site-fetch-12.json](evidence/site-fetch-12.json) | 不能把部分恢复写为原任务全部恢复；未放行：待补验/修复或委托人明确审批 |
| RG42-12 | **FAIL** | FE04/08 explain和实际均通过；FE09 explain通过但actual 1/2行；FE07原拒绝/短名成功分列。 [site-supplemental.json](evidence/site-supplemental.json) · [site-canonical-binding-67.json](evidence/site-canonical-binding-67.json) | 修复FE09明细；FE07补支持或审批；未放行：待补验/修复或委托人明确审批 |
| RG42-13 | **FAIL** | 未配置原来源及两级分区拒绝明确，合法预览对照可用；原六类取全任务未完成，额外类型缺夹具。 [site-fetch-12.json](evidence/site-fetch-12.json) · [assessment.json](evidence/boundary-negatives/assessment.json) | 补不支持类型负控；不得把正确拒绝当原取全通过；未放行：待补验/修复或委托人明确审批 |
| RG42-14 | **FAIL** | Q08/Q13和FE09实际存在GROUP BY合并重复；API15保留字错误。ORC完整对账不能替代原路由。 [site-canonical-binding-67.json](evidence/site-canonical-binding-67.json) · [q08-q13-grouped-observations.json](evidence/site-diagnostics/q08-q13-grouped-observations.json) | 保留原始重复/NULL/列序并修复标识符；未放行：待补验/修复或委托人明确审批 |
| RG42-15 | **BLOCKED** | 当前Codex读取源后选字段，预览并同会话取全NULL子集205行通过；原site全部S1/S3完整Agent体验未覆盖。 [agent-source-read.json](evidence/agent-source-read.json) · [agent-natural-journey.json](evidence/agent-natural-journey.json) | 补原来源真实Agent旅程；不声称外部客户端已覆盖；未放行：待补验/修复或委托人明确审批 |
| RG42-16 | **BLOCKED** | ORC与旧Parquet重启续取完整1706行，各通过；幂等重放/跨身份/篡改有证据。发布/文件变化、权限收窄、响应丢失未跑全。 [boundary-restart-resume.json](evidence/boundary-restart-resume.json) · [boundary-fetch-12.json](evidence/boundary-fetch-12.json) · [assessment.json](evidence/boundary-negatives/assessment.json) | 补未执行故障臂，当前为部分PASS；未放行：待补验/修复或委托人明确审批 |
| RG42-17 | **PASS** | 逐题/臂保留原参数、映射、独立SQL、脱敏摘要及MCP/oracle耗时；无排序前N按多重集子集，不按顺序误判。初败与重试均保留。 [case-matrix.json](case-matrix.json) · [site-canonical-binding-67.json](evidence/site-canonical-binding-67.json) · [site-api16-interactive-retry.json](evidence/site-api16-interactive-retry.json) · [site-supplemental.json](evidence/site-supplemental.json) | read_source及explain不要求数据oracle；字段完整性仍归RG02；实测通过 |
| RG42-18 | **PASS** | 显式Compose项目，保卷down退出0；无本轮残留容器；宿主262144恢复；用户demo健康200。 [teardown.json](evidence/teardown.json) | 无；实测通过 |
| RG42-19 | **BLOCKED** | 4原limit臂×双身份8/8披露和SQL LIMIT正确；site仅2行聚合未触及截断，原路径全局跨分区切断不充分。 [site-supplemental.json](evidence/site-supplemental.json) · [boundary-golden-40.json](evidence/boundary-golden-40.json) | 补原来源足量非空跨分区样本；控制上限证明单列；未放行：待补验/修复或委托人明确审批 |
| RG42-20 | **FAIL** | 7/7原explain通过；actual 5PASS/2FAIL：doris-main掉重复，marketingapi当前模拟TIMESTAMP与date=1冲突。 [site-supplemental.json](evidence/site-supplemental.json) | 修复Doris明细；补marketingapi原物理类型，不推断客户输入错误；未放行：待补验/修复或委托人明确审批 |

发布规则和原检查项正文仍以[0.42 checklist](../../../../../../releases/v0.42.0-hezhou-regression-checklist.md)为准。此表不修改原期望，不批准例外；后续候选／配置变化须重验受影响项。
