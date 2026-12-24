# REQ-0308 MySQL 原生明细直查受控选项诊断枚举、安全兼容与隔离夹具收口 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0308 MySQL 原生明细直查受控选项诊断枚举、安全兼容与隔离夹具收口 Plan |
| 文档类型 | 实施计划 Plan |
| 版本 | v1.0 |
| 阶段 | S5 |
| 状态 | S5｜v1.0（PR #203 已合入 `main`；2026-12-23 完成隔离 Docker `lean` MySQL 8.4 纯 MCP UAT **PASS** 收口，见 [`2026-12-23-req0308-s5-closure-record.md`](../reviews/2026-12-23-req0308-s5-closure-record.md)） |
| 日期 | 2026-12-23 |
| 需求 ID | [REQ-0308](../backlog/entries/REQ-0308-mysql-raw-detail-option-diagnostics-and-compat.md)（P0，`v0.44.1` 随 `REQ-0299` S5／UAT 收口前置阻塞项） |
| 授权边界 | 已获 S3 开发授权（2026-12-23 委托人明示，见 [S2 评审记录](../reviews/2026-12-23-req0308-s2-review.md)）；授权实施范围限于本 Plan 的服务端代码与测试单测。不改 `docs/backlog/README.md`／`docs/releases/`，不执行 `git commit`（由主协调者统一审阅提交） |
| S2 终审 | [2026-12-23 REQ-0308 S2 独立终审与闭环确权记录](../reviews/2026-12-23-req0308-s2-review.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AR-05 |
| 配对 Spec | [REQ-0308 Spec](../specs/lucy-20261223-req0308-mysql-raw-detail-option-diagnostics-and-compat-spec.md) |
| 验收 | 确定性 Vitest 单测（含 `SC-01`–`SC-05`、`FP17-03`、`FP17-05`）＋ `tsc` 类型检查；实现授权后按 `lean` 档做隔离纯 MCP 复验（复用已有卷或小批量隔离自建，水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)） |

## 1. 目标

在严守安全红线（弱 TLS、明文凭据引用、路径校验零放宽）的前提下：

1. 仅对受控的常见无 DST IANA 时区做静态安全映射兼容，消除合法 MySQL 连接因时区写法被判 `unsupported_option` 而无法命中原生直查的问题；
2. 在管理员侧 `detailExecution` trace 中新增受控选项键名枚举 `unsupportedOptionKey`，仅进入管理员审计，不向普通 MCP 问数端泄露任何连接拓扑、凭据或路径；
3. 沉淀 `FP17-03`／`FP17-05` 的确定性单测与隔离夹具，固化 `REQ-0299` 原生直查保留重复行与回退折叠披露行为。

## 2. 开工前置

1. 完成 [REQ-0308 Spec](../specs/lucy-20261223-req0308-mysql-raw-detail-option-diagnostics-and-compat-spec.md) §8 待确认项的 S2 裁定（受控时区映射表、`unsupportedOptionKey` 字段名与枚举、夹具归属）——已在 [S2 评审记录](../reviews/2026-12-23-req0308-s2-review.md) 中裁定完成。
2. 完成独立评审（结论落 `docs/reviews/`）与 S2 终稿确权，并获得委托人 S3 开发授权——已于 2026-12-23 完成并获授权。
3. 核对 worktree、当前分支与 PR 目标；从最新 `origin/main` 切出单任务短分支，不混入版本号提交。

## 3. 实施步骤与具体文件改动清单

### Wave 1 — 连接层受控选项枚举与安全时区兼容

1. `webui/server/proxy/detail-execution-diagnostics.ts`
   - 新增 `DETAIL_UNSUPPORTED_OPTION_KEYS` 常量与 `DetailExecutionUnsupportedOptionKey` 类型（枚举：`timezone`、`charset`、`ssl`、`tls`、`sslmode`、`ssl_option`、`tls_material`、`reject_unauthorized`、`password`、`socket`、`url`、`dsn`、`insecure`、`unknown`）。
   - `DetailExecutionRecord` 增加可选 `unsupportedOptionKey?: DetailExecutionUnsupportedOptionKey`。
   - `captureFirst` 的 `extras` 增加可选 `unsupportedOptionKey`，写入前经白名单归一（未知值归一为 `unknown`）；仅在 `cause === "unsupported_option"` 时写入该字段，其他原因忽略。
   - `serializeDetailExecutionForAudit` 增加该字段的白名单投影；继续严格丢弃非白名单键。
   - 保持 `detailExecutionContainsSensitive` 与 `assertPublicBodyHasNoDetailExecution` 语义不变；新增等价公开体断言 `assertPublicBodyHasNoOptionDiagnostics`（同时校验不含 `detailExecution` 与 `unsupportedOptionKey`）。
2. `webui/server/proxy/plain-mysql-detail-connection.ts`
   - 为 `PlainMysqlConnectionSnapshotResult` 的 `unavailable` 分支增加可选 `optionKey?: DetailExecutionUnsupportedOptionKey`（仅类型依赖，避免反向依赖）。
   - 新增受控静态映射 `CONTROLLED_IANA_TIMEZONE_MAP`（按 Spec §3.2：`UTC`／`Etc/UTC`→`Z`、`Asia/Shanghai` 等→`+08:00`、`Asia/Tokyo`／`Asia/Seoul`→`+09:00`、`Asia/Kolkata`／`Asia/Calcutta`→`+05:30`），在既有 `local`／`z`／`utc`／`±HH:MM` 之后，于 **trimmed 原始 `rawTimezone` 上区分大小写精确匹配**（S2 P2-2：不可复用既有 `toLowerCase()` token；`UTC` 仍先由既有大小写无关逻辑命中 `Z`）；白名单外返回 `unsupported_option` + `optionKey: "timezone"`。
   - 在不改变任何安全校验分支判定的前提下，为各 `unsupported_option` 返回点附带受控 `optionKey`（S2 P2-1 补齐）：
     - `parseTlsOptions` 未知 `ssl*`／`tls*` 顶层键 → `ssl_option`；`ssl`／`tls` 对象内嵌套未知键 → `ssl_option`；非法 `minVersion`／`maxVersion` → `ssl_option`；`rejectUnauthorized` 非 `true` → `reject_unauthorized`；TLS 材料值非法或路径／符号链接被拒 → `tls_material`；
     - 非法 `ssl`／`tls` 标量 → 按来源键 `ssl`／`tls`；非法 `sslmode` → `sslmode`；
     - 密码非法（非 `file:`／`env:` 引用等）→ `password`；
     - `socket`／`socket_path` → `socket`；`url` → `url`；`dsn` → `dsn`；`insecure` → `insecure`；
     - `charset`／`character_set` 非法 → `charset`；
     - 其余未归类 → `unknown`。
   - 严禁改动：`rejectUnauthorized: true` 强制、明文密码拒绝、`file:` 项目根／符号链接校验、绝对路径既有语义、传输黑名单、`config_conflict`／`config_drift` 语义。
3. `webui/server/proxy/published-plain-mysql-detail.ts`
   - `PlanFailure` 增加可选 `unsupportedOptionKey`；`mapSnapshotFailure` 在 `snapshot.reason === "unsupported_option"` 时透传 `snapshot.optionKey`（白名单），其余保持既有 `stage`／`cause` 映射不变。
   - `fail()` 的 `extras` 增加 `unsupportedOptionKey` 并透传 `ctx.captureFirst`；公开返回载荷与 `connectionAttempted` 语义不变，仅内部 `detailExecution` 记录扩展。

### Wave 2 — 确定性单测与隔离夹具

1. 更新 `webui/server/proxy/plain-mysql-detail-connection.test.ts`
   - 调整既有对 `timezone: Asia/Shanghai` 的期望：由 `unsupported_option` 改为 `ok` 且 `snapshot.timezone === "+08:00"`。
   - **P1-1 闭环**：同步更新该文件两组既有精确 `toEqual` 断言（L113–123 内联密码／socket／url 等与 L166–176 TLS 失败矩阵），改为显式校验受控 `optionKey`（符合 Spec §3.3 映射表）；实施前已全仓检索 `reason: "unsupported_option"` 精确断言，仅该文件受影响（`detail-fetch-mysql.test.ts` 使用 `toMatchObject` 断言诊断 cause，不受影响）。
   - 补充时区矩阵：`UTC`→`Z`、`Etc/UTC`→`Z`、`Asia/Tokyo`→`+09:00`、既有 `local`／`+08:00` 不变；大小写区分 `asia/shanghai` 拒绝；负向 `America/New_York`、`Europe/London`、`GMT+8` 返回 `unavailable` + `reason: "unsupported_option"` + `optionKey: "timezone"`。
   - 补充安全红线回归：`rejectUnauthorized: false`、内联明文 `password`、越界密码路径／符号链接、`socket`／`url`／`dsn`／`insecure`、`ssl_unknown`（断言 `optionKey: "ssl_option"`，且不携带原始键名）、`ssl`／`tls` 对象内嵌套未知键、非法 `minVersion`／`maxVersion`、非法 `sslmode`、非法 `ssl` 标量、`ssl: false` + `sslmode: require` 冲突。
2. 更新 `webui/server/proxy/req0270-detail-execution-diagnostics.test.ts`
   - 断言 `captureFirst` 仅在 `cause === "unsupported_option"` 时写 `unsupportedOptionKey`（其他原因不写），未知值归一 `unknown`。
   - 断言 `serializeDetailExecutionForAudit` 白名单保留枚举字段并丢弃任意非白名单键（原始键名、值、路径、host、连接 ID、SQL）；非 `unsupported_option` 原因下丢弃该字段。
   - 断言 `detailExecutionContainsSensitive` 对序列化结果返回 `false`，**含枚举值为 `password` 时仍为 `false`（P2-3 闭环）**；断言公开 JSON-RPC 体不含 `detailExecution` 且不含 `unsupportedOptionKey`。
3. 更新 `webui/server/proxy/published-plain-mysql-detail.test.ts`
   - 补充：连接快照返回 `unsupported_option` + `optionKey: "timezone"` 时，`detailExecution` 为 `{ stage: "config", cause: "unsupported_option", unsupportedOptionKey: "timezone" }`；公开载荷仍无 SQL／技术计数／诊断字段。
4. 新建隔离夹具与 `FP17-03`／`FP17-05` 确定性回归测试
   - 新建测试夹具模块 `webui/server/proxy/plain-mysql-detail-fixture.ts`（仅测试引用）：`mkdtemp` 临时项目根写入合成 `ktx.yaml`（含受控 `timezone: Asia/Shanghai` 变体）、`password` 采用 `file:` 临时文件引用、合成 PEM；提供确定性 `createConnectionImpl` 桩工厂（固定 `fields`／`rows`，不访问网络）；`afterEach` 清理；不写入任何真实凭据或真实主机。
   - 新建 `webui/server/proxy/plain-mysql-raw-detail-regression.test.ts`：
     - `FP17-03`（SC-04）：表定义含未引用 `expr` 列，驱动桩返回重复行（`A, A, B` 及 `NULL` 重复行）；断言原生直查 `status: "ok"`、`execution_adapter: "lucy_mysql_raw_detail"`、`headers` 不含 `expr` 列、重复行完整保留、无 `detailRowCollapse`；同夹具显式引用 `expr` 时返回 `not_applicable`；覆盖受控时区 `Asia/Shanghai` 经真实连接解析路径走通。
     - `FP17-05`（SC-05）：基于 `REQ-0299` 已落地的折叠披露／结果投影路径，构造合成 KTX `GROUP BY` 响应（`_lucy_detail_count` 为 `[2, 1]` 与 `[1, 1]`）；断言 `[2, 1]` 保持 HTTP 200，`detailRowCollapse` 字段数值准确（`returnedGroups: 2`、`collapsedGroupCount: 1`、`physicalRowsInReturnedGroups: 3`、`reason: "upstream_groupby_fallback"`、`guidance`）且 `_row_count` 为 `[2, 1]`；`[1, 1]` 零打扰无折叠披露；公开响应无 `detailExecution`／连接字段／SQL。
     - 用例互相独立、共享零可变状态，可单文件重复运行且结果一致。

### Wave 3 — 复验与文档同步

1. 运行下方第 4 节全部自动化验证命令并留存输出。
2. 获授权并实施后，在 Docker `lean` 隔离环境做纯 MCP 复验：受控时区合法连接命中原生直查；非法选项在管理员审计出现受控 `unsupportedOptionKey` 而公开 MCP 回执无泄露；`FP17-03`／`FP17-05` 场景复测。
3. 按治理要求同步 Spec 阶段、需求台现值镜像与 `docs/governance/e2e-ledger.md`（仅属 S3 实施收口步骤，本 Plan 当前不执行）。

## 4. 单测验证命令

```bash
# 定向确定性单测（含 SC-01~SC-05、FP17-03、FP17-05）
cd webui
npx vitest run \
  server/proxy/plain-mysql-detail-connection.test.ts \
  server/proxy/published-plain-mysql-detail.test.ts \
  server/proxy/req0270-detail-execution-diagnostics.test.ts \
  server/proxy/plain-mysql-raw-detail-regression.test.ts \
  --maxWorkers=1

# 类型检查
npm run typecheck

# 文档与总账门禁（仓库根目录）
cd ..
npm run lint:spec-docs
npm run lint:spec-suite
npm run lint:e2e-ledger
```

## 5. 完成定义

1. `SC-01`–`SC-05` 确定性单测全部 PASS（含 `FP17-03`、`FP17-05`），`typecheck` 通过；`lean` 隔离纯 MCP 复验按 S3 范围落盘跑次证据。
2. 安全红线零放宽：弱 TLS、明文密码、路径校验、传输黑名单相关既有负向测试全部保持 PASS。
3. 管理员审计公开边界验证通过：公开 MCP 回执不含 `detailExecution`／`unsupportedOptionKey`／连接拓扑／凭据／路径。
4. `lint:spec-docs`、`lint:spec-suite`、`lint:e2e-ledger` 与 CI 必检全绿。

## 6. 风险与回滚

- **风险 1（时区映射选择偏差）**：受控白名单仅含无 DST 固定偏移时区；若遗漏客户常用合法时区，仍会 Fail-Closed 并给出 `unsupportedOptionKey: "timezone"` 可诊断，可在后续评审扩充映射表，不会引入不确定 DST 计算。
- **风险 2（诊断字段外泄）**：`unsupportedOptionKey` 仅允许白名单枚举并经 `serializeDetailExecutionForAudit` 严格投影；公开响应由 `assertPublicBodyHasNoDetailExecution` 与新增公开体断言双重保护。若发现任何原始键值或拓扑泄露，按 P0 回退该字段投影。
- **风险 3（既有测试期望变化）**：`plain-mysql-detail-connection.test.ts` 中 `timezone: Asia/Shanghai` 由拒绝改为接受属本需求预期行为变更，须与 S2 裁定一致更新。
- **回滚**：改动局限服务端代理连接解析、内部诊断字段与测试夹具，不涉及数据库 Schema、持久配置格式或对外 MCP 字段；单 PR 可无损回滚。

## 验收

- SC-01–SC-05 覆盖 `plain-mysql-detail-connection.test.ts`、`published-plain-mysql-detail.test.ts`、`req0270-detail-execution-diagnostics.test.ts`、`plain-mysql-raw-detail-regression.test.ts` 全绿（72/72 PASS）及 `tsc --noEmit` 零错误。
- `node scripts/lint-spec-docs.mjs` 与 `node scripts/uat/check-e2e-ledger.mjs` 零违规。

## 浏览器验证

不适用：非 WebUI 变更（纯服务端 MCP Proxy 与连接配置解析），按仓库治理规则豁免前台浏览器验证。
