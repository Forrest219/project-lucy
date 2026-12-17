# UAT-SUITE-ROW-POLICY-SCOPED-METADATA 跑次报告（2026-12-17 lean 隔离 Docker）

> 套件：[UAT-SUITE-ROW-POLICY-SCOPED-METADATA](../../suite.md) · 用例：[cases.md](../../cases.md) · 夹具：[fixtures.md](../../fixtures.md)
> 稳定 ID：`REQ-0278` · 关联 Spec：[v1.0](../../../../../specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md) · 关联 Plan：[v1.0](../../../../../plans/lucy-20261216-row-policy-scoped-metadata-main-path-plan.md)

---

## 1. 跑次元数据与环境

| 字段 | 值 |
|---|---|
| 跑次 ID | `2026-12-17-req0278-lean-docker` |
| 候选分支 / Commit | `feat/req-0278-row-policy-scoped-metadata` @ `d56fbf48`（干净工作树） |
| 运行镜像与环境档位 | `project-lucy:req0278-uat`（基于 `deploy/compose/docker-compose.demo.yml` 的独立 `lean` 隔离栈 `lucy-uat-req0278`） |
| 真实组件 | Node `v22.23.5` · 内置 `@kaelio/ktx 0.16.0` · 真实 MySQL 8.4 `demo-db` · 真实 `audit.sqlite` |
| 收尾清理 | 已执行 `docker compose -p lucy-uat-req0278 down --remove-orphans`（移除容器与网络，保留 named volumes，未使用 `-v`） |
| 本次总判定 | **PASS**（`RSM-R0`、`RSM-01`–`RSM-09` 实跑全 PASS；`mip local` 局部对照通过，S5 功能合同已收口；≠ 可上线；≠ 发布取证） |

---

## 2. 执行摘要与用例结果矩阵

| 用例 ID | 对应 Spec | 验证面 | 结果 | 实测关键证据（`d56fbf48`） |
|---|---|---|---|---|
| `RSM-R0` | Day-0 护栏 | 隔离 Docker 纯 MCP + Vitest | **PASS** | `ID-UNRESTRICTED` `lucy_query` 正常返回全量 4 个 `region`（`Central South: 363958.9831`、`East: 550670.8159`、`Northeast: 302200.0925`、`Southwest: 242646.2038`），与 `demo-db` 黄金真值完全一致。 |
| `RSM-01` | `SC-01` | 隔离 Docker 纯 MCP | **PASS** | `ID-SCOPED-ROLE`（`region = 'East'`）跑通 `lucy_catalog → lucy_read_source`（含规范名与限定名 `dataforai.superstore_orders`）`→ lucy_query`；`lucy_read_source` 期间 `slQueryDuringRead: 0`；分组查询仅返回 `East` 范围 3 个 `category` 聚合结果。 |
| `RSM-02` | `SC-02` | 隔离 Docker 纯 MCP | **PASS** | `ID-SCOPED-ROLE` 调用 `lucy_freshness`（规范名与限定名均命中），返回 `mode: "metadata_only"`、`semanticLayerUpdatedAt: "2026-12-17T03:55:04.684Z"`、`physicalDataUpdatedAt: null`，零上游与零 DB 查询。 |
| `RSM-03` | `SC-03` | 隔离 Docker 纯 MCP + Vitest | **PASS** | E2E 臂 `entity_details` / `sl_validate` 均命中 `unscoped_metadata_requires_full_inventory`（`21.97ms` / `17.99ms`）；单测纵深防御臂命中 `row_policy_requires_wrapped_tool`；越权探针被拒；越界查 `Southwest` 返回 `southwestRows: 0`。 |
| `RSM-04` | `SC-04` | Vitest（11 组哨兵/故障夹具 + Hive/KTX 双出口） | **PASS** | `req-0278-row-policy-scoped-metadata.test.ts`（15/15 PASS）全覆盖 `INJ-ROW-KEYS`、`INJ-JDBC-GT0`、`INJ-HIVE-NO-READER`、`INJ-CLASSA-TYPE`、`INJ-CLASSA-FORGE`、`INJ-CLASSB-INVALID`、`INJ-GUARD-HIDDEN`（沿用 `field_exposure_unavailable` 治理 fail-closed）、`INJ-SAMPLE-STATS`、`INJ-CLASSC-TAMPER`、`INJ-DUAL-CARRIER`、`INJ-EXPOSURE-DOWN` 及 `overlayPath > schemaPath`、`queryGuard.mode = "require"`、Hive `physicalTable`/`partitionStatus`/`partitionKeys` 与 `scoped_metadata_projection_failed -> governance`。 |
| `RSM-05` | `SC-05` | 隔离 Docker 纯 MCP + `audit.sqlite` + Vitest | **PASS** | 隔离栈实测 `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped` 与 `invalid_arguments:lucy_query:filters_string_forbidden_on_scoped` 写入 `audit.sqlite`（`auditedDeniedCount: 6`），返回 `feedback.category === "input"`、无 `retry_same_request`、无同源替换误导；4 类拒绝码完整冻结表经 `inquiry-feedback.test.ts`（63/63）验证。 |
| `RSM-06` | `SC-06` | 隔离 Docker 纯 MCP + Vitest | **PASS** | 隔离栈验证空工具集降级 `emptyNextTools: []` 并输出管理员/配置修复引导；`NT-01`–`NT-06` 6 组本地门禁组合经单测全覆盖。 |
| `RSM-07` | `SC-07` | 隔离 Docker 纯 MCP | **PASS** | `ID-AGENT-CONSTRAINED`（`Role: all` + Agent `constraints` `region = 'East'`）实跑 `lucy_read_source`、`lucy_freshness` 与 `lucy_query`（`regions: 1`，`East: 550670.8159`），与 `ID-SCOPED-ROLE` 行为完全等价。 |
| `RSM-08` | `SC-08` | Vitest + 隔离 Docker `row-policy-automatic-enforcement.mts` | **PASS** | ① Typecheck `cd webui && npm run typecheck` **0 errors**；② 6 套精确 Vitest 套件（`row-policy-ac-p1.test.ts` 25、`agent-constraints-ac-p15.test.ts` 18、`ac-security-eval.test.ts` 8、`req-0278-row-policy-scoped-metadata.test.ts` 15、`mcp-proxy-row-policy-by01-by18.test.ts` 10、`inquiry-feedback.test.ts` 63）**139/139 PASS**；③ 隔离 Docker 内运行 `row-policy-automatic-enforcement.mts unset` **15/15 PASS**；④ `webui/tests/real-e2e/row-policy-v025.spec.ts` 已同步更新。 |
| `RSM-09` | `SC-09` | 隔离 Docker 纯 MCP + `mip local` 局部对照 | **PASS** | `ID-UNRESTRICTED`（`row_access: all`）经 `git diff --stat 5a787269..HEAD -- webui/` 核验未命中路径零改动；同环境隔离 Docker（`project-lucy:req0278-uat`）10 轮交替 + 5 路并发命中 vs 未命中 MCP 计时对照全 PASS（0 错误、`slQueryDuringRead: 0`、`ktxDuringFresh: 0`，详见 §5）。 |

---

## 3. 隔离 Docker 实测发现并闭合的 4 处真实缺陷

在真实 KTX（`@kaelio/ktx 0.16.0`）与真实 MySQL 8.4 `demo-db` 联调期间暴露并当场修复的 4 处缺陷（均已入 `d56fbf48` 前提交并通过 `.githooks/pre-commit`）：

1. **`publicFailureCode` 公开码截断符合 Spec §4.3**（`67394d16`、`15a19077` 曾以 `PRESERVED_PUBLIC_FAILURE_CODES` 把详细码塞回公开面，属实现反向覆盖合同，已在本次修订撤回）：公开 `data.reason` 只保留稳定一级类目 `invalid_arguments`，详细拒绝码（`invalid_arguments:lucy_query:filters_string_forbidden_on_scoped` / `measures_expr_forbidden_on_scoped` / `filters_field_required`）只进审计 `decision_reason`；`row-policy-automatic-enforcement.mts` 与 `p0-hive-demo-smoke.mjs` 的断言同步改为「公开类目 + 审计详细码」。
2. **`lucy_read_source` 限定名转发与 Class A 投影绑定**（`c22bb0cb`）：带 `schema.table` 前缀（如 `dataforai.superstore_orders`）直传 KTX `sl_read_source` 会被 KTX 判为不存在，且下行 Class A 投影优先读了未规范化入参 → 已在转发前规范化为语义源短名并在下行优先取 `primary?.sourceName`。
3. **`lucy_freshness` 限定名/物理表名匹配缺失**（`9ddbf9e3`）：`lucy_freshness` 仅按裸 `sourceName` 查找导致限定名返回 `forbidden_or_unknown` → 已补充 `schema.sourceName` 与物理表名匹配。
4. **`row-policy-automatic-enforcement.mts` 工具集与响应字段对齐**（`43b55556`、`d56fbf48`）：修正脚本读取 `parsed.freshness.mode`，并在测试角色 `allow.tools` 中显式授予 `entity_details` / `sl_validate`，使 `unscoped_metadata_requires_full_inventory` 门禁在真实栈上被准确命中（15/15 PASS）。

---

## 4. 关键执行记录（摘要）

- `row-policy-automatic-enforcement.mts unset`（容器内，`@kaelio/ktx 0.16.0`）：`{"phase":"unset","passed":15}`，覆盖 `default-east`、`default-west`、`unrestricted-control`、`agent-constraints`、`forged-carriers`、`user-narrow`、`string-bypass`、`or-bypass`、`scoped-read-source`、`scoped-freshness`、`entity_details`、`sl_validate`、`raw-upstream-tool`、`internal-query`、`explain`。
- `req0278-live-uat.mts`（容器内，`demo-db` + `audit.sqlite`）：`{"ok":true,"passed":7,"cases":["RSM-R0","RSM-01","RSM-02","RSM-03","RSM-05","RSM-06","RSM-07"]}`。
- 关键源码 SHA-256（容器实测核验）：
  - `acl.ts`: `b683b19c1cae1a6b1634e3094f75a0fadc6d3f622e764e57b80aa96811683011`
  - `mcp-proxy.ts`: `4836e3ff08c495a1087098d75becfa81a97d8e17506f091104bc1316ae33dc1a`

---

## 5. `RSM-09` 局部对照与 `mip local` 降档证据

2026-12-17 委托人确认按 `docs/governance/DEVELOPMENT.md`「同文件的局部分支」规则将 `REQ-0278` 的 MIP 门禁由 `mip linked` 降档为 `mip local`（局部对照）：经 `git diff --stat 5a787269..HEAD -- webui/`（17 文件，+2135/-76）实测核验，`row_access: all`（未命中分支）`rowPolicyScopedReadSource` 恒为 `false`，原有全量元数据与查询主路径零改动；仅对 `row_access: scoped` 命中分支放行只读元数据并施加递归白名单投影。在同环境隔离 Docker `lean` 栈（`lucy-uat-req0278`，镜像 `project-lucy:req0278-uat` `b610f4790ea8`，Node `v22.23.5`，`@kaelio/ktx 0.16.0`，MySQL 8.4 `demo-db`）采集 10 轮交替 + 5 路并发命中 vs 未命中实测计时（原始 JSON：`/tmp/req0278-evidence/local-mip-compare.json`）：

| 验证项 | 场景 | 未命中 p50（`row_access: all`） | 命中 p50（`row_access: scoped`） | 实测摘要与零旁路断言 |
|---|---|---|---|---|
| MCP 计时 | `lucy_read_source`（10 轮交替） | 28.11 ms | 29.81 ms | Control min 20.77 / p95 95.57 / max 95.57 / mean 37.53 ms；Candidate min 22.77 / p95 106.42 / max 106.42 / mean 44.30 ms（p50 +1.70 ms）；`slQueryDuringRead: 0`，0 errors |
| MCP 计时 | `lucy_freshness`（10 轮交替） | 34.27 ms | 36.63 ms | Control min 21.86 / p95 103.96 / max 103.96 / mean 40.48 ms；Candidate min 20.02 / p95 55.16 / max 55.16 / mean 37.27 ms；`ktxDuringFresh: 0`，0 errors |
| MCP 计时 | `lucy_query`（10 轮交替，4 行 vs 1 行） | 350.08 ms | 317.48 ms | Control min 284.36 / p95 461.84 / max 461.84 / mean 365.57 ms；Candidate min 293.01 / p95 495.53 / max 495.53 / mean 347.58 ms；0 errors |
| MCP 计时 | `concurrent_read_source_5x`（5 路并发） | 70.25 ms | 67.23 ms | Control wall 87.85 / min 48.37 / max 87.50 / mean 69.37 ms；Candidate wall 86.23 / min 53.09 / max 86.03 / mean 68.54 ms；0 errors |

- **收口边界**：本跑次满足 `REQ-0278` S5 功能合同收口（`mip local` 局部对照 PASS），**≠ 可上线、≠ 发布取证**；完整系统级 `UAT-MIP` 仍归属发版验证阶段。
