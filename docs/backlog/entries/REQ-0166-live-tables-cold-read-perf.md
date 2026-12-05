# REQ-0166 连接概览「查看表清单」冷读性能

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0166` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | `S5.defer`（以 Spec 头部「阶段」格为准） |
| 目标版本 | — |
| 授权边界 | 2026-12-02 终稿确权并授权实施。现按委托人裁定归档，后续工作随恢复决定启动 |

## 来源与背景

- 提出日期／来源：2026-12-02；现场 `http://124.222.172.229:5174/connections`，连接 `mysql-aliyun`，Schema `poc_cscec8_debt`；委托人反馈点「查看表清单」非常缓慢。
- 已核实（真实前台浏览器；账号 `lucy_admin`）：
  - 「查看表清单」展开触发 `GET /api/connections/:connId/live-tables?schema=…&purpose=manual`。
  - `poc_cscec8_debt` **仅 6 张表**；冷读服务端 `latencyMs` ≈ **5.5–7 s**（与连通测试 `/test` 同量级），暖缓存命中 ≈ **57 ms**（人工 TTL 10 分钟）。
  - 根因是 Lucy 主机经 `ktx sql` 往返远程 MySQL 的固定开销，**不是表数量**；`live-tables` 探测队列并发＝1，多 Schema 同点会再排队。
  - 当时该连接 **持续感知未开**（`discovery.enabled=false`）→ 无成功快照张数，按钮长期显示「查看表清单」，每次展开易付冷读代价。
- 运维缓解（与本条正交、可并行）：对该连接 `PUT …/discovery { enabled:true, intervalMs }` 开持续感知，预热快照／减少手点冷读；**不替代**产品侧缩短单次冷读。

## 期望方向（非实现承诺）

- 缩短连接概览「库内表清单」**冷读**墙钟：单 Schema 人工展开在可比网络下显著快于现状 ~6 s 级（目标与验收口径在 Spec 中钉死）。
- 普通 MySQL 手动冷读优先走 metadata channel，失败回退 KTX。后台感知继续走既有通道并每轮实际读库，保留 Spec 190 的失败规则和人工／自动分键。
- 主路径仍可用：合法治理用户仍能展开表清单；已授权 MCP 问数不受影响；持续感知开关语义不变。

## 非目标与边界

- 不把「只开持续感知」写成产品完成；感知是运维配置，本条约束**产品读路径时延**。
- 不改 Spec 190 只读合同（不写 Manifest／`enabled_tables`）；不改问数热路径基准（P1-78）。
- 入口和计数按 [REQ-0167](REQ-0167-continuous-discovery-webui-switch.md)，两条需求共用 `listReady` 并独立验收。
- 不以清连接／瘦 Schema 冒充性能达标。
- 同族进入／列表性能：[REQ-0158](REQ-0158-enabled-tables-enter-perf.md)、[REQ-0154](REQ-0154-access-map-enter-perf.md)；库表发现合同：[webui/docs/190-live-table-discovery-and-continuous-sync-spec.md](../../../webui/docs/190-live-table-discovery-and-continuous-sync-spec.md)。

## 延期决定

2026-12-02 委托人认定清单冷读为非核心低频场景，决定暂缓首屏回退故障的后续追因和补验。测试台继续登记 `FAIL`，原失败样本和诊断结果见 [LTP r3](../../qa/uat/suites/live-tables-cold-read-perf/runs/2026-12-02-codex-ltp-r3.md)。

## 关联

- 常青需求池：[归档](../archive.md)
- [Spec](../../specs/lucy-20261202-live-tables-cold-read-perf-spec.md) · [Plan](../../plans/lucy-20261202-live-tables-cold-read-perf-plan.md) · [UAT](../../qa/uat/suites/live-tables-cold-read-perf/suite.md)
