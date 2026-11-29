# UAT-SUITE-AUDIT-EVIDENCE-A1

| 元数据 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-AUDIT-EVIDENCE-A1` |
| 需求 | **REQ-0127** |
| Spec | [lucy-20261129-audit-evidence-chain-a1-spec.md](../../../specs/lucy-20261129-audit-evidence-chain-a1-spec.md)（**v1.0**） |
| 合同载体 | `GET /api/admin/audit/export-pack-v2` |
| 环境 | 本机 Docker demo **scale 档（强制）**；管理 API 为主；浏览器臂：`/admin/audit` **1920×1080**＋即时计时 |
| 状态 | **用例设计已登记**；**NOT RUN**（S3 开发授权已获得；正式跑次须实现＋seed 就绪后执行） |
| 边界 | ≠ 功能合同收口；≠ UAT PASS；≠ 可上线；≠ A2／B／C |

## 目标

证明合同载体证据包满足 SC-A1-01–06。

## 环境与规模（强制 scale）

| 项 | 要求 |
|---|---|
| 升档 | `npm run demo:upgrade:scale` **或** `npm run uat:scale-baseline:ensure`（栈已 healthy） |
| 开跑门禁 | `npm run uat:scale-baseline` **退出码 0** |
| lean 栈 | 依赖本段的用例（含 **UAT-AEC-03** 规模臂及凡断言万行／多 Agent 者）→ **`BLOCKED`**，**不得 PASS** |
| 调用流水 | `access_log`（或等价）**≥ 10_000** |
| 去重 Agent | **≥ 5** |
| 问询类型 | **≥ 2**：`reported`＋`inferred`；`inquiryKind` 业务／管理各 **≥ 1**（库内可得时） |
| 规模文档 | [fixtures.md](./fixtures.md) |

## 夹具与注入

| 项 | 规格 |
|---|---|
| Seed（complete 可达） | confirmed 问询＋关联 call，且同时满足：① `permission_snapshot_hash` 非空；② `permission_snapshots` 表存在该 hash 行；③ 该 call ≥1 条 `access_log_sources`；④ call `ledger_seq` 非空且 ≤ 导出 S、归属／修订基线可定位。脚本：**`scripts/uat/seed-audit-evidence-a1.mjs`**（Seed-A1 实现期）；口径见 [fixtures.md](./fixtures.md) |
| 空窗分支 | 无调用时间窗：complete 失败；diagnostic 可出且不足项含 **`empty_scope`** → **UAT-AEC-08** |
| 投影滞后 | **已钉死**：测试专用钩子制造 lag（Spec §8）。钩子未就绪不得主张 UAT-AEC-02 PASS |
| list↔v2 参数 | `since`→`from`，`until`→`until`，`user`→`userId`（ISO／Agent id）；超集筛选不进 v2 合同窗（Spec §3.0） |

## 用例

| ID | 映射 SC | 端点／面 | 步骤摘要 | 期望 |
|---|---|---|---|---|
| UAT-AEC-R0 | 预备 | demo scale＋seed | `uat:scale-baseline`=0；healthy；登录；complete 可达夹具就位 | 前置满足 |
| UAT-AEC-01 | SC-A1-01 | `export-pack-v2` | 追平＋可达窗拉包；解析 manifest | §5.2 键存在；`asOf` 与 `ledgerUpperSeq` 同值 |
| UAT-AEC-02 | SC-A1-02 | `mode=complete` | 钩子注入 lag 后 complete | 非假完整 zip |
| UAT-AEC-03 | SC-A1-03 | list＋v2 | 先 list 后 pack；单页未截断；参数名按 §3.0 映射；八桶经 `readPrimaryStatus` | 一致（scale 栈） |
| UAT-AEC-04 | SC-A1-04 | v2 包 | turns↔calls 串链 | 可串或 missing 显式 |
| UAT-AEC-05 | SC-A1-05 | v2 包 | 主链 CSV＋manifest | 无 out_of_scope 通道行 |
| UAT-AEC-06 | SC-A1-06 | diagnostic＋UI | `confirm_diagnostic=true`；浏览器文案 | 不足项非空；无「正式保全」「SOX」；不指 v1 |
| UAT-AEC-07 | 交互合同 | UI | 超集筛选导出时范围披露或剥离 | 无静默丢筛 |
| UAT-AEC-08 | 空窗／B8 | diagnostic | 空窗 diagnostic | 含 **`empty_scope`** |

## 浏览器臂（必做）

- 视口 1920×1080；挂 `UAT-AEC-06`／`UAT-AEC-07`；与 API 耗时分列。

## 跑次

见 [runs/2026-11-29-cursor-aec-wave2.md](runs/2026-11-29-cursor-aec-wave2.md)（INDEX 现值 PASS WITH GAP）。