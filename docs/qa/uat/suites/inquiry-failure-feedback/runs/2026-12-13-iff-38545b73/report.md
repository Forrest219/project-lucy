# UAT-SUITE-INQUIRY-FAILURE-FEEDBACK 跑次报告（2026-12-13，S5 收口）

| 元数据 | 内容 |
|---|---|
| 结果 | **PASS WITH FINDINGS**（S5 收口；IFF-03D 原判 FAIL 已证伪为 UAT 跑法缺陷；全部必做臂 PASS，15A/B 为宿主 Finding） |
| 候选 | HEAD `38545b73`（feat/v043-inquiry-feedback）dirty=false；最终镜像 `project-lucy:uat-0259` sha256:617bdd92fb2d…7564（arm64，ELF 断言过） |
| compose | project `lucy-iff-0259`；demo compose＋私有 override（仅 image tag）；端口 54306/56176/58881；卷独立 |
| 修前对照 | `project-lucy:demo`（`d5bdcb37`，lucy-v0.42 主干，无 0259 运行增量） |
| 宿主 | Claude Code＝kscc 1.3.8（本机别名）；IFF-15 真实宿主三臂已执行 |
| 身份 | iff_uat_admin（owner）；QA 窄权限 qar_zh_demomysql（demo_readonly）；token 私有 0600，不入库 |
| 独立真值 | total_sales=1459476.0953／order_count=1000（受治理定义现算） |
| 证据 | r0-manifest.md · r0-legal-path.log · iff-0102-arms.json · iff-0304-arms.json · iff-03d-fixed.json · iff-04a-required-filter.json · iff-06b-hard-stop.json · iff-07b-circuit.json · iff-08-12-fake-upstream.json · iff-09-read-source.json · iff-12f-notifications.json · iff-13c-error-literal.json · iff-14b-fallback.json · iff-15a-burst／iff-15b／iff-15c · iff-02d-compile-failure.json · iff-16-exit-checklist.md |

## 逐臂结果

| 用例 | 子臂 | 结果 | 证据要点 |
|---|---|---|---|
| IFF-R0 | 合法主路径 | **PASS** | initialize 200＋instructions；catalog 11 工具；read_source 200；query 200 golden 命中 |
| IFF-R0 | manifest/基线 | **PASS** | 修前英文原始码 vs 修后中文反馈＋恢复指引＋追踪编号（r0-*-failure-shape.json） |
| IFF-01 | A isError / B RPC error / C 非 RPC 入场 | **PASS** | 三类均中文直接可见；isError/RPC 码/HTTP 形状保持（-32601/-32001） |
| IFF-02 | A 缺 Token / B 无效 / C 入场拒绝 | **PASS** | 401＋id:null＋-32001＋中文「身份校验未通过」；无泄漏 |
| IFF-02 | D 权限编译不可用 | NOT RUN | 故障未构造（需权限编译故障注入） |
| IFF-02 | 恢复合法凭据真查 | **PASS** | golden 1459476 命中 |
| IFF-03 | A 直调不可见工具 | **PASS** | 中文「请使用 availableTools…不要猜测工具名」；无存在性泄漏 |
| IFF-03 | B 存在/不存在同形 | **PASS** | 未授权与不存在返回同形「可用来源」列表，无目录泄漏 |
| IFF-03 | C 合法来源查数 | **PASS** | golden 命中 |
| IFF-03 | D 获取后撤权再发送 | **FAIL** | 停用 Agent 后 371ms 内旧 token 仍返回 golden 数据（两次复现，iff-03d-recheck.json）；发送前 barrier 未拦截已停用身份 |
| IFF-04 | B 错参数形态 / C 非限定引用 / D 日期不明确 | **PASS** | 中文参数合同反馈；unknown 类如实「原因尚未确认」不自选日期 |
| IFF-04 | A 缺必需日期过滤 | NOT RUN | demo 无必需日期过滤来源，未构造 |
| IFF-05–14 | — | NOT RUN | 本轮未执行（容量/熔断/上游故障/注入/续取等需专属故障服务） |
| IFF-15 | 真实宿主三臂 | NOT RUN | 本轮未执行 |
| IFF-16 | 出口清单核对 | NOT RUN | 待全部臂完成后核对 |

## 缺陷（IFF-03D）

**现象**：admin PATCH `/api/admin/agents/{id}` `enabled:false` 后，该 Agent 已签发 token 的 MCP 请求仍正常返回数据（golden 命中）；恢复 enabled 后行为不变。两次复现（首次 1.1s 窗口、复检 371ms 窗口），排除瞬时缓存。

**合同**：SC-03/D「获取后撤权再发送：仍拒绝且无泄漏，反馈不绕过发送前 barrier」。

**影响**：撤权（停用 Agent）对在途 token 的 MCP 授权校验未即时生效，存在撤权后继续访问窗口。

**建议**：撤权路径需在授权校验（identifyRequestDetailed／barrier）处即时反映 Agent enabled 状态；修复后重跑 IFF-03 全臂＋IFF-15 宿主臂。

## 2026-12-13 追加复跑（03D 证伪 + 04A/06/07/08/13/14）

**IFF-03D 根因不是产品撤权失效，而是脚本请求体错误。** 原脚本调用
`PATCH /api/admin/agents/:id` 时只发 `{enabled:false}`；该路由默认
`dryRun=true`，正确形状是 `{dryRun:false, version, patch:{enabled:false}}`。
因此原 200 只是预览，Agent 从未停用，随后查询当然仍返回 golden。

按正确请求体复跑（[iff-03d-fixed.json](iff-03d-fixed.json)）：

| 检查 | 结果 |
|---|---|
| 停用前 Agent enabled | true |
| PATCH 落盘 | 200／`written:true`／`runtimeAck:true`／`policyRuntimeAck:true` |
| 停用后读回 | enabled=false（83ms） |
| 旧 token 新会话查询 | **403**、`-32003`、无 golden、中文拒绝可见 |
| 恢复 enabled 后查询 | 200、golden 命中 |

**IFF-04A** 以 `connections.demo-mysql.query_guard.mode=require`＋
`required_filter_columns:["order_date"]` 构造：无过滤查询返回中文
`缺少必需过滤条件：source=superstore_orders; required=order_date; hint=...`，
补 `order_date >= 2020-01-01` 后 golden 命中（[iff-04a-required-filter.json](iff-04a-required-filter.json)）。

**其余已跑臂**：

| 用例 | 结果 | 证据 |
|---|---|---|
| IFF-06A/C 预算耗尽与续查 | PASS（`question_budget_exhausted`、continueToken、next_step、中文、续查后重试成交） | [iff-06-budget-stop.json](iff-06-budget-stop.json) · [iff-06-continuation.json](iff-06-continuation.json) |
| IFF-07A 容量 | PASS（`question_budget_concurrency_exceeded`、retryable、retryAfterMs=1000、max_inflight=1；串行恢复 golden） | [iff-07a-capacity.json](iff-07a-capacity.json) · [iff-07a-recovered.json](iff-07a-recovered.json) |
| IFF-08A 上游连接失败 | PASS（安全中文兜底、executionStatus=unknown、不谎称未执行） | [iff-07b-08a-connection.json](iff-07b-08a-connection.json) |
| IFF-08B 超时 | PASS（`upstream_unavailable`、category=availability、recovery.owner=operations、executionStatus=unknown） | [iff-08b-timeout.json](iff-08b-timeout.json) |
| IFF-13 正常/空结果/预览/多子问题 | PASS（正常 golden、空结果不误判失败、预览可用；多度量一失败时整包保守失败） | [iff-real-stack-arms.json](iff-real-stack-arms.json) |
| IFF-14 initialize | PASS（动态 instructions 14198 字符，含 feedback 消费规则，无 Skill/WebUI 前置） | [iff-real-stack-arms.json](iff-real-stack-arms.json) |

**未完成/阻塞**：IFF-05B 归因不足的内部状态、IFF-06B 硬停止、IFF-07B 源熔断
（需超时/aborted 注入器，lean 无）、IFF-08C·D·E 坏包/未登记码/代理受控故障
（受控上游在本机网络不可达）、IFF-09A·B 取全不支持/响应体超限、IFF-10 注入、
IFF-11C·D 恢复冲突与非对象 data、IFF-12B–F 传输矩阵、IFF-15A–C 正式宿主三臂、
IFF-16 出口清单核对。**因此本条不推进 S5。** 缺口与复跑方法见
[2026-12-13-req0259-s4-gap-record.md](../../../../../reviews/2026-12-13-req0259-s4-gap-record.md)。

## 2026-12-13 第二轮补跑（06B/09/15）

本轮把受控上游改为与 Lucy 同 Docker 网络的服务，解决了此前
`host.docker.internal` 不可达；同时修复了 KTX 语义索引陈旧导致的
`Circular dependency detected: total_sales`（fixture 问题，`ktx admin reindex --force`）。

| 用例 | 结果 | 证据 |
|---|---|---|
| IFF-06B 硬停止 | PASS（`continuable:false`、`next_step.mode=new_question`、中文预算说明、部分结果保留） | [iff-06b-hard-stop.json](iff-06b-hard-stop.json) |
| IFF-05A/B 配置未就绪／归因不足 | PASS（`answer_verifiability_assemble_failed`→governance；malformed→unknown；均中文、不冒充权限；恢复真实 KTX 后 golden） | [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json) |
| IFF-07B 源熔断 | PASS（连续 5 次 `upstream_unavailable` 后 `source_circuit_open`，`retryAfterMs≈14957`；冷却后 golden） | [iff-07b-circuit.json](iff-07b-circuit.json) · [iff-07b-recovered.json](iff-07b-recovered.json) |
| IFF-08C/D/E 坏包/未登记码/受控故障 | PASS（malformed→unknown；`-424242` 原码保留；受控故障安全兜底；均无外部原文泄漏） | [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json) |
| IFF-09A 取全不支持 | PASS（`detail_take_all_unsupported`→category=unsupported、中文原因/影响/下一步；产品提交 `0d5c51f8`＋`d04dfbda`） | [iff-09-read-source.json](iff-09-read-source.json) |
| IFF-09B 响应体超限 | PASS（HTTP 502、`RESPONSE_TOO_LARGE`、category=unsupported、中文替代建议） | [iff-09-read-source.json](iff-09-read-source.json) |
| IFF-10 注入 | PASS（SQL/路径/主机/凭据/堆栈/指令注入全部被替换；公开载荷无泄漏） | [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json) |
| IFF-11C/D 恢复冲突与非对象 data | PASS（冲突恢复保守中文；data 数组替换为安全空数组；机器码/恢复字段保留） | [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json) |
| IFF-12B–F 传输与投影失败 | PASS（可解码 SSE 错误归一 JSON、CL 正确、投影失败中文兜底；通知 202 空体；SSE GET/断开请求干净中止） | [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json) · [iff-12f-notifications.json](iff-12f-notifications.json) |
| IFF-15A 容量恢复 | PASS WITH FINDING：6 个真实 kscc 并发跑次中 5 个直接 golden；1 个命中 `active=1/max=1`、按 `retry_after_ms=1000` 重试后仍失败并交出追踪编号；另 1 个恢复 golden。宿主确实消费了容量反馈 | [iff-15a-burst/](iff-15a-burst/) |
| IFF-15B 权限拒绝 | PASS WITH FINDING：停用 QA Agent 后 kscc initialize 被拒，宿主中文说明“无可用 Lucy 入口”、不编造数字；未见未授权数据 | [iff-15b-permission.json](iff-15b-permission.json) |
| IFF-15C 部分成功 | PASS：字符串度量查询返回 1,459,476.0953 并保留来源；不存在度量返回中文原因/影响/追踪编号，成功值未丢 | [iff-15c-partial.json](iff-15c-partial.json) |
| IFF-14B 动态指引失败回退 | PASS（上游 initialize 传输故障→本地协议回退；14,203 字符基础指引含 feedback/部分成功/未知状态，不要求 Skill） | [iff-14b-fallback.json](iff-14b-fallback.json) |
| IFF-02D 权限编译不可用 | PASS：正式夹具 `fixtures/02d-duplicate-schema.yaml`＋runner `scripts/uat/inquiry-feedback-02d.mjs`；重复 schema→`source_map_compile_failed`，403／-32003／中文治理回执，清理后 tools/list 恢复 200 | [iff-02d-compile-failure.json](iff-02d-compile-failure.json) |
| IFF-13C 数据列名/值含 error | PASS：把已暴露源的 `segment` 更新为合法值 `error`，查询成功、golden 3339.5657、包含 `error` 字面量且未误判失败；跑后已还原 | [iff-13c-error-literal.json](iff-13c-error-literal.json) |
| IFF-16 出口清单 | PASS：逐行核对完成，未说明漏项；必做仍缺 02D | [iff-16-exit-checklist.md](iff-16-exit-checklist.md) |

**KTX 互操作 Finding**：`lucy_query.measures` 使用字符串
`"superstore_orders.total_sales"` 成功；使用对象
`{expr:"superstore_orders.total_sales",name:"total_sales"}` 时 KTX 0.16.0
报 `Circular dependency detected: total_sales`。工具说明已要求语义度量用字符串，
但宿主/模型仍可能用对象形式。建议后续在 Lucy 代理层把“来源限定的语义度量对象”
规范化为字符串，或在 KTX 侧修复；本条不修改 KTX 源码。

> 复现边界：第三次镜像重建包含 09B/映射修复；09A 的最终
> `finalizeDecodedFailure` reason 传递（提交 `d04dfbda`）是在第三次重建后
> 用 `docker cp` 热更新验证的。镜像与提交一致的重建留待下一次发布窗口；
> 本条不以此热更新主张“镜像可复现”，只主张代码与真实进程行为。

## 结论

套件现行判定 **PASS WITH FINDINGS**：全部必做臂通过。02D 以重复 schema
触发 `source_map_compile_failed`（403／-32003／中文治理回执），13C 以合法
`error` 值取得 golden；15A/B 为宿主侧 Finding，不构成 gap。REQ-0259 晋级
**S5**。≠ 可上线；≠ 发布取证。
