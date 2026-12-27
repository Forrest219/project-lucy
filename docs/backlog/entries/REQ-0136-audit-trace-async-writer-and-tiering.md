# REQ-0136：安全台账与审计库异步持久化隔离

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0136` |
| 类型 | `需求`（审计存储吞吐与事件循环保护） |
| 优先级 | `P0`（2026-12-27 委托人批准提升，仅限持久化隔离） |
| 阶段 | `S4.2`（[v1.1 独立终审通过](../../reviews/2026-12-27-req0136-v11-final.md)，V9 冻结，[V10 复验](../../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-v10.md)，[AP-00 补验](../../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-ap00.md) 后完整 Day-0 通过，[第二梯队首败](../../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-linked.md)，AP-09、AP-10 和 0316 复核未通过，流水缺 4 笔，[取消链与配对复核](../../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-exit59.md)，[冻结期验证](../../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-v11.md)，[FAIL](../../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-disconnect.md)） |
| 合同 | [Spec](../../specs/lucy-20261227-req0136-async-persistence-isolation-spec.md) · [Plan](../../plans/lucy-20261227-req0136-async-persistence-isolation-plan.md) · [UAT](../../qa/uat/suites/req0136-async-persistence-isolation/suite.md) |
| 目标版本 | `—`（可调；未挂发版列车） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-27 委托人明示授权本期开发、代码审查及隔离 UAT |

## 来源与背景

- 提出日期／来源：2026-11-30／委托人（xingchen）；面向日均 10,000+ 问询（折合 3–6 万乃至更高 MCP 工具调用）下，单次调用触发 5–6 次同步 `better-sqlite3` 写阻塞主事件循环，以及 `TRACE_RETENTION_DAYS=365` 与 `TRACE_MAX_ROWS=500,000` 容量冲突的问题。

## 2026-12-27 本期范围

委托人批准复用本需求并定稿文档。面向合法纯 MCP 问询、授权治理与审计追溯，把安全事件、审计投影、调用流水、追踪与预算的阻塞写从主事件循环隔离。慢盘时探活仍可调度，写入超限明确失败，解除故障后合法问数可恢复。原文中的“同步”保留业务等待提交的含义，数据库操作由隔离线程完成。安全事件确认提交前禁止释放内容，预算确认前禁止消耗资源。原有保留期、故障拒绝和授权语义继续生效。

复验线索来自 0316 独立分支集成候选 006157b903。写锁和慢写回对照支持隔离立项，历史换代未唯一归因。合同及独立终审完成后获本期开发授权。目标版本、发版与部署另定。

### 后续项登记（原 P1，待排期）

冷热分层、合规归档、历史迁移和归档恢复演练继续归本需求的后续范围，保留原始目标，未立项、未安排版本。本期不得以删除历史或减少留存降压。本期完成不触发 REQ-0139 的全部前置条件，也不宣称归档交付。

## 原始方向（2026-11-30，历史记录）

- **严格保留 2 次同步强一致写**：入口 `received` 持久化屏障（`admission.ts:295-313`）+ `question_budget_state`（`audit.ts:1550,1613`），确保不削弱审计失败关闭与并发预算防穿透。
- 将非阻断性的 `access_log`、`trace_events`、`evidence_events` 移至独立 Worker Thread 有界异步批量写队列 + 本地 WAL 兜底。
- 热冷分层归档：SQLite 热库保留近期 7–14 天数据，冷数据按周期归档导出，满足 365 天保留期而不直接删除丢失合规历史。

## 受影响画像与强制补偿

- **P4 管理层 / P3 运维方 `↓` 风险**（异步写入存在短时可见延迟与队列满背压风险）。
- 强制补偿与验收：明确定义有界队列上限、满队列背压策略（降级告警或受控拒单）、进程优雅退出全量刷盘保证与丢审计可检出指标。

## 非目标与边界

- 不弱化 `AUDIT_UNAVAILABLE` 入口持久化屏障；不改 KTX；未获开发授权前不改运行代码。

## 关联

- 前序：[REQ-0127](REQ-0127-audit-evidence-chain-a1.md) · [P1-36](../../specs/lucy-20261116-trace-span-ledger-spec.md) · [REQ-0133](REQ-0133-cold-start-catalog-tail-and-trace-purge.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
