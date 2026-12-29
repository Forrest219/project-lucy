# UAT-API-14 · 冻结 R1 原脚本复验及标识对照

候选 C5 `4ae1484091553691f1517444022fc68aa295809b`，镜像 `project-lucy:req0207-4ae148409`。探针提交 `5eec0a2b1451464814c350e9bf6f64b9e1c69a3f`。UTC 2026-12-27 06:04 起，普通 SQLite 栈 lucy0207，独占使用。上一轮 90 秒外层时限及复跑 13/19 见独立的 r1-evidence，原件保留。

## 边界和复现

- 同一专用合成身份，原六工具显式授权，临时独立绑定，预算 off，Owner 正式发布后核对真实 generation、文件摘要、release、receipt、显式 activeBindingId。原测试环境与命令沿用 r1-evidence。先运行 `node --test scripts/uat/api-source-mcp/r1-diagnostics.test.mjs`，4/4 通过。再按上述候选、同卷栈与集成树跑 `node scripts/uat/api-source-mcp/frozen-r1.mjs --run`。
- 两路均启动未改动的 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`，SHA-256 为 `de172dd918a3de56f712c05e073082400d4dcccee11f53e95484386cf42fd0a2`。各自建立新会话。观察器仅保存每次 HTTP 状态、枚举、错误分类和时段。响应逐字返回，原始正文、令牌、异常原文和请求标识均不写入证据。先跑 unique_parallel 对照，仅替换并发组的 JSON-RPC 请求 ID。原始 original 路逐字发出原脚本的请求，作为最终结果。判据完全相同。
- 额外四种缺参请求 06:05:35–36，独立标准会话，发生在 original 并发组首两条响应完成之后。依原脚本 29–50 行顺序，记录于 `r1-shape-1798351536641.json`，单独核对返回的公开枚举是否为完整分段格式，未保存消息。观察器中的 observations 按完成顺序排列，at 为发起时刻，ms 为读取响应所用毫秒。

## 实测差异

- 唯一标识对照约 9.3 秒完成，19 项中 17 项通过。并发 9 个请求均在 4.11 秒内完成，其中 1 个明确容量拒绝，另有 3 个工具错误未匹配枚举。原冒烟只要求找到容量拒绝，不能推断并发全部查询成功。
- 写形原始查询返回 HTTP 200 工具拒绝，原因为 `SQLITE_READONLY_VIOLATION`。服务端 `webui/server/proxy/acl.ts:1055–1071,6600–6610` 按连接返回只读专属枚举。原冒烟 25、683 行只认通用拒绝码集合，rawSqlRejected 失败。
- 四种缺参请求均被拒，公开原因逐一为 `invalid_arguments`。服务端 `webui/server/proxy/mcp-proxy.ts:5340–5343,9586` 截取冒号前的错误码。原冒烟 404–408 行优先取公开字段，33、38、43、48 行要求带工具及细项，runtimeArgumentValidation 失败。
- 原标识路耗时 130.004 秒，完整执行 19 项，13 项通过，6 项失败。本次无 fatal。并发组 9 条同时请求使用相同的 JSON-RPC ID，见原冒烟 227、438–445 行。1 次容量拒绝、1 次正常，7 个 HTTP 200 的 RPC 错误耗时 121.963–121.972 秒，接近代理默认 120 秒硬时限。未匹配的具体码归为 other，无法进一步认定传输实现的失败点。后续限额、查询元数据、参数归一化、读取源定义 4 项均收到明确的工具拒绝 `source_circuit_open`。代理 `webui/server/proxy/mcp-proxy.ts:13831–13837,14536–14545` 会在连接失败后检查并触发熔断。对照路这四项均通过。与两种标识的差异明显相关，当前样本不能唯一归因到协议栈实现。两路 notifications/initialized 还都观测到一条 RPC 错误，原脚本 227、512 行会给它带 id 且未检验返回值。独立客户端正确省略通知 id，常规会话正常。
- 六个工具实际逐项成功，精确匹配、显式 activeBindingId、SQLite 订单结果 [[6]] 与 v1、三项 API 旁路拒绝通过。夹具请求数增量 0。独立正式撤回 generation 2、fileCount 0，摘要、发布号及消费者回执均核对成功。06:07:30 UTC 复原原预算、原绑定数与摘要，续问工具重新出现，待发布清零，工作栈移交集成负责人。

本补验不更改任何原始判据，不将诊断对照计为原脚本通过，也不追认上一轮失败或未执行项。SC-14 冻结 R1 业务链通过，仓库完整 R1 冒烟仍 FAIL。
