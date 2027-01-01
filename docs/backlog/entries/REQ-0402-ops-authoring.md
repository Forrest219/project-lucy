# REQ-0402 Lucy Ops MCP 自动调用配置作者 Skill

> [0.46.0 增量复验](../../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-0460/report.md) · [独立评审记录](../../reviews/2027-01-01-req0402-0460-review.md)

> 2027-01-01 集成避让主干指标发现缺陷及并行在研需求，经委托人确认使用 REQ-0402。原 S5 分支 48f411ae9 的 0375、既有评审、测试标识和 UAT 套件目录均为本条历史别名，沿用原证据。

| 字段 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0402 |
| 类型 | 需求 |
| 优先级 | P1（v0.46.0 核心功能及发版阻断项） |
| 阶段 | S5 |
| 目标版本 | v0.46.0 |
| 版本范围 | [v0.46.0 范围单](../../backlog/ops-authoring-0460-scope.md) · [版本决定](../README.md#ops-authoring-0460) |
| 授权边界 | 委托人于 2027-01-01 批准 B5～B8，将 REQ-0402 从 v0.46.1 提前到 v0.46.0，保留 P1 核心及发版阻断定位，取消后版重复占位。B5～B8 限集成分支。后续另行批准 B9～B13，含 PR、合入 main 和合后验证，未授权发布。见[B13 合后复核](../../reviews/2027-01-01-req0402-b13.md)。 原授权见原 S5 记录。 |
| v0.7 实现与验收 | [实现评审及异议裁决](../../reviews/2027-01-01-req0375-ops-authoring-v07-cr.md) · [原候选 BLOCKED](../../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v07/report.md) · 原登录补测已单列 |
| v0.7 功能收口 | [独立终审](../../reviews/2027-01-01-req0375-ops-authoring-v07-final.md) · [复用签署](../../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-final/reuse.md) · [定向补验 PASS](../../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-final/report.md) · 原分支 S5，保留当时未合入的验收记录 |
| 复核依据 | [v0.6 交叉评审](../../reviews/2027-01-01-req0375-ops-authoring-v06-cross-review.md) · [原收口记录](../../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-close/report.md)仅作历史证据 |
| v0.5 修订 | [对抗性评审](../../reviews/2026-12-31-req0375-adversarial-review.md) · [整改复核](../../reviews/2026-12-31-req0375-v05-cr.md) |
| 合同复审 | [Codex 自审与 Kimi CLI 三轮复审](../../reviews/2026-12-31-req0375-contract-review.md) · v0.4 |
| 代码审查 | [独立审查与回归记录](../../reviews/2026-12-31-req0375-cr.md) |

## 来源与背景

- 2027-01-01 · 委托人解除保留阻塞决定。v0.7 独立终审、历史证据限定签署与定向复验通过，SC-01～14 收口至 S5。仅提交并推送功能分支。

- 2027-01-01 · v0.7 候选 c37425c90 已开发和验收。Codex CLI 额度中断的三项用原登录完成独立补测，按当时指示保留阻塞，推送原分支，不合入。

- 2027-01-01 · v0.7 B1～B3 已接入，转 S4.1，候选验收和独立代码复审进行中。
- 2027-01-01 · [v0.7 独立终审](../../reviews/2027-01-01-req0375-ops-authoring-v07-b0-review.md)三项阻断关闭，S2 后按追加授权转 S3。
- 2027-01-01 · v0.7 B0。独立对照复现分子分母倒置、无依据误判和批内审计失配。原双宿主成功轨迹继续作为路由证据。委托人同意定点整改建议，先复审合同，暂停采信 v0.6 收口作为放行依据。本版 UAT NOT RUN。以下 v0.6 及此前阶段均为历史。

- 任务：委托人要求“只要接入 Lucy Ops MCP，就能自动调用配套的配置 Skill，不需要用户额外安装或手动指定”。治理人员在新会话直接描述目标，期望得到遵循当前实例配置规范的可审阅结果。
- 证据：主干 `781b7c4a8` 的[配置模板](../../../webui/server/admin/role-templates.ts#L242)仅有两项配置授权，[握手](../../../webui/server/proxy/mcp-proxy.ts#L5064)列出有权发现的业务规程，[作者套件](../../../.cursor/skills/README.md#L11)由客户端另行读取。12 月 31 日在 `4f9bed10f`（上述路径同主干）以真实 Proxy、模拟上游、合成角色做预览对照。对同一已授权业务规程，增授检索和读取通道后，目录从不可见变为可见，显式读取成功。两组的启用表和语义导入均返回预览，按名称或 URI 自动取正文均为零，均未提供配置编排入口。此对照只验证现有服务端行为，未测具体宿主自然语言选用率，未主张客户损失。
- 2027-01-01 [v0.6 功能收口](../../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-close/report.md) PASS，S5。已授权 B0 独立复核、B1～B4 补验及仅修复实测缺陷，独立 CR 通过，发布取证另行安排。
- 2027-01-01 [v0.6 功能复验](../../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v06/report.md) BLOCKED，SC-06 双项原题和重复度量已修复，撤权时序、计划兼容及并发性能等必验证据待补，S4.1。
- 2026-12-31 [Docker 修复复验](../../qa/uat/suites/req0375-ops-authoring/runs/2026-12-31-docker-retest/report.md)。双宿主订单预览恢复，SC-06 Codex 规程与评测组合未通过复核，联验未完成，维持 S4.2。
- 2026-12-31 [Docker Day-0](../../qa/uat/suites/req0375-ops-authoring/runs/2026-12-31-docker-day0/report.md)。两宿主原题及盲测均自动准备，但未给出正式差异。纯 MCP 新增就绪后预览误判同名，单独表范围正常。保留无读权同名防覆盖，复验新增与存量判定后再推进 S5。
- v0.5 复验。以 `8f11922ab` 真实 MCP 代理、合成身份和模拟上游运行[回归用例](../../../webui/server/__tests__/req0375-wiring.test.ts)。只写身份遇同名原件仍返回 ready，准备审计未记动作与目标类型。保留无同名目标时的成功对照和回归断言。
- 决定：继续。已有配置写入和离线作者工具各自可用，缺少仅经 MCP 即可执行的作者流程。以无本地作者包、无项目指令的新会话重演。若只能列目录、要用户点名、或未运行对应规则，即使预览成功也不达标。

## 任务与依据

[用户故事 LUS-001 步骤 04](../../stories/LUS-001-query-to-daily-analysis.md)中治理人员核对来源、口径与可见范围。本条承接其中配置提案和复核，保留人确认与独立发布。依据[愿景](../../governance/vision.md) §1、§5、§6 与[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) §3，当前 Agent 只能在已有授权内操作。

**核心样例**　给定只有获准配置能力的纯 MCP 客户端，提供订单表结构和已确认口径后说“为订单表增加销售额和退款率，先让我看差异”。应按需调用编排、语义作者与审查，返回候选、差异和可验证的执行记录。口径不足只补问业务事实，权限不足保留合法路径。零额外安装、零手动选 Skill、零未确认写入。

## 版本验收边界

本条作为 v0.46.0 的一项核心功能验收。Claude Code 和 Codex CLI 须分别在无预装环境完成自然语言配置，纯 MCP 客户端须独立完成配置和直接预览。核对实际作者执行记录、授权范围和确认前零配置写入。任一必验路径失败或缺证，阻断本版放行。原离线作者工具的验收结果不能代替本条运行时证据。

## 范围与关联

- 随服务交付六项作者能力。新建、维护、审查和多资产任务都由服务端按需匹配。已有可读依据时只说目标，不要求用户搬运配置。用户无需取得仓库、安装插件或脚本、复制提示词、配置另一条连接或增加业务 Skill 读取权限。
- [REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md)负责受控操作，[REQ-0360](REQ-0360-author-quality.md)提供作者规则与样例。本条新增运行时自动执行和取证，单独验收。
- [REQ-0180](REQ-0180-customer-authoring-skills.md)的独立离线交付、[REQ-0254](REQ-0254-lucy-connect-skill-onboarding.md)的接入辅助均为独立路径。[REQ-0265](REQ-0265-ops-skill-and-eval-domain-mcp.md)仍持有业务 Skill 与 Eval 在线维护，不借本条新增写权。
- [常青需求池](../README.md) · [Spec](../../specs/lucy-20261231-ops-authoring-spec.md) · [Plan](../../plans/lucy-20261231-ops-authoring-plan.md) · [验收设计](../../qa/uat/suites/req0375-ops-authoring/suite.md)。
