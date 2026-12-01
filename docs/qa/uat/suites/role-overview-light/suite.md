# UAT-SUITE-ROLE-OVERVIEW-LIGHT 角色详情概览轻量读取

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ROLE-OVERVIEW-LIGHT |
| 文档类型 | Test Report |
| 版本 | v0.2 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| Suite ID | `UAT-SUITE-ROLE-OVERVIEW-LIGHT` |
| 总账 | REQ-0151 |
| 关联 | [Spec](../../../../specs/lucy-20261201-role-detail-overview-light-read-spec.md) v1.2（定稿） · [Plan](../../../../plans/lucy-20261201-role-detail-overview-light-read-plan.md) v1.2 |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0），且实例 **连接数 ≥ 8**。正式 Role 可打开概览。真实前台 Chrome 1920×1080。浏览器 `primaryReady`／`candidatesReady`／落稳墙钟与接口耗时分列。ROL-07 为冒烟级 MCP 问数。lean／连接＜8 → 规模用例 **BLOCKED**（不是 FAIL），不能主张通过 |
| 测试台 | [INDEX](../../INDEX.md)。尚无跑次 |
| 结果 | NOT RUN |

## 可判定定义（与 Spec 同文）

- **概览观察窗口**：自导航／点击进入目标概览起，至该用例步骤结束（含用例内 blur→focus／reconnect 探针）；窗口内不得打开表编辑入口。
- **候选就绪 `candidatesReady`**：不再显示「候选表加载中…」，且已授权表至少可见一行（或合法 0 表空态）。
- **后台落稳墙钟**：自导航／点击起，到该次导航在概览观察窗口内发出的全部 `/api/*` 请求均结束后，再连续 **300ms** 无新的 `/api/*` 请求；取「最后一个相关请求完成时刻」相对导航起点的差值。不含用户切到表编辑后才发出的 `/tables`。

## 判定

- 规模档不可用或连接数 ＜ 8：规模相关用例整条登记 **BLOCKED**，写明环境缺口；不得记 FAIL，也不得降夹具主张 PASS。
- 仅停留概览（含 focus 探针）仍出现 `/api/connections/*/tables`，失败。
- 只验接口、不在前台确认概览可见与计时，不得通过。
- 概览 `primaryReady`、关键角色读、落稳墙钟或 `candidatesReady` 预算不达标，失败。
- SC-04：关键请求仍同步全量 Skill／Wiki 扫描，即使延迟 ≤300ms，**失败**（结构性不可豁免）。
- 「可访问的表」永久无法加载候选，或 SPA／deep link 候选就绪超预算，失败。
- 用系统概览 REQ-0150 或大目录 REQ-0131 跑次冒充本套件，失败。
- 登记不等于执行。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| ROL-01 | SC-01 | 规模档连接≥8（否则 BLOCKED）。硬进概览 ≥10 次。`primaryReady` p50 ≤500ms；与接口耗时分列 |
| ROL-02 | SC-02 | 概览观察窗口＝导航起至用例结束。全量 HAR／请求清单。**0** 次 `/tables`。窗口内至少一次 blur→focus（或等价标签切换）；focus 后仍为 0 |
| ROL-03 | SC-03 | （a）概览→「可访问的表」≥5 次；（b）deep link `?tab=tables` 冷进 ≥5 次。各自 `candidatesReady` p50 ≤1200ms；无永久加载死锁 |
| ROL-04 | SC-04 | **结构性证明**：关键角色读不在服务端同步全量 Skill／Wiki 扫描；**并且**关键请求 p50 ≤300ms（≥10 次）。仅延迟达标＝FAIL。跑次标明证明方式 |
| ROL-05 | SC-05 | 授权摘要可用；与 authorization-summary（或页面等价请求）一致；失败可见 |
| ROL-06 | SC-06 | 列表→概览 ≥10 次；每次满足 SC-02（focus 探针至少覆盖 2 次）；**落稳墙钟**（末个 `/api`＋300ms 静默）p50 ≤800ms；与 `primaryReady` 分列 |
| ROL-07 | SC-07 | 一次已授权纯 MCP 问数成功（**冒烟级**；不声称问数性能基线） |

## 跑次

尚无。登记不等于执行。
