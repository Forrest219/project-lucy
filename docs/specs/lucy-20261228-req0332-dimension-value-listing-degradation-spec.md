# REQ-0332 明细不可用时维度取值列举的优雅降级 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0332 明细不可用时维度取值列举的优雅降级 Spec |
| 文档类型 | 产品功能 Spec |
| 版本 / 日期 | v0.1（草案） / 2026-12-28 |
| 需求台 | [REQ-0332](../backlog/entries/REQ-0332-dimension-value-listing-degradation.md) · P2 · 目标版本 `—` |
| 阶段 | S1 |
| 状态 | S1｜草案，设计未定稿，终稿未确权，未获开发授权。2026-12-28 `tl` 独立终审 **BLOCK**（P0×4／P1×7／P2×7），阻断清零前不进入 S2 |
| 关联评审 | [S1 草案独立终审（BLOCK）](../reviews/2026-12-28-req0332-s1-draft-review.md) |
| 授权边界 | 委托人 2026-12-28 认可本方向并授权**起草 Spec**；未授权修改运行代码、未授权发版 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-08 |
| 关联合同 | [REQ-0212](lucy-20261218-detail-query-sync-index-guidance-spec.md)（`detail_reason` 白名单）· [REQ-0286](lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md)（fail-closed）· [REQ-0309](lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-spec.md)（`detailExecution` trace）· [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)（统一失败信封） |
| 基于材料 | REQ-0207 三轮 D21 复验（R1 0 次 / R2 2 次 / R3 2 次 Lucy 侧失败，其中 `field_exposure_unavailable` 连续两轮出现）；REQ-0207 `field_exposure_unavailable` 根因排查（2026-12-28，私有分析记录，未入仓）；`webui/server/proxy/mcp-proxy.ts` 的 `isFormedLucyDetailQuery`、`planLucyDetailQuery`、`detailPlanDenial`、`detailFailureData` |
| 输出位置 | `docs/specs/lucy-20261228-req0332-dimension-value-listing-degradation-spec.md` |

## 闭口层级

- 层级：功能合同
- 本条承诺：当用户只按维度列举取值（有 `dimensions`、无 `measures`）且该请求并非行级明细（不含键型维度）时，即使部署尚未同步明细索引，也能得到受 `limit` 约束的维度取值结果，而不是被拒。
- 本条出口：SC-01–SC-08 全部满足，覆盖降级命中、键型维度仍拒绝、带 `measures` 的常规路径不变、内部错误不被降级掩盖、ACL／行策略／字段曝光优先于降级、审计与 trace 可区分降级、legacy profile 行为一致。
- 不在本条出口：放宽行级明细的发布门槛；修改发布／同步索引管线；新增或改名 `DetailReason`／`DetailSyncMappedReason` 枚举；修改 ACL／字段曝光／行策略计算；WebUI 页面或导航改动；高基数维度的 cardinality 治理。
- 上线关系：本条收口不表示可上线。

## 1. 背景与问题

REQ-0207 的 D21 复验暴露了一个与模型噪声无关的确定性缺陷：只要查询带非空 `dimensions` 且不带 `measures`，代理就把请求判为行级明细：

```ts
function isFormedLucyDetailQuery(record) {
  return hasNonEmptyArrayField(record, ["dimensions", "filters", "segments"]);
}
```

随后 `planLucyDetailQuery` 在 `hasNonEmptyLucyMeasures(args)` 为假时进入明细规划。若部署尚未执行「同步索引并生效」，明细发布权威为 `index_not_synced`，纯明细查询按保护策略拒绝，并经 `detailPlanDenial` 映射为公开原因码 `field_exposure_unavailable`。

这带来两个后果：

1. **能力缺口**：全新部署在管理员同步索引前，无法回答「有哪些区域／类别／状态」这类最常见的探索性首问。
2. **口径错位**：拒绝被表达成「字段曝光不可用」，而文案本身写明「This is not a field permission error」。只读顶层 `reason` 的调用方会被引向错误的排查方向。

需要强调：**拒绝本身是正确的**。行级明细必须显式发布，fail-closed 不应放宽。本 Spec 处理的是「把维度取值列举误判为行级明细」这一分类缺陷。

## 2. 设计原则与安全论证

**原则一：降级不得扩大数据访问面。**

维度取值列举所能返回的数据，调用方本来就能通过「同一组 `dimensions` + 一个平凡度量（如行数）」经普通聚合路径取得，且结果集是它的超集（多一列度量）。因此把「无 `measures` 的维度查询」降级为分组查询，**不授予任何原本拿不到的数据**。这是本方案安全性的主要论据。

**原则二：键型维度仍按行级对待。**

仅以「有无 `measures`」区分明细与列举过于粗糙。若请求的维度命中来源声明的主键／`grain`，其取值列举等价于行标识枚举，必须继续走明细门禁。该判定是纵深防御与语义一致性要求，不是主要安全边界（见原则一）。

**边界诚实声明**：若既有聚合路径已经允许「键型维度 + 平凡度量」的分组查询（即调用方本就能经聚合拿到键型取值），则本判定不构成安全边界，仅用于保持「键型维度按行级对待」的语义一致。该既有行为是否成立需在 Plan 阶段用真实夹具实测确认，**不在本条出口**，本 Spec 不对其作任何改变。

**原则三：降级必须可观测、可区分。**

降级后的响应是**成功**，但调用方与运维必须能分辨「这是降级结果，不是行级明细」。因此响应需带机器可读的降级标记，trace 需记录降级阶段。

**原则四：内部错误不得被降级掩盖。**

`detail_grain_internal_error` 属实现缺陷，必须继续以错误暴露，不得静默降级为「成功」，否则会掩盖真实故障。

## 3. 触发条件

降级仅在**全部**条件成立时发生：

| 编号 | 条件 |
|---|---|
| T1 | 请求为 `lucy_query`／`data_query_run`（canonical 与 legacy 同规则） |
| T2 | `measures` 缺失或为空数组（`hasNonEmptyLucyMeasures === false`） |
| T3 | `dimensions` 非空（`filters`／`segments` 单独非空不触发降级，维持既有行为） |
| T4 | 明细规划失败的 `detailReason` 属于 publish-sync 子码（`index_not_synced`、`generation_mismatch`、`execution_unconfirmed`、`state_unavailable`、`recovery_pending`），**不含** `detail_grain_internal_error` |
| T5 | 请求中每个维度经阶段 4 规范化后，目标列均**不是**键型（见 §4） |
| T6 | ACL、字段曝光、行权限、`limit` 与既有 SQL 护栏全部通过（任一拒绝优先于降级） |

任一条件不成立 → 维持现状（走既有拒绝或既有成功路径），零行为变化。

## 4. 键型维度判定

对 `dimensions[].field` 规范化后的 `source.column`，满足任一即判为键型：

| 编号 | 判据 | 数据来源 |
|---|---|---|
| K1 | 该列出现在所属来源的 `grain` 列表中 | 语义层 `grain` |
| K2 | 该列在语义层被标注为主键／唯一键（`role: key`／`primary_key`／`unique: true` 等既有标注） | 语义层列定义 |
| K3 | 该列是来源的明细锚点字段（既有 `firstDetailAnchorField` 判定结果） | 代理既有逻辑 |

判定必须复用既有阶段 4 规范化结果与同一份语义层读取路径，**不得**新增第二套字段解析，不得从请求参数反推。

## 5. 降级执行语义

| 项 | 规范 |
|---|---|
| 执行形态 | 以 `dimensions` 分组、无聚合的分组查询（等价 `DISTINCT`／`GROUP BY`）下发 |
| `limit` | 沿用请求的 `limit`；缺省时沿用既有无度量查询的默认上限，不得放宽 |
| `order_by` | 仅允许引用本次已声明的维度别名或规范字段；引用度量别名视为非法（沿用 REQ-0284 判定表） |
| 护栏 | 字段曝光裁剪、行策略、ACL、分段限定、SQL 护栏全部沿用，零豁免 |
| 响应标记 | 成功信封新增 `data.degradation = { from: "detail", to: "dimension_values", reason: <publish-sync 子码> }`；`isError` 为假，不返回 `field_exposure_unavailable` |
| 审计 | `decision_reason` 记为 `allowed`；trace 记录降级阶段（见 §5.1） |
| 既有字段 | `detail_reason` 白名单、`recovery` 结构、`feedback.category` 取值集合均不新增枚举 |

### 5.1 可观测性

- `mcp_tools_call` trace 需记录降级事实与原因子码，使报表能区分「降级成功」与「常规成功」。
- 具体落点沿用 REQ-0309 的 `detailExecution` 结构化诊断通道；若需扩展其 allowlist，必须在 Plan 中单列并说明不改变公开响应体。
- 公开响应体的 `degradation` 字段为新增可选字段，调用方不读取时行为不变。

## 6. 不变式与护栏

1. **行级明细门槛不变**：含键型维度的请求、或明细规划返回 `detail_grain_internal_error` 的请求，继续按既有 `field_exposure_unavailable` 拒绝，零出站。
2. **不扩大访问面**：降级不得绕过任何既有 ACL／曝光／行策略判定；负向对照必须证明未授权字段仍被拒。
3. **不改变带 `measures` 的路径**：T2 不成立时完全不进入本逻辑。
4. **不新增公开枚举**：不新增 `DetailReason`／`DetailSyncMappedReason` 取值；`degradation.reason` 只取既有 publish-sync 子码。
5. **可关闭**：实现需提供环境开关（默认开启或关闭由 Plan 裁定），以便出现回归时快速回退到旧行为。

## 7. 核心流程（伪代码）

```text
on lucy_query(args):
  if hasNonEmptyMeasures(args):                      # T2 不成立
    return existingAggregatePath(args)

  if not hasNonEmptyDimensions(args):                # T3 不成立
    return existingDetailOrFilterPath(args)

  plan = planLucyDetailQuery(args)
  if plan.denyReason is None:
    return existingDetailExecution(plan)             # 明细可用，维持原样

  if plan.detailReason == "detail_grain_internal_error":   # 原则四
    return reject("field_exposure_unavailable", plan)      # 不降级

  if not isPublishSyncDetailReason(plan.detailReason):     # T4 不成立
    return reject(plan.denyReason, plan)

  # T1–T4 成立，执行键型判定
  for dim in normalizedDimensions(args):                   # 复用阶段 4 结果
    if isKeyLikeDimension(dim):                            # K1/K2/K3
      return reject("field_exposure_unavailable", plan)    # 键型 → 行级，不降级

  # T6：既有守卫全部重跑，任一拒绝即返回其原有裁决
  guard = runExistingGuards(args)                          # ACL/曝光/行策略/limit/SQL 护栏
  if guard.denied:
    return guard.response

  result = executeGroupedWithoutMeasures(
    dimensions = normalizedDimensions(args),
    limit      = args.limit ?? existingDefaultLimit,
    order_by   = validatedDimensionOnlyOrder(args)         # 仅维度别名/规范字段
  )
  return success(result, degradation = {
    from: "detail", to: "dimension_values", reason: plan.detailReason
  })
```

**顺序不可调换**：内部错误判定先于降级；键型判定先于守卫重跑；守卫重跑先于执行。任一顺序调换都会导致「内部错误被掩盖」或「未授权请求被降级执行」。

## 8. 验收标准

| 编号 | 验收项 | 判定 |
|---|---|---|
| SC-01 | 未同步明细索引的部署上，`dimensions:[region]` 且无 `measures`、`limit=5` → 成功，返回 ≤5 行去重维度值，带 `degradation` 标记 | 必过 |
| SC-02 | 同 SC-01 但维度命中来源 `grain`（如主键列）→ 仍拒绝 `field_exposure_unavailable`，`upstream_not_called` | 必过 |
| SC-03 | 带 `measures` 的查询行为与响应形状完全不变，无 `degradation` 字段 | 必过 |
| SC-04 | 明细规划返回 `detail_grain_internal_error` 时仍返回错误，不降级 | 必过 |
| SC-05 | 降级路径上，未授权字段／行策略拒绝仍优先于降级（负向对照：越权字段 → 拒绝而非降级成功） | 必过 |
| SC-06 | `order_by` 引用度量别名时按 REQ-0284 既有规则拒绝，不因降级放宽 | 必过 |
| SC-07 | trace 可区分降级成功与常规成功；审计 `decision_reason` 不出现新的公开枚举值 | 必过 |
| SC-08 | canonical 与 legacy profile 行为一致；legacy 响应形状除新增可选 `degradation` 外不变 | 必过 |

验收环境：隔离 Docker `lean`，全新命名卷（模拟未同步索引的部署），真实 MySQL 夹具。SC-01／SC-02 需同一部署内对照执行，证明差异仅来自维度是否键型。

## 9. 不在本条出口

- 放宽行级明细的发布与索引门槛；未发布即可取回多列行级数据。
- 修改发布／同步索引管线或 `detail-readiness` 自检。
- 新增或改名 `DetailReason`、`DetailSyncMappedReason`、`feedback.category` 取值。
- 修改 ACL／字段曝光／行策略／口径绑定计算。
- WebUI 页面、导航或交互改动。
- 高基数非键型维度（如人名、地址）的 cardinality 治理与采样策略。

## 10. 风险与待验证项

| 编号 | 风险 | 处置 |
|---|---|---|
| R-01 | KTX 是否接受「无聚合的分组查询」尚未实测 | 开工前必须用真实夹具验证；若不接受，需在 Plan 中提出替代形态（如注入中性度量并显式标注），不得静默改形状 |
| R-02 | 键型判定依赖语义层标注完整性；标注缺失可能漏判 | 以 K1（`grain`）为主判据，K2／K3 为补充；缺标注时保守判为键型（fail-closed） |
| R-03 | 高基数非键型维度列举可能返回大量取值 | 沿用 `limit`；是否需要 cardinality 上限留待后续需求，不在本条 |
| R-04 | 降级成功可能被误读为「明细可用」 | 响应强制带 `degradation`，trace 记录阶段；文案需说明这不是行级明细 |
| R-05 | 与 REQ-0309 的 `detailExecution` allowlist 可能冲突 | Plan 阶段确认落点，必要时单列扩展并保持公开响应体不变 |

## 11. Changelog

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.1 | 2026-12-28 | 依委托人认可的方向起草：定义降级触发条件、键型维度判定、执行语义与 SC-01–SC-08。设计未定稿，未获开发授权。 |
