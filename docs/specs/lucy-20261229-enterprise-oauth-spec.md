# REQ-0362 企业 OIDC 与 MCP OAuth 授权 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v1.0 |
| 阶段 | S2 |
| 稳定 ID | REQ-0362 |
| 台账号 | 无 |
| 目标版本 | v0.50.0 |
| 需求台 | [需求正文](../backlog/entries/REQ-0362-enterprise-oauth.md) · [0.50 P0 核心主线](../roadmap/lucy-20261229-v050-enterprise-oauth-roadmap.md) |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §3～8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · 治理面 §2 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-07 · AUTH-08 · AR-05 |
| 状态 | S2｜终稿已确权，设计冻结，未授权开发 |
| 独立终审 | [联合终审与处置](../reviews/2026-12-29-enterprise-oauth-final-review.md) · 2026-12-29 |
| 授权边界 | 2026-12-29 委托人授权定稿及后续范围与实施计划更新。不含开发、环境联调、部署或发布。 |
| 验收夹具 | [lean](../qa/uat/suites/req0362-enterprise-oauth/fixtures.md) · 复用已有卷，小批量自建隔离数据 |
| 独立评审 | [第二轮 CR 与处置](../reviews/2026-12-29-enterprise-oauth-cr2.md) · [首轮 CR 与处置](../reviews/2026-12-29-enterprise-oauth-cr.md) · [接入核对单](../runbooks/enterprise-oauth-onboarding.md) |
| 联合合同 | [统一架构](../access-control/enterprise-oauth-architecture.md) · [Moz SPEC-017](https://github.com/Forrest219/project-moz/blob/main/docs/specs/spec-017-enterprise-oauth.md) |
| 配对 Plan | [Plan](../plans/lucy-20261229-enterprise-oauth-plan.md) |
| 测试台 | [UAT](../qa/uat/suites/req0362-enterprise-oauth/suite.md) · NOT RUN |

## 闭口层级

- 层级：功能合同
- 本条承诺：企业登录兼容、员工 MCP 授权、服务身份分离及可回退迁移。
- 本条出口：SC-01～26 逐项留证，列明直连与桥接范围，合法路径和拒绝路径同时通过。
- 不在本条出口：全厂商认证、自动建号或同步组发权、所有客户端强制迁移、整版性能与发布取证。
- 上线关系：本条收口不表示可上线。

## 产品取舍

任务：让员工通过企业身份问数，运维独立轮换加工状态查询和回传凭据。

取舍：复用现有权限、站点界面与导航，新增受控的认证入口，推迟组织同步和旧通道退场。

可验证结果：员工看见原授权数据且不需站点账户，查询身份不能送审，回传重试不产生第二份暂存。

## 1. 接入合同

沿用[站点 OIDC D01～D12](lucy-20261025-v0p25-oidc-single-sign-on-spec.md) 和 [MCP Proxy](../../webui/docs/07-mcp-auth-proxy-spec.md) 的原有静态凭据路径。新增 HTTP MCP 授权模式只扩展后者的认证范围。原接口和角色语义不变，不增加工具、菜单或授权管理界面。以下为设计增量。

| 配置与调用方 | 必填输入 | 输出及失败语义 |
|---|---|---|
| 受控配置预检 | 通道、修订号、公开地址、issuer、发现或显式端点、CA、算法、客户端、授权类型、受众、凭据引用 | 给出逐通道差异、阻断原因和修订号。仅受权管理员可激活经试用的同一修订。并发修改需重验 |
| Web 登录 | 沿用 [OIDC Profile](../../webui/server/auth/oidc-profile.ts)，openid、精确回调、机密客户端 basic 或 post | 验证 state、一次性事务、PKCE S256、nonce、签名、精确 iss、aud、azp、多受众、iat、exp、sub。仅绑定站点账户，保留至少一名本地密码所有者 |
| A 员工 | 受信 AS、人员标志、精确 (iss, sub)、client_id 与获准 Agent 映射 | 仅产生现有 MCP 身份，无 Web 登录前置。未绑定、多重匹配、停用或主体类别不明确一律拒绝 |
| B 发往加工服务 | 显式授权的产品、操作及独立机密客户端 | 仅取得 Moz 资源令牌。后台按服务授权同步快照。人员读取与交付前均检查原用户授权。模块关闭时零探测、零换票 |
| C 加工服务回传 | 专用服务客户端及其预绑定自动化身份 | 只准获批产品的 `gov_staging_submit`，保留幂等、来源、行限制与独立审批。人员令牌不能充当 C |

**站点边界**　回调仅由已配置的 `publicWebuiUrl` 与 `redirectPath` 拼接。保留本地恢复所有者与原有会话机制。退出先撤销 Lucy 会话，企业 SSO 与 MCP 授权各自独立。站点不保留上游令牌，默认不请求离线访问，不以 UserInfo 补发权限。站点配置沿用部署侧受控加载，预检不会自行热切换。

**身份关联**　站点账户、MCP Agent、服务身份各自预置。桥接时用下游 AS 的 issuer 和已验证主体绑定。上游与下游、不同客户端的 pairwise sub 不能假定相同。服务按 (iss, client_id, 受众) 及获准主体约束匹配，并验证令牌类别。可信 AS 必须提供可核验的人员或服务区分依据，例如限定授权类型的专用客户端和受控声明。禁止凭邮箱、名称、可编辑分组或请求头推断。账户重建或换源产生新绑定代次。

<a id="bind"></a>
### 1.1 无映射时如何开始

1. 站点所有者管理站点绑定。MCP 绑定由具备目标 Agent 及相应范围发权资格的管理员确认，不能由普通员工自行建立。只允许受控部门台账或 AS 导出的经核验应用级身份资料，禁止按企业邮箱猜测 sub。
2. 不能预导出时，管理员为已核实的企业人员、目标应用与本地主体发起短时一次性核验。员工在原应用完成正常认证。只在隔离核验上下文读取已验证的站点 ID Token 或目标 MCP 访问令牌中的确切 issuer、sub 与应用标识。此时不创建业务会话、不执行工具、不自动建号。普通入口的未绑定请求仍拒绝，不能自动生成待批准授权。
3. 由管理员在受限记录核对核验任务、企业侧登录事件、主体及原授权上限。应用不一致、重复占用、等待超时、取消或身份无法核实均终止并清理候选。批准写入须重验修订和授权，保存操作者与绑定代次。重新登录或重新取票后才可使用，拒绝批准前的旧票。仅能提供旧票的宿主保持原接入。
4. 站点、不同宿主与桥接下游分别采集真实标识。纯 MCP 人员无需创建站点账号。映射资料仅限授权管理使用，审计与交付单使用脱敏引用。复用原站点绑定权限和部署侧受控流程，以实名工单传递核验依据，按既有管理权限在产品侧单独确认，不增导航。

**标准宿主的关联方式**　核验任务由管理员预先建立，限定组织、企业目录中已核实的人员、应用、目标 Agent、经批准的 issuer 和截止时间。只在该应用存在待核任务时，认证成功但未绑定的请求可在拒绝响应中显示一次性非敏感关联号。服务端只保存对应受限候选，不给出人员信息或任务清单。员工通过已实名的企业工单把关联号交回原任务。管理员比对工单提交人、目标应用和 AS 的独立登录事件，确认同一受控人员、同一次事务和实发主体，再原子消费任务与关联号。关联号仅定位记录，不能证明身份或换取任何凭据。禁止按时间接近或“唯一待核任务”猜配。

同一应用多人并发时分别记录，错配、跨应用、过期或重用均拒绝。宿主无法显示关联号或 AS 无可信事件对应时，只允许受控预导入或继续原合法入口，不要求站点账号，不从宿主提取令牌。沿用标准授权请求，不改宿主 state、scope 或回调地址。核验与审计记录按企业留存上限清除。

### 1.2 服务授权与已有合同

**B 状态同步**　按 [REQ-0250 §2](lucy-20261211-moz-freshness-and-unified-journey-spec.md) 由后台按获准产品列表同步。先核服务范围，在接收快照时复核产品与绑定代次。按环境、服务授权版本、产品和视图隔离读模型，过期或获知失权即停止使用。Moz 单侧调整到 Lucy 知悉之间受刷新间隔和快照硬过期时间约束，前次失败不得延长快照。需立即停用时先在 Lucy 撤回本地同步及展示资格。问数请求只读本地快照，不由问题或用户输入触发对外取票、探测或请求。用户同时具备该产品、已发布视图和对应数据访问权才可获得允许的状态字段，行域受限时不暴露全量计数、源标识、其他视图或未授权血缘。服务拒绝或水位缺失时显示未知，保留合法问数。模块关闭不出字段。

<a id="batch"></a>
**C 送审资格**　按 [REQ-0249 §2](lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md) 顺序执行。模块开启后先验受信自动化主体、目标客户端、`lucy.staging.submit` 及本地显式 `data_modeling_publisher` 写权，再校验载荷。首次取得有效写权沿用 [AUTH-07 §7.2](../design/design-2026-12-12-permission-authorization-architecture-spec.md) 的共同提交、旧凭据持久撤销和新凭据显式签发。外部 AS 不参与本地事务，切换前签发的访问令牌不得因新增写权直接获权。新主体通过独立注册或可信签发时间和绑定生效界限证明为切换后重新取票，同秒无法判断则重取。无法证明时保持禁用。

授权登记按[统一架构 §3.6](../access-control/enterprise-oauth-architecture.md#cost)。Moz 冻结后产生无权的交接清单，Lucy 治理人员通过受控交接核对制品来源与摘要。单项或合单均按明确选中行写入本地资格，服务方无权签发。批准资格只允许投递该制品，未改变独立审批。现有手动与静态通道不因开启 OAuth 隐式取得新资格。

**传递与恢复**　按[受控交接](../access-control/enterprise-oauth-architecture.md#exchange)通知及确认逐项修订。Lucy 的决定先提交，失败通知进待补发清单，权限不因回执缺失回退。OAuth C 按该节在工具参数及成功批次 JSON 中传递 `eligibility_id` 和 `eligibility_revision`。拒绝缺项、错行及非当前修订，绝不以最新资格替换请求引用。原身份或资格失效且结果未明按[权威对账](../access-control/enterprise-oauth-architecture.md#reconcile)取得写入截点及核对回执。历史缺口或跨主体证据不足只能待核。

**状态与核验点**　待核对 → 已批准 → 已暂存。拒绝、过期、暂停与撤销分别留痕。审批提交须核对清单修订、目标产品、授予者现权和明确的有效窗口。按行原子写入，部分失败时返回每行结果，重试仅核对失败行。历史资格不能随备份回退复活。已暂停或失效的行重新确认后产生新修订，原业务键不变。绑定切换和资格撤销都必须在暂存提交与回执发送前重验。

**幂等与资格分离**　以环境、目标实例及原业务键查重，在同一写屏障中核发布标识、版本、摘要及资格修订。相同业务键不得因令牌、服务或资格代次变化创建第二份暂存。无权、过期或错批均不得投递或披露旧回执。已落批只允许有权主体获取相同批次的已核实状态，不重置审批。回执丢失时，原主体代次和原资格修订有效可按原键及原内容有界重试，已落批返回同一批次。失效、拒绝、回执冲突或重试耗尽仍未决再按 [Moz §3](https://github.com/Forrest219/project-moz/blob/main/docs/specs/spec-017-enterprise-oauth.md#submit) 对账。

## 2. MCP 发现与 OAuth 2.1 资源授权

1. 以外部 HTTPS 规范地址为资源标识，如 `https://data.example.com/mcp`。OAuth 入口缺凭据返回 401 和 `WWW-Authenticate: Bearer resource_metadata="https://data.example.com/.well-known/oauth-protected-resource/mcp"`。该公开文档只列规范 resource、授权服务器列表、支持的 scope 等必要元数据。反向代理子路径按资源路径构造，禁止从不受信 Host 推导。
2. 预检依据[通道矩阵](../access-control/enterprise-oauth-architecture.md#profiles)。宿主按 [MCP 授权规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) 发现 AS 元数据或 OIDC Discovery，使用已登记客户端和精确回调。试点优先预注册，需动态接入的宿主另验客户端元数据文档或受控注册。绑定事务、一次性 state、PKCE S256 与预期 issuer。换票前核对回调 iss，声明支持却缺失或实际值不符时拒绝。未声明且缺失时仅继续原已绑定的授权事务。授权与换票均携带同一资源指示。刷新时保持目标和原授权上限。
3. 使用成熟库和固定信任配置，首期按 [RFC 9068](https://www.rfc-editor.org/rfc/rfc9068.html) 验证签名 JWT 访问令牌。校验访问令牌类型、非对称算法白名单、签名、issuer、唯一目标、exp、iat、可选 nbf、jti、sub、client_id 和所需 scope。使用 `at+jwt` 或 `application/at+jwt` 访问令牌类型。声明映射未经验证不能复用站点 ID Token 的校验器。拒绝 ID Token、站点 Cookie、刷新令牌和其他资源令牌。协议或声明差异先桥接，禁止直接放宽验证。
4. 首期 scope 为 `lucy.query`、`lucy.staging.submit`。前者只覆盖核准的问数工具，后者只覆盖 C。初始化和工具枚举使用同一身份并过滤。B 仅按 Moz SPEC-017 的受限范围申请 `moz.capabilities.read`、`moz.status.read` 或 `moz.freshness.read`，不得获准读取样本。其他治理写操作保持原渠道，完成等价覆盖前禁止切断旧通道。令牌 scope 只缩小授权，每个操作仍要命中一条完整本地授权分支。错令牌返回 401，缺 scope 返回 403 和 `insufficient_scope`，一次列全当前操作必要 scope。人员不得申请服务写入范围。本地绑定或授权不足时不得引导反复扩权。对象不可见沿用原防枚举合同。存量凭据的错误语义保持原状。
5. 宿主保管刷新令牌并执行轮换或重新登录。Proxy 不存刷新凭据。服务单独向固定 AS 申请短期令牌，优先使用受管签名密钥。任何原始令牌、授权码、秘密、原始声明或回调参数均不得流入 MCP 工具、KTX、日志或交接包。

## 3. 核心流程（伪代码）

```text
admit(request):
  channel = fixed_ingress(request)
  if channel.static: return existing_static_contract_with_shared_agent_budget(request)
  principal = verify_access_token_for_resource_or_401(request, channel)
  binding = require_active_binding_and_issuance_epoch(principal, channel)
  grant = require_current_channel_grant_and_scope(binding, principal, request)
  if request.initialize:
    result = prepare_bound_session_with_filtered_capabilities(grant)
  else:
    if request.requires_session: require_present_session(request)
    if request.has_session: require_same_subject_client_resource_and_generation(binding)
    if request.enumerates:
      result = filter_by_current_scopes_and_grants(grant)
    else:
      operation = classify_registered_action_or_deny(request)
      if operation.staging: require_module_enabled_and_publisher_before_payload(binding)
      grant = require_one_complete_local_branch_and_scope(binding, operation, target)
      if operation.staging:
        validate_bundle_and_exact_eligibility_revision(grant, request)
        result = commit_or_deduplicate_under_write_barrier_after_recheck(grant, request)
      else:
        enforce_existing_subject_and_grant_budgets_for_metered_actions(grant)
        result = execute_with_existing_limits_and_authorized_snapshot(grant, request)
  return release_each_part_under_current_policy_and_durable_audit(grant, result)
```

**统一发送检查**　所有受保护响应（含静态入口、初始化、枚举、分片与回执）在每次释放前按同一屏障复核凭据、主体及代次、适用范围、对象现权、策略和适用的资格修订，完成规定的脱敏耐久审计后才交付。撤权先提交或必要审计失败则不释放受保护内容，废弃未交付会话，记录拒绝。已提交的暂存按原批核对，不能回滚成未发生。

[既有身份解析](../../webui/server/proxy/identity.ts) 使用凭据摘要，[Proxy](../../webui/server/proxy/mcp-proxy.ts) 还使用令牌相关预算与会话键。OAuth 侧分离稳定授权标识和单次凭据指纹。稳定标识由受信主体、客户端、资源、绑定代次及服务端授权记录确定，不能由调用方提供。同一授权续期维持问询预算和原身份上限。历史静态、OAuth、换宿主及重建会话共用同一 Agent 已消耗的主体上限，保留各凭据独立的更窄限制。续期缩权时立即裁剪，新增权限需按对应生效代次重新准入，换主体或客户端须重新建立会话。无可证明连续性时重建会话，沿用主体预算上限。旧会话标识本身不发权。

## 4. 撤权、容量和失败恢复

- 本地撤权提交后，下一请求和未交付结果按 AUTH-08 重验。授权写入前复核，已完成事务保留幂等凭据与审计。禁止凭旧快照复活权限。按[统一计时合同](../access-control/enterprise-oauth-architecture.md#timing)分别记录 T0、T1、T2，另核对该人员在各宿主、站点、会话与静态凭据上的停用证据。离线 JWT 的残余窗口从 AS 停止签发起，最长为剩余有效期加允许时钟偏差。最大票龄与偏差按逐环境预算卡执行，演练值见统一架构。站点 ID Token 沿用原校验。要求即时外部撤权时须另配可信事件或在线检查并先实测，站点会话仍按原 D08。
- 按 issuer 和配置代次隔离 JWKS。正常热路径不逐次联网。未知 kid 合并并限频刷新，最多补取一次，失败时只可在有效缓存期内校验已知且未撤销的密钥。超时、过期、错误签名与配置损坏均不得放行。依赖不可用给出可重试的安全拒绝，限制重试和并发。保留不依赖 IdP 的本地恢复。
- 依赖桥接的入口按[桥接责任](../access-control/enterprise-oauth-architecture.md#bridge)列出映射、停用和取钥负责人。撤权传播失去保证时，停用受影响绑定并清除相关快照，保留本地恢复入口。不得放开旧认证作为自动替代。
- 记录时间、关联号、通道、配置版本、主体类别及脱敏标识、客户端、资源、操作、策略版本、结果和原因。区分取钥失败、失效凭据、绑定失败和本地拒绝。按通道观察成功率、耗时分位、取钥次数、轮换失败和撤销传播延迟。审计故障沿用现行写入门禁。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 手工配置 Token | 企业登录或继续原宿主，报告入口不变 | 问数面 ↑／报告面 ＝，整体 ＝ | SC-03、10 原入口对照 | — |
| P2 治理方 | 维护角色与口径 | 新增主体核验与批次资格维护，语义定义不变 | 权限授权面 ↓／语义口径面 ＝，整体 ↓ | SC-01、05、08、19、20、23 | 预导入、逐项合单和人工预算核算。原授权路径保留 |
| P3 运维方 | 轮换静态凭据 | 新增 IdP 和密钥维护，可分阶段定位故障 | 交付运维面 ↓／运行观察面 ↑，整体 ↓ | SC-09～12、21～26 | 预检、试用、回退、本地恢复、桥接值班与旧通道演练 |
| P4 管理层 | 核对原口径及结果 | 两者保持，缺失水位如实说明 | 口径质量面 ＝／业务结果面 ＝ | SC-07、12 | — |

按[画像 §4.4](../governance/user-personas.md)触发产品级复核。P3 增量限自选接入，默认升级无强制迁移，纯 MCP、本地所有者、历史送审及独立恢复路径仍须可用。设计上不违反主路径优先，若无恢复主体或历史任务无可用入口，禁止该方向切换。

## 验收标准

[用例与判据](../qa/uat/suites/req0362-enterprise-oauth/cases.md) 为 SC-01～26 的唯一明细。01～04 覆盖配置、登录和资源发现，05～06 验证本地权限与连续性，07～08 验证跨仓范围和送审，09～12 验证撤权、迁移、故障与审计，13～18 核对首次绑定、通道能力、快照、批次资格及双向恢复。19～26 覆盖实际交接、成本、全入口停用、旧身份失效、核验关联、服务停用和桥接故障。最低兼容覆盖按[架构 §4](../access-control/enterprise-oauth-architecture.md#compat)，预算及证据按[测试台夹具](../qa/uat/suites/req0362-enterprise-oauth/fixtures.md)。厂商版本与客户 SLA 在对应环境启用前单独签收。

## Terminology Compliance

This feature follows [产品术语规范](../../webui/docs/00-product-terminology-standard.md).
New terms: 无新增可见术语。OIDC、OAuth、MCP 及身份对象名沿用原名，后续如有可见面变更按规范增加翻译防御。
