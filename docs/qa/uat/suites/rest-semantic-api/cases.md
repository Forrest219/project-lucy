# REQ-0198 · 受治理语义指标 API 验收用例（v1.8 最小充分校准）

依据 [本项 Spec v1.8](../../../../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [套件](suite.md) · [夹具](fixtures.md)。每项均在隔离 Docker `2C/4Gi` `lean` 真实进程执行，保留同一身份与数据下的合法对照与恢复证据。

| 子项与追溯 | 固定条件与变化 | 预期与恢复 |
|---|---|---|
| `C01` · 部署门禁与未启用隔离（SC-07 / A07.1） | 普通默认未启用栈 vs 显式 `split+WAL` 启用栈 vs `LUCY_DATA_API_ENABLED=0` 停用栈 | 未启用与停用时 `/api/v1/data/*` 不可用、管理端拒绝签发 `data_api`／双协议、原 MCP 签发与问数均正常；停用与恢复保留撤销状态不复活 |
| `C02` · 幂等签发、续期与协议隔离（SC-02 / A07.3） | `POST /token-issuances` 同 `Idempotency-Key` 并发提交、异参冲突、重放查询、条件吊销；MCP-only Token 调 REST；REST-only Token 调 `/mcp` | 并发只落 1 行、异参 `409`、重放不出明文、条件吊销成功；MCP-only 调 REST 返回 `403 PROTOCOL_FORBIDDEN`，REST-only 调 `/mcp` 被 `protocol_forbidden` 拒绝；无编辑协议入口 |
| `C03` · OpenAPI 3.1 与目录发现/游标边界（SC-01 / SC-08 / SC-12 / A01.1–01.3） | `GET /api/v1/data/openapi.json`、`GET /api/v1/data/catalog` 分页（`limit=1` 续查第二批）、定向 `source` 字段定义；游标篡改、跨 Token、换条件、吊销后重用 | OpenAPI 3.1 顶层无 `meta` 信封且无 CORS 允许头；授权目录与字段定义仅返回允许范围；篡改/跨条件 `400`、失权 `401/403`、权限变更/逐出 `409`；重新获权首批重查成功 |
| `C04` · 真实 MySQL 精确十进制指标查询与对照（SC-01 / SC-04 / SC-15 / SC-16 / A02.1） | 真实 MySQL `DECIMAL(18,2)` 业务表发布语义源与度量；同权 Token 分别调 `POST /api/v1/data/query` 与 MCP `lucy_query`，并与独立 SQL 对照；另测超域/非精确数值边界 | 指标结果与独立 SQL、同权 MCP 逐分相等（十进制字符串无浮点漂移）；响应含完整 `meta` 且无敏感信息；不可无损表示时 `422` 零行拒绝 |
| `C05` · Fail-closed 契约、过滤与撤权屏障（SC-03 / SC-05 / A01.4 / A03.3） | 发送 SQL 字段、未知字段、`detail`/分页键、缺 `measures`、缺 `require` 过滤、越权源；吊销 Token 与收权后再查、恢复重授后再查 | Schema 阶段 `400 INVALID_QUERY_CONTRACT`、策略/撤权 `403`、上游零执行；补全过滤或重新授权后合法查询立即成功 |
| `C06` · 并发/限流保护与 `mip local` 对照（SC-06 / A08.2） | `2C/4Gi` `lean` 下发送超限 REST 流量与伪造前缀请求，同窗执行纯 MCP 合法查询并记录无压/混压耗时 | 触发 `429` 且含 `Retry-After`；伪造前缀不消耗合法 Token 额度；同期 MCP 零非预期错误且 `mip local` 计时落表；解除压力后双端恢复 |
| `C07` · 审计 D7 分通道与不污染 MCP 监控（SC-09 / A07.4） | 查询 `audit.sqlite` 的 `access_log`、`auth_failure_log` 与调用监控投影 | Data API 鉴权后成功/拒绝记 `channel='data_api'`、`endpoint_id='data-api-http'`，401 记 `auth_failure_log.channel='data_api'`；历史 `NULL` 归 MCP；MCP-only 监控与 `inferred_turns` 排除 `data_api`；无明文泄露 |
| `C08` · WebUI 四路由真实前台 `1920×1080` 验证（SC-02 / A07.2 / E1–E36） | 真实前台 Chrome `1920×1080` 覆盖 `/admin/tokens`、`/admin/tokens/new`、`/admin/agents/:userId/tokens/new`、`/admin/agents/:userId` | `E1–E36` 全部核验落盘至 `docs/reviews/`，浏览器耗时与 API 耗时分列记录；协议徽标、中性「最近访问」、不可修改说明、仅 REST 不展示 MCP 配置均正确 |
| `C09` · Python 薄客户端真连实测（SC-08 / SC-15） | 使用 `examples/data-api-clients/python/lucy_client.py` 真连隔离 Docker 完成 OpenAPI、目录续查、指标查询与错误处理 | 真连成交，精确十进制解析与 `meta` 字段断言通过；单测覆盖客户端退避与错误分支（Java 源码保留交付，真连归可选／CI） |
