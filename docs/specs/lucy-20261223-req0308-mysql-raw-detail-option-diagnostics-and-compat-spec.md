# REQ-0308：MySQL 原生明细直查受控选项诊断枚举、安全兼容与隔离夹具收口 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0308 MySQL 原生明细直查受控选项诊断枚举、安全兼容与隔离夹具收口 Spec |
| 文档类型 | 功能修复 Spec |
| 版本 | v1.0 |
| 阶段 | S5 |
| 状态 | S5｜v1.0（PR #203 已合入 `main`；2026-12-23 完成隔离 Docker `lean` MySQL 8.4 纯 MCP UAT **PASS** 与功能合同收口，见 [`2026-12-23-req0308-s5-closure-record.md`](../reviews/2026-12-23-req0308-s5-closure-record.md)；≠ 可上线） |
| 日期 | 2026-12-23 |
| S2 终审 | [2026-12-23 REQ-0308 S2 独立终审与闭环确权记录](../reviews/2026-12-23-req0308-s2-review.md) |
| 需求 ID | [REQ-0308](../backlog/entries/REQ-0308-mysql-raw-detail-option-diagnostics-and-compat.md)（P0，`v0.44.1` 随 `REQ-0299` S5／UAT 收口前置阻塞项；不入既有核心分母） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AR-05 |
| 台账号 | 无 |
| 关联需求 | `REQ-0299`、`REQ-0267`、`REQ-0293`、`REQ-0300` |
| Backlog | [REQ-0308 正文](../backlog/entries/REQ-0308-mysql-raw-detail-option-diagnostics-and-compat.md) |
| Plan | [REQ-0308 实施计划](../plans/lucy-20261223-req0308-mysql-raw-detail-option-diagnostics-and-compat-plan.md) |
| 验收与夹具档 | 最低充分夹具档：`lean`（确定性单测不依赖真实数据库与网络，使用临时目录与注入驱动桩；隔离纯 MCP 复验复用已有卷或小批量隔离自建；水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）；纯 MCP 验收，不触及 WebUI |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（本 Spec 仅涉及服务端 MCP Proxy 普通 MySQL 明细连接选项解析、管理员侧执行诊断枚举与回归测试／隔离夹具）。
- 不改变：所有既有 WebUI 路由、页面布局、导航与前端交互控件，默认不做前台浏览器验证。

## 闭口层级

- 层级：功能合同
- 本条承诺：零放宽安全红线前提下落地受控 IANA 时区映射、管理员侧 `unsupportedOptionKey` 白名单投影与 `FP17-03/05` 确定性回归夹具。
  1. 在**严守安全红线**的前提下，仅对安全可控的标准连接选项（受控 IANA 时区到 MySQL 驱动固定偏移的静态映射）提供兼容，使合法配置的普通 MySQL 物理表明细重新命中原生无分组直查并保留物理重复行。
  2. 在**管理员侧** `detailExecution` trace／审计中补充**受控选项键名枚举**（`unsupportedOptionKey`），帮助定位不兼容的连接配置项；**严禁向普通 MCP 问数端回执泄露连接拓扑、凭据、路径或原始配置键值**。
  3. 补齐覆盖 `FP17-03`（含未引用表达式列的原生直查放行并保留重复行）与 `FP17-05`（回退 `GROUP BY` 出现 `_lucy_detail_count > 1` 时返回 `detailRowCollapse` + `_row_count`）的确定性回归单测与隔离夹具设计。
- 本条出口：SC-01 至 SC-05 全部成立，含安全红线零放宽、受控时区兼容、管理员诊断枚举不泄露、`FP17-03`／`FP17-05` 确定性单测与隔离夹具通过。
- 不在本条出口：放宽任何 Fail-Closed／TLS／凭据／路径安全门禁；修改 KTX 上游源码；为非法或高风险配置提供逃生路径；新增 WebUI 表面；客户现场整版发布取证。
- 上线关系：本条收口不表示可上线；不替代 Release Gate。

---

## 1. 问题背景与源码实证

1. **现网配置被泛化拒绝、无法定位具体不兼容项**（`0.44.0` 现网验证 `FP-17 / REQ-0299` 用例 `FP17-03 / FP17-05`）：
   - `webui/server/proxy/plain-mysql-detail-connection.ts`（L392–L400）当前仅接受 `timezone` 为 `local`、`utc`／`z`（归一为 `Z`）或 `±HH:MM`，其余（含合法常见 IANA 时区 `Asia/Shanghai`）均直接返回 `{ status: "unavailable", reason: "unsupported_option" }`，且 `PlainMysqlConnectionSnapshotResult` 未携带具体选项键名。
   - `webui/server/proxy/published-plain-mysql-detail.ts`（L82–L95）的 `mapSnapshotFailure` 将 `unsupported_option` 统一折叠为 `{ stage: "config", cause: "unsupported_option" }`，`detailExecution` 只能看到泛化阶段／原因，无法区分是时区、字符集、TLS 还是传输选项。
   - `webui/server/proxy/detail-execution-diagnostics.ts`（L21–L59）的 `DetailExecutionRecord` 仅含 `stage`／`cause`／耗时／`dispatch`／列数，`serializeDetailExecutionForAudit`（L188–L215）按白名单逐字段投影，适合作为受控诊断字段的扩展点；公开 JSON-RPC 由 `assertPublicBodyHasNoDetailExecution`（L271–L277）强制不含 `detailExecution`。
   - 既有单测 `webui/server/proxy/plain-mysql-detail-connection.test.ts`（L172）把 `timezone: Asia/Shanghai` 断言为 `unsupported_option`，说明兼容前该合法常见时区确实无法走原生直查。
2. **安全红线不可让步**：
   - 同文件已强制 TLS `rejectUnauthorized: true`（L16、L194–L196、L224–L227）、密码仅允许 `file:`／`env:` 引用（L340–L375）、TLS 材料只允许内联 PEM 或项目根内相对文件且拒绝符号链接（L117–L145），并拒绝 `socket`／`url`／`dsn`／`insecure`（L59、L157–L161、L323–L327）。本需求不得为了「命中直查」放宽其中任何一项。
3. **回归测试覆盖缺口**：
   - `FP17-03`（未被本次查询引用的表达式列不得阻断原生直查、且重复物理行完整保留）与 `FP17-05`（回退 `GROUP BY` 发生折叠时显式披露 `detailRowCollapse` 与 `_row_count`）仍缺独立的确定性单测与隔离夹具沉淀，现网复验结果未固化为可重复回归。

---

## 2. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 连接配置了常见 IANA 时区（如 `Asia/Shanghai`）的普通 MySQL 物理表，明细请求被 `unsupported_option` 拒绝，问数拿不到明细；合法请求无法命中原生直查；非法高风险配置保持 Fail-Closed | 受控白名单内的无 DST 固定偏移 IANA 时区被安全映射，合法连接恢复原生无分组直查并完整保留物理重复行；白名单外或高风险选项仍 Fail-Closed；普通 MCP 回执不出现任何连接拓扑／凭据／路径／诊断字段 | ↑（P1·问数面） | SC-02、SC-04、SC-01、SC-03 | — |
| P2 治理方 | 在 `ktx.yaml` 配了 `timezone: Asia/Shanghai` 等常见标准写法即被判不兼容，且管理员侧仅见泛化 `unsupported_option`，只能盲猜哪一项配置有误 | 受控 IANA 时区可直接使用；管理员侧 `detailExecution.unsupportedOptionKey` 给出受控选项键名枚举（如 `timezone`），可定位不兼容项而不暴露原始键值、路径或凭据 | ↑ | SC-02、SC-03 | — |
| P3 运维方 | 现网报 `raw_detail_execution_unavailable`（`stage=config, cause=unsupported_option`）时无法区分具体不兼容配置项，排障需逐项试验 | 管理员审计 `args_summary.detailExecution` 携带受控 `unsupportedOptionKey` 枚举，可直接定位选项类别；公开 MCP 侧仍不可见，且 `detailExecutionContainsSensitive` 保持为 false | ↑（P3·运行观察面） | SC-03、SC-01 | — |
| P4 管理层 | 明细完整性承诺与口径可信度不因本项变更而改变；本需求不涉及指标定义、口径覆盖统计或报告刷新 | 不变：未触碰 P4·口径质量面（覆盖率／用例通过率／可解释性）与 P4·业务结果面（审计摘要与对外结果） | ＝ | 未触碰该路径：本 Spec 仅改服务端 MySQL 连接选项解析、内部执行诊断与测试夹具，未改指标／口径统计／报告刷新代码（对照 SC-01、SC-03） | — |

---

## 3. 设计契约与边界

### 3.1 安全红线（不可谈判，零放宽）

以下既有门禁在本需求中**只保持、不放宽**，任何「为了命中直查」的改动均视为违约：

1. **TLS 校验**：`ssl`／`tls` 对象中 `rejectUnauthorized` 仅允许 `true`；`rejectUnauthorized: false`、字符串／数字等非 `true` 值一律 `unsupported_option`。启用 TLS 时输出始终为 `rejectUnauthorized: true` 与 `servername: host`；绝不静默降级明文。
2. **凭据引用**：`password` 仅允许 `file:<项目根内相对路径>` 或 `env:<变量名>`／`${VAR}`；内联明文密码一律 `unsupported_option`；`file:` 引用沿用既有项目根边界与符号链接拒绝规则，不新增绝对路径越界能力。
3. **路径校验**：TLS 材料仅允许内联 `-----BEGIN ...` PEM 或项目根内非符号链接文件；相对路径逃出项目根拒绝；既有绝对路径处理语义保持不变，不扩大任何读取范围。
4. **传输选项**：`socket`、`socket_path`、`url`、`dsn`、`insecure` 取非空／非 `false` 值一律 `unsupported_option`；不新增任何 URL／DSN／socket 解析路径。
5. **未知选项 Fail-Closed**：`ssl*`／`tls*` 未知键、未知 `sslmode`、未知字符集格式、未知时区格式均保持拒绝，不静默忽略，不退回上游 `GROUP BY`。
6. **信息面隔离**：连接拓扑（host／port／user／database）、凭据及其引用方式（文件路径／环境变量名）、宿主机路径、原始配置键值、SQL 文本均**不得**进入管理员审计枚举字段，更不得进入普通 MCP 问数端任何响应体。

### 3.2 受控 IANA 时区安全兼容

在保留既有 `local`、`z`／`utc`（→ `Z`）、`±HH:MM` 语义不变的基础上，仅增加**静态受控映射表**（全部为无夏令时的固定偏移时区）：

| 配置值（trim 后精确匹配） | 映射后传给 mysql2 的 `timezone` |
|---|---|
| `UTC`、`Etc/UTC` | `Z` |
| `Asia/Shanghai`、`Asia/Hong_Kong`、`Asia/Macau`、`Asia/Taipei`、`Asia/Singapore`、`Asia/Kuala_Lumpur` | `+08:00` |
| `Asia/Tokyo`、`Asia/Seoul` | `+09:00` |
| `Asia/Kolkata`、`Asia/Calcutta` | `+05:30` |

- 匹配规则（S2 P2-2 闭环）：去首尾空白后在**原始 `rawTimezone`**（保留大小写）上按受控表**区分大小写精确匹配**，不复用既有 `toLowerCase()` token；既有 `local`／`z`／`utc`／`±HH:MM` 分支仍先按既有（大小写无关）规则判定，因此 `UTC` 仍先由既有逻辑命中 `Z`，`asia/shanghai` 等非标准大小写不命中白名单；`raw.timezone ?? raw.time_zone` 的既有取值优先级不变。
- 白名单外一律保持 `unsupported_option`（含带夏令时的 `America/New_York`、`Europe/London`，以及任意非标准字符串如 `GMT+8`、`local+8`），并携带受控键名 `timezone`。
- 字符集 `charset`／`character_set` 维持既有 `^[A-Za-z0-9_]+$` 校验，不扩展白名单。
- 快照脱敏与绑定：`snapshot.timezone` 携带映射后的驱动安全值；既有 `digest` 计算已覆盖原始 `rawConnection`，映射前后变化可导致摘要变化，从而触发既有 `config_drift` 绑定校验。

### 3.3 管理员侧诊断枚举 `unsupportedOptionKey`

1. **受控枚举集合**（新增于 `detail-execution-diagnostics.ts`，仅允许以下字面量）：

   `timezone`、`charset`、`ssl`、`tls`、`sslmode`、`ssl_option`、`tls_material`、`reject_unauthorized`、`password`、`socket`、`url`、`dsn`、`insecure`、`unknown`

2. **字段形态**：
   - `DetailExecutionRecord` 增加可选字段 `unsupportedOptionKey?: DetailExecutionUnsupportedOptionKey`；
   - 仅在 `cause === "unsupported_option"` 时携带；其他原因不写该字段；
   - `captureFirst` 通过受控 `extras` 接收并做白名单归一，未知值归一为 `unknown`；
   - `serializeDetailExecutionForAudit` 仅白名单投影该字段；任何未列出的键（含原始配置键名、值、路径、host、连接 ID、SQL）一律丢弃；
   - `detailExecutionContainsSensitive` 对其返回结果保持 `false`；公开 JSON-RPC 继续由 `assertPublicBodyHasNoDetailExecution` 保证不含 `detailExecution`，并新增等价断言确认公开体不含 `unsupportedOptionKey`。
3. **原因到键名的确定性映射**（S2 P2-1 已补齐；原始键名绝不外泄，必要时归并到受控枚举）：
   - `timezone`／`time_zone` 值不在受控集合 → `timezone`
   - `charset`／`character_set` 非法 → `charset`
   - 未知 `ssl*`／`tls*` 顶层键（含自定义键名）、`ssl`／`tls` 对象内嵌套未知键、非法 `minVersion`／`maxVersion` → `ssl_option`
   - 非法 `sslmode`（非字符串／空值／不在受控集合）→ `sslmode`
   - 非法 `ssl`／`tls` 标量（非布尔／非受控字符串／非对象）→ 按配置来源键归为 `ssl` 或 `tls`
   - `rejectUnauthorized`／`ssl_reject_unauthorized` 非 `true` → `reject_unauthorized`
   - TLS 材料引用被路径／符号链接规则拒绝或材料值非法 → `tls_material`
   - `password` 非合法 `file:`／`env:` 引用（含内联明文、空值、越界／符号链接文件引用）→ `password`
   - `socket`／`socket_path` → `socket`；`url` → `url`；`dsn` → `dsn`；`insecure` → `insecure`
   - 其他未归类的 `unsupported_option` → `unknown`
4. **传递链**：连接快照解析返回受控 `optionKey` → `published-plain-mysql-detail.ts` 的 `PlanFailure` 与 `fail()` 透传到 `DetailExecutionDiagnostic.captureFirst(...)` → 仅管理员审计 `args_summary.detailExecution` 可见；公开 MCP 载荷保持原样、不含诊断字段。

### 3.4 FP17-03／FP17-05 确定性单测与隔离夹具设计

1. **隔离夹具（确定性、无外部依赖）**：
   - 每个用例使用 `mkdtemp` 创建独立临时项目根，写入合成 `ktx.yaml`（`driver: mysql`、合成 host/port/database/username、`password` 采用 `file:` 相对路径或受控 `env:` 引用、`enabled_tables`、必要时 `timezone: Asia/Shanghai`）、临时密码文件与合成 PEM；不写入任何真实凭据或真实主机信息；`afterEach` 清理。
   - 表定义／overlay 合成含**未被查询选中**的 `expr` 列的普通 MySQL 物理表；数据行固定为可核对的 `A, A, B` 与 `NULL` 重复行（如需要）。
   - 通过 `readPublishedPlainMysqlDetail` 既有的 `createConnectionImpl` 注入口替换为确定性驱动桩，返回固定 `fields` 与 `rows`；不建立真实 socket、不访问网络、不依赖系统时区／当前时间；固定 `traceId`，断言可重复。
   - `FP17-05` 使用合成的 KTX `GROUP BY` 回退响应（`_lucy_detail_count` 为 `[2, 1]` 与 `[1, 1]` 两组），经既有折叠披露／结果投影路径验证，不调用真实数据库与 KTX。
2. **FP17-03（原生直查放行与重复行保留）**：
   - 断言 `status: "ok"`、`execution_adapter: "lucy_mysql_raw_detail"`、`headers` 不包含未引用 `expr` 列、返回行完整保留重复行与 `NULL` 重复行、不出现 `detailRowCollapse`、不返回技术计数列；
   - 同一夹具下若查询显式引用该 `expr` 列，仍返回 `not_applicable` 走既有语义路径（REQ-0299 边界不回退）；
   - 受控时区 `Asia/Shanghai` 配置可经真实连接解析路径（非 mock）走通原生直查。
3. **FP17-05（回退折叠显式披露）**：
   - 断言 `_lucy_detail_count` 存在 `> 1` 时保持 HTTP 200，`answer_verifiability.detailRowCollapse` 与 `_meta.lucy.detailRowCollapse` 含 `rowsCollapsed: true`、`returnedGroups`、`collapsedGroupCount`、`physicalRowsInReturnedGroups`、`reason: "upstream_groupby_fallback"` 与 `guidance`，且 `_row_count` 逐行值准确（重名时退避 `_lucy_row_count`）；
   - 全部计数为 `1` 时零打扰，不出现 `rowsCollapsed: true`；
   - 公开响应不含 `detailExecution`、`unsupportedOptionKey`、连接字段或 SQL。

---

## 4. 核心流程（伪代码）

```text
函数 readPlainMysqlDetailConnection(projectRoot, connectionId, physicalTable):
  1. 读取 ktx.yaml、校验连接家族与 enabled_tables（既有逻辑不变）
  2. 校验传输黑名单 socket/url/dsn/insecure（不变；触发 -> unavailable(unsupported_option, optionKey))
  3. 校验 host/port/user（不变）
  4. 解析 password：
       file: -> 既有项目根边界/符号链接校验（不变；触发 -> file_ref_missing 或 unsupported_option + optionKey=password）
       env:/${VAR} -> 既有环境变量读取（不变；触发 -> env_ref_missing）
       其他内联明文 -> unavailable(unsupported_option, optionKey=password)
  5. 解析 TLS：
       既有 rejectUnauthorized=true 强制、ssl/tls 冲突、未知键、材料路径/符号链接校验全部不变
       触发 unsupported_option 时携带受控 optionKey：
         未知 ssl*/tls* 顶层键、对象内嵌套未知键、非法 minVersion/maxVersion -> ssl_option；
         非法 ssl/tls 标量 -> 按来源键 ssl/tls；非法 sslmode -> sslmode；
         rejectUnauthorized 非 true -> reject_unauthorized；
         材料值非法或路径/符号链接被拒 -> tls_material
  6. 解析 charset：既有 ^[A-Za-z0-9_]+$（非法 -> unsupported_option, optionKey=charset）
  7. 解析 timezone（raw.timezone ?? raw.time_zone）：
       local -> "local"
       z/utc -> "Z"（既有大小写无关逻辑，UTC 先命中此项）
       ±HH:MM -> 原值
       在 trimmed 原始 rawTimezone 上按 CONTROLLED_IANA_TIMEZONE_MAP 区分大小写精确命中 -> 映射值（+08:00 / +09:00 / +05:30 / Z）
       否则 -> unavailable(unsupported_option, optionKey=timezone)
  8. 读取后二次比对 ktx.yaml 文本（不变 -> config_drift）
  9. 计算 digest（沿用 rawConnection + 密码字节 + TLS 摘要） -> ok(snapshot)

函数 planPublishedPlainMysqlDetail(input):
  1. 既有 request shape / family / view 代次 / 引用列判定不变
  2. 调用 readPlainMysqlDetailConnection；若 unavailable：
       构造 PlanFailure = { status:"unavailable", stage, cause, optionKey? }
       optionKey 仅当 cause="unsupported_option" 且来自受控枚举
  3. 编译与校验不变 -> ok(snapshot, source, plan)

函数 failDetailExecution(stage, cause, extras):
  record = ctx.captureFirst(stage, cause, {
    expectedColumns?, actualColumns?,
    unsupportedOptionKey: cause === "unsupported_option" ? allowlistedUnsupportedOptionKey(extras.optionKey) : undefined
  })
  return record   // 仅管理员审计可取；公开 MCP 响应不写入

函数 serializeDetailExecutionForAudit(raw):
  严格白名单投影：stage / cause / dispatch / elapsedMs / stageMs /
                  expectedColumns / actualColumns / unsupportedOptionKey（受控枚举）
  丢弃其他一切键（原始配置键名、值、路径、host、连接 ID、SQL、行）

函数 runFp17RegressionFixtures():
  FP17-03: 临时项目根 + 含未引用 expr 列的物理表 + 驱动桩返回重复行
    断言：原生直查 ok，保留重复行与 NULL 重复行，无折叠披露
  FP17-05: 合成回退 GROUP BY 响应，_lucy_detail_count=[2,1] / [1,1]
    断言：[2,1] -> HTTP 200 + detailRowCollapse + _row_count；
          [1,1] -> 零打扰；公开体无 detailExecution
```

---

## 5. 验收矩阵

| 编号 | 场景与输入 | 期望可观察结果 | 对应原报告/用例 |
|---|---|---|---|
| SC-01 | 安全红线回归：`ssl: true` + `rejectUnauthorized: false`；内联明文 `password`；密码文件越界／符号链接；`socket`／`url`／`dsn`／`insecure`；`ssl_unknown`；`ssl: false` + `sslmode: require` 冲突 | 全部维持既有受控失败（`unsupported_option` 或 `config_conflict`），无任何一项被放宽或静默忽略；`unsupported_option` 失败时 `unsupportedOptionKey` 仅取受控枚举，不泄露原始键值、路径、host、凭据；`detailExecutionContainsSensitive` 为 false | 安全红线 |
| SC-02 | 时区受控兼容：`timezone: Asia/Shanghai`、`UTC`、`Asia/Tokyo` 与既有 `local`／`+08:00`；负向 `America/New_York`、`Europe/London`、`GMT+8` | 白名单值返回 `ok` 且 `snapshot.timezone` 分别为 `+08:00`、`Z`、`+09:00`，既有写法行为不变；白名单外返回 `unavailable` 且 `reason: "unsupported_option"`、受控键名 `timezone`；时区变动使既有摘要绑定生效 | 现网 `fin_mysql`／`rds-test` 受控选项误拒 |
| SC-03 | 管理员诊断与信息面隔离：触发各类 `unsupported_option` 失败（含自定义 `ssl_unknown` 键） | 管理员审计 `args_summary.detailExecution` 含 `stage: "config"`、`cause: "unsupported_option"` 与受控 `unsupportedOptionKey`（如 `timezone`、`ssl_option`）；`serializeDetailExecutionForAudit` 丢弃非白名单键；普通 MCP 公开响应体不含 `detailExecution` 与 `unsupportedOptionKey`，不含 host／port／user／database／密码引用路径／环境变量名／宿主机路径／SQL | 后台诊断定位需求 |
| SC-04 | FP17-03 确定性用例：隔离夹具中含未引用 `expr` 列、物理重复行（`A, A, B` 及 `NULL` 重复行）；分别查询未引用与显式引用 `expr` 的场景 | 未引用场景命中原生无分组直查（`execution_adapter: "lucy_mysql_raw_detail"`），`headers` 不含未引用 `expr`，重复行与 `NULL` 重复行完整保留，无 `detailRowCollapse`；显式引用 `expr` 场景维持 `not_applicable` 走既有语义路径；夹具每次运行结果一致、不访问网络 | `FP17-03`、`D01/D02` |
| SC-05 | FP17-05 确定性用例：隔离夹具合成 KTX `GROUP BY` 回退响应，`_lucy_detail_count` 为 `[2, 1]` 与 `[1, 1]` | `[2, 1]` 保持 HTTP 200，`answer_verifiability.detailRowCollapse` 与 `_meta.lucy.detailRowCollapse` 的 `rowsCollapsed: true`、`returnedGroups: 2`、`collapsedGroupCount: 1`、`physicalRowsInReturnedGroups: 3`、`reason: "upstream_groupby_fallback"` 与 `guidance` 准确，`_row_count` 逐行 `[2, 1]`；`[1, 1]` 零打扰无折叠披露；公开响应无诊断／拓扑／凭据字段 | `FP17-05`、`REQ-0299 SC-07` |

---

## 6. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

- New terms: None（`unsupportedOptionKey` 及其枚举值、`detailExecution` 均为服务端内部／管理员审计协议标识，不面向 WebUI 用户新增产品可见术语；`detailRowCollapse`、`_row_count` 沿用 `REQ-0299` 既有 MCP 协议字段）。

## 7. 非目标与边界

1. 不放宽 Fail-Closed 合同：不可直查或配置不合法时仍须明确拒绝，不得静默降级为分组折叠，不得为命中直查而接受弱 TLS、内联明文密码或越界路径。
2. 仅扩展受控静态 IANA 时区映射；不为带夏令时时区、任意时区字符串或自定义驱动选项新增通用解析机制。
3. 不修改 KTX 上游源码；不改变 Doris 明细直查路径与既有 `REQ-0299` 三层守卫语义。
4. 诊断枚举只服务管理员侧 trace／审计；不改变普通 MCP 问数端回执结构，不向其暴露任何连接拓扑、凭据引用方式或路径。
5. 不修改 WebUI 页面／路由／导航；不做前台浏览器验证。
6. 本 Spec 不替代最终候选整版发布取证、行权限 `R02–R04` 双身份实测或客户现场复验。

## 8. S2 已裁定事项（原待确认项已闭环）

1. 受控 IANA 时区映射表按 §3.2 清单冻结（S2 通过，无增删）。
2. `unsupportedOptionKey` 字段名与受控枚举集合按 §3.3 采纳；管理员审计经 `serializeDetailExecutionForAudit` 白名单投影，无其他既有审计消费者需同步。
3. `FP17-03`／`FP17-05` 隔离夹具作为仓库内确定性单测夹具沉淀（`plain-mysql-detail-fixture.ts`＋`plain-mysql-raw-detail-regression.test.ts`），并由既有 `REQ-0299` 隔离纯 MCP 复验覆盖。
4. 上述裁定与 P1-1／P2-1／P2-2／P2-3 闭口依据见 [S2 评审记录](../reviews/2026-12-23-req0308-s2-review.md)。
