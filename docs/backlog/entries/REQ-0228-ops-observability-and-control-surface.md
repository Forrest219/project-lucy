# REQ-0228：平台运维可观测与操控面（数据统计＋MCP 工具一体化；伞形）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0228` |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母；运维方 P3 运行观察面） |
| 阶段 | `S3`（以 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.41.0`（委托人 2026-12-09 裁定；**≠ 开发授权**） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人 2026-12-09 授权另建 Spec，把运维用到的数据统计与 MCP 工具一并规划，并授权整体 review 与分工；同日裁定 actor 暴露、放开 wiki、按域拆工具、做动作类，并授权排期（Plan 起草）；**同日明示终稿确权（Spec／Plan v1.0，阶段 S2；Codex 第 4 轮 BLOCK 的修订未复核，如实记录）**。**2026-12-09 委托人明示「先启动 A1」「继续 A2」＝开发授权切片 A1、A2；21:06 再明示授权使用本机 kscc 开发与测试、协同推进至 S5，据此含切片 B 与 UAT 套件注册；同日明示把 A3 拆到后续切片，本次 S5 首批出口＝A1／A2／B＋UAT（阶段 S3）**；后续 A3 与切片 C（带副作用动作）另行授权 |

## 来源与背景

- 提出日期／来源：2026-12-09，后台真实问询（ops 角色如何得知已上传的语义、Wiki、Skill 是否需要 reindex）。核对后发现：数据统计走 `lucy-ops` SQLite（[REQ-0226](REQ-0226-platform-ops-askable-stats-upgrade.md)），工具侧能力（reindex 状态、发布权威、实例健康、故障诊断）几乎空白，两者对同一批运维问题各答一半。
- 量化（题库 [v1.2](../../roadmap/lucy-20261209-platform-ops-askable-question-bank.md) 共 102 问）：59 问可由 `lucy-ops` SQLite 回答；**43 问在数据面之外**（admin 20、runbook 8、health 4、deferred 4、其他组合 7），其中 **13 条 P0**。
- 现有工具面：ops 读取角色（`lucy_ops_reader`）只有数据面与元数据工具；8 个 `lucy_ops_*` 控制面工具全部面向配置助手，模板不含；`OpsAssetKind` 已声明 `wiki`／`eval`／`publish`／`skill` 但无工具使用。
- 为什么一并做：同一运维问题横跨两类事实（历史聚合＋活态状态）；统计的「覆盖未知」只有活态探针才能降级；两面共用同一授权身份；两面共用「未知≠0」的诚实规则；同一事实若两处实现必然口径漂移。

## 期望方向（非实现承诺）

- **统一合同与归属，不合并实现**：历史聚合归 `lucy-ops` SQLite；活态状态归只读探针工具；混合问题拆成两个子答案各带 `as_of`；动作类另走受控写工具；宿主特权操作留在 runbook。
- 首批只读探针**通道归属**43 问中的实例／发布／连接／库存／审计覆盖／故障诊断（见 Spec §1.2 归属表与 §1.3 子事实登记；统计线 10 问、runbook 8 问不在探针范围）。**首批「覆盖」以 §1.3 的 `covered`／`partial`／`unproven` 为准，不得写成「覆盖 N 问」。**
- 统计侧后续切片（REQ-0226 A-05 起）引用本条的披露合同，不另造口径。

## 分工（整体 review 结论摘要；SOT 在 Spec §9）

- **统计线** REQ-0226；**读面与披露合同** REQ-0228；**信号生产**：发布权威 REQ-0225、服务级可用性 REQ-0209、漂移 REQ-0128、审计写入健康 REQ-0220／0136；**写面** REQ-0176／0177／0178／0182（**切片 A／B 首批不做写**；切片 C 的受控动作单列、另行授权）。
- 43 问归属：实例状态 7、发布／连接／库存 10、审计覆盖／运维步骤 6、故障诊断 2 → 探针；统计线 10（含 E-07／E-08 待核）；runbook 8。
- 委托人 2026-12-09 裁定：①actor 标识可暴露（不含 IP／UA／会话／diff／凭证）；②放开 wiki（库存元数据、非正文；委托人已确认）；③工具**按授权域拆分**（授权模型要求 grant 全覆盖工具所有域，聚合工具无法段级授权）；④动作类要做，安排为切片 C；**独立手动 reindex 尚无 owner**（Codex 评审更正：REQ-0176 Spec 只承诺整批发布与索引，见 Spec OQ-16）。
- 排期：[Plan v1.0](../../plans/lucy-20261209-ops-observability-control-surface-plan.md)（切片 0 文档与核实 → A1 → A2 → A3 → B → C；C 活动出口＝canary、catalog／skill reload；C3 运行时 reload 暂缓）。
- 评审过程与逐条处置：[整体评审记录](../../reviews/2026-12-09-ops-spec-suite-holistic-review.md)。

## 非目标与边界

- 不改 REQ-0226 已定稿的 OPS-A-03 首切片；不改 KTX 源码。
- 不自动恢复、不自动触发 reindex；动作类工具（切片 C）默认不授权、放独立角色包、不在首批出口；独立手动 reindex 触发尚无 owner（Spec OQ-16）。
- 不把活态状态物化进 `ops_*` 快照表；不开放 wiki 正文、actor IP／UA／会话／diff、凭证明文、路径与摘要（actor 标识本身已裁定可暴露，见上）。
- 升级、备份、回滚、镜像等宿主特权操作不进 MCP。
- 不改导航 IA、不改 WebUI 用户可见面。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[lucy-20261209-ops-observability-control-surface-spec.md](../../specs/lucy-20261209-ops-observability-control-surface-spec.md)（v1.0）· [Plan](../../plans/lucy-20261209-ops-observability-control-surface-plan.md)（v0.5-draft）· [Codex 对抗评审](../../reviews/2026-12-09-req0228-codex-adversarial-review.md)
- 相关需求：[REQ-0226](REQ-0226-platform-ops-askable-stats-upgrade.md)（统计侧）· [REQ-0212](REQ-0212-detail-query-needs-sync-index-guidance.md)（O-1～O-5 缺口由本条承接）· [REQ-0225](REQ-0225-publish-authority-observability-and-recovery.md)（发布权威判定口径）· [REQ-0209](REQ-0209-service-level-observability.md)（服务级可观测载体）· [REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md)／[REQ-0176](REQ-0176-ops-config-assistant-semantic-publish.md)（配置助手写面、语义发布）
