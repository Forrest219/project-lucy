# REQ-0296／REQ-0297 S3→S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0296／REQ-0297 S3→S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-22 |
| 撰写人 | Claude（Cursor Agent 主会话） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0296 Spec v1.2](../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md) · [REQ-0297 Spec v1.3](../specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md) · [S2 终审](2026-12-22-req0296-req0297-s2-final-review.md) · 两份 UAT 跑次报告 · 开发分支 `feat/req-0296-0297-audit-guardrails-blackbox` |
| 适用范围 | 两条需求同批 S3→S4→S5 台账迁移依据；≠ 可上线 |
| 输出位置 | `docs/reviews/2026-12-22-req0296-req0297-s5-closure-record.md` |

## 结论

| 需求 | 测试台结论 | 阶段 | 跑次 |
|---|---|---|---|
| REQ-0296 | **PASS WITH GAP**（增强读 24h 视图主线程开销 → REQ-0301） | S5 | [跑次报告](../qa/uat/suites/admin-audit-guardrails-compile-relief/runs/2026-12-22-req0296-uat/report.md) |
| REQ-0297 | **PASS WITH FINDINGS**（宿主挂起记为卡顿 → REQ-0303） | S5 | [跑次报告](../qa/uat/suites/runtime-blackbox-diagnostics-bundle/runs/2026-12-22-req0297-uat/report.md) |

委托人 2026-12-22 决定两条先修审计页、复跑双方浏览器后同批收口；本记录即该批次。功能合同收口与测试台结论均 ≠ 可上线；代码在开发分支 `feat/req-0296-0297-audit-guardrails-blackbox`，待 PR 合入 `main`（提交前合规整改见文末）。

## 实施与评审

- 多 agent 实施：后端 B1（审计护栏）、B2（黑匣子）、B3（冷启动与编译合并）、B5（诊断包）、B6（前端）；主会话逐项核对并修正偏离（崩溃钩子不得接管默认语义、退出遗言不记 `error.message`、诊断包改有界缓冲）。
- 异构代码评审两轮：首轮 BLOCK 13 条全部修复；复审 PASS-WITH-NITS，残余注释与 REQ 编号标注已清理，`cold-start-slices` 断言为基线即有的偶发失败，回退到原断言。
- 回归（终版源码，2026-12-22）：`webui` 全量 vitest 904 文件通过／1 跳过，11,125 用例通过／5 跳过，0 失败；`tsc --noEmit` 无错误；`lint:spec-docs`、`lint:e2e-ledger`（违规 0）、`lint:inventory-stage` 通过。

## UAT 期间的委托人决定

| 日期 | 决定 | 落点 |
|---|---|---|
| 2026-12-22 | Worker 卸载改为切片让出＋合并编译；诊断包改有界缓冲 | 两 Spec v1.1 |
| 2026-12-22 | 增强读加行数上限（约 2 万行）并内联报错 | REQ-0296 Spec v1.2 D1.6 |
| 2026-12-22 | AAGC-07 改为间隔大于重载时长的连续写入，并发 503 记既有行为 | REQ-0296 Spec v1.2 SC-07；REQ-0302 |
| 2026-12-22 | 先修审计页、复跑双方浏览器、同批收口 | 本记录 |
| 2026-12-22 | 保留 2 万行上限，增强读移出主线程另立需求；AAGC-04 记 legacy PASS、增强读为已知缺口 | REQ-0301；REQ-0296 跑次报告 |

## UAT 中修复的缺陷

| 需求 | 现象 | 修复 | 回归 |
|---|---|---|---|
| REQ-0296 | 「近 30 天」增强读整窗入内存致 JS 堆溢出，看护重启预算耗尽 | 增强读 20,000 行上限（`AUDIT_TRACE_WINDOW_TOO_LARGE`），精确深链豁免 | 契约单测；浏览器 7d／30d 拒绝且无重启 |
| REQ-0296 | 100 万行时列表 `COUNT(*)` 主线程约 90ms，P99 281ms | `includeSummary=1` 时 COUNT 入 Worker | 真实 Worker 单测；AAGC-04 P99 47ms |
| REQ-0297 | 排空期间心跳覆盖 `cleanExit:true` | 写遗言时停心跳 | 假定时器单测；RBDB-01 |
| REQ-0297 | 访问日志路径为目录时 500 | 跳过非常规文件 | 单测；RBDB-04 |
| REQ-0297 | 有卡顿时徽标与空态仍称「无异常记录」 | 卡顿徽标；空态判据含卡顿 | 面板单测；终版浏览器复核 |

## 转出需求（均 S0，未授权）

- [REQ-0301](../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md)：调用审计增强读移出主线程（P1）
- [REQ-0302](../backlog/entries/REQ-0302-connection-create-policy-lag-after-reload-503.md)：新建连接遇重载 503 后策略未重编译（P2）
- [REQ-0303](../backlog/entries/REQ-0303-event-loop-stall-host-suspend-disambiguation.md)：卡顿抓拍区分宿主挂起（P3）

> 编号注记：本批三条转出需求 2026-12-22 提交前按现行编号顺延为 REQ-0301／REQ-0302／REQ-0303（原拟 0299／0300／0301，避免与在途 REQ-0299／REQ-0300 撞号）。

## 未覆盖与限制

- 截图：会话内浏览器窗口隐藏，截图工具多数超时，状态以无障碍快照与 DOM 原文取证，仅一张 CDP 截图。
- MCP 兼容回归：未改 MCP 问询执行算法，按分级验收免独立 UAT-MIP（见 `suite-faces.json`）；未另跑 MCP 兼容套件，记 `NOT RUN`。
- 客户 K8s／amd64 环境未测。

## 提交前合规整改（2026-12-22，PR 提交前）

- 门禁 `lint:server-sync-io`：黑匣子文件 I/O 改为 `node:fs/promises` 异步（`cgroup-memory.ts`、`runtime-blackbox.ts`、`event-loop-delay.ts`、`process-drain.ts`、`index.ts`、`diagnostics-incident-bundle.ts`）。`SIGTERM`/`SIGINT` 退出遗言在排空循环前 `await`；`uncaughtExceptionMonitor` 崩溃路径改为尽力异步 fire-and-forget，未落盘时由下次启动尸检兜底。REQ-0297 Spec 升 v1.3、Plan 升 v1.2，契约语义与 UAT 结论不变；门禁 PASS（扫描 557 个服务端文件，61 处均在基线内，零新增），相关单测（`runtime-blackbox`／`event-loop-stall-capture`／`incident-bundle`／`process-drain`）54/54 通过。
- 套件与证据格式：`docs/qa/uat/suite-faces.json` 中两份套件 `faces` 由 `["ui","api"]` 规范为 `["webui","api"]`；两份 UAT 跑次报告补标准证据表头与行（REQ-0296：`WebUI 证据 | 前台 | 500 ms | 498 ms`；REQ-0297：`WebUI 证据 | 前台 | 5 ms | 198 ms`）。UAT 结论不变。
- 脱敏：文档、UAT 脚本与单测中的示例凭据改为占位符或常量拼接（不以字面量出现），通过 `lint:evidence-redaction`。
- 跨文档措辞：`docs/README.md`、`docs/plans/README.md` 中 REQ-0297「流式导出」旧措辞改为「有界缓冲导出」，与 Spec/Plan v1.1 决策一致；编号顺延注记见上。
