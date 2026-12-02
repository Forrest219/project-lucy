# Runs — UAT-SUITE-INTEGRATION-MCP-CAP

正式跑次文件命名：

| 档 | 命名 | 说明 |
|---|---|---|
| 冒烟／合同形状 | `YYYY-MM-DD-<runner>-imc-<tag>.md` 或历史 `YYYY-MM-DD-integration-mcp-capacity.md` | 可 `PASS WITH FINDINGS` |
| **高压收口** | `YYYY-MM-DD-<runner>-imc-hp.md` | 须覆盖 `UAT-IMC-HP-R0`／01–05；主张功能合同收口前必过 |

## 已登记

| 日期 | 档 | 判定 | 链接 |
|---|---|---|---|
| 2026-11-28 | 冒烟正式 | **PASS WITH FINDINGS**（F1–F5） | [2026-11-28-integration-mcp-capacity](2026-11-28-integration-mcp-capacity.md) |
| 2026-11-28 | 高压收口 | **PASS**（含 HP-02 补跑；闭合 F1–F5） | [2026-11-28-imc-hp](2026-11-28-imc-hp.md) |
| 2026-12-02 | SC-11 语言客户端 | **PASS**（Python／Java 的四个真实查数场景和失败处理） | [2026-12-02-codex-imc-client](2026-12-02-codex-imc-client.md) |
| 2026-12-02 | SC-11 A–G | **PASS**（完整数据对照、千行／超限、11 分片和六路同窗） | [2026-12-02-codex-imc-client-pressure](2026-12-02-codex-imc-client-pressure.md) |
| 2026-12-02 | SC-11 H | **PASS**（前台帮助、下载、分片与运维打标） | [2026-12-02-codex-imc-self-service](2026-12-02-codex-imc-self-service.md) |

压力跑次至少包含候选 gitSha／dirty、镜像、资源档、预注册通过线表、用例判定、sentinel 摘要、HEALTHCHECK 备注。高压跑次另记 T1 回填、慢源／大包命中、测程窗长及 hold 实测。语言客户端跑次按 `UAT-IMC-11-CLIENT` 记录两端版本、A–G 场景、独立 SQL、失败处理和压测计量。
