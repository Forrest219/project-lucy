# UAT-WPT 用例

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-WPT 用例 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude |

对应 [suite.md](suite.md) 的必做用例；判定细则以 Spec v1.0 的 D1–D19 与 SC-01 至 SC-10 为准。

## WPT-R0 环境与报告指纹

1. demo 在线（`GET /api/health` 返回 ok）。
2. 跑次报告含工作树 `gitSha`／`worktreeGitDirty`、`instanceGitSha`／`instanceGitDirty`、档位 lean、视口 1920×1080、`headless:false`。
3. 报告全文不含 `LUCY_ADMIN_PASSWORD` 值与任何口令形态。

通过：三项齐备；任何一项缺失即 FAIL。

## WPT-01 只读全量

1. `npm run perf:page-trend`（默认 20 轮）。
2. 序列覆盖：每个侧栏 `to` 的 `document-load` 与 `spa-return`；`/overview` 的 `spa-return` 先开 `/admin/version` 再点回；清单里全部 `measure` tab 键（含 5 个时间范围 tablist）；角色／Agent／语义表详情 Tab。
3. `document-load` 用新文档 timeOrigin（不得出现旧文档减新文档的负值或异常结构）；`apiMs` 与 `primaryReadyMs` 分列；`responseEnd=0` 的请求不计入。
4. `guardViolations` 为空（D13：无创建／修改／删除业务对象的写方法；进页连通探测、行级策略只读预览／模板 batch、以及 `dryRun: true` 语义表预览按 Spec SC-07 放行）。
5. 汇总含 n／min／avg／p50／p95／p99／max 与原始毫秒；预热 1 轮不进 n。

通过：序列齐全、口径成立、`failures=0`；缺序列或出现业务写方法即 FAIL。

## WPT-02 对比与晋升门禁

1. 首次晋升：`npm run perf:page-trend:seed -- --from <run>`；`LATEST` 为指向该目录的符号链接（或单行目录名）；`index.jsonl` 增加一行。
2. 第二次跑次后 compare 对浏览器 p95 给出 `pass`／`warn`／`skip`／`new-series`／`removed-series`；无上一份时必须写 `baseline-seed`。
3. seed 拒绝：`headless`、`filtered`、`failures>0`、`worktreeGitDirty` 为真、`instanceGitSha` 与工作树 `gitSha` 不一致——五种各验一次或以单测＋一次真实拒绝取证。
4. 大体积 trace 留在 `inbox/`，晋升目录只含 `report.json`。

通过：门禁行为与判定如实；脏树／gitSha 不一致的跑次被拒是设计内行为，记 BLOCKED 并注明原因，不得绕过。

## WPT-03 写操作

1. `npm run perf:page-trend:writes`（默认 20 轮；首轮冒烟可 `--rounds 1 --module <id>` 逐模块验收）。
2. 五条写模块全部自建 `uat_wpt_` 对象；加表／加工具用 names 模式；跑前先清遗留 `uat_wpt_`，计数快照采在夹具创建之前。
3. 每轮清理后读回状态与跑前一致；连接清理等待 `execution.reload.state` 不为 `running` 并等 `reload_required` 结束，不等待 `reloadingConnections`。
4. `LUCY_PAGE_TREND_FAIL_CLEANUP=1` 时命令非零退出且不进入下一轮。
5. 缺候选表或工具记失败，不记 skip；跑次结束无 `uat_wpt_` 残留。

通过：五模块齐、清理读回成立、FAIL_CLEANUP 即停；残留对象或越权改非 `uat_wpt_` 对象即 FAIL。
