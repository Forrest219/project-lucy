# 09-A 复跑 r2（demo 栈）— 诊断级 PASS

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-08（Asia/Shanghai） |
| 席位 | Cursor Agent |
| 套件 | `UAT-SUITE-INTERACTIVE-READ-RESILIENCE` — 09-A |
| 候选 | `lucy-v0.40 @ aa368ae0`（`gitDirty=true`，demo 栈 `compose-lucy-1`） |
| 环境 | WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp`；**无 2C/4Gi 硬限**；多栈并发 |
| 判定 | **PASS（诊断级）**；排除 `X0-088` 已知环境差集；≠ 正式 09-A 门禁证据；≠ 096 候选 A 封存 |

## 1. 首跑对照

首跑因 Docker Desktop 端口转发层重置（容器内 200／宿主 000）作废，见 [环境面登记](2026-12-08-cursor-09a-demo-env.md)。委托人重启 Docker 后重跑本节。

## 2. 09-A 正式分母

| 项 | 实测 |
|---|---|
| 命令 | `LUCY_UAT_PASSWORD=<env> node scripts/uat/uat-read-res-09-matrix.mjs --base-url http://127.0.0.1:55176 --admin-id xingchen --rounds 1 --headed=0 --out inbox/uat-096-wave2-09a-2026-12-08-r2` |
| 格数 | 87 |
| `navErrors` | **0** |
| `tabNotFound` | 0 |
| `structuralNoTab` | 8（客户端 tab 仅在 token 创建后渲染，预期形态） |
| `overBudget` | **0** |
| 回执 | 247：**246×200**，1×404（`X0-088 /api/eval/runs/8`，本栈无 run 8，已知环境差集） |
| 503 | **0** |
| display 降级 | **0**（无 `stale`／`pending`） |
| `primaryReady` | p50 **888.96 ms**／p95 **1,033.41 ms**／max **5,102.51 ms**（`X0-040 /admin/mcp-playground`） |
| 最慢格 | `X0-040` 5.10 s、`X0-041` 5.08 s、`X0-011` 1.91 s、`X0-026` 1.41 s；均 ≤ 10 s 预算 |

## 3. 判定

| 步骤 | 结果 |
|---|---|
| `interactive-read-resilience.mjs judge`（原始 247） | `FAIL`：2 findings 全部来自 `X0-088`（`first_attempt_failed`＋`unexpected_permission_result`） |
| 排除 `X0-088` 后复算（246） | **`PASS`，0 findings** |
| 裁定 | 09-A **PASS（诊断级）**；`X0-088` 记 `env_unprobeable`，不计入分母 |

## 4. 09-B dry-run

| 项 | 实测 |
|---|---|
| 命令 | `… --window 09-B --dry-run …` |
| 结果 | `POST /api/admin/ops-step-uat/display-hold` → **404 `NOT_FOUND`** |
| 判定 | **BLOCKED（环境面）**：demo 栈未启用 `LUCY_OPS_STEP_UAT=1` |

## 5. 边界

- demo 栈无 `2C/4Gi` 硬限、候选 `gitDirty=true`、多栈并发，故本跑次只作**诊断级**，不得替代正式 09-A 门禁证据。
- 09-B／09-C／09-F 的具名扣留需要 `LUCY_OPS_STEP_UAT=1` 的隔离栈；09-D 需 09-C 混压前置；10 需安全注入。
- ≠ SC-09 全绿；≠ G1／G2 封存；≠ 功能合同收口；≠ 可上线。
