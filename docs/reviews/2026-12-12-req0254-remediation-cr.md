# REQ-0254 修复 CR 与验证

2026-12-12。依据委托人修复及Claude Code协作授权；对应[Plan](../plans/lucy-20261212-lucy-connect-skill-onboarding-plan.md)与[修复跑次](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-12-remediation/report.md)。本记录为工程审查，不能代替完整UAT。

Claude Code 2.1.317沿用实际MiniMax-M3.1-Flash，在隔离副本交付诊断模块及21项测试。根代理复核集成并扩展；未擅自指定其他模型。Claude短审阅发现两项问题；初次长审阅及分配记录增量审阅超时，不能写成审阅通过。Codex CLI最后只读审阅发现另外三项；所有发现均已落实修复和回归。

| 发现 | 修复与验证 |
|---|---|
| 独立runtime缺少package verifier | 补入复制清单；实际保留runtime的卸载回归 |
| 原生替换失败时Skill归属摘要过期 | 回滚profile保留实际目录的升级摘要；升级失败后仍可按归属卸载 |
| 分配记录暂存文件中断阻断全局扫描 | 仅忽略本工具私有普通`.lucy-UUID.tmp`；符号链接或开放权限仍拒绝；回归及真实中断恢复 |
| 累积64条旧引用导致后续轮换永久失败 | 当前profile只保护最近恢复引用，旧项仍有持久分配记录并可显式修复；种入64条后轮换成功 |
| 原生删除／删凭据之后中断却显示旧连接状态 | 原生操作前记录removal_requested，删除凭据前记录removal_pending；真实SIGKILL后修锁、重试完成清理，其他连接保持 |

最终0.2.6：106 PASS／0 FAIL／0 SKIP，含隔离真实原生命令验证。真实Claude Code与Codex的查询、安全profile、401诊断恢复及生命周期证据见跑次。根代理最终复核上述修复路径与测试，未保留本表已确认问题为待修复；未覆盖宿主组合、服务端审计关联及正式MIP仍为验收缺口，不能宣称全部CR／UAT或S5通过。

新profile使用macOS系统钥匙串引用；同用户任意代码执行仍可取密，不能宣称操作系统对模型的绝对隔离。凭据原文、前缀或凭据哈希不进入本记录；原始执行日志只在仓库外私有目录保留。
