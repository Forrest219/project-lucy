# UAT-SUITE-LUCY-CONFIG-ROLE — `lucy_config` 控制面接通层

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-LUCY-CONFIG-ROLE |
| 文档类型 | Test Report |
| 版本 | v0.6 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Agent（原稿）、Codex（修订） |
| Suite ID | `UAT-SUITE-LUCY-CONFIG-ROLE` |
| 总账 | REQ-0161 |
| 关联 | [Spec](../../../../specs/lucy-20261202-lucy-config-control-plane-role-spec.md) · [Plan](../../../../plans/lucy-20261202-lucy-config-control-plane-role-plan.md) · [需求正文](../../../../backlog/entries/REQ-0161-lucy-config-control-plane-role.md) |
| 环境 | 具名独立 Compose 项目和全新 Docker demo lean 卷，另备有模板但没有同名正式 Role 的隔离测试实例。真实 Public MCP、Admin API、前台 Chrome 1920×1080。 |
| MCP 性能 | **linked** · [UAT-MIP-04／05／06](../mcp-inquiry-performance/cases.md)。同候选 AC11 比较 PASS，基线由委托人 xingchen 2026-12-07 具名接受（[跑次](runs/2026-12-07-e59f9994-s5-full/report.md#ac11)） |
| 测试台 | [INDEX](../../INDEX.md) |
| 结果 | **PASS WITH GAP**。[2026-12-07 统一候选 e59f9994 全套复验](runs/2026-12-07-e59f9994-s5-full/report.md)：LCR-R0 至 LCR-11 全部通过，含概念写恢复围栏与前台 Chrome 两来源复制。G1：LCR-10 恢复 Schema 后的启用表回填因隔离 Schema 无已扫描表只能空集成立。 |

## 夹具和顺序

- 用独立项目名、空卷和独立端口启动候选，保存 `gitSha`、镜像摘要、环境、夹具指纹及候选 API／MCP 端口。保留开发或共享 demo 卷。用所有者、运维、配置 Agent 和普通问数 Agent 四类会话，另准备独立复制 Role 对应 Agent。
- 第二个全新卷先核对第一卷的凭据无效，再由所有者通过现有管理入口移除本卷测试 Agent `demo_config` 和无引用的正式 `lucy_config`，从参考模板进入复制。第一卷继续走正式 Role 复制路径。
- 在授权连接放置可恢复的测试目标。正向夹具在同一个查询选择器保留至少一张表，另有可局部停用的表及可移除的测试 Schema。再从隔离测试快照准备负向夹具，该 Agent 原可正常查询两个独立选择器，用来验证候选令其中一个选择器零匹配时会被阻断。准备可导入并恢复的语义资产及写前版本。
- 冻结原 Agent 的合法结果、应拒绝目标和可见工具。依次执行签发与权限核对、合法写和拒绝、写后纯 MCP 查询、数据恢复、凭据回收。回证材料记录 Actor、目标、操作 ID、结果和指纹，隐藏凭据、会话和敏感内容。

## 必做用例

| 用例 | 对应 Spec | 操作和判据 |
|---|---|---|
| LCR-R0 | 前置 | 两隔离环境健康。确认空卷初始化，两个实例均有正式 Role，第二卷按夹具顺序切到模板路径。冻结连接、恢复路径及写前纯 MCP 查询结果。 |
| LCR-01 | AC1／AC2 | 核对纯配置 Role、两工具及对应资产种类、精确 demo 连接，`demo_config` 单角色且初始无 Token。经所有者签发后能初始化 MCP。另一隔离实例不接受该凭据，客户示例和证据中无明文。 |
| LCR-02 | AC3 | 真实纯 MCP 会话显示且仅显示两个配置工具。对已登记的白名单外工具核对工具级拒绝。 |
| LCR-03 | AC4 | 对授权连接先设置启用表，再移除隔离 Schema。每个子操作独立执行预览和提交，核对 `ktx.yaml`、Policy／目录实际生效、审计、终态。对一个已存在但未授权的连接核对目标级拒绝和无业务写入。 |
| LCR-04 | AC5 | 导入测试表语义，随后用前置指定的版本恢复。分别核对落盘、审计、成功终态及恢复内容。对一个已存在但未授权的连接核对目标级拒绝和无业务写入。 |
| LCR-05 | AC6 | 以既有问数 Agent 核对两工具皆不在列表，直接调用按工具级拒绝。核对业务状态未变。 |
| LCR-06 | AC7 | 检查参考模板、种子及说明使用准确范围。复制用空连接、未知连接或通配不能保存。确认修正为有效连接后可继续。 |
| LCR-07 | AC8 | 所有者在现有 Token 路径签发、续期、吊销，过期时间变化正确，吊销后保留现有会话和新建会话分别核验拒绝。运维对控制面 Agent 各动作得到 `403 OWNER_REQUIRED`，覆盖无委托、多角色和等效 Agent 生命周期操作，核对未获凭据、配置未变。两种首次授权路径都不能让原普通 Token 获得写权，覆盖已过期和停用 Agent 的旧 Token。改用独立 Agent 或先吊销旧 Token 后可成交。普通问数 Agent 的 Token 管理正向通过。再核对预览后目标或权限变化时无基于旧快照的写入。 |
| LCR-07A | AC8 | 在隔离夹具分别覆盖普通 Token 签发／续期与 Agent 绑定／Role 写授权的两种提交先后。凭据先提交时，本次授予拒绝，在旧 Token 持久吊销后可重提。授予先提交时，凭据操作按最新权限判定。对失权后重新授予、补实连接范围才得到写权，以及对多个 Agent 同时生效的 Role 变更核对相同不变量。核对磁盘 ACL、吊销记录、运行态、审计和已有／新建会话。角色变更整体生效或安全拒绝，旧 Token 无写权，已确认变更不会被覆盖。[2026-12-07 e59f9994 PASS](runs/2026-12-07-e59f9994-s5-full/report.md)（含共享 Role 多 Agent 整笔拒绝臂） |
| LCR-07B | AC8 | 在隔离夹具覆盖吊销持久化失败、吊销已持久但 ACL／运行确认失败，以及授权写入后终态无法确认。按 Spec §5.2 核对失败、已证实回滚和待恢复分支。重启前后都应拒绝已吊销的 Token，待恢复期间未确认的写权限不可用，核对恢复及重试后状态、审计与会话一致。签发完成前未交付明文。[2026-12-07 e59f9994 PASS](runs/2026-12-07-e59f9994-s5-full/report.md)（B1–B4 与概念写恢复围栏；[预验](runs/2026-12-07-lcr07-wal-preflight/report.md)） |
| LCR-07C | AC8；PGA-01／03 | 用已有有效概念写权的独立 Agent 增加 Wave-1 写权；所有者显式复核后，原有效 Token 可预览授权内 Wave-1 工具，未新增整钥吊销，运维同组扩权拒绝且无写入。对照从仅概念只读首次加 Wave-1 写仍须旧 Token 持久吊销与重签。此用例只验证 Wave-1 获权与调用，概念写业务效果不纳入本条 AC；反向扩权见概念 08。[2026-12-07 e59f9994 PASS](runs/2026-12-07-e59f9994-s5-full/report.md) |
| LCR-09 | AC9 | 从两种来源在前台真实浏览器独立复制，分别阅读确认摘要、保存、复读文件、绑定独立 Agent 并经纯 MCP 实际调用。核对运维的可读及写限制、服务端预览和提交拒绝，验证服务端按来源约束复制的授权集合。按 Spec E1–E10 记录证据，前台里程碑时间与 API 分列。核对正式 Role 的其他字段保存不会丢掉 `allow.ops`。 |
| LCR-10 | AC10 | 同一问数 Agent、原 Token、同一纯 MCP 客户端和查询，做写前／写后／恢复对照。保留范围三次都得到预期结果，停用范围如实受限，恢复后原 Token 可再次查询。恢复启用表走授权配置 MCP，恢复移除的 Schema 走现有所有者管理入口并回填启用表，问数步骤始终用 Public MCP。另验候选使独立选择器零匹配且会拖累保留目标时预览阻断，提交边界不写盘；修正后重新预览并提交。 |
| LCR-11 | AC11 | 按 Spec §7.1 用同候选跑次判定 `SIMPLE_WARM` 和 `DENIAL_NO_QUERY_WARM`。核对两场景暖态单路、各至少 100 次 MCP 计划尝试、既定身份、配对合法对照、绝对预算及同键正式接受基线的相对判定。记录 runId、基线及候选指纹、预算／证据摘要和原始样本。两个场景均达标才通过，实际越线或预期结果错误记失败；种子基线、适用证据缺失或指纹不可比记阻塞。冷态握手、冷暖列表及新增配置 Agent 的阶段数据为诊断。 |

## 结果判定

- 预览使用有效目标和 `dry_run=true`。提交带计划对应的目标、`plan_id`、`confirm_digest` 和 `idempotency_key`。成功用例要求 `operation_state=succeeded`、所有目标成功、审计能关联到对应操作且文件和生效结果相符。`ops_finalize_incomplete`、`pending`、`pending_activation`、`recovery_required` 或目标失败均不能记该用例通过。
- 按真实 MCP 返回区分层级。目标越界要求工具结果 `isError=true`、`result.data.code=ops_grant_unmatched`、`result.data.detail.reasons` 含 `connection_out_of_scope`。工具级拒绝按工具结果中 `ops_not_granted:<tool>` 判定。业务输入错误、网络错误和列表隐藏各自单记，不能代替授权证据。拒绝用例核对没有业务变更或成功变更审计。
- 所有必做用例（含新增 LCR-07C）及前台浏览器即时计时与适用性能对照齐全时才可记 **PASS**。契约行为错误记 **FAIL**。已尝试而夹具、真实入口或基线缺失记 **BLOCKED**。无跑次保留 **NOT RUN**。统一首次判定取全部有效控制面写权，转换前旧 Token 拒写的断言仅适用于从无写权到可写的路径；已有写权扩权须所有者复核。

## 跑次

[2026-12-03 Docker 集成跑次](runs/2026-12-03-codex-v040-docker-integration.md) · [2026-12-05 AOC 同候选依赖子集](runs/2026-12-05-cursor-aoc-lcr-dep.md) · [2026-12-05 LCR-07A／B／C](runs/2026-12-05-cursor-aoc-lcr-07abc.md)

[2026-12-07 LCR-07A／07B 隔离 WAL 预验](runs/2026-12-07-lcr07-wal-preflight/report.md) · [2026-12-07 统一候选 e59f9994 全套复验](runs/2026-12-07-e59f9994-s5-full/report.md)
