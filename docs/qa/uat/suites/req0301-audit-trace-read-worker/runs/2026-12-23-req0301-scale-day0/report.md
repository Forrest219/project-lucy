# REQ-0301 调用审计增强读移出主线程 — 隔离 Docker scale UAT 跑次（2026-12-23）

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0301 隔离 Docker `scale` UAT 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Codex（KSXC 主会话） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0301 Spec v1.0](../../../../../specs/lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md) · [Plan v1.0](../../../../../plans/lucy-20261222-req0301-audit-trace-read-off-main-thread-plan.md) · 分支 `feat/req0301-audit-trace-read-worker` |
| 适用范围 | REQ-0301 S4→S5 功能合同收口 |
| 输出位置 | `docs/qa/uat/suites/req0301-audit-trace-read-worker/runs/2026-12-23-req0301-scale-day0/report.md` |

| 项 | 内容 |
| --- | --- |
| Suite | `UAT-SUITE-REQ0301-AUDIT-TRACE-READ-WORKER` |
| 栈 | 隔离 Compose `lucy-uat-req0301`（`docker-compose.demo.yml` + 本地 override，`mem_limit=2g`、`cpus=2.0`）；WebUI `55303`，MCP `57903` |
| 复用卷 | `lucy-w1a-scale_lucy-demo-data`（`access_log` 1,011,569 行，不重灌） |
| 候选镜像 / git | `project-lucy:uat-req0301-day0` @ `4fbcaeb9bc80daa8188978ecdec00a4d691265ad`，`gitDirty=false`（含默认行上限收敛至 50k 提交） |
| 判定 | **PASS** |

## 结论

`REQ-0301` 在隔离 Docker `scale`（2C/2Gi、复用 100 万行卷）下全项通过：

- 1/2/4 名管理员持续并发访问 `calls`+`turns`+`facets` 全线 200；`/api/livez` **100% 200**，P99 分别为 **3ms / 11ms / 17ms**（max 8/29/41ms），容器 PID 不变、**0 重启**、cgroup 峰值 **1106.4MB**（< 2Gi）。
- 默认上限经 2C/2Gi 实测由 100,000 收敛至 **50,000**：95,258 行窗口在 256MB Worker 堆下返回 `503 AUDIT_TRACE_READ_OVERLOADED`（`Retry-After: 3`，主进程存活、livez 全 200），据此按 Spec D2 收敛；收敛后 95k 窗口快速返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`（`maxRows=50000`），约 49,589 行窗口返回 `200`（446ms）。
- 真实前台 Chrome `/admin/audit`：默认页加载 **306ms**；自定义密集 24h 窗口（14,300 行）**页面 170ms / API 137ms**，渲染 50 行；切问询标签 516ms（API 504ms）。

## 单测与类型检查

- `server/__tests__/req0301-audit-trace-read-worker.test.ts`：**9/9 PASS**（SC-01/03/04/05/06/07；含文件库 `security.db` 回查、49.5k 窗口 200、低堆 OOM、3 并发、忙碌/超时/断连、readonly 源码守卫、legacy/detail）。
- 回归：`audit-inquiry-trace-contract.test.ts`、`audit-inquiry-trace-watermark.test.ts`、`admin-audit-guardrails.test.ts`、`admin-audit-worker-permit.test.ts`、`heavy-work-capacity.test.ts` 共 **51/51 PASS**；合计 **6 文件 60/60 PASS**。
- `cd webui && npx tsc --noEmit --incremental false -p tsconfig.json`：**exit 0**。

## 用例结果

| 用例 | SC | 判定 | 证据要点 |
| --- | --- | --- | --- |
| `RTW-R0` | 前置 | PASS | health 200、`gitSha=4fbcaeb9…`、`gitDirty=false`、Mem=2147483648、NanoCpus=2000000000、livez 200 |
| `RTW-01` | SC-01 | PASS | 24h 密集窗 14,300 行；并发 calls(102ms,total=14300)+turns(408ms)+facets(188ms,ready) 全 200；单测含 `security.db` 回查 `deliveryOutcome.state≠unknown` |
| `RTW-02` | SC-02 | PASS | c=1/2/4 各 15s：96/102/117 请求全 200；livez 149/150/162 采样全 200，P99 3/11/17ms，max 8/29/41ms；容器 pid=1008365 前后一致、restarts=0、内存峰值 1106.4MB |
| `RTW-03` | SC-03 | PASS | 默认上限 50,000；49,589 行窗口 200 / 446ms / total=49,586；95,258 行窗口 400 `AUDIT_TRACE_WINDOW_TOO_LARGE` detail `{rows:95258,maxRows:50000}` |
| `RTW-04` | SC-04 | PASS | 实测 95k 窗口 256MB OOM → 503 `AUDIT_TRACE_READ_OVERLOADED`、`Retry-After: 3`，livez 22/22 200；单测 heap=16 OOM 映射、主进程 PID 不变 |
| `RTW-05` | SC-05 | PASS | 单用户 3 并发全 200；5 并发第 5 个 503 `AUDIT_QUERY_BUSY`+`Retry-After: 3`；timeout=1ms → 503 `AUDIT_TRACE_READ_TIMEOUT` 且后续恢复 200；abort → `HEAVY_WORK_ABORTED` 且 `settled` resolve |
| `RTW-06` | SC-06 | PASS | Worker `readonly:true`/`fileMustExist:true`/`busy_timeout=4000`，源码无 `createHmac`/`getSecurityStore`/`openSecurityStore`；core 无主线程状态模块导入 |
| `RTW-07` | SC-07 | PASS | legacy `/api/admin/audit/turns` 无 `traceRead`；`handleTraceTurnDetail` 200；真实 Chrome `/admin/audit` 分列计时见下 |

## 规模臂实测数据

### 1/2/4 管理员并发（24h 密集窗 14,300 行，每阶段 15s）

| 并发 | 请求数 | 状态 | API P50/P95/P99/max (ms) | livez P50/P95/P99/max (ms) | livez 非 200 |
| --- | --- | --- | --- | --- | --- |
| c=1 | 96 | 96×200 | 306 / 491 / 668 / 668 | 1 / 2 / 3 / 8 | 0 |
| c=2 | 102 | 102×200 | 708 / 1061 / 1140 / 1227 | 1 / 2 / 11 / 29 | 0 |
| c=4 | 117 | 117×200 | 1475 / 1861 / 1953 / 1964 | 1 / 2 / 17 / 41 | 0 |

容器内存峰值 1106.4MB（limit 2048MB），PID 1008365 前后一致，重启 0 次。

### 真实前台浏览器（Chrome，1920×1080，dpr=1）

| 场景 | 浏览器 ms | API ms | 结果 |
| --- | --- | --- | --- |
| 打开 `/admin/audit`（默认 24h） | 306 | 200（calls） | PASS |
| 自定义密集 24h（14,300 行） | 170 | 137 | PASS，渲染 50 行 |
| 切换问询标签 | 516 | 504 | PASS |

### 分列计时（浏览器耗时 vs API 耗时）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 170 ms | 137 ms |

> 代表值取自定义密集 24h 窗口（14,300 行）行；默认页与问询标签计时见上表。

截图：[browser-audit-calls.png](./browser-audit-calls.png)。

## 证据文件

- [req0301-day0.json](./req0301-day0.json)：R0、24h 并发、50k/95k 窗口、livez、内存、容器状态。
- [req0301-browser.json](./req0301-browser.json)：浏览器与 API 分列计时、网络列表。
- [req0301-load.json](./req0301-load.json)：1/2/4 管理员阶段压测明细。
- [prefix-95k-overload.json](./prefix-95k-overload.json)：收敛前 95k 窗口触发 OOM 的实测依据。
- 清理：`docker compose -p lucy-uat-req0301 ... down` 保留 named volume；临时管理员与安全库已还原为跑前备份。
