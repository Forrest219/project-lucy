# REQ-0149 语义执行门禁逃生与 Schema Manifest 度量边界 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1-draft** |
| 日期 / 功能编号 | 2026-12-11／**REQ-0149**（P0，目标列车 **`v0.42.0`**） |
| 状态 | S1｜v0.1-draft 草案（2026-12-11 起草；终稿未确权；未获开发授权） |
| 授权边界 | **未获开发授权**。起草 Plan ≠ 终稿确权 ≠ 开工授权；未获开发授权前不得修改运行代码 |
| 验收 | Spec `SC-01`–`SC-06`（最小充分夹具档位：`lean`） |
| 关联 | [Spec](../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md) · [需求正文](../backlog/entries/REQ-0149-manifest-measures-execution-boundary.md) · [v0.42.0 范围单](../releases/v0.42.0-scope.md) |

## 目标

从源头拦截写入 Schema Manifest 的业务语义字段（D1），并为 `semantic_execution_stale` 门禁补齐只读根因诊断（D2）、reload 验证后联动重核（D3）及带审计留痕的管理员受控逃生恢复（D4），消除生产核心表永久锁死问题。

## 开工前置

1. 委托人完成 Spec 评审与终稿确权（S1 → S2）。
2. 委托人明示 `REQ-0149` 开发授权（S2 → S3）。
3. 建立对应 UAT 套件目录并登记至 `docs/qa/uat/INDEX.md`。
4. **生产现场取证（建议并行）**：在现网 `10.69.95.109` 或同构环境采集 `.ktx-ui/semantic-execution-stale.json` 原始快照与两张锁死表的 YAML 路径，确认是否还存在其他未枚举的 `reasonCode`。

## 实施步骤（未开工）

### Task 1：语义正式发布前置校验拦截 Manifest 业务字段（D1）— 映射 `SC-01`

- 文件：`webui/server/semantic-layer.ts` 及语义发布校验模块（核实既有 `OVERLAY_FIELD_IN_MANIFEST` 常量与复用点）。
- 改动：在语义正式发布前校验链中对 `_schema/<schema>.yaml` 条目检测 `measures`／`segments`／`grain`，命中即阻断并返回统一错误码 `OVERLAY_FIELD_IN_MANIFEST` 与目标 overlay 路径指引。
- 单测：覆盖 `measures`／`segments`／`grain` 三类字段拦截与合法 overlay 放行。

### Task 2：门禁只读诊断状态机与 API（D2）— 映射 `SC-02`

- 文件：`webui/server/semantic-execution-settle.ts`、`webui/server/index.ts`（或既有 Admin 路由模块）。
- 改动：抽取只读状态组装器，关联 `.ktx-ui/semantic-execution-stale.json`、Manifest 违规检测与 KTX 运行时 `config.updatedAt`／digest；暴露 `GET /api/admin/semantic-execution/status`（Admin/Ops 鉴权，脱敏）。
- 单测：覆盖 4 类 `reasonCode` 分类与只读无副作用断言。

### Task 3：Reload 验证通过联动重核（D3）— 映射 `SC-03`

- 文件：`webui/server/admin/mcp-runtime-reload.ts`、`webui/server/semantic-execution-settle.ts`。
- 改动：在 `verification.state === "verified"` 分支挂载受 5s 超时保护的 `retrySemanticExecution` 联动调用；未 verified 严禁清除 stale。
- 单测：验证 verified 自愈、unverified 保持 fail-closed 与超时不拖死 reload。

### Task 4：管理员受控逃生恢复与审计落盘（D4）— 映射 `SC-04`／`SC-05`

- 文件：`webui/server/semantic-execution-settle.ts`、Admin 路由模块、`config_change_log` 审计写入口。
- 改动：新增 `POST /api/admin/semantic-execution/recover`，实现 `reverify` 与 `force_clear`（严格 Admin 鉴权、参数校验、先审计后原子清除）。
- 单测：覆盖 403/400 参数边界、逐源清除隔离、审计写失败回滚。

### Task 5：回归与隔离 Docker `lean` 验证 — 映射 `SC-06`

- 跑全量 `semantic-execution-settle`、`REQ-0148` 相关 vitest；在隔离 Docker `lean` 栈复现 stale → reload 联动恢复与 `force_clear` 审计闭环。

## 验收

`SC-01`–`SC-06` 全部通过；定向 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈实测 PASS 及收口记录落盘为准；本条收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 存量客户已有 Manifest 内含旧字段导致下次发布被拒 | 错误提示明确给出源路径与目标 overlay 迁移路径；只拦截本次提交涉及的脏文件，不破坏未改动文件 |
| Reload 联动重核耗时过长拖慢管理面 reload 响应 | 强制 5s 有界超时，超时仅记录 `lastRetryError` 并保留 stale，不阻断 reload 200 返回 |
| `force_clear` 被误用导致未生效口径泄露到问数面 | 仅限 Admin、必须逐源点名且填 ≥10 字原因、强制写 `config_change_log` 审计账本 |

## 浏览器验证

不适用：本条无 WebUI 页面或导航变更，全部为服务端发布校验与 Admin API 合同。
