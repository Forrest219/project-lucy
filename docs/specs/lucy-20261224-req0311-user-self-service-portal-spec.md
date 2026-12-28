# REQ-0311：面向普通用户的自助工作台（User Portal）Spec

| 字段 | 值 |
| --- | --- |
| 文档类型 | 功能合同 Spec |
| 稳定 ID | `REQ-0311` |
| 版本 | `v0.2` |
| 阶段 | S4.2 |
| 状态 | S4.2｜终稿已确权，开发授权已获得。2026-12-24 隔离 Docker lean UAT **FAIL**（[跑次](../qa/uat/suites/user-self-service-portal/runs/2026-12-24-cursor-req0311-lean-docker/report.md)）：USP-01 绑定审计不可查、USP-15 责任审计无法对账；其余未全量或 BLOCKED；UAT-MIP NOT RUN。≠ 功能合同收口；≠ 可上线 |
| 目标版本 | `v0.46.0` |
| 架构对齐 | AUTH-01 · AUTH-03 · AUTH-07 · AUTH-08 · 治理面 §2 |
| 关联 Backlog | [`REQ-0311`](../backlog/entries/REQ-0311-user-self-service-portal.md) |
| 关联 Plan | [`lucy-20261224-req0311-user-self-service-portal-plan.md`](../plans/lucy-20261224-req0311-user-self-service-portal-plan.md) |
| 关联 UAT | [`UAT-SUITE-USER-SELF-SERVICE-PORTAL`](../qa/uat/suites/user-self-service-portal/suite.md) |
| 确权依据 | 2026-12-24 · [S2 终稿确权与导航独立确认记录](../reviews/2026-12-24-req0311-s2-final-review.md) · [S3 开发授权记录](../reviews/2026-12-24-req0311-s3-auth.md) |
| 最后更新 | 2026-12-24 |
| 独立审阅 | [S1 v0.1 审阅记录](../reviews/2026-12-24-req0311-s1-review.md) · [v0.2 复审](../reviews/2026-12-24-req0311-s1-v02-review.md) |

> **[2026-12-28 投入决定](../backlog/entries/REQ-0311-user-self-service-portal.md#来源与背景)**　Owner 须能通过约定路径追溯操作与凭证。底层有记录只证明事件已写入。先区分账号前提、事件生成与授权读取。 [验证步骤](../qa/uat/suites/user-self-service-portal/cases.md#验证边界)

## 闭口层级

- 层级：功能合同
- 本条承诺：v0.46.0 为预先绑定专属 Agent 的普通用户提供个人凭证、已提交权限及本人调用记录，保留管理员和纯 MCP 路径。
- 本条出口：SC-01–16 有可复核证据，变更、隔离、失败恢复和合法使用同时成立。2026-12-24 已交付候选实现并完成首轮 UAT，测试台 FAIL，待返工复验。
- 不在本条出口：自助注册、OIDC 自动建号、多 Agent 切换、申请授权、模拟登录、跨人日志、独立移动端布局。
- 上线关系：本条收口不表示可上线。

## 1. 使用场景与基线

业务成员经 Owner 预配后，可自行接入 Claude Desktop、Cursor 或通用 MCP，核对权限并定位失败。未开门户、无宿主或无 WebUI 账号的用户继续用管理员代签 Bearer 直接问数，不依赖 person 或宿主证明。目标环境为 Docker `lean`，复用隔离 named volume，小批量自建专属测试数据，按用例重置。

按[架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)核对权限 v1.0、治理面 v1.1、MCP v0.10-draft。沿用 ADR-01–04 及 ADJ-004/005 的工具注册与兼容约定，不新增工具或协议。门户身份不授予 MCP 权限，不扩展控制台角色。2026-12-24 候选已落地门户账号、绑定批次、`/api/me/*` 与 `/me*`；首轮 UAT 未通过，见测试台跑次。

## 2. 受影响画像

按[四画像](../governance/user-personas.md)仅对触及的子面取最差方向。未涉及报告、语义编辑、交付过程和管理指标。

| 画像 | 方向 | 之前 → 之后 | 依据与补偿 |
|---|---|---|---|
| P1 问数方 | ↑ | 代收 Token、求助排障 → 自助配置与核对，原纯 MCP 继续可用 | /me/tokens、/me/audit，USP-04、11 |
| P2 治理方 | ↓ | 代签负担减少 ↑，但专属 Agent 转交前须清理凭证 ↓ | required 下 Owner 在 /admin/accounts 查看影响、确认解绑并核对撤销结果，失败可恢复，原管理入口保留，USP-12、16 |
| P3 运维方 | ↑ | 协助定位调用 → 成员可自查，原观察面保留 | /me/audit、USP-R0、09，运维无新增账号可见性 |
| P4 管理层 | ＝ | 原报告及经营口径维持 | §1 无报告写入，USP-R0 对照报告入口与原角色 |

## 3. 身份、归属和提交

### 3.1 账号与绑定批次（B1）

控制台仍由 admins.yaml 管理 owner/operator，保持 WebuiAdminRole、管理员计数、引导模式和最后本地 Owner 校验。新增门户主体 kind=member，在治理 WAL 内单独保存账号、不可复用 account_uid、凭证验证信息、enabled、session_version 与绑定。复用口令哈希、会话持久校验、OIDC 精确 (issuer,sub) 和既有登录保护。跨两类账号在同一账号写锁下校验登录名及 OIDC 唯一，读取配置冲突拒绝歧义登录并保留独立本地 Owner 恢复入口。OIDC 未预绑拒绝 OIDC_ACCOUNT_NOT_BOUND，不自动开户。会话绑定主体类别、UID 和版本，member 永不填充管理员上下文。

每次绑定生成不可复用 binding_id，保存 account_uid、bound_agent_id、Agent 实例标识及起止版本。有效批次对账号和 Agent 实例均唯一，禁用 Agent 仍占用。首次接管和重新绑定均要求 Agent 启用（禁用返回 403 BOUND_AGENT_DISABLED）、三项检查通过、没有未持久吊销的存量 Token（包括过期可续、代签和永久 Token）。有存量返回 409，Owner 可改选新 Agent 或另行明确撤销后重试，不自动接管或撤销他人凭证。绑定中禁止另行代签、导入、转移或经管理路径续期 Token（409 BINDING_ACTIVE），Owner 可查询和紧急吊销。禁止通过恢复、修复或续期重新激活任何已撤销或非本批旧凭证。非门户 Agent 保留原有行为。

签发时在同一提交内记录随机 token_id、完整凭证哈希的内部引用、account_uid、binding_id 和 Agent 实例。凭证归属不可随标签、账号名或 Agent 名变化。代理在完整哈希匹配后传递可信 token_id 至 access_log，归属关联至少保留至相关日志到期且不早于批次结束，吊销不抹掉本批历史。无可靠标识的历史、代签、失败鉴权或其他批次行全部排除。访问日志只存不透明标识，不新增明文或完整哈希。

### 3.2 状态和止损（B2）

所有入口按同一已提交代次判定控制面有效写权、全量或等价宽包、delegated_from。包含角色编辑、直接绑定、目录激活、恢复、批量变更和导入。绑定与签发、续期遇任一项返回 403 AGENT_PRIVILEGED_FOR_SELF_SERVICE。变更前按受影响 Agent 计算差集。表中“关闭批次”包括持久撤销该批所有未撤凭证、失效会话、停止受影响在途输出、保留归属审计，完成前不得确认成功。

| 事件 | 凭证与绑定处理 | 门户与恢复 |
|---|---|---|
| 正常绑定 | 仅本人本批可签发、续期和吊销，Owner 可止损 | 本批列表、权限、日志可读 |
| Agent 禁用 | 保留绑定。提交禁用时阻断新请求并执行 AUTH-08 失效与发送屏障，停止受影响在途流，屏障完成才确认禁用成功，失败进入 pending。原 Bearer 停用，禁签发和续期，允许本人撤销本批凭证 | 可查列表及历史，权限标暂停。重新启用前复核资格，仅未撤且未过期者可发起新请求，旧流不得续传 |
| 首次获得写权或失权重授 | 先由 Owner 关闭批次，再按 AUTH-07 对全部历史 Token 完成首次写权转换、显式确认和独立发新凭证 | 不允许成员操作高权 Token，重新登录显示已解绑及联系 Owner |
| 转宽包或产生委托 | 各自先由 Owner 关闭批次，旧 Bearer 永久失效，再按原权限门禁变更 | 与首次写权相同，取消高权不会恢复旧绑定 |
| 解绑、换绑、账号停用或删除、Agent 删除重建 | 关闭旧批次后才可释放唯一键。换绑分两步，第二步失败保持未绑定。账号停用同时禁止登录，重新启用不自动绑定 | 旧会话拒绝，旧凭证不恢复。重建使用新实例标识。跨主体类别改角色返回 400，须先关闭并移除原账号再新建 |
| 无绑定或 Agent 缺失 | 不允许签、续、撤或读个人明细 | profile 返回降级原因和零值，明细 403，Owner 核查 |
| 发现异常高权共存、身份或归属无法证明 | 阻止异常代次发布，隔离受影响凭证并通知 Owner，禁止成员写入和读取明细 | 已知高权 403，证据不可用 503，Owner 核验及撤销后恢复，禁止伪造 Owner 身份 |

高权或删除变更仍有活动绑定时拒绝 409 BINDING_ACTIVE，提示 Owner 先解绑再重试。普通角色变更不扩大凭证归属，沿用 AUTH-08 收窄、失效与发送屏障。解绑为显式凭证处置事务，不能仅凭账号停用推断已撤销。不得静默撤销其他 Agent 的凭证。

### 3.3 路由矩阵（B4）

按方法与已注册路由分类，沿用 CSRF、404/405、探针和公开帮助。禁止整段开放 /api/auth/*。所有认证及门户响应含错误均 private, no-store。以下简称均在 /api 下。

| 入口 | required | 其他模式 |
|---|---|---|
| 精确公开入口 | 继承 guard.ts 的 isPublicApi，GET auth/status 匿名 me=null，POST auth/login、logout、bootstrap 和 OIDC start、callback 按原方法与条件执行 | open、bootstrap 保留原流程，不登录门户，unavailable 保留诊断及恢复入口，不返回门户身份 |
| GET auth/me | 匿名 401，任一合法主体 200，仅返回本人，member 的 me 含 role、bound_agent 摘要，与 status 一致 | open 保留本机管理视图，bootstrap 无会话 401，unavailable 503 |
| 已注册 me/* | 匿名或旧会话 401，owner/operator 403 PORTAL_MEMBER_ONLY，member 按 §3.2 | open、bootstrap 一律 403，unavailable 503，在 open 提前返回前检查 |
| 全部其他受保护控制面 API | member 403 FORBIDDEN_CONTROL_PLANE，匿名 401，管理员沿用逐项权限 | 保持既有模式和 Owner 约束，禁止旧 member 会话降为隐式管理员 |

模式转换使旧门户会话失效。登录、回调及深链恢复先判主体再加载路由。操作者只能来自认证上下文，忽略请求中的 user_id、agent_id、actor 等身份字段。拒绝非法请求不回显目标信息。

### 3.4 提交和恢复（B3）

门户写入要求治理 WAL 可用。未启用时禁用门户配置并指向现有管理员代签路径，既有账号和纯 MCP 不受影响。启用后不得带活动绑定切回旧存储。升级前备份，降级须先关闭全部批次并验证撤销与旧凭证不可恢复，禁止用旧快照覆盖撤销事实。

扩展 WalTokenRoutePort.mutateToken 与提交校验，复用原治理准入和持久吊销，不绕过 Owner 门禁。准备阶段等待异步宽包判定。事务中锁定账号、绑定和 Agent，重验会话版本、启用状态、权限与目录代次、三项判定、目标归属及配额，任一版本过期返回 409 要求重读，判定缺失返回 503。所有写方共享唯一约束与提交检查。原子提交凭证、归属、撤销事实和审计发件箱，失败回滚。提交后发布未完成时返回 503 pending，拒绝旧视图并按持久操作号恢复，绝不重发明文。签发结果不明先查列表并撤销未取到的凭证再重签。关闭批次恢复期间保留占用且拒绝旧会话及旧凭证，恢复屏障完成才释放。敏感读取和明文发送前重验批次与认证版本，失效则丢弃结果。

## 4. API 与输出

### 4.1 GET /api/me/profile

仅本人 id、display_name、role，绑定的 id、name、enabled、eligible_for_self_service，degraded_reason 及 stats。返回 max_active_tokens 和 can_issue，统计本批有效数、7 天内到期数、表与工具数、近 24 小时可见日志数。与明细用同一过滤条件。禁用时有效数与到期提醒为零，另列仍占用配额数。权限未就绪返回 null 和原因，不用零代替未知。

### 4.2 个人 Token

- GET /api/me/tokens 只列本批自签的 token_id、label、device_name、hash_prefix、token_hint、created、expires_at、last_used_at、status，附 max_active_tokens、已用数和允许动作。前缀仅作展示或本批日志过滤，不作为写键。最近使用按精确 token_id 归集。
- POST /api/me/tokens 接受 label、可选 device_name 和 expires_in 或 expires_at 二选一。未填默认 30d，可选 30d/90d，指定日期按 UTC 日末，时间须在未来且不晚于第 90 个 UTC 日末。调用 resolveIssuedTokenExpiry 后额外校验门户上限。每 Agent 最多 5 枚未撤且未过期凭证，禁用不释放配额，满额 409。成功 201 一次返回明文和 Claude Desktop、Cursor、通用 MCP 配置。允许逐项复制与主动下载，提示文件含密钥。关闭、登出或切换身份清理内存和下载 URL，不写缓存、埋点或审计。
- PATCH /api/me/tokens/:tokenId/renew 只接收 expires_at，先拒绝过期、已撤或永久凭证（409），再校验严格延长与同一 90 日窗口（400）。满额仍可续期。DELETE /api/me/tokens/:tokenId 成功 204，同批已撤重复请求仍 204。成功前持久写入 revoked_tokens 并完成 narrowAuthorization 及流失效。
- tokenId 为服务端生成的随机 UUID，唯一约束防冲突。格式错误 400，非本批和不存在统一 404，无唯一归属证据 503，禁止按标签或哈希前缀回退。禁止返回完整哈希。

### 4.3 GET /api/me/permissions（B5）

读取治理面已发布且对应 committed 代次的 Agent 授权摘要，复用 buildAuthorizationSummary 的投影逻辑，关闭所有 linkTargets。禁止每次请求现场编译全库。发布中返回 503 pending，解析失败展示未知及重试。禁用时仅返回暂停状态，不宣称权限生效。

逐层新建响应，仅允许 basis、state、本人表数和工具数、resources 与 tools。资源仅含可见 connectionId、schema、逻辑 sourceName、能力工具名及 rowSummary 的 basis=final_rows、kind=all/scoped/unknown、是否应用个人限制。未合成一律 unknown。工具五组 query、semanticRead、wikiRead、write、meta 排除 AbsoluteDeny 和未分类项。不得透传 actions、playgroundUrl、物理名、角色来源、谓词、模板、全局分母、诊断、草稿或任何管理员链接。

### 4.4 GET /api/me/audit（B5）

先限定 access_log.user_id = 当前 binding.bound_agent_id（Agent ID，禁止用门户账号名或 UID），再与本人本批可信 token_id 集合取交集，再筛选、统计和分页。from 含、to 不含，使用 UTC，支持 tool、outcome、token_hash_prefix（sha256: 加 12 位小写十六进制，精确过滤），limit 默认 50、上限 200。按 ts、唯一行号双降序，游标绑定批次、筛选与首屏截止行，跨批或篡改返回 400。非法时间、枚举、前缀或超限均 400。

| 库值 | ok | denied | error | budget_stop | 其他或缺失 |
|---|---|---|---|---|---|
| 展示及过滤值 | allow | deny | error | budget_stop | unknown |

双向使用同一映射，unknown 取未识别集合。仅返回 ts、公开工具名、映射结果、eval_mark（1 为 true、0 为 false、缺失为 null）、仍有权限的逻辑表名、token_hash_prefix、args_summary、args_truncated 和原因。写入时由审计端记录结构化截断事实，缺标志视为未知。摘要仅重建参数数量与合法数值 limit，最长 128 字符，禁止直接透传原文、SQL、密钥、地址或嵌套数据。明确上游截断或输出超限标记 true 并注明来源，无法解析或无法判断时摘要置空、截断状态 null 并提示未知。表名无法核权时隐藏并标注原因。过滤范围不得因前缀冲突而扩大。

### 4.5 管理与审计

在 required 模式仅 Owner 可通过 GET/POST /api/admin/admins、PATCH/DELETE /api/admin/admins/:adminId 管理门户账号。GET /api/admin/admins 在 required 下 Owner 200 返回管理视图，operator 200 仍只返回原控制台账号 publicAdminView，不返回 member 行或绑定信息，member 403，匿名 401。open 200 只列 local-admin，bootstrap 未登录 401，unavailable 503。仅 Owner 可访问的 GET /api/admin/admins/bindable-agents 返回候选和不可用原因。member 创建须带合规 bound_agent_id，PATCH 显式 null 确认解绑，变更需携带读到的版本及影响确认，缺确认或版本冲突 409。所有关闭批次操作的影响确认绑定操作类型、Owner UID、会话版本、目标账号和绑定版本、Agent 实例与凭证集合版本。签发、续期、撤销均推进集合版本，即使数量相同也须重新确认。持有账号写锁至 WAL 提交完成，在事务内重验当前 Owner 和会话（失效 401，失权 403），再核对确认与集合版本，不一致则 409、无部分撤销，刷新清单重新确认。非成员设置绑定 400。重复绑定 409 ACCOUNT_AGENT_ALREADY_BOUND。列表展示角色、绑定名与状态。operator 不见门户账号或绑定细节，受限制的管理操作仅提示联系所有者。

绑定、解绑、停用、签发、续期、吊销逐项记录事件、操作号、时间、结果、actor_id=可信 account_uid、actor_kind=member 或 owner、target_agent_id、binding_id 和必要的 token_id。以上为门户变更事件字段。保留原管理审计兼容字段，不将 member 或 owner 写入 MCP 调用的 actor_kind（仍仅 person/automation，缺依据不推断）。批次关闭逐枚留撤销记录，按操作号与事件目标去重。审计失败不得静默成功，禁止明文与配置片段。

## 5. 导航 IA 清单（2026-12-24 委托人独立明示确认）

独立门户侧栏按顺序为概览 /me、我的凭证 /me/tokens、我的权限 /me/permissions、我的访问日志 /me/audit、帮助 /help（复用公开页）。我的权限页内分页 Tab 依次为数据权限、工具权限。无视角切换，不新增管理分组。/admin/accounts 只扩展原页。成员访问控制面回 /me，管理员访问门户回 /overview。本次确认仅覆盖上述清单。待 S3 开发授权后，实施时同批更新[导航事实表](../../webui/docs/06-navigation-ia.md)与运行导航。

## 6. 成功标准

| 编号 | 可观察结果 | 验收 |
|---|---|---|
| SC-01 | 合规绑定成功，重复、禁用、高权和存量拒绝 | USP-01、02、12 |
| SC-02 | 口令及 OIDC 正确分流，未绑定身份拒绝 | USP-03、14 |
| SC-03 | 参数、目标、游标均不能越过本人本批 | USP-03、09、12、13 |
| SC-04 | 明文一次可见，三类配置可复制和下载 | USP-04 |
| SC-05 | 严格续期、撤销立即失效且不误伤 | USP-05、13 |
| SC-06 | 禁用可自撤，高权变更前由 Owner 清理 | USP-06、16 |
| SC-07 | 仅显示已提交数据能力与最终行范围摘要 | USP-07 |
| SC-08 | 五组工具与可用集合一致 | USP-08 |
| SC-09 | 本批日志筛选、截断和脱敏可对账 | USP-09、12 |
| SC-10 | 控制面各模式、最后 Owner 与原入口保持 | USP-R0、14 |
| SC-11 | 凭证及绑定变更可归因、无明文 | USP-15 |
| SC-12 | Docker lean 隔离账号可分别验证首访和异常 | USP-10 |
| SC-13 | 无门户身份的纯 MCP 正常问数 | USP-11 |
| SC-14 | 转交、停用、重建不继承历史或凭证 | USP-12 |
| SC-15 | 并发和失败恢复不超发、不串权 | USP-13、16 |
| SC-16 | 前台交互、计时与权限热路径对照可复核 | USP-17 |

## 7. S2 v0.2 已确权设计取舍

委托人已确认每 Agent 最多 5 枚有效 Token，默认 30 天，上限 90 天。operator 不可见门户绑定信息。门户使用独立身份记录和绑定批次，需增量存储与日志字段。因触及代理身份传递，按 mip linked 关联 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)，开工和合入前复核范围。导航清单已独立确认，见 §5。以上均未授权实施。

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

- 已登记复用术语：`Agent`、`Token`、`连接`（Connection）、`权限`（Permissions）、`访问日志`（Access Logs）、`行级策略`（Row Policy）、`所有者`（Admin）、`运维`（Ops）。
- New terms:
  - `绑定批次` / `Binding Period`：从一次绑定成功到该绑定结束的个人访问范围。
  - `自助工作台` / `User Portal`：面向终端普通用户的独立自助 WebUI 区域（`/me*`）。
  - `普通用户` / `Member`：非控制面终端使用者的账号角色（`role = "member"`），由管理员预先与 1 个 Agent 建立 1:1 绑定。
  - `绑定 Agent` / `Bound Agent`：由管理员预先分配并与普通用户账号 1:1 关联的唯一 MCP Agent 身份。
  - `我的凭证` / `My Tokens`：普通用户管理个人绑定 Agent 名下 MCP Token 的自助页面（`/me/tokens`）。
  - `我的权限` / `My Permissions`：普通用户只读核验个人数据权限与工具调用权限的自助页面（`/me/permissions`）。
  - `我的访问日志` / `My Access Logs`：普通用户只读查询与排查个人 MCP 调用记录的自助页面（`/me/audit`）。

---

## Design System Compliance

### Referenced Specs

- [`webui/docs/design-system/00-principles.md`](../../webui/docs/design-system/00-principles.md)
- [`webui/docs/design-system/01-foundations-color.md`](../../webui/docs/design-system/01-foundations-color.md)
- [`webui/docs/design-system/02-foundations-grid-spacing.md`](../../webui/docs/design-system/02-foundations-grid-spacing.md)
- [`webui/docs/design-system/03-foundations-typography.md`](../../webui/docs/design-system/03-foundations-typography.md)
- [`webui/docs/design-system/10-components-button.md`](../../webui/docs/design-system/10-components-button.md)
- [`webui/docs/design-system/11-components-data-grid.md`](../../webui/docs/design-system/11-components-data-grid.md)
- [`webui/docs/design-system/12-components-metric-card.md`](../../webui/docs/design-system/12-components-metric-card.md)
- [`webui/docs/design-system/13-components-toast.md`](../../webui/docs/design-system/13-components-toast.md)
- [`webui/docs/design-system/14-components-filter-input.md`](../../webui/docs/design-system/14-components-filter-input.md)
- [`webui/docs/design-system/15-components-overlay.md`](../../webui/docs/design-system/15-components-overlay.md)
- [`webui/docs/design-system/16-patterns-states.md`](../../webui/docs/design-system/16-patterns-states.md)
- [`webui/docs/design-system/20-patterns-page-layout.md`](../../webui/docs/design-system/20-patterns-page-layout.md)
- [`webui/docs/design-system/25-new-page-blueprint.md`](../../webui/docs/design-system/25-new-page-blueprint.md)

### What This Change Follows

- 页面骨架与信息密度严格对齐基准页 `/admin/tokens` 与 `20-patterns-page-layout.md`、`25-new-page-blueprint.md`：使用统一 PageHeader、摘要指标卡（`12-components-metric-card.md`）、筛选条（`14-components-filter-input.md`）与标准数据表格（`11-components-data-grid.md`）。
- 按钮层级严格遵守 `10-components-button.md` §3 第 8 条：每个 PageHeader 与独立 action group 最多包含 1 个 `primary` 按钮；只读查询页（`/me/permissions`、`/me/audit`）不放置写操作 `primary`。
- 所有空态、加载态、错误态、0 条筛选态与部分降级态均在面板内直接说明原因并提供可恢复动作，符合 `16-patterns-states.md`。
- Token 一次性明文展示与管理员绑定编辑均采用标准抽屉/弹窗模式（`15-components-overlay.md`）配合轻提示（`13-components-toast.md`）。

### Exceptions (If Any)

- 无视觉 Token 或基础组件例外。普通用户自助门户采用精简导航壳层（仅展示 `/me*` 与 `/help`），属于角色隔离需要，复用既有布局组件与色彩/字阶体系，不新增自定义主题。

### Follow-up Needed

- 获 S3 开发授权后，随首个实施 PR 补充 `webui/docs/00-product-terminology-standard.md` 术语表登记。

---

## 核心流程（伪代码）

```ts
async function mutateMine(request) {
  const subject = requireRequiredMember(request)
  const snapshot = await readCommitted(subject)
  const wide = await resolveWidePackage(snapshot)
  const result = await jointCommit(async tx => {
    const current = await tx.requireSameSessionBindingAndGeneration(subject, snapshot)
    requireKnownEligibility(current, wide)
    requireAllowedOperation(current, request.method, wide)
    if (request.method === "POST") tx.requireFreeSlot(current, 5)
    else tx.requireUniqueOwnedToken(current, request.params.tokenId)
    return tx.mutateAndRecordOwnershipAndAudit(current, validatePayload(request))
  })
  await publishAndFinishBarriers(result)
  return releaseOnlyIfStillAuthorized(subject, result)
}

async function closeBinding(owner, expected) {
  requireOwnerAndImpactConfirmation(owner, expected)
  const closing = await withAccountWriteLock(() => jointCommit(tx => {
    tx.requireCurrentOwnerSession(owner)
    tx.requireSameConfirmedOperationBindingAndTokenSet(owner, expected)
    return tx.freezeBindingInvalidateSessionsRevokeAndAudit(expected, owner)
  }))
  await publishAndFinishBarriers(closing)
  await finalizeAndReleaseUniqueKeys(closing)
}
```

## 交互合同

- 路由：/me、/me/tokens、/me/permissions、/me/audit、/admin/accounts
- 基准页：/admin/tokens
- 一件事：让由管理员预先 1:1 绑定 Agent 的普通用户在隔离的自助工作台内自主签发与管理个人 MCP Token、核验个人数据与工具权限、排查个人访问日志，并让管理员在账号管理页安全维护 1:1 绑定关系。
- 状态：首访：首次登录可签发且尚未签发任何 Token 时在 /me 展示接入引导摘要与直达签发入口，在 /me/tokens 展示首次签发引导；空：尚无个人有效 Token、尚未被授予任何数据或工具权限、或本批凭证尚未产生可归属调用日志时在面板内写明原因与联系管理员路径；加载：请求 /api/me/* 或账号列表期间在面板内展示骨架屏或加载占位并禁用重复提交；错误：网络异常、权限被拒（403）、绑定冲突（409）或后端异常时在面板内展示可读错误原因与重试动作；0 条：日志筛选条件、权限关键字或账号筛选无匹配结果时在面板内提示无匹配项并提供重置筛选入口；成功：各页完整渲染有效 Token 列表、只读权限明细、个人访问日志及账号绑定关系，Token 签发成功后一次性展示明文与客户端配置片段；部分：当绑定的 Agent 已被禁用、被赋予高权限、未绑定或参数日志发生截断时，展示按 §3.2 区分操作的降级横幅并明确说明受限范围与原因。
- 主动作：/me 与 /me/tokens 主工作区各自保留唯一 primary 动作（签发新 Token），/admin/accounts 保持既有页头与绑定弹窗各自最多一个 primary 动作（保存绑定），/me/permissions 与 /me/audit 为纯只读查询页无写操作 primary；不做自助注册、不做多 Agent 切换、不做权限申请或策略编辑、不做跨用户日志查询。
- 决定信息：当前登录账号与 1:1 绑定 Agent 名称及启用状态、每条 Token 的标签/前缀/到期时间/最近使用时间与剩余配额、每张表或工具的生效能力与行级策略摘要、每条访问日志的时间/工具/结果/评估标记/表名及截断原因，以及管理员侧每个普通用户的绑定状态与候选 Agent 不可绑定原因。
- 术语：已登记（Agent、Token、连接、权限、访问日志、行级策略）与本条新增（自助工作台、普通用户、绑定 Agent、我的凭证、我的权限、我的访问日志，详见本 Spec 的 Terminology Compliance）。
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定（绑定 Agent 启用可签发态与禁用/高权限降级态互斥，全局无数据空态与筛选无匹配 0 条态互斥，加载态与错误态互斥）。

## 元素清单

- E1｜/me｜首访｜主工作区首屏引导卡｜首次登录且具备签发资格且尚无有效 Token 时展示三步接入引导并直达签发入口
- E2｜/me｜空｜主工作区摘要区｜尚无个人有效 Token、尚未获授权限或近 24 小时无调用时在面板内写明原因与联系管理员路径
- E3｜/me｜加载｜主工作区卡片组｜请求 /api/me/profile 期间展示摘要卡骨架屏并禁用重复触发
- E4｜/me｜错误｜主工作区顶部提示区｜接口失败或权限校验异常时在面板内展示可读错误原因与重试按钮
- E5｜/me｜0 条｜近 24 小时调用摘要卡｜近 24 小时访问记录为 0 条时在卡内说明尚无调用记录并提供前往凭证页入口
- E6｜/me｜成功｜主工作区摘要与快捷入口｜完整展示绑定 Agent 信息、有效 Token 数、数据表与工具授权数及三个子页快捷入口
- E7｜/me｜部分｜主工作区顶部降级横幅｜所绑 Agent 被禁用、未绑定或触发高权限拦截时展示降级原因并禁用签发入口，禁用 Agent 时保留个人吊销
- E8｜/me｜主动作｜页头右侧｜唯一 primary 动作「签发新 Token」，仅 can_issue 时可进入个人 Token 签发流程，其他状态内联说明原因
- E9｜/me｜决定信息｜页头与首屏摘要区｜展示当前普通用户身份、1:1 绑定 Agent 名称与启用状态、有效 Token 配额及近 24 小时调用数
- E10｜/me/tokens｜首访｜主工作区首次签发引导｜首次访问尚无 Token 时说明签发后一次性展示明文与 MCP 配置片段的流程
- E11｜/me/tokens｜空｜个人 Token 表格面板内｜本批无自签凭证时写明原因，仅合规且有配额时提供创建入口
- E12｜/me/tokens｜加载｜个人 Token 表格与抽屉｜拉取列表或提交签发/续期/吊销请求期间展示骨架屏并禁用重复提交
- E13｜/me/tokens｜错误｜主工作区顶部与弹窗内｜签发、续期或吊销失败（含 403/400/500）时在面板内展示原因并提供重试
- E14｜/me/tokens｜0 条｜个人 Token 表格面板内｜按状态或关键字筛选无匹配 Token 时写明无匹配原因并提供重置筛选入口
- E15｜/me/tokens｜成功｜个人 Token 表格与配置抽屉｜按行展示本人本批凭证及允许的操作，签发后一次性展示明文并支持配置复制和下载
- E16｜/me/tokens｜部分｜主工作区顶部受限横幅｜所绑 Agent 禁用或高权限降级时按 §3.2 展示止损路径，满额只禁新建
- E17｜/me/tokens｜主动作｜页头右侧｜唯一 primary 动作「签发新 Token」，不可签发时置灰并内联说明原因和恢复路径
- E18｜/me/tokens｜决定信息｜页头与表格行内｜展示单 Agent 有效 Token 配额、标签、token_hint 前缀与个人用量、创建时间、到期时间与最近使用时间
- E19｜/me/permissions｜首访｜主工作区权限面板｜首次进入时说明当前展示已提交（committed）生效权限且为只读核验视图
- E20｜/me/permissions｜空｜数据与工具权限面板内｜所绑 Agent 尚未被授予任何数据表或 MCP 工具权限时写明原因并提示联系管理员
- E21｜/me/permissions｜加载｜主工作区双标签页｜请求 /api/me/permissions 期间在数据权限与工具权限面板内展示骨架屏
- E22｜/me/permissions｜错误｜主工作区顶部提示区｜拉取授权快照失败时在面板内展示可读错误原因与重试动作
- E23｜/me/permissions｜0 条｜权限列表面板内｜按关键字筛选连接、表或工具无匹配结果时写明无匹配原因并提供一键清空搜索
- E24｜/me/permissions｜成功｜数据与工具权限标签页｜按连接/Schema/表展示能力与 final_rows 行级策略摘要，按五类分组展示可用工具（不含管理员深链与 AbsoluteDeny）
- E25｜/me/permissions｜部分｜主工作区顶部降级横幅｜所绑 Agent 被禁用或未绑定时标注当前权限暂停生效的原因
- E26｜/me/permissions｜主动作｜页头与筛选栏｜纯只读查询页无写操作 primary，仅提供关键字搜索与数据/工具标签切换次要动作
- E27｜/me/permissions｜决定信息｜页头与权限明细行｜展示 committed 基准标识、绑定 Agent 名称、表级能力标签、final_rows 摘要与工具分类
- E28｜/me/audit｜首访｜访问日志表格面板内｜首次访问尚未产生任何 MCP 调用时说明使用个人 Token 发起调用后的日志呈现路径
- E29｜/me/audit｜空｜访问日志表格面板内｜本批自签凭证在当前保留期内无可归属日志时在表内写明原因
- E30｜/me/audit｜加载｜访问日志表格｜查询或翻页请求 /api/me/audit 期间展示表格骨架屏并禁用重复查询
- E31｜/me/audit｜错误｜主工作区顶部提示区｜日志查询失败或参数非法时在面板内展示可读原因与重试入口
- E32｜/me/audit｜0 条｜访问日志表格面板内｜按时间、工具、结果或 Token 前缀筛选无匹配记录时写明无匹配原因并提供重置筛选
- E33｜/me/audit｜成功｜访问日志表格｜按时间倒序展示个人访问日志的时间、工具、结果、评估标记、涉及表名与参数摘要
- E34｜/me/audit｜部分｜表格行内与顶部提示区｜参数超长截断时显示截断原因提示，命中单次分页上限或 Agent 禁用后仅可读历史时写明范围限制
- E35｜/me/audit｜主动作｜页头与筛选栏｜纯只读查询页无写操作 primary，仅提供筛选、重置与翻页次要动作
- E36｜/me/audit｜决定信息｜日志筛选区与表格行内｜展示限定当前绑定批次的本人凭证的范围说明、时间、工具名、结果、eval_mark、表名与 Token 前缀
- E37｜/admin/accounts｜首访｜绑定普通用户弹窗内｜管理员首次创建普通用户账号时在弹窗顶部说明 1:1 绑定唯一性与高权限 Agent 禁绑规则
- E38｜/admin/accounts｜空｜账号表格面板内｜尚未创建任何普通用户账号或无合规可绑定 Agent 时在面板内写明原因与前置路径
- E39｜/admin/accounts｜加载｜账号表格与绑定弹窗｜拉取账号列表或候选 bindable-agents 列表及提交保存时展示加载占位
- E40｜/admin/accounts｜错误｜弹窗内联错误区与表格顶部｜提交返回 409 重复绑定或 403 高权限 Agent 拦截时在弹窗内展示可读原因并允许修正重试
- E41｜/admin/accounts｜0 条｜账号表格面板内｜按角色或关键字筛选账号无匹配记录时在表内写明原因并提供重置筛选
- E42｜/admin/accounts｜成功｜账号表格与绑定弹窗｜账号表展示角色（含普通用户 / Member）与绑定 Agent 列，解绑前显示将撤销的本批凭证数并二次确认，保存成功后刷新列表并轻提示
- E43｜/admin/accounts｜部分｜候选 Agent 下拉列表｜对禁用、有存量凭证、已绑定他号、持有控制面写权限、全量宽包或委托链的候选 Agent 置灰并内联标明不可绑定原因
- E44｜/admin/accounts｜主动作｜页头右侧与绑定弹窗底部｜沿用页头唯一 primary 创建账号动作，绑定弹窗底部保留唯一 primary「保存绑定」
- E45｜/admin/accounts｜决定信息｜账号表格列与弹窗选项｜展示账号角色、启用状态、绑定 Agent 名称与启用态，以及每个候选 Agent 的可绑定状态与拦截原因

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过
