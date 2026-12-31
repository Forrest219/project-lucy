# B1-a 实名链接分享与撤回 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v0.4 |
| 日期 / 基线 | 2027-01-01 · 文档 17867c5e7 · 运行接点 1d3c45955，已对照 origin/main @ eb23bda1e 的治理差异 |
| 稳定 ID | [REQ-0378](../backlog/entries/REQ-0378-named-sharing.md)（母蓝图 [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md)）· [实施计划](../plans/lucy-20261231-named-sharing-plan.md) |
| 阶段 | S1 |
| 状态 | S1｜v0.4 草案，B1-a 依赖静态 M1，实名分享独立验收。终稿未确权，未获开发授权 |
| 授权边界 | 2027-01-01 委托人确认静态 A1 独立交付、交互增强另行入池。仅修订文档，未获 S2 确权、开发、导航调整、产品 UAT 或发布授权。见[范围复核](../reviews/2027-01-01-req0373-static-scope-review.md) |
| 目标版本 | —（最早候选窗口 v0.52，不入当前列车核心分母） |
| 台账号 | 无 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md) · [应用托管路线图](../roadmap/lucy-20261230-agent-app-hosting-roadmap.md) · [产品与架构决策](../design/design-2026-12-30-agent-app-hosting-decisions.md) · [核心技术合同](../design/design-2027-01-01-app-hosting-core-contracts.md) |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · AUTH-09 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 · ADJ-005 · ADJ-019 · ADJ-020 · ADJ-021 · ADJ-022 · ADJ-023 · ADJ-024 · ADJ-025 · ADJ-026 · ADJ-027 · ADJ-028 · ADJ-029 · ADJ-030 · ADJ-031 · ADJ-032 · ADJ-034 · ADJ-035 |
| 设计章节 | [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [状态模式](../../webui/docs/design-system/16-patterns-states.md) · [新页蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [合规模板](../../webui/docs/design-system/30-pr-compliance-template.md) |
| 夹具档／复用 | lean（复用隔离命名卷，企业级最低 2C/4Gi 资源基线；负载前、中、后纯 MCP 对照） |

## 产品取舍

- 任务：[LUS-005 US-03、09～11，R2、R10、R11](../stories/LUS-005-agent-app-hosting.md#demo)。分析师把固定报告交给实名同事，关掉 Agent 后同事仍能使用，误发能撤回。
- 取舍：遵守 ADJ-034、035。先验证 B1-a 单人逐次审批。[B1-b](../backlog/entries/REQ-0387-enterprise-sharing-governance.md) 独立入池。现有走查与合成模型无法证明真人复访、独立身份或在读停显，须补证。失败保留 [A1](lucy-20261231-html-snapshot-hosting-mvp-spec.md) 与纯 MCP。
- 可验证结果：同一链接在批准前拒绝、批准后可用、撤回后停显。另一名独立获批者继续使用。见[用例](../qa/uat/suites/req0378-named-sharing/cases.md)。

<a id="lite"></a>
## M2 · 静态 M1 后向一位同事演示

[Lite 清单](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite)与[共用约束](../design/design-2027-01-01-app-hosting-core-contracts.md#lite)限定静态 M1 的交接。M2 只选 B 作为获批人，沿用 A 已确认的一份无脚本报告与原链接。O 只治理，C 名单外，E 范围不足，R 保留纯问数。D 留在完整回归。

| 项 | 用户可见结果 | 当前产品证据 |
|---|---|---|
| L07 | B 独立登录，未批时不能看，A 仍可自用 | 真实登录和拒绝 NOT RUN |
| L08 | A 申请，独立 O 核准后 B 在另一设备看到同一份内容。C 即使拿到链接也看不到，E 不满足整份范围 | 真实申请、审批与交付 NOT RUN |
| L09 | A 撤回，B 立即停发、在线前台最迟 30 秒停显，重登仍无权。A 和 R 保持可用 | 产品撤回、在途阻断与停显 NOT RUN |

合成会话、授权模型、前台回放与 SQLite 联验只支持设计评估。通过 Lite 局部验证不能替代 M1、完整 M2、正式验收或开发授权。若整份资格、三方独立性或撤回无法证明，保持分享关闭。

## 闭口层级

- 层级：功能合同
- 本条承诺：对一份有效固定快照分发、独立登录、复访、撤回、恢复与审计。按两个阶段记录结果。
- 本条出口：SC-01～SC-14、E1～E27，逐人申请、核准、独立使用和撤回均可单独验收。供 [Demo M2](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md) 引用。A1 公共合同冻结后可独立终审，实施须先过 M1 并另获 S3。M2 追加 L07～09、复核 L10，不依赖 A3。
- 不在本条出口：[REQ-0387 B1-b](../backlog/entries/REQ-0387-enterprise-sharing-governance.md) 的组织范围、批量名单、委托、通知与企业身份，匿名外链、按人裁剪 B2、改版回退 C1、自动批准、刷新、动态查询、下载、资产中心和业务写回。
- 上线关系：本条收口不表示可上线。

[核心技术合同](../design/design-2027-01-01-app-hosting-core-contracts.md)是本 Spec 的规范性附件。§1 规定人员核验，§4 明确同链接身份分流，§5 限定接收授权，§6 复用 A1 的屏障、到期、恢复和容量约束。§2～3 只引用 A1 已核准的不可变结果。

## 1. 谁能把哪份报告交给谁

| 切片 | 用户可完成 | 边界 |
|---|---|---|
| B1-a · 完整合同 | Owner 预配本地查看账号和上限。作者逐次选一人、申请、查进度、复制原链接、取消申请、撤回一人或全部。独立 Owner 批准或拒绝。查看人登录阅读 | 每次一人，可分别核准 B、D。无名单导入、组织自动展开、通知或新 MCP 写工具。候选开关 `LUCY_APP_SHARING_ENABLED=false`，单独关闭不终止 A1 |

### 1.1 身份和上限（S1 候选设计）

- A 用 A1 本人会话，只管理当前绑定下本人 active 报告。Agent 只说明分享意图并引导前往原链接，不能代选、代批、读取名单或持有浏览器会话。个人确认不会创建申请。
- B1-a 由具有当前治理权的 Owner（O）审批，审批人须与作者、收件人分离，无法排除同人时不受理。通过角色详情核实身份、预配本地 viewer_uid、启停或重置、配置策略、审批与紧急撤回。只看脱敏对象号、业务范围、来源分类、依赖摘要、覆盖、收件人及影响，无正文权限。
- B、D 分别使用独立不可重用 UID。预配后本人通过受控渠道取得单次激活码，15 分钟内设置独立登录凭据。只存校验摘要，限次、原子消费，重置时废止旧码与会话。查看会话独立命名，HttpOnly、Secure、SameSite=Lax，空闲 8 小时、绝对 12 小时，心跳不续登录。注销只撤本会话，停用或身份重建废止对应授权。禁止共享账号、按姓名或邮箱自动绑定。
- O 明示允许的发布人、来源与行列范围、可选实名集合、每份报告人数上限和有效期上限。空配置拒绝。B1-a 由 O 逐人配置可接收数据范围，不给查询权。单一完整有效策略分支须能证明该人覆盖所有模块、隐藏列行、派生输入、两期与分类全量，且报告为已批准的 static_html_v1，另核作者当前来源、分享许可和 A1 §4.3 依据。缺行范围证明、混源、拼角色、按页面筛选推定许可均拒绝。上限检查含已生效的其他收件人。缩小上限前明确保留集合，无法确定则冻结相关分享。

同一实例、同一报告按已核验的 `person_ref` 去重。不同 viewer_uid 指向同一人时，在报告写锁内先排除已到期项，再检查待批和有效授权。同人已有待批或有效授权即拒绝重复申请，批准时按有效人数计席，每人至多一席。读权仅属于获批 UID 和代次，另一账号不得继承。更换账号先终止旧关系，重新核实、申请和审批。

### 1.2 生效与撤权

申请固定实例、报告号、状态版本、作者绑定代次、快照与内容及依赖摘要、来源水位、策略版本、收件 UID 与代次、有效截止、申请人及审批权限范围，服务端生成申请号与摘要。申请冻结 A、收件人的人员映射版本。审批时重验二者及 O 的独立性，随决定保存 O 的人员映射版本、审批资格版本及核验时刻。发现同人冲突或核验依据被撤销时冻结相关授权。单纯岗位交接不追溯废止原合法审批。申请最久 24 小时，授权不超过批准截止与上限中较早者。审批必须展示完整范围、收件人、有效期及影响。批准时重读全部依据、核对审批者及版本，任一差异使候选失效。已生效的其他人按自身依据重验，单纯新增申请不使其失效。

- pending → approved / rejected / cancelled / expired。批准原子产生唯一 active 授权。授权 active 到期转 expired，撤回或资格丧失转 revoked，绝不原地恢复。扩名单须新申请。新报告另批，未来 C1 变更或回退须重新核准。无自动批准。
- 作者或 O 可缩权，不需审批。逐人撤回同时取消该人待批请求并推进该人代次，全部取消推进整份分享代次。撤销期间在途批准不可恢复旧权。仅撤分享不删除作者快照。停用 B1-a 废止旧分享代次，仍须处理停显和清理。
- A1 停止、删除、解绑或来源失权按血缘阻断全部受影响对象。授权收窄先建立持久拒绝屏障，首字节和后续块均验权，处理在途发送后才能确认。撤权生效起无新输出。审计故障不可阻止止损。撤权时刻以权威生效为准，不从收到通知起算。
- 沿用 A1 §4.2 的可信外层、离线资源、单向隔离与 10 秒异常卸载。在线前台最迟 30 秒停显，明确拒绝即销毁。断网或超时检测后立即遮挡并警示，距上次成功核权最多 60 秒销毁，且不得越过已知到期。切页、休眠及后退缓存恢复前先隐藏再验权。迟到响应不续旧代次。已交付字节、截图无法追回，审批和撤回时明确提示。

## 2. 接口、并发和恢复

同一 `/apps/:slug` 只定位对象，未登录先选本人或查看人登录，双会话显式选身份，失败不自动切换。回跳限站内原路径。沿用 A1 作者和管理认证，以下为拟新增的精确方法与路径，其他路径不放宽。变更校验来源、CSRF、当前版本和操作号，受控响应 private, no-store。

| 相对 /api 的路径 | 输入与结果 |
|---|---|
| POST reader/auth/activate、login、logout，GET reader/auth/status | 独立查看认证，返回本人状态。限流和统一失败提示 |
| GET reader/apps、reader/apps/:slug/bundle、reader/apps/:slug/lease | 按当前查看人过滤有效列表。正文仅 A1 固定信封、已核验的模板结构、动作清单及可信日期。续期含核验时刻、摘要、会话与授权代次、最晚截止，变化先卸载。无名单或个人接口能力 |
| GET author/apps/:slug/shares，POST author/apps/:slug/shares/actions | 仅本人看可选人及本人申请状态。request、cancel、revoke、revoke_all。按动作提交目标 UID、有效期、代次或预览摘要，撤回按附件 §5 简化，返回操作号、状态、版本 |
| GET admin/roles/:roleId/shares，POST admin/roles/:roleId/shares/actions | O 查影响、策略与候选。预演再确认预配、重置、停用、范围设置、approve、reject、revoke。核准绑定申请号与所见摘要，拒绝返回可修复的原因类别 |

匿名 401。已登录越界与不存在统一 404，无标题、缩略图或对象提示。本人可见的冲突或过期 409，限流 429，权威或必要审计不可用 503 且停止敏感输出。仅 B1-a 不可用时隔离分享故障。按实例、主体及代次、动作、对象和操作号幂等，同参查当前结果，异参冲突，超时用原号重试。已撤销不得以历史回执拿回载荷。

复用 A1 控制库，增加查看身份、接收范围、申请、授权、撤销水位与操作记录。按报告串行校验版本与人数，在同一事务更新状态、唯一授权、回执及审计。与外部权威按版本屏障协调，水位不连续先停发。只引用一份快照，不派生收件人副本。每人撤回清掉对应会话可见缓存，全源失权由 A1 自生效起 10 分钟内清除在线载荷及派生缓存，含无人访问和重启。备份恢复先冻结，核对备份外当前撤销记录及全量权威，无法证明则废弃旧授权。审计记录操作号、匿名化主体与对象、版本、摘要、时刻、原因和结果，禁止正文、原始名单、SQL、凭据。止损记录可持久补写。

### 2.1 验证边界

B1-a 默认关闭，仅在 A1 已启用、可信 HTTPS 地址有效、非 open 模式并完成独立身份预配后开放。不得复用管理会话进入查看接口。账号启用只证明身份，名单上限只限制候选，二者均不授予读权。申请预览与审批分别绑定操作者和所见版本，未批准、已撤销和已过期均不可取正文。满载时沿用 A1 §5 的共享读取配额与独立止损资源，不另开查询或构建通道。

## 核心流程（伪代码）

```text
request = freeze(current_author, active_report, one_allowed_recipient, scope, deadline)
approve(request, owner):
  lock(report)
  require current_distinct_approver and pending and unchanged(request)
  require complete_coverage and current_source and unique_person_seat and capacity and unexpired
  atomically_commit(grant, decision, owner_mapping_version, receipt, audit)
deliver(reader, report, each_chunk):
  require current_session and current_authority and live_grant and matching_snapshot
  recheck_under_send_barrier_or_deny()
withdraw(scope):
  fence_and_persist_new_epoch(scope)
  invalidate_pending_and_active(scope)
  stop_affected_streams_before_ack()
  schedule_cleanup_and_reconcile()
```

## 3. 接收资格与生效判定

[共用合同 §1、4～6](../design/design-2027-01-01-app-hosting-core-contracts.md#acceptance) 是本项的规范性附件。只有身份有效、逐人接收策略覆盖整份内容、同一份不可变报告的实名授权仍有效三项同时成立时才交付。审批不授予查询权限。E 只有杭州资格，即使仅展示分类汇总，也拒绝整份华东报告。A、O、B 须能排除同人，单一 Owner 可在独立于双方时批准，缺合格审批人时保留 A1。

| 决策点 | 必须重验 | 状态与出口 |
|---|---|---|
| 申请 | A 本人、报告 active、对象版本、完整接收范围、期限 | 仅产生 pending，拒绝重复待批或已有有效授权 |
| 决定 | 独立 O 当前 Owner 资格、候选摘要、策略及身份代次、名额 | 同一事务结束申请并至多创建一个有效授权，冲突不替换他人 |
| 使用 | B 当前会话、报告与来源、接收范围、授权与到期时间 | 独立 reader 分支按块核验，权威不明停止，绝不自动改用其他会话 |
| 终止 | 单人、全份或上游失效范围，按各自代次阻断 | 撤销优先，清理可重试，恢复旧状态不能恢复访问 |

## 4. 成功标准

| 编号 | 范围 | 任务 | 可证伪结果 |
|---|---|---|---|
| SC-01 | B1-a | 默认关闭 | 仅关分享时 A1 正常。缺 A1 前提时两者均关闭。原问数保持可用 |
| SC-02 | B1-a | 独立查看身份 | 仅有效本人会话可读，失效立即停显，身份不拼接 |
| SC-03 | B1-a | 逐人申请 | 只有自己的生效件可申请，提交与复制均不授权 |
| SC-04 | B1-a | 整份许可 | 整份覆盖才通过，界面筛选不缩减交付范围，无法证明即拒绝 |
| SC-05 | B1-a | 显式核准 | 仅当前有权的独立审批人可激活，驳回不放行，审批无正文读权 |
| SC-06 | B1-a | 并发与重放 | 至多一次生效，无超额，无旧审批复活，超时可查原结果 |
| SC-07 | B1-a | 同链接使用 | 同一摘要、双期日期、三指标与分类表，无新查询、作者能力或名单泄露 |
| SC-08 | B1-a | 转发无效 | 匿名仅登录，名单外无标题与内容，B 可用 |
| SC-09 | B1-a | 逐人撤回 | B 当即停止新增输出，在线前台逐次不超过 30 秒，D 和 A 正常 |
| SC-10 | B1-a | 弱网与唤醒 | 检测即遮挡和警示，末次成功核验起最多 60 秒销毁，已知更早截止从早，迟到响应不续期，复显先重验 |
| SC-11 | B1-a | 取消分享 | 按影响范围失效，保留作者托管，恢复资格不恢复旧分享 |
| SC-12 | B1-a | 上游终止 | 关联对象全部停发，10 分钟内在线清理，无关合法报告仍可用 |
| SC-13 | B1-a | 故障与恢复 | 无重复生效，失权不复活，证据不足冻结，止损可执行 |
| SC-14 | B1-a | 负载与体验 | 页面可恢复，问数零非预期错误，限流不阻断撤回 |

## 受影响画像

| 画像 | 之前 → 之后及子面 | 最差 | 补偿与验收 |
|---|---|---|---|
| P1 问数方 | 问数面＝，作者从发文件到逐人申请 ↓，同事独立读 ↑ | ↓ | 保留本人及本地路径，资格与实名授权均有效即可独立查看。SC-01、03、07、14 |
| P2 治理方 | 授权面增加预配和逐人审批 ↓，口径面＝ | ↓ | 影响预览、拒绝理由、撤回与审计。SC-04～06、09、13 |
| P3 运维方 | 交付运维面增加身份与恢复 ↓，运行观察面可追溯 ↑ | ↓ | 默认关闭、分支冻结、重放与隔离。SC-01、12～14 |
| P4 管理层 | 业务结果面从依赖作者到独立复访 ↑，口径质量面＝ | ＝ | 可信日期、覆盖与转发拒绝。SC-07～10 |

§4.4 产品级复核（设计预判）　P3 交付运维面触发。禁用分享后 A1 仍可用，纯 MCP 无需查看账号。若合法问数退化、查看要求管理员或身份故障扩散至无关主体，退回重评。

## 导航 IA

沿用 A1 拟建直达页与现有角色详情，在页内操作区分步完成。一级分组、二级菜单和分页 Tab 不变，若需调整另行独立确认。

## 交互合同

- 路由：新路由：/apps、新路由：/apps/:slug、/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：让指定的人看到获准的报告，并能停止其访问。
- 状态：首访：选择身份；空：尚无分享；加载：不绘制旧值；错误：拒绝或重试；0 条：筛选无结果；成功：显示当前可用动作；部分：弱网或暂未核验
- 主动作：每个上下文一个 primary，按状态为登录、申请、批准或打开，不做改版或数据刷新。
- 决定信息：当前身份、接收范围、截止、日期、覆盖与撤回影响
- 术语：本条新增实名分享、待批准、已撤回
- 台账：无新台账
- 状态维度：分享授权、数据完整性、网络与会话分列，同一状态维度不得互相否定

## 元素清单

- E1｜/apps｜首访｜收件列表｜选择身份登录
- E2｜/apps｜空｜收件列表｜暂无获批报告
- E3｜/apps｜加载｜收件列表｜加载时不复用前人列表
- E4｜/apps｜错误｜收件列表｜登录失效可重新登录
- E5｜/apps｜0 条｜收件列表｜筛选无结果可清空
- E6｜/apps｜成功｜收件列表｜只列当前有效项
- E7｜/apps｜部分｜收件列表｜核验中遮挡内容
- E8｜/apps｜主动作｜收件列表｜打开报告
- E9｜/apps｜决定信息｜收件列表｜当前身份、截止与业务日
- E10｜/apps/:slug｜首访｜报告和分享｜原链接独立登录
- E11｜/apps/:slug｜空｜报告和分享｜作者尚未分享
- E12｜/apps/:slug｜加载｜报告和分享｜核权前遮挡
- E13｜/apps/:slug｜错误｜报告和分享｜拒绝不泄露标题
- E14｜/apps/:slug｜0 条｜报告和分享｜无可选人说明申请途径
- E15｜/apps/:slug｜成功｜报告和分享｜读者只读，作者管理名单
- E16｜/apps/:slug｜部分｜报告和分享｜断网警示和停显倒计时
- E17｜/apps/:slug｜主动作｜报告和分享｜作者申请或二次确认撤回，读者只读
- E18｜/apps/:slug｜决定信息｜报告和分享｜范围、日期、截止和影响
- E19｜/admin/roles/:roleId｜首访｜接收权限｜核验治理权限
- E20｜/admin/roles/:roleId｜空｜接收权限｜未预配不放行
- E21｜/admin/roles/:roleId｜加载｜接收权限｜审批时锁定重复操作
- E22｜/admin/roles/:roleId｜错误｜接收权限｜冲突后重看候选
- E23｜/admin/roles/:roleId｜0 条｜接收权限｜筛选无待批项
- E24｜/admin/roles/:roleId｜成功｜接收权限｜展示批准回执
- E25｜/admin/roles/:roleId｜部分｜接收权限｜缺证据禁止批准
- E26｜/admin/roles/:roleId｜主动作｜接收权限｜按步骤保存或确认审批
- E27｜/admin/roles/:roleId｜决定信息｜接收权限｜收件人、整份范围、期限与上限

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

收件列表用 PageHeader、DataGrid、RowMoreMenu。可信页用 AsyncRegion 分开标注业务与核权状态。撤回、禁用和逐人确认经 ConfirmDialog 展示影响与不可逆性。

### Exceptions (If Any)

无平台组件例外。内容隔离区与外层状态栏分离，外层遵循设计系统。

### Follow-up Needed

S2 前复核六问，S3 后执行设计系统 lint，按 Plan 验证 E1～E27。

## Terminology Compliance

This feature follows [Lucy terminology](../../webui/docs/00-product-terminology-standard.md).

New terms: 实名分享（批准指定账号接收整份报告）、待批准（尚无读权）、已撤回（不能再打开）。专业术语、对象名和标识节点加 `translate="no"`。
