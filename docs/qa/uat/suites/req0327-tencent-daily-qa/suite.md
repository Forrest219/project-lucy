# UAT-SUITE-REQ0327-TENCENT-DAILY-QA suite

| 元数据 | 内容 |
|---|---|
| 文档类型 | 测试合同 |
| 版本 | v0.4 |
| 需求 | REQ-0327 |
| 测试结果 | NOT RUN |

[Spec](../../../../specs/lucy-20261227-tencent-daily-deploy-continuous-qa-spec.md) · [Plan](../../../../plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md) · [套件](suite.md) · [用例](cases.md) · [夹具](fixtures.md)

## 验收范围

SC-01–08 仅验宿主编排与日测质量。真实腾讯云实例只做经授权的自然换版、同版核验与只读回归。破坏性反例使用隔离的控制器模拟、脱敏证据回放或另一获准环境，严禁在本机另起 Lucy。在报告中分开记实机、异机和合成证据。

先过身份与恢复资格，再手动成功升级、同版实测，最后定时连续七天。允许在异机隔离环境验证真实回退，不以模拟替代回退、实际换版或七日实测。16 项均需有独立可追溯证据。每日允许无提交时 SAME，但整套须至少一次实际变更。定时七天均为同一控制器合同版本，每日完整、无漏跑、达到 GREEN，期间同日补跑不能消除首败。早期失败原样保留，修复后另开验收窗。

已知违约 FAIL，缺身份、真值、前台、回退或连续性证据 BLOCKED，未开始 NOT RUN。预登记负控须证明判定器拒绝，原故障样本保留失败。关联专项另列未测，不能签发 L3 或发布资格。

## 单次手动记录

[2026-12-27 首次升级前实测](runs/2026-12-27/manual-01/report.md) 在 A 步发现旧版 WebUI 非计划替换及 502、503，结论 RED。保留唯一在服实例，不切换。控制器完整套件未启动。

## 证据

每轮在 runs/日期-候选/ 下收脱敏报告、独立预期清单、校验和及证据索引。按测试台标准分列 WebUI 前台浏览器与 API 实测毫秒，mip local 分列同输入基线与候选真实 MCP 耗时、成功数、错误和真值。无计算资源或基线仅记录缺口。本合同不豁免被测提交本身的 MIP 或发布要求。

[2026-12-27 本地单项演练](runs/2026-12-27/local-rehearsal/report.md) 完成 SQLite 写锁、加密封存与恢复、隔离 Docker 原卷回退和重新换版。未执行腾讯云实际切换，完整套件 NOT RUN。

[三项保障 CR 与实测](runs/2026-12-27/guard-integration/report.md) 记录两端隔离联测、旧版业务 RED 和现场升级 BLOCKED。完整 UAT NOT RUN。

[三项 P0 复验](runs/2026-12-27/p0-gates/report.md) 的现场前置检查为 BLOCKED。旧服务审计接口 RED，完整 UAT NOT RUN。
