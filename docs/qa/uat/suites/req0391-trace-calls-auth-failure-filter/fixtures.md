# REQ-0391 · 访问日志 Trace 路径按调用维度筛选泄漏鉴权失败（含 401）记录修复夹具

目标版本 v0.46.0 · S5 · **PASS**（[2027-01-01 跑次](runs/2027-01-01-antigravity-lean-uat.md)） · [套件](suite.md) · [用例](cases.md)

## 运行资源与夹具档位

- 运行资源：最低配置 `2C/4Gi`。启动与关闭**必须**叠加仓库既有限额覆盖文件 `deploy/compose/docker-compose.customer-stability.yml`，并在跑次中以 `docker inspect --format '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}' "$UAT_LUCY_CONTAINER"` 核实输出严格等于 `2000000000 4294967296`（见 [`scale-baseline.md` §0.3](../../scale-baseline.md#resource-check)）。
- 夹具档位：`lean`（`deploy/compose/docker-compose.demo.yml`），复用已有具名卷，小批量自建确定性隔离审计样本，测后清理。不依赖 `scale`／`target-3m`／`target-10k` 百万行压测底座。

## 身份与确定性审计样本清单

1. **身份准备**：
   - 已完成初始化的合法管理台管理员账号（用于登录 `/admin/audit` 与调用管理 API）；
   - 未认证上下文（无 Cookie／Session，用于 SC-05 `401 AUTH_REQUIRED` 负控）。
2. **`access_log` 确定性样本（固定同一 24h 冻结时间窗内，时间戳按 `C1` `T+10s` 至 `C10` `T+1s` 严格递减，所有行均写入独立 `operation_id` `op_391_c1`～`op_391_c10` 以避免被误归 `legacy`）**：

默认列值（未在下表覆写时）：`user_id="u-beta"`、`token_hash_prefix="sha256:tok-b"`、`client_ip="10.0.0.2"`、`outcome="error"`、`primary_status="failed"`、`tables=NULL`、`lucy_session_id=NULL`、`lucy_turn_id=NULL`、`lucy_platform="cursor"`、`device_name="dev-b"`、`sql_sent="no"`、`sql_exec="not_executed"`、`response_truncated=0`。

| 样本 | `ts` | `tool`（真实注册名） | `AccessGrade` | `call_access_class` | 覆写列值 |
|---|---|---|---|---|---|
| `C1` | `T+10s` | `lucy_query` | `query` | `interactive` | `user_id="u-alpha"`、`token_hash_prefix="sha256:tok-a"`、`client_ip="10.0.0.1"`、`outcome="ok"`、`primary_status="succeeded"`、`tables='["orders"]'`、`lucy_session_id="session_391"`、`lucy_turn_id="lucy_turn_391"`（关联 `conversation_turns` `questionState="reported"`）、`lucy_platform="claude-code"`、`device_name="dev-a"`、`sql_sent="yes"`、`sql_exec="ok"`、`response_truncated=1`、`security.db` 含 `op_391_c1` 已送达终态事件（`deliveryState="delivered"`） |
| `C2` | `T+09s` | `lucy_query` | `query` | `interactive` | 同 `C1` 除 `response_truncated=0` 且 `security.db` 无终态事件（`deliveryState="unknown"`） |
| `C3` | `T+08s` | `lucy_query` | `query` | `interactive` | 同 `C2`（确保 `tool=lucy_query&limit=2` 稳定跨 2 页：`[C1, C2]` 与 `[C3]`） |
| `C4` | `T+07s` | `data_query_run` | `query` | `integration` | `outcome="denied"`、`primary_status="denied"`、`lucy_platform="mcp-playground"`（`callSource="playground"`） |
| `C5` | `T+06s` | `initialize` | `connect` | `probe` | 协议握手行（默认被协议／`exclude_connect` 隐藏，仅 `accessGrade=connect&includeProtocol=true` 命中） |
| `C6` | `T+05s` | `data_catalog_list` | `browse` | `probe` | 非协议业务调用（独立 `accessClass=probe` 与 `accessGrade=browse` 均可直接命中） |
| `C7` | `T+04s` | `data_schema_get` | `prepare` | `interactive` | 默认列值 |
| `C8` | `T+03s` | `data_session_begin` | `ask` | `interactive` | 默认列值（真实注册名，见 `tool-registry.ts:252-269`） |
| `C9` | `T+02s` | `gov_role_read` | `control` | `integration` | 默认列值（真实注册名，见 `tool-registry.ts:600-615`） |
| `C10` | `T+01s` | `custom_unknown_tool_391` | `unclassified` | `unclassified` | 默认列值 |

3. **`auth_failure_log` 确定性样本（同一冻结时间窗内，`AF1` `T+11s` 至 `AF4` `T+08s` 递减）**：

| 样本 | `ts` | `reason`（现行枚举） | `token_hash_prefix` | `user_id` | `client_ip` |
|---|---|---|---|---|---|
| `AF1` | `T+11s` | `token_expired`（401） | `sha256:tok-a` | `u-alpha` | `10.0.0.1` |
| `AF2` | `T+10s` | `token_revoked`（401） | `sha256:tok-b` | `u-beta` | `10.0.0.2` |
| `AF3` | `T+09s` | `missing_bearer`（401） | `NULL` | `NULL` | `10.0.0.3` |
| `AF4` | `T+08s` | `origin_not_allowed`（非 401 入口拒绝） | `NULL` | `NULL` | `10.0.0.1` |

4. **确定性预期结果对照表（基于 `loadCallRows()` 与 `loadAuthFailures()` 口径）**：

| 筛选条件（未传 `includeAuthFailures` 除非另注） | 预期调用 ID 集合 | 预期 `auth_failure` 集合与 `authFailureCount` |
|---|---|---|
| 无筛选（默认时间窗） | `[C1, C2, C3, C4, C6, C7, C8, C9, C10]` | `[AF1, AF2, AF3, AF4]`（`4`） |
| `user=u-alpha` | `[C1, C2, C3]` | `[AF1]`（`1`） |
| `clientIp=10.0.0.1` | `[C1, C2, C3]` | `[AF1, AF4]`（`2`） |
| `tokenHashPrefix=sha256:tok-a` | `[C1, C2, C3]` | `[AF1]`（`1`） |
| `tokenHashPrefix=sha256:tok-a&tool=lucy_query` | `[C1, C2, C3]` | `[]`（`0`） |
| `tokenHashPrefix=sha256:tok-a&tool=lucy_query&includeAuthFailures=1` | `[C1, C2, C3]` | `[AF1]`（`1`） |
| `tool=lucy_query`（`limit=2` 跨 2 页） | 第 1 页 `[C1, C2]`、第 2 页 `[C3]` | 每页 `[]`（`0`） |
| `tool=data_query_run` / `callSource=playground` | `[C4]` | `[]`（`0`） |
| `callSource=agent` | `[C1, C2, C3, C6, C7, C8, C9, C10]` | `[]`（`0`） |
| `outcome=ok` / `primaryStatus=succeeded` / `tableSearch=orders` / `sessionId=session_391` / `turnId=lucy_turn_391` / `key=lucy_turn_391` / `platform=claude-code` / `deviceName=dev-a` | `[C1, C2, C3]` | `[]`（`0`） |
| `eventId=<id(C1)>` | `[C1]` | `[]`（`0`） |
| `tool=%20%20`（空白边界） | `[]`（`total=0`） | `[]`（`0`） |
| `accessGrade=connect&includeProtocol=true` | `[C5]` | `[]`（`0`） |
| `accessGrade=browse` / `prepare` / `ask` / `query` / `control` / `unclassified` | 依次 `[C6]` / `[C7]` / `[C8]` / `[C1,C2,C3,C4]` / `[C9]` / `[C10]` | 全部 `[]`（`0`） |
| `accessClass=interactive` / `integration` / `probe` / `unclassified` | 依次 `[C1,C2,C3,C7,C8]` / `[C4,C9]` / `[C6]` / `[C10]` | 全部 `[]`（`0`） |
| `questionState=reported` / `sqlSent=yes` / `sqlExec=ok` | `[C1, C2, C3]` | `[]`（`0`） |
| `truncated=true` / `deliveryState=delivered` | `[C1]` | `[]`（`0`） |
| `deliveryState=unknown`（`limit=2` 续页） | 全集 `[C2, C3, C4, C6, C7, C8, C9, C10]`（第 1 页 `[C2, C3]`、第 2 页 `[C4, C6]`） | 每页 `[]`（`0`） |

注：真实 `security.db` 投递终态夹具（`deliveryState=delivered`）复用 `req0301-audit-trace-read-worker.test.ts` 与 `req0314-audit-sql-pagination.test.ts` 的投递账本构造模式；`deliveryState=unknown` 由隔离 `lean` 栈 `C2`/`C3` 等确定性触发 `runCallsStream`。

## 启动与清理

专用 Compose 项目名 `lucy-uat-391`，启停均叠加限额覆盖层：

```bash
# 启动（2C/4Gi）
docker compose \
  -f deploy/compose/docker-compose.demo.yml \
  -f deploy/compose/docker-compose.customer-stability.yml \
  -p lucy-uat-391 \
  up -d

# 验证结束后清理合成审计测试行，并同参数关闭（保留具名卷）
docker compose \
  -f deploy/compose/docker-compose.demo.yml \
  -f deploy/compose/docker-compose.customer-stability.yml \
  -p lucy-uat-391 \
  down
```

一次性命令使用 `run --rm`。验证结束后清理本套件写入的合成审计样本，执行上述 `down` 并保留具名卷。
