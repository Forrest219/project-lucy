# UAT-SUITE-DETAIL-SYNC-GUIDANCE — 纯明细查询同步索引引导与非误导性拒绝回执

| 元数据 | 内容 |
|---|---|
| 需求 | REQ-0212 · [Spec](../../../../specs/lucy-20261218-detail-query-sync-index-guidance-spec.md) · [Plan](../../../../plans/lucy-20261218-detail-query-sync-index-guidance-plan.md) |
| 当前判定 | **NOT RUN** · v0.1-draft，套件初稿已登记，未执行（未获开发授权） |
| 必做面 | MCP · WebUI · strict · Docker lean |
| 性能 | `mip exempt` · 本套件验证发布权威提示与纯明细拒绝回执诚实性，不主张问数热路径性能 |

## 执行顺序

1. **R0 环境与基线冻结**：启动隔离 Docker lean 栈，记录镜像摘要、Git SHA 与初始发布权威基线；准备两类账号（具备语义发布/重建索引权限的管理员账号、无发布权限的普通查看者账号）与至少 1 个受测纯 MCP 业务 Agent。
2. **未同步严格拦截与非误导回执（SC-01～SC-04）**：接入/启用新表或保存 Schema Manifest 后**不点击**「同步索引并生效」，执行纯明细 `lucy_query` 与 `lucy_explain_query`，对照同表带 `measures` 聚合查询；并分别构造 `index_not_synced` / `execution_unconfirmed` / `generation_mismatch` / `recovery_open` / `detail_grain_internal_error` 五类夹具及中性回落夹具，核验脱敏 `detail_reason`、治理交接家族的 `data.recovery`（`owner: "governance"` / `action: "handoff"` / `phase: "planning"` / `executionStatus: "not_executed"` / `traceId`）与 `next_step.retryable: false`、`next_step.message`，以及无 `Access denied` 前缀。
3. **WebUI 引导与同步后闭环恢复（SC-05～SC-08）**：前台浏览器验证管理员可见发布权威状态横幅与「同步索引并生效」入口（且未点击前零自动触发），非管理员仅见只读提示；点击「同步索引并生效」完成后验证横幅消退、原纯明细 `lucy_query` 原样重试成交，并抽检真实无表权/列权/未暴露字段请求仍保持原权限拒绝语义。

## 用例清单

| 用例 ID | 关联 SC | 验证要点 |
|---|---|---|
| DSG-01 | SC-01 | 未同步索引时纯明细 `lucy_query` 严格 fail-closed 拒绝（零 SQL 下发），同表聚合查询正常成交 |
| DSG-02 | SC-02 | 拒绝回执不含 `Access denied` 前缀，返回结构化 `reason: "field_exposure_unavailable"`、`detail_reason: "index_not_synced"`、`data.recovery`（`owner: "governance"` / `action: "handoff"` / `phase: "planning"` / `executionStatus: "not_executed"` / `traceId`）、`next_step.retryable: false`、`next_step.message` 与清晰 `repair`，且不出现 `owner: "admin"` / `trace_id` 等合同外字段，不附带全量连接/source 清单 |
| DSG-03 | SC-03 | 五类脱敏 `detail_reason` 夹具（含空描述源如 `dm_fin_pl_fact` 形态与 `recovery_open`）与中性回落 `definition_or_generation_unavailable` 逐项区分，返回中零本地路径、零内部密钥、零未授权对象名 |
| DSG-04 | SC-04 | `lucy_explain_query` 返回一致 `detail_reason`、`data.recovery`、`next_step.retryable`、`next_step.message` 与不可执行摘要（`detailExecutable: false`），不误导为可成交 |
| DSG-05 | SC-05 | WebUI 启用表/保存 Manifest 后展示状态横幅与「同步索引并生效」按钮；未点击前零自动 `POST /api/semantic-assets/reindex` |
| DSG-06 | SC-06 | 管理员点击「同步索引并生效」成功后横幅消退，原纯明细 `lucy_query` 原样重试返回正确明细数据 |
| DSG-07 | SC-07 | 非管理员角色无同步操作按钮，仅见只读提示 |
| DSG-08 | SC-08 | 真实无表权/列权/`field_not_exposed` 请求仍返回原权限拒绝码，与本条不混淆 |

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：每项保留脱敏 MCP 请求/响应、审计 `trace_id`、零 SQL 证明、WebUI 截图与网络请求记录（验证零静默自动触发）。已证实违约记 FAIL，缺环境或证据记 BLOCKED，逐项全过且清理完成才可登记 PASS。
