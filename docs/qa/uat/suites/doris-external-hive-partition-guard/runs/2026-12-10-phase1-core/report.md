# UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD（核心）— 2026-12-10-phase1-core

| 元数据 | 内容 |
|---|---|
| 文档名称 | Doris／Hive 分区护栏 — 核心套件跑次 |
| 文档类型 | Test Report |
| 版本 | v1.2（拆套后按核心必做重判） |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 核心 suite.md（2026-12-10 拆套）；镜像 `project-lucy:day0-0221-0222`；`gitSha=6d736881` |
| 适用范围 | **仅核心套件**；外延见 FUP；二期 `require` 不在范围。**≠ Spec 全量 SC 关闭 ≠ 功能合同收口 ≠ 可上线** |
| 输出位置 | `docs/qa/uat/suites/doris-external-hive-partition-guard/runs/2026-12-10-phase1-core/report.md` |

## 环境

| 项 | 值 |
|---|---|
| WebUI | http://127.0.0.1:55178 |
| MCP | http://127.0.0.1:57883/mcp |
| 镜像 ID | `sha256:73cd908cccdc1796aebdeef48aedf9dc078466b3b7dda33a0126658a72785120` |
| gitSha | `6d73688108015d644316bfc5efbd29744c6d6fc6` |
| 连接／源 | `doris-hive-part`／`detail_dt`（T-1） |
| 模式入口 M | `PUT /api/connections/:id/partition-guard` |
| MCP 兼容 | SKIPPED（`LUCY_MCP_COMPAT=0`） |

## 套件判定（核心）

**PASS WITH FINDINGS** — 核心必做 PGD-R0／01（T-1）／05／06（T-1）／07（OR）全绿；Findings 不否决核心目标。外延 FUP 仍 NOT RUN。

## 用例（核心必做）

| ID | 结果 | 证据 |
|---|---|---|
| PGD-R0 | PASS | health／lab 可达 |
| PGD-01 | PASS | T-1：`partition_keys=[{name:dt,…}]`（catalog／fixture-prep；`lucy-catalog.json`） |
| PGD-05 | PASS | `pgd05-off.json`：`hasPartitionScan=false`，查询成交；已恢复 `warn` |
| PGD-06 | PASS | `pgd06-unfiltered.json`／`pgd06-filtered.json` |
| PGD-07 | PASS | `pgd07-unknown-shapes.json`：字符串 OR → `status=unknown` 且成交 |

## Findings（不否决）

1. `off` 未与改前镜像 B 做逐字段相等（归 FUP PGD-F05）。
2. ID-V／D10／多来源／T-0 无块等 SC-06 余臂未跑（归 FUP）。
3. 空 `IN` 在本环境被查询层拒绝（无 scan 块）——记观察；完整形态矩阵归 FUP。

## 非本套件

PGD-F01–F10 → [FUP](../../doris-external-hive-partition-guard-fup/suite.md) NOT RUN；二期 `require` 不在范围。
