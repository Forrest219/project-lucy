# REQ-0304：Lucy 能力总览与 Agent 自接入体验

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0304` |
| 类型 | `需求`（产品对外能力呈现与接入体验；不入既有核心分母） |
| 优先级 | `P1`（2026-12-22 委托人批准起草 Spec 套件并计划定于 `v0.45.0` 上线；不入既有核心分母） |
| 阶段 | `S3`（2026-12-22 完成终稿确权并经 Gemini 独立终审 R1 复核，初轮 6 项阻断已在 Spec/Plan **v1.1** 全部闭合（[Gemini R1 复核](../reviews/2026-12-22-req0304-independent-review-gemini-r1.md) · [闭合记录](../reviews/2026-12-22-req0304-gemini-r1-closure.md)）；2026-12-22 获委托人明示授予 S3 开发授权，按 Plan v1.1 Task 1–4 实施中（UAT NOT RUN）；不改运行代码；≠ 可上线） |
| 目标版本 | `v0.45.0`（2026-12-22 委托人排定） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-22 入池并起草 Spec 套件；同日完成 S2 终稿确权并获委托人明示授予 **S3 开发授权**（仅限静态文档、manifest 生成与门禁、自接入片段同源化及 UAT 套件骨架，不改运行代码） |

## 来源与背景

- 提出日期 / 来源：2026-12-22，委托人提供 [阿里云域名 CLI 能力介绍页](https://wanwang.aliyun.com/cli/index) 作为对标参照，要求探查可借鉴点并提升 Lucy 同类能力。
- 对标页关键手法（探查结论，详见 Spec §1）：
  1. 一句话总述＋量化能力清单（「107 条指令 · 22 个命令组」）；
  2. 场景卡片＋编号步骤流（每张卡＝任务摘要＋01–04 步）；
  3. 步骤内嵌风险标注（只读／预览／真实操作逐步标明）；
  4. 安全设计做成分级闯关叙事（查询免确认 → 敏感操作显式确认 → 扣费双重确认）；
  5. Agent 接入一等公民：给出一段「直接发给 AI 助手」的自接入话术；
  6. 安装→验证仅两步的最小路径。
- 仓库现状：
  - 对外能力呈现分散：`README.md`（散文式定位）、`docs/user-guide/`（按概念组织的 HTML）、`docs/SYSTEM_HANDBOOK.md`（面向使用者的手册）；无「量化门头＋任务场景流」式总览。
  - 治理运行时（权限、certified route、审计留痕）已有完整实现与 Spec（`07-mcp-auth-proxy-spec.md`、`08-mcp-audit-question-tracing-spec.md`、`09-lucy-r1-mcp-tool-contract.md`），但用户侧看不到「这一步会发生什么」的叙事。
  - `REQ-0283` 已交付 Token 签发成功页下载 MCP 配置文件，自接入话术可与其同源。
  - 风险标注叙事的差异化红线：对标页用客户端 `--confirm=true` 参数模式；Lucy 的确认与拒绝在服务端 Proxy 强制，叙事必须保持「服务端强制」口径，不得降级为「靠用户自觉加参数」。

## 期望方向（非实现承诺）

1. **量化能力门头**：能力总览页顶部呈现「N 个 MCP 工具 · M 个命令组 · K 个技能 · W 个知识包 · 全链路审计」式量化清单；数字由运行时 manifest 派生（生成快照＋lint 防漂移），禁止手抄。
2. **场景卡片＋编号步骤流**：4–6 张任务场景卡（以 P1 问数方为主），每张＝任务摘要＋编号步骤＋每步风险标注；步骤与现行 MCP 工具合同一致并有机校验。
3. **分级安全叙事**：把「只读免确认 → 口径追问 → 受控写路径 → 审计留痕」做成用户可感知的分级故事；只承诺既有实现，不夸大。
4. **Agent 自接入话术**：一段可复制话术（服务地址／协议／认证／服务名），与 REQ-0283 下载配置同源；主流 MCP client 全覆盖。
5. **最小验证路径**：面向首次接触者的「5 分钟跑通」两步验证，与完整 onboarding runbook 分工互链。

## 非目标与边界

- 不改 MCP 工具合同、不改权限/审计运行时语义、不新增或删除 MCP 工具。
- 不采用客户端确认参数模式（`--confirm=true` 类）；安全叙事的承诺不得超出服务端现行实现。
- 默认落 `docs/user-guide/` 静态文档面；挂入 WebUI 帮助中心首页或导航属导航 IA 变更，须委托人针对当次清单独立明示确认，不在本条默认范围。
- 不做移动窄屏适配；不替代 `SYSTEM_HANDBOOK.md`（本条与其单向链接，不复写其正文）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)（2026-12-22 入池）
- 关联需求：REQ-0283（Token 配置下载，同源模板）· REQ-0252（Tool Registry，工具名核验来源）· REQ-0214（0.45 UX/UI 全量统一，视觉精修时对齐）
- 关联 Spec：`docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md`（v1.1，S3 开发授权已获得）
- 关联 Plan：`docs/plans/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-plan.md`（v1.1）
- 对标材料：[阿里云域名 CLI 能力介绍页](https://wanwang.aliyun.com/cli/index)
- 运行时合同依据：`webui/docs/07-mcp-auth-proxy-spec.md` · `webui/docs/08-mcp-audit-question-tracing-spec.md` · `webui/docs/09-lucy-r1-mcp-tool-contract.md`
