# REQ-0199：面向 AI 的数据修剪闭环与字段／行级快速数据探查（WebUI + Ops MCP 同构）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（方案草稿，一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0199` |
| 类型 | `需求` |
| 优先级 | `P1`（原拟规划 `0.45` 列车；2026-12-28 改挂 `0.46`；**不入 0.40 核心分母**） |
| 阶段 | `S2`（2026-12-25 委托人批准推进至 S2 终稿确权，Spec／Plan v1.0 设计冻结，目标 `v0.46.0` `0.46-AI-W1`；硬前置 `P1-26` 同批 S2；待 S3 开发授权） |
| 目标版本 | `v0.46.0`（`0.46-AI-W1` 第一顺位 `P1-0`） |
| 授权边界 | **已完成 S2 终稿确权，不构成 S3 开发授权或上线放行**。进入开发前须先独立合入 `P1-26`（`REQ-030-047`）最小修复 PR 并过复测，再另获委托人针对 `REQ-0199` 的 S3 开发授权；不改变一级／二级导航或页内分页 Tab |

## 来源与背景

任务：治理人员预览并控制字段暴露，问数者仍能使用合法指标。用[已有联验](https://github.com/Forrest219/project-lucy/blob/f84b8acfb138c48a7b64ef3ab83eaaeb27b39b9c/docs/qa/uat/suites/req0199-ai-data-pruning-profiling/runs/2026-12-27-integration.md#L48-L56)核对隐藏列拒绝、引用保护和合法查询。

证据：[#278](https://github.com/Forrest219/project-lucy/pull/278) 候选 `718edc485` 的[同候选复验](https://github.com/Forrest219/project-lucy/blob/f84b8acfb138c48a7b64ef3ab83eaaeb27b39b9c/docs/qa/uat/suites/auto-join-inference/runs/2026-12-27-s5-retest.md)中，首次发布后明细拒绝从 4 次降至 0，两轮均 9/15，失败构成不同。与 REQ-0116 共用的六个失败只计一次，无法据此归因修剪。

决定：2026-12-28 委托人确认停止按总分返工，维持明细拒绝规则。核对发布就绪后只改变目标列暴露，边界出错或合法指标受损才重开对应修复。要主张减少误选，先取得实际误选问句做前后对照。

- **提出日期／来源**：2026-12-06／委托人（xingchen）；结合代码现状盘点形成 0.45 候选方案草稿。
- **核心痛点**：当前连接数据表之后，无法直观隐藏无关字段，也无法快速预览对应的数据行数与样本／分布特征。换言之，Lucy 缺少两项紧密耦合的能力：
  1. **面向 AI 的数据修剪（字段暴露产品化闭环）**：
     - 底层底座已在 [`REQ-030-012`（P0-A）](../../specs/lucy-20261107-semantic-source-field-exposure-spec.md) 实现（`webui/server/proxy/field-exposure.ts`、`field-exposure-discovery.ts`、`field-exposure-publish.ts`），具备「库存 ≠ 暴露」排除集台账、发现面与查数面同代次裁剪及 B1 发布门禁；
     - 但端到端卡在三处断点：① [`P1-26`（`REQ-030-047`）](../../specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md) 台账落点迁出 `semantic-layer/<conn>/_exposure/` 尚未确权落地（KTX 0.16.0 会误当 overlay 装载导致 `reindex_failed`）；② `webui/src/pages/TableEditor.tsx`「字段」页签仅有说明文案、未接入真实暴露开关与草稿 API（开关仅在单测桩中）；③ 接入向导／启用表页（`TableWhitelist.tsx`）无法同屏看列或修剪（与 [`REQ-0140`](REQ-0140-database-connection-onboarding-ux.md) 相关）。
  2. **字段／行级快速数据探查（当前空白）**：
     - `webui/server/schema-structure.ts` 与 `live-tables.ts` 目前仅扫描物理元数据（表名、列名、类型、PK、可空、物理注释），无样本行预览、无行数估算、无字段级统计画像；
     - 缺少探查依据导致治理方在面对宽表或晦涩列名时，无法快速识别全空列、单一常量列、废弃列或确认数据值域，从而让「修剪」失去客观抓手。
- **AI-Native 无头运维原则**：Lucy 作为 AI 原生产品，本次新增的两项能力必须坚持**共享后端 Service → WebUI 与 Ops MCP（`lucy_ops_*`）双端完整对称**，确保用户与运维 Agent 可以完全无头的方式完成探查、修剪与发布闭环。

## 为什么排入 0.45（与 0.40 的前置衔接）

1. **保住 0.40 核心收敛**：`v0.40.0` 已满载架构隔离（`REQ-0171`、`REQ-0161`、`REQ-0172`、`REQ-0173`）、万表规模（`REQ-0186`、`REQ-0162`）、B 档体验复验（`REQ-0187`）与 4 类连接 `verified` 认证（`REQ-0190`、`REQ-0191`、`REQ-0115`、`REQ-0196`；Hive `REQ-0197` 已移至 0.45）。
2. **复用 0.40 建成底座**：
   - 待 0.40 波次 4 将 SQLite／ClickHouse／DuckDB／SQL Server／Hive 全部打至 `verified` 后，0.45 在统一只读直连通道上建设跨引擎探查，避免重复返工；
   - 依赖 0.40 波次 1 的控制面／数据面隔离（`REQ-0171`）与正式配置写身份 `lucy_config`（`REQ-0161`），为探查查询提供独立执行预算与清晰权限边界。
3. **与 Ops MCP 完整配置助手合流**：与草稿区的 [`REQ-0182`（完整配置助手 MCP 伞形）](REQ-0182-ops-full-config-assistant-mcp.md) 及 [`REQ-0176`（语义发布 MCP）](REQ-0176-ops-config-assistant-semantic-publish.md) 共享控制面协议、幂等锁与发布激活链路。

## 期望方向（WebUI + Ops MCP 双端同构）

### 1. 能力一：面向 AI 的数据修剪（字段暴露闭环）

- **前置修复**：先完成 [`P1-26`（`REQ-030-047`）](../../specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md)，将权威台账迁至 `<contentRoot>/exposure/<conn>/<source>.yaml` 并纳入内容根一等目录，彻底解除 KTX 装载冲突。
- **共享草稿写服务**：沉淀统一的字段暴露草稿读写与校验服务（支持单表与跨表批量、`dryRun` 预览、引用影响摘要），严守「保存草稿不立即生效 → 发布激活后同步切代生效」与 B1 引用门禁（`exposure.*` 不可豁免）。
- **WebUI 入口**：
  - 在 `TableEditor.tsx`「字段」页签接入真实的逐列／批量暴露开关与筛选（全部／已暴露／未暴露字段）；
  - 衔接 [`REQ-0140`](REQ-0140-database-connection-onboarding-ux.md) 的双栏选表方向，支持在启用表／接入向导侧栏查看字段并快速修剪。
- **Ops MCP 对称工具**：
  - `lucy_ops_field_exposure_get`：只读返回指定 Source 的全量物理库存列、已激活排除集、草稿排除集及引用依赖摘要；
  - `lucy_ops_field_exposure_set`：写入字段暴露草稿（支持增量增删或整集替换、`dryRun`、批量表处理与幂等键），后续通过 [`REQ-0176`](REQ-0176-ops-config-assistant-semantic-publish.md) 语义发布 MCP 激活。

### 2. 能力二：字段／行级快速数据探查

- **行级样本预览与行数估算**：
  - 复用 `schema-structure.ts` 既有的各引擎只读直连通道，执行严格受控的样本读取（强制 `LIMIT N`，默认 20 行、硬上限 100 行，硬超时、单单元格／总载荷字节截断与独立并发舱壁）；
  - 表行数优先读取引擎元数据估算（如 `information_schema`、`pg_class.reltuples` 等），**禁止**在默认预览路径对大表执行全表 `COUNT(*)`。
- **字段级轻量画像与修剪建议**：
  - 基于抽样（或按需单列探测）计算非空率、近似基数（distinct 数）、Top 样例值、数值／时间极值（min/max）；
  - 输出结构化的**建议取消暴露候选**（如全空列、单一常量列、典型内部技术冗余列），在 WebUI 中一键联动暴露开关，在 Ops MCP 中作为机器可读字段直接喂给运维 Agent。
- **Ops MCP 对称工具**：
  - `lucy_ops_table_preview`：只读返回受限样本行、列类型与元数据估算行数（显式标注是否估算及是否截断）；
  - `lucy_ops_table_profile`：只读返回字段级统计画像与结构化裁剪建议候选列表。

### 3. 双端映射与无头运维闭环

| 能力域 | Ops MCP 工具（无头运维） | 对应 WebUI 入口 | 核心契约 |
|---|---|---|---|
| 字段暴露查看 | `lucy_ops_field_exposure_get` | `TableEditor`「字段」页签 / 选表侧栏 | 库存 ≠ 暴露；区分已激活态与草稿态 |
| 字段暴露修剪 | `lucy_ops_field_exposure_set` | `TableEditor` 逐列／批量暴露开关 | 写草稿＋`dryRun`；激活走发布与 B1 门禁 |
| 行级数据预览 | `lucy_ops_table_preview` | 表详情／选表抽屉「样本预览」 | 强制只读、`LIMIT N`、硬超时、元数据估算行数 |
| 字段级画像 | `lucy_ops_table_profile` | 「字段」页签画像列＋建议裁剪筛选 | 非空率、基数、样例值、极值与建议裁剪候选 |

**端到端无头运维闭环**：`读表结构 / 启用表` → `lucy_ops_table_preview` + `lucy_ops_table_profile` 探查 → 审阅结构化裁剪建议 → `lucy_ops_field_exposure_set` 批量修剪草稿 → 走 `REQ-0176` 语义发布 MCP 校验并激活。

## 受影响画像（初判草案）

> 事实源：[`docs/governance/user-personas.md`](../../governance/user-personas.md)。正式立项开 Spec 时须补齐 `SC-xx` 验收锚点。

| 画像 | 变更前可观察状态 | 变更后预期状态 | 初判 | 说明 |
|---|---|---|---|---|
| P1 问数方 | 宽表无关列全部暴露在发现面与上下文中，问数易受噪声字段干扰 | 经治理方修剪后，发现面与查数面仅呈现聚焦的已暴露字段，减少选错列与上下文浪费 | `↑` | 沿用 P0-A 执行代次一致性与 fail-closed 契约，不破坏合法问数主路径 |
| P2 治理方 | 连表后只能看列名与物理注释，无法预览数据与行数，WebUI 无真实字段暴露开关 | 可在 WebUI 或 Ops MCP 中快速探查样本行与字段画像，并直接完成批量暴露修剪与发布 | `↑` | 覆盖 `P2·语义口径面 ↑`；`P2·权限授权面 ＝`（不改变 ACL／行策略模型） |
| P3 运维方 | 缺少无头探查与字段修剪工具，宽表接入后需依赖外部数据库客户端人工排障 | 可通过 `lucy_ops_*` 无头完成探查与修剪；探查受独立只读与预算舱壁约束 | `↑` | 需在 Spec 中明确探查并发／超时上限，防止拖慢控制面或数据面 |
| P4 管理层 | 宽表接入后数据语义质量与噪音控制缺少量化抓手 | 语义资产覆盖与裁剪状态更透明，问数上下文质量可解释 | `＝` | 本条目不直接改动概览／审计报表页面 |

## 术语与安全边界

- **术语合规**（遵循 [`webui/docs/00-product-terminology-standard.md`](../../../webui/docs/00-product-terminology-standard.md)）：
  - UI 主术语沿用**字段暴露**／**未暴露字段**，拒绝码沿用 `field_not_exposed`／`field_exposure_unavailable`；
  - 严禁使用「列级权限」「列级脱敏」「按角色分列」描述本能力，并在 UI／帮助／发布说明保留「**业务暴露裁剪 ≠ 列级安全**」固定口径。
- **控制面／数据面权限隔离**：
  - `lucy_ops_table_preview` 与 `lucy_ops_table_profile` 属于**控制面只读探查工具**，仅对具备对应连接治理权限的 Ops／Admin 身份（`lucy_config` / `REQ-0170`）开放，**绝不**向普通问数方（Explorer）开放，避免绕过业务问数行级权限或字段暴露门禁；
  - 探查查询必须走独立只读连接与查询预算护栏（硬 `LIMIT`、硬超时、字节上限、并发限流），确保故障或慢表探查不拖垮 MCP 数据面问数。

## 非目标与边界

- 不提供列级 ACL、列级脱敏、按 Role／Agent 异列暴露（仍为 Source 级全实例统一暴露集）。
- 不修改 `@kaelio/ktx` 上游源码，不从 Schema Manifest 物理删列。
- 不支持写库／DML，不替代全量 BI 数据质量平台或大表全量扫描统计。
- 不在本草案阶段修改运行代码、不改变既有导航信息架构。

## 关联

- 配对 Spec：[REQ-0199 Spec](../../specs/lucy-20261225-req0199-ai-data-pruning-and-profiling-spec.md)（`S2｜v1.0`，已裁定 `OQ-1`–`OQ-3` 全选方案 A，并按冻名令定名为 `gov_field_exposure_get`／`gov_field_exposure_set`／`gov_table_preview`／`gov_table_profile`）
- 配对 Plan：[REQ-0199 Plan](../../plans/lucy-20261225-req0199-ai-data-pruning-and-profiling-plan.md)（`S2｜v1.0`）
- S2 独立终审：[2026-12-25-req0199-s2-independent-review.md](../../reviews/2026-12-25-req0199-s2-independent-review.md)（READY） · UAT 套件：[`UAT-SUITE-REQ0199-AI-DATA-PRUNING-PROFILING`](../../qa/uat/suites/req0199-ai-data-pruning-profiling/suite.md)（`NOT RUN`）
- 字段暴露父 Spec（P0-A）：[lucy-20261107-semantic-source-field-exposure-spec.md](../../specs/lucy-20261107-semantic-source-field-exposure-spec.md)
- 字段暴露落点修复（P1-26，硬前置）：[lucy-20261114-field-exposure-ledger-landing-fix-spec.md](../../specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md)（同批 `S2｜v1.0`，[S2 终审](../../reviews/2026-12-25-p126-s2-independent-review.md)）
- 完整配置助手 MCP（伞形）：[REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md) · 语义发布 MCP：[REQ-0176](REQ-0176-ops-config-assistant-semantic-publish.md)
- 数据库接入工作流与双栏选表选列：[REQ-0140](REQ-0140-database-connection-onboarding-ux.md)
- 0.40 前置底座：[REQ-0171](REQ-0171-control-data-plane-decoupling.md) · [REQ-0161](REQ-0161-lucy-config-control-plane-role.md) · [REQ-0190](REQ-0190-data-connections-verified-support.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
