# REQ-0267 普通 MySQL 明细保留重复行设计评审

## 审阅基线与限制

2026-12-15，委托人批准起草合同、最多三轮 Kimi Code 对抗评审及无阻塞后定稿，明确暂不开发。审阅对象为 [Spec](../specs/lucy-20261215-mysql-detail-duplicate-preservation-spec.md)、[Plan](../plans/lucy-20261215-mysql-detail-duplicate-preservation-plan.md)、[套件](../qa/uat/suites/mysql-detail-duplicate-preservation/suite.md)、[夹具](../qa/uat/suites/mysql-detail-duplicate-preservation/fixtures.md)、[用例](../qa/uat/suites/mysql-detail-duplicate-preservation/cases.md)。各轮使用 Kimi Code CLI 2.5.3 独立会话，只提供文档快照及前轮意见，未提供数据库或凭据。文件摘要对应各轮输入，评审中的场景均为设计反例。

本次以 `lucy-v0.42@adc4e158` 静态核对。目标为 v0.43.0，开工时需按实际候选重核分支差异。现有 [原请求](../qa/uat/suites/hive-partition-upgrade/v0.42-original-incident-inputs.json#L407-L428) 与 [失败回执](evidence/2026-12-14-v042-full.json#L4741-L4795) 证明原始投影为两列，内部按五列分组。[需求正文](../backlog/entries/REQ-0267-mysql-detail-duplicate-preservation.md)已更正。旧失败保持不变。

## 第一轮 · v0.1

[评审原文](evidence/2026-12-15-req0267/r1.md) · [文件摘要](evidence/2026-12-15-req0267/r1.sha256)。四项阻塞和两条建议均采纳。

| 发现 | 独立核对与 v0.2 修订 |
|---|---|
| 1 规划及接管抛错绕过释放 | [既有在途跟踪](../../webui/server/proxy/mcp-proxy.ts#L2999-L3038) 在规划阶段已经开始。终态清理覆盖首次申请至移交或结束，MD-08 注入异常。 |
| 2 等待后权限失效与残留报文 | 采用请求专属连接。名额等待与驱动准备后重验，超时销毁，MD-05、06 核对派发与不同会话。此处是预防设计，未认定当前版本存在连接池串读。 |
| 3 旧连接识别不足 | [project.ts](../../webui/server/project.ts#L450-L481) 可从 driver 推导 engine 和协议，[直连配置读取](../../webui/server/catalog-show.ts#L158-L207) 未承接 TLS。冻结三版本双配置、同连接元信息、TLS 和兼容负控，MD-07 禁止通过缩小基线掩盖退化。 |
| 4 双身份超限样本不足 | [查询上限](../../webui/server/proxy/query-limit-policy.ts#L24-L52) 随身份不同，[满额披露](../../webui/server/proxy/row-cap-disclosure.ts#L271-L310) 不表示已证实截断。为 A、B 各建足量数据，MD-03 分别验证。 |
| 5、6 解释与实查不一致、仅过滤歧义 | [既有解释入口](../../webui/server/proxy/mcp-proxy.ts#L3179-L3207) 共用明细规划。明确共享本地静态判定，解释不发数据库请求。无显式投影仅过滤保留原路径，MD-01、07 分别断言。 |

## 第二轮 · v0.2

[评审原文](evidence/2026-12-15-req0267/r2.md) · [文件摘要](evidence/2026-12-15-req0267/r2.sha256)。Kimi 逐项确认首轮四项阻塞和两条建议均已处理，判定 READY，剩余阻塞 0，评审至此结束。

两条非阻塞建议在 v0.3 中采纳。配置缺证依[现有恢复映射](../../webui/server/proxy/detail-recovery.ts#L47-L68)给出运维交接和追踪号，由运维与治理核对连接。授权拒绝不附执行恢复信息。Plan D、MD-07/08 分开检查配置错误与授权错误，显式和仅 driver 两类连接分列冷启动、稳定态和探测开销，不改变 MIP 题库。另澄清解释工具的逻辑映射、凭据轮换、限额钳制与[投影后续查提示](../../webui/server/proxy/detail-result-projection.ts#L40-L65)。

## 终审与结论

Codex CLI 0.175.0 以只读模式终审 v0.3 合同及需求快照，结论 [READY，可定稿](evidence/2026-12-15-req0267/final.md)（[文件摘要](evidence/2026-12-15-req0267/final.sha256)）。没有遗留设计阻塞。v1.0 仅更新版本、阶段、确权记录和索引，设计与测试正文保持终审版本。按委托人授权冻结为 S2，未获开发授权。

## 补充验证

单文件严格检查覆盖 Spec 和 Plan，另核对合同链接、SC-01–08 与 MD-01–08 一一对应、需求台阶段、测试台及端到端勾连。未修改运行代码，未运行产品测试、Docker、MCP 或性能验证。新套件 NOT RUN，原 RG42-20 实查 FAIL，不作功能收口或发布主张。
