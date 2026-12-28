# REQ-0250 Moz 集成 I3：物理新鲜度／血缘透传与孪生统一体验

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0250` |
| 类型 | 需求 |
| 优先级 | P1（Lucy × Moz 可开关数据加工与调度增值模块 · 能力测试波次 I3） |
| 阶段 | S3（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.50.0`（能力测试；独立可开关增值模块，与 `v0.45.0` `REQ-0214` 解耦） |
| 关联制品 | [Spec](../../specs/lucy-20261211-moz-freshness-and-unified-journey-spec.md) · [Plan](../../plans/lucy-20261211-moz-freshness-and-unified-journey-plan.md) · [S2 终审报告](../../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md) · [v0.50.0 范围单](../../releases/v0.50.0-scope.md) · 对侧 `project-moz/docs/specs/spec-006-async-lifecycle-and-publish-callback.md` |
| 授权边界 | 入池与起草 Spec 不等于终稿确权，不等于开发授权。未获开发授权前禁止改运行代码 |

## 来源与背景

2026-12-28 p012 隔离回放发现，运行器持有已发布回执，但只读 SPI 工作区仍报未推送。MCP 查进度时，按产品和交接单核对 Lucy 本地批次的入驻状态，与发布工作台保持一致。不得据此改写加工阶段、推断数据时间或跨版本套用回执。

Lucy × Moz 积木式能力封装集成波次 I3（`v0.50.0` 能力测试）。在 `modules.data_modeling.enabled=true`（默认 `false`）时，将外部数据加工与调度服务（首发适配 Moz）产出的物理新鲜度水位与血缘摘要透传进 Lucy `answer_verifiability`，在统一 Agent 运行时指令（按开关动态拼接）与工作台薄展示位插槽中打通「查数 → 异步二次加工 → 查进度 → 回到问数」的统一体验，同时严守快慢路径隔离与客户可见去代号（遵循 `REQ-0260`/`REQ-0261`）。对侧规格见 `project-moz` `SPEC-006`。

## 期望方向

针对来源标记为外部数据加工的已发布视图，缓存式消费只读 SPI（`GET /spi/products/<id>/freshness` 与 `/status`，不阻塞单次 `data_query_run` 实时回源）；在可核对块填充 `data_as_of`、`freshness_state`（`fresh / stale_warn / stale_error / unknown`）与 `derived_from`；`stale_error` 时显式标注超 SLA；对侧不可达或模块关闭时诚实降级且零影响在线问数与治理。

## 边界

- 不在 Lucy WebUI 内置 dbt IDE 或 Airflow DAG 编辑器；不改写对侧调度逻辑。
- 不新增写外部数据库或直接触发 Airflow 的旁路按钮。
- 工作台薄状态视图采用插件插槽实现，与 `REQ-0214` 解耦；WebUI 交互合同随 `v0.50.0` 能力测试开线时按门禁补全。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.50.0-scope.md](../../releases/v0.50.0-scope.md)
- 对侧：`project-moz` `SPEC-006`（异步生命周期状态、只读 SPI 包装与新鲜度透传）

### 2026-12-28 结算试点增量

委托人确认接入 Moz 受管试点调度。排期取自运行中调度器，核验时间与水位分离，状态过期或暂停不可沿用旧的下次运行时间。模拟审批不作为生产激活证据。
