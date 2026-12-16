# REQ-0260 Build 2 局部复验报告（OBS-01 修复候选 `135ce323`）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-16 |
| 套件 | `UAT-SUITE-CODENAME-STOP-BLEEDING`（[suite](../../suite.md)） |
| 范围 | `REQ-0260`（Spec `docs/specs/lucy-20261212-codename-stop-bleeding-spec.md`）Build 2 局部复验：OBS-01 修复 + 受影响面 B02/B05 + C04 快速回归 |
| 工作树／分支 | `/Users/zhangxingchen/Projects/project-lucy/.worktrees/feat-req0260`；`feat/v043-req0260-codename-stop-bleeding`（未切分支；未改历史首轮目录与 Spec／Plan／总账） |
| 候选提交 | `135ce3238d41010f77d750ab435b315a953c7530`（`fix(branding): invalidate public branding cache on unreadable/corrupted branding.yaml (REQ-0260 OBS-01)`） |
| 候选镜像 | `project-lucy:req0260-uat-135ce323` |
| 镜像摘要 | Image ID `sha256:0435c72c0e750e11f25e2e704d21f574182a4c9d89390ff64ad4560d7e02510c`；RepoDigest `project-lucy@sha256:0435c72c0e750e11f25e2e704d21f574182a4c9d89390ff64ad4560d7e02510c`；`linux/arm64`；创建 `2026-12-16T23:02:13+08:00` |
| 运行时核对 | `/api/health`：`gitSha=135ce3238d41010f77d750ab435b315a953c7530`、`gitDirty=false`、`lucyVersion=0.43.0`；容器 `/api/readyz` 200（`status=degraded` 仅因 `ktxRuntime.status=missing, detail=not_cached`；`policy.healthy=true`，与首轮环境观察一致） |
| Compose／端口 | 项目名 `lucy-req0260-uat`；WebUI `http://127.0.0.1:55276`，MCP `http://127.0.0.1:57981/mcp`，MySQL `127.0.0.1:53206` |
| 环境档位 | `lean`；复用既有 named volume `lucy-req0260-uat_lucy-demo-data`（未重灌）；独立 compose 项目，未复用其它栈 |
| `mip` 判定 | `mip exempt`（本次变更仅 `branding.ts` 缓存校验与对应单测，未触及执行算法／预算／权限热路径／全局响应提交；沿用首轮依据） |
| 清理 | **PASS**（`branding.yaml` absent、夹具已删除、`docker compose ... down` 无 `-v`、`docker ps -a` 0 残留、named volume 保留） |
| 最终判定 | **PASS（本次限定复验范围）**：OBS-01 关闭；B02+B05 307/307；C04 回归 22/22；未重跑项如实标注并关联前序跑次 `d509b3d1` |

> 本报告只落盘 Build 2 复验结果；**不**将 Spec／Plan／总账改为 S5，也不改动首轮跑次目录 `2026-12-16-req0260-docker-uat/`。

## 1. 执行摘要

| 项 | 范围／用例 | 结果 | 关键证据 |
|---|---|---|---|
| 宿主门禁 | `lint:codename-freeze` + `:test` | PASS | `codename-freeze: pass`（exit 0）；`lint:codename-freeze:test` 6/6 pass（2.87 s） |
| 宿主单测 | `branding-read-state.test.ts`、`branding.test.ts`、`help.test.ts` | PASS | 3 files / 59 tests pass（vitest duration 4.68 s），含新增 `loadBrandingConfigCached` unreadable 失效并恢复用例 |
| B02 + B05（SC-02/SC-05） | 真实前台浏览器 1920×1080，匿名+登录，6 态三分支全量 | **PASS 307/307** | [b02-b05-help-branding.json](evidence/b02-b05-help-branding.json)；18 张截图 [browser-01](evidence/browser-01-missing-anonymous.png)–[browser-18](evidence/browser-18-valid_empty-authenticated.png) |
| OBS-01 探针 | `valid_override` 预热后 `chmod 000` | PASS | `GET /api/branding` 立即回退默认 `productTitle="Lucy WebUI"`、`unreadableStale=false`；[b02-unreadable-stale-cache-probe.json](evidence/b02-unreadable-stale-cache-probe.json) |
| C04（SC-04）快速回归 | 纯 MCP initialize / tools/list / catalog→read_source→lucy_query + 禁表拒绝 | PASS 22/22 | `1459476.0953 / 1000` 与独立 SQL 真值一致；无自称、无悬空引用；[c04-mcp-regression.json](evidence/c04-mcp-regression.json) |
| 未重跑项 | A01/A03/A08/C06/D07 | 未重跑（如实注明） | `d509b3d1..135ce323` 产品代码仅改 `webui/server/branding.ts` 与 `webui/server/__tests__/branding-read-state.test.ts`（2 文件）；门禁/Proxy/指标/CLI 未变，首轮 `d509b3d1` 已 PASS，见[首轮报告](../2026-12-16-req0260-docker-uat/report.md) |
| 清理 | Step 4 | PASS | 见 §6 |

## 2. 构建、拉起与分段计时

| 段 | 起点 → 终点（本地时间 +08:00） | 实耗 | 说明 |
|---|---|---:|---|
| 宿主门禁与单测 | 约 22:53:2x → 22:53:44（vitest 结束） | 约 20 s | freeze + freeze:test + 3 文件 59 tests（vitest start `22:53:38`） |
| 构建尝试 1（失败） | 约 22:54:03 → 22:55:05 | 62 s | 误设 `LUCY_GO_DOWNLOAD_BASE=https://goproxy.cn` 作为 Go 归档基址导致 404；`BUILD_EXIT=1`，未产镜像，未改代码 |
| 构建尝试 2（成功） | 约 22:55:33 → 23:03:00 | **447 s** | 修正 `LUCY_GO_DOWNLOAD_BASE=https://dl.google.com/go`；`BUILD_EXIT=0 DURATION_S=447`；`LUCY_GIT_SHA=135ce323...`、`LUCY_GIT_DIRTY=0`；镜像 ID 见元数据 |
| 拉起隔离栈 | 23:03:05 → 23:03:22 | **17 s** | `up -d --no-build` exit 0；readyz 第 4 次轮询 200；`/api/health` 核对 `gitSha`/`gitDirty` |
| B02 + B05 复验 | 23:03:27 → 23:04:05 | **38 s** | 9 状态节点 × 匿名/登录（18 次真实前台页面加载）+ API 分列 + E1–E7 交互 |
| OBS-01 探针 | 23:04:10 | < 1 s | 预热→`chmod 000`→读取 `/api/branding`、`/api/help/nav`、`llms.txt`→清理 |
| C04 快速回归 + 夹具 | 约 23:04:2x → 23:04:37 | 约 15 s | 夹具重建（受限角色新 ID）后 1 轮 `/mcp` 双身份回归 |
| 清理 | 约 23:04:4x → 23:05:38 | 约 1 min | 删除夹具/品牌文件 → `docker compose ... down`（23:05:16→23:05:38，22 s）→ 残留复核 |
| **总墙钟（执行）** | 约 22:53:2x → 23:05:38 | **约 12m10s** | 含失败构建尝试；报告撰写不计入 |

镜像构建与功能验证独立计时；功能段耗时来自命令起止与证据 JSON `at`/日志时间戳。

## 3. B02 + B05（SC-02 / SC-05）复验

### 3.1 结果与断言

- 执行方式与首轮一致：真实前台 Chrome（Playwright `chromium.launch({ channel: "chrome", headless: false })`，1920×1080），匿名/登录（管理员）独立上下文；6 态三分支 9 个状态节点：`missing-initial → valid_override → corrupted → recovered-after-refresh-restore-valid_override → unreadable（chmod 000） → recovered-after-refresh-restore-valid_empty → valid_override-again → missing → valid_empty`。
- 全量断言：**307/307 PASS（failed=[]）**，含上一轮失败的 2 条：
  - `state.unreadable.anonymous.browser.noStaleBrand`：`bodyHasCustomBrand=false` → PASS；
  - `state.unreadable.authenticated.browser.noStaleBrand`：`bodyHasCustomBrand=false` → PASS。
- 其余页面面继续全通过：各态页头标题符合 6 态合同（`missing`/`valid_empty` → `Lucy WebUI · 系统使用与运维手册`；`valid_override` → `星河数据门户 · 系统使用与运维手册`；`corrupted`/`unreadable` → 中性 `系统使用与运维手册`；恢复刷新即回到对应标题）；手册正文 H1 恒为 `# 系统使用与运维手册`；`/api/help/{nav,handbook,llms.txt,llms-full.txt,search?q=total_sales,pages/quick-start.md}` 逐态 200、无 `Project Lucy`、搜索 2 条；互动断言 10/10（E1/E3/E4/E5/E6/E7）；各态 DOM `plHits=[]`、无 `Project Lucy`。
- 截图：18 张 1920×1080，含本次转绿的 [browser-09-unreadable-anonymous.png](evidence/browser-09-unreadable-anonymous.png) 与 [browser-10-unreadable-authenticated.png](evidence/browser-10-unreadable-authenticated.png)（侧栏与页头均无 `星河数据门户` 残留）。

### 3.2 浏览器与 API 分列计时（ms）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 117.65 ms | 5.04 ms |

> 上表取 OBS-01 修复目标态 `unreadable`（`chmod 000`）匿名浏览器导航至页头 h1 与手册内容就绪 `117.65 ms`，同状态窗口 `/api/help/nav` `5.04 ms`。其余状态逐态分列见下表；浏览器耗时与 API 耗时相互独立，未以 API 耗时替代前台体感。

浏览器耗时 = 导航至页头 h1 与手册内容就绪；API 耗时 = 同状态窗口直接请求 `/api/help/*`；未以 API 替代前台体感。

| 状态（kind） | 匿名浏览器 navMs | 登录浏览器 navMs | API nav | API handbook | API llms.txt | API llms-full.txt | API search | API page-md |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `missing-initial` (missing) | 510.44 | 306.58 | 19.45 | 6.09 | 5.31 | 4.84 | 3.33 | 2.20 |
| `valid_override` (valid_override) | 124.76 | 118.77 | 9.42 | 3.76 | 3.37 | 6.91 | 3.38 | 1.97 |
| `corrupted` (corrupted) | 103.49 | 113.68 | 6.93 | 3.14 | 1.13 | 3.06 | 2.18 | 1.01 |
| `recovered-after-refresh-restore-valid_override` | 139.80 | 114.14 | 11.29 | 3.69 | 1.68 | 2.22 | 1.76 | 1.68 |
| `unreadable` (unreadable) | 117.65 | 134.20 | 5.04 | 3.41 | 1.11 | 6.78 | 2.14 | 1.11 |
| `recovered-after-refresh-restore-valid_empty` | 131.36 | 130.33 | 4.38 | 2.36 | 1.40 | 2.51 | 2.53 | 0.82 |
| `valid_override-again` (valid_override) | 108.82 | 144.56 | 6.26 | 24.93 | 3.28 | 2.98 | 2.06 | 1.49 |
| `missing` (missing) | 116.70 | 106.40 | 4.75 | 3.56 | 1.94 | 2.58 | 2.30 | 1.59 |
| `valid_empty` (valid_empty) | 106.28 | 113.62 | 2.53 | 3.50 | 2.81 | 2.28 | 2.21 | 1.43 |

### 3.3 OBS-01 `unreadable` 探针前后对比

| 检查 | 首轮 `d509b3d1`（修复前） | Build 2 `135ce323`（修复后） |
|---|---|---|
| 预热 `GET /api/branding` | `productTitle="星河数据门户"` | `productTitle="星河数据门户"`（`warmProductTitle`） |
| `chmod 000` 后 stat | mtime/size 不变（仅 mode 644→0） | `statBefore="mtime=1797433450 size=84 mode=644"`；`statAfter="mtime=1797433450 size=84 mode=0"`；`mtimeSizeUnchangedByChmod=true` |
| `chmod 000` 后 `GET /api/branding` | 仍返回 `productTitle="星河数据门户"`（陈旧缓存，`unreadableStale=true`） | 返回默认占位 `productTitle="Lucy WebUI"`，`unreadableStale=false`，HTTP 200 |
| `chmod 000` 后 `/api/help/nav` title | `系统使用与运维手册` | `系统使用与运维手册` |
| `chmod 000` 后 `/api/help/llms.txt` 首行 | `# 系统使用与运维手册` | `# 系统使用与运维手册` |
| 浏览器 `unreadable` 2 条 `noStaleBrand` | FAIL（`bodyHasCustomBrand=true`，侧栏残留） | **PASS（`bodyHasCustomBrand=false`，侧栏与页头无残留）** |
| B02+B05 总计 | 305/307（2 FAIL） | **307/307（0 FAIL）** |
| 证据 | [首轮探针](../2026-12-16-req0260-docker-uat/evidence/b02-unreadable-stale-cache-probe.json) | [Build 2 探针](evidence/b02-unreadable-stale-cache-probe.json) |

根因对照：`webui/server/branding.ts` 的 `statKeyOf` 现纳入 `ctimeMs/mode` 并执行 `access(R_OK)`，`sameStatKey` 同时比较 `mtimeMs/ctimeMs/size/mode`；`loadBrandingConfigCached` 在不可读/损坏时清空缓存并经 `readBrandingState` 回退默认占位/中性标题，恢复可读后立即重新读取。

## 4. C04（SC-04）快速回归（1 轮）

环境：`http://127.0.0.1:57981/mcp`，`LUCY_METRICS_MCP_ENABLED=1`；双身份 `uat_full`（`lucy_admin`）与 `uat_limited_b2`（新受限角色 `req0260_limited_b2`，仅 `demo-mysql`／`superstore_orders`；因前序卷已退役原 `req0260_limited` 角色 ID，按不可复用策略使用 Build 2 新夹具 ID，验证后已删除）。

| 检查 | `uat_full` | `uat_limited_b2` |
|---|---|---|
| `initialize` | 200，56.88 ms，`serverInfo={"name":"ktx","version":"0.16.0"}`，标题 `# MCP Gateway Data QA Runtime Instructions` | 200，17.23 ms，同标题 |
| `tools/list` | 200，17.78 ms，18 tools | 200，18.34 ms，11 tools |
| 指令引用 | `dangling=[]`，100% 属于当次可见集；无 `data_*` 悬空名 | 同左 |
| 自称扫描 | 指令 `selfLucy=false`；工具描述 offenders 0 | 同左 |
| `lucy_catalog` | 13.32 ms，见 3 张表 | 14.37 ms，仅见 `superstore_orders` |
| `lucy_read_source` | 40.56 ms，含 `total_sales` | 32.67 ms，成功 |
| `lucy_query` 合法表 | 1316.23 ms，`headers=["total_sales","order_count"]`、`rows=[["1459476.0953",1000]]` | 236.06 ms，同结果 |
| 独立 SQL 真值 | `SELECT SUM(sales), COUNT(DISTINCT order_id), COUNT(*) FROM superstore_orders WHERE is_deleted = 0` → `1459476.0953 / 1000 / 1000` | 一致 |
| 禁表 `superstore_returns.total_sales` | `isError=true` 且无数据 | `isError=true`，无数据，明确拒绝 |

- 证据：[c04-mcp-regression.json](evidence/c04-mcp-regression.json)，**22/22 PASS**。
- 结论：新镜像主路径无回归（initialize/tools/list/目录→读源→查数/真值/禁表拒绝均正常，无自称与悬空引用）。

## 5. 未重跑项与范围说明（不伪造）

- `d509b3d1..135ce323` 相对首轮候选的产品代码差异仅 2 个文件：`webui/server/branding.ts`、`webui/server/__tests__/branding-read-state.test.ts`（另含首轮 UAT 报告文档提交 `db43284b`）。未改动冻名门禁、Proxy 指令/工具、指标、CLI 接入包代码。
- 因此本次**未重跑** A01 负控 14 项、A03 Proxy 单测、A08 spec/terminology/ia 门禁、C06 指标夹具（flag=1/0/nocert 与 ACL/轻元数据）、D07 接入包 CLI；这些项首轮 `d509b3d1` 已 PASS，证据保留在[首轮报告](../2026-12-16-req0260-docker-uat/report.md)（`a01-negative-control-result.json`、`c06-*.json`、`d07-connect-cli.json` 等）。本次仅按指示执行宿主冻名门禁、branding/help 单测、Build 2 的 B02/B05 全量 + OBS-01 探针 + C04 快速回归。
- 首轮观察项 OBS-02（匿名侧栏跳登录）、OBS-03（E3 无显式返回首页按钮）、OBS-04（full 禁表通用错误文案）、OBS-05（readyz ktxRuntime missing）在本轮仍按原样复现/保留，不在 135ce323 变更范围；OBS-01 已关闭。

## 6. 清理确认

| 项 | 结果 |
|---|---|
| 临时品牌配置 `/data/lucy/webui/config/branding.yaml` | `branding_absent`（交互脚本与探针写入均已移除；容器内 `webui/config` 仅余 `access.yaml`、`admins.yaml`） |
| 指标夹具 | `GET /api/metrics`：`counts.total=0`、`items=[]`（未新增指标夹具；域聚合标签 `req0260` 计数 0 为前序遗留标签，无指标记录） |
| 角色／Agent 夹具 | `DELETE /api/admin/agents/uat_full` 200、`DELETE /api/admin/agents/uat_limited_b2` 200；`DELETE /api/admin/roles/req0260_limited_b2`（`dryRun:false`）200 `status=committed`；复核 agents/roles 列表无夹具名，`access.yaml` 中 `req0260_limited_b2` 0 命中 |
| Compose 收尾 | `docker compose -f deploy/compose/docker-compose.demo.yml -f /tmp/req0260-uat-build2-logs/compose-override.yml -p lucy-req0260-uat down` exit 0（未加 `-v`，23:05:16→23:05:38）；network `lucy-req0260-uat_default` 已删 |
| 容器残留 | `docker ps -a --filter name=lucy-req0260-uat` → **0 行** |
| Named volume | `lucy-req0260-uat_lucy-demo-data` 保留 |
| 凭据 | 仅存 `/tmp/req0260-uat-build2-logs/{admin,fixture}.json`（0600）与 secrets 目录（700）；未打印、未入仓库证据；报告与证据不含 token／密码 |
| Git 状态 | 仅未跟踪 `docs/qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat-build2/`；未改 Spec／Plan／总账／INDEX，历史首轮目录未改 |

## 7. 结论与待审阅项

- **最终判定：PASS（本次限定复验范围）**。OBS-01 修复生效：`unreadable` 下 `/api/branding` 不再沿用旧自定义品牌，立即回退 200 默认占位；B02+B05 全量 **307/307 PASS**（原 2 条 `noStaleBrand` 转绿）；C04 快速回归 **22/22 PASS** 且与独立 SQL 真值一致；清理通过。
- 待审阅收口：请审阅本报告与证据；是否将 Spec／Plan／总账推进到 S5 由委托人另行确认（本次未改）。首轮遗留观察项 OBS-02/03/04/05 仍按首轮记录处置。
- 本报告未声称重跑未覆盖项；以上为 Build 2 实际命令／真实前台浏览器／真实 `/mcp` 观测结果。
- 后续收口（2026-12-16）：委托人审阅本报告后授权将 Spec／Plan／台账更新至 S5，见 [S5 收口记录](../../../../../../reviews/2026-12-16-req0260-s5-closure-record.md)。
