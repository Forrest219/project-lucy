# REQ-0316 S3→S5 功能合同收口记录（2026-12-26）

| 字段 | 内容 |
| --- | --- |
| 需求 ID | [REQ-0316](../backlog/entries/REQ-0316-runtime-stall-watchdog-and-telemetry-hygiene.md) |
| Spec / Plan | [Spec v1.0](../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md) · [Plan v1.0](../plans/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-plan.md) |
| S2 独立终审 | [2026-12-25 REQ-0316/0319/0318 S2 独立终审与 REQ-0317 协同评审](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| 候选提交 / 镜像 | `c30ba89b1c14157fa99ccfec983754fc222adacd`（`cursor/req0316-runtime-stall-efe2`，含 `origin/main@d1d9c44f`；`gitDirty=false`）· 镜像 `project-lucy:uat-req0316-r3` = `sha256:db03c69647fa49bcd0abe4eedd6f67ba2873d45348c25ef1fd8a9f8307210399`；soak 夹具修复另提交 `54b35473c`（仅改 `scripts/uat/run-req0316-soak.mjs`） |
| UAT 套件与跑次 | `UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG` · [2026-12-26 lean 2C/4Gi 跑次报告](../qa/uat/suites/req0316-runtime-stall-watchdog/runs/2026-12-26-req0316-lean-2c4g/report.md) |
| 结论 | **S5｜功能合同已收口（PASS）**；`mip local` 局部对照无回退；≠ 可上线；≠ 替代 Release Gate |

## 收口依据

1. **隔离 Docker `lean` 2C/4Gi Day-0（镜像 `project-lucy:uat-req0316-r3 @ c30ba89b1`，`gitDirty=false`）**：`UAT-0316-R0`、`01`、`02`、`03`、`04`、`05`、`06`、`07` 全 PASS——Watchdog `budget_denied_hold` 保活平滑恢复（冻结 7,786ms、PID/`processRunId` 不变）；连续 3 次替换失败 4,062ms 内 `circuit_open_exit` 且无 60s 悬空；50k trace 清理 `/api/internal/liveness-progress` P99 77ms、服务端 `eventLoop.maxMs 48.2ms`、无 `dbstat` 全扫、`auto_vacuum` 节流告警 0；500 行级策略编译 `maxSliceMs 0.59ms`、`/api/livez` P99 74.6ms、fence 缓存命中率 0.995；`MaxListenersExceededWarning=0`、诊断采集单飞 `accepted=1 / busy=4`、SIGTERM 升级路径正常；`dataQaInstructions` 内建兜底 291 字符且 `GET /mcp 404` 不计业务用量；干净写窗两笔授权写成功且纯 MCP 查数前后成功。
2. **第二梯队 15 分钟 2C/4Gi 混部压测**：50 路错峰 MCP 客户端（12.5 rps，11,224/11,224 HTTP 200 零错误）+ 30 轮 90,000 条旧 trace 写入/清理 + 10 次 500 行级策略编译（含初始提交），全程挂接 `stability-sentinel --mode=gate` 与 `process-continuity-gate`：liveness-progress 4,373 样本 100% 200、P99 39ms（<150ms）、max 206ms；watchdog `budget denied` 杀进程 0、`confirmed_stall 0`、`MaxListenersExceededWarning 0`；`processRunId` 恒定且窗口内 `unclean_exit_detected 0`；sentinel PASS（0 violations，`continuityVerified=true`）；夹具清理零残留。
3. **自动化与门禁**：相关 vitest（10 文件 77/77）、`webui` `typecheck`、`scripts/runtime/webui-replace-watchdog.test.mjs`（6/6）、`scripts/lint/server-sync-io-gate.mjs` 及 `npm run lint:uat-anti-greenwash` 全绿。
4. **证据保留与诚实登记**：首次尝试在 OrbStack 2.2.5 旧 VM 上受宿主/VM 定时器抖动阻塞（`attempt0-host-jitter-probe.json`，首败保留）；经授权升级/重装 OrbStack 2.3.1 后恢复基线（容器空 Node P99 21ms / max 23ms）并重跑。压测夹具曾因 seeder 全表 `DELETE … LIKE` 持有 SQLite 写锁触发 watchdog 替换（`attempt1-seeder-lock-hold.json`），改为唯一前缀插入 + retention purge 后重跑全绿；两项均为环境/夹具问题，不代表放低任何门禁阈值。

## 遗留与边界（不洗绿）

1. 第二梯队“长时间停止服务”类测试（数小时 soak、K8s 现场探针延迟）不属于本条功能合同出口，归 Release Gate／发布取证。
2. 本机 OrbStack 2.2.5 旧 VM 存在容器定时器抖动，**正式复核/CI 建议使用 OrbStack 2.3.1**；`network_bridge=false` 为本次恢复时临时调整，未验证是否 2.3.1 必需。
3. 本收口不表示可上线；发布前仍需按发版列车完成 Release Gate 与 K8s 探针漂移核查门禁 `G-K8S-01`–`G-K8S-04`。

## 环境清理

- 隔离栈 `lucy-uat-req0316-s42` 已 `docker compose -p lucy-uat-req0316-s42 … down`（保留 named volume）；熔断负控临时项目 `lucy-req0316-cb-efe2` 已 `down -v`；残留容器 0。
- `uat0316_*` 角色/用户残留 0、旧 trace 残留 0；access.yaml 与备份 SHA 一致。
