# UAT-SUITE-LUCY-IO-FULL-RECORD — Lucy 输入输出完整留痕

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-LUCY-IO-FULL-RECORD` |
| 总账 | REQ-0219 |
| 合同版本 | Spec／Plan v1.3（0.41 限定范围已 S5；v1.3 超时自查增补已授权合入 `lucy-v0.41`；未完成范围计划 v0.43.0） |
| 执行包文档版本 | v1.3.1（2026-12-12；原 SC-01–SC-22 的交接补件，不新增行为） |
| v0.43.0 独立结果 | `IOR-v043`＝**NOT RUN**（同一 Suite 的独立槽，严格 `--profile v043`）；R0／01–22，含旧子集回归、峰值与 Base 全文哈希补证；历史 0.41 narrow PASS WITH FINDINGS／S5 不变 |
| 执行包 | [fixtures-ior.md](fixtures-ior.md#v0430-可执行验收包拟交付未实现)：拟交付 runner43／严格 check、逐臂编排、基建差集、manifest 与证据目录；命令尚待开发，本轮不执行 |
| 关联 | [Spec](../../../../specs/lucy-20261209-lucy-io-full-record-spec.md) · [Plan](../../../../plans/lucy-20261209-lucy-io-full-record-plan.md) · [正文](../../../../backlog/entries/REQ-0219-lucy-io-full-record.md) |
| 环境 | 隔离本机 Docker（独立 compose 项目与卷，含自有隔离数据库与可开启的语句日志；模拟上游只在该栈内使用）；真实 Public MCP Proxy（以本次容器端口为准）；纯 MCP 脚本＋只读审计库探查；不要求浏览器 |
| 验收面 | `suite-faces.json`：`faces=[mcp, api]`、`tier=strict` |
| MIP | 关联（[suite-faces](../../suite-faces.json)）：SC-12 主张 `lucy_query` 工具级 p95；跑次须链接 [UAT-MIP](../mcp-inquiry-performance/suite.md) `optimization-ab` 跑次及其旁登记的产品专项工具测程（改前与候选两侧），口径见 Plan「性能对比口径」 |
| 结果 | **PASS WITH FINDINGS（0.41 限定范围；S5）**。证据 [2026-12-10 缩小范围 narrow-2](./runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md)：IOR-R0、01、04、08、10、11 与故障后 IOR-01 通过。v1.3 增补 IOR-13–IOR-22 已登记且代码已合入 `lucy-v0.41`（隔离 UAT 待跑）。2026-12-12 委托人计划将未完成范围迁入 v0.43.0，既有 S5 不扩大。历史整套 [strong-final2](./runs/2026-12-10-ior-strong-final2/2026-12-10-ior-suite.md) 为 FAIL，保留为剩余项基线。≠ 可上线 |

## 版本列车计划（2026-12-12）

委托人计划将 SC-02／03／05／06／07／09／12 剩余实现与验收、IOR-13–IOR-22 隔离 UAT，以及 SC-10 峰值与 SC-11 Base 实机全文哈希补证迁入 v0.43.0。0.41 限定范围 S5 与 v1.3 已授权合入 lucy-v0.41 的事实保留；本次登记不改变阶段、开发授权或 UAT 结论，不新增功能／导航授权。v0.42.0 范围尚未定稿，不据此主张随 0.42 交付；历史 runs 原样保留。

## 夹具与执行前置

原功能与 v1.3 增补已有开发授权保持；标「基建」的夹具按 Plan 第 6 条／fixtures 差集表逐项关联既有适用授权，不把已有 Wf／S2／DBL 一概改写为待授权。本次仅补文档，不新增运行授权。以下均为必做夹具；缺任一项，依赖它的用例记 BLOCKED，整套不得 PASS。只在自有隔离库写数据，禁止写客户库。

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
| TO | v1.2 基建：隔离数据库可控慢查询与结构化超时码；模拟 KTX 只返回 Timeout 文本；短 inactivity／hard deadline／响应提交门 deadline；客户端发送前后断连及取消；每种限制的实值与独立触发清单 | IOR-13 BLOCKED |
| CX | v1.2 基建：传输关闭而数据库继续执行、既有取消真正终止、取消无确认、取消 RPC 应答但仍运行、迟到失败应答；DBL 独立采数据库终态，不变更产品取消策略 | IOR-14 BLOCKED |
| ID | v1.2 基建：可暴露／不暴露数据库 Query ID 的驱动与上游；会话恢复尝试；两个入口复用同一 RPC ID；错配响应；不同日期／指纹版本；独立脚本计算指纹 | IOR-15 BLOCKED |
| RT | v1.2 基建：现有进程停点与启动代次记录；超时后正常查询；独立上游墙钟偏差；不提供数据库排队／扫描耗时的路径 | IOR-16 BLOCKED |
| DG | v1.2 基建：现有同权限调用详情 API 与无读权身份；33 条事件／9 项时间限制／超过 32 KiB 诊断；诊断写入与读口失败；辅助文件淘汰；可独立计数的外发查询及取消清单 | IOR-17、IOR-18 BLOCKED |
| UC | v1.3 基建：隔离 KTX→mysql／Hive 桥／未知后端的版本化能力清单与说明；真实日志开关、表／文件渠道、读权、留存边界、已声明未核验；能力文件缺失与配置／权限变更 | IOR-19、IOR-22 BLOCKED |
| CA | v1.3 基建：独立生成的上游日志候选集合（同 SQL 并发／重试、单／多候选、无命中、SQL 缺失／改写／截断、时钟偏差未知、只含完成时间、延迟日志）；直接查询编号／会话操作序号正控 | IOR-20 BLOCKED |
| FB | v1.3 基建：受控读取代理的拒绝／超时／瞬时失败／分页截断、已证日志过期、10 分钟截止与显式延长；只按生成说明执行的隔离排障人员、独立请求清单和实际补证回执 | IOR-21、IOR-22 BLOCKED |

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
| IOR-13 | SC-13 | TO：真实数据库超时、上游纯文本 Timeout、Lucy 三类时间限制、客户端断连与协议取消各臂；错误、触发、取消和数据库终态分轴；配置值及单调耗时与独立 oracle 一致；纯文本不得推断数据库起因 |
| IOR-14 | SC-14 | CX：只关连接不等于数据库已取消；无确认保持 unknown；只有可信终态观测可记 cancelled；取消应答但仍运行和迟到响应不覆盖首次触发，不改变现有取消行为 |
| IOR-15 | SC-15 | ID＋DBL：入口／trace／attempt／数据库编号不串证；同 RPC ID 并发与错配响应负控；编号不可得为 not_exposed，句柄不泄露；参数指纹、SQL 指纹与独立脚本相符，缺原日期 not_comparable |
| IOR-16 | SC-16 | RT：版本／启动代次与实值一致；进程终止后只恢复已知账本，不补造 SQL／时间线；超时不等于全服务停止，事后成功不证明全过程健康；跨主机不相减算耗时，未知扫描／排队耗时为 null |
| IOR-17 | SC-17 | DG：既有详情 API 完整读回白名单字段；无读权身份拒绝，跨 trace 不串证；哨兵覆盖结构化字段注入；三类超限保留关键摘要并披露缺口；辅助文件淘汰、旧行 legacy、365 天整组清理各臂 |
| IOR-18 | SC-18 | DG 故障期间普通聚合／明细各 ≥15 次全部成交；不增加探库／重放／取消／重试；next_actions 固定补证码；启用诊断后的同一镜像完成 IOR-12 A/B 与 IOR-11 导出等价 |
| IOR-19 | SC-19 | UC：能力与实际路径／版本／日志开关／读权一致；表和文件渠道分列，驱动无编号与声明未核验诚实披露；变更后 needs_recheck，旧快照可读；不能按 Hive 名称猜后端，能力不可读仍正常问数 |
| IOR-20 | SC-20 | CA：关联状态及有限覆盖与独立候选集合一致；单候选不确认、多候选不挑一条，无命中不证明未执行；缺 SQL／时间语义／未知偏差停止关联；候选成功不覆盖原终态，可信直接关联正控可确认 |
| IOR-21 | SC-21 | FB＋UC：F0→F1／F2／F3 全路径实际执行；日志 disabled／forbidden／expired／暂不可用／read_failed、缺条件／歧义／截止各有回执（归档于跑次目录，不经生产上传）。人员仅按检索单取得所需参数、渠道、执行方及权限。10 分钟默认截止、延长、每渠道主读＋一次瞬时重试、5 秒建议限时／100 条上限、不可约束读取转运维等退出规则可复核。**生产合同臂**：无回执时详情为 `not_started`／`not_observed`，不得 `obtained`。**`obtained` 正控仅隔离**：测试专用受控注入白名单回执引用后须显示 `obtained`，注入不得默认开启。迟到补证不改原观测，F3 六项结论齐全且不循环 |
| IOR-22 | SC-22 | UC／DG 故障及数据库仍运行时，对独立正常授权表执行聚合／合法明细各 ≥15 次全部成交；日志全不可用仍交付 F0／F3 与缺口。调用清单证实无自动远程采集、日志开启／权限提升、重放／KILL 或重试；手工补证与业务查询分开计。复用 IOR-05／17／10／12／11 的不留数、权限、留存、性能和导出对照 |

## 执行与 oracle

1. 先 R0，再跑 IOR-01、IOR-05、IOR-06 作 Day-0 子集；Day-0 通过不代表整套 PASS。
2. 期望记录、行数、哈希与 SQL 发送事实一律由脚本、M 清单或 DBL 独立得出，不从被测接口复制。
3. 故障点、模拟上游与时间列回填只在隔离栈启用，结束后关闭并重跑 IOR-01 证明主路径成交。
4. 审计库探查只读打开。
5. v1.3 已终稿确权，增补实施授权已于 2026-12-11 获得；先 IOR-13／14／17 作为超时自查 Day-0，再补 IOR-15／16／18。每臂报告分列数据库实际事实、Lucy 已观测事实和应存字段；“应为 unknown”是信息边界验收，不把独立 oracle 值抄成 Lucy 观测。客户侧缺 Query ID 不阻断产品合同，隔离夹具可暴露编号的路径仍须真验关联。
6. 按同一已获增补实施授权跑 IOR-19／20／21（缺证回退 Day-0），不能以只验 JSON 或阅读文档替代。UC／CA／FB 真实构造后，保存生成的本地摘要、检索单、操作说明版本、实际执行回执及六项最终结论。IOR-21 默认 10 分钟截止臂须真实计时，不回拨宿主时钟；日志延迟可跨轮追加，不伪装首次可得。按 Spec O6：生产面不验收上传闭环；`obtained` 只跑隔离注入正控。IOR-22 用独立正常授权表验合法路径，不把故障目标表强行宣称应成功。

## v0.43.0 严格验收矩阵与结果槽

同一 Suite 的 `IOR-v043` 槽当前 **NOT RUN**，不新建第二个 Suite ID；原 0.41 narrow 结果不重新裁决，其用例仍须在最终 0.43 候选回归。以下各组全部必做，既有用例表中的每个子句及 fixtures 逐臂表均须产出结果，不能用组内一臂代表整组。

唯一新入口为拟 `ior-v043-runner.mjs prepare-baseline/check/run`；旧命令只解释历史／旧 runner。声明式 prepare-manifest 不要求未生成产物；prepare-baseline 生成 Base 与真实准备工件后冻结 resolved-run-manifest，check/run 只接收 resolved。候选采样／积压／实际回执和轮次是运行输出，按 append-only evidence-index 引用 resolved SHA，不在预检前强求其存在，也不回写 manifest；最终判定仍核齐全部必做证据。

| 必做集合 | 对应范围／独立证据 | 0.43 当前结果 |
|---|---|---|
| IOR-R0 | manifest、候选／Base／夹具指纹、严格 runner 和 oracle 就绪 | NOT RUN |
| IOR-01／04／08 | 旧 0.41 子集在最终候选回归；参数／输出／交付独立客户端清单 | NOT RUN |
| IOR-02／03／05／06／07／09 | 原延期的长入参／全路径 SQL／不留数／入口／对账／保留迁移，每臂按原判据 | NOT RUN |
| IOR-10 | 旧子集回归＋约 2,900 调用／日 ×365 天峰值足量义务表补证、辅助事件真实容量淘汰与保护／维护日志 | NOT RUN |
| IOR-11 | 旧子集回归＋Base 冻结旧行 calls 全续页、inquiry CSV 文件体 SHA-256；新行只验旧列／分页契约 | NOT RUN |
| IOR-12 | Base／候选 `lucy_query` 各 ≥100 成功样本的 p95；写入积压 ≥30 次全部成交；不能沿用旧固定 SKIPPED | NOT RUN |
| IOR-13–18 | 超时／取消／ID／运行时／权限与诊断故障每臂；最终启用诊断镜像复用 IOR-11／12 | NOT RUN |
| IOR-19–22 | 三类能力、有限候选、F0–F3 真实回执与截止、合法聚合／明细负控；四值补证状态分轴 | NOT RUN |

严格集合为 23 个顶层 case（R0＋01–22）；新增辅助臂 ID 只细分原 SC，不新增 SC。完整结果必须列出每臂状态、期望与实际、证据路径／SHA-256、清理恢复和关联回归；FAIL／BLOCKED／SKIPPED／未断言任一存在均不得整套 PASS。完整 PASS 还须原 MIP 关联与最终候选指纹一致；旧 runner 的 `--accept-frozen-guard`、退出码 0 或 narrow 判定均不是替代出口。

首版 `evidence_tasks[].status` 按 Spec §2.5.8 解释为补证可得状态：`not_started/not_observed/obtained/unavailable`；`not_observed` 不等于已检索无命中，`expired` 等是 reason，不是任务状态。IOR-21 既验生产无回执不得 obtained，也验隔离真实回执绑定后 obtained 正控；能力 availability 与候选 association 另列。

## 0.41 收口与剩余范围（2026-12-10 裁决；2026-12-12 计划迁车）

0.41 功能 UAT 通过即本条 S5。收口必做：`IOR-R0`、`IOR-01`、`IOR-04`、`IOR-08`、`IOR-10`、`IOR-11`。证据：[narrow-2](./runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md) **PASS WITH FINDINGS**。

2026-12-10 原定 v0.45.0、2026-12-12 计划迁入 v0.43.0，不进入已收口的 0.41 裁决：`IOR-02`、`IOR-03`、`IOR-05`、`IOR-06`、`IOR-07`、`IOR-09`、`IOR-12`。`IOR-05` 未验，本条不得声称敏感值不落库。

历史 0.41 限定跑次入口（不作为 v0.43.0 入口）：`node scripts/uat/ior-iso-env.mjs run -- --profile narrow --accept-frozen-guard --out docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-narrow-2`

## 判定纪律

- 修前基线可记 FAIL；Code Review 或单测不得写成 PASS。
- IOR-05 中 S1 或 S2 出现在不允许的位置即 FAIL，不讨论是否「可接受」。
- IOR-03 若 KTX 失败不返回 SQL，按缺失原因判，不得由 Lucy 另行编译补造后记 PASS；无 DBL 证据时 `sql_sent` 只能为 `unknown`。
- 基建适用授权证据缺失或夹具未就绪时，对应用例记 BLOCKED，不得改为可选；已有授权与历史基建证据沿用，不因本次补件重复要求整条授权。
- IOR-19–IOR-22 的上游不可得是待测故障条件：必须在隔离栈真实构造并检验 Fallback，不能把“现场没日志”当整条产品合同的 BLOCKED；只有所需隔离夹具未就绪才 BLOCKED。候选越界确认为原查询、无实际回执却标取得、缺证回退阻断正常问数、把隔离注入当成生产上传合同，任一出现即 FAIL。
- 0.41 收口必做（IOR-R0／01／04／08／10／11）任一 FAIL／BLOCKED，本收口不得 PASS。
- 计划迁入 v0.43.0 的 IOR-02／03／05／06／07／09／12 不追溯扩大或打回已收口的 0.41 范围。执行剩余范围时，这些用例仍按原判据，FAIL／BLOCKED 不得改成可选。

## 跑次

- [2026-12-10 缩小范围（NARROW_PASS）](./runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md)（普通问数留痕；≠ 整套 PASS）
- [2026-12-10 全量强套件（权威 FAIL）](./runs/2026-12-10-ior-strong-final2/2026-12-10-ior-suite.md)（`lucy-ior-uat`；gitSha `a2b44ad8`）
- [2026-12-10 IOR-04 单列复跑](./runs/2026-12-10-ior-04-recheck/2026-12-10-ior-suite-ior-04.md)（子集 PASS；≠ 整套 PASS）
- [2026-12-10 强套件初跑](./runs/2026-12-10-ior-strong-final/2026-12-10-ior-suite.md)
- [2026-12-10 sqlfix 子集](./runs/2026-12-10-ior-sqlfix/2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-11-ior-12.md)（过程跑次；以 strong-final2 为准）
- [2026-12-10 Day-0](./runs/2026-12-10-ior-day0.md)（探针 PASS WITH BLOCKED）
- [2026-12-10 核心探针](./runs/2026-12-10-ior-core.md)（SC-12 SKIPPED）
- v1.3 增补用例（IOR-13–IOR-22）：隔离栈 UAT 尚待执行（单元测试已通过）。

## REQ-0136 联验

[持久化隔离用例](../req0136-async-persistence-isolation/cases.md)由新候选独立取证。AP-02/03/06/07 联查已确认入口、直接早退、准备后断连、重启、来源多重集与小时结算。缺口不得伪造交付终态。本引用不改变本套件的原合同、历史判定或阶段。
