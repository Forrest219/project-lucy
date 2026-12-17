# REQ-0263 S5 功能合同收口记录

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0263` |
| 标题 | schema 前缀钉选字段引用支持（FE-07／HH42-G05） |
| 目标版本 | `v0.42.0` |
| 日期 | 2026-12-17 |
| 闭口层级 | 功能合同（S5；≠ 可上线；≠ 发版门禁勾选） |
| 最终判定 | **PASS**（功能合同收口） |
| 候选提交 | `ccf00a41dd546c5c371142d085714f3e5e2b12f4`（干净 `origin/main`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0263-0235-ccf00a41`（`sha256:c227e1085901e1110d5824ecc2e84d926d55f1764464c9f870cbd4b4ce16a74b`，linux/arm64） |
| Spec | [schema 前缀钉选字段引用 Spec](../specs/lucy-20261213-schema-prefixed-field-reference-spec.md) |
| UAT 证据 | [2026-12-17-req0263-s5 跑次](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-17-req0263-s5/report.md) · [套件](../qa/uat/suites/hive-partition-upgrade/suite.md) · [历史 2026-12-12 FAIL 保留](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/report.md) · [2026-12-13 fix11q-rc1 验证](../reviews/2026-12-13-v042-eleven-question-fix-verification.md) |

## 1. 验收逐项核对（SC-01–SC-04）

| SC | 覆盖范围 | 证据来源 | 结果 |
|---|---|---|---|
| SC-01 | FE-07 原参数 `schema.table.column` 钉选请求返回行级明细，与短名路径一致 | `evidence/req0263-s5-evidence.json` SC01：短名与 `dataforai.superstore_orders.*` 均返回 3 行且逐行一致，SQL 逐字一致（`GROUP BY row_id` grain 行保留） | **PASS** |
| SC-02 | 前缀与 canonical schema 不一致、未知来源、catalog 四段前缀、未授权来源显式拒绝；无部分改写 | SC02：mismatch／混合部分无效／四段均拒（审计 `invalid_arguments:lucy_query:field_reference_format_unsupported`）；未知／未授权来源 ACL 拒 `table_forbidden:`；混合请求 `args_exec` 保持原样 | **PASS** |
| SC-03 | 合法两段引用、带度量聚合、行策略与 REQ-0255 既有明细路由不回归；审计 execution args 与入参摘要分列 | SC03：两段明细 3 行；聚合 4 区域与 MySQL oracle 逐项一致；行策略仅 East 4 行（`D-10004/05/09/19`）且 SQL 含 `(superstore_orders.region = 'East')`；审计 `args_summary` 保留前缀、`args_exec` 规范化分列；`published-plain-doris-detail.test.ts` 在 6 文件 106/106 中通过；REQ-0255 跨 schema／原生 Doris 路径沿用其 2026-12-13 S5 跑次（本轮 MySQL demo lean 未重跑） | **PASS** |
| SC-04 | explain 同格式钉选请求可用且保持未执行语义 | SC04：`executionMode=plan_only`、`executed=false`、`containsResultRows=false`、`upstreamForwarded=false`、`detailPlanning.available=true`、`grainOrigin=governed_overlay`、`expandedDimensions` 规范化 | **PASS** |

## 2. 工程与测试出口

- 定向单测：`schema-prefixed-field-reference.test.ts` **6/6 PASS**；`tsc --noEmit --incremental false` **exit 0**（`evidence/req0263-unit-and-tsc.txt`）。
- 统一镜像：干净 `origin/main` 构建，`/api/health` 自报 `gitSha=ccf00a41…`、`gitDirty=false`、`lucyVersion=0.43.0`、`ktxRuntime.ready=true`；隔离 project `lucy-uat-req0263-0235`，端口 `55380／57990／53320`，lean 档。
- 夹具：owner 引导＋`lucy-ops_reader` 之外孤立 UAT 角色／Agent／Token（`r263_full`／`r263_limited`／`r263_rowpol`）；语义 reindex 基线 `publish-authority=proven,generation=1`；凭据未入库。

## 3. 边界与保留项

- **历史不改写**：2026-12-12 统一候选跑次 FAIL 保留原样；本条仅闭合 schema 前缀规范化功能合同，不代勾 v0.42 整版发版门禁、不主张 DQC 或原 47＋20 全矩阵复验。
- **未评面**：WebUI 前台页面（纯 MCP 跑次）、UAT-MIP 性能（`mip exempt`）。
- **REQ-0255 回归边界**：本轮 lean 栈无跨 schema／原生 Doris 源；其既有明细路由由 `published-plain-doris-detail.test.ts` 与既有 REQ-0255 2026-12-13 S5 跑次覆盖，本轮仅验证短名明细、聚合与行策略不回归。
- 未发现需修改业务代码的缺陷。

## 4. 收口门禁复核（2026-12-17）

| 门禁 | 结果 |
|---|---|
| `npm run lint:spec-docs` | exit 0（912 files scanned，1034 baseline exemptions；仅既有 arch-align 提示） |
| `npm run lint:inventory-stage` | exit 0（Spec／需求池阶段一致：两项均为 `S5｜`） |
| `node scripts/uat/check-e2e-ledger.mjs` | exit 0（勾连行 174；违规 0） |
| `npm run lint:uat-verdict` | exit 0（套件行 144；strict 违规 0；legacy 告警 37） |
| `npm run lint:evidence-redaction` | exit 0（新增证据仅脱敏 JSON／TXT，无凭据／token） |
| `npm run pm:gaps` | exit 0；**REQ-0263 与 REQ-0235 均不在 `GAP-STAGNANT`**（该行 12 条均不含二者）；`GAP-LEDGER` 仍为既有 `REQ-0268`／`REQ-0267` 两项（无新增红项）；活跃 Gap 维持 6 红／4 黄 |
| Docker 清理 | `docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/uat-req0263-0235/compose-override.yml -p lucy-uat-req0263-0235 down` 完成；`docker ps -a` 无残留；named volume 保留；`project-lucy:demo` 指向原镜像 `d8465b3a1e0f…` |
