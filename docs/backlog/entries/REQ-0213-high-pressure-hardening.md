# REQ-0213：高压稳定性加固（503／504 故障族的工作量上限、准入与隔离）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec；入池**不构成**开发授权 |
| 稳定 ID | `REQ-0213` |
| 类型 | `事故修复`（伞形：编排 12 项高压场景，其中 5 项由原 REQ 的 Spec 承载） |
| 优先级 | `P0`（0.40 核心·波次 2·规模闸挂靠，与 `REQ-0202` 同闸） |
| 阶段事实源 | 配对 Spec 头部「阶段／状态」 |
| 目标版本 | `v0.40.0` |
| 授权边界 | 2026-12-07 委托人选定「逐批明示确权，确权一批、落地一批」。**每批运行代码须该批终稿确权后才可改。**B0、B1、B2 已确权并完成该批取证；B3–B4 待委托人逐批明示确权。登记 ≠ 终稿确权 ≠ 可上线 |

## 来源与背景

- 提出日期／来源：2026-12-07／委托人要求评估当前 Lucy 未优化的高压场景，参考「20261204-问题反馈」与「存档-历史报错截图」中的 503／504 报错。
- 客户现场证据（0.35，提交 `743a2068`）：宽角色 `marketingAPI-Role` 的行级策略页，`templates/batch` 与 `preview-row-policy` 各跑满约 60 秒后被网关 504，之后页面仍在重试，加载态直到重试结束才失败。
- 历史证据：事件循环 p99 2.2–3.5 秒致探针超时、`readyz` 2.4–5.5 秒、Pod 被摘出 Service 后入口 502／503、写窗内展示读 `DISPLAY_SNAPSHOT_BUSY`、`initialize` 叠加 38–148 秒、`lucy_read_source` 跑满 613 秒。
- 0.40 实测证据：fix6／fix7 跑次在连续负载下两次 RSS 越线触发进程替换并出现 `WORKLOAD_CAPACITY_BUSY` 与连接重置；`REQ-0172` 快确认 BLOCKED。
- 共同机制：一次管理操作在单个事件循环里同步处理与规模成正比的工作，无自有时间上限与并发准入；外层多道超时随后连锁触发。

## 期望方向（12 项，非实现承诺）

| # | 项 | 承载 |
|---|---|---|
| 1 | 行级策略页的重 POST 失败后不自动重试 | 本条 Spec `SC-01` |
| 2 | 重读接口请求级截止早于网关，返回 Lucy 结构化错误 | 本条 Spec `SC-02` |
| 3 | 交互重活（预览、模板批量）独立准入与有界排队 | 本条 Spec `SC-03` |
| 4 | 同键重复预览／模板请求合并为一次计算 | 本条 Spec `SC-04` |
| 5 | 权限编译与全量摘要移出主事件循环（数据门控） | 本条 Spec `SC-05` |
| 6 | MCP 上游按 `initialize`／目录、查询、读表分道准入 | 本条 Spec `SC-06` |
| 7 | 单次写入只读、只解析一次权威快照（D171-07） | [REQ-0171 Spec](../../specs/lucy-20261202-control-data-plane-decoupling-spec.md) |
| 8 | 冷启动全量编译与目录重载分批让出（D171-06） | REQ-0171 Spec |
| 9 | 宽角色预览摘要化与切片让出 | [REQ-0172 Spec](../../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md) |
| 10 | 快确认权威证明与锁内计时（数据门控） | REQ-0172 Spec ＋ [快确认 Plan](../../plans/lucy-20261207-row-policy-fast-confirm-authority-plan.md) |
| 11 | 推断问询补算让出事件循环（0.40 复测，未过再修） | [REQ-030-059 Spec](../../specs/lucy-20261117-inferred-turn-rebuild-yield-spec.md) |
| 12 | 连续负载下 RSS 越线与进程替换的同编排归因 | 本条 Spec `SC-12` |

## 受影响画像

- `P1 问数方 ↑`：控制面重活不再拖慢同窗问数与握手。
- `P2 治理方 ↑`：宽角色行级策略页不再整页卡死 60 秒；失败态一次到位。
- `P3 运维方 ↑`：探针与列表读不被重活占满；准入与截止有可观测计数。
- `P4 管理层 ＝`：不改产品面，仅有稳定性可追溯跑次。

## 非目标与边界

- 不做 KTX 引擎池化（属 [REQ-0139](REQ-0139-state-externalization-and-multi-replica-ha.md)，暂缓）。
- 不改探针路径与 Helm 超时，不改导航 IA，不改 KTX 源码。
- 不替代 `REQ-0171`／`0172`／`0202` 各自的收口；本条收口不表示 0.40 核心完成。
- 12/04 反馈中的 `detail_true_rows_unavailable` 与 `source_ambiguity_gate` 误拦为功能缺陷，不在本条，需另行登记。

## T4 诊断与 T3 复测带出项（2026-12-07）

依据 T4 诊断与 T3 代码核对：

- **H-C（已由委托人确认并入 B1／T2）**：576 MiB `controlAdmissionPaused` 扩至 split 重治理 POST／变更（`preview-row-policy`、`setup-wizard`、`.../preview`、`SPLIT_WAL_ROLE_DESCRIPTION_WRITE`、`SPLIT_WAL_MUTATIONS`），白名单扩入 `webui/server/index.ts`。
- **H-B（已由委托人确认立为 B1／T2b 小项）**：写响应关闭后 5 秒静默窗＋split 主进程 450 MiB RSS 软上限延后周期性 helper 子进程（保留 `MAX_DEFERRED_TICKS` 防饿死兜底）。
- **暴发后底线验收臂（已由委托人确认）**：补入 `HPH-07` 与 `HPH-12`，追踪行固定 ≤ 500,000。
- **T3 发现 G1（未授权，仅登记）**：`audit.ts` `rebuildInferredTurnsUnlocked` 单用户聚类段为同步内存工作，仅当单用户 30 天窗口行数 ≥ 33 万时越过 250 ms；先在 `HPH-11` 实测 `target-3m` 夹具分布，触线再请示授权。
- 修正：没有证据表明 `e59f9994` 在同一编排下也出现两次替换；其唯一已登记的两次替换是万表冷启动监听前（D171-06）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [Spec](../../specs/lucy-20261207-high-pressure-hardening-spec.md) · [Plan](../../plans/lucy-20261207-high-pressure-hardening-plan.md) · [UAT 套件](../../qa/uat/suites/high-pressure-hardening/suite.md)
- 前序与对靶：[REQ-0171](REQ-0171-control-data-plane-decoupling.md) · [REQ-0172](REQ-0172-wide-role-cartesian-elimination.md) · [REQ-0173](REQ-0173-runtime-work-deduplication.md) · [REQ-0202](REQ-0202-high-watermark-503-504-stress-suite.md) · [REQ-0189](REQ-0189-row-policy-display-scope.md)
