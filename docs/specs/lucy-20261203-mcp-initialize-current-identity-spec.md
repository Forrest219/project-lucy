# MCP initialize 注入 Current Identity Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP initialize 注入 Current Identity Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | 2026-12-03 产品澄清（优先问数方；通道＝initialize 注入；披露＝显示名＋id＋角色；范围＝仅 MCP）；[`07-mcp-auth-proxy-spec.md`](../../webui/docs/07-mcp-auth-proxy-spec.md) §4.4；P1-75 指引截止／基础降级；[REQ-0119](../backlog/entries/REQ-0119-integration-mcp-capacity-backpressure.md) integration 静态指引；[`user-personas.md`](../governance/user-personas.md) |
| 适用范围 | Lucy MCP Proxy 对 `initialize` → `result.instructions` 的改写；问数方（含 integration）握手身份可见性 |
| 输出位置 | docs/specs/lucy-20261203-mcp-initialize-current-identity-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | **v0.1-draft。仅登记与起草，供评审。未终稿确权；未获开发授权；禁止改运行代码。** UAT：NOT RUN。≠ 可上线 |
| 关联需求 | [REQ-0179](../backlog/entries/REQ-0179-mcp-initialize-current-identity.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-mcp-initialize-current-identity-plan.md) |
| 测试台 | [UAT-SUITE-MCP-INIT-IDENTITY](../qa/uat/suites/mcp-initialize-current-identity/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：凡开启 instructions 注入且握手成功写出 `instructions` 的路径（interactive 完整／基础指引，以及 integration 静态极简指引），均包含机器可识别的 `## Current Identity` 段，字段与 `access.yaml` 中该 Token 对应 Agent／角色一致；问数方可据此回答「我是谁／有哪些角色」，无需新增 MCP 工具。
- 本条出口：SC-01–SC-10（见 §6）。
- 不在本条出口：WebUI 账号菜单／站点角色澄清；`lucy_whoami` 或 `_meta` 结构化 whoami；宿主 UI 是否默认展开 instructions；Visible Scope 摘要模式（REQ-0135）；改 ACL／行策略语义。
- 上线关系：本条收口不表示可上线；≠ 治理方身份混淆已解决。

## 1. 背景与目标

问数方（P1）主路径是纯 MCP。现网 `initialize` instructions 披露 Visible Scope（连接／来源／示例），但不披露 **Agent 显示名、Agent id、授权角色列表**。用户只能从过滤后的资产间接猜权限，或依赖管理员打开访问治理名册。目标：连上即可在 instructions 中看到标准身份卡。

## 2. 信息合同

### 2.1 段标题与形状

在 `# Lucy Data QA Runtime Instructions` 正文中、`## Visible Scope`（若存在）**之前**插入：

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

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-03 | 初稿供评审；委托人要求暂不开发 |
