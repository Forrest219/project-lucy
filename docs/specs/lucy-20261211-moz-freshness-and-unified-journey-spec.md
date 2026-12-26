# 数据加工与调度增值模块 I3：物理新鲜度/血缘透传与统一体验 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 数据加工与调度增值模块 I3：物理新鲜度/血缘透传与统一体验 Spec |
| 文档类型 | Spec |
| 版本 | v0.2 |
| 撰写日期 | 2026-12-22 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 架构对齐 | MCP §2.2 · MCP §6.3 · AUTH-06 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 基于材料 | `project-moz/docs/specs/spec-006-async-lifecycle-and-publish-callback.md`；`P0-4 / REQ-030-022`（答复可核对性）；`P0-B / REQ-030-028`（物理新鲜度合同）；`REQ-0252`（规范工具名）；`docs/releases/v0.50.0-scope.md` |
| 适用范围 | `data_modeling` 可独立开关增值模块：`answer_verifiability` 消费加工引擎水位与血缘；工作台条件挂载薄异步状态位；统一 Agent 运行时动态指令注入 |
| 输出位置 | docs/specs/lucy-20261211-moz-freshness-and-unified-journey-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S3 |
| 状态 | S3｜v0.2 开发授权已获得（2026-12-22 独立终审通过并获委托人放行 S3 第二波 `I2 + I3`，见[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)）。挂 **`v0.50.0`（能力测试）**，定位为可独立开关的积木式增值模块（默认关闭）。UAT：NOT RUN。≠ 可上线 |
| 关联需求 | `REQ-0250`（`v0.50.0` 能力测试 · 数据加工与调度增值模块 I3） |
| 对侧规格 | `project-moz/docs/specs/spec-006-async-lifecycle-and-publish-callback.md`（`SPEC-006`；Moz 为参考实现引擎） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在部署显式启用 `modules.data_modeling.enabled=true` 的前提下，将外部加工引擎产出的物理新鲜度水位与血缘摘要透传进 Lucy `answer_verifiability`；在统一 Agent 运行时指令与工作台条件挂载薄展示位中打通“查数 → 异步二次加工 → 查进度 → 回到 Lucy 问新表”的统一体验，同时严守快慢路径隔离；**当模块关闭（默认 `enabled=false`）时保持零指令注入、零后台轮询、零 UI 暴露**。
- 本条出口：SC-01–SC-12（前置满足后方可开发与验收，须通过 `enabled=false` 与 `enabled=true` 双态验收）。
- 最低充分夹具档：`lean`（复用策略：复用既有 named volume，双栈 compose 显式指定项目名、会话结束 `down` 保留卷；档位选型与水位口径见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。
- 不在本条出口：在 Lucy WebUI 中内置 dbt IDE 或 Airflow DAG 编辑器；改写外部引擎调度逻辑；强依赖 `v0.45.0` UX/UI 重构才能启用基础水位透传。
- 上线关系：本条收口不表示可上线。

## 1. 模块封装与可独立开关边界（积木式能力）

| 维度 | 合同 |
|---|---|
| 模块开关 | 归属 `modules.data_modeling.enabled`（默认 `false`） |
| 关闭态零足迹 | `enabled=false` 时：不启动新鲜度/状态后台刷新任务、不向 `initialize` instructions 注入任何二次加工引导段落、工作台不挂载任何异步加工状态插槽、`answer_verifiability` 行为与未安装本模块 100% 一致 |
| 能力握手 | `enabled=true` 时通过中立 SPI 读取外部引擎 `capabilities.v1`（含轻量只读 HTTP/MCP 状态与新鲜度端点），缓存于本地读模型并施加有界超时与熔断 |

## 2. 物理新鲜度与血缘透传合同

| 能力面 | 合同 |
|---|---|
| 水位消费 | 针对来源标记为外部加工引擎的已发布视图，Lucy 周期性拉取或接收对侧 `SPEC-006` 的 `freshness` 快照（缓存于本地读模型，**不阻塞单次 `data_query_run` 实时回源**） |
| `answer_verifiability` 扩展 | 在 `webui/server/proxy/answer-verifiability.ts`（`AnswerVerifiabilityBlock` / `buildAnswerVerifiability` / `applyAnswerVerifiabilityToLucyQuery`）既有可核对块中，保持 `cutoff` 原语义不变，对加工表扩展可选字段 `data_as_of`、`freshness_state`（`fresh / stale_warn / stale_error / unknown`）与 `derived_from`（上游源表摘要 + `product_id`）；水位不可用或超时时诚实降级为 `unknown`，严禁伪造时间或阻断问数 |
| 延迟提示 | 当 `freshness_state == "stale_error"` 时，在回答可核对块中显式标注数据已超 SLA，提醒用户口径可能滞后 |

## 3. 统一 Agent 运行时路由约定

仅在 `modules.data_modeling.enabled=true` 时，经 `webui/server/proxy/mcp-proxy.ts` 握手指引静态拼装路径（遵循 `INSTRUCTIONS_DYNAMIC_DEADLINE_MS = 1000` 纯静态零 I/O 约束）动态向 `initialize` 运行时指令（原 `webui/config/data-qa-instructions.md` 扩展插槽）注入路由段落：
1. **默认走在线问数**：所有即席查数、指标核对、多维度切片优先走 `data_catalog_list` / `data_query_run`。
2. **明确触发二次加工**：当用户明确提出“把这几张表加工成一张长期复用的新表 / 固化口径 / 每天定时跑批”时，指导 Agent：
   - 先调用 `data_handoff_prepare` 导出上下文包；
   - 交由外部加工引擎异步立项与建模（明确告知用户这是异步工程流程，不占用在线问询预算窗口）；
   - 通过只读状态查询观测进度（参考实现：Moz `dw status --product <id> --json` 或只读状态端点），待发布审批上线后再切回 `data_query_run` 消费。

## 4. 工作台薄状态视图（条件挂载插槽）

- 严格遵守薄展示层边界：仅在 `modules.data_modeling.enabled=true` 时挂载，消费对侧 `SPEC-006` 只读状态快照，展示 `handoff_id` → `product_id` → 当前阶段（`draft / building / in_review / scheduled_paused / prod_ready / degraded`）→ `sync_state`（含直达发布工作台待审项的链接）。
- 模块开关未知或关闭时不闪现状态插槽。已启用时，手动刷新展示加载提示并保留上次结果。状态卡按产品关联本地最新未拒绝批次，跳转时刷新清单并核对产品与批次，收起详情后可重复跳转。
- 单个产品暂缺或加工引擎不可达时，视图提示“部分加工状态暂不可用”，保留本地批次信息。单产品 404 不计入全局熔断，**零影响 Lucy 在线问数与治理功能**。

## 5. AI 飞轮反哺接口（预留对接）

- `publish.v1.json` 中的 `evidence_summary` 与 `upstream_lineage` 作为只读输入，预留供 `REQ-030-025`（Eval 选表正确性）与 `REQ-0116`（自动 Join Graph 推断）生成候选回归用例与表关系建议（仍需人工确认，不自动改写线上 Eval 基线）。

## 6. 开发前置（Normative）

同时满足前 **不得** 进入实现：

1. 增值模块 I1（`REQ-0248` Handoff）与 I2（`REQ-0249` Staging）已收口或同批完成契约冻结；
2. 对侧 `project-moz` `SPEC-006` 完成轻量只读状态／新鲜度接口与 `capabilities.v1` 契约冻结；
3. `P0-B / REQ-030-028` 物理新鲜度字段枚举口径对齐；
4. 常青需求池挂号、本条终稿确权（S0 → S2）及委托人开发授权（S2 → S3）。

## 7. 成功标准（前置满足后）

| ID | 合同 |
|---|---|
| SC-01 | 对外部加工表执行 `data_query_run` 时，`answer_verifiability` 准确透传 `data_as_of`、`freshness_state` 与 `derived_from` |
| SC-02 | 外部加工引擎新鲜度接口超时或不可达时，`data_query_run` 正常返回且 `freshness_state` 诚实降级为 `unknown`，延迟不增加 |
| SC-03 | `freshness_state == "stale_error"` 时，回答可核对块带明确延迟警示 |
| SC-04 | **关闭态零足迹**：`modules.data_modeling.enabled=false`（默认）时，运行时 `initialize` instructions 零变更、无后台刷新任务、工作台无悬空入口 |
| SC-05 | `enabled=true` 时，Agent 在识别到“定时加工新表”诉求时能先走 `data_handoff_prepare` 而非尝试裸写 DDL/SQL |
| SC-06 | 异步加工状态查询不触发或消耗 `data_query_run` 的 60 次/300s 问询预算窗口 |
| SC-07 | 工作台薄状态视图完整呈现四态（Loading / Empty / Error / Permission Denied） |
| SC-08 | 状态为 `staged` 的条目可一键跳转至发布工作台对应待审批次 |
| SC-09 | 外部加工引擎宕机时，Lucy 就绪与存活健康探针（readiness / liveness）与所有问数/治理页面零降级 |
| SC-10 | 不新增任何写外部加工引擎数据库或直接触发 Airflow 的旁路按钮 |
| SC-11 | **客户可见去代号**：工作台状态卡、运行时指令与可核对块面向客户文案不硬编码内部代号 `moz` |
| SC-12 | **双态切换安全**：开关在 `false ↔ true` 切换并重载后，缓存与动态指令干净启停，无残留定时器或悬挂状态 |

## 8. 核心流程（伪代码）

```text
若 modules.data_modeling.enabled == false：跳过定时器、跳过指令注入、隐藏工作台插槽
若 enabled == true：
  启动后台异步刷新 freshness / status 缓存（有界超时，失败熔断隔离）
  data_query_run 命中加工表 → 合并缓存中的 data_as_of / freshness_state / derived_from 到 answer_verifiability
  用户提出定时加工需求 → 运行时指令引导走 data_handoff_prepare + 异步进度查询 → 待 staged 批准上线后回到 data_query_run
```

## 9. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 不知道加工表何时更新、从哪张表算来，且需跳出对话提需求 | 问答自带新鲜度与血缘可核对，同一入口无感衔接二次加工 | 问数面 ↑；报告面 ↑ | SC-01、SC-03、SC-05 | 仍可人工查看数据更新通知 |
| P2 治理方 | 跨系统沟通进度靠人工群聊 | 状态视图直达待审发布批次 | 语义口径面 ↑ | SC-08 | 直接在发布工作台查看 staged 队列 |
| P3 运维方 | 担心集成拖垮在线服务 | 缓存读 + 故障隔离 + 开关关闭零足迹 | 交付路径 ＝；运行观察面 ↑ | SC-02、SC-04、SC-09、SC-12 | 关闭 `modules.data_modeling.enabled` 即可完全解耦 |
| P4 管理层 | 缺乏加工表的时效透明度 | 关键指标回答自带最新水位与滞后警示 | 口径质量面 ↑ | SC-01、SC-03 | — |

## 10. 导航 IA

不新增一级或二级导航，不新增页内分页 Tab；薄状态视图以条件挂载插槽形式挂入既有 `/publish/workbench`，`modules.data_modeling.enabled=false` 时零导航与零界面变化。

## 交互合同

- 路由：/publish/workbench
- 基准页：/admin/agents
- 一件事：当 `modules.data_modeling.enabled=true` 时，在既有发布工作台条件插槽中以只读薄视图展示外部加工任务异步生命周期与同步状态，并允许 `staged` 条目直达待审发布项；当 `enabled=false` 时零渲染、零轮询、零指令注入。
- 状态：首访：模块开启时展示外部加工异步状态只读插槽；空：暂无外部加工追踪记录时展示空态说明；加载：读取只读状态快照时展示局部加载态；错误：外部加工引擎不可达或权限不足（Permission Denied）时优雅降级为「加工引擎状态暂不可用」或权限提示，零影响在线问数与治理；0 条：当前无在途异步任务时显示 0 条；成功：展示 `handoff_id`、`product_id`、阶段（`draft/building/in_review/scheduled_paused/prod_ready/degraded/blocked`）与 `sync_state`；部分：部分产品水位不可用时该条目新鲜度诚实标为 `unknown` 且其余条目正常展示。
- 主动作：保持发布工作台既有主动作唯一 primary；本插槽仅提供只读刷新与 `staged` 条目直达发布待审区链接；不做新页面、不做新导航、不做写外部数据库或触发 Airflow 的旁路按钮。
- 决定信息：用户与管理员凭 `handoff_id`、`product_id`、生命周期阶段、`sync_state` 与 `freshness_state` 判断加工进度并跳转待审批次。
- 术语：已登记（发布工作台；新增 `加工血缘`、`物理新鲜度` 已登记于 Terminology Compliance，客户可见文案严禁硬编码 `moz`）。
- 台账：无新台账
- 状态维度：模块关闭零渲染（`enabled=false`）、引擎不可达降级、无记录空态与正常状态列表互斥且文案可区分，同一状态维度不得互相否定。

## 元素清单

- E1｜/publish/workbench｜首访｜模块开启态下在发布工作台条件插槽加载外部加工异步状态快照｜`enabled=false` 时零渲染
- E2｜/publish/workbench｜空｜无在途外部加工任务时展示空态说明｜不阻断工作台既有操作
- E3｜/publish/workbench｜加载｜拉取只读状态快照时展示局部加载态｜有界超时，不阻塞主页面
- E4｜/publish/workbench｜错误｜外部加工引擎不可达或无权限时展示降级/Permission Denied 提示｜Lucy 健康探针与问数/治理零降级
- E5｜/publish/workbench｜0 条｜追踪列表为 0 条时清晰展示 0 计数｜不误报异常
- E6｜/publish/workbench｜成功｜展示 `handoff_id`、`product_id`、阶段、新鲜度与 `sync_state`｜面向客户文案零 `moz` 代号，机器标识加 `translate="no"` 与 `notranslate`
- E7｜/publish/workbench｜部分｜单条水位缺失时展示 `unknown`、`stale_error` 时展示超 SLA 警示｜不伪造刷新时间
- E8｜/publish/workbench｜主动作｜`sync_state == staged` 条目提供直达待审发布批次跳转动作｜无任何写外部库或触发 Airflow 的旁路按钮
- E9｜/publish/workbench｜决定信息｜阶段、`sync_state`、`data_as_of` 与 `freshness_state`｜支持快速定位待审成品与滞后告警

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 11. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: `加工血缘`、`物理新鲜度`（沿用 P0-B 既有术语）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2 | 2026-12-22 | S2 独立终审闭环：补齐头部「架构对齐」字段与最低充分夹具档（`lean` + `scale-baseline.md` §0）；对齐 `webui/server/mcp/tool-registry.ts` 规范工具名（`data_catalog_list` / `data_query_run`）、`answer-verifiability.ts` 与 `mcp-proxy.ts` 静态指引拼装点；补注前端插槽交互合同与 IA 门禁边界；回链[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)并推进至 `S2`（未获开发授权） |
| v0.2-draft | 2026-12-22 | 目标版本调整为 `v0.50.0`（能力测试）；升级为可独立开关的积木式增值模块（`modules.data_modeling.enabled` 默认 `false`、双态切换与去代号 SC-11/SC-12）；对齐 `REQ-0252` 规范工具名 `data_query` / `data_handoff_prepare`；解绑对 `v0.45.0` `REQ-0214` 的强前置 |
| v0.1-draft | 2026-12-11 | 初稿；对齐 Moz SPEC-006 与 Lucy `v0.45` 列车；待挂号与评审，暂不开发 |
