# UAT-AEC 夹具与规模下限（Wave 1 Seed-A1）

> 实现脚本：`scripts/uat/seed-audit-evidence-a1.mjs`。口径与 [suite.md](./suite.md) 规模段一致；全局水位见 [scale-baseline.md](../../scale-baseline.md)。

## 环境档位（强制）

| 项 | 要求 |
|---|---|
| 栈 | 本机 Docker demo **scale 档** |
| 升档 | `npm run demo:upgrade:scale` **或** 栈已 healthy 时 `npm run uat:scale-baseline:ensure` |
| 开跑门禁 | `npm run uat:scale-baseline` **退出码 0** |
| lean 栈 | 凡依赖本规模下限的用例标 **`BLOCKED`**，**不得**主张 PASS |

## 造数顺序（推荐）

```bash
# 1) 规模水位（幂等；已达标则跳过大部分步骤）
npm run uat:scale-baseline:ensure
npm run uat:scale-baseline          # 开跑门禁：须退出码 0

# 2) A1 套件增量（在 scale 审计行之上注入 complete-可达锚点与多样性样本）
node scripts/uat/seed-audit-evidence-a1.mjs

# 可选：审计行 <10k 时由本脚本代为调用百万行灌库（勿在 lean 栈误用）
node scripts/uat/seed-audit-evidence-a1.mjs --ensure-scale

# 只读计数（不写库）
node scripts/uat/seed-audit-evidence-a1.mjs --dry-run
```

覆盖环境变量：`UAT_LUCY_CONTAINER`（默认 `compose-lucy-1` 或 `project-lucy-lucy-1`）、`LUCY_DEMO_WEBUI_HOST_PORT`（默认 **55176**）。

**策略：** 若 `access_log` 已 ≥ 套件下限（10k），脚本**只**删除并重灌 `request_id` 前缀 `uat-aec-a1-` 的增量行，**不**重复造百万 scale 行。

## 数据规模下限（委托人 2026-11-29）

| 维度 | 下限 | 计数口径 |
|---|---|---|
| 调用流水 | **≥ 10_000** | `access_log` 全表 `COUNT(*)` |
| 去重 Agent | **≥ 5** | `COUNT(DISTINCT user_id)` |
| 问询类型 | **≥ 2** | `conversation_turns.question_source IN ('reported','reported_tool')` ＋ `inferred_turns` 均 ≥1 |
| `inquiryKind` | 业务／管理 **各 ≥ 1** | 业务＝`reported`→`real`；管理＝`inferred` 且 `question_summary` 以 `会话建立：` 开头→`session_visit`（见 `audit-inquiry-kind.ts`） |

脚本结束打印 JSON：`accessLog`／`agents`／`reported`／`inferred`／`completeAnchor`／`floorsMet`。

## Agent 与命名约定

| 用途 | 约定 |
|---|---|
| complete 锚点 Agent | `uat_agent_001` |
| 多样性样本 Agent | `uat_agent_001`…`uat_agent_005` |
| 请求／轮次前缀 | `uat-aec-a1-*`（幂等清理键） |
| complete 锚点 turn | `uat-aec-a1-complete-turn` |
| complete 锚点 call | `request_id=uat-aec-a1-complete-req` |
| 权限快照 hash | 固定 SHA-256（脚本打印 `completeSnapshotHash`） |

scale 档 500 人口由 `seed-scale-access.mjs` 提供；本脚本不新增 ACL 身份。

## complete 可达（SC-A1-04）

锚点 call 同时满足：

1. `conversation_turns`：`uat-aec-a1-complete-turn`，`question_source=reported`，`association_status=confirmed`  
2. `access_log`：`lucy_turn_id`／`effective_turn_id` 指向该 turn；`association_status=confirmed`  
3. `permission_snapshot_hash` 非空，且 `permission_snapshots` 存在同行  
4. ≥1 条 `access_log_sources`（`superstore_orders`）  
5. `ledger_seq` 非空，为注入时 `MAX(ledger_seq)+N`，可定位于导出上界 S  

另含 2 条 `reported_tool`、2 条业务 `inferred`、1 条 `session_visit` 管理样本。

### as-of 元数据（F-02／UAT-AEC-01）

Scale 审计灌库直写 SQLite，**不**经 WebUI `ensureAsOfBaseline`。Seed-A1 在 `access_log_asof_meta` **尚无** `attribution_journal_baseline_seq` 时写入 **`0`**（与 `webui/tests/performance/fixtures/audit-ledger-fixture.ts` 夹具同口径；**不**覆盖已有基线）。

脚本结束 JSON 含 `attributionJournalBaselineSeq`、`completeAnchorTs`、`completeAnchorLedgerSeq`。

### UAT-AEC-01 窄窗（complete 可达）

Scale 行绝大部分 `ledger_seq IS NULL`；**不得**无筛选 `mode=complete`（会撞 `unpositioned_row`／`as_of_s_unprovable`）。须钉 **锚点 Agent** + **含锚点 `ts` 的窄时间窗**：

```text
GET /api/admin/audit/export-pack-v2
  ?mode=complete
  &userId=uat_agent_001
  &from=<completeAnchorTs 前 2h，ISO>
  &until=<completeAnchorTs 后 2h，ISO>
```

`completeAnchorTs` 取 seed 输出；示例形状：`from=2026-11-29T03:26:27.146Z&until=2026-11-29T07:26:27.146Z`（以当次 seed 为准）。

期望：**200** zip；`manifest.json` 内 `exportMode=complete`、`combinedComplete=true`、`asOf`＝`ledgerUpperSeq`。

## 空窗分支（UAT-AEC-08）

构造**无调用**时间窗（勿用 `scope_empty`）：

```text
GET /api/admin/audit/export-pack-v2
  ?from=2099-01-01T00:00:00.000Z
  &until=2099-01-02T00:00:00.000Z
  &mode=diagnostic
  &confirmDiagnostic=true
```

期望：`mode=complete` 失败；diagnostic 包 `diagnosticIncomplete` 含不足项码 **`empty_scope`**。

## 投影滞后（UAT-AEC-02）

Spec §8 **钉死 (a) 测试专用钩子**制造 `projection.lag > 0`，使 `mode=complete` 在 lag 未追平前失败闭包（非假完整 zip）。

**触发步骤（2026-11-29 已落地）：** 仅当进程 `LUCY_WEBUI_TEST_PROFILE=1`（demo health 含 `insecureTestProfile:true`）时，请求头 `x-lucy-uat-projection-lag: 1` 把 `export-pack-v2` 的 `mode=complete` 打成未追平：HTTP **409**，`error.code=PROJECTION_NOT_CAUGHT_UP`，**不**返回宣称完整的 zip。未开测试档时该头被忽略。生产默认路径不读此头。

```text
GET /api/admin/audit/export-pack-v2?mode=complete
  Header: x-lucy-uat-projection-lag: 1
```

单测：`webui/server/__tests__/audit-a1-projection-lag-hook.test.ts`。`audit-export-n26.test.ts` 的 mock **不等价**于本 UAT 臂。

## 用例 ID 对齐

`UAT-AEC-R0`／`UAT-AEC-01`–`UAT-AEC-08`（见 [suite.md](./suite.md)）。

## Demo 地址（跑次引用）

- WebUI：`http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}`
- MCP Proxy：`http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT:-57881}`