# REQ-0391 访问日志 Trace 路径按调用维度筛选泄漏鉴权失败（含 401）记录修复 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0391` |
| 台账号 | 无 |
| 需求台 | [REQ-0391](../backlog/entries/REQ-0391-trace-calls-auth-failure-filter-parity.md) · 缺陷 P1（不入既有核心分母）· 目标版本 `v0.46.0` |
| 目标版本 | v0.46.0 |
| 独立终审 | [Codex CLI R1–R3 评审与确权记录](../reviews/2027-01-01-req0391-codex-independent-review.md)（R1 BLOCK→R2 REVISE 0 Blocker，7/7 闭合且 36/36 实证通过；R3 因 Codex CLI 额度耗尽未执行，2027-01-01 委托人明示终稿确权 S2｜v1.0） |
| 验收夹具 | 最低配置 `2C/4Gi`，`lean`，小批量自建隔离审计样本（见[夹具说明](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/fixtures.md)与 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#new-contracts)），叠加 `docker-compose.customer-stability.yml` 限额并复用已有具名卷，测后清理 |
| 配对 Spec | [lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md](../specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md) |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md) · [需求正文](../backlog/entries/REQ-0391-trace-calls-auth-failure-filter-parity.md) · [愿景](../governance/vision.md) · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) |
| 架构对齐 | AR-02 · AR-05 · AR-06 · AUTH-10 |
| 状态 | S5｜v1.0 功能合同已收口（SC-01～SC-06 隔离 Docker `lean` `2C/4Gi` 与真实前台 Chrome `1920×1080` 6/6 全项 PASS，[收口记录](../reviews/2027-01-01-req0391-s5-closure-record.md)；≠ 可上线） |
| 授权边界 | 2027-01-01 委托人明示终稿确权（S2｜v1.0）并授予 S3 开发授权推进至 S5：交由 Claude Code 落地 T0–T3 编码与单测，Antigravity 独立 CR 与隔离 Docker `lean` + 前台 Chrome 验收，完成后 commit 发 PR 至 `main`（暂不合并 `main`） |
| 验收 | [UAT-SUITE-REQ0391-TRACE-CALLS-AUTH-FAILURE-FILTER](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/suite.md) · SC-01～SC-06 · **PASS**（[2027-01-01 跑次](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/runs/2027-01-01-antigravity-lean-uat.md)）；功能合同收口不表示可上线 |
| 输出位置 | `docs/plans/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-plan.md` |

## 目标

落实配对 [Spec](../specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md)（目标 `v0.46.0`，预估 ≤ 0.5 人周）：
1. 抽离零运行时导入纯函数模块 `webui/server/admin/audit-auth-failure-filter.ts`，以显式 `mode: "legacy" | "trace"` 与编译期穷尽的 7 个现行 `AccessGrade` 统一 `shouldIncludeAuthFailures` 判定，补齐 Trace 路径全部调用专属与 6 项 Trace 专属过滤隔离，并修复旧路径 5 个遗漏访问等级同时避免旧路径误受 Trace 参数影响；
2. 在 Trace 路径与旧路径的 `buildAuthFailureWhere`（含 `countAuthFailures`／`queryAuthFailures` 公开签名）同步补齐 `token_hash_prefix` 精确过滤，消除跨令牌与 `NULL` 令牌记录泄漏；
3. 补齐不传 `includeAuthFailures` 的 TDD 回归单测（严防 400 误作红灯、严防空结果假通过）、Worker 静态＋文件库集成测试与隔离 Docker `lean`（`2C/4Gi`）前台浏览器防回退验收，确保现网默认路径按 `tool` 等调用维度筛选零 `auth_failure` 泄漏，同时完整保留默认时间线与显式开关主路径。

## 产品取舍

继承配对 [Spec](../specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md)「产品取舍」：任务、取舍与可验证结果完全以配对 Spec 为准，不改 `webui/src/`、不改既有调用 SQL 差异、不改 `auth_failure_log` 表结构/索引及 v1／v2 导出文件集合、不阻塞也不依赖未合入的 MCP 工具名改版。

## 开工前置（已满足）

1. 配对 Spec、本 Plan 与 UAT 套件已完成 Codex CLI R1–R2 评审（0 Blocker、36/36 实证核验），并于 2027-01-01 获委托人明示 **S2｜v1.0 终稿确权**与 **S3 开发授权（推进至 S5）**，评审与确权结论落盘 [`docs/reviews/2027-01-01-req0391-codex-independent-review.md`](../reviews/2027-01-01-req0391-codex-independent-review.md)。
2. 隔离开发分支 `fix/req0391-trace-calls-auth-failure-filter` 已基于最新 `origin/main`（`79529cdf7`）就绪，工作目录固定在独立 worktree `inbox/20270101-req0391-trace-tool-filter-401`，不触碰主工作区。
3. 严格按 TDD 先固化未传 `includeAuthFailures` 的失败基线单测，确认红灯明确表现为 **HTTP 200 且 `authFailureCount > 0`／混入 `eventType: "auth_failure"`**（绝不把非法枚举导致的 400 当作目标缺陷红灯），再实施最小修复。

## 多 Agent 协作推进计划（S2 → S3 → S4 → S5）

| 阶段 | 执行角色 | 职责与交付物 | 出口门禁 |
|---|---|---|---|
| **Stage 1：定稿与立项对齐（S2→S3）** | **Antigravity（协调／审校）** | 定稿 Spec/Plan `v1.0`、落盘确权记录、同步三台账至 `S3` 并确认文档门禁全绿 | `lint:spec-suite` + `lint:future-version-merge-gate` PASS |
| **Stage 2：TDD 编码与单测落地（T0–T3）** | **Claude Code（执行 Worker）** | 在隔离 worktree 内完成 T0 红灯基线固化、T1 `audit-auth-failure-filter.ts` 零运行时导入纯函数模块、T2 Trace 合并与双端 `tokenHashPrefix` 接入、T3 回归／Worker 静态／SQL spy 计数与边界单测；**禁止改动 `webui/src/`、禁止改文档台账、禁止 commit/push/merge** | 相关审计单测全绿、`npm --prefix webui run typecheck` 通过、`git diff --stat` 严守后端＋测试范围 |
| **Stage 3：独立 Code Review（S3→S4）** | **Antigravity（独立 CR）** | 逐行核查 `git diff` 对齐 Spec `D1`–`D4` 与 `SC-01`–`SC-05`（零运行时导入、编译期 7 等级穷尽、`mode: "legacy" \| "trace"`、SQL spy 保留 `MAX(id)` 且合并 SQL=0、零 `webui/src/` 改动）；若发现阻断/缺陷退回 Claude Code 定点修复后复审 | CR 0 Blocker / 0 Major，全套审计单测 + `typecheck` 复跑通过 |
| **Stage 4：隔离 Docker `lean` + 前台 Chrome 验收（T4）** | **Antigravity（独立 QA）** | 在 `2C/4Gi` 限额隔离栈（`-f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml -p lucy-uat-391`）先采集改前基线 `tool` 泄漏对照，再于候选镜像实跑 `UAT-391-01`～`UAT-391-06`（含 Worker 文件库、401/恢复、v1 CSV、真实前台 Chrome `1920×1080` 防旧路径回退与改前／改后分列计时），测后清理样本并 `down` 保卷 | `docker inspect` = `2000000000 4294967296`、`UAT-391-01`～`UAT-391-06` 全 PASS、跑次落盘 `runs/` |
| **Stage 5：S5 收口、提交与 PR（不合并）** | **Antigravity（收口发布）** | 落盘 S5 收口＋CR 记录至 `docs/reviews/`，同步 Spec/Plan/三台账至 `S5` 与测试台 **PASS**，全量跑通文档／类型／测试门禁；正常 `git commit`（禁用 `--no-verify`）推送分支并向 `main` 创建 PR，**暂不合并 `main`** | 全门禁 PASS、PR 已创建且状态为 Open（未合并） |

## 实施步骤（获授权后）

| 步骤 | 触及模块（预期） | 内容 | 关联验收 |
|---|---|---|---|
| T0 基线固化（TDD 红灯与持续通过对照） | `webui/server/__tests__/auth-failure-timeline.test.ts`、`webui/server/__tests__/req0314-audit-sql-pagination.test.ts`、`webui/server/__tests__/req0301-audit-trace-read-worker.test.ts` | 新增**不传 `includeAuthFailures`** 的基线用例并明确分层：① **预期红灯**——Trace 路径按 `tool`/7 个 `AccessGrade`/合法 Trace 枚举（`sqlSent=yes`、`sqlExec=ok`、`accessClass`×4 含非协议 `probe`、`deliveryState=unknown`/`delivered`）/冻结 `traceRead.filters` 续页的 HTTP 200 泄漏，旧路径遗漏的 5 个 `AccessGrade`（`browse`/`prepare`/`ask`/`control`/`unclassified`）泄漏，以及双路径 `tokenHashPrefix` 跨令牌泄漏；② **持续通过回归对照**——旧路径原本正确的 `tool`/`query`/`connect` 隔离与默认时间线继续保持绿灯 | SC-01～SC-04 基线 |
| T1 纯函数判定模块抽离 | `webui/server/admin/audit-auth-failure-filter.ts`（新）、`webui/server/admin/audit.ts` | 实现零运行时导入的 `CALL_SCOPED_ACCESS_GRADES`（编译期穷尽 7 个 `AccessGrade`）、`AuthFailureWhereFilter` 与 `shouldIncludeAuthFailures(filters, { mode = "legacy" })`；`audit.ts` 导入并原名重导出 `shouldIncludeAuthFailures`，调用点传 `{ mode: "legacy" }` 保持旧路径忽略 Trace 专属参数 | SC-01、SC-02、SC-03、SC-05 |
| T2 Trace 合并点与双端 `tokenHashPrefix` 接入 | `webui/server/admin/audit-inquiry-trace-query-core.ts`、`webui/server/admin/audit.ts` | `mergeCallsWithAuthFailures` 改用 `shouldIncludeAuthFailures(filters, { mode: "trace" })`（返回 `false` 时跳过 `loadAuthFailuresPaged` 的 `COUNT`/`SELECT` 直接返 `{ authFailureCount: 0, entries: callEntries }`，水位 `MAX(id)` 不动）；Trace `buildAuthFailureWhere` 与旧路径 `buildAuthFailureWhere`/`countAuthFailures`/`queryAuthFailures` 同步支持 `tokenHashPrefix` 精确过滤并核对 `idx_afl_ts` 查询计划 | SC-01～SC-05 |
| T3 回归单测、Worker 静态检查、SQL 跳过观测与门禁验证 | `webui/server/__tests__/*.test.ts` | 扩展 `req0301-audit-trace-read-worker.test.ts` 静态隔离扫描覆盖 `audit-auth-failure-filter.ts`；新增 SQL 执行计数断言（spy `database.prepare`：调用专属筛选下首屏 `MAX(id)` 保留、`auth_failure_log` 的 `COUNT(*)` 与分页 `SELECT` 均 0 次，默认时间线正控均执行）；补齐旧路径 `GET /api/admin/audit?includeSummary=1&questionState=reported`（及叠加 `tool=lucy_query`）兼容用例、非法枚举 400 负控、旧 token 篡改 400 负控、`tokenHashPrefix` 边界（不存在/大小写/空白/空串/`NULL`/组合）与非空目标调用 ID 断言；跑齐审计测试集、`npm run typecheck` 与 `npm run lint:spec-suite` | SC-01～SC-05 |
| T4 隔离 Docker UAT 与收口 | `docs/qa/uat/suites/req0391-trace-calls-auth-failure-filter/`、三台账与 `docs/reviews/` | 以 `-f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml -p lucy-uat-391` 在 `2C/4Gi` `lean` 栈执行 Day-0 验收（核验 `docker inspect`、API + Worker + 权限负控恢复 + v1 导出包 + 真实前台 Chrome `1920×1080` 防旧路径回退与改前／改后分列计时）；会话结束同参数 `down` 保卷；落盘跑次至 `runs/YYYY-MM-DD-<agent>-<short>.md` 与 S5 收口记录并同步三台账 | SC-01～SC-06 |

## 验收

- **自动化与工程门禁**：新增与既有审计单测全绿（含内存库、真实文件库 Worker、静态依赖隔离与真实安全账本 `deliveryState=delivered` 夹具）、`npm run typecheck` 通过、`npm run lint:spec-suite` 全绿。
- **Day-0 隔离实跑（第一梯队，约 5–10 分钟）**：按 [UAT 套件](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/suite.md) 在隔离 Docker `lean`（`2C/4Gi`）逐项执行 `UAT-391-01`～`UAT-391-06`（无需第二梯队百万行压测）。
- **MIP 分级**：`mip exempt`（仅修复管理端只读审计调用流水查询过滤，不触碰 MCP 问询执行、权限裁决或响应提交；开工与合入前按实际 diff 复核）。

## 浏览器验证

不适用：本条为后端只读审计查询过滤修复，不改变 `webui/src/` 页面、路由、导航、样式、控件或文案（见配对 Spec「交互合同豁免」）。为确认管理员在 `/admin/audit`「调用流水」的可见症状彻底消除且未因旧路径回退产生假通过，UAT 套件 `UAT-391-06`（SC-06）仍保留真实前台 Chrome（`1920×1080` 桌面视口，关闭 `slowOnly`，不做移动窄屏）端到端验证，要求通过 Network 核实 `traceSchema=1` 与响应 `traceRead` 并按 [CONVENTIONS.md](../qa/uat/CONVENTIONS.md) 记录改前／改后的浏览器与 API 分列耗时；证据：已执行（见 [2027-01-01 跑次报告](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/runs/2027-01-01-antigravity-lean-uat.md)，改前基线 `bd9e61832` vs 候选 `144c3190d` 真实前台 Chrome `1920×1080` 与 API 分列计时及 `traceRead` 防回退核验均 PASS）。

## 完成定义

- 配对 Spec `SC-01`～`SC-06` 全部取得可复核证据，且改前／改后真实前台 Chrome 与 API 分列计时及 `traceRead` 防回退证据已落盘。
- 测试台 `docs/qa/uat/INDEX.md` 登记 `UAT-SUITE-REQ0391-TRACE-CALLS-AUTH-FAILURE-FILTER` 为 `PASS`（或经批准的 `PASS WITH GAP`）并附 `runs/` 跑次报告。
- 三台账（`docs/backlog/README.md`、Spec/Plan 头部、`docs/README.md`、`docs/plans/README.md`、`docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md`）现值镜像完全一致。
- S5 功能合同收口记录落盘 `docs/reviews/`；本条收口不表示可上线，亦不替代 `v0.46.0` 发布取证。

## 风险与回退

| 编号 | 风险 | 缓解 / 回退 |
|---|---|---|
| R-01 | Worker 线程导入违规破坏 `REQ-0301` 隔离 | 新纯函数模块仅使用 `import type`，零运行时依赖；静态隔离测试与文件库 Worker 双重验证 |
| R-02 | `tokenHashPrefix` 过滤在无新索引时扫描过宽或漏判 `NULL` | 依托既有 `idx_afl_ts` 时间窗索引先收窄范围并核对查询计划；参数化 `=` 精确排除 `NULL`；无 DDL 迁移风险 |
| R-03 | 旧路径因共享函数误按 Trace 专属参数隐藏 401，或默认时间线被误屏蔽 | 显式 `mode: "legacy" | "trace"` 隔离，SC-02 成对覆验旧路径带 Trace 参数、默认时间线与显式开关 |
| R-04 | 需紧急回退 | 变更集中在 1 个新建纯函数文件与 2 处既有查询模块（无 schema 迁移、无前端改动），可单提交无损回退 |
