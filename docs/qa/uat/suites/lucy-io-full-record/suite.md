# UAT-SUITE-LUCY-IO-FULL-RECORD — Lucy 输入输出完整留痕

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-LUCY-IO-FULL-RECORD` |
| 总账 | REQ-0219 |
| 合同版本 | Spec v1.2／Plan v1.1（S5，0.41 功能合同已收口；剩余 SC 定版 v0.45.0） |
| 关联 | [Spec](../../../../specs/lucy-20261209-lucy-io-full-record-spec.md) · [Plan](../../../../plans/lucy-20261209-lucy-io-full-record-plan.md) · [正文](../../../../backlog/entries/REQ-0219-lucy-io-full-record.md) |
| 环境 | 隔离本机 Docker（独立 compose 项目与卷，含自有隔离数据库与可开启的语句日志；模拟上游只在该栈内使用）；真实 Public MCP Proxy（以本次容器端口为准）；纯 MCP 脚本＋只读审计库探查；不要求浏览器 |
| 验收面 | `suite-faces.json`：`faces=[mcp, api]`、`tier=strict` |
| MIP | 关联（[suite-faces](../../suite-faces.json)）：SC-12 主张 `lucy_query` 工具级 p95；跑次须链接 [UAT-MIP](../mcp-inquiry-performance/suite.md) `optimization-ab` 跑次及其旁登记的产品专项工具测程（改前与候选两侧），口径见 Plan「性能对比口径」 |
| 结果 | **PASS WITH FINDINGS（0.41 功能范围；S5）**。证据 [2026-12-10 缩小范围 narrow-2](./runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md)：IOR-R0、01、04、08、10、11 与故障后 IOR-01 通过。SC-02／03／05／06／07／09／12 定版 v0.45.0 实现，不阻断本收口。历史整套 [strong-final2](./runs/2026-12-10-ior-strong-final2/2026-12-10-ior-suite.md) 为 FAIL，保留为 0.45 项的基线。≠ 可上线 |

## 夹具与执行前置

开发授权获得后构造。标「基建」的夹具需另获测试基建授权（Plan 开工前置第 6 条）。以下均为必做夹具；缺任一项，依赖它的用例记 BLOCKED，整套不得 PASS。只在自有隔离库写数据，禁止写客户库。

| 代号 | 定义与独立 oracle | 缺失时 |
|---|---|---|
| W | 宽表来源：隔离库中 ≥ 30 个维度列的表与对应语义源；查询带 30 个 `dimensions`、5 个含取值 `filters`（含中文与引号）与嵌套合成凭据；期望记录由脚本按 Spec D6、D7 计算 | IOR-01 BLOCKED |
| L | 超大入参：规范化后超过 64 KiB、低于请求体上限的合法入参（如长 `filters` 取值列表）；超过 256 KiB 的 SQL（大 `in` 列表）；入参字节数与 SHA-256 由脚本按 D7 预先计算，SQL 的字节数与 SHA-256 用 DBL 独立取得的实际语句文本计算 | IOR-02 BLOCKED |
| F | 路径矩阵：`lucy_query` 成功与物理表已删（数据库执行失败）、explain、认证路由、报表模板、Hive 分流（隔离 HiveServer2）、Hive 授权放行但分区门禁拒绝、Hive 上的 explain、认证路由走 Hive、发送前失败、参数校验失败、ACL 拒绝、问询预算耗尽、选表歧义拒绝、缓冲读取超限、会话恢复重发、`ExecuteStatement` 发出后断开 HiveServer2 连接、默认库 `USE` 失败（不存在的默认库）、目标语句发出后网络超时 | 不可达的路径单项 BLOCKED 并写明原因 |
| DBL | 隔离库语句日志、HiveServer2 日志与 Hive 桥日志（基建：采集脚本）：`sql_sent` 的独立 oracle，并独立取得实际语句文本；上游响应观测（基建）独立记录 KTX 响应体，作 `sql_text`／`generated_sql` 的 SHA-256 oracle | IOR-02 SQL 部分、IOR-03 BLOCKED |
| S1 | 结果哨兵：隔离库某单元格写入 `UAT_IOR_CELL_<随机后缀>`，经成功查询返回 | IOR-05 BLOCKED |
| S2 | 外部错误哨兵（基建：模拟上游）：模拟上游返回含 `UAT_IOR_UPSTREAM_<随机后缀>` 的非 JSON-RPC 错误体；另一组返回带 S2 的自带 `next_step` 与带 S2 的可核对块摘要字段 | IOR-05 ②⑥ BLOCKED |
| S1c | 隔离库中一列名为 `sql` 的结果列，取值为 S1 | IOR-05 ⑤ BLOCKED |
| EP | 出口清单：Plan 步骤 0 盘点的 API、CSV、两代证据包成员与阶段记录读出字段 | IOR-05 BLOCKED |
| DE | 驱动错误：构造类型转换或约束错误，使数据库错误文本含 S1 | IOR-05 ③ BLOCKED |
| X | 入口类别：`tools/call`、协议消息、通知、GET／SSE（至少 3 帧）、批量信封、缓冲读取超限、上游超时（暂停上游）、客户端在响应前断开、主体解析失败、请求体读取中断 | IOR-06 对应项 BLOCKED |
| M | 客户端独立发送与接收清单：每个请求的时间、请求 ID 与是否收到响应 | IOR-06、IOR-08 BLOCKED |
| Wf | 故障点（基建）：投影写入失败 N 次、写入延迟、响应写入失败、响应准备失败、终态写入失败、投影调度暂停；「响应已交给传输层、投影未写」与「响应前」两个专用停点，可在该点杀进程；「先写终态／先写投影」顺序钩子；`ledger.admit` 失败故障点（POST 与 SSE）；提交门超限改发错误；可跨两个对账窗口保持的 SSE 长连 | IOR-07、IOR-08、IOR-12 积压部分 BLOCKED |
| T | 时间列回填（基建：清理手动触发）：隔离副本中把问询与关联行回填到 364／365／366 天，含跨截止点的问询、会话访问、指向已删前序的追问；可与新调用交错触发清理 | IOR-09 BLOCKED |
| Sc | 规模种子（基建：按表回填时间列）：按样本峰值日速率覆盖 365 天的义务表数据；30 天规模副本用于迁移计时 | IOR-09 迁移部分、IOR-10 BLOCKED |
| Cap | 上限夹具：调低 `trace_events` 上限，含受保护旧 trace | IOR-10 BLOCKED |
| Base | 改前镜像写入并冻结的旧行，在固定导出时间下导出的两种 CSV 文件体哈希；改前工具测程 | IOR-11、IOR-12 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| IOR-R0 | 前置 | 记录镜像 ID、gitSha、KTX 版本、MCP 地址、身份标签；Docker healthy 且 health 数据真实 ready；记录 Plan 步骤 0 四项结论 |
| IOR-01 | SC-01 | W：执行参数含 30 个维度与 5 个过滤取值，凭据被掩码；尝试记录含钳制后 `limit`、行权限谓词标识、目标与发出时间，与脚本期望一致 |
| IOR-02 | SC-02 | L：入参为可解析的截断包装，原始字节数与 SHA-256 与脚本值相等；超长 SQL 记录的原始字节数与 SHA-256 与 DBL 实际语句文本的计算值相等；调用成功 |
| IOR-03 | SC-03 | F 每条路径分列三项：DBL 的数据库实际事实、Lucy 可观察事实、应存字段；判据为存 `yes` 时数据库必有该语句、存 `no` 时必无、存 `unknown` 时不作断言；三字段与尝试记录符合 Spec §2.2（Hive 只在发出 `ExecuteStatement` 并收到句柄或服务端错误后记 `yes`，发出后断连为 `unknown`；门禁拒绝与发送前失败不为 `yes`）；`sql_text` 的 SHA-256 与上游响应观测一致；缓冲读取超限一例 `sql_sent=unknown`；数据库执行失败按步骤 0 结论记 SQL 或缺失原因；默认库 `USE` 失败一例 `sql_sent=no`，目标语句发出后网络超时一例 `unknown` |
| IOR-04 | SC-04 | 成功行列名与类型、行数、截断与上限、字节数与 Agent 收到的一致；失败行错误码、`next_step` 类型一致；可核对块不含截止值；Wf 提交门超限改发错误时，输出摘要保留处理方准备的内容，交付终态为 `failed` 且原因码为实际值 |
| IOR-05 | SC-05 | ① S1 经成功查询返回；② S2；③ DE；④ 第二次问询把 S1 放进原话、过滤取值与 SQL 并作列别名；⑤ S1c；⑥ S2 的自带 `next_step` 与可核对块。①②③⑤⑥ 中 S1、S2 不出现在任何记录字段（含 `generated_sql`、`sql_text`、`error_detail`、`next_step`、可核对块）、API 与 CSV 响应、EP 清单中两代证据包全部成员与阶段记录、`trace_events`、`security.sqlite` 与本次容器运行日志；④ 中 S1 只出现在输入类字段与输入派生的列名，不出现在错误文本与可核对块 |
| IOR-06 | SC-06 | X 每类：每个 HTTP 入口恰好一条投影，SSE 帧不单独成行，类别可区分，准入拒绝行（含主体解析失败、请求体读取中断）带操作 ID；与 M 及入口账本逐键比对无漏、无重；Wf 的 `ledger.admit` 失败 POST 与 SSE 各一例，行带操作 ID |
| IOR-07 | SC-07 | Wf：注入期间查数全部成功、问询预算正常；当前健康显示最近 15 分钟 N 次；窗口结算后对账漏记键与注入清单逐键相等；手动补记后计入「仅补元数据」、不计入完整；暂停投影调度时窗口保持 `pending`（原因 `cursor_lag`），恢复后结算；在专用停点杀进程，重启后该键被检出为漏记；终态写入故障使一个入口无终态且连接已关闭，结算后计入缺终态、交付终态 `unknown`（`no_terminal`）；SSE 长连跨两个窗口时较早窗口为 `pending`（原因 `in_flight`），关闭后结算；T 把一个问询回填到保留截止前并清理，对账不算漏记、不补回；准入拒绝的投影写入失败一例：该入口同时计入漏记与缺终态，补记后交付终态为 `unknown`（`no_terminal`） |
| IOR-08 | SC-08 | 按 Spec §2.3 逐行各一例：正常 `delivered`；客户端在发送前与发送中断开均为 `failed` 且原因码各自正确；响应准备失败为 `failed` 且原因码为实际值；SSE 中途关闭为 `failed`（`subscription_closed_before_finish`）；响应前重启为 `interrupted`；在途与投影游标落后为 `pending`；准入拒绝为 `unknown`（`admission_direct_write`），重启后仍为该值且不计缺终态；改造前行为 `unknown`（`legacy`）；两种先后顺序显示一致；M 的接收清单与 `delivered` 分开核对 |
| IOR-09 | SC-09 | T：最后活动早于 365 天的问询连同其调用、阶段记录、来源行、问询 ID 映射一起删除，跨截止点的问询整体保留；未关联调用按自身时间删除；会话访问未误删；悬挂引用保留；清理与新调用交错时新调用不挂到正在删除的问询；Sc 30 天副本上迁移分批完成：每批锁等待 ≤ 500 ms、总耗时 ≤ 10 分钟，中断后重启续跑完成且服务恢复就绪，期间并行纯 MCP 问数全部成交；任一条件不满足 FAIL；Spec §2.4 每张表按其到期时钟删除，`inquiry_serial_meta` 不变，清理后新问询的数字 ID 大于原高水位，`security.sqlite` 行数不因清理减少 |
| IOR-10 | SC-10 | Sc：义务表无一行因容量上限被提前删除；Cap 使 `trace_events` 触顶后最旧先清、受保护旧 trace 可读，维护日志记被淘汰的区间与条数；对应义务字段在调用流水中完整 |
| IOR-11 | SC-11 | Base 冻结旧行在固定导出时间下，改后导出的调用 CSV（含续页）与问询 CSV 文件体哈希与 Base 相同，续页游标行为相同；改后新写入的行只断言列集合与分页契约不变；文件名只断言命名模式 |
| IOR-12 | SC-12 | 按 Plan 口径 `lucy_query` p95 不劣于改前 5%；Wf 写入延迟期间 ≥ 30 次问数全部成交 |

## 执行与 oracle

1. 先 R0，再跑 IOR-01、IOR-05、IOR-06 作 Day-0 子集；Day-0 通过不代表整套 PASS。
2. 期望记录、行数、哈希与 SQL 发送事实一律由脚本、M 清单或 DBL 独立得出，不从被测接口复制。
3. 故障点、模拟上游与时间列回填只在隔离栈启用，结束后关闭并重跑 IOR-01 证明主路径成交。
4. 审计库探查只读打开。

## 0.41 收口与 0.45 定版（2026-12-10 委托人）

0.41 功能 UAT 通过即本条 S5。收口必做：`IOR-R0`、`IOR-01`、`IOR-04`、`IOR-08`、`IOR-10`、`IOR-11`。证据：[narrow-2](./runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md) **PASS WITH FINDINGS**。

定版 v0.45.0 实现，不进入本收口裁决：`IOR-02`、`IOR-03`、`IOR-05`、`IOR-06`、`IOR-07`、`IOR-09`、`IOR-12`。`IOR-05` 未验，本条不得声称敏感值不落库。

入口：`node scripts/uat/ior-iso-env.mjs run -- --profile narrow --accept-frozen-guard --out docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-narrow-2`

## 判定纪律

- 修前基线可记 FAIL；Code Review 或单测不得写成 PASS。
- IOR-05 中 S1 或 S2 出现在不允许的位置即 FAIL，不讨论是否「可接受」。
- IOR-03 若 KTX 失败不返回 SQL，按缺失原因判，不得由 Lucy 另行编译补造后记 PASS；无 DBL 证据时 `sql_sent` 只能为 `unknown`。
- 基建夹具未获授权或未就绪时，对应用例记 BLOCKED，不得改为可选。
- 0.41 收口必做（IOR-R0／01／04／08／10／11）任一 FAIL／BLOCKED，本收口不得 PASS。
- 定版 v0.45.0 的 IOR-02／03／05／06／07／09／12 不阻断本收口。到 0.45 重开时，这些用例仍按原判据，FAIL／BLOCKED 不得改成可选。

## 跑次

- [2026-12-10 缩小范围（NARROW_PASS）](./runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md)（普通问数留痕；≠ 整套 PASS）
- [2026-12-10 全量强套件（权威 FAIL）](./runs/2026-12-10-ior-strong-final2/2026-12-10-ior-suite.md)（`lucy-ior-uat`；gitSha `a2b44ad8`）
- [2026-12-10 IOR-04 单列复跑](./runs/2026-12-10-ior-04-recheck/2026-12-10-ior-suite-ior-04.md)（子集 PASS；≠ 整套 PASS）
- [2026-12-10 强套件初跑](./runs/2026-12-10-ior-strong-final/2026-12-10-ior-suite.md)
- [2026-12-10 sqlfix 子集](./runs/2026-12-10-ior-sqlfix/2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-11-ior-12.md)（过程跑次；以 strong-final2 为准）
- [2026-12-10 Day-0](./runs/2026-12-10-ior-day0.md)（探针 PASS WITH BLOCKED）
- [2026-12-10 核心探针](./runs/2026-12-10-ior-core.md)（SC-12 SKIPPED）
