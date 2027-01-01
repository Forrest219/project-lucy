# UAT-SUITE-REQ0374-AGENT-CONTEXT-CAPACITY-GUARD

REQ-0374 · Agent 上下文容量基线与导入门禁（第一期） · 目标版本 v0.46.0 · S5 · **PASS**（[2027-01-01 跑次](runs/2027-01-01-antigravity-req0374/report.md)）

[Spec](../../../../specs/lucy-20270101-agent-context-capacity-guard-spec.md) · [Plan](../../../../plans/lucy-20270101-agent-context-capacity-guard-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [S2 终审](../../../../reviews/2027-01-01-req0374-s2-independent-review.md) · [测试台](../../INDEX.md)

## 前置与原任务

来源见[需求正文](../../../../backlog/entries/REQ-0374-agent-context-capacity-guard.md)。治理方上传的 wiki、skill、语义 YAML 过大，Agent 与模型无法有效消费，用户却以为已生效。本套件验证：全部第一期预览与保存入口在入库前给出一致的容量建议、建议值来自本机 3 组主流组合的可复现一次实测、内置资产拆分不退化、合法用户仍可保存与读取。

## 顺序与判定

获 S3 开发授权且候选镜像生效后，Day-0 先跑 `UAT-374-05`、`UAT-374-08`、`UAT-374-11`，首败即留证。按[判定规则](../../CONVENTIONS.md#判定)记录：前提缺失记 `BLOCKED`（含任一冻结 Agent CLI 认证缺失时 `UAT-374-04` 真实采集项），违约记 `FAIL`，全部达标方记 `PASS`。保留首败及 `FAIL`、`BLOCKED`、`NOT RUN` 的原始记录。真实模型采集（`UAT-374-04`）不用桩代替。

## 成本和证据

初判 `mip local`，只验证资产读取与保存路径，不改共享缓存、调度并发或权限热路径。触及共享热路径时升级专项 MIP。

每次执行新建 `runs/YYYY-MM-DD-<agent>-<short>/report.md`，记录候选提交、镜像摘要、夹具档位、身份与固定 MCP profile、脱敏请求与回执、浏览器证据路径与计时（与 API 耗时分列）、清场记录。
