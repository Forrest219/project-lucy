# UAT-SUITE-ROLE-OVERVIEW-LIGHT — 2026-12-01 cursor ROL r1

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-ROLE-OVERVIEW-LIGHT`（REQ-0151） |
| 跑次 | `2026-12-01-cursor-rol-r1` |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline:ensure` 退出 0）；连接数 **12** ≥8；WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881`；真实前台 Chrome **1920×1080**（Playwright `headed`／`visibility=visible`） |
| 目标 Role | `uat_role_meta_search` → `/admin/roles/uat_role_meta_search?tab=overview` |
| 指纹 | `gitSha=instanceGitSha=a5fe5230f459a88bb886b8c065dc89d36e22b41c`；`gitDirty=true`；`lucyVersion=0.35.0`；容器 healthy |
| 套件总判 | **FAIL**（ROL-06 落稳墙钟超预算）。ROL-01／02／03／04／05／07 **PASS**。≠ Spec S5；≠ 功能合同收口；≠ 可上线 |
| 执行方 | Cursor |
| 证据目录 | `inbox/uat-rol-0151/`（`browser-results-final.json`／`browser-results-reprobe.json`／`run-browser-uat.mjs`） |

## 前置

| 项 | 结果 |
|---|---|
| `npm run uat:scale-baseline:ensure` | **PASS**（MySQL／角色／Agent／凭据／Wiki／Skill／审计等已达标；Hive SKIPPED） |
| 连接数 | **12**（`demo-mysql`／`lucy-ops`／`slow-mysql`／`hive-doris`／`uat_t3m_*` 等） |
| Docker | 重建后 `compose-lucy-1` healthy；端口 `55176`／`57881` |
| 登录 | 前台管理员 → Role 概览 |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| ROL-01 | **PASS** | 硬进概览 ×10；`primaryReady`＝角色 id 可见＋「授权摘要」标题可见（摘要 body 加载中允许）。p50=**483ms** ≤500。样本 ms：`[559,483,607,499,452,518,450,434,556,447]`。首跑脚本误等摘要 body → 假 FAIL；reprobe 按 Spec 口径修正 |
| ROL-02 | **PASS** | 概览观察窗口内 `/api/connections/*/tables`＝**0**；HAR 样本仅含 role／authorization-summary／context-access 等。blur→focus 探针后仍为 0 |
| ROL-03 | **PASS** | SPA「可访问的表」×5 `candidatesReady` p50=**77ms**；deep link `?tab=tables` ×5 p50=**612ms**；均 ≤1200；无永久加载死锁 |
| ROL-04 | **PASS** | **结构性**：关键 `GET /api/admin/roles/:id` 响应无 `skillAccess`／`wikiAccess`；`GET .../context-access` 单独返回二者。关键 GET 延迟 p50=**215ms** ≤300（n=10：`[265,224,255,220,252,209,206,203,215,208]`） |
| ROL-05 | **PASS** | 页内授权摘要可见；`/api/admin/authorization-summary/role/uat_role_meta_search` 200 且含 resources；无错误态 |
| ROL-06 | **FAIL** | 列表→概览 ×10；窗口内 **0** 次 `/tables`。落稳墙钟（末个 `/api`＋300ms 静默）p50=**1181ms** ＞800。分列：同窗 `primaryReady` p50=563；剔除 `context-access` 后 `settleNoCtx` p50=**724**≤800——合同 settle **含** context-access Skill／Wiki 扫描，不得自行放宽。run6／7 出现 11.8s／9.8s 尖峰（争用／冷路径） |
| ROL-07 | **PASS** | 已授权 MCP `user-lucy-demo`：`lucy_query` `demo-mysql`／`superstore_orders.order_count` → `rows [[1000]]`（冒烟级） |

## ROL-06 落稳明细（合同 settle）

| 轮次 | primaryReadyMs | settleMs | settleNoCtxMs | tablesCount | focusProbe |
|---:|---:|---:|---:|---:|:---:|
| 1 | 563 | 1181 | 724 | 0 | Y |
| 2 | 483 | 1112 | 622 | 0 | Y |
| 3 | 545 | 706 | 706 | 0 | N |
| 4 | 472 | 966 | 648 | 0 | N |
| 5 | 791 | 1475 | 965 | 0 | N |
| 6 | 5067 | 11774 | 5407 | 0 | N |
| 7 | 747 | 9777 | 9777 | 0 | N |
| 8 | 613 | 1377 | 939 | 0 | N |
| 9 | 1828 | 2523 | 2032 | 0 | N |
| 10 | 432 | 868 | 569 | 0 | N |

典型概览窗口请求（无 `/tables`）：`/api/connections`、`/api/admin/mcp-tools`、`/api/admin/ui-usage/page-view`、`/api/admin/roles/uat_role_meta_search`、`/api/admin/authorization-summary/role/...`、`/api/admin/roles/.../context-access`。

## 缺口与出口

- **ROL-06**：概览零 `/tables` 已达成；落稳超预算主因是观察窗口内仍发出并等待 `context-access`（全量 Skill／Wiki 扫描）。`settleNoCtx` p50 已≤800，但合同不允许剔除该请求后主张 PASS。
- 出口回委托人：是否（a）收紧／延后概览挂载对 `context-access` 的触发；（b）加速 `context-access`；（c）改 SC-06 落稳口径（须改 Spec，不得跑次自行放宽）。
- 本跑次**未**改代码、**未**放宽预算。

## 不可主张

- 不得主张本套件 **PASS**／Spec **S5**／功能合同收口／可上线
- 不得用 lean／连接＜8 或仅接口测冒充本跑次
- 不得用 REQ-0150／REQ-0131 跑次冒充本套件
