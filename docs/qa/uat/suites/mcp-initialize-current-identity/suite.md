# UAT-SUITE-MCP-INIT-IDENTITY — MCP initialize Current Identity

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-INIT-IDENTITY` |
| 总账 | REQ-0179 |
| 关联 | [Spec](../../../../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) · [Plan](../../../../plans/lucy-20261203-mcp-initialize-current-identity-plan.md) · [正文](../../../../backlog/entries/REQ-0179-mcp-initialize-current-identity.md) |
| 环境 | 本机或隔离 Docker **lean**；真实 Public MCP Proxy；夹具 Agent Token（有角色／无角色）；**integration 夹具必备**（SC-05／MII-05：不可得则 BLOCKED，整套不得 PASS）；**不要求**浏览器 |
| MIP | 豁免（suite-faces）：本套件验收 `initialize` instructions 身份段；**范围不含**问数暖态热路径。MCP 功能收口不依赖 [UAT-MIP](../mcp-inquiry-performance/suite.md)；若未来主张问数暖态性能，须另挂该套对照与可比基线（见其 [baselines](../mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口 |
| 结果 | **PASS**（S5｜v0.4 功能合同已收口；MII-R0、MII-01–15 全部通过，目标 v0.46.0；功能合同收口 ≠ 可上线） |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| MII-R0 | 前置 | 环境 healthy；冻结夹具 Agent／角色与 Token；记录 gitSha |
| MII-01 | SC-01 | `initialize` → `instructions` 含 `## Current Identity`；Agent 显示名与 id 对账 |
| MII-02 | SC-02 | Roles 列表与 description 格式／稳定排序对账 |
| MII-03 | SC-03 | 无角色但有合法旧式直配的 Agent → `Roles: (none)`。无角色无直配仍拒绝准入 |
| MII-04 | SC-04 | 触发基础指引降级后身份段仍在且字段一致 |
| MII-05 | SC-05 | integration 静态指引含身份段（夹具不可得→本用例 BLOCKED，整套不得 PASS）；工具可见集不因本条改变 |
| MII-06 | SC-06 | 注入关闭行为与既有一致、无半截身份段 |
| MII-07 | SC-07 | 身份段无 Token 原文／完整 hash／站点角色文案 |
| MII-08 | SC-08 | 同 Token 问数主路径（catalog 或授权 query）仍可用 |
| MII-09 | SC-09 | 单测族覆盖拼装与双路径（证据可指向 CI／本地 vitest 输出） |
| MII-10 | SC-10 | §4.4 文档已回写（开发落地后）；不宣传 WebUI whoami |

## 0179 独立增量验收

按原 Spec v0.4 §10.3 逐项判定。只需本项候选及已有工具，自查未开发或未授予时照常执行。保留原 MII-01～10。不得以本表代替原项。

| 用例 | Spec | 操作与期望 |
|---|---|---|
| MII-11 | SC-11 | 固定同代 Agent 和角色，仅变完整、基础和 integration 条件，比对三路径身份字段。静态问句可直接引用握手，不新增工具。原目录或合法查询成功 |
| MII-12 | SC-12 | 使用已有 data+ops 单钥、分人、显式授权 Explorer，核对实际绑定，无虚构岗位。确认角色变更生效后重连，新集一致，旧握手不能绕过实际限制 |
| MII-13 | SC-13 | 分别在握手中停用、吊销和切代，不发送旧身份。合法新凭据重新连接后能查获准范围。握手与留证均无凭据、哈希或站点角色 |
| MII-14 | SC-14 | 分别令目录、Skill 不可用或动态槽满，基础路径按内存快照注入。缺显示名回退 ID，无 Visible Scope 时身份在顶层标题后、首个二级节前，关闭注入不残留。记录 1 秒截止与 20 槽约束，无新增扫描、占槽或跨主体污染，恢复后问数成功 |
| MII-15 | SC-15 | 用两套测试品牌配置各测完整、基础及 integration。顶层标题均为 `# MCP Gateway Data QA Runtime Instructions`，身份锚点与格式不随品牌改变 |

## v0.46.0 联验分工

2026-12-31 与 [REQ-0376 自查](../self-identity/suite.md)统筹，主动自查规范名为 `self_identity_get`。按 [Spec §10.3](../../../../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) 另验 SC-11～15，见[联验对照表](../self-identity/cases.md#联验对照表)。本条单独验收时保持主动自查未授予或未部署，保留 MII-01～10 原义。两项同版时固定自查授权状态，只改变握手注入，确认握手不增加工具、静态身份问句无需额外调用。联验不改变本条 S2 合同或原判定，缺另一项不阻断本条独立验收。

## 跑次

| 日期 | 报告 | 结论 |
|---|---|---|
| 2026-12-31 | [2026-12-31-req0179-lean-uat.md](runs/2026-12-31-req0179-lean-uat.md) | **PASS**（HEAD `e02d01441` 隔离 Docker lean 单体 + Split+WAL + 23 项单测；MII-R0、MII-01–15 全部通过） |

## 证据纪律

- 可保存 `initialize` 响应中 `instructions` 摘录（脱敏：禁止 Token 原文）。
- 纯 MCP／单测即可；不得把 Code Review 写成 PASS。
