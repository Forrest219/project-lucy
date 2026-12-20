# REQ-0137 Security Owner 签字核查单（S2 → S3 开发授权前置门禁）

- **需求编号**：`REQ-0137`（受保护源受控分析查询形态：`measures[].expr` / `filters` 布尔树与字符串 / 语义层多源 Join）
- **目标版本**：`v0.44.0`（主干 `origin/main`）
- **关联文档**：
  - Spec：`docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md`（`S5｜v1.2`）
  - Plan：`docs/plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md`（`S5｜v1.2`）
  - UAT 套件：`docs/qa/uat/suites/rls-analytical-shapes/suite.md`（`UAT-SUITE-RLS-ANALYTICAL-SHAPES`，`RAS-R0` + `RAS-01`–`RAS-16`，`lean` / `mip linked` / `PASS WITH FINDINGS`）
- **架构对齐**：`MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004`
- **画像影响**：`P2·权限授权面 ↓`（受保护源攻击面扩展，须由本核查单全部门禁 + Phase 0A–0D 实证 + 4 把默认 `false` Kill-Switch 补偿）
- **核查单状态**：`已签字（2026-12-20 补录）` — Security Owner 批准 S3 开发授权（追认 PR #160 `c4cca01f` 既有合入；附条件见 §6）；Phase 0A–0D 实证门禁已于 2026-12-20 隔离 Docker `lean` 栈完成并勾选（见 §3 补记）；本核查单不替代实证
- **签字记录**：[Security Owner 签字记录](2026-12-20-req0137-security-owner-signoff-record.md) · [S3 开发授权记录](2026-12-20-req0137-s3-development-authorization.md)
- **编制日期**：2026-12-19

---

## 1. 签字范围与硬性前置说明

本签字仅批准 **S2 → S3 开发授权**，允许按 Plan 启动 Phase 0 实证与 Phase 1+ 实现；**不等于**批准任何功能开关在生产环境打开。

- **同列车前置依赖（合入顺序门禁）**：`REQ-0252`、`REQ-030-113`、`REQ-0284` 须先合入 `main`（以及 `v0.43.0` 基线 `REQ-0273` / `REQ-0278` / `REQ-0282` 已就位）。
- **四把 Kill-Switch + 四把 Phase 0 实证门禁全部默认 `false`**：
  - Kill-Switch：`LUCY_RLS_CONTROLLED_EXPR_ENABLED`、`LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED`、`LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED`、`LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED`
  - Phase 0 实证标志：`LUCY_RLS_PHASE0_A_PROVEN`、`LUCY_RLS_PHASE0_B_PROVEN`、`LUCY_RLS_PHASE0_C_PROVEN`、`LUCY_RLS_PHASE0_D_PROVEN`
  - 任一能力生效条件为 `Kill-Switch === true && 对应 Phase0_PROVEN === true`（按请求实时读取环境变量）；全部关闭时行为必须与 `v0.43.0` 逐字节等价。

---

## 2. 七条不可退让安全不变量（INV-01 至 INV-07）签字核对

| 编号 | 安全不变量 | Spec/Plan 核心控制点 | 对应验证用例 | 核查结论 |
| --- | --- | --- | --- | --- |
| `INV-01` | 行集合上界不变 | 强制行谓词 `FinalRows` 始终以不可绕过的外层 `AND` 约束最终行集；Mode B 双受保护表仅允许显式 `INNER JOIN` 且双源各注入 `FinalRows` | `RAS-04`, `RAS-08`, `RAS-10` | `[x] 确认` |
| `INV-02` | 列可见性与隐藏列不可区分 | `measures[].expr` 与 `filters` 仅允许引用本地权威 `visibleNonHiddenColumnsBySource`；隐藏列与未知列必须返回**完全相同的拒绝码与文案**（含 `lucy_explain_query` 路径，零存在性 Oracle） | `RAS-03`, `RAS-14` | `[x] 确认` |
| `INV-03` | 严格 Fail-Closed | 解析失败、AST 超白名单、方言未证明、暴露台账不可用（`field_exposure_unavailable`）、Phase 0 未证明或开关关闭均直接拒绝，禁止降级透传 | `RAS-02`, `RAS-05`, `RAS-13` | `[x] 确认` |
| `INV-04` | 永久禁区不可绕过 | 永久禁止 `raw_query_forbidden`、`not`/`expr`/`sql` 过滤键、子查询、窗口函数 `OVER`、自连接、≥3 张受保护表；`having` 仅在 `REQ-0285` 双标志同时为 `true` 时有条件开放 | `RAS-06`, `RAS-11`, `RAS-15` | `[x] 确认` |
| `INV-05` | 审计 `shape_mode` 与脱敏信封 | 审计记录统一输出 `shape_mode` 与脱敏信封，对齐 `REQ-0252` / `REQ-0284` / `ADJ-004`，绝不回显策略字面量或原始 SQL | `RAS-12`, `RAS-16` | `[x] 确认` |
| `INV-06` | 单一字面量转义模块 | 收敛现有 3 处 `sqlLiteral`（`row-policy.ts:1044`、`mcp-proxy.ts:2480`、`hive/row-policy.ts:465`）至唯一 `scoped-sql-literal.ts`；禁用 `\`、控制字符 `U+0000–U+001F`/`007F`，`contains`/`starts_with`/`ends_with` 禁用 `%`/`_` | `RAS-05`, `RAS-07` | `[x] 确认` |
| `INV-07` | 权威源枚举与暴露闭环 | AST/绑定源枚举必须与本地权威可见列集合闭环；暴露不可用时返回 `field_exposure_unavailable` Fail-Closed | `RAS-01`, `RAS-09` | `[x] 确认` |

---

## 3. Phase 0 实证门禁（0A–0D）验收条件核对

> 2026-12-20 签字时状态：以下 Phase 0A–0D 实机实证尚未执行，为签字后的开工门禁。**2026-12-20 S5 收口补记**：隔离 Docker `lean` 五方言栈已执行 Phase 0A–0D 实机实证（详见[跑次报告 §5](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md)与[证据台账 §3](../access-control/evidence-scoped-analytical-shapes.md)），据此勾选四项实证门禁；四个 `LUCY_RLS_PHASE0_*_PROVEN` 默认仍为 `false`，未改变 2026-12-20 签字结论。

所有实证证据必须落盘至 `docs/access-control/evidence-scoped-analytical-shapes.md` 并经复核后，方可置对应 `LUCY_RLS_PHASE0_*_PROVEN=true`：

- [x] **Phase 0A（外层括号与 KTX 版本锁）**：实证线形 `[...forcedExprStrings, ...compiledUserFilterStrings]` 在 `@kaelio/ktx@0.16.0` 下经外层括号保护后不存在 `OR` 优先级逃逸；并在 `.github/workflows/lucy-ci.yml` 增加 `@kaelio/ktx@0.16.0` 版本锁 CI 门禁。**2026-12-20 实证**：OR 树与字符串过滤归一化出站 SQL 均保持 `WHERE (forced) AND (user)`（[跑次报告 §5](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md)）；`lint:ktx-rls-lock` 绿（KTX 0.16.0）。
- [x] **Phase 0B（五方言字面量转义矩阵）**：覆盖 `RDS-MySQL`、`RDS-PG`、`Hive`、`Doris`、`StarRocks` 5 种运行时方言，以 MJ 现网 `selectdb-doris-2.0.14-acfc2d45ad` 探针为起点，产出机器可读夹具 `webui/server/proxy/__fixtures__/dialect-matrix.json`。**2026-12-20 实证**：4 条逃逸载荷零转发拒 `filters_literal_unsafe_on_scoped`；LIKE 保留通配符且强制谓词外层不退化；矩阵已按 UAT 回填 Hive `APPROX_COUNT_DISTINCT=unsupported` 并冻结 `DATE_TRUNC('month', x)` 规范形。
- [x] **Phase 0C（语义层 Join 真实 SQL 形态）**：实证 `webui/server/model.ts`（无显式 join-type 字段）在 KTX 编译下的真实 SQL Join 类型（`LEFT` vs `INNER`）、方向以及双受保护表前缀 `S1.<col>` / `S2.<col>` 注入行为。**2026-12-20 实证（Finding F-02/F-03）**：Mode A 出站为 `dim_channel LEFT JOIN orders`（强制谓词 `(orders.region = 'East')`，结果 `Alpha=400/Beta=250`）；Mode B 语义边被 KTX 编译为 `LEFT JOIN`（非字面 INNER），双源强制谓词使结果收敛到交集（`orders=400 / archive=400`），INV-01/INV-04 成立；字面差异登记 Finding 待评审裁定。
- [x] **Phase 0D（Hive 出口一致性）**：核实 `webui/server/hive/row-policy.ts`、`ast-check.ts`、`compile-bridge.ts:577`（`predefinedMeasuresOnly`）与 `maybeWriteHiveDivertedResponse` 与 KTX 出口行为完全一致，无单边绕过。**2026-12-20 实证**：Hive 出口分组 `East=650`；`DATE_TRUNC`／`APPROX_COUNT_DISTINCT` 均按矩阵 fail-closed 拒 `measures_expr_function_unsupported_on_dialect`；`predefinedMeasuresOnly` 仅在开关 + Phase 0D + 含 expr 时放开。

---

## 4. 部署形态与方言红线（MJ 2026-12-18 基线）

- [x] **形态 A（Doris-catalog，MJ 现网）**：`selectdb-doris-2.0.14-acfc2d45ad` 查外部 `hive`/`hive_jd` catalog；明确排除多列 `COUNT(DISTINCT a, b)` 与 `GROUP_CONCAT`；因 Doris 2.0.14 上 `CAST` 非法输入返回 `NULL`，**禁止在 `CAST` 内出现用户字符串字面量**。
- [x] **形态 B（HS2 直连）**：经 `webui/server/hive/` 走 HiveServer2，受 Phase 0D 门禁约束。
- [x] **多源 Join 边界**：Mode A 限于 1 张受保护事实表 × ≤2 张非受保护维表（`many_to_one` / `one_to_one`）；Mode B 限于 2 张不同受保护表显式 `INNER JOIN` 且双源注入 `FinalRows`；总表数严格 ≤3。

---

## 5. 拒绝码优先级与 `inquiry-feedback` 注册核对

- [x] **12 行固定优先序（Spec §3.5.3）**：首命中即返回；`filters` 校验严格按 `4 → 5 → 6 → 7` 顺序执行，且隐藏列与未知列命中同一拒绝码。
- [x] **5 个新增拒绝码注册**：
  - `invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped`
  - `invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect`
  - `invalid_arguments:lucy_query:filters_string_unsafe_on_scoped`
  - `invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped`
  - `invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped`
  - 均须在 `webui/server/proxy/inquiry-feedback.ts` 注册为 `category = "input"`，且**禁止**给出 `retry_same_request` 恢复动作。
- [x] **跨 Spec 对齐提醒（与 `REQ-030-013/016` 联动）**：若 `REQ-030-013` 的 `row_policy_predicate_field_not_allowed` 先于或同列车合入，须在 `REQ-030-013` S2 评审前与本 Spec §3.5.3 统一拒绝码及执行顺序，避免双套码打架或破坏 `INV-02` 隐藏列不可区分性（详见同日 `2026-12-19-req030-013-016-r2-adversarial-review.md` P0-1）。

---

## 6. 签字与授权结论

| 签字角色 | 签字人 | 结论（批准 / 退回修改） | 日期 | 备注 / 附加条件 |
| --- | --- | --- | --- | --- |
| Security Owner | xingchen（委托人明示） | `[x] 批准 S3 开发授权` / `[ ] 退回` | 2026-12-20 | 补录，追认 PR #160（`c4cca01f`）既有合入；附条件：四把 Kill-Switch 与四把 Phase 0 标志保持默认 `false`，Phase 0A–0D 实机实证与 UAT 未完成前不得置 `true`、不得宣称功能合同收口或可上线 |
| 架构 / 技术负责人（可选会签） | `待签字` | `[ ] 确认` | `YYYY-MM-DD` | |

> **签字后下一步**：三台账已随 PR #163 同步为 `S4.1｜v1.1`（代码先随 PR #160 合入 `main`，本核查单 2026-12-20 补录签字）；随后在 Docker `lean` 环境启动 Phase 0A–0D 实证与 `UAT-SUITE-RLS-ANALYTICAL-SHAPES`。
