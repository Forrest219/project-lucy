# REQ-0198 · 受治理语义指标 API 夹具与对照（v1.8 最小充分校准）

按[资源与夹具选型](../../scale-baseline.md#new-contracts)与 2027-01-01 委托人校准口径，本套件全部功能收口用例统一运行于隔离 Docker **`2C/4Gi`、`lean` 档**（显式 `split+WAL`），自建最小真实业务夹具，不依赖 `target-3m` 或历史 `2C/2Gi` 档。

## 1. 隔离 Docker 运行底座

- **容器配额**：`docker inspect --format '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}'` 为 `2000000000 4294967296`（`2C/4Gi`）。
- **两套对照模式**：
  - **未启用对照**：普通默认 demo（未开启 `split+WAL`），验证 REST 入口不可用、管理端拒绝签发 `data_api`、既有 MCP 正常。
  - **正式启用栈**：显式 `split+WAL`（`LUCY_PROCESS_TOPOLOGY=split`、`LUCY_ACCESS_STORE_MODE=wal`、`LUCY_ACCESS_WAL_WRITE_AUTHORITY=1`、`LUCY_ACCESS_WAL_ALL_WRITE_AUTHORITY=1`），使用独立 Compose 项目名与独立卷，测后 `down` 保留卷。

## 2. 最小真实业务夹具（MySQL `DECIMAL(18,2)` + 语义发布）

在 demo MySQL 业务库建立最小受控收款/退款事实表（例如 `req0198_daily_ledger`，含 `biz_date DATE`、`region VARCHAR`、`channel VARCHAR`、`gross_amount DECIMAL(18,2)`、`refund_amount DECIMAL(18,2)`、`net_amount DECIMAL(18,2)`），写入精确到分的确定性样本（含小数 `.30`/`.20`/`.10`、负值与零值，覆盖多连接或多语义源以便测试 `limit=1` 第二批目录续查），并通过 Lucy 语义发布接口正式发布为已激活语义源与度量。

- **独立 SQL 真值**：直接对 MySQL 执行同谓词 `SUM(net_amount)` 聚合 SQL，作为与 `POST /api/v1/data/query` 及同权 MCP `lucy_query` 逐分对照的真值基线。
- **身份矩阵**：在真实管理面创建最小身份组合——`mcp_only` Token、`data_api_only` Token、`dual_protocol`（`mcp` + `data_api`）Token、无目标源权限受限身份、以及用于并发/限流和吊销恢复的临时 Token。

## 3. 迁出至 Release Gate / 客户端示例单测的夹具

- `target-3m` 完整生产规模卷（用于 `SC-06` 10 分钟混压与整套 `UAT-MIP`）：归版本候选 Release Gate 复用。
- Moz S-005 外部封存控制账与 1 分钱漂移对账矩阵：由随附客户端示例单测覆盖，不作为服务端夹具门禁。
