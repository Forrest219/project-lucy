# TQ-22 故障回执和 TQ-20 进程代次

这里只处理内存中的脱敏证据。没有派发、注入、连接目标、修改实例或启动进程的入口。测试以合成时钟和模拟回执执行。真实故障实验仍须另行授权和隔离，成功对照不能关闭历史故障或替代现场 UAT。

## 隔离审计回执

`faults.audit_fault(plan, rows, timeline, monitor)` 一次只核验一个预登记场景。队列耗尽和执行超时必须各自保留结果。调用方先核验隔离环境、授权、证据来源及完整性，再将时间统一换算成同一时基的毫秒值。请求按实际日志全量配对，拒绝漏报重试、代填或凭耗时推断原因。四个输入的具体构造见 test_faults.py 的 audit。

- plan 包含 environment 为 isolated、scenario 为 queue 或 worker、实际 Worker 配置 workerMs、身份摘要 actor、sha、image、预登记请求号 fault、light、recovery。plan、每笔请求、timeline 和探针事件须绑定 runId、attempt、generation、processRunId。
- rows 保留且只允许三笔请求。requestId、route、actor、start、end、deadline、retries、cancelled、client、nginx、app 和 ok 分别来自关联键、身份、时钟、请求链、三层 HTTP 及业务校验。故障与释放后复验均为 /api/admin/audit 且 traceSchema 为数字 1。故障响应保留 ok、error.code、error.retryable 和 Retry-After，归一为 ok、code、retryable 和 retryAfter，并以应用 appCode 交叉验证。客户端、网关、应用都必须是 503，Retry-After 字符串为 3，retryable 为 false。499 和客户端取消单列。两笔成功对照还需独立数据真值校验 truth。并行轻读 /api/admin/audit/status 的 ok 来自 sqlite 和 writeHealth 结构校验。该路由没有原生 ok 字段。
- timeline 按 fault 请求号、同进程和代次提取。queued 为入队，permit 为取得许可，worker 为执行计时起点，expired 为真实期限事件，terminate 为请求终止，settled 为终止完成，helperFreed 为内存许可归还，released 为队列摘除或执行许可释放，responded 为应用响应，cleared 为压力解除并核对 waitingAfter、permitsAfter、helpersAfter 均归零。queueTimeout 对应 AUDIT_QUERY_BUSY，排队至少 3000 ms 且无执行许可或 Worker 阶段，未发生的时刻填空值。仅凭 busy 不能排除内存准入拒绝。workerTimeout 对应 AUDIT_TRACE_READ_TIMEOUT，从 worker 起单独计 workerMs，默认 8000 ms，须有终止、完成和释放证据。helper 在响应前释放，队列许可可能晚于响应，恢复读必须晚于二者。对应 webui/server/admin/audit-inquiry-trace-read.ts、audit-trace-read-worker-client.ts 及 runtime/heavy-work-capacity.ts。
- monitor 是 monitor.evaluate 的四个位置实参。重新检查双入口三探针覆盖故障开始至同身份恢复读完成的整个窗口。并行轻读必须完整落在故障阶段内。一个未知证据不能补成成功。

## 进程归因

`faults.replacement(plan, evidence)` 核验一次替换。输入示例见 test_faults.py 的 process 和 test_planned_drain。plan 和 evidence 绑定旧实例的 runId、attempt、generation、processRunId。old、new 分别从受信回执提取该次运行、代次、进程标识、容器、PID、启动时刻及重启数。term、kill、exit、code、reason 由关联到同一旧进程的父进程及退出日志归一化。kernelOom 为同一启动周期、容器、PID 和启动时间匹配到的内核 OOM 受害者证据，未核实填空值。137 本身不能认定 OOM。confirmed_stall 或 startup_deadline 须与父进程信号、退出码、同容器代次变化对应，仍判非计划失败。只在 change 明确为真、ticket 和目标容器 target 与独立回执相符，且正常排空、无强杀时放行此项。其他身份及开闸条件由总门禁另验。

两函数返回 result、classification、errors。PASS 仅指相应判据成立，FAIL 指已知不符，BLOCKED 指证据不足。unknown 保留归因不明。离线测试命令为 `python3 -I -B scripts/qa/daily/test_faults.py -v`。
