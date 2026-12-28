# REQ-0335 S1 草案 Spec 独立终审记录（tl / glm-5.4）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0335 S1 草案 Spec 独立终审记录 |
| 文档类型 | 评审记录 |
| 版本 / 日期 | v1.0 / 2026-12-28 |
| 评审人 | `tl`（`ksxc --profile tl`，模型 `glm-5.4`），异构独立审查，只读 |
| 委托人 | 张兴辰（project-lucy） |
| 评审对象 | [REQ-0335 Spec](../specs/lucy-20261228-req0335-dimension-value-listing-degradation-spec.md) v0.1（S1 草案） |
| 关联 | [需求池正文](../backlog/entries/REQ-0335-dimension-value-listing-degradation.md) · PR #282（draft） |
| 结论 | **BLOCK**（P0×4／P1×7／P2×7） |

## 1. 结论

S1 定位与授权边界表述准确、治理 lint 全部通过（`lint:spec-docs`、`lint:inventory-stage`、`lint:e2e-ledger` 224 行／0 违规），但 Spec 存在 4 项阻断。**阻断清零前不应进入 S2 终稿确权。**

## 2. P0（阻断，必须改）

### P0-1　K3 判据定义错误，导致 T5 恒假、功能自毁

- **问题**：K3 写「该列是来源的明细锚点字段（既有 `firstDetailAnchorField` 判定结果）」。
- **依据**：`firstDetailAnchorField`（`webui/server/proxy/mcp-proxy.ts:3272`）返回的是**本次请求**第一个带 `field` 的 dimension（其次 filter、segment），用途是锁定明细查询的来源，与来源主键无关。按 K3 原文，任何带 ≥1 维度的请求其首维必被判为键型 → T5 恒不成立 → 降级永不触发。
- **核验**：已由主会话独立复核该函数实现，结论一致。
- **建议**：删除 K3；若意图是「锚定来源的 grain／pk」，与 K1／K2 合并并引用真实代码位置（`webui/server/proxy/detail-grain.ts:246`）。

### P0-2　K1（grain）在触发场景下不可求值；R-02 兜底与 §4 自相矛盾

- **问题**：T4 成立的前提恰是 grain 不可读。
- **依据**：grain 唯一读取路径 `resolvePublishedDetailGrain(view, …)` 依赖 `captureDetailGrainView` 返回的 `view`（`detail-grain.ts:87`、`detail-grain.ts:223`）；而 T4 要求的正是 `captureDetailGrainView` 失败（`proof_not_proven`）。§4 又禁止「新增第二套字段解析」，两者不可兼得。R-02 写「缺标注时保守判为键型（fail-closed）」，与 §4「满足任一即判为键型」（正向判定）矛盾；按 R-02 执行则无标注列全为键型，降级对全新部署完全失效，与 §1 目标相悖。
- **建议**：明确 K1／K2 读取来源必须绕过 publish-proof（直接读 committed `_schema/<schema>.yaml` 与 overlay `<source>.yaml`，复用 `publishedYaml` 解析函数但不要求 proof），并在 Spec 中显式豁免「不得新增第二套解析」；删除 R-02 的「缺标注即键型」兜底，改为「缺标注＝非键型，manifest `pk: true` 兜底」并如实披露残余风险。

### P0-3　与 REQ-0124 D2／SC-TD-01／SC-TD-04 在同一入参形状上正面冲突，且全文未引用 REQ-0124

- **问题**：本 Spec 的执行形态正是 REQ-0124 已否决的「按用户维度 GROUP BY 的默认成功路径」。
- **依据**：[REQ-0124](../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md) D2 裁定「禁止注入会迫使按用户维度 GROUP BY 的技术聚合（含现行 `technical_projection`）作为默认主路径」；SC-TD-01 以「无业务 measures＋`dimensions=region`＋limit」断言「不得仅 4 行区域聚合计数冒充行语义」；SC-TD-04 断言默认成功路径不得出现 `detailMode.mode=technical_projection`。本 Spec §5 即「以 dimensions 分组」成交，SC-01 即「`dimensions:[region]`+`limit=5` → ≤5 行成功」。R-01 的备选「注入中性度量」与 `technical_projection` 完全同构。
- **核验**：已由主会话独立复核 REQ-0124 D2 原文，确认其明确选择 (a)「禁止形态」。
- **建议**：① 「关联合同」加入 REQ-0124，新增「与 REQ-0124 的边界」一节；② 明确降级响应 `_meta.lucy.detailMode.mode` **不得**为 `technical_projection`／`grain_row_projection`，并定义其取值；③ 声明 REQ-0124 SC-TD-01／04 的验收前提是「索引已同步部署」，并在 SC-01／02 的同部署对照中反向证明「同步后同一请求回到行语义、不残留降级」；④ 若无法给出上述边界，本方案实质是以新名称重开 REQ-0124 D2 已否决的路径。

### P0-4　R-01 把已知事实写成「尚未实测」，§5 主执行形态按现有合同不可行

- **问题**：「无聚合分组查询」与 SC-01「返回去重维度值」均建立在 KTX 接受无 measures 查询之上。
- **依据**：`prepareLucyQueryForUpstream` 的 adaptation `reason: "ktx_requires_non_empty_measures"`（`mcp-proxy.ts:3201`、`3395`、`3443`），注释明示上游 `sl_query` 仍硬要非空 measures。这是已固化进代码的约束，不是待验证风险。
- **核验**：已由主会话独立检索该 reason 常量，确认存在于 3 处。
- **建议**：§5 执行形态直接改为「注入 `_detail_row_count` + 按 dimensions 分组 + 响应前剥离该列（复用 REQ-0262 SC-08 既有剥离逻辑）」；R-01 改写为「已确认 KTX 要求非空 measures，本条据此采用注入形态；Plan 待实测仅为剥离后行形状与 limit 语义」；SC-01 增加断言「响应不含 `_detail_row_count` 列」。
- **主会话补充**：该建议的注入形态与 P0-3 指出的 `technical_projection` 同构，因此 P0-3 与 P0-4 必须**一并裁定**，不能分开处理。

## 3. P1（重要，应改）

| 编号 | 问题 | 依据 | 建议 |
|---|---|---|---|
| P1-1 | 与 REQ-0183 D-G6 冲突：explain 与 query 的明细规划不再同源（T1 排除 `lucy_explain_query`） | REQ-0183 D-G6「query 与 explain 共用不执行查询的明细规划结果」；`mcp-proxy.ts:3878` | 明确 explain 的 `detailPlanning` 与 query 同源，或取得 D-G6 修订 |
| P1-2 | 与 REQ-0286 SC-01 的 oracle 及「纯明细查询」术语外延冲突 | REQ-0286 L40／L262 | 声明术语操作性定义收窄，并同步 REQ-0286／REQ-0183 探针形状 |
| P1-3 | T4 排除 `definition_or_generation_unavailable`，使最常见的「全新部署」场景不降级；SC-01 夹具前提未必成立 | `detail-sync-guidance.ts:160`；`index_not_synced` 仅在 `hasPendingChanges === true` 时产生 | 补录 R2／R3 实际 `detail_reason` 子码；裁定该子码是否降级；SC-01 写明「须构造待发布差异为真」 |
| P1-4 | 可观测性落点与 REQ-0309 冲突：`detailExecution` 是仅拒绝路径的通道 | REQ-0309 §2.3 白名单与 `assertPublicBodyHasNoDetailExecution` | 不复用 `detailExecution`，定义独立 trace 字段 `degradation:{from,to,reason}` |
| P1-5 | 缺少「不扩大访问面」的差分对照 SC | 原则一是主要安全论据，SC-01–08 无一证明它 | 新增 SC-09 差分对照、SC-10 未标注唯一列行为 |
| P1-6 | 多来源／混合维度与「阶段 4 规范化」时序未定义，存在静默丢列 | `planLucyDetailQuery` 在 `mcp-proxy.ts:14522` 以原始 `toolArgs` 运行，早于 `inferSingleSourceQueryArgs`（`10818`）；`collectDetailProjectionFields`（`3290`）只保留同源维度 | 键型判定基于原始 `source.column`；多来源 dimensions 在降级路径上拒绝；裸字段名维持 `detail_anchor_unresolved` |
| P1-7 | 「边界诚实声明」承认的既有键型枚举缺口未登记 | 聚合路径若已允许「键型维度＋平凡度量」，则行级明细门槛在聚合路径被架空 | 新增 R-06 并在需求池／错题本登记；把「实测确认」列为 S2 前置 |

## 4. P2（建议）

| 编号 | 问题 |
|---|---|
| P2-1 | T4 列入不存在的子码 `state_unavailable`（`PublishSyncDetailReason` 为封闭 4 值，`detail-sync-guidance.ts:9`） |
| P2-2 | K2 列举的标注（`role: key`／`primary_key`／`unique: true`）在代码库中不存在；实际仅 `overlay.grain`、`definition.grain`、manifest `column.pk === true`（`detail-grain.ts:246`） |
| P2-3 | SC-06 表述不可证伪；头部把 REQ-0284 标为「统一失败信封」，实际引用其 order_by 判定表（子合同 A） |
| P2-4 | `data.degradation` 与公开字段 `_meta.lucy.detailMode.mode` 的关系未定义（`mcp-proxy.ts:4429`、`6634`） |
| P2-5 | 审计 `decision_reason=allowed` 与「公开枚举零新增」混为一谈，应分开表述 |
| P2-6 | `limit` 缺省来源未写明（`numericLimitForWorkload`／`resolveQueryLimitPolicy` 具体档位） |
| P2-7 | 环境开关默认值下放 Plan，建议 Spec 直接裁定（建议默认关闭、UAT 开启） |

## 5. 对「安全论证」的单独判定：**部分成立**

- **成立的部分**：作为**非回归论证**（降级结果 ⊆ 同维度＋平凡度量的聚合结果），其逻辑形式正确；Spec 也诚实声明 K1–K3 不是主安全边界，这点值得肯定。
- **未证的部分**：① 前提未被任何 SC 证明（P1-5）；② 第二道防线实际为零——K3 自毁（P0-1）、K1 不可求值（P0-2），「键型维度仍按行级对待」目前只是文字承诺；③ 多来源静默丢列会破坏「与同维度聚合等价」的差分前提（P1-6）；④ 边界诚实声明自认的既有键型枚举缺口未登记（P1-7）。
- **结论**：论证形式正确，但前提与防线均未落地；当前文本不足以支撑「降级不扩大数据访问面」作为已证结论，需在 P0／P1 清零后重新评估。

## 6. 阶段与授权

无 P0／P1。S1 定位准确、授权边界清晰、未发现越权承诺开发或放宽门槛的表述。

## 7. 后续处置

1. **P0-3 与 P0-4 必须一并裁定**：P0-4 的建议形态（注入技术度量）正是 P0-3 指出 REQ-0124 D2 已否决的路径。二者不能分开处理。
2. 在 P0 清零前不启动 S2 终稿确权。
3. 若裁定认为 REQ-0124 D2 不可修订，则本方案不成立，应回到「环境侧补齐明细索引」路径（原 B 方案）并接受「维度列举需管理员先同步索引」为既定产品行为。
