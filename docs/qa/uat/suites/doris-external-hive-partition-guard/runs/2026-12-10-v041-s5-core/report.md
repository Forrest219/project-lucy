# UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD（核心）— 2026-12-10-v041-s5-core

| 元数据 | 内容 |
|---|---|
| 文档名称 | Doris 外部 Hive 分区守卫 — 核心套件跑次（合入 lucy-v0.41 后） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 核心 suite.md；镜像 `project-lucy:uat-0221-0222-v041`；`gitSha=2cc268e8`（含 merge `161e8cb6`） |
| 适用范围 | **仅核心套件**；外延见 FUP。支撑 **S5 scoped** 收口。二期 `require` 不在范围。**≠ 可上线** |
| 输出位置 | `docs/qa/uat/suites/doris-external-hive-partition-guard/runs/2026-12-10-v041-s5-core/report.md` |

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
| 卷 | `lucy-doris-sim_lucy-demo-data` 保留 |
| 模式入口 M | `PUT /api/connections/:id/partition-guard` |
| MCP 兼容 | SKIPPED（`LUCY_MCP_COMPAT=0`） |
| 探针 | `inbox/uat-0221-0222-s5-20261210-010131/run-s5-core-probes.mjs` |

## 套件判定（核心）

**PASS WITH FINDINGS** — 核心必做 PGD-R0／01（T-1）／05／06（T-1）／07（OR）全绿；Findings 不否决核心目标。外延 FUP 仍 NOT RUN。

## 用例（核心必做）

| ID | 结果 | 证据 |
|---|---|---|
| PGD-R0 | PASS | `health.json`／lab 可达 |
| PGD-01 | PASS | T-1：`pgd01-catalog-detail.json`／`lucy-catalog.json`（`partition_keys` 含 `dt`） |
| PGD-05 | PASS | `pgd05-off.json`：`hasPartitionScan=false`，查询成交；已恢复 `warn` |
| PGD-06 | PASS | `pgd06-unfiltered.json`／`pgd06-filtered.json` |
| PGD-07 | PASS | `pgd07-unknown-shapes.json`（string-or 臂） |

## Findings（不否决）

1. `health.json` 的 `gitDirty=true`：见环境表说明；不否决「合入后代码＝`2cc268e8` 树」的判定。
2. `off` 本跑次有 API＋查询证据；未与改前镜像 B 做逐字段相等（归 FUP PGD-F05）。基线标签保留：`project-lucy:day0-0221-0222`／`day0-0221-0222-pre-s5-202612100101`。
3. ID-V／D10／多来源／T-0 无块等 SC-06 余臂未跑（归 FUP）。`answer-verifiability` Spec §5 可选字段增补与字段级可见／可过滤裁剪同归 FUP；`warn` 下隐藏分区键名仍可能回显。
4. 空 `IN` 在本环境可能被查询层拒绝——记观察；完整形态矩阵归 FUP。

## 非本套件

PGD-F01–F10 → [FUP](../../doris-external-hive-partition-guard-fup/suite.md) NOT RUN；二期 `require` 不在范围。
