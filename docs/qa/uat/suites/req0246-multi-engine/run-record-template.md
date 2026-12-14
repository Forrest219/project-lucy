# REQ-0246 UAT 跑次记录 — <RUN_ID>

> 复制本模板到
> `docs/qa/uat/suites/req0246-multi-engine/runs/<RUN_ID>/report.md`，
> 填写实际证据后删除本提示。`<RUN_ID>` 建议使用
> `<YYYY-MM-DD>-<operator>-req0246`。
> 本文件不是跑次报告；不得把未填写的模板当作 PASS 依据。

## 1. 元数据

| 项 | 值 |
|---|---|
| 跑次 ID | `<RUN_ID>` |
| 日期（UTC／本地） | `<YYYY-MM-DDTHH:MM:SSZ>`／`<Asia/Shanghai>` |
| 操作人 | `<name>` |
| 套件 | `UAT-SUITE-REQ0246-MULTI-ENGINE-VALIDATION` |
| 总账 | **REQ-0246** |
| 合同版本 | Spec／Plan v1.0 |
| 环境档位 | `lean`（隔离 Docker） |
| Compose 项目 | `lucy-req0246-uat` |
| 复用卷 | 是／否（列出卷名） |
| 镜像 | `project-lucy:req0246-multi-engine-uat` |
| 镜像 ID | `sha256:<...>` |
| 镜像平台 | `linux/arm64` 或 `linux/amd64` |
| `gitSha` | `<...>` |
| `gitDirty` | `true`／`false` |
| KTX 版本 | `0.16.x` |
| 宿主 | `<macOS version>`／`<Docker/OrbStack version>` |
| 端口 | WebUI `55246`、MCP `57946`、MSSQL `51437`、StarRocks `59030` |
| 受控载荷 | 未使用／`__unexpected_paren__` 等（列出） |

## 2. 环境门禁（MEV-R0）

| 检查 | 期望 | 实际 | 判定 |
|---|---|---|---|
| `docker compose ps` | `mssql-db`／`starrocks`／`lucy` healthy；init exited 0 | `<...>` | `<PASS/FAIL/BLOCKED>` |
| `/api/health` | `ok=true`，`bundledKtxVersion=0.16.x` | `<...>` | `<...>` |
| SQL Server 真值 | `6 / 600 / 3` | `<...>` | `<...>` |
| StarRocks 真值 | `2` | `<...>` | `<...>` |
| `lucy_ro` 只读 | 写操作被拒 | `<...>` | `<...>` |
| MCP `tools/list` | 含 `lucy_query`／`lucy_read_source` | `<...>` | `<...>` |

## 3. 用例结果总表

| 用例 | Spec | 判定 | 证据锚点 |
|---|---|---|---|
| `MEV-R0` | 前置 | `<PASS/FAIL/BLOCKED>` | §2 |
| `MEV-01` | SC-01 | `<...>` | §4.1 |
| `MEV-02` | SC-02 | `<...>` | §4.2 |
| `MEV-03` | SC-03 | `<...>` | §4.3 |
| `MEV-04` | SC-04 | `<...>` | §4.4 |
| `MEV-05` | SC-05 | `<...>` | §4.5 |
| `MEV-06` | SC-06 | `<...>` | §4.6 |
| `MEV-07` | SC-07 | `<...>` | §4.7 |
| `MEV-08` | SC-08 | `<...>` | §4.8 |
| `MEV-09` | SC-09 | `<...>` | §4.9 |
| `MEV-10` | SC-10 | `<...>` | §4.10 |

## 4. 逐用例证据

### 4.1 MEV-01 SQL Server 对象名矩阵（SC-01）

| 输入 | 期望 code | 实际 code | warning | 文件副作用 | 判定 |
|---|---|---|---|---|---|
| `BIDM.dm_app_test_voucher_sum` | `SQLSERVER_SCHEMA_SEGMENT_MISSING` | `<...>` | — | 无新文件 | `<...>` |
| `dbo.orders` | 放行 | `<...>` | `SQLSERVER_AMBIGUOUS_TWO_PART` | `<...>` | `<...>` |
| `BIDM.dbo.dm_app_test_voucher_sum` | 放行 | `<...>` | 无反向 warning | `<...>` | `<...>` |
| `orders` | `SQLSERVER_OBJECT_NAME_INVALID` | `<...>` | — | 无 | `<...>` |
| `srv.BIDM.dbo.t` | `SQLSERVER_OBJECT_NAME_INVALID` | `<...>` | — | 无 | `<...>` |
| `#temp`／`##temp` | `SQLSERVER_OBJECT_NAME_INVALID` | `<...>` | — | 无 | `<...>` |
| `[BIDM].[dbo].[t]` | `SQLSERVER_OBJECT_NAME_INVALID` | `<...>` | — | 无 | `<...>` |
| `BIDM..t`／`BIDM.dbo.t/evil`／控制字符／`;DROP` | `SQLSERVER_OBJECT_NAME_INVALID` | `<...>` | — | 无 | `<...>` |
| `acknowledgeQueryBindRisk:true` + 脏名 | 仍 `SQLSERVER_SCHEMA_SEGMENT_MISSING` | `<...>` | — | 无 | `<...>` |

### 4.2 MEV-02 运行时 208 归因（SC-02）

```json
{
  "data": {
    "recovery": {
      "owner": "governance",
      "action": "handoff",
      "phase": "executing",
      "executionStatus": "failed",
      "traceId": "<...>",
      "hint": "<固定模板>"
    },
    "retryable": false
  },
  "_meta": { "lucy": { "recovery": { "hint": "<...>" }, "retryable": false } }
}
```

| 反例 | 期望 | 实际 | 判定 |
|---|---|---|---|
| 三段名 + 208 | 不命中 `sqlserver_missing_schema` | `<...>` | `<...>` |
| 首段∈`knownSchemas` 的两段名 + 208 | 不命中 | `<...>` | `<...>` |
| 无结构化码 + 受控中文形态 | 按词表归因 | `<...>` | `<...>` |
| 无结构化码 + 非受控中文 | 泛化 `upstream_error` | `<...>` | `<...>` |

审计行（脱敏）：

```text
decision_reason=upstream_dialect_error:sqlserver_missing_schema
reason_param=upstream_dialect_error:sqlserver_missing_schema
reason_code=upstream_error
error_category=upstream_failed
failureDimension=用法与语义
```

### 4.3 MEV-03 StarRocks 方言提示（SC-03）

| 形态 | `dialect` | `nonAsciiColumns` | `身份证号` | 判定 |
|---|---|---|---|---|
| 成功（starrocks） | `starrocks` | `<...>` | 不得出现 | `<...>` |
| 成功（starrocks-mysql） | `starrocks` | `<...>` | 不得出现 | `<...>` |
| 纯 MySQL | 无键 | 无键 | 不得出现 | `<...>` |
| trimmed | `starrocks` | 与裁剪后列集求交 | 不得出现 | `<...>` |
| fail-closed | `result.detail.dialectHint` 固定提示 | 无列名清单 | 不得出现 | `<...>` |

上限：`nonAsciiColumns` 项数 `<...>`（≤50）、序列化字节 `<...>`（≤4096）、
`guidance` 字节 `<...>`（≤512）。

### 4.4 MEV-04 运行时分类与收敛（SC-04）

| 臂 | 指纹 | 第 1 次 | 第 2 次 | 第 3 次 | 第 4 次 | 判定 |
|---|---|---|---|---|---|---|
| `Unexpected input '('` | `starrocks_unexpected_paren` | `retryable=true` | `true` | `false`＋治理提示 | `false` | `<...>` |
| 标识符词法错 | `starrocks_identifier_quote` | `<...>` | `<...>` | `<...>` | `<...>` | `<...>` |
| 跨 turn 重置 | 同上 | — | — | — | `true` | `<...>` |
| 跨身份隔离 | 同上 | 独立计数 | 独立计数 | 独立计数 | — | `<...>` |
| 无 `turnId` 回退 | `scope:<credential/session>` | `<...>` | `<...>` | `false` | — | `<...>` |
| `AS field`＋`STRUCT(` | 方言优先 | — | — | — | — | `<...>` |

### 4.5 MEV-05 静态反引号（SC-05）

| 载体 | 未闭合 code | 合法转义 | 判定 |
|---|---|---|---|
| Manifest `columns[].expr` | `STARROCKS_IDENTIFIER_QUOTE_UNCLOSED` | 放行 | `<...>` |
| overlay `columns[].expr` | 同上 | 放行 | `<...>` |
| `measures[].expr` | 同上 | 放行 | `<...>` |
| `segments[].expr` | 同上 | 放行 | `<...>` |
| `joins[].on` | 同上 | 放行 | `<...>` |
| `joins[].expr` | 同上 | 放行 | `<...>` |

### 4.6 MEV-06 `knownSchemas`（SC-06）

| 臂 | 期望 | 实际 | 判定 |
|---|---|---|---|
| `enabled_tables` 含 `BIDM.dm_x` | 拒绝；`knownSchemas` 不含 `bidm` | `<...>` | `<...>` |
| 枚举失败 + 无白名单 | `SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE` | `<...>` | `<...>` |
| 显式白名单 `private_schema` | 放行 + ambiguous warning | `<...>` | `<...>` |
| 含 `known_schemas` 的 ktx.yaml | KTX 正常加载／回退 | `<...>` | `<...>` |
| 探针悬挂 | ≤10s 拒绝；锁释放 | `<...>` | `<...>` |
| 60s 缓存 | 第二次不打满预算 | `<...>` | `<...>` |

### 4.7 MEV-07 缺省 `table:`（SC-07）

| 请求 | 期望 | 实际 | 判定 |
|---|---|---|---|
| `dryRun:true` 无 `table` | `SQLSERVER_PHYSICAL_TABLE_REQUIRED` | `<...>` | `<...>` |
| `dryRun:false` 无 `table` | 同拒 | `<...>` | `<...>` |
| 三段名 append | 放行 + enabled 闭环 | `<...>` | `<...>` |

### 4.8 MEV-08 五入口（SC-08）

| 入口 | 错误码 | `promoting` 残留 | journal | 判定 |
|---|---|---|---|---|
| `writeSourcePatch` | `<...>` | 无 | 无 | `<...>` |
| `writeSourceYamlImport` | `<...>` | 无 | 无 | `<...>` |
| `writeSchemaManifestAppend` | `<...>` | 无 | 无 | `<...>` |
| `semantic-batch-service` | `<...>` | 无 | 无 | `<...>` |
| `semantic-assets` | `<...>` | 无 | 无 | `<...>` |

并发双发：`<...>`；幂等：`<...>`；`gate_disabled`：`<...>`；
`starrocks_gate_disabled`：`<...>`；单次发布聚合耗时：`<...>`。

### 4.9 MEV-09 审计与提示安全（SC-09）

| 检查 | 期望 | 实际 | 判定 |
|---|---|---|---|
| hint 固定模板 | 无上游原文／SQL／堆栈 | `<...>` | `<...>` |
| `reason_param` | ≤128 字节，已脱敏 | `<...>` | `<...>` |
| `nonAsciiColumns` | ≤50 项／≤4 KiB | `<...>` | `<...>` |
| `guidance` | ≤512 B | `<...>` | `<...>` |
| 凭据扫描 | 无明文 | `<...>` | `<...>` |

### 4.10 MEV-10 回归（SC-10）

```text
<粘贴 vitest 摘要>
<粘贴 smoke:p0:sqlserver-demo 摘要>
```

| 回归项 | 结果 | 判定 |
|---|---|---|
| `enabled-table-identity.test.ts` | `<...>` | `<...>` |
| `semantic-query-bind-guard.test.ts` | `<...>` | `<...>` |
| `mcp-proxy-audit-meta.test.ts` | `<...>` | `<...>` |
| `api.semantic-assets.publish.test.ts` | `<...>` | `<...>` |
| `smoke:p0:sqlserver-demo` | `<...>` | `<...>` |
| `QUERY_BIND_DIALECT_HINT` diff 清单 | `<...>` | `<...>` |
| `data-qa-instructions.md` 重试口径 diff | `<...>` | `<...>` |
| `staticCoreRuleLines` 双载体 diff | `<...>` | `<...>` |
| `node scripts/lint-spec-docs.mjs` | `<...>` | `<...>` |
| `npm run lint:uat-verdict` | `<...>` | `<...>` |

## 5. 发现与阻塞

| ID | 类型 | 描述 | 影响 | 处理 |
|---|---|---|---|---|
| F-01 | `<FINDING/BLOCKED>` | `<...>` | `<...>` | `<...>` |

## 6. 总判定

- 总判定：**`<PASS / PASS WITH FINDINGS / FAIL / BLOCKED / NOT RUN>`**
- 未验证范围：`<...>`
- 是否可作为 S5 收口依据：`<是/否>`（本套件 PASS 仅证明 REQ-0246
  功能合同；≠ 可上线）
- 备注：`<...>`

## 7. 签署

| 角色 | 姓名 | 日期 | 备注 |
|---|---|---|---|
| 执行 | `<...>` | `<...>` | `<...>` |
| 复核 | `<...>` | `<...>` | `<...>` |
