# UAT-IMC-11-CLIENT-H 自助帮助与下载复跑

| 项 | 记录 |
|---|---|
| 日期／判定 | 2026-12-02，**PASS** |
| 套件 | `UAT-SUITE-INTEGRATION-MCP-CAP` v1.0-r7，REQ-0119 SC-11 |
| 环境 | 隔离 Docker demo，2 CPU／2 GiB，基础镜像运行提交 `3ddbb0ead87c9dd73c838e3b444ed533d7bc1cc7`。只读挂载本轮帮助路由和文档，KTX ready，独立 MySQL 及测试 Agent |
| 浏览器 | 前台 Chrome 158.0.8127.89，1440×900 |
| 语言 | Python 3.9.6、OpenJDK 17.0.15，Java 以 `--release 11` 编译，Gson 2.13.2 |

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 341 ms | 16 ms |

计时从系统帮助导航开始，到 §4.6 完整指引链接可见。API 耗时单独记录 `GET /api/help/handbook`。完整指引点击到标题可见 2083 ms，运维入口点击到锚点可见 146 ms。Python、Java、业务参数、分片参数实际下载耗时分别为 37、135、29、277 ms，文件名均匹配。未发布的帮助资源返回 404。[交互证据](../../../../../reviews/2026-12-02-req0119-self-service-help-browser.md)

| 项 | 判定 | 实测 |
|---|---|---|
| 完整指引和运维锚点 | PASS | 正文、样式、运维步骤、下载入口均通过浏览器实测 |
| 运维开通 | PASS | 独立只读角色，临时 Agent 由 interactive 打标为 integration。以当前版本提交并读回确认后再签发 Token |
| 下载代码复跑 | PASS | Python、Java 各跑四个业务场景，返回 4／3／4／3 行 |
| 下载分片样例 | PASS | 两种语言的单表和跨表分别按 4 段合并 1,000 行，金额均为 1459476.0953。行键、订单号、金额和跨表负责人逐行与独立 MySQL 查询一致 |
| 错误对照 | PASS | 把预期行数改为 999，两种客户端均退出并返回 `merged_result_differs_from_expected` |

分片对照直接查询 MySQL 中 `1 <= row_id < 1001` 的未删除订单，按 `row_id` 排序。跨表以 `region` 关联未删除的区域负责人。临时 Agent 已删除。原 A–G 行数压力见[压力跑次](2026-12-02-codex-imc-client-pressure.md)。
