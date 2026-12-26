# REQ-0175（Wiki 正文 MCP + 同波 `gov_wiki_access_apply`）S5 收口记录（PASS WITH FINDINGS）

- **日期**：2026-12-25
- **分支**：`feat/req0175-wiki-content-mcp`
- **范围**：`REQ-0175`（`gov_wiki_content_apply` + 委托人拍板同波纳入 `gov_wiki_access_apply`，SC-01–SC-17）
- **结论**：**S5｜UAT PASS WITH FINDINGS**（15/16 PASS；`CAW-09` 问数保护对照臂因 `sqlite-demo` 夹具无业务库连接保留为 Finding，待带业务库环境复跑补证；≠ 可上线）

## 证据链

- Spec：[`docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md`](../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md)
- Plan：[`docs/plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md`](../plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md)
- 独立终审（S2）：[`docs/reviews/2026-12-25-req0175-s2-independent-review.md`](2026-12-25-req0175-s2-independent-review.md)
- UAT 套件：[`docs/qa/uat/suites/ops-config-assistant-wiki-content/suite.md`](../qa/uat/suites/ops-config-assistant-wiki-content/suite.md)
- UAT 跑次：[`docs/qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-25-req0175-lean/report.md`](../qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-25-req0175-lean/report.md)

## 门禁与单测

- 3 套新增单测/集成测试（`req0175-wiki-grants`、`req0175-wiki-content-mcp`、`req0175-wiki-mcp-wiring`）：**63/63 PASS**
- 真实缺陷修复：`webui/server/proxy/acl.ts` `roleOpsToolNames` 对 `spec?.wikiScoped` 补齐 `managedAssetKinds` 覆盖校验（闭合 `CAW-17` 跨 grant 拼接泄漏进 `tools/list`）。
- 保留 Finding：`CAW-09`（`sqlite-demo` 模板无业务 DB 连接，`demo_agent` `role_resolution_failed`；建议后续在 `demo` MySQL 栈补跑该对照臂）。
