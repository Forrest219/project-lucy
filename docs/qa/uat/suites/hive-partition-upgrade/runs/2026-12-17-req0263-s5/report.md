# UAT-SUITE-HIVE-PARTITION-UPGRADE — 2026-12-17-req0263-s5

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0263 schema 前缀钉选字段引用 UAT S5 收口跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-17 |
| 撰写人 | MiniMax Code（UAT / S5 收口） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.0](../../../../../../specs/lucy-20261213-schema-prefixed-field-reference-spec.md) · [suite](../../suite.md) · [CONVENTIONS](../../../../CONVENTIONS.md) · 历史[2026-12-12 FAIL](../2026-12-12-v042-three-batch/report.md) |
| 适用范围 | 隔离 Docker lean UAT；纯 MCP 路径；功能合同收口（S5）；≠ 可上线；≠ 发布门禁勾选 |
| 输出位置 | `docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-17-req0263-s5/report.md` |

## 0. 候选与环境

| 项 | 值 |
|---|---|
| 工作树 | `/Users/zhangxingchen/Projects/project-lucy/.worktrees/uat-req0263-req0235` |
| 分支 | `uat/req0263-req0235-closure`（基于 `origin/main`） |
| 候选 SHA | `ccf00a41dd546c5c371142d085714f3e5e2b12f4`（干净 `origin/main`） |
| 工作树脏 | 否（镜像构建时 `LUCY_GIT_DIRTY=0`；文档与证据在构建后落盘，不入候选镜像） |
| Lucy 版本 | `0.43.0`；KTX `0.16.0`（`ktxRuntime.ready=true`） |
| 候选镜像 | `project-lucy:uat-req0263-0235-ccf00a41` · `sha256:c227e1085901e1110d5824ecc2e84d926d55f1764464c9f870cbd4b4ce16a74b`（linux/arm64 本机） |
| Compose | `deploy/compose/docker-compose.demo.yml` + `inbox/uat-req0263-0235/compose-override.yml` · project `lucy-uat-req0263-0235` |
| WebUI／MCP／MySQL | `http://127.0.0.1:55380`／`http://127.0.0.1:57990/mcp`／`127.0.0.1:53320` |
| 档位 | **lean**（最低充分档；复用 demo 种子，未抬档） |
| 数据卷 | `lucy-uat-req0263-0235_lucy-demo-data` 保留（跑次结束已 `docker compose down`，无残留容器） |
| 引导 | 临时 owner 管理员 + 隔离 UAT 角色／Agent／Token（仅存在于隔离栈与 named volume，凭据未入库；token 30 天过期） |
| 夹具 | demo-mysql `dataforai`：`r263_full`（三表 all）、`r263_limited`（仅 `superstore_people`）、`r263_rowpol`（`permission_model_version: 2`，`superstore_orders` `row_access: scoped`，谓词 `region = East`） |

## 1. 总判定

**PASS**（开发台阶段 **S5**：REQ-0263 功能合同收口；≠ 可上线；≠ 发布门禁勾选）。

2026-12-12 历史 **FAIL** 原样保留不改写；本条只证明 schema 前缀规范化功能合同在干净统一镜像、真实纯 MCP 路径上通过 SC-01–SC-04，不代勾 v0.42 整版发版门禁或 DQC／全量复验。

## 2. SC-01 … SC-04 逐项

| 用例 | 判定 | 实测摘要 | 证据 |
|---|---|---|---|
| SC-01 | **PASS** | 短名与 `dataforai.superstore_orders.*` 钉选请求返回完全相同 3 行（`D-10001/Northeast`、`D-10002/Northeast`、`D-10003/Southwest`），SQL 逐字一致；明细 grain 仍保留 `GROUP BY row_id` 行投影 | `evidence/req0263-s5-evidence.json` `SC01` |
| SC-02 | **PASS** | 前缀不一致（`dw.superstore_orders.region`）、混合部分无效、四段 `c.dataforai.superstore_orders.order_id` 均显式拒绝（审计 `decision_reason=invalid_arguments:lucy_query:field_reference_format_unsupported`；公开信封 `reason=invalid_arguments`）；未知来源与未授权来源被 ACL 拒 `table_forbidden:dataforai.not_a_source`／`table_forbidden:dataforai.superstore_orders`；混合请求审计 `args_exec` 与入参逐项一致，无部分改写 | 同上 `SC02` · `auditTail`（id 71–74） |
| SC-03 | **PASS** | 两段引用明细 3 行；带度量聚合（dimensions `dataforai.superstore_orders.region` + `superstore_orders.total_sales`）4 区域与 MySQL oracle 逐项一致（Central South 363958.9831／East 550670.8159／Northeast 302200.0925／Southwest 242646.2038）；行策略角色 prefixed 明细仅返回 East 4 行（`D-10004/05/09/19`），SQL 含 `(superstore_orders.region = 'East')`，与 oracle 一致；审计 `args_summary` 保留入参前缀、`args_exec` 为规范化执行参数（含压缩 filters 摘要），两列分列 | 同上 `SC03` · `auditTail`（id 75–78） |
| SC-04 | **PASS** | `lucy_explain_query` 同格式钉选请求：`executionMode=plan_only`、`executed=false`、`containsResultRows=false`、`upstreamForwarded=false`、`detailPlanning.available=true`、`grainOrigin=governed_overlay`、`grainFields=[superstore_orders.row_id]`、`expandedDimensions` 规范化 | 同上 `SC04` |

补充回归：

- **定向单测／类型检查**：`schema-prefixed-field-reference.test.ts` **6/6 PASS**；`tsc --noEmit --incremental false` exit 0（`evidence/req0263-unit-and-tsc.txt`）。
- **REQ-0255 既有明细路由**：本 lean 栈为 MySQL demo 源，未在本轮重跑 REQ-0255 的跨 schema／原生 Doris 路径（其 [2026-12-13 S5 重建复验](../../../partition-detail-three-track/runs/2026-12-13-s5-rebuild/report.md) 结论保留）；本轮验证短名明细、grain 行投影、聚合与行策略均不回归，且 `published-plain-doris-detail.test.ts` 在 REQ-0235 六文件单测中 **106/106** 全绿（[REQ-0235 Docker 跑次](../../../req0235-ops-evidence-detail-observability/runs/2026-12-17-req0235-docker/report.md)）。
- **2026-12-13 fix11q-rc1 验证保留**：FE-07 原参数在 `0.42.0-fix11q-rc1` 已有通过记录，见[验证报告](../../../../../../reviews/2026-12-13-v042-eleven-question-fix-verification.md)；本轮为干净统一镜像补齐。

## 3. 观察与边界

1. 公开拒绝信封的 `reason` 为 `invalid_arguments`；细分码 `field_reference_format_unsupported` 出现在拒绝文本与审计 `decision_reason` 中，符合既有信封约定。
2. 审计 `args_summary` 中 filters 以压缩摘要（`kind/count/items`）保存，`args_exec` 保留完整规范化参数，二者分列可追溯。
3. 本轮不改字段可见性、行策略、ACL 或 KTX 源码；未发现需修改业务代码的缺陷。
4. 未评 WebUI 前台页面（本条纯 MCP 面），未主张 UAT-MIP 性能通过（`mip exempt`，沿用 hive 套件登记）。
