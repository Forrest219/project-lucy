# UAT-SUITE-REQ0372-STRING-FILTER-PREFIX-AND-BETWEEN

REQ-0372 · 指标绑定规范来源输出、`data_query_run` 字符串过滤前缀规范化、上游错误留痕与 `op=between` 契约对齐 · 目标版本 v0.45.1 · S5 · **PASS**（[2026-12-30 跑次](runs/2026-12-30-req0372-lean-mcp/report.md)）

[Spec](../../../../specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md) · [Plan](../../../../plans/lucy-20261230-string-filter-prefix-and-between-contract-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [S2 终审](../../../../reviews/2026-12-30-req0372-s2-independent-review.md) · [测试台](../../INDEX.md)

## 前置与原任务

来源为 2026-12-30 Mopass MCP 现场工单（4 条 `upstream_error` trace）与同日 18:09 交付侧发给用户的 5 条手工规避提示词截图，见[需求正文](../../../../backlog/entries/REQ-0372-string-filter-prefix-and-between-contract.md#来源与背景)。SC-01、SC-02、SC-06 复验用户端到端问数主路径（彻底消除手工提示词前提），SC-03～05、SC-07～10 覆盖合同负控、RLS 安全、审计留痕与多路径矩阵一致，SC-11 为 `mip local` 局部对照。

## 顺序与判定

获 S3 开发授权且候选镜像生效后，Day-0（第一梯队，约 5–10 分钟）优先在隔离 Docker `lean`（`2C/4Gi`）纯 MCP 实跑 `UAT-372-01`、`UAT-372-02`、`UAT-372-05`、`UAT-372-06`、`UAT-372-07`，首败即留证；通过后补齐其余必做项。按[判定规则](../../CONVENTIONS.md#判定)逐条记录：必做前提缺失记 `BLOCKED`，实际违约记 `FAIL`，全部达标方可记 `PASS`。证据等级诚实分列：Docker `lean` 实栈（MySQL/SQLite）覆盖纯 MCP 端到端链路，Doris 冻结明细与 Hive 行权限路径按组件/单测证据等级单列，不冒充 live 外部集群实跑。2026-12-30 已在候选 `95e8cb0a8`（`project-lucy:uat-req0372-95e8cb0a8`）完成隔离 Docker `lean` 10/10 PASS 与跨方言单测全绿，见[跑次报告](runs/2026-12-30-req0372-lean-mcp/report.md)。

## 成本和证据

初判 `mip local`，仅评估现有 MCP 工具链上的局部规范化、校验与留痕行为，不改共享缓存、调度并发、执行引擎或权限热路径。开工与合入前按实际 diff 复核，触及共享热路径或跨请求放大时升级[专项 MIP](../mcp-inquiry-performance/suite.md)。

每次执行新建 `runs/YYYY-MM-DD-<agent>-<short>/report.md`，记录候选提交、镜像摘要、夹具档位与卷复用状态、身份范围、脱敏请求与回执、审计 SQLite 真值核对、逐项判据与 `docker compose down` 清场记录。不得以其他套件跑次代替。
