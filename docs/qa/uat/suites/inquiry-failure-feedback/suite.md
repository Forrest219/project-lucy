# UAT-SUITE-INQUIRY-FAILURE-FEEDBACK 数据问询失败解释与恢复

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Test Plan / v1.0 |
| 日期 / 需求 | 2026-12-12 / REQ-0259；目标 v0.43.0 |
| Suite ID | `UAT-SUITE-INQUIRY-FAILURE-FEEDBACK` |
| 关联 | [Spec](../../../../specs/lucy-20261212-inquiry-failure-feedback-spec.md) · [Plan](../../../../plans/lucy-20261212-inquiry-failure-feedback-plan.md) · [工作单](../../../../reviews/2026-12-12-req0259-claude-code-handoff.md) |
| 验收面 | mcp、api；strict；无 Lucy WebUI 变更 |
| 环境 | 隔离 Docker compose lean + 本机真实 Claude Code；复用 named volume，专用小数据/身份可自建 |
| 授权 | 委托人已明示定稿、豁免本次终审，授权 Claude Code 落地及 Codex CR；v0.43.0，含本地功能验证；不改客户实例/日常身份或发布 |
| 结果 | **NOT RUN**；本套件未执行，不以工程测试/CR 代替 |
| MIP | mip exempt：本条验反馈语义、兼容、安全及局部恢复，无性能优化或暖态 p95 SLA；仍记录原始端到端计时和正常路径新增调用/IO，未来性能主张另挂 UAT-MIP |
| 测试台 | [INDEX](../../INDEX.md) |

## 分母与顺序

[cases](cases.md) IFF-R0、IFF-01–16 及每个明列子臂全部必做；对齐 SC-01–16，R0 为准备门槛。场景故障需在真实 Lucy 进程/本地 Docker 数据源构造；外部坏包可由 compose 专属故障服务产生，不能直接调用 formatter 假冒 UAT。恢复后用同一合法身份真查独立金样本。

先 R0，再 Day-0：01、02、03、04、07、13 的核心臂；通过后跑其余及真实宿主 15。必做失败记 FAIL，尚未实现/未执行记 NOT RUN，缺必需前置记 BLOCKED；不能用文案单测或 Code Review 变绿。宿主必做臂缺失不可记可选 GAP。

每个请求记录原身份别名/入口、输入形状、实际状态/公开码、中文可见文本、结构化恢复字段、实际下一步和恢复成交；不得将权限拒绝结果写成无记录。多子问题部分成功必须同时记录失败工具回执与最终宿主答案。

## 证据与判定

执行时才建 `runs/<日期-候选>/report.md` 和脱敏附件，注明 Lucy revision+dirty/差异清单+镜像摘要、Claude Code/模型实际版本、compose 项目及文件、夹具/卷复用、预写独立真值、每个 case/子臂结果。HTTP/SSE 原始字节与最终包的 UTF-8 长度可脱敏保存；凭据与续取令牌原值不得进证据。

计时包括请求发起→回执、真实宿主问题→最终可见答案，记录起止点/重试数；两者分列，无性能改善宣称。不做移动窄屏或 Lucy 浏览器验证。SC-15 真实 CLI 会话不能被 API 回包、人工写答案或模型模拟函数代替。

PASS：全部必做与子臂通过，证据齐全。PASS WITH GAP 只适用于另列可选探查，不能覆盖任何本文必做缺口。FAIL/BLOCKED/NOT RUN 如实登记，INDEX 与本套件结果一致。CR 记录另链，不能写入运行 case 当执行证据。

会话结束按原项目/文件 `docker compose ... down` 保留卷；只清理本套件临时身份和专属宿主配置，不停其他任务栈。参考 [fixtures](fixtures.md)。

## 当前工程基线（非UAT跑次）

`feat/v043-inquiry-feedback`／`802a6346`＋本条diff，工程CR及相关回归通过；见[CR](../../../../reviews/2026-12-12-req0259-code-review.md)与[出口覆盖](../../../../reviews/2026-12-12-req0259-failure-exit-coverage.md)。委托人要求暂不重建Docker，本套件仍NOT RUN，未建伪运行报告。
