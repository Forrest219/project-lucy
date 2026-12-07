# UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY — MCP 查数 limit 用户侧分档

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY` |
| 总账 | REQ-0192 |
| 关联 | [Spec](../../../../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) · [Plan](../../../../plans/lucy-20261205-mcp-query-limit-user-autonomy-plan.md) · [正文](../../../../backlog/entries/REQ-0192-mcp-query-limit-user-autonomy.md) |
| 环境 | 本机 Docker **scale** 共享栈（默认 `55176`／`57881`）；纯 MCP；**interactive** 与 **integration** 两枚 Token；无 WebUI 必做臂 |
| 验收面 | `faces=[mcp]`；主断言＝`scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 双档 `limitCapped`／`tools/list` schema；另挂 Spec 09 §7 安全回归＋Agent 载体 benchmark（本窗授权 **Claude Code** 替代经典 Hermes；未齐不得 S5） |
| 结果 | **PASS WITH FINDINGS**（[qla-r4](runs/2026-12-08-cursor-qla-r4/report.md)：干净候选 `d24b6c2f` `gitDirty=false`；必过项双档全绿；整脚本 exit=1；QLA-03 接受 kscc。≠ 可上线） |

## 判定

- 仅 interactive 冒烟、无 integration Token → 不得主张 SC-06／套件 PASS。
- `filtered`／伪造改报告 `maxLimit` → 失败。
- 双档冒烟「本套件必过项」未全绿，或 QLA-03（§7 安全回归＋授权载体 benchmark）无证 → 不得主张套件 PASS／功能合同收口／S5。
- **通过门槛收窄（委托人 2026-12-06 裁定）**：原「双档全契约冒烟全绿」收窄为下列**必过项**，其余冒烟检查项为 R1 契约已知漂移，**必须在报告中逐项如实列出，不得隐藏、不得改写成 PASS**，由 [REQ-0205](../../../../backlog/entries/REQ-0205-r1-smoke-contract-drift.md) 另行跟踪。
  - 必过项：`limitCapped`（双档）、`forbiddenTableRejected`、`rawSqlRejected`、`deniedToolsHidden`、`negativeSamples`、`forbiddenToolRejected`。
  - 已知漂移（不挡本套件，仍须报告现值）：`toolSurface`、`toolSchemas`、`freshness`、`beginQuestion`、`concurrencyGuardrail`。
  - 收窄不放宽任何安全含义：Spec 09 §7 安全回归臂全部在必过项内。
- 登记 ≠ 执行。

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| QLA-R0 | 前置 | demo healthy；记录镜像／gitSha／dirty；MCP 入口；两档 Token 身份（`workloadClass`） |
| QLA-01 | SC-06 半边 | interactive Token：`lucy-r1-mcp-contract-smoke` `--expected-max-limit 1000` 主断言 `limitCapped` PASS |
| QLA-02 | SC-06 半边 | integration Token：同脚本 `--expected-max-limit 10000` 主断言 `limitCapped` PASS |
| QLA-03 | SC-07／D5 | Spec 09 §7 安全回归＋Agent 载体 benchmark 有可复核证据（本窗＝Claude Code；可另附跑次） |

## 跑次

| 跑次 | 结果 |
|---|---|
| [2026-12-08-cursor-qla-r4](runs/2026-12-08-cursor-qla-r4/report.md) | **PASS WITH FINDINGS**（干净候选；必过项双档全绿；全脚本 exit=1；QLA-03 kscc 有证） |
| [2026-12-06-cursor-qla-r3](runs/2026-12-06-cursor-qla-r3/report.md) | **PASS WITH FINDINGS**（隔离脏候选 `aa368ae0-dirty`，非收口证据；必过项双档全绿；全脚本 exit=1；QLA-03 用 kscc，当时未裁定） |
| [2026-12-06-cursor-qla-r2](runs/2026-12-06-cursor-qla-r2.md) | **NOT PASS**（QLA-01／02 limitCapped PASS；全脚本 exit=1；QLA-03 Claude Code 有证） |
| [2026-12-05-cursor-qla-r1](runs/2026-12-05-cursor-qla-r1.md) | **NOT PASS**（QLA-01／02 limitCapped PASS；全脚本未绿；QLA-03 NOT RUN） |
