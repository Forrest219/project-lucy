# R2-W5／T07 · 2s 下游截断与 SSE 长订阅 · 主会话 CR1

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2-W5 |
| TB | TB-171-D（T07 向 G-171-FENCE 推进；本轮非整项闭合） |
| 合同 | Spec §3 Step 4／SC-04；Plan T06–T07；门禁 G-171-FENCE |
| 审阅人 | 主会话（CR1 草稿） |
| 日期 | 2026-12-04 |
| 结论 | **有条件通过 → 送独立 CR2**；本轮闭合「2s cutoff 单测／UDS 通道 + 授权会话 durable SSE 不落 504」切片。**不主张 G-171-FENCE DONE** |

## Gap inventory（已有 vs 挡 FENCE）

| 项 | 本轮前 | 本轮后 | 仍挡 G-171-FENCE？ |
|---|---|---|---|
| `awaitAffectedOldStreamsDrained` ≤2s、关流先于上游取消、关不掉则 `false` 留保护 | 有单测骨架 | **加强**：预算内证明、预算硬封顶 2s、未证明时保留 | 否（接口可验） |
| `ACCESS_GUARD_CUTOFF` UDS 回执（激活代次＋`downstream_cut`） | 有无在途流测例 | **加强**：在途受影响流于 2s 内排空且保护仍在 | 否（接口可验） |
| 返回前换代／在途撤权／合法重试（消费方可验） | 部分散落 | **显式 G-171-FENCE consumer 测例** | 否（接口可验） |
| 公开 MCP 长 SSE（Plan T07 基线 504） | durable 路径仅在客户端显式持有 `mcp-session-id` 且**无** `Last-Event-ID` 时进入；漏会话头则落入有界缓冲 → 504；`last-event-id` 未转发上游 | **修复**：与 POST 相同的 `resolveOutboundSession`（含 Token 默认会话）；允许 resume；上游转发 `last-event-id`；集成测证明越过有界 wall-clock 仍保持订阅并可 2s 截断；**负例**：无归属会话仍 504；业务结果帧不达客户端 | **部分**：本机代理集成已证；**Docker split／真实 KTX 公共入口实跑仍缺** |
| Docker split／完整 SC-04 故障矩阵 | 未跑 | 未跑（本轮按合同优先可验接口／测试） | **是** |
| N-01 激活诚实、T08 WRITE、demo.split 写口 | 他轮切片 | 不在本轮范围；N-01 诚实口径未改 | **是**（整项出口） |

## 本轮交付

1. **Cutoff 证据加强**（`authorization-guard-cutoff.test.ts`）  
   - SC-04／T07：受影响下游在 2s 预算内切断，未收窄主体继续可写。  
   - 预算硬封顶 ≤2s；关不掉时回执为 `false`（保护不得提前释放）。  
   - G-171-FENCE 消费面：返回前换代 → 在途撤权 → 合法重试。

2. **UDS `ACCESS_GUARD_CUTOFF` 在途排空**（`access-guard-channel.test.ts`）  
   - 安装保护 → 仍有受影响在途流 → cutoff 回执 `downstream_cut` ≤2s，保护仍安装。

3. **公开 MCP durable SSE 前进**（`mcp-proxy.ts`）  
   - GET `text/event-stream` 用 `resolveOutboundSession`（initialize 后的 Token 默认会话即可，不必客户端回传 session 头）。  
   - 去掉「有 `Last-Event-ID` 就退回有界缓冲」的误判；上游转发 `last-event-id`。  
   - 仍要求会话归属校验；无会话的 GET 仍走有界缓冲（显式 504），与有限响应合同一致。

4. **集成测**（`mcp-revocation-stream.test.ts`）  
   - 授权会话越过有界 wall-clock 仍保持订阅（不 504），随后 2s 内可截断。  
   - 持有会话＋`Last-Event-ID` resume 送达上游；逐段校验钩子放行合法 `list_changed`／keep-alive。  
   - **负例**：未 initialize／无归属会话的 GET 仍 504（`RESPONSE_TIMEOUT`）。  
   - **负例**：durable 订阅上混入业务 `result.rows` 帧时 canary 不到客户端。

## 修改文件

| 文件 | 变更 |
|---|---|
| `webui/server/proxy/mcp-proxy.ts` | durable SSE 会话解析；`last-event-id` 转发 |
| `webui/server/__tests__/authorization-guard-cutoff.test.ts` | 2s 预算／未证明／FENCE consumer |
| `webui/server/runtime/access-guard-channel.test.ts` | CUTOFF 在途排空 |
| `webui/server/__tests__/mcp-revocation-stream.test.ts` | durable SSE 长订阅＋resume＋无会话 504＋业务帧拒收 |
| `docs/reviews/2026-12-04-r2-w5-t07-cutoff-sse-cr1.md` | 本记录 |

## 验证

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/authorization-guard-cutoff.test.ts \
  server/runtime/access-guard-channel.test.ts \
  server/security/sse-handshake.test.ts \
  server/security/sse-subscription.test.ts \
  server/__tests__/mcp-revocation-stream.test.ts
→ 5 files / 49 tests passed
```

未执行 Docker split／demo.split 实跑、正式 UAT、浏览器、完整 SC-04 故障矩阵、全库 lint／build。未 git commit。未升 Spec 阶段。未主张 G-171-FENCE／WRITE DONE，未破坏 N-01 发布诚实口径。

## 已证明（可给 CR2／消费方核对）

| ID | 证明 |
|---|---|
| P-01 | 受影响旧流下游截断 ≤2s；未证明则 `false` 且预算 ≤2s |
| P-02 | 上游取消不阻塞本地 cutoff 回执 |
| P-03 | UDS `ACCESS_GUARD_CUTOFF` 在激活代次匹配时给出 `downstream_cut`，保护不提前释放 |
| P-04 | 返回前换代／在途撤权／合法重试接口可单测验证 |
| P-05 | 授权会话 GET SSE 走 durable 握手＋逐段 `response_prepared`，越过有界缓冲 wall-clock 不 504 |
| P-06 | `Last-Event-ID` resume 可达上游；段校验拒绝业务结果帧（单元＋公开 MCP 集成负例） |
| P-07 | 无归属会话的公开 GET 仍走有界缓冲并 504（durable 修复未过度放宽） |

## 仍需 Docker split 才闭合 G-171-FENCE 的缺口

| ID | 缺口 |
|---|---|
| D-01 | 隔离 compose／真实 KTX：公共 MCP 入口建立并保持 ≥N 条 SSE，SC-01／SC-09 观察连接态 |
| D-02 | 跨进程：控制面提交 → Proxy 激活 → 2s cutoff → `releaseCommitted` 全链路（含 ACK 超时／缺口补齐／重启先装保护） |
| D-03 | 未收窄范围在撤权窗继续成交的正反对照（完整 SC-04） |
| D-04 | 与 N-01／T08／demo.split 写口等整项出口条件一并取证后，方可勾选 G-171-FENCE |

**不放行** G-171-FENCE／G-171-WRITE；不登记 TB-171-D 整项 DONE；不升阶段；不主张 UAT PASS、功能合同收口或可上线。
