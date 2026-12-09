# REQ-0173 v1.1 执行用例

按 [套件](suite.md) 和 [Spec](../../../../specs/lucy-20261202-runtime-work-deduplication-spec.md) 判定。调用真实 WebUI、API 或纯 MCP 入口。测试夹具可控制等待、故障和写入顺序，服务端观测须覆盖这些入口实际走过的分支。浏览器用前台 Chrome 1920×1080，分别记录导航到主要内容可用、动作到结果可见和 API 耗时。跑次记录原始请求、期望值、终态及计数，隐藏凭据和敏感字段。

**主验收目标（委托人 2026-12-09，与 [suite.md](suite.md#主验收目标委托人-2026-12-09) 同文）。** 本文件硬门优先验前台配置面在大 Agent 数、大启用表／宽 Role 表数下的可用性；业务表事实行数与仓内数据量不作本套件成败主因；审计／追踪行量为夹具旁证（见 RWD-R0）。

## RWD-R0 基线预检

1. 在隔离栈运行 `npm run uat:scale-baseline:check:target-3m`（RWD-10 万表臂另跑 `check:target-10k`），记录资源配额、实际水位和浏览器／纯 MCP 端点。首选真实 Cursor MCP，复测可用 Claude Code MCP。身份只持有完成用例所需授权。
2. **主硬门（配置面水位，未达则 RWD-R0 `FAIL`／受影响分项 `BLOCKED`）：** `target-3m` 下正式角色 ≥200、配置 Agent ≥500、凭据 ≥1500、启用表 ≥3200、宽 Role 授权表在档、容器 `2C/4Gi` 已限制；`target-10k` 臂另要求启用表 ≥8000、宽 Role ≥5000。以上以 check 输出与 [scale-baseline](../../scale-baseline.md) §1.3／§1.4 对应行为准。
3. **夹具旁证（单独未达不把 RWD-R0 记 `FAIL`）：** 业务种子行数、追踪行（保留边界探针；与 `TRACE_MAX_ROWS` 冲突时以 WARN 入账，见基线「产品主验收与夹具旁证」）。审计行量仍为 RWD-06／RWD-12 等读路径夹具前置——未达时相关用例记 `BLOCKED`，但不改写「配置面扛 Agent×表数」的主目标。
4. 登记基线／候选 Git SHA、镜像摘要、已集成的 171／172 差异、数据卷快照、内容根、权限载体及夹具版本。两臂还原同一起点，固定操作顺序、冷暖状态、题目、预期答案和观测口径。用构建来源或变更清单证明被测差异可归于 173。
5. 分别校验两种权限载体、两种外部兼容源、启用表两档及审计窗口。发布正例须有完整清单、可验证的内容字节和不存在记录，以及精确匹配的已提交终态与运行态激活。记录只读目录连接的权限边界和源端独立计数、每个审计过滤类别及 Agent 行量分布。Ops 点验正式 Role 的两项工具和各目标连接、所有者签发的凭据。分进程候选须具备真正的控制面写通道及回执，当前只读校准候选对应 Ops 分项记 `BLOCKED`。
6. 主硬门水位不符、正式夹具不可得或无法做有效配对时，将受影响的必做分项记为 `BLOCKED`。继续记录能独立执行的分项。附规模检查输出、镜像与配置差异、清单身份和可用能力表。
7. 对每个实际候选填报 [候选能力矩阵](suite.md#候选能力矩阵)，点验 Day-0 保存、发布与恢复、实际撤权、完整明细和两种 Ops 写入口。两项 Ops 分别关联公共 MCP、控制面接收及实际提交凭证。只读分进程校准候选只留可达入口的探索数据，缺失的正式用例和分支逐项记 `BLOCKED`。

## RWD-D0 重建后主路径快验

1. 候选摘要核验后，在规模栈上先跑约 5–10 分钟。长压力和造数任务停在写窗之外。前台打开受影响页面，走当次相关功能的最短合法路径，记录关键内容和第一次完成的动作。后端任务用相应真实入口。
2. 从现有治理入口给测试角色加一张只读表或一个 MCP 工具，确认保存。记录前台计时、API 结果、保存回执与运行态。使用有权限的纯 MCP 身份读取预期值，用无权限身份确认同一对象仍按既有规则拒绝。
3. 运行时继续可用、回执收敛且结果和权限符合预期才通过。记录镜像摘要、进程状态与用例结果。Day-0 决定能否开始下一梯队。
4. 候选不开放真实保存或不能核对激活回执时，记 RWD-D0 `BLOCKED`。需同一待验候选完成写入快验后，才启动其正式长压和高频对照。

## RWD-01 MCP 目录代次与授权

1. 在兼容载体和 WAL 模式各用真实 MCP 执行同一用例矩阵。准备 3,000 来源，两个 Agent 分别可见不同连接或 Schema 的同名来源，表中预置可区分的正确值和修复候选。保存发布清单摘要、实际输入摘要和权限激活标识。
2. 每种载体先在普通入口清空目录构建缓存，以同一代次并发发送 20 个合法冷请求，至少包含 `lucy_query` 和 `lucy_read_source`。候选 20/20 得到预期结果，完整构建恰好 1 次。另发全限定字段、未限定字段、来源别名和度量用法对照。全限定字段歧义全扫为 0，未限定只访问索引候选。
3. 控制一次真实发布或恢复，让请求实际进入发布后重验。预先保留普通入口的旧缓存，暂停一次构建并提交新代。观察恢复请求绕过普通结果缓存、复核实际内容和授权。释放迟到的旧构建，验证新代没有旧条目回填。具备已验证新代证据时，记录恢复请求合并到当前在途构建的证据。
4. 分别在隔离夹具中注入不完整清单、缺字节、摘要不符、同代直接改盘和构建失败，并在未解除恢复状态时请求。额外暂停在发布基线指针已更新而发布尝试仍未确认，以及权限持久提交但运行态尚未激活的两个边界，分别验证冷读和已有缓存均未走快路径。恢复权威证据后，仍获授权的身份通过同一纯 MCP 入口重试原题成功。取消其中一个等待者时，另一合法请求继续完成。
5. 在请求等待、以及提示已计算但尚未输出的边界分别实际撤销一个 Agent 的权限。验证旧权限下的结果、修复提示、源别名和转发均无泄漏。对仍合法的请求使发布代次或授权围栏换代，核对从原请求参数重验后的正确结果，或可重试反馈及随后成交。两个同名来源对照均须覆盖可见与不可见结果。按入口／载体记录构建次数、命中代次、授权围栏、等待终态和实际结果。
6. 双载体均补普通入口的暖缓存反例。先用受保护的已激活内容视图暖同代缓存，再以可直接编辑的隔离内容视图制造同 generation 的内容变更，保持普通入口且无发布恢复闩锁。证明当前视图丧失围栏覆盖后，即使缓存有条目也不会返回旧目录，改走严格读取与规范来源鉴权。用原身份分别完成合法 `lucy_query` 和 `lucy_read_source`，同名未授权项仍不可见。
7. 双载体分别让暖缓存命中后的普通入口在护栏提前返回本地提示，同时覆盖合法输入转发分支。提前返回之前变更代次，核对已计算提示被舍弃且按当前证据重验。对已真实转发到 KTX 的调用，在首个业务结果对客户端输出之前撤权，以实际转发与授权保护记录固定顺序。撤权后零业务输出，并用未被收窄的身份、原参数分别完成 `lucy_query` 和 `lucy_read_source`。

## RWD-02 语义依赖与写前复验

1. 前台打开 `/publish/workbench`，对 200 张共用一个 Manifest 的表进入现有影响查看与校验流程。留存工作区计时，以及正常请求（例如 `GET /api/diff`、`POST /api/validate-changed`）和返回的闭包、影响范围、校验诊断。
2. 在相同夹具运行链、环、跨 Schema 同名、共享 Overlay 冲突、缺失及破损文件对照，分别记录同阶段各规范路径的读取尝试与解析尝试。内容根每阶段解析 1 次。每路径的两项计数各至多 1，诊断与原样本等价。
3. 完成预览后，分别在隔离夹具改写或删除一个参与文件，再从现有动作尝试提交。核对锁内重新取得文件集合与摘要，走既有拒绝／重校验。按当前合法基线重校验并完成一次有效操作。留存 E1–E9、零误提交和合法复验的结果。

## RWD-03 目录描述健康与损坏分支

1. 使用真实 `lucy_catalog` 请求读取含 200 个无显式 Schema 的健康 Overlay 的夹具，记录健康分支访问的 Manifest 索引条目次数和实际匹配。另把一份已知文件换成损坏内容，使请求进入 Overlay 失败分支，记录该分支的遍历计数及故障归因。
2. 同时对照显式 Schema、同连接跨 Schema 同名、跨连接同名、缺文件、损坏文件可按来源归因和只能按连接归因两种情况。按 Agent 权限和来源标识比较范围、描述、健康状态与提示。
3. 每次实际目录构建只生成 1 份反向索引。健康与损坏 Overlay 的逐项全量遍历均为 0。按 Schema 和连接的匹配、显式中间态及失败归因与基线等价。留存查询回包、分支计数和已知金样本。

## RWD-04 启用表投影、批量动作与保存

1. 分别还原同连接 1,500／3,000 表夹具，所有表初始均启用。在前台打开 `/connections/enabled-tables`，记录清单可用、全选、反选、恢复指定选择及保存回执。留存现有 `PUT /api/connections/:connId/enabled-tables` 相关请求和运行态。
2. 用逻辑／物理别名、SQL Server 表名、已启用但目录未加载／失败、无匹配和既有部分结果重跑相关步骤。确认错误时保留有效草稿，重试后仍可按原操作保存。
3. 每档的逐表全扫为 0，3,000／1,500 匹配与规范化访问计数比 ≤ 2.5。作用域、草稿、保存回执与运行态等价。按 E10–E18 记录页面证据和同窗 API 耗时。

## RWD-05 外部目录健康刷新与负控

1. 在真实 Doris 和 StarRocks 兼容路径分别准备 200 个可见 Schema，至少一个真实空 Schema。使用相同授权身份，通过源端允许的元数据语句独立核对完整计数，冻结版本、Schema 列表和期望值。对正常源和合法慢源分别录取基线成功，再在同一源版本、数据、身份、配置及延迟条件下配对候选。
2. 在空队列打开 `/connections` 的库内目录，点击实际刷新入口。确认网络请求为 `GET /api/connections/:connId/live-schemas?refresh=1&purpose=manual`。记录入队、开始探测、配置读取、建连、语句、连接关闭、API 响应及页面完整计数出现的时刻。用源端会话或驱动观测核对一次实际探测只创建 1 次直连。
3. **健康判定**：空队列和接近 60 秒排队上限各取一臂。200 个 Schema 全部返回，计数与独立对照一致。队列 ≤ 60 秒，起跑到关闭 ≤ 120 秒，服务端入队到结果结束 ≤ 180 秒，点击到完整结果及刷新按钮恢复 ≤ 185 秒。健康源提前失败、少返回或同源合法慢刷新回归均为 `FAIL`。再记录暖缓存命中，单列与一次实际刷新合并的请求。
4. **负控判定**：分别制造排队超限、查询超时、受限权限、结果超限和探测途中变更连接配置。记录已打开连接的关闭与实际调度名额归还。浏览器在 185 秒内看到错误反馈且可再点刷新。让上轮结果晚于重试返回，验证不会覆盖本轮结果，暖缓存也未被半成品覆盖。对瞬时超时恢复源后，用同一合法身份、配置和按钮重试，完整计数成功。对权限及连接变更走原有恢复路径。若候选截断基线可成功的慢源，保留失败，完成实现或预算复核后重测。
5. E19–E27 保存前台反馈及对应 API 证据。真实源、冷／暖、失败分支和驱动替身计数分别列出。
6. 独立验证浏览器截止。在真实前台隔离入口保留首轮 HTTP 响应至 185 秒后，避免服务端提前回错。证实浏览器自行结束等待，185 秒内显示可重试反馈并恢复按钮。同一身份和配置从原按钮再次刷新，验证完整计数，然后释放首轮响应，确认页面和查询缓存保留第二轮结果。

## RWD-06 完整明细冷耗时与并发审计

1. 用同一数据库快照还原至少 500 活跃 Agent。固定 UTC 采样锚点、168 小时窗口、窗内至少 20 万条 Default Usage Call、历史至少 100 万条，以及前 20% 活跃 Agent 约占窗内 80% 的分布。保存每身份和排除类别计数、并列、缺失时长、多种最近秩小样本、零调用身份和窗边界行。两臂通过隔离时钟固定同一窗口，或冻结不会在测量窗移入／移出的等价数据并另跑边界断言，记录运行时窗口实际端点和参与统计的行集合。
2. 两臂各通过真实 HTTP 运行至少 40 次 `GET /api/admin/governance/agents?hours=168`。每次等待应用缓存 60 秒过期，或在隔离测试入口内用既有 `resetGovernanceUsageCachesForTests` 于无同键在途时清空缓存，基线和候选固定同一种方式。仅计入确认发生缓存 miss、独立执行统计且未加入同键在途的样本。使用独立 SQLite 对照逐 Agent 验证窗口、过滤、最近秩、排序、空结果和输出字段。记录完整 P95 SQL 数、请求耗时、RSS、执行计划及临时排序。候选每冷样本 1 条 P95 统计 SQL，基线记实数。候选冷响应 P95 相对增幅 > 20% 且绝对增量 > 50 ms 判 `FAIL`。
3. 预检确认两个进程实际读取与写入的 `LUCY_AUDIT_DB` 指向同一物理审计库，留存脱敏识别信息，并用真实 MCP 调用标识与 SQL 对账验证。在同一测量窗发出至少 20 次合法的真实 MCP 调用和完整 API 冷请求，保留冷读与实际审计写入时间窗重叠的证据。采样控制面事件循环，并运行 `npm run uat:stability-sentinel -- --mode=gate --base-url <控制面URL> --duration-ms <覆盖本轮窗口的毫秒数>`。以现有稳定性门判定，证据须包含同窗控制面事件循环样本。比对调用标识、审计提交时刻与行。从最后一个调用结束后给 30 秒排空，全部提交且逐条可对账，零遗漏或重复。留存写入延迟。并发回归和固定数据的静态等价比较分开记录。
4. 前台打开 `/admin/usage`，切换现有统计窗口，记录页面排行就绪时钟并确认网络请求带 `projection=rank`。排行投影 P95 SQL 调用 = 0，排序与口径等价。按 E28–E36 留存前台结果，完整 API 性能证据另列。
5. 基线与候选各记录至少 60 秒有效重叠窗。窗内按 15 秒间隔取至少 4 个连续有效控制面事件循环样本，每个采样区间均能定位实际的完整 API 冷读和 MCP 审计提交。冷读用第 2 步的隔离清缓存方式保证节奏。任一臂窗口或样本不足、样本无有效 P99／最大值，稳定性子项记 `BLOCKED`。在有效样本上沿用哨兵阈值判定。

## RWD-07 Ops 两入口和组级恢复

1. 用具备已核对正式 Role、精确授权连接及合法凭据的真实 MCP 身份分别调用 `lucy_ops_connection_tables` 和 `lucy_ops_source_import`。连接表工具的多个连接共享同一个 `ktx.yaml` 原子组。来源工具准备共享 Manifest 的多目标组及写集不相交的第二组，覆盖导入和恢复。先用 `dry_run: true` 得到计划，再用 `dry_run: false`、同目标、`plan_id`、`confirm_digest` 和新的 `idempotency_key` 按既有协议提交。若候选为分进程，按同一操作 ID 保留公共 MCP 与控制面接收、落盘和回执证据。
2. 对每工具分别运行未授权、计划后外部改盘、成功写入和组内失败。留存各阶段读、解析、每规范文件摘要次数、组成员访问计数及根文件实际摘要。未授权或漂移应用为零写入。成功组只写一次，同一操作键与请求重放返回原结果。
3. 让一组在写入或运行时步骤后进入既有失败／恢复。恢复中沿用原结果状态，收敛后该组没有半份数据，未误报成功。连接表工具验证全部连接一并恢复。来源工具验证第二组回执、已提交结果及审计可独立对账。恢复后以合法计划重试可成功。保存两工具的真实 MCP 回执及阶段、授权和写入证据。

## RWD-08 改动路径与合法问数局部并压

1. 还原 RWD-R0 冻结的基线／候选。用固定的 20 个逻辑问数 ID、授权身份、正确答案与最多 4 个在途的到达计划。固定题组的查询覆盖 SC-01 目录护栏与 SC-03 描述读取。每个场景使用同样的暖态条件、窗口与治理操作，治理负载实际运行期间发起问数。
2. 逐一跑三个场景。A 为发布工作台校验和启用表批量保存，写操作遵循原有协调顺序。B 为外部目录刷新与访问完整使用概况 API，同时采前台连接页。C 为真实 Ops 计划、合法提交及回执收敛。各场景使用隔离夹具，避开未声明的写冲突，保存逐请求的开始、首个正确结果、结束、错误和重试。
3. 分别验证治理操作的结果、范围、回执与收敛，20 个合法问数全部正确，零非预期断连或 502／503。按题组相同的工具级 MCP P95 比较，增幅同时超过 20% 且 50 ms 判失败。所有试次计入证据，计划未发齐或无法证明 173 可归因时记该分项 `BLOCKED`。
4. 报告包含治理操作和 MCP 请求窗口重叠的原始时钟，关联 [UAT-MIP](../mcp-inquiry-performance/suite.md) 与需要复用的同镜像跑次。系统级故障注入由 [REQ-0171](../control-data-plane-decoupling/suite.md) 独立判定。

## v1.1 增量（W1a，SC-09 至 SC-13）

**主验收（委托人 2026-12-09）。** W1a 批次成败主因是前台 Agent／角色／令牌配置页在 RWD-R0 主硬门水位下可用，以及（若跑）`target-10k` 更大启用表数下的冷启硬门；并须留存「多 Agent 真实活动与前台三页同窗」证据（可用 KScc／Claude Code 等真实客户端作补充臂，非正式 MIP）。仓表事实行数、追踪行旁证未达，不得单独把 W1a 记 `FAIL`。

**计数取证口径。** `walColdProofBuilds`、`catalogPayloadBuilds`、`compiledManifestHits` 等计数器只在进程内（`webui/server/entry-performance-timing.ts` `EntryPerfCounters`），未经 HTTP 暴露。各用例的调用计数以候选 Git SHA 上具名回归测试的通过输出取证（命令与输出原样入跑次）；所引测试文件须已纳入该 SHA。Docker 臂取外部可观测项（就绪、RSS、执行计划、业务结果），两者分列，不互相代替。Docker 臂按 RWD-R0 登记的同一候选镜像摘要执行，并先过 RWD-D0。

**界面与 MCP。** WebUI 步骤沿用本文件开头的前台 Chrome 与计时要求；纯 MCP 步骤用真实入口。本增量改动 MCP 代理与语义层读路径（目录单飞、编译后 Manifest）时，MCP 路径子结论须关联同候选镜像的 [UAT-MIP](../mcp-inquiry-performance/suite.md) `UAT-MIP-06`（同指纹候选对已接受基线）与 `UAT-MIP-07`（冷／热与并发）跑次；**前台配置面子结论**（RWD-09／12 与同窗多 Agent＋前台三页）不以缺 MIP 单独否决。

**降级验证授权（委托人 2026-12-09）。** 以下三项只能在进程内观测，正式证据取候选 SHA 上的具名组件测试输出，不另以部署侧观测判定；这三项在 Docker 臂只核对各自对应的外部结果（RWD-10 的启动与纯 MCP 业务结果、RWD-13 取消组的业务结果、RWD-12 的执行计划），其余 Docker 分项照常执行：（1）RWD-10 冷启动实际命中受测编译条目、损坏后拒绝该条目并回到 YAML（`compiled-manifest-store.test.ts`）；（2）RWD-13 被取消的请求已加入共享构建等待、取消只结束本次等待（`catalog-cache-single-flight.test.ts`）；（3）RWD-12 改前／改后的逐字段等价（`governance-read-sql-bounded.test.ts`，口径见 RWD-12 第 1 步）。授权只覆盖这三项，不覆盖其他分项。

**判定。** 有效样本违反硬门记 `FAIL`；必做证据缺失记 `BLOCKED` 并写原因；尚未执行的性能跑次记 `NOT RUN`。缺 `UAT-MIP-06`／`07` 正式证据时：MCP 路径子结论不得写 `PASS`／`PASS WITH GAP`；前台配置面子结论可单列通过；**整批 W1a 与测试台登记仍不得写 `PASS` 或 `PASS WITH GAP`**。

## RWD-09 整份文档读路径去重（SC-09 读路径分项）

1. 在候选 SHA 于 `webui/` 运行 `npx vitest run server/access-store/wal-reader.test.ts server/__tests__/wal-page-reads-cold-proof.test.ts server/runtime/split-wal-write-runtime.test.ts`，留存输出。判定：
   - 同一 WAL 已提交状态下连续三次冷读，整份渲染（`readWalAccessDocument`）与规范摘要（`computeAccessConfigDigest`）各 1 次，返回副本互相隔离；另一连接提交一次后各再 1 次（`wal-reader.test.ts`）。
   - 角色列表、Agent 列表、Agent 名册（`view=roster`）与名册摘要（`view=roster&projection=summary`，前台实际请求）、令牌列表五个 GET 接真实分进程 WAL 路由端口（与 `webui/server/index.ts` 中 `registerAgentRoutes`、`registerRoleRoutes`、`registerTokenRoutes` 的 WAL 接线一致）。预热一轮后再跑三轮：每个请求都经对应端口读取（每次请求前清空调用记录后断言），响应含预期角色或 Agent（名册摘要另验 `meta.projection = summary` 与 `permissionSummary`），预热后三轮冷证明构建计数为 0（`wal-page-reads-cold-proof.test.ts`）。
   - `split-wal-write-runtime.test.ts` 中的写侧计数只作冒烟，不代替 RWD-FUP-03。
2. 于 `webui/` 运行 `npm run test:equivalence`，全部通过。
3. Docker 臂（WAL 载体）：前台依次打开 Agent、角色、令牌三页各 3 次，不做写入；分列页面主要内容可用与 API 耗时。再从角色页对一个测试角色加一项只读 MCP 工具并保存，记录保存回执；之后角色页该角色显示新工具，绑定该角色的 Agent 在「查看权限」中列出新工具且工具数加 1，令牌页列表照常可用。持该角色的合法纯 MCP 身份可调用新工具，无权身份照常拒绝。
4. **同窗压力（配置面子结论必做，委托人 2026-12-09；RWD-FUP-07 验收门，合同修订 2026-12-09 晚）：** 在 RWD-R0 主硬门水位（默认 `target-3m`／`2C/4Gi` WAL 分进程）上执行。证据与 MIP 跑次分列，不得用纯 MCP 冒充前台。
   - **负载：** 另开不少于 10 个跨角色的真实 Agent 客户端并发合法问数（可用 KScc／Claude Code 等；非正式 MIP）；建议同编排再跑一轮 20 路作对照。同窗前台再跑第 3 步三页各至少 3 轮（与第 3 步轮次一致时可合并取证，但须覆盖与 MCP 重叠的时间窗）。
   - **取证：** 分列页面主要内容可用耗时与 API 耗时；记录每个列表请求的 HTTP 状态（含 429／503）、`Retry-After`、响应机器码；supervisor 只取 `child = lucy-control-plane` 的 `budget_admission_pause`／`budget_rss_replace`／`child_replace`／`child_ready`（含代次与 PID）。另做控制面进程树 **1 秒按进程** 外部采样（pid、cmdline 摘要、`VmRSS`），覆盖同窗全程；有 `procBreakdown` 事件字段时与之交叉，缺采样且缺该字段时不得主张「RSS 来源已定位」。
   - **硬门（配置面子结论；委托人 2026-12-09 裁定 A）：** 主闭合路径是 **(a)**；**(b)** 只覆盖准入暂停的 429 自愈，**不**要求前台靠 30 s 预算扛过 `budget_rss_replace` 停服窗（其间常见 `SERVICE_DRAINING`／`GATEWAY_UNAVAILABLE`／断连，仍按 P1-58 既有 5 s 类处理）。否则 `FAIL`。
     - **(a) 零替换（主门）：** 同窗内 **0** 次 `budget_rss_replace`，且三页各轮主要内容在打开后可用（页面耗时与 API 耗时分列，不混算）。
     - **(b) 暂停期 429 自愈：** 出现准入暂停且治理读返回 `429 WORKLOAD_CAPACITY_BUSY` 时，须证明前台按 [P1-58 v1.3](../../../../specs/lucy-20261119-roles-agent-read-responsiveness-spec.md) 对该码自动重试（总窗口约 30 s，遵守 `Retry-After`），暂停解除后列表自行呈现，不得静默停在首屏错误。可用确定性注入暂停稳定取证，不依赖概率复现。
     - **替换若仍发生（旁路，不代替 (a)）：** 不要求自动重试撑过约 21 s 停服；控制面 `child_ready` 后 **60 s 内** 三页须能恢复为可用列表（允许一键手动重试；超时仍错误屏记该旁路 `FAIL`）。主张 FUP-07 已关闭时仍应以 (a) 为主证据。
   - **旁证（不单独否决整项，但修后跑次应报告）：** 进程树瞬时最坏叠加（主进程 + 常驻 esbuild + 并行辅助子进程）是否仍越过 576 MiB；诊断采集器与 `ktx admin runtime status` 是否同秒并存。主张 RWD-FUP-07 已关闭时，旁证须支持「辅助进程已串行化」且监督器行为符合 [REQ-0171 §5](../../../../specs/lucy-20261202-control-data-plane-decoupling-spec.md) 连续 2 次采样／启动宽限（单次瞬时越 640 不得替换）。
   - **已知基线（W1a v1.1 @`4d98f4c1`）：** 10 路触发暂停与替换，Agent 页 60 s 未自愈 → 本分项 `FAIL`（根因摘要见 [跑次报告 FUP-07](runs/2026-12-09-w1a-v11/report.md) 与 [REQ-0171 §5 现状缺口](../../../../specs/lucy-20261202-control-data-plane-decoupling-spec.md)）。同候选上另两轮可 0 次新 `budget_*`——触发为概率事件，修后验收须至少重复足以覆盖辅助进程重合窗的编排，不得以单次幸运 `PASS` 关闭 FUP-07。
5. 写路径全量处理 ≤ 2、冷底线写窗 RSS、10 轮写入零进程替换、「预览暴发后底线」臂与 `revoked_tokens` 读取有界属 RWD-FUP-03，记 `BLOCKED`（委托人 2026-12-09 裁定移出 W1a），不以读路径分项代替。

## RWD-10 冷启动分批与编译后 Manifest（SC-10）

1. 在候选 SHA 于 `webui/` 运行 `npx vitest run server/__tests__/cold-start-slices.test.ts server/__tests__/compiled-manifest-store.test.ts server/__tests__/yaml-parse-worker-limits.test.ts server/__tests__/catalog-yaml-cache.test.ts`，留存输出。按断言边界分列：
   - 分批（SC-10）：强制每段让出与正常时钟两种情况下，source map 版本、目录计数与告警相同；分批归并排序与原排序结果一致；较早开始的旧构建不覆盖较新发布，较晚开始而先失败的构建不挡住较早的成功构建（`cold-start-slices.test.ts`）。
   - 编译后 Manifest（SC-10）：同字节第二次读取不再解析 YAML；篡改、截断、保留源摘要改写载荷三种情形回到 YAML 解析（`manifestParses = 1`、`compiledManifestHits = 0`）且结论一致（`compiled-manifest-store.test.ts`）。
   - T13 组件回归（超出 SC-10 条款，只作佐证）：文件权限非 0600、符号链接、`.lucy-access` 或 `compiled-manifests` 子目录权限不符即停用；常驻缓存按解析模式分键（`catalog-yaml-cache.test.ts`）；YAML worker 内存上限默认 2048 MiB、`LUCY_YAML_WORKER_MAX_OLD_GENERATION_MB` 覆盖、超限后下一次解析照常、进程级 `--max-old-space-size` 优先（`yaml-parse-worker-limits.test.ts`）。Docker 控制面的进程级堆参数来自 `LUCY_V8_OLD_SPACE_MIB`（默认 384，`scripts/runtime/run-split-test-plane.sh`）。
2. 规模栈预检：`target-3m` 按 RWD-R0；`target-10k` 按 [高水位套件夹具](../high-watermark-503-504-stress/fixtures.md)「Tier 3 万表隔离栈」启动独立项目并运行 `npm run uat:scale-baseline:check:target-10k`。两档均为 `2C/4Gi`，各用同一候选镜像。预检时确认 RSS 外部采样命令可用并试采一次：在容器内按 1 秒间隔汇总控制面进程及其全部子进程的 `/proc/<pid>/status` `VmRSS`（以 supervisor 记录的控制面 PID 为根），采样覆盖启动至稳态窗结束；supervisor 状态文件中的峰值字段只作参照，不作唯一来源。预检不符时该档记 `BLOCKED`。
3. 冷启动臂（两档分别执行，保留卷；整臂截止 15 分钟，超时记 `FAIL` 并保留证据）：
   - 记录启动时刻，从启动起每 1 秒请求 `GET /api/readyz`（单请求超时 2 秒）直至首次 200，记录耗时；记录该时刻控制面 PID 与 supervisor 代次。
   - supervisor 结构化事件写入 `<项目根>/.ktx-ui/supervisor/events.ndjson`（`scripts/runtime/lucy-supervisor/main.go` 的 `StateDir` 默认取 `-ipc-dir` 下 `supervisor/`，入口传入 `$KTX_UI_DIR`），容器标准输出只有文本日志，不作代次证据。预检确认该文件可读，启动前记录其字节偏移；从该偏移读到 5 分钟稳态窗结束，只取 `child = lucy-control-plane` 的事件，按 PID 与 `generation` 核对。事件文件不可读、偏移后无本次 `child_spawn` 或记录不完整时记 `BLOCKED`，不以容器日志推断。「一次就绪」要求控制面只有一个代次：恰好一次 `child_spawn` 后接 `child_ready`，其后无 `child_exit`、`child_replace`、`budget_rss_replace`，也无启动超时（`startup-timeout`）；出现第二次 `child_spawn` 即非一次就绪，记 `FAIL`。单进程 shell 载体对应检查 `webui-replace`、`startup_deadline`。
   - 就绪后 5 分钟每 5 秒请求 `readyz`（单请求超时 2 秒），100% 为 200，且窗口首尾控制面 PID 与代次不变。
   - 同区间按第 2 步的外部采样取控制面进程树峰值 RSS。两档分别记录峰值并各自对照第 4 步门槛；target-10k 为 SC-10 主判定档。
4. 资源判定分三栏，各自报告、互不代替：（a）与 D171-06 登记的历史观测 640–730 MiB 对照，只作对照，不作通过上限；（b）提案门槛 target-10k ≤ 560 MiB、target-3m ≤ 520 MiB 是否达标；（c）X0 校准状态（校准只允许收紧门槛）。门槛未经 X0 校准生效前，（b）只记实测与达标情况，门槛分项记 `BLOCKED`（原因：门槛待校准）；校准生效后有效样本超门槛记 `FAIL`。第 3 步的一次就绪、零替换与 5 分钟 `readyz` 为硬门。
5. 篡改分支（target-10k 栈）：
   - 锁定受测对象：选定 `semantic-layer/<连接>/_schema/` 下一个被合法纯 MCP 身份可见来源所在的 Manifest，记其路径与 `sha256sum`。控制面启动读取 Manifest 用 plain 模式，受测条目为 `<项目根>/.lucy-access/compiled-manifests/<该 sha256>.plain.json`（`webui/server/compiled-manifest-store.ts` `entryPath`）。先干净重启一次，确认该条目存在；部署侧无法区分命中与未打开，命中与损坏拒绝按降级授权以组件测试为准。
   - 健康基线：保存该条目字节摘要与首行头部；用该身份对该来源做 `lucy_read_source` 与一次 `lucy_query`，保存业务结果。
   - 损坏：两种损坏各自从同一健康起点开始（先还原健康字节并核对摘要）——(i) 截断条目至半行；(ii) 保留首行头部、改写载荷中一个字段值。改写后保存损坏字节摘要，证明改写实际发生；重启控制面；重复两次纯 MCP 调用。
   - 判定：两种损坏下重启均一次就绪，业务结果与健康基线逐字段一致，YAML 源文件摘要未变；任一业务结果错误记 `FAIL`。条目被重写回健康摘要只作佐证，不是判据（落盘可因额度跳过）。
   - 子目录停用（WAL 栈只改子目录）：将 `compiled-manifests` 子目录权限改为 0755 后重启控制面，确认容器日志出现 `[compiled-manifest] private directory unverified; Manifests are parsed from YAML`、启动就绪、上述纯 MCP 结果不变、重启后该目录内无新写入条目（按 mtime 对照重启时刻）；随后恢复 0700。不改 `.lucy-access` 本身的权限——WAL 载体会在打开权威库时以 `access_authority_directory_unverified` 拒绝启动（`webui/server/access-store/wal-location.ts`），该父目录负控由第 1 步组件回归覆盖。

## RWD-11 目录与 source map 有效性（SC-11）

本期不执行，记 `BLOCKED`。原因：Plan T14a、T14b 已按委托人 2026-12-09 裁定移出 W1a，另起波次（REQ-0173 后续项 RWD-FUP-04）。故障注入 F1–F8 与冻结窗口判据随该波次交付后补写执行步骤。另有两个启用表展示回归——同长度改写、同名删除重建并还原 mtime 后启用表展示更新（`npx vitest run server/__tests__/enabled-tables-catalog-cache.test.ts`）——只作 RWD-FUP-01 证据，不代表权威字节核验或冻结窗口已验证，不计入 SC-11。

## RWD-12 治理读 SQL 有界（SC-12）

1. 在候选 SHA 于 `webui/` 运行 `npx vitest run server/__tests__/governance-read-sql-bounded.test.ts server/__tests__/agent-statistics-worker.test.ts`，留存输出。判定：
   - 令牌页「最近使用」与「最近业务使用」：生产语句无 `ROW_NUMBER()`，执行计划走 `idx_al_user_token_ts` 或主键；输出与改前窗口语句逐令牌等价（同一夹具上与改前语句对照）；超过 4000 对时分块。
   - Agent 配置时间线（`getAgentConfigTimelineMap`）与统计预取：按产品三档 `7d`／`14d`／`30d`（`buildAgentStatsWindow`，固定 `asOf`）依 worker 次序执行 `queryAgentStatsFromDb`、`queryGlobalActiveTokenCount`、`queryLastUsedMapFromDb` 及 worker 源码中的窗口边界探针语句，捕获实际语句与绑定值；每档的窗口统计与活跃令牌计数含 `ts >= ? AND ts < ?`，对应绑定槽位逐档等于该档窗口起止；边界探针按 worker 实际绑定（前后两次 `asOf` 的三段边界）执行；凡读 `access_log`、`config_change_log` 的计划行均为索引查找（`SEARCH … USING INDEX`）或主键访问，无 `ROW_NUMBER()`。
   - 改前／改后逐字段等价（降级授权的组件证据，改前基线为 T11 提交 `0c642a36` 的父提交）：先在候选 SHA 运行 `git diff 0c642a36^ <候选 SHA> -- webui/server/admin/agent-statistics-queries.ts webui/server/admin/agents.ts webui/server/admin/audit.ts`，留存输出，确认改动只落在 `queryLastUsedMapFromDb`（已配置令牌对分块）、`getLastBusinessUseMap` 与新增索引 `idx_ccl_target_ts`；时间线、`queryAgentStatsFromDb`、`queryGlobalActiveTokenCount` 语句文本未变。改动落到其他语句时，该语句的等价分项记 `BLOCKED`，补对照测试后重跑。对照测试：两类最近使用逐令牌对照改前 `ROW_NUMBER()` 语句；超过 4000 对的分块另由分块回归用例覆盖，只核分块条数与代表值，不作逐令牌等价；时间线与三档统计在同一审计库夹具、同一快照与固定 `asOf` 下，先在候选结构上读取，再删除 `idx_ccl_target_ts` 还原改前结构（断言计划不再使用该索引）后重读，时间线、各档统计、活跃令牌数与最近使用全部逐字段相等（用例 `timeline and three-range statistics are field-equal with and without the T11 config_change_log index`）。
   - 统计预取：首次三项任务，同一 TTL 内无新增请求（`agent-statistics-worker.test.ts`）。分进程只读栈 worker 上限为 1，后台预取关闭（`webui/server/admin/agent-statistics-display.ts` `workerLimit`），预取请求有界只以本步组件测试取证。
2. Docker 臂（`target-3m`）：
   - 前台打开令牌页与 Agent 列表，依次切换统计区间三档，再打开一个 Agent 详情；分列页面可用与 API 耗时，记录实际请求（`GET /api/admin/tokens`、`GET /api/admin/agents?range=…&page=…`（列表页，含统计摘要）、`GET /api/admin/agents/:userId?range=…`；若另有 `GET /api/admin/agents/statistics?range=…` 亦登记）及其响应。
   - 一致快照：停写窗口内用容器内 Node 与 `better-sqlite3` 的在线备份（`db.backup(<副本路径>)`）取审计库快照（WAL 模式，不直接复制主文件），并另存同刻访问配置快照；登记快照时刻作为共同 `asOf`。
   - 在快照副本上，用候选 SHA 源码中的生产语句，以 `asOf` 推出的三档窗口端点及快照中的用户与令牌前缀为绑定值做 `EXPLAIN QUERY PLAN`，判定同第 1 步。
   - 逐字段等价按降级授权以第 1 步组件测试为准。浏览器页面结果只用于体验与计时，不作等价对照（页面请求各自按当前时间取滚动窗口）。

## RWD-13 同代目录构建单飞（SC-13）

1. 在候选 SHA 于 `webui/` 运行 `npx vitest run server/__tests__/catalog-cache-single-flight.test.ts`，留存输出。判定：同 Agent、同目录代次 10 个并发冷调用 `catalogPayloadBuilds` = 1，各调用方结果与单次构建的 JSON 序列化逐字节一致；失败后同键重试重新构建；旧构建结束不移除同键下已登记的新在途构建（新请求加入新构建，构建计数不增）；一个调用方取消只结束本次等待，其余照常；构建中途换代时旧结果不写入新键，换代后的请求不加入旧构建。
2. Docker 臂：
   - 冷态：目录载荷缓存在 MCP 代理进程内。先确认未设置 `LUCY_CATALOG_CACHE_DISABLED`，再重启实际承载 MCP 代理的进程（分进程栈为代理进程，单进程栈为容器），记录重启时刻与目录代次。
   - 成功组：同一合法纯 MCP 身份、同参数并发 10 个 `lucy_catalog`，全部成功；去掉 JSON-RPC 请求 ID 后按代理返回的正文序列化逐字节比较业务载荷；记录各请求耗时并与重启后串行单次对照。
   - 取消组：再次重启得到冷态，同法并发 10 个；由跑次脚本在发出后固定延时（取成功组冷构建耗时的一半以内）主动断开指定的 1 个请求，记录断开时刻。代理只在构建结束、写响应之前检查断开（`webui/server/proxy/mcp-proxy.ts` 目录分支），断开晚于写响应时审计照常记成功，这不算取消失败。
   - 样本有效性：按请求 ID 对账服务端审计，被断开请求以 `client_disconnected` 结束为有效取消样本；以成功结束说明未落在取消窗口内，保留原始样本，缩短延时重跑；三次仍未取得有效样本记 `BLOCKED`。被断开请求以其他错误结果结束（非成功、非 `client_disconnected`），直接记 `FAIL`，不重跑。
   - 判定（有效样本）：其余 9 个全部成功且业务载荷与成功组一致；其余任一失败或载荷不一致，记 `FAIL`。「已加入共享构建等待、取消只结束本次等待」按降级授权以第 1 步组件测试为准。
