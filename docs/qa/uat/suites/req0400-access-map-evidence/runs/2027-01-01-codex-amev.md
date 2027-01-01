# REQ-0400 访问关系图 · 2027-01-01 · Codex 前台验收

[UAT-SUITE-REQ0400-ACCESS-MAP-EVIDENCE](../suite.md) · [用例](../cases.md) · [夹具](../fixtures.md)

## 首轮阻断 · UAT-AMEV-04 FAIL

2027-01-01 19:05 CST，候选 `a6eacdc1f`，Docker Compose `amev0400`，2C/4Gi、lean，Chrome 1440×900 前台，测试管理员。以 `/admin/access-map?agent=demo_agent&detailLimit=97&window=168h&inquiryKind=all&accessGrade=all` 的真实成功响应为底，模拟 `meta.access.state=unavailable`，保留 `meta.echo.enteringAllowCallCount=0` 和 `projectedAllowCallCount=0`。预期审计不可用时不显示调用数。实得图例已标明访问未知，页签下仍写「进入允许调用 0」「当前投影允许调用 0」。省略 echo 的对照未出现此问题。这是受控响应反例，不据此断言线上发生过故障。

[首败截图](20270101-amev/c1-audit-echo-fail.png) · [前台采样](20270101-amev/c1-audit-echo-fail.json)。此轮不能判为通过，须修复并独立复验。
