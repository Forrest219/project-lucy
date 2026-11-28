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

每份跑次至少包含：候选 gitSha／dirty、镜像、资源档、预注册通过线表、用例判定、sentinel 摘要、HEALTHCHECK 备注、≠ 可上线声明。高压跑次另须：T1 回填、慢源／大包命中证据、主档 10／加压 20 窗长、hold 等待实测秒数。
