# REQ-0204 分进程运行时 MCP 执行层重载屏障缺口

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0204 |
| 类型 | 事故修复 |
| 优先级 | P1（不入既有核心分母） |
| 来源 | 2026-12-06 [0.35 遗留中间态处置单](../../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md)对 `REQ-030-090` 与 `REQ-0171` 覆盖差集的核对 |
| 状态 | **S0｜已登记，仅静态代码阅读推断，未经实跑；未起草 Spec；未获开发授权** |

## 现象（静态推断，待实跑证实）

`webui/server/runtime/mcp-process-work.ts` 的 `reloadWindow` 与 `rpcSettles` 是模块级进程内状态。重载窗口由控制面 `admin/mcp-runtime-reload.ts` 获取；MCP 请求准入由 `proxy/mcp-proxy.ts` 的 `admitMcpProcessWork` 判定。

`REQ-0171` 分进程运行时（MCP 数据面独立进程）下，两者位于不同进程：控制面设置的重载窗口，不会让数据面进程拒绝新请求，数据面在途请求也不会计入控制面的 `rpcSettles` 等待。`runtime/mcp-proxy-start.ts`、`runtime/start-split-test-plane.ts`、`runtime/control-tool-channel.ts`、`runtime/split-runtime-gate.ts` 中未发现任何重载相关的跨进程传递（与已有的 access-guard、control-tool 私有通道对比）。

## 期望方向（非实现承诺）

- 先实跑证实：分进程候选上触发执行层重载，观察数据面是否仍接受新请求、`EXECUTION_RUNTIME_RELOADING` 是否出现、在途请求是否被等待。
- 证实后再评估：沿用已有私有通道传递重载屏障，或把重载责任并入 `REQ-0134`（控制面域锁拆分与 KTX 蓝绿，现 S0 暂缓）。
- 与 `REQ-030-090` 的默认路径合同保持一致，不改变单进程路径行为。

## 非目标与边界

- 本条不修改 `REQ-0171` 合同，也不阻断 0.40 五道闸。
- 未实跑前不得据此对 `REQ-030-090` 或 `REQ-0171` 下结论。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 来源条目：`REQ-030-090`（P1-69）、`REQ-0171`、`REQ-0134`
- 配对 Spec / Plan：待立项
