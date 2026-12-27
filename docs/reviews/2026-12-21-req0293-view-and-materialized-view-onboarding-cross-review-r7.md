# REQ-0293 第 7 轮独立需求与设计评审记录（v0.7-draft → v0.8-draft）

| 元数据 | 内容 |
|---|---|
| 评审对象 | [REQ-0293 Spec](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [REQ-0293 Plan](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) · [REQ-0293 Backlog 正文](../backlog/entries/REQ-0293-view-and-materialized-view-onboarding.md) |
| 评审版本 | v0.7-draft → 修订收敛为 v0.8-draft |
| 评审日期 | 2026-12-21 |
| 评审方式 | 独立需求设计评审 + 只读源码核验（`EditConnectionDialog.tsx`、`SchemaDiscoveryCells.tsx`、`prepareSchemaStructure.ts`、`project.ts`、`live-table-discovery.ts`）+ 规范脚本校验 |
| 阶段结论 | **有条件通过（阻断项已全部在 v0.8-draft 收口）**；按委托人指示当前保持 **S1（v0.8-draft）**，待委托人复核确认后可直接推进至 **S2（v1.0 终稿确权）**；未改运行代码，≠ 可上线 |

## 1. 评审结论摘要

前六轮对抗性评审（Codex CLI ×3、Kimi Code CLI ×3）已经把「类型模型含 `UNKNOWN`」「sidecar 不写 Manifest」「存在性三态」「外部 Catalog 条件性承诺」等核心架构打牢，但 `v0.7-draft` 在进入 S2 终稿前仍残留 **2 项阻断级缺陷（G-01、G-02）**、**1 项高优先级探测边界缺口（G-03）**、**3 项中优先级实现/治理风险（G-04、G-05、G-06）** 与 **1 项文档形态问题（G-07）**。

经委托人裁定（统一采用 **SC-12 四文件最小 UI 白名单**、`EditConnectionDialog.tsx` 保持现状，先升级为 `v0.8-draft` 复核后再推进 S2），本轮已将全部 7 项问题一次性修订闭环至 `v0.8-draft`，并通过全量规范校验。

## 2. 评审发现与修订闭环（G-01–G-07）

| 编号 | 级别 | 发现摘要（A 级源码／文档证据） | 修订方案（v0.8-draft） | 状态 |
|---|---|---|---|---|
| **G-01** | **阻断** | **前端改动范围内部严重矛盾**：Spec/Plan/Backlog 中 8 处仍保留 v0.3 旧口径「仅允许 `webui/src/lib/types.ts` 纯类型迁移」（Spec 闭口层级、D1、§6；Plan 目标、开工前置 #1/#3、T1、验收守卫；Backlog 非目标），与 v0.4+ 新口径 5 处（交互合同 E1–E9、D8、SC-12、Plan 授权边界/T9）冲突；且 Plan T6 要求改 `EditConnectionDialog.tsx` 展示 `reason`，超出 SC-12 四文件白名单。经核验 `EditConnectionDialog.tsx:226-245` 已将 `not_completed` 与 `missing` 分离展示，无需修改。 | 经委托人裁定，Spec/Plan/Backlog 全文统一为 **SC-12 四文件最小 UI 白名单**（`webui/src/lib/types.ts`、`prepareSchemaStructure.ts`、`SchemaDiscoveryCells.tsx`、`ConnectionOverview.tsx`）；`EditConnectionDialog.tsx` 保持现状不纳入白名单；其余页面与导航 IA 归 T10 后续 UI 增量。 | 已闭环 |
| **G-02** | **阻断** | **SQL Server 存在性探测存在数学上不可能成立的 `missing` 分支**：Spec §3.1 写明「`OBJECT_ID('schema.table')` 为 `NULL` 且 `HAS_PERMS_BY_NAME('schema.table','OBJECT','SELECT')` 为 1 → `missing`」。但在 T-SQL 语义中，当目标对象不存在（`OBJECT_ID IS NULL`）时，对象级 `HAS_PERMS_BY_NAME` 恒返回 `NULL` 而非 `1`，导致 SQL Server 永远无法返回 `missing`。 | 修正 Spec §3.1 SQL Server 探测：改用 `OBJECT_ID(QUOTENAME(schema)+'.'+QUOTENAME(table))` 结合 Schema 级 `HAS_PERMS_BY_NAME(QUOTENAME(schema),'SCHEMA','VIEW DEFINITION')`：`OBJECT_ID` 非 `NULL` → `exists`；`OBJECT_ID` 为 `NULL` 且 Schema 级 `VIEW DEFINITION = 1` → `missing`；Schema 级为 `0` 或 `NULL` → `unknown(permission_denied)`；其余 → `unknown(probe_error)`。 | 已闭环 |
| **G-03** | **高** | **PostgreSQL 存在性探测分支不完备**：Spec §3.1 未定义两种真实分支：① `pg_class` 命中行（对象存在，因 `pg_class` 默认全局可读）且 schema `USAGE` 为真，但 `has_table_privilege(c.oid,'SELECT')` 为假；② `pg_namespace` 无匹配行（`n.oid IS NULL`，schema 不存在或不可见）。 | 补齐 PostgreSQL 完整真值表：命中且 schema `USAGE`＋table `SELECT` 均为真 → `exists`；命中但 `SELECT` 为假 → `unknown(permission_denied)`；无命中且 `n.oid` 存在且 schema `USAGE` 为真 → `missing`；`n.oid IS NULL` 或 schema `USAGE` 为假 → `unknown(permission_denied)`。 | 已闭环 |
| **G-04** | **中** | **MySQL `SHOW GRANTS` 充分条件遗漏全局只读与角色授权**：Spec §3.1 仅写 `ON schema.*`，遗漏全局只读账号 `ON *.*`、带反引号写法 ``ON `schema`.*``，且未界定 MySQL 8.0 角色授权（`GRANT 'role'@'%' TO ...`）无法在普通 `SHOW GRANTS` 中展开时的回退。 | 修正 Spec §3.1 MySQL 条件：显式认可 `ON *.*`、`ON schema.*` 及反引号等价形式；若检测到未展开的角色授权且未命中显式 schema／global 权限，保守回退为 `unknown(permission_denied)`。 | 已闭环 |
| **G-05** | **中** | **`defaultPresenceCheck` 缺少 `driver` 传参与 `diffTableLists` 纯函数异步耦合**：源码证实 `project.ts:2612`（`updateConnectionEndpoint`）调用 `defaultPresenceCheck` 未传 `driver`；`live-table-discovery.ts:452-510` 的 `diffTableLists` 与 `computeReconciliation` 均为同步纯函数，若直接在其内嵌异步探测会破坏既有纯函数单测。 | 在 Spec D8 与 Plan T3/T6 中明确：① `defaultPresenceCheck` 须在调用点补齐 `driver` 传参或内部经 `readConnections` 解析；② `diffTableLists` 与 `computeReconciliation` 保持同步纯函数契约，由异步协调层 `reconcileConnection` 先执行 `probeObjectExistence` 后传入已确认状态或后过滤。 | 已闭环 |
| **G-06** | **中** | **交互评审 Q1–Q6 治理时点错位**：`docs/governance/spec-and-ledger-governance.md` 要求在请求开发授权（S3）前确认 Q1–Q6 全为「通过」，而 Spec `v0.7-draft` 仍全为「未评」，且 Plan 开工前置 #8 将 Q1–Q6 转正推迟到 S3 实施后的 T9。 | 完成 Q1–Q6 设计态评审并全部转为「通过（设计态；S3 T9 浏览器实测复核）」，并同步更新 Plan 开工前置 #8 与 T9 口径。 | 已闭环 |
| **G-07** | **低** | **文档形态与评审链缺漏**：Spec `§9 修订记录` 中 `v0.7-draft` 排在 `v0.6-draft` 之前（时序倒置）；Spec `基于材料` 与 Plan `关联` 仅链接到第 2 轮，缺失第 3–6 轮评审链接。 | 校正 Spec `§9` 修订记录为升序并追加 `v0.8-draft`；Spec `基于材料`、Plan `关联`、Backlog 正文及三账索引（`docs/README.md`、`docs/plans/README.md`、`docs/backlog/README.md`）统一补齐第 1–7 轮链接与 `v0.8-draft` 版本号。 | 已闭环 |

## 3. 交互评审（Q1–Q6 设计态核验）

依据 `webui/src/components/connections/SchemaDiscoveryCells.tsx`、`webui/src/lib/prepareSchemaStructure.ts` 与 Spec 交互合同／元素清单 E1–E9 逐项核验：

- **Q1 通过**：主任务从 `/connections` 页头「维护启用表范围」与库内表数展开入口直接开始，无需先读 Spec。
- **Q2 通过**：PageHeader 唯一 primary 仍为既有「维护启用表范围」，本条不新增第二 primary、不新增页面与导航，与「不做」一致。
- **Q3 通过**：空（`库内表清单为空`）、错误（失败原因＋重试入口）、0 条（搜索无命中提示且保留已选态）均在面板内写明；不适用（`TABLE_LIST_UNSUPPORTED`）给出既有中文原因。
- **Q4 通过**：对象名、对象类型、证据来源、列数、失败原因与重试入口均在面板与启用区可见；`UNKNOWN` 渲染为「类型未识别」并附证据来源，不伪装基表。
- **Q5 通过**：全部复用基准页 `/connections/enabled-tables` 与 `SchemaDiscoveryCells.tsx` 既有控件体系，无新增设计系统模式。
- **Q6 通过**：全部用户可见术语均已登记于 `webui/docs/00-product-terminology-standard.md` 并在 Spec §8 Terminology Compliance 声明。

## 4. 下一步建议

当前 `v0.8-draft` 已无阻断项，且已通过全部文档规范校验。待委托人复核本轮修订后，可直接执行 **S2 终稿确权**（Spec/Plan 升级为 `v1.0`、阶段切换为 `S2`，并同步更新三账索引）。
