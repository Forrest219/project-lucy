# REQ-0253 指标日常维护职责分授与受控状态变更 — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25（二轮源码级交叉复核闭合） |
| 评审对象 | [REQ-0253 Spec v0.3](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) · [Plan v0.3](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) |
| 基线锚点 | `main @ 2a8feae9` · 上游已定稿 [REQ-0251 v0.2 (S2)](../specs/lucy-20261212-ops-duty-separation-spec.md)（含 `9f724c78` 241 路由分类前置）· [REQ-0252 (S5)](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [REQ-0262 v0.4 (S2)](../specs/lucy-20261212-system-contracts-decodenaming-spec.md) |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项；二轮源码级复核检出的 4 项 Major 均已在 v0.3 闭合） |

## 二轮源码级复核闭合清单（v0.2 → v0.3）

1. **独立站点能力注册表与 MCP `TOOL_REGISTRY` 边界（Major-1 已闭合）**：核验 `webui/server/mcp/tool-registry.ts:634-694` 强制 MCP 工具前缀且被下游作为 MCP 工具全集遍历。v0.3 明确 WebUI-only 指标能力与 `source.metadata` 落在 `REQ-0251` 独立站点端点能力注册表，不污染 MCP `TOOL_REGISTRY`。
2. **跨面共享操作账本物理载体与命名空间对齐（Major-2 已闭合）**：核验 `operationNamespaceForTool()` 在 `main @ 2a8feae9` 为 0 处调用且现存三张操作表均强绑定子域。v0.3 在 `.ktx-ui/audit.sqlite` 冻结跨面共享操作表 `shared_operations`/`shared_operation_plans`，并对齐 `webui/server/security/request-actor.ts:123-127` 将 WebUI 主体命名空间统一为 `account:<account_uid>`（替代 `webui:<account_uid>`，同时明确 `open` 模式落入 `legacy`）。
3. **`metrics.ts` 数据源与 `PUT` 防误清改造契约（Major-3 已闭合）**：核验 `metrics.ts:105-218`/`metric-checks.ts:235-320` 现网直扫磁盘且未排除 `lucy-ops`、`healthCache` 为全局缓存、`PUT` 省略 `binding` 会被 Schema 默认值清空。v0.3 强制 S3 切至 committed source map（`loadSourceMapSnapshot()`）、按 `REQ-0262` 先规范化再排除 `platform-telemetry`/`lucy-ops`、按主体隔离 `healthCache`、区分保留占位与显式解绑并接入 `config_change_log`。
4. **跨进程目录代与恢复协议＋设计态 Q1–Q6（Major-4 已闭合）**：在 `metric-store.ts` 现有单进程 `PendingMoveJournal` 上冻结跨进程合作文件锁 `.ktx-ui/locks/metric-domain-<domain>.lock`、`fsync`、`.ktx-ui/metric-catalog-generation.json` 与 `.corrupt` 受控恢复入口；补齐路径段穿越校验与设计态交互评审 Q1–Q6，并修复本审阅记录中 `REQ-0252` 原错误文件名链接。

## S3 开工硬前置（非 S2 阻塞）

1. 先等待 `REQ-0251`（含 `admins.yaml` `duty_policy`、站点端点能力注册表与 241 路由分类）与 `REQ-0262` Wave P0 落地，并创建 `audit.sqlite` `shared_operations`/`shared_operation_plans` 底座。
2. 补齐 `publicAdminView`/`ownerAdminView` 暴露只读 `accountUid`，并在激活 `enforced` 写面前取得三处局部故障注入与跨进程并发验证证据。
