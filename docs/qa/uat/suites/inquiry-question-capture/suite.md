# UAT-SUITE-INQUIRY-QUESTION-CAPTURE — 问询原文与追问采集

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-INQUIRY-QUESTION-CAPTURE` |
| 总账 | REQ-0218 |
| 合同版本 | Spec／Plan v1.4 开发交接修订；0.43 执行已确权原 SC-01–12；0.45 P1-B SC-13–15 排除；阶段仍 S4、待 UAT |
| 关联 | [Spec](../../../../specs/lucy-20261209-inquiry-question-capture-spec.md) · [Plan](../../../../plans/lucy-20261209-inquiry-question-capture-plan.md) · [正文](../../../../backlog/entries/REQ-0218-inquiry-question-capture.md) |
| 环境 | 隔离本机 Docker（独立 compose 项目与卷，不触碰 demo 数据卷）；真实 Public MCP Proxy（以本次容器端口为准）；纯 MCP 脚本＋固定的本机真实宿主；不要求浏览器 |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict` |
| MIP | 关联（[suite-faces](../../suite-faces.json)）：SC-11 主张工具级 p95；跑次须链接 [UAT-MIP](../mcp-inquiry-performance/suite.md) `optimization-ab` 跑次及其旁登记的产品专项工具测程（改前与候选两侧），口径见 Plan「性能对比口径」 |
| 结果 | **BLOCKED**（2026-12-18 第二轮隔离栈执行：IQC-R0 与 IQC-03 live PASS，其余 11 项 BLOCKED（缺夹具/基线），[第二轮报告](runs/2026-12-18-lucy-iqc-v043-second-round/report.md)；首轮全 13 项 BLOCKED，[首轮报告](runs/2026-12-18-lucy-iqc-v043-first-round/report.md)；S4｜v1.2 终稿已确权；开发授权已获得；实现已合入 lucy-v0.41（5e1cc4f8），待 UAT。2026-12-12 委托人计划迁入 v0.43.0。2026-12-18 Q3–Q6 裁决：测试基建一次性批量授权、候选统一 v0.43.0 @ f55b9b68 真实镜像 digest `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`（改前 Base `954e7d14` `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`，见[Q5 镜像冻结记录](../../../../reviews/2026-12-18-req0218-req0220-image-freeze.md)）、夹具 lean 档、IQC-12 真实宿主固定 mcode cli 0.8.8（同宿主同模型，先适配 host.invocation 与日志解析）。两轮执行均仅得 BLOCKED（第二轮 2 PASS／11 BLOCKED）；≠ 功能合同收口；≠ 可上线） |

## 版本列车计划（2026-12-12）

委托人计划将本套件对应的未完成范围由 v0.45.0 迁入 v0.43.0；原合同、开发授权与验收判据继续有效。本次登记只同步目标列车与 S4 阶段镜像，不改变 NOT RUN，不新增功能／导航授权。v0.42.0 范围尚未定稿，不据此主张随 0.42 交付。

## 0.43 严格执行出口

- 结果槽：`IQC-v043`＝BLOCKED（2026-12-18 第二轮隔离栈执行：live driver 已接入，IQC-R0 与 IQC-03 live PASS，其余 11 项 BLOCKED（缺夹具/基线/故障点），见[第二轮报告](runs/2026-12-18-lucy-iqc-v043-second-round/report.md)；首轮全 13 项 BLOCKED，见[首轮报告](runs/2026-12-18-lucy-iqc-v043-first-round/report.md)；未通过）。必做 IQC-R0、IQC-01–12，含 Spec v1.4 对旧 SC-10 的类别水位并发断言；旧实现、单测和 0.45 后继差集均不代填结果。
- 执行、夹具与证据结构见 [fixtures.md](fixtures.md)，统筹与版本冻结见 [开发交接 Plan](../../../../plans/lucy-20261212-trace-development-handoff-plan.md)。新增 runner/seed 是待交付工作，不是已有工具。
- 同候选必做子项任一 FAIL/BLOCKED/SKIPPED/NOT RUN，IQC-v043 不得 PASS；MIP 关联和真实宿主证据缺失同样不能通过。

## 夹具与执行前置

开发授权获得后在隔离本机 Docker 构造。标「基建」的夹具需隔离测试基建授权（Plan 开工前置第 5 条）；2026-12-18 已按 Q3 一次性批量授权 REQ-0218＋REQ-0220 清单（仅隔离 compose 项目／卷、故障默认关闭并有合法查询正控、结束 `down` 保卷）。以下均为必做夹具；缺任一项，依赖它的用例记 BLOCKED，整套不得 PASS。Token 只存本机私有位置，跑次中只写 Token 标签。

| 代号 | 定义与独立 oracle | 缺失时 |
|---|---|---|
| ID-A | 口径参与度 `active` 的问数身份；保存改前同一 begin 请求的口径绑定结果与问询预算状态作 oracle | IQC-01、IQC-02 BLOCKED |
| ID-I | 口径参与度 `inactive` 的问数身份，`workloadClass=interactive` | 整套 BLOCKED |
| ID-U | 口径参与度 `unknown` 的问数身份（按口径绑定配置构造无法解析的状态） | IQC-01 中该类 BLOCKED |
| ID-B | 仅浏览身份（只见 `lucy_catalog`、`wiki_search`） | IQC-01 中该类 BLOCKED |
| ID-D | `inactive` 问数身份，begin 被全局禁用（全局 `deny_tools`）；另备同一身份在策略降级、Agent 停用两种状态下的切换方式 | IQC-01 中该类 BLOCKED |
| ID-AD | `active` 问数身份，begin 被全局禁用 | IQC-01 中该类 BLOCKED |
| ID-N | 查无 Agent 的令牌（令牌有效、未绑定 Agent） | IQC-01 中该类 BLOCKED |
| ID-F | 参与度翻转：作用域先由 `active` 身份经真正 begin 开窗，再把参与度改为 `inactive`；改前镜像上同一序列的 begin 结果与停止提示作 oracle | IQC-01 中该类 BLOCKED |
| ID-G | 集成身份：`workloadClass=integration` | IQC-08、IQC-10 BLOCKED |
| ID-P | 满足评测标记规则的探针来源（Token 评测标记＋来源／参数特征） | IQC-10 BLOCKED |
| Q | 原文样本：中文、换行、多个连续空格、双引号、反斜杠；仅空白或 NFC 差异的同文本对；8,000 与 8,001 码点；合成 `sk-uat-` 令牌、`Bearer`、`password=` 与嵌套 JSON 凭据；合成邮箱与手机号。期望存储值、截断长度与清洗命中次数由脚本按 Spec D12 独立计算 | IQC-03、IQC-09 BLOCKED |
| U | 上游观测（基建）：隔离栈记录 Lucy 发往 KTX 的请求体；比对前去掉 JSON-RPC `id` 并做规范 JSON | IQC-04 BLOCKED |
| R | 行权限夹具：预置一条行权限规则与期望可见行集合 | IQC-04 BLOCKED |
| B | 问询预算夹具：已知阈值；可预先消耗到距阈值 3 次；`stable` 与 `legacy` 作用域各一套；自动逃生可开关；续窗凭证在改前镜像上于同一卷取得，升级后使用。另备两种 `inactive` 耗尽状态：B1 尚有续查额度（下一步为 `continue`），B2 续查额度已用完（下一步为 `new_question`，带返回的凭证） | IQC-05 BLOCKED |
| S | 会话夹具：同身份两个 MCP 会话、另一身份一个会话、无会话 ID 的请求客户端、已过期与已删除的 `lucy_rec_` 键、只伪造 `x-lucy-session-id` 的请求；可让 Proxy 重启后分别「沿用原会话 ID」与「重新 `initialize`」的客户端 | IQC-06、IQC-07 BLOCKED |
| K | 会话键与预算故障（部分基建）：同时带不同 `x-lucy-session-id` 与 `mcp-session-id` 的客户端，先由 `active` 身份按前者开窗；`legacy` 作用域实例；问询预算整体关闭（`LUCY_QUESTION_BUDGET=off`）的实例；预算状态读取失败故障点；`active` begin 问询行插入失败故障点 | IQC-01、IQC-02 对应项 BLOCKED |
| J | 选表旅程文件读取：从隔离卷直接读取 begin 写入的旅程 JSON；隐私开关打开与关闭两个隔离实例；一组触发选表歧义闸门的后续调用，记录开关打开时的闸门判定作 oracle；一条在第 8,001 码点之后含来源名的原文；可重启 Proxy；旅程 `question_written_at` 与 `updatedAt` 可回填 | IQC-02、IQC-09 中旅程部分 BLOCKED |
| H | 固定的本机真实宿主与配置（2026-12-18 Q4 固定 mcode cli 0.8.8；宿主名称、版本、模型写入跑次），已加载更新后的 instructions，可导出工具调用日志；`active` 与 `inactive` 身份各一个；改前镜像上同一任务的每题工具调用次数作基线 | IQC-12 BLOCKED |
| T | 时间列回填：隔离审计库中把问询行与关联行回填到 364 与 366 天前，并能触发 REQ-0219 清理（基建：手动触发） | IQC-09 末项 BLOCKED |
| M | 产品专项工具测程 runner（基建）与改前测程（改前镜像 digest、环境指纹、原始样本） | IQC-11 性能部分 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| IQC-R0 | 前置 | 记录镜像 ID、gitSha、KTX 版本、MCP 地址、各身份标签、`workloadClass` 与口径参与度；Docker healthy 且 health 数据真实 ready |
| IQC-01 | SC-01 | 各身份的 `tools/list` 与 begin 结果符合 Spec §2.1 矩阵各行；ID-I 调用 begin 成功并新增 1 行（来源 `reported`、`capture_path=begin`），预算状态五项与调用前逐项相等，无口径绑定；ID-D 看不到 begin、调用返回原拒绝原因且问数照常，切到策略降级与 Agent 停用时 begin 返回原拒绝原因；ID-AD 与 ID-U 结果与改前一致；ID-A 结果与 oracle 一致；仅登记 begin 缺 `intentSummary` 返回现有参数错误；ID-N 调用 begin 仍返回 `tool_forbidden` 且不登记；ID-F 的 begin 与停止提示与 oracle 逐项一致；K：按 `x-lucy-session-id` 开窗的作用域上 begin 仍走现有路径；`legacy` 实例同一组断言；预算状态读取失败时不列出仅登记 begin，参数路径照常成交；K：预算整体关闭的实例上 ID-I 仍列出并可调用仅登记 begin，同时开启预算状态读取故障点也不影响 |
| IQC-02 | SC-02 | ID-I 不调 begin，首个 `lucy_query` 带 `question`：新增 1 行（`capture_path=param`）；该调用与随后 3 次不带 `question` 的调用都挂到这一行；调用流水摘要、拒绝指纹、查询审计、容器日志、`trace_events` 与证据包中检索 `question`／`followUp` 键与 Q 特征串为 0 命中；ID-A 的 begin 原文写入问询行（`capture_path=begin`），上述位置之外只在 J 读出的旅程文件中出现，且已清洗、截断；口径绑定结果与 oracle 一致；ID-A 的 begin 原文写在现有路径插入的那一行（不另建行），重发 begin 时执行键、预算代次与问询行数与改前一致；K：`active` begin 插入失败时返回 `persist_failed`，库中无空 `capture_path` 行；同会话连续两次 `active` begin，第二条的前序、前序问询 ID 快照与关系符合 Spec D9 |
| IQC-03 | SC-03 | Q 同文本对未声明时不新增；换文本新增；同文本带 `followUp=true` 新增且为 `follow_up`；同一 JSON-RPC 请求 ID 重发不新增；A 新增→同文本 B 归并到 A→不同文本 C→重发 B，B 仍返回 A；同一请求 ID 用于不同内容按新请求处理；未声明新文本为 `unspecified` 且 `prev_inquiry_id` 正确；会话首条为 `new`；把当前问询最后活动回填到 31 分钟前后，同文本新增 |
| IQC-04 | SC-04 | 同参数带与不带新参数各跑一次：U 规范化后的上游参数相等；返回数据部分相等；结果行集合与 R 期望一致；`question` 写入无权表名、字段名与其他来源名时，选表、ACL、行权限与 `sourceSelection` 不变 |
| IQC-05 | SC-05 | B，先关自动逃生：只换 `question` 调用 3 次后第 3 次照常 `question_budget_exhausted`；ID-I 连续 begin 5 次，预算状态不变，停止提示的下一步与改前快照一致；改前取得的续窗凭证仍可用；B1 停止提示的下一步为 `lucy_continue_question`（`continue`），B2 为 `lucy_continue_question`（`new_question`，带返回凭证），均不是 begin，各自照提示声明后重试数据工具成交并核对预算状态。再开自动逃生重跑。两种作用域各一遍，问询预算既有回归全绿（引用跑次） |
| IQC-06 | SC-06 | S：携带他人 `lucy_` 或 `lucy_rec_` 关联键（跨身份、跨会话、无会话 ID、已过期、已删除）均不挂到他人问询、读不到他人原文，分别记 `conflict` 或 `session_missing`；只伪造 `x-lucy-session-id` 同样不挂；同身份同会话合法关联键照常；被拒归属的调用照常执行，预算行为与改前一致 |
| IQC-07 | SC-07 | 5 个并发同会话同文本未声明请求只生成 1 条；2 个并发不同文本各 1 条且前序无交叉；重启 Proxy 后：沿用原会话 ID 且被接受时同文本仍归原问询，重新 `initialize` 时同文本新开且无前序（跑次记录实际发生哪种）；问询创建满 24 小时（回填时间列）后不带 `question` 的调用不再归到该问询；无会话 ID 的两次同文本各成一条并标 `session_missing` |
| IQC-08 | SC-08 | ID-I、ID-G 不传原文跑一组查数：全部成功，返回与改前一致，无新增错误或警告；问询种类判定与用量指标接口返回值与改前镜像在同一夹具上一致 |
| IQC-09 | SC-09 | Q 存储值逐字等于脚本期望（换行与连续空格保留）；经 begin 与经主工具参数分别用原始 MCP 请求提交 8,001 码点原文，调用都成功，均保存前 8,000 码点并记截断与原始长度；清洗命中次数一致；邮箱与手机号原样；隐私开关关闭实例不写原文与比较键、只记长度。J：关闭态旅程文件无原话、其规范化形式与凭据；打开态旅程只含清洗截断后的值；同进程内两态闸门判定与 oracle 相同；第 8,001 码点之后的来源名两态都不命中；重启后闸门只用意图摘要；回填 `question_written_at` 满 365 天后 `question` 被移除，期间更新 `updatedAt` 不使其顺延。T 清理后只剩 364 天一批 |
| IQC-10 | SC-10 | 创建时 base 类别持久化，追加 probe 或身份变更不覆盖 base；旧行保持 NULL；列表后追加 probe 的旧水位与刷新按 REQ-0220 ATU-02/03 期望一致。ID-G 调用为 `integration`；ID-P 调用为 `probe`，所在问询升为 `probe`；只改客户端自报名称类别不变；「begin → 普通查询 → 探针查询」、反向顺序、先握手后查询、被拒调用与缓冲超限早退五种序列下，调用级与问询级类别与脚本独立计算一致 |
| IQC-11 | SC-11 | `tools/list` 与改前差异只有 Spec 列明的三项；旧形态脚本（含严格 schema 校验客户端）全部成功；M 按 Plan 口径：`tools/list`、`lucy_query` p95 不劣于改前 5%，仅登记 begin p95 ≤ 100 ms |
| IQC-12 | SC-12 | H 完成「提问→追问」：H 工具调用日志中出现原文时，两条原文落库、第二条关系为 `follow_up` 或 `unspecified`、数据调用全部归属；`active` 身份走 begin 采集，口径绑定与预算开题照旧成交；`inactive` 身份 3 次尝试内至少一次走参数路径且每题工具调用次数相对 H 基线差值为 0，否则记 FAIL；`inactive` 预算硬停时按 `next_step` 逃生后成交；跑次记录采集路径与差值；3 次尝试内 H 都未传原文记 FAIL，并另报纯 MCP 子集结果 |

## 执行与 oracle

1. 先 R0，再按 IQC-08、IQC-11 的兼容部分确认旧路径不退化，之后执行其余用例。
2. 期望存储值、上游参数、归属关系与接入类别由脚本按 Spec 规则独立计算，不从被测接口返回值复制。
3. IQC-04 的两次调用在同一会话、同一身份、同一数据快照下背靠背执行；数据快照变化时重跑，不放宽判据。
4. IQC-05 结束后用 begin／continue 重新开预算，证明合法路径仍成交。

## 判定纪律

- 修前基线可记 FAIL（证明缺陷存在）；Code Review 或单测不得写成 PASS。
- IQC-04 任一比对不等即 FAIL，不得以「数据部分一致」降级通过。
- IQC-12 宿主未传原文即 FAIL；宿主缺席或不可用记 BLOCKED，不得改用脚本冒充宿主。
- 基建夹具未获授权或未就绪时，对应用例记 BLOCKED，不得改为可选。
- 任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP。

## 跑次

- 2026-12-18 [首轮隔离栈执行 BLOCKED](runs/2026-12-18-lucy-iqc-v043-first-round/report.md)：候选 `v0.43.0` @ `f55b9b68` 真实镜像 digest、lean 档隔离栈；官方 runner verdict=BLOCKED（IQC-R0 与 IQC-01–12 全 13 项 BLOCKED），不构成验收通过。
- 2026-12-18 [第二轮隔离栈执行 BLOCKED](runs/2026-12-18-lucy-iqc-v043-second-round/report.md)：live seed 真实 provision 10 身份；官方 runner verdict=BLOCKED（exit 2）：IQC-R0 PASS、IQC-03 PASS，其余 11 项 BLOCKED（缺夹具/基线，非执行失败），不构成验收通过。
