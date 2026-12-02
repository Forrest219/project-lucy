# REQ-0166 与 REQ-0167 文档终审记录

日期 2026-12-02。审查范围为两条需求的 Spec、Plan、UAT 套件，以及 Spec 190 的共用展示约定。

| 审查项 | 文档结论 | 对应验收 |
|---|---|---|
| 入口与计数 | 按 REQ-0167 保留「库内表数」作为单一入口，显示 `live-schemas` 的计数。展开结果不覆盖按钮计数，沿用既有定位符 | DWS-12 |
| 展开计时 | 两套用例使用同一 `listReady`，覆盖有表、空清单及失败。性能统计使用成功请求并检查服务端来源 | LTP-01～03、LTP-07、DWS-12 |
| MySQL 通道边界 | metadata channel 只用于普通 MySQL 手动冷读，后台每轮沿既有通道实际读库。文档明确回退、截止时间、连接释放和满页失败 | LTP-03～06 |
| 停扫及写入一致性 | 须跨过真实 tick 和原定探测时刻。覆盖在途读取、排队任务、旧轮次状态落盘和不同连接并发修改 | DWS-05～07 |
| 成功时间与失败降级 | 行级时间取最新成功快照。快照落盘失败保留原时间，配置读取失败可重试，可用的清单和行操作保留 | DWS-04、DWS-11～12 |
| 合法主路径 | 两套各自验证已授权 MCP 问数。0166 可用现有清单入口和 API 夹具独立跑测，0167 可沿现有手动及后台路径独立跑测 | LTP-08、DWS-03、DWS-08～09 |

文档静态审核已完成。Codex CLI 默认模型与账户不兼容，后续启动尝试被自动审批拒绝，未取得 CLI 终审结论。

2026-12-02 委托人明确确认 REQ-0166 与 REQ-0167 两套终稿，分别登记为 S2。两套 Spec 和 Plan 均为 v1.0。确权由委托人完成，开发授权未获得，UAT 均未执行。

本轮交付为文档。开发授权尚未获得，UAT 套件均未执行。

两套共 20 项验收的编号、文档链接和阶段镜像已核对。静态审核的 Spec、术语、设计系统、导航边界和台账检查通过。登记 S2 后重新执行 `lint:spec-docs`、阶段镜像及测试台登记检查，均通过。

- REQ-0166：[Spec](../specs/lucy-20261202-live-tables-cold-read-perf-spec.md) · [Plan](../plans/lucy-20261202-live-tables-cold-read-perf-plan.md) · [UAT](../qa/uat/suites/live-tables-cold-read-perf/suite.md)
- REQ-0167：[Spec](../specs/lucy-20261202-continuous-discovery-webui-switch-spec.md) · [Plan](../plans/lucy-20261202-continuous-discovery-webui-switch-plan.md) · [UAT](../qa/uat/suites/continuous-discovery-webui-switch/suite.md)
