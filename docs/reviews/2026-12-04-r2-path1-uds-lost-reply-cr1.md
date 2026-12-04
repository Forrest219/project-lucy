# R2 path-1 · 私有 UDS 丢回包（Proxy↔control）· CR1

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2 收口路径 1 补证 |
| 门禁 | **G-171-WRITE**（本切片只补「私有 UDS 丢回包」残项，**不主张 DONE**） |
| 对照缺口 | W6 跑次 `lost-reply-evidence.json`：故障点是**客户端 HTTP 回执交付断开**，不是私有 UDS 丢包；进度板／W6 remediation 仍标「私有 UDS 丢回包未覆盖」 |
| 日期／执行人 | 2026-12-04／主会话 |
| 栈 | 未动 `lucy-r2-w6` 卷；本切片以本机 vitest 私有 UDS 故障注入取证（见下「是否还要 Docker」） |

## 本轮证明什么

在 **sole-writer 控制面 handler 已提交成功之后**，于 **Proxy↔control 私有 UDS** 上销毁 HTTP 回包（不写 envelope），使 dialer 看到歧义传输失败 → `forwardControlTool` 返回 `ACCESS_CONTROL_WRITER_UNAVAILABLE`＋原 `idempotency_key`；同键重试返回权威 `replayed`／`persisted`／`runtimeAck` 回执，**不双提交**。

故障点刻意区别于：

| 先前证据 | 故障点 | 本轮 |
|---|---|---|
| W6 Docker `lost-reply-evidence.json` | 上游已 succeeded 后，对**测试客户端**断开 HTTP 交付 | 否 |
| W5 T08 旧 vitest `dropFirstWriteReply` | UDS 已完整回包后，在 Proxy 包装层**丢弃成功结果**再抛错 | 已替换 |
| **本轮** | 控制面 handler 返回后、`writeResponse` 前 **`res.destroy()`**（私有 UDS 无回包体） | 是 |

## 实现与测试

| 文件 | 变更 |
|---|---|
| `webui/server/ipc/uds-provider.ts` | 可选 `shouldDropSuccessfulReply`：handler 成功返回后可毁响应（测试／注入夹具；非产品开关） |
| `webui/server/ipc/uds-provider.test.ts` | 传输级：drop 一次 → `UNAVAILABLE`；handler 已跑；第二次正常 |
| `webui/server/runtime/control-tool-channel.test.ts` | 私有 UDS drop 后 UNAVAILABLE＋原幂等键；重试权威回执；`commits===1` |
| `webui/server/__tests__/control-tool-public-mcp-write.test.ts` | 公共 MCP→`forwardControlTool` 路径改用 **UDS 级** drop；`ops_operations` 仍 1 行 |

## 验证（绿）

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/control-tool-public-mcp-write.test.ts \
  server/runtime/control-tool-channel.test.ts \
  server/ipc/uds-provider.test.ts
→ 3 files / 54 tests passed
```

实测：2026-12-04 本机跑通，同上命令，54 passed。

## 已证明（可给 CR2／消费方核对）

| ID | 证明 |
|---|---|
| P-UDS-01 | 真实 Unix Domain Socket 上，handler 成交后可丢弃成功回包；客户端得 `UNAVAILABLE`／retryable |
| P-UDS-02 | `forwardControlTool` 在 UDS 丢回包时保留原 `idempotency_key`，不泄露私有诊断 |
| P-UDS-03 | 公共 MCP 写路径：丢回包后同键重试 → `replayed:true`＋`persisted`／`runtimeAck`／`operationId` |
| P-UDS-04 | 权威库 `ops_operations` 不因丢回包＋重试双增（仍 1 行）；YAML 落盘与首次提交一致 |

## 是否关闭 WRITE 残项？还要不要 live Docker UDS 注入？

| 问句 | 裁定 |
|---|---|
| 本切片是否闭合 W6 所列「**私有 UDS 丢回包**」证据缺口？ | **是（对本残项）**：sole-writer UDS 路径上有可复现自动化注入＋权威重放，属门禁所允的 **documentable equivalent** |
| 是否还要在 `lucy-r2-w6`（55178／57883）上做 live Docker 私有 UDS 故障注入？ | **非本残项硬前置**。Docker 现网注入可作为可选旁证；**不**因缺 Docker UDS 注入而继续单列该缺口。本轮**未**对 live 栈注入／改卷 |
| **G-171-WRITE 是否 DONE？** | **否。** 整项仍 REVIEW：R2 末轮出口复核、与 FENCE／B2／Day-0 等并列残项仍在；本记录**不升 Spec 阶段、不改进度板 DONE、不 commit** |

## 边界（诚实）

- 注入钩子挂在 `createUdsIpcServer` 成功回包路径，模拟「提交后回包未送达」；不是内核／cgroup 级 socket 丢包，也不是生产运行时暴露的故障开关。
- 本机集成仍是同进程内双 peer（真实 UDS 文件）；不是 Docker 双容器 supervisor 拓扑下的现场故障演练。
- 未主张 UAT PASS、功能合同收口、可上线，或 G-171-WRITE／G-171-FENCE／G-172-B2 DONE。
