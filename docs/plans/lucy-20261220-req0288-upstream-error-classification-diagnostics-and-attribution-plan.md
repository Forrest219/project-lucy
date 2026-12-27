# REQ-0288 上游查询错误分类、诊断与可观测归因 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-20 |
| 稳定 ID | REQ-0288 |
| 目标版本 | 待排期（2026-12-18 裁定不挂 `v0.44.0`；归因与取证完成后再议） |
| 本次优化计划版本 | 待排期 |
| 优先级 | P0（归因未定，取证结论后复核；不入既有核心分母） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 状态 | S1｜v0.1-draft 草案，配对 Spec [v0.1-draft](../specs/lucy-20261220-req0288-upstream-error-classification-diagnostics-and-attribution-spec.md)；Phase 0 现场取证尚未完成；待独立评审（S2）与开发授权（S3）；未改运行代码；≠ 可上线 |
| 授权边界 | 当前仅授权文档起草与只阅读证；未获终稿确权与开发授权；不改 KTX 源码、不改 ACL/行策略、不调整生产超时/重试/权限、不执行生产重载/回退；≠ 可上线 |
| 验收 | Spec SC-01–SC-06（Phase 0 取证、分类与诚实回执、审计/trace 可定位、连接观测、连接能力披露、负向/恢复/回归）；S3 后按本 Plan Task 1–5 执行 |
| 主 Spec | [lucy-20261220-req0288-upstream-error-classification-diagnostics-and-attribution-spec.md](../specs/lucy-20261220-req0288-upstream-error-classification-diagnostics-and-attribution-spec.md) |
| 关联 Plan | [Wave 2 P0 收口计划](lucy-20261220-wave2-p0-closure-plan.md) · [Wave 3 P0 取证核对](../reviews/2026-12-20-wave3-p0-triage.md)；复用 [REQ-0259](../specs/lucy-20261212-inquiry-failure-feedback-spec.md)／[REQ-0284](../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)／[REQ-0219](../specs/lucy-20261209-lucy-io-full-record-spec.md)／[REQ-0228](../specs/lucy-20261209-ops-observability-control-surface-spec.md) |

## 目标

在不改 KTX 源码、不调整生产配置、不在取证前判定根因的前提下，先以 Phase 0 关闭条件取证对齐 2026-12-18 现场三笔查询；并在产品侧复用既有事实源与错误信封，为上游查询失败提供安全可机判的细分类别、耗时/责任方/下一步诊断、按连接可观测统计及 `mysql` 协议连接能力披露，使现场能区分超时/取消/不可用/引擎错误与权限/容量/入口 502/503，同时保持隐私脱敏与既有 ACL/fail-closed 契约。

## 开工前置

1. **Phase 0 取证先行**：QA 按 `_notes.md` 关闭条件对齐 12:00:55–12:01:29 失败、14:17:01 成功、14:19:53 失败三笔查询，取 KTX 发出时间、最终 SQL 指纹、后端查询 ID、错误码、排队／扫描耗时、取消方，并在隔离环境对照升级前后版本与同账号直连；证据不足部分记 BLOCKED/unknown，不推断根因。
2. **S2 终稿确权**：独立评审 Spec v0.1-draft，确认 `upstreamCategory` 枚举与可信映射来源、审计/trace 可披露边界、按连接观测口径、连接能力披露字段。
3. **S3 开发授权**：由委托人另发明示授权；未获授权前仅可只读取证、文档与隔离夹具设计，不改运行代码。
4. **边界核对**：复核 REQ-0259 错误反馈模板、REQ-0284 统一错误信封、REQ-0219 超时自查字段、REQ-0209/0228 观测面；确认不新建第二套采集/审计事实源，不向问数侧泄露外部原文或未授权对象名。
5. **范围确认**：`mysql` 协议连接底层实际引擎无法从连接名确认；披露仅基于既有配置与健康探测证据，缺失为 `unknown`。超时/重试策略调整不在本轮授权。

## 实施任务（S3 后执行）

1. **Task 1 — Phase 0 取证协议与证据包**：与 QA 对齐三笔查询字段、脱敏导出格式与隔离对照步骤；复用既有超时自查字段，不新建采集；产出可复核证据包与归因结论或 BLOCKED 记录（SC-01）。
2. **Task 2 — 上游错误细分与信封/审计接入**：在 proxy 上游失败分类、`inquiry-feedback` 与审计/trace 写入/读取路径接入固定 `upstreamCategory` 枚举及 `elapsedMs`/`retryable`/`trace_id`/责任方/下一步；保留既有 HTTP/JSON-RPC/reason/recovery 语义；外部文本继续按既有隐私占位（SC-02、SC-03）。
3. **Task 3 — 按连接观测聚合**：基于既有审计行与只读探针增加按连接 `upstream_error` 计数、失败率、耗时分段（~6–9s／~33–43s 等）及四类分母分列、重启/uptime 关联；与独立 SQL 真值对齐，缺失返回 unknown/null_reason（SC-04）。
4. **Task 4 — 连接能力披露**：在只读管理/ops 视图增加 `mysql` 协议连接的实际 driver/engine/wireProtocol 与最近健康探测证据；缺失显式 unknown；脱敏不含 DSN/口令（SC-05）。
5. **Task 5 — 负向、恢复与回归**：验证 ACL/未授权对象不泄露、外部原文不回显、恢复后原请求成功；跑 REQ-0219/0259/0284/0212 与新增测试回归；输出隔离 Docker UAT 脱敏证据并同步三台账（SC-06）。

## 验收

- Spec SC-01–SC-06 全部满足；Phase 0 证据按字段对齐或如实 BLOCKED，不将未知写成根因；分类枚举映射穷举、隐私脱敏与权限回归成对通过；观测统计与独立 SQL 真值一致；连接能力缺失时返回 unknown；既有 REQ-0259/0284/0219/0212 测试全绿。
- UAT 只认测试台 INDEX＋runs 落盘证据；未执行项不得写 PASS。

## 完成定义

- Spec 终稿经 S2 确权；获 S3 授权后按 Task 1–5 实现并通过验收。
- Phase 0 取证结论落盘并与 REQ-0288 需求正文/台账互链；证据不足保持 P0 归因未定状态。
- 新增/更新跑次报告、脱敏证据与测试记录落 `docs/qa/uat/`；同步 Spec／Plan／backlog／e2e-ledger 状态，不虚标 S5。

## 风险

- **根因误判**：未取到三笔对齐字段前不得判「京东 Hive 故障」或「升级回归」；证据不足保持 unknown/BLOCKED。
- **分类误判与隐私**：外部文本中的 `Timeout`/`Cancelled` 不得作为唯一分类依据；新增字段可能带出 SQL/对象名，必须成对验收脱敏与权限。
- **统计口径混淆**：权限/容量拒绝与入口 502/503 不得计入上游失败率；重启关联需复用现有 uptime 证据。
- **超时/重试误改**：本轮只做诊断与观测，任何超时、重试、隔离策略调整须另获授权，不能借修复之名改生产配置。

## 浏览器验证

不适用：本条仅 MCP 错误信封、审计/trace 诊断、只读观测 API 与连接能力披露，不改变用户可见 WebUI 表面；无新增页面、按钮或导航 IA。若后续在 WebUI 展示新字段或入口，另立 UI 增量并补齐真实前台浏览器验证与计时。
