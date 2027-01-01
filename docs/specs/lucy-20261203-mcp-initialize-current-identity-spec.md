# MCP initialize 注入 Current Identity Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP initialize 注入 Current Identity Spec |
| 文档类型 | Spec |
| 版本 | v0.4 |
| 目标版本 | v0.46.0（2026-12-28 委托人批准自 v0.45.0 推迟） |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 架构对齐 | MCP §4.4 · MCP ADR-01 · MCP ADR-04 · 治理面 §2.1 |
| 本轮文档授权 | 2026-12-25 v0.45.0 Batch 3 S2 终稿确权（纯文档定版；不发运行开发授权，不实施、不执行 UAT） |
| 撰写日期 | 2026-12-03（定版 2026-12-25） |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | 2026-12-03 产品澄清（优先问数方；通道＝initialize 注入；披露＝显示名＋id＋角色；范围＝仅 MCP）；[`07-mcp-auth-proxy-spec.md`](../../webui/docs/07-mcp-auth-proxy-spec.md) §4.4；P1-75 指引截止／基础降级；[REQ-0119](../backlog/entries/REQ-0119-integration-mcp-capacity-backpressure.md) integration 静态指引；[REQ-0251 v0.2 S2](lucy-20261212-ops-duty-separation-and-host-ops-spec.md)；[REQ-0262 v0.4 S2](lucy-20261212-codename-stop-bleeding-spec.md)；[`user-personas.md`](../governance/user-personas.md) |
| 适用范围 | MCP 网关对 `initialize` → `result.instructions` 的改写；问数方（含 integration）握手身份可见性 |
| 输出位置 | docs/specs/lucy-20261203-mcp-initialize-current-identity-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | **S5** |
| 状态 | S5｜功能合同已收口（2026-12-31 隔离 Docker lean UAT 与 23 项单测全部 PASS，见[跑次报告](../qa/uat/suites/mcp-initialize-current-identity/runs/2026-12-31-req0179-lean-uat.md)与[收口记录](../reviews/2026-12-31-req0179-s5-closure-record.md)；原终审见 [`2026-12-25-req0179-s2-independent-review.md`](../reviews/2026-12-25-req0179-s2-independent-review.md)）；UAT：**PASS**；功能合同收口 ≠ 可上线。 |
| 关联需求 | [REQ-0179](../backlog/entries/REQ-0179-mcp-initialize-current-identity.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-mcp-initialize-current-identity-plan.md) |
| 测试台 | [UAT-SUITE-MCP-INIT-IDENTITY](../qa/uat/suites/mcp-initialize-current-identity/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：凡开启 instructions 注入且握手成功写出 `instructions` 的路径（interactive 完整／基础指引，以及 integration 静态极简指引），均包含机器可识别的 `## Current Identity` 段，字段与 `access.yaml` 中该 Token 对应 Agent／角色一致；问数方可据此回答「我是谁／有哪些角色」，无需新增 MCP 工具。
- 本条出口：SC-01–SC-10（原义见 §6）及本轮 SC-11–SC-15（见 §10）；增量与原项分列，均需后续实际证据，本次不执行。
- 不在本条出口：WebUI 账号菜单／站点角色澄清；`lucy_whoami` 或 `_meta` 结构化 whoami；宿主 UI 是否默认展开 instructions；Visible Scope 摘要模式（REQ-0135）；改 ACL／行策略语义。
- 上线关系：本条收口不表示可上线；≠ 治理方身份混淆已解决。

## 1. 背景与目标

问数方（P1）主路径是纯 MCP。现网 `initialize` instructions 披露 Visible Scope（连接／来源／示例），但不披露 **Agent 显示名、Agent id、授权角色列表**。用户只能从过滤后的资产间接猜权限，或依赖管理员打开访问治理名册。目标：连上即可在 instructions 中看到标准身份卡。

## 2. 信息合同

### 2.1 段标题与形状

在现网已去代号化的领域中性顶层标题 `# MCP Gateway Data QA Runtime Instructions`（与 `main @ 2a8feae9` `webui/server/proxy/mcp-proxy.ts:4372,4643` 及 `REQ-0262` v0.4 S2 一致，替代历史 `# Lucy Data QA Runtime Instructions`，且不随 `branding.yaml` 动态改写以保护机器解析锚点稳定）正文中、`## Visible Scope`（若存在）**之前**插入：

```text
## Current Identity
- Agent: <displayName> (`<agentId>`)
- Roles: <roleEntry>[, <roleEntry>…] | (none)
```

另附一句宿主旁白（可与静态核心规则同区，不另立三级标题亦可）：用户询问「我是谁／什么角色／哪个 Agent」时，**直接依据本段回答，不必再调工具**。

### 2.2 字段规则

| 字段 | 来源 | 规则 |
|---|---|---|
| `displayName` | `access.yaml` 用户 `name` | 非空字符串；异常缺失／空白时回退为 `agentId` |
| `agentId` | 用户 `id` | 必填；与管理员 Agent 名册对账 |
| `roleEntry` | 用户 `role`／`roles` 解析后的角色标识集合（去重、稳定排序） | 每条：若对应 Role 存在非空 `description`，写成 `<description> (<roleId>)`；否则只写 `<roleId>`。无绑定 → `Roles: (none)` |

稳定排序：按角色标识 Unicode 码点升序（与实现单测锁定同序，避免抖动）。

### 2.3 明确禁止写入本段

- Token 原文、明文密钥、完整 hash
- Token label／设备名（本轮不做；避免与身份卡混淆；后续若加须另立 SC）
- 权限散文、表／工具／连接清单（仍只在 Visible Scope 或既有规则段）
- WebUI 登录账户、所有者／运维等**站点角色**
- 把「角色标识」称作「Role Name」或暗示 yaml key 可为任意中文名（术语见 §8）

## 3. 注入点与降级

### 3.1 改写面

- 仅 Lucy MCP Proxy 改写 `initialize` 的 `result.instructions`（既有 `writeInitializeResponse`／instructions 注入管线）。
- 不修改上游 KTX 源码；不新增 MCP 工具；不改 WebUI。

### 3.2 必须覆盖的指引路径

| 路径 | 条件 | 身份段 |
|---|---|---|
| interactive 完整指引 | 动态构建成功 | **必须**含 `## Current Identity` |
| interactive 基础指引 | 截止／容量满／构建失败／陈旧证明等降级 | **必须**含同一字段合同的身份段（可与完整路径共拼装函数） |
| integration 静态极简指引 | `workloadClass=integration`（REQ-0119 OQ-7／SC-13） | **必须**含同一身份段；不得因「极简」省略 whoami |

身份解析只依赖 Token→Agent 已解析身份 + 当前 `access.yaml` 角色表，**不得**依赖 catalog／skills 扫描，**不得**单独占用 `INSTRUCTIONS_WORK_MAX_CONCURRENT` 的「重活」语义（可与现有身份解析同路径同步完成）。

### 3.3 开关与失败关闭

- 仍受 `LUCY_ENABLE_INSTRUCTIONS_INJECTION` 约束；注入关闭时本功能不另开半开态开关（整段 instructions 策略不变）。
- Agent 禁用、Token 吊销、握手期间授权代次失效：沿用现有 `revoked`／`disconnected`／`stale` 行为，**不得**发出过期身份卡。

### 3.4 非目标（宿主展示）

合同约束的是 **instructions 文本一定含身份段**。宿主客户端是否在 UI 默认展开 instructions **不在本条验收内**；不得因某宿主折叠 instructions 而主张本条 FAIL。

## 4. 主路径可用性

- 本条只增加 instructions 文本，不收紧工具可见集、不新增拒绝码、不改变查数 ACL。
- 合法问数在注入后须仍可用（SC-08）：对照 Agent 完成至少一次授权范围内的 catalog／query 路径。
- 身份段拼装失败不得把本来可成功的握手变成不可用：若极端情况下无法解析显示名，按 §2.2 回退；若连 `agentId` 都不可用，则该握手本就不应成功写出正常 instructions（沿用既有鉴权失败）。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：不知 Token 对应哪个 Agent／哪些角色，只能猜 Visible Scope 或问管理员。报告面：未触碰 | 问数面：握手 instructions 含标准身份卡，可自助对账。报告面：不变 | P1·问数面 ↑／P1·报告面 ＝ | SC-01–SC-07、SC-09 | — |
| P2 治理方 | 仍靠访问治理名册解答「你是谁」；站点角色混淆未解 | 问数自助后支持工单减少；WebUI 身份面本轮不变 | ＝ | SC-10；本条明确不做 WebUI | WebUI 混淆另立需求，不挡本条 |
| P3 运维方 | 运行／交付面不涉及 | 不变 | ＝ | 不改部署／探针／出包 | — |
| P4 管理层 | 概览／审计展示不变 | 不变 | ＝ | 不改审计聚合语义 | — |

## 6. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 已知夹具 Agent Token 完成 `initialize` 后，`instructions` 含 `## Current Identity`，且 `Agent:` 行显示名与 id 与 `access.yaml` 一致 |
| SC-02 | 同夹具角色列表与配置一致；含 `description` 时格式为 `说明 (角色标识)`；多角色按 §2.2 稳定排序 |
| SC-03 | 无角色绑定 Agent → `Roles: (none)` |
| SC-04 | 人为触发 interactive 基础指引降级时，身份段仍在且字段与完整路径一致（同 Token／同配置世代） |
| SC-05 | `workloadClass=integration` 的静态指引路径亦含同一身份段；`tools/list` 可见集合同仍遵守 REQ-0119（本条不放宽／不收紧工具集） |
| SC-06 | `LUCY_ENABLE_INSTRUCTIONS_INJECTION=false` 时不出现「半截」身份段（与关闭注入的既有行为一致） |
| SC-07 | 身份段不含 Token 原文／完整 hash；不含站点角色文案 |
| SC-08 | 对照问数：注入后授权范围内主路径查数（或至少 `lucy_catalog`／等价可见目录工具）仍可用 |
| SC-09 | 拼装／改写路径有单测覆盖：有名／无名回退、单／多角色、description 有无、`(none)`、完整＋基础两条 |
| SC-10 | 开发授权落地后回写 `webui/docs/07-mcp-auth-proxy-spec.md` §4.4；术语符合 §8；不把本条宣传为 WebUI whoami 已交付 |

## 7. 导航 IA

不增删一级／二级／页内分页 Tab。**不触发**导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；仅改 MCP Proxy `initialize` instructions 文本；本条非 WebUI，默认不做浏览器 UAT。
- 不改变：WebUI 页面、导航、组件、按钮、表单及现有 WebUI 错误提示。

## 伪代码豁免

- 本条为 instructions 文本合同与注入路径覆盖，无独立多步算法状态机；核心拼装为既有指引管线上的参数化字符串格式化，不触发「核心流程（伪代码）」强制小节。

## 8. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None（段标题 `Current Identity` 为 instructions 内英文锚点，与现有 `Visible Scope` 并列；产品叙述使用「当前身份」／Agent／角色标识／说明，不引入「Role Name」主术语）

翻译防御：Agent id、角色标识、工具名、`## Current Identity` 等专业英文／标识在若未来进入 WebUI DOM 时须 `translate="no"`；本条无 WebUI DOM。

## 9. 与既有条目边界

| 条目 | 关系 |
|---|---|
| REQ-0135 Visible Scope 摘要 | 正交；本条不改 Scope 行格式或摘要模式 |
| P1-75／interactive-read-resilience | 复用截止／容量／基础指引；本条要求基础路径也带身份 |
| REQ-0119 integration 静态指引 | 本条要求极简指引仍含身份；不改容量／预算合同 |
| REQ-0170 企业三档角色 | 正交；站点 Admin／Ops／Explorer ≠ 本段 ACL 角色 |


## 10. v0.45.0／P1-A 文档优化合同

### 10.1 四类核心用户与 Before／After

依据 [MCP 总纲 v0.4 §1.3–1.5／§3](../design/design-2026-12-11-mcp-capability-architecture-spec.md)。本条是平台 instructions 身份说明，**不是 REQ-0182 子条，不新增 whoami 工具**，不改数据／控制授权或职责包 WebUI。

| 核心用户／场景 | Before：原设计差集 | After：可核对的承诺 |
|---|---|---|
| Explorer 赵六；EXP-02／04、STORY-02／07 | 连接成功后仍需猜“我是哪个 Agent”，可能为此额外探查工具 | 依据同一握手已确认身份段说明 Agent 与授权角色，不要求用户学表名或另调 whoami；原业务问数继续成交，SC-11 |
| 数据部门 Ops 王五；OPS-03、STORY-04／05 | 排查错身份／交接易混淆站点档、职责包和 Agent Role | 只列实际解析的 Agent／Role；不同兼岗组合仍以实际 grant 裁决；身份说明不宣称可做什么，SC-12／13 |
| 系统运维李四；STORY-01／06 | 指引降级可能让技术问题变成“身份不明” | 完整／基础／integration 三路径同字段合同，拼装不等目录扫描或重活容量，SC-11／14 |
| CIO 张三；CIO-01／04、STORY-05 | 身份卡可能被当成授权凭据或当前实时权限证明 | 当前段是握手时已确认快照，不是可转授凭据；撤权仍实际 ACL／会话裁决，不因旧文字保留权限；SC-12／13 |

### 10.2 身份快照、覆盖与兼容顺序

1. 三指引路径共用已鉴权的 Token→Agent 与当前已提交 Role 表；字段、空值、排序与回退继续以 §2 为准。读取实际 Role ID，不根据“系统运维职责包”等模板名、自报岗位或目标命名表构造虚拟角色。职责名不自动写入 Role 集。
2. 身份段只表述握手时已确认的身份，不能被模型解释为所有后续调用的实时授权证明；Role 变更后的实际调用仍由现行最新权威策略裁决。新一次合法 initialize 用当次已确认配置生成新段；本条不发明持续推送或为刷新身份新增会话协议。
3. 底层鉴权失败、吊销、禁用或握手授权代次失效，沿既有失败路径，不输出过期正常身份卡。显示名／description 缺失回退仍不破坏本来合法的握手；身份格式化不依赖 catalog／Wiki／Skill，也不新增重活占槽或网络探测。
4. 注入关闭仍整段关闭，不另开身份旁路。模型可以据段回答身份问题，但不能由 Role 名推导未验证的库表／工具权利；需要权限解释时沿现有可见范围与诊断合同。本条不泄露 Token 原文／完整 hash，不将 WebUI 登录账户或站点角色混入。

### 10.3 SC 增量与后续验证设计（本次不执行）

| ID | 可打假的判据 |
|---|---|
| SC-11 | 同一冻结身份在 interactive 完整、基础降级与 integration 三路径字段等值；Agent 询问“我是谁”可引用该段且不增加 whoami 工具；同身份原目录／合法查询成交 |
| SC-12 | 已有 data+ops 单钥、分人角色、显式获授 Explorer 均显示实际 Role 集；模板／岗位／职责名不产生虚构授权；合法 Role 变更后的新握手反映新集，旧文字不能绕过当前 ACL |
| SC-13 | 吊销／停用／握手期间授权代次失效沿原错误合同；正常新凭据能重新握手并完成原范围任务；证据无明文／完整 hash／站点身份，不从角色名猜表权限 |
| SC-14 | catalog／Skill 不可用或指引重活容量满时，基础身份仍可按已鉴权事实拼装；无新增扫描／重活占槽；缺显示名合法回退、关闭注入无半截身份段，问数主路径不退化 |
| SC-15 | 三条指引路径的顶层标题统一为现网去代号标题 `# MCP Gateway Data QA Runtime Instructions`（不含 `"Lucy"`／`"Project Lucy"`，与 `REQ-0262` v0.4 一致），且修改 `branding.yaml` 任意品牌配置后，`## Current Identity` 段锚点与字段格式保持恒定不漂移 |

最低充分档 **lean**，复用已有 Docker 卷；小批量有名／无名、单／多 Role、无 Role、integration 与降级夹具；水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续先 Day-0 三路径身份与合法查询／吊销负控，再补原 SC 与增量；本条纯 MCP 无新增 WebUI，不强制浏览器。本次只文档优化，不运行客户端、初始化夹具或执行 UAT，测试台保持 NOT RUN，不据单测设计或宿主展示叙事为用户已验。

## 11. `main @ 2a8feae9` 代码基线校准与上游 S2 对齐

1. **顶层标题校准**：现网 `webui/server/proxy/mcp-proxy.ts`（L4372 `buildBasicInstructions`、L4643 `buildRoleAwareInstructionsUntimed`）已完成去代号，使用 `# MCP Gateway Data QA Runtime Instructions`。本 Spec §2 与 SC-15 统一对齐该现网标题，避免与 `REQ-0262` v0.4 及现网测试冲突。
2. **无重活身份拼装、插入回退与缓存安全锚点**：
   - `Identity`（`webui/server/proxy/identity.ts:106`）仅承载 `userId`、`tokenLabel`、`tokenHashPrefix`、`workloadClass` 等鉴权句柄；Agent 显示名（`users[].name`）、角色列表（`users[].roles`）及角色说明（`roles[id].description`）位于进程内已热读缓存的 `AccessConfig` 快照中。
   - `buildBasicInstructions()`（`mcp-proxy.ts:4367`）保持身份无关的进程级预构建缓存；`decideInitializeInstructions` 降级分支（`mcp-proxy.ts:4503`）与 `integration` 静态极简路径（`mcp-proxy.ts:14333–14340`）应在预构建文本之上做逐请求轻量拼装，**不得**原地改写缓存、**不得**新增无界 `Map<agentId, string>` 缓存、**不得**触发 catalog/skills I/O 或阻塞式重载，也**不得**占用 `INSTRUCTIONS_WORK_MAX_CONCURRENT = 20` 槽位。
   - **无 `## Visible Scope` 时的确定性插入回退**：存在 `## Visible Scope` 时插入其前；不存在时（如 `buildBasicInstructions()` 与 `integration_static`）插入在顶层标题 `# MCP Gateway Data QA Runtime Instructions` 之后、首个 `## ` 节之前，防止静默丢段。
   - **字段清洗与快照兜底**：拼装前对 `displayName` 与 `role.description` 做单行化（折叠换行与控制字符、转义反引号），防止破坏 Markdown 结构；快照未命中显示名时回退 `<agentId>`，角色缺失时输出 `(none)`。
3. **与 `REQ-0251` v0.2 S2 对齐**：`Roles:` 行仅输出 `access.yaml` 中实际解析的 Role ID，绝不把 `REQ-0251` 的职责包名称或虚拟岗位注入为 Role。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.4 | 2026-12-25 | v0.45.0 Batch 3 终稿确权（S2）：补充 `架构对齐` 头；校准 §2/SC-15 顶层标题为现网 `# MCP Gateway Data QA Runtime Instructions`；补充三路径无重活拼装基线并吸收独立对抗评审 Minor 意见（无 `Visible Scope` 确定性回退插入、单行化清洗、禁止无界按身份缓存）；独立评审 `PASS WITH MINOR`（零 Major） |
| v0.3-draft | 2026-12-12 | v0.45.0 去代号演进补齐：顶层指引标题改为领域中性并与 `branding.yaml` 解耦，新增 SC-15；保持 S0 阶段不变 |
| v0.2-draft | 2026-12-12 | v0.45.0／P1-A：按总纲 v0.4 优化职责、Before／After、精确授权及主路径／恢复验收设计；仅文档授权，阶段 S0、UAT NOT RUN，不实施、不执行 UAT |
| v0.1-draft | 2026-12-03 | 初稿供评审；委托人要求暂不开发 |
