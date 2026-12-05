# REQ-0189 宽角色行级策略页查看不得走完整授权

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0189` |
| 类型 | 事故修复 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | S5 |
| 目标版本 | — |
| 授权边界 | 委托人 2026-12-04 修复授权；2026-12-05 批准并行收口 Plan 并收口。strict UAT **PASS** · [收口](../../reviews/2026-12-05-req0189-s5-closure-record.md)。**≠ 可上线**。 |

## 来源与背景

- 提出日期／来源：2026-12-04 客户截图（坚果云 `WIP@坚果云/lucy 升级相关/20261204-问题反馈/`）。角色 `marketingAPI-Role`，连接 `hive-j3`，schema `odm`，可访问表 186，限定行表 0，受影响 Agent 4。搜索 `odm_my37_dws_ad_perf_wide_s_d` 后，页面停在「读取模板中…」「正在加载行策略模板…」。
- 网络：`POST /api/admin/row-policy/templates/batch` 与 `POST /api/admin/roles/preview-row-policy` 约 60 秒后返回网关 504。响应体是网关 HTML，不是 Lucy JSON。
- 本机对照（2026-12-04，demo `0.40.0`，gitSha `379be24d3877`）：`demo_readonly` 6 张 MySQL 表。批量 200／14ms；只请求 1 张表的预览 200／57ms，响应仍含全部 6 张表。没有出现 504。Hive 连接未接到本机 Lucy，Hive 侧当时只有新鲜度夹具，宽 Hive 现场没有复现。
- 定性：治理页查看／搜索一张表时，把整份授权拿去编目录。保存确认仍必须覆盖完整影响面。问数 MCP 不是这条故障的入口。

## 期望方向（非实现承诺）

- 打开行级策略页、搜索一张表、打开这一张表的模板列表，只处理屏幕上的表。
- 保存或删除带行级策略的角色时，确认仍覆盖该角色的完整影响面，局部查看不得签发这份确认。
- 严格 UAT 用真实前台浏览器和分列计时；宽表臂至少 186 张显式授权表；客户形态的 Hive 臂缺失时整套不得 PASS。

## 非目标与边界

- 不放宽行级策略保存确认、删除确认或预览证明的覆盖范围。
- 不改导航分组、菜单或页内分页。
- 不把 6 张 MySQL 表的快速 200 写成客户 504 已复现。
- 不以客户现场登录或客户包为本条验收必做。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [Spec](../../specs/lucy-20261204-row-policy-display-scope-spec.md) · [Plan](../../plans/lucy-20261204-row-policy-display-scope-plan.md)
- [UAT](../../qa/uat/suites/row-policy-display-scope/suite.md)
- 相邻：[REQ-0131 大目录 Role 页](../../specs/lucy-20261130-large-catalog-role-config-ui-perf-spec.md)（`UAT-PDS-08` 允许按 600 张一批提交全部表，不覆盖本条「零行策略打开页不得发批量」）· [REQ-0157](REQ-0157-role-row-policy-webui-save-roundtrip.md) · [REQ-0172](REQ-0172-wide-role-cartesian-elimination.md)
