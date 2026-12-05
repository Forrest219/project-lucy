# WebUI 页面趋势基线 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | WebUI 页面趋势基线 Plan |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261201-webui-page-trend-spec.md) v1.0 |
| 适用范围 | 终稿。未获开发授权前不实施 |
| 输出位置 | docs/plans/lucy-20261201-webui-page-trend-plan.md |
| 稳定 ID | REQ-0146 |
| 状态 | S4｜v1.0。终稿已确权（2026-12-01）。开发授权已获得（委托人 2026-12-01 以 Claude Code 开发提示词授权）。实现已落地。测试台 **PASS**（[2026-12-05 lean isolate seed](../qa/uat/suites/webui-page-trend/runs/2026-12-05-cursor-wpt-lean-isolate-seed.md)；正式基线已晋升）。≠ 功能合同收口；≠ S5；≠ 可上线 |
| 授权边界 | 配对 Spec 为 S4。开发授权已获得（2026-12-01）；实施顺序 1–7 已落地，第 8 步已有跑次，正式基线晋升仍 BLOCKED |
| 验收 | SC-01 至 SC-10；测试台 `UAT-SUITE-WEBUI-PAGE-TREND` |

## 目标

做出四条可重复命令：只读测量、与上一份正式报告对比、写操作测量、把小报告晋升到 git 内趋势目录。主数字来自前台浏览器的多轮 `primaryReadyMs`。

## 开工前置

- 委托人完成终稿确权，并另发开发授权。两件都未发生之前，停止在本条下改脚本和 `package.json`。
- 测量打本机 demo。凭据放在环境变量里，不写入仓库。
- 不改 `webui/src` 与 `webui/server`。

## 实施顺序

1–7 已落地（2026-12-01，开发授权后）；每步先有失败测试，再写实现。第 8 步见状态行的 wpt-r4 跑次；正式基线晋升仍 BLOCKED。

1. `stats.mjs`：nearest-rank、avg、相对警告。覆盖 p95 为 0、`mixed`、`new-series`、`removed-series`。用 SC-06 与 SC-10 的例子做单测。✅
2. `registry.mjs` 与 `tab-inventory.json`：从 `webui/package.json` 加载 TypeScript，导入 `navigation.ts`（含 `topLevelEntry`）。清单一行是一个 tablist，行内列出 tab 键。序列按 tab 键。SC-01、SC-02、SC-03。 ✅
3. 按侧栏分组写页面模块。每个 `to` 一份认领。`/overview` 的回访经 `/admin/version`。角色、Agent、语义表的详情 Tab 放在父模块的 `details` 里。时间范围 tab 按 D7 的 `ready` 测量。 ✅
4. 只读 runner：登录后先采计数快照，再做可见性检查、`document-load`（新文档 `timeOrigin`）、`spa-return`、按 tab 键测量。预热超时与正式 `failures` 分开。`apiMs` 按 D18，排除 `responseEnd` 为 0 的请求。方法守卫放行两条 ui-usage POST。SC-04、SC-05、SC-07 的只读半边。 ✅
5. `compare.mjs` 与 `seed`：`baseline-seed`、`warn`、`skip`、`new-series`、`removed-series`。档位或计数快照不同时直接返回 `skip`，不算 `warn`。`LATEST` 用符号链接或单行目录名。`seed` 拒绝无头、过滤、有失败、工作树脏，以及实例 `gitSha` 与工作树不一致的跑次。SC-06、SC-08。 ✅
6. 五个写操作模块和 `perf:page-trend:writes`。先清遗留 `uat_wpt_`，再采计数快照，然后自建夹具。加表与加工具用 `names` 模式。清理要读回。连接等待 `execution.reload.state` 不为 `running`，并等本轮引起的 `reload_required` 结束，不等 `reloadingConnections`。`LUCY_PAGE_TREND_FAIL_CLEANUP=1` 必须让命令停住。SC-07。 ✅
7. 根 `package.json` 只转发四条命令，依赖仍在 `webui`。确认 `perf:entry` 与 `perf:release-baseline` 仍在。SC-09。 ✅
8. 在本机 demo 上跑测试台 WPT-R0、WPT-01、WPT-02。写操作另跑 WPT-03。跑次写进 `runs/`，INDEX 改判定。未跑完不得把套件写成通过。

## 验收

对应 Spec 的 SC-01 至 SC-10，测试台为 `UAT-SUITE-WEBUI-PAGE-TREND` 的 WPT-R0 至 WPT-03。单测覆盖分位、认领和相对警告。前台浏览器证据覆盖只读与写操作。未跑完不得把本条写成通过。

## 完成定义

- 四条 npm 命令存在，只读命令能对导入得到的每个侧栏入口写出两列浏览器统计。`/overview` 的回访经 `/admin/version`。
- 默认报告的 n 为 20，字段含 avg、p50、p95、p99、原始毫秒、`instanceGitSha`、两处 `gitDirty` 和档位计数。
- 第一次晋升记为 `baseline-seed`。第二次能对浏览器 p95 给出 `pass`、`warn`、`skip`、`new-series` 或 `removed-series`。
- 写操作五条都自建 `uat_wpt_` 对象，在 demo 上跑完并读回清理。缺表或缺工具时失败。清理失败（含测试开关）时进程停住。
- 产品页面代码没有为了本条而改动。

## 风险

- 20 轮乘全部页面和 Tab，一次只读跑次会到几十分钟，并独占前台 Chrome。这是默认正式口径。页面失焦或锁屏时该轮作废重采。调试时用模块过滤；`filtered`、`headless` 和 `failures > 0` 的结果不得晋升。
- demo 档位或角色／Agent／已启用表计数不同会让毫秒不可比。计数在夹具出现之前采。第一版只警告；档位或三项计数快照不同时整份比较 `skip` 且不算 `warn`。空态变化、序列 `empty` 为 `mixed`，该序列记 `skip`。
- 五条写操作自建 `uat_wpt_` 夹具。lean demo 里没有可授权的表或 MCP 工具时，该模块失败，不改产品数据凑数，也不记 `skip`。
- nearest-rank 在 20 轮时 p99 等于最慢一轮。报告必须带 n，避免把这个 p99 读成更细的长尾。

## 浏览器验证

不适用：本条不新增产品页面。测试台 WPT-01 与 WPT-03 仍用前台 Chrome 1920×1080 执行测量命令，浏览器耗时与接口耗时分列，证据记在套件 `runs/`。
