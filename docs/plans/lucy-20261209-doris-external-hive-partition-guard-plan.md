# Doris／SelectDB 外部 Catalog 上 Hive 分区表的分区元数据与分区谓词披露 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.4** |
| 日期 / 功能编号 | 2026-12-09／**REQ-0222**（P1，不入既有核心分母） |
| 状态 | S5｜v0.4；功能合同已收口（2026-12-10，scoped：核心套件；一期仅 `off`／`warn`）。测试台核心 PASS WITH FINDINGS（[2026-12-10-v041-s5-core](../qa/uat/suites/doris-external-hive-partition-guard/runs/2026-12-10-v041-s5-core/report.md)）；FUP NOT RUN（挂 `v0.41.0`）。≠ 可上线 |
| 授权边界 | 委托人 2026-12-09 明示授权开发（KSCC 实施，Cursor 拆解／评审／验收）；终稿确权已具备。仅限本 Plan 任务；未列入的改动须另行授权。二期（`require`）不在本 Plan 范围，须另行修订 Spec 与 Plan。大体量与高分区基数夹具属基建，须另获授权 |
| 验收 | Spec `SC-01`–`SC-10` |
| 关联 | [Spec](../specs/lucy-20261209-doris-external-hive-partition-guard-spec.md) · [需求正文](../backlog/entries/REQ-0222-doris-external-catalog-hive-partition-guard.md) · [UAT 核心](../qa/uat/suites/doris-external-hive-partition-guard/suite.md) · [UAT FUP](../qa/uat/suites/doris-external-hive-partition-guard-fup/suite.md) · [11 月 Spike 证据评审](../reviews/2026-11-26-external-catalog-partition-bound-spike-evidence-review.md) · [REQ-0197](../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md) · [REQ-0217](../backlog/entries/REQ-0217-selectdb-hive-kerberos-repro-stack.md) |

## 目标

一期：让 mysql 类型连接通向 Doris／SelectDB 外部 Hive 表时，Lucy 能通过只读 `SHOW CREATE TABLE` 知道哪些表是分区表，经现有保存发布链进入 Manifest，并在连接级 `warn` 模式下披露分区表请求是否带分区谓词。不新增任何拒绝，不改 Hive 直连，不改 ACL 与行策略，不估算扫描代价。采集与披露启用分离，存量与新建连接默认 `off`。

## 开工前置

1. 终稿确权，并取得委托人对 `REQ-0222` 一期的**独立开发授权**；Spec／Plan／常青池阶段同步推进至 `S3`。
2. 取得 OQ-5（配置入口、授权、生效与重启持久性）的委托人裁定；未裁定时模式切换臂记 BLOCKED。
3. 开工前复核并冻结：① `webui/server/catalog-show.ts` 白名单新增 `SHOW CREATE TABLE` 的最小正则，确认不放开其他语句；② `schema-structure` 预览到保存发布的链路，以及查询读取 Manifest 的代次与缓存失效点；③ `schema-structure-batch.ts` 的批量调度，确定语句超时、总预算、并发上限与取消语义的**具体数值**（写入 Spec D5 与 SC-04）；④ 在 `tools/call` 处理器内用注入前快照（`originalUserFilters`）作为判定输入，确认其与规范化、回退分支的关系，并取得已授权同代来源的分区键；⑤ answer-verifiability 块的可选字段增补方式。
4. 复核 `webui/server/hive/partition-profile.ts` 的三态与 `buildHivePartitionProfile` 接口，沿用有序对象数组；确认与 Hive 直连判定口径的差异按 Spec D7 记录，不声称复用其实现。
5. 夹具：`REQ-0217` 补充范围的四分区外部表（单级分区）；另需两级分区表、非分区表、空分区表、非 Hive Catalog、权限不足账号、`SHOW CREATE TABLE` 失败与超时的受控场景；合成高分区基数夹具（T-H，空分区目录即可）由开发授权前冻结数量与执行责任；Iceberg／Hudi／Paimon 等不同表格式样本须在开发授权前补齐。
6. 测试台已登记 `UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD`，`docs/governance/e2e-ledger.md` 已登记勾连。

## 开工前冻结记录（2026-12-09，Cursor 据 KSCC 只读复核报告冻结，委托人未另行裁定的项均可撤回）

| 项 | 冻结结论 | 依据 |
|---|---|---|
| 白名单 | 在 `catalog-show.ts:134-137` 正则 `SHOW` 分支内只追加 `CREATE TABLE I\.I\.I`；放行集合恰为既有 4 种加 1 | 复核报告 §1 |
| D5 数值 | 探测单语句超时 8000ms（对齐 `PER_TABLE_TIMEOUT_MS`）；探测独立批次总预算 10000ms（对齐 `CALL_BUDGET_MS`，与列读取平行计时、互不侵占）；**并发 = 1**（现有批量为单通道顺序执行，不新增并发机制；Spec D5 的「并发上限」据此解读为顺序）；探测总耗时另受请求级上限（`SCHEMA_REQUEST_TIMEOUT_MS=19000`）约束 | `schema-structure-batch.ts:12-18`；`schema-read-deadline.ts:2` |
| 取消 | 现有链路无客户端取消：Task 2 新增可选 `AbortSignal` 透传（路由 `request.raw` close 触发），探测每表开始前检查；取消后不再启动新探测，已得结果保留 | 复核报告 §3、§10 |
| SC-04「完成时间」判据 | 探测在列读取之后顺序执行，**增加**挂钟时间但有界；验收口径＝延后集合、拒绝数、已读列结果与改前逐项相同，新增耗时 ≤ 探测预算且整体不超过请求级上限，实测值记入 UAT 证据，不声称「完成时间不变」 | 同上 |
| `partition_keys` 写入 | 非 `unknown` 写有序对象数组，`unknown` 写 `null`（与 Hive 直连 `hive/metadata-sync.ts:69` 同形）；候选 Manifest 生成点 `schema-structure.ts:259-321` | 复核报告 §4 |
| 缓存失效 | 保存→reload→`bumpCatalogEpoch` 链已闭合，不新增失效机制；`hivePartition` 进入 sourceMap digest，写入 `partition_keys` 会改变 sourceMap／policy 版本，须在 SC-03 验证对存量连接缓存正确性 | 复核报告 §2、§10-5 |
| OQ-5 配置入口 | 连接级私有键 `partition_guard: off｜warn`（缺省与非法值一律 `off`，fail-safe）；一期入口＝管理员专用 API（不进导航、无 WebUI 控件），经 `withKtxYamlWriteLock` 写入并 `bumpDisplayGeneration(["D","P"])`，使模式切换即时生效。Task 3 开工时须先核对 KTX 对未知连接键的容忍度、以及仓库内 Lucy 私有连接设置的既有先例，并优先沿用先例；如与 KTX 契约冲突则停手回报。**此项为 Cursor 按最小方案冻结，委托人未单独裁定，可撤回** | 复核报告 §5 |
| D7 `filtered` 形态 | 结构化 filter 数组且全部元素为 `{field,op,value/values}`，`field` 为纯标识符并与分区键按名匹配，`op` ∈ `{=, >, >=, <, <=, in}`（`in` 值非空）；`!=`、`like`、`contains`、`starts_with`、`ends_with`、字符串 filter、含 `or`、`segments` 引用、别名、列对列一律 `unknown`。`between` 在结构化语法中不存在 | 复核报告 §6 |
| D10 挂点 | 请求级裁剪放在代理消费侧（`mcp-proxy.ts` 的 `connection_list`／`lucy_catalog`／`kx_catalog` 本地处理器取得 `data` 之后、写响应之前），缓存条目不动；字段资格复用 `field-exposure.ts` 的 `exposureDecision` | 复核报告 §7 |
| 先后顺序 | `rowCap`（REQ-0221）先落地，`partitionScan` 叠加其上（两者同改 `AnswerVerifiabilityBlock`／`BuildAnswerVerifiabilityInput`／`buildAnswerVerifiability`／`applyAnswerVerifiabilityToLucyQuery`）；Task 3 在合入 0221 分支后开工 | 复核报告 §8 |
| Iceberg／Hudi／Paimon 样本 | 未补齐；一期只做 `warn` 披露、不改成交，误判不影响结果；该风险保留在 Spec D1 与风险表，UAT 如实记 `NOT RUN`（不得改写为已覆盖）。非 Hive 形态一律 `unknown` | Spec D1 |
| 夹具 | 真实 Doris 2.0.14 `SHOW CREATE TABLE` 样本取自本机 Docker 实验环境；合成高分区基数夹具（T-H）由 Cursor 在实验环境创建，仅注册空分区目录 | 委托人授权 |
| 执行方式 | KSCC 在独立 worktree 分支 `kscc/req-0222-hive-partition` 实施；Cursor 拆解、审 diff、复跑验收命令；未经委托人另行授权不合入主线、不提交主线 | 委托人 2026-12-09 授权 |

## 任务分解

### Task 1：新增白名单与元数据采集（TDD）

- **目标文件**：`webui/server/catalog-show.ts`、`webui/server/catalog-database.ts`、`webui/server/hive/partition-profile.ts`（复用）、`webui/server/__tests__/`。
- 先写失败用例：单级、两级、非分区、空分区表、特殊字符、非 Hive Catalog、权限不足、失败、超时、无法解析、元数据不一致、`REFRESH CATALOG` 前后；白名单回归（`SHOW CREATE TABLE` 之外的语句仍被拒）。
- 实现 `readPartitionProfile`；失败一律 `unknown` 且不阻塞读取表结构。覆盖 `SC-01`、`SC-02`。

### Task 2：保存发布链与批量预算

- **目标文件**：`webui/server/schema-structure-batch.ts`、相关保存发布与 Manifest 读取代码。
- 候选 Manifest 携带 `partition_keys`；存量表须显式刷新；重新探测失败不覆盖旧证据；独立探测预算；批量读取总预算、并发、取消；高分区基数夹具上测元数据读取耗时。覆盖 `SC-03`、`SC-04`。

### Task 3：`off`／`warn` 披露

- **目标文件**：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/answer-verifiability.ts`、`docs/specs/lucy-20261107-answer-verifiability-spec.md`、`webui/server/__tests__/`。
- 实现请求级保守判定（输入为行策略与明细规划改写之前的用户原始 `filters`）、`partitionScan` 可选字段与三载体投影、mysql 类型连接的目录投影裁剪（D10）；分区键名按身份可见且可过滤性过滤；`off` 无块。覆盖 `SC-05`、`SC-06`、`SC-07`、D10 目录工具回归。

### Task 4：零退化与文档

- 安全回归与 Hive 直连回归；独立调用记录断言 `warn` 请求的上游查询次数与改前相同；同步支持矩阵 §4.2 备注、`09-lucy-r1-mcp-tool-contract.md`、数据源手册。覆盖 `SC-08`、`SC-09`、`SC-10`。

## 验证顺序（Day-0 优先）

先跑 5～10 分钟的 Day-0：单级分区表采集、`SHOW CREATE TABLE` 失败降级为 `unknown`、`warn` 下带与不带 `dt` 的披露与成交、`off` 零变化、白名单回归；之后再跑多级、高分区基数、重启持久性与全量回归。长时间与高压用例排在第二梯队，不抢先、不代替 Day-0。

## 浏览器验证

不适用：一期表结构读取沿用既有预览与保存链，不改变用户可见 WebUI 表面。若实现中新增探测改变了 WebUI 现有加载、部分成功或错误表现，须撤回豁免并补真实前台浏览器与即时计时（Spec 交互合同豁免已写明该条件）。

## 验收

- 覆盖 Spec `SC-01`–`SC-10` 全部条款。
- 定向 vitest、TypeScript 编译检查、`npm run lint:spec-docs`、`npm run lint:terminology` 全绿。
- 本机 Docker 实机纯 MCP 实测；Hive 直连回归无退化。

## 完成定义

1. `SC-01`–`SC-10` 全部具备可复核命令输出或测试台跑次证据。
2. 文档同步完成，无双真源矛盾；未把本条写成组合 `verified`；二期边界与 11 月 Spike 的承接写明。
3. 静态与文档门禁全绿；收口记录落盘后再按治理流程推进阶段。本条收口不表示可上线，也不表示可开启 `require`。

## 风险

| 风险 | 影响 | 缓解措施 |
|---|---|---|
| 自动采集把大量存量表标成 `partitioned` | 若与披露绑定，风险面扩大 | 采集与披露启用分离；默认 `off`；一期无拒绝（Spike §5.1） |
| 新增白名单放开了 `SHOW CREATE TABLE` 之外的语句 | 破坏只读探测边界 | 最小正则；SC-02 白名单回归 |
| `REFRESH CATALOG` 未执行导致静默漏采 | 分区表被当作无证据 | 采集不自动刷新缓存，刷新由管理入口执行；无证据即 `unknown`，不当作 `unpartitioned` |
| 批量读取在分区数极大或表数极多时拖慢整批 | 读取表结构变慢 | 总预算、并发上限与取消；超预算的表记 `unknown`；SC-04 高分区基数夹具 |
| 请求级判定与 Hive 直连口径不同，被误认为同一实现 | 行为预期错位 | Spec D7 明文记录差异；不声称复用 |
| 披露回显隐藏的分区键名 | 违反字段暴露边界 | 只回显可见且可过滤的字段；SC-06 隐藏键臂 |
| Doris 版本差异导致 `SHOW CREATE TABLE` 输出格式不同 | 解析失败 | 仅 2.0.14 已验证；其他版本解析失败按 `unknown`，并在支持矩阵标明验证版本 |
| 有人把本条收口当作二期 `require` 的授权 | 误开拒绝 | Spec 与 Plan 明文：二期须 H1／H2／H4 证据与委托人 Go 裁定后另行修订 |

## 2026-12-11 同代分区披露回归

针对 OrbStack 同步索引后未重启仍使用旧分区来源快照的问题，复用已验证发布代的 Manifest 字节和来源身份构造披露；非法、失配或无法验证时降级 `unknown`，不改变 ACL、查询结果与 `off` 行为。先覆盖单元及无重启的纯 MCP 发布／回退回归，再更新 HPT-06 记录。不得以重启后的结果掩盖先前失败。

2026-12-11 实施补充：从发布证明覆盖的 Manifest 读取分区键，并同时检查发布代字段暴露台账及语义 overlay 的隐藏列；代际无法证明时退化为 `unknown`，隐藏键只披露状态。无重启发布／回退和隐藏键对抗在 OrbStack 纯 MCP 上复测；结果按候选镜像逐次登记在 UAT 跑次中。
