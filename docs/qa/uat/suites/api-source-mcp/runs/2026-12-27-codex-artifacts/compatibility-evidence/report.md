# REQ-0207 · 纯 MCP 补测

2026-12-27 UTC，隔离普通栈 lucy0207，候选见各轮实测记录。探针仅通过 Public MCP 访问业务数据，Owner 只用于 apicatalog 临时增加同名操作和恢复授权。未修改 QA 模式。

## 时间线与状态

| 文件 | 候选 | 开始–结束 | 通过／执行 | 阻塞 | 失败 | 业务出站 |
|---|---|---|---|---|---|---|
| expiry-1798349024106.json | 8bfab388d | 05:23:44.106–05:23:44.145 | 0／0 | 初始化失败 | 0 | 0 |
| expiry-1798349043656.json | 8bfab388d | 05:24:03.656–05:24:03.686 | 0／0 | initialize http 401 | 0 | 0 |
| expiry-1798349105421.json | 8bfab388d | 05:25:05.421–05:31:20.275 | 10／26 | 0 | 16 | 未完整观测 |
| compatibility-1798349140393.json | 8bfab388d | 05:25:40.393–05:25:54.342 | 40／46 | 1 | 5 | 4 |
| expiry-1798349513789.json | 8bfab388d | 05:31:53.789–… | 10／10 | 中断 | 0 | 8 |
| expiry-1798349731184.json | 4ae148409 | 05:35:31.184–05:40:37.814 | 25／26 | 0 | 1 | 未完整观测 |
| compatibility-1798349743977.json | 4ae148409 | 05:35:43.977–05:35:57.720 | 47／48 | 1 | 0 | 4 |
| expiry-1798349768787.json | 4ae148409 | 05:36:08.787–05:41:16.300 | 26／26 | 0 | 0 | 16 |

## 首败与复验边界

- 05:23:44 和 05:24:03 两次无法建立 apidual 会话，第二次确认 initialize HTTP 401。隔离栈重建后合成身份已重发，重新取得有效会话。原 Token 均未复制。旧候选这轮只额外关闭 LUCY_BUDGET_AUTO_ESCAPE，问询预算保持开启。
- 05:25:05 以无会话与已初始化会话分别取得 A、B 两个模式的华东和华西范围，共 8 份选择。生效前每份均由真实调用验证。等待 5 分钟期间实例失去健康状态，过期重放和恢复在 05:30:06–05:31:20 失败，16 个失败保留，未将不可达归为正确拒绝。05:31:53 只读复查重获 8 项正控，后续等待按候选切换安排主动终止。该轮按中断处理。
- 同期 Docker 事件显示 05:30:24 unhealthy，05:31:10 webui 进程退出 137，05:31:14 重新启动，05:31:52 healthy。容器 memory.events 中 max、oom、oom_kill 均为 0，memory.peak 为 791371776 字节，限额 4294967296 字节。未观测到项目级 OOM 事件。退出原因尚未确定。
- 05:25:40 兼容首跑同名跨连接授权前后逐项恢复，旧游标与交叉选择均拒绝，业务结果和 SQLite 版本 1 通过。初版有 5 个探针断言失败。其一把混合角色未知连接的定义入口固定为纯 API 拒绝码。按 SC-04，修正为同通道比较未知与无权连接的机器码及零出站。其余四项漏计登记工具。REQ-0218 问询采集 Spec D2、§2.1 明定可登记时列出 begin，本次旧库角色与混合角色均具有计费工具并以全新会话开始，故在静态完整预期中加入新旧 begin 名称。
- 冻结 R1 前置为 REQ-0205 Spec D1 和独立 R1_FROZEN_V1_MANIFEST。现有 apiold 仅显式授三项数据库工具，且问询预算开启，未具备已发布 active 绑定证明。显式 legacy 核对缺 lucy_explain_query、lucy_freshness，额外列出 lucy_continue_question。未调整产品或开关，R1 标为 BLOCKED。

## C5 补测

实际提交 `4ae1484091553691f1517444022fc68aa295809b`。逐服务核对 Lucy、origin、QA 使用镜像 `sha256:cdb93b936e97751492c5c35765de19163394d8bdf108bbd7100f253fb04a2ecc`，Lucy 限额 2 CPU、4 GiB，2026-12-27 05:35:16 UTC 启动。沿用同一测试卷，身份与既有权限保留。执行器工作树补测提交 `95c2bd5f9` 与 `47ec809c0`，每份 JSON 另记探针文件 SHA-256。

| 场景 | C5 结果 |
|---|---|
| SC-04 同名跨连接 | 7／7 通过。apicatalog 的既有华东日序列和临时增加的华西同名操作分别按旧连接与 load_1 精确选择。目录页长 2，收窄前后依次为 2＋2＋1、2＋2＋2、2＋2＋1，分别 5、6、5 个唯一对象。连接与操作名联合筛选各命中 1 项，两方向跨连接复用范围均拒绝。仅两次正控和恢复后一次原连接读取触达上游。授权变更前后的旧游标都返回 cursor_expired。apicatalog.allow 前后摘要和对象逐项相同 |
| SC-04 无权与不存在 | 混合角色未授权定义和不存在连接的定义都为 source_not_found，撤销后固定操作与未知连接都为 source_unavailable。apiold、apinone 对真实目标、未知目标和畸形参数均为 tool_forbidden，均无出站 |
| SC-14 普通与显式 legacy | 40 项通过，R1 另列阻塞。apiold、apieast 各在两个 Profile 初始化，2025-03-26 与 semantic-mcp-gateway 一致。严验新、旧工具名集合，不接受重复或多余工具。四格使用旧查询名，两个默认格另用规范名，共 6 次 SQLite 独立真值 6 且核对块版本 1 |
| SC-14 旁路 | 原查询、定义、批量、freshness、解释、模板、明细、知识、导出、legacy 直调 API 等 29 次拒绝。两个 Profile 各核对资源和提示列表无 API 对象，禁止中途改 Profile。以上均未访问上游。重建默认会话后获授查询仅访问一次并成功 |
| SC-14 冻结 R1 | 现行 Profile 子集测试未充当 R1。最小身份和 active 绑定、关闭预算三个前置不齐，独立六项契约仍 BLOCKED |

- C5 首次正控中，HTTPS 服务重建后首次业务请求遇计数回落。fixture.mjs 的 QA 先从原有状态文件读取上轮数据，origin 在本进程首次处理请求时将进程内统计初始化为零。实际请求差 −141、业务差 −130，先保留原始异常，再独立重发 8 个选择进行完整复验，未在测试中 reset 计数。时间线中含负差的整轮不汇总业务请求数。
- 复现时从专用候选栈的现有合成身份开始，确认已有 sales_live、load_1 与独立 SQLite 基线。按顺序单独运行 `node scripts/uat/api-source-mcp/compatibility.mjs` 及 `node scripts/uat/api-source-mcp/expiry.mjs`。实际候选提交设置于 LUCY_0207_CANDIDATE，使用同一栈自带 client.mjs，分离工作树时设置 LUCY_0207_UAT_ROOT。过期探针需保持进程、会话和服务实例至少 5 分钟，选择值只在内存中等待并用于重放，证据仅保留模式、业务范围、追踪号及耗时。重放与恢复期间不得有其他上游流量。

## SC-05 真实等待

- C5 第一轮 05:35:31–05:40:37 的 8 个原选择均在 300842–305828ms 之间重放，8 次均返回 scope_expired，未访问上游，重读后均能按原范围恢复。该轮总计 25／26，首个正控计数回落的失败保留。
- C5 整轮复测 05:36:08–05:41:16 为 26／26 通过。无会话与已初始化会话各取一次定义，共两次，合计提供 8 个模式和区域选择。每个选择先验证合法访问一次，A、B 两种模式各含华东与华西；单调计时 300981–306091ms 后，原选择 8 次均返回 scope_expired，没有业务行或核对块，出站合计 0 次。分别读回新选择后原身份、原范围恢复，8 次恢复各有一个独立上游请求，整轮合计 16 次业务请求、0 次写入。
- C5 这两轮等待区间部分重叠。每个实际调用均独立核对调用前后的 QA 差值，计数窗口依次为两轮正控、第一轮过期与恢复、第二轮过期与恢复。角色与同名验证在两轮正控之间完成，不与任何过期重放同时发包。

## compatibility-1798349743977.json

角色原值与复原比对为 true，授权摘要一致为 true。

| 场景 | 会话 | 结论 | 结果 | 耗时 ms | 出站 |
|---|---|---|---|---|---|
| 04-original-catalog | initialized | PASS | 2 / 2 / 1 | 239 | 0 |
| 04-same-name-pages | initialized | PASS | 2 / 2 / 2 | 459 | 0 |
| 04-same-name-results | initialized | PASS | — | 160 | 2 |
| 04-restore-cursor | initialized | PASS | 2 / 2 / 1 | 132 | 0 |
| 04-restored-allowed | initialized | PASS | — | 43 | 1 |
| 04-no-grant-apiold | initialized | PASS | tool_forbidden / tool_forbidden / tool_forbidden | 50 | 0 |
| 04-no-grant-apinone | initialized | PASS | tool_forbidden / tool_forbidden / tool_forbidden | 48 | 0 |
| 14-initialize-apiold_default | initialized | PASS | data_catalog_list, data_query_run, data_schema_get, data_session_begin, data_session_continue | 3254 | 0 |
| 14-initialize-apiold_legacy | initialized | PASS | lucy_begin_question, lucy_catalog, lucy_continue_question, lucy_query, lucy_read_source | 1061 | 0 |
| 14-initialize-apieast_default | initialized | PASS | data_api_run, data_catalog_list, data_query_run, data_schema_get, data_session_begin, data_session_continue | 1673 | 0 |
| 14-initialize-apieast_legacy | initialized | PASS | lucy_begin_question, lucy_catalog, lucy_continue_question, lucy_query, lucy_read_source | 1291 | 0 |
| 14-r1-prerequisites | initialized | BLOCKED | lucy_begin_question, lucy_catalog, lucy_continue_question, lucy_query, lucy_read_source | 185 | 0 |
| 14-deny-default-0-lucy_query | initialized | PASS | unknown_or_forbidden_connection | 139 | 0 |
| 14-deny-default-1-lucy_read_source | initialized | PASS | source_not_found | 113 | 0 |
| 14-deny-default-2-lucy_read_source | initialized | PASS | invalid_arguments | 44 | 0 |
| 14-deny-default-3-lucy_freshness | initialized | PASS | tool_forbidden | 29 | 0 |
| 14-deny-default-4-lucy_explain_query | initialized | PASS | tool_forbidden | 49 | 0 |
| 14-deny-default-5-data_query_explain | initialized | PASS | tool_forbidden | 33 | 0 |
| 14-deny-default-6-data_template_run | initialized | PASS | tool_forbidden | 57 | 0 |
| 14-deny-default-7-lucy_report_template | initialized | PASS | tool_forbidden | 45 | 0 |
| 14-deny-default-8-data_detail_fetch | initialized | PASS | tool_forbidden | 40 | 0 |
| 14-deny-default-9-lucy_fetch_detail | initialized | PASS | tool_forbidden | 35 | 0 |
| 14-deny-default-10-wiki_get | initialized | PASS | tool_forbidden | 29 | 0 |
| 14-deny-default-11-data_export | initialized | PASS | tool_unclassified | 37 | 0 |
| 14-deny-default-12-data_schema_get | initialized | PASS | source_unavailable | 35 | 0 |
| 14-no-secondary-route-default-resources/list | initialized | PASS | — | 44 | 0 |
| 14-no-secondary-route-default-prompts/list | initialized | PASS | — | 34 | 0 |
| 14-protocol-profile-switch-default | initialized | PASS | — | 32 | 0 |
| 14-deny-legacy-0-lucy_query | initialized | PASS | unknown_or_forbidden_connection | 266 | 0 |
| 14-deny-legacy-1-lucy_read_source | initialized | PASS | source_not_found | 88 | 0 |
| 14-deny-legacy-2-lucy_read_source | initialized | PASS | invalid_arguments | 43 | 0 |
| 14-deny-legacy-3-lucy_freshness | initialized | PASS | tool_forbidden | 22 | 0 |
| 14-deny-legacy-4-lucy_explain_query | initialized | PASS | tool_forbidden | 36 | 0 |
| 14-deny-legacy-5-data_query_explain | initialized | PASS | tool_forbidden | 31 | 0 |
| 14-deny-legacy-6-data_template_run | initialized | PASS | tool_forbidden | 25 | 0 |
| 14-deny-legacy-7-lucy_report_template | initialized | PASS | tool_forbidden | 30 | 0 |
| 14-deny-legacy-8-data_detail_fetch | initialized | PASS | tool_forbidden | 30 | 0 |
| 14-deny-legacy-9-lucy_fetch_detail | initialized | PASS | tool_forbidden | 40 | 0 |
| 14-deny-legacy-10-wiki_get | initialized | PASS | tool_forbidden | 20 | 0 |
| 14-deny-legacy-11-data_export | initialized | PASS | tool_unclassified | 19 | 0 |
| 14-deny-legacy-12-data_schema_get | initialized | PASS | invalid_arguments | 21 | 0 |
| 14-deny-legacy-13-data_api_run | initialized | PASS | tool_forbidden | 37 | 0 |
| 14-deny-legacy-14-data_schema_get | initialized | PASS | source_not_found | 57 | 0 |
| 14-deny-legacy-15-data_query_run | initialized | PASS | unknown_or_forbidden_connection | 57 | 0 |
| 14-no-secondary-route-legacy-resources/list | initialized | PASS | — | 25 | 0 |
| 14-no-secondary-route-legacy-prompts/list | initialized | PASS | — | 19 | 0 |
| 14-protocol-profile-switch-legacy | initialized | PASS | — | 14 | 0 |
| 14-new-default-positive | initialized | PASS | — | 175 | 1 |

## expiry-1798349768787.json


| 场景 | 会话 | 结论 | 结果 | 耗时 ms | 出站 |
|---|---|---|---|---|---|
| issue | none | PASS | — | 127 | 0 |
| issue | initialized | PASS | — | 141 | 0 |
| positive_A_华东 | none | PASS | — | 465 | 1 |
| positive_A_华西 | none | PASS | — | 327 | 1 |
| positive_B_华东 | none | PASS | — | 340 | 1 |
| positive_B_华西 | none | PASS | — | 518 | 1 |
| positive_A_华东 | initialized | PASS | — | 552 | 1 |
| positive_A_华西 | initialized | PASS | — | 807 | 1 |
| positive_B_华东 | initialized | PASS | — | 640 | 1 |
| positive_B_华西 | initialized | PASS | — | 576 | 1 |
| expired_A_华东 | none | PASS | scope_expired 300981ms | 391 | 0 |
| recover_A_华东 | none | PASS | — | 552 | 1 |
| expired_A_华西 | none | PASS | scope_expired 301920ms | 311 | 0 |
| recover_A_华西 | none | PASS | — | 454 | 1 |
| expired_B_华东 | none | PASS | scope_expired 302677ms | 324 | 0 |
| recover_B_华东 | none | PASS | — | 384 | 1 |
| expired_B_华西 | none | PASS | scope_expired 303385ms | 334 | 0 |
| recover_B_华西 | none | PASS | — | 428 | 1 |
| expired_A_华东 | initialized | PASS | scope_expired 303993ms | 328 | 0 |
| recover_A_华东 | initialized | PASS | — | 394 | 1 |
| expired_A_华西 | initialized | PASS | scope_expired 304720ms | 289 | 0 |
| recover_A_华西 | initialized | PASS | — | 423 | 1 |
| expired_B_华东 | initialized | PASS | scope_expired 305431ms | 286 | 0 |
| recover_B_华东 | initialized | PASS | — | 373 | 1 |
| expired_B_华西 | initialized | PASS | scope_expired 306091ms | 297 | 0 |
| recover_B_华西 | initialized | PASS | — | 525 | 1 |
