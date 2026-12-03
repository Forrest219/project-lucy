# UAT-SUITE-OPS-CA-ACCESS — 配置助手 C2 授权面

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-OPS-CA-ACCESS` |
| 总账 | REQ-0177 |
| 关联 | [Spec](../../../../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) · [Plan](../../../../plans/lucy-20261203-ops-config-assistant-access-governance-plan.md) |
| 环境 | 隔离 Docker lean；窄包／宽包夹具；已有问数 Token 热读对照；**WebUI 臂**须真实前台浏览器＋即时计时，页面与 API 耗时分列 |
| 结果 | **NOT RUN**（Spec S1 草稿。登记≠执行） |
| MIP | 豁免（suite-faces）：本套件验收授权面控制面写／门禁与既有 WebUI 回归；**范围不含**问数暖态热路径。MCP 功能收口不依赖 [UAT-MIP](../mcp-inquiry-performance/suite.md)；若未来主张问数暖态性能，须另挂该套对照与可比基线（见其 [baselines](../mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。当前仍 NOT RUN |

## 必做用例（草案）

| 用例 | Spec | 判据摘要 |
|---|---|---|
| CAA-R0 | 前置 | 冻结 Role／问数可见性 |
| CAA-01–14 | SC-01–14 | 窄包成交；宽包／ops 拒绝；并集不放大；WebUI 回归 |

## 跑次

尚无。
