# REQ-0151 角色详情概览轻量读取 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0151 角色详情概览轻量读取 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-08 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.6](../specs/lucy-20261201-role-detail-overview-light-read-spec.md) · [Plan v1.6](../plans/lucy-20261201-role-detail-overview-light-read-plan.md) · [r3](../qa/uat/suites/role-overview-light/runs/2026-12-06-cursor-rol-r3/report.md) |
| 适用范围 | `REQ-0151` 功能合同 S5。≠ 可上线 |
| 输出位置 | `docs/reviews/2026-12-08-req0151-s5-closure-record.md` |

## 收口判定

委托人 2026-12-08 批准 S5。原话是：ROL-06 主路径落稳超标不多，建议通过；随后明示「批准 S5，请修正记录」。

v1.0 曾把批准写成原话「批本不复跑，推进到 S5」。那句不是委托人原话，**已作废，不得当作现值**。

据此接受已有 Docker 规模档跑次 r3（2026-12-06，连接数 12，digest D `sha256:467d9230…a48c`，前台 Chromium 1920×1080），未新跑。SC-06 主路径落稳 p50 硬门由 800ms 改为 **900ms**。p95／max 仍只记录，不另设硬门。r3 实测数字不改写。

| 项 | 判定 | 证据 |
|---|---|---|
| ROL-01／SC-01 | **PASS** | `primaryReady` p50=279≤500 |
| ROL-02／SC-02 | **PASS** | 概览 0×`/tables`；focus 后仍为 0 |
| ROL-03／SC-03 | **PASS** | SPA p50=268；deep link p50=336；均 ≤1200 |
| ROL-04／SC-04 | **PASS** | 关键 GET 无全量 Skill／Wiki；p50=223≤300 |
| ROL-05／SC-05 | **PASS** | 授权摘要可见；summary API 200 |
| ROL-06／SC-06 | **PASS**（v1.6） | 落稳 p50=**836**≤900；p95=909；max=918。样本全 ≥816。v1.5 当时记 FAIL（＞800） |
| ROL-07／SC-07 | **PASS** | MCP `lucy_query` 含 `1000` |
| ROL-08／SC-08 | **PASS** | enrichment−primary p50=251≤700；调度与骨架已过 |
| ROL-09／SC-09 | **PASS** | A 臂 5／5 FE cache hit；B 臂暖 p50=117≤150 |

→ 测试台按 v1.6 判 **PASS**。`REQ-0151` 升 S5。

## 门槛裁定

r3 十次落稳样本：`816, 818, 832, 833, 836, 853, 864, 889, 909, 918`。分布整体高于原 800ms，不是单次尖峰。归因仍是 `authorization-summary` 在关键 GET 之后串行结束，再加上 300ms 静窗。

同窗主路径请求跨度（关键 GET 起到 `authorization-summary` 结束）p50=501ms，由 r3 已存 network 日志汇总，未新跑。浏览器落稳 p50=836ms。

## 边界声明

- 历史跑次文件里的 v1.5 总判 FAIL 保留，只表示当时合同
- ≠ 可上线
- 不改运行代码

## 浏览器交互证据记号（交互合同门禁）

- 路由：/admin/roles/:roleId
- 视口：1920×1080
- 依据：UAT r3 真实前台 Chromium；本收口记录引用该跑次，不新跑。

E1：通过
E2：通过
E3：通过
E4：通过
E5：通过
E6：通过
E7：通过
E8：通过
E9：通过
E10：通过
E11：通过
E12：通过
