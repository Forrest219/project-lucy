# UAT-IMC-11-CLIENT Python／Java 真实查数复跑

| 项 | 记录 |
|---|---|
| 日期／判定 | 2026-12-02，**PASS** |
| 能力合同 | REQ-0119 SC-11，明细粒度关联 REQ-0124 |
| 环境 | 本机 Docker demo `project-lucy:demo`，Lucy `0.35.0`，运行提交 `1b2d84f57414`，KTX ready，MySQL 合成数据 `dataforai` |
| 入口与身份 | `/mcp`，独立的 `workloadClass=integration` 测试 Agent，角色 `demo_readonly`。打标后读回复核；验证后删除 Agent 并确认查无，Token 随删除撤销 |
| 语言环境 | Python 3.9.6 标准库；OpenJDK 17.0.15 运行、`javac --release 11` 编译，Gson 2.13.2 |
| 复跑输入 | 从[帮助页](../../../../../user-guide/integration-mcp-python-java.html)提取发布给技术人员的两份代码，读取同一份[请求参数](../../../../../user-guide/integration-mcp-cases.json)。[独立 SQL](../client-scenarios-oracles.sql)直接在 demo MySQL 容器中执行 |

| 场景 | Python | Java | 独立核对结果 |
|---|---|---|---|
| 目录发现 | PASS | PASS | `lucy_catalog` 返回 `demo-mysql` |
| A 单表汇总 | PASS | PASS | 4 行。区域、销售总额及去重订单数逐行匹配 |
| B 单表明细 | PASS | PASS | 3 行。省略业务 `measures`，按 `row_id` 排序。行键、订单号、客户、金额及区域逐行匹配 |
| C 多表汇总 | PASS | PASS | 4 行。`superstore_orders.region = superstore_people.region`，区域、负责人、销售总额及去重订单数逐行匹配 |
| D 多表逐行 | PASS | PASS | 3 行。沿同一关联，显式用订单行键和度量。行键、订单号、负责人和每行金额逐行匹配 |
| 工具失败与鉴权 | PASS | PASS | 缺查询形状时真实 Lucy 返回 HTTP 200 和 `isError=true`，两端均抛错；无效 Token 两端均收到 HTTP 401 |

原 Python 示例在握手通知后中止。原始协议对照得到 `initialize` 200 和会话头，`notifications/initialized` 无 `id` 时返回空的 202。修复后的客户端用同一会话完成四个真实查询。

另用本机协议夹具验证两种客户端的会话恢复和错误解析。HTTP 404 及 JSON-RPC `upstream_session_required` 均只重建一次，然后解析含多个事件和多行 `data:` 的 SSE 响应。容量错误保留 `retryAfterMs=2345`，超大响应返回 `response_too_large`。两类错误均只发出一次工具调用。

本跑次提供程序化查数示例的 Day-0 证据。容量与背压实机压力结论见[既有高压跑次](2026-11-29-kscc-imc-hp.md)。
