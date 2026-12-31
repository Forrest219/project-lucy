# MCP 当前身份与权限自查（self_identity_get）Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v1.1 |
| 阶段 | S5 |
| 稳定 ID | REQ-0376 |
| 台账号 | 无 |
| 目标版本 | v0.46.0 · P1 · 0.46-MCP 非核心 |
| 日期 | 2026-12-31 |
| 状态 | S5｜功能合同已收口（2027-01-01 [DI-11 三版配对 60 轮与存量归因](../qa/uat/suites/self-identity/runs/2027-01-01-req0376-paired60.md)、[收口记录](../reviews/2027-01-01-req0376-s5-closure-record.md)；前序 FAIL 原判保留）；UAT：**PASS WITH GAP**（Agent 旅程排序短名为存量，转 [REQ-0388](../backlog/entries/REQ-0388-region-followup-aggregate-sort-key.md)）；功能合同收口 ≠ 可上线。 |
| 独立终审 | [2026-12-31 四轮终审与闭合记录](../reviews/2026-12-31-req0376-s2-independent-review.md) |
| 授权边界 | 委托人确认 [ADJ-033](../governance/arch-decisions.md) 主体自助服务域、`self_` 与首期唯一工具 `self_identity_get`；2026-12-31 批准终审定稿至 S2，并明示授予 S3 开发授权（与 REQ-0179 同期实施并推进至 S5 收口）。功能合同已收口（2027-01-01）；未授权发布。 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §2、§4、§6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6、§8、§9 · [设计系统](../../webui/docs/design-system/README.md) |
| 设计章节 | [10 按钮](../../webui/docs/design-system/10-components-button.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) · [20 配置页](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 架构对齐 | ADJ-033 · MCP §4.1 · MCP §6.5 · MCP §6.1 · MCP §6.2 · MCP §6.3 · MCP ADR-04 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-10 · AUTH-11 · AUTH-12 · AR-05 |
| 验收夹具 | [lean](../qa/uat/suites/self-identity/fixtures.md)，复用已有卷，小批量自建隔离身份，见[规模基线 §0](../qa/uat/scale-baseline.md) |
| 基于材料 | [需求来源与背景](../backlog/entries/REQ-0376-self-identity.md#来源与背景) · [REQ-0179 v0.4](lucy-20261203-mcp-initialize-current-identity-spec.md) · [范围勘误](../backlog/README.md#非核心范围勘误) |
| 配对 Plan | [实施计划](../plans/lucy-20261231-self-identity-plan.md) |
| 测试台 | [UAT-SUITE-SELF-IDENTITY](../qa/uat/suites/self-identity/suite.md) · [首轮跑次](../qa/uat/suites/self-identity/runs/2026-12-31-codex-di.md) · [补证跑次](../qa/uat/suites/self-identity/runs/2026-12-31-req0376-supplementary-uat.md) · [2027-01-01 受影响场景复验](../qa/uat/suites/self-identity/runs/2027-01-01-req0376.md) · [主干与候选归因复核](../qa/uat/suites/self-identity/runs/2027-01-01-req0376-attribution.md) · [受控负载复验](../qa/uat/suites/self-identity/runs/2027-01-01-req0376-controlled.md) |

## 产品取舍

任务：只有 MCP 入口的分析师换到另一台电脑，想在问数前确认“现在用的是哪个 Agent、有哪些角色、能查什么、这枚 Token 何时到期”，并把核对信息交给运维。

取舍：保留 [LUS-001 步骤 01、05](../stories/LUS-001-query-to-daily-analysis.md) 一步问数。按需增加一个无参数只读工具，沿用握手身份格式、目录与实际权限裁决。无需新增门户、管理权限或每轮前置调用。

可验证结果：同一 Agent 的两枚凭据能分别对账，角色变化后可重新核对。受限用户看不到其他主体或隐藏资产，合法查询仍可完成。以 SC-01、03、05、08、10 为核心对照。

## 闭口层级

- 层级：功能合同
- 本条承诺：已认证问数方在当前连接中能安全核对本人身份、凭据及生效访问范围，并知道下一步怎么查。
- 本条出口：SC-01～12 的纯 MCP、真实宿主、角色授权页与 API、权限与故障对照，以及与 REQ-0179 的联合验证。
- 不在本条出口：站点账号、个人工作台、其他 Token、签发续期、自查工具申请或写入权限、逐查询行策略解释、新增自查 REST 接口、自助配额账单及平台发布取证。
- 上线关系：本条收口不表示可上线。

## 1. 与 REQ-0179 的分工

| 用户意图 | 依据与动作 | 边界 |
|---|---|---|
| “我是谁、什么角色” | 已有 Current Identity 时按 [0179 §2](lucy-20261203-mcp-initialize-current-identity-spec.md) 直接回答，注明连接时点。缺段且已获授时可调用本工具 | 握手保持原格式、降级路径、禁披露字段和预算，不追加实时查询 |
| “重新核对现在的权限、用的哪枚凭据、何时失效” | 发现本工具后调用一次，以调用时成功结果为准。若与握手有差异，说明时间差，必要时重连 | 失效、撤权或恢复失败后不得引用旧卡声称仍有权限 |
| “具体有哪些表、字段和指标” | 根据本次可用动作指向目录、结构读取，再由实际查询裁决 | 仅见目录不代表能执行查询。不可见的动作不引导调用 |
| “查昨天华东收款” | 仍走现有问数路径 | 自查失败不阻塞独立合法问数，认证失败仍按网关拒绝 |

0179 已获授权并交付实现，原 SC 与跑次单独判断。两项共用身份投影合同与测试身份，两项可分批实施、分别关闭入口，验收依赖单向。0376 的完整验收含同版联验，0179 按原合同独立验收。两者同版时执行联合对照。任一未就绪均不宣称联验通过。0179 不承担本工具的授权、目录、时效或错误处理。

## 2. 工具与准入合同

### 2.1 已批准的命名与工具边界

按 [MCP 总纲 §6.5](../design/design-2026-12-11-mcp-capability-architecture-spec.md) 核对新增工具。ADJ-033 只确定能力域、前缀及首期工具名，功能定稿采用显式授予，不扩大既有职责。

| 审查项 | 结论 |
|---|---|
| 角色与职责 | 问数、治理或运维人员通过 MCP 核对当前认证 Agent。自动化身份按实际凭据核对。站点身份、岗位、同一持有人的其他 Agent 均不参与授权。基础准入由权限事实源裁决，见 §7 |
| 能力域与复用 | Self Service（`self`）限当前主体。目录授权与自查权可以不同，故不附加到目录工具。管理其他 Agent 仍须治理授权。复用 0179 角色格式，不增加权限、配额或凭据子工具 |
| 命名与执行 | `self_identity_get` 符合域、资源、后置只读动词三段式。只读元数据，无发布事务或运行探针。复用网关信封并明确时点与可读性。旧草案名从未发布，不登记别名 |
| 协议原语 | 凭据、撤权状态和可见范围需在调用时重新核对，使用 Tool。握手文本保留连接时快照，不挂载可缓存的身份 Resource |

### 2.2 准入与执行规则

- 唯一工具名 `self_identity_get`，能力标识 `cap.self.identity.get`，Self Service 域（`self`）、Meta 类、只读、非表触达，不开题、不消费查询轮次。遵守现有元数据并发、限流、审计与 integration 容量规则。发现说明写清“仅当前连接，不能找回密钥”。不添加项目名前缀或新别名。
- 输入 `{"type":"object","properties":{},"additionalProperties":false}`。只接受省略 arguments 或空对象。会话号、宿主声明、站点登录及对话文本均不能选择主体。对有效请求信封，在原始参数分流前只判形状，禁止读取参数值作业务输入，禁止进入 question／followUp 捕获、原文摘要、指纹、问询行或上游。即使只带采集字段也拒绝。原公共信封错误优先，已认证且有权时才报告参数错误，未授权时不泄露 Schema 或输入值。
- 沿用现有角色管理权限，经授权的治理者在适用角色 `allow.tools` 中显式列出规范名。多个有效角色中至少一个授予即可。没有角色时，只有符合既有旧式直配准入且 `user.allow.tools` 明列此名才可自查。角色路径不叠加直配。无角色也无直配、单双角色字段冲突、无效角色或策略失效均按原错误拒绝。普通用户无需站点账号、目录权或运维权限。
- 无隐式准入。历史 `*`、角色模板、Owner、委托、`allow.ops`、目录权及注册表声明均不能代替显式授权。全局禁用、未分类、绝对拒绝、认证失效与主体停用优先。判定须使用通配展开前的显式事实。未升级配置时所有身份维持原访问行为，不自动填权。新建、预设、系统模板（含 `lucy_admin`）与旧卷补写均须排除此项。治理者在既有角色页主动勾选，或在该项可授且可见时手动全选，确认保存后明列规范名才计显式配置。仅打开、取消、无关保存及历史全选不得补授。禁用本工具指撤去显式授予或全局拒绝，不新增独立开关。
- `canonical` 和 `legacy` 都只用同一中性名，interactive 和 integration 同规则。发现、直调、提示与恢复共用判定。未获授时不列、不推荐、直调拒绝。`r1-frozen-v1` 是离线兼容检查清单，非第三种会话模式。保留原清单与原身份，不能凭清单绕过服务端授权。
- 只读取本次认证主体及已生效策略。身份、角色、来源、凭据和可见动作必须属于同一已确认快照。配置已保存但未确认生效时不得宣称生效。遇撤权屏障、代次不明、授权编译失败、全局策略降级（`degradedGlobal`）或访问配置待恢复（`isAccessRecoveryRequired`），发现阶段同步隐藏且直调全卡失败，不得因归属 Meta 类放行不完整卡片。可选资料不可得时按 §3 降级，不得用旧卡补齐。

## 3. 返回合同

沿用网关成功信封，返回以下逻辑对象。结构化数据与供宿主阅读的文本来自同一脱敏投影。时间点为 UTC RFC 3339，展示转换时须标注时区。仅有签发日期时保留 UTC 日历日。所有可空字段均不得用推算值填补。

| 字段 | 含义及取值来源 |
|---|---|
| `as_of`、`instance_label` | 本次服务端核对时点及允许公开的实例显示名。仅当 `webui/config/branding.yaml` 显式覆写且读取有效（`valid_override`）时取 `productTitle`（空则回退 `productName`），经单行化与安全校验后返回；未覆写、缺失、损坏或不可读时均为 null，不输出默认“Lucy WebUI”，不回显地址、文件路径或内部部署标识 |
| `agent.id / display_name / created_at` | 本次认证 Agent。空显示名回退 id。首期因现行授权快照（YAML 与既有 WAL `agents` 表）未独立记录可区分迁移导入与原生新建的同代创建来源，`created_at` 固定返回 null（明确“未记录”）；未来接入独立同代原生创建来源后再按同代原生创建证据输出。绝不用迁移/恢复导入时点、历史聚合、Token 签发（含 `MIN(issued_at)`）或首次使用替代，也不是自然人注册时间 |
| `roles[]` | 与 0179 同源的已绑定授权角色 `id / description`，兼容 role 和 roles、按标识去重及 Unicode 码点排序，说明可空。确无绑定返回空数组。角色绑定不证明每个动作均已获准 |
| `credential.label / created_at / created_date` | 仅本次唯一匹配行的安全名称和签发信息。带时区的时刻归一为 UTC 写 created_at，仅有 YYYY-MM-DD 则只写 created_date，不补午夜。两者互斥，证据不足均为 null。续期不能把续期时点写成签发时间。重名凭据不承诺仅凭标签唯一识别 |
| `credential.token_hint` | 首期固定 null。管理列表核对片段不进入消费 MCP，禁止输出完整或部分密钥、任何 Token 哈希、可操作的凭据标识及其他 Token 信息 |
| `credential.expiry_state / expires_at / remaining_seconds` | `dated` 返回认证所用截止时点，秒数为 ceil((截止毫秒 − as_of 毫秒)/1000)。仅日期按当日 UTC 23:59:59.999。准确匹配记录中明确依[认证规则](../../webui/server/proxy/token-expiry.ts)无期限（含缺省、空、never 等）才返回 `no_expiry`。若认证仍可可靠复验但展示资料缺失，返回 `unknown`。后两态时间和秒数均 null。非法日期、无法核实有效性、到达截止均拒绝 |
| `access.actions[]` | 取本次会话实际可列工具名，按 profile 投影、去重、按码点排序。不得直接返回授权配置或旧会话缓存。无法建立可信投影则失败。只表示入口可用，具体对象仍须独立授权。敏感子动作、隐藏工具、运维 grant 明细不返回 |
| `access.scope_state / sources[]` | `complete / partial / unavailable / not_granted`。限目录权限内可见的连接和语义来源规范标识项，每条含 `connection`（已获准 `connectionId`）、`source`（已获准 `sourceName`）、`query_access`、`row_scope`，不额外扫盘读显示描述，规则见下。无目录授权时不暴露来源、数量或名称 |
| `limits`、`next_steps[]` | `limits.row_limit` 取当前 `workloadClass` 经[查询上限策略](../../webui/server/proxy/query-limit-policy.ts)确认的统一 `maxLimit`（不可核实时为 null）；`limits.timeout_ms` 因当前无对主体统一对外承诺的固定查询超时上限，首期固定 null。提示按权继续发现、重新连接、联系运维核对或续期。不得建议把 Token 发给运维 |
| `support_ref` | 仅使用既有可对外请求关联号，缺少则 null。可转交摘要限公开实例名、Agent ID、核对时点和关联号。凭据片段、角色与数据范围默认不进转交摘要 |

### 一次核对示例

以下是合成数据中的逻辑结果，省略协议外层。此例有目录权限和查询入口，只允许读部分销售数据。签发记录只精确到日期，核对片段不披露。

```json
{
  "as_of": "2026-12-31T08:00:00Z",
  "instance_label": "销售分析演示环境",
  "agent": {"id": "demo_a", "display_name": "分析员甲", "created_at": null},
  "roles": [{"id": "r_sales", "description": "销售分析"}],
  "credential": {
    "label": "办公电脑", "token_hint": null,
    "created_at": null, "created_date": "2026-12-01", "expiry_state": "dated",
    "expires_at": "2027-01-02T08:00:00Z", "remaining_seconds": 172800
  },
  "access": {
    "actions": ["data_catalog_list", "data_query_run", "self_identity_get"],
    "scope_state": "complete",
    "sources": [
      {"connection": "sales_db", "source": "collections", "query_access": "allowed", "row_scope": "restricted"}
    ]
  },
  "limits": {"row_limit": 1000, "timeout_ms": null},
  "next_steps": ["可用 data_catalog_list 查看目录。续期请联系签发方，无需发送密钥。"],
  "support_ref": "demo-request-01",
  "support_summary": {
    "instance_label": "销售分析演示环境", "agent_id": "demo_a",
    "as_of": "2026-12-31T08:00:00Z", "support_ref": "demo-request-01"
  }
}
```

对应回答可写为“你当前以分析员甲（demo_a）连接销售分析演示环境，授权角色为销售分析。可查询 sales_db 的 collections 来源，行范围受限，单次查询上限 1000 行。Agent 创建时间未记录。当前凭据名为办公电脑，签发于 2026 年 12 月 1 日，将于 2027 年 1 月 2 日 16:00（北京时间）到期，还剩 2 天。请勿发送凭据原文。”

### 范围、时效与降级

1. `sources` 仅为授权来源摘要。先核对该身份是否具有**来源发现**授权。只有连接列表权、没有来源发现权时也返回 `not_granted` 和空数组，不能从动作名称猜测对象权限。按实际获授的发现通道裁剪，不得合并未授别名。双 profile 展示各自可用目录动作，无可用动作则不推荐。
2. 在已生效的权限快照上读取按连接、schema、语义来源、物理表完整四元组去重并按这四项码点排序的有界摘要。只暴露已获准的连接与语义来源规范名。不同连接同名不合并。同一展示键对应多个对象而不可消歧时省略并标 `partial`。不得泄露底表、内部 schema 或未授权数量。
3. 候选上限 11 个，最多展示前 10 个，不为凑满扫描或翻页。仅完整性已证、无后页且无遗漏时为 `complete`，此时空列表才表示可见目录为空。截断、后页未知或裁剪遗漏为 `partial`。无同代有界投影、目录冷态未就绪或局部故障为 `unavailable` 并返回空数组。不可将目录故障或拒绝说成没有数据。禁止请求内全量扫描、排序、查业务库或触发刷新。实现必须提供可用正例，不能永久只回不可用。
4. `query_access` 是该来源基础查询资格。完整工具和来源授权分支成立才是 `allowed`，确定不具备为 `denied`，无法证明为 `unknown`。不同角色的工具和资产不可拼接。`row_scope` 仅对可查询且能核实最终行约束的来源区分 `restricted` 和 `unrestricted`，其他一律 `unknown`。复用现行按来源合并后的行域及个人限制，不推断实际查询结果。逐查询解释归 [REQ-0279](../backlog/entries/REQ-0279-row-policy-scope-explainability-and-field-error-attribution.md)。
5. 返回对象采用字段白名单。名称、标签、说明仅作数据，按 0179 单行化、转义控制符和 Markdown。敏感或疑似密钥的可选文本置 null，显示名回退安全 ID。必填标识无法安全披露则拒绝。禁止记录原始参数值、认证头、密钥及其片段、其他凭据或未脱敏响应。保留原受限审计必需归因。转交摘要由服务端仅按 §3 白名单生成 `support_summary` 对象，缺项为 null，不能声称可控制外部宿主转发整段对话。

## 4. 核心流程（伪代码）

```text
公共准入 → Bearer、入口审计、主体和信封检查
识别工具后在采集前保留参数是否合法的布尔值，不采集原值
检查全局策略降级（degradedGlobal）与待恢复状态（isAccessRecoveryRequired），任一命中即拒
核对工具显式授权、拒绝规则、再判参数
锁定本次唯一凭据匹配与同代有效权限（记录快照代次与匹配 expires_at），取服务端 as_of
投影身份、凭据元数据、可列动作和有界来源摘要
按白名单构造文本、结构化结果及转交摘要，缓冲全部响应
安装响应释放守卫（beforeFlush）：复查 barrier.isCurrent()、isTokenExpired(matchedExpiresAt, now)、
  已确认快照代次及匹配凭据 expires_at 一致性
准备前复查上述有效性 → 耐久写入 response_prepared → 发送前触发 beforeFlush 再次核实
若断连、撤权、停用、到期、续期致快照漂移或未能确认，丢弃整卡并走失败终态
否则一次发送，按真实交付结果写终态，不跨请求缓存
```

[公共准入](../../webui/server/proxy/admission.ts)在分派前对未知、吊销和过期凭据统一返回 401，不披露具体原因。已认证的工具拒绝和参数错误复用原授权与输入错误信封。全局策略降级与待恢复状态按原策略拒绝。审计接收或准备失败走原 503，断连不再发卡。由于既有[撤权屏障](../../webui/server/proxy/authorization-barrier.ts)仅追踪收窄写操作、不感知自然时钟到期或非收窄续期，本工具通过[响应提交释放守卫](../../webui/server/security/response-commit.ts)（`observeResponseRelease` 的 `beforeFlush`）在准备前与首字节发送前独立复核时钟到期与快照/凭据有效期一致性；准备后发生到期、续期、撤权、主体更替、失效或代次变化时一律丢弃旧卡、走原 `authorization_revoked` 失败回执并提示仍有效主体以新状态重试或重连。失败不回退旧卡，不把 prepared 当作 delivered。其他合法请求独立判定。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；跨子面方向不一致时按子面分列。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：不知当前 Token 名称、到期时间与实时生效范围，换设备或变权后需联系管理员代查名册。报告面：仅通过 Live Report 固定 URL 访问 | 问数面：在原 MCP 客户端按需调用 `self_identity_get` 核对 Agent、角色、当前凭据与有界权限摘要并继续正常问数。报告面：未触碰 Live Report 固定 URL 与 Viewer Session 路径 | P1·问数面 ↑／P1·报告面 ＝ | SC-01、SC-03、SC-05、SC-10 | — |
| P2 治理方 | 权限授权面：需在后台名册逐项帮问数方反查凭据与生效角色；角色页尚无主体自查工具选项。语义口径面：在语义层/Wiki/Skill/Eval 控制台维护口径 | 权限授权面：凭转交摘要快速核对实例、Agent 与时点，在既有角色页按需显式勾选授予或撤销，零隐式扩权。语义口径面：未触碰语义层/Wiki/Skill/Eval 维护路径 | P2·权限授权面 ↑／P2·语义口径面 ＝ | SC-02、SC-08、SC-09；`webui/src/components/RoleToolGrants.tsx` | — |
| P3 运维方 | 运行观察面：排障缺少标准脱敏核对摘要，且用户易在工单中误发凭据原文。交付运维面：通过 Docker/K8s、`/api/health`、`/api/version` 与备份恢复运维 | 运行观察面：获得服务端白名单 `support_summary` 与请求关联号，原有审计与披露边界不变。交付运维面：未触碰部署编排、镜像出包、探针或备份恢复路径 | P3·运行观察面 ↑／P3·交付运维面 ＝ | SC-06、SC-09 | — |
| P4 管理层 | 通过概览、审计摘要与业务报表评估口径质量与结果 | 质量指标、口径覆盖率、审计聚合与业务结果报表路径均未变更 | ＝ | SC-10、SC-11（未触碰报表与指标聚合逻辑） | — |

## 6. 验收标准

| 编号 | 可观察结果 | [对应 UAT](../qa/uat/suites/self-identity/cases.md) |
|---|---|---|
| SC-01 | 普通用户在真实客户端自然语言自查，识别当前 Agent、角色、创建时间与凭据，不需站点账号 | DI-01 |
| SC-02 | 角色页与 API 显式授予、撤销可核对。自查仅发现与调用 `self_identity_get`，拒绝旧候选名，无目录授权仍可自查。禁用、越权参数与非对象输入被拒，合法请求可恢复 | DI-02 |
| SC-03 | 同一 Agent 多凭据及多 Agent 并发不串号，片段不披露，签发精度、剩余时间与无期限语义正确 | DI-03 |
| SC-04 | 历史资料缺失、同 ID 重建及无角色均如实呈现，异常标签不可改变指引或泄密 | DI-04 |
| SC-05 | 目录、实际查询资格与行限制严格区分，跨角色不拼权，不展示隐藏对象 | DI-05 |
| SC-06 | 到期边界、撤销、禁用及无效认证不产生身份结果，重新获准后可恢复 | DI-06 |
| SC-07 | 目录截断、不可用、确空、未授权分别可判，不访问业务库，不误报 | DI-07 |
| SC-08 | 握手和按需自查同代一致。变更后不读旧权限，在途切代无混合响应，重连可核对 | DI-08 |
| SC-09 | 回执、留痕、支持摘要和握手各遵守披露边界，无旁路或额外凭据复制 | DI-09 |
| SC-10 | 不依赖握手身份段，双 profile 及 integration 行为符合约定。模板、预设、升级无新增授权，正常问数不强制自查 | DI-10 |
| SC-11 | 局部对照与受影响 MIP 实测共同证明原问询、预算、容量和隔离边界保持 | DI-11 |
| SC-12 | 0179 完整、基础降级、integration 和关闭路径按原合同联验，自查授权独立 | DI-12 |

## 7. 来源与实施边界

- 显式授权按 §2.2 执行。撤权与重授通过原治理路径完成。角色保存校验（`webui/server/admin/roles.ts` `validateRoleAllow`）与运行时 ACL（`policy.denyTools`）双层拦截 `defaults.deny_tools` 全局禁用工具，防止经由手填或直接调用管理 API 绕过。权限热路径、共享认证索引和响应释放涉及的 MIP 依 Plan 复核，不把文档结论用作运行证据。
- 普通与 split＋WAL 均须在本次认证匹配点以完整匹配事实确定唯一记录，仅传请求内安全元数据。一次记录的多种表示去重，不同记录命中同一凭据时整卡拒绝。严禁以标签、哈希前缀、客户端或会话反查。不得为自查向数据面复制凭据库、增加密钥传输、打开管理 API 或审计库。签发资料缺失走 §3，不能借故关闭有效期限复核。
- `agent.created_at` 边界：现行 YAML 配置与 WAL `agents` 表（`webui/server/access-store/wal-schema.ts`）均无区分迁移导入与原生新建的同代创建来源字段，且 `wal-document.ts` 投影受 `access_config_digest` 校验约束。本非核心 P1 **不改动核心 WAL 表结构**、不污染兼容 YAML 摘要，首期 `agent.created_at` 固定返回 `null`（明确“未记录”）；严禁用迁移/恢复导入时点、按 ID 聚合的最早审计历史、Token 签发（含 `MIN(tokens.issued_at)`）或首次使用时间充数。未来若单立 WAL 创建来源增量并接入只读旁路投影，再按同代原生创建证据输出。
- `instance_label` 仅取 `webui/config/branding.yaml` 显式覆写且状态为 `valid_override` 的公开显示名，未覆写或不可读返回 `null`；`limits.row_limit` 取当前 `workloadClass` 经 `resolveQueryLimitPolicy()` 确认的统一 `maxLimit`，`limits.timeout_ms` 首期固定 `null`。
- [管理侧片段合同](lucy-20261102-token-display-hint-spec.md)不扩展至本工具。自助续期、主动临期提醒、历史变更、精确个人配额、WAL 创建来源表结构改造、个人门户和自动授予均不在此次定稿范围。

## 交互合同

- 路由：/admin/roles/new、/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：治理者在既有「允许的 MCP 工具」区授予或撤去本人自查，消费侧仍只需 MCP。
- 状态：首访：新建默认未选，存量按显式配置回读；空：提示选择所需工具；加载：等候候选；错误：保留草稿并说明原因；0 条：说明无可授工具；成功：保存后回读；部分：保留其他选择
- 主动作：沿用角色保存区唯一提交 primary，不做新控件、导航、Tab 或门户。
- 决定信息：可授时在角色工具选择器现有「其他」组展示唯一规范名 self_identity_get 及选择状态，同步校正底部静态说明以覆盖已授只读自查能力，没有旧别名。全局禁用时不可授。
- 术语：沿用已登记的授权角色和 MCP 工具，协议名加翻译防御。
- 台账：无新台账
- 状态维度：草稿、持久授权与运行时生效分别核对，同一状态维度不得互相否定。

## 元素清单

- E1｜/admin/roles/new｜首访｜允许的 MCP 工具｜新建与预设均不默认勾选
- E2｜/admin/roles/new｜空｜允许的 MCP 工具｜未选任何工具时沿用工具必选提示，不自动补权
- E3｜/admin/roles/new｜加载｜允许的 MCP 工具｜候选加载中不自动修改草稿
- E4｜/admin/roles/new｜错误｜允许的 MCP 工具｜候选读取或保存失败时说明原因，保留原选择，不声称授权已生效
- E5｜/admin/roles/new｜0 条｜允许的 MCP 工具｜无可授项时在面板内显式说明受限原因，不提供绕过全局拒绝的选项，手填与 API 保存同步拦截全局禁用项
- E6｜/admin/roles/new｜成功｜允许的 MCP 工具｜保存后回读显式工具清单，按生效状态复核发现和调用
- E7｜/admin/roles/new｜部分｜允许的 MCP 工具｜仅选择部分工具时不扩大范围，其他勾选保持
- E8｜/admin/roles/new｜主动作｜允许的 MCP 工具｜勾选或全选只改草稿，沿用原保存动作
- E9｜/admin/roles/new｜决定信息｜允许的 MCP 工具｜可核对规范名和勾选状态，名称完整且有翻译防御
- E10｜/admin/roles/:roleId｜首访｜允许的 MCP 工具｜如实回读显式授权，只读模板不可编辑
- E11｜/admin/roles/:roleId｜空｜允许的 MCP 工具｜未选任何工具时沿用工具必选提示，不自动补权
- E12｜/admin/roles/:roleId｜加载｜允许的 MCP 工具｜候选加载中不自动修改草稿
- E13｜/admin/roles/:roleId｜错误｜允许的 MCP 工具｜候选读取或保存失败时说明原因，保留原选择，不声称授权已生效
- E14｜/admin/roles/:roleId｜0 条｜允许的 MCP 工具｜无可授项时在面板内显式说明受限原因，不提供绕过全局拒绝的选项，手填与 API 保存同步拦截全局禁用项
- E15｜/admin/roles/:roleId｜成功｜允许的 MCP 工具｜保存后回读显式工具清单，按生效状态复核发现和调用
- E16｜/admin/roles/:roleId｜部分｜允许的 MCP 工具｜仅选择部分工具时不扩大范围，其他勾选保持
- E17｜/admin/roles/:roleId｜主动作｜允许的 MCP 工具｜勾选或全选只改草稿，沿用原保存动作
- E18｜/admin/roles/:roleId｜决定信息｜允许的 MCP 工具｜可核对规范名和勾选状态，名称完整且有翻译防御

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`

### What This Change Follows

- 角色新建与详情页沿用既有 PageHeader、单主提交动作（primary）与次级预设/全选按钮层级，不新增导航、Tab、卡片或新视觉原语。
- 「允许的 MCP 工具」面板的加载、空、错误、0 条受限提示均在面板内就地展示原因，保留用户草稿，不以静默空列表冒充可授状态。
- `self_identity_get` 归入既有「其他」分组并使用 `notranslate` + `translate="no"` 翻译防御，保持既有配置页信息密度与排版。

### Exceptions (If Any)

- 无。不新增设计系统模式或破例样式。

### Follow-up Needed

- 以上交互评审为设计审阅。管理侧仅增加既有工具选择器的候选项，获 S3 开发授权实施后以 DI-02、10 的前台、API 及 MCP 联合证据，以及 Plan 浏览器验证与 `npm --prefix webui run lint:design-system` 判定。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无。沿用 Agent、授权角色、角色标识、核对片段、最终行约束。工具名仅作协议标识。

## 修订记录

2026-12-31 v1.1 第四轮独立对抗复审闭合修订：按 `origin/main`（`1d3c45955` / `0.46.0-preview`）同步基线；首期锁定 `agent.created_at = null`（不改核心 WAL 表结构）；明确 `beforeFlush` 复核在途时钟到期与续期快照漂移；补齐 §5 四画像 6 列复合判定与 `Design System Compliance` 四段式；钉死 `instance_label`、`access.sources` 规范名、`limits`、`degradedGlobal` 阻断及 `RoleToolGrants`/`validateRoleAllow` 全局禁用防绕过边界。

2026-12-31 v1.0 终审修订，明确授权、时间精度、披露边界、目录开销与联合验收。

2026-12-31 v0.2 按 ADJ-033 从数据访问域移至主体自助服务域，统一规范名、能力标识、示例与反例。仅文档变更。

2026-12-31 v0.1 立稿，登记 REQ-0376 与 REQ-0179 联验边界。
