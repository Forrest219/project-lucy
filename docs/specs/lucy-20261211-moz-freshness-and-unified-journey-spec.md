# Moz 集成 I3：物理新鲜度/血缘透传与孪生统一体验 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Moz 集成 I3：物理新鲜度/血缘透传与孪生统一体验 Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-11 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | `project-moz/docs/specs/spec-006-async-lifecycle-and-publish-callback.md`；`P0-4 / REQ-030-022`（答复可核对性）；`P0-B / REQ-030-028`（物理新鲜度合同）；`REQ-0214`（0.45 UX/UI 全量统一） |
| 适用范围 | `answer_verifiability` 消费 Moz 水位与血缘；工作台薄异步状态位；统一 Agent 运行时路由指令 |
| 输出位置 | docs/specs/lucy-20261211-moz-freshness-and-unified-journey-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S0 |
| 状态 | **v0.1-draft。仅起草供评审。未终稿确权；未获开发授权；禁止改运行代码。** 拟顺搭 `v0.45.0` UX/UI 与 AI 飞轮列车。UAT：NOT RUN。≠ 可上线 |
| 关联需求 | `REQ-0250`（Moz 孪生集成波次 I3） |
| 对侧规格 | `project-moz/docs/specs/spec-006-async-lifecycle-and-publish-callback.md`（`SPEC-006`） |

## 闭口层级

- 层级：功能合同
- 本条承诺：将 Moz 产出的物理新鲜度水位与血缘摘要透传进 Lucy `answer_verifiability`；在统一 Agent 运行时指令与工作台薄展示位中打通“查数 → 异步二次加工 → 查进度 → 回到 Lucy 问新表”的孪生一体体验，同时严守快慢路径隔离。
- 本条出口：SC-01–SC-10（前置满足后方可开发与验收）。
- 不在本条出口：在 Lucy WebUI 中内置 dbt IDE 或 Airflow DAG 编辑器；改写 Moz 调度逻辑。
- 上线关系：本条收口不表示可上线。

## 1. 物理新鲜度与血缘透传合同

| 能力面 | 合同 |
|---|---|
| 水位消费 | 针对来源标记为 Moz 的已发布视图，Lucy 周期性拉取或接收 Moz `SPEC-006` 的 `freshness` 快照（缓存于本地读模型，**不阻塞单次 `lucy_query` 实时回源查 Moz**） |
| `answer_verifiability` 扩展 | 在 `P0-4 / REQ-030-022` 既有可核对块中，对 Moz 加工表填充 `data_as_of`、`freshness_state`（`fresh / stale_warn / stale_error / unknown`）与 `derived_from`（上游源表摘要 + Moz `product_id`）；水位不可用或超时时诚实降级为 `unknown`，严禁伪造时间或阻断问数 |
| 延迟提示 | 当 `freshness_state == "stale_error"` 时，在回答可核对块中显式标注数据已超 SLA，提醒用户口径可能滞后 |

## 2. 统一 Agent 运行时路由约定

更新 `webui/config/data-qa-instructions.md`（仅在部署启用 Moz 集成开关时动态注入）：
1. **默认走 Lucy**：所有即席查数、指标核对、多维度切片优先走 `lucy_catalog` / `lucy_query`。
2. **明确触发二次加工**：当用户明确提出“把这几张表加工成一张长期复用的新表 / 固化口径 / 每天定时跑批”时，指导 Agent：
   - 先调用 `lucy_prepare_moz_handoff` 导出上下文包；
   - 交由 Moz 异步立项与建模（明确告知用户这是异步工程流程，不占用 Lucy 问询预算窗口）；
   - 通过 Moz `dw status --product <id> --json` 查询进度，待 Lucy 发布上线后再切回 `lucy_query` 消费。

## 3. 工作台薄状态视图（顺搭 `REQ-0214`）

- 严格遵守薄展示层边界：仅消费 Moz `SPEC-006` 只读状态快照，展示 `handoff_id` → `product_id` → 当前阶段（`draft / building / in_review / scheduled_paused / prod_ready / degraded`）→ `lucy_sync_state`（含直达发布工作台待审项的链接）。
- 当 Moz 服务不可达时，视图优雅降级为“加工引擎状态暂不可用”，**零影响 Lucy 在线问数与治理功能**。

## 4. AI 飞轮反哺接口（预留对接 `v0.45`）

- Moz `publish.v1.json` 中的 `evidence_summary` 与 `upstream_lineage` 作为只读输入，供 `v0.45` 的 `REQ-030-025`（Eval 选表正确性）与 `REQ-0116`（自动 Join Graph 推断）生成候选回归用例与表关系建议（仍需人工确认，不自动改写线上 Eval 基线）。

## 5. 开发前置（Normative）

同时满足前 **不得** 进入实现：

1. 集成波次 I1（Handoff）与 I2（Staging）已收口；
2. `P0-B / REQ-030-028` 物理新鲜度合同口径定稿；
3. `v0.45.0` UX/UI 范围（`REQ-0214`）完成容量裁决与开线授权；
4. 常青需求池挂号、本条终稿确权及委托人开发授权。

## 6. 成功标准（前置满足后）

| ID | 合同 |
|---|---|
| SC-01 | 对 Moz 加工表执行 `lucy_query` 时，`answer_verifiability` 准确透传 `data_as_of`、`freshness_state` 与 `derived_from` |
| SC-02 | Moz 新鲜度接口超时或不可达时，`lucy_query` 正常返回且 `freshness_state` 诚实降级为 `unknown`，延迟不增加 |
| SC-03 | `freshness_state == "stale_error"` 时，回答可核对块带明确延迟警示 |
| SC-04 | 未启用 Moz 集成开关的客户实例，运行时 `initialize` instructions 零变更，工作台无悬空入口 |
| SC-05 | 启用集成开关时，Agent 在识别到“定时加工新表”诉求时能先走 `lucy_prepare_moz_handoff` 而非尝试裸写 SQL |
| SC-06 | 异步加工状态查询不触发或消耗 `lucy_query` 的 60 次/300s 问询预算窗口 |
| SC-07 | 工作台薄状态视图完整呈现四态（Loading / Empty / Error / Permission Denied） |
| SC-08 | 状态为 `staged` 的条目可一键跳转至发布工作台对应待审批次 |
| SC-09 | Moz 服务宕机时，Lucy 就绪与存活健康探针（readiness / liveness）与所有问数/治理页面零降级 |
| SC-10 | 不新增任何写 Moz 数据库或直接触发 Airflow 的旁路按钮 |

## 7. 核心流程（伪代码）

```text
后台异步刷新 Moz freshness / status 缓存（有界超时，失败隔离）
lucy_query 命中 Moz 加工表 → 合并缓存中的 data_as_of / freshness_state / derived_from 到 answer_verifiability
用户提出定时加工需求 → 运行时指令引导走 handoff + 异步进度查询 → 待 staged 批准上线后回到 lucy_query
```

## 8. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 不知道加工表何时更新、从哪张表算来，且需跳出对话提需求 | 问答自带新鲜度与血缘可核对，同一入口无感衔接二次加工 | 问数面 ↑；报告面 ↑ | SC-01、SC-03、SC-05 | 仍可人工查看数据更新通知 |
| P2 治理方 | 跨系统沟通进度靠人工群聊 | 状态视图直达待审发布批次 | 语义口径面 ↑ | SC-08 | 直接在发布工作台查看 staged 队列 |
| P3 运维方 | 担心集成拖垮在线服务 | 缓存读 + 故障隔离 + 无集成开关零暴露 | 交付路径 ＝；运行观察面 ↑ | SC-02、SC-04、SC-09 | 关闭集成开关即可完全解耦 |
| P4 管理层 | 缺乏加工表的时效透明度 | 关键指标回答自带最新水位与滞后警示 | 口径质量面 ↑ | SC-01、SC-03 | — |

## 9. 导航 IA

不强制新增一级导航；薄状态视图的落点随 `v0.45` `REQ-0214` 旅程设计统一评审确认。

## 10. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: `加工血缘`、`物理新鲜度`（沿用 P0-B 既有术语）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-11 | 初稿；对齐 Moz SPEC-006 与 Lucy `v0.45` 列车；待挂号与评审，暂不开发 |
