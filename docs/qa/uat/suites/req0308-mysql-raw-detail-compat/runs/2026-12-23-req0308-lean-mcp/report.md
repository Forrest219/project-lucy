# REQ-0308 隔离 Docker lean 纯 MCP UAT 跑次报告（2026-12-23）

| 项目 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-REQ0308-MYSQL-RAW-DETAIL-COMPAT` |
| 关联需求 / Spec | `REQ-0308` · [Spec v1.0](../../../../../../specs/lucy-20261223-req0308-mysql-raw-detail-option-diagnostics-and-compat-spec.md) |
| 候选提交 / 镜像 | `0e6a73d994140b8aecd185dedf021bd4d04052b2`（PR #203 已合入 `main`）· `project-lucy:uat-v0441-0e6a73d9`（`gitDirty=false`，`v0.44.1`，KTX `0.16.0`） |
| 环境档位与卷 | Docker `lean`（隔离栈 `lucy-uat-0307-0309`，MySQL 8.4，会话结束已复原配置并 `down` 保卷） |
| 结论 | **PASS**（MRD-R0、MRD-01–MRD-04 全部通过；功能合同收口，≠ 可上线） |

## 1. 用例执行结果

| 用例 ID | 实测观测 | 耗时 | 判定 |
|---|---|---|---|
| `MRD-R0` | 无时区基线 `demo-mysql.superstore_orders`（`row_id`/`region`/`sales`）3 次热态直查全部成交（5 行，`directRead="sent"`，`upstreamRequest="not_sent"`） | 35–51 ms（中位 38 ms） | PASS |
| `MRD-01` | `demo-db` 设 `+08:00` + `ktx.yaml` 配 `timezone: Asia/Shanghai`：3 次热态直查全部成交（5 行，`stage="read"`、`outcome="ok"`、`directRead="sent"`）；公开回执 `publicContainsDetailExecution=false`、`publicContainsUnsupportedKey=false` | 40–47 ms（中位 43 ms） | PASS |
| `MRD-02` | `ktx.yaml` 配 `timezone: America/New_York`：fail-closed 拒绝（`isError=true`），公开回执零泄露（`detailExecution`/`unsupportedOptionKey`/`demo-db`/`lucy_demo` 均 `false`）；管理员 `access_log`（id=57）与 `trace_events`（id=86）均落盘 `stage="config"`、`cause="unsupported_option"`、`unsupportedOptionKey="timezone"`、`directRead="not_sent"` | 29 ms（配置阶段 5 ms） | PASS |
| `MRD-03` | Finding 实证：当 `demo-db` 为默认 `@@global.time_zone='SYSTEM'` 而 `ktx.yaml` 配 `Asia/Shanghai`（映射 `+08:00`）时，`verifyMysqlSessionProbe` 按既有安全契约拒绝直查（`stage="config"`、`cause="unsupported_option"`），不静默偏离服务端时区 | 87 ms | PASS |
| `MRD-04` | 定向单测全绿：`plain-mysql-detail-connection.test.ts`（38）、`published-plain-mysql-detail.test.ts`（17）、`req0270-detail-execution-diagnostics.test.ts`（15）、`plain-mysql-raw-detail-regression.test.ts`（覆盖 `FP17-03`/`FP17-05`），所属 10 套件共 159/159 PASS | — | PASS |

## 2. MCP 局部计时对照（`mip local`）

| 计时项 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | 普通 MySQL 物理表原生直查（无时区对照 vs `Asia/Shanghai` 受控映射，各 3 次热态） | 35-51 ms | 40-47 ms |

## 3. 原始证据

- 实机纯 MCP、MySQL 8.4 会话与审计/Trace 采样：[`req0308-uat.json`](req0308-uat.json)
- 自动化单测：4 个 MySQL 直查/诊断/回归测试文件全绿（归属于 10 套件 159/159 PASS）。
