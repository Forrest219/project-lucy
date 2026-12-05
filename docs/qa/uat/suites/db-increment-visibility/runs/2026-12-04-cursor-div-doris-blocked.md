# DIV Doris／SelectDB same-table — 2026-12-04 **BLOCKED**

| 键 | 值 |
|---|---|
| 套件 | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 引擎臂 | Doris FE/BE（SelectDB 镜像 `selectdb/doris.fe-ubuntu:2.1.7`／`doris.be-ubuntu:2.1.7`） |
| 档位 | lean |
| FE | `lucy-uat-doris-fe`；宿主 MySQL `127.0.0.1:19030`（可 `SELECT 1`） |
| BE | `lucy-uat-doris-be` |

## 阻断根因

1. 镜像已拉取并起容器；FE SQL 口可用。
2. `CREATE TABLE … replication_num=1` 失败：`available backend num is 0`。
3. `SHOW BACKENDS`：BE `Alive=false`；Entrypoint 日志含 `Please set vm.max_map_count to be 2000000`、`Please disable swap memory`、`SocketTimeoutException: connect timed out`。
4. 已对 Docker VM 执行 `vm.max_map_count=2000000` 并重启 BE，仍未 Alive。

**判定**：本臂 **BLOCKED**（引擎未就绪，非 Lucy 问数失败）。不冒充 MCP PASS。不拖住 MySQL／Hive SQL 结论。

## 未执行

- Doris `bootstrap`／`inject-nov` 行造数
- Lucy 连 FE 的 MCP 同表协议
