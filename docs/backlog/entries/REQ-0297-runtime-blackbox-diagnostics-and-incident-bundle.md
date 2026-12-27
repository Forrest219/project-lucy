# REQ-0297：进程生命周期黑匣子、轻量入口访问日志与一键故障诊断包

| 元数据 | 内容 |
| --- | --- |
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0297` |
| 关联缺陷 | `LUCY-010`（P1，入口反复 503 与进程更替未定性） |
| 类型 | `需求`（可观测性与故障自证加固） |
| 优先级 | `P1`（待排期；不入既有核心分母） |
| 阶段 | 以主 Spec 头部「阶段」格为唯一事实源（当前 `S5`） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-22 委托人已明示授予 `S3` 开发授权（范围：配对 Plan T1–T5，开发分支 `feat/req-0296-0297-audit-guardrails-blackbox`）；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-22 / 现场取证 `forrest-20261221-2328-审计日志导出`（`LUCY-010`）与仓库源码核查。
- 现象或痛点：
  1. 客户私有云/K8s 环境通常无法提供 K8s Pod Events 或外部 Nginx access log，导致多次重启在缺失 `SERVICE_DRAINING` 时长期无法定性（`OOMKilled` vs 探针失活重启 vs `SIGTERM`）。
  2. 仓库现有 Fastify 实例无全局 `onResponse` 访问日志钩子，`causal-diagnostics.jsonl` 缺少 `process_exit`、`unclean_exit_detected` 与 `event_loop_stall` 事件，`process-drain.ts` 退出前未同步写退出遗言。

## 期望方向（非实现承诺）

- 在 `.ktx-ui/` 既有诊断目录体系下补齐自包含、有界轮转、严格脱敏的黑匣子能力：
  1. `runtime-heartbeat.json` 周期原子心跳（含 RSS 与 cgroup v1/v2 内存限额、在途路由）+ `process_exit` 同步退出遗言 + 重启后 `unclean_exit_detected` 尸检。
  2. `.ktx-ui/http-access.jsonl` 全局 Fastify 轻量入口访问日志（24h / 20 MiB 双上限轮转，白名单字段脱敏，记录 `clientAborted` 与安全结构元数据，跳过快速正常 `/api/livez`）。
  3. `event_loop_stall`（>1,000ms）事件循环卡顿抓拍与 10s 防风暴冷却。
  4. 受 `hours<=24` 与 `withHeavyWorkPermit` 保护的只读 `GET /api/admin/diagnostics/incident-bundle` 流式一键诊断包导出及 `/admin/audit` 页内最小入口。

## 非目标与边界

- 不采集明文凭证（`Authorization`/`Cookie`/`Set-Cookie`）、请求体/响应体或非白名单 query 原值；不打包 `.env`、证书或 SQLite 全量原库。
- 不接入外部 Prometheus/OTel/ELK 栈，不新增导航或页面。
- 审计查询护栏与冷启动防阻塞由姊妹需求 `REQ-0296` 承接。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 主 Spec：[lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md](../../specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md)
- 配对 Plan：[lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-plan.md](../../plans/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-plan.md)
- UAT 套件：[`UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE`](../../qa/uat/suites/runtime-blackbox-diagnostics-bundle/suite.md)
- S2 终审报告：[2026-12-22-req0296-req0297-s2-final-review.md](../../reviews/2026-12-22-req0296-req0297-s2-final-review.md)
