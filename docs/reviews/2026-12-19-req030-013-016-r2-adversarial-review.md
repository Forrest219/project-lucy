# REQ-030-013 / REQ-030-016 第二轮对抗评审报告（R2｜代码基线核查）

- **评审对象**：
  - Spec：`docs/specs/lucy-20261107-row-policy-compile-gate-deny-code-spec.md`（当前 `S1｜v0.3-draft`）
  - Plan：`docs/plans/lucy-20261107-row-policy-compile-gate-deny-code-plan.md`（当前 `S1｜v0.3-draft`）
- **核查基线**：`origin/main` @ `2641564a`（已合入 `REQ-0172` 宽角色 v2、`REQ-0278`、`REQ-030-012`）
- **评审结论**：**`REVISE BEFORE S2`（阻塞升 S2）** — 发现 **2 项 P0（跨 Spec 冲突与双出口/接口缺口）**、**3 项 P1（状态机混淆、边界缺口、主干治理不合规）**、**1 项 P2（与现有回归套件去重）**。
- **评审日期**：2026-12-19

---

## 1. 问题总览

| 级别 | 编号 | 问题摘要 | 源码 / 跨 Spec 证据 |
| --- | --- | --- | --- |
| **P0** | `P0-1` | D3 `row_policy_predicate_field_not_allowed` 与 `REQ-0137` §3.5.3 / `field-exposure.ts` 冲突，且 `SourceFieldCatalog` 未暴露独立 `physicalColumns` | `acl.ts:6111-6117, 6234-6248`；`row-policy-catalog.ts:52-59, 149-176, 984-991`；`REQ-0137` §3.5.3 / `INV-02` |
| **P0** | `P0-2` | 仅在 `acl.ts` 落 D3 会漏掉 Hive 出口双轨；新增拒绝码未写入 `inquiry-feedback.ts` 注册与模板规范 | `webui/server/hive/row-policy.ts:36, 141`；`inquiry-feedback.ts:175-260, 299-300, 987-1002` |
| **P1** | `P1-1` | 将目录运维故障（`manifest_unavailable` / `catalog_capability_unknown`）与用户非法字段混用同一拒绝码，违背 R5 诊断契约 | `row-policy-catalog.ts:13-16, 183, 211-260` |
| **P1** | `P1-2` | `tables: ["*"]` 跳过 `protectedSources` 分支、`lucy_explain_query` 跳过 `lucy_query` 门禁的边界未界定 | `acl.ts:6189, 6249`；`REQ-0172` |
| **P1** | `P1-3` | 沿用旧分支 `lucy-v0.30` 口径，缺失 `架构对齐`、`受影响画像`、`夹具档与 MIP 分级`、UAT 登记，且完成定义违反 P1-73 阶段码规范 | Spec/Plan 头尾；Checklist `#17/#23/#24`；`REQ-0275` |
| **P2** | `P2-1` | F1–F7 大部已在 `main` 落地，剩余增量与 `REQ-0137` 高度重叠，需明确独立演进还是并入 `REQ-0137` 统一拒绝码体系 | `acl.ts:5739-5742, 6229-6233`；`row-policy.ts:809-874` |

---

## 2. 详细核查发现（代码逐行验证）

### P0-1：D3 拒绝码、执行顺序与 `SourceFieldCatalog` 接口三重冲突

1. **与 `REQ-0137` §3.5.3 执行顺序冲突（潜在不可达 / 行为分裂）**：
   - `REQ-030-013` D3 将 `row_policy_predicate_field_not_allowed` 放在 `authorizeAndRewrite` 中 `validateProtectedLucyQueryArgs(args)` **之后**（`acl.ts:6236-6237` 之后）。
   - 但已确认到 `S2｜v1.1` 的 `REQ-0137` §3.5.3（第 6–7 行）在 `validateProtectedLucyQueryArgs` **内部**就会对照 `visibleNonHiddenColumnsBySource` 校验 `filters` 字段，并返回 `invalid_arguments:lucy_query:filters_string_unsafe_on_scoped` / `filters_tree_unsafe_on_scoped`。两者共存后，同一非法字段在字符串/过滤树形态走 `REQ-0137` 码，在单条结构化过滤形态走 `row_policy_predicate_field_not_allowed`，导致拒绝码分裂。
2. **与 `INV-02` / `field-exposure.ts` 隐藏列不可区分性冲突（侧信道风险）**：
   - 现网 `acl.ts:6111-6117` 在进入 `protectedSources`（`6225`）**之前**即调用 `validateQueryFieldsAgainstExposure`（`field-exposure.ts:1361`），对隐藏列或暴露不可用提前返回。
   - 若 D3 对未知列返回 `row_policy_predicate_field_not_allowed`，而 `field-exposure.ts` 对隐藏列返回不同拒绝码，攻击者可直接通过拒绝码差异探测隐藏列是否存在，直接违背 `REQ-0137` `INV-02`。
3. **`SourceFieldCatalog` 不区分物理列与 proven overlay 派生列**：
   - 现网 `row-policy-catalog.ts:52-59` 定义的 `SourceFieldCatalog` 仅有 `columns: Set<string>` 和 `measures: Set<string>`；
   - `loadSourceFieldCatalogWithProvenance`（`row-policy-catalog.ts:984-991`）通过 `addProvenOverlayFields`（`149-176`）把经 `isProvenRowLevelExpr` 证明的 overlay 维度/计算列直接并入了 `columns`。
   - `REQ-030-013` D3 声称“仅放行物理列、拒绝派生字段”，但 Spec/Plan 均未提出拆分 `physicalColumns: Set<string>` 或变更 `SourceFieldCatalog` 契约；按现状直接读 `catalog.columns` 会**静默放行所有 proven overlay 派生列**。

### P0-2：Hive 出口双轨遗漏与 `inquiry-feedback.ts` 注册缺失

1. **Hive 出口绕过风险**：`webui/server/hive/row-policy.ts:36, 141` 直接复用 `validateProtectedLucyQueryArgs`，但**不走** `acl.ts:6225-6248` 的 `lucy_query` 重写分支。若 D3 只写在 `acl.ts` 而未下沉到共享守卫或同步接入 `webui/server/hive/row-policy.ts`，Hive 出口将完全绕过 D3 字段白名单。
2. **`inquiry-feedback.ts` 注册与清洗缺口**：`webui/server/proxy/inquiry-feedback.ts:175-260, 299-300` 使用严格白名单 `LOCAL_REASON_CATEGORY` / `KNOWN_PUBLIC_CODES`，并在 `987-1002` 维护专属中文反馈模板。Spec/Plan 未要求将 `row_policy_predicate_field_not_allowed` 注册进 `LOCAL_REASON_CATEGORY`、明确其 `InquiryFailureCategory`（`input` vs `governance`）及禁用 `retry_same_request`，上线后会被降级为 `unknown`。

### P1-1：目录运维故障与用户字段错误混用同一拒绝码

- `row-policy-catalog.ts:13-16, 183, 211-260` 的 R5 契约明确规定三态：`loaded`（注意 `catalog` 仍可能为 `null`）、`manifest_unavailable`、`catalog_capability_unknown`，且**严禁**把运维侧清单不可用归因为用户侧字段不合法。
- Spec D3 将目录不可用与 measure/派生/未知字段统统映射为 `row_policy_predicate_field_not_allowed`，既违反 R5 契约，也会导致 `inquiry-feedback` 无法区分给用户“改字段”还是“联系运维修复 Schema Manifest”。建议目录不可用统一复用 `governance` 类拒绝码（或 `field_exposure_unavailable` / 专用 `row_policy_catalog_unavailable`）。

### P1-2：`tables: ["*"]` 与 `lucy_explain_query` 边界未界定

- `acl.ts:6189`：`if (!allowedTables.includes("*") && sourceMap)` 会使通配表权限跳过 `protectedSources` 检查。结合已合入 `main` 的 `REQ-0172`（宽角色 v2），Spec 需显式写明宽角色/通配表场景下的语义边界。
- `acl.ts:6249`：`lucy_explain_query` 在 `protectedSources` 分支直接本地放行。若不对 `lucy_explain_query` 的 `filters` 做同等字段校验，攻击者可借 `lucy_explain_query` 探测受保护源的 measure/派生/未知字段是否合法。
- 另：`acl.ts:5739-5742` 现网 `ROW_POLICY_UNWRAPPED_TOOLS` 已由 `REQ-0278` 收敛为 `{"entity_details", "sl_validate"}`（`lucy_read_source` 走 `6229-6233` 投影放行），Spec 中涉及旧清单的表述需同步更新。

### P1-3：主干治理与 Spec 门禁检查清单缺项

- **旧分支口径**：Spec/Plan 头部仍写 `产品线 0.30.0（分支 lucy-v0.30）`、`0.30 台账尚未建立`，须按 `REQ-0275` 改为单主干 `origin/main` 并归入目标版本列车。
- **缺必填节**：缺 `架构对齐` 头字段（Checklist #24，应标 `MCP §6.3 · AUTH-02 · AUTH-06`）、缺 `受影响画像` 节（Checklist #17）、缺 `夹具档与 MIP 分级` 及 Day-0 首档说明（Checklist #23 + 2026-12-15 MIP 规则）。
- **Plan 完成定义过时**：仍写 `需求池条目状态同步为「已开 Spec/Plan，待评审」`（违反 P1-73 阶段码镜像规范，应写 `S1`/`S2` 阶段码并同步五处台账），且引用旧路径 `docs/governance/project-overview.md` §9；尚无 UAT 套件登记。

### P2-1：与 `REQ-0137` 的路线决策建议

F1–F7 中大部分保护已随 `REQ-0273` / `REQ-0278` / `REQ-030-012` 在 `main` 落地，本 Spec 当前真实增量仅剩“受保护源 `filters` 谓词字段白名单（D3）”及对应拒绝码回归测试（`REQ-030-016`）。进入 `S2` 前建议二选一写死：
- **选项 1（推荐，低冲突）**：将 D3 的字段白名单与 `REQ-0137` §3.5.3 对齐，明确 `filters` 字段校验复用 `visibleNonHiddenColumnsBySource`（或将 `physicalColumns` 与 `visibleNonHiddenColumnsBySource` 的交集规则写清），并在 `REQ-0137` Kill-Switch 关闭/开启两态下给出唯一无歧义的拒绝码优先序。
- **选项 2**：将 `REQ-030-013` D3 明确为 `v0.44.0` 前的最小硬门禁，并同步在 `REQ-0137` §3.5.3 增补与 `row_policy_predicate_field_not_allowed` 的精确衔接行。

---

## 3. 升 S2 前必改清单（修订至 `v0.4-draft`）

1. **[P0]** 明确 `REQ-030-013` D3 与 `REQ-0137` §3.5.3 + `field-exposure.ts` 的执行先后与拒绝码映射，保证**隐藏列与未知列不可区分**，并决定是否扩展 `SourceFieldCatalog.physicalColumns`。
2. **[P0]** 将 D3 门禁覆盖范围补齐到 `webui/server/hive/row-policy.ts`（或共享守卫函数），并在 Plan 中补齐 `inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY` 与中文文案注册。
3. **[P1]** 拆分目录不可用（`manifest_unavailable` / `catalog_capability_unknown` → `governance` 类）与用户字段非法（`input` 类），恢复 R5 契约。
4. **[P1]** 补齐 `lucy_explain_query`、`tables: ["*"]`（关联 `REQ-0172`）及 `REQ-0278` 现网 `ROW_POLICY_UNWRAPPED_TOOLS` 同步说明。
5. **[P1]** 按主干治理规范补齐 `origin/main` 归属、`架构对齐`、`受影响画像`、`夹具档与 MIP 分级`、UAT 套件规划，并将 Plan 完成定义改为标准阶段码镜像。
