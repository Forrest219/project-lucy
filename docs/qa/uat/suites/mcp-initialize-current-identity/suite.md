# UAT-SUITE-MCP-INIT-IDENTITY — MCP initialize Current Identity

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-INIT-IDENTITY` |
| 总账 | REQ-0179 |
| 关联 | [Spec](../../../../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) · [Plan](../../../../plans/lucy-20261203-mcp-initialize-current-identity-plan.md) · [正文](../../../../backlog/entries/REQ-0179-mcp-initialize-current-identity.md) |
| 环境 | 本机或隔离 Docker **lean**；真实 Public MCP Proxy；夹具 Agent Token（有角色／无角色）；**integration 夹具必备**（SC-05／MII-05：不可得则 BLOCKED，整套不得 PASS）；**不要求**浏览器 |
| MIP | 豁免（suite-faces）：本套件验收 `initialize` instructions 身份段；**范围不含**问数暖态热路径。MCP 功能收口不依赖 [UAT-MIP](../mcp-inquiry-performance/suite.md)；若未来主张问数暖态性能，须另挂该套对照与可比基线（见其 [baselines](../mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。当前仍 NOT RUN |
| 结果 | **NOT RUN**（套件已登记。Spec S1 草稿。仅评审；暂不开发。登记≠执行。≠ 可上线） |

## 必做用例（草案）

| 用例 | Spec | 判据摘要 |
|---|---|---|
| MII-R0 | 前置 | 环境 healthy；冻结夹具 Agent／角色与 Token；记录 gitSha |
| MII-01 | SC-01 | `initialize` → `instructions` 含 `## Current Identity`；Agent 显示名与 id 对账 |
| MII-02 | SC-02 | Roles 列表与 description 格式／稳定排序对账 |
| MII-03 | SC-03 | 无角色 Agent → `Roles: (none)` |
| MII-04 | SC-04 | 触发基础指引降级后身份段仍在且字段一致 |
| MII-05 | SC-05 | integration 静态指引含身份段（夹具不可得→本用例 BLOCKED，整套不得 PASS）；工具可见集不因本条改变 |
| MII-06 | SC-06 | 注入关闭行为与既有一致、无半截身份段 |
| MII-07 | SC-07 | 身份段无 Token 原文／完整 hash／站点角色文案 |
| MII-08 | SC-08 | 同 Token 问数主路径（catalog 或授权 query）仍可用 |
| MII-09 | SC-09 | 单测族覆盖拼装与双路径（证据可指向 CI／本地 vitest 输出） |
| MII-10 | SC-10 | §4.4 文档已回写（开发落地后）；不宣传 WebUI whoami |

## 跑次

尚无。

## 证据纪律

- 可保存 `initialize` 响应中 `instructions` 摘录（脱敏：禁止 Token 原文）。
- 纯 MCP／单测即可；不得把 Code Review 写成 PASS。
