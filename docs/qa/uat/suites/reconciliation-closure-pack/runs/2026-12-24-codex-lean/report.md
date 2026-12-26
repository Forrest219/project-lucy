# REQ-0289 · 正式对账复验

2026-12-24（上海） · **FAIL** · S4.2 · [用例](../../cases.md) · [历史资料](../../evidence.md)

**阻断项为 SC-04。** 最终候选 `a3c25537` 的 usage 和关单导出在同一 S 下完成 22 组、10,550 条逐页比对，第 23 组导出返回 503。守护日志记载 `confirmed_stall`，WebUI 进程被替换。第二轮独立探针也观察到读取期间的失联。全量尚未核齐，不能据首屏、旧跑次或 SQL 期望集签发关单结论。

## 身份、环境和边界

- 开发基线 `2a433f44`。`ca8037ab` 修复跨页冻结和缺列说明。`bd365701` 追加同 S 导出起始游标、问询筛选和诊断清单保护。`a3c25537` 用独立只读 SQLite 事务分批读取，复用同一次归属回放及证明。没有调整守护进程、健康阈值、KTX 或生产配置。
- 真实 HTTP，宿主 Node 22.20.0，OrbStack、ARM64、`deploy/compose/docker-compose.sqlite-demo.yml`、lean。原有底图 ID 为 `sha256:bd979091bcee74de261a45d80e030fc35c79e5b9f5df4933f46894c5967f1e94`，容器 Node 22.23.5。只读挂载工作区 `webui/server`，底图不能证明本次代码版本。大集启动时运行代码已提交，容器路由与对账核心模块 SHA-256 前缀分别为 `0307ad442f5a` 和 `6d998dd6ced8`，与本地文件一致。未制备发布镜像。
- 最终复验项目 `lucy-0289-lean-0307ad44` 的合成审计库使用 768 MiB tmpfs 上的真实 SQLite 文件。另用 `lucy-0289-fault-a3c25537` 的专属卷验证故障与恢复。普通管理员、临时 operator、撤权后会话和未登录请求分开验证。仅在专属测试数据中注入故障。项目均已 Compose down，保留具名卷。未访问客户数据，未执行发版门禁。
- 前序项目 `lucy-0289-0291-2a433f44` 和 `lucy-0289-final-bd365701` 用磁盘卷。临时包和测试栈遇到宿主空间不足，后者在追加测试样本时收到 `SQLITE_FULL`。该次中断不作产品通过或失败证据。已停止并清场，未清理其他项目资源。后续 tmpfs 复验与磁盘满分开记录。

## SC-01 和 SC-03 · 正式拒绝、诊断与权限

见[32 条 HTTP 明细](matrix.csv)。三个入口均从 `/api/admin/audit/reconciliation/` 访问。`usage` 和 `export?pack=closure_v1` 以 `turnId` 筛选，`inquiries/:turnId` 用相同问询。正常、缺证、跨连接多值样本共 7 条调用、6 条来源、1 条修订。以已定位的单条正常调用为基准，分别只将事实、来源或修订的 `ledger_seq` 置空。聚合由前三项派生，未虚构单独的可写聚合事实表。

| 条件 | 三个入口正式模式 | 诊断和恢复 |
|---|---|---|
| 正常 | 200，`complete` | 200。`covers.course` 按本次实现取请求模式 `complete` 或 `diagnostic`，合同未另定义其语义 |
| 投影未追平 | 409，`RECONCILIATION_PROJECTION_NOT_COVERED`，`projection_lag` | 200，`diagnostic_incomplete`，`wait_projection`。移除对投影游标写入的临时故障后 3/3 恢复 200 |
| 整列缺失 | 409，`RECONCILIATION_LEDGER_SEQ_UNAVAILABLE`，`ledger_seq_unavailable` | 200，`diagnostic_incomplete`，`contact_governance`。恢复列后 usage 200 |
| 事实、修订或来源单项无序号 | 409，`RECONCILIATION_AS_OF_S_UNPROVABLE`，`use_diagnostic` | 200，`diagnostic_incomplete`，相应维度缺 1、派生聚合缺 1，`contact_governance` |
| meta-audit 写入中止 | 503，`RECONCILIATION_READ_REFUSED` | 移除对 security_events 写入的临时故障后 3/3 恢复 200。此处是预期拒绝，与连续翻页 503 分开 |

- 正式 409 有 `error.detail.completenessExplanation` 和 `fail_closed`。无登录 401、非法 pack 400。两个分页入口更改用户筛选、时间窗或篡改游标共 6 次，均 400。operator 首屏 200，换操作者续读 400，停用该 operator 后原会话续读 401，合法管理员重新打开 200。
- 临时故障前后，合成事实、来源和修订的 SHA-256 前缀分别保持 `0e561ced3ad3`、`151a928b756c`、`19877a1ba3e3`。项目配置与访问配置摘要相同。允许的访问审计、投影进度与测试夹具写入不计入只读业务事实。
- 游标按进程签发，绑定操作者、实例、时间窗、筛选、单位、入口和模式，每次仍复核权限与审计。进程切换、重启或旧版游标失效后须重新从首页读取。没有跨副本续读承诺。`usage.data.calls.closureCursor` 专用于同筛选、同模式的 `export?pack=closure_v1&cursor=…` 首屏。两条链后续分别使用自己的 `nextCursor`。

## SC-02 和 SC-05 · 小集、CSV 与可观测性

- 分两组各写 105 条调用，时间戳按 20 个值循环。usage 首次 S=44，导出首次 S=51。各自首屏后追加 S+1 的同筛选记录，三页均保持各自 S、快照、时间范围和规则。50、50、5 条对应两次 `pagination_more.count=55` 和一次无该原因。拼接键与 SQL 各 105/105 一致，新开首屏均见 106。核过 15 份 CSV 的 SHA-256、行数及 12 个分组的桶计数。
- 另以同 S 的起始游标对照。单行 S=107，三行 S=109，两侧的快照、范围、筛选和规则相同。诊断模式 S=114/116 时页面本身已读完，`manifest.completeness` 仍为 `diagnostic_incomplete`、`complete=false`，不会当作正式关单。页证明结果和关单资格分别读取。
- 三条合成调用的四维明细行数为 3、3、3、4。业务方含公式前缀及空值，助手为 2+1，两个连接各自的 sales.orders 为 1+1，另有 1 条未知。资产 orders 2、customers 1、unknown 1。未知带 `not_collected`。CSV 汇总 11 行，公式前缀已转义。明细与汇总关系键、排除项、脱敏字段、八桶总计与 manifest 校验通过。
- 旧版五个文件的行数按问询、表、调用、Token、差异顺序为 1、2、3、4、8，摘要与清单一致。既有日志的完整性事件含入口、状态、原因枚举和 S，如 S=111 的 `fail_closed` 对应修订和聚合缺证。未另设事实源。

## SC-04 · 104,978 条逐页对照未完成

在独立样本中写入同一合成用户的 104,978 条 `lucy_query`，`ledger_seq=0`，20 个循环时间戳。独立期望为按该用户查询 `SELECT id FROM access_log WHERE user_id=? ORDER BY id`。升序整数数组按紧凑 JSON 计算 SHA-256 为 `0d70cb249621335fb257a603a65e60e84b44a5dbd83175c7d3b34454beb14629`。大集为同构计数复现，跨连接和多值身份另用三行样本验证。

- 首次 `hours=168&limit=50`，usage 生成导出起始游标，之后两侧各自按 500 条续页。S=71，UTC 范围 `2026-12-17T10:00:02.223Z` 至 `2026-12-24T10:00:02.223Z`，快照 `561b100a32531f0b2c5208c048ac32c2b0a2792e29e2f2dacc4b87d993b97153`。分类和推导均为 `v2p5-1`，归属规则 `audit-reconciliation-attribution/v1`。首屏两侧均 50/104978，证明成立，`partial_page`，当页未覆盖 104928。
- [逐页摘要](pages.csv)只记两侧完成核验的 22 组。每页校验相同 S、时间、快照、规则、总量、证明、当页键集合及导出五个文件摘要与行数。202,069 ms 时累计 10,550 条，110 份 CSV。第 23 组导出 HTTP 503，客户端首轮只断言了状态码，未保留错误正文，不能据此认定为审计拒绝。同期日志 `confirmed_stall`，进程代次 1 → 2。未核验余下各页，未完成全量 SQL 对照。
- 另起 S=135，对照[请求耗时](reads.csv)与[独立活性探针](live.csv)。容器内每次探测后间隔 250 ms，单次超时 1 s。124 次中 94 次 HTTP 200、17 次超时、13 次连接异常。4 组完成，第 5 组导出连接中断。日志再次出现 `confirmed_stall`，代次 2 → 3。采样频率与守护程序不同，不能用独立探针数量替代守护内部计数。另在大集中加一条无序号记录，两个入口均按预期 409，指向事实和聚合缺证。
- 首败与演变。改前跨页 S 变化，改筛选仍 200，缺整列三处没有完整解释。`ca8037ab` 曾以单独导出完成 S=43、210 页、104,978 个唯一 ID 对照、1,050 份 CSV，耗时 297,374 ms。独立的 usage 与 export 启动仍会因访问审计推进 S。另发现 turnId 未实际限制明细，误选 105,301 条，下一批请求进入 draining。`bd365701` 修复同 S 导出、诊断清单及问询筛选后，双入口连续读取分别在已完成 31 组和加 350 ms 间隔后 8 组中断。仅优化重复回放或只拆导出扫描也未解决。中间候选成功次数不能替代最终大集结果。

## 自动化与后续

Node v24.14.1，`webui` 下 `vitest run --maxWorkers=1`。最初 5 项失败，第二轮同 S、诊断清单与筛选共 4 项失败。最终 11 个 `audit-v025-*.test.ts` 以及路由、完整性、上下文、对账、CSV 和行策略对账 6 个文件共 251 项通过。包含文件 SQLite WAL 中途写入关联的两项回归，两个入口本次读到原快照，下一请求因新增缺证返回 409。与 REQ-0291 合跑 27 文件 395/395，`npm run typecheck` 通过。

扫描已分片，归属回放、证明、全量排序与汇总仍有同步工作。未隔离确认哪一段主导了失联。建议由对账维护者先记录各段耗时，再评审将重计算放入受并发和超时限制的只读 Worker。保留主进程鉴权、meta-audit 和游标签发，不改守护阈值。按同样的 168h 双入口从第一页重新跑完并对齐独立 SQL，核验中断、超时清理和合法恢复后再判。此处没有授权该架构调整，没有认定现场 P0–01 关闭或允许发布。
