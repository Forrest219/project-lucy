# 管理端审计查询护栏、配置审计失败态可见性与大规模冷启动/编译防阻塞 实施计划（Plan）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Plan / v1.1 |
| 稳定 ID | REQ-0296 |
| 阶段 | S5 |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3 |
| 状态 | S5｜v1.1（配对 Spec [v1.2](../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md)） 测试台 PASS WITH GAP（2026-12-22，[跑次](../qa/uat/suites/admin-audit-guardrails-compile-relief/runs/2026-12-22-req0296-uat/report.md)，[收口记录](../reviews/2026-12-22-req0296-req0297-s5-closure-record.md)）：lean 9/9（含 AAGC-03 超时降级、改订后 AAGC-07）、规模臂 AAGC-04（legacy 列表＋汇总，100 万行 P99 47ms）与 AAGC-06（3,515 源）通过，真实浏览器 E1–E18 复核通过；增强读 24h 视图 P99 153–318ms 缺口转 REQ-0301，并发新建 503 观察项转 REQ-0302。代码在开发分支 `feat/req-0296-0297-audit-guardrails-blackbox`，未提交、未合入 `main` |
| 授权边界 | 2026-12-22 委托人明示授予 S3 开发授权，授权范围为本 Plan T1–T6（开发分支 `feat/req-0296-0297-audit-guardrails-blackbox`）；授权范围外的运行态改动仍须另行授权；严格遵守不重构底层 SQLite 审计表 Schema、不改动 MCP 鉴权/ACL 语义、不放开无界全表导出；≠ 可上线 |
| 验收 | Spec SC-01–SC-08（默认 24h 时间窗与 31 天上限拒绝、列表/汇总解耦 + 30s TTL 缓存 + 只读 Worker + `withHeavyWorkPermit({ class: "audit_summary", ... })` 限流与 `summaryDegraded` 降级、百万级审计行查询期间 `/api/livez` P99 < 200ms、`config-audit` 与 CSV 导出 `writeStatus` 过滤及脱敏 `errorReason`、3,500 源冷启动分片让出事件循环保护探针、连续配置写入 `latest-coalescer` 防抖合并与编译 Worker 化、零破坏兼容）；S3 后按本 Plan T1–T6 及 `UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF` 执行 |
| 主 Spec | [REQ-0296 Spec](../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md) |
| 关联 | [REQ-0296 正文](../backlog/entries/REQ-0296-admin-audit-guardrails-and-config-compile-relief.md) · [`UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF`](../qa/uat/suites/admin-audit-guardrails-compile-relief/suite.md) · [S2 终审报告](../reviews/2026-12-22-req0296-req0297-s2-final-review.md) · 关联缺陷 `LUCY-010` · 姊妹需求 [REQ-0297 Spec](../specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md) |

## 目标

围绕 2026-12-21 `LUCY-010` 现场取证暴露的四类产品缺口，在不改动 SQLite 审计库持久化 Schema 与 MCP 鉴权/ACL 语义的前提下，通过管理端审计时间窗护栏与只读 Worker 卸载、配置审计失败态放开、大规模源冷启动分片让出，以及高频配置写入编译防抖合并四项协同改造，保护 Node.js 共享单线程事件循环与 `/api/livez` 存活探针，杜绝管理端慢查询或冷启动/编译风暴引发整站 502/503 与重启连锁故障。

## 开工前置

1. **S1 → S2 评审与终稿确权（已完成）**：2026-12-22 完成 S2 独立终审（[终审报告](../reviews/2026-12-22-req0296-req0297-s2-final-review.md)），全部发现已闭环并推进至 `S2`。
2. **S3 开发授权（已获得）**：2026-12-22 委托人明示授予 S3 开发授权，授权范围为本 Plan T1–T6，在开发分支 `feat/req-0296-0297-audit-guardrails-blackbox` 实施。
3. **既有原语复用核对**：开工前复核 `webui/server/runtime/heavy-work-capacity.ts`（`withHeavyWorkPermit`）、`webui/server/runtime/latest-coalescer.ts`、`webui/server/runtime/wal-role-commit-worker.ts` 与 `webui/server/admin/yield-slices.ts` 的导出签名，禁止重复造轮子。
4. **UAT 环境与夹具**：S3 实施完成后按 `UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF` 分层执行：功能臂（`AAGC-R0`、`AAGC-01`–`03`、`AAGC-05`、`AAGC-07`–`08`）在最低充分档 `lean` 执行；百万级审计行与 3,500 源冷启动压测臂（`AAGC-04`、`AAGC-06`）在 `scale` 档隔离容器执行（水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），并配合真实 Chrome `1920×1080` 完成 E1–E18 核验。

## 1. 实施策略与波次划分

本需求拆分为 **3 个顺序波次（6 个原子任务 T1–T6）**，坚持“审计查询止血与失败态可见性 → 冷启动与编译防阻塞 → 前端消费与全链路回归”的顺序推进，每一步均具备独立单测与独立回滚能力。

> **阶段门禁声明**：2026-12-22 委托人明示授予 `S3` 开发授权，以下 T1–T6 已获授权实施；授权范围外的运行态改动仍须另行授权。

### Wave 1：管理端审计护栏、Worker 卸载与配置审计失败态放开（T1、T2、T3）

#### T1：`GET /api/admin/audit` 默认 24h 时间窗与最大 31 天上限护栏
- **归属文件**：
  - `webui/server/admin/audit.ts`
  - 新增/补充单测：`webui/server/__tests__/admin-audit-guardrails.test.ts`
- **关键改动**：
  1. 解析 `since`/`until`：缺省时自动收敛为 `[now - 24h, now]`，并在成功响应体中增量返回 `effectiveWindow: { since, until, defaulted: boolean }`。
  2. 显式时间窗跨度 > 31 天时立即拒绝并返回 `400` 标准信封 `{ ok: false, error: { code: "AUDIT_TIME_RANGE_EXCEEDED", message, detail: { maxDays: 31, requestedDays } } }`。
  3. 覆盖边界场景：仅传 `since`、仅传 `until`、`since > until`、非法时间戳与精确 31 天临界值（对应 `SC-01`、`SC-02`、`SC-08`）。

#### T2：调用审计列表与重聚合解耦、30s TTL 缓存、只读 Worker 与并发许可保护
- **归属文件**：
  - `webui/server/admin/audit.ts`
  - `webui/server/runtime/heavy-work-capacity.ts`
  - 新增只读 Worker 模块（参照 `webui/server/runtime/wal-role-commit-worker.ts` 模式）
  - 新增单测：`webui/server/__tests__/admin-audit-worker-permit.test.ts`
- **关键改动**：
  1. 默认列表请求仅执行带时间索引与 `LIMIT` 的轻量分页查询，跳过全表 `COUNT(*)` / `SUM(CASE WHEN ...)` / `GROUP BY primaryStatus`。
  2. 显式传入 `includeSummary=1` 时，优先查 `(since, until, filterHash)` 内存短 TTL 缓存（默认 30s，支持 `LUCY_AUDIT_SUMMARY_CACHE_TTL_MS` 覆盖）。
  3. 缓存未命中时，在 `webui/server/runtime/heavy-work-capacity.ts` 扩展 `HeavyWorkClass`（及 `CLASS_ORDER`）新增 `"audit_summary"`，以对象签名 `withHeavyWorkPermit({ class: "audit_summary", identity, deadlineMs: 5000, signal, run })` 申请并发许可，路由层捕获 `WorkloadCapacityBusyError` 映射为 `503 AUDIT_QUERY_BUSY` + `Retry-After`；获许可后将重聚合下沉至 `readonly: true` SQLite Worker 线程执行（超时默认 5s）。
  4. 汇总超时或 Worker 忙降级时，仍返回已取回的分页列表并标注 `summaryDegraded: true`，保证主线程 `/api/livez` 在百万级模拟审计行并发压测下 P99 < 200ms（对应 `SC-03`、`SC-04`）。

#### T3：`GET /api/admin/config-audit` 与 `/export.csv` 放开 `writeStatus` 过滤与脱敏 `errorReason`
- **归属文件**：
  - `webui/server/admin/audit.ts`（~4319–4466 行）
  - 新增单测：`webui/server/__tests__/config-audit-write-status.test.ts`
- **关键改动**：
  1. 抽取公共参数校验与条件构建函数：默认 `writeStatus = "committed"`，允许枚举 `committed | failed | pending | rolled_back | all`；非法值返回 `400 INVALID_WRITE_STATUS` 并列出允许值。
  2. 移除硬编码 `conditions.push("write_status = 'committed'")`，仅在 `writeStatus !== "all"` 时按参数化绑定过滤。
  3. 补齐 `GET /api/admin/config-audit`（当前 4345 行 `SELECT` 缺该列）与 `/export.csv` 的 `error_reason` 列查询，列表 JSON 与 `/export.csv` 统一输出 `writeStatus` 与经既有脱敏过滤器截断处理的 `errorReason`，保证列表与导出结果严格一致（对应 `SC-05`、`SC-08`）。

---

### Wave 2：大规模源冷启动分片让出与高频配置写入合并编译（T4、T5）

#### T4：3,378+ 源冷启动装载分片让出事件循环保护 `/api/livez`
- **归属文件**：
  - 启动期源清单加载与语义索引预热路径（复用 `webui/server/admin/yield-slices.ts`）
  - 新增冷启动基准/回归脚本与单测
- **关键改动**：
  1. 在全量源目录扫描与 YAML/策略解析循环中引入分片让出预算（默认每 20ms 或每 50–100 源调用 `yieldToEventLoop()`）。
  2. 验证 3,500 源模拟冷启动期间 `/api/livez` 持续返回 `200 OK`，事件循环单次最大停顿 < 1,000ms（消除 5.6–11.3s 长停顿，对应 `SC-06`）。

#### T5：高频配置写入可合并的策略编译接入防抖合并（v1.1 不做 Worker 卸载，见 Spec D4）
- **归属文件**：
  - 配置写入触发 `acl_policy_compile` / reload 编排路径（复用 `webui/server/runtime/latest-coalescer.ts`）
  - 新增单测：`webui/server/__tests__/policy-compile-coalescer.test.ts`
- **关键改动**：
  1. 连接创建（`catalog_asset_upload_api`）的无参全量重编译接入 `scheduleCoalescedPolicyCompile()`（启用表更新在 ktx.yaml 写锁内已串行，保持直接编译）（默认合并窗口 300ms，`LUCY_POLICY_COMPILE_COALESCE_MS` 可调），合并短窗内冗余重算（对应 `SC-07`）。
  2. 按暂存 `access.yaml` 编译的路径（如 `row_policy_update`）不合并；不做编译 Worker 卸载，以 `SC-06`/`SC-07` 实测为判据（Spec v1.1 D4）。

---

### Wave 3：WebUI 管理端消费与全链路回归（T6）

#### T6：`/admin/audit` 与 `/admin/config-audit` 前端 E1–E18 消费及 UAT 执行
- **归属文件**：
  - WebUI `/admin/audit` 与 `/admin/config-audit` 页面组件与 API 类型定义
  - 对应前端组件单测与 UAT 实跑报告
- **关键改动**：
  1. `/admin/audit` 首访默认填入最近 24h 时间窗，展示 `effectiveWindow`、`summaryDegraded` 顶部提示与局部汇总骨架加载态；处理 `400 AUDIT_TIME_RANGE_EXCEEDED` 与 `503 AUDIT_QUERY_BUSY`（保留已选筛选条件，禁止静默自动重试）。
  2. `/admin/config-audit` 增加 `writeStatus` 筛选器（默认 `committed`，支持 `failed`/`pending`/`rolled_back`/`all`），展示状态徽标与 `errorReason`，并将 `writeStatus` 透传至 CSV 导出。
  3. 执行前后端全量相关单测、类型检查，并按 [`UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF`](../qa/uat/suites/admin-audit-guardrails-compile-relief/suite.md) 完成 `AAGC-R0` 与 `AAGC-01`–`AAGC-08` 实跑及真实 Chrome `1920×1080` E1–E18 截图留证。

---

## 2. 测试矩阵

| 层级 | 测试文件 / 套件 | 覆盖目标 |
| --- | --- | --- |
| 后端单测（审计护栏） | `webui/server/__tests__/admin-audit-guardrails.test.ts` | `SC-01`, `SC-02`, `SC-08` |
| 后端单测（Worker 与限流） | `webui/server/__tests__/admin-audit-worker-permit.test.ts` | `SC-03` |
| 后端单测（配置审计失败态） | `webui/server/__tests__/config-audit-write-status.test.ts` | `SC-05`, `SC-08` |
| 后端单测（编译合并） | `webui/server/__tests__/policy-compile-coalescer.test.ts` | `SC-07` |
| 性能与保活压测 | 百万级审计行并发压测 + 3,500 源冷启动 `/api/livez` 采样脚本 | `SC-04`, `SC-06` |
| 前端组件单测 | `/admin/audit` 与 `/admin/config-audit` 状态/筛选/导出单测 | `E1`–`E18` |
| 端到端 UAT | `UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF`（`AAGC-R0`, `AAGC-01`–`AAGC-08`） | `SC-01`–`SC-08` 全链路 |

---

## 3. 回滚与降级方案

- **运行参数降级**：支持通过环境变量 `LUCY_AUDIT_SUMMARY_CACHE_TTL_MS` 调整汇总缓存 TTL；当只读 Worker 出现异常或超时时自动降级为 `summaryDegraded: true` 并保障分页明细列表可用。
- **代码级回滚**：本条不修改 SQLite 审计库表结构、不改持久化配置文件格式，任一波次出现回归均可按 commit 直接 revert，零数据迁移回滚风险。

---

## 验收

- 以 Spec SC-01–SC-08 为准：默认 24h 时间窗与 31 天上限生效、列表与重聚合解耦、`includeSummary=1` 走 30s TTL 缓存 + 只读 Worker + `withHeavyWorkPermit`（超限 `503 AUDIT_QUERY_BUSY` + `Retry-After`，超时 `summaryDegraded: true`）、百万行重查询期间 `/api/livez` P99 < 200ms、`config-audit` 与 `/export.csv` 支持 `writeStatus` 全枚举过滤及脱敏 `errorReason`、3,500 源冷启动最大停顿 < 1,000ms、5 次连续配置写入防抖合并且最终态一致、旧调用方零破坏。
- 前台浏览器验证：真实 Chrome `1920×1080` 按 Spec 元素清单 E1–E18 实测并留证；未执行前不得宣称已完成。

## 完成定义

- Spec/Plan/UAT 经对抗性审阅、S2 终稿确权并获委托人 S3 开发授权后，T1–T6 全部落地且前后端单测、压测基线与类型检查全绿。
- UAT 套件 `UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF`（`AAGC-R0` 与 `AAGC-01`–`AAGC-08`）实跑全绿，证据回填至 `docs/qa/uat/INDEX.md` 与 `docs/governance/e2e-ledger.md`。
- 关联问题台账 `LUCY-010` 状态同步更新；未实跑前不虚标 S5。

## 浏览器验证

- 路由：/admin/audit、/admin/config-audit
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：未执行
