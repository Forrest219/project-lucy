# REQ-0327 双入口探针与异常窗口

适用于 TQ-19、TQ-20 的采样和证据配对。模块没有 CLI、定时器、SSH 或持久化权限。导入和 evaluate 不联网。仅在另行授权后由可信执行器调用 sample。外部观察器固定访问 https://lucy.cauchyworks.com:8443，主机观察器固定访问 http://127.0.0.1:5174，均为 GET /api/livez、/api/readyz、/api/health。保留 TLS 校验，禁用代理、curlrc、跳转和重试。无需登录凭据。

## 输入

- `plan` 由可信执行器提供。runId 为 1 至 80 个 ASCII 字母、数字、下划线或连字符，attempt 为正整数，rounds 为 1 至 5400，startMs 为首轮 UTC 毫秒时间戳，sha、image 分别为完整小写十六进制 40、64 位。轮序号从 0 开始，每轮 1000 ms。采样计划事先冻结，不能截短为实际收到的轮数。
- 变更时额外提供 `plan.change`，含 oldSha、oldImage、oldDirty 布尔值及按轮计的 start、stopped、started、opened。切换前至少 30 秒，开闸后至少 60 秒。事件边界由独立采集回执确定，不能依探针结果移动。单次评价允许一次计划替换，回退另成窗并保留候选失败。观察器持续运行至业务完成及末次恢复后 60 秒，跨段仍须核对连续性。超出已排期窗口或业务恢复未知时上层不得签通过。
- `sample(plan, entry, authorize, *, on_gap=None)` 返回该入口的样本列表。entry 取 public 或 direct。外层先验授权范围、主机、时窗、时钟同步误差及启动标识，逐笔线程安全回调 `authorize(plan, entry, cycle, probe)` 必须返回布尔 True 才会发出请求。每探针最多两笔在途，超时 1800 ms，允许迟发 250 ms。缺样回调 on_gap 接收基础键及 gap 枚举，执行器须持久化超额、迟发、拒绝和采集异常。没有回调时缺样仍阻断。测试专用 fetch、clock、pool_factory 可注入模拟实现。
- `samples` 是双端列表合并。基础键含 runId、attempt、entry、cycle、probe、requestId。样本另含 atMs、deadlineMs、monoMs、lagMs、ms，依次为 UTC 开始及截止、观察器本地单调开始、相对计划迟发、实际耗时。http 为状态码，传输失败时为空且 error 取 connect、timeout、tls 或 transport。ok、sha、dirty、reason 由严格 JSON 解析获得，禁止把调用者填写的成功断言当实测。livez 只要求 ok 为真，其他路由还要求 data.status 为 ok、ktxRuntime.ready 为真、gitSha 及 gitDirty 完全一致。
- `nginx` 是 public 每笔独立提取的 {requestId, http} 列表。标记由 `request_id(plan, entry, cycle, probe)` 生成，出现在请求查询参数 qa_check。保留原网关及上游状态供日志专项验收。超时与网关 499 分列。
- `events` 每轮一条，含 runId、attempt、cycle、container、processRunId、mcpRunId、generation、image、sha、dirty、restarts、oom、requests。四项实例标识为与 runId 相同字符规则的非空字符串，restarts 为非负整数，oom 为布尔值。requests 将本轮标记映射到应用 HTTP 码。用 Fastify incoming request 的 qa_check 取得 reqId，在同一 processRunId 内核对访问日志。Fastify 内部编号不能直接充当标记。成功 livez 可静默，其他成功及 readyz 503 必须有应用记录。转换前必须拒绝重号和缺失来源，禁止按邻近时间猜配。零实例轮只提供基础 runId、attempt、cycle、running 为 false 和空 requests，直连 connect 另计计划中断。
- 可选 `maintenance` 只能来自切换前登记的排空规则，含 reason 为 draining、轮区间 [start,end)、允许的 readyz 标记列表 ids 和正整数上限 limit。仅同身份、同原因、同应用与入口回执的 503 可列为受控，依然记作异常窗口。其他 5xx 均失败。

## 输出

`evaluate(plan, samples, nginx, events, maintenance=None)` 返回可序列化摘要。合法计划回显 runId、attempt、sha、image、rounds，generation 是末次可核验的字符串代次。非法计划返回 BLOCKED 与空值或零，不能参与签发。result 取 PASS、FAIL 或 BLOCKED，errors 为去重后的原因列表。已知失败优先于缺证。matched 是完成证据关联的请求数，通过须等于 rounds × 6。maxMs 取最大客户端耗时。counts 为稀疏整数表，客户端按状态字符串或传输错误枚举，网关以 nginx- 加状态，planned-disconnect 是 connect 的子集。controlled 为符合登记的排空拒绝数。windows 以 [首次异常轮,首次三探针双端恢复轮) 表示，末次未恢复时右端为空。recovered 仅表示末轮探针恢复，不能消除首败，也不能代替用户业务恢复时间。

签发前另核对授权、真实入口前台登录及版本 DOM、日志证据完整性、宿主与进程事件、业务及 MCP 复验。该模块不自行签名、放行变更或归因历史故障。离线模拟仅运行 `python3 -I -B scripts/qa/daily/test_monitor.py -v`。
