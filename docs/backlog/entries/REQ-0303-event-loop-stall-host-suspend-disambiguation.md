# REQ-0303：事件循环卡顿抓拍区分宿主挂起

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0303` |
| 类型 | `体验修复` |
| 优先级 | `P3` |
| 阶段 | `S0` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入开发前须按 `DEVELOPMENT.md` 完成：需求澄清 → 独立 Spec → 配对 Plan → 终稿确权 → 委托人另发开发授权 |

## 来源与背景

- 提出日期 / 来源：2026-12-22，REQ-0297 UAT 观察项（真实浏览器复测时核对 `runtime-summary`）。
- 现象或痛点：开发机休眠后 Docker 虚拟机随之暂停，恢复时进程单调时钟一并前跳（同一进程 `uptimeS` 计入整段休眠），定时漂移探针把整段挂起记为一次 `event_loop_stall`（实测 `stallMs=3682018`，约 61 分钟，`inFlightCount=0`）。`runtime-summary` 24h 窗口的 `maxStallMs` 因此被放大，掩盖真实卡顿量级。
- 进程内无法区分「宿主挂起」与「进程真实冻结」；该记录本身如实反映进程未运行，问题在于汇总口径。

## 期望方向（非实现承诺）

- 对远超探活周期（如 >5 分钟）且无在途请求的停顿打标（如 `suspectedHostSuspend`），汇总 `maxStallMs` 单列或排除，原始记录保留。

## 非目标与边界

- 不改 1,000ms 卡顿阈值与抓拍字段契约。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 来源：[REQ-0297](REQ-0297-runtime-blackbox-diagnostics-and-incident-bundle.md)
- 配对 Spec / Plan：待立项
