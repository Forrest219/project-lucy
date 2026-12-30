# P0-2 首问转周期需求与对账依据移交开发计划

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能实施 Plan / v1.0 |
| 日期 / 需求 | 2026-12-28 · [REQ-0351](../backlog/entries/REQ-0351-query-to-recurring-intent.md) · [配对 Spec](../specs/lucy-20261228-recurring-intent-spec.md) |
| 状态 | S2｜终稿已确权（2026-12-28 [独立终审](../reviews/2026-12-28-lus001-round1-final-review.md)通过），待开发授权 |
| 验收 | SC-01～06 · [测试套件](../qa/uat/suites/lus001-daily-analysis/suite.md) · NOT RUN |
| 目标版本 / 台账号 | — / 无 |
| 授权边界 | 仅设计。未排版本，开发、验收和发布另行决定 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261228-recurring-intent-spec.md) · [愿景](../governance/vision.md) §1、§5 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-09 · 治理面 §2 · AR-02 · AR-05 |
| 夹具档／复用 | lean，复用隔离项目已有 named volume，缺失小批量自建，见[夹具](../qa/uat/suites/lus001-daily-analysis/fixtures.md) |
| 对侧 | project-moz · US-056 · docs/specs/spec-016-recurring-intent.md · docs/plans/2026-12-28-spec-016-recurring-intent.md |
| 依据 | [故事](../stories/LUS-001-query-to-daily-analysis.md) · [评估 §3B](../reviews/2026-12-28-lus001-value-review.md) · [接口约定](../design/lus001-round1-contract.md#intent) · [联合计划](../roadmap/lucy-20261228-lus001-joint-iteration.md) |

## 目标

按[配对 Spec](../specs/lucy-20261228-recurring-intent-spec.md)的产品取舍交付首问转周期需求与对账依据移交。以下为获得单独开发授权后的顺序。每步先留旧候选的失败证据，再做最小修改与同条件回归。

## 开工前置

落实受控首问回执、可信人工确认、目录保管人及保留上限。按评估 3B 用旧入口做对照。不支持确认的宿主不用于证明提交成功。明确 Moz SPEC-016 已隔离原 Worker 后才允许联调发送。

## 开发顺序

| 批次与责任 | 先失败的场景与修改位置 | 离开条件 |
|---|---|---|
| L1 问数代理 | webui/server/proxy/mcp-proxy.ts、answer-verifiability.ts。先用截断首问、同表不同范围替换引用 | 本人读回执与固定口径、快照绑定，关模块原读不依赖目录，SC-01、02 |
| L2 权限与交接 | webui/server/modules/data-modeling 下 handoff.ts、schemas、config.ts 及 webui/server/mcp/tool-registry.ts。先用只读授权与其他动作确认提交 | instructions-fragment.ts 明示只用周期分支、禁止降格，关闭零增量。旧参数分支保持，回退旧 Lucy 重放周期动作不得发旧包，新增权限默认拒绝，宿主同意仅一次，SC-02、03 |
| L3 可靠受理 | 在该模块增加持久原号簿与审批目录适配，接入 orchestration.ts。先复现断线重启后换号、错回执、过期重投 | 同号原文冻结、撤权立即失效、到期清理验证，SC-04～06 |
| L4 联合 QA | 对照 Moz M16-1～6，T1、T2 先无加工权限再由有权人补齐，模拟丢回执与重复请求 | 核对同一任务和卡、无模型运行、双方脱敏记录及实际恢复时间，T3 单列 |

## 风险与撤回

涉及身份与公共问数路径，按 mip linked 联跑[问数性能](../qa/uat/suites/mcp-inquiry-performance/suite.md)，记录普通问数开关前后耗时、准备与提交分段延迟、原号重查次数。若串单、越权或丢记录，先关周期写入并隔离在途记录，保留最小查单依据和原读。恢复先复核原号，禁止批量补发。

## 验收与完成定义

Lucy 负责 SC-01～06 脱敏输入输出、实际工具和授权结果，Moz 交叉核对版本与关联记录。用实际服务进程覆盖本地边界，锁定提交和配置，拒绝与恢复各留一次，保留首败。开发后独立审差异，按 Spec 关闭功能合同。跨仓再按[测试套件](../qa/uat/suites/lus001-daily-analysis/suite.md)在隔离 Compose 留证，不能用局部通过改写整套结论。无前台变更，默认不跑浏览器。若实际涉及前台，重新评估范围，补真实前台与 API 分列计时。
