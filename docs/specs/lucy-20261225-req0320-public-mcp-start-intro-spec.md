# REQ-0320：公开 MCP 接入首页（`/start`）Spec

| 字段 | 值 |
| --- | --- |
| 文档类型 | 功能合同 Spec |
| 稳定 ID | `REQ-0320` |
| 版本 | `v0.2` |
| 阶段 | S5 |
| 状态 | S5｜v0.2 正式 UAT 通过并已收口（2026-12-28 候选 7a3691e67；ST-R0 + ST-01–ST-10；[UAT 报告](../qa/uat/suites/req0320-public-mcp-start-intro/runs/2026-12-28-7a3691e67/report.md) · [S5 复盘](../reviews/2026-12-28-req0326-0320-s5-closure.md)） |
| 目标版本 | 待排期 |
| 架构对齐 | MCP §4.4 · ADJ-005 |
| 关联 Backlog | [`REQ-0320`](../backlog/entries/REQ-0320-public-mcp-start-intro.md) |
| 关联 Plan | [`lucy-20261225-req0320-public-mcp-start-intro-plan.md`](../plans/lucy-20261225-req0320-public-mcp-start-intro-plan.md) |
| 关联 UAT | [`UAT-SUITE-REQ0320-PUBLIC-MCP-START-INTRO`](../qa/uat/suites/req0320-public-mcp-start-intro/suite.md) · [UAT 报告](../qa/uat/suites/req0320-public-mcp-start-intro/runs/2026-12-28-7a3691e67/report.md) |
| 最后更新 | 2026-12-28 |

## 闭口层级

- 层级：功能合同
- 本条承诺：提供免登录公开页 `/start`，让普通用户理解 Lucy MCP、看到本实例 Advertise 地址，并复制只含占位符的客户端配置；`/help` 继续承担详细手册。
- 本条出口：SC-01–SC-12 有可复核证据。实现已交付，自动化门禁通过；2026-12-28 隔离 Docker lean 真实前台 Chrome 与公开 API 跑次通过（见 UAT 报告）。
- 不在本条出口：MCP 问数语义、Token 签发与轮换、管理端导航 IA、第二套文档站、移动窄屏专项、客户环境发布取证。
- 上线关系：本条收口不表示可上线。

## 1. 使用场景与基线

普通用户没有 WebUI 管理会话，也还没配好 Agent。他需要一页看懂：Lucy MCP 是什么、本实例地址是什么、怎样自检、出了问题去哪看细则。当前基线是：`/help` 免登录但偏手册；登录页只链到系统手册；Advertise 地址只在已登录的 `GET /api/project` 与 `resolveMcpEndpoint()` 中出现；`isPublicUiPath` 只放行 `/login` 与精确 `/help`。

目标环境为 Docker `lean`，复用隔离 named volume。按[架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)核对 MCP 能力体系总纲。本条只展示既有 Advertise 地址与现行规范工具名，不改 `tools/list`、鉴权或会话协议。ADJ-005 的规范名用于页面能力概览；实际可调用集合仍以当次授权与 `tools/list` 为准。

视觉深度参考阿里云万网 CLI／MCP 介绍页的首屏、分段、卡片与代码块节奏。页面品牌、文案、地址与配置全部使用 Lucy，不复制对方商标、产品名或外链体系。

## 2. 受影响画像

按[四画像](../governance/user-personas.md)判定。未改报告口径、语义编辑或管理指标。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 未登录时看不到本实例 MCP 地址，只能先找管理员或翻手册 | 免登录打开 `/start` 即可看到 Advertise 地址并复制占位符配置；纯 MCP 主路径不变 | ↑ | SC-01／SC-05／SC-06／SC-12 | — |
| P2 治理方 | 向业务解释接入时只能转发手册或代配客户端 | 可把 `/start` 作为对外说明页，手册与 Token 管理入口仍在 | ↑ | SC-09／SC-10 | — |
| P3 运维方 | 公开面只有帮助与品牌接口，接入说明分散 | 公开只读接口给出地址状态；fallback／非法地址有标明。部署与探针路径不变 | ＝ | SC-03／SC-07 | — |
| P4 管理层 | 无独立的产品接入说明页 | 仍不改概览、审计摘要或经营口径 | ＝ | SC-12 | — |

## 3. 产品合同

### 3.1 定位与入口

- 新路由：`/start`。免登录可读。不进入管理端侧栏，本轮不改 `webui/src/app/navigation.ts`。
- `/help` 保持详细手册。`/start` 是理解与配置主页面，不是第二套文档站。
- `/login` 增加进入 `/start` 的文字入口，保留现有「查看系统手册」。
- `/help` 增加进入 `/start` 的文字入口。不新增一级分组、二级菜单或页内 Tab。
- 已登录用户也可以打开 `/start`。页面永不展示真实 Token。

### 3.2 页面结构

页面按阅读顺序固定为八段，文案面向普通用户，细则链到手册：

1. 首屏：产品名、一句话定位、主行动「开始配置」。
2. 准备与核验：需要管理员发放的 Token、客户端、本实例地址；自检步骤是替换占位符后由客户端完成握手，本页不代持 Token、不代发 MCP 请求。
3. 能力概览：按任务分组说明现行规范工具，至少覆盖 `data_catalog_list`、`data_schema_get`、`data_query_run`、`data_detail_fetch`、`data_query_explain`，以及 Wiki／Skill 只读补充。写明目录不是查询结果，查询不能提交任意完整 SQL。
4. 边界：无匿名 MCP；无 Token 或 Token 无效返回 401；可见表与工具由授权决定。
5. 场景：业务问数、先理解再取数、程序化接入。
6. 安全：Token 是秘密；配置片段只用 `<LUCY_AGENT_TOKEN>`；生产环境把秘密放在客户端密钥存储。
7. Agent 接入：展示 Advertise 地址、状态、JSON 与 Codex TOML 片段，提供复制。
8. 深入阅读：`/help?section=mcp-technical-faq`、`/help?section=available-tools`、`/help/mcp-integration?section=mcp-python-java-integration`、`/api/help/llms.txt`。这些入口当前已在公开帮助面上可达。本条不把 `/help/:pageId` 的公开范围扩成新合同。

### 3.3 公开只读接口

新增 `GET /api/public/start`，加入 `isPublicApi` 的公开 GET 名单。其他方法不公开。响应 `Cache-Control: no-store`。

响应只含：

- `brand`：来自既有品牌读模型的 `productName`、`productTitle`、`tagline`、`brandSlug`、`logoUrl`。
- `mcp.url`、`mcp.status`（`configured`／`fallback`／`invalid`）、`mcp.configured`。
- `mcp.protocol` 固定为 HTTP JSON-RPC；`mcp.auth` 固定为 Bearer。
- `mcp.tokenPlaceholder` 固定为 `<LUCY_AGENT_TOKEN>`。

禁止返回 Token、哈希、项目根、连接清单、ACL、诊断里的内部实现细节，或任何 `/api/project` 字段。页面禁止调用 `/api/project`，禁止用 `window.location`、Host 或其他浏览器信号推断 MCP 地址。地址唯一事实源仍是 `resolveMcpEndpoint()`／`LUCY_PUBLIC_MCP_URL`。

`configured`：展示真实 Advertise 地址并允许复制配置。
`fallback`：可以展示回环开发地址，但必须标明这是本地开发回退，不能写成对外接入已完成。
`invalid`：`url` 为空，不提供可复制配置，面板内说明原因。

接口失败时页面降级：静态八段仍可读，接入区给出原因与重试。

### 3.4 配置片段

复用 `webui/src/lib/mcpEndpoint.ts` 的 `buildMcpConfig`、`buildCodexMcpToml`、`clientServerName` 与 `MCP_TOKEN_PLACEHOLDER`。服务名随 `brandSlug`。复制走既有剪贴板成功反馈，失败要可见报错。

### 3.5 视觉与实现边界

本页采用独立落地页皮肤，高仿参考页的版式节奏。这是对 `webui/docs/design-system/25-new-page-blueprint.md` 管理台骨架的明示例外，已在 `webui/docs/design-system/99-governance.md` 登记（2026-12-28）。按钮层级、对比度、加载与错误态仍遵守既有原则。`MCP`、工具名、URL、环境变量名与占位符加 `translate="no"` 与 `notranslate`。

实现触及面限定为：新页面、公开 UI 路径、公开 GET、登录页与帮助页文字入口。不改 Token 签发、MCP Proxy、`/help` 正文结构或导航 IA。

## 4. 验收标准

| 编号 | 标准 | 用例 |
|---|---|---|
| SC-01 | 无会话打开 `/start` 不跳转登录，八段结构可见 | ST-01 |
| SC-02 | 文案使用已登记术语与现行规范工具名，技术记号有翻译防御 | ST-01／ST-09 |
| SC-03 | `GET /api/public/start` 免会话可读；非 GET 不因本条变成公开写入口 | ST-02 |
| SC-04 | 公开响应不含 Token、项目根、连接或 `/api/project` 字段 | ST-02 |
| SC-05 | 已配置时页面地址与 `resolveMcpEndpoint()` 一致，不从浏览器地址推断 | ST-03 |
| SC-06 | 复制片段含 Advertise 地址与 `<LUCY_AGENT_TOKEN>`，不含真实 Token | ST-04 |
| SC-07 | fallback 与 invalid 均有可见说明；invalid 不可复制地址 | ST-05 |
| SC-08 | 接口失败时静态说明仍在，接入区可重试，且不改调 `/api/project` | ST-06 |
| SC-09 | 四条深入阅读入口免登录可达 | ST-07 |
| SC-10 | 登录页与 `/help` 能进入 `/start`，原手册入口仍在；纯 MCP 主路径不变 | ST-R0／ST-08／ST-10 |
| SC-11 | 管理端侧栏无新增项，导航 IA 不变 | ST-08 |
| SC-12 | `/help`、登录、Token 管理与既有 Bearer 问数保持可用 | ST-R0／ST-10 |

## 5. 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。纯 MCP、`/help`、登录与 Token 管理都不改为必须经过 `/start`。 |
| 2 | 若增加门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 本条不新增问数门禁。公开页失败时仍可走 `/help` 与手册参考页。 |
| 3 | 验收是否同时覆盖约束生效与合法路径成交？ | 是。既验免登录与不泄密，也验合法用户仍能看地址、复制配置并回到手册。 |
| 4 | 是否避免把宿主缺席或凭据缺席记成阻塞并冒充收口？ | 是。本页不依赖真实 Token。需要客户端自检时，由持有人在自己的 Agent 里完成，不把缺宿主记成本页失败。 |

## 6. 夹具档

最低充分档为 Docker `lean`，复用已有 named volume。本条不验收规模水位，禁止无故抬档或重灌。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- 接入首页：普通用户免登录理解并配置本实例 MCP 的主页面，路由 `/start`。已登记于 `webui/docs/00-product-terminology-standard.md` §4.19（2026-12-28）。`MCP`、`MCP Endpoint`、`Token`、工具规范名、`llms.txt` 沿用已登记说法。用户可见文案不出现内部立项完整代号。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`
- `webui/docs/design-system/99-governance.md`

### What This Change Follows

- [x] 主动作区至多一个 primary；复制成功仅在剪贴板返回成功后切换反馈。
- [x] 加载、错误、fallback、invalid 在面板内说明原因，并提供重试或下一步。
- [x] 正文对比度按既有原则复核，选中与焦点不只靠颜色。
- [x] 实现阶段跑 `npm run lint:design-system` 与术语门禁。

### Exceptions (If Any)

- `/start` 是对外介绍落地页，不套管理台 `PageHeader` + 侧栏骨架。该例外已写入 `99-governance.md`「落地页例外」，限定只适用于 `/start`。

### Follow-up Needed

- `UAT-SUITE-REQ0320-PUBLIC-MCP-START-INTRO`（`ST-R0` + `ST-01`–`ST-10`）已于 2026-12-28 通过并回填 INDEX／勾连表。
- 本条不代替导航 IA 独立确认；当前方案不改导航 IA。

## 交互合同

- 路由：/start
- 基准页：/skills
- 一件事：让未登录的普通用户在公开接入首页看懂 Lucy MCP，看到本实例地址，并复制只含占位符的客户端配置。
- 状态：首访：无会话打开 /start 即可阅读八段结构，不跳转登录；空：不适用：本页没有用户自建列表，静态结构始终存在；加载：公开接口返回前，接入区保留结构并显示加载说明；错误：公开接口失败或地址非法时，在接入区写明原因并提供重试，不编造地址；0 条：不适用：本页没有搜索或筛选结果列表；成功：地址已配置时展示 Advertise 地址与可复制的占位符配置；部分：地址为本地开发回退时仍展示说明，但标明不能当作对外接入已完成。
- 主动作：接入区唯一 primary 为复制客户端配置；开始配置只滚动到接入区。不做 Token 签发，不做真实 MCP 调用，不把手册改成营销页。
- 决定信息：产品名、MCP 地址、地址状态（已配置／本地回退／非法）、协议与 Bearer 鉴权说明、占位符、深入阅读去向。
- 术语：已登记 MCP、MCP Endpoint、Token；本条新增接入首页。
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定

## 元素清单

- E1｜/start｜首访｜整页｜无会话打开后八段结构可见，不跳转登录
- E2｜/start｜加载｜接入区｜公开接口未返回时保留页面结构并显示加载说明
- E3｜/start｜错误｜接入区｜接口失败或地址非法时写明原因并提供重试，不展示可复制的假地址
- E4｜/start｜成功｜接入区｜已配置时展示 Advertise 地址、JSON 与 TOML 片段及复制动作
- E5｜/start｜部分｜接入区｜本地开发回退时标明状态，不把回环地址写成对外接入已完成
- E6｜/start｜主动作｜接入区｜唯一 primary 为复制客户端配置，复制内容只含占位符
- E7｜/start｜决定信息｜首屏与接入区｜可见产品名、地址、状态、鉴权说明与深入阅读去向

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 核心流程（伪代码）

```text
GET /api/public/start:
  brand = readPublicBranding()
  endpoint = resolveMcpEndpoint()
  return {
    brand: pickPublicBrand(brand),
    mcp: {
      url: endpoint.url,
      status: endpoint.status,
      configured: endpoint.configured,
      protocol: "HTTP JSON-RPC",
      auth: "Bearer",
      tokenPlaceholder: "<LUCY_AGENT_TOKEN>"
    }
  }
  # never include token, project root, connections, or /api/project fields

renderStart(payload):
  renderStaticSections()
  if payload.mcp.status == "configured":
    show payload.mcp.url
    snippets = buildClientSnippets(payload.mcp.url, payload.brand.brandSlug, "<LUCY_AGENT_TOKEN>")
    enableCopy(snippets)
  else if payload.mcp.status == "fallback":
    show payload.mcp.url with local-dev warning
    enableCopy only with the same warning
  else:
    hide copyable url
    show invalid reason and retry

onPublicApiFailure:
  keep static sections readable
  show retry in connect section
  do not call /api/project
  do not infer url from window.location
```

## 变更记录

2026-12-28，v0.2。实现已落地于 `main` 并补齐术语标准 §4.19 与设计系统 `/start` 例外；台账阶段对齐为 `S4.1`，自动化门禁通过，UAT 仍 `NOT RUN`；修正交互合同与配对 Plan 的路由写法；旧 `docs/user-guide` 内容迁入 `/help` 后，深入阅读入口改为 `mcp-technical-faq`、`available-tools` 与 `mcp-python-java-integration` 页面锚点。
2026-12-28，v0.2 收口回填：正式 UAT 通过（`ST-R0` + `ST-01`–`ST-10`，隔离 Docker lean + 前台 Chrome，见 [UAT 报告](../qa/uat/suites/req0320-public-mcp-start-intro/runs/2026-12-28-7a3691e67/report.md)），S5 功能合同收口；上条保留当时 `NOT RUN` 历史。
