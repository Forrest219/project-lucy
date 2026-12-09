# 平台运维 Spec 套件整体 Review 与分工记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | 平台运维 Spec 套件整体 Review 与分工记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Cursor Agent） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0226](../backlog/entries/REQ-0226-platform-ops-askable-stats-upgrade.md) 正文／Spec／Plan／UAT；[REQ-0228](../backlog/entries/REQ-0228-ops-observability-and-control-surface.md) 与 [Spec v0.2](../specs/lucy-20261209-ops-observability-control-surface-spec.md)；[REQ-0212](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md)；[REQ-0225](../backlog/entries/REQ-0225-publish-authority-observability-and-recovery.md)；[REQ-0209](../backlog/entries/REQ-0209-service-level-observability.md)；REQ-0128／0136／0176／0178／0182／0220；[题库 v1.3](../roadmap/lucy-20261209-platform-ops-askable-question-bank.md)；[SQLite gap](../roadmap/lucy-20261209-platform-ops-sqlite-gap-upgrade.md)；上位 [可问治理面 Spec](../specs/lucy-20261101-ops-evidence-askable-governance-spec.md)；[角色 Spec](../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)；`ops/control-plane.ts`、`ops/ops-grants.ts` |
| 适用范围 | 一次性整体评审：消除局部视角造成的重叠与冲突，固化分工；不是开发授权 |
| 输出位置 | `docs/reviews/2026-12-09-ops-spec-suite-holistic-review.md` |

## 1. 评审方法与局限

- 方法：逐份通读上列材料，对照代码（工具登记表、授权判定、角色模板、审计分类）核对事实；按「同一事实是否有两个权威源」「同一术语是否有两种含义」「同一能力是否有两个 owner」三类问题排查。
- 局限：**未经 Codex CLI 对抗审**（本稿只是作者自审，不等于终稿确权）；未用真实 ops token 实测；Admin 各路由对「运维」与「所有者」账号的逐条放行范围未核（仅读到文字说明）。

## 2. 套件结构（整体视角）

| 层 | 条目 | 状态 |
|---|---|---|
| 上位合同 | 运维问数可问治理面 Spec（W0／W1／W2、D14、D22、D27） | v0.9.3 已收口 |
| 统计线 | REQ-0226（A-03 首切片）＋题库＋SQLite gap | S1；v1.0 已定稿；暂不开发（**现值：S2**，见 [REQ-0226 终稿确权记录](2026-12-09-req0226-ops-agent-create-final-confirmation.md) 追记） |
| 读面与披露合同 | REQ-0228（本次新建） | S0；v0.2-draft（**现值：S2｜v1.0**，见 [REQ-0228 终稿确权记录](2026-12-09-req0228-final-confirmation.md)；本表为评审当时快照） |
| 信号生产方 | REQ-0225、REQ-0209、REQ-0128、REQ-0220／0136 | 各自状态不一，均非本次改动对象 |
| 写面 | REQ-0176／0177／0178／0182 | S0–S1，草稿 |

## 3. 发现与处置

| # | 发现 | 严重度 | 处置 |
|---|---|---|---|
| F1 | **术语冲突**：REQ-0228 v0.1 的披露状态 `unknown` 与 REQ-0226 D5 的 `coverage_status=unknown`、上位 D14 的 `unready` 含义不同却同名 | 高 | v0.2 改为三条独立轴：`read_state`（`ok`／`unready`／`forbidden`）、`finding`、`coverage_status`；与题库 R06「四态」同向 |
| F2 | **归属重叠**：REQ-0209（故障归因）、REQ-0225（发布权威）、REQ-0128（漂移）、REQ-0136／0220（审计写入健康）、REQ-0218～0220（问询追踪）都在产生 REQ-0228 要读的信号 | 高 | Spec §9 定「信号生产方／MCP 读面／统计投影」三角色与分工矩阵；读面不重算、不造分类；`diagnose` 首批只读既有诊断源 |
| F3 | **N-10／N-11 双重归属**：REQ-0226 列为后续统计切片，REQ-0228 列为探针 | 中 | 按 R2（活态读数）移交 REQ-0228；REQ-0226 正文同步（委托人授权改正文） |
| F4 | **我自己的重复**：REQ-0212 保留了 O-1～O-5 表，与 REQ-0228 重复 | 中 | 删除 REQ-0212 中的探针清单，只留指针 |
| F5 | **题库定位过时**：v1.2 写「本流只做统计」，但 43 问的实际分配已变 | 中 | 题库升 v1.3（题目不变）；归属唯一来源＝REQ-0228 Spec §1.2；N-05／N-10／N-11 备注改指 |
| F6 | **E-07／E-08 错分**：上游不可用／预算耗尽的频次是历史聚合，且 `question_budget_exhausted` 已作为访问日志 `decision_reason` | 中 | 改判 R1「待核」，G4 缩为 2 问（E-09、K-09） |
| F7 | **授权约束漏核**：REQ-0228 v0.1 未考虑 `allow.ops` 的发权规则 | 中 | 已核：`write:false` 只读工具不计首次写权（`ops-grants.ts`）；`instance_scope:read_only` 可用；**创建／变更含 `allow.ops` 的授权角色属 Admin 高危发权，站点 Ops 不能自授**。写入 D7／SC-03／画像 P2 |
| F8 | **隐性跨套依赖**：REQ-0226 生命周期统计的完整性依赖各写路径（split-WAL、配置助手 MCP 写）是否落 `config_change_log` 且来源可分 | 中 | 登记为 OQ-9 与 Spec §9.3 接口要求；未证明前 `coverage_status` 保持 `unknown`（REQ-0226 已有此诚实默认） |
| F9 | **A-12／T-10／K-07 需要 actor**，与 REQ-0226 非目标（不开放 actor）冲突 | 低 | 不裁定，记入 REQ-0226 正文与 Spec §1.2 说明，留委托人 |
| F10 | `audit_coverage` 段可能与 REQ-0220 的「写入健康／历史缺口」重复计算 | 低 | 登记 OQ-10，默认复用 REQ-0220 来源 |

## 4. 本次改动清单

| 文件 | 改动 |
|---|---|
| `docs/specs/lucy-20261209-ops-observability-control-surface-spec.md` | v0.1 → v0.2：D3 重写；D4／D5／D7 修订；§1.2 分配表重排；新增 §9 套件分工；OQ 增至 10 |
| `docs/backlog/entries/REQ-0228-…md` | 新增分工摘要；探针题数更正为 25 |
| `docs/backlog/entries/REQ-0226-…md`（**正文**） | 补双向链接；N-10／N-11 移交；E-07／E-08 待核；活态读数不入 `ops_*`；记录本次授权 |
| `docs/backlog/entries/REQ-0212-…md` | 删探针清单，只留指针 |
| `docs/roadmap/…question-bank.md` | v1.2 → v1.3（题目不变）；备注与归属指针 |
| `docs/roadmap/…sqlite-gap-upgrade.md` | §3.4 指针；修订记录 v1.0.2 |

## 5. 刻意未改

- **REQ-0226 的 Spec／Plan／UAT v1.0**：委托人只授权改正文。核对后它们与新分工**无字面冲突**（Spec 仅把 N-10／N-11 列为「不在本条出口」）。
- REQ-0209／0225／0128／0136／0220／0176／0178／0182 等邻居条目：不在授权范围，且部分已授权开发；本稿只在 Spec §9.3 登记接口要求，待各自 Spec 认领。
- 上位可问治理面 Spec（已收口）：不动。

## 6. 残留风险与待委托人裁定

1. **未经对抗审**：Spec v0.2 建议在定稿前送 Codex CLI 审（沿用 REQ-0226 的三轮做法）。
2. **题库版本号变化**：REQ-0226 的 Spec／Plan／UAT 引用「题库 v1.2」；题库现为 v1.3（题目与计数未变）。如需严格对应，可在其下次修订时统一。
3. **待核项**：E-07／E-08 是否可由 `ops_calls` 回答（OQ-8）；Admin 路由权限逐条核对（OQ-2）。
4. **待裁定项**：A-12／T-10／K-07 的 actor 暴露；wiki 明细是否放开；`status` 聚合还是拆分；动作类是否做、归谁。
5. 这批文档均为 S0／S1，**无任何开发授权**；本次没有改运行代码。

## 7. 后续裁定与追加发现（同日）

委托人裁定：actor 可暴露；放开 wiki；`status` 请作者建议；动作类要做并由作者安排。落地见 [Spec v0.3](../specs/lucy-20261209-ops-observability-control-surface-spec.md) §10 与 [Plan v0.1](../plans/lucy-20261209-ops-observability-control-surface-plan.md)。

| # | 追加发现 | 严重度 | 处置 |
|---|---|---|---|
| F11 | **推翻自己 v0.2 的默认**：`matchOpsGrantForTarget` 要求 grant 的 `asset_kinds` 覆盖工具的**全部** `managedAssetKinds`。聚合 `status` 无法做「段级授权」，只能全有或全无；而「放开 wiki」恰恰要求能单独授权 | 高 | 采纳「按授权域拆分」（Spec D4）；SC-03 增域粒度验收 |
| F12 | 无资产域的工具（instance／audit／diagnose）如何登记未决：`managedAssetKinds:[]` 时 `every([])` 恒真，任何列出该工具的 grant 即匹配，但 ACL／角色页／审计分类是否有隐含非空假设**未核** | 中 | 登记 OQ-1，列为切片 A 的实现前核实项；不通过则新增 `runtime` 域（需裁定） |
| F13 | `actor` **不在**硬禁列 `OPS_EVIDENCE_FORBIDDEN_SELECT_COLUMNS` 中，禁的是 `client_ip`／`user_agent`／`token_hash` 等；REQ-0226 的「不投影 actor」是其 Spec 自己的取舍 | 低 | actor 暴露无需放宽硬禁列；只随后续切片进入，不改 A-03（D11） |
| F14 | `actor` 常为 `local-admin`（单管理员模式，Admin 自带 `actorNotice`：不具备多人问责语义） | 中 | D11 强制披露该语义，禁个人排名呈现 |
| F15 | 动作类若并入 `lucy_ops_reader` 会触发「首次控制面写权」转换（旧 Token 吊销重签），拖累纯读运维身份 | 中 | D8：放独立授权角色包，不并入 `lucy_ops_reader` |
| F16 | ~~reindex 触发已在 REQ-0176 的目标内~~ **更正（Codex 第 1 轮 F11）**：REQ-0176 Spec 只承诺 `lucy_ops_semantic_publish` 中的整批发布与索引，未承诺独立手动 reindex | 低→中 | 现为未归属（Spec OQ-16）；本条只做 `publish_status` 读侧 |

**已由委托人确认（2026-12-09）**：「放开 wiki」＝**库存元数据（页面键、目录、更新时间、ACL 状态类别、总数），不含正文**（Spec OQ-11）。若意指正文可读，一句话改口径，并需走页面 `allowed_roles` 的 Admin 批量授权。
