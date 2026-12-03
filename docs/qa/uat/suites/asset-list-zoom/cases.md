# Cases — asset-list-zoom

| ID | 标题 | 层级 | 期望摘要 |
|---|---|---|---|
| `UAT-ALZ-R0` | 环境门禁 | 必做 | demo healthy；登录；端口与档位 lean 入跑次 |
| `UAT-ALZ-01` | 启用表单组展开 | 必做 | 多 Schema 仅一组有表行 |
| `UAT-ALZ-02` | 启用表 5 行 cap | 必做 | 默认 ≤5；显示更多 +5；窗外无节点 |
| `UAT-ALZ-03` | 启用表搜索优先 | 必做 | 搜索定位；有引导；非 Ctrl+F |
| `UAT-ALZ-04` | 小集合仍单组 | 必做 | ≤50 总行仍禁多组全开；三态诚实 |
| `UAT-ALZ-05` | Catalog 单组 | 必做 | schema=all 仅一组表行 |
| `UAT-ALZ-06` | Catalog 5 行＋搜索 | 必做 | 组内 ≤5；搜索可用 |
| `UAT-ALZ-07` | 连接概览 Schema cap | 必做 | 表默认折叠；Schema ≤20 默认 |
| `UAT-ALZ-08` | 连接概览表展开 | 必做 | 展开 ≤5；可搜 |
| `UAT-ALZ-09` | 角色 50 分页 | 必做 | >50 候选单页 ≤50 |
| `UAT-ALZ-10` | 角色搜索＋已选 | 必做 | 搜索可勾选；已选计数全局 |
| `UAT-ALZ-11` | 零命中空态 | 必做 | 引导改关键词 |
| `UAT-ALZ-12` | 浏览器计时纪律 | 必做 | 各 WebUI 用例计时分列 |
| `UAT-ALZ-13` | Agent 预览分页 | 可选 | 表名行 >50 分页 |
| `UAT-ALZ-14` | Target-3m 规模收口 | 规模必做 | `target-3m`＋`2C/4Gi` 复验启用表／Catalog／连接概览／Role；lean＝`BLOCKED` |

## UAT-ALZ-R0

### 前置

- lean：`npm run demo:upgrade`（或栈已 healthy）。
- WebUI／MCP 端口以实际映射为准（默认 55176／57881）。
- 管理员凭据不入库。

### 步骤

1. 确认容器 healthy。
2. 前台浏览器打开 WebUI 并登录。
3. 记录 `gitSha`／档位 lean／端口。

### 期望

环境可用后方可跑 01–12。若实现未落地，后续用例 **BLOCKED** 并写明原因。

## UAT-ALZ-01

### 前置

- 目标连接下 ≥2 个 Schema 且合计表行足够可见分组（夹具见 fixtures）。

### 步骤

1. 打开 `/connections/enabled-tables`（1920×1080）。
2. 记录导航→表工作台可见计时。
3. 断言同时仅一个 Schema 组展开表行；切换展开另一组时上一组表行消失。

## UAT-ALZ-02

### 步骤

1. 在展开组内数可见表行：默认 ≤5。
2. 点击「显示更多」，可见行增加 5（或至剩余不足 5）。
3. 在前台浏览器会话内（Playwright `page.evaluate` 或 DevTools console）断言：`data-testid` 有界区域内表行节点数 ≤ 当前可见上限，窗外无表行节点（不得仅 CSS 隐藏；jsdom／vitest 不得作为该断言的执行环境）。

## UAT-ALZ-03

### 步骤

1. 确认过滤总量 >5 时工具条附近有系统内搜索引导。
2. 输入仅存在于非首屏的表名片段。
3. 断言目标可勾选／可见；全程不使用浏览器 Ctrl+F。

## UAT-ALZ-04

### 步骤

1. 构造或筛选使过滤总表行 ≤50 但仍有 ≥2 Schema。
2. 断言仍单组展开（废止旧全展开）。
3. **必做**：刷新页面，观察表工作台 loading 期间不得出现「缺 Manifest」类假阴性文案（P1-80 三态诚实不被家族 A 重写削弱）。
4. （可选深度项）若可注入 tables pending／error 对照：不得出现假阳性缺 Manifest。

## UAT-ALZ-05／06

### 步骤

1. 打开 `/catalog`，范围 `connection`／`schema=all`（或等价「全部」）。
2. 断言右表同时只展开一组；组内默认 ≤5。
3. 搜索可用；记录计时。

## UAT-ALZ-07／08

### 步骤

1. 打开 `/connections`：表清单未默认展开。
2. 若 Schema >20：默认可见摘要 ≤20 +「显示更多」。
3. 展开某 Schema 库内表：默认 ≤5；单元格或页内可搜索。

## UAT-ALZ-09／10

### 步骤

1. 打开角色详情表授权（names 模式；候选 >50 的夹具）。
2. 断言单页候选表行 ≤50；可翻页。
3. 搜索表名并勾选；已选计数不因翻页清零。
4. 过滤后总量 >50 时，断言表授权区可见系统内搜索引导文案（SC-14）。
5. 展开已选摘要：若已选表名行 >50，断言摘要区分页且单页 ≤50（Spec E14）；lean 下不可达时，本步由 Task 5 单测证据支撑并在跑次注明。

## UAT-ALZ-11

### 步骤

在启用表或角色搜索不可能命中的字符串；断言空态引导改关键词。

## UAT-ALZ-12

### 步骤

汇总本跑次所有 WebUI 用例：每条有前台计时，并与同窗 API 耗时分列写入跑次。缺计时 → 该条 BLOCKED。

## UAT-ALZ-13（可选）

### 步骤

打开 Agent 权限预览；若表名行 >50，断言分页或等价有界；搜索可用。

## UAT-ALZ-14 — Target-3m 规模收口（必做增量）

### 前置

- 隔离栈 **`target-3m`**（[scale-baseline.md §1.3](../../scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138)）：≥3,200 启用表／12+ 连接／40+ Schema／200 Role／500 Agent；容器 `CPU ≤ 2C / RAM ≤ 4Gi`。
- 优先 `check-uat-scale-baseline.mjs --profile target-3m`；未落地则手核 COUNT。lean／§1.2 档＝本条 **`BLOCKED`**，不得主张规模 PASS。
- 开发未落地＝`BLOCKED`（实现未授权／未落地）。

### 步骤

1. 前台 Chrome 1920×1080，在 `target-3m` 水位复验：`/connections/enabled-tables`、`/catalog`、`/connections`、`/admin/roles/:roleId`（表授权）——各页保留 ALZ-01–12 的有界曝光／单组／搜索优先合同。
2. 每页记录导航→主内容可交互计时（与 API 分列）、稳定态主工作区 DOM、Long Task Max。
3. 全程可伴随 `stability-sentinel.mjs --mode=gate`（可选但推荐）。

### 期望

- 有界曝光合同在 `target-3m` 下仍成立（多 Schema 不整表挂载；组内默认 ≤5 等与 lean 合同同码）。
- 主工作区 DOM **≤ 1,500**；Long Task Max **≤ 200ms**；首屏可交互 **≤ 1000ms**（与 PDS 参照线同口径）。
- 缺水位／缺浏览器臂／缺计时 → **`BLOCKED`**，禁止缩夹具凑绿。
