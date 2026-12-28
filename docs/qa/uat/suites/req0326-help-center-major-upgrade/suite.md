# UAT-SUITE-REQ0326-HELP-CENTER-MAJOR-UPGRADE

| 字段 | 内容 |
|---|---|
| 需求 | [REQ-0326](../../../../backlog/entries/REQ-0326-help-center-major-upgrade.md) · v0.45.0 非核心 |
| 合同 | [Spec](../../../../specs/lucy-20261227-help-center-major-upgrade-spec.md) · [Plan](../../../../plans/lucy-20261227-help-center-major-upgrade-plan.md) |
| 状态 | S5｜v1.2 正式 UAT 通过并已收口（2026-12-28 候选 7a3691e67；v1.1 全量 + v1.2 增量） |
| 入口 | [用例](cases.md) · [夹具](fixtures.md) · [INDEX](../../INDEX.md) |
| 验收面 | strict，webui、api、mcp。仅帮助面改版，mip exempt，保留纯 MCP 对照。匿名 HTTP 检索单列，不冒充 MCP 手册能力。 |

[2026-12-28 v1.2 增量跑次](runs/2026-12-28-7a3691e67/report.md) · [S5 收口复盘](../../../../reviews/2026-12-28-req0326-0320-s5-closure.md) · [本地开发验证与待验清单](runs/2026-12-27-dev/report.md) · [前台检查](../../../../reviews/2026-12-27-req0326-help-subsite-browser.md)。首轮 1860925c8 实测 FAIL，冷开搜索框中位数 373 ms，基线 82 ms。S4.2 修复后回 S4.1，[7f96155c1 正式复验](runs/2026-12-27-7f96155c1/report.md)通过。HC-10 为授权代理首访。

## 准入与退出

授权实施后先跑 HC-R0 中已交付路径，完整候选须重新跑全套。记录 REQ-0215 独立证据及门户切换前基线。HC-R0 和 HC-01–13 必做，逐项对应 SC，所有目标、失败恢复和原有能力对照都通过才能报 PASS。无法构造真实环境或缺受试者记 BLOCKED，未跑记 NOT RUN，已观察违约记 FAIL。保留首败，不得用静态测试或旧套件替代。

在本目录 `runs/<日期>-<候选>/report.md` 落脱敏回执，记录身份类别、候选与对照、步骤、结果、截图、原始计时、错误、恢复与清场。正文含 `/help、/help/:pageId`、`1440×900`，E1 至 E18 各写一次 `E编号：通过` 或 `E编号：失败`。按[约定](../../CONVENTIONS.md)逐场景填写下表，API 无请求须有 Network 佐证。另列 MCP 计时、调用数、拒绝和正确结果，回填测试台。不得归档原始授权头、剪贴板密钥或未清洗 HAR。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 108 ms | 14.1 ms |
