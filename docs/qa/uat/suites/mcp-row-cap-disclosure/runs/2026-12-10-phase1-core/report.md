# UAT-SUITE-MCP-ROW-CAP-DISCLOSURE（核心）— 2026-12-10-phase1-core

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP 行数围栏披露 — 核心套件跑次 |
| 文档类型 | Test Report |
| 版本 | v1.2（拆套后按核心必做重判） |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 核心 suite.md（2026-12-10 拆套）；镜像 `project-lucy:day0-0221-0222`；`gitSha=6d736881` |
| 适用范围 | **仅核心套件**；外延见 FUP。**≠ Spec 全量 SC 关闭 ≠ 功能合同收口 ≠ 可上线** |
| 输出位置 | `docs/qa/uat/suites/mcp-row-cap-disclosure/runs/2026-12-10-phase1-core/report.md` |

## 环境

| 项 | 值 |
|---|---|
| WebUI | http://127.0.0.1:55178 |
| MCP | http://127.0.0.1:57883/mcp |
| 镜像 ID | `sha256:73cd908cccdc1796aebdeef48aedf9dc078466b3b7dda33a0126658a72785120` |
| gitSha | `6d73688108015d644316bfc5efbd29744c6d6fc6` |
| 夹具 P-A | `detail_dt`：500／1000／5000／20000；`manifest_pk` |
| MCP 兼容 | SKIPPED（`LUCY_MCP_COMPAT=0`） |

## 套件判定（核心）

**PASS WITH FINDINGS** — 核心必做 RCD-R0／01／02／03／04／08 全绿；Findings 不否决核心目标。外延 FUP 仍 NOT RUN。

## 用例（核心必做）

| ID | 结果 | 证据 |
|---|---|---|
| RCD-R0 | PASS | `health.json` |
| RCD-01 | PASS | `rcd01-clamp.json`／`rcd01-compliant.json` |
| RCD-02 | PASS | `rcd02-integration-*.json` |
| RCD-03 | PASS | `rcd03-short.json`（短页臂） |
| RCD-04 | PASS | `rcd04-cursor-5plus1.json` `matchOracle=true`；`rcd04-desc-first.json` |
| RCD-08 | PASS | `rcd08-initialize-markers.json` |

## Findings（不否决）

1. 未做改前镜像 B 的 `_meta.guardrails`／`result` 逐项对照（归 FUP／SC-09 侧）。
2. RCD-08 仅服务端握手臂；文档全量勾对归 FUP。
3. MCP 兼容面 SKIPPED；`project-lucy:debug-main` 本机缺失（对照钉，非本套件前置）。

## 非本套件

RCD-05／06／07／09 全量 → [FUP](../../mcp-row-cap-disclosure-fup/suite.md) NOT RUN。
