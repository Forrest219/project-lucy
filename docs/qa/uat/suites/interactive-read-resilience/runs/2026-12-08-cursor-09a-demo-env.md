# 09-A 复跑（demo 栈）— 环境面 BLOCKED

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-08（Asia/Shanghai） |
| 席位 | Cursor Agent |
| 套件 | `UAT-SUITE-INTERACTIVE-READ-RESILIENCE` — 09-A／09-B |
| 候选 | `lucy-v0.40 @ aa368ae0`（`gitDirty=true`，demo 栈 `compose-lucy-1`） |
| 环境 | WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp`；无 `2C/4Gi` 硬限；多栈并发 |
| 判定 | **BLOCKED（环境面）**；≠ 09-A／09-B PASS；≠ 096 候选 A 封存 |

## 1. 09-A 全量首跑

| 项 | 实测 |
|---|---|
| 命令 | `LUCY_UAT_PASSWORD=<env> node scripts/uat/uat-read-res-09-matrix.mjs --base-url http://127.0.0.1:55176 --admin-id xingchen --rounds 1 --headed=0 --out inbox/uat-096-wave2-09a-2026-12-08` |
| 起始 | `2026-12-07T16:49:58Z`（09-A 账本 `window.startedAt`） |
| 结果 | 87 格：28 格 200，`X0-031` 起 **59 个 `ERR_CONNECTION_RESET`**；`overBudget=3` |
| primaryReady | p50 532.94 ms／p95 4,558.94 ms／max 21,006.17 ms（`X0-024 /eval/field-questions`） |
| 容器内对照 | `docker exec compose-lucy-1 curl /api/health` → **200** |
| 宿主对照 | `curl http://127.0.0.1:55176/api/health` → **000（Connection reset by peer）** |
| 恢复 | 委托人重启 Docker 后恢复 200 |

**归因**：跑次中 Docker Desktop 端口转发层重置连接，容器内应用仍 200；不是产品 503，也不是 09-A 的 `stale/pending` 证据。首跑作废，不计入 09-A 分母。

## 2. 09-B dry-run

| 项 | 实测 |
|---|---|
| 命令 | `LUCY_UAT_PASSWORD=<env> node scripts/uat/uat-read-res-09-matrix.mjs --base-url http://127.0.0.1:55176 --admin-id xingchen --window 09-B --dry-run --headed=0 --out inbox/uat-096-wave2-09b-2026-12-08` |
| 结果 | `POST /api/admin/ops-step-uat/display-hold` → **404 `NOT_FOUND`** |
| 归因 | demo 栈未启用 `LUCY_OPS_STEP_UAT=1`，注入路由未注册；09-B 记 **BLOCKED（环境面）** |

## 3. 环境面缺口

| 缺口 | 影响 |
|---|---|
| demo 栈无 `2C/4Gi` 硬限 | 09-A 的 `primaryReady` 口径不可作正式门禁证据 |
| 多栈并发（4 栈、load 18–23） | 不满足 X6 宿主隔离前置 |
| 未启用 `LUCY_OPS_STEP_UAT=1` | 09-B／09-C／09-F 的具名扣留不可用 |
| 候选 `gitDirty=true` | 不能封存候选 A |

## 4. 不可主张

- ≠ 09-A／09-B PASS；≠ SC-09 全绿；≠ G1／G2 封存；≠ 功能合同收口；≠ 可上线。
- 首跑的 59 个连接重置不得记为产品 503 缺陷；仅登记为 Docker 端口转发故障。
