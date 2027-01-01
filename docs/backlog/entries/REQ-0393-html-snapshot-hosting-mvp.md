# REQ-0393 A1 个人静态 HTML 报告托管

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0393（历史编号 REQ-0374） |
| 类型 | 需求 · A1 创作与托管 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S5｜[Spec](../../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) · [Plan](../../plans/lucy-20261231-html-snapshot-hosting-mvp-plan.md) · [S5 收口](../../reviews/2027-01-01-req0393-s5-closure-record.md) |
| 目标版本 | — |
| 授权边界 | 2027-01-01 委托人确认 D1～D4（[ADJ-036](../../governance/arch-decisions.md)）并授权推进 M1 范围定型、S2 终审、开发、隔离 Docker UAT 至 S5 与提 PR #361；不改导航 IA，不合并/发布，B1-a（`REQ-0398`）维持 S1 独立解耦 |

## 2027-01-01 · M1 Docker UAT 与 S5 收口

- 任务　完成 M1 纯静态个人 HTML 报告托管端到端实现并在真实隔离 Docker `lean` `2C/4Gi` + 前台 Chrome `159.0.8154.113` + Kimi CLI `2.11.1` 栈全链路实测。
- 证据　[M1 S2 独立终审](../../reviews/2027-01-01-req0393-m1-s2-independent-review.md)（APPROVED）· [2027-01-01 Docker UAT 跑次](../../qa/uat/suites/req0393-html-snapshot-hosting-mvp/runs/2027-01-01-m1-docker-uat.md)（**PASS WITH FINDINGS**，候选 `43e1a90f2`／`gitDirty=false`）· [S5 收口记录](../../reviews/2027-01-01-req0393-s5-closure-record.md)。
- 决定　M1 功能合同收口推进至 **S5**（仅限单进程默认 Docker 个人托管；B1-a 维持 S1；split/WAL 与发布档 `UAT-MIP` 归 Release Gate）。

## 2027-01-01 · 四项补证再审

- 任务　本人在取数前决定是否允许暂存，成稿后再决定是否托管。
- 证据　[四项补证复审](../../reviews/2027-01-01-req0373-static-s2-recheck.md)。取消先到可阻止迟到签发，测量能识别溢出和重叠，实际来源、恢复首帧与撤权接入待证。
- 决定　A1 v0.8 保持 S1，先独立补证。仅批准可行性验证与文档，未授权开发。产品 UAT 为 NOT RUN。

## 2027-01-01 · 静态 S2 复审

- 任务　用自然语言做一份销售报告，只有本人明确要求才托管。
- 证据　[独立评审与实测](../../reviews/2027-01-01-req0373-static-s2-gate.md)。两项六问通过设计评审。仅制作误申用途、同色文字不可读与旧备份复活的反例均保留。
- 决定　v0.7 保留 S1。服务端须证明本人意图，单次取数原子生成三份引用。补可信来源、就绪与恢复依据后再审。 未获开发授权，产品 UAT 仍为 NOT RUN。

## 2027-01-01 · 范围裁定时记录（ADJ-035）

- 任务　作者把固定双期指标与分类表保存为仅本人可读的书签。
- 证据　[范围复核](../../reviews/2027-01-01-req0373-static-scope-review.md)记录静态样本、合成身份的适用边界及未决项。下文 M0 与 Lite 保留当轮记录。
- 决定　A1 v0.6 独立承接 M1，20 例与 E1～E27 均待验。不依赖 B1-a 或 A3。 [REQ-0399 A3](REQ-0399-interactive-snapshot-reports.md) 仅登记 S0。未批准开发。

## M0 第一轮记录（2027-01-01）

- 任务　核对销售晨会 Demo 的个人创作与隔离。
- 证据　[第一轮评审](../../reviews/2027-01-01-req0373-demo-m0-round1-review.md)。示例三项指标与 SQL 一致。Kimi 受控模板静态匹配，Claude 超时。单域名普通资源加载受阻，绘图对照未确认卸载。
- 决定　保留 S1，单域名方案退回评审，保留原问数路径。

## 来源与背景

### 2027-01-01 · Demo MVP Lite（范围裁定前）

- 任务　用一句话制作两期经营对比与品类表，确认后关闭 Agent 仍可复访。
- 证据　[Lite 准入评审](../../reviews/2027-01-01-req0373-demo-lite-s2-readiness.md)。六组 MCP 与 SQL 一致。补充单值 CSS 示例后 Kimi 连续三份模板命中，已前台显示。仅核槽位集合会漏掉期名交换。
- 决定　S1 v0.5 优先验证空权限、无脚本 HTML。补齐期名对应、受控回执与就绪依据，再审 S2。 [轻量演示清单](../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite)仅记录阶段性证据，完整 M0 首败与产品 UAT 的 NOT RUN 均保留。

### 原始任务与完整范围

- 任务　[LUS-005 US-21](../../stories/LUS-005-agent-app-hosting.md#personal) 的分析师希望关掉 Agent 后仍能打开原来的固定报告，核对数据日期，不用自行部署或索取管理权。
- 证据　[首轮静态走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)的八份原件均无直接放行证据。L01、L03 是静态报告，J18 整包拒绝。重建单区域任务、作者及读者确认、隔离与停显实测仍缺。不能推断复访率。
- 决定　依 [ADJ-034](../../governance/arch-decisions.md) 替代 v0.1 的多人首期。先验证本人可复访、他人不可读、停止后不可复活。若身份无法独立核实或可信页不能及时停显，退回重评，保留本地 HTML 和纯 MCP。

## 任务与依据

创作侧仅接受新建的分离模板与获准 Lucy 固定快照。普通作者用独立本人会话确认、阅读、停止和删除。沿用[愿景](../../governance/vision.md) §1、§5、§6 与[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)。[R22、R23](../../stories/LUS-005-agent-app-hosting.md#replay) → [测试套件](../../qa/uat/suites/req0393-html-snapshot-hosting-mvp/suite.md)（NOT RUN）。[候选顺序](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)不写入版本范围单。

## 边界

A1 的停止为终止托管。另建报告另发个人链接。多人分享见 [B1-a](REQ-0398-named-sharing.md)，同链接改版及回退见 [C1](REQ-0379-report-revisions.md)，历史文件转换见 [A2](REQ-0380-html-migration.md)。无自动更新、动态查询、通用代码部署。0304 SC-23、Live Report Phase 0B 及 0311 既有合同不变。

[Demo MVP](../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md) 采用 A1 v0.8 草案，见[技术合同](../../design/design-2027-01-01-app-hosting-core-contracts.md)。M1 核对自然语言创作、数字、隔离与复访，M2 由 B1-a 另行核准收件人。个人确认不会生成分享资格。
