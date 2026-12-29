# UAT-API-14 · 冻结 R1 返工复验

2026-12-27 UTC。修复后的原始冒烟 original 19/19 通过，独立会话 unique_parallel 19/19 通过，均逐项核对既有冻结清单的 7/7 requiredChecks。未改 gold 或运行产品。证据限于本轮冻结 R1 功能与协议冒烟，未评独立发布包、readiness、制品交付或其他环境。

## 环境和边界

- 产品候选 C5 为 `4ae1484091553691f1517444022fc68aa295809b`，本机重建镜像 ID `sha256:6acf395cd416af42a72f0a9bc84e765d9aff08df207ae6a6c4878e5551e3a566`。测试补丁 `a2ee04e0ae829348f2f206ea06f67d2ac6271971`。原脚本、专用探针和观察器均按本轮实际文件复算 SHA-256，并逐一匹配通过原件摘要。
- 本机 default 与 orbstack 查询到同一 Docker 引擎，无旧镜像及原项目卷。按 README 重新建立 lucy0207 普通 SQLite 专用栈，指定 api-source-budget 覆盖。确认命名卷新建及 bootstrap 空实例后，旧身份文件在受限目录原地隔离，重新签发专用合成身份，初始化数据库及权限。独立普通身份 MCP 先核对订单数 6、v1 和待发布清单为空。未复用旧卷身份或宣称跨卷验证。
- R1 显式授权原六工具、单表 orders，无 API 授权。临时挂载独立绑定目录，关闭问题预算。Owner 正式发布 generation 1 并核对 committed、摘要、源版本、发布号、消费者回执，再以业务身份走真实 MCP。相同候选镜像对应两个会话，各自建立新握手。原卷绑定和其他身份权限不变。

## 实测

1. 返工首轮 `frozen-r1-1798352887636.json` 保留失败。旧观察器改写了新冒烟自产的唯一请求标识，被新增的回包 ID 校验识别，首次分类映射为 invalid_json。前一轮未排空的并发请求又占用了后续容量。观察器已限定只改写旧脚本重复的方法名，不触碰新脚本自产标识。并发探针改为等待全部请求终止后才判断。旧版 13/19 及唯一编号对照 17/19 见先前的 r1-diagnosis，继续保留。
2. 返工复跑 `frozen-r1-1798352930281.json` 从 06:28:50 至 06:29:49。直接业务验收实际逐一调用六工具，精确工具集、显式 activeBindingId、SQLite v1 及严格结果 [[6]]、三个 API 旁路拒绝均通过。合成上游出站增量 0。
3. 本轮对照及原脚本均自行给每次请求生成独立 ID，匹配响应 ID。通知不带 ID，两个会话 HTTP 202 空响应。每路 31 次 HTTP，每路并发 9 个调用中 8 次成功、1 次符合预期的容量拒绝，无 RPC 错误或后续熔断。对照 7501ms，原脚本 8965ms。当前两路是独立会话复验，旧标识与新标识对照差异见前轮。
4. 原始写形查询必须为真实工具拒绝、无行、原因精确匹配只读枚举，本轮为 SQLITE_READONLY_VIOLATION。四个参数探针必须拒绝且无行。既有分段码仍需精确匹配工具和具体缺项。对于结构化的 invalid_arguments，每个探针在同一会话只补回一个缺项，分别核实查询结果摘要、仅规划标识、源定义元数据和仅元数据时效；四个正控均成功。成功响应夹带拒绝字样、负例返回数据、错误理由不符、正控一并拒绝、通知拒绝及错配 ID 均有模拟反例测试。
5. 冻结清单的 initialize、toolSurface、upstreamSemanticToolsHidden、toolSchemas、freshness、beginQuestion、concurrencyGuardrail 逐一通过，真实服务名核对通过。generation 2 正式撤回，文件数 0、回执及摘要核对通过。06:29:49 普通栈恢复，原卷绑定摘要、预算显式、续问工具和待发布清零全部核实，已移交集成负责人继续验收。

## 复现

在独立工作树使用 README 的普通栈流程。按上文指定 LUCY_0207_CANDIDATE 和 LUCY_SQLITE_DEMO_IMAGE，若测试执行树和候选集成树分离，LUCY_0207_UAT_ROOT 指向候选集成树。执行树提供冒烟脚本及观察器，集成树提供专用测试客户端、Compose 和本地身份文件。完成普通栈及专用身份准备后，在独占窗口执行以下命令。

```sh
node --test scripts/smoke/lucy-r1-mcp-contract-smoke.test.mjs scripts/uat/api-source-mcp/r1-diagnostics.test.mjs scripts/smoke/mcp-contract-profiles/manifests.test.mjs
node scripts/uat/api-source-mcp/frozen-r1.mjs --run
```

单元与模拟验证见 unit.tap，33/33 通过，无跳过。原始 HTTP 正文、异常原文、请求标识与凭据不写入证据。
