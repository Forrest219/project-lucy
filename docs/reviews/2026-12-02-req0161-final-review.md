# REQ-0161 v0.3-draft 文档终审

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-02 |
| 评审范围 | [需求正文](../backlog/entries/REQ-0161-lucy-config-control-plane-role.md) · [Spec](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md) · [Plan](../plans/lucy-20261202-lucy-config-control-plane-role-plan.md) · [UAT](../qa/uat/suites/lucy-config-control-plane-role/suite.md) |
| 结论 | 退回修订。只读 Codex CLI 独立复核亦为 REQUEST CHANGES。保留方案 A。 |
| 现值 | 开发台 S1，测试台 NOT RUN。本轮只做文档终审。 |

## 逐项审查

| 审查项 | 结论 | 核对依据 | 意见 |
|---|---|---|---|
| Token 与首次授予 | 阻断 | Spec §5.1、Plan 步骤 2、LCR-07、[现有 Token 写入互斥](../../webui/server/admin/tokens.ts#L40)、[Role／Agent 发布协调](../../webui/server/admin/access-roles-agent-concurrent-edit.ts#L232) | 「提交时重校验」还缺跨 Token、Agent 绑定和 Role 授权的共同提交规则。规则需保证首次写授权生效时，所有此前签发的 Token 均已持久吊销。应明确并发冲突和部分写入失败后的状态与重试，并纳入 LCR-07。 |
| 性能判据 | 阻断 | Spec AC11、LCR-11、[P1-78 绝对预算](../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md#L158)、[P1-78 用例](../qa/uat/suites/mcp-inquiry-performance/cases.md#L12) | P1-78 有暖态 `initialize` 预算，所引用的条款没有为冷暖 `tools/list` 定义独立预算。须写明适用场景、身份及并发档，固定必过项和仅采集项，明确是适用子集还是整套性能结果决定本条判定。种子基线与正式接受基线应分别判定。 |
| 报告前置与四类画像 | 阻断 | Spec §6、AC10、Plan 开工前置、LCR-10、[Live Report 设计范围](../design/design-agent-live-report.md#L19) | P1 问数面有纯 MCP 补偿，P2 两个子面、P3 配置凭据和审计也已写明。P1 报告面及 P4 业务结果面把固定 URL 回证纳入必做，但声明的 Docker demo 中未定位到可供准备两份报告的发布、查看和刷新入口。应提供可复现的真实报告夹具及查看与实际刷新判据，或依据方案 A 的交付边界同步重判这两个子面和 AC10。 |
| 现值登记 | 阻断 | [落盘清单第 7 条](../governance/DEVELOPMENT.md#L451)、[Spec 索引](../README.md)、[Plan 索引](../plans/README.md)、[端到端勾连](../governance/e2e-ledger.md) | 当前三个登记文件中缺 REQ-0161 对应行。需求台保有 S1，测试台保有 NOT RUN。文档门禁对两份尚未跟踪的文档报索引缺失告警，需恢复本条索引和勾连。 |
| 方案 A 与 WebUI 复制 | 通过 | Spec §2、§4、§5.2、AC9 和交互合同 | 保留两项既有工具、精确连接授权和现有角色复制入口，复制产物可经独立 Agent 回证；工具范围、操作身份和导航边界已定义。 |

## 检查与证据边界

- AC1–AC11 均有对应 UAT 用例。验收面登记覆盖 MCP、API 和 WebUI。
- `lint:inventory-stage`、`lint:uat-verdict`、`lint:spec`、`lint:terminology` 和 `lint:ia-boundary` 通过。`lint:spec-docs` 报本条索引缺失告警，同时受其他已跟踪 Spec 的索引缺失阻断。通用勾连脚本的固定清单未覆盖 REQ-0161，本条勾连以人工核对为准。
- 四件套与现值登记未作改写。尚无 Docker、浏览器或 MCP UAT 跑次。
