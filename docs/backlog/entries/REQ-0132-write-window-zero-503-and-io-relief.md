# REQ-0132：大目录配置写期间 WebUI 零 503 与目录 I/O 降噪

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0132` |
| 类型 | `需求`（控制面读写韧性与 I/O 治理） |
| 优先级 | `P0` |
| 阶段 | `S1`（Spec **v0.3-draft** 已吸收交叉审阅修订；终稿未确权；未获开发授权） |
| 目标版本 | `—`（可调；待排入最近发版列车） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未获委托人另发开发授权前禁止改运行代码 |

## 来源与背景

- 提出日期／来源：2026-11-30／委托人（xingchen）；承接 `REQ-0117`（S5 收口）与 `P1-75` 之后仍遗留的 B 类 `write_pending` 503 与 3,000+ 表 / 200 RLS 表目录 I/O 瓶颈。
- 已核实源码根因：
  - `webui/server/display-snapshot.ts:81,901,1307,1333` 在 B 类 `write_pending` 等待 `1500ms` 后仍返回 503 `DISPLAY_SNAPSHOT_BUSY`，而大目录 `access.yaml` 写入耗时 5–12s，必然导致并发读 503。
  - `display-snapshot.ts:93-94` 每 1s 执行全目录 `stat()`、每 30s 执行全量文件 SHA-256 哈希，3,000+ 表下持续消耗 PVC IOPS。
  - `webui/server/proxy/row-policy-catalog.ts:784-797` 的 `catalogFileSignature` 每次遍历 `_schema/*.yaml` 串行 `stat()`，`compileScopedRowGrant` 对多表串行加载字段目录。

## 期望方向（非实现承诺）

- **合同修订**：相对 P1-75 附录 A，将展示快照只读路径上的 `write_pending` 从 B 类 503 改为 200 + 原响应体不变 + 复用 P1-75 `X-Lucy-Display-State: stale` / `X-Lucy-Display-Reason: write_pending`，并继续受 `D_max=180s` 与 P1-81 假活联动约束（终稿须留附录修订指针）。
- **边界**：展示 SWR ≠ 运行时／MCP 鉴权陈旧，且显式豁免 `dryRun`、权限预览、在途撤权与编辑页写前详情首读；重叠写 `PUBLISH_COORDINATOR_BUSY` 仍归 `REQ-0134`。
- 取消 1s/30s 全目录轮询与全量 SHA-256 哈希，改为写提交事件驱动的脏路径增量更新；增量对账失败则全量回退。
- 将 `catalogEpoch`（目录）与 `permissionGeneration`（权限）正交拆分（事件表与 `REQ-0133` 共用），避免 `access.yaml` 变更误杀 `_schema` 缓存；对 `compileScopedRowGrant` 做有界并发（默认 `concurrency=8`）。

## 受影响画像

- `P1 问数方 ↑`、`P2 治理方 ↑`、`P3 运维方 ↑`（写锁期间展示上一版快照附明确提示，不阻断主路径）。

## 非目标与边界

- 不拆全局 `publish-coordinator` 写锁（归 `REQ-0134`）；不改 KTX；未获开发授权前不改运行代码。

## 关联

- Spec：[docs/specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md](../../specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md)（S1｜v0.3-draft）
- 测试台：[`UAT-SUITE-WRITE-WINDOW-ZERO-503`](../../qa/uat/suites/write-window-zero-503/suite.md)（v0.3，NOT RUN）
- 前序：[REQ-0117](REQ-0117-create-2000-table-roles-webui-503.md) · [P1-75](../../specs/lucy-20261123-interactive-read-resilience-spec.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
