# 正式发版性能基线（git 跟踪）

P1-87／REQ-030-108 Q2：小文件锚点（`report.json`／`META.json`／`LATEST`）落在本目录，供 `perf:release-baseline --previous` 默认解析。

大体积 trace／原始采样仍可落 `inbox/perf-baselines/`（gitignore），不得把大包提交进本目录。

晋升入口：`npm run perf:release-baseline:formal-seed -- --from inbox/perf-baselines/<run>`
