# 2026-12-07 — 高压稳定性加固验收（B1 候选 `f83fa719`）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 高压稳定性加固 UAT 跑次报告（B1 候选 `f83fa719`） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [`lucy-20261207-high-pressure-hardening-spec.md`](../../../../../specs/lucy-20261207-high-pressure-hardening-spec.md) v0.1；[`suite.md`](../../suite.md)；[`cases.md`](../../cases.md)；[`evidence/b1-complete-results.json`](evidence/b1-complete-results.json)；[`evidence/hph-t4-rss-diagnosis.md`](evidence/hph-t4-rss-diagnosis.md) |
| 适用范围 | `REQ-0213` 批次 B1（`SC-01`/`SC-02`/`SC-03`+H-C/`SC-04`/`SC-11`/`SC-12`+H-B）及 Day-0 对照 `HWS-01`/`HWS-03` 的隔离 Docker 实机取证；供委托人确权 B2 |
| 输出位置 | `docs/qa/uat/suites/high-pressure-hardening/runs/2026-12-07-f83fa719-b1/report.md` |
| Suite / REQ | `UAT-SUITE-HIGH-PRESSURE-HARDENING` / **REQ-0213** |
| 候选构建 | `gitSha=f83fa719d8a19e649ccd236883dddbe445fc114a`（`gitDirty=false`，候选分支 `feat/hph-b1-int`）｜`imageId=sha256:c1fa8017412a3ae6578ac6c23bff750031413c40cabc248200b0a65d749f34d0`（`project-lucy:hph-b1-f83fa719`，host-native `linux/arm64`） |
| 隔离栈与端点 | Compose 项目 `lucy-hph-b1`（`split + WAL`，Lucy `2 CPU / 4 GiB`）；WebUI `http://127.0.0.1:55195`；MCP `http://127.0.0.1:57895/mcp`；MySQL `127.0.0.1:53395`（原 `compose-lucy-1` 与 `project-lucy:debug-main` 未触碰） |
| 覆盖批次 | **B1 全 6 项**（`HPH-01`、`HPH-02`、`HPH-03`、`HPH-04`、`HPH-11`、`HPH-12`）＋ **`HPH-R0`** ＋ **Day-0 对照 `HWS-01`、`HWS-03`**；B2–B4（`HPH-05`–`HPH-10`）未确权未开工，记 **NOT RUN** |
| 伴随哨兵 | B1 各用例（`HPH-01`/`HPH-03`/`HPH-04`/`HPH-11`/`HWS-03`）`stability-sentinel --mode=gate` 退出码均为 **`0`（PASS）**；写前基线 `HWS-01` 退出码 `1`（诚实暴露未做 B2 `D171-07` 前 2,800 表写峰值 612.25 MiB） |
| 关联 MIP | [UAT-SUITE-MCP-INQUIRY-PERF](../../../mcp-inquiry-performance/suite.md)（各用例同窗真实纯 MCP `lucy_query` 事实行校验通过） |
| 总判定 | **NOT PASS**（**B1 已覆盖分项全绿：`HPH-R0` + `HPH-01/02/03/04/11/12` + `HWS-03` = 8/8 PASS**；写前基线 `HWS-01` 诚实记 **FAIL** 待 B2 `T5` 闭环；B2–B4 六项 `HPH-05`–`HPH-10` **NOT RUN**。≠ 功能合同收口；≠ UAT PASS；≠ 可上线） |

---

## 1. 环境预检与 `HPH-R0` 水位核验

- **容器与进程拓扑**：`lucy-hph-b1-lucy-1` Docker 状态 `healthy`；`lucy-supervisor` 下 `control`、`mcp`、`write` 三子平面在线；容器内与宿主机候选树 4 个核心服务端改动文件 SHA-256 逐一核对一致。
- **规模水位（`target-3m`）**：[`evidence/scale-baseline.log`](evidence/scale-baseline.log) `check-uat-scale-baseline.mjs --profile target-3m` 退出码 **`0`**（12 连接、`live-tables=3000`、`enabled-tables=2800`、502 Agents、11 Roles、504 Tokens、审计与追踪百万级水位达标）。
- **纯 MCP 预检**：[`evidence/r0-mcp-probe.json`](evidence/r0-mcp-probe.json) 真实无 Cookie Bearer Token 直连 `http://127.0.0.1:57895/mcp` 执行 `lucy_query`（`SUM(t_00001.c1)`）返回 `200` 及预期事实值 `10000`；伪造 Token 返回 `401`。
- **跨规格记录（供后续治理参考）**：`scale-baseline §1.3` 要求 `trace_events + evidence_events >= 550,000`，而 `webui/server/trace/evidence.ts` 的 `TRACE_MAX_ROWS = 500,000` 会在下一次保留裁剪将合并行数裁回 `500,000`。本次先在 `>= 550,000` 下通过 `HPH-R0`，随后在 `<= 500,000`（`499,991`）下执行 `HPH-12` 以排除裁剪耦合。

---

## 2. WebUI 计时索引（真实前台 Chrome `158.0.8127.108` · `1920×1080`）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 | 截图证据 |
|---|---|---:|---:|---|
| `HPH-01` 504 网关 HTML 注入 → 失败横幅＋「重试」可见 | 前台 | `401 ms`（导航起 `1,629 ms`） | 故障注入即时响应 | [`hph01-arm-a1-504-alert.png`](evidence/hph01-arm-a1-504-alert.png) |
| `HPH-01` 503 网关 HTML 注入 → 失败横幅＋「重试」可见 | 前台 | `149 ms` | 故障注入即时响应 | — |
| `HPH-01` 点击「重试」→ 恢复正常态 | 前台 | `65 ms`（警告横幅消失） | `preview-row-policy`: `1,684 ms`；`templates/batch`: `2,304 ms` | [`hph01-arm-a1-recovered.png`](evidence/hph01-arm-a1-recovered.png) |
| `HPH-01` 正常网络打开宽角色行级策略页 | 前台 | `5,129 ms` | 单次 `preview-row-policy` + 单次 `templates/batch` | [`hph01-arm-b-normal.png`](evidence/hph01-arm-b-normal.png) |
| `HWS-03` 220 表宽角色切换「行级策略」Tab 可见（5s 零重 POST） | 前台 | `52 ms` | `0 ms`（5.2s 静默期重 POST = `0`） | — |
| `HWS-03` 单表检索 `t_00001` | 前台 | `1,568 ms` | `1,547.66 ms` | [`hws03-single-table-search.png`](evidence/hws03-single-table-search.png) |
| `HPH-12` 85 次暖预览＋严格复算保存后重开 `uat_role_wrc_200` 行级策略面板 | 前台 | `4,859 ms` | — | [`hph12-reopen.png`](evidence/hph12-reopen.png) |
| `HWS-01`（B2 前对照）2,800 表角色打开可编辑／点保存出复核抽屉／确认完成 | 前台 | `2,437 ms` / `3,003 ms` / `9,067 ms` | `preview` `200` + `PATCH` `200` | [`hws01-review-drawer.png`](evidence/hws01-review-drawer.png)、[`hws01-saved.png`](evidence/hws01-saved.png) |

---

## 3. 用例结果明细

| 用例 | 水位 / 资源档 | 结果 | 约束生效臂 | 合法单用户臂 | 关键观测 |
|---|---|---|---|---|---|
| `HPH-R0` | `target-3m` · `2C/4Gi` | **PASS** | 伪造 Token `401` | 纯 MCP `lucy_query` `200`（`total_c1=10000`） | `check:target-3m` exit=`0`；`gitSha=f83fa719`；`gitDirty=false` |
| `HPH-01`（`SC-01`） | `target-3m` · `2C/4Gi` | **PASS** | 504/503 HTML 下 `preview-row-policy` 与 `templates/batch` 3.2s 等待期内均只发 **1** 次（零自动重试）；`401 ms`/`149 ms` 内出现 `role="alert"` 与「重试」按钮；点「重试」恰多发 **+1** 次（总计 `2` 次）并恢复 | 正常网络各发 **1** 次一次成功，无错误横幅；同窗纯 MCP `200`（`4,378 ms`） | 伴随哨兵 exit=`0`（`maxP99=282.59 ms`，无连续 3 轮违例） |
| `HPH-02`（`SC-02`） | `target-3m` · `2C/4Gi` | **PASS** | 2,800 表超预算预览在 **`25,449.87 ms`**（`< 60s` 网关超时）返回 **`408 REQUEST_BUDGET_EXCEEDED`**，`application/json`、`Retry-After: 5`、`X-Request-Id: req-9c`、`error.requestId="req-9c"`，零网关 504 | 正常 200 表角色预览 **`200`**（`1,381.82 ms`）；同窗纯 MCP `200`（`2,767 ms`） | 请求预算硬截止闭环，不触发外层网关 60s 504 |
| `HPH-03`（`SC-03` + H-C） | `target-3m` · `2C/4Gi` | **PASS** | **臂 A/B**：220 表宽角色 12 并发不同候选请求返回 **`6 × 200` + `6 × 429 WORKLOAD_CAPACITY_BUSY`**（均带 `Retry-After: 1`，零非预期状态码），同窗列表轮询 `DISPLAY_SNAPSHOT_BUSY` `503 = 0`。**臂 C（H-C）**：置位暂停标记时 `GET roles`、`POST preview-row-policy`、`POST templates/batch`、`PATCH dryRun` 全返回 `429`+`Retry-After: 1`，而 `livez`/`readyz`/`health`/`login`/纯 MCP 全 `200` | 单用户串行 3 次预览全 **`200`**（`629.5` / `639.2` / `691.4 ms`，零 `429`）；清除暂停标记后 4 类治理读写全恢复 `200`；同窗纯 MCP `200` | 伴随哨兵 exit=`0`（`maxP99=205.39 ms <= 250 ms`，`maxLoop=382.21 ms`） |
| `HPH-04`（`SC-04`） | `target-3m` · `2C/4Gi` | **PASS** | 同一操作者对 `uat_role_wrc_200` 同候选发 5 并发预览：全部 `200`，完成时间极差仅 **`1.18 ms`**（`2,036.82`–`2,038.00 ms`），且签发 **5 个互异 `previewProof`**；跨操作者（`uat_hph_admin2`）同载荷独立执行不合并（`200`，`3,272.61 ms`，独立 `previewProof`） | 不同候选键请求独立计算返回 `200`（`2,154.12 ms`）；同窗纯 MCP `200`（`3,824 ms`） | 伴随哨兵 exit=`0`（`maxP99=241.83 ms <= 250 ms`） |
| `HPH-11`（`SC-11`） | `target-3m` · `2C/4Gi` | **PASS** | 清空 `inferred_rebuild_state`（500 行）触发百万行审计冷补算，全程伴随哨兵监控直至 **`500 / 500` 用户 `complete`**（耗时 `112,175 ms`） | 同窗纯 MCP `lucy_query` `200`（`3,427 ms`，返回事实行 `10000`）；`readyz` 56/56 采样 **100% `200`** | 伴随哨兵 exit=`0`（**`maxObservedP99Ms=168.56 ms <= 250 ms`**，`maxLoop=347.08 ms`）；`REQ-030-059` 在 0.40 复测通过，无需另开代码修复 |
| `HPH-12`（`SC-12` + H-B） | `target-3m` · `2C/4Gi` | **PASS** | 归因报告见 [`evidence/hph-t4-rss-diagnosis.md`](evidence/hph-t4-rss-diagnosis.md)；固定追踪行 `499,991 <= 500,000`，对 `uat_role_wrc_200`（200 表 × 20 Agent）执行 85 次暖预览（`85/85` `200`，主进程 RSS `525.19 -> 522.96 MiB`）→ 空闲 → 严格复算 `PATCH`（去 `previewProof`）`200`（`3,802.36 ms`）→ 5s 静默窗：**写窗及写后 5s 静默窗内 helper 子进程启动次数 = `0/39`**；`>= 450 MiB` 区间 335 个采样中仅出现 1 次 `MAX_DEFERRED_TICKS=2` 防饿死兜底（7 个 150ms 采样 ≈ 1.05s） | 随后前台 Chrome 重开 `/admin/roles/uat_role_wrc_200` 行级策略面板一次成功（`4,859 ms`）；全程控制面 **`PID 242 -> 242`（零进程替换）**，峰值主进程 RSS `535.33 MiB`、进程树总峰值 `618.93 MiB < 640 MiB`；同窗纯 MCP `200`（`2,770 ms`） | H-B 写尾 5s 静默窗与 450 MiB 软门控闭环验证通过 |
| `HWS-03`（`REQ-0202` 对照） | `target-3m` · `2C/4Gi` | **PASS** | 220 表角色切「行级策略」Tab `52 ms` 可见、5s 静默期重 POST = `0`；禁用 Agent 后长连 SSE **`0 ms`（`<= 2s`）** 切断，后续握手 **`403`** | 单表检索 `t_00001` API `1,547.66 ms < 2s`；Public MCP SSE 保活 **`38,485 ms > 35s`** 不断连 | 伴随哨兵 exit=`0`（`maxP99=73.14 ms`） |
| `HWS-01`（`REQ-0202` 写前对照） | `target-3m` · `2C/4Gi` | **FAIL**（B2 前预期基线） | H-C 在写窗 RSS 越过 `576 MiB`（树峰值 **`612.25 MiB`**）时生效：列表轮询 `11/43` 次返回受控 `429`（`busy503Count = 0`），阻止继续叠加冲破 `640 MiB` 硬替换线（**`PID 237 -> 237` 零进程替换**） | 前台 Chrome 完成 2,800 表角色保存 `200`，同窗纯 MCP `200`（`2,857 ms`），但写路径仍 4 次全量读取权威配置致峰值 `612.25 MiB >= 576 MiB` 且 `maxEventLoop = 1,261.44 ms > 1,000 ms` | **直接实证 B2 `T5`（`D171-07` 写路径单次读取）的必要性**，待 B2 确权落地后复跑闭环 |
| `HPH-05`–`HPH-10` | — | **NOT RUN** | — | — | 归属 B2（`HPH-07`/`08`）、B3（`HPH-06`/`09`）、B4（`HPH-05`/`10` 数据门控），按逐批确权治理尚未开工 |
