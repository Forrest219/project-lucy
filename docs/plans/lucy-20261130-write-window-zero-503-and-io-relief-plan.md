# 大目录配置写期间 WebUI 零 503 与目录 I/O 降噪 Implementation Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan／**v1.0** |
| 阶段 | S5.func |
| 状态 | S5.func｜v1.2。配对 Spec v1.0（功能合同已收口）；Task 1–5 全部落地；UAT-WWZ 首轮 **PASS WITH FINDINGS**（零 503 三轮；[跑次](../qa/uat/suites/write-window-zero-503/runs/2026-11-30-kscc-wwz-first.md)；[收口](../reviews/2026-11-30-req0132-s5-closure-record.md)）；≠ 可上线 |
| 主 Spec | [`docs/specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md`](../specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md) |
| 授权边界 | **开发授权已获得**（2026-11-30）。仅消除展示快照只读路径 `write_pending` 503 与 I/O 风暴；`PUBLISH_COORDINATOR_BUSY` 与域锁拆分外挂 REQ-0134 |
| 验收 | Spec SC-01–SC-06 |

## 目标

在 3,200 表／200 RLS 夹具、`2C/2Gi` 门禁档下，管理员执行 Role/Agent/语义配置写入期间，展示快照只读路径零 `DISPLAY_SNAPSHOT_BUSY`（`write_pending`）；后台展示快照 I/O 较改造前下降 ≥ 95%；RLS 编译消除 `_schema` 串行 `stat()` 风暴。

## 开工前置

- **Spec 终稿确权已取得**（2026-11-30，v1.0）。
- **开发授权已获得**（2026-11-30，委托人「授权」）——Task 1–5 运行代码实现进行中。
- `target-3m` 夹具可用（REQ-0138 已 S5）。
- 不改 `navigation.ts` 一级／二级菜单。
- `lint:spec-docs` 与 `lint:inventory-stage` 对本 Spec／Plan 形态全绿。

## 任务分解

1. **`display-snapshot.ts` B 类 SWR**：维护 `lastCommittedSnapshot` + `snapshotEpoch`；`write_pending` 时返回 HTTP 200 + 原响应体 + P1-75 v1.4 X3 响应头（`X-Lucy-Display-State: stale` / `X-Lucy-Display-Reason: write_pending`）；冷启动无快照沿用 `200 pending`；`D_max=180s` 超限附 `X-Lucy-Display-Prolonged: 1` 并上报 P1-81。豁免路径（`dryRun`／权限预览／编辑写前首读／在途撤权）走 fresh。验收：SC-01／SC-06。
2. **事件驱动增量快照**：取消 1s `runMetadataPass` 与 30s `runFullDigestPass` 高频轮询；由 `publish-coordinator` 写提交钩子触发脏路径增量摘要；对账失败 → fail-closed 全量回退；低频兜底对账（10 分钟）分片扫描。验收：SC-02／SC-03。
3. **RLS 目录 `catalogEpoch` 缓存**：`row-policy-catalog.ts` 引入进程内单调递增 `catalogEpoch`；同 epoch 命中跳过 `readdir`+`stat()`；`compileScopedRowGrant` 有界并发（默认 8）。验收：SC-04。
4. **双纪元正交事件表**：`catalogEpoch`（目录）× `permissionGeneration`（权限）正交；与 REQ-0133 共用同一语义（0133 未落地时内嵌同构递增事件表，合入时归并）。验收：SC-04（权限写不误杀目录缓存）。
5. **UAT 压测**：`2C/2Gi` 隔离 Docker + `target-3m` 夹具；10 并发展示读 × 写窗（5–12s）；`stability-sentinel --mode=gate` 全绿；SC-01–SC-06 逐项取证。验收：浏览器验证小节。

## 文件地图（预估）

| 文件 | 职责 |
|---|---|
| `webui/server/display-snapshot.ts` | SWR 降级、增量快照、`snapshotEpoch` |
| `webui/server/display-http.ts` | P1-75 响应头注入 |
| `webui/server/proxy/row-policy-catalog.ts` | `catalogEpoch` 缓存 |
| `webui/server/proxy/row-policy.ts` | 有界并发字段目录加载 |
| `webui/src/`（只读页轻提示） | 复用 P1-75 X5 既有提示条 |

## 浏览器验证

- 路由：/admin/overview、/admin/agents、/admin/roles（展示快照只读页）
- 视口：1920×1080
- 状态：E1（写窗展示读 stale + 轻提示）、E2（豁免路径 fresh）、E3（MCP 鉴权对照）
- 证据：
  - **单元／组件**：SWR 状态机、增量对账回退、`catalogEpoch` 缓存命中率、双纪元正交——待实现后登记。
  - **UAT-SUITE-WRITE-WINDOW-ZERO-503**：NOT RUN（需 `target-3m` + `2C/2Gi` 隔离栈）。

## 验收

- Spec SC-01–SC-06 均有可打假证据（单测／接口测／隔离 Docker 压测）。
- 写窗零 `DISPLAY_SNAPSHOT_BUSY` 不冒充 REQ-0134 域锁拆分完成。
- 不得主张 UAT PASS／可上线。

## 完成定义

Spec 终稿确权（已）→ 开发授权（已）→ Task 1–5 → SC 全绿 → 可提请功能合同收口（S5）≠ 可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| SWR 旧快照被误用为编辑数据源 | §2.0 豁免边界冻结；SC-06 显式验证豁免路径走 fresh |
| 增量对账漏检 | SC-02 故障注入（故意漏改一文件 → 对账失败 → 全量回退） |
| 权限写误杀目录缓存 | SC-04 显式断言 `access.yaml` 写仅递增 `permissionGeneration` |
| 写锁挂死逃逸自愈 | SC-02 `D_max=180s` 超限上报 P1-81 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-11-30 | 随 Spec v1.0 终稿确权同步立项；开发授权已获得；Task 1–5 实现进行中。 |
| v1.1 | 2026-11-30 | Task 1–4 实现落地：`display-snapshot.ts` SWR 降级（`write_pending_stale` 模式）、1s/30s 轮询→事件驱动＋10min 兜底、`row-policy-catalog.ts` `catalogEpoch` 缓存、`epoch-counters.ts` 双纪元共享计数器、`display-generation.ts` 按 scope 自动 bump。display-snapshot 68/68＋row-policy 46/46 全绿；`tsc --noEmit` 0 错误。 |
