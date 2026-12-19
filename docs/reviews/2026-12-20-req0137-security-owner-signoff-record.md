# REQ-0137 Security Owner 签字记录（S2 → S3 开发授权）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0137 RLS 受保护表分析型查询形态受控扩展 Security Owner 签字记录 |
| 文档类型 | Review（Security Owner 签字记录；非功能合同收口、非上线放行） |
| 版本 | v1.0 |
| 签字日期 | 2026-12-20（补录） |
| 签字角色 / 签字人 | Security Owner / xingchen（委托人明示） |
| 对应核查单 | [2026-12-19-req0137-security-owner-signoff-checklist.md](2026-12-19-req0137-security-owner-signoff-checklist.md)（已勾选签字；本记录为其签字结论的正式落盘） |
| 关联 Spec / Plan | [REQ-0137 Spec](../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（v1.1） · [Plan](../plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md)（v1.1） |
| 关联授权记录 | [S3 开发授权记录](2026-12-20-req0137-s3-development-authorization.md) |
| 签字结论 | **批准 S3 开发授权（附条件）** |

## 1. 七条安全不变量（INV-01 至 INV-07）签字确认

| 编号 | 安全不变量 | 对应验证用例 | 签字结论 |
| --- | --- | --- | --- |
| `INV-01` | 行集合上界不变：强制行谓词 `FinalRows` 始终以不可绕过的外层 `AND` 约束最终行集；Mode B 双受保护表仅允许显式 `INNER JOIN` 且双源各注入 `FinalRows` | `RAS-04`, `RAS-08`, `RAS-10` | 确认 |
| `INV-02` | 列可见性与隐藏列不可区分：`measures[].expr` 与 `filters` 仅允许引用本地权威 `visibleNonHiddenColumnsBySource`；隐藏列与未知列必须返回完全相同的拒绝码与文案（含 `lucy_explain_query` 路径，零存在性 Oracle） | `RAS-03`, `RAS-14` | 确认 |
| `INV-03` | 严格 Fail-Closed：解析失败、AST 超白名单、方言未证明、暴露台账不可用（`field_exposure_unavailable`）、Phase 0 未证明或开关关闭均直接拒绝，禁止降级透传 | `RAS-02`, `RAS-05`, `RAS-13` | 确认 |
| `INV-04` | 永久禁区不可绕过：永久禁止 `raw_query_forbidden`、`not`/`expr`/`sql` 过滤键、子查询、窗口函数 `OVER`、自连接、≥3 张受保护表；`having` 仅在 `REQ-0285` 双标志同时为 `true` 时有条件开放 | `RAS-06`, `RAS-11`, `RAS-15` | 确认 |
| `INV-05` | 审计 `shape_mode` 与脱敏信封：审计记录统一输出 `shape_mode` 与脱敏信封，对齐 `REQ-0252` / `REQ-0284` / `ADJ-004`，绝不回显策略字面量或原始 SQL | `RAS-12`, `RAS-16` | 确认 |
| `INV-06` | 单一字面量转义模块：收敛现有 3 处 `sqlLiteral` 至唯一 `scoped-sql-literal.ts`；禁用 `\`、控制字符 `U+0000–U+001F`/`007F`，`contains`/`starts_with`/`ends_with` 禁用 `%`/`_` | `RAS-05`, `RAS-07` | 确认 |
| `INV-07` | 权威源枚举与暴露闭环：AST/绑定源枚举必须与本地权威可见列集合闭环；暴露不可用时返回 `field_exposure_unavailable` Fail-Closed | `RAS-01`, `RAS-09` | 确认 |

## 2. 拒绝码优先级与 `inquiry-feedback` 注册（核对依据）

- **12 行固定优先序（Spec §3.5.3）**：首命中即返回；`filters` 校验严格按 `4 → 5 → 6 → 7` 顺序执行，隐藏列与未知列命中同一拒绝码。依据：`webui/server/__tests__/rls-analytical-reject-codes-and-explain.test.ts`（SC-14 断言）本地 32/32 PASS（2026-12-20 复跑 7 个 REQ-0137 单测文件）。
- **5 个新增拒绝码注册**：`measures_expr_unsafe_on_scoped`、`measures_expr_function_unsupported_on_dialect`、`filters_string_unsafe_on_scoped`、`filters_literal_unsafe_on_scoped`、`filters_tree_unsafe_on_scoped` 均已在 `webui/server/proxy/inquiry-feedback.ts:277-281` 注册为 `category = "input"`，且不提供 `retry_same_request` 恢复动作。
- **跨 Spec 对齐提醒**：若 `REQ-030-013` 的 `row_policy_predicate_field_not_allowed` 先于或同列车合入，须在 `REQ-030-013` S2 评审前与本 Spec §3.5.3 统一拒绝码及执行顺序（已记录，待该 S2 评审时统一）。

## 3. Phase 0 实证门禁（2026-12-20 S5 收口已实证并勾选）

签字时 Phase 0A–0D 实机实证尚未执行，本签字不代替实证。**2026-12-20 S5 收口补记**：隔离 Docker `lean` 五方言栈已完成实证（[跑次报告 §5](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md) · [证据台账 §3](../access-control/evidence-scoped-analytical-shapes.md)），据此勾选以下四项；四个 `LUCY_RLS_PHASE0_*_PROVEN` 默认仍为 `false`，未改动原签字结论与附加条件：

- [x] **Phase 0A（外层括号与 KTX 版本锁）**：实证线形 `[...forcedExprStrings, ...compiledUserFilterStrings]` 在 `@kaelio/ktx@0.16.0` 下经外层括号保护后不存在 `OR` 优先级逃逸；KTX 版本锁 CI 门禁已在 PR #160 落盘；**2026-12-20 实机实证**：OR 树与字符串过滤归一化出站 SQL 均保持 `WHERE (forced) AND (user)`，`lint:ktx-rls-lock` 绿。
- [x] **Phase 0B（五方言字面量转义矩阵）**：覆盖 `RDS-MySQL`、`RDS-PG`、`Hive`、`Doris`、`StarRocks` 5 种运行时方言，产出 `webui/server/proxy/__fixtures__/dialect-matrix.json`（夹具已随 PR #160 落盘）；**2026-12-20 实机实证**：4 条逃逸载荷零转发拒 `filters_literal_unsafe_on_scoped`，LIKE 保留通配符且强制谓词外层不退化；矩阵按 UAT 回填 Hive `APPROX_COUNT_DISTINCT=unsupported`。
- [x] **Phase 0C（语义层 Join 真实 SQL 形态）**：实证 `webui/server/model.ts` 在 KTX 编译下的真实 SQL Join 类型、方向以及双受保护表前缀 `S1.<col>` / `S2.<col>` 注入行为；**2026-12-20 实机实证（Finding F-02/F-03）**：Mode A 为 `dim_channel LEFT JOIN orders`（`Alpha=400/Beta=250`）；Mode B 语义边编译为 `LEFT JOIN`，双源强制谓词使结果收敛到交集（400/400），字面差异登记 Finding 待评审裁定。
- [x] **Phase 0D（Hive 出口一致性）**：核实 `webui/server/hive/row-policy.ts`、`ast-check.ts`、`compile-bridge.ts`（`predefinedMeasuresOnly`）与 `maybeWriteHiveDivertedResponse` 与 KTX 出口行为完全一致，无单边绕过；**2026-12-20 实机实证**：Hive 出口分组 `East=650`，`DATE_TRUNC`／`APPROX_COUNT_DISTINCT` 按矩阵 fail-closed 拒 `measures_expr_function_unsupported_on_dialect`。

## 4. 部署形态与方言红线（确认作为约束）

- [x] **形态 A（Doris-catalog，MJ 现网）**：`selectdb-doris-2.0.14-acfc2d45ad` 查外部 `hive`/`hive_jd` catalog；排除多列 `COUNT(DISTINCT a, b)` 与 `GROUP_CONCAT`；禁止在 `CAST` 内出现用户字符串字面量。
- [x] **形态 B（HS2 直连）**：经 `webui/server/hive/` 走 HiveServer2，受 Phase 0D 门禁约束。
- [x] **多源 Join 边界**：Mode A 限于 1 张受保护事实表 × ≤2 张非受保护维表（`many_to_one` / `one_to_one`）；Mode B 限于 2 张不同受保护表显式 `INNER JOIN` 且双源注入 `FinalRows`；总表数严格 ≤3。

## 5. 签字与授权结论

| 签字角色 | 签字人 | 结论（批准 / 退回修改） | 日期 | 备注 / 附加条件 |
| --- | --- | --- | --- | --- |
| Security Owner | xingchen（委托人明示） | **批准 S3 开发授权** | 2026-12-20 | 补录，追认 PR #160（`c4cca01f`）既有合入；附条件：四把 Kill-Switch 与四把 Phase 0 标志保持默认 `false`，Phase 0A–0D 实机实证与 UAT 未完成前不得置 `true`、不得宣称功能合同收口或可上线 |
| 架构 / 技术负责人（可选会签） | 待签字 | — | — | 可选会签，不阻断 S3 开发授权 |

> **签字后下一步**：按 [S3 开发授权记录](2026-12-20-req0137-s3-development-authorization.md) 与台账同步 PR 将 Spec／Plan 及三台账维持为 `S4.1｜v1.1`，随后在 Docker `lean` 环境启动 Phase 0A–0D 实机实证与 `UAT-SUITE-RLS-ANALYTICAL-SHAPES`。**2026-12-20 已执行**：实证与 UAT 完成（判定 `PASS WITH FINDINGS`），收口见 [S5 收口记录](../reviews/2026-12-20-req0137-s5-closure-record.md)；四个 Phase 0 标志默认仍 `false`。
