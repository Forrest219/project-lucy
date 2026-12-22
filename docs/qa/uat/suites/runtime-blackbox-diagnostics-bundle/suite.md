# UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE` |
| 覆盖需求 | `REQ-0297`（关联缺陷 `LUCY-010`） |
| 对应 Spec | [REQ-0297 Spec](../../../specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md) |
| 对应 Plan | [REQ-0297 Plan](../../../plans/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-plan.md) |
| 验收面 | `UI`（真实 Chrome 1920×1080：`/admin/audit`）+ `API`（Admin REST + 非管理员 403 对照）+ `Runtime`（容器受控 `SIGTERM`/`SIGKILL` 与卡顿注入） |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`RBDB-R0`, `RBDB-01`–`RBDB-07`） |
| 当前状态 | **PASS WITH FINDINGS**（2026-12-22，[跑次](runs/2026-12-22-req0297-uat/report.md)；宿主挂起记为卡顿 → REQ-0303） |

## 验收目标

1. 验证无 K8s Pod Events 与 Nginx access log 权限下，Lucy 在 `.ktx-ui/` 中自包含持久化周期心跳快照、退出遗言（`process_exit`）与非正常重启启动尸检（`unclean_exit_detected`，含 RSS、cgroup 内存限额与最后在途路由）。
2. 验证 `.ktx-ui/http-access.jsonl` 轻量访问日志准确记录状态码、耗时、`clientAborted` 与白名单元数据，严禁泄露 `Authorization`/`Cookie`/请求体/非白名单 query 原值，跳过快速成功 `/api/livez`，并严格执行 24h / 20 MiB 轮转上限且磁盘写失败不崩溃主进程。
3. 验证 >1,000ms 事件循环卡顿自动写入 `event_loop_stall` 并触发 10s 冷却合并。
4. 验证 `GET /api/admin/diagnostics/incident-bundle` 仅限管理员流式导出脱敏故障诊断包，受 `hours<=24` 与 `withHeavyWorkPermit({ class: "diagnostic_bundle", ... })` 护栏保护，且空子日志与超限截断均在 `manifest.json` 如实披露。

## 执行环境要求

- 最低充分夹具档：`lean`（水位定义见 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)），以隔离 Docker Compose 栈运行（支持 cgroup 内存限额配置与受控 `SIGTERM`/`SIGKILL` 信号注入）。
- 真实 Chrome 浏览器（视口 `1920×1080`）完成 `/admin/audit` E1–E9 交互与截图取证（浏览器与 API 耗时分列）。
- 禁止仅靠单测或 mock 页面替代真实容器端到端验收；跑次结束前清理测试容器并 `docker compose down` 保卷。
