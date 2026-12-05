# UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY — MCP 查数 limit 用户侧分档

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY` |
| 总账 | REQ-0192 |
| 关联 | [Spec](../../../../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) · [Plan](../../../../plans/lucy-20261205-mcp-query-limit-user-autonomy-plan.md) · [正文](../../../../backlog/entries/REQ-0192-mcp-query-limit-user-autonomy.md) |
| 环境 | 本机 Docker **scale** 共享栈（默认 `55176`／`57881`）；纯 MCP；**interactive** 与 **integration** 两枚 Token；无 WebUI 必做臂 |
| 验收面 | `faces=[mcp]`；主断言＝`scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 双档 `limitCapped`／`tools/list` schema；另挂 Spec 09 §7 安全回归＋Agent 载体 benchmark（本窗授权 **Claude Code** 替代经典 Hermes；未齐不得 S5） |
| 结果 | **NOT PASS**（[qla-r2](runs/2026-12-06-cursor-qla-r2.md)：双档 `limitCapped` **PASS**；全契约冒烟 exit=1；QLA-03 Claude Code 有证＋forbid_* 安全臂。≠ S5；≠ 可上线） |

## 判定

- 仅 interactive 冒烟、无 integration Token → 不得主张 SC-06／套件 PASS。
- `filtered`／伪造改报告 `maxLimit` → 失败。
- 双档全契约冒烟未全绿，或 QLA-03（§7 安全回归＋授权载体 benchmark）无证 → 不得主张套件 PASS／功能合同收口／S5。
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
| [2026-12-06-cursor-qla-r2](runs/2026-12-06-cursor-qla-r2.md) | **NOT PASS**（QLA-01／02 limitCapped PASS；全脚本 exit=1；QLA-03 Claude Code 有证） |
| [2026-12-05-cursor-qla-r1](runs/2026-12-05-cursor-qla-r1.md) | **NOT PASS**（QLA-01／02 limitCapped PASS；全脚本未绿；QLA-03 NOT RUN） |
