# REQ-0341 MCP 工具名称统一与调用防错治理

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0341 |
| 类型 | 跨版本工程与产品治理，目标版本 — |
| 优先级 | P1（委托人确认，不入核心分母） |
| 阶段 | S4.2｜四批已实施，UAT 退修。SC-11 校准候选复验通过，SC-12 真实问答未通过 · [最新复验](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0345/report.md) · [验收报告](../../qa/uat/suites/req0341-mcp-tool-names/runs/2026-12-28-mcp-tool-names/report.md) |
| 授权边界 | 委托人明确授予 S3 四批实施、验收及 MIP 授权，全部通过后方可 S5。复验 REQ-0339 SC-10 单独判定。不含发布或主干合并。 |

[Spec](../../specs/lucy-20261228-req0341-mcp-tool-names-spec.md) · [实施计划](../../plans/lucy-20261228-req0341-mcp-tool-names-plan.md) · [独立终审](../../reviews/2026-12-28-req0341-independent-review.md) · [专项验收](../../qa/uat/suites/req0341-mcp-tool-names/suite.md)

## 来源与背景

任务：旧客户端可在权限内直接选择备用来源。实际遇到拒绝时，仍须能按建议在同一会话恢复合法读取。

证据：`bf1c8f982` 的[旧配置首例](https://github.com/Forrest219/project-lucy/blob/9308b7f9c22f164b1ebd87ade9d18f133f4598f1/docs/qa/uat/suites/req0341-mcp-tool-names/runs/2026-12-28-mcp-tool-names/host.json#L512-L536)查目录后直接读备用，30 条答案正确、29/30 达到原出口，42 次调用无清单外名称。[校准复验](https://github.com/Forrest219/project-lucy/blob/9308b7f9c22f164b1ebd87ade9d18f133f4598f1/docs/qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0345/report.md)用测程 `da1f17301` 明确触发合成拒绝后 30/30，冻结候选 `0e62f0a83` 的 SC-12 仍为 6/15。各自保留原判。

决定：2026-12-28 委托人确认转向。停止因该样本改名、诱导用户先犯错或重抽。复用校准结果，核对同候选撤权时序和真实拒绝后的恢复。只有证实建议指向不可调用名称才重开该处改名。SC-12 沿原专项处理。

## 问题验证

运维排查需要知道 Agent 实际请求了哪个工具。现有 [Proxy](../../../webui/server/proxy/mcp-proxy.ts#L9292)先归一化指标工具，再用内部名分派。[审计路径](../../../webui/server/proxy/mcp-proxy.ts#L8424)可记录内部名。看到 `lucy_read_source` 无法区分标准请求与旧别名请求。

[初始化](../../../webui/server/proxy/mcp-proxy.ts#L4858)已有会话转换。[明细恢复](../../../webui/server/proxy/mcp-proxy.ts#L3675)、[空结果](../../../webui/server/proxy/question-experience.ts#L2092)及[纠错文案](../../../webui/server/proxy/inquiry-feedback.ts#L1111)存在旧名构造，需核验最终传输。严格宿主可能在本地阻止未列工具，直接兼容调用成功不能排除此风险。没有证据将未调用就终答、计算错误或全部历史报错归咎于审计名。

若原始帧、最终回执与审计已能一一对照，且建议全可用，停止该处重复改造，补持续回归即可。验收覆盖全局注册、审计分列、按授权推荐及 CI 防回退。独立于 REQ-0339 和 REQ-0340，不变更其合同、阶段或失败记录。
