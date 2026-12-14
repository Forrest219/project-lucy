# REQ-0246 UAT 跑次记录 — 2026-12-14T03-27-34-108Z-req0246-multi-engine

## 元数据

| 项 | 值 |
|---|---|
| 跑次 ID | `2026-12-14T03-27-34-108Z-req0246-multi-engine` |
| 日期（UTC） | 2026-12-14T03:27:34.109Z |
| 操作人 | zhangxingchen |
| 套件 | `UAT-SUITE-REQ0246-MULTI-ENGINE-VALIDATION` |
| 总账 | **REQ-0246** |
| 环境档位 | `lean`（隔离 Docker） |
| Compose 项目 | `lucy-req0246-sr-uat` |
| 镜像 | `project-lucy:req0246-multi-engine-uat` |
| 镜像 ID | `sha256:e78276ac84fa9417afbbd72e70d9ecf1586bcb9e3f0388d3b7c43139774171f5` |
| 平台 | `darwin/arm64` |
| `gitSha` | `d8c2367e3fcddb7418b3a24ca51c21c144d8c965` |
| `gitDirty` | `1` |
| KTX 版本 | `0.16.0` |

## 用例结果

| 用例 | 判定 | 说明 |
|---|---|---|
| `MEV-R0` | PASS | {"sql":"NOT RUN (sqlserver out of scope)","sr":"2","tools":["connection_list","wiki_search","wiki_read","lucy_catalog","lucy_read_source","lucy_query","lucy_explain_query","lucy_freshness","lucy_begin_question","lucy_continue_question"],"bundledKtxVersion":"0.16.0"} |
| `MEV-03` | FAIL | missing dialectHint.engine for starrocks: undefined |
| `MEV-04` | NOT RUN | 受控 MCP 载荷臂见 fixtures.md §4；运行器不自动切换上游。 |
| `MEV-05` | FAIL | starrocks-req0246/_schema/lucy_demo.yaml: expected STARROCKS_IDENTIFIER_QUOTE_UNCLOSED, got 200 {"ok":true,"data":{"valid":false,"validationId":"val_20261214_032734_076_72633db1","files":[],"changedSources":[],"diff":"","warnings":[],"errors":[{"code":"INVALID_FILENAME","message":"文件名 starrocks-req0246/_schema/lucy_demo.yaml 非法","filePath":"starrocks-req0246/_schema/lucy_demo.yaml"}]}} |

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
    "startedAt": "2026-12-14T03:27:33.623Z"
  },
  "MEV-03": {
    "status": "FAIL",
    "detail": "missing dialectHint.engine for starrocks: undefined",
    "startedAt": "2026-12-14T03:27:33.951Z",
    "evidence": {
      "result": {
        "content": [
          {
            "type": "text",
            "text": "{\"sourceName\":\"orders\",\"yaml\":\"name: orders\\ntable: lucy_demo.orders\\ngrain:\\n  - id\\ncolumns:\\n  - name: id\\n    type: number\\n    descriptions:\\n      db: 订单 ID\\n      ai: StarRocks order identifier.\\n  - name: region\\n    type: string\\n    descriptions:\\n      db: 区域\\n      ai: StarRocks region.\\n  - name: amount\\n    type: number\\n    descriptions:\\n      db: 金额\\n      ai: StarRocks amount.\\n  - name: 中文列名\\n    type: string\\n    descriptions:\\n      db: 中文列名\\n      ai: Non-ASCII column used by the dialect hint.\\n  - name: 含 空格列\\n    type: string\\n    descriptions:\\n      db: 含空格列\\n      ai: Whitespace column used by the dialect hint.\\n  - name: 身份证号\\n    type: string\\n    descriptions:\\n      db: 身份证号\\n      ai: Sensitive column excluded by the field-exposure ledger.\\njoins: []\\nmeasures:\\n  - name: total_amount\\n    expr: sum(amount)\\n    description: StarRocks amount total.\\n  - name: row_count\\n    expr: count(distinct id)\\n    description: StarRocks row count.\\n  - name: cn_column_count\\n    expr: count(distinct `中文列名`)\\n    description: Backtick-quoted non-ASCII column count.\\n\"}"
          }
        ],
        "structuredContent": {
          "sourceName": "orders",
          "yaml": "name: orders\ntable: lucy_demo.orders\ngrain:\n  - id\ncolumns:\n  - name: id\n    type: number\n    descriptions:\n      db: 订单 ID\n      ai: StarRocks order identifier.\n  - name: region\n    type: string\n    descriptions:\n      db: 区域\n      ai: StarRocks region.\n  - name: amount\n    type: number\n    descriptions:\n      db: 金额\n      ai: StarRocks amount.\n  - name: 中文列名\n    type: string\n    descriptions:\n      db: 中文列名\n      ai: Non-ASCII column used by the dialect hint.\n  - name: 含 空格列\n    type: string\n    descriptions:\n      db: 含空格列\n      ai: Whitespace column used by the dialect hint.\n  - name: 身份证号\n    type: string\n    descriptions:\n      db: 身份证号\n      ai: Sensitive column excluded by the field-exposure ledger.\njoins: []\nmeasures:\n  - name: total_amount\n    expr: sum(amount)\n    description: StarRocks amount total.\n  - name: row_count\n    expr: count(distinct id)\n    description: StarRocks row count.\n  - name: cn_column_count\n    expr: count(distinct `中文列名`)\n    description: Backtick-quoted non-ASCII column count.\n"
        },
        "_meta": {
          "lucy": {
            "contract": "lucy-r1-controlled-data-service",
            "tool": "lucy_read_source",
            "upstreamTool": "sl_read_source",
            "sources": [
              {
                "connectionId": "starrocks-req0246",
                "schema": "lucy_demo",
                "sourceName": "orders",
                "physicalTable": "lucy_demo.orders",
                "extractionMethod": "args_source_name",
                "confidence": "high"
              }
            ],
            "guardrails": {
              "rawSqlAllowed": false,
              "writeOperationsAllowed": false,
              "defaultLimit": 100,
              "maxLimit": 1000,
              "maxConcurrentQueries": 8
            },
            "result": {
              "rowCount": null,
              "columnCount": null,
              "truncated": null
            },
            "provenance": {
              "connectionId": "starrocks-req0246",
              "sourceName": "orders",
              "measures": null,
              "dimensions": null,
              "filters": null,
              "segments": null,
              "orderBy": null,
              "sourceResolution": "acl_source_map",
              "freshness": {
                "status": "not_checked",
                "tool": "lucy_freshness",
                "note": "Call lucy_freshness for metadata freshness before presenting freshness-sensitive answers."
              },
              "truncation": "unknown; upstream did not expose a truncated flag"
            }
          }
        }
      },
      "jsonrpc": "2.0",
      "id": "tools/call-1797218853984"
    }
  },
  "MEV-05": {
    "status": "FAIL",
    "detail": "starrocks-req0246/_schema/lucy_demo.yaml: expected STARROCKS_IDENTIFIER_QUOTE_UNCLOSED, got 200 {\"ok\":true,\"data\":{\"valid\":false,\"validationId\":\"val_20261214_032734_076_72633db1\",\"files\":[],\"changedSources\":[],\"diff\":\"\",\"warnings\":[],\"errors\":[{\"code\":\"INVALID_FILENAME\",\"message\":\"文件名 starrocks-req0246/_schema/lucy_demo.yaml 非法\",\"filePath\":\"starrocks-req0246/_schema/lucy_demo.yaml\"}]}}",
    "startedAt": "2026-12-14T03:27:34.034Z",
    "evidence": {
      "ok": true,
      "data": {
        "valid": false,
        "validationId": "val_20261214_032734_076_72633db1",
        "files": [],
        "changedSources": [],
        "diff": "",
        "warnings": [],
        "errors": [
          {
            "code": "INVALID_FILENAME",
            "message": "文件名 starrocks-req0246/_schema/lucy_demo.yaml 非法",
            "filePath": "starrocks-req0246/_schema/lucy_demo.yaml"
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
- 自动臂通过：MEV-R0
- 手工子臂缺口：无
- 本跑次仅证明 REQ-0246 自动子集；≠ 可上线
