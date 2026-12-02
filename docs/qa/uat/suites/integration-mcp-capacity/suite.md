# UAT-SUITE-INTEGRATION-MCP-CAP — 系统间 MCP 容量保留与大明细背压

| 元数据 | 内容 |
|---|---|
| Suite ID / 版本 | `UAT-SUITE-INTEGRATION-MCP-CAP` / **v1.0-r7** |
| 日期 | 2026-11-28（r5 高压门禁）；2026-12-02（r6 语言客户端 A–G，r7 自助帮助 H） |
| 总账 / 合同 | **REQ-0119** · [Spec](../../../../specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md) SC-01–SC-13 · [Plan](../../../../plans/lucy-20261127-integration-mcp-capacity-backpressure-plan.md) |
| 目标 | 证明 integration 不可侵占 interactive 保留槽；SC-06 流式背压阻止整包大明细拖死 MCP；混压下员工 interactive 小查询在预注册通过线下仍可用；开发者指引诚实（非官方 SDK） |
| 运行环境 | 本机隔离 Docker demo／scale＋真实 KTX／只读数据连接＋多 Agent 纯 MCP（interactive＋integration）＋`stability-sentinel`；**高压臂另需慢源／大包夹具**（见 fixtures）；自助帮助 H 使用真实前台浏览器（IMC-09 Agent 编辑枚举为 N/A） |
| 剧本 | [用例](cases.md) · [夹具](fixtures.md) · [跑次槽](runs/README.md) |
| 判定 | [INDEX](../../INDEX.md) 为唯一结果事实源。当前 **PASS**（[冒烟](runs/2026-11-28-integration-mcp-capacity.md)；[高压](runs/2026-11-28-imc-hp.md)：HP-R0／01／02／03／04／05 **全绿**，闭合冒烟 F1–F5；HP-F2＝观察）。[语言客户端 A–G](runs/2026-12-02-codex-imc-client-pressure.md) **PASS**。[自助帮助 H](runs/2026-12-02-codex-imc-self-service.md) **PASS**。功能合同已收口（S5，[收口记录](../../../../reviews/2026-11-29-req0119-s5-closure-record.md)）；≠ 可上线 |

## 来源与定位

承接设计稿与 Kimi 设计对抗 R1：系统间 Python／Java 调用可能拉大明细，与对话式问数争用同进程 MCP。本套件验证 REQ-0119 合同，不替代 P1-82 全套、不替代 P1-78 性能基线。

| 套件 | 分工 |
|---|---|
| `UAT-SUITE-MCP-DATA-PLANE-HA`（P1-82） | 四层容量与跨 Agent；SC-06／UAT-MCPHA-05 **改由本套件验收** |
| `UAT-SUITE-MCP-INQUIRY-PERF`（P1-78） | 问询性能基线；本套件只做容量／背压／混压可用性 |
| `UAT-SUITE-QUESTION-BUDGET` 等 | 预算语义（`interactive` 身份）；**`integration` 豁免与影子计数由本套件验收**（SC-07／OQ-3 修订）；容量拒绝不冒充预算耗尽仍在本套件 |
| `UAT-SUITE-BUDGET-ANALYST-UX`（REQ-0122） | 分析师 interactive 预算／元数据池；**IMC-03／HP-01 轻／重混合臂**同时作为其 SC-03 跨 Spec 组合证据（元数据池不得绕过 `borrowMax`） |

## 两档跑法

| 档 | 覆盖 | 何时 | 判定上限 |
|---|---|---|---|
| **冒烟／合同形状** | `UAT-IMC-R0`、01–11、13（可 PARTIAL／Findings） | 开发落地后首轮正式跑 | 最高 **PASS WITH FINDINGS** |
| **高压收口门禁** | `UAT-IMC-HP-R0`、01–05（闭合 F1–F5；覆盖 T2／T3／T4／T5 实机） | 主张功能合同收口（S5）或 INDEX 翻无 Findings 的 PASS **之前** | 须 **全绿**；缺夹具＝`BLOCKED` |
| **语言客户端验收** | `UAT-IMC-11-CLIENT` A–G（四个业务场景、千行上限、分片合并、双语言同窗并发） | 客户技术示例交付前，以及参考客户端、查询形状或样例数据改动后 | 两端对真实 Docker demo 实跑。完整列、类型、值和行数通过独立 SQL 对照，行数和并发压力通过冻结线 |
| **自助帮助** | `UAT-IMC-11-CLIENT-H` | WebUI 帮助、说明或下载材料改动后 | 前台入口与下载、运维打标读回、双语言分片及失败反例通过 |

委托人 2026-11-28 确认：先做好眼下冒烟／Findings 收口准备，**同时起草高压用例**；最终收口必须走高压档。

## 全真性

- 真实 Lucy／KTX／DB／Agent Token；禁止桩上游、假并发计数、客户端截断冒充服务端 SC-06。
- integration 与 interactive 必须是**不同 Agent**；integration 显式 `workloadClass=integration`。
- 大响应必须真正超过服务端 per-response 上限；未命中记 `BLOCKED`。
- T4／HP-04 必须等待 ≥ `CANCEL_HOLD_MS`＋5s 后再判回落。
- OQ-A3 通过线必须在跑前冻结（见 fixtures／Task 0），禁止事后改阈值。
- 高压臂禁止用 `holdN < borrowMax`、短突发、<60s 窗或纯单测冒充 PASS。

## 必做／可选

| 冒烟必做 | 高压收口必做 | 可选 |
|---|---|---|
| UAT-IMC-R0、01–11、13 | UAT-IMC-HP-R0、01–05 | 冒烟档的 UAT-IMC-12；拆进程对照（另场，不入判定） |

## 当前边界

- 单实例同进程；不证明进程拆分 HA。
- HEALTHCHECK 假红记录但不单独构成本套件 FAIL（Spec OQ-HEALTHCHECK）。
- 高压门禁未跑前，不得主张功能合同收口／可上线。
