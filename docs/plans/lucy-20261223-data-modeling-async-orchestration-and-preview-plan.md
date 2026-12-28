# REQ-0306 数据加工与调度增值模块 I4：异步建模编排闭环与样本预演 Plan

| 元数据 | 内容 |
|---|---|
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [REQ-0306 Spec](../specs/lucy-20261223-data-modeling-async-orchestration-and-preview-spec.md) |
| 文档类型 / 版本 | 分阶段实施计划／**v0.2** |
| 日期 / 功能编号 | 2026-12-23／**REQ-0306**（P1，目标列车 **`v0.50.0` 能力测试**，S3 开发授权已获得） |
| 架构对齐 | MCP §2.2 · MCP §6.1 · MCP §6.3 · AUTH-06 · AUTH-12 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 状态 | S3｜v0.2 开发授权已获得（2026-12-23 独立终审通过，[终审报告](../reviews/2026-12-23-req0306-moz-spec007-s2-final-review.md)；2026-12-23 委托人明示授权启动开发） |
| 授权边界 | **开发授权已获得（2026-12-23）**。仅限在独立分支实施 `REQ-0306` 功能合同，≠ 功能合同收口，≠ 可上线 |
| 验收 | Spec `SC-01`–`SC-12`（最低充分夹具档：`lean`，复用既有 named volume，双栈 compose 显式项目名 `-p lucy-modeling-uat`、会话结束 `down` 保留卷，见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)；须执行双态回归：`enabled=false` 零足迹 ＋ `enabled=true` 联调） |
| 关联 | [Spec](../specs/lucy-20261223-data-modeling-async-orchestration-and-preview-spec.md) · [需求正文](../backlog/entries/REQ-0306-data-modeling-async-orchestration-and-preview.md) · [终审报告](../reviews/2026-12-23-req0306-moz-spec007-s2-final-review.md) · [v0.50.0 范围单](../releases/v0.50.0-scope.md) · 对侧 `project-moz` `SPEC-007` |

## 2026-12-27 S3 候选约定

委托人批准按[并行计划](../roadmap/lucy-20261227-lucy-moz-integration-taskboard.md)执行。下文原基线条件在本轮 S3 允许以 Lucy #255 和 Moz #17（含 v0.11 与 SPEC-006）叠加对应修复开展开发联调。合入前仍复查双方 main、前置依赖和独立验收。见[候选证据与未评项](../reviews/2026-12-27-lucy-moz-s3.md)。

- SC-02/03 同一次操作各跳共用 2 秒预算。异步投递回执必须绑定原交接编号与有效任务编号。错配不得报送达或污染其他产品的缓存。
- SC-03 读到待确认的 draft 时，交接、产品直查和缓存命中均返回 `awaiting_confirmation` 与允许列出的 `missing_fields` 字段名，指引补卡并继续原任务，不回传卡值。旧端未提供这些可选字段时仍支持已知状态。
- SC-04 样本必须绑定请求产品、版本、时间、预演与审批标记，且通过适用行权和防泄漏检查。缺项或相互矛盾时拒绝样本，不补造引擎结果。
- SC-04 受保护产品的行权检查必须为 `PASS`。防泄漏检查 `zero_leak` 默认亦须为 `PASS`，只有受信引擎核实本次构建不适用、显式返回 `gate_summary.zero_leak_required=false` 且状态为 `SKIPPED` 时可接受该项跳过。未知适用性、仅缺配置、未核证缓存均不能证明不适用。旧非保护产品保留显式 `SKIPPED` 兼容；任何产品的必检项均不得跳过。

## 目标

在 `modules.data_modeling.enabled=true`（默认 `false`）时，通过中性 SPI 客户端与 `REQ-0252` 单一 `ToolRegistry` 条件注册两项纯只读 MCP 工具（`data_modeling_status`、`data_modeling_preview`），并向 `data_handoff_prepare` 增加向后兼容的可选 `submit_async` 异步投递能力，对接对侧异步建模 Worker（参考实现：Moz `SPEC-007`），闭合「对话发起建表 → 脱敏样本预演 → 管理员审批上线 → 定时刷新 → 回流问数」全链路体验，同时严守关闭态零暴露、快慢路径隔离、不扣问询预算与零代号红线。

## 开工前置

1. 本条 Spec/Plan 与对侧 `project-moz` `SPEC-007` 已完成 S2 独立终审确权（[终审报告](../reviews/2026-12-23-req0306-moz-spec007-s2-final-review.md)）。
2. 冻结 `preview.v1.schema.json` 与 `handoff-intake.v1.schema.json` 中性 JSON Schema。
3. 确认 Wave 2（PR #193，`REQ-0249` / `REQ-0250` 含 `freshness-cache.ts` 与 `staging-routes.ts`）与对侧 `project-moz` `SPEC-006` + `v0.11`（`dw/preview.py`、`dw/registry.py`）均已合入基线分支，S3 开发分支基于合入后基线切出。
4. 获委托人明示 `REQ-0306` 开发授权（S2 → S3）。

## 实施步骤（开发中）

### Task 1：中性 Schema 冻结与 `ToolRegistry` 条件注册 — 映射 `SC-01`／`SC-02`／`SC-05`／`SC-11`

- 文件：`webui/server/modules/data-modeling/schemas/preview.v1.schema.json`、`handoff-intake.v1.schema.json`、`webui/server/mcp/tool-registry.ts`、`webui/server/mcp/tool-profile.ts`、`webui/server/proxy/acl.ts`。
- 改动：在 `TOOL_REGISTRY` 条件注册 `data_modeling_status`（`cap.data.modeling.status.get` / `op.data.modeling.status.get`）与 `data_modeling_preview`（`cap.data.modeling.preview.get` / `op.data.modeling.preview.get`），均设 `conditional: "data_modeling_flag"`、`toolClass: "Meta"`、`budgetTier: "none"`、`accessGrade: "prepare"`、`legacyAliases: []`，默认不授给存量只读、`lucy_admin` 模板或 `*`；在 `data_handoff_prepare.paramWhitelistMap` 增补 `submit_async: ["submitAsync"]`；按 `REQ-0200` 接通 `checkToolChannelOnly`；同步更新 `req0252-tool-registry-step-a.test.ts` 双态计数断言。
- 单测：关闭态零暴露、未授权非法参前置拒绝、能力不支持 fail-closed。

### Task 2：只读进度与脱敏样本预览 SPI 封装 — 映射 `SC-03`／`SC-04`／`SC-08`／`SC-09`／`SC-10`／`SC-12`

- 文件：`webui/server/modules/data-modeling/orchestration.ts`（新增）、`webui/server/proxy/mcp-proxy.ts`。
- 改动：实现 `executeDataModelingStatus`（`product_id` 优先读 Wave 2 `freshness-cache.ts` 本地缓存并支持有界超时 `<= 2000ms` 探测 `/spi/products/<id>/status`；仅传 `handoff_id` 时探测 `GET /spi/handoffs/<handoff_id>`；对可选 `gate_summary` 做向后兼容降级）与 `executeDataModelingPreview`（调用 `GET /spi/products/<id>/preview?limit=<n>`，`limit <= 50` 硬上限、递归凭据键扫描、`preview_only: true` + `publish_approval_required: true` + 行权上游 `row_policy_protected: true` 告警、`audit.sqlite` 留痕）；严禁暴露任何绕过人工审批的激活端点。
- 单测：超时降级、凭据拦截、行数硬上限、预算零消耗、审计落盘、去代号扫描。

### Task 3：`data_handoff_prepare` 可选异步投递扩展 — 映射 `SC-06`／`SC-07`／`SC-10`

- 文件：`webui/server/modules/data-modeling/handoff.ts`。
- 改动：为 `data_handoff_prepare` 增加可选 `submit_async`（默认 `false`）；开启时在生成合法零凭据 `handoff.v1.json` 后以 `Idempotency-Key` 投递 `POST /spi/handoffs`，超时或对端不可达时安全降级为 `degraded_local_only` 并照常返回交接包载荷。
- 单测：默认向后兼容、幂等投递成功、重复投递 `duplicate`、对端宕机降级不丢单。

## 验收

`SC-01`–`SC-12` 全部通过（含 `enabled=false` 零足迹与 `enabled=true` 双态矩阵）；`tsc --noEmit` 与 vitest 回归全绿；`lint:spec-docs`、`lint:spec` 与跨仓 `SPEC-007` 互验通过。

## 完成定义

功能合同收口（S5）以隔离 Docker `lean` 双栈实测 PASS 及收口记录落盘为准；本条定位为 `v0.50.0` 能力测试，收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 样本预览泄漏未脱敏敏感数据或凭据 | 强制 `limit <= 50`、对侧沙箱脱敏截断 + Lucy 侧递归凭据键扫描双道闸 |
| 对话中误触发自动上线绕过治理审批 | 仅暴露纯只读 `status` / `preview` 工具，强制 `publish_approval_required: true`，最终放行权仍归发布工作台防洗白硬门闩 |
| 异步投递超时拖慢在线问数 | `<= 2000ms` 有界超时，失败降级 `degraded_local_only` 并照常返回交接包，不扣问询预算 |

## 浏览器验证

不适用：本条仅定义可选增值模块的纯只读 MCP 工具与 SPI 异步投递契约，不改变用户可见 WebUI 表面。
