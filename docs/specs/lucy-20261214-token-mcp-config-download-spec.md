# Token 签发成功页 MCP 配置文件下载 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（轻量 UX／访问交付） |
| 稳定 ID | REQ-0283（[需求正文](../backlog/entries/REQ-0283-token-mcp-config-download.md)） |
| 版本 | v1.3 |
| 日期 | 2026-12-18 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口：2026-12-14 委托人「批准定稿，启动开发」（[S2](../reviews/2026-12-14-req0283-s2-final-confirmation.md) · [S3](../reviews/2026-12-14-req0283-s3-development-authorization.md)；Q1–Q6 已通过）；2026-12-18 运行代码（提交 `3adb0ae9`）随 PR #142（merge `20e3c150`）合入 `main`，轻量测试台套件 [UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD](../qa/uat/suites/req0283-token-config-download/suite.md) 跑次 [PASS WITH FINDINGS](../qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md)（TCD-R0、TCD-01–07 全 PASS；单测 30/30、真实前台 E1–E12）；保留 Finding 见[收口记录](../reviews/2026-12-18-req0283-s5-closure-record.md)。2026-12-17 改挂 `v0.44.0`。≠ 可上线；≠ 发布取证 |
| 收口范围 | 功能合同 SC-01 – SC-06；不含发布取证与整版上线 |
| 测试套件 | [UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD](../qa/uat/suites/req0283-token-config-download/suite.md) · PASS WITH FINDINGS（[2026-12-18 跑次](../qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md)） |
| 目标版本 | v0.44.0（同列车非核心；不入核心分母） |
| 配对 Plan | [`lucy-20261214-token-mcp-config-download-plan.md`](../plans/lucy-20261214-token-mcp-config-download-plan.md) |
| 前置依赖 | 既有 Token 签发成功页：`webui/src/pages/admin/NewToken.tsx` 的 `buildClientSnippets` 与「复制当前配置」；`webui/src/lib/mcpEndpoint.ts`；`useBranding`／`/api/branding` |
| 实施主体 | Lucy WebUI：`NewToken.tsx`＋`webui/src/lib/tokenConfigDownload.ts`；`webui/src/__tests__/new-token.test.tsx`／`token-config-download.test.ts`。不改 Token API、不改 MCP Proxy |
| 授权边界 | 2026-12-14 终稿已确权（S2）且开发授权已获得（S3）；范围仅限本 Spec 闭口层级。2026-12-18 功能合同已收口（S5）；本条收口不表示可上线 |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「Spec 落位与内容规格」；[`docs/governance/user-personas.md`](../governance/user-personas.md) |
| 与既有 Spec 的关系 | 不修订 Token TTL／过期预设／runtimeAck 合同；消费既有客户端片段合同，不另立 MCP JSON／TOML schema |

## 闭口层级

- 层级：功能合同
- 本条承诺：Token 签发成功且 MCP Endpoint 可用时，治理方可一键下载当前客户端 Tab 的 MCP 配置文件（含明文 Token），便于安全渠道外发；「复制当前配置」主路径保持可用。
- 本条出口：SC-01–SC-06。
- 不在本条出口：Onboarding／Connections 下载、ZIP 多客户端打包、加密附件、IM／邮件直达、Token API 变更、导航 IA 变更、完整用户旅程扩展面；本条 S5 收口以轻量测试台套件 UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD（webui strict）取证。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

New terms:

- None. 不新增产品概念。沿用 Token、Agent、MCP、客户端配置。

控件文案（不登记为新术语）：

| 控件 | 文案 | 说明 |
|---|---|---|
| 下载按钮 | 下载配置文件 | 次按钮；与「复制当前配置」并列 |
| 成功提示 | 配置文件已下载，请通过安全渠道发给对方 | Toast；强调外发安全，不改一次性明文告警语义 |

Forbidden:

- 把下载按钮做成页内唯一 `primary`（页脚「我已保存，关闭」仍为唯一实心 primary）。
- 文案写成「导出密钥」「下载证书」等易与 TLS／PKI 混淆的词。
- 在 Endpoint 不可用、无片段可渲染时仍展示可点击下载。

`Token`、`Agent`、客户端名、文件名、Endpoint URL 的 DOM 节点沿用既有 `notranslate`／`translate="no"`。

## Design System Compliance

### Referenced Specs

- [`webui/docs/design-system/10-components-button.md`](../../webui/docs/design-system/10-components-button.md)
- [`webui/docs/101-button-hierarchy-selection-and-icon-affordance-spec.md`](../../webui/docs/101-button-hierarchy-selection-and-icon-affordance-spec.md)
- 既有 `NewToken` 成功页布局与 `pl-btn--secondary` 先例

### What This Change Follows

- [x] 「下载配置文件」与「复制当前配置」同为 secondary；不抢 primary
- [x] 不新增卡片层级；动作挂在现有片段区工具条
- [x] 不改导航 IA；无新路由
- [x] 颜色／间距复用既有按钮类，无新增硬编码色值

### Exceptions (If Any)

- None.

### Follow-up Needed

- None（不扩写 Design System 新章节）。

## 交互合同

- 路由：/admin/agents/:userId/tokens/new、/admin/tokens/new
- 基准页：/admin/tokens
- 一件事：Token 签发成功后，把当前客户端 MCP 配置下载为文件以便外发给对方，同时仍可复制。
- 状态：首访：可用；空：不适用：本页无列表空态；加载：可用；错误：可用；0 条：不适用：本页无结果列表；成功：可用；部分：不适用：无部分导入态
- 主动作：片段工具条「下载配置文件」与「复制当前配置」均为 secondary；页脚「我已保存，关闭」为唯一实心 primary；本条不做第二 primary
- 决定信息：当前客户端 Tab、配置预览正文、Token 明文区与一次性告警、Endpoint fallback／runtimeAck 告警（若触发）
- 术语：已登记：Token、Agent、MCP；控件「下载配置文件」见本 Spec Terminology Compliance
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定

## 元素清单

- E1｜/admin/agents/:userId/tokens/new｜首访｜签发表单｜所属 Agent／标签／过期预设可见；无下载按钮
- E2｜/admin/agents/:userId/tokens/new｜加载｜生成中｜「生成 Token」进入进行中文案；不伪装已成功
- E3｜/admin/agents/:userId/tokens/new｜错误｜签发或 Endpoint｜签发失败有 Toast；Endpoint 不可用时有诊断且无下载按钮
- E4｜/admin/agents/:userId/tokens/new｜成功｜片段工具条｜「下载配置文件」与「复制当前配置」并列可见；下载内容随当前 Tab
- E5｜/admin/agents/:userId/tokens/new｜主动作｜页脚与工具条｜页脚唯一 primary 为「我已保存，关闭」；下载／复制均为 secondary；本条不做第二 primary
- E6｜/admin/agents/:userId/tokens/new｜决定信息｜明文与预览｜Token 明文、当前客户端说明、配置预览、一次性告警可见；fallback／runtimeAck 触发时告警可见
- E7｜/admin/tokens/new｜首访｜签发表单｜须先选所属 Agent；标签／过期预设可见；无下载按钮
- E8｜/admin/tokens/new｜加载｜生成中｜「生成 Token」进入进行中文案；不伪装已成功
- E9｜/admin/tokens/new｜错误｜签发或 Endpoint｜签发失败有 Toast；Endpoint 不可用时有诊断且无下载按钮
- E10｜/admin/tokens/new｜成功｜片段工具条｜「下载配置文件」与「复制当前配置」并列可见；下载内容随当前 Tab
- E11｜/admin/tokens/new｜主动作｜页脚与工具条｜页脚唯一 primary 为「我已保存，关闭」；下载／复制均为 secondary；本条不做第二 primary
- E12｜/admin/tokens/new｜决定信息｜明文与预览｜Token 明文、当前客户端说明、配置预览、一次性告警可见；fallback／runtimeAck 触发时告警可见

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 1. 背景

1. 现场路径：`/admin/agents/<agentId>/tokens/new` 生成 Token 后，治理方需要把 MCP 配置交给远端问数方。
2. 现状仅有「复制当前配置」；跨工具粘贴易丢格式，且对方无法直接得到可落盘文件名。
3. 配置正文已按客户端分 Tab（Hermes／Claude Code／Codex／通用），下载应复用同一内容源，避免双写。

## 2. 用户故事

作为治理方管理员，我在 Token 首次明文页选好对方使用的客户端后，希望点击「下载配置文件」得到对应文件，以便通过企业微信／邮件等渠道发给对方；同时我仍可只用复制，不被迫走下载。

## 3. 行为合同

### 3.1 出现条件

| 条件 | 下载按钮 |
|---|---|
| `generatedToken` 且 MCP Endpoint 可用并已渲染客户端片段 | **显示**且可点 |
| Token 已生成但 Endpoint 不可用（仅明文 Token＋诊断） | **不显示**（与复制片段区一并缺席） |
| 尚未生成 Token（表单页） | **不显示** |

### 3.2 下载内容与文件名

- 内容＝当前 `activeSnippet` 对应的片段字符串，与 `data-testid="snippet-active"` 预览及「复制当前配置」写入剪贴板的正文**完全一致**（含 `Bearer <plaintext token>`）。客户端 Tab 只决定**正文形状**（JSON／TOML 文本），**不决定**扩展名。
- **扩展名与 MIME 统一**：一律 `.txt`，`Content-Type`／Blob type＝`text/plain;charset=utf-8`。对方自行把正文粘贴／改名为各工具所需格式；本条不按客户端分发 `.json`／`.toml`。
- **确定性文件名公式**（全客户端共用，与当前 Tab 无关）：

```text
{productSlug}-token-{agentId}-{yyyyMMdd-HHmmss}.txt
```

| 段 | 取值 | 规则 |
|---|---|---|
| `productSlug` | `/admin/branding` 生效产品名称 | 取 `GET /api/branding` → `productTitle`（与壳层 `useBranding()` 同源，含客户自定义覆盖）；经下方「文件名安全化」；空则回退 `defaults.productTitle`，再空则 `Lucy` |
| 字面量 `token` | 固定小写 `token` | 标识本文件为 Token 交付物 |
| `agentId` | 本 Token 所属 Agent 的用户名 id | 即路由／选择器中的 `userId`／`targetUserId`（如 `lichun3`）；不做 display name；须经同一安全化（通常已是安全 id） |
| `yyyyMMdd-HHmmss` | Token **生成时间**精确到秒 | 优先解析 `CreateTokenResponse.created`（ISO-8601）为**浏览器本地时区**墙钟；不可解析时用点击下载瞬间的本地墙钟；两位补零；中间用单个 `-` 连接日与时 |

**文件名安全化**（`productSlug` 与必要时的 `agentId`）：

1. `trim`；连续空白 → 单个 `-`；
2. 保留 Unicode 字母／数字／`-`／`_`，其余字符 → `-`；
3. 折叠连续 `-`，去掉首尾 `-`；
4. 结果为空 → 该段用回退值（产品名 → `Lucy`；Agent id 不得为空，否则禁止下载并 Toast 引导检查所属 Agent）；
5. 单段最长 48 码位，超长截断（不截断 `token` 字面量与时间段）。

示例：产品名「合众问数」、Agent `lichun3`、`created=2026-12-14T02:51:03.000Z`（上海 UTC+8）→  
`合众问数-token-lichun3-20261214-105103.txt`。

- 实现：浏览器侧 `Blob`＋临时 object URL＋`a[download]`（或等价）；读取 branding 用既有 `useBranding()`／`/api/branding`；**不新增** REST／MCP API。
- 切换 Tab 后再下载：正文随 Tab 变；**文件名不变**（同一次签发的 product／agent／生成时刻相同）。同一成功页内重复下载允许同名覆盖（浏览器行为）；不强制加序号。

### 3.3 反馈与安全

- 成功：Toast「配置文件已下载，请通过安全渠道发给对方」。
- 失败（Blob／下载被拦）：Toast 明确失败，引导改用「复制当前配置」；**不得**静默失败。
- 页头既有「关闭后无法再次查看 token 明文」告警保持不变；下载不延长明文存活，也不在关闭后提供二次下载。
- `runtimeAck !== true` 时既有运行态告警仍显示；**不因此禁用**下载／复制（与现行复制策略一致：管理员可自担风险外发，但告警可见）。

### 3.4 主路径可用性

- 「复制当前配置」与「复制 Token」行为不变。
- 下载为增量逃生能力，不得替换或阻塞复制。

## 4. 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 收到剪贴板文本后需手工落盘 | 可直接收到配置文件 | ↑ | SC-02 | 无 `↓` |
| P2 治理方 | 只能复制配置再粘贴外发 | 一键下载文件外发 | ↑ | SC-01／SC-02 | 复制主路径保留（SC-04） |
| P3 运维方 | 不涉及 | 不涉及 | ＝ | 无部署面变更 | — |
| P4 管理层 | 不涉及 | 不涉及 | ＝ | 无指标面变更 | — |

无 `↓`；无额外补偿路径。

## 4.1 核心流程（伪代码）

```text
slugify(s, fallback):
  t := trim(s); replace whitespace runs with "-"
  keep Unicode letter/number/"-"/"_"; else "-"
  collapse "-"+; trim "-"; if empty -> fallback
  if len > 48: truncate to 48
  return t

formatLocalStamp(isoOrNow):
  # browser local wall clock → yyyyMMdd-HHmmss
  ...

buildDownloadFilename(productTitle, agentId, createdIso):
  productSlug := slugify(productTitle, "Lucy")
  agentSlug := slugify(agentId, "")   # empty → error path
  stamp := formatLocalStamp(createdIso)
  return productSlug + "-token-" + agentSlug + "-" + stamp + ".txt"

onTokenGenerated(token, endpoint):
  if endpoint missing:
    show plaintext + diagnostics
    hide snippet tools  # 无复制片段、无下载
    return
  snippets := buildClientSnippets(token, endpoint)
  render tabs + preview(snippets[active])
  show secondary "复制当前配置"
  show secondary "下载配置文件"  # data-testid=snippet-download-button

onDownloadClick:
  content := snippets[activeSnippet]  # 与 preview／copy 同源；可含 JSON 或 TOML 文本
  title := branding.productTitle || branding.defaults.productTitle || "Lucy"
  if agentId empty: toast error; return
  filename := buildDownloadFilename(title, agentId, generatedToken.created)
  ok := downloadTextFile(filename, "text/plain;charset=utf-8", content)
  if ok: toast "配置文件已下载，请通过安全渠道发给对方"
  else: toast failure + guide to copy

onTabChange(id):
  activeSnippet := id
  # 下次下载：正文变；文件名不变（同一次签发）
```

## 5. 夹具档位声明

- 最小充分档位：**`lean`**
- 验证以组件单测为主；可选 Docker demo lean 浏览器冒烟。不依赖规模水位。选型见 [`docs/qa/uat/scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。

## 6. 验收标准（SC）

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | 成功页在片段可用时渲染 `data-testid="snippet-download-button"`，文案为「下载配置文件」；与「复制当前配置」同为 secondary | 组件单测 |
| SC-02 | 文件名符合 `{productSlug}-token-{agentId}-{yyyyMMdd-HHmmss}.txt`（产品名取 branding、扩展名恒为 `.txt`）；正文与当前 Tab 预览一致；切换 Tab 后正文变、同次签发文件名不变 | 组件单测（mock branding＋createObjectURL／抽纯函数断言） |
| SC-03 | Endpoint 不可用分支不渲染下载按钮 | 组件单测 |
| SC-04 | 复制当前配置主路径回归仍绿 | 既有 `new-token.test.tsx` 复制用例保持通过 |
| SC-05 | Docker lean 真实浏览器在 `/admin/agents/:id/tokens/new` 与 `/admin/tokens/new` 生成后可见下载按钮并完成一次下载手势（分列计时，E1–E12） | 测试台套件跑次（[2026-12-18 跑次](../qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md)）；证据原稿见[浏览器冒烟记录](../reviews/2026-12-18-req0283-token-config-download-smoke.md) |
| SC-06 | `npm run lint:spec-docs`（本 Spec／Plan）与术语／design-system 相关门禁对改动面无新增违规 | 命令 exit 0 |

## 7. 刻意不做

1. Onboarding Step6／Connections「查看 MCP 配置」抽屉的下载按钮（差集另立）。
2. 一次下载多客户端 ZIP 或「发给对方」站内发送。
3. 服务端代生成／审计下载事件（本条不新增审计字段）。
4. 修改片段 schema 或新增 Cursor 专属格式；**不**再按客户端分发 `.json`／`.toml` 扩展名。
5. 文件名不嵌入 Token 明文／hash（只含 Agent id 与生成时刻，避免把密钥写进文件名）。

## 8. 开放裁定项

| ID | 题 | 草案默认 | 需委托人 |
|---|---|---|---|
| O1 | 扩展名按客户端分发还是统一 `.txt` | **已裁定：统一 `.txt`**（2026-12-14 委托人建议 3） | 已关闭 |
| O2 | 是否同步给 Onboarding 抽屉加下载 | **本条不做**；确认后再开差集 REQ | 默否 |
| O3 | 产品名取 branding `productTitle`；文件名含 `token`＋Agent id＋生成时刻到秒 | **已裁定：采纳**（2026-12-14 委托人建议 1／2） | 已关闭 |
| O4 | 时间戳用浏览器本地时区还是固定 UTC | **本地墙钟**（文件名对人可读，与管理员本机时钟一致） | 若交付跨时区团队需改 UTC 再开 |

## 变更

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.3 | 2026-12-18 | S5 收口：运行代码随 PR #142（merge `20e3c150`）合入 `main`；登记轻量测试台套件 `UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD`（webui strict）并落 2026-12-18 跑次 `PASS WITH FINDINGS`（TCD-R0、TCD-01–07 全 PASS）；SC-05 由可选冒烟改为测试台套件跑次证据；阶段推进 `S5`（功能合同已收口；≠ 可上线；≠ 发布取证），见[收口记录](../reviews/2026-12-18-req0283-s5-closure-record.md) |
| v1.2 | 2026-12-18 | 开发交付：移植 `54f07865`＋`fa322b46` 的 WebUI 面并统一编号 `REQ-0283`；SC-01–SC-04 单测 30/30、SC-05 Docker lean 真实前台浏览器冒烟（E1–E12）、SC-06 门禁 0 新增违规均有证落盘（[冒烟记录](../reviews/2026-12-18-req0283-token-config-download-smoke.md)）。阶段由 S3 推进至 S4.1（UAT 待测；未挂独立 UAT 套件） |
| v1.1 | 2026-12-17 | 委托人批准改挂 `v0.44.0`；稳定 ID 由旧稿 `REQ-0252` 改为 `REQ-0283`。阶段仍为 S3；运行代码未合入 `main` |
| v1.0 | 2026-12-14 | 委托人终稿确权＋开发授权；阶段升 S3；交互评审 Q1–Q6 通过 |
| v0.2-draft | 2026-12-14 | 采纳委托人三项建议：产品名←branding；文件名＝`{product}-token-{agentId}-{yyyyMMdd-HHmmss}.txt`；扩展名统一 `.txt`；关闭 O1／O3 |
| v0.1-draft | 2026-12-14 | 初版草案：Token 签发成功页「下载配置文件」行为合同、按客户端分扩展名（已被 v0.2 取代） |
