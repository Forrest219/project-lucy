# UAT-SUITE-OPS-CA-WIKI — 配置助手 C1a Wiki 正文

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-OPS-CA-WIKI` |
| 总账 | REQ-0175 |
| 关联 | [Spec](../../../../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md) · [Plan](../../../../plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md) |
| 环境 | 隔离 Docker lean；真实 Public MCP；对照问数 Agent；**WebUI 回归臂**须真实前台浏览器＋即时计时，页面与 API 耗时分列；缺证不得 PASS |
| MIP | 豁免（suite-faces）：本套件验收配置助手控制面写／门禁与既有 WebUI 回归；**范围不含**问数暖态热路径。MCP 功能收口不依赖 [UAT-MIP](../mcp-inquiry-performance/suite.md)；若未来主张问数暖态性能，须另挂该套对照与可比基线（见其 [baselines](../mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。当前仍 NOT RUN |
| 结果 | **NOT RUN**（套件已登记。Spec S1 草稿。登记≠执行。≠ 可上线） |

## 必做用例（草案）

| 用例 | Spec | 判据摘要 |
|---|---|---|
| CAW-R0 | 前置 | 环境健康；冻结 Wiki 与问数基线 |
| CAW-01–12 | SC-01–12 | 按 Spec §6 逐条；纯 MCP 主路径；拒绝无写入；证据无密钥 |

## 跑次

尚无。
