# UAT-DIV kscc Agent：注入后立刻问询 — 2026-12-05

| 键 | 值 |
|---|---|
| 套件 | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 档位 | MySQL **scale**（日／小时表 bootstrap ≥1万行）＋ lean 活表 |
| 引擎 | MySQL `compose-demo-db-1`／`dataforai` |
| WebUI | `http://127.0.0.1:55177` |
| MCP | `http://127.0.0.1:57882/mcp` |
| 容器 | `compose-lucy-1` healthy |
| Agent | `demo_agent`／Role `demo_readonly`（标签 `div-kscc-v2`；明文不入库） |
| 问询通道 | `kscc -p --bare --strict-mcp-config --no-session-persistence --dangerously-skip-permissions`（委托人授权）；**输出格式＝`text`**（未用 stream-json／json 轨迹） |
| 实例 | `lucyVersion=0.40.0` |
| 总判 | **10/10 PASS**（另含 09b 清会话二次 inject；以 **r2 干净重跑**为准）；同表零 Lucy 运维；≠ 功能合同收口；≠ 可上线 |

## 跑次批次与证据目录

| 批次 | 目录 | 说明 |
|---|---|---|
| v1（初跑，保留） | [`inbox/div-kscc-20261205/`](../../../../../../inbox/div-kscc-20261205/) | 交叉验证发现 Scene **01／03** `inject status=1` 且 `before==after`；Scene **05** `status=0` 但 `before==after`（非真 `0→N`）。报告曾记 10/10 但未披露上述事实——**本表不以 v1 为收口证据**。 |
| **r2（收口证据）** | [`inbox/div-kscc-20261205-r2/`](../../../../../../inbox/div-kscc-20261205-r2/) | 先 `bootstrap-scale mysql`＋`bootstrap mysql`，确认 Nov 基线 **0**；再全量 10 场＋09b。脚本幂等修复后 `inject status=0`，01／03／05 为真 **`0→N`**。 |

凭据仅 `/private/tmp/lucy-div-kscc-20261205/`（0600）；inbox 证据无 Bearer／密码。

## 清除记录口径

- **已清**：每场独立 `kscc -p` 进程、独立工作目录子目录、`--no-session-persistence`、独立 `mcp.json`；09→09b 强制新会话。
- **未洗绿**：未删 `audit.sqlite`／共享会话。

## 前置（夹具一次，不算注入后运维）

- r2：`bootstrap-scale mysql`＋`bootstrap mysql` → `baseline-nov.tsv` 日／小时／lean Nov 均为 **0**。
- 语义：日／小时 live 已在 schema Manifest＋overlay；`enabled_tables`／ACL 含 `uat_fresh_day_sales`／`uat_fresh_hour_sales`（前置就绪，**注入后零 Lucy 运维**）。
- 注入后：**禁止** reindex／重启／改启用表。

## 场次矩阵（r2：注入 → 立刻 kscc 问询 → SQL oracle）

证据根：[`inbox/div-kscc-20261205-r2/`](../../../../../../inbox/div-kscc-20261205-r2/)。逐场见 `scenes/<id>/`：`prompt.txt`／`answer.txt`／`oracle-*.tsv`／`inject.log`／`verdict.json`／`kscc-meta.json`（`outputFormat=text`）。

| # | 注入 | inject status | Oracle before → after | Agent 答与判定 | 耗时 |
|---|---|---|---|---|---|
| 01 | `inject-scale-day` | **0** | day Nov **`0/0.00` → `1500/95430.00`**（真 0→N） | 报 1,500／95,430.00 → **PASS** | ~26s |
| 02 | 追加 5 行日表 | **0** | **`1500/95430.00` → `1505/400435.00`** | 报 1,505／400,435.00 → **PASS** | ~13s |
| 03 | `inject-scale-hour` | **0** | hour 11-01 **`0/0.00` → `240/1836.00`**（真 0→N） | 报 240／1,836.00 → **PASS** | ~24s |
| 04 | 抬高峰 18:00 upsert | **0** | 顶峰由 23:00→**18:00／266732.60** | 正确指认 18:00 → **PASS** | ~25s |
| 05 | lean `inject-nov` | **0** | 活表 Nov **`0/0.00` → `3/1350.00`**（真 0→N） | 报 3／1350.00 → **PASS** | ~10s |
| 06 | 日表按区追加 | **0** | EAST／WEST 额上升（EAST 145297→150297） | 分区金额表 → **PASS** | ~12s |
| 07 | 点名 18:00 桶 | **0** | **`266732.60/10` → `279077.60/11`** | 桶合计／行数 → **PASS** | ~17s |
| 08 | lean EAST posted／draft | **0** | posted 1→2；出现 draft | 分 status 可见 → **PASS** | ~35s |
| 09 | 日表再 +1 行 | **0** | 行数 **`1507` → `1508`** | 报 1,508 → **PASS** | ~19s |
| 09b | 清会话后再 +1 | **0** | 行数 **`1508` → `1509`** | 报 1,509（非会话缓存）→ **PASS** | ~23s |
| 10 | 清空 Nov lean → `inject-nov` | **0** | **`5/2193.00` → `3/1350.00`** | 报 3／1,350.00 → **PASS** | ~19s |

## 结论

在本机 Docker compose MySQL 上，经 **r2 干净基线重跑**，**同表只写行、零 Lucy 运维**后，真实 kscc Agent（`text` 模式）自然语言问询能立刻读到新数；Scene 01／03／05 均为真 **`0→N`**，全场 `inject status=0` 且 `before≠after`。  
v1 目录保留供对照，不作为收口。本跑次证明 Agent 臂即时性；**不**主张 SelectDB→Hive（`DIV-SH-*`）或 Doris 内表已通。

## 禁止项核对

- 未使用客户表
- 跑次未写入 Bearer／密码
- 未删共享审计洗绿
- 注入后未做 Lucy reindex／重启
