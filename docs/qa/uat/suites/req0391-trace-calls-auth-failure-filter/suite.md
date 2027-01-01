# UAT-SUITE-REQ0391-TRACE-CALLS-AUTH-FAILURE-FILTER

REQ-0391 · 访问日志 Trace 路径按调用维度筛选泄漏鉴权失败（含 401）记录修复 · 目标版本 v0.46.0 · S5 · **PASS**（[2027-01-01 跑次](runs/2027-01-01-antigravity-lean-uat.md)）

[Spec](../../../../specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md) · [Plan](../../../../plans/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md)

## 前置与原任务

来源为源码核实的既有 P1-01 合同回归：默认访问日志调用流水路径（`GET /api/admin/audit?traceSchema=1`）按 `tool` 或调用专属维度筛选时混入 `auth_failure_log` 独立 `auth_failure` 记录（以 401 令牌失败为代表，含 404／405／403 入口拒绝），且旧路径 `CALL_SCOPED_ACCESS_GRADES` 遗漏 5 个现行合法 `AccessGrade`、双路径未按 `tokenHashPrefix` 限定 `auth_failure_log`，见[需求正文](../../../../backlog/entries/REQ-0391-trace-calls-auth-failure-filter-parity.md#来源与背景)。核心样例覆盖治理方与运维方在 `/admin/audit`「调用流水」及管理 API 上按工具名与访问等级排查调用时的精确过滤、默认时间线与显式开关保留、`tokenHashPrefix` 精确限定、Worker 隔离及未认证 401／合法恢复。

## 顺序与判定

获 S3 开发授权且候选镜像生效后，在叠加 `docker-compose.customer-stability.yml` 限额的隔离 Docker `lean`（`2C/4Gi`）执行第一梯队 Day-0（约 5–10 分钟）：先跑改前基线对照与 API／Worker 契约用例 `UAT-391-01`～`UAT-391-05`，再于同一容器执行真实前台 Chrome `1920×1080` 防旧路径回退验证 `UAT-391-06`（改前／改后浏览器与 API 分列计时）。本套件不依赖百万行规模卷，无需第二梯队压测。按[判定规则](../../CONVENTIONS.md)逐条记录：必做前提缺失或资源限额不符记 `BLOCKED`，实际违约记 `FAIL`，全部必做达标且具备前台浏览器防回退及分列计时证据方可记 `PASS`。

## 成本和证据

`mip exempt`：本条仅修复管理端只读审计查询过滤逻辑，不改变 MCP 问询执行、权限裁决、缓存或并发调度热路径。开工与合入前按实际 diff 复核，如触及问询执行链路则重新定级。

每次执行按 [CONVENTIONS.md](../../CONVENTIONS.md) 约定新建 `runs/YYYY-MM-DD-<agent>-<short>.md`，记录候选提交、镜像摘要、`docker inspect` 资源限额核验（`2000000000 4294967296`）、脱敏请求与响应摘录（含非空调用 ID 核对与 `traceRead` 防回退证据）、改前／改后前台浏览器与 API 分列计时表、逐项判据及同参数 `docker compose down` 清场记录。不得以单测或 Code Review 代替 UAT。
