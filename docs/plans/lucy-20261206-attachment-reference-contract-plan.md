# 单据附件引用数据合同（Attachment Reference Contract）Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.3-draft** |
| 日期 / 功能编号 | 2026-12-06／**REQ-0201**（P1，时间敏感；不入既有核心分母） |
| 状态 | S1｜v0.3-draft。草案；终稿未确权；未获开发授权；测试台 `NOT RUN`（`UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT` 已登记）；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 草案；终稿未确权；未获开发授权，禁止修改运行代码。本条设计上不含 Lucy 运行时代码；测试夹具、配置包与受控取件 Skill 落地仍须委托人授权 |
| 验收 | Spec `SC-01`–`SC-14`；测试台 [`UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT`](../qa/uat/suites/attachment-reference-contract/suite.md) |
| 关联 | [Spec](../specs/lucy-20261206-attachment-reference-contract-spec.md) · [需求正文](../backlog/entries/REQ-0201-attachment-reference-contract.md) · [API Staging 准入 Spec](../specs/api-staging-admission-spec.md) · [语义层字段暴露 Spec](../specs/lucy-20261107-semantic-source-field-exposure-spec.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.3-draft | 2026-12-06 依交叉审阅与委托人裁定同步 Spec v0.3：① 确立「模拟文件＋模拟 URL 先行」路径：不依赖外部真实 API，先在隔离 Docker 内用模拟夹具＋受控取件 Skill（适配 Claude Code／OpenClaw／Hermes 等自主 Agent）跑通 `SC-01`–`SC-14`；② 明确 Lucy 聚焦适配主流标准 API，非标差异由提供方二开对齐；③ 补齐 T-Agent（受控取件 Skill／脚本）、T1 隐藏 RLS 隔离列与删除传播、T2 `429`／统一静态 `404`／禁 302 重定向／单飞令牌续期；④ 对齐开工前置与 T0 口径（Q4 为模拟开工前置，Q3／Q6／Q8 不阻塞模拟测试）。 |
| v0.2-draft | 2026-12-06 依委托人补充（每刻／见知为 SaaS 且有公开 API；数据穿透到单据附件将成标准诉求）同步 Spec v0.2：`workflow_id`→`doc_id`；T0 增加 SaaS 适配核实；T4 第二类夹具改为资金域「银行流水→电子回单」；验收范围 SC-01–SC-13。 |
| v0.1-draft | 2026-12-06 初稿落盘：拆分 T0–T7，按提供方／Lucy／Bot 三方分工与 2026-12-08 节点倒排。 |

## 目标

冻结并验证「Lucy 暴露标准附件引用、提供方管取件授权（非标系统由对方二开对齐）、自主 Agent 经受控窄工具取件与解析」的三方分工；在尚无真实外部 API 的条件下，先通过**隔离 Docker 模拟文件＋模拟 URL 网关桩＋自主 Agent（Claude Code／OpenClaw／Hermes 等价）取件 Skill**完成全链路合同证明，同时保证第二类标准提供方可无代码复用。

## 开工前置

1. **模拟测试与配置落地前置（必答）**：委托人终稿确权 Spec v0.3 并另发开发授权（配置包、隔离模拟夹具与参考取件 Skill）；同时裁定 Spec §6 Q4（非核心授权纪律是否适用于零运行时代码条目）。
2. **真实联调臂前置（不阻塞模拟测试）**：提供方（乙方）确认接受 Spec §5 设计包修订，并完成 Spec §6 Q3（网关网络可达与凭证签发轮换）与源系统二开对齐（含 Q8 等内部接口细节）。

## 任务拆分

| 任务 | 内容 | 责任方 | 验证方式 |
|---|---|---|---|
| T0 合同确认 | 确认 Spec §2 字段（16 列＋隐藏 RLS 列）、§3 网关与自主 Agent 窄工具合同、§3A 标准适配 vs 二开边界；回写乙方设计包修订（Q4 必清零；Q3 联调前清零；Q5–Q8 不阻塞模拟） | Lucy 侧牵头；提供方、Agent 侧 | 书面确认；Spec 终稿确权 |
| T1 模拟与提供方引用视图 | 按 §2 建受控引用视图（16 暴露列＋1 隐藏 RLS 隔离列 `principal_id`；联查父单据授权、过滤已删记录、多源 `doc_id` 带系统前缀、不含禁列与值级外链） | 模拟臂：Lucy 侧；联调臂：提供方 | `SC-01`（列集＋隐藏 RLS 列＋值级扫描＋负控） |
| T2 模拟与提供方取件端点 | 取件端点实现相对路径路由、`401`／统一静态 `404`／`413`／`429 + Retry-After`／`502` 语义；流式返回（禁 302 跳转外链）；凭证独立签发；审计含 `doc_id`＋`attachment_id`；同步与网关共享单飞令牌续期（D10） | 模拟臂：Lucy 侧（网关桩）；联调臂：提供方 | `SC-05`–`SC-09` |
| T3 Lucy 配置包 | MySQL 连接（只读账号仅 `SELECT` 引用视图与单据视图）、语义层 source（严格暴露 §2 的 16 列，绑定隐藏 RLS 列且不对外暴露）、角色与专用 Agent token、Eval | Lucy 侧 | `SC-02`、`SC-03`、`SC-04`、`SC-11` |
| T4 模拟文件、网关桩与受控取件 Skill | 隔离 Docker 内：模拟 PDF／XLSX／超大文件（含同单重名文件）＋冻结样本库＋模拟网关桩（含签名过期刷新、302 负控、摘要失配负控、429 模拟）＋第二类模拟提供方夹具（资金域银行流水→模拟回单 PDF）；**编写适配 Claude Code／OpenClaw／Hermes 的窄接口受控取件 Skill／脚本**（钉选 `provider_base_url`、隔离 `provider_bearer`、路径强校验、禁重定向、摘要 fail-closed、防文件名幻觉指令） | Lucy 侧（测试资产） | `SC-01`、`SC-05`–`SC-08`、`SC-12` |
| T5 必做臂与自主 Agent 实测跑次 | ① 纯 MCP 3 角色（授权、受限、越权）＋受控取件脚本确定性跑次（`ATT-R0`、`ATT-01`–`ATT-13`）；② 使用 **Claude Code**（与 OpenClaw／Hermes 运行形态等价）加载 MCP 与受控取件 Skill 跑通端到端穿透→取件→解析模拟文件→`is_readable=false` 不幻觉（`ATT-14`）；采集两段审计与 `tools/list` 基线对比 | Lucy 侧 | `SC-01`–`SC-14`；跑次入测试台 |
| T6 联调臂 | 提供方真实测试环境网关＋三源样本（乙方按本合同二开对齐后执行）；缺席记 `NOT RUN`，不拖累必做臂 | 提供方、Lucy 侧 | 套件 `LINK-*` 用例 |
| T7 文档回写 | 乙方设计包修订说明回写；`e2e-ledger.md` 与 INDEX 状态同步 | Lucy 侧 | 三台勾连 `npm run lint:e2e-ledger` |

## 与 2026-12-08 节点及模拟验证的关系

- **模拟验证优先（不依赖外部 API）**：在外部系统 API 尚未到位时，先完成 **T0 → T3 → T4 → T5**，即可在隔离 Docker 内用模拟文件、模拟 URL 与 Claude Code 完整验证 Lucy 的标准合同适配能力（`SC-01`–`SC-14`）。
- **12/8 联调解耦**：无 Lucy 运行时代码改动；真实三源联调（T6）取决于提供方按 Spec §5 完成二开与凭证就绪，若提供方门禁项未闭环，联调臂记 `NOT RUN` 并顺延，不影响本合同标准能力的证明。

## 验收

- 自动化与隔离 Docker 验收逐条覆盖 Spec §4 `SC-01`–`SC-14`。
- 纯 MCP＋受控取件 Skill（含 Claude Code 实测）为主；不要求浏览器测试（非 WebUI）。
- 测试台 `docs/qa/uat/INDEX.md` 登记套件并在 `e2e-ledger.md` 勾连。

## 浏览器验证

不适用：本条为数据合同与配置型分工，不改变用户可见 WebUI 表面，非 WebUI，默认不做浏览器测试。

## 完成定义

- `SC-01`–`SC-14` 在隔离 Docker 模拟夹具与自主 Agent（Claude Code）上有可复跑证据；联调臂有真实提供方证据或明确记 `NOT RUN`。
- Lucy `tools/list` 与基线一致、无出站取件证据齐。
- 本条功能合同收口不表示可上线。

## 风险

- **凭证混用与间接提示词注入风险**：OpenClaw／Hermes／Claude Code 直接持裸凭证跑 `curl` 时，可能被恶意文件名或附件正文注入窃取 `provider_bearer`。以「受控窄接口取件 Skill＋相对路径强校验＋禁重定向＋隔离凭证」拦截（`SC-05`、`SC-14`）。
- **引用与值级泄漏风险**：视图物理含禁列、暴露隐藏 RLS 列，或在合法列中夹带预签名 URL／令牌。以 `SC-01`（列集＋值级扫描）、`SC-02`、`SC-04` 拦截。
- **同步滞后与删除滞留风险**：撤权或源附件删除后引用短暂可见。以「取件实时重验权」（`SC-06`）、删除传播契约与 `as_of` 披露新鲜度兜底。
- **范围漂移风险**：要求 Lucy 为单一非标 SaaS 改核心合同，或要求 Lucy 代取件／解析。以 Spec §1.4 与 §3A「非标由对方二开对齐」拦截。
- **治理时序风险**：非核心条目授权纪律见 Spec §6 Q4，未裁定前不得改任何运行代码。
