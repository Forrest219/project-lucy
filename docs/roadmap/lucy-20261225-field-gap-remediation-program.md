# 2026-12-25 现场故障修复总纲（Program Roadmap）

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 规划路线图（Program Roadmap，非功能 Spec） |
| 版本 | `v1.0` |
| 状态 | S2｜终稿已确权（三项子 Spec 已完成源码级对抗评审与 S2 设计冻结，待委托人分批授予 S3 开发授权；未改运行代码，≠ 可上线） |
| 授权边界 | 仅允许 S2 文档冻结、跨版本发布节奏编排与运维升级门禁定义；各子 REQ 须分别取得委托人明示 S3 开发授权后方可改运行代码，禁止越权改码或宣称可上线 |
| 覆盖版本 | `v0.44.3`（P0 紧急止血 `REQ-0316`）→ `v0.45.0`（P0 热重载无损 `REQ-0319`）→ `v0.46.0`（P1 重负载隔离 `REQ-0318`） |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 关联需求 | [REQ-0316](../backlog/entries/REQ-0316-runtime-stall-watchdog-and-telemetry-hygiene.md) · [REQ-0319](../backlog/entries/REQ-0319-reload-zero-disruption-and-session-resilience.md) · [REQ-0318](../backlog/entries/REQ-0318-async-detail-export-and-concurrency-isolation.md) |
| 协同门禁依赖 | `REQ-0317`（UAT 防 503 洗绿与进程连续性硬门禁，分支 `fix/uat-greenwash-and-process-runid-gate` 提交 `ed58e5f6` 已冻结 S2；原现场热重载条已顺延重编为 `REQ-0319` 以消除 ID 冲突） |
| 独立终审 | [REQ-0316/0319/0318 S2 独立终审与 REQ-0317 协同评审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| 更新日期 | 2026-12-25 |

> 2026-12-27 更新：委托人已授予 `REQ-0319` 与 `REQ-0318` S3 开发授权；`REQ-0318` 按[并行裁定记录](../reviews/2026-12-27-req0318-s3-authorization-and-parallel-with-0319.md)与 `REQ-0319` 并行推进（实栈 UAT 排在 `REQ-0319` 并入镜像后）；REQ-0319 / REQ-0327 / 腾讯云日测套件的综合收口计划见 [502/503 稳定性收口总纲](lucy-20261227-502-503-stability-closure-program.md)。

## 背景与跨层根因全景

基于 `20-现场故障与取证` 与 `证据/运维取证-20261225/`（`cgroup.txt`、`clock.txt`、`config-change-actors.txt`、`container-7.log`、`container-8.log`、`deploy.yaml`、`describe-pod.txt`、`docker-entrypoint.sh`、`entrypoint.txt`、`env-redacted.txt`）及 `origin/main`（`0.44.2`）源码对照，现场连续断流、Pod `Exit 143` 重启与 `503`/`404` 风暴由 **4 层叠加问题** 共同引发：

1. **运行时主线程阻塞 + Watchdog 缺陷（直接诱发 111–116s 断流与 `Exit 143`）**：`webui/server/trace/evidence.ts` 同步 `dbstat` 扫描与 `policy_compile` 长耗时阻塞主线程 → 触发 `confirmed_stall` → `scripts/runtime/docker-entrypoint.sh:1357-1367` 在 `budget denied`（`LUCY_WEBUI_RETRY_AFTER_MS > 0`）的 `else` 分支仍调用 `lucy_stop_webui_for_replace` 杀进程并置 `cooling=1` 且不拉起替代进程 → 精确 60.0s 后 Kubelet `SIGTERM` 强杀容器。
2. **热重载硬 `503` + 多管理员并发写配置（直接诱发 71x `503` 与 `404` 会话风暴）**：`webui/server/proxy/mcp-proxy.ts:15415-15447`（及 `11654`/`13402`）在 `EXECUTION_RUNTIME_RELOADING` / `SERVICE_DRAINING` 期间硬返回无 `Retry-After` 的 `503` 并切断存量 SSE 流（`44x subscription_closed_before_finish`、`91x clientAborted`、`32–54x /mcp 404`；既有 `waitForTableReload` 仅覆盖 `enabledTables` 的 `POST` 入口），叠加 `local-admin` / `lucy_admin` 8 会话并发写配置放大重载窗口。
3. **重负载长尾挤占**：大明细同步序列化、未压缩大载荷传输及交互/批量共享并发池，在 2C 受限容器下加剧尾延迟。
4. **K8s / Helm 升级配置漂移（非代码缺陷，但放大故障半径）**：客户现场 `deploy.yaml`（`helm.sh/chart: lucy-0.2.10`）仍将 `startupProbe`/`readinessProbe`/`livenessProbe` 全部指向 `/api/health`（`livenessProbe`: `periodSeconds=30, timeoutSeconds=5, failureThreshold=3`）且将 `initContainers`（`project-migrate`、`secrets-sync`）锁死在 `0.40.0`，偏离 `origin/main` 的 `deploy/k8s/helm/lucy/values.yaml`（`/api/readyz` + `/api/livez`，`periodSeconds=10, timeoutSeconds=3, failureThreshold=6`）；`cgroup.txt` 显示 `limits.cpu: "2"` 下 CPU 节流达 **6.15%**（`389.4s`），而 `memory.peak=1132MB` vs `2Gi`（`oom=0`）。

## 与 `REQ-0317`（`ed58e5f6`，UAT 防洗绿与进程连续性硬门禁）的协同、边界与依赖

| 维度 | `REQ-0317`（`ed58e5f6`，S2 工程门禁） | 本计划套件（`REQ-0316` / `REQ-0319` / `REQ-0318`，S2 运行时修复） | 协同裁定 |
| --- | --- | --- | --- |
| **编号去重** | 稳定 ID `REQ-0317` 已先于 `fix/uat-greenwash-and-process-runid-gate` 冻结为 S2 | 原 S1 草案中的热重载条目重编为 **`REQ-0319`**，消除跨分支合入 ID 冲突 | `REQ-0317` 归工程门禁；`REQ-0316`/`0319`/`0318` 归现场止血三列车 |
| **代码改动面** | 仅改 `scripts/uat/`、`scripts/lint/` 与 CI 契约测试；**零改动** `webui/server/`、`webui/src/`、`scripts/runtime/` | 仅改运行时与服务端代码（`scripts/runtime/docker-entrypoint.sh`、`webui/server/*`）并新增各自 UAT 套件 | **零代码重叠**，可并行合入且无文件冲突 |
| **Supervisor 黑盒契约** | `process-continuity-gate.mjs` 与 `stability-sentinel.mjs --mode=gate` 强依赖 `/data/lucy/.ktx-ui/runtime-heartbeat.json`、`causal-diagnostics.jsonl`（`unclean_exit_detected`）及 `/api/admin/diagnostics/runtime-summary` + `causal` | `REQ-0316` G-01 修改 `docker-entrypoint.sh:1357-1367` 的 Watchdog 预算分支 | `REQ-0316` **严禁破坏**黑盒心跳与 `unclean_exit_detected` 写入：`budget_denied_hold` 须保持 `processRunId` 不变；真实替换后须正常产生新 `processRunId` 与 `unclean_exit_detected` |
| **UAT 验收门禁依赖** | 交付共享 `process-continuity-gate.mjs`、`stability-sentinel.mjs --mode=gate` 与 `npm run lint:uat-anti-greenwash`（新增脚本零基线豁免） | `REQ-0316`/`0319`/`0318` 新增 UAT 脚本均落 `scripts/uat/` | **强制单向依赖**：`REQ-0316`/`0319`/`0318` 的 UAT 脚本必须接入 `process-continuity-gate` / `stability-sentinel --mode=gate` 并零违规通过 `lint:uat-anti-greenwash`，杜绝假绿 |
| **503 / 429 语义边界** | `AAGC-04`/`UGCG-04` 验证 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY`（`heavy-work-capacity.ts`）绝不被洗绿 | `REQ-0319` 治理 MCP 代理 `503`（`EXECUTION_RUNTIME_RELOADING`/`SERVICE_DRAINING`）并加 `Retry-After`；`REQ-0318` 将 MCP/导出双泳道限流定为 `429 CONCURRENCY_LIMIT_EXCEEDED` | **语义严格解耦**：`REQ-0319`/`0318` 不修改 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 限流槽位与缓存合同，不破坏 `REQ-0317` 负控用例 |

## 三阶段发布列车与依赖关系

| 发布列车 | 需求编号 | 优先级 | 核心目标 | 前置依赖 | 验收套件 |
| --- | --- | --- | --- | --- | --- |
| `v0.44.3` | [REQ-0316](../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md) | P0 紧急止血 | Watchdog `budget denied` 禁止杀进程不拉起；`trace/evidence` 去 `dbstat` 分批让出与 `auto_vacuum=INCREMENTAL` 收敛；`resolveAmbiguityCatalogForGuard` fence 缓存 + `policy_compile` 让出；`ServerResponse` 监听器防泄漏 + `diagnostic-collector` 单飞与优雅超时阶梯；`dataQaInstructions` 兜底；`GET /mcp 404` 遥测净化 | 无代码前置（建议与 `REQ-0317` UAT 门禁同步落地以护航 UAT） | [`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`](../qa/uat/suites/req0316-runtime-stall-watchdog/suite.md) |
| `v0.45.0` | [REQ-0319](../specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md) | P0 架构治本 | `EXECUTION_RUNTIME_RELOADING`/`SERVICE_DRAINING` 标准 `Retry-After` 与 `retryable` 合同；将现有 `waitForTableReload` 泛化为短窗口准入缓冲（`4000ms`/`256`，覆 `POST`/`GET /mcp`）+ SSE 优雅排空；多管理员配置写入去抖合批（`ReloadCoordinator`）；重启孤儿执行态收敛 + MCP `session_expired` 自动重建 | 强依赖 `REQ-0316`（主线程不假死、`onResponseCleanup` 注册器就绪）与 `REQ-0317`（UAT 防洗绿/连续性门禁） | [`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`](../qa/uat/suites/req0319-reload-zero-disruption/suite.md) |
| `v0.46.0` | [REQ-0318](../specs/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-spec.md) | P1 弹性隔离 | 大明细异步导出（流式 CSV/JSONL + TTL 清理）；非 SSE 响应 `br`/`gzip` 协商压缩；令牌级 `interactive`/`batch` 双泳道隔离（超限 `429` + `Retry-After`，与 `503` 彻底解耦） | 依赖 `REQ-0316`、`REQ-0319` 与 `REQ-0317` 稳定收口 | [`UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT`](../qa/uat/suites/req0318-async-detail-export/suite.md) |

```text
[工程门禁] REQ-0317 (ed58e5f6, S2: UAT 防 503 洗绿 + processRunId 连续性硬门禁)
    │  (约束并护航以下全部三列车的 UAT 脚本与实栈验收)
    ▼
[v0.44.3] REQ-0316 (运行时止血 + 主线程防阻塞 + 监听器清理 + 遥测净化)
    │
    ├──▶ 同步执行：运维升级门禁 G-K8S-01 ~ G-K8S-04（探针/initContainers/CPU配额对齐）
    │
    ▼
[v0.45.0] REQ-0319 (准入缓冲 + Retry-After + 多管理员合批 + 会话自愈)
    │
    ▼
[v0.46.0] REQ-0318 (大明细异步导出 + br/gzip 压缩 + 令牌级双泳道 429 隔离)
```

## K8s / Helm 升级漂移门禁（随 `v0.44.3` 发布同步下发）

以下 4 项为客户集群升级 `v0.44.3` 时的**强制发布核查门禁**（Release Gate），避免旧 Helm values 覆盖主干修复：

| 门禁编号 | 检查项 | 现场漂移现状（`deploy.yaml` / `cgroup.txt`） | 合规基线目标 |
| --- | --- | --- | --- |
| `G-K8S-01` | 存活探针路径与容忍窗 | `livenessProbe` 指向 `/api/health`（`period=30s, timeout=5s, failureThreshold=3`） | 对齐主干 `values.yaml`：`livenessProbe=/api/livez`（`period=10s, timeout=3s, failureThreshold=6`） |
| `G-K8S-02` | 就绪探针路径分离 | `readinessProbe` 指向 `/api/health`，与存活探针耦合 | 对齐主干 `values.yaml`：`readinessProbe=/api/readyz`，实现重载/排空摘流与进程存活解耦 |
| `G-K8S-03` | `initContainers` 版本一致性 | `project-migrate`、`secrets-sync` 锁死在 `0.40.0` | 强制与主容器镜像版本同步升级（如 `0.44.3` / `0.45.0`），严禁跨大版本混跑 |
| `G-K8S-04` | CPU 限额与节流率基线 | `limits.cpu: "2"` 下 `nr_throttled` 达 `6.15%`（`389.4s`） | 生产多管理员+并发 MCP 节点推荐升级至 `4C`（或确保 `cgroup` CPU 节流率 `< 2%`）；内存维持 `>= 2Gi`（建议 `4Gi` 留足导出与编译余量） |

## 治理与推进节奏

1. **S2 → S3 授权顺序**：优先推动 `REQ-0317`（UAT 硬门禁，零运行代码）与 `REQ-0316`（`v0.44.3` P0 紧急止血）同步获 S3 开发授权；随后启动 `REQ-0319`（`v0.45.0` P0 热重载治理）；`REQ-0318`（`v0.46.0` P1）已于 2026-12-27 获 S3，按[并行裁定记录](../reviews/2026-12-27-req0318-s3-authorization-and-parallel-with-0319.md)与 `REQ-0319` 并行推进。
2. **发版收口原则**：任一子 REQ 完成开发与 UAT 仅代表其自身功能合同闭口，整体现场稳定性收口须同时满足对应版本的代码 UAT（带 `REQ-0317` 进程连续性门禁）与 `G-K8S-01 ~ G-K8S-04` 运维核查门禁。
