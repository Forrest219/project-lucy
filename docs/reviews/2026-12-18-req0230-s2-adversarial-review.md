# REQ-0230 Spec 套件 S2 对抗性评审记录

| 元数据 | 内容 |
|---|---|
| 评审日期 | 2026-12-18 |
| 评审目标 | 针对 `REQ-0230`（`v0.2-draft`）执行 S2 终稿前对抗性评审，检验是否达到交付开发标准 |
| 评审对象 | [Spec](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md) · [Plan](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md) · [UAT Suite](../qa/uat/suites/ops-governance-query-snapshot/suite.md) · [Cases](../qa/uat/suites/ops-governance-query-snapshot/cases.md) · [Fixtures](../qa/uat/suites/ops-governance-query-snapshot/fixtures.md) · [需求正文](../backlog/entries/REQ-0230-ops-governance-source-silent-wrong-data-without-source-name.md) |
| 前置评审 | [2026-12-18 首轮 S1 评审记录](2026-12-18-req0230-spec-suite-review.md) |
| 初判结论 | **BLOCKED（不通过 S2 定稿）**——发现 5 个 P0 阻塞项、5 个 P1 必改项、3 个 P2 建议项 |
| 修订状态 | 2026-12-18 经委托人批准结论并授权修复套件，已修订至 `v0.3-draft` 闭环全部 P0／P1／P2；仍维持 `S1`、UAT `NOT RUN`、未获运行代码开发授权 |
| 评审方法 | 只读核对运行代码（`mcp-proxy.ts`、`caliber-binding.ts`、`acl.ts`、`row-policy.ts`、`governance-snapshot.ts`、`gov-filters.ts`、`contract.ts`、`inquiry-feedback.ts`、`audit-privacy.ts`、`ops_agents.yaml`）、架构裁决台账（`arch-decisions.md`）、三本台账与全部只读文档门禁；未改运行代码、未启动 Docker、未执行 UAT |

## 1. 评审结论与阻塞清单

### P0 阻塞项（5 项）

| 编号 | 问题 | 代码／文档证据 | 影响 |
|---|---|---|---|
| P0-1 | `parseFilterStringField` 不校验右操作数，无法阻断 `OR`/`AND`/SQL 片段，且拒收显式源未限定字段 | `webui/server/proxy/caliber-binding.ts:381-391` 仅匹配左值限定字段与运算符前缀，不校验 `rest`；`"ops_agents.status = 'a' OR 1=1"` 可通过并返回 `"ops_agents.status"`；且 `includeSchema=false` 强制点号，会误拒显式源下的 `"status = 'active'"` | 字符串 `OR` 过滤可能击穿 D2 顶层快照合取隔离；同时破坏 D1.4 显式源未限定字段兼容 |
| P0-2 | 治理物化与绑定物理位于 `aclCheck` 之前，且 `governanceBindId` 存在并发 `requestId` 碰撞 | `webui/server/proxy/mcp-proxy.ts:8570-8694` 治理块在主路径 `aclCheck`（`9440`）之前；`FORBIDDEN_QUERY_SHAPE_KEYS` 在 `acl.ts:6236` 内部且仅限受保护源；`mcp-proxy.ts:8647` 写死 `` `${requestId}:${bound.materializationId}` `` | 未授权身份可探测 `ops_governance_*` 并触发 SQLite 物化；并发复用相同 JSON-RPC `requestId` 时先结束请求会删掉在途读者绑定 |
| P0-3 | 连接别名冲突的错误码在 Spec 内部自相矛盾 | `spec.md` D1.2 规定连接别名冲突按 `invalid_arguments` 拒绝；D4 表却将“连接别名互相冲突”归入 `ops_governance_source_conflict`；伪代码第 1 行无冲突分支 | 实现与 UAT 断言无唯一真值 |
| P0-4 | 架构对齐引用无关／已作废的 `ADJ-001/002`，遗漏管辖 `v0.45.0` 的 `ADJ-004` | `docs/governance/arch-decisions.md`：`ADJ-001` 的 `v0.45.0` 排期已被 `ADJ-004` supersede，`ADJ-002` 为 v0.42 冻名门禁；`v0.44.0` 起默认 `canonical` profile（`data_query_run` 等）且恢复提示工具名须动态派生，而 Spec 全文硬编码 `lucy_query`/`lucy_read_source` | 违反 #24 架构对齐；`v0.45.0` 默认 `canonical` 会话按硬编码旧名重试会失败 |
| P0-5 | 与 `inferSingleSourceQueryArgs` 及上游过滤改写链的边界未定义 | `mcp-proxy.ts:9425` 存在单源自动推断；`2582-2592` 存在 `normalizeLucyFiltersForUpstream`；`9914` 存在 `applyLucyQueryForcedFilters` | `lucy-ops` 未限定请求可能被 `inferSingleSourceQueryArgs` 兜底绕过绑定；D2 最终合取断言缺少精确落点 |

### P1 必改项（5 项）

| 编号 | 问题 | 依据与修复要求 |
|---|---|---|
| P1-1 | `inquiry-feedback.ts` 分类映射未冻结 | `spec.md` D4 未逐码给出 4 个 `ops_governance_*` 的 `category`/`origin`（对照 `inquiry-feedback.ts:203-215`），须冻结为 `category: "input"`、`origin: "local"`（`OPS_EVIDENCE_GOVERNANCE_UNREADY` 保持 `"governance"`） |
| P1-2 | 省略 `connectionId` 时的治理字段引用边界未封口 | `mcp-proxy.ts:8591` 仅在 `connectionId` 存在时进入治理分支；须明确省略 `connectionId` 走既有缺连接校验，不得从字段前缀隐式推断 `lucy-ops` |
| P1-3 | §6 `OQ-01 ~ OQ-04` 全部未闭环 | 行为合同级 `OQ-03`/`OQ-04` 须在终稿前冻结裁决；版本排期与历史回补 `OQ-01`/`OQ-02` 明确不阻塞合同定稿 |
| P1-4 | `OGQS-09` 缺少可打假的退化红线 | 补充合法探针意外错误率 0%、冷暖延迟对照回归阈值与缺样本 BLOCKED 规则 |
| P1-5 | `snapshot_id` 元数据可见性未核对 | `semantic-layer/lucy-ops/ops_agents.yaml:4-6` 仅将 `snapshot_id` 放于 `grain`；须明确目录读源不将其暴露为可筛选维度/度量 |

### P2 建议项（3 项）

1. 收敛 `spec.md` 与 `plan.md` 尾部 `v0.45.0 / P1-C` 增量与主体的重复表述，保持单一真值同时保留 `SC-10–SC-13` 承接映射。
2. 清理 `docs/backlog/README.md:100` 阶段列多余尾竖线 `S1｜`。
3. 在 Spec §1 与 Plan §7 披露 `governance-snapshot.ts:624-650` `gcStaleMaterializations` 不清理已被同 key 覆盖的旧代（仅作机制事实说明，不扩本条 GC 范围）。

## 2. 前轮（2026-12-18 S1）闭环与 24 项清单核验

- **前轮闭环**：`v0.2-draft` 在文本上回应了全部 3 P0 + 10 P1，但代码核对显示原 P0-1（字符串筛选）、原 P0-2（连接别名冲突原因码）、原 P0-3（合取绕过与断言落点）及原 P1（物理执行序与 `governanceBindId`）均存在实现层断层。
- **门禁核查**：评审时运行 6 份单文件 `lint-spec-docs.mjs --file` 与 6 项全仓门禁（`lint:terminology`、`lint:ia-boundary`、`lint:status-funnel`、`lint:inventory-stage`、`lint:e2e-ledger`、`lint:spec-suite`）均 `EXIT=0`；但 24 项清单中 `#24 架构对齐` 与待决问题闭环未通过。

## 3. 用户画像评审五问（`user-personas.md` §6.1）

1. **主要受众与受益子面**：P1·问数面（`↑`）、P2·语义口径面（`↑`）、P3·运行观察面（`↑`）、P4·口径质量面（`↑`）；报告面、权限配置面、交付运维面、业务结果面均保持 `＝`。
2. **是否出现 `↓` 退化及补偿**：修复 P0-1（避免误拒显式源未限定字符串筛选）与 P0-4（按 `ADJ-004` 动态派生恢复工具名）后，合法主路径不退化，冲突请求有纯 MCP 同入口恢复。
3. **是否越权扩大范围或绕过约束**：不改 KTX、不重做 GC、不增 WebUI；修复 P0-2 后未授权身份不会在 `aclCheck` 之前触发物化或探测治理源。
4. **验证能否用独立真值证伪**：保留独立配置/审计种子 oracle 与三代并存对照，并补齐字符串 `OR` 注入、未授权零物化、并发同 `requestId` 绑定隔离等负控。
5. **纯 MCP 无 WebUI 账号能否闭环恢复**：D4 恢复示例按会话 profile 动态派生工具名（`ADJ-004`），纯 MCP 同身份即可重试成交。

## 4. `v0.3-draft` 修复回写（2026-12-18 授权执行）

经委托人批准上述结论并授权修复套件，本轮已同步修订 Spec、Plan、UAT（`suite.md`/`cases.md`/`fixtures.md`）、需求正文及三本台账至 `v0.3-draft`：

- **P0-1 闭环**：Spec D1.3 与 Plan T2 废除将 `parseFilterStringField` 作为完整合取校验器的写法，改定 Lucy 适配层严格单一比较字面量语法解析（拒 `OR`/`AND`/括号/注释/多谓词，支持显式源下未限定字段），并在 `cases.md`/`fixtures.md` 补正反负控。
- **P0-2 闭环**：Spec D2/D3、核心流程与 Plan T2/T3 明确物理执行序（`aclCheck` 先于 `rebuildGovernanceSnapshotAtomic`），并将 `governanceBindId` 强制改为 per-request 唯一键（`${traceId}:${randomUUID()}`）。
- **P0-3 闭环**：统一连接别名冲突在入口归一化阶段按 `invalid_arguments` 拒绝，D4 移除冲突描述，伪代码补齐分支。
- **P0-4 闭环**：Spec/Plan 头部架构对齐更正为 `MCP §6.3 · 治理面 §2 · AUTH-06 · AR-04 · ADJ-004`，全文明确 `data_query_run`／`lucy_query` 双轨兼容与按会话 profile 动态派生恢复工具名及 `originLayer: "mcp_gateway"`。
- **P0-5 闭环**：明确 `lucy-ops` 路径禁用 `inferSingleSourceQueryArgs` 兜底猜源；明确 D2 快照合取断言置于 `canonicalizeLucyQueryArgs`、`normalizeLucyFiltersForUpstream` 与 `applyLucyQueryForcedFilters` 之后的最终出站参数上。
- **P1-1 ~ P1-5 与 P2-1 ~ P2-3 闭环**：冻结 D4 全部 `feedback.category`/`origin` 映射；封口省略 `connectionId` 边界；冻结 `OQ-03`/`OQ-04` 并划分 `OQ-01`/`OQ-02` 治理归属；补齐 `OGQS-09` 退化红线；说明 `ops_agents.yaml` `grain` 中 `snapshot_id` 的元数据暴露边界；精简尾部增量重复；修复 `docs/backlog/README.md:100` 格式；披露 `gcStaleMaterializations` 覆盖旧代机制。
- **边界保持**：本轮仅修订文档套件，未改运行代码、未启动 Docker、未执行 UAT；三台账保持 `S1`、`NOT RUN` 与“待终稿复审确权／未获开发授权”。

## 5. `v0.4-draft` 复核闭环回写（2026-12-18 授权执行）

针对 `v0.3-draft` 独立复核提出的 1 个残留 P0、5 个 P1 与 3 个 P2，逐项核实代码与架构文档后已修订套件至 `v0.4-draft` 全部闭环：

- **残留 P0 闭环（来源解析前防未授权探测）**：Spec D2.1、核心流程与 Plan T2 增加第一段 Pre-parse ACL 预检，无 `lucy-ops` 连接/工具权限者直接返回既有 ACL 拒绝，阻断 pre-ACL 触发 `ops_governance_*`；UAT-OGQS-07 step 1 与 `fixtures.md` 增加“未授权查已知源 vs 未知源错误不可区分”负控。
- **P1-1 闭环（按代码事实校正）**：核实 `mcp-proxy.ts:2487-2580,3820` 后明确区分载体——平铺结构化对象保留 `normalizeLucyFilterOp` 全算子集（含 `contains`/`starts_with`/`ends_with`/`is_null`/`is_not_null`）；字符串过滤明确三类单谓词形式（含 `in`/`not in` 纯字面量括号列表与 `is [not] null`），严禁布尔分组括号、子查询括号、`OR`/`AND` 与注释。
- **P1-2 闭环（按代码事实校正）**：明确 `readerBindings` 保护的是上游 SQLite 查询期间，上游 `executeUpstreamQuery` 返回即读库结束由 `try/finally` 释放，并与 `res.on("close")` 提前断连取消上游幂等协同；UAT-OGQS-08 聚焦上游未结束前断连/取消时序。
- **P1-3 闭环**：依据 `design-2026-12-11-mcp-capability-architecture-spec.md:298,311`，冻结读源工具规范名为 `data_schema_get`（`legacy` 为 `lucy_read_source`）。
- **P1-4 闭环**：SC-09 与 UAT-OGQS-09 补齐数值退化红线——合法探针意外错误率 **0%**，暖路径 P50/均值相对同条件显式对照增量 ≤ **`max(+20%, +50ms)`**。
- **P1-5 闭环**：D2.4 冻结 `data_schema_get`／`lucy_read_source` 对治理源 `grain` 中 `snapshot_id` 的剥离或 `filterable: false` 标注契约，UAT-OGQS-05 补读源元数据断言。
- **P2 闭环**：头部架构对齐补 `ADJ-005`；伪代码标题标注“语义级”并注明真实函数对象签名；核实 `SC-10–13` 未在主体重复定义，保留尾部增量表以维持测试台勾连。

## 6. S2 终稿确权登记（2026-12-19）

- **裁定**：2026-12-19 委托人正式确权推进 `REQ-0230` 套件至 **S2（`v1.0`，终稿已确权）**，设计冻结。
- **同步范围**：Spec、Plan、UAT `suite.md`、需求正文、`docs/backlog/README.md`、`docs/README.md`、`docs/plans/README.md`、`docs/governance/e2e-ledger.md`、`docs/qa/uat/INDEX.md`。
- **授权边界**：终稿确权 ≠ 开发授权。本轮未获 S3 运行代码开发授权，未修改运行代码、未启动 Docker、UAT 维持 `NOT RUN`。
