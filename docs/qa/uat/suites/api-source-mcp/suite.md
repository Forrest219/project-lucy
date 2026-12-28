# UAT-SUITE-API-SOURCE-MCP · 上游只读 API 直连与 MCP 问数

| 元数据 | 内容 |
|---|---|
| 需求 | [REQ-0207](../../../../backlog/entries/REQ-0207-domestic-dashboard-api-data-assessment.md) · [v0.47.0 核心候选](../../../../roadmap/README.md#req0207) |
| 复验安排 | S4.2 · [专项测试计划](special-test-plan.md) · 0.46 验证与修复，0.47 候选复核。[P7 夹具与真实 Agent 复验](runs/2026-12-28-ksxc-p7.md)与[P8 关联完整性与三轮对照](runs/2026-12-28-ksxc-p8.md)仅覆盖数据库问数子集。[环比离线重放](runs/2026-12-28-mom-replay.md)保留原判。[P9 关闭修复与真实 Agent 复验](runs/2026-12-28-ksxc-p9.md) D21 **FAIL**。[P10 交付与耗时复验](runs/2026-12-28-ksxc-p10.md) D21 **FAIL**，1 次查询失败，2 次 DELETE 未交付。[P11 四轮同口径复验](runs/2026-12-28-ksxc-p11.md) D21 **FAIL**，独立复核 11/15。[D21 离线重放](runs/2026-12-28-d21-replay.md)原判 P11 业务 13/15。[分步复核](runs/2026-12-28-d21-steps.md)后 P11 核心指标 15/15，[三项验收](runs/2026-12-28-d21-dimensions.md)中问答与执行交付均 15/15，收尾缺证，综合 15 个会话均 BLOCKED |
| 合同 | [Spec](../../../../specs/lucy-20261227-api-source-mcp-spec.md) · [Plan](../../../../plans/lucy-20261227-api-source-mcp-plan.md) · v1.0 · [S2 终审](../../../../reviews/2026-12-27-req0207-api-source-mcp-s2-review.md) |
| 当前判定 | **FAIL** · [测试台](../../INDEX.md) · [C8–C9 分段与恢复](runs/2026-12-27-codex-segments.md) · [C6–C7 返工](runs/2026-12-27-codex-rework.md) · [首次集成](runs/2026-12-27-codex-integration.md) |
| 验收面 | strict · webui + api + mcp。前台 Chrome、真实管理会话、纯 MCP 和真实 Agent 均必做 |
| 执行 | [夹具](fixtures.md) · [用例](cases.md) · [证据要求](runs/README.md) · [约定](../../CONVENTIONS.md) |
| 风险 | `mip linked`。新增在线执行器，触及权限、预算、并发及响应发送。关联 [UAT-MIP](../mcp-inquiry-performance/suite.md)，须给出对应候选实测 |

## 必做旅程

1. 在隔离 Docker `lean` 环境建立原数据库与旧权限基线，验证无上游默认请求。用所有者在现有入口分别手工配置和导入，预览、发布并明确授予受限 Agent。验证其他身份不可越界。
2. 纯 MCP 客户端只持原地址和原 Token，无 WebUI 会话、无宿主证明。分别用固定操作和受限语义查询得到与上游独立真值一致的结果。用真实 Agent 执行自然语言、拒绝、修正及追问，核对最终答案。
3. 对照真实上游请求、运行状态与脱敏审计，复现上游故障、分页中止、重放、撤权、恢复和升级回退。关闭直连后原有数据库查询照常可用。
4. 执行全部 SC 同尾号用例、E1–E18、基线与候选对照。补受影响 MIP 和下表兼容证据。功能原始结果、专项回归和版本发布结论分开。

## 关联验收

| 来源 | 本套件复核的差异 | 对应场景 |
|---|---|---|
| [注册表](../mcp-tool-registry-and-compatibility/suite.md)与[契约双 Profile](../mcp-contract-profile-validation/suite.md) | 新能力只按权限出现，既有角色、别名、冻结集合与默认客户端保持兼容 | 04、14、16 |
| [工具鉴权顺序](../mcp-tool-auth-guard-order/suite.md)与[角色保存](../role-row-policy-webui-save-roundtrip/suite.md) | 无权畸形入参不泄露，编辑和复制不拼权，收窄后在途请求不外发 | 03–05、10、13 |
| [答复可核对块](../answer-verifiability/suite.md) | API 截止时间、暂估和缺口独立表达，数据库证据不退化 | 07、08、11、14 |
| [UAT-MIP 用例](../mcp-inquiry-performance/cases.md) | 01–02 双测程与计时，03–06 样本、失败、阈值与基线，07–09 并发、复算与负控按原场景要求执行。新接口混跑另列，禁止用合成接口替换原题 | 09、11、15 |

## 出口

16 项及各子臂均必做。按运行顺序记录原始失败、阻塞和复验。依赖未就绪记 BLOCKED。越权、误报完整、上游业务结果持久化、靠重启才能生效、漏验主路径或性能明显退化均不能收口。客户接口单独认证，不以历史快照或本套件替代。
