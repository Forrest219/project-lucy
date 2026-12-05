# UAT-SUITE-WEBUI-PAGE-TREND WebUI 页面趋势基线

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-WEBUI-PAGE-TREND |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| Suite ID | `UAT-SUITE-WEBUI-PAGE-TREND` |
| 总账 | REQ-0146 |
| 关联 | [Spec](../../../../specs/lucy-20261201-webui-page-trend-spec.md) · [Plan](../../../../plans/lucy-20261201-webui-page-trend-plan.md) |
| 环境 | 本机 Docker demo **lean**。真实前台 Chrome **1920×1080**，且 `document.visibilityState` 为 `visible`。浏览器 `primaryReadyMs` 与接口 `apiMs` 分列。凭据只走环境变量。报告同时记录工作树 `gitSha`、`worktreeGitDirty`、`/api/health` 的 `instanceGitSha` 与 `instanceGitDirty` |
| 测试台 | [INDEX](../../INDEX.md)。现值跑次 [2026-12-05-cursor-wpt-lean-isolate-seed](runs/2026-12-05-cursor-wpt-lean-isolate-seed.md)（前跑 [r4](runs/2026-12-01-cursor-wpt-r4.md)／[r3](runs/2026-12-01-cursor-wpt-r3.md)） |
| 结果 | **PASS**（WPT-R0／01／02 以 2026-12-05 隔离 lean 干净树晋升＋二次 compare 为证；WPT-03 沿用 r4。正式基线 `docs/qa/perf-baselines/page-trends/20261205-233205-ea4e8da5…`。≠ Spec S5；≠ 功能合同收口；≠ 可上线） |

## 判定

- 只拿出接口耗时、没有浏览器 `primaryReadyMs`，失败。
- 每个必做序列只有 1 轮计入统计，失败。默认须为预热 1 轮之外的 20 轮，并带 n、min、avg、p50、p95、p99、max。预热超时不得算进这 20 轮。
- `document-load` 用旧文档时刻减去新文档时刻，失败。
- `/overview` 的 `spa-return` 没有先离开到 `/admin/version` 再点回，失败。
- 只读跑次发出业务写请求，或留下 `uat_wpt_` 对象，失败。页面浏览遥测 POST 不因此失败。
- 写操作改到非 `uat_wpt_` 角色，或清理失败后仍继续下一轮，失败。
- `seed` 接受无头、过滤、`failures > 0`、工作树脏，或 `instanceGitSha` 与工作树 `gitSha` 不一致的跑次，失败。
- 没有上一份正式报告时，必须写成 `baseline-seed`，不得写成没有变慢。
- 登记不等于执行。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| WPT-R0 | D1、D3、D4、D19 | demo 健康、工作树 `gitSha` 与 `worktreeGitDirty`、`/api/health` 的 `instanceGitSha` 与 `instanceGitDirty`、档位 lean、前台视口 1920×1080 且页面可见、报告无口令 |
| WPT-01 | SC-02、SC-04、SC-05、SC-07 | 只读命令覆盖每个侧栏入口的 `document-load` 与 `spa-return`（`/overview` 经 `/admin/version`），以及清单里每个 `measure` tab 键（含时间范围 tab，`ready` 见 D7）。浏览器与接口分列。`responseEnd` 为 0 的请求不进 `apiMs`。n＝20。无创建／修改／删除业务对象的写方法（进页连通探测、行级策略只读预览／模板 batch、`dryRun: true` 语义表预览按 Spec SC-07 放行） |
| WPT-02 | SC-06、SC-08 | 首次晋升为 `baseline-seed`，`LATEST` 指向该目录而不是第二份报告。再跑一次后，浏览器 p95 有 `pass`、`warn`、`skip`、`new-series` 或 `removed-series`。档位或计数快照不同时整份为 `skip` 且没有 `warn`。无头、过滤、有失败、工作树脏或实例 `gitSha` 不一致的跑次被 `seed` 拒绝。`index.jsonl` 增加对应行 |
| WPT-03 | SC-07、D14 | 五条写操作各自创建 `uat_wpt_` 对象并完成多轮。计数快照采在夹具创建之前。加表、加工具使用 `names` 模式的专用角色。每轮清理后读回状态与跑前一致。连接清理等待 `execution.reload.state` 不为 `running`，并等本轮引起的 `reload_required` 结束。`LUCY_PAGE_TREND_FAIL_CLEANUP=1` 时命令非零退出且不进入下一轮。缺候选表或工具记失败，不记 `skip` |

## 跑次

| 跑次 | 结果 |
|---|---|
| [2026-12-05-cursor-wpt-lean-isolate-seed](runs/2026-12-05-cursor-wpt-lean-isolate-seed.md) | **PASS**（隔离 lean `:55191`；干净树 r2 晋升；r3 compare `pass=80`／`skip=8`／`warn=1`；WPT-03 沿用 r4） |
| [2026-12-01-cursor-wpt-r4](runs/2026-12-01-cursor-wpt-r4.md) | **NOT PASS**（R0／01 PASS；02 seed-gate refuse dirty PASS、晋升 BLOCKED；03 **PASS**）。只读沿用 `inbox/webui-page-trends/20261201-173348-63ed5f9/report.json`；写操作 `inbox/webui-page-trends/writes-r4-20261201-190544/report.json` |
| [2026-12-01-cursor-wpt-r3](runs/2026-12-01-cursor-wpt-r3.md) | **NOT PASS**（R0／01 PASS；02 seed-gate refuse dirty PASS、晋升 BLOCKED；03 FAIL `write-agent-create` n=0）。写操作 `inbox/webui-page-trends/writes-20261201-173453-pending/report.json` |
