# REQ-0246 UAT 跑次记录 — 2026-12-14T03-30-26-518Z-req0246-multi-engine

## 元数据

| 项 | 值 |
|---|---|
| 跑次 ID | `2026-12-14T03-30-26-518Z-req0246-multi-engine` |
| 日期（UTC） | 2026-12-14T03:30:26.518Z |
| 操作人 | zhangxingchen |
| 套件 | `UAT-SUITE-REQ0246-MULTI-ENGINE-VALIDATION` |
| 总账 | **REQ-0246** |
| 环境档位 | `lean`（隔离 Docker） |
| Compose 项目 | `lucy-req0246-sr-uat` |
| 镜像 | `project-lucy:req0246-multi-engine-uat` |
| 镜像 ID | `sha256:18cdb330e2447c0dee72ea98f47ec6236d3776c011127d8ca3101a0b79da9309` |
| 平台 | `darwin/arm64` |
| `gitSha` | `d8c2367e3fcddb7418b3a24ca51c21c144d8c965` |
| `gitDirty` | `1` |
| KTX 版本 | `0.16.0` |

## 用例结果

| 用例 | 判定 | 说明 |
|---|---|---|
| `MEV-R0` | PASS | {"sql":"NOT RUN (sqlserver out of scope)","sr":"2","tools":["connection_list","wiki_search","wiki_read","lucy_catalog","lucy_read_source","lucy_query","lucy_explain_query","lucy_freshness","lucy_begin_question","lucy_continue_question"],"bundledKtxVersion":"0.16.0"} |
| `MEV-03` | PASS | 自动臂 PASS；手工子臂：成功形态与纯 MySQL 反例已执行；trimmed／fail-closed 需先发布字段暴露台账（fixtures.md §6）。 |
| `MEV-04` | NOT RUN | 受控 MCP 载荷臂见 fixtures.md §4；运行器不自动切换上游。 |
| `MEV-05` | FAIL | lucy_demo.yaml: expected STARROCKS_IDENTIFIER_QUOTE_UNCLOSED, got 200 {"ok":true,"data":{"valid":false,"validationId":"val_20261214_033026_478_8b8ab79a","files":[],"changedSources":[],"diff":"","warnings":[],"errors":[{"code":"YAML_PARSE_FAILED","message":"Plain value cannot start with reserved character ` at line 3, column 11:\n\n    expr: `中文列名\n          ^\n","filePath":"lucy_demo.yaml","line":3,"column":11}]}} |

> 自动子集只覆盖确定性探针；`NOT RUN` 的用例必须按
> [`cases.md`](../../cases.md) 手工执行后另写跑次，**不得**把本报告当作
> 整套 PASS。

## 证据

```json
{
  "MEV-R0": {
    "status": "PASS",
    "detail": {
      "sql": "NOT RUN (sqlserver out of scope)",
      "sr": "2",
      "tools": [
        "connection_list",
        "wiki_search",
        "wiki_read",
        "lucy_catalog",
        "lucy_read_source",
        "lucy_query",
        "lucy_explain_query",
        "lucy_freshness",
        "lucy_begin_question",
        "lucy_continue_question"
      ],
      "bundledKtxVersion": "0.16.0"
    },
    "startedAt": "2026-12-14T03:30:25.919Z"
  },
  "MEV-03": {
    "status": "PASS",
    "detail": "自动臂 PASS；手工子臂：成功形态与纯 MySQL 反例已执行；trimmed／fail-closed 需先发布字段暴露台账（fixtures.md §6）。",
    "startedAt": "2026-12-14T03:30:26.301Z",
    "manualGap": "成功形态与纯 MySQL 反例已执行；trimmed／fail-closed 需先发布字段暴露台账（fixtures.md §6）。"
  },
  "MEV-05": {
    "status": "FAIL",
    "detail": "lucy_demo.yaml: expected STARROCKS_IDENTIFIER_QUOTE_UNCLOSED, got 200 {\"ok\":true,\"data\":{\"valid\":false,\"validationId\":\"val_20261214_033026_478_8b8ab79a\",\"files\":[],\"changedSources\":[],\"diff\":\"\",\"warnings\":[],\"errors\":[{\"code\":\"YAML_PARSE_FAILED\",\"message\":\"Plain value cannot start with reserved character ` at line 3, column 11:\\n\\n    expr: `中文列名\\n          ^\\n\",\"filePath\":\"lucy_demo.yaml\",\"line\":3,\"column\":11}]}}",
    "startedAt": "2026-12-14T03:30:26.443Z",
    "evidence": {
      "ok": true,
      "data": {
        "valid": false,
        "validationId": "val_20261214_033026_478_8b8ab79a",
        "files": [],
        "changedSources": [],
        "diff": "",
        "warnings": [],
        "errors": [
          {
            "code": "YAML_PARSE_FAILED",
            "message": "Plain value cannot start with reserved character ` at line 3, column 11:\n\n    expr: `中文列名\n          ^\n",
            "filePath": "lucy_demo.yaml",
            "line": 3,
            "column": 11
          }
        ]
      }
    }
  },
  "MEV-04": {
    "status": "NOT RUN",
    "detail": "受控 MCP 载荷臂见 fixtures.md §4；运行器不自动切换上游。"
  }
}
```

## 总判定

- 自动子集：**NOT RUN**（存在 FAIL/BLOCKED/NOT RUN）
- 套件总判定：**NOT RUN**
- 自动臂通过：MEV-R0、MEV-03
- 手工子臂缺口：MEV-03
- 本跑次仅证明 REQ-0246 自动子集；≠ 可上线
