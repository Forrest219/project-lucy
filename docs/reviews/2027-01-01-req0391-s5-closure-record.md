# REQ-0391 独立 Code Review 与 S5 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0391`（缺陷 P1，目标版本 `v0.46.0`，不入既有核心分母） |
| 关联合同 | [需求正文](../backlog/entries/REQ-0391-trace-calls-auth-failure-filter-parity.md) · [Spec v1.0](../specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md) · [Plan v1.0](../plans/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-plan.md) · [S2 终审与确权](2027-01-01-req0391-codex-independent-review.md) |
| 验收跑次 | [UAT-SUITE-REQ0391-TRACE-CALLS-AUTH-FAILURE-FILTER](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/suite.md) · [2027-01-01-antigravity-lean-uat.md](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/runs/2027-01-01-antigravity-lean-uat.md)（**PASS**） |
| 候选提交 / 镜像 | 分支 `fix/req0391-trace-calls-auth-failure-filter` · 实现提交 `144c3190dbeb7b4a41cfe277cc72e3e39dfb32a3`（`gitDirty=false`）· 镜像 `lucy-req0391:candidate`（`sha256:e6f9a1fd0a32154a960ba2a542120f97ab059688087c83eae37674afd600d425`） |
| 协作分工 | 实现 Worker：**Claude Code**（T0–T3）；独立 CR、隔离 UAT 与 S5 收口：**Antigravity** |
| 日期 | 2027-01-01 |
| 收口结论 | **S5｜功能合同已收口（SC-01～SC-06 全项 PASS，0 Accepted Gaps，0 Blocker / 0 Major；≠ 可上线；待 PR 评审与后续合并）** |

---

## 1. 独立 Code Review 结论（Antigravity CR）

针对实现提交 `144c3190d` 的全部运行代码与测试变更逐行核查，**CR 结论：PASS（0 Blocker / 0 Major / 0 Minor）**：

| 检查维度 | 核查对象 | 核查结果 |
|---|---|---|
| **D1 纯函数单一事实源与 Worker 隔离** | `webui/server/admin/audit-auth-failure-filter.ts`、`webui/server/__tests__/req0301-audit-trace-read-worker.test.ts` | PASS：仅含 1 条 `import type { AccessGrade } from "../proxy/usage-classification.js"`，零运行时导入；`Record<AccessGrade, true>` 编译期穷尽 7 个现行等级；静态隔离扫描已覆盖新模块 |
| **D2 双模式判定矩阵与 SQL 跳过** | `webui/server/admin/audit-auth-failure-filter.ts`、`audit.ts`、`audit-inquiry-trace-query-core.ts` | PASS：`mode: "legacy" \| "trace"` 完整覆盖显式开关归一化、8 个共享字段、模式差异 `turnId`/`eventId`/`callSource`/`accessGrade` 与 6 项 Trace 专属维度（legacy 明确忽略）；`mergeCallsWithAuthFailures` 跳过 `loadAuthFailuresPaged`（spy 证明 `MAX(id)` 保留、`COUNT(*)` 与分页 `SELECT` 均 0 次） |
| **D3 双路径 `tokenHashPrefix` 精确过滤** | `audit-inquiry-trace-query-core.ts:1852`、`audit.ts:4757-4816` | PASS：共享 `AuthFailureWhereFilter` 同步扩展三函数签名；精确参数化相等、排除 `NULL`、零 DDL/索引迁移，`EXPLAIN QUERY PLAN` 命中 `idx_afl_ts` |
| **D4 边界守恒与零前端改动** | `git diff --stat origin/main...144c3190d` | PASS：零 `webui/src/` 改动、零导航 IA 改动、零 `auth_failure_log` 写路径或 v1/v2 导出文件集合改动、零 MCP 数据面改动（`mip exempt` 成立） |
| **工程门禁复跑** | TypeScript + Vitest + 仓库 lint | PASS：`npm --prefix webui run typecheck` exit 0；6 套核心审计单测 **77/77 PASS**（含 T0 红灯基线证实 HTTP 200 泄漏而非 400）；`lint:skip-ledger`、`lint:server-sync-io`、`lint:spec-suite`、`lint:future-version-merge-gate` 全绿 |

---

## 2. 隔离实栈与前台 Chrome 验收结论

见 [2027-01-01 跑次报告](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/runs/2027-01-01-antigravity-lean-uat.md)：
- 在 `2C/4Gi`（`docker inspect` = `2000000000 4294967296`）隔离 `lean` 栈上完成了改前基线（`bd9e61832`）vs 候选（`144c3190d`）同卷同夹具对照；
- `UAT-391-01`～`UAT-391-06` 6/6 全项 **PASS**，真实前台 Chrome `1920×1080` 确认无旧路径回退（`traceSchema=1` + `traceRead`）并记录完整浏览器与 API 分列计时；
- 测后已清理合成样本并执行同参数 `docker compose down`（保留具名卷）。

## 3. 收口边界与非上线声明

- 本记录仅标志 `REQ-0391` 在分支 `fix/req0391-trace-calls-auth-failure-filter` 完成 **S5｜功能合同已收口**，三台账（需求台、开发台 Spec/Plan 头部、测试台 `INDEX.md` 及 `e2e-ledger.md`）同步更新为 `S5` / **PASS**；
- **功能合同收口 ≠ 可上线**，亦不替代 `v0.46.0` 整版发布取证；按委托人指示仅 commit 并发起目标 `main` 的 PR，**暂不合并 `main`**。
