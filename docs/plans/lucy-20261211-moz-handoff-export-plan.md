# REQ-0248 Moz 集成 I1：问数现场源表上下文移交（Handoff Export）Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1-draft** |
| 日期 / 功能编号 | 2026-12-11／**REQ-0248**（P1，目标列车 **`v0.45.0`**，拟待开线授权） |
| 状态 | S0｜v0.1-draft 草案（2026-12-11 起草；终稿未确权；未获开发授权） |
| 授权边界 | **未获开发授权**。起草 Plan ≠ 终稿确权 ≠ 开工授权；未获开发授权前不得修改运行代码 |
| 验收 | Spec `SC-01`–`SC-10`（最小充分夹具档位：`lean`） |
| 关联 | [Spec](../specs/lucy-20261211-moz-handoff-export-spec.md) · [需求正文](../backlog/entries/REQ-0248-moz-handoff-export.md) · 对侧 `project-moz` `SPEC-004` |

## 目标

新增只读 MCP 工具 `lucy_prepare_moz_handoff`，把已通过 ACL 校验的源表坐标、语义层裁剪视图、关联 Wiki 摘要及行级策略键导出为标准 `lucy-to-moz.handoff.v1.json`，供 Moz `dw new --from-lucy` 直接消费，且零凭据、零原始明细行、可审计。

## 开工前置

1. 委托人完成 Spec 评审与终稿确权（S0 → S2）。
2. 与 `project-moz` `SPEC-004` 共同冻结 `lucy-to-moz.handoff.v1` JSON Schema。
3. `v0.41` 核心五道闸与 hezhou 硬门禁收口，不挤占 0.41 主线带宽。
4. 委托人明示 `REQ-0248` 开发授权（S2 → S3）。

## 实施步骤（未开工）

### Task 1：`lucy_prepare_moz_handoff` 工具与 ACL 裁剪 — 映射 `SC-01`／`SC-02`／`SC-03`／`SC-04`

- 文件：`webui/server/proxy/mcp-proxy.ts`（工具注册与路由）、`webui/server/proxy/acl.ts`（工具级 grant）、`webui/server/proxy/audit-trace-span.ts`（审计）。
- 改动：新增只读工具；逐表校验连接与表级 ACL，任一越权 fail-closed；复用 `P0-A / REQ-030-012` 字段裁剪；`wiki_references` 逐篇校验 `allowed_roles`。
- 单测：授权/未授权角色可见性、越权拒绝、字段/Wiki 裁剪。

### Task 2：行权元数据与零凭据载荷 — 映射 `SC-05`／`SC-06`／`SC-07`

- 文件：`webui/server/proxy/mcp-proxy.ts`、语义层读取路径。
- 改动：受 Row Policy 保护表填充 `row_policy_constraints`（仅维度列名与角色标识）；递归凭据键扫描；`lucy-to-moz.handoff.v1` Schema 校验。
- 单测：行权元数据脱敏、凭据扫描、Schema 校验。

### Task 3：审计与快路径预算 — 映射 `SC-08`／`SC-09`／`SC-10`

- 改动：写 `audit.sqlite`（`handoff_id`、操作者、表清单、outcome）；不阻塞 `lucy_query` 慢路径（`p95 <= 500ms`）；不改动既有工具合同。
- 单测：审计落盘、响应预算、既有工具零回归。

## 验收

`SC-01`–`SC-10` 全部通过；定向与回归 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈实测 PASS 及收口记录落盘为准；本条收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 行权谓词值泄露 | 仅输出维度列名与角色标识，绝不输出具体敏感谓词字面值；递归扫描兜底 |
| 导出阻塞在线问数 | 纯只读快路径，有界超时与故障隔离；不触发 Moz 回源 |

## 浏览器验证

不适用：本条仅定义 MCP 只读工具与标准 JSON 导出契约，不改变用户可见 WebUI 表面。
