# UAT-IMC-11-CLIENT 双语言行数压力与数据对照

| 项 | 记录 |
|---|---|
| 日期／判定 | 2026-12-02，**PASS**，用例 A–G |
| 套件和合同 | `UAT-SUITE-INTEGRATION-MCP-CAP` v1.0-r6／REQ-0119 SC-11 |
| 隔离环境 | 本机 Docker demo `project-lucy:demo`，Lucy 2 CPU／2 GiB，运行提交 `1b2d84f57414471f5b502b885146d0b3cdf4c689`，KTX ready，容器全程零重启、跑后 healthy |
| 数据夹具与身份 | 先用标准 MySQL demo 的 1,000 行跑 A–D，专用栈追加 10,500 行合成订单跑 E–G。真实 `/mcp`，独立 `integration` Agent／`demo_readonly` |
| 客户端 | 从帮助页提取原样执行。Python 3.9.6；OpenJDK 17.0.15 运行、`javac --release 11` 编译，Gson 2.13.2 |
| 复跑与证据 | [跑器](../../../../../../scripts/uat/integration-mcp-client-uat.py) · [复跑命令](../fixtures.md#pythonjava-行数压力通过线) · [业务 SQL](../client-scenarios-oracles.sql) · [压力 SQL](../client-pressure-oracles.sql) · [机器记录](2026-12-02-codex-imc-client-pressure-evidence.json) |

| 用例 | Python | Java | 实测 |
|---|---|---|---|
| A–D 单表／跨表的汇总及明细 | PASS | PASS | 各 4／3／4／3 行。完整有序列、每行宽度、字符串／整数／十进制金额字符串类型、金额精度、行顺序及 `totalRows` 与独立 SQL 对照通过。缺查询形状和无效 Token 均显式失败 |
| E 单次 1,000 行及超限 | PASS | PASS | 单表和跨表均在 10,500 行候选集上实跑。请求 1,000 或 1,500 都实际返回前 1,000 行，逐行与独立 SQL 一致 |
| F 合并 11 个分片 | PASS | PASS | 单表和跨表均为 10×1,000＋500。逐分片和合并结果对照基准，合计 10,500 条有序键逐一匹配，无重行或漏行 |
| G 六路同窗并发 | PASS | PASS | Python／Java 各 3 路，发压 60 秒，排空后墙钟 65.63 秒。每路完成 2 个批次，全部校验通过，零错误、零超时 |

| 语言 | 批次 | 查数次数 | 累计校验行 | 批次端到端 p95 |
|---|---:|---:|---:|---:|
| Python | 6 | 66 | 63,000 | 40.07 秒 |
| Java | 6 | 66 | 63,000 | 40.93 秒 |
| 合计 | 12 | 132 | 126,000 | — |

计时覆盖客户端启动、握手、目录发现与 11 个顺序分片的返回。每种语言在压力窗内完成 3 批单表和 3 批跨表。累计行数含重复测程，独立数据集为 10,500 行。本跑次的 p95 是观测值，容量拒绝及响应体积门禁由 [HP 专项](2026-11-29-kscc-imc-hp.md)验收。
