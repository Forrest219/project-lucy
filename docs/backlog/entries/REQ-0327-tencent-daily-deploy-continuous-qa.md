# REQ-0327 腾讯云 Lucy 单实例每日平滑升级与持续回归

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0327` |
| 类型 | 工程治理 |
| 优先级 | P1（待排期） |
| 阶段 | S3｜ |
| 授权边界 | 2026-12-27 委托人批准设计并明确腾讯云只保留一个 Lucy，每日用最新 main 平滑升级。允许使用指定 SSH 主机，随后批准一次手动升级及回归。2026-12-27 委托人批准三个并行专项，开发授权已获得，仅覆盖写保护、备份与隔离恢复演练。未解除实机变更冻结，未执行切换。 |

## 目标

保留既有 Lucy 身份与数据，每日冻结远端 main，安全原地升级并验证页面、503、纯 MCP 与对账。及时报告漏跑、回退与未验证项。单实例允许受控维护间隔，超预算不得签绿。撤销原 v0.3 退役旧栈后新建净卷栈的方案。

## 追踪

[Spec](../../specs/lucy-20261227-tencent-daily-deploy-continuous-qa-spec.md) · [Plan](../../plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md) · [验收](../../qa/uat/suites/req0327-tencent-daily-qa/suite.md)（NOT RUN）。不涉及正式出包、发布、产品运行逻辑或导航变更。

[独立终审记录](../../reviews/2026-12-27-req0327-tencent-daily-s2.md) · 终稿已确权，[首次手动实测](../../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/manual-01/report.md)旧版检查 RED，已自恢复，未晋升。
