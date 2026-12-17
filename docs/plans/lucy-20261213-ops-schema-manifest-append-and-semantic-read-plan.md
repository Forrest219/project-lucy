# Schema Manifest 新增表追加与单表语义只读 MCP Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.2-draft |
| 日期 | 2026-12-17 |
| 稳定 ID | REQ-0264 |
| 目标版本 | v0.44.0（2026-12-17 委托人批准自 v0.43.0 推迟至 v0.44.0） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P0（`v0.44.0` 无头运维 MCP 先行闭环） |
| 状态 | S1｜配对 Spec 草案；2026-12-17 委托人批准自 `v0.43.0` 推迟至 `v0.44.0` 并按主干开发规范（REQ-0275）维护；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 授权边界 | 本次仅获 Spec／Plan 文档维护授权；禁止在取得终稿确权与开发授权前修改运行时代码或执行 UAT |
| 验收 | [Spec](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md) SC-01–SC-12；全部未执行 |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0264-schema-manifest-mcp`、PR 回 `main`）落地 `gov_schema_manifest_apply` 与 `gov_source_semantic_get`，直接复用已 S5.func 的 `P1-90` 后端追加服务与既有控制面 `preview → commit`／幂等／审计底座，与 `lucy_ops_source_import`（`REQ-0161`）和 Wiki MCP（`REQ-0175`）共同组成 `0.44` P0 无头运维闭环。

## 开工前置

1. 配对 Spec 通过终稿确权（S2），并另获委托人运行代码开发授权（S3）。
2. 从最新 `origin/main` 建独立功能工作树与单任务短分支 `feat/req0264-schema-manifest-mcp`（PR 目标 `main`，不创建产品线长分支；`proxy/mcp-proxy.ts` 与 `proxy/acl.ts` 接线按 PR 合并顺序同步基线串行合入）。
3. 最低充分夹具档 `lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用本机已有 Docker named volume，准备含已有 Schema Manifest 与 standalone 文件的专属测试连接夹具。

## 后续实施步骤（开发授权后执行）

| 步骤 | 范围 | 对应验收 |
|---|---|---|
| 1 | 在 `webui/server/ops/control-plane.ts` 与 `ops-tools.ts` 注册 `gov_schema_manifest_apply` 与 `gov_source_semantic_get`（显式声明 `semantic` 域与 `connectionScoped: true`，同步 `admin/mcp-tools.ts` 防清单漂移） | SC-01、SC-02、SC-12 |
| 2 | 实现 `gov_source_semantic_get`（`list` / `detail` / `history` / `diff` 四视图，接入 `fs-safe.ts` 路径围栏、分页与体积截断披露）及单测 | SC-02、SC-03 |
| 3 | 实现 `gov_schema_manifest_apply` 封装 `webui/server/schema-manifest-append.ts`（`P1-90`），接入 `ops-batch.ts`、`ops-locks.ts`、`ops-idempotency.ts`、`ops-audit.ts` 锁内权威复核与 Wave-A 双阶段回执 | SC-04、SC-05、SC-06、SC-07、SC-08 |
| 4 | 补齐纯 MCP 端到端闭环（读取 → 追加新表 → `lucy_ops_source_import` 更新 → 复读）、问数主路径保护与 `REQ-0161 §5.2.1` 写权转换回归测试 | SC-09、SC-10、SC-11 |

## 浏览器验证

不适用：本条为纯 MCP 控制面工具，不修改任何 WebUI 界面或交互（见 Spec「交互合同豁免」）。

## 验收

按配对 Spec SC-01–SC-12 逐项取证：
- **Day-0（第一梯队）**：在 Docker `lean` 上用纯 MCP 完成 `gov_source_semantic_get`（读现状）→ `gov_schema_manifest_apply`（预演 + 提交追加新表 + shadow 告警）→ `lucy_ops_source_import`（更新该新表语义）→ 复读，同时验证未授权/越界拒绝与对照 Explorer 问数成交。
- **完整回归**：覆盖撤权/并发冲突零写入、同键重放/异参拒绝、故障注入诚实终态、审计归因与既有 `P1-90` REST 接口回归。

## 完成定义

- 当前阶段（本轮）：落盘 `REQ-0264` 需求条目、Spec 与配对 Plan，挂入 `v0.44.0-scope.md`，通过文档形态与术语门禁；不改运行代码、不产生 UAT 结果。
- 功能收口阶段（后续授权实施后）：SC-01–SC-12 取得自动化单测与隔离 Docker 纯 MCP 落盘证据后推进至 `S5`。本条收口不表示可上线。

## 风险

| 风险 | 缓解与验收约束 |
|---|---|
| `gov_*` 规范名绕过现有基于 `startsWith("lucy_ops_")` 的控制面分支 | 步骤 1 显式按 `CONTROL_PLANE_TOOLS` 集合判定控制面路由与鉴权，不依赖名称前缀（SC-01、SC-12） |
| 单表 YAML 或 Diff 过大撑爆 MCP 返回或上下文 | `gov_source_semantic_get` 强制 `limit` 分页与字节上限截断，显式返回 `truncated: true`（SC-03） |
| 与主干其他并行 PR 在 `proxy/mcp-proxy.ts` / `proxy/acl.ts` 发生合入冲突 | 工具实现收口在 `webui/server/ops/` 独立模块，Proxy 层仅最小接线并按主干 PR 合并顺序同步基线串行合入 |
