# UAT-SUITE-ROLE-OVERVIEW-LIGHT 角色详情概览轻量读取

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ROLE-OVERVIEW-LIGHT |
| 文档类型 | Test Report |
| 版本 | v0.5 |
| 撰写日期 | 2026-12-08 |
| 撰写人 | Cursor Auto |
| Suite ID | `UAT-SUITE-ROLE-OVERVIEW-LIGHT` |
| 总账 | REQ-0151 |
| 关联 | [Spec](../../../../specs/lucy-20261201-role-detail-overview-light-read-spec.md) **v1.6** · [Plan](../../../../plans/lucy-20261201-role-detail-overview-light-read-plan.md) **v1.6** · [收口](../../../../reviews/2026-12-08-req0151-s5-closure-record.md) |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0），连接数 **≥ 8**。正式 Role 可开概览。真实前台 Chrome 1920×1080。`primaryReady`／主路径落稳（含 p95／max）／`enrichmentReady`／`candidatesReady` 与接口分列。ROL-07 冒烟 MCP。lean／连接＜8 → **BLOCKED** |
| 测试台 | [INDEX](../../INDEX.md)。最近跑次 [2026-12-06-cursor-rol-r3](runs/2026-12-06-cursor-rol-r3/report.md) |
| 结果 | **PASS**（v1.6：ROL-06 主路径落稳 p50=836≤900；ROL-08 enrichment−primary p50=251≤700；其余 PASS。2026-12-08 委托人批准 S5，未新跑。r3 文件内 v1.5 当时 FAIL 已作废，不得当作现值） |

## 可判定定义（与 Spec v1.6 同文）

- **概览观察窗口**：进入目标概览起至用例结束（含 blur→focus／reconnect）；不得打开表编辑入口。
- **`primaryReady`**：角色标识可见＋「授权摘要」标题可见或摘要成功／明确空态。
- **主路径请求集**：**仅**角色关键 GET＋`authorization-summary`（或等价）。默认**不含** `GET /api/connections`（旁路分列）、**不含** `GET /api/admin/mcp-tools`、**不含** `context-access`／page-view／表编辑后 `/tables`。
- **主路径落稳墙钟**：主路径请求集全部结束＋连续 300ms 无新的主路径集内请求。
- **`enrichmentReady`**：骨架节点（`role-context-access-skeleton` 或等价）已消失，且结果（`role-context-access`）／合法空态／错误（`role-context-access-error`）之一可见。**禁止**绑定特定加载文案。

## 判定

- 规模档不可用或连接 ＜ 8 → **BLOCKED**。
- 概览（含 focus）仍 `/tables` → 失败。
- 只验接口、无前台可见与计时 → 不得通过。
- SC-04 结构性扫描仍在关键路径 → 失败。
- SC-06：enrichment／`mcp-tools`／遥测计入主路径 → 失败；只报 p50 无 p95／max／尖峰归因 → 失败。
- SC-08a：对 **0 请求**（FE cache）轮次强行做 start＜primaryReady 断言 → 判定错误；对有请求轮次 start 早于 primaryReady（超 50ms）→ 失败。
- SC-08：默认仅点击加载 → 失败；无固定高度骨架且非 FE cache 瞬时命中 → 失败。
- SC-09：为凑网络样本拆除合理 FE `staleTime`、或只做 A 臂不做 B 臂、或靠关闭自动 enrichment → 失败。
- 用 REQ-0150／REQ-0131 冒充 → 失败。
- **不得**用 r1 主张 v0.4／v1.5 PASS。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| ROL-01 | SC-01 | 硬进 ≥10。`primaryReady` p50 ≤500ms；接口分列 |
| ROL-02 | SC-02 | HAR。0×`/tables`。blur→focus 后仍为 0 |
| ROL-03 | SC-03 | SPA→tables ≥5；deep link ≥5。`candidatesReady` p50 ≤1200ms |
| ROL-04 | SC-04 | 结构性证明＋关键 GET p50 ≤300ms（≥10） |
| ROL-05 | SC-05 | 授权摘要可用；失败可见 |
| ROL-06 | SC-06 | 列表→概览 ≥10；SC-02（focus≥2）。主路径落稳 **p50≤900**（v1.6；v0.4 为 800）；必须分列 **p95／max／各轮样本＋尖峰归因**；旁路分列 connections／mcp-tools／context-access／遥测 |
| ROL-07 | SC-07 | 一次已授权 MCP 问数（冒烟） |
| ROL-08 | SC-08 | ≥10 轮：有网络请求的轮次做 SC-08a；默认自动；骨架可机判（或注明 FE cache 跳过）；`enrichmentReady−primaryReady` p50≤700（有请求轮次）；服务端非常态全盘 fresh 证据 |
| ROL-09 | SC-09 | **两臂都必做**：（A）同 Role 30s 内 SPA 再进 ≥5：0 请求＋瞬时 enrichmentReady＝更优 PASS；（B）Role B 切换或硬刷新／清 FE 缓存 ≥5：接口 p50 ≤冷进 70% 或 ≤150ms |

## 跑次

| 跑次 | 结果 | 说明 |
|---|---|---|
| [2026-12-01-cursor-rol-r1](runs/2026-12-01-cursor-rol-r1.md) | **FAIL**（旧 SC-06／v0.2） | 连接=12。旧 settle p50=1181；settleNoCtx≈724。无 ROL-08／09。≠ v1.5 |
| [2026-12-02-cursor-rol-r2](runs/2026-12-02-cursor-rol-r2.md) | **FAIL**（v0.4／v1.5） | 连接=12；`gitSha=367827b8`／dirty。ROL-01–07／09 **PASS**；**ROL-08** enrichment−primary p50=1439＞700。主路径落稳 p50=790。SPA FE cache 5／5。MCP order_count=1000。≠ S5；≠ 可上线 |
| [2026-12-06-cursor-rol-r3](runs/2026-12-06-cursor-rol-r3/report.md) | **PASS**（v0.5／v1.6） | 连接=12；digest D `sha256:467d9230…a48c`。目标 Role=`demo_readonly`。v1.5 当时因落稳 p50=**836**＞800 记 FAIL，已作废，不得当作现值。v1.6 门槛 900ms 下 **ROL-06 PASS**；**ROL-08** p50=**251**≤700；其余 PASS。实测数字未改。2026-12-08 委托人批准 S5，未新跑 |

登记不等于执行；r3 有实跑。
