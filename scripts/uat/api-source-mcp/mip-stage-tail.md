# REQ-0207 · PR 纯 MCP 尾样本离线复核

本工具解释单轮关联与拒绝场景的合法业务对照为何落入尾部。沿用 `mip-control.mjs` 的原始样本校验、配对指纹和诊断阈值。它不写基线，不修改题库、预算、判决或发布门禁。

## 复算

在仓库根目录、Node 22 环境执行。A 和 B 为两个独立 PR 跑次目录，各含 `attempts.ndjson`、`runner.json` 和 `sentinel.json`。

```bash
node --test scripts/uat/api-source-mcp/mip-stage-tail.test.mjs
node scripts/uat/api-source-mcp/mip-stage-tail.mjs "$A" "$B"
node scripts/uat/api-source-mcp/mip-stage-tail.mjs "$A" "$B" "$AUDIT_A" "$AUDIT_B" "$KTX_A" "$KTX_B"
```

最后一条命令可省略末两个参数。严格模式因 100 毫秒时差检查失败时，可在脚本名后、A 之前显式加入 `--partial` 查看局部诊断。该模式保留原时间界限，仍要求总数、序号、结束顺序、双向唯一性、尝试次数与根时长全部通过。超界样本列在 `audit.unlinked` 中，涉及旅程的服务与 KTX 耗时整项留空。服务端内部的 `perForwardedQuery` 和 `ktx.matched` 仍用全量服务时间窗独立复核，避免错误移除竞争窗口。`ktx.linkedToClient` 单列三段均可核验的调用数。局部诊断不能覆盖严格失败或哨兵判决。

服务审计由独占的隔离栈生成，按 access_log.id 升序传入 `mip-server-timing.cjs` 的脱敏 JSON 数组。只在发生其他流量前截取。KTX 输入为同容器成功 `sl_query` 的 `tool.end` 事件，每行仅含数字 `time` 与 `durationMs`。原件只在本机读取。输出只含组名、跑次标识、摘要、计数、计时与诊断，不含原始请求、RPC 编号、查询正文或业务数据。

## 如何阅读

- `sequence` 依 `questionStartedAt` 单调时钟列出每组在 340 个样本中的首末启动序号。并发拒绝和合法对照交错启动，不能用文件行号推断执行顺序。拒绝组按 `denial_response` 排位，其他组按 `mcp_journey` 排位。拒绝组的整段旅程耗时只作背景。
- 每组 20 条全正确方可分解。P95 取升序第 19 条并与原判复核。`detail.tail` 列第 18、19、20 条。两组 `delta.rank19` 分别取两边第 19 条后作 B 减 A。不能把各阶段 P95 相加，也不能当成同一条请求的前后变化。计时以毫秒为单位，展示值舍入至 0.001 毫秒。
- 旅程由初始化、通知接收、工具清单、目录、开启问题、查询以及客户端间隙组成。通知只算起止区间，原始 RTT 必须为空。多轮题累计同类调用。`nonQueryMs` 包括间隙，与 `queryRttMs` 相加还原全旅程。
- 缺少服务审计时，服务时长和差值均为空。`querySignedGapMs` 等于客户端查询 RTT 减服务审计根时长。服务在响应发出后收尾，此差允许为负，不能将其当作网络耗时。
- `admission` 是整条根记录。子阶段可能嵌套，不作跨阶段求和。对每次实际转发，用偏移切成派发前、等待响应头、响应头至开始序列化、序列化至根记录收尾四段。`upstreamMs` 用独立的 `upstream_roundtrip_ms` 量至读完响应体。`dispatchRemainderMs` 为派发起始到序列化开始的窗口减去完整上游往返，包含派发准备和回包处理。两个计时器都用本机 `performance.now()`，分别舍入。`ingressMs` 的计时起点早于根记录，不能直接从根时长扣除。
- `ktx` 仅汇总成功匹配的处理器事件，分别给出覆盖与缺失、歧义、不一致计数。`upstreamMinusHandlerMs` 是完整上游往返扣掉 KTX 处理器耗时的差。不能据此拆分 SQL 执行、编译、排队或调度。缺项不补零，组内缺测时不给出该指标的整组分位。

## 跨记录核验

1. `scripts/e2e/lib/mcp-compatibility-client.mjs` 在请求结束后本地创建 UUID；线上 JSON-RPC 序号对每个客户端自 1 计数。`mcp-inquiry-performance-client.mjs` 直接发送通知，通知不占序号。按调用顺序推导实际序号的 SHA-256。不同会话可重复，不能单凭哈希关联。
2. `scripts/e2e/run-mcp-inquiry-performance.mjs` 在旅程结束后填 `startedAtUtc`。用允许样本的该时间减去单调起点和旅程耗时，取中位估算本次跑数的时钟偏移。仅接纳 460 条查询，或额外两条均早于跑次至少 100 毫秒且在线上序号集合外的前置查询。核对服务端结束顺序、实际序号、唯一双向最近结束时间、100 毫秒误差上限、单次尝试、诊断总时长与根记录一致。100 毫秒仅用于识别时序错配，不参与性能判决。无法核验则退出码 2。
3. `webui/server/proxy/mcp-proxy.ts` 的 `forwardToKtxWithSession` 在 `upstream_call` 结束后调用 `readUpstreamBody`，随后才记录 `markUpstreamDone`。`finalizeTracedEntry` 用根记录时长覆盖诊断总时长。源码对应 `audit-trace-span.ts` 和 `timeout-diagnostics.ts` 的单调计时器。
4. 360 次转发按同容器时钟，在 `upstream_call` 开始至 `response_serialize` 开始的闭区间内查找结束事件。窗口两端均不外扩，事件和窗口必须双向唯一。用整数墙钟结束时间减小数耗时反推开始时，允许 2 毫秒独立舍入误差。超界、重复或缺失的事件保持未覆盖。
