# REQ-0248 Moz 集成 I1：问数现场源表上下文移交（Handoff Export）Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.2** |
| 日期 / 功能编号 | 2026-12-22／**REQ-0248**（[P0 前置 I1](../roadmap/lucy-20261229-v050-enterprise-oauth-roadmap.md#scope)，目标列车 **`v0.50.0` 能力测试**，S3 第一波已授权） |
| 架构对齐 | MCP §6.1 · MCP §6.3 · AUTH-06 · AUTH-12 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 状态 | S3｜v0.2 开发授权已获得（2026-12-22 获委托人 Gate G0 批复放行 S3 第一波 `M0 + I0 + I1`，首发引擎 PostgreSQL + Excel/API，见[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)） |
| 授权边界 | **开发授权已获得（2026-12-22 Gate G0 第一波）**。仅限本条 `M0 + I1` 范围于独立 worktree 实施，严禁越权改动未授权的 `REQ-0249` / `REQ-0250` 运行代码 |
| 验收 | Spec `SC-01`–`SC-12`（最低充分夹具档：`lean`，复用既有 named volume，双栈 compose 显式项目名、会话结束 `down` 保留卷，见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)；须执行双态回归：`modules.data_modeling.enabled=false` 零足迹 ＋ `enabled=true` 联调） |
| 关联 | [Spec](../specs/lucy-20261211-moz-handoff-export-spec.md) · [需求正文](../backlog/entries/REQ-0248-moz-handoff-export.md) · [v0.50.0 范围单](../releases/v0.50.0-scope.md) · 对侧 `project-moz` `SPEC-004` |

## 目标

基于 `REQ-0252`（`ToolRegistry`）与 `REQ-0200`（授权门禁顺序一致）底座，在 `modules.data_modeling.enabled=true`（默认 `false`）时按模块门控动态注册只读 MCP 工具 `data_handoff_prepare`（旧别名仅作过渡兼容），把已通过 ACL 校验的源表坐标、语义层裁剪视图、关联 Wiki 摘要及行级策略键导出为标准 `lucy-to-moz.handoff.v1.json`，供外部数据加工与调度服务（首发适配 Moz）消费，且零凭据、零原始明细行、可审计；开关关闭时实现零工具暴露、零路由注册、零配置回归。

## 开工前置

1. ~~委托人完成 Spec 评审与终稿确权（S0 → S2）~~（已于 2026-12-22 完成 S2 独立终审确权，见[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)）。
2. 与对侧 `project-moz` `SPEC-004` / `SPEC-006` 共同冻结 `lucy-to-moz.handoff.v1` JSON Schema 与 `capabilities.v1` 握手契约。
3. 确认 `v0.44.0` `REQ-0252`（`ToolRegistry`）与 `REQ-0200`（授权门禁顺序）基线已就位；本条随 `v0.50.0` 能力测试列车推进，不挤占 `v0.44.0` / `v0.45.0` 主线带宽。
4. 委托人明示 `REQ-0248` 开发授权（S2 → S3）。

## 实施步骤（未开工）

### Task 1：模块门控开关与 `ToolRegistry` 动态注册 — 映射 `SC-11`／`SC-12`

- 文件：`webui/server/modules/data-modeling/`（独立插件模块目录，严禁向核心文件散落供应商硬编码）、`webui/server/mcp/tool-registry.ts`（扩展 `ToolRegistryEntry.conditional` 支持模块门控条件注册）与 `webui/server/mcp/tool-profile.ts`。
- 改动：引入 `modules.data_modeling.enabled`（默认 `false`）及 `capabilities.v1` 握手探测（`GET /spi/capabilities`）；关闭态零工具暴露、零路由注册；开启态握手失败隔离不阻断问数主路径。
- 单测：关闭态零足迹断言、开启态握手成功与超时/失败隔离。

### Task 2：`data_handoff_prepare` 工具与 ACL 裁剪 — 映射 `SC-01`／`SC-02`／`SC-03`／`SC-04`

- 文件：`webui/server/modules/data-modeling/handoff.ts`、`webui/server/proxy/acl.ts`（复用 `checkToolChannelOnly` 对齐 `REQ-0200` 授权顺序）、`webui/server/proxy/audit-trace-span.ts`（审计）。
- 改动：新增只读工具 `data_handoff_prepare`；逐表校验连接与表级 ACL，任一越权 fail-closed；复用 `P0-A / REQ-030-012` 字段裁剪；`wiki_references` 逐篇校验 `allowed_roles`。
- 单测：授权/未授权角色可见性、越权拒绝、字段/Wiki 裁剪。

### Task 3：行权元数据与零凭据载荷 — 映射 `SC-05`／`SC-06`／`SC-07`

- 文件：`webui/server/modules/data-modeling/handoff.ts`、语义层只读视图。
- 改动：受 Row Policy 保护表填充 `row_policy_constraints`（仅维度列名与角色标识）；递归凭据键扫描；`lucy-to-moz.handoff.v1` Schema 校验。
- 单测：行权元数据脱敏、凭据扫描、Schema 校验。

### Task 4：审计与快路径预算 — 映射 `SC-08`／`SC-09`／`SC-10`

- 改动：写 `audit.sqlite`（`handoff_id`、操作者、表清单、outcome）；不阻塞 `data_query_run`（兼容别名 `lucy_query`）慢路径（`p95 <= 500ms`）；不改动既有 `data_catalog_list` / `data_query_run` / `data_schema_get` 合同。
- 单测：审计落盘、响应预算、既有工具零回归。

## 验收

`SC-01`–`SC-12` 全部通过（含关闭态零足迹与开启态联调双态矩阵）；定向与回归 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈双态实测 PASS 及收口记录落盘为准；本条定位为 `v0.50.0` 能力测试，收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 行权谓词值泄露 | 仅输出维度列名与角色标识，绝不输出具体敏感谓词字面值；递归扫描兜底 |
| 增值模块未购买客户感知到残留入口 | `modules.data_modeling.enabled` 默认 `false`，关闭态零工具、零路由、零指令注入 |
| 导出阻塞在线问数 | 纯只读快路径，有界超时与故障隔离；不触发外部服务回源 |

## 浏览器验证

不适用：本条仅定义模块开关、SPI 握手与 MCP 只读工具导出契约，不改变用户可见 WebUI 表面。
