# REQ-0301 调用审计增强读移出主线程 S5 功能合同收口记录

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0301 S5 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Codex（KSXC 主会话） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0301 Spec v1.0](../specs/lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md) · [Plan v1.0](../plans/lucy-20261222-req0301-audit-trace-read-off-main-thread-plan.md) · 隔离 Docker `scale` UAT 跑次 |
| 适用范围 | REQ-0301 S4→S5 功能合同收口 |
| 输出位置 | `docs/reviews/2026-12-23-req0301-s5-closure-record.md` |

| 字段 | 内容 |
| --- | --- |
| 稳定 ID | `REQ-0301` |
| 目标版本 | `v0.44.1`（挂车补丁候选；不入既有核心分母） |
| 闭口层级 | 功能合同（S5；≠ 可上线；≠ 发布取证；≠ 替代 Release Gate） |
| 最终判定 | **PASS** |
| 候选提交 | `4fbcaeb9bc80daa8188978ecdec00a4d691265ad`（`gitDirty=false`，开发分支 `feat/req0301-audit-trace-read-worker`，待 PR 合入 `main`） |
| 候选镜像 | `project-lucy:uat-req0301-day0`（`sha256:3960b03a965f21c7cbb48b1653bdee8fc53ae82191c27d47a4971f84cd8f1d53`，`LUCY_GIT_SHA=4fbcaeb9…`、`LUCY_GIT_DIRTY=0`，KTX `0.16.0`） |
| UAT 证据 | [UAT-SUITE-REQ0301-AUDIT-TRACE-READ-WORKER](../qa/uat/suites/req0301-audit-trace-read-worker/suite.md) · [2026-12-23 跑次报告](../qa/uat/suites/req0301-audit-trace-read-worker/runs/2026-12-23-req0301-scale-day0/report.md) · [INDEX](../qa/uat/INDEX.md) |
| 环境 | 隔离 Docker `scale`（Compose 项目 `lucy-uat-req0301`，`mem_limit=2g`、`cpus=2.0`，WebUI `55303`，复用 100 万行 named volume `lucy-w1a-scale_lucy-demo-data`）；真实前台 Chrome `1920×1080` |

## 1. 覆盖承诺与验收逐项核对

| 承诺 / SC | 范围 | 证据来源 | 结果 |
| --- | --- | --- | --- |
| SC-01 合同零回归 | `calls`/`turns`/`facets`、readToken 续页、水位失效、`security.db` 回查、`projectionStatus` | `audit-inquiry-trace-contract.test.ts` 11/11 + `audit-inquiry-trace-watermark.test.ts` + 单测文件库回查 | PASS |
| SC-02 主线程解耦与探针保活 | 100 万行卷 24h 密集窗（14,300 行）下 1/2/4 管理员持续并发；`/api/livez` 采样 | c=1/2/4 各 15s：livez 全 200，P99 **3/11/17ms**（max 8/29/41ms）；容器 PID 1008365 不变、0 重启；内存峰值 1106.4MB | PASS |
| SC-03 行数上限 | 默认上限 + 约 50k 窗口 200 + 超限 400 | 2C/2Gi 实测 95k 行窗口在 256MB 堆下 OOM 后按 D2 收敛默认上限至 `50,000`；49,589 行窗口 200 / 446ms；95,258 行窗口 400 `AUDIT_TRACE_WINDOW_TOO_LARGE`（`maxRows=50000`） | PASS |
| SC-04 堆隔离防 OOM | 低堆上限触发 Worker OOM；主进程存活 | 单测 `heap=16` + scale 95k 实测：`503 AUDIT_TRACE_READ_OVERLOADED`（`Retry-After: 3`）、主进程 PID 不变、livez 全 200 | PASS |
| SC-05 并发限流与超时清理 | 单用户 3 并发、超载 503、超时、断连 | 单测 9/9（3 并发 200；第 5 并发 503 `AUDIT_QUERY_BUSY`；timeout 503 `AUDIT_TRACE_READ_TIMEOUT`；abort → `HEAVY_WORK_ABORTED` + `settled`） | PASS |
| SC-06 安全边界 | Worker 双只读库、无 HMAC/写句柄 | 源码守卫 + 运行时 `security.db` 回查（delivery 非 unknown） | PASS |
| SC-07 兼容性 | `legacy` 与 `handleTraceTurnDetail` 零变化；真实浏览器 `/admin/audit` | legacy 无 `traceRead`、detail 200；Chrome 默认 306ms / 密集 24h 页面 170ms 对 API 137ms / 切 tabs 516ms 对 API 504ms | PASS |

## 2. 单测与类型检查证据

- `server/__tests__/req0301-audit-trace-read-worker.test.ts`：**9/9 PASS**。
- 回归 5 文件 + 专项合计 **6 文件 60/60 PASS**。
- `cd webui && npx tsc --noEmit --incremental false -p tsconfig.json`：**exit 0**。

## 3. Docker UAT 与证据指针

- 跑次报告：[report.md](../qa/uat/suites/req0301-audit-trace-read-worker/runs/2026-12-23-req0301-scale-day0/report.md)。
- 原始证据：`req0301-day0.json`、`req0301-browser.json`、`req0301-load.json`、`prefix-95k-overload.json`、`browser-audit-calls.png`。
- 清理：`docker compose -p lucy-uat-req0301 ... down` 保留 named volume；临时 3 名 operator 管理员与安全库已还原为跑前备份。

## 4. 保留边界与 Finding

- **F-01 100k → 50k 收敛**：按 Spec D2 允许项执行；依据为 2C/2Gi/256MB 堆下 95,258 行窗口实测 `503 AUDIT_TRACE_READ_OVERLOADED`（`prefix-95k-overload.json`），收敛后默认上限 `50,000` 并保留 `LUCY_AUDIT_TRACE_MAX_ROWS` 覆写。
- **F-02 预热 Worker 决策**：tsx/esm 冷起实测 198–262ms（>150ms），按 Spec D3 采用容量 1、30s 空闲回收预热 Worker；每 job 短开短关只读 DB，异常/超时/OOM 销毁重建。
- **F-03 复用的 scale 卷时间窗**：`lucy-w1a-scale_lucy-demo-data` 最新数据为 2026-12-16，密集 24h 窗口固定在 `2026-12-08T00:00Z..2026-12-09T00:00Z`（14,300 行）；未重灌数据。
- **F-04 非 WebUI 面变更**：本需求豁免交互合同，不修改 `webui/src/`；浏览器臂仅作页面加载/API 分列计时回归。

## 5. 收口结论

`REQ-0301` 的 7 条验收标准均在单测、回归与隔离 Docker `scale` UAT 中通过，测试台判定 **PASS**。据此推进 `S3 → S5`，同步 `docs/specs/`、`docs/plans/`、`docs/backlog/README.md`、`docs/releases/v0.44.1-scope.md`、`docs/qa/uat/INDEX.md` 与 `docs/governance/e2e-ledger.md`。本记录不构成上线批准，不替代 Release Gate。

## 6. 收口门禁复核（2026-12-23）

| 门禁 | 退出码 | 结果 |
| --- | --- | --- |
| `npm run lint:spec-docs` | 0 | 通过 |
| `npm run lint:e2e-ledger` | 0 | 勾连行 195；违规 0 |
| `npm run lint:inventory-stage` | 0 | 需求池阶段同码通过 |
| `npm run lint:uat-verdict` | 0 | 套件行 162；strict 违规 0；本次新套件零违规 |
| `cd webui && npx tsc --noEmit --incremental false -p tsconfig.json` | 0 | 通过 |
