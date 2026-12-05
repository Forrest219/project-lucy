# Runs

本目录只放全真跑次报告。文件名建议：

- `YYYY-MM-DD-<agent>-div-<engine>-same-table.md`（mysql／hive-sql／doris-internal）
- `YYYY-MM-DD-<agent>-div-inject-ask.md`（kscc／Agent 注入后立刻自然语言问询）
- `YYYY-MM-DD-<agent>-div-sh-selectdb-hive.md`（**SelectDB→Hive** 组合，`DIV-SH-*`）

每份跑次至少写：档位 lean、引擎／路径（含 catalog 名与 `database=hive.<schema>`）、统一协议步骤、零 Lucy 运维声明、数仓侧是否 `REFRESH CATALOG`、`gitSha`、SQL／MCP 判定。禁止写入 Bearer／密码。

`DIV-SH-*` 未跑前不得在 INDEX 主张该组合 PASS；缺 BE／catalog／分区夹具记 BLOCKED，不得用 MySQL 或 Hive 直连顶替。
