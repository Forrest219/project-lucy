# Runs — UAT-SUITE-QUERY-DETAIL-STRESS

命名：`YYYY-MM-DD-<agent>-qds-r<baselineRevision>-<tag>.md`。

跑次必须写明：`baselineId`、`baselineRevision`、scale／Hive 断言结果、形态直方图路径。

| 跑次 | 结果 |
|---|---|
| [2026-11-27-cursor-qds-r1-fail](2026-11-27-cursor-qds-r1-fail.md) | **FAIL**（ST-03／ST-04；ST-01／02／05–09 PASS；`baselineRevision=1`） |
| [2026-11-28-cursor-qds-r3-fail](2026-11-28-cursor-qds-r3-fail.md) | **FAIL**（污染：容器中途重启／drain；ST-02／03／04／06／07／08；`baselineRevision=3`） |
| [2026-11-28-cursor-qds-r3-retry-fail](2026-11-28-cursor-qds-r3-retry-fail.md) | **FAIL**（干净复跑；**仅 ST-02／ST-03**；ST-01／04–09 PASS；`baselineRevision=3`） |
| [2026-11-29-cursor-qds-r4-truedetail-fail](2026-11-29-cursor-qds-r4-truedetail-fail.md) | **FAIL**（干净；`baselineRevision=4` 真明细；**仅 ST-08**；ST-02／03 已 PASS） |
| [2026-11-29-cursor-qds-r5-st08-pass](2026-11-29-cursor-qds-r5-st08-pass.md) | **PASS**（干净；`baselineRevision=5`；ST-08 连续 down=0ms；ST-01–09 全绿） |

