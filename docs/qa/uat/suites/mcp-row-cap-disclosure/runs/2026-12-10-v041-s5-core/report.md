# UAT-SUITE-MCP-ROW-CAP-DISCLOSURE（核心）— 2026-12-10-v041-s5-core

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP 行数围栏披露 — 核心套件跑次（合入 lucy-v0.41 后） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 核心 suite.md；镜像 `project-lucy:uat-0221-0222-v041`；`gitSha=2cc268e8`（含 merge `161e8cb6`） |
| 适用范围 | **仅核心套件**；外延见 FUP。支撑 **S5 scoped** 收口。**≠ 可上线** |
| 输出位置 | `docs/qa/uat/suites/mcp-row-cap-disclosure/runs/2026-12-10-v041-s5-core/report.md` |

## 环境

| 项 | 值 |
|---|---|
| WebUI | http://127.0.0.1:55178 |
| MCP | http://127.0.0.1:57883/mcp |
| 项目 | `COMPOSE_PROJECT_NAME=lucy-doris-sim` |
| 镜像 ID | `sha256:d96e5dcf011da0139c8332fda7fc5d7010cb32aa856b74f32d995bc8863352b4` |
| 镜像 tag | `project-lucy:uat-0221-0222-v041` |
| gitSha | `2cc268e804d7f79477abcda76f8db3eecb43c608` |
| gitDirty | `true`（构建时 `upgrade-lucy` 打 `dirty=1`；当时工作区含未跟踪的 REQ-0235 草案与其索引草稿，**不含**本跑次后的 S5 回写；`webui/server` 相对 `2cc268e8` 无未提交 diff） |
| 卷 | `lucy-doris-sim_lucy-demo-data` 保留（preserve check ok） |
| `project-lucy:demo` | 未改写（仍 `e8b11b72aae8`） |
| 夹具 P-A | `detail_dt`：500／1000／5000／20000；`manifest_pk` |
| MCP 兼容 | SKIPPED（`LUCY_MCP_COMPAT=0`） |
| 探针 | `inbox/uat-0221-0222-s5-20261210-010131/run-s5-core-probes.mjs` |

## 套件判定（核心）

**PASS WITH FINDINGS** — 核心必做 RCD-R0／01／02／03／04／08 全绿；Findings 不否决核心目标。外延 FUP 仍 NOT RUN（挂 v0.45.0）。

## 用例（核心必做）

| ID | 结果 | 证据 |
|---|---|---|
| RCD-R0 | PASS | `health.json` |
| RCD-01 | PASS | `rcd01-clamp.json`／`rcd01-compliant.json` |
| RCD-02 | PASS | `rcd02-integration-2500.json`／`rcd02-integration-10000-on-5k.json` |
| RCD-03 | PASS | `rcd03-short.json` |
| RCD-04 | PASS | `rcd04-cursor-5plus1.json`（`matchOracle=true`）／`rcd04-desc-first.json` |
| RCD-08 | PASS | `rcd08-initialize-markers.json`（`rowCap`／`batchHint`／`mayHaveMore`） |

## Findings（不否决）

1. `health.json` 的 `gitDirty=true`：见环境表说明；不否决「合入后代码＝`2cc268e8` 树」的判定。
2. 未做改前镜像 B 的 `_meta.guardrails`／`result` 逐项对照（归 FUP／SC-09 侧）。
3. RCD-08 本跑次含服务端握手臂；仓库侧文档勾对见同批 optional findings（`data-qa-instructions.md`／`09`／`mcp-reference.html` 已含 `rowCap`／`batchHint`／`mayHaveMore`）。全量文档臂仍归 FUP。
4. MCP 兼容面 SKIPPED；`project-lucy:debug-main` 本机缺失（对照钉，非本套件前置）。

## 非本套件

RCD-05／06／07／09 全量 → [FUP](../../mcp-row-cap-disclosure-fup/suite.md) NOT RUN。
