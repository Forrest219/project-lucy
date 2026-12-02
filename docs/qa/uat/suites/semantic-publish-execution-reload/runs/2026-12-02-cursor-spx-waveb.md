# UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION 跑次 — Wave B（S5 取证）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-02（Asia/Shanghai） |
| 套件 | `UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION` / REQ-0148 |
| 撰写 | Cursor（批次计划 Wave B） |
| **总结论** | **PASS**（R0／01／02／03／04／05／06／07 全绿） |
| gitSha | `d7f6cf609c47f08c3c242d1b454188a857448cb7`（dirty：含 Wave B 工作台轮询／夹具文档） |
| 环境 | 本机 demo Docker；`uat:scale-baseline:check:target-3m` PASS；`2C／2Gi`（Memory=2147483648，NanoCpus=2e9）；KTX ready |
| WebUI | `http://127.0.0.1:55176` |
| MCP | `http://127.0.0.1:57881/mcp` |
| 证据根 | `inbox/spx-uat-20261201/evidence/` |

## 用例

| 用例 | 结果 | 证据 |
|---|---|---|
| SPX-R0 | PASS | `spx-r0-r3.json` |
| SPX-01 | PASS | `spx-01-r3.json` |
| SPX-02 | PASS | `spx-02-r3.json` |
| SPX-03 | PASS | `spx-03-r3.json` |
| SPX-04 | PASS | `spx-04-waveb-browser.json`（窗内截到「索引已生效」＋「问数面待确认」；历史页双 StatusPill；无「KTX 索引已生效」） |
| SPX-05 | PASS | `spx-05-waveb.json`（`semantic-settle-fault.json` readback_mismatch；failed＋STALE；409／429／403） |
| SPX-06 | PASS | 档位／三 Token／无窗外 503 假绿；必做全绿 |
| SPX-07 | PASS | `spx-07-waveb.json`（manifest-only failed＋STALE；disk description marker） |

## 产品补丁（本跑）

1. 工作台／发布记录：`semanticExecutionPollIntervalMs`＋旁路发布发现轮询（截窗内待确认）。
2. UAT：正式夹具写明 settle-fault 缝；证据脚本改用 fault 文件，禁止 kill/yank。

## 边界

- ≠ 可上线；≠ 客户 ksc 现场已修。
- lean 通过不计；本跑 `target-3m`。
