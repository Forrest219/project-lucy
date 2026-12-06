# UAT-SUITE-ADMIN-USAGE-ENTER-PERF 使用概况进入性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ADMIN-USAGE-ENTER-PERF |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite ID | `UAT-SUITE-ADMIN-USAGE-ENTER-PERF` |
| 总账 | REQ-0159 |
| 关联 | [Spec v1.0](../../../../specs/lucy-20261202-admin-usage-enter-perf-spec.md) · [Plan v1.0](../../../../plans/lucy-20261202-admin-usage-enter-perf-plan.md) |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0），且配置 Agent **≥ 500**。真实前台 Chrome 1920×1080。浏览器耗时与接口耗时分列。**同菜单双 Tab 联合取证**（默认数据访问＋界面使用）。UEP-10 含一次已授权 MCP 问数。lean／删规模 Agent／缩小时窗才达标 → 不得主张通过 |
| 测试台 | [INDEX](../../INDEX.md) |
| 结果 | **PASS**（跑次 [2026-12-06-cursor-uep-r2](runs/2026-12-06-cursor-uep-r2/report.md)。规模档 Agent 565／30d 活跃 555；digest D `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c`。**UEP-05** 冷 miss 网络 p50=1506ms／浏览器 p50=1427ms（n=5）。UEP-01…10 全绿。≠ 功能合同收口；≠ 可上线） |

## 判定

- 暖进入仍每次全量打满 governance 三接口数秒，或 SC-02 浏览器 p50＞300ms → 失败。
- 缓存未命中冷进网络 p50＞2500ms 或浏览器 primaryReady p50＞3000ms → 失败（UEP-05）。
- agents 排行投影仍＞10 行、体积未相对全量下降≥80%，或仍执行 p95／topDenied → 失败（UEP-03）。
- 只验 API、不在前台确认两 Tab primaryReady → 不得通过。
- 规模档未达标或 Agent＜500 却主张 PASS → BLOCKED／作废。
- 只测界面使用、不测默认数据访问（或反之）→ 不得主张本套件通过。
- UEP-02／UEP-06 走「未发请求」却无 Network 导出／录屏 → 失败。
- 用 v0.1／v0.2 错误 primaryReady（仅 grid／排行，或要求字面 `data-metric-state="ok"`）计时 → **作废**，须按下方 v0.3 定义重测。
- `statsReady` 前把「暂无调用」／三卡 unavailable 当 ready → 失败（UEP-09）。
- 无参 agents 不再全量或跨页对账红 → 失败（UEP-10 关联 SC-10）。
- 并发压测后 health 掉线 → 失败（UEP-08）。
- 仅靠前端 staleTime、后端零加速却主张本条完成 → 失败。
- 登记不等于执行。

## primaryReady（v0.3，防假阳性／防 DOM 假失败）

**数据访问——须同时成立：**

1. `h1`（或等价）含「使用概况」；且
2. `[data-testid=governance-view-access]` 为当前选中；且
3. `[data-testid=governance-stats-time]` 文本**不等于**「统计时间：未知」；且
4. 至少一个 `[data-testid=metric-agent-asset|metric-token-asset|metric-table-asset]` 的 `data-metric-state` **不为** `unavailable`：属性**缺省**（`null`）即 `ok`（`MetricCard` 在 `ok` 时不渲染该属性），或值为 `partial`。

**禁止**断言 DOM 上存在字面 `data-metric-state="ok"`（健康页会假失败）。
**禁止**仅用「存在 `.pl-metric-grid`／排行面板且主区不是 loading-only」判定（v0.1 假阳性）。

**界面使用：**

- `[data-testid=governance-interface-usage]` 可见；且
- 其内无「正在统计界面使用」加载文案（或无 `[data-testid=governance-interface-loading]`，若实现保留该 testid）。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| UEP-01 | SC-01 | 规模档冷／可复现进默认「数据访问」；按 v0.3 primaryReady 记录浏览器与 Network 墙钟样本 |
| UEP-02 | SC-02 | SPA：访其它 admin≥2s 再回 `/admin/usage`（同窗）；测量窗 Network **0 条** governance 三接口；浏览器 primaryReady p50≤300ms。须 Network 导出／录屏 |
| UEP-03 | SC-03 | 使用概况触发的 agents URL 含 `limit`／`projection=rank`；length≤10；体积相对无参全量 ↓≥80%；服务端排行路径未跑 p95／topDenied（单测或探针） |
| UEP-04 | SC-04 | 硬进 `?view=interface`：ui-usage Network p50≤200ms；至界面使用 primaryReady 前无 governance 三接口。须 Network 留证 |
| UEP-05 | SC-05 | **服务端缓存未命中**（任选合法手段，不必重启 5 次）：重启进程、清进程内缓存后首击、或**等待 TTL 过期（>60s）**后再击。n≥5：三接口完成墙钟 p50≤2500ms；浏览器 primaryReady p50≤3000ms。禁止只报暖切页冒充冷路径；禁止现场放宽预算 |
| UEP-06 | SC-06 | 同会话切两 Tab：非当前 Tab 暖切 0 多余请求（或仅当前 Tab 有请求）。须 Network 留证 |
| UEP-07 | SC-07 | **固定顺序**：(1) 自 7d 切 24h → 必见 `hours=24` 新请求且 primaryReady 更新；(2) **60s 内**再切回 7d → 允许 **0** 请求（RQ 命中）且 primaryReady 仍成立；(3) 可选：清 RQ 后再换未缓存窗 → 须发新请求。勿把步骤 2 的 0 请求误判为失败 |
| UEP-08 | SC-08 | 缓存未命中时并发 5 组同键三接口；同键构建 ≤1（可测）；随后 health×3＝200 且容器 healthy |
| UEP-09 | SC-09 | 人为放慢或首次进页：在 `governance-stats-time` 仍为「统计时间：未知」时，主区为 loading，不得稳定展示「近 N 天暂无调用」为最终空态；此时 v0.3 primaryReady 不得成立 |
| UEP-10 | SC-10＋主路径 | 无参 `GET .../agents?hours=168` 仍全量；一次已授权问数成功；导航「使用概况」可达；两 Tab 可切换 |

## 跑次

| 跑次 | 判定 | 说明 |
|---|---|---|
| [2026-12-06-cursor-uep-r2](runs/2026-12-06-cursor-uep-r2/report.md) | **PASS** | 真实浏览器＋API；digest D。UEP-01…10 全绿；UEP-05 冷 miss 网络 p50=1506／浏览器 p50=1427 |
| [20261202-uep-r1](runs/20261202-uep-r1/report.md) | **FAIL** | 真实浏览器＋API。UEP-05 冷 miss 超预算（overview 分列 ≈2.42s 为主因）；暖路径／投影／Tab／换窗／loading／health／MCP PASS |
