# UAT-SUITE-WEBUI-PAGE-TREND — 2026-12-01 cursor WPT r3

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-WEBUI-PAGE-TREND`（REQ-0146） |
| 跑次 | `2026-12-01-cursor-wpt-r3` |
| 环境 | 本机 Docker demo **lean**；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881`；真实前台 Chrome 1920×1080（`headless:false`） |
| 指纹 | `gitSha=instanceGitSha=63ed5f98888fd90fcb50d24401c06b7ef83b5884`；`worktreeGitDirty=true`；`instanceGitDirty=true` |
| 套件总判 | **NOT PASS**（非整套 PASS）。WPT-R0／01 **PASS**；WPT-02 seed 拒脏 **PASS**（晋升半边 **BLOCKED**）；WPT-03 **FAIL**。≠ S5；≠ 功能合同收口；≠ 可上线 |
| 后继 | WPT-03 已于 [r4](2026-12-01-cursor-wpt-r4.md) 复跑 **PASS**；套件现值以 r4 为准（整套仍因 WPT-02 晋升 BLOCKED 而 **NOT PASS**） |
| 执行方 | Cursor tester |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| WPT-R0 | **PASS** | 只读 r3 报告含档位 lean、视口 1920×1080、`headless:false`、工作树／实例 git 指纹；demo `/api/health` ok；报告与日志未见口令 |
| WPT-01 | **PASS** | `inbox/webui-page-trends/20261201-173348-63ed5f9/report.json`：`ok=true` `failures=0` `guardViolations=[]` `series=89` `rounds=20` `tier=lean`；`warmupFailures=30`（预热分列，不进 n） |
| WPT-02 | **部分 PASS／BLOCKED** | seed 拒脏半边 **PASS**：`npm run perf:page-trend:seed -- --from inbox/webui-page-trends/20261201-173348-63ed5f9` →「拒绝晋升：工作树脏的跑次不得晋升」。`docs/qa/perf-baselines` 正式晋升 **BLOCKED**（脏树，未强推）。无上一份正式基线时的 compare／二次相对判定未做（依赖晋升） |
| WPT-03 | **FAIL** | 见下节 |

## WPT-03 写操作

命令（约 19.5 min，exit 0）：

```bash
LUCY_WEBUI=http://127.0.0.1:55176 LUCY_PAGE_TREND_TIER=lean \
  npm run perf:page-trend:writes -- --rounds 20 \
  --out inbox/webui-page-trends/writes-20261201-173453-pending
```

| 项 | 值 |
|---|---|
| 日志 | `inbox/webui-page-trends/wpt03-writes-20261201-173453.log` |
| 报告 | `inbox/webui-page-trends/writes-20261201-173453-pending/report.json` |
| 命令汇总 | `ok=true` `failures=0` `cleanupFailure=null` `series=5` |
| 报告字段 | `rounds=20` `tier=lean` `headless=false` `filtered=false`；`warmupFailures=5`；计数快照 `roles=226`／`agents=563`／`enabledTables=3235`（夹具前）；`removedLeftovers=[]`；`relative.status=baseline-seed` |

### 五模块序列

| 模块 | n | failures | warmupFailures | p95 `primaryReadyMs` | 判定 |
|---|---:|---:|---:|---:|---|
| `write-agent-create` | **0** | 0 | **5** | — | **FAIL**（未完成多轮） |
| `write-connection-create` | 20 | 0 | 0 | 3612.2 | 本模块 OK |
| `write-role-add-table` | 20 | 0 | 0 | 2696.3 | 本模块 OK |
| `write-role-add-tool` | 20 | 0 | 0 | 2718.3 | 本模块 OK |
| `write-role-create` | 20 | 0 | 0 | 3185.2 | 本模块 OK |

`failureLog`（5 条，均属 agent-create 预热）：`write-agent-create 找不到提交点击目标`。

**套件判定**：cases／suite 要求五条写操作各自完成多轮。`write-agent-create` 在预热 5 次耗尽后按 D9 停止采样且不算正式 `failures`，故进程 exit 0；但序列 `n=0`，不满足「五模块齐＋多轮」。→ **WPT-03 FAIL**。

根因线索（交 fixer，本跑次不改业务代码）：提交点击选择器为 modal 内「确认创建」按钮；预热轮找不到目标（UI 文案／步骤／可见态与测程不一致）。其余四模块含连接清理 `waitExecutionSettled` 均完成 20 轮。

本跑次未另开 `LUCY_PAGE_TREND_FAIL_CLEANUP=1` 开关臂（非本窗主命令）。

## 不可主张

- 不得主张整套 `UAT-SUITE-WEBUI-PAGE-TREND` **PASS**
- 不得把脏树只读跑次写入 `docs/qa/perf-baselines`
- ≠ Spec S5；≠ 功能合同收口；≠ 可上线
