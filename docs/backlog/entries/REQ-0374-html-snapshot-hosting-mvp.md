# REQ-0374 A1 个人交互报告托管

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0374 |
| 类型 | 需求 · A1 创作与托管 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S1｜[Spec](../../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) · [Plan](../../plans/lucy-20261231-html-snapshot-hosting-mvp-plan.md) |
| 目标版本 | — |
| 授权边界 | 2026-12-31 委托人确认从 [REQ-0373](REQ-0373-agent-app-hosting.md) 收敛到作者本人使用。仅修订文档，未确权、未排期、未授权开发、导航调整、UAT 或发布。2027-01-01 仅追加 M0 第一轮低成本验证及记录，第二轮未授权 |

## M0 第一轮记录（2027-01-01）

- 任务　核对销售晨会 Demo 的个人创作与隔离。
- 证据　[第一轮评审](../../reviews/2027-01-01-req0373-demo-m0-round1-review.md)。示例三项指标与 SQL 一致。Kimi 受控模板静态匹配，Claude 超时。单域名普通资源加载受阻，绘图对照未确认卸载。
- 决定　保留 S1，单域名方案退回评审，保留原问数路径。

## 来源与背景

- 任务　[LUS-005 US-21](../../stories/LUS-005-agent-app-hosting.md#personal) 的分析师希望关掉 Agent 后仍能打开原来的交互报告，核对数据日期，不用自行部署或索取管理权。
- 证据　[首轮静态走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)的八份原件均无直接放行证据。L01、L03 是静态报告，J18 整包拒绝。重建单区域任务、作者及读者确认、隔离与停显实测仍缺。不能推断复访率。
- 决定　依 [ADJ-034](../../governance/arch-decisions.md) 替代 v0.1 的多人首期。先验证本人可复访、他人不可读、停止后不可复活。若身份无法独立核实或可信页不能及时停显，退回重评，保留本地 HTML 和纯 MCP。

## 任务与依据

创作侧仅接受新建的分离模板与获准 Lucy 固定快照。普通作者用独立本人会话确认、阅读、停止和删除。沿用[愿景](../../governance/vision.md) §1、§5、§6 与[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)。[R22、R23](../../stories/LUS-005-agent-app-hosting.md#replay) → [测试套件](../../qa/uat/suites/req0374-html-snapshot-hosting-mvp/suite.md)（NOT RUN）。[候选顺序](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)不写入版本范围单。

## 边界

A1 的停止为终止托管。另建报告另发个人链接。多人分享见 [B1-a](REQ-0378-named-sharing.md)，同链接改版及回退见 [C1](REQ-0379-report-revisions.md)，历史文件转换见 [A2](REQ-0380-html-migration.md)。无自动更新、动态查询、通用代码部署。0304 SC-23、Live Report Phase 0B 及 0311 既有合同不变。

[Demo MVP](../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md) 采用 A1 v0.4 草案，见[技术合同](../../design/design-2027-01-01-app-hosting-core-contracts.md)。M1 核对自然语言创作、数字、交互与复访，M2 由 B1-a 另行核准收件人。个人确认不会生成分享资格。
