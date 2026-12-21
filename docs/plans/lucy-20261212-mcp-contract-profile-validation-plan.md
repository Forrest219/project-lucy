# MCP 冻结 R1 与现行契约双 Profile 校验 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan |
| 架构对齐 | MCP §2.2 · MCP §4.4 · MCP §6.3 · MCP ADR-01 · MCP ADR-02 · MCP ADR-03 · MCP ADR-04 · AUTH-06 · AR-04 · AR-05 · ADJ-002 · ADJ-004 · ADJ-005 |
| 版本 | v1.0 |
| 日期 | 2026-12-19 |
| 状态 | S5｜功能合同已收口（2026-12-19 委托人确认；[收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)；≠ 可上线；≠ 发布取证） |
| 本次优化计划版本 | v0.44.0 |
| 本次优化批次 | P0 |
| 授权边界 | 委托人批准终稿与开发落地至 S5，并于 2026-12-19 明示确认 S5 收口 |
| 测试台 | [UAT-SUITE-MCP-CONTRACT-PROFILE-VALIDATION](../qa/uat/suites/mcp-contract-profile-validation/suite.md)（PASS WITH FINDINGS） |
| 验收 | [Spec](../specs/lucy-20261212-mcp-contract-profile-validation-spec.md) SC-01–SC-10；见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) |
| 需求正文 | [REQ-0205](../backlog/entries/REQ-0205-r1-smoke-contract-drift.md) |

## 目标与 Before／After

把“所有身份固定六项、消费者口径漂移”变成冻结R1＋现行完整精确集两档，并保留强安全负控与真实合法任务。四核心用户及 CIO-01／04、SYS-04、OPS-03、EXP-01／02／04、STORY-02／03／06／07／08 的映射按Spec §2，不以工具名数量代替Explorer业务价值。

## 开工前置

1. 独立终稿确权、明确测试基建开发与运行验证授权；本轮不发实现或产品门禁执行口令。
2. 冻结候选、旧Spec09及当前可见性／预算／begin登记／action别名合同；确认三个真实入口在 `scripts/smoke/`。
3. 独立审阅每个profile／case的完整期望数组、schema／错误矩阵与必做清单。不得从待测Registry、list输出或allowedToolNames生成gold；缺完整期望不开放执行为PASS。
4. 固定R1预算off、显式六项及可见已发布active绑定；current格冻结所有实际影响工具面的身份、开关与版本输入。不能改产品去迎合旧断言。

## 实施步骤（已落地）

| 步骤 | 范围与责任 | 后续验收 |
|---|---|---|
| P1 | 测试契约维护者建立独立版本化 manifest 与评审冻结机制；`r1-frozen-v1` 绑定 `X-MCP-Tool-Profile: legacy` 锁定原六项不换名（`v0.44.0` 运行态断言 `serverInfo.name === "semantic-mcp-gateway"`），`current-v*` 收敛为 8～12 个高判别力正交代表格（含默认 `canonical` 23 默认 + 1 条件工具面、存量部分授权只读角色、预算续查回执同源、分域探针空参裁剪与空集 fail-closed、多态写工具子动作前置拒绝） | SC-01–04 |
| P2 | 冒烟支持显式 profile／case、前置诊断、完整 list/schema/action、`serverInfo.name`（`"semantic-mcp-gateway"`）与错误层 `originLayer`（`"mcp_gateway"`）对照、业务正控及原安全负控；在 `REQ-0252` Step B 切名前先锁住基线 | SC-05–07／09 |
| P3 | `readiness`、`release-bundle` 与 `webui/server/observability.ts` 消费同一测试契约和证据版本，显式区分 MCP `serverInfo.name`（新版 `serverInfoName` 字段）与历史 R1 Hermes 报告 `target === "lucy-mcp-proxy"`；并与 `REQ-0252` Step B 同步更新后的 `lint-codename-freeze.mjs`／`codename-freeze-baseline.json`（`listedTools` 清零＋总并集单调非增）衔接；原历史证据走显式旧版本 reader，不能自动升级 | SC-08／10 |
| P4 | 候选无副作用的独立假证据矩阵打假：extra、错alias、错schema、任意拒绝码、漏检查、错profile／摘要等 | SC-04／07／08／10 |
| P5 | 后续获授权后Day-0先R1合法六项、current合法问数／续查与意外多暴露反例，再补全部真实MCP矩阵 | SC-01–10 |

## 夹具与验收设计

最低充分档 **lean**；复用已有named volume，小批量专属六项身份、可见已发布绑定、current授权组合及独立真值。水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，不重灌共享卷。后续Compose显式项目名、一次性 `run --rm`、结束 `down` 保留卷。

正向任务和安全负向分别有冻结预期与原始证据；按profile分列PASS／FAIL／BLOCKED／missing，三消费者同判定。原始调用、全尝试、候选及manifest指纹必须可对账；错误重试仍是新attempt不能消失。2026-12-19 已完成隔离 Docker arm64 实机与 20/20 契约单测验证（见 [S5 跑次](../qa/uat/suites/mcp-contract-profile-validation/runs/2026-12-19-tier2-s5-docker-uat/report.md) 与 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)），判定 **PASS WITH FINDINGS**（保留 Finding：lean 无外部 DB 隔离栈仅覆盖协议与鉴权契约，未连接真实外部业务库执行查数臂）。

## 浏览器验证

不适用：本条为纯MCP／脚本与证据合同，不改变用户可见WebUI。若后续增加报告页或控制台交互，须先补范围、交互合同及真实前台浏览器即时计时。

## 风险

- 将R1错误六项“修好”为任意包含集：精确missing／extra／duplicate／schema判定，SC-01／04／07打假。
- Registry同时生成实际面与gold自证：独立合同与夹具评审冻结，不导入待测判定，SC-03证明。
- begin inactive旧规则误杀现行可登记或续查：按REQ-0218及预算格冻结，不关闭预算掩盖失败，SC-05核对。
- 冒烟失败在readiness／bundle被放行：同profile／manifest／必做清单及坏证据矩阵，SC-08／10证明。
- 修改历史REQ-0192结论或宣称双profile即发布完成：分列旧事实与新增量，只给本条功能合同证据。

## 完成定义

本条已于 2026-12-19 经隔离 Docker arm64 实机与 20/20 契约单测验证并获委托人明示确认推进至 **S5｜功能合同已收口**（测试台判定 **PASS WITH FINDINGS**，详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)），保留精简无外部业务库容器 Finding 留待后续发版候选验证补齐；本条收口不表示可上线，也不构成发布取证。
