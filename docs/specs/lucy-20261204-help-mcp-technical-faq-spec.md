# Help MCP 架构与问询链路技术答疑 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 产品功能合同 / v1.0 |
| 日期 / 需求 | 2026-12-04 / REQ-0184，P1，不入既有核心分母 |
| 阶段 | S5.func |
| 状态 | S5.func｜功能合同已收口（2026-12-04）。帮助正文、入口、纠偏及 SC-01–SC-08 验证完成；范围仅为文档交付，问数运行时未重新验收。本条收口不表示可上线 |
| 事实基线 | `lucy-v0.40` HEAD `bfb2582c7af7ab3e0a75272bf3cab9e648207f47`；Dockerfile 捆绑 KTX 0.16.0；不纳入其他未提交运行时改动 |
| 实施计划 | [Plan](../plans/lucy-20261204-help-mcp-technical-faq-plan.md) |
| 测试台 | [UAT-SUITE-HELP-MCP-TECHNICAL](../qa/uat/suites/help-mcp-technical-faq/suite.md) |
| 验证记录 | [元素与浏览器证据](../reviews/2026-12-04-help-mcp-technical-faq-validation.md) · [跑次](../qa/uat/suites/help-mcp-technical-faq/runs/2026-12-04-codex.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：用户在现有 `/help` 可找到与所列 HEAD 实现一致的 MCP 技术答疑，理解完整问询链路并核对实现来源。
- 本条出口：SC-01–SC-08，包含真实前台浏览器、分列计时与实际搜索结果点击。
- 不在本条出口：重新认证全部数据库驱动、问数性能、KTX 内部全量审计、整库旅程、客户交付和其他在途功能。
- 上线关系：本条收口不表示可上线

## 受影响画像

| 画像 | 判定 | 变更前后与依据 |
|---|---|---|
| 问数方 | ↑ | 从简图／分散清单到可搜索的问询示例、错误及结果解释；SC-01／03／05 |
| 治理方 | ↑ | 可区分模型指导、工具授权、来源／行权限与上下文 ACL；SC-02／04 |
| 运维方 | ↑ | 可区分 MCP、数据库连接、上游会话与故障阶段；SC-02／05／06 |
| 管理层 | ＝ | 既有概览保留；技术答疑不会改变数据口径或业务能力；SC-07 |

## 合同与验收

| ID | 必做验收 |
|---|---|
| SC-01 | 现有 `/help` 目录与 `/help?section=mcp-technical-faq` 可达；FAQ 速查与架构图章节有入口 |
| SC-02 | 覆盖参与者、数据库／MCP 两类连接和凭据、准备与服务、工具组、初始化、意图、权限、SQL、结果、审计及失败路径；源码索引钉住 HEAD |
| SC-03 | 提供基于现有 demo 语义定义的完整参数／SQL／结果解释；明确示意和真实执行证据的区别，不伪造查询数值 |
| SC-04 | 纠正 raw SQL fallback、续查次数及 MCP Reference 过宽禁止 `sl_*` 的旧说法；不把未实现目标写成当前能力 |
| SC-05 | `/api/help/search` 搜索“意图识别”“SQL 生成”“行权限”“结果回传”能定位新答疑；前台实际点击搜索结果到对应正文 |
| SC-06 | Help 单测、手册基线／工具面／覆盖／锚点门禁通过；新增文件和相对链接可解析；源映射逐项核查 |
| SC-07 | 既有目录／深链／架构图仍可用；不增删运行导航／Tab；前台页面可读，无把 Mermaid 原文当图的交付 |
| SC-08 | Docker 环境中核对返回内容与候选手册哈希；记录环境基线、浏览器与 API 分列即时计时、真实执行范围与未执行项 |

## 核心流程（伪代码）

伪代码豁免：仅扩充既有只读帮助内容与标题到稳定 section id 的映射，无新增运行算法。文档中的问询时序是现有实现讲解，不变更执行合同。

## 交互合同

- 路由：/help
- 基准页：/skills
- 一件事：在现有只读手册查阅并定位 MCP 技术答疑；沿用 HelpCenter，基准页只作既有控件参考。
- 状态：首访：目录与技术答疑入口可发现；空：不适用：无新增配置空态；加载：不适用：本次不改既有 AsyncRegion 加载逻辑；错误：不适用：本次不改既有错误与重试逻辑；0 条：不适用：本次不改既有无搜索结果表现；成功：新答疑与搜索定位正文可见；部分：不适用：只读帮助无部分提交状态
- 主动作：沿用现有搜索 primary；不做保存、发布、授权和写入动作。
- 决定信息：技术基线、职责边界、示例的示意标记、完整问询链路和实现索引可见。
- 术语：已登记 MCP、Agent、KTX 等现有术语；协议、工具、路径使用代码翻译防御。
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定；示意 SQL 不标为已执行证据。

## 元素清单

- E1｜/help｜首访｜手册目录与正文入口｜可从技术答疑深链及旧架构章节到达新内容
- E2｜/help｜成功｜正文与搜索结果｜新章节及子问题可见，搜索结果点击能定位
- E3｜/help｜主动作｜搜索栏｜沿用只读搜索，无新增写入动作
- E4｜/help｜决定信息｜技术答疑正文｜基线、分工、参数、SQL 示意边界与实现索引可读
- E5｜/help｜既有架构图｜手册 1.6｜旧章节和全屏架构图仍可打开

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无新增产品术语；沿用 MCP、Agent、KTX、语义源、行权限、可核对块。协议名、工具名、路径与 JSON 使用代码标记，沿用现有 MarkdownPreview 的翻译防御。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

沿用 HelpCenter、AsyncRegion、MarkdownPreview 与既有表格／代码块，无新建页面或 CSS。

### Exceptions (If Any)

无。

### Follow-up Needed

每次升级触及映射中的实现时，复核事实基线与相应答疑；不因文档测试通过推导运行能力通过。
