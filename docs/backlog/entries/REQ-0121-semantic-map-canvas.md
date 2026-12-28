# REQ-0121：语义地图（只读 Canvas）— 多连接／多 Schema／近三千表的表级语义宏观定位

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0121` |
| 类型 | `需求`（治理方体验／语义层可视化） |
| 优先级 | `P1` |
| 阶段 | `S2`（Spec v1.0 终稿已确权；**开发未授权**） |
| 目标版本 | `—`（可调；尚未强制挂发版列车） |
| 授权边界 | **终稿确权 ≠ 开发授权**。未获委托人另发开发授权前禁止改运行代码。正式挂导航另须 **IA 独立确认** |

## 来源与背景

任务：治理人员从现有 Catalog 排查跨表关联、孤立表或断引用，再进入工作台维护。委托人提出了方向，尚缺最近一次实际受阻的任务。

证据：现有 [SM-01、02、05、10、13](../../qa/uat/suites/semantic-map/cases.md)覆盖画布操作、旧入口和规模。没有同一任务在列表中找错、找不到或耗时过长的对照，表量本身不能证明需要独立画布。

决定：2026-12-28 委托人确认暂缓，画布价值待证。暂停细化设计、开发、挂导航和规模备数。只取一个近期真实案例，若找已知表或筛选已足够，停止独立画布方向。只有关系草图确实解决原路径障碍才讨论最小方案，另取开发授权及导航确认。

- 提出日期／来源：2026-11-27／委托人（xingchen）；受 Cursor Canvas 启发；明确不做重度知识图谱，YAML 为权威。
- 规模：约 10 连接、多 Schema、合计约 2600～3500 表；需按 Schema／库宏观定位。
- 设计 v1.2 经 Claude Code 三轮对抗 ACCEPT WITH GAPS；委托人 2026-11-27 授权 Spec 定稿。

## 期望方向（非实现承诺）

- 独立只读语义地图：连接 → Schema 岛 → formal-join 连通团＋孤立区 → 表侧栏 → 钻取工作台。
- Manifest∪overlay formal 并集边；筛选／降级／节点预算；无写盘。

## 非目标与边界

- 不做 KG、画布编辑、与访问关系图合并；不依赖 REQ-0118 入库完成。
- 入池／定稿不授权改运行代码。

## 关联

- 设计稿：[docs/design/design-2026-11-27-semantic-map-canvas.md](../../design/design-2026-11-27-semantic-map-canvas.md)（v1.2）
- Spec：[docs/specs/lucy-20261127-semantic-map-canvas-spec.md](../../specs/lucy-20261127-semantic-map-canvas-spec.md)
- Plan：[docs/plans/lucy-20261127-semantic-map-canvas-plan.md](../../plans/lucy-20261127-semantic-map-canvas-plan.md)
- UAT：[docs/qa/uat/suites/semantic-map/suite.md](../../qa/uat/suites/semantic-map/suite.md)
- 设计对抗：[docs/reviews/2026-11-27-semantic-map-canvas-adversarial-review.md](../../reviews/2026-11-27-semantic-map-canvas-adversarial-review.md)
- Plan／UAT 对抗：[docs/reviews/2026-11-27-semantic-map-plan-uat-adversarial-review.md](../../reviews/2026-11-27-semantic-map-plan-uat-adversarial-review.md)
- 相邻：REQ-0116 · REQ-0118
- 常青需求池：[docs/backlog/README.md](../README.md)
