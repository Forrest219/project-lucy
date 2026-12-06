# REQ-0201：单据附件引用数据合同（Lucy 暴露引用，提供方管取件，Agent 受控取件与解析）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0201` |
| 类型 | `需求`（数据合同与三方分工，配置型；不含 Lucy 运行时代码） |
| 优先级 | `P1`（时间敏感：CEO 审批 Bot 项目 2026-12-08 节点；不入既有核心分母） |
| 阶段 | `S1`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | `—` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未获开发授权前禁改运行代码；本条设计上不含运行时代码，配置落地、模拟测试夹具与参考取件 Skill 仍须委托人授权 |

## 来源与背景

- 提出日期／来源：2026-12-06／CEO 审批 Bot 项目（OA、每刻、SRM 统一只读接入，Bot 为 OpenClaw／Hermes 等自主 Agent）要求 Agent 能取得单据附件（合同正文、报价单等）；老板原话「附件内容：只拿到文件名，合同正文、报价单这些 AI 还读不到」。
- 现象或痛点：
  - Lucy 目前无法让 Agent 读取附件：MCP 工具结果只有 `text` 内容、Lucy 不原生支持 HTTP 接口、无文档解析依赖。
  - 乙方设计包的「路线 A」假设 Lucy 可挂 HTTP 工具转发取件，与 Lucy 现状不符。
  - 若在 Lucy 内新增取件工具，要承担出站网络、SSRF、体积上限、文本分页，且取件授权仍须提供方判定。
- 委托人裁定（2026-12-06）：
  - Lucy 经 MCP 暴露附件引用（元数据＋取件路径），由对方自主 Agent（OpenClaw／Hermes／Claude Code 等）经受控取件工具调取并本地解析，保持 Lucy MCP 聚焦数据；
  - 查阅每刻、见知公开 API 是为了提前了解主流标准接口能力——**Lucy 只保证能适配绝大多数标准 API，非标系统由对方二开向本合同对齐**；
  - 暂未拿到真实外部系统 API 时，先基于**模拟文件与模拟 URL**（含 Claude Code 等价自主 Agent 实测）验证标准合同能力。

## 期望方向（非实现承诺）

- 冻结附件引用最小字段（16 暴露列＋1 可选隐藏 RLS 隔离列）与禁列／值级扫描规则（不含裸链、预签名链接、凭证、正文）。
- 引用经提供方受控视图 → Lucy 语义层 source（隐藏 RLS 列行级隔离）→ `lucy_query` 暴露；取件由自主 Agent 经受控窄接口 Skill／脚本（钉选 `provider_base_url`、隔离 `provider_bearer`、仅收相对路径、禁重定向、摘要 fail-closed）在提供方网关完成，取件时实时重验权。
- 两段审计按 `doc_id`（有过滤时）＋时间窗口关联；Lucy 零扩面（无新工具、无出站取件）。
- 固定「业务数据行→`doc_id`→附件引用→提供方取件」穿透链，两步取为必做，同连接联查为可选。
- 以模拟文件＋模拟 URL 网关桩＋第二类模拟提供方夹具（资金域银行流水→模拟回单 PDF）＋Claude Code 自主 Agent 实测，证明合同可复跑、可无代码复用。

## 非目标与边界

- 不做附件正文读取、文本抽取、OCR、解压与格式转换；不做原件转发（归自主 Agent 本地工具或提供方可选扩展）。
- 不在 Lucy 新增附件读取工具、HTTP connector 或出站取件。
- 不为单一非标 SaaS 修改核心合同；非标接口差异由提供方二开向本合同对齐。
- 不改 WebUI 与导航；本条不改 Lucy 运行时指导（`data-qa-instructions.md`，防幻觉指令先落入 Agent 取件 Skill）。
- 本条目不构成开发授权。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- Spec：[lucy-20261206-attachment-reference-contract-spec.md](../../specs/lucy-20261206-attachment-reference-contract-spec.md)（`S1｜v0.3-draft`）
- Plan：[lucy-20261206-attachment-reference-contract-plan.md](../../plans/lucy-20261206-attachment-reference-contract-plan.md)（`v0.3-draft`）
- UAT：[UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT](../../qa/uat/suites/attachment-reference-contract/suite.md) `NOT RUN`
- 相邻条目：[REQ-0198 受治理语义数据 API](REQ-0198-governed-semantic-data-api.md)（入站只读 API，与本条的「引用」互补，不重叠）
