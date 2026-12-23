# 含未引用表达式列的明细原生直查放行与回退重复行显式披露 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能修复 Spec / v1.0，2026-12-22 |
| 需求 ID | [REQ-0299](../backlog/entries/REQ-0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure.md)（P0，`v0.44.0` 发版阻断项，主路径可用性优先） |
| 阶段 | S5 |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-23，测试台 **PASS**，[跑次](../qa/uat/suites/req0299-detail-expr-passthrough-collapse/runs/2026-12-23-req0299-lean-mcp/report.md)，[收口记录](../reviews/2026-12-23-req0299-s5-closure-record.md)；PR #192 代码已合入 `main`；≠ 可上线） |
| 日期 | 2026-12-22 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AR-05 |
| 台账号 | 无 |
| 关联需求 | `REQ-0124`、`REQ-0255`、`REQ-0267`、`REQ-0293` |
| Backlog | [REQ-0299 正文](../backlog/entries/REQ-0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure.md) |
| Plan | [REQ-0299 实施计划](../plans/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-plan.md) |
| 验收与夹具档 | 最低充分夹具档：`lean`（复用已有卷或小批量隔离自建；水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）；纯 MCP 验收，不触及 WebUI |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（本 Spec 仅涉及服务端 MCP Proxy 明细编译判定与结果响应收口）。
- 不改变：所有既有 WebUI 路由、页面布局、导航与前端交互控件，默认不做前台浏览器验证。

## 闭口层级

- 层级：功能合同
- 本条承诺：合法身份通过纯 MCP `lucy_query` 读取含未引用表达式列（`expr`）的已发布 Doris 或普通 MySQL 物理表明细时，继续命中原生无分组直查并完整保留每条物理重复行；对本应直查但编译/执行失败的请求维持 Fail-Closed 不静默降级；对真正需要走上游 KTX `GROUP BY` 回退的路径（复杂语义/视图/选中派生列/显式 `segments` 或非 Doris·MySQL 引擎），在不阻断正常 MCP 问询的前提下，当发生物理行折叠（`_lucy_detail_count > 1`）时显式披露折叠告警与每行重复次数，绝不静默丢弃计数。
- 本条出口：SC-01 至 SC-08 全部成立，含 `D01–D05`、Overlay 覆写物理列、SQL 过滤/行权限表达式引用派生列、`NULL` 重复行及三层守卫路径的自动化单测与隔离纯 MCP 复验全绿。
- 不在本条出口：修改 KTX 上游源码；为视图（`sql`）、显式 `segments`、隐藏字段或非 Doris/MySQL 引擎新增原生无分组直查器；客户现场 Doris 实库整版发布取证与行权限 `R02–R04` 现场演练。
- 上线关系：本条收口不表示可上线。

---

## 1. 问题背景与源码实证

1. **P0-03 缺陷链路（`QA-043-290A6324` 实证，截至 `main` `ba0b6b32` 未修复）**：
   - `webui/server/proxy/detail-grain.ts`（`publishedPlainDetailCompileSourceDetailed`，L463–L541）：遍历 `definition.columns` 只要任一列含 `raw.expr != null`，或遍历 `overlay.columns` 只要任一列含非恒等 `annotation.expr != null`，即按“整张表”直接返回 `{ status: "complex" }`，未结合本次查询实际引用的列集合。
   - `webui/server/proxy/published-plain-doris-detail.ts`（L35–L36）与 `webui/server/proxy/published-plain-mysql-detail.ts`（L129–L144）收到 `{ status: "complex" }` 后均返回 `{ status: "not_applicable" }`，导致查询退回上游 KTX `GROUP BY + count(_lucy_detail_count)`。
   - `webui/server/proxy/mcp-proxy.ts`（L7683–L7689）调用 `projectDetailResult()` 裁掉 `_lucy_detail_count`，在非唯一粒度下把多条相同物理行压扁为 1 行并返回 HTTP 200 与 `mayHaveMore=false`，调用方无法察觉漏行或首屏内容错位（`D05` 预期 `[1, 1]` 实返 `[1, 2]`）。
2. **两处额外高危实现边界**：
   - **Overlay 覆写已有物理列**：`detail-grain.ts` 先把 `definition.columns` 写入 `columns`/`physicalColumns`，后遍历 `overlay.columns`。若 `overlay.columns` 对已有物理列改写了非恒等 `expr`（如 `amount / 100`），仅记入 `derivedColumns` 而不从物理列集合剔除，会导致误读未换算的原物理列。
   - **字符串 `filters` 与行权限 SQL 谓词**：Doris/MySQL 直查均接收字符串过滤表达式与 `forcedFilters`（例如 `channel_name NOT IN ('GDT','OCEAN') OR account_id = 'xxxxx'`）。若引用列提取漏掉 SQL 表达式内的标识符扫描，会把在过滤表达式里引用派生列的查询误送入直查编译器并触发 `unavailable` 报错。
3. **为什么不能在 `projectDetailResult()` 内一刀切 Fail-Closed**：
   - `projectDetailResult()` 执行在 `applyLucyQueryAnswerVerifiabilityOrFailClosed()` 之后，在 `mcp-proxy.ts`（L7686–L7717）抛错会被统一包装为 `answer_verifiability_assemble_failed`。
   - 对 `REQ-0293` 视图/物化视图（含 `sql`）及非 Doris/MySQL 引擎（Hive/ClickHouse/PG 等）中无唯一主键的表，一刀切拒查会破坏正常 KTX MCP 数据问询主路径。因此须前移至明细适配收口层并采用三层守卫。

---

## 2. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 查含未选中表达式列的 Doris/MySQL 明细时被静默合并重复行且提示已读完（`D02`/`D05` 漏行）；若在复杂视图/其他引擎触发折叠则完全无感知 | 含未选中表达式列的 Doris/MySQL 明细恢复原生直查保留全部物理重复行；复杂视图/其他引擎走回退发生折叠时不阻断问询，同时获得 `rowsCollapsed: true` 告警与每行精确重复次数 | ↑ | SC-01、SC-02、SC-03、SC-06、SC-07 | — |
| P2 治理方 | 为避免明细漏行，被迫不敢在表 manifest/overlay 中定义通用派生表达式列 | 可继续按原规范在 manifest/overlay 定义派生列与行策略，不影响纯物理列明细直查；被 Overlay 覆写 `expr` 的物理列仍受语义边界保护 | ↑ | SC-01、SC-04、SC-05 | — |
| P3 运维方 | 线上出现少行投诉时，日志与响应均为 HTTP 200 且无折叠标识，难以区分是直查命中还是分组折叠 | `execution_adapter` 与 `_meta.lucy.detailRowCollapse` 清晰区分原生直查与回退折叠，本应直查却失败的场景仍 Fail-Closed 可追踪 | ↑ | SC-06、SC-08 | — |
| P4 管理层 | 明细导出与核对口径存在静默少行风险，无法信任 `mayHaveMore=false` 的完整性承诺 | 常规物理表明细可与原生库逐组对账一致；不支持原生直查的复杂视图/引擎显式披露折叠与能力边界，消除静默失真 | ↑ | SC-02、SC-07 | — |

---

## 3. 设计契约与边界

### 3.1 `detail-grain.ts` 按查询引用列判定 `complex`

1. **列分类与 Overlay 覆写剔除**：
   - 遍历 `definition.columns`：
     - `raw.expr != null` 的列不加入 `columns`/`physicalColumns`，记录其小写名至 `derivedColumns: Set<string>`；
     - 其余物理列照常校验类型并加入 `columns`/`physicalColumns`。
   - 遍历 `overlay.columns`：
     - 新增派生列（`!declaredTypes.has(name)` 且 `annotation.expr != null`）：记录小写名至 `derivedColumns`；
     - 覆写已有物理列且 `annotation.expr != null && annotation.expr !== annotation.name && annotation.expr !== "\`" + annotation.name + "\`"`：将小写名加入 `derivedColumns`，**并立即从 `columns` 与 `physicalColumns` 中剔除该列**。
2. **查询引用列全量提取（含 SQL 表达式词法扫描）**：
   - 新增可选入参 `referencedColumns?: ReadonlySet<string>`（均归一化为小写裸列名，剥离 `source.` 或 `schema.source.` 前缀及反引号）。
   - 调用方（`published-plain-doris-detail.ts` 与 `published-plain-mysql-detail.ts`）必须从以下 5 处提取全部引用列：
     1. `query.dimensions`（字段名）；
     2. `query.order_by`（字段名）；
     3. `source.grain`（或 `adaptation.expandedDimensions`）；
     4. 结构化 `query.filters` 的 `field`；
     5. **字符串 `query.filters` 与行权限 SQL 谓词（`requiredPredicates` / `forcedFilters`）**：通过既有词法器（`tokenizeHiveSql` 或 `plain-mysql-detail-compile.ts` 词法扫描器，跳过字符串字面量与 SQL 关键字）提取全部标识符（支持 `col` 与 `source.col`）。若词法扫描失败（不可解析表达式），保守返回 `{ status: "complex" }`（或交由直查编译器安全拒绝，严禁静默绕过行权限）。
   - **判定规则**：
     - 若 `derivedColumns.size > 0`：
       - 若未传入 `referencedColumns`（兼容旧调用方）：保守返回 `{ status: "complex" }`；
       - 若 `referencedColumns` 与 `derivedColumns` 交集非空：返回 `{ status: "complex" }`；
       - 若交集为空：返回 `{ status: "ok", source }`（`source.columns` 与 `source.physicalColumns` 仅包含未被覆写的纯物理列）。
3. **不变的安全边界**：
   - `sql`（含 `REQ-0293` 视图/物化视图）、`filter`/`filters`/`where`、`exclude_columns`/`excluded_columns`、`disable_joins`、`column_overrides` 中非 `name`/`descriptions` 的可见性或角色字段、以及请求含非空 `segments`，**全部继续返回 `{ status: "complex" }` / `not_applicable`**。

### 3.2 三层重复行守卫（明细适配收口层）

位置：在 `mcp-proxy.ts` 的 `writeLucySemanticResponse` 中、执行 `projectDetailResult()` **之前**（与 `applyLucyQueryAnswerVerifiabilityOrFailClosed` 协同，不被 L7709 吞成 `answer_verifiability_assemble_failed`）。

1. **层 1（原生无分组直查命中）**：`execution_adapter` 为 `lucy_doris_raw_detail` 或 `lucy_mysql_raw_detail` → 已保证物理重复行保留，不触发折叠披露，按原逻辑投影返回。
2. **层 2（本应直查但编译/路由/执行异常）**：沿用既有 `status: "unavailable"` Fail-Closed，绝不静默退回 KTX `GROUP BY`。
3. **层 3（真正 `complex` 路径或非 Doris/MySQL 引擎，走 KTX `GROUP BY` 回退）**：
   - 在裁剪 `adaptation.injectedMeasure.name`（默认 `_lucy_detail_count`）之前，读取每行该列的数值 `c_i`（保留精确整数，不破坏大整数原值）：
   - **子路径 3a（`∀ i, c_i === 1`）**：未发生重复行合并 → 照常裁剪技术计数列，返回 HTTP 200，零打扰。
   - **子路径 3b（`∃ i, c_i > 1`）**：发生了物理行折叠 → **保持 HTTP 200（不阻断 MCP 正常问询）**，并强制输出以下显式披露：
     1. **`answer_verifiability.detailRowCollapse` 与 `_meta.lucy.detailRowCollapse`**（结构化字段）：
        ```ts
        {
          rowsCollapsed: true,
          returnedGroups: number,                 // 返回的去重分组行数
          collapsedGroupCount: number,            // 其中 c_i > 1 的组数
          physicalRowsInReturnedGroups: number,   // sum(c_i)，返回分组覆盖的实际物理行数
          reason: "upstream_groupby_fallback",
          guidance: string                        // 明确提示不可将返回行数当作物理总条数；如需逐行明细请补充唯一键，如需统计请显式传聚合度量
        }
        ```
     2. **每行重复次数保留（S2 确权二选一默认项）**：
        - **默认方案（推荐）**：仅在 `rowsCollapsed === true` 时，不删除计数列，而是将其在 `headers` 中重命名为 `_row_count`（若与用户请求列重名则退避为 `_lucy_row_count`），让 Agent 直接逐行看到每组真实出现次数（例如 `A` 为 `2`、`B` 为 `1`）。
        - **备选方案（若 S2 确权要求严格保持 `headers` 列数不变）**：裁剪计数列，并在结果载体顶层写入与 `rows` 等长的 `collapsedRowCounts: number[]`。

---

## 4. 核心流程（伪代码）

```text
函数 evaluatePlainDetailSource(view, query, forcedFilters, options):
  1. 校验 manifest / overlay / 表定义合法性及 view 代次；任一异常 -> unavailable
  2. 若存在 sql / filter / filters / where / exclude_columns / excluded_columns / disable_joins
     或 column_overrides 含非 (name, descriptions) 字段 -> return complex
  3. 扫描 definition.columns:
       若 raw.expr != null -> derivedColumns.add(lower(raw.name))
       否则校验类型并加入 physicalColumns / columns
  4. 扫描 overlay.columns:
       若为新增派生列 (expr != null) -> derivedColumns.add(lower(name))
       若覆写已有物理列且 expr 非恒等 ->
           derivedColumns.add(lower(name))
           从 physicalColumns 与 columns 中剔除该列
  5. 若 derivedColumns.size > 0:
       若未提供 referencedColumns -> return complex
       refs = extractReferencedColumns(query.dimensions, query.order_by, grain, query.filters, forcedFilters)
         // 字符串 filters 与 forcedFilters 必须经词法器提取标识符，跳过字面量与关键字
       若 refs 解析失败 -> return complex
       若 intersection(refs, derivedColumns) 非空 -> return complex
  6. 校验 grain 与 view 代次仍为 current -> return ok(source)   // SC-01, SC-02, SC-04, SC-05

函数 finalizeDetailQueryResponse(wire, options):
  1. 若非 lucy_query 或 adaptation.mode != "grain_row_projection":
       走既有路径返回
  2. 若命中原生直查 (lucy_doris_raw_detail / lucy_mysql_raw_detail):
       执行既有 projectDetailResult(wire, dimensions) 裁剪技术列并返回 HTTP 200  // SC-01, SC-02, SC-03
  3. // 否则为 KTX GROUP BY 回退路径
     提取注入计数列 col = adaptation.injectedMeasure.name 的逐行整数值 counts[]
     若 counts 提取失败 -> 走受控错误收口（不静默放行）
     若 all(c == 1 for c in counts):
       执行既有 projectDetailResult(wire, dimensions) 并返回 HTTP 200             // SC-06 (零打扰)
     否则 (exists c > 1):
       collapseInfo = {
         rowsCollapsed: true,
         returnedGroups: counts.length,
         collapsedGroupCount: count(c > 1),
         physicalRowsInReturnedGroups: sum(counts),
         reason: "upstream_groupby_fallback",
         guidance: "..."
       }
       在 answer_verifiability 与 _meta.lucy 写入 detailRowCollapse = collapseInfo
       保留重复次数（重命名计数列为 _row_count，或按 S2 裁定写 collapsedRowCounts）
       仅裁剪未请求的非计数技术列，保留 HTTP 200 返回                              // SC-07, SC-08
```

---

## 5. 验收矩阵

| 编号 | 场景与输入 | 期望可观察结果 | 对应原报告/用例 |
|---|---|---|---|
| SC-01 | Doris & MySQL 物理表增加未选中的 `definition.columns[].expr` 或 `overlay.columns[].expr`，查询纯物理列（含重复行 `A, A, B` 与 `NULL` 重复行） | `publishedPlainDetailCompileSourceDetailed` 返回 `ok`；命中原生无分组直查；返回全部 3 行 `A, A, B`（及完整 `NULL` 重复行），`mayHaveMore=false` | `D01`、`D02` |
| SC-02 | 非唯一粒度 + 表含未选中表达式列，`limit=2` 查询首屏 | 命中原生直查，首屏逐行内容为 `[1, 1]`（而非 `[1, 2]`），单主键分页连续无漏行 | `D03`、`D04`、`D05` |
| SC-03 | 查询显式选中了表达式列（在 `dimensions`、`order_by`、结构化 `filters`、**字符串 `filters` 或行权限 SQL 谓词**中引用） | 返回 `complex` → `not_applicable`，安全退回上游 KTX，不触发直查编译器 `unavailable` 误报 | 边界防呆 2 |
| SC-04 | `overlay.columns` 对已有物理列改写了非恒等 `expr`（如 `amount / 100`）：(a) 查询未选 `amount`；(b) 查询选中 `amount` | (a) 命中原生直查且 `source.columns` 不含 `amount`；(b) 返回 `complex` 退回上游，绝不直接读取未换算的原物理列 | 边界防呆 1 |
| SC-05 | 表含 `sql`（含 `REQ-0293` 视图）、`filter`/`where`、`exclude_columns`、隐藏字段或请求含非空 `segments` | 维持 `complex` / `not_applicable`，不进入原生直查 | 安全边界 |
| SC-06 | KTX `GROUP BY` 回退路径中，结果无重复行（所有行 `_lucy_detail_count === 1`） | 零打扰正常裁剪技术计数列并返回 HTTP 200，不附带 `rowsCollapsed: true` | 三层守卫 3a |
| SC-07 | KTX `GROUP BY` 回退路径（如选中派生列、显式 `segments`、复杂视图或非 Doris/MySQL 引擎）发生重复行折叠（存在 `_lucy_detail_count > 1`） | 保持 HTTP 200 不阻断 MCP 正常问询；`answer_verifiability.detailRowCollapse.rowsCollapsed === true`、`returnedGroups` 与 `physicalRowsInReturnedGroups` 数值准确；每行重复次数显式可见；不被 `answer_verifiability_assemble_failed` 吞没 | 三层守卫 3b |
| SC-08 | 本应命中原生直查（`status: "ok"`），但编译校验或直查执行异常 | 维持 `unavailable` Fail-Closed，不静默降级回 KTX `GROUP BY` | 三层守卫层 2 |

---

## 6. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

- New terms: None（不新增面向 WebUI 的产品可见术语；`detailRowCollapse`、`rowsCollapsed`、`_row_count` 均为 MCP 协议响应字段与服务端内部诊断标识）。

## 7. S2 确权裁定（2026-12-22 已冻结）

1. **每行重复次数承载形态**：已定型采用默认方案——仅在 `rowsCollapsed === true` 时保留计数列并重命名为 `_row_count`（若与用户请求列重名则退避 `_lucy_row_count`）随行返回。
2. **`REQ-0300` 排期配合**：已批准随本批同步排查 `semantic-assets.ts` 时序与角色测试停机排空/清理加固。
3. **确权记录**：[2026-12-22-req0299-s2-final-confirmation.md](../reviews/2026-12-22-req0299-s2-final-confirmation.md)。
