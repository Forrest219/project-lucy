# UAT-SUITE-OPS-CA-CREDENTIALS — 配置助手 C3 凭证面

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-OPS-CA-CREDENTIALS` |
| 总账 | REQ-0178 |
| 关联 | [Spec](../../../../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) · [Plan](../../../../plans/lucy-20261203-ops-config-assistant-credentials-plan.md) |
| 环境 | 隔离 Docker lean；Admin／Ops／配置助手会话；明文仅本机私有、不入库；**WebUI 臂**须真实前台浏览器＋即时计时，页面与 API 耗时分列 |
| 结果 | **NOT RUN**（Spec S1 草稿。登记≠执行） |
| MIP | 豁免（suite-faces）：本套件验收凭证面控制面写／门禁与既有 WebUI 回归；**范围不含**问数暖态热路径。MCP 功能收口不依赖 [UAT-MIP](../mcp-inquiry-performance/suite.md)；若未来主张问数暖态性能，须另挂该套对照与可比基线（见其 [baselines](../mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。当前仍 NOT RUN |

## 必做用例（草案）

| 用例 | Spec | 判据摘要 |
|---|---|---|
| CAC-R0 | 前置 | 健康；无明文入库 |
| CAC-01–05 | SC-01–05 | 可见性／窄高危绑定与 Token 拒绝 |
| CAC-06 | SC-06 | 首次获写＋失权重授：未先持久吊销旧 Token 则失败；谓词按 0161 §5.2.1 三组 |
| CAC-07 | SC-07 | 扩权：所有者复核；**原有效单钥合法调用且不重复整钥吊销**；不误标首次 |
| CAC-08 | SC-08 | 共享 Role 多 Agent、两签发顺序、失败／重启同一恢复围栏；未确认不写明文 |
| CAC-09–12 | SC-09–12 | WebUI 回归（浏览器＋计时）；无明文；完整助手宣称边界 |

## 跑次

尚无。
