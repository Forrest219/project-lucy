# R2-W5／T07 · 2s 下游截断与 SSE 长订阅 · 独立 CR2

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2-W5 |
| TB | TB-171-D（T07 向 G-171-FENCE 推进；本轮非整项闭合） |
| 合同 | Spec §3 Step 4／SC-04；Plan T06–T07；门禁 **G-171-FENCE** |
| 前置 | [CR1](./2026-12-04-r2-w5-t07-cutoff-sse-cr1.md) |
| 审阅人 | 独立 reviewer 子代理（Composer）；对照 CR1 主张、源码 diff、定向 vitest（含 **corrected SSE 路径**） |
| 基线 | `lucy-v0.40`，HEAD `bfb2582c7af7ab3e0a75272bf3cab9e648207f47`＋送审工作区 T07 切片 diff |
| 日期 | 2026-12-04 |
| 结论 | **有条件通过（conditional pass）** |
| G-171-FENCE | **仍为 TODO** — **不主张 DONE** |

## 结论摘要

本机切片闭合「2s cutoff 可验接口／UDS `ACCESS_GUARD_CUTOFF` 在途排空 + 授权会话公开 MCP durable SSE 越过有界缓冲不落 504」的 CR1 主张，经独立复核成立；定向 **5 files／49 tests** 全绿。产品改动面窄（`mcp-proxy.ts` 会话解析／`last-event-id` 转发），与 Plan T07 基线（公开入口有界缓冲 → 504）对症。

**不放行 G-171-FENCE／G-171-WRITE**；不登记 TB-171-D 整项 DONE；不升 Spec 阶段；不主张 UAT PASS、功能合同收口或可上线。Docker split／真实 KTX 公共入口／完整 SC-04 故障矩阵仍挡整项门禁。

## 审阅基线与限制

已阅读 [CR1](./2026-12-04-r2-w5-t07-cutoff-sse-cr1.md)，逐项核对本轮 T07 相关 diff：

| 文件 | 角色 |
|---|---|
| `webui/server/proxy/mcp-proxy.ts` | durable GET SSE 入口：`resolveOutboundSession`＋允许 resume；上游转发 `last-event-id` |
| `webui/server/__tests__/authorization-guard-cutoff.test.ts` | 2s 预算／硬封顶／FENCE consumer |
| `webui/server/runtime/access-guard-channel.test.ts` | UDS `ACCESS_GUARD_CUTOFF` 在途排空 |
| `webui/server/__tests__/mcp-revocation-stream.test.ts` | 公开 MCP durable 长订阅／resume／无会话 504／业务帧拒收 |
| `webui/server/security/sse-handshake.test.ts` | 既有握手回归（**路径在 `server/security/`，不在 `__tests__`**） |
| `webui/server/security/sse-subscription.test.ts` | 既有逐段校验回归（同上） |

合同锚点：REQ-0171 Spec §3 Step 4（`awaitAffectedClientOutputCutoff` ≤2s；切不断则保护不提前释放）、SC-04；Plan T07（在途下游截断、2s 排空、持久在线 SSE）；门禁句见 taskboard **G-171-FENCE**（当前授权／激活代次接口及下游输出保护已审查交付；消费方可验返回前换代、在途撤权及合法重试）。CR1 自述不替代源码或执行证据。

本轮 **未** 改 Spec／Plan／需求台／测试台现值；**未** git commit；**未** 执行 Docker split／demo.split 实跑、正式 UAT、浏览器、完整 SC-04、全库 lint／build。进场已有的其他工作区改动（W1–W4、进度板等）保留，不纳入本切片合入裁定。

## 路径校正说明

SSE 单测落位为：

- `webui/server/security/sse-handshake.test.ts`
- `webui/server/security/sse-subscription.test.ts`

**不是** `server/__tests__/sse-*.test.ts`。CR2 以校正后的 suite 复跑为准。

## 合同对照（独立核对）

| 审查项 | 判定 | 证据 |
|---|---|---|
| 受影响下游 ≤2s 切断；未收窄主体可写 | **通过（单测）** | `awaitAffectedOldStreamsDrained` 硬封顶 `Math.min(2_000, budgetMs)`（`authorization-barrier.ts`）；SC-04／T07 测例证明受影响 `destroyed`、无关主体仍 `write` |
| 关不掉 → 回执 `false`，保护不提前释放 | **通过（单测／UDS）** | 预算硬封顶测例：`5_000` 入参仍约 2s 内返回 `false`，流未关；CUTOFF handler 仅在 `cut===true` 回 `downstream_cut`，否则 `unavailable`；channel 测例 cutoff 后 `activeNarrowingGuards()` 仍含 guard |
| 上游取消不阻塞本地 cutoff | **通过（既有＋保留）** | 既有「downstream closure before upstream settles」测例；`cancel` 对 upstream 走 `setImmediate` |
| 公开 MCP 授权会话长 SSE 不落有界 504 | **通过（本机代理集成）** | GET 用 `resolveOutboundSession`（Token 默认会话即可）；去掉「有 `Last-Event-ID` 就退回有界缓冲」；`wallClockMs:150` 越过仍保持订阅，随后 `narrowAuthorization` ≤2s |
| `Last-Event-ID` resume 达上游 | **通过（集成）** | 上游记录 `last-event-id: "42"`；`forwardToUpstream` 白名单含该头 |
| 无归属会话仍 504 | **通过（负例）** | 未 initialize 的 GET → 504／`RESPONSE_TIMEOUT`；仍打开上游 1 次（有界路径） |
| 业务结果帧不到客户端 | **通过（单元帧门＋集成负例）** | `SseSubscriptionFrames`／`protocolMessage` 仅放行 keep-alive／`list_changed`／`ping`；集成 canary `rows` 不出现在客户端文本 |
| 返回前换代／在途撤权／合法重试（FENCE 消费面） | **接口通过（单测）** | 命名 consumer 测例＋既有 stamp／fence 测例；见非阻塞 N-01 |
| Docker split／真实 KTX／完整 SC-04 | **未取证** | 仍挡 G-171-FENCE |

**本切片未留未修复的代码阻塞项（P1）。**

## 非阻塞发现／整项出口条件

| ID | 源码事实／证据 | 出口限制 |
|---|---|---|
| N-01 | 新「G-171-FENCE consumer」测例与既有「fences an identity resolving…」同构；注释写「保护已证明释放后」，实际未 `release`／未把 fixture 装入 `activeNarrowingGuards`——验的是 **admission stamp 代次隔离**（fence 前 stamp 带 retired → revoke；fence 后新 stamp → allow），不是「保护窗内拒 → 释放后放行」全路径。 | 不阻塞本切片合入；**不能**单凭该测例勾选 G-171-FENCE。消费方联验与 Docker 仍要覆盖保护安装窗与释放后重试。 |
| N-02 | 客户端带未归属 `mcp-session-id` 时，`headersWithOwnedSession` 会剥会话并改用 Token 默认会话，但 **`last-event-id` 仍原样转发**。 | 不构成跨会话读泄漏（会话仍属本 Token）；最坏是错误 resume／上游拒绝。后续可考虑会话被替换时丢弃 `Last-Event-ID`。 |
| D-01 | 隔离 compose／真实 KTX：公共 MCP 入口建立并保持 ≥N 条 SSE，SC-01／SC-09 观察连接态 | **挡 G-171-FENCE** |
| D-02 | 跨进程：控制面提交 → Proxy 激活 → 2s cutoff → `releaseCommitted`（含 ACK 超时／缺口补齐／重启先装保护） | **挡整项** |
| D-03 | 未收窄范围在撤权窗继续成交的正反对照（完整 SC-04） | **挡整项** |
| D-04 | 与 N-01 激活诚实／T08／demo.split 写口等整项出口条件一并取证 | **挡 G-171-FENCE／WRITE**；先验 N-01／fence CR2 出口限制仍有效 |

## CR1 主张核对

| CR1 证明 ID | CR2 |
|---|---|
| P-01～P-04（cutoff／UDS／consumer） | **确认**（接口／单测级；N-01 注释精度保留） |
| P-05～P-07（durable SSE／resume／无会话 504／业务帧） | **确认**（本机 `buildProxy`＋替身上游；非 Docker／真实 KTX） |
| 「不主张 G-171-FENCE DONE」 | **维持** |

## 验证

校正路径后复跑：

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/authorization-guard-cutoff.test.ts \
  server/runtime/access-guard-channel.test.ts \
  server/security/sse-handshake.test.ts \
  server/security/sse-subscription.test.ts \
  server/__tests__/mcp-revocation-stream.test.ts
→ 5 files / 49 tests passed
```

直接 `npx vitest`；未跑 npm pretest／全库 lint／build。未执行 Docker 重建与 split 实跑、正式 UAT、浏览器、完整 SC-04 故障矩阵。`git diff --check` 对本切片四份改动文件通过。

## Gate G-171-FENCE

| 门禁句 | 本轮 |
|---|---|
| 「171 T05–T07 的当前授权／激活代次接口及下游输出保护已审查交付」 | **T07 本机接口／单测切片：有条件满足**；T05／T06 先验切片另册；**整项交付取证未齐** |
| 「消费候选能验证返回前换代、在途撤权及合法重试」 | **单测接口可验**；跨进程／Docker 消费联验未做 |
| Docker／SC-04／写口／激活诚实等出口 | **未满足** |

**裁定：G-171-FENCE = TODO（不 DONE）。** 不放行 G-171-WRITE；不登记 TB-171-D 整项 DONE；Spec 不升阶段。

## 建议后续顺序

1. Docker split／真实 KTX：公共 MCP 长 SSE 保持＋SC-01／SC-09 连接态观察（D-01）。  
2. 跨进程提交 → 激活 → 2s cutoff → `releaseCommitted` 全链路与故障矩阵（D-02／D-03）。  
3. 会同 T08／正式身份与 demo.split 写口取证后再评 G-171-FENCE／WRITE（D-04）。  
4. 可选：收紧 N-01 测例注释／补「保护窗内拒＋释放后放行」；会话替换时丢弃 `Last-Event-ID`（N-02）。

## 合并建议

- **T07 本机切片**：有条件可合入主线开发树（无未修 P1），作为向 G-171-FENCE 推进的证据件，**不得**单独作为门禁 DONE 证据。  
- **产品主张**：不得宣称公开 MCP 长订阅已在客户／Docker 拓扑交付，不得宣称 G-171-FENCE 关闭。

**CR2 仅有条件通过 R2-W5／T07 的 2s cutoff＋durable SSE 本机切片；不主张 G-171-FENCE DONE。**
