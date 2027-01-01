# REQ-0397 验收夹具

[套件](suite.md) · [用例](cases.md) · [运行基线](../../scale-baseline.md)

使用 `deploy/compose/docker-compose.demo.yml` 和 `deploy/compose/docker-compose.customer-stability.yml`，项目名 `lucy-req0397-base` 与 `lucy-req0397-cand*`，独立具名卷和临时管理台账号。先核实 `NanoCpus=2000000000`、`Memory=4294967296`。仅修改该项目隔离审计库的 `fixture397` 样本，重跑复用同卷并清理前轮专属行。结束按相同 Compose 文件与项目名 `down`，保留具名卷。

### 独立预期清单

按小时对齐的 24 小时窗口，固定 50 条一页。在快照生成前声明以下清单，禁止拿被测接口输出反推期望。除指定外均为同一用户的 MCP 成功业务调用。

| 记录 | 值及相对位置 | 归属 |
|---|---|---|
| 397001 | 精确起点，lucy_query | data_query_run |
| 397002–397104 | 同一毫秒，奇数 lucy_query、偶数 data_query_run | data_query_run |
| 397105 | 窗内较晚调用，lucy_query。另建同号独立 bad_token 事件 | 仅调用进入 data_query_run |
| 397106、397107 | 早于起点 1 ms、晚于终点 | 排除 |
| 397108、397109、397110 | 同名 REST、eval_mark 且表名命中 probe-397、tools/list | 排除 |
| 397111、397112 | 未映射原名 fixture397_unknown 的 MCP 与同名 REST | record 仅 397111 |
| 397113、397114 | lucy_read_source 与 lucy_freshness | data_schema_get 按 397114、397113 排列 |
| 397115 | 排行生成后补写，时间戳精确等于该次 until | 原快照排除，重查纳入 |

查询能力三页独立真值依次为 397105→397056、397055→397006、397005→397001，合计 105 条，按时间及 ID 双降序。失效样例清理 397003，原快照不得继续作为有效集合返回。
