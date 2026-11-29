# UAT-SUITE-QUERY-BIND-BLAST — 语义 query-bind 与漂移爆炸半径

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-QUERY-BIND-BLAST` |
| 总账 ID | **REQ-0126** |
| 目标 | 验证：维护期 L1／L2 query-bind 预警与 `acknowledgeQueryBindRisk`；加表／加字段不伤旧问询；删表／删字段点杀提醒且不连坐同 Schema 未改路径；join 仅该次失败；并发压测好表不因坏表系统性失败 |
| 合同回链 | Spec／Plan **v1.0／S5**（开发台已收口）· Spec [`lucy-20261128-semantic-query-bind-guard-spec.md`](../../../../specs/lucy-20261128-semantic-query-bind-guard-spec.md) · Plan [`lucy-20261128-semantic-query-bind-guard-plan.md`](../../../../plans/lucy-20261128-semantic-query-bind-guard-plan.md) · 设计 [v0.2](../../../../design/design-2026-11-28-semantic-query-bind-guard.md) |
| 压力档 | **lean**＋真实 `lucy_query` 并发（QB-06）；**不强制** `scale`；观察臂另案；**≠** `target-3m` |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| runs | [wave12](runs/2026-11-28-cursor-qb-wave12.md)＋[wave2-gapclose](runs/2026-11-28-cursor-qb-wave2-gapclose.md)；草稿 [api-mcp](runs/2026-11-28-cursor-qb-api-mcp.md) 已作废 |
| 最近结果 | **PASS**（R0／QB-01～09；开发台 **S5** 已收口；≠ 可上线；**不强制** `scale`） |

## 必做／可选

| 必做 | 可选 |
|---|---|
| UAT-R0、UAT-QB-01～09 | 无 |

## 边界

- **环境**：本机 Docker demo **lean**（或隔离栈）＋纯 MCP `:57881`＋管理 API。压测以 **真实** `lucy_query` 并发为准；**不强制** `scale`；观察臂另案；**禁止** vitest／mock KTX 冒充本套件 PASS。
- **夹具**：同 Schema ≥1 坏表或坏列＋≥3 好表；跑次末须还原（见 fixtures）。
- **Wave 对齐**：QB-07／08／09 为 **Wave 1 收口强制**（确认链＋WebUI＋batch 摘要）；QB-01～02 可 Wave 1 冒烟；QB-03～06（含并发）为 **Wave 2 收口强制**。
- **≠** 可上线；开发台 S5 收口史实见 INDEX；**≠** `target-3m`。
