# UAT-SUITE-WEBUI-PAGE-TREND — 2026-12-05 cursor lean isolate seed

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-WEBUI-PAGE-TREND`（REQ-0146） |
| 跑次 | `2026-12-05-cursor-wpt-lean-isolate-seed` |
| 环境 | **隔离** lean Demo：`COMPOSE_PROJECT_NAME=lucy-wpt-0146`；WebUI `http://127.0.0.1:55191`；MCP `http://127.0.0.1:57891`；镜像 `project-lucy:demo`（`sha256:467d9230…`）。**未**触碰共享规模栈（`55176`／`57881`） |
| 指纹（晋升样本 r2） | `gitSha=instanceGitSha=ea4e8da5e028e6dde98263da3ceb70c9b294f9f1`；`worktreeGitDirty=false`；`instanceGitDirty=true`（镜像构建脏标记）；`tier=lean`；`headless=false`；viewport 1920×1080 |
| 套件总判 | **PASS**（本跑次闭合 WPT-02 正式晋升＋二次 compare；WPT-R0／01 以本窗 r2 为证；WPT-03 **沿用** [r4](2026-12-01-cursor-wpt-r4.md) PASS，本窗未重跑写操作）。≠ Spec S5；≠ 功能合同收口；≠ 可上线 |
| 执行方 | Cursor |

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 0.8–58.8 ms | 3.4–15.7 ms |

> 上表取自本跑次正式晋升产物 `docs/qa/perf-baselines/page-trends/20261205-233205-ea4e8da5e028e6dde98263da3ceb70c9b294f9f1/report.json`（`headless=false`、1920×1080、20 轮）：83 条非零 `primaryReadyMs` 序列 p50 范围 `0.8–58.8 ms`，26 条非零 `apiMs` 序列 p50 范围 `3.4–15.7 ms`。

## 前置

1. 共享规模卷上 `/admin/audit` 曾三次 stall／`CONNECTION_RESET`，故选 **A：隔离 lean 卷**，不用 `--fresh` 清共享卷。
2. 干净树窗：`git stash push -u`（`wpt-0146-clean-window-20261205-223247`）后 `worktree` 无 porcelain。
3. 首轮 r1（`…/20261205-wpt0146-lean-isolate`）`failures=6`：全是发布工作台在 **17 pending** 时自动 `POST /api/validate-changed` 触发只读守卫 → seed 拒。已对隔离栈 `validate-changed`＋`semantic-assets/reindex`（`pendingDigest`）清到 `files=0` 后再测。

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| WPT-R0 | **PASS** | lean 隔离 healthy；报告含档位／视口／`headless:false`／双 git 指纹；无口令 |
| WPT-01 | **PASS** | `inbox/webui-page-trends/20261205-wpt0146-lean-isolate-r2/report.json`：`failures=0` `guardViolations=[]` `series=89` `rounds=20` `warmupFailures=30` `tier=lean`；计数快照 `roles=4`／`agents=3`／`enabledTables=15` |
| WPT-02 | **PASS** | **晋升**：`npm run perf:page-trend:seed -- --from inbox/webui-page-trends/20261205-wpt0146-lean-isolate-r2` → `docs/qa/perf-baselines/page-trends/20261205-233205-ea4e8da5e028e6dde98263da3ceb70c9b294f9f1`；`LATEST` 符号链接指向该目录；`index.jsonl` 增行 `status=baseline-seed`。**二次**：`…/20261205-wpt0146-lean-isolate-r3-compare/report.json`＋`perf:page-trend:compare` → `relative.status=compared`；序列 `pass=80`／`skip=8`／`warn=1`（`document-load:/admin/ops-steps`：`>+20% and >+50ms`）。skip：AgentDetail 四 tab 与 mcp-playground 两侧缺可比 p95；`/ops/calls` 与 1h tab empty-state mismatch |
| WPT-03 | **沿用 PASS** | [r4](2026-12-01-cursor-wpt-r4.md) 五写模块各 n=20／failures=0；本窗未在隔离栈重跑 writes |

## 命令摘要

```bash
# 隔离栈（已有 project-lucy:demo）
COMPOSE_PROJECT_NAME=lucy-wpt-0146 \
  LUCY_DEMO_WEBUI_HOST_PORT=55191 LUCY_DEMO_PROXY_HOST_PORT=57891 \
  LUCY_DEMO_MYSQL_HOST_PORT=53391 LUCY_PUBLIC_MCP_URL=http://127.0.0.1:57891/mcp \
  docker compose -f deploy/compose/docker-compose.demo.yml up -d --no-build

# 只读 20 轮（干净树；pending 已清）
LUCY_WEBUI=http://127.0.0.1:55191 LUCY_PAGE_TREND_TIER=lean \
  npm run perf:page-trend -- --rounds 20 --base http://127.0.0.1:55191 --tier lean \
  --out inbox/webui-page-trends/20261205-wpt0146-lean-isolate-r2

npm run perf:page-trend:seed -- --from inbox/webui-page-trends/20261205-wpt0146-lean-isolate-r2

# 二次 + compare
# --out inbox/webui-page-trends/20261205-wpt0146-lean-isolate-r3-compare
npm run perf:page-trend:compare -- \
  --report inbox/webui-page-trends/20261205-wpt0146-lean-isolate-r3-compare/report.json
```

## 不可主张

- ≠ Spec S5／功能合同收口／可上线（开发台状态另改）
- 不得把本窗结论套到共享规模栈（`55176`）性能；隔离 lean 仅服务 WPT 晋升门禁
- Chrome `channel:chrome` 与已有 Chrome 并存时曾出现 launch 挂死；本窗在测前退出全部 Chrome
