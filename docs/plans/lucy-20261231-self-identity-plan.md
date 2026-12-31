# MCP 当前身份与权限自查（self_identity_get）Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | REQ-0376 |
| 台账号 | 无 |
| 目标版本 | v0.46.0 · P1 · 0.46-MCP 非核心 |
| 日期 | 2026-12-31 |
| 状态 | S2｜v1.0 终稿已确权，未获开发授权 |
| 独立终审 | [2026-12-31 三轮终审与闭合记录](../reviews/2026-12-31-req0376-s2-independent-review.md) |
| 授权边界 | 委托人确认 [ADJ-033](../governance/arch-decisions.md) 主体自助服务域、`self_` 与首期唯一工具 `self_identity_get`，批准目标版本与文档起草。2026-12-31 授权终审、优化与文档定稿。未授权实施、实测、开线或发布。 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §2、§4、§6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6、§8、§9 · [设计系统](../../webui/docs/design-system/README.md) |
| 设计章节 | [10 按钮](../../webui/docs/design-system/10-components-button.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) · [20 配置页](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 架构对齐 | ADJ-033 · MCP §4.1 · MCP §6.5 · MCP §6.1 · MCP §6.2 · MCP §6.3 · MCP ADR-04 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-10 · AUTH-11 · AUTH-12 · AR-05 |
| 验收夹具 | [lean](../qa/uat/suites/self-identity/fixtures.md)，复用已有卷，小批量自建隔离身份，见[规模基线 §0](../qa/uat/scale-baseline.md) |
| 需求台 | [REQ-0376](../backlog/entries/REQ-0376-self-identity.md) · [v0.46.0 增补](../backlog/README.md#非核心范围勘误) |
| 配对 Spec | [当前身份与权限自查](../specs/lucy-20261231-self-identity-spec.md) |
| 验收 | [UAT-SUITE-SELF-IDENTITY](../qa/uat/suites/self-identity/suite.md) · SC-01～12 · NOT RUN |

## 产品取舍

任务：问数方在当前连接核对 Agent、权限和凭据，能将问题交给运维定位。

取舍：先确认本人访问策略与可披露字段，再按需投影，保留原有开题和目录路径。

可验证结果：两枚凭据可分别核对，拒绝路径不泄密，正常查询可继续。继承[配对 Spec](../specs/lucy-20261231-self-identity-spec.md#产品取舍)。本计划描述获授权后的顺序，当前只交付文档。

## 目标

让普通问数 Agent 在原客户端按需核对当前凭据和实际权限，形成可交给运维的最小摘要。保留原握手、问数和管理操作的独立性。与 [0179 Plan](lucy-20261203-mcp-initialize-current-identity-plan.md) 共用对照样本、身份格式与一次联验窗口，分别记账。无需启动个人工作台或 REST 功能。

## 开工前置

1. 以 [Spec §7](../specs/lucy-20261231-self-identity-spec.md#7-来源与实施边界) 为边界。复核现行授权入口、明确授予的可配置性和披露范围，禁止自动发权或扩展管理权限。新增来源、凭据片段披露或更改权限模型须重新评审。
2. 独立终审通过并回链后仍须单独取得 S3 开发授权及相应验证授权。0179 另查自身阶段与授权，不能代做其握手改造。版本负责人复核七项容量与共同文件归属，不改变 0198 的核心优先级。
3. 开工和合入前核对 main、两项 Spec 版本、已生效策略来源与部署形态。独立工作树、独立 Compose 项目和凭据。对照组保留原始首败，记录 SHA、镜像、配置、客户端与身份代号。禁止使用生产数据或以治理身份代替消费身份。

## 设计依据与实现落点

以 main `20502561c` 为只读核对基线。下列差距是设计输入，未宣称已解决。

| 现有入口 | 已核事实与后续动作 |
|---|---|
| [认证匹配](../../webui/server/proxy/identity.ts#L363) · [确认快照](../../webui/server/proxy/identity.ts#L391) | Identity 有标签与哈希前缀，确认索引未保留创建时间和核对片段。不能凭前缀、标签或会话再找第一条。核实本地与隔离进程的匹配点，以请求内唯一引用取最小投影，防止扩大普通日志和内部传输。确认快照还有委托调用方，需隔离影响 |
| [请求准入](../../webui/server/proxy/admission.ts#L461) · [代理入口](../../webui/server/proxy/mcp-proxy.ts#L16820) | Bearer、审计持久化、主体解析先于分派。保留失败顺序。查清实际注入的 identifyBearer 及作用代次，验证切代、断连和持久化失败均不会发出旧卡 |
| [工具表](../../webui/server/mcp/tool-registry.ts#L53) · [授权](../../webui/server/proxy/acl.ts#L310) · [会话投影](../../webui/server/proxy/mcp-proxy.ts#L5121) | 现有 minLegacyGrant 与工具授权匹配，不能假定注册即有本人自查权。在通配展开前核对显式规范名，统一发现、直调、引导、拒绝及审计。区分角色与无角色直配，旧配置、通配或纯 ops 身份不自动获得自查。核对不自动新增可发放的管理权限或站点入口 |
| [Agent 时间线](../../webui/server/admin/agents.ts#L750) · [Token 展示](../../webui/server/admin/tokens.ts#L150) · [片段校验](../../webui/server/admin/token-display-hint.ts) | 不复用管理响应或读取名册。核对片段固定 null。签发日期与时刻互斥，日期截止按认证语义。仅对有同代原生创建证据的 Agent 返回创建时间，迁移、重建缺证时明确未知 |
| [0179 Spec](../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) · [0179 用例](../qa/uat/suites/mcp-initialize-current-identity/suite.md) | 由先获授权的一方维护纯身份格式样例，第二方复用并核对差异。已实现时复用格式函数，未实现时用固定样例做单项检查，保留联验缺口。共享代理改动串行合并，后合入方复跑两套受影响路径 |

### 实施检查点

- A 批在 [原始 tools/call 分流](../../webui/server/proxy/mcp-proxy.ts#L9718)识别自查入口。禁止先剥离采集键再把非法输入当成空对象。只传形状判定，按原拒绝顺序对外报错，不写 question、followUp、原参数或额外问询行。分别验证授权配置可写、发布确认、生效及撤销。
- B 批在两条认证路径检测跨记录重复匹配，不改其他调用方的认证结果。签发资料按唯一匹配记录最小投影，缺失只影响相应展示。原生 WAL 新建、迁移导入和旧式配置分组对照。响应进入[原审计提交屏障](../../webui/server/security/response-commit.ts#L378)，在准备前和准备后发送前分设故障点，覆盖到期、续期、撤销、变更、断连和持久化失败。结果过期必须整卡丢弃。
- C 批复用权限与对应目录通道的来源资格。在既有策略生成阶段按完整来源键生成有界、同代的授权摘要，随已确认代次发布或失效。最多保留 11 个候选及完整性、就绪信息，不建无界主体缓存。访问时只读摘要，复核连接可用性。禁止直接调用[先全量过滤排序再分页的目录路径](../../webui/server/proxy/acl.ts#L3957)。工具发现投影不得为此触发额外全库存扫描。加入目录计数、查询资格、行域合并、留痕白名单测量。
- D 批只在同版两项均就绪时联验。固定账号、角色、来源与配置，仅切换注入及自查授权。0179 独立 PASS 不要求 0376；0376 的 DI-08、12 需要真实 0179。证据缺失按 BLOCKED 登记，不能拿单项代替联验。

### 注册表迁移范围

[REQ-0252 的 S5 合同](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md#21-注册表声明结构)与[原计划](lucy-20261212-mcp-tool-registry-and-compatibility-plan.md)的四域六前缀是 0.44 存量基线。ADJ-033 只为本项增量扩展，不改旧版证据。当前 [ALLOWED_CANONICAL_PREFIXES](../../webui/server/mcp/tool-registry.ts#L18) 及 [ToolDomain](../../webui/server/mcp/tool-registry.ts#L37) 尚未接入第五域。

未来获开发授权后，A 批先验证新增域与前缀、保留未知前缀拒绝及既有分类，再登记 `cap.self.identity.get` 与唯一规范名 `self_identity_get`。核查发现、直调、指引、建议、审计归因、角色工具投影及协议快照，禁止将草案旧名作为隐藏入口。新域不能自动赋予任何权限。不得为此改写冻结客户端清单。

A 批追踪[管理候选](../../webui/server/admin/mcp-tools.ts#L65)与[角色选择器](../../webui/src/components/RoleToolGrants.tsx#L96)的投影，复用已有选择和保存。核查手动全选与预设的区别。显式排除[模板工具集合](../../webui/server/admin/role-templates.ts#L75)、默认预设及[旧卷补写](../../webui/server/admin/ensure-system-formal-roles.ts#L246)自动授予，不影响既有工具。D 批在真实前台逐项核对 E1～18，分别记录操作到可见反馈、候选与保存 API 耗时及生效后 MCP 结果，执行设计系统检查。

## 实施批次与出口（均未开始）

| 批次与责任 | 前置 | 动作与退出条件 | 验收 |
|---|---|---|---|
| A · MCP 与权限 | 开工前置满足 | 先固定普通、拒绝、无目录及旧客户端的发现与直调对照，再连通单一工具注册、授权与关闭路径。不增加别名或强制开题，拒绝后可恢复 | SC-02、10 |
| B · 认证与身份 | A；与 0179 对齐格式 | 先覆盖同标签、双凭据、重复记录、旧资料、重建和切代，再实现同代白名单投影与响应前复核。无跨请求卡片缓存、无持久化凭据副本 | SC-01、03、04、06、08 |
| C · 数据权限与审计 | B | 先制作用例区分目录、工具、查询资格及行限制，再接有界摘要和安全下一步。无法确认的字段降级，认证与审计失败保持拒绝。完成日志、错误与转交摘要差集核验 | SC-05、07、09 |
| D · 代理与 QA | A～C，联合项另需 0179 同候选 | 接入会话可见性引导，避免覆盖握手规则。先执行 Day-0，再按风险分级补齐真实客户端、双路径、升级和联验。获准后同步代理协议说明与帮助，不修改 KTX | SC-01～12，重点 SC-08、10、11、12 |

## 风险与回退

- 凭据或权限误披露、切代混用、实际问数阻断均停止扩展。通过已验证策略关闭自查的发现、直调和引用，保留原身份段与问数。若公共路径受影响，回退本批实现至已验证候选，复核原撤权保护、审计、合法问数及 0179，保留失败记录。
- 目录故障只关闭可选投影。若存在额外全量扫描、热路径放大或附加审计复制，停止放行并重新评审。不得放宽认证、清空角色或重置卷来消除失败。
- 任何修订若要求扩大 0179 的字段、注入开销或主路径调用次数，先单列终稿差异复审，原终审不能覆盖新增承诺。

## 验收

按[用例](../qa/uat/suites/self-identity/cases.md)逐项记录预期、实得、首败、修订与复测。基础对照采用同环境、同身份、同数据的既有合法目录与查询，并独立记录新增自查成本。本设计涉及共享认证匹配与权限快照，按 linked 执行[受影响 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)。至少覆盖原合法问数、目录发现、权限变更后再问和并发容量的对照，DI-11 不能替代专项。版本发布 MIP 独立。

## 完成定义

1. 文档定稿只至 S2，不转入实施。需求、索引、范围勘误、用例及双向链接一致，测试台 NOT RUN。
2. 未来功能收口要求授权完整、自动化回归和 DI-01～12 均有可信证据，适用专项通过。0179 原验收与联合结果分列，缺联验不得判整套通过。关闭与恢复均验证，真实问数可用。
3. 出现失败按治理保留首败和返工状态，修复后先复验原任务再扩展。独立核对台账后再申请功能收口。本条收口不表示可上线。

## 浏览器验证

- 路由：/admin/roles/new、/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：未执行
