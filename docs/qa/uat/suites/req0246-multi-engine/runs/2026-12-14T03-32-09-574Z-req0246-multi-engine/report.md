# REQ-0246 UAT 跑次记录 — 2026-12-14T03-32-09-574Z-req0246-multi-engine

## 元数据

| 项 | 值 |
|---|---|
| 跑次 ID | `2026-12-14T03-32-09-574Z-req0246-multi-engine` |
| 日期（UTC） | 2026-12-14T03:32:09.575Z |
| 操作人 | zhangxingchen |
| 套件 | `UAT-SUITE-REQ0246-MULTI-ENGINE-VALIDATION` |
| 总账 | **REQ-0246** |
| 环境档位 | `lean`（隔离 Docker） |
| Compose 项目 | `lucy-req0246-sr-uat` |
| 镜像 | `project-lucy:req0246-multi-engine-uat` |
| 镜像 ID | `sha256:18cdb330e2447c0dee72ea98f47ec6236d3776c011127d8ca3101a0b79da9309` |
| 平台 | `darwin/arm64` |
| `gitSha` | `acf913b8683159e443d0166ce3198026252bc86e` |
| `gitDirty` | `1` |
| KTX 版本 | `0.16.0` |

## 用例结果

| 用例 | 判定 | 说明 |
|---|---|---|
| `MEV-R0` | PASS | {"sql":"NOT RUN (sqlserver out of scope)","sr":"2","tools":["connection_list","wiki_search","wiki_read","lucy_catalog","lucy_read_source","lucy_query","lucy_explain_query","lucy_freshness","lucy_begin_question","lucy_continue_question"],"bundledKtxVersion":"0.16.0"} |
| `MEV-03` | PASS | 自动臂 PASS；手工子臂：成功形态与纯 MySQL 反例已执行；trimmed／fail-closed 需先发布字段暴露台账（fixtures.md §6）。 |
| `MEV-04` | NOT RUN | 受控 MCP 载荷臂见 fixtures.md §4；运行器不自动切换上游。 |
| `MEV-05` | PASS | 自动臂 PASS；手工子臂：六载体未闭合反引号已自动执行；合法转义与 Doris 隔离为手工臂（cases.md MEV-05）。 |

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
    "startedAt": "2026-12-14T03:32:05.489Z"
  },
  "MEV-03": {
    "status": "PASS",
    "detail": "自动臂 PASS；手工子臂：成功形态与纯 MySQL 反例已执行；trimmed／fail-closed 需先发布字段暴露台账（fixtures.md §6）。",
    "startedAt": "2026-12-14T03:32:05.841Z",
    "manualGap": "成功形态与纯 MySQL 反例已执行；trimmed／fail-closed 需先发布字段暴露台账（fixtures.md §6）。"
  },
  "MEV-05": {
    "status": "PASS",
    "detail": "自动臂 PASS；手工子臂：六载体未闭合反引号已自动执行；合法转义与 Doris 隔离为手工臂（cases.md MEV-05）。",
    "startedAt": "2026-12-14T03:32:05.961Z",
    "manualGap": "六载体未闭合反引号已自动执行；合法转义与 Doris 隔离为手工臂（cases.md MEV-05）。"
  },
  "MEV-04": {
    "status": "NOT RUN",
    "detail": "受控 MCP 载荷臂见 fixtures.md §4；运行器不自动切换上游。"
  }
}
```

## 总判定

- 自动子集：**PASS**
- 套件总判定：**PASS WITH GAP（自动子集 PASS，剩余手工臂见 §未验证范围）**
- 自动臂通过：MEV-R0、MEV-03、MEV-05
- 手工子臂缺口：MEV-03、MEV-05
- 本跑次仅证明 REQ-0246 自动子集；≠ 可上线
