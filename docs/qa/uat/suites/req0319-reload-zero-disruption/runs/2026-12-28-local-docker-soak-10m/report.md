# REQ-0319 mixed-load soak

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0319 第二梯队混部压测报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张兴晨 |
| 基于材料 | `run-req0319-mixed-soak.mjs`、`stability-sentinel.mjs`、2C/4Gi sqlite-demo 隔离栈 |
| 适用范围 | REQ-0319 第二梯队混部压测证据；不构成可上线结论 |
| 输出位置 | docs/qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-28-local-docker-soak-10m/report.md |

```json
{
  "durationMs": 620596,
  "sessions": 50,
  "samples": 17000,
  "ok200": 17000,
  "missingResult200": 0,
  "reload503": 0,
  "reload503Invalid": 0,
  "otherFailures": 0,
  "otherSample": [],
  "latencyMs": {
    "p50": 171,
    "p95": 443,
    "max": 1371
  },
  "writes": 22,
  "writeFailures": 0,
  "coalescedReloads": 23,
  "sentinel": {
    "exit": 0,
    "verdict": "PASS",
    "samples": 122,
    "maxP99": 90.505,
    "maxLoop": 200.016,
    "violations": []
  },
  "continuity": {
    "violations": 0,
    "processRunId": "c8d42c7f-9f3e-4a25-891d-0c2622ffa12b"
  }
}
```
