# REQ-0247 KTX 内部探测列 `__probe__` 泄漏至问数编译路径修复（P1-1）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（事故修复轻量条目）。不是独立产品功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0247` |
| 类型 | 事故修复 |
| 优先级 | P0（`v0.42.0` 生产止血事故修复；不占独立产品 Spec 槽位） |
| 阶段 | S0（轻量事故修复，待现场取证与 KTX 联动定界后决定直接工程补丁或升 Spec） |
| 目标版本 | —（2026-12-14 独立跟踪，不阻断 0.42） |
| 授权边界 | 入池不等于开发授权。未获开发授权前禁止改运行代码 |
| 现场取证 | [REQ-0247 现场取证 Runbook](../../runbooks/req-0247-ktx-probe-leak-forensics.md)（并行进行，不阻塞 REQ-0149／REQ-0208） |

## 来源与背景

2026-12-11 生产运维工单（`Lucy平台问题工单-20261211.md`，P1-1）：

- 现象：用户正常 `lucy_query` 查数返回上游错误 `Column '__probe__' does not exist`。
- 影响面：2026-11-14 至 2026-12-07 累计发生 **81 次**，横跨 5 张以上业务表。
- 代码核验：全量检索 `webui/server/`，Lucy 仓库代码中**不存在** `__probe__` 字符串；该标识符系上游 KTX（当前生产版本 `0.16.0`）内部探测/编译阶段生成的虚拟探测列意外泄漏进入面向用户的 SQL 编译路径。

## 处置策略（两步走）

1. **Step 1 — 现场取证与最小复现（零代码改动）**：从生产审计/KTX 日志抽取 3–5 条触发 `Column '__probe__' does not exist` 的完整 `lucy_query` 入参（含 `measures`/`dimensions`/`filters`/`source`）与对应 KTX 编译 SQL，定位精确触发条件（如无度量查数、空投影或特定过滤组合）。
2. **Step 2 — 联动 KTX 修复 ＋ Lucy 代理侧止血**：
   - **根治**：提交复现用例至 KTX 上游，在 `v0.42.0` 随行升级的 KTX 版本中根除 `__probe__` 泄漏；
   - **Lucy 代理侧兜底（防回归）**：在 `webui/server/proxy/mcp-proxy.ts` 捕获上游 `Column '__probe__' does not exist` 特征错误时，从泛化 `upstream_error` 中剥离为内部编译故障标签（`ktx_internal_probe_leak`），返回可理解的系统重试/降级提示而非将内部列名直接暴露给最终用户，并纳入回归单测。

## 边界

- 不占用 `v0.42.0` 版本列车的独立产品 Spec 容量槽位（`≤ 5` 独立 Spec 红线）；若取证后发现需在 Lucy 侧改动查询协议或编译前重写策略，再升级立项开独立 Spec／Plan。
- 不改 WebUI 导航 IA。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.42.0-scope.md](../../releases/v0.42.0-scope.md)
- 现场工单：`20-现场故障与取证/20261211-ops 问题/Lucy平台问题工单-20261211.md`（P1-1）
