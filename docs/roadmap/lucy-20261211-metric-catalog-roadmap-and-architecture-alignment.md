# Lucy v0.43 指标管理模块第一批（Wave 1/2/2.5）与 v0.50 大规模上限 Roadmap

| 元数据 | 内容 |
|---|---|
| 文档类型 | 模块架构共识与演进 Roadmap（讨论沉淀、现状定位与分波路线图）。**不是**功能 Spec，**不授权**代码实现 |
| 版本 / 日期 | v0.1 / 2026-12-11 |
| 状态 | S1｜v0.1 讨论共识落盘稿（2026-12-11 整理自 `metric_table_index.yaml` 对标分析与双向起跑架构讨论；仅作方向与路线图对齐；**≠ 终稿确权；≠ 开发授权；≠ 功能合同收口；≠ 可上线**） |
| 授权边界 | 本文件沉淀指标管理模块的双向起跑共识、当前进度定位与分波 Roadmap。2026-12-12 委托人定档：Wave 1/2/2.5 随 **0.43 第一批**发布；Wave 3 与大规模能力以 **v0.50.0 为上限**。仅在独立分支 `feat/0.43-metric-catalog` 维护，禁止合入 `lucy-v0.42`。任何单条能力进入实现前，仍须按常青池挂号、独立 Spec/Plan 评审、终稿确权（S2）与开发授权（S3）推进 |
| 目标产品线 | `v0.43.0` 第一批（Wave 1/2/2.5，分支 `feat/0.43-metric-catalog`）；`v0.50.0` 为大规模上限（Wave 3） |
| 关联文档 | [REQ-0240 Spec 01（数据契约与目录）](../specs/lucy-20261211-metric-catalog-schema-spec.md) · [REQ-0241 Spec 02（WebUI 轻量清单）](../specs/lucy-20261211-metric-webui-form-spec.md) · [REQ-0242 Spec 03（断链巡检与只读 MCP）](../specs/lucy-20261211-metric-binding-mcp-spec.md) · [REQ-0251 Spec 03.5（Wave 2.5 轻量双向起跑与就绪态）](../specs/lucy-20261211-metric-bottom-up-discovery-and-readiness-spec.md) · [REQ-0243 Spec 04（Evals 与数据飞轮）](../specs/lucy-20261211-metric-flywheel-evals-spec.md) · [常青需求池](../backlog/README.md) |

## 1. 背景与对标分析：Table-Centric YAML vs. Lucy 指标模块

在对比外部表驱动索引文件（`metric_table_index.yaml`）与 Lucy 现有指标清单模块（`REQ-0240`–`REQ-0243`）后，两者的核心差异并非“谁更先进”，而是**出发点不同**导致的演进节奏与关注面差异：

| 对比维度 | 外部 `metric_table_index.yaml`（Table-Centric / Bottom-Up） | Lucy 指标模块（User-Centric / Top-Down） |
|---|---|---|
| **出发点** | 从物理表、字段、聚合计算与取数路由出发，直接服务查数定位 | 从业务用户、业务域、自然语言同义词与治理口径出发，渐进绑定语义层 |
| **冷启动与演进速度** | 快：直接围绕已有表与字段枚举即可快速产出可用索引 | 初期较慢：需先由业务/治理方录入或导入业务口径，再逐步完成语义层绑表 |
| **业务口径与认可度** | 偏技术描述，缺乏明确的治理生命周期与业务认证状态 | 具备 `draft` / `certified` / `deprecated` 治理状态、负责人与同义词/避坑说明 |
| **物理表绑定与健康度** | 天然贴近表与粒度/范围提示，但缺持续断链治理与权限裁剪 | 通过 `binding`（`unbound` / `partial` / `bound`）软引用语义层，配套只读断链巡检与对象级 ACL 隔离 |
| **AI Agent 消费风险** | 若计算逻辑未经业务方认可，AI 易稳定地算出“业务不认的数” | 若只建口径不绑表，AI 只能当词典参考而无法直接查数 |

## 2. 核心架构共识：双向起跑，合流于「认证 + 绑表」

1. **单一路径都无法闭环**：
   - **纯 Top-Down（只从用户出发、不关联表）**：没有绑定语义层/物理表的指标只是“空中楼阁”，本质上停留在业务 Wiki 阶段，无法驱动 AI 稳定查数。
   - **纯 Bottom-Up（只从物理表出发、无业务认可）**：字段与计算规则如果未获得业务方确认，只是一份“空洞的技术描述”，上线后必然引发口径争议。
2. **不是非黑即白的选择，而是双向起跑、终点合流**：
   - 无论从**业务用户（Top-Down）**还是从**语义层/数据表（Bottom-Up）**起步，最终都必须收敛到同一个指标实体上。
   - 只有同时满足 **「业务口径清晰」+「语义层已绑表（`bound`）」+「业务治理已认证（`certified`）」+「断链健康检查通过」**，一个指标才真正具备支撑 AI Agent 可信问数的能力（即 `query_ready`）。
3. **轻量级演进原则**：
   - 当前阶段坚持轻量级起步：不新增独立数据库表、不新增侧边栏路由、不改 `lucy_query` 执行引擎、不接入 `publish-coordinator.ts`、不引入重型多人审批流或外部异构 YAML 解析器，全部能力在现有 `config/metrics/` 与只读 MCP 侧车架构上增量演进。

## 3. 当前身在何处（2026-12-11 现状盘点）

截至 2026-12-11，Lucy 指标管理模块在独立分支 `feat/0.43-metric-catalog` 的实际落地状态如下：

| 波次 | 对应 REQ | 当前阶段 | 实际进展（以仓库提交与常青池为准） |
|---|---|---|---|
| **Wave 1：底座与轻量管理面** | `REQ-0240`、`REQ-0241` | `S3`（代码已落地，待后续 UAT 收口） | 提交 `817ff773` 已落地 `webui/shared/metric-schema.ts`、`config/metrics/` 独立目录存储、REST API、`/metrics` 列表与三区渐进抽屉、CSV/Excel 批量导入 |
| **Wave 2：断链巡检与只读 MCP** | `REQ-0242` | `S3`（代码已落地，待后续 UAT 收口） | 提交 `8b0917d4`、`4405f686` 已落地语义层软引用断链巡检，以及受 `LUCY_METRICS_MCP_ENABLED` 与对象级 ACL 保护的 `lucy_metric_search` / `lucy_metric_read` |
| **Wave 2.5：双向起跑与就绪态（本次新增）** | `REQ-0251` | `S1`（v0.1-draft 草案已落盘提交） | 提交 `dee45255` 已落盘 Backlog / Spec / Plan 套件，补齐 Bottom-Up 语义层发现、MCP 实时 `readiness` 派生、`granularity`/`scope` 路由提示与已认证变更非阻断提醒（原 `REQ-0246` 因编号冲突顺延） |
| **Wave 3：Evals 与飞轮闭环** | `REQ-0243` | `S1`（0.43 不纳入；v0.50 大规模上限；配对 Plan 待起草） | 规划指标与 Evals 金标校验联动、线上查询日志回流与口径准确度闭环 |

**当前结构性缺口（Wave 2.5 切入点）**：

- Wave 1 + Wave 2 已完整打通 **Top-Down 录入 → 语义绑表 → 断链巡检 → 只读 MCP 检索**，但仍缺少：
  1. **Bottom-Up 快速起跑入口**：已有语义层度量无法一键发现并纳管为待补口径草稿；
  2. **面向 Agent 的显式就绪态分层**：MCP 返回尚未直接给出 `query_ready` / `glossary_only` / `needs_attention` 与粒度/范围提示；
  3. **已认证指标防静默漂移提示**：编辑 `certified` 指标核心公式/绑定字段时缺少轻量复核提醒。

## 4. 优化后的 Lucy 指标管理模块分波 Roadmap

```text
Wave 1（已落地 S3）          Wave 2（已落地 S3）          Wave 2.5（草案 S1·轻量补齐）       Wave 3（草案 S1）            Wave 4（远期候选项）
Top-Down 口径与清单底座  ──▶  软引用巡检 + 只读 MCP   ──▶  Bottom-Up 发现 + Agent 就绪态  ──▶  Evals 校验与日志回流飞轮 ──▶  跨表复合指标 / 治理协同
(REQ-0240 / REQ-0241)        (REQ-0242)                   (REQ-0251 · 轻量不加重架构)        (REQ-0243)                   (按真实客户诉求触发)
```

### Wave 1：业务口径清单与轻量录入底座（`REQ-0240`、`REQ-0241`）
- **定位**：先让业务口径有独立、解耦的落脚点（`config/metrics/<domain>.yaml`），与语义层发布解耦，支持手工录入与 CSV/Excel 批量导入。
- **状态**：代码已落地于 `feat/0.43-metric-catalog`，保持 `S3` 待 0.43 第一批统一 UAT 收口。

### Wave 2：语义层软引用巡检与只读 MCP（`REQ-0242`）
- **定位**：让指标与语义层表/度量建立软引用并具备断链感知；通过只读 MCP 工具（`lucy_metric_search` / `lucy_metric_read`）在严格对象级 ACL 下向 Agent 暴露已认证指标。
- **状态**：代码已落地于 `feat/0.43-metric-catalog`，保持 `S3` 待 0.43 第一批统一 UAT 收口。

### Wave 2.5：双向起跑、Agent 就绪态与变更轻量提示（`REQ-0251` · 当前优先推进）
- **定位**：以最小改动弥合 Top-Down 与 Bottom-Up 的断层，让已建设语义层的项目可快速冷启动指标清单，并让 Agent 一眼识别哪些指标真正“可查数”。
- **三项轻量增量**：
  1. **Bottom-Up 只读发现与批量导入草稿**：`GET /api/metrics/discover` + `POST /api/metrics/discover/import` + `/metrics` 页头次按钮与发现弹窗，固定导入为 `draft + bound`，冲突跳过保护 `certified`。
  2. **MCP `readiness` 实时派生与轻量路由提示**：复用既有 `ai_context.caveats`，仅在 `binding` 增量新增可选 `granularity` / `scope`；在 `lucy_metric_search` / `lucy_metric_read` 实时派生 `query_ready` / `glossary_only` / `needs_attention`，按 `score → readiness → id` 排序，维持 `unbound` 零物理表侧信道。
  3. **已认证核心变更非阻断提示**：在 `MetricDrawer` 修改 `certified` 指标核心公式或绑定字段时展示提示条与可选「保存时降级为草稿」开关。
- **明确不做**：不新增数据库表、不新增侧边栏路由、不改 `lucy_query` 执行引擎、不接入 `publish-coordinator.ts`、不做自动认证或写回语义层、不做外部异构 YAML 解析。

### Wave 3：Evals 校验联动与查询日志回流飞轮（`REQ-0243`）
- **定位**：将指标清单纳入准确度度量闭环——把已认证且 `query_ready` 的指标关联至 Evals 回归用例，从线上真实问询日志中发现高频未纳管指标与口径分歧，反哺指标治理队列。
- **前置条件**：Wave 1 / Wave 2 / Wave 2.5 收口且与 `v0.45` Eval 底座（`REQ-030-025`）契合。

### Wave 4（远期候选项，条件触发）
- 仅在真实客户场景明确触发后再评估立项，包括：跨表/派生复合指标公式编排、多角色审签工作流、与外部 BI / 开放标准（Apache Ossie / SML）双向同步。

## 5. 下一步推进建议

1. **拍板 Wave 2.5（`REQ-0251`）两项开放裁定项**：
   - `O1`：修改 `certified` 指标核心字段时，「保存时降级为草稿（`draft`）」复选框默认不勾选（倾向 A，轻量不打扰）还是默认勾选（倾向 B，偏严治理）；
   - `O2`：`GET /api/metrics/discover` 是否允许重新发现已被 `deprecated` 指标引用的 measure（倾向 A，不永久锁死）。
2. 完成 `REQ-0251` Spec 交互评审（Q1–Q6）与 S2 终稿确权后，再视带宽发放 S3 开发授权，并在 `feat/0.43-metric-catalog` 统一完成 Wave 1 + Wave 2 + Wave 2.5 隔离环境浏览器与 MCP 端到端验证。
