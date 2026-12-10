# REQ-0219 UAT FAIL 独立审阅与返工计划

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0219 输入输出完整留痕 UAT FAIL 独立审阅 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Codex |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.2 与附录 A](../specs/lucy-20261209-lucy-io-full-record-spec.md)、[实施计划](../plans/lucy-20261209-lucy-io-full-record-plan.md)、[套件](../qa/uat/suites/lucy-io-full-record/suite.md)、[权威整跑](../qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-strong-final2/2026-12-10-ior-suite.md)、[IOR-04 单列复跑](../qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-04-recheck/2026-12-10-ior-suite-ior-04.md)、[S4.2 收口](./2026-12-10-req0219-s4.2-findings.md)、[初审](./2026-12-10-req0219-s5-review.md)与[复审 r2](./2026-12-10-req0219-s5-review-r2.md) |
| 适用范围 | `feat/0.45-inquiry-trace`，审阅 HEAD `04c1cb33`。依据落盘跑次和仓库源码，评估 Spec 兑现、UAT 证据及 v0.45.0 拟议范围影响 |
| 输出路径 | `docs/reviews/2026-12-10-req0219-uat-fail-codex-review.md` |

**裁定 `CONTINUE_S4.2`。** 权威整跑仍为 **FAIL（SUITE_FAIL）**。强探针已接入，正常宽表问数和故障后的同路径复查均实际成交，多个故障分支及清理子项已有实测。现有 PASS 中仍有未执行的合同判据。唯一目标态是**除 SC-12 外全部 PASS → PASS WITH GAP（仅 SC-12）→ S5**。功能合同收口、UAT 判定、列车纳入和发布门禁分别取证。

## A. 影响评估

权威整跑于北京时间 12:49 生成，记录镜像 `a2b44ad8`、`gitDirty=true`、跑次工作树 `ac00b860`、KTX `0.16.0`。后来到达审阅 HEAD 的分支提交包括夹具配置和探针修正。镜像 SHA、卷内配置与探针版本分别取证。开发台和需求台均为 **S4.2**，测试台、套件及三台勾连均指向整跑 **FAIL**。整跑原始矩阵为 PASS R0／01／08／10／11，FAIL 02／03／04／05，BLOCKED 06／07／09，SKIPPED 12，故障后 01 PASS。台账摘要将 04 另列为单项复跑 PASS，三台勾连的 FAIL 摘要省略了 04，逐项核对以原始 JSON 为准。辅助 `inbox/ior-iso-run/full` JSON 同为 SUITE_FAIL，多个单项结果不同，保留过程证据身份。

下表的 P0／P1 为本审阅的返工优先级。画像方向针对所列受影响子面。试验中的下降、产品能力缺口和待验证风险分别标注，避免把隔离跑次外推为用户环境回归。

| 用例 | SC／D | 严重度 | 主因类别 | 证据指针与检查 | 画像、主路径及补偿 | 对 S5／0.45 的含义 |
|---|---|---|---|---|---|---|
| IOR-02 FAIL | SC-02／D6–D8 | P1 | L 有效性、DBL 与 SQL 判据分歧，产品超长 SQL 落库待证 | 整跑 `A_call_succeeded`、`B_call_succeeded`、`B_dbl_statement_captured`。A 的 80,809 B 包装、独立摘要和 UTF-8 前缀通过，A／B 均 HTTP 200 且工具失败，B 捕获 0 条 | P1·问数面 ↓（L 两臂在隔离栈均失败，普通问数由 01 见证）。必须让原合法长请求直接成交，再校验留痕。拆分或缩小请求只供定位，不替代 SC-02 | 硬阻断。列已存在，超长 SQL 写入缺陷未实证 |
| IOR-03 FAIL | SC-03／D2、D6、D8–D9 | P1 | F 夹具及独立 oracle 缺口，部分路径实测三字段空值；产品路径、取行与镜像／配置需分辨 | 整跑 `ktx_query_success:attempt_result_in_allowed` 为 `failed_before_send`，客户端 SQL 与存值均空。explain 已返回、拒绝类有审计行，相关 `sql_sent_in_allowed`、`sql_exec_in_allowed`、缺失原因检查仍失败。14 条路径的 `:fixture` 阻塞 | P1·问数面 ↓（该直连试验失败，01／04 成功路径仍在）；P2·语义口径和 P3·运行观察 ↓（失败原因与发库证据缺失）。同身份正常查数、可达 Hive 和已授权路由按 SC-03 证明恢复。拒绝场景保留拒绝，另跑合法对照 | 硬阻断。成功路径失败后产生的空字段不能单独定位 SQL 提取缺陷。已观测路径的空值须在对齐候选镜像上以操作 ID 确认 |
| IOR-04 整跑 FAIL／单项 PASS | SC-04／D5、D10–D11 | P1 | 探针误取列已修，合同覆盖不足 | 整跑 `ok_column_names_recorded` 取到整数列 `response_column_count`；`1d5d2e87` 后相同 image ID 的复跑改读 `response_columns_json`，列名检查通过，报告 `gitSha` 空；`bad_next_step_kind_field` 仍是 INFO | P1·普通问数面 ＝（两跑中客户收到结果，超限按预期报错）；P2·语义口径面预期 ↑，列类型、上限和下一步尚待实证 | 整套记录仍 FAIL。复跑修复原误报，S5 仍须覆盖摘要完整判据 |
| IOR-05 FAIL | SC-05／D8、D10–D11、§2.1、附录 A.1 | P0 | S1／S1c／DE 与 EP 不全；④ 有字段级假红；产品原生日志缺口待无掩码实测 | 整跑 `①_S1_returned_to_agent`、`⑤_sql_column_S1_returned` FAIL；③ 驱动错误不带 S1；②⑥ mock 均命中；`④:sqlite_input_only` 命中 `access_log.response_columns_json` 和 `conversation_turns.question_summary`；`pack.v1:fetch_413`；日志启用了测试前缀掩码 | P2·语义口径、P3·运行观察的可信度 ↓。若真实输出泄漏，查询者无路径撤销历史落库或日志，须保留发布阻断。以无掩码日志、真实出口逐成员验证，且 S1 合法查询与输入回带均成交 | 硬阻断。④ 列别名、原话摘要须按归属与字段内容核实，不能据整列命中宣称泄漏，也不能整列放行 |
| IOR-06 BLOCKED | SC-06／D1–D2 | P1 | X 夹具及 M／账本关联覆盖 | 整跑 `buffer_overflow`、`upstream_timeout` 未配置，`sse_at_least_3_frames_observed` 为 0 帧。已跑入口出现类别及逐步行数／操作键检查 | P3·运行观察 ↓（三类入口完整性无法证明）。P1·普通问数面 ＝（01 客户端成功）；涉故障入口用 SC-06 验明类别，对照正常路径可成交 | 硬阻断，已跑入口的正向事实可保留 |
| IOR-07 BLOCKED | SC-07／D3–D5、D13 | P0 | 产品在途生命周期与自动对账触发缺口；T 与端到端证据不足 | 整跑 `E_sse_spans_two_windows_pending_in_flight`、`F_backfilled_inquiry_not_counted_missing` 阻塞，`C_killed_key_detected_as_missing` 有缺口键。源码 `audit-test-reconcile.ts:68` 用调用方传入的在途 ID；窗口运行器只有测试路由调用 | P3·运行观察 ↓（长连窗口可能错误结算，或普通运行缺窗口读数，单靠人工补记无法补全真实输出）；P1 的普通成功及注入子项有实测。SC-07 验证真实在途、关闭后结算和补记，并验证注入期间合法纯 MCP 请求和预算 | 硬阻断。覆盖测试路由仍需证明常规运行有结算和迟到重算 |
| IOR-09 BLOCKED | SC-09／D12–D13、§2.4 | P1 | 迁移副本／并发 MCP 缺失，测量与断点编排未实现 | 整跑 `t-verify` 26 项 PASS，`parallel_pure_mcp_queries_all_succeed` 与迁移三项 BLOCKED。现有 runner 即使配置副本仍将逐批锁等待、重启续跑写成 BLOCKED，也未以迁移臂 MCP 统计裁定 | P3·交付运维面 ↓（迁移补偿尚无证据）；P1·问数面在迁移时存在阻塞风险。用同一 30 天副本证明锁等待、断点续跑、恢复就绪及迁移期间合法问数，普通问数成交证据仅覆盖非迁移时段 | 硬阻断。当前只有 T 小副本证据，无真实迁移不中断结论 |

**主路径复发条件。** 未提交过程跑次 `ior-smoke-core2` 的 `ok_client_received_result` 捕获 `role_resolution_failed:demo_readonly`。提交 `fb3be503` 移除夹具 ACL `allow.tools` 中的控制面工具，`ac00b860` 把 Hive 选择器对齐元数据同步后的逻辑来源 ID 并去除重复维度声明。用旧 ACL 片段重挂，或在 Hive 元数据未同步、语义源加载失败时启动，仍可能导致整角色解析失败，影响同一身份的 MySQL 普通路径。强整跑 01／post-fault 01 证明该时点至少一条普通查询可达。Hive 路径仍缺本轮合格证据，也没有客户环境或全局 ACL 回归的证据。P1 问数面和 P3 交付运维面触发画像复核，补偿验收挂 SC-02／03／07／09。P1 报告面所用 Live Report 与 SC-03 的 MCP 报表模板为不同路径。P4 的用量指标与业务结果口径未见本轮更改，审计证据缺口仍影响对审计结论的信赖。 [画像判据](../governance/user-personas.md) · [Spec 画像与主路径检查](../specs/lucy-20261209-lucy-io-full-record-spec.md#5-受影响画像)

### 仍需排除的假绿

| 已报 PASS | 实际证据上限／重跑要求 |
|---|---|
| R0 | 真实健康、会话和 schema 有证据。镜像不一致、dirty、身份和步骤 0 结论均只是 INFO；同一 R0 还需记录候选镜像可追溯标识、运行配置、有效身份 ACL 和真实查数，加强附录 A 的活体复现。 |
| 01／post-fault 01 | 相对初审已证明工具成功与 KTX 尝试、独立 canonical、过滤取值及 limit。行权限谓词为 INFO「夹具角色无行权限谓词」。需用真实受限身份与独立预期谓词验证其标识及适用范围。 |
| 04-recheck | `ior-cases-core.mjs:266` 用字符串包含断言列名，尚缺逐列类型／null 原因、上限、失败 `next_step` 实值、可核对块引用的完整比较；提交门场景只比对保留行数并推导终态。 |
| 08 | 故障分支及独立账本推导有明显进展；`in_flight_pending_reason`、`product_delivery_readout_vs_derived` 明示 NOT_ASSERTED。挂真实存活集合和产品派生结果，保持独立 oracle 并逐键对 M 接收清单。 |
| 10 | Cap 淘汰与保护 trace 已实测，`sc-verify` 明载 `callsPerDay=20`，Spec SC-10 要求按样本峰值日速率（背景约 2,900／日）。20／日只是小档结构证据。按记录的峰值复验 365 天全部义务表，并逐键核查 Cap 涉及调用的义务字段。 |
| 11 | 单测真实执行 2/2，实机有调用 CSV 表头哈希；`base_frozen_rows_live_hash_compare` 仅 INFO 替代，缺原镜像冻结旧行的调用首／续页、问询 CSV 文件体哈希与游标行为。须以 Base 实机验证。 |

弱探针合并报告留作历史，不能作为当前 S5 证据。SC-12 的接受范围按委托人最新确认登记为目标态唯一 GAP，接受代表该项未验证。`optimization-ab` 的 p95 与同一 SC 的积压期间 ≥30 次成交均无合格证据。SC-07 的注入健康与合法问数、SC-09 的迁移期间合法问数仍是必做。

## B. 根因链与最小验证

以下命令供获授权的 Tester 在该工作树执行。所有实际 IOR 命令以独立 Docker 栈就绪为前提。分次输出放 `inbox/req0219-remediation/`，正式整跑落套件 `runs/`。使用 `ior-iso-env.mjs run` 将环境传给 runner，避免把可能含密钥的 `print` 输出写进证据。

| 链 | 现象 → 机制 → 判定 | 最小验证命令或动作 |
|---|---|---|
| B1 候选来源与身份 | dirty 旧镜像 + 独立卷配置可漂移 → R0 仅记录版本不做硬拦，Hive 片段写错会让同角色普通问数失效 → 无法把 02／03 的失败统一归给当前源码 | `git rev-parse HEAD`，`git diff a2b44ad8..HEAD -- webui/server scripts/uat deploy/compose`，`node scripts/uat/ior-iso-env.mjs check`。比对已提交候选源码、镜像 ID／health SHA、probe SHA、实际挂载、ACL 定义和索引，再跑 R0、01 与合法 Hive 对照 |
| B2 L 与双 oracle | 大过滤两臂 MCP 工具失败且 DBL 未捕获 → 可能是参数／选源不合法、上游或响应缓冲限制、marker 或日志采集失配 → A 的包装被证实，B 的写入没有观测；当前代码用客户端 SQL 算 SHA，DBL 哈希相等仅 INFO | `node scripts/uat/ior-iso-env.mjs run -- --case IOR-R0,IOR-02 --dbl --strict --out inbox/req0219-remediation/02`。按同一请求键保留工具错误类别、请求边界、原始 KTX 响应及 DBL 语句字节／摘要。先用短合法请求对照，再保证 L 两臂可成交 |
| B3 F 可达性及路径归因 | 未带 14 个有效夹具，静态认证路由／报表模板缺可关联 DBL marker；Hive 与 KTX 配置入口不同 → runner 用客户端解析结果代替原始 KTX 观测，部分 `none_expected` 直接作无语句，普通失败调用混进成功路径 → 有真 FAIL 也有不可判项 | `node scripts/uat/ior-iso-env.mjs run -- --case IOR-03 --dbl --strict --out inbox/req0219-remediation/03`。验证工具实际已注册、Hive 逻辑源唯一命中、指定 fixture 真触发。每路径用唯一可关联的 fixture 或隔离表与独占窗口，读取 DBL／HS2、尝试字段及固定位置原始响应，再核对存值。附录 A 的 KTX 数据库失败按实测 `upstream_no_sql`，缺数据库侧证据时按矩阵保留 `unknown` |
| B4 摘要断言 | 列名扫到整数列 → 已改为优先选 JSON 列；仍以字符串包含、列存在和部分计数验证整个 D10 → 04 单列 PASS 覆盖不足 | `node scripts/uat/ior-iso-env.mjs run -- --case IOR-04 --strict --out inbox/req0219-remediation/04`，按客户端结构逐项断言类型、缺失原因、字节及截断上限、可核对块、错误码与实际 `next_step`，提交门场景另对账本和产品交付终态 |
| B5 哨兵归属与日志 | ①③⑤ 的哨兵未到达目标边界，②⑥ 只证明 mock 命中，④ 列级白名单误归类且 EP v1 413 → 空扫描和测试前缀掩码可遮住实际写入 → 05 FAIL，泄漏与误报尚未分净 | `node scripts/uat/ior-iso-env.mjs run -- --case IOR-05 --dbl --strict --out inbox/req0219-remediation/05`。在叠加层禁用测试掩码后采完整原生日志，分阶段独立 marker、逐请求逐字段分类，按稳定数据量取得 200 且成功解析的完整 EP 包，验证每个成员；按附录 A 复核对账读出面 |
| B6 X 与故障前置 | 缓冲和上游暂停 env 漏传，SSE 6 秒 0 帧；重复 kill 可把隔离 WebUI 打到重启熔断 → 路径未实际触发或 token／admin 状态不可用 → BLOCKED，若只验证投影类别还可能假绿 | `node scripts/uat/ior-iso-env.mjs check` 后以 `run -- --case IOR-06 --strict --out inbox/req0219-remediation/06` 复查。证实实际超限、上游超时、≥3 SSE 帧与准入故障事件，双向核对 M 与入口键及投影键；无事件、401 或 kill 未获准均显示原因，重启熔断按夹具说明仅修隔离栈 |
| B7 产品在途与结算 | 产品窗口算法能消费 live ID，但外部测试请求可合成 live ID，常规触发调用缺失；08 客户端脚本可自行推导 → 缺少真实 SSE 在途、落窗、重算与可比终态 → 07 BLOCKED、08 局部有证据 | `rg -n 'runIngressReconcileWindow\|liveOperationIds' webui/server`。授权修复后用 `run -- --case IOR-07,IOR-08 --strict --out inbox/req0219-remediation/07-08`，实连跨两窗、从产品采活跃状态及窗口，真实关闭后核对时间、游标、键和最终态；用测试时钟仅加速等待，不注入 live ID 充当事实 |
| B8 保留、迁移与导出基线 | T 小种子和 Cap 有效；Sc 低水位、迁移臂少同栈计时／续跑、Base 用单测替代 → 无法证明 30 天迁移承诺、峰值容量或旧导出字节等价 → 09 BLOCKED、10／11 深度不足 | 经测试基建授权用 `node scripts/uat/ior-iso-env.mjs migration-up` 独立准备副本。以 `run -- --case IOR-09,IOR-10,IOR-11 --strict --out inbox/req0219-remediation/09-11` 执行。记录实际迁移入口、锁等待、断点与同副本 MCP 请求重叠区间，验证峰值规模和 Base 的实机完整清单 |

SC-02 的哈希口径须保留两份独立原文与摘要。套件要求 DBL 字节／哈希相等，D8 锁定 SQL 文本来源为 KTX 的固定位置。如果驱动重写导致两份文本不等，先记录第一次差异和因果并试用能同时满足两个判据的合法夹具。若不可满足，提书面合同修订请委托人确认；只提交 INFO 比对无法通过。SC-03 中 `dbFact("none")` 的预期值、客户端文本块副本和由 `null` 落入 `unknown` 分支的 PASS，都不能顶替已采集的独立事实。

## C. 分波次返工计划

工量为估算人日，含实现与相关局部复验。Tester 可续跑已批准的基建，新增模拟、数据库日志采集、杀进程／暂停、时间回填、规模副本和测试挂点按 Plan「开工前置」第 6 条核对基建授权。产品修复项须委托人另发本轮开发授权。文档、探针和测试资产不得以改写结果的方式推进状态。

| ID | 波次／执行方 | 类型 | 依赖 | 工量 | 验收命令或跑次断言 | 风险 |
|---|---|---|---|---|---|---|
| A1 | A／Tester | 夹具＋文档 | 已提交候选源码，可复用隔离卷 | 0.5–1 | B1。钉镜像摘要、源码 SHA、探针 SHA、容器 ID、配置／夹具指纹、真实身份 ACL 和 KTX 版本；重建后 R0＋01 成交，权限谓词标识按独立预期断言 | 仅重建所需隔离服务，卷内旧配置仍需核对；不为资源不足重灌 |
| A2 | A／Builder＋Tester | 探针 | A1，B 波次 oracle 定义 | 1.5–2.5 | IOR-02／03／04。保存工具级结果、作用中的 fixture 和独立 oracle。移除 INFO／弱正则作为必做判据的出口。04 逐项验证摘要和真实交付终态；02 实际匹配 DBL 摘要；03 路径按矩阵覆盖 | 采集数据只用隔离合成值；出现口径冲突走 B2 记录 |
| A3 | A／Builder＋Tester | 探针 | 与 B2／B3 并行设计，串行跑栈 | 1.5–2.5 | IOR-05／06／08：输入派生按字段和请求归属，扫描缺成员即 BLOCKED；X 证实故障种类及 M↔入口↔投影键，逐核 SSE 子帧不成行；08 对比产品派生与独立 oracle，不允许必做项为 NOT_ASSERTED | 既有工具时间窗口匹配可能串线；按 RPC／事件或独占步骤关联，歧义直接阻塞 |
| B1 | B／Tester | 夹具 | A1、已有隔离基建授权 | 1–2 | 跑 B2／B3 中的命令，搭 L／F／DBL。大请求和超长 SQL 真成功；认证／模板静态查询使用专属可识别来源和独占时间窗，Hive 走 `hive-connections.yaml` 并完成同步及权限检查。收齐失败、内部分流、拒绝、上游重发与 Hive 三种发出后／前异常证据 | 确认容器实际缓冲上限，避免把 L 所需响应同 X 超限臂一起拦住 |
| B2 | B／Tester | 夹具 | A1、A3、S2／故障点授权 | 1–2 | IOR-05 六个子例都正向证明数据进入预定边界；关闭日志前缀掩码；全 EP HTTP 成功且逐成员扫描。IOR-06 X 的实际超限、暂停超时、SSE ≥3 帧与两次准入故障均可复现 | v1 pack 413 时改用符合合同的隔离数据量／时间窗，仍包含样本和全部成员 |
| B3 | B／Builder＋Tester | 夹具＋探针 | A1；T／Sc、重启与 Base 权限 | 2–3 | IOR-07 复用真实 T 到期样本；IOR-09 的 30 天副本用实际迁移入口、中断后按检查点续跑，逐批锁等待 ≤500 ms、总耗时 ≤10 min、恢复 ready；同副本至少一笔与迁移时段重叠且所有并行纯 MCP 请求成功。IOR-10 峰值规模有逐表清单；IOR-11 固定数据和时间，两镜像输出体、续页游标和命名按 SC-11 比较 | `migration-up` 只供准备，当前 runner 尚无所需测量和重启步骤。禁止副本流量回退到主隔离栈后计作成功 |
| C1 | C／Builder | 产品 | 另行开发授权，A2／B1／B2 提供同候选稳定复现 | 1–3 | 只修确认落在 D2／D6–D11 的不一致。如 explain／各类拒绝行三字段仍为空、超长 SQL 元数据写入不符、列结构或下一步缺失、无掩码日志或任一出口确认泄漏，按 IOR-02／03／04／05 对应子项验收，再跑正常和合法受限身份查询 | 保持 ACL、问询预算、响应提交边界、异步投影及合法长请求。日志修复在 Lucy 侧优先，测试专用前缀掩码不能作为产品验收 |
| C2 | C／Builder | 产品 | 另行开发授权；D4／D5 已有源码缺口，联调依赖 B3 | 2–4 | IOR-07／08。按真实入口生命周期维护在途集合，小时结算、游标追平、SSE 关闭、重启与迟到触发重算；对账和终态共用真实事实；持久层保持逐键差集，测试路由读取同源逻辑。核对注入期间查数与预算、保留截止和双缺口补记 | 不给安全库增写入、不等待审计才响应；避免漏删在途项、长连接阻塞无关窗口或生成过量窗口 |
| C3 | C／Builder | 产品 | 另行开发授权，B3 复现 D13 实际失败 | 0.5–2（条件性） | 如真实迁移出现锁超时、游标续跑不一致或并发问数失败，按 SC-09 原条件修复并重跑；探针测量不足回 B3 | 保持逐表清理、序号高水位、悬挂引用和接入可用性 |
| D1 | D／Tester | 探针＋文档 | A／B／C 验收、确认 SC-12 判定口径 | 1–2 | 同一候选全量 `node scripts/uat/ior-iso-env.mjs run -- --case all --dbl --strict --out docs/qa/uat/suites/lucy-io-full-record/runs/<新跑次>`。R0、01–11 及 post-fault 01 全 PASS，12 唯一 SKIPPED；输出 MD／JSON 与所需独立证据、项目／镜像／夹具指纹。无 `--accept-frozen-guard`，关闭哨兵专用掩码 | 先 Day-0 再全跑；不拼接子集或跨镜像证据充整跑 |
| D2 | D／Reviewer＋Aide | 文档 | D1 的独立审阅通过 | 0.5–1 | Reviewer 逐 SC 对合同与正式证据；Aide 按确认过的口径登记 **PASS WITH GAP（仅 SC-12）**，附收口记录后更新 Spec 阶段、需求台阶段镜像、测试台和勾连，运行 `lint:spec-docs`／`lint:inventory-stage` 与三台账检查 | 若其他项有 FAIL、BLOCKED、SKIPPED、NOT_ASSERTED 或证据缺失，保留对应实测判定，停止 S5 推进 |

**并行边界。** 同一 Compose 项目同一时段只有一名 Tester 修改状态。主隔离栈 `lucy-ior-uat` 才启用 `LUCY_AUDIT_TEST_FAULTS=1`，迁移副本用独立卷和端口。产品文件按所有权分区，C1 持有 `mcp-proxy.ts` 与 `audit.ts` 的接入改动，C2 持有对账、入口生命周期和终态模块，任何跨到这两文件的接线由同一所有者串行整合。完成后确认模拟路由、DBL 与故障配置已清除，再跑纯 MCP IOR-01；记录隔离开关状态与关键运行环境。隔离栈访问地址以 R0 实测为准。

**跨 REQ 依赖。** REQ-0219 负责真实在途集合、对账窗口、交付终态派生逻辑与可独立验证的产品观测。REQ-0220 负责访问日志的 API／页面展示及新增字段的读出合同。0219 可在隔离栈验证实际产品派生、持久读数和受控测试观测，无需等待 0220 页面；0220 一旦新增出口，按附录 A.1 同批更新 EP 并补自己的验收。若读出边界需要变更，按跨条目依赖提交委托人确认。

**非目标。** SC-12 按唯一接受的未覆盖项处理。导出保持现有列集与分页。当前任务范围为隔离 Docker 功能验收和 S5 收口准备。稳定后的列车决定与上线授权沿用各自门禁。

## D. 终审裁定与判定口径

**`CONTINUE_S4.2`。** 先解决候选与夹具／独立 oracle 归因、SC-05 原生日志与所有读出面的证据、SC-07 产品在途与结算，再送整套复审。现有证据支持继续实施原合同，未出现必须拆需求才能恢复主路径的事实。Spec 附录 A.2 和 §2.2 的 explain 观察点已有明示差异，复跑按附录隔离实测并保留证据。正式修订正文如有需要，另行提交委托人确认。

委托人本次再次确认目标「除 SC-12 外全 PASS → PASS WITH GAP → S5」。落盘套件结果行和 `CONVENTIONS.md` 将必做项未覆盖排除在 PASS WITH GAP 之外，Plan 完成定义仍要求 optimization-ab 通过，runner 当前输出 `SUITE_PASS_EXCEPT_SKIPPED（≠ 整套 PASS）`。后续应将本次委托人裁决附在正式复验记录，并在 D1 前核实判定口径。若需修改套件纪律、Plan 文字或判定器，提请委托人确认仅对 REQ-0219 的 IOR-12 增加显式单例，保留两项未验证内容与原始 SKIPPED。所提登记仅在其余强判据及故障后主路径全部通过时允许 PASS WITH GAP。当前整套 FAIL，保持 S4.2。

## 实际审阅材料与边界

- 委托入口 `inbox/20261210-1353-req0219-codex-fail-review-prompt.md`，补充目标确认，以及 `inbox/20261210-ior-s5-coord-gate.md`。辅助对照 `inbox/ior-iso-run/full/2026-12-10-ior-suite.json` 和未提交跑次 `runs/2026-12-10-ior-smoke-core2/2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-11-ior-12.md` 的相关检查。
- Spec `docs/specs/lucy-20261209-lucy-io-full-record-spec.md`、Plan `docs/plans/lucy-20261209-lucy-io-full-record-plan.md`，以及 `docs/specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md` 的范围与读出条款。
- `docs/qa/uat/suites/lucy-io-full-record/{suite.md,fixtures-ior.md}` 及其 `runs/2026-12-10-ior-strong-final2/2026-12-10-ior-suite.{md,json}`、`runs/2026-12-10-ior-04-recheck/2026-12-10-ior-suite-ior-04.{md,json}`。
- `docs/reviews/2026-12-10-req0219-{s4.2-findings,s5-review,s5-review-r2}.md`、`docs/backlog/entries/REQ-0219-lucy-io-full-record.md` 及 `docs/backlog/README.md`、`docs/governance/e2e-ledger.md`、`docs/qa/uat/INDEX.md`、`docs/releases/v0.45.0-scope.md` 的 REQ-0219 相关行。
- `docs/governance/DEVELOPMENT.md` 的主路径、Docker、阶段、三台账和闭口条款，`docs/governance/user-personas.md` 画像判定，`docs/qa/uat/CONVENTIONS.md` 的跑次和 GAP 判据。
- 源码重点片段 `scripts/uat/ior-{suite-runner,lib,iso-env,cases-core,cases-paths,cases-faults,cases-retention,retention-fixture,dbl-collect}.mjs`、`deploy/compose/docker-compose.ior-uat.yml`、`scripts/runtime/docker-entrypoint.sh`、`webui/server/{index.ts,admin/routes/audit-test-reconcile.ts,proxy/ingress-reconcile.ts,proxy/ior-uat-fixtures.ts,proxy/mcp-proxy.ts,proxy/audit.ts}`。核对提交 `fb3be503`、`ac00b860` 与 `1d5d2e87` 的变更定位。
- 未读或未复核项包括 `inbox/20261210-ior-step0-ep-inventory.md` 的底层证据、KTX 镜像内部源码、各早期弱跑次的完整输出、容器原始日志与 EP 原始包。本次未重跑 UAT、未访问运行容器或客户环境。当前候选真实影像和线上风险结论限于落盘证据。

本次只新增本 Review。**未改运行代码，未改台账现值**，未改合同、套件结果或跑次，未 push 或合并。
