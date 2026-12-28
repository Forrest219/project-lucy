# REQ-0327 腾讯云 Lucy 单实例每日平滑升级与持续回归

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0327` |
| 类型 | 工程治理 |
| 收口记录 | [范围裁剪 S5 收口记录](../../reviews/2026-12-28-req0327-s5-closure-record.md) |
| 范围裁定 | [2026-12-28 TL 必要性与范围裁剪裁定](../reviews/2026-12-28-tl-assessment-req0319-req0327-necessity.md)（委托人批准：测试机定位“每日轻量回归 + 低风险 CHANGE 自动化”；取消全量 seed／签名观察器／每日专人值守；7 日→3 日或后台；四路写闸 opt-in；异机恢复降级） |
| 优先级 | P1（待排期） |
| 阶段 | S5｜（2026-12-28 范围裁剪收口，工程治理不绑版本） |
| 授权边界 | v0.5 独立终审通过。委托人另批开发落地、CR 与离线验收。既往单次简化授权已用完。腾讯云复跑与启用定时均待另行授权。 [手动换版与 8443 实测 RED](../../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/main-8443/report.md)，完整 UAT NOT RUN。 |
| 历史授权 | 2026-12-27 委托人批准设计并明确腾讯云只保留一个 Lucy，每日用最新 main 平滑升级。允许使用指定 SSH 主机，随后批准一次手动升级及回归。2026-12-27 委托人批准三个并行专项，开发授权已获得，仅覆盖写保护、备份与隔离恢复演练。未解除实机变更冻结，未执行切换。 2026-12-27 追加授权三项升级保障开发、CR 和验收，包括宿主控制与回退。验收通过且现场保护条件成立后，获准一次腾讯云平滑升级及回归。未授权自动定时、正式发布或跳过现场保护要求。 2026-12-27 追加批准三项 P0 并行推进。A 先按 REQ-0314 复核问询追踪 503，B 接入宿主写入适配与独立证据采集，C 核对恢复介质并验证恢复。现场通过后再执行已批准的单次原地升级。

[v0.5 本地 CR 与验收](../../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/v05-offline/report.md) · 调度、入口监测、浏览器检查、故障回放与日报已完成本地集成。现场复跑及定时启用待授权，整套 UAT NOT RUN。

## 目标

保留既有 Lucy 身份与数据，每日冻结远端 main，安全原地升级并验证页面、503、纯 MCP 与对账。及时报告漏跑、回退与未验证项。单实例允许受控维护间隔，超预算不得签绿。撤销原 v0.3 退役旧栈后新建净卷栈的方案。

## 登记边界

本条只承载一次性建设与工程出口（`S3 → S5`，按单测或出口记录收口），不绑版本、不进版本列车，目标版本恒为 `—`。建成后的每日常驻运行、启用/停用、连续 GREEN 与故障冻结登记在[机制台账](../../runbooks/lucy-tencent-daily-upgrade-and-continuous-qa-runbook.md)，不再占用产品漏斗阶段。

## 本轮设计增量

沿用 REQ-0327，增加冷启动资格、真实入口分段计时、子进程连续性、审计两条路径及离线故障回放。以 SC-09/10、TQ-17–24 验收。单次升级成功、平滑目标失败、业务回归失败及当时已恢复分别记录。已批准套件开发与离线验收。现场部署、复跑与启用定时均不在本轮。

## 追踪

[Spec](../../specs/lucy-20261227-tencent-daily-deploy-continuous-qa-spec.md) · [Plan](../../plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md) · [机制台账](../../runbooks/lucy-tencent-daily-upgrade-and-continuous-qa-runbook.md) · [验收](../../qa/uat/suites/req0327-tencent-daily-qa/suite.md)（NOT RUN）。不涉及正式出包、发布、产品运行逻辑或导航变更。

[独立终审记录](../../reviews/2026-12-27-req0327-tencent-daily-s2.md) · v0.4 终稿已确权 · [v0.5 独立终审](../../reviews/2026-12-27-req0327-v05-final.md)，[首次手动实测](../../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/manual-01/report.md)旧版检查 RED，已自恢复，未晋升。

[首次接入与大表复验](../../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/first-entry/report.md) 记录三线并行授权和后续保留旧服务的决定。只读检查包已安装，真实写入覆盖和独立恢复仍阻断。隔离复现旧版排队 503，主干合成复测通过。S3，未切换，完整 UAT NOT RUN。

[四路写入与超时复核](../../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/write-paths/report.md) 记录委托人批准并行接入和复验、保留腾讯云旧服务。四路选定事务的隔离验证通过，未证明全站无旁路。主干月窗在资源争用下复现 8 秒级 503。S3，现场升级 BLOCKED，完整 UAT NOT RUN。
