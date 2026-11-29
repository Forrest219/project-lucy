# UAT-SUITE-DESIGN-SYSTEM-ENFORCEMENT — 夹具

| 项 | 说明 |
|---|---|
| 环境档 | **lean** 共享 demo（`compose-lucy-1`）；不启 scale 高压窗 |
| WebUI | `http://127.0.0.1:55176` |
| MCP | `http://127.0.0.1:57881` |
| 登录 | 本机凭据文件 `/Users/forrest/Desktop/lucywebui logi.txt`（不入库） |
| Catalog | demo 启用表行（本跑 ≥29） |
| RunList | 正式 UAT 前向 `/data/lucy/.ktx-ui/eval/runs.sqlite` 灌入 ≥8 条 `demo_superstore` succeeded 夹具行（`triggered_by=uat-fixture`）；volume 保留 |
| PublishHistory | 筛「全部时间」以露出历史发布行 |
| Domain 文案 | D1-A：eval UI 主术语「评测域」，Protected `Domain` 旁注 `translate="no"` |
