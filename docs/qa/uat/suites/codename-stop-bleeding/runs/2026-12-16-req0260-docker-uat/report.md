# REQ-0260 候选 Docker 正式 UAT 跑次报告

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-16 |
| 套件 | `UAT-SUITE-CODENAME-STOP-BLEEDING`（[suite](../../suite.md)） |
| 范围 | `REQ-0260`（Spec `docs/specs/lucy-20261212-codename-stop-bleeding-spec.md`，SC-01–SC-08） |
| 工作树／分支 | `/Users/zhangxingchen/Projects/project-lucy/.worktrees/feat-req0260`；`feat/v043-req0260-codename-stop-bleeding`（未切分支，未改 Spec／总账） |
| 候选提交 | `d509b3d1297128a7ee1b8000f9165eb0337116a0`（已 rebase 到 `origin/main c9b83c16`） |
| 候选镜像 | `project-lucy:req0260-uat-d509b3d1` |
| 镜像摘要 | Image ID `sha256:af9c964a06147e66873da0ba9797ef57bf1104af2a1012605320b3b8b9e132cf`；RepoDigest `project-lucy@sha256:af9c964a06147e66873da0ba9797ef57bf1104af2a1012605320b3b8b9e132cf`；`linux/arm64`；创建 `2026-12-16T21:18:25+08:00` |
| 运行时核对 | `/api/health`：`gitSha=d509b3d1297128a7ee1b8000f9165eb0337116a0`、`gitDirty=false`、`lucyVersion=0.43.0`；容器 `/app/BUILD_REVISION` 同 SHA；`/api/readyz` 200（`status=degraded` 仅因 `ktxRuntime.status=missing, detail=not_cached`；`policy.healthy=true`） |
| Compose／端口 | 项目名 `lucy-req0260-uat`；WebUI `http://127.0.0.1:55276`，MCP `http://127.0.0.1:57981/mcp`，MySQL `127.0.0.1:53206` |
| 环境档位 | `lean`；本次隔离项目新建 named volume `lucy-req0260-uat_lucy-demo-data`，未重灌 `target-3m`／`target-10k`，未复用其它项目栈 |
| `mip` 判定 | `mip exempt`（依据与边界见 §4） |
| 清理 | **PASS**（`branding.yaml` 已移除、测试夹具已清除、`docker compose ... down` 无 `-v`、`docker ps -a` 0 残留、named volume 保留） |
| 最终判定 | **FAIL**（严格按跑次全部断言口径：SC-01/03/04/06/07/08 与清理通过；SC-02/SC-05 的 REQ-0260 定义面通过，但超集浏览器断言 2/307 失败，详见 §3、§8、§9；等待审阅裁定是否按 REQ-0261 边界改判或转入修复） |

> 本报告只落盘跑次与结论，**不**将 Spec／总账状态改为 S5，也不改任何 Spec／Plan／INDEX 文档。

## 1. 执行摘要

| 组 | 用例／SC | 结果 | 关键证据 |
|---|---|---|---|
| A 工程门禁 | A01 · SC-01 | PASS | `lint:codename-freeze` exit 0；`lint:codename-freeze:test` 6/6；临时副本负控 14/14 符合预期（[a01-negative-control-result.json](evidence/a01-negative-control-result.json)） |
| A 工程门禁 | A03 · SC-03 | PASS | Proxy 单测（`mcp-proxy-instructions`、`mcp-proxy-smoke` 等）纳入 9 文件 193 tests 全通过；真实 `/mcp` 复核见 C04 |
| A 工程门禁 | A08 · SC-08 | PASS | `lint:spec-docs` exit 0（仅既有 `arch-align` 告警）；`lint:terminology` 1426 files passed；`lint:ia-boundary` passed |
| B Help 品牌 | B02 · SC-02 | **FAIL（2 条超集断言）** | 305/307 assertions pass；`/help` 页头、`/api/help/*`、无 `Project Lucy` 全通过；2 条失败为 `unreadable` 态页面 body 侧栏仍显示自定义品牌（见 §3） |
| B Help 品牌 | B05 · SC-05 | **FAIL（同源 2 条）** | 6 态三分支、页头标题、机器导语、正文 H1 全通过；失败同 `state.unreadable.*.browser.noStaleBrand`（见 §3） |
| C 纯 MCP | C04 · SC-04 | PASS | flag=1 22/22、flag=0 22/22；真实 `/mcp` 查数与独立 SQL 真值一致（[c04-mcp-flag1.json](evidence/c04-mcp-flag1.json)、[c04-mcp-flag0.json](evidence/c04-mcp-flag0.json)） |
| C 纯 MCP | C06 · SC-06 | PASS | flag=1 有认证指标 33/33；flag=0 有认证指标 15/15；flag=1 零认证指标 15/15；相关单测 4 文件 31 tests 全通过（[c06-metrics-flag1.json](evidence/c06-metrics-flag1.json)、[c06-metrics-flag0.json](evidence/c06-metrics-flag0.json)、[c06-metrics-nocert.json](evidence/c06-metrics-nocert.json)） |
| D 接入包 CLI | D07 · SC-07 | PASS | 隔离 `HOME`/`CODEX_HOME` 51/51 断言通过（[d07-connect-cli.json](evidence/d07-connect-cli.json)） |
| 清理 | Step 4 | PASS | `branding.yaml` 不可见、指标 0、测试 Agent/Role 已删、`docker compose ... down` 完成、`docker ps -a` 0 行、volume 保留 |

## 2. 构建、首轮与总墙钟分列计时

| 段 | 起点 → 终点（本地时间 +08:00） | 实耗 | 说明 |
|---|---|---:|---|
| 候选镜像构建 | 约 21:14:50 → 21:20:21 | **331 s（5m31s）** | `docker compose ... build lucy` exit 0（`/tmp/req0260-uat-logs/build-timing.txt`：`BUILD_EXIT=0 DURATION_S=331`）；`LUCY_GIT_SHA=d509b3d1...`、`LUCY_GIT_DIRTY=0`、`NPM_REGISTRY/UV/GOPROXY` 镜像源 |
| 拉起隔离栈 | 构建后 → 21:20:50 | **15 s** | `up -d --no-build` exit 0；`/api/readyz` 200（2 次轮询后）；`/api/health` 200；MySQL healthy |
| **首轮（Day-0）** | 21:20:50（readyz 200）→ 21:28:16（B02/B05 证据落盘） | **7m26s（446 s）** | 覆盖 C04 flag=1（证据落盘 21:22:28）与 B02/B05 匿名+登录 18 次前台页面加载；落在 5–10 分钟目标内 |
| Step 3 补齐 | 21:28:16 → 21:36:39（边界探针落盘） | **8m23s（503 s）** | D07 重跑 21:31:28、C06 flag=1 21:34:44、flag=0 21:35:20、无认证指标 21:35:52、unreadable 探针 21:36:39 |
| 清理 | 至 21:37:36（`down.log` 落盘） | 约 **1m** | 删除夹具、确认 `branding.yaml` absent、compose down、检查残留与卷 |
| **总墙钟（执行）** | 21:11:30（Step 0 vitest 开始）→ 21:37:36（清理完成） | **约 26m06s（1566 s）** | 含 Step 0 宿主门禁、构建、首轮、Step 3、清理；报告撰写不计入 |

构建与功能验证耗时独立记录；首轮与 Step 3 耗时来自证据 JSON 的 `at`／落盘时间戳。

## 3. B02 + B05（SC-02 / SC-05）——前台浏览器 1920×1080 与 API 分列

### 3.1 执行方式

- 浏览器：真实前台 Chrome（Playwright `chromium.launch({ channel: "chrome", headless: false })`，视口 1920×1080），匿名与登录（管理员登录态）两个独立上下文；每次页面加载等待 `[data-testid=page-header] h1` 与 `[data-testid=help-content] .pl-help-article-wrap, .pl-help-search-results` 首个可见，等价 `primaryReady` 里程碑计时。
- 品牌文件写入容器内正确路径 `/data/lucy/webui/config/branding.yaml`（内容卷 `LUCY_CONTENT_ROOT=/data/lucy/config` 之外的 `webui/config` ROOT_PREFIX；非 `/data/lucy/config/webui`）。
- 6 态三分支顺序（9 个状态节点）：
  1. `missing-initial` → `valid_override` → `corrupted` → `recovered-after-refresh-restore-valid_override`；
  2. `unreadable`（`chmod 000`）→ `recovered-after-refresh-restore-valid_empty`；
  3. `valid_override-again` → `missing` → `valid_empty`。
- 原始证据：[b02-b05-help-branding.json](evidence/b02-b05-help-branding.json)（307 assertions：305 pass / 2 fail），截图 [browser-01](evidence/browser-01-missing-anonymous.png) 至 [browser-18](evidence/browser-18-valid_empty-authenticated.png)（18 张，1920×1080）。

### 3.2 断言结果

- `/help` 页头标题逐态符合：
  - `missing` / `valid_empty` → `Lucy WebUI · 系统使用与运维手册`；
  - `valid_override` → `星河数据门户 · 系统使用与运维手册`；
  - `corrupted` / `unreadable` → 中性 `系统使用与运维手册`；
  - `recovered_after_refresh` → 立即恢复对应 `valid_override`／默认标题。
- 页头无重复副标题、无 `.pl-btn--primary`（0 个）、页头动作仅 `llms.txt` 与 `返回系统概览`；导航链接 22 条；代码块 `translate` 防御 0 未防御；各态 DOM 无 `Project Lucy` 命中（`plHits=[]`）。
- 手册正文 H1 在所有状态均为 `# 系统使用与运维手册`；`/api/help/{nav,handbook,llms.txt,llms-full.txt,search?q=total_sales,pages/quick-start.md}` 逐态全部 HTTP 200，无 `Project Lucy`，搜索 2 条结果。
- E1–E7 交互：
  - E1：`h1` 为自定义标题、`navLinkCount=22`、`actions=["llms.txt","返回系统概览"]`、`primaryButtons=0`；
  - E4：零结果文案 `未找到与「zzzz-no-such-term-0260」相关的手册内容。`，唯一按钮「清除搜索」点击后文章恢复可见；
  - E5：搜索 `total_sales` 返回 2 条，点击跳转 `/help/system-overview?section=mcp-technical-journey`，文章「系统概述与架构拓扑」；章节切换「快速上手」→ `/help/quick-start`；
  - E3：登录态未知章节 `/help/unknown-chapter-req0260` 显示错误文案 `文档内容加载失败：Help page "unknown-chapter-req0260" was not found`，仅「重试」按钮；无专门「返回手册首页」按钮，但左侧持久侧栏可点回 `/help/faq-quick-reference`（`returnBySidebar=true, returnArticle=常见问题速查`）——**观察项 OBS-03**；
  - E6：匿名 `/help` 可达且标题正确；匿名点击侧栏章节会跳转 `/login`（`isPublicUiPath` 仅匹配精确 `/help`，`origin/main` 既有行为，commit `6bdf62c3`，不在本候选 diff）——**观察项 OBS-02**。

### 3.3 浏览器与 API 分列计时（ms）

浏览器耗时 = 匿名/登录前台页面导航至页头 h1 与手册内容就绪；API 耗时 = 同状态窗口内直接请求对应 `/api/help/*` 端点。二者独立记录，未用 API 耗时替代前台体感。

| 状态（kind） | 匿名浏览器 navMs | 登录浏览器 navMs | API nav | API handbook | API llms.txt | API llms-full.txt | API search | API page-md |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `missing-initial` (missing) | 197.79 | 221.82 | 30.76 | 8.76 | 5.34 | 6.85 | 8.35 | 5.04 |
| `valid_override` (valid_override) | 150.42 | 153.31 | 11.80 | 4.94 | 4.49 | 5.21 | 3.60 | 2.03 |
| `corrupted` (corrupted) | 864.26 | 858.35 | 7.68 | 5.44 | 2.76 | 2.43 | 2.33 | 2.65 |
| `recovered-after-refresh-restore-valid_override` | 125.42 | 119.04 | 7.29 | 4.97 | 1.73 | 3.06 | 3.41 | 6.24 |
| `unreadable` (unreadable) | 129.66 | 202.06 | 6.74 | 5.58 | 2.86 | 3.47 | 2.20 | 1.12 |
| `recovered-after-refresh-restore-valid_empty` | 167.95 | 193.95 | 14.30 | 15.64 | 6.29 | 9.81 | 7.88 | 6.68 |
| `valid_override-again` (valid_override) | 123.40 | 151.25 | 6.49 | 5.80 | 2.23 | 3.24 | 4.58 | 3.25 |
| `missing` (missing) | 134.81 | 161.49 | 21.03 | 12.26 | 5.93 | 5.17 | 6.93 | 2.70 |
| `valid_empty` (valid_empty) | 164.03 | 137.81 | 5.82 | 7.80 | 3.02 | 4.32 | 3.72 | 2.71 |

> `corrupted` 两次浏览器加载耗时约 0.86s，其余状态多数 0.12–0.22s；该值与同状态 API 个位数毫秒分列保留，未做平均值替代。

### 3.4 2 条失败断言与边界调查（需评审裁定）

失败断言（仅此 2 条，其余 305 条通过）：

- `state.unreadable.anonymous.browser.noStaleBrand`：`bodyHasCustomBrand=true`；
- `state.unreadable.authenticated.browser.noStaleBrand`：`bodyHasCustomBrand=true`。

事实与定位：

- 截图 [browser-09-unreadable-anonymous.png](evidence/browser-09-unreadable-anonymous.png)／[browser-10-unreadable-authenticated.png](evidence/browser-10-unreadable-authenticated.png) 显示：页头 h1 已是中性「系统使用与运维手册」，但左侧栏顶部仍显示「星河数据门户／企业可信数据平台」，即页面 `innerText` 命中自定义品牌。
- 复现探针 [b02-unreadable-stale-cache-probe.json](evidence/b02-unreadable-stale-cache-probe.json)：先写 `valid_override` 预热 `GET /api/branding`，`chmod 000` 后文件 `mtime=1797428199`、`size=84` 均未变（仅 mode 644→0），`GET /api/branding` 仍返回 `productTitle="星河数据门户"`；同窗口 `GET /api/help/nav` 返回 `title="系统使用与运维手册"`，`llms.txt` 首行 `# 系统使用与运维手册`。
- 根因：`webui/server/branding.ts` 的 `loadBrandingConfigCached`（公开 `GET /api/branding` 使用）以 `assertReadable` 路径守卫＋`mtime/size` 判断缓存；`chmod 000` 不改变 `mtime/size`，`statKeyOf` 仍成功，命中旧的 `valid_override` 缓存。`/api/help/*` 改走本候选新增 `readBrandingState`，故页头／机器端点中性。
- 范围核对：`git diff origin/main...HEAD -- webui/server/branding.ts` 只新增 `BrandingReadKind`/`readBrandingState` 等，**未改动** `loadBrandingConfigCached`；该行为是 `origin/main` 既有 `/api/branding` 缓存逻辑（P1-84）。Spec 非目标行明确「全站 6 处白标联动补全」归 `REQ-0261`；cases.md B05 口径写「页头与机器导语」。
- 结论：REQ-0260 定义面的页头标题、`/api/help/*`、手册 H1、6 态恢复均通过；但按本次跑次超集断言（页面 body 不得出现上一自定义品牌）严格口径失败，故 **SC-02／SC-05 不报 PASS**。是否将侧栏 `/api/branding` 旧缓存判定为 REQ-0261 范围豁免、或在本候选补齐 `readBrandingState` 接入 `/api/branding`，留待审阅确认。

## 4. `mip exempt` 判定与依据

- 判定：**`mip exempt`**。
- 依据：本候选变更范围为冻名门禁脚本／基线（`scripts/gates/lint-codename-freeze.mjs`、`webui/config/...`）、MCP 指令与工具描述文案中性化、`/help` 品牌 6 态读取与标题、指标工具名兼容（仅名称/别名/清单/分类，未改执行算法与预算实现）、接入包 CLI 分离（`client-skills/lucy-connect`）。未改问询执行权限热路径、问询预算算法、并发/容量、全局响应提交或数据面执行逻辑；不触发高风险 MIP linked 条件。
- 边界：仍记录真实入口实测耗时（§3 浏览器/API 分列、§5/§6 MCP 调用耗时与真值）；未重跑 REQ-0242 的 500／2000 性能巡检（与 Plan 一致，前例 SC-14 S5 Build 2 已 PASS）。若后续改动扩展到执行算法、预算或全局响应提交，应重新分级并补专项。

## 5. C04（SC-04）——真实 `/mcp` 正负控与纯 MCP 真值对照

环境：`http://127.0.0.1:57981/mcp`；双角色 `uat_full`（`lucy_admin` 角色）与 `uat_limited`（`req0260_limited`，仅授权 `demo-mysql`／`superstore_orders`）；每个会话真实 `initialize`（捕获 `mcp-session-id`）→ `notifications/initialized` → `tools/list` → `tools/call`。

| 检查 | 结果 |
|---|---|
| `initialize` 双会话 | 200；`serverInfo={"name":"ktx","version":"0.16.0"}`；指令标题 `# MCP Gateway Data QA Runtime Instructions`；无 `\bLucy\b`／`Project Lucy` 自称 |
| 指令工具引用 | 100% 属于当次 `tools/list`（`dangling=[]`）；无 `data_*` 悬空名 |
| 可见工具 description | 全量扫描无自称；无 `lucy_metric_*` 被列出（初始无已认证指标时；后续 C06 有认证指标仅列规范名） |
| `uat_full` 工具数 | 18（`connection_list`, `wiki_search`, `wiki_read`, `entity_details`, `dictionary_search`, `discover_data`, `lucy_catalog`, `lucy_read_source`, `lucy_query`, `lucy_explain_query`, `lucy_freshness`, `kx_catalog`, `lucy_skill_search`, `lucy_skill_read`, `lucy_certified_route`, `lucy_report_template`, `lucy_begin_question`, `lucy_continue_question`） |
| `uat_limited` 工具数 | 11（`connection_list`, `wiki_search`, `wiki_read`, `lucy_catalog`, `lucy_read_source`, `lucy_query`, `lucy_explain_query`, `lucy_skill_search`, `lucy_skill_read`, `lucy_begin_question`, `lucy_continue_question`） |
| `lucy_catalog` | full 见 3 表（`superstore_orders`, `superstore_people`, `superstore_returns`）；limited 仅见 `superstore_orders` |
| `lucy_read_source` | `{connectionId:"demo-mysql", sourceName:"superstore_orders"}` 两角色成功；返回 YAML 含 `total_sales`（5589 chars） |
| `lucy_query` 合法表 | 两角色均返回 `headers=["total_sales","order_count"]`、`rows=[["1459476.0953",1000]]`；SQL `SELECT SUM(superstore_orders.sales) AS total_sales, COUNT(DISTINCT superstore_orders.order_id) AS order_count FROM dataforai.superstore_orders AS superstore_orders LIMIT 100` |
| 独立 SQL 真值 | `SELECT SUM(sales), COUNT(DISTINCT order_id), COUNT(*) FROM superstore_orders WHERE is_deleted = 0` → `1459476.0953 / 1000 / 1000`；与 MCP 结果一致 |
| 禁表拒绝 `superstore_returns.total_sales` | full：`isError=true` 且无数据（通用错误文案「本次问询未能完成，失败原因尚未确认」，**观察项 OBS-04**）；limited：`isError=true`，`data.reason="table_forbidden"`，文案明确无权限（可用连接 `demo-mysql`／可用来源 `superstore_orders`），无数据 |
| 开关=0 | 容器以 `LUCY_METRICS_MCP_ENABLED=0` 重建（`printenv` 核对 0），双角色 `initialize`/`tools/list` 仍 22/22 通过；指令与工具集无指标名、无悬空引用 |

C04 证据与耗时：

| 证据 | flag | 断言 | 初始化 ms（full/limited） | tools/list ms（full/limited） | 真实查数 ms（full/limited） |
|---|---|---:|---:|---:|---:|
| [c04-mcp-flag1.json](evidence/c04-mcp-flag1.json) | 1 | 22/22 PASS | 43.54 / 21.17 | 27.35 / 30.43 | 391.90 / 337.25 |
| [c04-mcp-flag0.json](evidence/c04-mcp-flag0.json) | 0 | 22/22 PASS | 48.34 / 13.44 | 21.76 / 12.97 | 1570.14 / 285.27 |

MCP 计时表（`mip exempt`，仅记录候选真实入口耗时；未跑基线对照）：

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| initialize | `uat_full` flag=1 | 不适用（`mip exempt`） | 43.54 ms |
| initialize | `uat_limited` flag=1 | 不适用（`mip exempt`） | 21.17 ms |
| tools/list | `uat_full` flag=1 | 不适用（`mip exempt`） | 27.35 ms |
| tools/list | `uat_limited` flag=1 | 不适用（`mip exempt`） | 30.43 ms |
| lucy_catalog → read_source → lucy_query | `uat_full` flag=1 | 不适用（`mip exempt`） | catalog 13.53 ms / read 25.19 ms / query 391.90 ms |
| lucy_catalog → read_source → lucy_query | `uat_limited` flag=1 | 不适用（`mip exempt`） | catalog 17.56 ms / read 34.02 ms / query 337.25 ms |

## 6. C06（SC-06）——指标规范名、旧别名与 ACL／轻元数据

夹具（通过管理员 `POST /api/metrics` 创建，仅存于隔离栈；验证后已删除）：`req0260.orders_total`（certified，绑 `superstore_orders.total_sales`）、`req0260.returns_total`（certified，绑 `superstore_returns.total_sales`，仅全权限可读）、`req0260.dict_only`（certified，unbound）、`req0260.draft_hidden`（draft，不应可见）。

- **flag=1 ＋ 已认证指标（33/33 PASS）**，[c06-metrics-flag1.json](evidence/c06-metrics-flag1.json)：
  - `tools/list`：full 20 个、limited 13 个；两者均含 `metric_search`、`metric_get`，均**不**列 `lucy_metric_search`、`lucy_metric_read`；
  - 运行时指令不含 `lucy_metric_*`，工具引用 100% 属于当次可见集；
  - `metric_search {query:"REQ0260MCP词"}` 与 `lucy_metric_search` 返回完全一致：full 见 3 个已认证指标（`orders_total`/`returns_total`/`dict_only`，无 draft）；limited 仅见 `orders_total` + `dict_only`（无 `returns_total`、无 draft）；
  - `metric_get` 与 `lucy_metric_read` 一致：两角色查 `orders_total` 成功；full 查 `returns_total` 成功；limited 查 `returns_total` 返回 `isError=true`、`error="metric_not_found"` 且零侧信道（文案不含 `returns_total`/`superstore_returns`），规范名与别名载荷一致（仅 traceId 不同，已归一化比较）；
  - 轻元数据：`metric_search` 返回 705–1134 bytes，无 `sql`/`rows`/`connectionId`；`metric_get` 返回 278–403 bytes，unbound 指标仅业务文本（`id,name,display_name,domain,synonyms,description,governance`），无 binding/sql；`dict_only` unbound 投影无 `binding`；
  - 同源 ACL：limited 搜索/读取 `returns_total` 均被拒；与 C04 limited `lucy_query` 禁表被拒一致。
- **flag=0 ＋ 已认证指标（15/15 PASS）**，[c06-metrics-flag0.json](evidence/c06-metrics-flag0.json)：容器 `LUCY_METRICS_MCP_ENABLED=0`，服务端仍存在 3 条 certified；双角色 `tools/list` 四名（`metric_search`/`metric_get`/`lucy_metric_search`/`lucy_metric_read`）均不可见，运行时指令无四名；直调四名均 `isError=true`、`data.reason="tool_forbidden"`，无数据、无「200 空列表」成功载荷。
- **flag=1 ＋ 零认证指标（15/15 PASS）**，[c06-metrics-nocert.json](evidence/c06-metrics-nocert.json)：删除 4 条夹具（GET `/api/metrics` 为 0 条）后恢复开关=1；双角色 `tools/list` 四名均不可见，指令无四名，直调四名均拒绝（`tool_forbidden`），无空列表。
- **宿主单测**（SC-06 联动清单／分类／预算／未知工具）：`webui/server/__tests__/{question-budget-tiering,metric-mcp-tools,mcp-proxy-acl,codename-freeze-capability-matrix}.test.ts` → 4 files / 31 tests PASS（`/tmp/req0260-uat-logs/vitest-c06.log`）。覆盖 `metric_search`/`metric_get` 及旧别名归入 metadata-tier（不占 `lucy_query` 重查询预算）、ACL 清单、usage classification（browse/prepare）、未知工具拒绝（`tool_unclassified` 清单仅含本身份可见工具），与 Step 0 的 9 文件 193 tests（含 `metric-mcp-tools.test.ts` SC-05–SC-11）叠加。
- 说明：Docker 层实测可见性、别名等价、ACL 与轻元数据载荷；轻元数据预算分桶由上述 Proxy 单测覆盖，未另做 Docker 配额耗尽探针（REQ-0242 SC-14 前例已过，范围见 §4）。

## 7. D07（SC-07）——隔离接入包 CLI

- 方法：使用隔离临时 `HOME` 与 `CODEX_HOME`（复制宿主 `~/.codex/config.toml`，子进程 cwd 为临时目录避免项目 `.codex` 合并）；token 仅写入 0600 临时文件，不打印、不落证据；每个用例比较 `config.toml` 中 `[mcp_servers.*]` 块的 SHA-256 与目录文件摘要，仅记录摘要与名称。
- 证据：[d07-connect-cli.json](evidence/d07-connect-cli.json)，**51/51 PASS**。
- 包与信任锚：`release.json` `packageKind="mcp-client-connect-skill"`；v1 外部 `manifestSha256=2461d9afdd509073d5d039c902abb2de28212083abfc7066dfbe6cc8a0a731c1`（11 files），v2 `manifestSha256=3903a6129b9cdf2e23af8fb4397576e8803daafcb113a930118c8e9dcd8c6f28`；均与 `release.json` 摘要一致。
- 原目录不传参升级：默认 profile `lucy-personal`，`serverName` 保持 `lucy-personal`；升级后 `codex mcp list` 名称集合不变（`computer-use, dataops, lucy, lucy-personal, node_repl, tableau, user-lucy-mj-test`），`[mcp_servers.*]` 注册块与无关登记摘要不变。
- 自定义 `--server-name customer-gateway`：安装 exit 0 且注册 `customer-gateway`，不产生重复登记；升级保持 `customer-gateway`、更新清单摘要至 v2、无关登记不变；`doctor` exit 0、`code=DIAG_REACHABLE`（初始化握手与工具列举成功，`toolCount=18`、`hostVerified=false`、`hostState=reload_pending`，未伪造宿主已接通）；精确移除先 `uninstall`（Skill 目录删除、连接保留）再 `uninstall --remove-connection`（连接移除、profile 清空、无关登记不变）。
- 负控全部拒绝且状态守恒：
  - 错误外部摘要 → exit 1 `PACKAGE_TRUST_DIGEST_MISMATCH`，无 Skill 目录、配置未变、无 profile/state；
  - 错误 `packageKind` → exit 1 `PACKAGE_METADATA_INVALID`，配置未变、无 profile/state；
  - 非所属非空目录（含哨兵文件）→ exit 1 `SKILL_CONFLICT`，哨兵摘要与目录文件未变、配置与注册名称未变、无 profile 落盘（runtime 缓存在复制冲突前物化，无 profile persisted，已记录）。
- 脚本自检说明：首次脚本比较 `codex mcp list --json` 整条 entry（`node_repl.transport` 等非稳定字段导致摘要抖动）、误将 `uninstall --remove-connection` 单步当两步移除、并对 foreign-dir 负控做了过强无 runtime 缓存断言，导致旧版 40/48；已修正比较口径为 `config.toml` `[mcp_servers.*]` 块摘要＋两步移除＋负控只断言无 profile/配置不变，正式重跑 51/51。两轮隔离临时目录已回收（`mavis-trash`）。

## 8. SC-01 / SC-03 / SC-08 宿主侧证据

- **SC-01（A01）**：
  - `npm run lint:codename-freeze` → exit 0，`codename-freeze: pass`（干净基线自证明零自触发）；
  - `npm run lint:codename-freeze:test` → 6/6 pass；
  - A01 临时副本负控 14 项全部符合预期（[a01-negative-control-result.json](evidence/a01-negative-control-result.json)，`failures=0`）：clean copy（0）；新增 `lucy_foo`（R-FREEZE-02, exit 1）；新增 call-only alias `lucy_foo_alias`（R-FREEZE-02）；新头 `X-Lucy-Foo`（R-FREEZE-03）；yaml 顶层协议键 `lucy_foo_version`（R-FREEZE-03）；`lucy-foo://`（R-FREEZE-04）；`scripts/` 非受控路径 `Project Lucy`（R-FREEZE-01）；`docs/SYSTEM_HANDBOOK.md`（R-FREEZE-01）；受控排除路径自身豁免（0）；基线膨胀 `lucy_new_tool`（R-FREEZE-BASE）；基线重命名换项（R-FREEZE-BASE+R-FREEZE-02）；僵尸 header `x-lucy-ipc-error`（R-FREEZE-STALE）；仅注释不误伤（0）；坏 baseRef（R-FREEZE-BASE）。临时副本已清理；
  - 能力矩阵单测：`codename-freeze-capability-matrix.test.ts` 纳入 9 文件 193 tests 通过（受限子集/全矩阵并集对齐基线，调用别名不列出）。
- **SC-03（A03）**：Proxy 指令单测 `mcp-proxy-instructions.test.ts`、`mcp-proxy-smoke.test.ts` 等 9 文件 193 tests PASS（`/tmp/req0260-uat-logs/vitest.log`），覆盖完整动态、1 秒截止、integration 极简、角色加载失败分支的标题／正文／描述无代号自称且保留协议标识；运行态复核见 §5（指令标题、`serverInfo=ktx`、工具描述扫描）。
- **SC-08（A08）**：工作树内 `npm run lint:spec-docs && npm run lint:terminology && npm run lint:ia-boundary` 全部 exit 0（`lint:spec-docs` 仅既有 `arch-align` 告警；`lint:terminology` 1426 files passed；`lint:ia-boundary` passed）。
- 另：`client-skills/lucy-connect` 三份 Node 测试（`cli.test.mjs`, `cli-bridge.test.mjs`, `package.test.mjs`）30/30 pass（`/tmp/req0260-uat-logs/connect-test.log`）。

## 9. 观察项与边界（不静默判 PASS）

| 编号 | 观察 | 处置 |
|---|---|---|
| OBS-01 | `unreadable` 态 `/help` 页头/机器端点中性，但侧栏经 `/api/branding` 仍显示上一 `valid_override` 品牌（2 条超集断言失败） | 阻塞 SC-02/SC-05 严格通过判定；根因 `loadBrandingConfigCached` 仅校验 mtime/size，为 `origin/main` 既有逻辑且候选 diff 未改；待评审裁定归 REQ-0261 还是补修 |
| OBS-02 | 匿名 `/help` 点击侧栏章节跳转 `/login`（`isPublicUiPath` 仅精确 `/help`） | `origin/main` 既有行为（commit `6bdf62c3`），不在候选 diff；已记录，不阻断 B02 匿名可达要求 |
| OBS-03 | E3 未知章节错误面板仅「重试」按钮，无显式「返回手册首页」按钮；侧栏可返回（22 links，`returnBySidebar=true`） | 作为 UI 入口形态观察项，是否需补显式按钮待评审 |
| OBS-04 | `uat_full` 查禁表返回通用「失败原因尚未确认」文案（仍 `isError=true` 且无数据）；limited 返回明确 `table_forbidden` 文案 | 安全行为正确（拒绝且无数据）；文案一致性观察项 |
| OBS-05 | `/api/readyz` 为 `status=degraded`（`ktxRuntime.status=missing, detail=not_cached`），`policy.healthy=true` | demo lean 栈未缓存 ktx runtime；`/api/help`、MCP、查数均正常；非阻塞环境观察 |

## 10. 清理确认

| 项 | 结果 |
|---|---|
| 临时品牌配置 `/data/lucy/webui/config/branding.yaml` | `branding_absent`（已移除；交互段写入的 `valid_override` 与探针写入均已清理） |
| 指标夹具 | 4 条（`orders_total`/`returns_total`/`dict_only`/`draft_hidden`）DELETE 均 200；GET `/api/metrics` 剩余 0 条；`/data/lucy/metrics` 无残留文件 |
| 角色／Agent 夹具 | `DELETE /api/admin/agents/uat_full` → 200 `true`；`DELETE /api/admin/agents/uat_limited` → 200 `true`；`DELETE /api/admin/roles/req0260_limited` → 200 `true`；复核 agents/roles 响应不再含夹具名 |
| Compose 收尾 | `docker compose -f deploy/compose/docker-compose.demo.yml -f /tmp/req0260-uat-logs/compose-override.yml -p lucy-req0260-uat down` exit 0（未加 `-v`）；network `lucy-req0260-uat_default` 已删 |
| 容器残留 | `docker ps -a --filter name=lucy-req0260-uat` → **0 行** |
| Named volume | `lucy-req0260-uat_lucy-demo-data` 保留 |
| 临时目录 | D07 两个隔离目录 `/private/tmp/req0260-d07-e9HRPT`、`/private/tmp/req0260-d07-lfUSK7` 经 `mavis-trash` 回收；无残留 |
| 凭据 | 仅存 `/tmp/req0260-uat-logs/{admin,fixture}.json`（0600）；未打印、未入仓库证据；报告与证据不含 token／密码 |
| Git 状态 | 工作树仅未跟踪 `docs/qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat/`；未改 Spec／总账／INDEX |

## 11. 结论与待审阅项

- **最终判定：FAIL（严格全断言口径）**。强制清理通过；SC-01、SC-03、SC-04、SC-06、SC-07、SC-08 通过；SC-02／SC-05 的 REQ-0260 明确验收面（`/help` 页头、全部 `/api/help/*`、正文 H1、6 态恢复、匿名/登录可达）通过，但 2 条浏览器超集断言在 `unreadable` 态命中侧栏陈旧自定义品牌而失败，按约定不报 PASS。
- 待审阅裁定：
  1. OBS-01 是否按 Spec 非目标（全站白标联动归 REQ-0261）与 `/api/branding` 既有实现判为范围外观察项，或要求本候选补接 `readBrandingState` 后再报 PASS；
  2. OBS-02/E6 匿名点击侧栏跳 `/login`、OBS-03/E3 无显式返回首页按钮是否需要在后续需求处理；
  3. 未改 Spec 状态／总账为 S5；是否进入 S5 收口由委托人另行确认。
- 本报告未声称验证已通过；以上均为本轮真实命令／浏览器／`/mcp`／CLI 观测结果。
