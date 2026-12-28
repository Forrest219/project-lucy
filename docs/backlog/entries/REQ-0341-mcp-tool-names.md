# REQ-0341 MCP 工具名称统一与调用防错治理

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0341 |
| 类型 | 跨版本工程与产品治理，目标版本 — |
| 优先级 | P1（委托人确认，不入核心分母） |
| 阶段 | S4.2｜四批已实施，UAT 退修。SC-11 校准候选复验通过，SC-12 真实问答未通过 · [最新复验](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0349/report.md) · [验收报告](../../qa/uat/suites/req0341-mcp-tool-names/runs/2026-12-28-mcp-tool-names/report.md) |
| 授权边界 | 委托人明确授予 S3 四批实施、验收及 MIP 授权，全部通过后方可 S5。复验 REQ-0339 SC-10 单独判定。不含发布或主干合并。 |

[Spec](../../specs/lucy-20261228-req0341-mcp-tool-names-spec.md) · [实施计划](../../plans/lucy-20261228-req0341-mcp-tool-names-plan.md) · [独立终审](../../reviews/2026-12-28-req0341-independent-review.md) · [专项验收](../../qa/uat/suites/req0341-mcp-tool-names/suite.md)

## 问题验证

运维排查需要知道 Agent 实际请求了哪个工具。现有 [Proxy](../../../webui/server/proxy/mcp-proxy.ts#L9292)先归一化指标工具，再用内部名分派。[审计路径](../../../webui/server/proxy/mcp-proxy.ts#L8424)可记录内部名。看到 `lucy_read_source` 无法区分标准请求与旧别名请求。

[初始化](../../../webui/server/proxy/mcp-proxy.ts#L4858)已有会话转换。[明细恢复](../../../webui/server/proxy/mcp-proxy.ts#L3675)、[空结果](../../../webui/server/proxy/question-experience.ts#L2092)及[纠错文案](../../../webui/server/proxy/inquiry-feedback.ts#L1111)存在旧名构造，需核验最终传输。严格宿主可能在本地阻止未列工具，直接兼容调用成功不能排除此风险。没有证据将未调用就终答、计算错误或全部历史报错归咎于审计名。

若原始帧、最终回执与审计已能一一对照，且建议全可用，停止该处重复改造，补持续回归即可。验收覆盖全局注册、审计分列、按授权推荐及 CI 防回退。独立于 REQ-0339 和 REQ-0340，不变更其合同、阶段或失败记录。

### 2026-12-28 主干集成复验

同步主干 `89ac6d238` 后，REQ-0342 新增两个加工只读工具和一项暂存提交工具。注册校验在模块加载阶段将暂存授权标识当作未知执行目标，名称门禁 8 个文件加载失败。按原 SC-01、SC-10 修复注册校验与独立清单，保留模块开关、显式授权、未知目标拒绝和无权路径。

### 2026-12-28 真实问答复验

[REQ-0348 逐轮归因](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0348/report.md)中，直连 340/340、限权 6/6。取数轮均调用，完整业务实例 7/15，区域口径和多轮关联未通过。保留 S4.2 及原始失败，不跨配置补样。

### REQ-0349 判据修订后复验

[原判与独立复算](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0349/report.md)。v2 直连 340/340，真实问答完整 10/15。71 次调用均在当轮清单内。SC-12 仍未通过，SC-06 完整代理自动绑定尚待核验，SC-11 维持原候选结论。 保留 S4.2。
