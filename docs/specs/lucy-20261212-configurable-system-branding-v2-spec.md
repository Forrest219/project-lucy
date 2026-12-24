# 全链路可配置品牌外观与默认占位解耦（Branding v2）Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v1.0 |
| 稳定 ID | REQ-0261 |
| 架构对齐 | MCP §2.2 |
| 日期 | 2026-12-16 |
| 目标版本 | v0.43.0 |
| 本次优化计划版本 | v0.43.0 |
| 优先级 | P0（人类显性可见面：WebUI、浏览器标题／图标、SMTP 邮件与外发配置片段全链路可配置闭环；遵循术语标准 §2.7 可见性定级原则） |
| 阶段 | S5 |
| 状态 | S5｜终稿已确权（2026-12-16 Codex CLI 终审 PASS）；开发授权已获得；UAT PASS WITH FINDINGS 已收口 |
| 台账号 | 无 |
| 授权边界 | 已获 S2 终稿确权与 S3 开发授权，允许按本 Spec 改运行代码；不增删导航结构；UAT 须独立取证后才能主张测试台结果 |
| 测试套件 | [UAT-SUITE-CONFIGURABLE-SYSTEM-BRANDING-V2](../qa/uat/suites/configurable-system-branding-v2/suite.md) · PASS WITH FINDINGS |
| 需求正文 | [REQ-0261](../backlog/entries/REQ-0261-configurable-system-branding-v2.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-configurable-system-branding-v2-plan.md) |
| 前序基础 | [`webui/docs/126-customer-branding-logo-config-spec.md`](../../webui/docs/126-customer-branding-logo-config-spec.md) · [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) §2.7 |

## 闭口层级

- 层级：功能合同
- 本条承诺：管理员在 `/admin/branding` 配置或恢复产品名称、品牌标识与客户 Logo 后，全站侧栏、登录页、浏览器 `<title>` 与 Favicon、SMTP 通知邮件主题及正文、WebUI 接入与调试提示、外发 Agent 辅助提示词、客户端配置片段 `serverName` 及 `/help` 抬头均统一呈现生效品牌；未配置覆盖值时产品名使用 `Lucy`，客户端标识使用 `semantic`（默认值不落盘），且修改品牌配置绝不改变任何 MCP 协议工具名、权限角色 ID 或查数主路径。
- 本条出口：SC-01–SC-10，覆盖 v1 配置零迁移兼容、默认值不落盘、6 处漏网展示面联动生效与清空回退、输入校验失败关闭、写屏障缓存一致性与配置审计、协议面正交不变性。
- 不在本条出口：MCP 工具名／Resource URI 去代号迁移（归 `v0.45.0` `REQ-0252`）、Eval YAML／HTTP 头／内置 Role ID 去代号（归 `v0.45.0` `REQ-0262`）、多租户分站点不同品牌、主题色换肤以及整候选跨模块发布取证。
- 上线关系：本条收口不表示可上线。

## 1. 背景与设计边界

现行品牌外观（`126-customer-branding-logo-config-spec.md`）仅解决了侧栏左上角与登录卡片两处展示，存在两项架构缺口：

1. **品牌语义粒度不足**：服务端只有 `DEFAULT_PRODUCT_TITLE = "Lucy WebUI"`，缺少不含 `"WebUI"` 后缀的**纯产品简称 `productName`** 与供客户端配置片段使用的 **ASCII 标识 `brandSlug`**。
2. **展示面消费割裂（「半截白标」）**：客户配置了企业名称与 Logo 后，浏览器标签页仍显示 `Lucy WebUI`；SMTP 通知邮件发件人已变更为客户名称，但邮件标题与正文仍硬编码 `"Lucy 审计账本不可用"`；接入向导、新建 Token、MCP 调试台、复制给外部 Agent 的 `authoringHowTo` 提示词以及生成的 `.mcp.json` 片段键名（`lucy-data-agent`）依然全部硬编码 `Lucy`。

### 1.1 硬边界：展示层可配 vs 功能协议层正交隔离

- **展示层单一事实源**：所有面向人类用户与客户端配置片段的品牌名称统一从 `/api/branding`（服务端 `loadBrandingConfigCached`）派生。未配置时暂用 `DEFAULT_PRODUCT_NAME = "Lucy"`、`DEFAULT_BRAND_SLUG = "semantic"` 占位；未来正式商业产品名称确定时，只修改对应的产品名默认常量和共享的 `webui/shared/brand-slug.ts` 客户端标识，存量未覆盖实例无需任何数据迁移即自动切换为正式产品名。
- **协议层绝对隔离**：修改 `branding.yaml` 中的任何字段，**严禁**影响 MCP `tools/list` 工具名、MCP Resource URI、`access.yaml` 角色与连接 ID、HTTP 协议头名、审计事件枚举或纯 MCP 查询行为。

## 2. 数据模型与接口契约（向后兼容 v1）

### 2.1 `webui/config/branding.yaml` Schema（v1 零迁移升级）

保留既有字段并新增两个可选覆盖字段（未设置时存空字符串或缺省，**默认值永不落盘**）：

| 字段 | 类型与约束 | 生效派生规则（`effective*`） |
|---|---|---|
| `productName` | 可选字符串；`PUT /api/branding` 显式提交非空值时 trim 后 ≤ 32 Unicode 字符，禁控制字符 | 1. 若 `productName` 非空 → 取该值；<br>2. 否则若 `productTitle` 非空 → 先 `trim`；若整串为 `"WebUI"`／`"Console"`（大小写不敏感）或以空白＋`"WebUI"`／`"Console"` 结尾，剥离至多一次再 `trim`；若剥离后非空则**原样采用**（含超过 32 字符的存量 v1 合法标题，读取展示不静默截断，避免既有合法 v1 配置失效），若剥离后为空（如 `"WebUI"`、`" WebUI"`、`"console"`）→ 回退 `DEFAULT_PRODUCT_NAME`；<br>3. 否则 → 返回 `DEFAULT_PRODUCT_NAME`（`"Lucy"`） |
| `productTitle` | 可选字符串；trim 后 ≤ 64 Unicode 字符，禁控制字符 | **唯一派生规则**：1. 若 `productTitle` 非空 → 取该值；<br>2. 否则若 `productName` 非空 → 固定返回 `${productName} WebUI`；<br>3. 否则 → 返回 `DEFAULT_PRODUCT_TITLE`（`"Lucy WebUI"`） |
| `tagline` | 可选字符串；trim 后 ≤ 64 Unicode 字符，禁控制字符 | 非空取覆盖值，否则返回 `DEFAULT_TAGLINE`（`"可信 Agent 数据层"`） |
| `brandSlug` | 可选字符串；非空时须匹配 `/^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])$/`（长度 2–32，小写字母开头、字母或数字结尾，禁前导／尾随连字符） | 1. 若 `brandSlug` 非空 → 取该值；<br>2. 否则仅从客户填写的产品名或去后缀标题派生，未填写时直接使用默认标识。派生步骤为 `customProductName.toLowerCase()` → 将连续非 `[a-z0-9]` 替换为单 `-` → 去首尾 `-` → 去前导 `[0-9-]+` → 截断至 32 字符并再次去尾随 `-`；若结果通过上述同一正则校验则采用；<br>3. 否则（如纯中文、数字开头剥离后不足 2 字符或全符号）→ 回退 `DEFAULT_BRAND_SLUG`（`"semantic"`） |
| `logo` | 与 v1 完全一致：仅允许 PNG / JPEG / GIF，宽高在 32 至 160 像素区间，体积 ≤ 512 KB | **继续禁止 SVG**（防同源脚本／XSS 风险），超尺寸或非法魔数直接 400 `BRANDING_INVALID` 拒绝 |

### 2.1.1 品牌配置受控读取状态表（与 `REQ-0260` 统一）

服务端提供 `readBrandingState(projectRoot)`（区分状态而非将所有异常折叠为空配置），所有消费面按同一状态表行为一致：

| 读取状态 | 触发条件 | WebUI / `/api/branding` | `/help` 页头与机器索引导语 | SMTP 通知邮件 | 缓存与恢复要求 |
|---|---|---|---|---|---|
| `missing` | `branding.yaml` 不存在（`ENOENT`） | 消费默认占位（`Lucy` / `Lucy WebUI` / `semantic`），不落盘 | 消费默认占位（`Lucy WebUI · 系统使用与运维手册`）；正文 H1 保持中性 | 消费默认占位（`Lucy`） | 与无覆盖部署一致 |
| `valid_empty` | 文件存在且有效 YAML，覆盖字段均为空 | 同 `missing` | 同 `missing` | 同 `missing` | 同 `missing` |
| `valid_override` | 有效 v1 或 v2 覆盖 | 消费生效覆盖与派生值 | 消费生效 `productTitle`（正文 H1 保持中性） | 消费生效 `productName` | 写屏障 + `mtime/size` 刷新 |
| `corrupted` | YAML 语法损坏、非对象或字段类型非法 | 不沿用陈旧缓存，回退默认占位并记结构化诊断日志 | **不沿用陈旧缓存**，回退中性标题 `系统使用与运维手册`，保持 200 可达 | **不沿用陈旧缓存**，回退中性词 `"数据治理平台"`，不阻断发信 | 文件修复后下一次读取/刷新立即恢复 |
| `unreadable` | 路径越界、`EACCES` 或 IO 异常 | 同 `corrupted` | 同 `corrupted`（保持 break-glass 200 可达） | 同 `corrupted` | 权限/路径恢复后立即恢复 |
| `recovered_after_refresh` | 损坏/不可读修复或重新 `PUT` 写入后 | 立即返回最新生效品牌 | 立即返回最新生效品牌 | 立即返回最新生效品牌 | 零陈旧缓存残留 |

### 2.2 `GET /api/branding` 与 `PUT /api/branding`

- `GET /api/branding`（公开只读，复用代次写屏障＋`mtime/size` 缓存）：在既有 `BrandingPublicView` 响应上向后兼容增补 `productName`、`productNameOverride`、`brandSlug`、`brandSlugOverride` 及 `defaults.productName`、`defaults.brandSlug`。
- `PUT /api/branding`（需合法管理会话，遵守现有所有者／写权限控制，并写入 `auditedWriteFile` 配置审计）：支持同时或增量提交 `{ productName?, productTitle?, tagline?, brandSlug? }`；**增量提交未传入的字段及 Logo 上传／删除操作必须完整保留磁盘上既有的其他覆盖字段，不得清空或静默截断存量合法 v1 字段**；非法 `brandSlug`、超长或含控制字符时 fail-closed 返回 400 `BRANDING_INVALID`，不产生半写文件，不推进已提交缓存状态。

## 3. 六处漏网展示面统一收口契约

1. **浏览器 `<title>` 与同源 Favicon**：
   - 前端根壳层监听 `useBranding()`：按当前页面名称与生效 `productTitle` 同步更新 `document.title`（格式：`<页面标题> · <productTitle>`，登录页与概览首屏为 `<productTitle>`）。
   - 当 `hasCustomLogo === true` 且 `logoUrl` 非空时，动态更新 `document.head` 中的 `<link rel="icon">` 指向带版本戳的公开同源位图端点（如 `/api/branding/logo?v=<encodeURIComponent(updatedAt)>`）；当管理员点击「恢复默认 Logo」后，立即切回内置默认图标。
2. **SMTP 通知邮件模板（`webui/server/notifications/template.ts`）**：
   - 渲染函数接收 `worker.ts` 解析的生效 `productName`（若 `branding.yaml` 读取异常，回退中性词 `"数据治理平台"`，绝不阻塞告警发信）。
   - 邮件主题与正文全部替换硬编码 `"Lucy"`：例如 `"${productName} 审计账本不可用"`、`"${productName} 审计账本已恢复"`、`"${productName} SMTP 测试邮件"`、`"处理入口：所有者在 ${productName} 管理端查看..."`。
3. **WebUI 接入、凭据与调试页文案（`Onboarding`／`Step6ConnectAgent`／`NewToken`／`McpPlayground`）**：
   - 表达标准协议概念时使用中性词（如 `无法加载 MCP Endpoint`），确需指代当前服务端实例时读取 `branding.productName`，不再硬编码 `"Lucy MCP"`；所有 `MCP`、`Endpoint`、`Token` 等英文术语节点保持 `translate="no" className="notranslate"`。
4. **外发 Agent 辅助生成提示词（`webui/src/lib/authoringHowTo.ts`）**：
   - Schema Manifest 生成提示词与中文口径 Markdown 生成提示词改为接收 `productName` 参数（如 `"生成一份 ${productName} 可以上传的 Schema Manifest"`），复制内容即时跟随当前生效品牌。
5. **WebUI 客户端 MCP 配置片段生成器（`webui/src/lib/setupAssistant.ts`）**：
   - 生成 Claude Desktop／Cursor／Codex 等配置片段时，默认 Server 键名由 `brandSlug` 派生：有 `connectionId` 时为 `${brandSlug}-${connectionId}`，通用入口为 `${brandSlug}-data-agent`（2026-12-24 起默认生成 `semantic-data-agent`，不改写已登记连接）。
   - **与接入包 CLI 边界分离**：本生成器仅负责 WebUI 页面展示与复制的新片段，**绝不因品牌变更静默改写用户本地宿主中既有的连接登记**；独立客户端接入包 CLI（`client-skills/lucy-connect`）的默认 `lucy-<profile>` 与显式 `--server-name` 合同由 `REQ-0260` SC-07 / `REQ-0254` SC-21 独立持有，两者互不混用。
6. **帮助中心 `/help` 标题与导语**：
   - 遵循 §2.1.1 受控读取状态表：手册正文 H1 保持中性；页头与机器索引导语在 `missing`/`valid_empty`/`valid_override` 状态消费生效 `productTitle`，在 `corrupted`/`unreadable` 状态不沿用旧缓存并安全回退中性标题（200 可达）；代码块中的真实示例文件名、CLI 参数和协议字段保持原样，禁止对代码块做盲目全局字符串替换。

## 核心流程（伪代码）

```text
resolveEffectiveBranding(config):
  rawTitle = trim(config.productTitle)
  rawName = trim(config.productName)
  rawSlug = trim(config.brandSlug)
  rawTagline = trim(config.tagline)

  if rawName != "":
    productName = rawName
  else if rawTitle != "":
    # 先 trim；若整串为 "WebUI"/"Console"（大小写不敏感）或以空白+"WebUI"/"Console" 结尾，剥离至多一次再 trim
    stripped = stripTrailingConsoleSuffixCaseInsensitive(rawTitle) # e.g. "星辰 WebUI" -> "星辰"; "WebUI"/" WebUI"/"console" -> ""
    productName = stripped != "" ? stripped : DEFAULT_PRODUCT_NAME
  else:
    productName = DEFAULT_PRODUCT_NAME # "Lucy" (placeholder, never persisted)

  if rawTitle != "":
    productTitle = rawTitle
  else if rawName != "":
    productTitle = productName + " WebUI"
  else:
    productTitle = DEFAULT_PRODUCT_TITLE # "Lucy WebUI"

  tagline = rawTagline != "" ? rawTagline : DEFAULT_TAGLINE
  customProductName = rawName or stripTrailingConsoleSuffixCaseInsensitive(rawTitle)
  brandSlug = rawSlug or deriveAsciiSlugOrDefault(customProductName, DEFAULT_BRAND_SLUG)
  return { productName, productTitle, tagline, brandSlug, logo: config.logo }

updateBrandingText(projectRoot, actor, payload):
  validated = validateBrandingFieldsOrThrow400(payload) # fail-closed on control chars / length / invalid slug
  bumpBrandingGeneration()
  current = loadBrandingConfigUncached(projectRoot)
  next = mergeOverridesWithoutPersistingDefaults(current, validated)
  auditedWriteFile(projectRoot, BRANDING_YAML_REL, serializeConfig(next), actor)
  bumpBrandingGeneration()
  return toPublicView(next)

syncBrowserDocumentHead(brandingView, currentPageLabel):
  document.title = currentPageLabel ? (currentPageLabel + " · " + brandingView.productTitle) : brandingView.productTitle
  if brandingView.hasCustomLogo and brandingView.logoUrl:
    setFaviconHref(brandingView.logoUrl + "?v=" + encodeURIComponent(brandingView.updatedAt))
  else:
    restoreDefaultFaviconHref()

renderSmtpNotification(eventKind, context, brandingLoader):
  brandName = tryResolveProductName(brandingLoader) ?? "数据治理平台"
  return formatSubjectAndBody(eventKind, brandName, context) # never blocks outbox on branding read error
```

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据与补偿 |
|---|---|---|---|---|
| P1 问数方 | 问数面：复制的客户端配置片段固定叫 `lucy-data-agent`，与企业内部平台名脱节；报告面：未触碰 | 问数面：配置片段默认键名与企业平台标识一致，且既有纯 MCP 连接、Token 与查数工具 100% 零破坏；报告面：不变 | P1·问数面 ↑／P1·报告面 ＝ | SC-05、SC-09；纯 MCP 协议面不受品牌变更影响 |
| P2 治理方 | 配置了客户 Logo 与名称后，浏览器标签页、接入向导、外发提示词与 `/help` 仍多处露馅 `"Lucy"` | `/admin/branding` 一次保存后全链路展示面同步生效，存量 v1 配置零手工重填自动派生 `productName` | ↑ | SC-01、SC-02、SC-04、SC-06、SC-07 |
| P3 运维方 | 收到的 SMTP 审计告警邮件发件人与标题品牌名不一致（发件人已改、标题仍写 `Lucy`） | 邮件发件人、主题与正文品牌标识统一，且品牌文件损坏时告警发信与 `/help` 均优雅回退不中断 | ↑ | SC-03、SC-08；不新增部署依赖或环境变量 |
| P4 管理层 | 企业客户白标／OEM 演示或验收时在浏览器标签页与告警邮件中看到内部研发代号 | 全部外部可见品牌触点形成一致专业呈现，且未来正式产品定名切换成本降为单常量级 | ↑ | SC-01–SC-06 |

## 夹具与验证边界

- 最低充分档：`lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），优先复用本机已有 Docker named volume，无需大数据量夹具，严禁触发万表 seed。
- Compose 生命周期：显式使用 `docker compose -f deploy/compose/<file>.yml -p <project>` 启动，包含本地 SMTP 捕获夹具（`docker-compose.smtp.yml`）验证真实发信主题与正文；验证完毕执行 `docker compose down` 保留卷。
- 浏览器强制要求：触及 `/admin/branding` 及关联展示页，必须执行真实前台浏览器验证，并分列记录导航至关键内容就绪耗时与 `/api/branding` 接口耗时。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md` (including §2.7 品牌与功能协议解耦规范及 `126-customer-branding-logo-config-spec.md` 已登记术语).

New terms:
- **产品简称（Product Short Name / `productName`）**：不含 `"WebUI"` 后缀的纯产品或客户平台名称（默认占位 `"Lucy"`），用于散文提示、通知邮件与帮助抬头；不以“白标名”“皮肤名”作 UI 主标签。
- **客户端配置标识（Client Config Slug / `brandSlug`）**：仅由小写 ASCII 字母、数字与连字符组成的短标识（默认占位 `"semantic"`），仅用于生成 MCP 客户端配置片段的默认 `serverName`，不代表权限角色或实例主机名。

所有英文标识（`Logo`、`PNG / JPEG / GIF`、`SVG / WebP`、`MCP`、`Endpoint`、`brandSlug` 值及配置代码块）均添加 `translate="no"` 与 `notranslate`。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [ ] 复用既有 `/admin/branding` 页面双栏卡片与预览骨架（`PageHeader`、`BrandMark`、标准表单输入与按钮层级），不创建新路由、不增删任何一级分组、二级菜单或页内分页 Tab。
- [ ] 遵守按钮层级预算：`PageHeader` 无多余主按钮；Logo 上传卡片与品牌文案表单卡片作为两个独立 action group 各自最多 1 个 primary 按钮。
- [ ] 提交前通过 `npm run lint:design-system`、`npm run lint:terminology` 与 `npm run lint:ia-boundary`。

### Exceptions (If Any)

- 无。本条在既有 `/admin/branding` 卡片内增补可选字段与实时预览，不引入新视觉模式。

### Follow-up Needed

- 若 `v0.45.0` 全站视觉精修（`REQ-0214`）统一调整系统设置区表单排版，本页随既有原语同步继承，不单独发明样式族。

## 交互合同

- 路由：/admin/branding
- 基准页：/admin/tokens
- 一件事：管理员在品牌外观页配置客户 Logo、产品简称、控制台标题、副标题与客户端配置标识，实时预览并在保存后使全站标签页标题、邮件模板与客户端配置片段同步生效，清空后可无损恢复默认占位。
- 状态：首访：展示当前生效品牌（未自定义时显示默认占位值与默认字母标识）及右侧侧栏与登录卡片预览；空：所有文本覆盖项留空保存时展示当前使用默认品牌占位状态，不视作错误；加载：首次读取品牌配置或提交保存与上传期间按钮展示忙碌态并禁用重复提交；错误：读取失败或上传超尺寸、非法格式、非法配置标识时在页面醒目错误区写明具体原因并保留用户已输入草稿；0 条：不适用：品牌配置为单实例单例表单而非集合列表，不存在筛选零条记录态；成功：保存文案或上传恢复 Logo 后弹出成功提示，侧栏、浏览器标签页标题、图标及预览区立即同步为最新生效值；部分：自定义了文案但未上传自定义 Logo（或反之）时，已自定义项生效且未自定义项独立保持默认占位并如实显示各自状态。
- 主动作：品牌文案表单组以「保存品牌文案」为唯一 primary，Logo 卡片组以「上传 Logo／更换 Logo」为该组唯一 primary；页头不放置额外 primary，不做导航菜单增删、不做主题色换肤、不开放 SVG 上传。
- 决定信息：明确区分当前输入覆盖值与留空回退默认值，标注客户端配置标识的格式规则与生成示例，展示当前 Logo 像素尺寸或默认字母标识状态。
- 术语：复用已登记的「品牌外观」「客户 Logo」「产品名称」「副标题」，本条新增「产品简称」与「客户端配置标识」已在 Terminology Compliance 登记。
- 台账：无新台账
- 状态维度：Logo 自定义状态、文案未保存脏状态与服务端保存请求状态各自独立表达，同一状态维度不得互相否定。

## 元素清单

- E1｜/admin/branding｜首访｜品牌外观主表单与实时预览区｜展示当前生效 Logo 状态、各文本字段占位默认值及侧栏与登录预览
- E2｜/admin/branding｜空｜留空回退默认状态提示｜清空文本覆盖项保存后明确提示已恢复默认品牌占位且预览与标签页同步回退
- E3｜/admin/branding｜加载｜配置读取与提交保存按钮区｜读取中与上传或保存提交中显示明确忙碌状态并防止重复点击
- E4｜/admin/branding｜错误｜表单与上传校验错误横幅｜超尺寸、禁止的 SVG 格式、超长或非法客户端配置标识均写明可执行修正原因并保留输入草稿
- E5｜/admin/branding｜成功｜保存后全局联动反馈｜Toast 提示成功，侧栏品牌区、浏览器标题与图标立刻更新为新值
- E6｜/admin/branding｜部分｜Logo 与文案独立覆盖状态｜仅传 Logo 或仅改产品简称时各自独立生效，未覆盖项保持默认且状态说明不冲突
- E7｜/admin/branding｜主动作｜Logo 操作组与文案保存操作组｜每组至多一个主按钮，恢复默认按钮采用次级样式，页头无冗余主按钮
- E8｜/admin/branding｜决定信息｜默认值提示、像素规格与配置片段标识预览｜管理员无需读代码即可确认留空回退值、位图尺寸限制及将生成的客户端服务键名

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 4. 验收与完成定义（SC-01–SC-10）

| ID | 验收标准（可证伪断言） | 验证形态 |
|---|---|---|
| SC-01 | **默认值不落盘与单点可换名**：全新或清空覆盖后的 `branding.yaml` 存空字符串覆盖值，`GET /api/branding` 返回默认 `productName="Lucy"`、`brandSlug="semantic"`；单测注入模拟的新默认常量时，无覆盖值的实例无需迁移即在全部派生字段返回新默认名，已有覆盖值的实例保持客户自定义值不变。 | 服务端单测 |
| SC-02 | **v1 存量兼容与派生边界**：覆盖短 v1 标题（`productTitle: "星辰数据 WebUI"` → `productName="星辰数据"`）、超过 32 字符的存量合法 v1 标题（剥离后原样展示不截断不报错）、仅后缀标题（`" WebUI"` → 回退默认）、空白与大小写后缀；旧客户端增量 `PUT { productTitle, tagline }` 及 Logo 上传／删除后已存的 `productName`/`brandSlug` 覆盖值不丢失；仅填 `productName` 时 `productTitle` 唯一派生为 `${productName} WebUI`。 | 服务端单测 |
| SC-03 | **SMTP 邮件全模板联动与故障隔离**：配置 `productName="星辰数据"` 后，触发 `smtp_test`、`audit_ledger_unavailable`、`audit_ledger_recovered` 三类邮件，真实本地 SMTP 捕获的发件显示名、Subject 与正文均展示 `"星辰数据"` 且不含 `"Lucy"`；人为损坏或设不可读 `branding.yaml` 时不沿用旧缓存，告警邮件以 `"数据治理平台"` 回退成功投递，修复文件刷新后立即恢复。 | SMTP 集成测试 |
| SC-04 | **浏览器 `<title>` 与 Favicon 联动及恢复**：在真实前台浏览器更新产品名称并上传合法 PNG Logo 后，`document.title` 与 `<link rel="icon">` 即时更新（刷新后保持）；删除自定义 Logo 并清空文案保存后，标题与图标立即恢复默认，且上传 SVG／超限图片被 400 拒绝、不污染原生效状态。 | 前台浏览器 UAT（含页面／API 分列计时） |
| SC-05 | **WebUI 客户端配置片段 `serverName` 派生与既有登记兼容**：配置 `brandSlug="acme"` 后，接入向导／新建 Token／设置助手生成的 MCP 客户端配置片段键名为 `acme-data-agent`（或 `acme-<connectionId>`）；验证数字开头、尾连字符、超 32 字符、纯中文及中英混合名称的唯一规范化与回退合法 ASCII 默认值；品牌变更不影响既有已登记宿主连接继续工作，不越界改写 `lucy-connect` 接入包默认 `lucy-<profile>`。 | 组件／单测 + 前台浏览器 |
| SC-06 | **业务页提示、`/help` 6 状态与外发 `authoringHowTo` 联动**：配置 `productName="星辰数据"` 后，`Onboarding`、`Step6ConnectAgent`、`NewToken`、`McpPlayground`、`/help` 抬头及复制出的 `authoringHowTo` 提示词均不再出现硬编码 `"Lucy"`，专业英文节点均具备 `translate="no"` 与 `notranslate`；验证 §2.1.1 全部 6 种 `branding.yaml` 状态（缺失、空配置、有效覆盖、损坏、不可读、刷新恢复）下 `/help` 行为与不沿用陈旧缓存。 | 组件单测 + 接口单测 + `lint:terminology` |
| SC-07 | **输入校验失败关闭与配置审计**：提交含控制字符、超长文案（`productName > 32`、`productTitle/tagline > 64`）或非法 `brandSlug`（如空格、大写、数字开头、尾随连字符、路径斜杠、单字符）时返回 400 `BRANDING_INVALID`，磁盘与缓存现值不变；合法修改产生精确的 `config-audit` 审计记录，且默认值永不落盘。 | 服务端单测 |
| SC-08 | **写屏障缓存一致性**：开启 `LUCY_PUBLIC_ENTRY_FASTPATH` 下，`PUT /api/branding` 或 `DELETE /api/branding/logo` 返回后的第一笔并发公开 `GET /api/branding` 立即读到新值（零陈旧缓存窗口），且 `/api/auth/*` 不引入任何共享缓存。 | 服务端并发单测 |
| SC-09 | **协议面正交不变性（主路径保护）**：在修改 `productName`、`productTitle`、`brandSlug` 与 Logo 前后，同一 Agent Token 调用 `/mcp` `initialize`、`tools/list` 及执行真实查询，`tools/list` 工具名集合、Resource URI、`access.yaml` 授权裁决结果与查询真值 100% 不变。 | Docker 纯 MCP 正反对照 |
| SC-10 | `lint:spec-docs`、`lint:design-system`、`lint:terminology`、`lint:ia-boundary` 全部通过。 | 静态门禁 |

## 5. 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2-draft | 2026-12-16 | 按 Codex CLI 终审意见修订 B1（统一 6 态受控品牌读取表，明确 `missing`/`valid_empty` 与 `corrupted`/`unreadable` 语义及零陈旧缓存）、B2（长 v1 标题保留、唯一 `productTitle` 派生、统一 `brandSlug` 正则与确定性规范化、增量 PUT/Logo 保留既有字段）、B4（登记测试台套件 `UAT-SUITE-CONFIGURABLE-SYSTEM-BRANDING-V2`）、B5（明确 WebUI 配置片段与 `lucy-connect` 接入包两个独立生成器边界）；仅文档修订，维持 S1，未改运行代码 |
| v0.1-draft | 2026-12-12 | 承接委托人批准的分层演进方案起草 `v0.43.0` 全链路可配置品牌外观补全 Spec（默认以 `Lucy` 占位，收口 6 处漏网展示面）；仅文档落盘，未改运行代码、未执行 UAT |
