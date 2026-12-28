# REQ-0207 · UAT-API-14 冻结 R1 补验

**SC-14 要求的冻结 R1 业务链已实跑通过。原仓库的完整 R1 冒烟失败。** 以下两项分别判定，完整冒烟仍需跟进。

## 环境及操作

- 2026-12-27，时间均为 UTC。C5 为 `4ae1484091553691f1517444022fc68aa295809b`，本机 `project-lucy:req0207-4ae148409`，镜像 ID `sha256:cdb93b936e97751492c5c35765de19163394d8bdf108bbd7100f253fb04a2ecc`。使用专用 lucy0207 普通 SQLite 栈及本机合成 HTTPS 夹具。
- 原始冒烟 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 的 SHA-256 为 `de172dd918a3de56f712c05e073082400d4dcccee11f53e95484386cf42fd0a2`，gold 文件 `scripts/smoke/mcp-contract-profiles/manifests.mjs` 为 `a37de74b9d410c2f55b6f07d4d5de1088f888043c1bf6a0742aca6cf1b8457a9`。二者在执行和集成树逐一核对一致。没有更改原脚本、gold、产品代码或现有角色权限。
- 复现前准备上述专用候选及普通栈，使用原 UAT 客户端预置的 api_db 及订单表真值 6，确认显式预算模式、无待发布文件、无现有绑定，并独占测试窗口。用环境变量 LUCY_SQLITE_DEMO_IMAGE 与 LUCY_0207_CANDIDATE 指定上述候选，用 LUCY_0207_UAT_ROOT 指定集成工作树，运行 `node scripts/uat/api-source-mcp/frozen-r1.mjs --run`。脚本从原测试客户端获取专用身份，禁止复制凭证。
- 只调整单独新建的 apir1frozen，显式授权原六工具、api_db.main.orders 及全行，无 API 资产权限。临时挂载独立绑定目录且关闭问题预算，Owner 通过 /api/diff 和 /api/semantic-assets/reindex 正式发布，仅一个文件。核对 generation 1、committed、文件数及 SHA-256、sourceMapVersion、真实发布号和消费者 receipt，再用 legacy 头验收。API 功能仍在同栈为其他获授权角色运行，冻结角色未获任何额外工具。

## 观察与限制

1. 首轮 05:45:55–05:49:04，见 `frozen-r1-1798350355976.json`。精确工具集合、显式 activeBindingId、数据库 v1 原题及拒绝均通过。原脚本进程触发外层 90 秒时限，没有完整结果。独立目录清空后已正式提交 generation 2，脚本误按空字符串摘要和非空源版本判断，报 generation 失败。实际空集用 `sha256("[]")` 和空版本，见 `webui/server/proxy/caliber-binding-registry.ts:456–459`。原卷、预算和待发布清单恢复已通过。
2. 补跑 05:49:56–05:53:18，见 `frozen-r1-1798350596037.json`。外层时限改为 240 秒，改进匿名管道读取与空集校验。成功初始化，服务名 semantic-mcp-gateway，精确六项。显式绑定触发后 turnId 存在且 activeBindingId 正确。直调新 API、旧查询和旧定义访问 API 均拒绝，无行、无核对块。统计区间内上游请求增量 0。
3. 同轮独立标准会话 05:51:39–05:51:45，见 `r1-direct-1798350699021.json`。实际逐项核对 catalog 只见授权对象、read_source 含订单数、explain 仅规划、freshness 仅元数据、begin 激活该绑定、query 返回 v1 且 rows 严格等于 [[6]]，6/6。上游增量 0。该只读补充会话与原冒烟等待区间重叠，未改变权限或配置。合成身份按时间的审计在 `r1-audit-1798350919.json`，较早快照也保留。
4. 未修改的原脚本退出码 1，19 项仅 13 项通过，含冻结清单要求的 7 项。并发探针 9 个请求中 1 个正常、1 个容量拒绝、7 个约 121–122 秒后审计为 error。脚本只断言至少一条容量拒绝，因此该项为 pass。并发请求均复用同一 JSON-RPC 标识，见原脚本 224–231、428–447 行及审计 reused_id；未做单变量实验，不能归因。后续原始查询拒绝探针在审计为 denied，但 rawSqlRejected 未通过。脚本 fatal，runtimeArgumentValidation、queryArgumentNormalization、limitCapped、readSourceMetadata、lucyMetadata 缺有效判定，脚本保留 fail。没有留存未脱敏报错和响应正文，无法从当前证据判定 fatal 原因。
5. 补跑结束第一次撤回未完成，恢复原栈核对出唯一临时文件删除待发布。独立清理首次在基线阶段未完成，未切换容器，见 `r1-cleanup-1798350861158.json`。随后只对专用目录按原文件摘要及 pendingDigest 核准这一条删除并正式提交，经 generation 2、fileCount 0、空集摘要、空版本、发布号和 receipt 核对，05:56:11 原栈恢复成功。原绑定数和摘要不变、预算默认开启、自动逃生 0、续问工具出现、待发布清零，见 `r1-cleanup-1798350886749.json`。专用合成身份保留于本地测试卷，未变更其他身份。
