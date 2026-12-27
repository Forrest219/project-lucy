# UAT-SUITE-DETAIL-SYNC-GUIDANCE — 纯明细查询同步索引引导与非误导性拒绝回执

| 元数据 | 内容 |
|---|---|
| 需求 | REQ-0212 · [Spec](../../../../specs/lucy-20261218-detail-query-sync-index-guidance-spec.md) · [Plan](../../../../plans/lucy-20261218-detail-query-sync-index-guidance-plan.md) |
| 当前判定 | **NOT RUN**（独立 DSG-R0、DSG-01–08 未单独执行） |
| 合同与授权 | v1.0 已授权开发并合入（[REQ-0212](../../../../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md)）。[S5 收口](../../../../reviews/2026-12-20-req0286-req0212-s5-closure-record.md)仅覆盖与 REQ-0286 联合验证的范围。 |
| 必做面 | MCP · WebUI · strict · Docker lean |
| 性能 | `mip local` · 保留同身份同数据改前/候选 MCP 与 WebUI 交互耗时/调用次数/错误/恢复对照（MCP 与 API 分列）；若 diff 触及共享授权屏障/全局响应提交则升级 `mip linked` |
| cases / fixtures | [cases.md](cases.md) · [fixtures.md](fixtures.md) |

## 联合跑次与独立验收的边界

2026-12-20 [URD 首轮](../upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/report.md)通过 URD-R0、01–04、07，05／06 首轮失败。[第二轮](../upgrade-restart-detail-readiness/runs/2026-12-20-req0286-urd05-06-rerun/report.md)按 D1／D2 裁决复验 05／06 通过。联合跑次验证了重启后的明细拦截、聚合对照、显式同步与重放，回归臂 99/99。

独立套件仍需按[用例](cases.md)冻结 DSG-R0 基线，逐项取证。DSG-01–04 覆盖新表或变更后未同步时的零 SQL、聚合真值、四类拒绝原因和 explain 对照。DSG-05–08 覆盖真实前台分权提示、零自动同步、显式同步后原请求恢复，以及真实表权、列权和字段暴露负控。联合结果不逐项代填。

## 执行顺序

1. **R0 环境与基线冻结**：启动隔离 Docker lean 栈，记录镜像摘要、Git SHA 与初始发布权威基线；准备两类账号（具备语义发布/重建索引权限的管理员账号、无发布权限的普通查看者账号）与至少 1 个受测纯 MCP 业务 Agent。
2. **未同步严格拦截与非误导回执（SC-01～SC-04）**：接入/启用新表或保存 Schema Manifest 后**不点击**「同步索引并生效」，执行纯明细 `lucy_query` 与 `lucy_explain_query`，对照同表带 `measures` 聚合查询；并分别构造 `index_not_synced` / `recovery_pending` / `execution_unconfirmed` / `generation_mismatch` 四类发布权威夹具核验脱敏 `detail_reason`、`recovery={owner:"governance",action:"handoff",phase:"planning",executionStatus:"not_executed"}`、`next_step.retryable:true`（REQ-0236 语义）、`trace_id` 及无 `Access denied` 前缀；另验证 `detail_grain_internal_error` 仍按 `REQ-0235` D2 既有语义（不归入同步引导子码）与穷举 proof reason 映射表。
3. **WebUI 引导与同步后闭环恢复（SC-05～SC-08）**：前台浏览器验证管理员可见发布权威状态横幅与「同步索引并生效」入口（且未点击前零自动触发），非管理员仅见只读提示；点击「同步索引并生效」完成后验证横幅消退、原纯明细 `lucy_query` 原样重试成交，并抽检真实无表权/列权/未暴露字段请求仍保持原权限拒绝语义。

## 用例清单

| 用例 ID | 关联 SC | 验证要点 |
|---|---|---|
| DSG-01 | SC-01 | 未同步索引时纯明细 `lucy_query` 严格 fail-closed 拒绝（零 SQL 下发），同表聚合查询正常成交 |
| DSG-02 | SC-02 | 拒绝回执不含 `Access denied` 前缀，返回结构化 `reason: "field_exposure_unavailable"`、`detail_reason: "index_not_synced"`、`next_step.retryable: true`（顶层若含 `retryable` 同值不矛盾）、`recovery: { owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed" }`、`trace_id`、`feedback.category: "governance"` 与清晰 `repair` |
| DSG-03 | SC-03 | 四类发布权威 `detail_reason`（含 `recovery_pending`）夹具逐项区分，返回中零本地路径、零内部密钥、零未授权对象名；`detail_grain_internal_error` 按 REQ-0235 D2 验证；穷举映射表逐项断言、无映射者保持 `definition_or_generation_unavailable` |
| DSG-04 | SC-04 | `lucy_explain_query` 仅在发布权威未证明时返回一致 `detail_reason` 与 `detailExecutable: false`，`isError` 保持省略；粒度未暴露等其他原因保持既有语义，不附同步引导 |
| DSG-05 | SC-05 | WebUI 启用表/保存 Manifest 后按 `pendingDigest`/当前生效状态展示对应状态横幅与「同步索引并生效」按钮；真实前台浏览器＋分列计时；未点击前零自动 `POST /api/semantic-assets/reindex`；确认后新变更致摘要冲突被拒并提示刷新；无待发布变更/状态读取失败/只读身份不误导 |
| DSG-06 | SC-06 | 管理员点击「同步索引并生效」成功后横幅消退，原纯明细 `lucy_query` 原样重试返回正确明细数据 |
| DSG-07 | SC-07 | 非管理员角色无同步操作按钮，仅见只读提示 |
| DSG-08 | SC-08 | 真实无表权/列权/`field_not_exposed` 请求仍返回原权限拒绝码，与本条不混淆 |

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：每项保留脱敏 MCP 请求/响应、审计 `trace_id`、零 SQL 证明、WebUI 截图与网络请求记录（验证零静默自动触发）。已证实违约记 FAIL，缺环境或证据记 BLOCKED，逐项全过且清理完成才可登记 PASS。
