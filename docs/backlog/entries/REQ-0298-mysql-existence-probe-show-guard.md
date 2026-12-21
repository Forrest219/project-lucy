# REQ-0298：MySQL／外部 Catalog 存在性探针经 `ktx sql` 发送 `SHOW CREATE TABLE` 被只读守卫拒绝

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0298` |
| 类型 | `事故修复`（REQ-0293 SC-03 探针通道缺陷） |
| 优先级 | `P1`（待排期；不入既有核心分母） |
| 阶段 | `S0`（未立 Spec，未获开发授权；2026-12-21 由 REQ-0293 SC-03 timeout 补测实跑发现并登记） |
| 目标版本 | `—`（待排期确认） |
| 授权边界 | 仅登记 finding 与入池；**不改运行代码**、不改 KTX 源码；修复须另立 Spec 并通过终稿确权与开发授权 |

## 来源与背景

- 来源：2026-12-21 REQ-0293 SC-03 `timeout` 分支补测期间，在隔离 Docker MySQL 8.0.46 sidecar 上实测发现。
- 事实（B 级实跑，证据见 [`docs/reviews/evidence/2026-12-21-req0293-sc03-unknown/timeout-live-mysql-guard.json`](../../reviews/evidence/2026-12-21-req0293-sc03-unknown/timeout-live-mysql-guard.json) 与 [SC-03 unknown 故障注入报告](../../reviews/2026-12-21-req0293-sc03-unknown-fault-injection.md) §7）：
  - 隔离连接 `req0293-mysql-timeout` 经 `ktx sql` 执行 `SELECT 1 AS ok` → exit 0，正常 JSON（`rowCount=1`）；
  - 同一连接经 `ktx sql` 执行 `SHOW CREATE TABLE dataforai.t_keep` → exit 1，stderr `SQL contains read/write operation: Show`（在到达 MySQL 之前即被 KTX 0.16.0 只读 SQL 守卫拒绝）；
  - 真实探针 `probeObjectExistence`（`mysql-guard`）→ `{"state":"unknown","reason":"probe_error"}`，419ms（**未**折叠为 `missing`）。
- 事实（A 级源码）：KTX 0.16.0 `assets/python/kaelio_ktx-0.16.0-py3-none-any.whl` → `ktx_daemon/sql_analysis.py` 要求只读 SQL 根节点为 `exp.Select`／`exp.Union`，`exp.Show`／`exp.Describe` 在读写节点禁止列表；报错形态 `SQL contains read/write operation: {type}`。
- 既有边界（A 级）：仓库早已确立「`SHOW` 不得再交给 `ktx sql`」——[`docs/specs/lucy-20261111-catalog-scan-read-path-spec.md`](../../specs/lucy-20261111-catalog-scan-read-path-spec.md)（第 89 行附近）与 [`docs/specs/lucy-20261113-external-catalog-column-read-spec.md`](../../specs/lucy-20261113-external-catalog-column-read-spec.md)（第 82 行附近；含 `DESC`／`SHOW` 被 `ktx_daemon/sql_analysis.py` 拒绝的复现记录）。

## 影响

1. REQ-0293 的 MySQL 驱动与外部 Catalog（Doris／SelectDB）存在性探针主查询走 `ktx sql` 发送 `SHOW CREATE TABLE`，在该通道上**恒返回 `unknown(probe_error)`**（安全性成立：不折叠为 `missing`），但 `exists`／`missing`／`permission_denied`／`timeout` 均不可达。
2. MySQL 表是否存在的确定性判定、1146／1044／1142 数字错误码的 stderr 可达性（REQ-0293 Spec §1.3 第 7 项、第 8 项）因此无法取得 B 级证据，相关 SC 保持 `BLOCKED`／`gated`。

## 期望方向（非实现承诺）

- 评估将 MySQL／外部 Catalog 存在性探针改为 mysql2 直连（参考仓库既有通道 `webui/server/metadata-channel.ts`、`webui/server/catalog-show.ts`），不再经 `ktx sql` 发送 `SHOW`；保留既有的 `missing` 二步判定（schema 级权限＋`information_schema` 无对象＋对照探测成功）与文本回退优先级 timeout→permission→missing；不新增写权限、不改变只读边界。
- 修复后按 REQ-0293 SC-03 补齐 MySQL 驱动的 `exists`／`missing`／`permission_denied`／`timeout` 与外部 Catalog 证据。

## 未核实清单

1. 外部 Catalog（Doris／SelectDB 2.1.7）经 mysql2 直连执行 `SHOW CREATE TABLE` 的返回形态、权限与耗时。
2. mysql2 直连时 1044／1142／1146 的 `errno` 映射与「仅对象级授权、同 schema 可见对照表」下的真实错误码。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 发现来源：[REQ-0293 视图与物化视图作为一等可接入源](REQ-0293-view-and-materialized-view-onboarding.md) · [SC-03 unknown 故障注入报告](../../reviews/2026-12-21-req0293-sc03-unknown-fault-injection.md)
- 关联代码：`webui/server/object-existence-probe.ts` · `webui/server/ktx.ts` · `webui/server/metadata-channel.ts` · `webui/server/catalog-show.ts`
