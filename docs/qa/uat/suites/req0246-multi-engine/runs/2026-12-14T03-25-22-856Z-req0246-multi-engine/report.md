# REQ-0246 UAT 跑次记录 — 2026-12-14T03-25-22-856Z-req0246-multi-engine

## 元数据

| 项 | 值 |
|---|---|
| 跑次 ID | `2026-12-14T03-25-22-856Z-req0246-multi-engine` |
| 日期（UTC） | 2026-12-14T03:25:22.858Z |
| 操作人 | zhangxingchen |
| 套件 | `UAT-SUITE-REQ0246-MULTI-ENGINE-VALIDATION` |
| 总账 | **REQ-0246** |
| 环境档位 | `lean`（隔离 Docker） |
| Compose 项目 | `lucy-req0246-uat` |
| 镜像 | `project-lucy:req0246-multi-engine-uat` |
| 镜像 ID | `sha256:e78276ac84fa9417afbbd72e70d9ecf1586bcb9e3f0388d3b7c43139774171f5` |
| 平台 | `darwin/arm64` |
| `gitSha` | `d8c2367e3fcddb7418b3a24ca51c21c144d8c965` |
| `gitDirty` | `1` |
| KTX 版本 | `0.16.0` |

## 用例结果

| 用例 | 判定 | 说明 |
|---|---|---|
| `MEV-R0` | PASS | {"sql":"6 600 3","sr":"NOT RUN (starrocks out of scope)","tools":["connection_list","wiki_search","wiki_read","lucy_catalog","lucy_read_source","lucy_query","lucy_explain_query","lucy_freshness","lucy_begin_question","lucy_continue_question"],"bundledKtxVersion":"0.16.0"} |
| `MEV-01` | PASS | append matrix + known/three-part warnings；自动臂 PASS；手工子臂：append 矩阵与 known/three-part warning 已执行；bracket／slash／control／semicolon／acknowledgeQueryBindRisk 为手工臂（cases.md MEV-01）。 |
| `MEV-02` | PASS | 自动臂 PASS；手工子臂：真实 208 与三段／knownSchema 反例已执行；受控中文文本与 withRecovery 合并为手工臂（fixtures.md §4）。 |
| `MEV-06` | PASS | 自动臂 PASS；手工子臂：自污染／枚举失败／显式白名单已执行；探针悬挂、60s 缓存、KTX 键名容错为手工臂（cases.md MEV-06）。 |
| `MEV-07` | PASS | 自动臂 PASS；手工子臂：dryRun 缺省 table 拒绝已执行；三段名 enabled-tables 闭环为手工臂（cases.md MEV-07）。 |
| `MEV-09` | PASS | 自动臂 PASS；手工子臂：audit 脱敏扫描已执行；hint 固定模板／长度上限／日志注入为手工臂（cases.md MEV-09）。 |
| `MEV-10` | PASS | four vitest files green; smoke manual；自动臂 PASS；手工子臂：四个 vitest 文件由运行器执行；smoke:p0:sqlserver-demo 与三份 diff 清单为手工臂（cases.md MEV-10）。 |

> 自动子集只覆盖确定性探针；`NOT RUN` 的用例必须按
> [`cases.md`](../../cases.md) 手工执行后另写跑次，**不得**把本报告当作
> 整套 PASS。

## 证据

```json
{
  "MEV-R0": {
    "status": "PASS",
    "detail": {
      "sql": "6 600 3",
      "sr": "NOT RUN (starrocks out of scope)",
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
    "startedAt": "2026-12-14T03:25:06.668Z"
  },
  "MEV-01": {
    "status": "PASS",
    "detail": "append matrix + known/three-part warnings；自动臂 PASS；手工子臂：append 矩阵与 known/three-part warning 已执行；bracket／slash／control／semicolon／acknowledgeQueryBindRisk 为手工臂（cases.md MEV-01）。",
    "startedAt": "2026-12-14T03:25:07.424Z",
    "manualGap": "append 矩阵与 known/three-part warning 已执行；bracket／slash／control／semicolon／acknowledgeQueryBindRisk 为手工臂（cases.md MEV-01）。"
  },
  "MEV-02": {
    "status": "PASS",
    "detail": "自动臂 PASS；手工子臂：真实 208 与三段／knownSchema 反例已执行；受控中文文本与 withRecovery 合并为手工臂（fixtures.md §4）。",
    "startedAt": "2026-12-14T03:25:09.539Z",
    "manualGap": "真实 208 与三段／knownSchema 反例已执行；受控中文文本与 withRecovery 合并为手工臂（fixtures.md §4）。"
  },
  "MEV-06": {
    "status": "PASS",
    "detail": "自动臂 PASS；手工子臂：自污染／枚举失败／显式白名单已执行；探针悬挂、60s 缓存、KTX 键名容错为手工臂（cases.md MEV-06）。",
    "startedAt": "2026-12-14T03:25:13.819Z",
    "manualGap": "自污染／枚举失败／显式白名单已执行；探针悬挂、60s 缓存、KTX 键名容错为手工臂（cases.md MEV-06）。"
  },
  "MEV-07": {
    "status": "PASS",
    "detail": "自动臂 PASS；手工子臂：dryRun 缺省 table 拒绝已执行；三段名 enabled-tables 闭环为手工臂（cases.md MEV-07）。",
    "startedAt": "2026-12-14T03:25:14.530Z",
    "manualGap": "dryRun 缺省 table 拒绝已执行；三段名 enabled-tables 闭环为手工臂（cases.md MEV-07）。"
  },
  "MEV-09": {
    "status": "PASS",
    "detail": "自动臂 PASS；手工子臂：audit 脱敏扫描已执行；hint 固定模板／长度上限／日志注入为手工臂（cases.md MEV-09）。",
    "startedAt": "2026-12-14T03:25:14.548Z",
    "manualGap": "audit 脱敏扫描已执行；hint 固定模板／长度上限／日志注入为手工臂（cases.md MEV-09）。"
  },
  "MEV-10": {
    "status": "PASS",
    "detail": "four vitest files green; smoke manual；自动臂 PASS；手工子臂：四个 vitest 文件由运行器执行；smoke:p0:sqlserver-demo 与三份 diff 清单为手工臂（cases.md MEV-10）。",
    "startedAt": "2026-12-14T03:25:14.615Z",
    "manualGap": "四个 vitest 文件由运行器执行；smoke:p0:sqlserver-demo 与三份 diff 清单为手工臂（cases.md MEV-10）。"
  }
}
```

## 总判定

- 自动子集：**PASS**
- 套件总判定：**PASS WITH GAP（自动子集 PASS，剩余手工臂见 §未验证范围）**
- 自动臂通过：MEV-R0、MEV-01、MEV-02、MEV-06、MEV-07、MEV-09、MEV-10
- 手工子臂缺口：MEV-01、MEV-02、MEV-06、MEV-07、MEV-09、MEV-10
- 本跑次仅证明 REQ-0246 自动子集；≠ 可上线
