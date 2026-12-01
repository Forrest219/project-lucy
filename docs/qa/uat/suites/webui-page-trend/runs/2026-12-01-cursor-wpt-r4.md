# UAT-SUITE-WEBUI-PAGE-TREND — 2026-12-01 cursor WPT r4

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-WEBUI-PAGE-TREND`（REQ-0146） |
| 跑次 | `2026-12-01-cursor-wpt-r4` |
| 环境 | 本机 Docker demo **lean**；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881`；真实前台 Chrome 1920×1080（`headless:false`） |
| 指纹 | `gitSha=instanceGitSha=63ed5f98888fd90fcb50d24401c06b7ef83b5884`；`worktreeGitDirty=true`；`instanceGitDirty=true` |
| 套件总判 | **NOT PASS**（非整套 PASS）。WPT-R0／01 **PASS**（沿用 r3 只读证据）；WPT-02 seed 拒脏 **PASS**（晋升半边 **BLOCKED**）；WPT-03 **PASS**（五写模块各 n=20、failures=0）。因 baseline 晋升仍被脏树挡住，不得主张整套 PASS／Spec S5；≠ 功能合同收口；≠ 可上线 |
| 执行方 | Cursor tester |
| 相对 r3 | 只复跑 WPT-03；`write-agent-create.mjs` 已修（优先 `demo_readonly`；ready=agent detail）。未 `demo:upgrade`；栈在 SPX r2 报告后空闲 |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| WPT-R0 | **PASS** | 沿用 r3：只读报告含档位 lean、视口 1920×1080、`headless:false`、工作树／实例 git 指纹；demo 容器 healthy；写操作报告同样 `headless=false`／viewport 1920×1080／无口令 |
| WPT-01 | **PASS** | 沿用 r3：`inbox/webui-page-trends/20261201-173348-63ed5f9/report.json`：`failures=0` `guardViolations=[]` `series=89` `rounds=20` `tier=lean` |
| WPT-02 | **部分 PASS／BLOCKED** | 沿用 r3：seed 拒脏半边 **PASS**（「拒绝晋升：工作树脏的跑次不得晋升」）。`docs/qa/perf-baselines` 正式晋升 **BLOCKED**（脏树，未强推）。无正式基线时的 compare／二次相对判定未做 |
| WPT-03 | **PASS** | 见下节 |

## WPT-03 写操作

命令（约 21.2 min，控制台汇总 `ok:true`／`failures:0`／`series:5`）：

```bash
LUCY_WEBUI=http://127.0.0.1:55176 LUCY_PAGE_TREND_TIER=lean \
  npm run perf:page-trend:writes -- --rounds 20 \
  --out inbox/webui-page-trends/writes-r4-20261201-190544
```

| 项 | 值 |
|---|---|
| 日志 | `inbox/webui-page-trends/wpt03-writes-r4-20261201-190544.log` |
| 报告 | `inbox/webui-page-trends/writes-r4-20261201-190544/report.json` |
| 命令汇总 | `ok=true` `failures=0` `cleanupFailure=null` `series=5` |
| 报告字段 | `rounds=20` `tier=lean` `headless=false` `filtered=false`；`warmupFailures=0`；`failureLog=[]`；计数快照 `roles=226`／`agents=563`／`enabledTables=3235`（夹具前）；`removedLeftovers=[]`；`relative.status=baseline-seed`；`generatedAt=2026-12-01T11:26:54.017Z` |

### 五模块序列

| 模块 | n | failures | warmupFailures | p95 `primaryReadyMs` | 判定 |
|---|---:|---:|---:|---:|---|
| `write-agent-create` | 20 | 0 | 0 | 2823.8 | **PASS** |
| `write-connection-create` | 20 | 0 | 0 | 3398.2 | **PASS** |
| `write-role-add-table` | 20 | 0 | 0 | 2774.7 | **PASS** |
| `write-role-add-tool` | 20 | 0 | 0 | 2672.0 | **PASS** |
| `write-role-create` | 20 | 0 | 0 | 2906.0 | **PASS** |

**套件判定（WPT-03）**：五条写操作各自完成多轮（n=20）、`failures=0`、无预热耗尽导致的 warmup-only n=0。→ **WPT-03 PASS**。

相对正式基线状态仍为报告内 `baseline-seed`（尚无已晋升正式基线可比对）；与 WPT-02 晋升 **BLOCKED** 一致，不构成整套 PASS。

本跑次未另开 `LUCY_PAGE_TREND_FAIL_CLEANUP=1` 开关臂（非本窗主命令）。

## 不可主张

- 不得主张整套 `UAT-SUITE-WEBUI-PAGE-TREND` **PASS**（WPT-02 baseline 晋升仍 **BLOCKED** dirty）
- 不得把脏树只读／写操作跑次写入 `docs/qa/perf-baselines`
- ≠ Spec S5；≠ 功能合同收口；≠ 可上线
