# Lucy Product Terminology Standard

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy Product Terminology Standard |
| 文档类型 | System-wide Product Language / Terminology Standard |
| 版本 | v0.2；2026-10-19 v0.2-draft：增补 Spec 173 v0.3 / 2026-10-19 audit-trust 新增术语（凭证主体 / 已确认关联 / 候选关联 / 归属待核验 / 客户端采集范围 / 工具调用数 / 原文登记分组占比 / 证据校验），登记于 §4.7.1，与 `inbox/audit-trust/audit-trust-2026-10-19-r1/T00-r2/` 同批生效；2026-10-25 增补 §4.11 OIDC 单点登录术语；同日增补 §4.10 Skill 负责人和 §4.12 SMTP 通知术语；2026-10-30 增补发布工作台三栏术语（最近发布 / 涉及的表 / 影响原因 / 变更来源 / Schema 级变更 / 关联与校验范围 / 影响范围待核对 / 首次核对 / 待核对 / 生效状态待核验），并把「待发布变更」由禁止文案改为左栏主术语（§4.3 与 §3）；2026-11-04 §4.8 增补「关联口径」，退役「问询计入」作访问关系图产品句（指向 `lucy-20261102-access-map-audit-echo`）；2026-11-24 增补 §4.6.1 读取降级提示（数据可能不是最新 / 正在加载… / 长时间未更新 / 刷新），对应 P1-75 扩容 X3／X5 前置 |
| 撰写日期 | 2026-07-31；2026-08-01 v0.2（新增 Data Agent Ops Control Plane / Data Agent 运维控制台，标记『语义维护工作台』与『运维控制面』为弃用别名）；2026-08-05 增补 §4.8 MCP 调试台术语（Spec 99）；同日 Spec 100 交叉审阅补齐 incomplete / impact / evidence / 裁决双行；2026-08-06 Spec 109 增补目录重命名术语；2026-08-06 Spec 114/115 增补表 YAML 导入与工作台校验披露术语；2026-08-06 Spec 117 增补 Remove Schema 术语；2026-08-20 增补 §4.7.1 Trace Read Model 术语（Spec 62 v0.5）；2026-08-25 Spec 127 增补 Delete Connection 术语；2026-08-26 增补 §4.9 可选 Agent Chat（A3）术语；2026-09-03 Spec 140 增补访问日志双粒度 CSV 导出术语；2026-09-03 Spec 141 增补访问日志 CSV 字段说明与本地时间术语；2026-09-04 Spec 143 增补调用监控与运行状态分组术语；2026-09-11 Spec 142 为 `/overview` 聚焦精简；2026-09-23 Spec 144 增补 Skill / 业务 Skill；Spec 145 增补待同步文件与表语义校验分计；同日 Spec 144 v1.1 增补导航组名「业务上下文」（原「语义建模」组更名，「语义建模」保留为概念词）；2026-09-24 Spec 148 增补界面使用、页面访问、访问账户、活跃菜单与分组/菜单/页面访问排行；同日 Spec 149 增补运维问数连接与运维问数角色；2026-10-12 增补启用表范围「状态筛选」筛选维术语；2026-10-19 Spec 99 v1.3 明确调试台裁决卡与访问日志双行分工；同日 v1.5 连上检查只回答能连上或不能连上；2026-10-30 访问日志「统计时间」改为上下文条内只出现一次；同日名册 Spec 登记仅连接、闲置、无可用 Token 与 Agent 列表 Token 列；2026-10-30 发布工作台三栏 Spec 登记待发布变更 / 最近发布 / 涉及的表 / 影响原因 / 变更来源 / Schema 级变更 / 关联与校验范围 / 影响范围待核对 / 首次核对 / 待核对 / 生效状态待核验；2026-11-01 名册 Spec v1.4 增补顶卡「暂时不能查数」，并下调名册顶卡与「可用 Token」的绑定；2026-11-02 增补 Token Display Hint／Token 核对提示（`lucy-20261102-token-display-hint`） |
| 本次增补 | 2026-12-28：§4.19 增补「接入首页」（REQ-0320）；2026-12-12：§2.7 增补「品牌与功能协议解耦规范（冻名令）」（REQ-0260／0261／0262）；2026-12-09：§4.7 增补「追问」「关系未声明」「接入类别」「采集路径」（REQ-0218）；2026-12-04：§4.17 对照 Spec §11 补齐 Ops 配置助手历史用语、SC-01 披露／禁令与 W-A／W-C 边界；不表示 W-B 门禁或 W-C 种子主称已交付 |
| 适用范围 | Lucy WebUI、API 用户可见错误、Toast、Modal、Drawer、表格列名、导航、测试断言、Spec、Plan、Runbook、交付文档 |
| 维护者 | Product / UX / Architecture Review |
| 优先级 | 高于单模块 Spec。单模块 Spec 可新增术语，但不得覆盖本标准中的固定术语 |
| 关联文档 | `webui/docs/06-navigation-ia.md`、`webui/docs/17-static-catalog-loading-spec.md`、`webui/docs/21-connection-catalog-upload-ux-spec.md`、`webui/docs/25-connection-module-terminology-ia-refresh-spec.md`、`webui/docs/98-access-control-p0-runtime-spec.md`、`docs/access-control/design-upgrade.md`、`docs/governance/DEVELOPMENT.md` |

## 1. 目标

Lucy 是面向数据与语义层运维的 SaaS 产品。术语必须稳定、专业、可审阅，不能依赖浏览器翻译、机器直译或开发时临时命名。

本标准用于解决以下问题：

1. 同一概念在不同页面中出现多个名称，例如 `Schema` 被显示为“架构 / 模式 / Schema”。
2. 行业术语被错误中文化，例如 `Manifest` 被显示为“舱单”，`Package` 被显示为“报价包”。
3. 页面、Toast、测试断言和文档使用不同语言，导致用户认知和开发审阅脱节。
4. 新模块新增术语时缺乏登记入口，后续难以统一治理。

## 2. 治理原则

### 2.1 准确性优先

数据产品、工程系统、语义层和运维语境中的术语必须优先准确，不为了中文化而牺牲含义。

允许保留行业通用英文术语，例如：

- `Schema`
- `Manifest`
- `Catalog`
- `MCP`
- `YAML`
- `Endpoint`
- `API`

### 2.2 一个概念一个主术语

每个产品概念只能有一个 UI 主术语。允许在说明文中补充别名，但按钮、标题、导航、状态 Tag、表头必须使用主术语。

示例：

- 正确：`Schema 筛选`
- 错误：同一模块内同时出现 `Schema 筛选`、`模式筛选`、`架构筛选`

### 2.3 动作用动词短语，状态用状态短语

动作按钮应该回答“用户点击后做什么”：

- `测试连接`
- `刷新本地目录`
- `上传 Schema Manifest`
- `保存变更`

状态文案应该回答“当前处于什么状态”：

- `缺失 Manifest`
- `Catalog 已同步`
- `未测试`
- `预期只读`

### 2.4 禁止机器翻译式幻觉

严禁出现与产品语境不符的直译、误译或浏览器翻译残留。

典型禁止项：

- `财政部舱单`
- `舱单`
- `替代测试`
- `上传报价包`
- `添加架构`
- `目标架构`
- `模式清单`

### 2.5 用户可见文案全部纳入治理

术语标准覆盖所有用户可见文本，包括但不限于：

- 左侧导航和顶部 Header
- 页面标题、副标题、说明文案
- 按钮、链接、菜单项
- Toast、Banner、Alert、Empty State
- Modal / Drawer 标题、表单 Label、Placeholder
- 表格列名、状态 Tag、Tooltip
- API 返回给前端并被直接展示的错误文案
- 测试断言中使用的 UI 文案
- Spec、Plan、Runbook 和用户手册

### 2.6 WebUI 浏览器翻译防御

Chrome / Edge / 浏览器翻译插件可能会篡改 DOM 文本，造成专业术语被误译，例如 `Schema Manifest` 被显示为“财政部舱单”。WebUI 必须在工程层面对专业英文术语进行防御，而不仅依赖文案审阅。

所有包含专业英文术语、代码标识符、文件名、路径、数据库对象名的用户可见 DOM 节点，必须同时添加：

- `translate="no"`
- `className` 包含 `notranslate`

必须覆盖的 UI 类型：

- 状态 Badge：例如 `缺失 Manifest`、`Manifest 状态`。
- 表格单元格：例如 `Schema`、`Endpoint`、`openclaw_db`、`superstore_orders`。
- 表头和字段 Label：例如 `Schema 筛选`、`目标 Schema`。
- 文件名显示区：例如 `openclaw_db.yaml`。
- 路径和 URL：例如 `semantic-layer/demo-mysql/_schema/openclaw_db.yaml`、`http://127.0.0.1:7879/mcp`。
- 代码块和 YAML 示例。

推荐实现：

```tsx
<span translate="no" className="notranslate">
  Schema Manifest
</span>
```

```tsx
<code translate="no" className="notranslate">
  openclaw_db.yaml
</code>
```

如果一个句子中只有部分专业术语需要保护，只包裹术语本身，避免破坏普通中文段落的可读性。

### 2.7 品牌与功能协议解耦规范（冻名令与 P0／P1／P2 可见性优先级）

`Project Lucy` 是仓库内部立项代号，不得混同于正式商业品牌或系统功能契约。自 2026-12-12 起（承接 `REQ-0260`／`REQ-0261`／`REQ-0252`／`REQ-0262` 与 MCP 能力总纲 §2.2），全系统严格遵守**两类性质解耦**与**三级可见性优先级原则**：

1. **用户可配置品牌层（Configurable Branding）**：
   - 包括客户 Logo、产品简称（`productName`）、控制台标题（`productTitle`）、品牌副标题（`tagline`）、邮件抬头、浏览器 `<title>` 与生成的客户端配置默认标识（`brandSlug`）。
   - 统一由 `/api/branding`（`webui/config/branding.yaml`）单一事实源驱动；未配置覆盖值时暂以 `Lucy` 作为默认占位（正式商业定名后只改默认常量，默认值不落盘）。
   - **禁止**在任何面向用户的 WebUI、帮助中心（`/help`）、SMTP 邮件、外发提示词或错误文案中出现内部立项完整代号 `Project Lucy`。
2. **系统功能与协议契约层（Brand-Neutral Functional Contracts）**：
   - 包括 MCP 工具名、MCP Resource URI、运行时 `initialize` 指令、工具返回与错误信封、内置权限 Role ID、内置遥测连接 ID、YAML/JSON 文件 Schema 协议字段、HTTP 协议头、Cookie 名与底层存储结构。
   - **严禁随客户品牌配置动态改名**（修改品牌外观绝不能导致工具名、权限配置或 API 字段改变），且**即日起执行冻名令**：禁止新增任何 `lucy_*` MCP 工具、`lucy_*` YAML 协议键、`X-Lucy-*` HTTP 头或 `lucy-*` URI scheme；新功能一律采用领域中性命名。
3. **去代号演进优先级铁律（按「人类＋Agent 是否显性可见」分级）**：
   - **P0（显性可见面——最高优先级）**：凡是**人类用户显性可见**（WebUI 页面、浏览器标题与图标、`/help`、SMTP 邮件、客户端接入包与配置片段、用户编写的 Eval YAML 协议键）或 **Agent 显性可见**（MCP `tools/list` 工具名、工具入参、Resource URI、`initialize` 的 `serverInfo` 与 `instructions`、工具错误回执中的 `originLayer`／`kind`、目录与身份卡中暴露的内置连接 ID `lucy-ops` 与内置 Role ID `lucy_admin` 等）的代号问题，一律定为 **P0**。
   - **P1（隐性传输与运维接口面——次优先级）**：人类界面与 Agent 上下文日常不可见，仅在浏览器 F12 网络头、底层 REST JSON 键、SQL 编译中间态或宿主机运维脚本中出现的标识（如 `X-Lucy-*` HTTP Header、`lucy_admin_session` Cookie、`/api/version` 的 `lucyVersion` 键、已剥离的编译内部列 `_lucy_detail_count`，以及正式产品定名后的 `LUCY_*` 环境变量），定为 **P1**。
   - **P2（纯内部持久化与代码符号面——低优先级）**：用户与 Agent 完全不可见的底层物理存储与内部实现符号（如 SQLite 表物理列名 `lucy_session_id`／`lucy_turn_id`／`lucy_meta_raw`、进程内部 supervisor 状态文件名、内部 TypeScript 类型与函数名），定为 **P2**，排在 P0／P1 收口之后随大版本存储演进低风险处理，不抢占 P0 显性面带宽。

## 3. 全局固定术语表

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Preview build | Preview | 预览构建 | 正式版 | 在版本页单列，数字和标记分别做翻译防御 |
| Unrecorded channel | 阶段未记录 | — | 正式版 | 来源未提供可确认的构建阶段 |
| Version mismatch | 版本信息不一致 | — | 已发布 | 版本字段冲突时提示，隐藏预览标记 |
| API Source | API 数据源 | 上游只读 API | 接口表、接口镜像 | REQ-0207，按需获取结果的授权资产，独立于物理表 |
| Read-only Operation | 只读操作 | 只读查询操作 | 任意代理、只读 GET（据方法推定） | 仅限经确认无副作用的固定业务查询 |
| API Data As Of | 数据截止时间 | 上游声明的截止时间 | 查询时间（混称）、已核验新鲜度 | 来自上游业务水位，有别于请求时刻、跑批截止日期和核对块的校验状态 |
| Connection | 连接 | 数据库连接（限数据库类型） | 链接、联接 | 按类型区分数据库配置和 API 数据源共用的目标配置，权限互不继承 |
| Create Connection | 新建连接 | — | 新建链接、添加联接、创建数据源（作主按钮） | 在 WebUI 创建 `ktx.yaml` 连接配置（Spec 124）；持久密码仅为 `file:` 引用 |
| Edit Connection | 编辑连接 | — | 修改数据源、换库、改链接、编辑联接 | 就地修改已有连接的服务器地址与可选凭据；不新建连接 ID（`lucy-20261101-connection-endpoint-edit`） |
| Connection Server Address | 服务器地址 | — | IP、Endpoint（作主标签）、主机端口（作主标签） | host 字段标签；卡片值仍可显示 `host:port` |
| Edit Connection Preview | 编辑预览 | — | — | dryRun：脱敏 diff + `current`；不含密码（`lucy-20261101-connection-endpoint-edit`） |
| Keep Existing Password | 保留原密码 | — | 沿用密钥、不改 Token | 密码框留空表示不覆盖约定密码文件 |
| Shared Endpoint Acknowledgement | 仍要改到相同端点 | — | 仍要新建连接、强制新建 | 编辑后与其他连接同端点时的显式确认 |
| Enabled Table Presence Warning | 启用表存在性提示 | — | 结构门禁失败、对象校验失败（作阻断主文案） | 编辑成功后的软警告；不回滚 endpoint |
| Delete Connection | 删除连接 | — | 删除链接、删除联接、删除数据库、删库 | 从 `ktx.yaml` 卸载整条连接配置；不触碰物理库（Spec 127） |
| Connection ID | 连接 ID | — | 连接名（作主标签）、Connection Name（作主标签） | `connections.<id>` 键 |
| Connection Password | 数据库密码 | — | 密钥、Token（作连接表单主标签） | 仅新建表单一次性输入；写入后不可回显（Spec 124） |
| Password File Reference | 密码文件引用 | — | 明文密码（配置态主标签） | `ktx.yaml` 中 `password: file:…` |
| Endpoint Already Connected | 主机端口已有连接 | — | 重复数据源、IP 冲突、端点唯一 | 软门禁发现同端点已有卡片。不是唯一约束（Spec 160） |
| Separate Connection Acknowledgement | 仍要新建连接 | — | 强制新建、忽略重复 | 唯一匹配下显式创建第二条连接（Spec 160） |
| Different Database Acknowledgement | 新建连接 | — | 再建一张数据库、追加 Schema | 同一主机端口上的另一个 database。提交前说明会多一张卡片（Spec 160） |
| Connection Test | 连通测试 | 按钮可用“测试连接” | 替代测试 | 验证凭据、网络、驱动配置是否可用 |
| Connection Health Summary | 连通健康 | 健康摘要 | 数据库健康度（作主标签）、DB Health | `/connections` 卡右侧摘要（Spec 108） |
| Connectivity Probe | 连通探测 | 进页探测 | 心跳、Ping（作主标签） | 打开连接概览时自动 `connection test` |
| Response Latency | 响应延时 | ms 延迟（tooltip） | RTT（作主标签） | 连通测试耗时；卡摘要与诊断面板同词 |
| Connectivity OK | 通 | 正常（诊断面板 banner） | — | `status=ok` 且 &lt;200ms；卡摘要优先「通」 |
| Connectivity Slow | 偏慢 | — | 慢 | 200–1000ms |
| Connectivity Attention | 需关注 | — | 很慢 | &gt;1000ms |
| Connectivity Down | 不通 | 失败（次级） | — | `status=error` 或探测请求失败 |
| Probing | 探测中… | — | 测试中…（卡摘要禁用） | 卡摘要异步态；Drawer 内可保留「测试中...」 |
| Schema | Schema | 数据库 Schema | 架构、模式 | 数据库 Schema，UI 默认保留英文 |
| Manifest | Manifest | Schema Manifest | 舱单、财政部舱单、清单、模式清单 | 描述 Schema / 表资产的 YAML manifest |
| Catalog | Catalog | 本地目录、本地 Catalog | 表目录混用 | WebUI 从本地 YAML 读取出的资产目录 |
| Catalog Reload | 刷新本地目录 | 重新读取本地 Catalog | 重新加载资产、触发 ingest | 只读取 `ktx.yaml` 与 `semantic-layer` YAML，不连接数据库 |
| YAML Asset | YAML 资产 | 语义层 YAML | YAML 报价 | 语义层资产文件 |
| Asset Package | 资产包 | 语义资产包 | 报价包 | zip / bundle 形式的资产交付物 |
| Asset Kind | asset kind / 资产类型 | 上传资产类型 | 上传类别泛化 | 上传 API 与 Validate Gate 中区分 Schema Manifest、semantic overlay、资产包 |
| Schema Manifest Upload | 上传 Schema Manifest | 上传 Manifest | 上传该 Schema 的 YAML、裸用“上传 YAML” | 数据库接入中的受控 manifest 上传动作；主入口位于 `/connections` |
| Schema Manifest Repair Link | 去连接概览上传 Manifest | 打开连接概览 | 上传该 Schema 的 YAML、当前页独立上传 YAML | `/connections/whitelist` 缺失 Manifest 诊断中的跳转动作 |
| Semantic Overlay Upload | 上传 semantic overlay | 上传 overlay YAML | 裸用“上传 YAML” | 语义层维护中的 overlay 上传动作 |
| Whitelist | 启用表范围 | 白名单、表白名单（兼容） | 表白、白表 | 控制进入语义层的表范围 |
| Enabled Tables | 启用表范围 | 启用的表 | 表白名单（主导航禁用）、白表、表白 | 控制进入语义层的表范围 |
| Semantic Layer | 语义层 | semantic-layer | 语义图层 | 表、指标、维度、业务语义定义层 |
| Semantic Modeling | 语义建模 | 语义模型 | 语义层维护 + 业务文档作为两个分组 | 建模活动概念词；涵盖结构化语义（YAML Overlay）与非结构化业务文档（Markdown Wiki）；原侧栏组名，2026-09-23 起组名改为「业务上下文」（Spec 144 v1.1） |
| Business Context | 业务上下文 | 上下文中心、业务知识库（作导航组名） | 侧栏分组；下辖 语义资产 / 业务 Wiki / 业务 Skill / 指标清单（Spec 144 v1.1，原「语义建模」组更名；指标清单见 REQ-0240/0241） |
| Semantic Asset | 语义资产 | 表语义资产、结构化 YAML 模型 | 表目录（主导航 / PageHeader 禁用） | 语义建模下的结构化 YAML 模型维护入口 |
| Semantic Coverage | 语义覆盖 | 完成度（作 overview 主标签） | 分母 = 已启用 ∩ Manifest（`SourceSummary.enabled`）；不含未启用 Manifest 表（Spec 104） |
| Enabled Scope Filter | 启用范围 | 白名单筛选 | Catalog 工具栏：已启用 / 全部 / 未启用 |
| Whitelist Status Filter | 状态筛选 | 表状态筛选、启用状态筛选 | 状态（过宽，单独作 Label 易与连接 / Schema 筛选混淆） | 启用表范围工具栏筛选维：全部 / 未启用 / 已启用，待补语义 / 已启用，语义完成 |
| Metric | 指标 | Metric | 度量混用 | 可聚合的业务数值定义 |
| Dimension | 维度 | Dimension | 维数 | 分析分组或切片字段 |
| Measure | 度量 | Measure | 指标混用 | 语义模型内的聚合表达式；当面向业务用户时优先叫“指标” |
| Segment | 分群 | Segment | 片段 | 可复用过滤条件 |
| Join | 关联 | Join | 加入、连接表 | 表之间的 join 关系 |
| Semantic Validate | 校验 | 结构校验 | 裸 Validate 作主标签/主徽章（如「Validate 未通过」） | 表工作台 Header「校验」与变更审阅状态；针对已保存语义层（Spec 110）；发布工作台校验摘要同用（Spec 115） |
| Validation Issue | 校验问题 | 问题详情 | 仅 Exit Code / 仅 FAIL 作为失败主信息 | `ValidationResult.issues[].message` 可读列表（Spec 110 / 115） |
| Validation Technical Detail | 技术详情 | 原始输出 | 默认主屏展示 Exit Code | 折叠：退出码、stderr、stdout（Spec 110 / 115） |
| Table YAML Import | 导入 YAML | 导入表 YAML | 裸「上传 YAML」作表页抽屉主标题 | 表语义工作台单表导入（Spec 114） |
| Schema Manifest Table Snippet | Schema Manifest 表片段 | 含字段的表 YAML | 把 overlay 叫 Manifest | 含 `columns`/`descriptions`/`joins` 的导入内容 |
| Semantic Overlay (table editor) | 表级 semantic overlay | overlay（指标/分群/行粒度） | 暗示导入会改字段列表 | 仅 grain/measures/segments（Spec 114） |
| Business Wiki | 业务 Wiki | Wiki 文档 | 维基文档可用于导航 | 业务解释和口径文档 |
| Skill | Skill | 业务 Skill（页面名） | 技能、技巧、Scale、Skill Hub（作导航主标签） | 经 Lucy 向 Agent 提供的受治理分析规程；资产在 `skills/`（Spec 144） |
| Evaluation | 质量评测 | 评测 | 质量评价混用 | 数据问答或语义质量评测 |
| Evaluation Case | 评测用例 | 评测集 | Case 管理、案例管理 | 数据问答 / 语义质量评测的单条样例 |
| Role Permission | 角色权限 | Role、RBAC 角色 | 角色配置、角色模板 | access.yaml 中的 role 模板 |
| Role ID | 角色标识 | 技术 ID、role id | Role Name（暗示可当 yaml key 的中文名）、流水号（无 schema 时） | `access.yaml.roles.<id>`；Agent 引用用技术标识；规则 `^[A-Za-z0-9_-]{1,64}$` |
| Role Description | 说明 | 用途说明 | Role Name（与角色标识混淆时） | Role 的中文用途说明；列表/详情主文案 |
| Role Connection Allow-list | 允许的连接 | 数据库连接 | Connections（裸露主标签）、链接 | Role 可使用的连接；`allow.connections` |
| Role MCP Tool Allow-list | 允许的 MCP 工具 | 工具权限 | Tools（裸露）、MCP Tools（无中文主标签） | Role 显式工具清单；禁止 `*` |
| Role Table Selector | 可访问的表范围 | 表授权范围 | Table Selectors（裸露）、selector（主按钮文案） | `allow.tableSelectors` |
| Confirm Permission Changes | 确认权限变更 | 权限变更确认 | 变更预览（作为一级页签）、权限审批 | Role dryRun 成功后、正式写入前的结构化确认 Drawer（Spec 150） |
| Catalog Bound Scope | 启用目录绑定 | catalog_bound、目录通配 | `tables: ["*"]`、静默 prefix 扩权、全连接 `*` | Spec 131：`allow.source_scope: catalog_bound`；仅已声明 connections ∩ enabled_tables |
| All Enabled Tables Role | 全启用表 | 平台探索、Platform Explorer、Lucy 运维数据面角色（兼容旧称）；`lucy_admin` | WebUI 所有者、登录管理员、超管（作本 Role 主称） | 当前全部业务已启用表，不含平台用量。2026-12-03 文档定稿主称；W-C 首次出口：模板／种子／帮助／Agent 绑定区对外主称已切「全启用表」；机器 ID 仍 `lucy_admin`，见 §4.17 |
| Exact Table Names | 指定表名 | 精确授权这些表 | names（裸露 radio） | selector `names` |
| Table Name Prefix | 按前缀匹配 | 前缀批量授权 | prefix（裸露 radio） | selector `prefix`；UI 标为高级 |
| Role Capability Filter | 按能力筛选 | 按连接 / 工具 / 表筛选 | 功能筛选（与状态筛选混淆） | `/admin/roles` 次级筛选维 |
| Persisted Role | 正式 Role | 已落盘 Role、正式（badge 短标签） | YAML role（作为主标签）、已启用（无 enabled 字段时） | `source=yaml`，写入 access.yaml |
| Reference Role Template | 参考模板 | 内置参考模板 | Template（裸露）、模板角色（暗示可直接运行） | 系统预置只读参考配置，低频辅助创建 |
| In Use Role | 使用中 | 被 Agent 引用 | 正在服务 Agent（主标签）、in use、已启用 | 正式 Role 且至少 1 个 Agent 引用 |
| Unused Role | 未引用 | 暂无 Agent 引用 | 未被 Agent 使用（主标签）、空闲（暗示可删） | 正式 Role 且无 Agent 引用 |
| Needs Repair Role | 待修复 | 权限解析失败 | Invalid、禁用、已停用 | 正式 Role 无法解析为有效权限边界 |
| Config Last Written | 配置最近写入 | access.yaml 最近修改 | 创建日期（在无字段时伪造） | 来自 access.yaml mtime（Asia/Shanghai 展示） |
| Data Heatmap | 数据热力 | 表级访问热力 | 数据源热力、源热力 | 表级访问与拒绝分布 API（`/api/admin/audit/sources`）仍保留；Spec 89 已从 `/admin/audit` 移除 heatmap Tab；原 `/admin/audit-sources` 重定向到 `/admin/audit` |
| Config Audit | 配置审计 | 配置变更审计 | 配置变更（仅限主导航/PageHeader 标题） | 访问配置写入的审计记录 |
| Config Audit Actor | 操作者 | 本机管理员（开放模式）或已登录管理员 id | Actor、local-admin（作为唯一可见列头） | Spec 96：表头用「操作者」；开放模式展示「本机管理员」；多管理员模式下展示管理员 id |
| WebUI Admin | 登录账户 | WebUI 控制面账户 | 超管（除非专指所有者）、用户（易与 Agent 混淆） | WO-62：本地登录主体，非 MCP Agent |
| WebUI Admin Owner | 所有者 | 所有者 | 超管（主术语）、管理者（可用作叙述同义） | 可管理其他登录账户 |
| WebUI Admin Operator | 运维 | 运维人员 | 管理员（易与所有者混淆）、普通用户 | 日常连接 / 语义 / Eval / Agent Role；不可管登录账户 |
| WebUI Login | 登录 | 控制面登录 | Sign in 裸用 | `/login` |
| Customer Branding | 品牌外观 | 客户品牌 | 白标、换皮、皮肤（作导航/标题） | Spec 126：`/admin/branding` |
| Deployment License | 部署许可 | 软件许可、License | 授权（与数据 ACL 混淆）、激活（与语义生效混淆） | 历史对照。Spec 175 v0.2 起从产品移除，不再作为交付概念 |
| Activation Code | 激活码 | 授权码、License Key | Token（与 MCP Agent Token 混淆）、激活（动词，指语义发布） | 历史对照。Spec 175 v0.2 起不出现在导航、页面或用户可见错误中 |
| License Seat | Agent 席位 | seat、席位上限 | 用户数、Token 数（作 seat 主标签） | 历史对照。Spec 175 v0.2 起不再作为拒绝原因 |
| Customer Logo | 客户 Logo | Logo | 头像、图标（作主标签） | 侧栏 mark 与登录页共用；PNG/JPEG/GIF，32–160px |
| Product Title | 产品名称 | wordmark | 站点名、系统名（作主标签） | 默认 `Lucy WebUI` |
| Brand Tagline | 副标题 | tagline | 口号、Slogan（作主标签） | 默认 `可信 Agent 数据层` |
| Token Expiry | 过期时间 | Token 失效时间 | 失效日期（可作为说明同义） | `expires_at`；到期后 Proxy 拒绝 |
| Token Renewal | 续期 | 延长有效期 | 重新签发、复活、自动续期、永不过期 | 只改 `expires_at`；明文与 hash 不变；管理员显式操作（`lucy-20261101-token-renewal`） |
| Token Rotation | 换签 | 轮换 | 续期（混称） | 新建 Token + 客户端替换明文；泄露／交接时配合吊销 |
| Token Display Hint | Token 核对提示 | 核对片段 | Token 前缀（作本列主术语）、指纹（作本列主术语）、sha256 前缀（用户可见列） | 落盘 `token_hint`；形如 `a1b2c3…9f0e`；仅供人眼核对，不可鉴权（`lucy-20261102-token-display-hint`） |
| Data API | 语义数据 API | — | 万能 SQL 接口、直连网关 | 面向第三方程序（Python／Java 等）的受治理无状态只读语义数据 REST 接口（`REQ-0198`） |
| Access Protocol (`protocols`) | 接入协议 | — | 通道（已用于 Role 级 Wiki／Skill 通道） | Token 签发时选定的接入协议集合（`MCP`／`语义数据 API`），签发后不可修改，凭据列表只读展示（`REQ-0198`） |
| Config Audit Change Type | 变更类型 | 配置变更类型 | 类型（过宽）、changeType（裸露） | Spec 96 表头与筛选 |
| Config Audit Asset Kind | 资产域 | 配置资产域 | assetKind、资产类型（与 Semantic Asset Kind 混淆） | Spec 90/96：governance/semantic/wiki/eval/publish |
| Config Audit CSV Export | 导出 CSV（与主表一致） | 配置审计导出 | 英文原始列 dump、仅到日的文件名 | Spec 97：列头/单元格与主表 7 列中文一致；文件名 `config-audit-YYYYMMDD-HHmmss.csv` |
| Publish History CSV Export | 导出 CSV（与主表一致） | 发布记录导出 | 导出当前语义资产包 (.zip)（作发布记录主导出） | Spec 113：明细 CSV；文件名 `publish-history-YYYYMMDD-HHmmss.csv`；工作台 ZIP UI 已移除（Spec 123） |
| Review | 审阅 | 变更审阅 | 审核混用 | 人工审阅、PR-like review |
| Approval | 审批 | 批准 | 审阅混用 | 需要明确批准 / 驳回的流程 |
| Audit | 审计 | 审计日志 | 审阅 | 操作追踪、合规记录 |
| Run History | 运行历史 | 执行历史 | 历史记录泛化 | 作业、评测、发布等运行记录 |
| Endpoint | Endpoint | 端点 | 终点、端口 | 服务访问地址或协议入口 |
| MCP Endpoint | MCP Endpoint | MCP 端点 | MCP 地址乱用 | MCP 服务访问入口 |
| Read-only | 只读 | 预期只读 | 读取模式 | 连接或运行环境只读约束 |
| Runtime | Runtime | 运行时 | 运行时间 | 系统运行环境或服务状态 |
| Upload | 上传 | 上传文件 | 上载 | 用户提交本地文件或文本 |
| Download | 下载 | 导出 | 下传 | 用户获取文件 |
| Export | 导出 | 下载资产包 | 输出 | 从系统生成可下载交付物 |
| Import | 导入 | 上传资产包 | 输入 | 将外部资产纳入系统 |
| Data Agent Ops Control Plane | Data Agent Ops Control Plane | Data Agent 运维控制台 | 语义维护工作台、KTX WebUI（仅作为 UI 副标题时）、控制台（作为唯一称谓）、运维控制面（M37 后视为弃用） | Lucy WebUI 的产品定位；自 M37 起在品牌区副标题出现，文档叙事中以英文 brand term 优先 |
| Ops Dashboard | 运维驾驶舱 | 系统概览 | 大屏、看板（作为主标题） | 系统概览的产品心智升级，强调 data agent 可服务状态 |
| Action Required | 待处理事项 | 运维待办 | 告警列表泛化 | 首页聚合的跨模块待处理队列 |
| Object Detail Drawer | 对象详情抽屉 | 详情抽屉 | 详情弹窗泛化 | 跨模块查看 Connection / Table / Agent / Eval Run / Audit Event 等对象上下文 |
| Change Impact | 变更影响范围 | 影响范围 | 影响分析（作为按钮主名） | 发布前说明哪些对象、Agent、eval 可能被影响 |
| Quality Operations | 质量运营 | 质量评测运营 | 质量评价 | 评测模块从列表管理升级为持续运营，含趋势、频率、失败归因 |
| Access Control Upgrade | 访问权限升级 | AC Upgrade、权限升级 | Dynamic RLS、行级动态隔离（作为本升级总称） | 访问权限独立升级域总称；波次 AC-P0 / AC-P1 / AC-P1.5；设计见 `docs/access-control/design-upgrade.md` |
| Data Capability | 数据能力元组 | capability、工具×源授权 | 工具并集、表并集、权限笛卡尔积 | `(tool, canonicalSourceKey, rowGrant)`；Admin 权限摘要必须按元组展示 |
| Effective Data Capabilities | 有效数据能力集 | 有效 capability、合成后的数据能力 | `(∪tools)×(∪sources)`、工具并集+表并集 | 多 Role capability 并集；禁止独立维度笛卡尔放大 |
| Row Grant | 行授予 | rowGrant | Agent Constraints、Role 间 AND | 某 capability 上的行集合；AC-P0 恒 TRUE；AC-P1 可为 Row Policy AST |
| Effective Row Grant | 有效行授予 | EffectiveRowGrant | Role 间 AND、FinalRows（混称） | 同源多 Role 行授予 **OR**；见 Spec 99 §4.2 |
| Final Rows | 最终行约束 | FinalRows | 仅用户 filter、仅 Role 并集 | `EffectiveRowGrant AND AgentConstraints AND TokenScope`；AC-P1：Constraints/TokenScope≡TRUE；**AC-P1.5**：Constraints 可非 TRUE（Spec 100）；TokenScope 仍≡TRUE |
| Forced Predicate | 强制谓词 | ForcedPredicateAST | 拼进用户 filters 的 SQL | Proxy 编译自 FinalRows；不可被 OR/括号等放宽 |
| Forced Filters Field | 专用强制字段 | `forced_filters` | 用户可写 filters | AC-P1 上游主路径；仅 Proxy 可写 |
| Upstream Forced Predicate Proven | 上游强制谓词已证明 | proven 标志 | 代码写完即已证明 | P1-72 起为产品强制执行契约的兼容诊断字段；不再由部署变量置真 |
| Row Policy Requires Wrapped Tool | 需包装工具 | `row_policy_requires_wrapped_tool` | capability_forbidden（混作主文案） | 受保护源上未包装上游元数据工具（`entity_details`、`sl_validate`；`REQ-0278` 起 `lucy_read_source` 经投影放行、`lucy_freshness` 经本地只读元数据放行） |
| Row Policy Upstream Unproven | 上游契约未证明 | `row_policy_upstream_unproven` | 临时放行碰运气 | 历史拒绝码；P1-72 起不因人工证明变量拒绝 |
| Agent Constraints | 个人行限制 | 人级收紧、FinalRows 收紧 | 行级策略、行级权限策略、Agent 强制约束（弃用主术语）、Role 间 AND、Row Grant OR（混称）、TokenScope | 挂在 Agent 上、在角色行级策略之上再限制这个人，与 EffectiveRowGrant **AND**；**AC-P1.5 Spec 100**；Role 上 forbidden；AC-P1 配置出现即失败 |
| Permission Model Version | 权限模型版本 | `permission_model_version`、模型版本 | 用户字段 role/roles、修改历史推断世代 | Role 上 `1`=legacy、`2`=显式模型 |
| Row Policy | 行级策略 | row_policy、结构化行谓词 | Segment、查询 filters、overlay 表达式当权限 | 仅 `access.yaml` 内 structured 谓词（v1 单组 `eq`/`in`；REQ-0273 v2 分组 `any_of`/`all_of` 含 `eq`/`in`/`not_in`）；Spec 99 |
| Canonical Source Key | 规范源键 | canonicalSourceKey、源键四元组 | 裸 sourceName、裸 physicalTable 作唯一身份 | `connectionId \| schema \| sourceName \| physicalTable` |
| Tool Class | 工具分级 | AbsoluteDeny / DataPlane / Meta | known_tools、table_touching_tools（现网字段名当分级） | 代码分类表；未分类默认 AbsoluteDeny |
| Effective Policy | 有效策略包 | 已编译策略、runtime 策略 | 热路径临时拼装、仅 YAML 原文 | 编译后不可变对象，含 `policyVersion` |
| Policy Compilation Input | 策略编译输入 | 编译输入 | 仅 access.yaml（漏 source map） | access.yaml digest + source map version（+ 分类表版本）共同决定策略世代 |
| Policy Version | 策略版本 | `policyVersion` | source map TTL、配置 mtime 裸展示当版本 | sha256(编译输入)；写入快照与 access_log |
| Runtime Ack | 运行时确认 | `runtimeAck`、策略已生效确认 | 仅写盘成功、dryRun 通过即成功 | Admin 保存成功须 `runtimeAck: true` |
| Capability Forbidden | 能力未授权 | `capability_forbidden` | 仅用 table_forbidden 作文案主码（AC-P0 DataPlane） | 裁决码 `capability_forbidden:<tool>:<sourceKey>` |
| Policy Scope Expanded | 授权范围扩大 | `policy_scope_expanded`、前缀扩权记录 | 静默扩权、无审计扩权 | legacy v1 `prefix` 因语义层变化扩权时的可观测事件 |
| Policy Degraded | 策略降级 | 权限降级态、DataPlane 整体拒绝 | 服务不可用、完全健康（降级时） | 编译失败导致受影响 Agent 或整体 DataPlane deny |
| Table & Row Policy Access | 可访问的表与行策略 | 表授权与行策略 | 资产边界、数据范围 | Role 详情中展示可访问表范围及行级策略配置的区域；对应 `allow.tableSelectors` + `row_policy` |
| Read-only QA Preset | 只读问答 | 问答预设 | 纯只读、Viewer | 预设工具集是**只读问答查数全集**，清单以 `webui/src/lib/rolePermissionDraft.ts` 的 `READONLY_QA_PRESET` 为唯一事实源，不在此写死个数；不含 `sl_validate` 与 Wiki / Skill 通道。用作收窄戳印；**不再**作为新建角色默认（已被业务问答取代，见 Spec lucy-20261104） |
| Business QA Preset | 业务问答 | 业务问答预设 | 查数+Wiki、只读问答 + 知识库（作本按钮主术语） | 预设 = `READONLY_QA_PRESET` ∪ `CONTEXT_TOOL_NAMES`（常量 `BUSINESS_QA_PRESET`）；新建角色默认预选该全集；不含 `sl_validate` / `lucy_ops_*`（Spec lucy-20261104） |
| Role Tool Grant Matrix | 角色工具勾选速查 | 工具×角色矩阵 | MCP 权限矩阵（作帮助 H4 主标题） | 帮助 H4；深链 `role-tool-grant-matrix` |
| Modeling Config Role | 建模配置 | 语义建模（允许同义说明） | 数据建模、DBA（作本列主术语） | 角色工具勾选速查矩阵列：含 `sl_validate` 的语义配置职责；不是数据库物理建模 |
| Read-only QA + Wiki Preset | 只读问答 + 知识库 | 问答 + Wiki 预设 | 查数+Wiki | **弃用别名**：角色页主按钮现为「业务问答」。通道工具须由角色显式列举；新建默认经 `BUSINESS_QA_PRESET` 写入 |
| Matches Preset | 当前与{预设名}一致 | 与预设匹配 | 已绑定预设、跟随预设 | 当前工具集合与某预设完全相等时的界面提示文案；集合比较与顺序无关 |
| Row Access: All Rows | 行权限：全部行 | 不限制行 | 全部行 all、row_access 作界面主文案 | 表未配置 `row_policy` 时的显示文案；`row_access` 字段只作存储，不作为界面主文案 |
| Equals / In / Not In | 等于 / 属于 / 不属于 | 等于、属于、不属于（单独使用） | eq / in / not_in / op 作界面主文案（存储仍为 eq / in / not_in）；禁用「属于」展示排除项 | 行级策略条件的界面展示；存储用 `op: eq`、`op: in` 或 `op: not_in`，界面主文案用「等于」「属于」「不属于」 |
| Row Policy SQL Condition | SQL 条件 | 行级策略 SQL 条件 | 执行 SQL、任意 SQL、WHERE 语句 | 行级策略单表抽屉的受限布尔条件输入方式（`=`/`IN`/`NOT IN`、`AND`/`OR`），服务端解析规范化为 v2 分组，不直接执行 SQL（REQ-0273） |
| System Denied | 系统禁止 | 系统不可授予 | 全局禁止作该行主标题（单项禁用态仍可用既有「全局禁止」） | AbsoluteDeny 工具集说明文案；页底固定句为「角色只能授予受控查数与知识能力；不能授予直接执行 SQL，也不能绕过 Lucy 的权限与审计通道。」 |
| Published Measures | 已发布指标 | 已发布的指标 | 可授权指标、指标组 | 已通过发布工作台激活的 Measure 集合；权限摘要中用「对应 N 个已发布指标」；非授权对象，不新增指标授权字段 |
| Pending Changes | 待发布变更 | 本次将同步的变更（作栏标题） | 当前作者内容与最近有可靠同步证据的内容版本之间的差异；用于发布工作台左栏与系统概览的待办统计（Spec 20261030 三栏） |

### 3.0 弃用别名（仅供溯源，不允许出现在新代码 / 新文档）

| 弃用别名 | 最后出现 | 弃用理由 | 替代 |
|---|---|---|---|
| 语义维护工作台 | `webui/src/app/App.tsx:114`（v0.1 及之前） | M36 §4 已将 Lucy WebUI 心智从「资源维护」升级为「运维控制台」 | Data Agent Ops Control Plane |
| 运维控制面 | `webui/docs/39-data-agent-ops-platform-global-ux-spec.md` §1 背景 line 25（v0.1） | M37 顺手统一为「运维控制台」，避免 spec 39 ↔ spec 40 漂移 | Data Agent 运维控制台 |
| KTX WebUI 治理控制台 | `docs/webui/webui-module-guide.md:19`（v1.3 及之前） | 品牌已切到 Lucy | Data Agent Ops Control Plane |
| 本地治理工作台 | `docs/governance/project-overview.md:67` | 同上 | Data Agent Ops Control Plane |

### 3.1 Review 与 Approval 的边界

`Review` 和 `Approval` 都可能发生在变更治理流程中，但产品语义不同，不能混用。

| 概念 | UI 主术语 | 典型对象 | 推荐动作按钮 | 不应使用 |
|---|---|---|---|---|
| Review | 审阅 | YAML diff、语义变更、PR-like 变更集、质量评测结果 | `提交审阅`、`通过审阅`、`退回修改` | `同意`、`驳回` |
| Approval | 审批 | 带权限控制的发布、上线、访问授权、治理流程 | `同意`、`驳回`、`撤回审批` | `通过审阅` |

判定规则：

- 如果核心任务是检查内容质量、差异、可维护性，使用 `审阅`。
- 如果核心任务是基于权限作出治理决策，使用 `审批`。
- `审阅人` 负责检查内容；`审批人` 负责作出批准 / 驳回决定。
- 同一流程可以先审阅再审批，但两个阶段的标题、按钮和状态必须分开表达。

## 4. 模块术语分区

### 4.1 数据库接入

| Canonical Term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| API Source | API 数据源 | 接口表、接口镜像 | 沿用新建连接入口，按操作发布，可由问数方按权发现 |
| Read-only Operation | 只读操作 | 任意代理 | 逐操作核验，GET 与 POST 均需只读依据 |
| API Data As Of | 数据截止时间 | 查询时间、已核验新鲜度 | 无上游声明时标为未知，保留时区与日粒度 |
| Connection Overview | 连接概览 | 连接总览混用 | 数据库与 API 数据源接入工作台，沿用现有导航 |
| Create Connection | 新建连接 | 新建链接、添加联接、创建数据源（作主按钮） | `/connections` 创建连接配置；非「添加 Schema」（Spec 124） |
| Edit Connection | 编辑连接 | 修改数据源、换库、改链接、编辑联接 | `/connections` 就地改服务器地址；保留连接 ID（`lucy-20261101-connection-endpoint-edit`） |
| Connection Server Address | 服务器地址 | IP、Endpoint（作主标签）、主机端口（作主标签） | 编辑连接表单 host 标签 |
| Edit Connection Preview | 编辑预览 | — | 编辑连接 dryRun 脱敏预览 |
| Shared Endpoint Acknowledgement | 仍要改到相同端点 | 仍要新建连接、强制新建 | 编辑路径端点冲突确认 |
| Delete Connection | 删除连接 | 删除链接、删除联接、删除数据库、删库 | 从 `ktx.yaml` 卸载整条连接配置；不触碰物理库（Spec 127） |
| Connection Delete Impact | 删除影响 | — | dryRun 摘要：Schema、已启用表、secret、YAML 资产、Role、Wiki（Spec 127） |
| Confirm Connection ID | 输入连接 ID 以确认 | — | 删除连接确认前须原样输入目标连接 ID（Spec 127） |
| Delete Password File (optional) | 同时删除密码文件 | 默认级联删除密钥 | 仅约定 `.ktx/secrets/<connId>-password`（Spec 127） |
| Delete Connection YAML Assets (optional) | 同时删除本地 YAML 资产 | 默认级联删除 | `semantic-layer/<connId>/` 下 Manifest / overlay（Spec 127） |
| Connection ID | 连接 ID | 连接名（作主标签） | `connections.<id>` 键；受标识符规则约束 |
| Connection Password | 数据库密码 | 密钥、Token（作主标签） | 新建表单一次性输入；写入 `.ktx/secrets/<id>-password` 后不可回显 |
| Amazon Athena | Amazon Athena | Redshift 驱动、JDBC、Athena API（作类型名） | 新建连接的数据库类型。写入 KTX `driver: athena`。Glue 范围用 `databases`，结果前缀用 `s3_staging_dir`。不保存数据库密码 |
| Password File Reference | 密码文件引用 | 明文密码（配置态） | `password: file:…`；API 只暴露 `passwordSource` |
| Connection Create Preview | 新建预览 | — | dryRun 脱敏 diff 与 secret 路径预告 |
| Table Whitelist | 启用表范围 | 白表、表白、表白名单（主导航禁用） | `enabled_tables` 的 UI 管理入口 |
| Add Schema | 添加 Schema | 添加架构、添加模式 | 向连接配置追加 Schema |
| Endpoint Already Connected | 主机端口已有连接 | 重复数据源、IP 冲突、端点唯一 | 软门禁发现同端点已有卡片。不是唯一约束（Spec 160） |
| Separate Connection Acknowledgement | 仍要新建连接 | 强制新建、忽略重复 | 唯一匹配下显式创建第二条连接（Spec 160） |
| Different Database Acknowledgement | 新建连接 | 再建一张数据库、追加 Schema | 同一主机端口上的另一个 database。提交前说明会多一张卡片（Spec 160） |
| Target Schema | 目标 Schema | 目标架构、目标模式 | 上传或添加流程中的目标 Schema |
| Manifest Status | Manifest 状态 | 清单状态、舱单状态 | Schema manifest 是否存在 |
| Missing Manifest | 缺失 Manifest | 财政部舱单、缺失清单 | 本地 manifest 文件不存在 |
| Upload Schema Manifest | 上传 Schema Manifest | 上传 Manifest | 上传该 Schema 的 YAML、裸用“上传 YAML” | 写入 `semantic-layer/<connection>/_schema/<schema>.yaml`；主入口位于 `/connections` |
| Schema Manifest Repair Link | 去连接概览上传 Manifest | 打开连接概览 | 当前页独立上传 YAML | 启用表范围缺失 Manifest 诊断只跳转，不在当前页上传 |
| Refresh Local Catalog | 刷新本地目录 | 重新加载资产 | 重新读取本地 YAML 资产 |
| Live Table Count | 库内表数 | 物理表数（主导航）、远端表数、DB 表数 | 物理库账号可见 BASE TABLE 数量；与 Manifest / 启用计数严格区分 |
| Discovered Table Count | 已发现表数 | 本地表数（作主标签时易混）、物理表数、远端表数 | Schema Manifest 已读入本地 Catalog 的表数；KPI 卡亦称「服务器目录已发现表」；非 DB 实时扫描 |
| Enabled Table Count | 已启用表数 | 白名单表数、启用表数（旧列头，仅兼容旧文档） | `ktx.yaml` `enabled_tables`；对齐 `/connections` 列头「已启用表数」 |
| Unenabled Table Count | 未启用表 | 未白名单表（主导航禁用） | 已发现但未进入 `enabled_tables`；缺 Manifest 的未知表不计入 |
| Invalid Enabled Table | 无效启用 | 孤儿表、孤儿启用（用户可见主文案禁用） | `enabled_tables` 有、本地 Schema Manifest 无的 `schema.table`（Spec 116）；仅 tables query **success** 后可判定（P1-80） |
| Remove Invalid Enabled | 移出无效启用 | 清理孤儿、删除脏启用 | 启用表范围页从草稿移除全部无效启用（Spec 116）；tables 未就绪时不可达／禁用（P1-80） |
| Tables list loading | 正在读取表清单… | 加载中、同步中（过宽） | 启用表范围：该连接 `/tables` pending／无成功 data（P1-80） |
| Tables list read failed | 表清单读取失败，请重试。 | 缺少 Manifest、无效启用 | 启用表范围：该连接 `/tables` isError；可附重试（P1-80） |
| Request Budget Exceeded | 本次计算耗时过长，已停止。请稍后重试，或缩小范围。（请求编号：…） | 超时、504、REQUEST_BUDGET_EXCEEDED（裸露）；服务故障 | 行级策略预览／模板批量超过请求预算（408，REQ-0213 SC-02）；`请求编号` 随响应附带，需加 `notranslate` |
| Workload Busy | 任务较多，请稍后重试。 | 429、WORKLOAD_CAPACITY_BUSY、排队、限流（裸露） | 交互重活通道满（429，REQ-0213 SC-03）；沿用既有 `WORKLOAD_CAPACITY_BUSY` 文案 |
| Capacity Busy Auto Retry | 服务忙碌，正在自动重试… | 429、WORKLOAD_CAPACITY_BUSY、失败、错误（自动重试窗口内不是失败） | Agent／角色／Token 治理列表在控制面暂停接入（429 `WORKLOAD_CAPACITY_BUSY`）的约 30 秒窗口内自动重试时的状态条（RWD-FUP-07）；窗口耗尽后回到 Workload Busy 文案与「重试」 |
| Heavy Request Gateway Failure | 服务暂不可用，请稍后重试。 | 504、503、502、响应格式无效（对网关 HTML 失败） | 行级策略预览／模板批量遇网关 502／503／504／408 且响应非 Lucy JSON 时的面板失败条；附「重试」按钮（REQ-0213 SC-01）；与 Manual Refresh Entry 的「刷新」并存，本行失败条按钮沿用 Spec／HPH-01 的「重试」 |
| Live Catalog | 库内目录 | 物理扫描（作主标签） | Owner 按需只读目录查询结果 |
| Refresh Live Catalog | 重新拉取库内目录 | 刷新本地目录（易混） | 仅 bypass TTL 重查物理库 |
| Select Schema | 选择 Schema | 选择架构、选择模式 | Add Schema 下拉候选 |
| Enter Schema Manually | 手动输入 Schema 名称 | 手动输入架构 | 仅库内目录失败或候选为空时，表单改为输入框；有候选时不提供切换 |
| Remove Schema | 移除 Schema | 删除数据库、删库、删除架构、删除模式 | 从连接配置卸载 Schema；不触碰物理库（Spec 117） |
| Schema Remove Impact | 移除影响 | — | dryRun 摘要：已启用表、Manifest、overlay、Wiki 引用（Spec 117） |
| Delete Schema Manifest (optional) | 同时删除 Schema Manifest | 默认级联删除 | 可选勾选；默认关；仅 dryRun:false 时生效（Spec 117） |
| Delete Semantic Overlays (optional) | 同时删除 semantic overlay | 默认级联删除 | 可选勾选；默认关；仅 dryRun:false 时生效（Spec 117） |
| HiveServer2 (HS2) | HiveServer2（HS2） | Hive Metastore、Hive 元数据服务（指同一对象时）、Hive 集群 | Hive 查询服务端；连接元数据服务不等于可问数。不得与 Hive Metastore 混称（P1-4） |
| Hive Direct Connection | Hive 直连 | Doris／SelectDB 外部 Hive Catalog、MySQL／PostgreSQL 协议兼容、Hive 兼容连接 | Lucy 通过受管 Hive JDBC worker 连接 HS2 的连接类型；不是其它引擎的 Hive Catalog 接入（P1-4） |
| Hive Compile Bridge | Hive 编译桥 | Hive 执行器、Hive 查询引擎、Hive 编译器 | Lucy 调用原版 `ktx-daemon semantic-query`、显式传入 `dialect=hive` 的只编译进程边界；不执行 SQL，不持有数据库凭据（P1-4） |
| Hive Table Partition | Hive 表分区 | 模块术语分区、窗口分区、PARTITION BY（指窗口时）、Hive 分桶（指同一对象时） | 物理表按分区键切分存储与剪枝的单位。不是窗口函数 `PARTITION BY`，也不是术语标准文档结构里的「模块术语分区」（L25-10 执行波） |
| Partition Key | 分区键 | 分区字段（含混）、partition column（用户可见主文案禁用英文） | 已登记的分区列名及层级顺序；须来自元数据采集（L25-10 执行波） |
| Partition Bound | 分区边界 | 分区过滤（含混）、LIMIT、行策略、问询预算（指同一对象时） | 聚合前可证明的有界分区谓词集合；`LIMIT`／行策略／预算都不是分区边界（L25-10 执行波） |
| Partition Predicate Gate | 分区谓词门禁 | 分区优化、分区提示、成本建议 | 编译后、JDBC 前的硬检查；失败则拒绝分派（L25-10 执行波） |
| Hive JDBC Worker | Hive JDBC 执行器 | Hive 编译桥、KTX 执行器、通用 JDBC 插件 | 受管只读执行进程；持有凭据；不接受 Agent 自定义 JDBC URL／JAR／会话初始化（L25-10 执行波） |
| Live Table List | 库内表清单 | 物理表清单、扫描结果、库内表名 | 物理库账号可见的表名清单。非 Schema Manifest、非启用表范围（Spec 190） |
| Table Structure | 表结构 | 表定义、字段清单 | 物理表的列、类型、可空、主键与注释（Spec 190） |
| Table List Diff | 表清单差异 | 结构差异、变更清单、差异结果 | 自动层的差异：新增表、已消失表、列数变化。按每轮库内结果与上一轮比较得出（Spec 190） |
| Table Structure Diff | 表结构差异 | 深度扫描结果、列级差异报告 | 按需深查的列级差异：列名、类型、可空、主键的增删改。与「表清单差异」是两层，不得混用（Spec 190） |
| Reconciliation State | 当前对账状态 | 差异结果、对比结果 | 最新库内表清单与 Schema Manifest、启用表范围的当前差集。随快照或本地资产重算，不累积历史（Spec 190） |
| Change Event | 变更事件 | 操作日志、变更记录 | 库内前后两轮之间发生过的变化，仅供审计与追踪。不得当作当前状态（Spec 190） |
| Continuous Discovery | 持续感知 | 自动扫描、定时扫描、后台扫描 | 后台定期读取库内表清单并比对。只读，不改授权（Spec 190） |
| Discovery Paused | 持续感知已暂停 | 扫描暂停、发现失败 | 凭据或连通性原因导致持续感知停止。必须带具体原因（Spec 190） |
| Read Table Structure | 读取库表结构 | 扫描、物理扫描、重新扫描物理库 | 只读读取物理库的表结构（Spec 190） |

### 4.1.1 Hive 直连接入边界

「Hive 直连」「HiveServer2（HS2）」「Hive 编译桥」「Hive JDBC 执行器」「Hive 表分区」的关系固定如下，不得互相替换：

- **Hive 直连** 是 Lucy 的连接类型，连接对象是 HS2，完整链路为「语义编译 → 严格 AST／来源／策略／能力检查 → **分区谓词门禁** → 受管 JDBC worker → HS2」。
- **HiveServer2（HS2）** 是被连接的服务端，只接受 SQL 并返回结果；它不参与语义编译，也不持有 Lucy 的语义资产。
- **Hive 编译桥** 是 Lucy 内部的只编译进程边界：只把已发布语义资产编译成 Hive SQL 与语义计划，不连库、不执行、不持有凭据。
- **Hive JDBC 执行器** 是受管只读执行进程；持有凭据；只在分区谓词门禁通过后分派。
- **Hive 表分区** 是物理表按分区键切分与剪枝的单位；**不是**窗口函数 `PARTITION BY`，也不是本文「模块术语分区」这类文档结构用语。

边界约束：

- 「编译成功」不等于「HS2 可执行」，也不等于「分区边界成立」。缺分区边界不得分派 JDBC；`LIMIT`、行策略与问询预算都不是分区边界。
- Hive database 在治理界面映射为 Schema；沿用既有「连接」「连接 ID」「连通测试」「Schema」「Schema Manifest」「semantic overlay」「启用表范围」「最终行约束」「配置审计」，不另造含混的 Catalog 层级。
- 缺客户环境时 Hive 支持状态为 `blocked_environment`，不得显示为已支持或已验证；编译侧或问数功能合同收口都不自动晋级支持矩阵。

Protected DOM（用户可见 DOM 须 `translate="no"` + `notranslate`）：`HiveServer2`、`HS2`、`JDBC`、`JRE`、`KTX`、`ktx-daemon`、`semantic-query`、`dialect=hive`、`PARTITION BY`、`SourceDefinition`、`forced_filters`、`filters[]`、`predefined_measures_only`、分区键列名、拒绝码、数据库／表／字段标识、文件名、路径与 URL。

跨模块沿用：本节 Hive 主术语在语义建模、访问治理、审计与发布各面的引用沿用同一主术语，不另造别名；其它模块如需新增 Hive 专属概念，先按 §5 登记再写文案。

### 4.2 语义建模

| Canonical Term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| Table Catalog | 语义资产 | 表目录（历史别名，仅兼容旧文档 / 深链语义） | 表格目录、表目录（主导航 / PageHeader 禁用） | 已入库语义层结构化 YAML 对象列表 |
| Business Wiki | 业务 Wiki | Wiki 文档（仅兼容期） | 业务解释和口径文档 |
| Rename Wiki Directory | 重命名目录 | 重命名 folder、改名 folder | 同父级下修改 Wiki 目录路径最后一段（Spec 109） |
| Directory Rename Preflight | 重命名预检 | 覆盖预检混用 | 重命名前展示源/目标路径与影响摘要 |
| Source Wiki Directory | 当前目录路径 | 源目录（仅预检补充） | 改名前 `wiki/<path>/` |
| Target Wiki Directory | 目标目录路径 | 新目录（仅预检补充） | 改名后 `wiki/<path>/` |
| Delete Markdown Document | 删除文档 | 删除 MD、删文件、删除 page | 删除当前已保存 Wiki Markdown（Spec 118） |
| Document Delete Confirmation | 删除确认 | 删除预检（与上传预检混用） | 删除文档确认对话框；展示目标 `wiki/<key>` |
| Wiki Frontmatter | 文档属性 | 前置元数据、frontmatter（用户可见文案）、元数据块 | Wiki 文档开头 `---` 之间的属性块；仅支持 YAML 格式，其它格式报「仅支持 YAML 格式的文档属性」（V-08，错误码 `WIKI_FRONTMATTER_UNSUPPORTED`）。`YAML` 为专业英文术语，DOM 须加翻译防御 |
| Business Annotation | 业务注释 | 查看注释可接受 | 面向业务的表 / 字段解释 |
| Metric Definition | 指标定义 | 度量定义混用 | 指标口径、聚合方式、过滤条件 |
| Dimension Definition | 维度定义 | 维数定义 | 维度字段和展示属性 |
| Upload Semantic Overlay | 上传 semantic overlay | 上传 overlay YAML | 裸用“上传 YAML” | 写入 `semantic-layer/<connection>/<table>.yaml` |
| Field Exposure | 字段暴露 | 列级权限、列级脱敏、按角色分列、隐藏列（作文案主术语） | Source 级业务暴露裁剪；库存 ≠ 暴露；全实例同一套采用集。协议名 `field_exposure`。**业务暴露裁剪 ≠ 列级安全** |
| Unexposed Field | 未暴露字段 | 禁用字段、脱敏字段、隐藏字段（作文案主术语） | 台账 `excluded_columns` 中的物理列；工作台仍可见可恢复 |
| Field Not Exposed | （机器码，不新造 UI 译名） | — | 裁决码 `field_not_exposed`：查数面点名未暴露字段；沿用「访问控制」裁决码呈现 |
| Field Exposure Unavailable | （机器码，不新造 UI 译名） | — | 裁决码 `field_exposure_unavailable`：台账／期望集合／执行代次不可用，或四透传首期 trimmed 阻断 |
| Data Profiling | 数据探查 | 数据挖掘、直连查库 | 面向治理方的受控只读表样本与列统计查看能力（`REQ-0199`） |
| Sample Preview | 样本预览 | 全表预览、明细导出 | 受限 `LIMIT N`（≤100 行、单格 ≤512B、总载荷 ≤256KiB）的只读样例行展示；不提供 CSV 导出与单单元格复制按钮（`REQ-0199`） |
| Column Profile | 字段画像 | 全表画像、数据质量评分 | 基于有界样本（≤5000 行）的非空率、近似基数、Top 样例值与极值摘要（`REQ-0199`） |
| Suggested Pruning | 建议裁剪 | 自动删列、列级脱敏 | 基于画像规则给出的候选取消暴露提示，不自动生效且跳过已被语义资产引用的列（`REQ-0199`） |

语义层对象展示必须遵守自顶向下的层级顺序：

```text
Connection (连接)
  -> Schema
  -> Table (表 / 底表)
  -> Semantic Source (语义源)
  -> Metric / Dimension (指标 / 维度)
```

面向业务分析师的 UI 优先使用 `指标 (Metric)`，因为用户关心业务口径和分析结果。只有在语义模型内部表达式、聚合节点或兼容 Cube/dbt 等建模术语时，才使用 `度量 (Measure)`。

示例：

- 业务页面：`新增指标`、`指标定义`、`指标口径`
- 模型内部：`Measure 表达式`、`Measure SQL`

### 4.2.1 数据接入 / 语义建模 / 语义资产交付边界

数据接入负责让 Connection、Schema、启用表范围和 Schema Manifest 进入 Lucy，并保持本地 Catalog 可读。
语义建模负责维护已进入 Lucy 的表的业务语义，包括字段说明、grain、指标、分群和 Join。
语义资产交付负责资产包级导入、导出、Validate Gate 与发布。

运维口径（Spec 104）：`/overview`「语义覆盖 / 待补语义」与 `/catalog` 默认列表只统计 **已启用 ∩ Manifest**；Manifest 中未启用的表可经 Catalog「启用范围 = 全部」查看，但不进入待办分母。

| 能力 | 数据接入 | 语义建模 | 语义资产交付 |
|---|---|---|---|
| 查看 Connection | Owner | Consumer | Consumer |
| 新建连接（含一次性密码落盘） | Owner | 不负责 | 不负责 |
| 添加 Schema 到 `ktx.yaml` | Owner | 不负责 | 不负责 |
| 连通测试 | Owner | 不负责 | 不负责 |
| 启用表范围 / `enabled_tables` | Owner | Consumer | Consumer |
| Manifest 状态 | Owner | Consumer | Consumer |
| 上传 Schema Manifest | Owner | 不作为主入口 | 可包含在资产包中 |
| 刷新本地目录 | Owner | 可提示 | 可触发发布后刷新 |
| 表目录浏览 | Consumer | Owner | Consumer |
| 字段描述 | 不负责编辑 | Owner | 可发布 |
| grain | 不负责编辑 | Owner | 可发布 |
| Metric / Measure | 不负责编辑 | Owner | 可发布 |
| Segment | 不负责编辑 | Owner | 可发布 |
| Join | 不负责编辑 | Owner | 可发布 |
| semantic overlay YAML | 不作为主入口 | Owner | 可包含在资产包中 |
| 资产包导入 / 导出 | Consumer | Consumer | Owner |
| validate / reindex | 基础刷新后可触发 | 语义变更后必须触发 | 发布 gate 必须触发 |

接入向导主文案（Spec 157 / 158 / 167）：

| 说法 | 用途 | 不使用 |
|---|---|---|
| 接入进度 · 第 n 步，共 6 步 | 连接卡片与接入向导弹窗共用的当前步骤。卡片写「接入进度 · 第 n 步」，弹窗写全句并带上当前步骤名 | 接入进度 n/6 |
| 准备表结构 | 第 2 步标题和第 1 步出口；缺 Manifest 时从 Schema 行进入的抽屉标题（Spec 164） | 把「上传 Schema Manifest」当作唯一步骤名 |
| 从数据库读取表结构 | 尚无 Schema Manifest 时的主按钮。接入向导第 2 步，添加 Schema 成功步、缺 Manifest 的 Schema 行（Spec 164）；已有 Manifest 时放在 Schema 行「更多」中，保留原 YAML 中已有表并从数据库勾选尚未写入的表 | 自动生成清单、跳过 Manifest、按张手写 YAML、覆盖已有表说明 |
| 使用已有 Schema Manifest | 已有资产时的默认主动作 | 请重新上传、强制替换 |
| 我已有 Schema Manifest | 展开上传 | 裸「上传 YAML」 |
| 替换已有 Schema Manifest | 主动覆盖入口，确认后再写入 | 自动覆盖 |
| 结束并稍后继续 | 关闭并保留第 2 步断点 | 稍后上传 Schema Manifest |
| 表「x」这次没有读完，请稍后重试。 | 客户端在单表连续两次收到 deferred 后的失败提示（P1-34 §11 C6；`prepareSchemaStructure.ts`）。用于错误汇总文案。x 为实际表名 | 读取超时、批量读取失败、服务器未响应（作 C6 文案）|
| 如何生成 Schema Manifest | 第 2 步折叠提醒（Spec 167）。展开后只说明：要自己准备文件时，把编写说明交给 Agent。读库由主按钮「从数据库读取表结构」承担 | 下载 Skill、去某个客户端安装、先准备好 YAML 再启动向导 |
| 如何写业务 Wiki | 第 5 步折叠提醒（Spec 167）。先说明可直接写、上传或跳过；不知道写什么时把编写说明交给 Agent | 维基模板、把业务 Wiki 写成必填 |
| 编写说明 | 交给 Agent 的生成说明，可复制或下载（Spec 167）。不限定客户端 | Skill、配置作者、业务 Skill |
| 暂不补充业务语义，使用数据库字段信息继续 | 第 4 步默认动作 | 采用基础字段语义、自动生成语义 |
| 表结构已准备 | 仅 Schema Manifest 与启用表已满足 | 问答已就绪、服务已就绪 |
| 服务链路已就绪 | 运行时门禁通过 | 仅结构满足时使用 |
| 客户端已就绪 | 服务已就绪且已有有效凭据 | 尚未签发凭据时使用 |

按钮、Drawer 标题、Toast 主动作不得裸用 `上传 YAML`。必须写明 `上传 Schema Manifest`、`上传 semantic overlay` 或 `上传资产包`；说明文中使用 `YAML 资产` 总称时，必须在同一段落中说明具体类型。

入口归属：

- Schema 级 YAML（Schema Manifest）上传主入口位于 `/connections`。
- `/connections/whitelist` 只展示缺失 Manifest 诊断与 `去连接概览上传 Manifest` / `打开连接概览` 跳转，不提供独立上传入口。
- Table 级 YAML（semantic overlay）上传入口位于语义层维护的 `表目录` 或表详情业务语义区域。

### 4.3 审阅与审核 / 语义发布

| Canonical Term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| Change Review | 变更审阅 | 变更审核混用 | 人工检查语义资产变更 |
| Approval Flow | 审批流程 | 审阅流程混用 | 需要批准 / 驳回的流程 |
| Reviewer | 审阅人 | 审核员混用 | 执行 review 的角色 |
| Approver | 审批人 | 审阅人混用 | 执行 approval 的角色 |
| Activation Prep Panel | 生效准备 | 发布门禁（作本页栏标题） | `/publish/workbench` 右栏（Spec 123；取代 Spec 112「发布门禁」栏名） |
| Pending Changes | 待发布变更 | 本次将同步的变更（作栏标题）；发布门禁（作栏标题） | `/publish/workbench` 左栏主标题；标题旁显示待同步文件数。**本行修订 Spec 123 与本表旧约束**：待发布变更由「禁止作唯一栏标题」改为左栏主术语（Spec 20261030 三栏） |
| Sync Change List | 本次将同步的变更 | 待发布变更（作栏标题） | 本批整批同步的说明文案；副文「本批一并同步 N 项（不可分文件勾选）」（Spec 123） |
| Change Detail | 变更详情 | 裸文件路径作栏主标题；默认常驻最大栏 Diff | 按需 Drawer；路径为副信息（Spec 119） |
| File Change Status | 已修改 / 新增 / 已删除 / 已重命名 / 已变更 | 状态：W、M、A（裸内部码） | 待同步文件业务态 |
| Schema Manifest Impact | Schema Manifest 变更 | 把 `_schema` basename 当作「表」 | 生效准备影响区分栏 |
| Table Overlay Impact | 表语义变更 | — | overlay 影响表列表 |
| Publish Flow Steps | 审阅变更 → 校验 → 同步索引 | 发布并重建索引（作本页步骤末项） | 生效步骤指示（Spec 123） |
| Sync Index and Activate | 同步索引并生效 | 发布并重建索引（作本页 Header/确认主 CTA） | 有待同步变更时主按钮（Spec 123） |
| Sync Index | 同步索引 | — | 无待同步变更时增量 reindex |
| Full Reindex | 全量重建索引 | 强制重建索引（作本页文案） | 「更多」菜单；`force:true`（Spec 123） |
| Confirm Sync Drawer | 确认同步索引并生效 | 确认发布并重建索引；发布语义资产（作本确认侧栏标题） | 确认路径（Spec 121+123）；非上传 |
| Upload Semantic Assets | 上传语义资产 | — | Catalog / 连接等入口；**禁止**作为 `/publish/workbench` 本页入口（Spec 123） |
| Publish Semantic Assets Drawer | 发布语义资产 | — | 仅上传路径 Drawer 标题；不在工作台本页 |
| Pending Sync File Count | N 个待同步文件 | 把该数字称为校验通过的文件数 | 本批一并同步的文件数，含 Wiki 与其它非表文件（Spec 145） |
| Publish Scope Written | 写入 | 把已删除语义源和写入并列 | 发布记录变更范围；只含记录时内容根仍可读的语义源（Spec 85 v1.1） |
| Publish Scope Removed | 已删除 | 已移除（作变更范围分组）；与写入放在同一组 | 发布记录中已入账、但内容根文件已不存在的语义源 |
| Mirror Only Semantic Notice | 镜像中仍有内容根已删除的语义文件，本次索引可能继续收录 | 在该提示上提供删除镜像 | 发布工作台只读提示（Spec 180 v0.2）；不删除镜像文件 |
| Table Validation Result | 表语义校验通过 A/B | 校验成功（不说明校验对象）；校验通过 N 张（不写分母） | 进行态为「正在校验表语义…」。B 为本批进入表语义校验的表数，A 为通过数；与待同步文件数分列（Spec 145） |
| Batch Selection Scope | 已选择 N 张表 | 把「全部」当作当前页 | Catalog 多选计数；选择项是完整表身份三元组（L25-11 §3.1） |
| Select All Filtered Results | 选择全部筛选结果 | 全选本页 | 覆盖当前筛选的完整结果集，由服务端解析为范围快照（L25-11 §3.1） |
| Batch Download Semantic Assets | 批量下载 | 批量导出（作 Catalog 动作文案） | 按所选表生成语义维护包（L25-11 §5） |
| Batch Semantic Validation | 批量校验 | 全部可查询；业务正确 | 独立批量校验动作与报告（L25-11 §6） |
| Import Semantic Assets Package | 导入语义资产包 | 上传成功（作结果文案） | 导入受控 staging；导出基线缺失时提示重新导出（L25-11 §5） |
| Semantic Maintenance Package | 语义维护包 | 完整备份；配置恢复包 | 格式 `semantic-maintenance-package/v1`（L25-11 §5） |
| Activation Unconfirmed | 生效状态待确认 | 用绿色成功掩盖索引或恢复失败 | 索引或恢复未证明时（L25-11 §7.1） |
| Recent Releases | 最近发布 | 已生效（作右栏标题） | `/publish/workbench` 右栏摘要标题；含进行中与失败的发布尝试，与完整「发布记录」入口区分（Spec 20261030 三栏） |
| Affected Tables | 涉及的表 | 影响表数（作主区标题）；把重新索引的表都算进来 | 确认侧栏主区标题；按直接变更与明确首次核对对象去重计算（Spec 20261030 三栏） |
| Impact Reason | 影响原因 | 影响分析；变更原因（混用） | 逐表说明「为什么被纳入这次同步」；只陈述有证据的纳入原因，不解释维护人动机（Spec 20261030 三栏） |
| Change Source | 变更来源 | 来源（作逐表说明） | 逐表说明纳入途径：本次导入 / 既有待发布变更；与影响原因、修改者动机分开（Spec 20261030 三栏） |
| Schema Level Change | Schema 级变更 | 表语义变更（用于无逐表变化的 Manifest） | Manifest 只有 Schema 级元数据变化时单列，不凑入表数（Spec 20261030 三栏） |
| Related Validation Scope | 关联与校验范围 | 影响的表（用于仅被引用的对象） | 仅显式引用或校验依赖的对象；不计入「涉及的表」（Spec 20261030 三栏） |
| Impact Scope Pending Verification | 影响范围待核对 | 已生效；校验失败 | 逐表影响无法解析、身份缺失或范围不完整时的分区；此时禁用提交（Spec 20261030 三栏） |
| First Verification | 首次核对 | 新增表；已确认发生语义变更 | 尚无完整生效基线时的首次同步核对；不冒称新增或已确认变更（Spec 20261030 三栏） |
| Pending Verification | 待核对 | 待确认；已发布 | 首次基线核对或状态异常的界面说法；不等于失败或已生效（Spec 20261030 三栏） |
| Activation Status Unverified | 生效状态待核验 | 已生效 | 结果证据缺失时的界面说法；与「生效状态待确认」（L25-11）并列使用（Spec 20261030 三栏） |

审阅与审批的流程分工必须与第 3.1 节一致：

- `变更审阅` 使用 `提交审阅`、`通过审阅`、`退回修改`。
- `审批流程` 使用 `同意`、`驳回`、`撤回审批`。
- 不得把 `通过审阅` 用作权限审批动作。
- 不得把 `同意` 用作普通 YAML diff review 动作。

### 4.4 质量评测

| Canonical Term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| Evaluation Case | 评测用例 / 评测集 | Case 管理、案例管理 | 单条测试问题或评测样例 |
| Evaluation Domain | 评测域 | 领域（作本字段主标签）、业务域（作本字段主标签） | 质量评测模块中用例／运行所属的 Domain 分组标签；英文 `Domain` 为 Protected term（DOM `translate="no"`）；REQ-0123 OQ-3＝A（2026-11-29） |
| Evaluation Run | 评测运行 | 评价运行 | 一次批量评测执行 |
| Eval Domain | 评测域 | 业务域、评测集（与 Evaluation Case 混淆）、裸 Domain 作中文标签、质量域 | 评测用例／运行／监控的命名空间（路径 `evals/<domain>/…`、API `:domain`）。**UI 控件与列头**用「评测域」；**取值**（如 `kx_financial`）仍为 Protected，DOM 须 `translate="no"` + `notranslate`。与 Skill 路径段 `domain`（§4.10 Protected）同形不同义：Skill 保持技术 protected term，评测模块用户可见标签统一「评测域」。REQ-0123 OQ-3（2026-11-30） |
| Trend Monitoring | 趋势监控 | 趋势监管 | 质量指标随时间变化 |
| Security Evaluation Candidate | 安全评测候选 | 安全候选（含义不完整） | 从访问拒绝日志提取、待人工审定并转为安全评测用例的权限与数据隔离场景 |
| Pass Rate | 通过率 | 成功率混用 | 评测通过比例。Spec 161 起，新运行的通过率只算答对了 /（答对了 + 答错了） |
| Answer Outcome | 答对了 / 答错了 / 没答出来 | 编译终态、结果轴 | 运行明细主列。没答出来不进入通过率分子和分母 |
| Field Question | 现场提问 | 业务候选、失败池 | 从访问日志中反复出现、待审定并收成评测用例的业务提问 |
| Offline Eval Batch | 离线跑批 | 本地 Agent 运行（作本路径主名称） | 经与 lucy_query 相同路径编译并在客户库重新执行 |
| As-of Date | 截止日期 | 快照日期（与本字段混用） | 跑批参数，用来绑定相对时间 |
| Needs Review | 待复核 | 待审定（审定留给现场提问和安全评测候选） | 语义版本变化后，用例暂停进入通过率 |
| Client Family | 脚本客户端 / 对话客户端 / 其他 | 把 curl 或 undici 并进脚本客户端或对话客户端 | 趋势监控现场区块的分行；读取时分类，不落库 |
| Source-Selection Correctness | 选表正确性 | 数值正确性、口径自动正确 | Eval 能否测出 Agent 是否选用了业务要求的 Source；不等于数值或口径自动正确（REQ-030-025，Spec v0.5 D1） |
| Gold Source Leak | 金标表名泄漏 | 候选表提示、选表辅助 | `composeQuestion` 把正确答案表名（如 `<table>.<measure>`）写进 prompt 的缺陷；去泄漏后基线见 `source-select-v1-post-leak-fix`（REQ-030-025 D1/D4/D8） |
| Domain Skeleton | 域评测骨架 | 五域全量金标、内容完备 | 五域（`pl`／`cash`／`asset`／`token`／`gpu`）各自最小可跑用例集，允许全部 `review_status: needs_review`，不代表客户内容承诺完备（REQ-030-025 D3/D13/O1） |
| Publish Smoke Enqueue | 发布后 Smoke 入队 | 门禁阻断发布、发布回滚 | 发布成功后对受影响 Eval domain 触发咨询性 smoke；FAIL 或入队异常不自动回滚 Publish，不把空可执行集记为 PASS（REQ-030-025 D5/D10/D14/O3） |

### 4.5 访问治理 / 使用概况

`/admin/usage` 页面（侧栏项 `admin-governance`，位于运行状态；旧 path `/admin/governance` redirect）术语来自 Spec 78 / 84，并由 Spec 86 修订路由与 KPI 主标签。Spec 148 增补「界面使用」视图（`?view=interface`）。Spec 156 将侧栏从访问治理移入运行状态，数据访问视图不再展示调用量、ACL 拒绝次数与多数请求耗时。**Spec 189 修订用量口径**：业务调用量改为「默认用量」口径（排除全部协议事件与默认视图排除的评测探针），并登记「默认用量业务调用」与「近 N 业务活跃 Token」。**Spec 194** 另登记真实问询及其伴随指标；这些词不替换业务调用量或近 N 活跃 Agent。**名册 Spec**（`docs/specs/lucy-20261030-agent-roster-spec.md` v1.4）登记 Agent 列表的「仅连接」「闲置」「无可用 Token」、Token 列，以及顶卡「暂时不能查数」；v1.3 名册呈现与 v1.4 顶卡替换均已落地：

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Usage Overview Page | 使用概况 | 访问使用概况 | 治理概览（本页主标题）、风控看板、运行体征（作本页 H1） | 主路由 `/admin/usage`；侧栏位于运行状态；逻辑归属路径为 `运行状态 / 使用概况`；一级根页面不渲染面包屑；页头说明随数据访问 / 界面使用切换；见 Spec 42 / 156 |
| Agent Admin Page Title | Agent | — | Agent 实例（弃用主标签） | `/admin/agents` 侧栏与 H1 |
| Agent Display Name | 显示名 | Agent 名称 | 列表主列用 Agent | 人读名称；详情可编辑、新建表单 |
| Agent User ID | 用户 ID | 用户 id | Agent 标识（与显示名混用） | 技术标识；搜索、详情只读 |
| Agent List Identity Column | 显示名/用户 ID | — | 列表主列仅写「显示名」而单元格含用户 ID | `/admin/agents` 列表主列头；双行：主行显示名、次行用户 ID（Spec 98） |
| Agent List Search | 搜索显示名或用户 ID | 搜索 Agent 名称 / 用户 ID | Agent 名称 | 列表搜索 placeholder |
| Agent Stats Range | 近 7 天 / 近 14 天 / 近 30 天 | 周、月 | 只提供近 7 天 | `/admin/agents` 页头时间窗；URL `range=7d\|14d\|30d`；列表默认近 30 天；KPI 标题随 N 变化 |
| Configured Agent Count | Agent 总数 | 已配置实例 | access.yaml 中的实例（主 hint） | 不随窗口变；含 `enabled: false` |
| Active Agent | 近 N 活跃 Agent | 活跃 Agent（叙述） | 最近活跃 Agent（主标签）；卡底「近 N 有调用」藏窗口 | N 进**标题**；Spec 189：窗口内至少 1 次**默认用量业务调用**的去重 Agent，纯协议与默认视图排除的评测探针不计入；是否只含当前配置 Agent 按页面人口边界确定 |
| Agent Active Rate | Agent 活跃率 | 活跃 / 总数 | — | 并入活跃 Agent 卡副行，不独立成卡 |
| Configured Token Count | 配置 Token | 已下发凭证 | access.yaml 配置数（主 hint） | 不随窗口变 |
| Available Token Count | 可用 Token | 当前可用凭据 | 活跃 Token、有效 Token（未说明 Agent 状态） | Agent 已启用且 Token 未过期的当前配置数 |
| Used Credential Count | 近 N 使用过的凭据 | 近窗凭据 | 近 N 活跃 Token | access_log 去重 hash prefix；可能包含已删除/已吊销凭据；有 prefix 碰撞时为部分可信。Spec 189：保持**全量访问**口径（含协议事件），不改名为业务活跃；可以多于「近 N 业务活跃 Token」。Agent 名册不展示该卡和该列 |
| Active Token | 近 N 使用过的凭据 | 活跃 Token（仅兼容历史字段叙述） | 近 7 天活跃 Token（写死）；卡底藏窗口 | Deprecated UI term；新 UI 使用 Used Credential Count。Spec 189 起，业务活跃口径用 Business Active Count（近 N 业务活跃 Token），与本行的全量访问口径并存且不混称 |
| Token Active Rate | Token 活跃率 | 活跃 / 配置 | access_log 去重 prefix | 并入活跃 Token 卡副行 |
| Authorized Table Count | 授权表 | 角色已授权表 | 配置表（本页主标签）、白名单表、启用表（本页禁止混用） | ACL 授权去重；≠ 启用表范围；不随窗口变 |
| Active Table Count | 近 N 活跃表 | 活跃表（叙述） | 热门表（与排行区分）；卡底藏窗口 | N 进标题；活跃率分母=授权表 |
| Business Call Volume | 近 N 业务调用量 | 业务调用量 | 近 N 调用量（未说明口径）、最近调用 | Spec 189：**默认用量**口径 —— 排除全部协议事件及符合 Spec 162 条件的评测探针；包含真实业务工具或受权限保护内容读取的成功、错误与拒绝尝试；用于 Agent 活跃判定 |
| Protocol Request Volume | 近 N 协议请求量 | 协议请求量 | 工具调用量 | Spec 189：全部握手、工具／提示发现、资源枚举、取消通知、服务发现及 `server/*` 协议方法（不再只有 3 种握手）；保留用于连接诊断。名册顶部卡和主表不展示，对象详情抽屉展示 |
| Last MCP Access | 最近 MCP 访问 | 最近访问时间 | 最近业务使用（混用） | 全历史最后一条 access_log；协议请求也会更新；Spec 189 保持不变。名册主表不展示，对象详情抽屉展示 |
| Last Business Use | 最近业务使用 | 最近业务调用 | 最近访问时间（混用） | Spec 189：全历史最后一次**默认用量业务调用**；协议事件与默认视图排除的评测探针不更新；可以早于「最近 MCP 访问」 |
| Default Usage Call | 默认用量业务调用 | 业务调用（技术口径） | 全部 access_log、协议请求、原始非协议调用 | Spec 189：非协议业务工具调用或受权限保护内容读取，且不是 Spec 162 定义的默认视图排除评测探针；**技术口径**，不新增卡片标题 |
| Usage Board Excluding Control-plane Calls | 不含控制面调用榜 | 去除运维调用的用量榜 | 业务用量（默认榜）、纯业务榜 | REQ-0228：在**默认用量业务调用**之上再按 `CONTROL_PLANE_TOOLS` 显式工具名集合排除（不用 `LIKE`）；「业务用量」仍指默认榜且**包含**控制面调用，须在答复里披露；来源无法区分时答「不可算」，不用 W1 聚合代替 |
| Business Active Token | 近 N 业务活跃 Token | 业务活跃 Token（叙述） | 近 N 使用过的凭据、可用 Token、仅发生握手的 Token | Spec 189：当前配置 Token 中，窗口内至少有 1 次默认用量业务调用的 Token |
| Real Question Count | 近 N 真实问询 | 真实问询 | 近 N 业务调用量、近 N 调用量（作本卡标题）；真实问询覆盖率 | 窗口内已落库原文问询，按问询 ID 去重。来源只认 `reported_tool` 与历史 `reported`。见 `docs/specs/lucy-20261030-access-grade-and-daily-question-kpi-spec.md` |
| Unreported Query Session | 近 N 未上报查数会话 | 未上报查数会话 | 未上报调用量；把它加进真实问询 | 窗口内有查数、且该会话从未落下原文问询的去重会话 |
| Connect-only Session | 近 N 仅连接会话 | 仅连接会话 | 活跃会话（未说明只有连接）；把它加进真实问询 | 窗口内该会话的调用全部是连接级 |
| Browse-without-ask Session | 近 N 浏览未问会话 | 浏览未问会话 | 浏览量；把它加进真实问询 | 到了浏览或准备，没有问询动作，也没有查数 |
| Connect-only Agent | 仅连接 | — | 仅连接会话（混称）；近 N 活跃 Agent；活跃 | `/admin/agents` 的标记和筛选项。近 7 天业务调用量为 0，且近 7 天协议请求量大于 0，或最近 MCP 访问落在本页窗口内而最近业务使用早于该窗口或为空。不计入近 N 活跃 Agent。指标不可用时不标记。与「近 N 仅连接会话」不是同一粒度。见 `docs/specs/lucy-20261030-agent-roster-spec.md`。名册页面已展示 |
| Idle Agent | 闲置 | — | 无业务调用（把仅连接或指标不可用算进本档）；未使用（作筛选项） | 只作 `/admin/agents` 筛选档。近 7 天没有业务调用，且不是仅连接。指标不可用的行不属于闲置，只留在「全部」。列表不另写「闲置」；空的最近业务使用仍写「未使用」 |
| No Available Token | 无可用 Token | — | 无可用凭据 | 可用 Token 为 0 且配置 Token 大于 0。名册 Token 格的主行，使用既有 warning 色。可用大于 0 时主行写「可用 n」 |
| Agent Roster Token Column | Token | — | 凭据、Token 凭据（作本列列头） | `/admin/agents` 列头。次行写「配置 n」。与 `/admin/tokens` 的「可用 Token」同口径；名册顶卡自 v1.4 起不再展示可用 Token 汇总。侧栏「Token 凭据」仍是 `/admin/tokens` 的页面名 |
| Temporarily Unable to Query Agents | 暂时不能查数 | — | 查数正常／查数异常（作本卡主值或按健康态改标题）；有 Agent 暂时不能查数（作名册页头整宽条标题） | `/admin/agents` 第四张 KPI 的固定标题。主值是因 EffectivePolicy 无法应用而暂停查数的 Agent 个数；健康时为 `0`，仍占第四格。不为健康／异常切换卡身份。名单与修复说明在卡展开区，不在名册页头整宽 banner。见名册 Spec v1.4 |
| Agent Disabled Mark | 已禁用 | — | 启用行上的启用胶囊、绿点、灰点 | 只出现在未启用 Agent 的显示名旁，用既有中性状态标记。筛选继续写「已启用 / 已禁用」 |
| Daily Question Table | 按日问询 | — | 趋势图、迷你图、sparkline（作本表标题） | Asia/Shanghai 日历日。各日相加等于同一窗口的四张卡。边缘日标明「未覆盖全天」 |
| Queries per Question | 每问询查数 | — | 平均调用量（未说明分母是原文问询） | 挂到本窗口原文问询上的查数次数除以近 N 真实问询。分母为 0 时不显示数字 |
| Unassigned Query Call | 未归属查数 | — | 未上报查数会话（混用） | 没有会话 ID 的查数次数，不折算成会话 |
| Unlinked Query Call | 未挂接查数 | — | 失败调用（混用） | 没有挂到任何原文问询上的查数次数 |
| Question Active Agent | 近 N 问询活跃 Agent | 问询活跃 Agent（叙述） | 近 N 活跃 Agent（混称）；最近活跃 Agent | 窗口内至少 1 条原文问询，或 1 个未上报查数会话。不替换 Spec 189 的近 N 活跃 Agent |
| Audit Write Completeness | 审计写入完整性 | 数据完整性 | 日志完整（绝对保证） | 只表达当前 Lucy 进程观测到的 pending / failed 写入状态 |
| Call Volume | 近 N 调用量 | 调用量（叙述） | 最近调用 | 调用监控页沿用；定义为 Business Call Volume |
| Typical Request Latency | 多数请求耗时 | P95（次级括注） | 响应上限（P95）作主标签；平均响应时长、AVG(duration_ms) | hint：95% 的请求在此时间内完成 |
| Agent Call Ranking | Agent 调用排行 · 近 N | Agent 使用排行 | 近窗口调用；实现向排序说明 | 条形图 Top 10；跟随窗口 |
| Token Call Ranking | Token 调用排行 · 近 N | Token 使用摘要 | 不重复展示顶部 KPI | 仅含当前配置 Token，按窗口 `calls` 降序；百分比按当前排行行合计；未配置或历史凭证不进入排行 |
| Table Call Ranking | 表调用排行 · 近 N | 最受访问表（Top 10） | 仅统计已结构化…（主副文案） | 条形图 Top 10 |
| Stats Snapshot Time | 统计时间 | — | 上次更新（本页主标签） | 三组 query 成功后的快照新鲜度；相对时间对齐系统概览；位于时间窗口切换左侧 |
| Device Name Remark | 设备名备注 | 备注 | Device（裸露作主标签）、绑定设备（暗示硬件强绑定） | 签发时可选；不写 access_log；见 Spec 124 |
| Last Seen Device Name | 最近设备名 | 运行时设备名 | 与备注混用为单一「设备名」 | 仅 `x-lucy-device-name`；见 Spec 124 |
| Agent Client Type | Agent 类型 | 客户端 | Device 类型 | 自报名是空的、`lucy` 或 `lucy-mcp-proxy` 且 User-Agent 属于已知产品时用产品名，否则用 `initialize.clientInfo.name` |
| Client IP | 访问 IP | 最近访问 IP | remoteAddress、XFF（裸露作主标签） | `access_log.client_ip`；Token 列表派生 `last_ip` |
| User-Agent | User-Agent | UA | 浏览器指纹 | HTTP 头截断存储；DOM 值 `notranslate` |
| Client Version | 客户端版本 | — | clientInfo.version（裸露） | 与客户端同一来源。已知产品覆盖占位名时用 User-Agent 里的版本 |
| Token Device Inventory | Token 设备清单 | 设备视角 Token 列表 | 已登录设备、Sessions | Agent 详情 Token Tab |
| Interface Usage View | 界面使用 | — | 埋点、telemetry、pageview | `?view=interface`；默认视图仍为数据访问（Spec 148） |
| Data Access View | 数据访问 | — | 治理概览（作该视图名） | 使用概况默认视图 |
| Page Views | 近 N 页面访问 | 页面访问（叙述） | 浏览量 | 窗口内页面打开次数。折线见 Usage Page View Line |
| Usage Page View Line | （无可见标题） | — | 趋势图、迷你图、sparkline（作可见文案） | 只在界面使用的「近 N 页面访问」主值右侧。各点相加等于页面访问。访问账户、活跃菜单和数据访问三张卡不加。见 Spec 166 |
| Visiting Accounts | 近 N 访问账户 | 访问账户（叙述） | 访客、UV | 去重登录账户 |
| Active Menus | 近 N 活跃菜单 | 活跃菜单（叙述） | 热门菜单（与排行混用） | 窗口内至少打开 1 次的侧栏菜单 |
| Group Visit Ranking | 分组访问 · 近 N | — | 模块热度 | 全部分组，含 0 次 |
| Menu Visit Ranking | 菜单访问排行 · 近 N | — | 点击排行 | 全部侧栏菜单，含 0 次 |
| Page Visit Ranking | 页面访问排行 · 近 N | — | 路由排行 | 目录中的每个页面，含 0 次 |

Protected terms（DOM 需 `translate="no"` + `notranslate`）：`Agent`、`Token`、`MCP`、`P95`、表名 / physical table、token hash prefix、role id、Agent id、设备名值、访问 IP、`User-Agent`。

详见 Spec 78 / 84 / 86 / 87 / 148；设备与网络上下文见 Spec 124。

### 4.6 系统与运维

| Canonical Term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| System Overview | 系统概览 | 系统总览混用 | 全局运行状态页 |
| Runtime Status | 运行状态 | 运行时间状态 | 服务运行健康情况 |
| Runtime Status Group | 运行状态 | 把「系统概览」继续当作分组名承载多页；监控中心 | 侧栏分组；含系统概览 + 调用监控 + 使用概况；见 Spec 143 / 156 |
| Call Monitoring Page | 调用监控 | 日志调用监控看板、调用看板、流量大屏、监控看板（作 H1） | 主路由 `/ops/calls`；侧栏与 H1；准实时 MCP 工具调用盯盘；窗口见 Spec 165 |
| Call Monitor Success Rate | 成功率 | 与评测「通过率」混用 | MCP 工具调用 `ok / businessCalls`；仅调用监控主标签 |
| Call Monitor Error Rate | 错误率 | 失败率（与拒绝混用） | `error / businessCalls` |
| Call Monitor Denied Rate | 拒绝率 | 拦截率作唯一主标签 | `denied / businessCalls`；叙述可写 ACL 拒绝率 |
| Recent Failures List | 最近失败与拒绝 | 告警列表、incident | 调用监控有界短表；非通知通道 |
| Auto Refresh | 自动刷新 | 实时推送（暗示 SSE） | 调用监控四个窗口都是 30 秒轮询；刷新失败保留上一份成功快照。hint 可写「30 秒刷新」 |
| Public MCP URL | Public MCP URL | 公共 MCP 地址 | 部署暴露给外部的 MCP URL |
| Asset Delivery | 资产交付 | 资产下载区 | 运维级导出、发布、交付入口 |
| Sidebar Group | 运行状态 / 数据接入 / 业务上下文 / 语义发布 / 质量评测 / 访问治理 / 系统设置 | 6+1 主导航混用其它分组名；继续用「系统概览」作多页分组名 | Lucy WebUI 侧边栏固定 IA；Spec 143 起置顶分组为「运行状态」；Spec 144 v1.1 起「语义建模」组更名「业务上下文」 |
| Semantic Completion Incomplete | 未完成 | partial / not_started（作用户主文案）、status=partial | Catalog / overview 深链 value=`incomplete`（`!== done`）；见 Spec 100 |
| Action Impact | 影响 | impact（裸露） | 待办行必填次级文案；Spec 100 |
| Action Evidence | 证据来源 | evidence（裸露） | 待办行必填；Spec 100 |
| Call Monitor Window | 近 1 小时 / 近 24 小时 / 近 7 天 / 近 30 天 | 月、周、24H、近 1 月 | 调用监控全页唯一时间切换。URL `range=1h\|24h\|7d\|30d`。见 Spec 165 |
| Call Monitor In-window Line | （无可见标题） | 趋势图、迷你图、sparkline（作可见文案） | 每张 KPI 内的折线，刻度跟随窗口。无障碍名称用指标、窗口和刻度。禁止与「趋势监控」混称 |

调用监控沿用访问治理既有口径：**近 N 调用量**、**多数请求耗时**（P95 次级括注）、**慢于多数请求**。时间窗只有一组：近 1 小时、近 24 小时、近 7 天、近 30 天。每张 KPI 里的折线没有自己的标题，也不叫趋势图。页头不展示统计时间或 SLO 总状态。时效只计单次 MCP 工具调用 `durationMs`，不计 Turn 端到端。Protected DOM 另含 tool name、`requestId`、`traceId`。详见 Spec 143 与 Spec 165。

### 4.6.1 读取降级提示（P1-75 扩容 / SC-09／10，2026-11-24 登记）

对应 [P1-75 Spec v1.4 §2.5.1](../../docs/specs/lucy-20261123-interactive-read-resilience-spec.md) 的只读展示降级与待定态。位置、触发与手动刷新入口见 [降级提示交互合同](../../docs/specs/lucy-20261124-p175-degraded-read-ui-contract-spec.md)。

| Canonical Term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| Stale Data Notice | 数据可能不是最新 | degraded、grace、stale、busyReason、`DISPLAY_SNAPSHOT_BUSY`、错误码（裸露）；服务繁忙、系统异常、读取失败（该态并非错误） | 宽限或越宽限仍在展示较旧的已核验数据时的提示主句。可附数据年龄次级文案，写法为「约 N 分钟前更新」，不写毫秒、视图代次。提示为非错误型，不使用红色错误样式 |
| Pending Display State | 正在加载… | pending、待定（裸露）；加载中、同步中（过宽）；暂无数据、空列表、0（冒充空态或零值）；busyReason、错误码 | 无可服务视图、数据尚未就绪时的分区状态，不展示任何数据字段，并自动重试读取。启用表范围页沿用既有专用文案「正在读取表清单…」（见 §4.1），不改为本行 |
| Long Time No Update Notice | 长时间未更新 | D_max、degraded、stale（裸露）；服务故障、服务不可用、读取失败、503、错误码 | 非错误型降级持续越过 D_max（180 秒）后，由「数据可能不是最新」升级的提示主句；仍属 200 展示，不转为错误态，也不使用红色错误样式。核验错误型持续失败属受控错误状态，不使用本行文案 |
| Manual Refresh Entry | 刷新 | 重试、强制同步、重新拉取（与「重新拉取库内目录」易混）、重新加载资产 | 降级提示上的手动入口，仅重新读取当前页面该分区的展示数据；不触发写入、不改变权限。页头既有「刷新」按钮同名同义 |

约束：

1. 以上三类提示的用户可见文案列只使用「UI 主术语」。`degraded`、`grace`、`stale`、`pending`、`busyReason`、`X-Lucy-Busy-Reason`、原因码、视图代次、毫秒级数据年龄只允许出现在 Spec、UAT、日志与证据中，**不得**进入 UI、Toast、API 用户可见错误、浏览器翻译可见的 DOM 文本或测试断言的期望文案。
2. 三类提示的文案断言按本表主术语写，禁止文案按本表补入 Forbidden Terms 测试（§6.1）。
3. 「数据可能不是最新」「长时间未更新」在任何情况下都不得伪装为「已是最新」，也不得与「已同步」「已生效」等写入结论文案同屏并用。

### 4.7 访问日志 / Admin Audit

`/admin/audit` 页面术语来自 Spec 89，并与 Spec 86 的「多数请求耗时」口径交叉验证：

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Turn Inquiry Tab | 问询记录 | — | 问题簇、turn（裸露） | 默认视图 `?view=turns`（可省略）；兼容旧 `?tab=turns` |
| Call Log Tab | 调用流水 | — | 明细（旧 Tab 名）、access_log | 取证视图 `?view=calls`；含 CSV 导出；兼容旧 `?tab=calls` |
| Current View Export | 导出 | — | 导出问询与调用、把「导出问询记录」和「导出调用流水」并排 | 顶栏主操作。只导出当前页签和当前筛选：问询记录页得到问询记录 CSV，调用流水页得到调用流水 CSV |
| Turn Inquiry CSV Export | 导出问询记录 | 问询记录 CSV | 问题簇导出、导出问句、作顶栏按钮文案 | 文件与接口名。问询记录页的「导出」指向 `GET /api/admin/audit/turns/export`；一行代表一次用户问询 |
| Access Call Log CSV Export | 导出调用流水 | 调用流水 CSV | 审计证据导出（指单文件 CSV）、作顶栏按钮文案 | 文件与接口名。调用流水页的「导出」指向 `GET /api/admin/audit/export`；内部排障流水 |
| Audit CSV Field Metadata | 字段说明 | CSV 字段说明、字段元数据 | 字段字典（作 UI 主称）、数据字典（与业务数据字典混淆） | Spec 141：`GET /api/admin/audit/export-metadata?kind=calls\|turns`；解释列含义、格式和触发条件 |
| Local Audit Timestamp | 本地时间 | Excel 友好时间 | 中文时间、北京时间（无时区说明） | Spec 141：`Asia/Shanghai`、`YYYY-MM-DD HH:mm:ss`；与 UTC 原始字段并存 |
| Audit Evidence Pack | 导出审计证据包 | 证据包 zip | 把单 CSV 称为审计证据包、把 SHA 自检称为防篡改签名、按钮上写 Manifest、把 v1 legacy 包称为正式验收包、用户可见面写 SOX 作验收标签 | **REQ-0127／A1**：合同载体＝`GET /api/admin/audit/export-pack-v2`；Manifest 在 zip 内；仅当 `exportMode=complete` 且事实完整键为真时用于正式审计验收。`GET /api/admin/audit/export-pack`（v1）为旧版证据包，不得用于正式审计验收。Spec 137 历史口径由本行覆盖 |
| Export Manifest | Manifest | — | 将 Manifest 翻译成中文主标签 | Spec 137：`manifest.json`；DOM `translate="no"` |
| Turn / Question cluster | 问询 | 问询摘要 | 问题簇 | 列表行对象；Drawer 标题 |
| Turn ID | 问询 ID | — | turn id（裸露作主标签）、问题簇 ID、把 Agent／平台写进 ID | L1 身份列；本实例审计库内单调正整数；可复制；与调用流水对齐。旧 `lucy_<uuid>`／`inf_<userId>_<id>` 改称关联键。见 `docs/specs/lucy-20261102-audit-inquiry-kind-spec.md` |
| Correlation Key | 关联键 | — | 把关联键当列表问询 ID、第三种来源 badge | 库存主键：`lucy_<uuid>` 或 `inf_<userId>_<accessLogId>`。抽屉与问询 CSV 保留；列表主列不展示 |
| Inferred Turn ID | 推断问询 ID | — | inferred turn id（裸露作主标签） | 调用流水列 / CSV 关联键回填；仅当问询 ID 为空时由关联表回填 |
| Audit Event ID | 事件 ID | — | access_log id（裸露作主标签） | 调用流水 L1 身份列；`access_log.id` |
| Trace ID | 调用链路 ID | — | 追踪号、链路号、trace id（裸露作主标签） | P1-36：调用流水列 `trace_id` 的展示名；同一请求从准入到响应共用一个。见 `docs/specs/lucy-20261116-trace-span-ledger-spec.md` |
| Trace Span | 阶段记录 | — | 子调用、节点、span（裸露作主标签） | P1-36：一次请求内某一阶段的耗时与结果；导出文件 `spans.csv` 的行对象 |
| Ops Step | 运维步骤 | — | 阶段记录、调用流水、span（裸露作主标签） | P1-68：一次运维操作进入的一个命名步骤。读者是 Lucy 运维与 IT 运维。与调用流水的阶段记录不是同一本账 |
| Ops Step Journal | 运维步骤账 | — | 审计账、调用流水、阶段记录 | P1-68：上述步骤的记录。容器标准输出与管理台「运维步骤」页读的是同一条。操作号、步骤名在 DOM 上保留翻译防御 |
| Range preset | 近 24 小时 / 近 7 天 | — | 地址栏 `hours=168`（新写入） | URL `range=24h\|7d`；兼容读 `hours=24\|168` |
| Reported turn | 已上报问询 | — | reported turn | 来源 badge |
| Inferred turn | 推断问询 | — | 推断问题（无来源标注） | 来源 badge |
| Inquiry Kind | 问询种类 | — | 第三种来源 badge、把种类写进来源筛选 | 问询记录行级三值：真实问询／未上报问询／会话访问。与来源徽章正交。见 `docs/specs/lucy-20261102-audit-inquiry-kind-spec.md` |
| Follow-up Inquiry | 追问 | — | 子问题、续问（作主称） | 宿主以 `followUp=true` 声明、指向同会话前序问询的问询 |
| Unspecified Relation | 关系未声明 | — | 推断追问、疑似追问 | 有同会话前序问询、宿主未声明是否追问 |
| Access Class | 接入类别 | — | 来源类型（已用于问询来源筛选）、调用来源（已用于调用流水）、客户端类型 | 交互式／集成／探针；改造前记录为「未分类」；调用级与问询级分别判定 |
| Capture Path | 采集路径 | — | 第三种来源 badge | 已上报问询的原文经 begin 还是经主工具参数提交；来源徽章仍为已上报问询 |
| Real Inquiry | 真实问询 | — | 把未上报问询或会话访问标成真实问询 | 已落库原文问询。与「近 N 真实问询」同义，单位是问询行 |
| Unreported Inquiry | 未上报问询 | — | 未上报查数（作种类主称）、断言发生查数 | 没有已登记原文且不是会话访问的推断问询。摘要仍是「未上报问询原文」。是否查数看访问等级 |
| Session Visit | 会话访问 | — | 第三种来源 badge、把 User-Agent 写成客户端名 | 问询种类的一值。管理列表以问询种类为准；库存摘要仍可以「会话建立：」开头。来源徽章仍是推断问询。Spec 172／`lucy-20261102-audit-inquiry-kind` |
| Access Grade | 访问等级 | — | Access Grade（作列头）、把调用来源改叫访问等级 | 调用行七值：连接／浏览／准备／问询动作／查数／运维操作／未分级。复用 Spec 194 `accessGrade` |
| Call Storyline | 调用链故事线 | — | 第三种问询种类、新的访问等级 | 问询内按时间排序的调用序列可读性呈现，不是新数据实体。见 `docs/specs/lucy-20261104-audit-call-storyline-spec.md` |
| Call Action | 动作 | — | 把动作写成新工具名 | 由工具名与访问等级派生的中文短标签（问询登记／查数／连接握手等） |
| Call Intent | 意图 | — | 用 LLM 生成意图作文案承诺 | 由 args／表名确定性派生的一行摘要 |
| Call Result Summary | 结果摘要 | — | 替代八桶主状态 | 成功带行数、失败人话、拒绝裁决主文；与主状态同单元格可叠放 |
| Call Step Hint | 相对上步 | — | 跨问询对比提示 | 仅问询内链路；如「缩指标重试」 |
| Question Budget | 问询预算 | — | turn budget（裸露作主标签）、8 分钟上限 | 同一问询的数据工具次数上限与数据处理时长上限；不含 agent 思考等空闲时间；Spec 162 |
| Continuable | 可继续 | — | 自动续跑 | 问询预算用尽后，该调用者是否仍有一条可达的继续通道；协议字段 `question_budget_exhausted` 使用 `translate="no"` |
| Repair Hint | 修复提示 | — | 把角色外的 source 名写进提示 | 只含当前角色可见的来源与连接 |
| Filter Pushdown | 过滤条件下推 | — | 把 `STRUCT` / `AS field` 当作成功 SQL | 编译结果命中该形状时失败关闭；`filter_pushdown` 使用 `translate="no"` |
| Actor | 使用人 | — | 把 token 备注当成使用人 | Token 上显式 `actor_id` + `actor_kind=person`；`token_label` 只是备注 |
| Automation Call | 自动化调用 | — | 把未标记的 Python-urllib 算成自动化 | 仅 `actor_kind=automation` |
| Eval Mark | 评测标记 | — | 把自动化调用、Token 备注或连接名当成评测 | Token 可选字段 `eval_mark`，缺省未标记；Spec 162。DOM 中的 `eval_mark` 使用 `translate="no"` |
| Applied Version | 采用的版本 | — | 编造版本号 | 只有发布物声明了默认版本才写入结果 |
| Turn span | 问询时长 | — | turn span | 开始至结束 wall-clock |
| Slow call | 慢于多数请求 | 慢调用 | 慢查询 | 相对 P95 参照 |
| Usage Slow Mark | 问询慢标记 | — | 把「慢于多数请求」改成这个名字 | Spec 162：`lucy_query` 达到 5 秒，或问询墙钟达到 120 秒。生效日 2026-10-12 必须和数字一起出现 |
| Typical Request Latency | 多数请求耗时 | P95（次级括注） | 响应上限（P95）作主标签 | 与 `/admin/usage` 同算法；**列表页不再展示整句参照文案**（Spec 94） |
| Source type filter | 来源类型 | — | 全部来源、推断（筛选项裸词）、把会话访问加进本筛选项 | 选项：`全部 / 用户原始问询 / 系统推断问询`；**仅问询记录 Tab**。问询种类另有筛选项 |
| Call origin filter | 调用来源 | — | 全部来源（作选项文案）、来源类型（挪用到调用流水） | 调用流水筛选项：`全部 / MCP 调试台受控试调 / Agent 接入调用`；`callSource=playground\|agent`；`playground` 对应 `lucy_platform=mcp-playground` 并自动包含协议调用 |
| Tool call count | 工具调用数 | — | 调用数 | L1 列表列；触达物理表或 `table_forbidden` 拒绝 |
| Linked call count | 关联调用数 | — | 调用总数（与工具调用数混用） | 问询记录 / CSV；成功 + 拒绝 + 错误 + 预算终止 = 本列 |
| Tables touched | 涉及数据表 | — | 工具 / 表 | L1 与 Drawer 列；列表仅 physical table（含 `table_forbidden` 拒绝的表） |
| Database connection | 数据库连接 | — | connection_id（裸露） | Drawer 调用明细列 |
| Stats Snapshot Time | 统计时间 | — | 上次更新（本页主标签） | 使用概况等页仍用；访问日志自 2026-11-01 起不常驻展示。历史呈现见 `docs/specs/lucy-20261030-audit-context-bar-spec.md` |
| Decision Reason dual-line | 裁决原因（主行中文 + 次行码） | — | 仅机器码单行（最终态） | Spec 99 §6.4；调用流水/Drawer |
| Query Artifact | 查询原文（加密） | 加密查询原文 | — | Spec 124 legacy：可选冷存；运维主路径见 Generated SQL |
| Query Artifact Ref | 查询原文引用 | artifact ref | 把 ref 当生成 SQL 展示 | Spec 124 legacy 指针 |
| View Query Artifact | 查看查询原文 | — | 作为生成 SQL 的唯一入口 | Spec 124 legacy；Spec 125 改为列表直展 |
| Generated SQL | 生成 SQL | compiled SQL | 热库 SQL 原文（过宽）、raw SQL | Spec 125：`lucy_query` 编译结果；热库 `generated_sql`；调用流水列 / CSV |
| Platform Usage Connection | 平台用量 | 运维问数连接（兼容旧称）；连接 ID `lucy-ops` | 管理员连接、默认业务连接、审计库连接（作卡片主称） | 系统内置的显式授权连接，不进全启用表通配；运行主称切换待开发验收。`lucy-usage` 仅为另行迁移方向；当前机器 ID 不变，见 §4.17 |
| Platform Usage Analysis | 平台用量分析 | 运维问数角色（兼容旧称）；`lucy_ops_reader` | 全启用表、WebUI 所有者、登录管理员（作本 Role 主称） | 完整路径须表／源、问数工具和配套 Skill／Wiki 对象 ACL；运行主称切换待开发验收。`lucy_usage_analysis` 为迁移方向；客户种子／ensure 可落盘正式 Role，ensure **不改已存在**正式 Role，缺失时缺则创建见客户默认角色 Spec；见 §4.17 |
| Ops Evidence Skill | 运维问数 Skill | Skill 名 `ops-questioning` | 业务 Skill（作本篇主称）、全局 Skill | Spec 149 v1.2 + 可问治理面：只授权给运维问数角色的已发布 Skill；口径不进全局 Wiki。禁止 `token_label` 去重称为业务活跃 Token 或可用 Token 人口 |
| Demo Ops Agent | 演示运维问数 Agent | 用户 ID `demo_ops` | 把 `demo_readonly` 或 `lucy_admin` 当作本 Agent | Spec 149 v1.2：只存在于 Docker demo 模板；不在启动时创建 |

Protected terms（DOM 需 `translate="no"` + `notranslate`）：`Agent`、`Token`、`MCP`、`P95`、`Manifest`、tool name、physical table、Agent id、问询 ID / 事件 ID 值、裁决原因码、生成 SQL 文本、`lucy-ops`、`lucy_ops_reader`、`ops_calls`、`ops_call_tables`、`ops-questioning`、`demo_ops`、`ops_agents`、`ops_tokens`、`ops_agent_activity`、`ops_question_kpi_agents`、`ops_grant_paths`、`ops_access_paths`、`ops_edge_signals`、`ops_map_nodes`、`ops_map_meta`、`ops_table_adoption`、`snapshot_id`、`pathKey`、`confirmedUnauthorized`。

详见 Spec 89；Spec 94 补充来源筛选与列表/Drawer 列名；Spec 99 要求双行 DecisionReasonView；**Spec 106** 要求身份列、共享筛选与 `view`/`range` URL；**Spec 125** 要求调用流水直展生成 SQL（Spec 124 冷存降为 legacy）；**Spec 137** 区分「导出调用流水」与「导出审计证据包」；**Spec 140** 增加问询记录 CSV；页头「导出」跟随当前页签，不再并排两个粒度；**Spec 141** 要求 CSV 文件名精确到秒和流水号、增加本地时间并提供字段说明；**Spec 149** 增加运维问数连接与运维问数角色；v1.2 定稿增加运维问数 Skill 与演示运维问数 Agent。问数仍沿用调用流水、生成 SQL、裁决原因。本连接不回答业务活跃 Token。**Spec 172** 增加会话访问：没有用户原文时按 MCP 会话保留一条推断问询，摘要以「会话建立：」加客户端名开头。**`lucy-20261102-audit-inquiry-kind`** 增加问询种类与实例内流水号问询 ID；管理列表默认排除会话访问；调用流水增加访问等级并默认排除连接级。**可问治理面**（`docs/specs/lucy-20261101-ops-evidence-askable-governance-spec.md`）扩展术语见 §4.7.3。

#### 4.7.3 可问治理面（2026-11-01）新增术语

依据 `docs/specs/lucy-20261101-ops-evidence-askable-governance-spec.md` Terminology Compliance。UI 文案、Skill／Wiki、API 用户可见错误、测试断言均按本节。

| Canonical term | 问数主术语 | 禁止混淆 | 说明 |
|---|---|---|---|
| Askable Governance Surface | 可问治理面 | `lucy_ops_*` 控制面工具；图页截图像素对等 | `lucy-ops` 上可查询的治理／用量只读事实；口径以问数合同为准 |
| Shared Builder Reuse | 共享派生复用 | 强制与图页 KPI／折叠渲染逐格相等 | 路径／边等优先调用 access-map builder，避免第二套守恒算法 |
| Configured Agent Population | 配置 Agent 人口 | 窗口活跃 Agent | 当前 `access.yaml` Agent 全集（含未启用）＝名册 Agent 总数 |
| Available Token Population | 可用 Token 人口 | `token_label` 去重；业务活跃 Token | 名册 `availableTokenCount` |
| Window Active Agent | 窗口活跃 Agent | Spec 189 近 N 活跃 Agent | 窗口内默认用量∧自追问排除事件集上 `distinct agent_id` |
| Silent Agent | 沉默 Agent | 窗口仅连接；名册闲置 | 配置人口 − 窗口活跃 Agent |
| Window No-record Agent | 窗口无记录 | 「从未连接」；沉默 Agent | Q4 档①：窗内协议=0 且默认用量=0 |
| Window Connect-only Agent | 窗口仅连接 | Spec 194 仅连接会话；名册固定近 7 天「仅连接」 | Q4 档②：有协议；默认用量=0 |
| Window Soft-usage Agent | 窗口轻量业务未问 | 仅「浏览未问会话」；勿缩成只含浏览工具 | Q4 档③：有默认用量；查数=0；真实问询=0 |
| Window Query-without-ask Agent | 窗口查数未问 | 未上报查数会话 | Q4 档④：有查数；无真实问询 |
| Window Question-active Agent | 窗口问询活跃 | Spec 189 近 N 活跃 Agent；窗口活跃 Agent | Q4 档⑤：至少 1 条真实问询 |
| Governance Snapshot | 治理投影快照 | 单行 `ts` | `query_key`／`materialization_id` 标识的一次物化 |
| Table Activity Rate | 表活跃率 | 调用次数占比 | `active_days/denom_days`（可问治理面 D19） |
| Window-unvisited Table | 近窗未访问表 | 「上线以来从未访问」；僵尸授权 | 当前可授权／启用表中，查询窗口内无 access_path 的表 |

#### 4.7.1 Spec 173 v0.3 / 2026-10-19 audit-trust 新增术语

依据 `docs/specs/lucy-20261019-audit-trust-and-admin-investigation-spec.md` §6、`inbox/audit-trust/audit-trust-2026-10-19-r1/T00-r2/implementation-contract.md` §6。T00-r2 同批生效；T01 起 UI 文案、API 错误、测试断言均按本节。

| Canonical term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Credential principal | 凭证主体 | Token 绑定凭证 | Agent（作唯一身份）、token_label（当唯一身份） | `user_id` 列；非空 Agent / Token 绑定的内部完整凭证摘要；与既有 `Agent` 列并存说明，不替换 |
| Confirmed association | 已确认关联 | 显式关联 | "已绑定"、"已授权关联"（混授权）、关联成功（推断） | `association_status = confirmed`；仅合法显式 turn 或 `lucy_begin_question` 自身；不等同"已授权意图证明" |
| Candidate association | 候选关联 | 推断关联 | "已确认关联"、关联成功 | `association_status = candidate` + `confidence = low`；自动 session 推断；不进入 `confirmed` 分母 |
| Association review | 归属待核验 | 待核验关联 | "误关联"、权限冲突（混授权） | `association_status ∈ {conflict, legacy_unverified}`；不自动等同于"越权" |
| Client coverage | 客户端采集范围 | 采集覆盖 | 未外发、已外发（已验证）、未拦截 | `clientCoverage ∈ {observed, gap, unknown}`；未接入显式显示「后续动作不可见」；不基于此推断"未外发" |
| Tool call count | 工具调用数 | `tool_count_v2` | 调用数、access_log 行数（混） | `count(event_type = tool_call)`；含目录 / 元数据 / begin / 失败；旧"触达物理表"语义标 `legacy` 保留 |
| Reported group ratio | 原文登记分组占比 | 原文登记占比 | 真实问询覆盖率、丢日志率（86% 误用） | 分母 = 已上报 + 推断问询；分子只计已上报；握手不入分母；EA-21 |
| Audit integrity verification | 证据校验 | 完整性校验 | 防篡改（本地 hash 自检）、独立签名（未验证后要求） | 文件 hash / 关系校验 / 独立签名 / 外部保全；本地 hash 自检不称为防篡改签名；EA-12 / EA-19 |

沿用既有「问询记录」「调用流水」「会话访问」「裁决原因」「审计同步延迟」「Manifest」等术语。Spec 173 v0.3 与 Spec 162 / Spec 137 / Spec 141 / Spec 149 共用 §4.7；同号 `!(Agent)` / `(Token)` / `!(MCP)` / `!(P95)` / `!(Manifest)` / `!(tool name)` / `!(physical table)` / `!(Agent id)` / `!(问询 ID)` / `!(事件 ID)` / `!(裁决原因码)` / `!(生成 SQL)` / `!(lucy-ops)` / `!(lucy_ops_reader)` / `!(ops_calls)` / `!(ops_call_tables)` 维持 `translate="no"` 与 `notranslate`。

文案不得把"操作权限 / 业务结果 / 归属 / 证据质量"合并成一个安全结论。**撤销的旧规则**（作废声明，不在 UI / API 中出现）：120 秒近邻回绑（`PRIOR_BIND_MS = 120000`）、写完成时按最近活动 turn 重归因（v0.2 §6 lines 73–76）、把 `session_bound + high` 当作等同 confirmed、把 38 个空 tool / hash + 时间窗 / 维护空日志非空即通过等被推翻结论写回实施。

#### 4.7.2 v0.25 审计增量术语

| Canonical term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| Primary Status | 汇总主状态 | 用旧 outcome 冒充执行状态 | 八取值派生视图；与 authorization / execution / delivery 分开 |
| Null Reason | 空值原因 | 空白、未知填 0 | 六值：`not_applicable / not_collected / redacted / parse_failed / unknown / not_supported` |
| Protocol Access Denominator | 协议访问分母 | 业务问询分母、工具调用数 | 含握手与探测的独立请求集合 | Spec 189：协议集合扩大后该分母**计数会上升**（新增提示／资源发现、取消通知与服务发现类方法），属预期数值迁移 |
| Business Inquiry Denominator | 业务问询分母 | 事件数、推断分组数 | 按有效显式 turnId 去重的登记问询集合 |
| Endpoint ID | 入口标识 | 监听端口 | 逻辑入口；端口只是登记属性 |
| Evidence Version Chain | 证据版本链 | 同目录清单重写 | 通过 `prevExportId` 关联导出版本 |
| Delivery Status | 送达状态 | HTTP 200 即收到、无 ACK 即未收到 | prepared / sent / acknowledged / unknown；本期不写 unacknowledged |
| Attempt | 尝试 | 重连、事件重放 | 一次实际执行尝试；父引用只指 attempt ID |

上述英文标识、枚举值、`turnId`、`prevExportId` 及事件／尝试 ID 的 DOM 节点使用 `translate="no"` 与 `notranslate`。

#### 4.7.3 跨模块同名族（摘要族 / 阻断态族）

本节登记 **2026-10-25 v0.25 实施期审阅**发现的两组同名异义问题（N3／N4）。两组都不是「新造术语」，而是**既有同名对象之间缺少边界声明**——引用时必须写明是哪一族，否则无法复核。

**（一）摘要族（N3）**：`access_log` 与相关表上同时存在三套互不等价的「摘要」：

| 摘要族 | 承载列 | 版本列 | 摘要对象 |
|---|---|---|---|
| 查询摘要 | `query_hash` | **无** | 查询输入 |
| 生效能力摘要 | `capability_digest` | `tool_classification_version` | 权限快照的生效能力元组 |
| 通用摘要 | `digest_kind` + `digest_version` | `digest_version`（v0.25 为 `v2p5-1`） | 受控规范化输入；`digest_kind` 区分 `search_text / sql / result` |

三者的**被摘要对象、版本体系与用途各不相同**：不可互相替代、不可互相校验、不可当作同一口径比对；`query_hash` 没有版本列，因此**不得**与另两族做「摘要一致即同一口径」的推断。

| Canonical term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| Digest Family | 摘要族 | 摘要（不加限定）、把三类摘要互相比对或互证 | 三套同名异义的摘要；引用时必须写明族名与其版本列 |
| Query Digest | 查询摘要 | 能力摘要、通用摘要（混用） | `query_hash`；无版本列 |
| Capability Digest | 生效能力摘要 | 查询摘要、通用摘要（混用） | `capability_digest`；配 `tool_classification_version` |
| Canonical Digest | 通用摘要 | 查询摘要、能力摘要（混用） | `digest_kind` + `digest_version`；v0.25 算法版本 `v2p5-1` |

**（二）阻断态族（N4）**：代码与台账里同时存在四处 `blocked`，语义各不相同：

| 阻断态 | 位置 | 语义 |
|---|---|---|
| 发布阻断 | `semantic-assets` 发布记录的 `status` | 语义资产发布被阻断 |
| 检查未就绪 | `admin/mcp-runtime` 金丝雀检查的 `status` | 该连接／Agent 尚无 reload 记录，检查未就绪 |
| 任务阻断 | 语义批量维护审计的 `status` | 批量维护任务被阻断 |
| 交付阻断 | 发布台账的 `blocked_delivery` | **整批交付不得放行**（发布就绪判定） |

| Canonical term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| Blocked State Family | 阻断态族 | 阻断（不加限定）、把发布阻断与交付阻断当同一件事 | 四处同名异义；跨模块引用必须写明是哪一处 |
| Release Blocked | 发布阻断 | 交付阻断、检查未就绪 | 语义资产发布被阻断 |
| Check Not Ready | 检查未就绪 | 发布阻断、交付阻断 | 金丝雀检查尚无 reload 记录 |
| Task Blocked | 任务阻断 | 发布阻断、交付阻断 | 批量维护任务被阻断 |
| Delivery Blocked | 交付阻断 | 发布阻断（混用）、放行受阻 | 发布台账的整批交付判定；**不等于**某一次发布失败 |

### 4.8 MCP 调试台 / ACL 裁决可见性

| Canonical Term | Preferred EN | UI 主术语 | 禁止 / 弃用 | 说明 |
|---|---|---|---|---|
| MCP Playground | MCP Playground | MCP 调试台 | API 操场、Playground（单独作 H1）、协议沙箱 | `/admin/mcp-playground`；侧栏与 PageHeader |
| ACL Decision Preview | ACL Decision Preview | ACL 裁决预览 | 权限模拟、DryRun（单独作主标签） | 调试台任务文案为「检查能不能查某张表」，不再作为模式下拉；不转发上游 |
| Live Smoke Call | Live Smoke Call | 受控试调 | 真实调用（无「受控」）、生产探测 | 调试台任务文案为「检查能不能连上」。访问日志 badge 仍为「受控试调」；Token 不落盘；落库 `lucy_platform=mcp-playground` |
| Call origin · playground | Call origin (playground) | MCP 调试台受控试调 | Playground 调用（裸词）、调试流量 | 访问日志 `callSource=playground` 筛选项与行内 badge「受控试调」 |
| Call origin · agent | Call origin (agent) | Agent 接入调用 | 用户真实调用（作唯一主标签时易误解 dry-run） | 访问日志 `callSource=agent`：排除 `lucy_platform=mcp-playground` |
| Decision Reason | Decision Reason | 裁决原因 | 拒绝码、reason（裸露作主标签） | 访问日志主行中文、次行裁决原因码。调试台用裁决卡，允许时不重复「允许执行」 |
| Decision Reason Code | Decision Reason Code | 裁决原因码 | — | 机器码（如 `tool_forbidden`）；次行 `notranslate` |
| Effective Permissions Snapshot | Effective Permissions Snapshot | 生效权限快照 | 权限 dump | 调试台结果不展示计数 |
| Next Step | next_step | 下一步建议 | 修复提示（作同义词）、安全边界、结论 | 成功但严格 0 行时响应附带的受控下一步指引；落在**已存在承载位**：`content[0].text` 的 JSON 对象内同名键（模型可读主落点，必选）、`structuredContent.next_step`（**仅当** `structuredContent` 已是普通对象时同步）、`_meta.lucy.next_step`（合同／审计位）。**Lucy 注入的** `next_step` 同生同灭（D4）；缺失 structured **不是**失败，不得为凑齐「三处」而新建空对象。**不得与 `Repair Hint` 混称／替代**；**例外（D14）**：成功截断路径的 `_meta.lucy.repair` 与空结果 `next_step` **允许并存**（不得删 Spec 162 截断提示）。Spec `lucy-20261107-empty-result-next-step-guidance` |
| Empty Result | — | 空结果 | 与审计标记 `result_empty` 混为一件 | `lucy_query` 成功返回 0 行事实数据；与 `result_empty`（Spec 162 §8）同义不同层 |
| Suggestion | — | 建议动作 | 写成对 Agent 的强制命令 | `next_step.suggestions` 的每一条，是排查方向不是指令 |
| Question Type Binding | Question Type Binding | 问题类型口径绑定 | 指标绑定、自动口径推断、ACL 绑定、权限绑定 | 协议／资产名 `caliber_binding`。人发布的声明式资产：问题类型（触发词／显式 id）→ **唯一 Source** ＋ **固定口径集合**。见 Spec `lucy-20261107-question-type-caliber-binding-spec` |
| Bound Caliber | Bound Caliber | 固定口径 | 口径配置、指标口径说明、instructions 软约定 | 绑定内允许的 measures／dimensions／filters／segments 约束集合（首期不含 grain）。运行时由 Proxy 硬门禁，**不得**由 Agent 另行拼装 |
| Active Binding | Active Binding | 生效绑定 | 全局绑定、跨问询记忆、上次口径 | 一次问询旅程内处于强制状态的那一条绑定。作用域＝问询旅程，以 begin 时深拷贝快照为准 |
| Caliber Binding Violation | Caliber Binding Violation | 偏离固定口径 | 口径越权、ACL 拒绝、越权访问 | 拒绝码 `caliber_binding_violation`。命中生效绑定后查数参数违反固定口径 |
| Caliber Binding Unresolved | Caliber Binding Unresolved | 口径绑定无法解析 | 未绑定、绑定缺失、权限不足 | 拒绝码 `caliber_binding_unresolved`。已开题且应有绑定，但权威作用域无法可靠解析（≠「未 begin」） |
| Field Not Exposed | Field Not Exposed | （机器码） | 列级权限拒绝（混用） | 裁决码 `field_not_exposed`；业务暴露裁剪，非列级安全 |
| Field Exposure Unavailable | Field Exposure Unavailable | （机器码） | 配置损坏（裸露作文案主标签） | 裁决码 `field_exposure_unavailable`；台账／期望／代次故障或四透传首期阻断 |
| Source Description | Source Description | 来源描述 | 元数据、schema 说明（作主术语）、授权信息 | 语义层为 source 发布的业务含义文本；目录取 `descriptions.db`。描述是语义，不得用于推断权限。见 Spec `lucy-20261107-catalog-business-semantics-spec` |
| Source Grain | Source Grain | 来源粒度 | 主键、维度列表（冒充粒度） | overlay 的 `grain`；说明事实粒度。不从 manifest 读取 |
| Description Coverage | Description Coverage | 描述覆盖率 | 质量门禁、发布阻断指标 | 可见 source 中携带非空描述的比例；首期只观测，不阻断发布 |
| Description Missing Marker | Description Missing Marker | 描述缺失标记 | 数据缺失、表无数据 | 目录条目 `descriptionState: missing`；区分「无描述」与「未装配」 |
| Answer Verifiability Block | Answer Verifiability Block | 可核对块 | 自动正确校验、安全边界披露、已校验新鲜度（冒充） | 协议字段名 `answer_verifiability`。成功 `lucy_query` 工具结果中强制露出的来源／口径／截止期结构。见 Spec `lucy-20261107-answer-verifiability-spec` |
| Data Cutoff Disclosure | Data Cutoff Disclosure | 数据截止期披露 | 已校验业务截止期（当 `not_checked`）、安全边界 | 落在 `answer_verifiability.cutoff`；首期诚实 `not_checked`，不得用语义 mtime／查询时／`businessDate` 冒充已校验 |
| Model-Readable Tool Result | Model-Readable Tool Result | 模型可读工具结果 | 用户一定看见、宿主已渲染 | MCP `tools/call` 的 `result`（含 `content`／`structuredContent`／`_meta`），供模型与自动化读 |
| User-Visible Answer | User-Visible Answer | 用户可见答复 | 工具字段已等于用户已见 | 宿主最终呈现给终端用户的文本／UI；本条默认不强制宿主 UI 渲染可核对块 |

Protected terms（DOM 需 `translate="no"` + `notranslate`）：`MCP`、`Agent`、`Role`、`Token`、`ACL`、tool name、`decision_reason` 码、connection / schema / table、`descriptionState`、JSON-RPC method、`field_not_exposed`、`field_exposure_unavailable`、`field_exposure`、`answer_verifiability`。

详见 Spec 99。Catalog 语义筛选「未完成」(`incomplete`) 与 overview 深链见 Spec 100，不在本表重复造译名。Catalog 业务语义暴露见 Spec `lucy-20261107-catalog-business-semantics-spec`。

### 4.8 访问权限升级（Access Control Upgrade / AC-P0 + AC-P1 + AC-P1.5）

术语事实源：`docs/access-control/design-upgrade.md`；实现 Spec：[`98`](98-access-control-p0-runtime-spec.md)（P0）、[`99`](99-access-control-p1-row-policy-spec.md)（P1）、[`100`](100-access-control-p15-agent-constraints-spec.md)（P1.5）；Gate A ADR：`docs/access-control/adr-upstream-forced-predicate.md`。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Data Capability Preview | 数据能力 | capability 列表、工具 × 源 | 工具并集、表并集（作为唯一摘要） | Agent / Role 详情权限预览；须展示元组（含 rowGrant） |
| Permission Model Version | 权限模型版本 | v1 legacy / v2 | 角色版本、修改代数 | Role 表单与 dryRun diff |
| Row Access | 行访问 | `row_access: all` / `scoped` | 行级已开启但未注入；Dynamic RLS 已交付 | AC-P0 仅 `all`；AC-P1 允许 `scoped`+`row_policy`（Gate B 后） |
| Row Policy Editor | 行级策略 | predicates / eq / in | Segment 当行权限 | Role Admin；op 仅 eq\|in |
| Final Rows Preview | 最终行约束 | FinalRows 摘要 | 已取数成功（explain 场景） | dryRun / explain 诊断；P1.5 须含 Constraints 参与后的 digest（Spec 100） |
| Agent Constraints Editor | 个人行限制 | constraints / 人级收紧 | 行级策略、Agent 强制约束（按钮与标题弃用）、Role 强制约束、Token 行收紧、多 Role 自动 AND | **仅 Agent Admin**（Spec 100）；从当前角色已授权的表勾选；Role / Token 不提供 |
| Forced Filters Field | 专用强制字段 | `forced_filters` | 用户 filters 即行权限 | 仅 Proxy 注入 |
| Row Policy Requires Wrapped Tool | 需包装工具 | 请使用 lucy_query | 表未授权（混用） | Toast / 审计主文案 |
| Row Policy Upstream Unproven | 上游契约未证明 | 行策略未启用取数 | 临时可用 | 历史拒绝码；P1-72 起取消人工证明门槛 |
| Scope Intersection Empty | 行范围与用户筛选无交集 | `scope_intersection_empty` | 允许执行（混用） | 调用流水：`outcome=ok` 且裁决原因区分空交集。**第二处承载：MCP 工具响应的 `next_step.kind`（同一概念、同一机器码，跨面引用须写明承载位）** |
| Canonical Source Key | 规范源键 | 源键 | 表名（作为唯一 ID） | 预览 / snapshot 展示四元组 |
| Policy Version | 策略版本 | `policyVersion` | 配置时间戳（冒充策略世代） | 保存成功回执与审计列 |
| Runtime Ack | 运行时确认 | 已生效 | 已保存（无 ack 时显示成功） | 收窄保存成功条件 |
| Capability Forbidden | 能力未授权 | 无该工具×源能力 | 表未授权（AC-P0 DataPlane 主文案，避免与旧 table_forbidden 混用） | 审计筛选与 Toast |
| Policy Scope Expanded | 授权范围扩大 | 前缀匹配扩权 | 自动加表（无事件） | Admin 可观测记录 |
| Policy Degraded | 策略降级 | 数据面拒绝 | 系统正常（降级时） | Admin 常驻 banner |
| Tool Class Absolute Deny | 绝对拒绝工具 | 代码基线拒绝 | 可配置放开的禁用 | `sl_*` 等；YAML 无法解除 |
| Tool Class Data Plane | 数据面工具 | DataPlane | 元数据工具 | 须绑 capability |
| Tool Class Meta | 元信息工具 | Meta | 数据查询工具 | catalog / wiki 等 |
| Row Policy Template | 行策略模板 | 静态谓词模板 | Dynamic RLS、动态行策略、策略继承 | v0.25 P1 规划；`access.yaml` 顶层具名静态谓词集合，只复用谓词 |
| Row Policy View | 行权限视图 | 按表反查 | 权限拓扑、访问关系图 | v0.25 P1 规划；独立只读页，展示角色分支、Agent 个人行限制与最终行约束 |
| Authorization Summary | 授权摘要 | 权限摘要（仅作既有区域名） | 运行时凭据、查询成功证明 | v0.25 P1 规划；同一有效权限快照的可读投影，不是新授权对象 |
| Authorization Resource Card | 资源卡片 | 授权资源卡片 | 工具并集 × 表并集 | v0.25 P1 规划；按连接 → Schema → 表展示有效数据能力 |
| Access Map | 访问关系图 | — | 拓扑图、权限流向图、桑基图（作产品名） | v0.25 P1 规划；授权面与实际访问面的只读关系图 |
| Grant Path | 授权路径 | — | 权限、授权项、访问路径 | 去重 `(Agent, Role, Connection, Schema, Table)` 存在性实例 |
| Access Path | 访问路径 | — | 调用次数、请求数 | 窗口内至少一次允许调用的去重 `(Agent, Role, Connection, Schema, Table)` 路径 |
| Dormant Grant | 闲置授权 | 有权未用 | 僵尸授权；未使用权限；闲置资源 | 授权路径数 > 0 且访问路径数 = 0 |
| Idle Grant Aggregate | 闲置授权 · {k} 张表 | — | 逐表铺开闲置表；闲置资源；僵尸授权 | 访问关系图表列里每个连接（或 Schema）至多一个聚合节点，收纳其下窗口内无任何访问路径的表；访问面不可用时不出现。见 `docs/specs/lucy-20261117-access-map-sankey-restoration-spec.md` |
| Ghost Band Legend | 虚线轮廓 = 闲置授权（示意宽度，封顶，不与实心带同尺度） | — | 流带宽度 = 授权路径数；骨干；空心 | 访问关系图图例第 2 项；幽灵带宽度是示意量，不参与使用刻度 |
| Unconfirmed Calls Disclosure | 窗口内另有 {N} 次调用因问询关联未确认，未计入本图（口径：已确认关联） | 对照访问日志（链接文案） | 可调整筛选后再看（在 N>0 时）；越权；异常 | 访问关系图空态说明；{N} 来自 `meta.access.unconfirmedCalls`，只读披露，不放开 `include_candidate` |
| Needs-review Signal | 需复核信号 | 需复核 | 越权（无调用当时快照证据时） | 当前授权无对应路径但历史有允许访问；快照缺失不得升级结论 |
| Credential List | 凭证清单 | Token 清单 | 权限节点、凭证流 | 挂在 Agent 下的 Token 附属区，不承载授权、不参与流守恒 |
| Association Scope | 关联口径 | 关联口径：已确认关联（静态披露） | **问询计入**；把「含候选关联」当作访问关系图可切换筛选项 | 访问关系图对 `trust`／`association_status` 的口径披露；固定已确认关联，只影响访问面。主筛选为问询种类／访问等级。见 `docs/specs/lucy-20261105-access-map-confirmed-only-spec.md`（废止可切换含候选） |
| Source Ambiguity Gate | 表级歧义门闩 | 多表命中先问（instructions 侧） | ACL 拒绝、自动选表、字段歧义（单独冒充本条） | 业务词命中 ≥2 可见 source 时，在 `lucy_query`／`lucy_explain_query` 前 stop；拒绝码 `source_ambiguity_gate`。见 `docs/specs/lucy-20261107-source-ambiguity-gate-spec.md` |
| Multi-Source Ask-First | 多表命中先问 | 问询范围确认（同族扩展） | 仅模型自觉、无 tool 硬拦（作本条完整交付） | instructions 层要求多表可能命中时先澄清再查 |
| Ambiguity Candidate List | 歧义候选表清单 | 候选来源 | 越权推荐表、相似表推荐 | 门闩响应中的 ACL 裁剪候选（完整 source 身份＋展示名＋度量摘要） |
| Source Confirmation | 选表确认 | 确认来源表 | Agent 自证确认、nonce 冒充确认 | 解除门闩所需的用户意图驱动可信显式信号（旅程 `confirmedSourceKey`＋宿主 attested 证据） |
| Source Identity | 来源完整身份 | 四元组身份、CanonicalSourceKey | 仅用展示名／短名确认 | `{connectionId, schema, sourceName, physicalTable}`；命中去重与确认比较以此为准 |

以上 v0.25 P1 条目仅登记设计术语（2026-10-25 需求审查已签核通过，设计口径），不表示对应页面、API 或验收已交付。

Protected terms（DOM 需 `translate="no"` + `notranslate`）：`Role`、`Agent`、`Token`、`MCP`、`YAML`、`policyVersion`、`permission_model_version`、`capability`、`runtimeAck`、`row_policy`、`row_policy_templates`、`row_access`、`forced_filters`、`constraints`、`RowGrant`、`FinalRows`、`AgentConstraints`、`grantPath`、`accessPath`、`policyVersion`、`sourceMapVersion`、`capabilityDigest`、tool name、`sourceName`、`connectionId`、physical table、规范源键四元组、裁决码全文、`source_ambiguity_gate`、Source Identity 四元组。

与既有 Role Admin 术语（§3 `Role Permission` / `Role Table Selector` / `Table Name Prefix` 等）并存：升级后「权限摘要」主展示改为 Data Capability Preview，不得回退为仅工具并集+表并集。

### 4.9 可选 Agent Chat（A3）

可选用户侧流式对话端设计见 `docs/design/design-lucy-agent-chat-a3.md`。该能力为 Lucy MCP 之上的附属验证层，**不是** Lucy WebUI 治理台的一部分，也不得写成 Lucy 自身回答业务问题。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Agent Chat | Agent Chat | 可选对话端、流式对话端 | Lucy 问答内核、Lucy 聊天（暗示内嵌 WebUI）、Lucy 自己回答问题 | Open WebUI + Hermes API Server 组成的可选附属对话层；默认不随 headless 交付 |
| lucy-data-agent | lucy-data-agent | Hermes 模型名 | 随意改名的展示名（与 Spec 不一致） | Hermes `API_SERVER_MODEL_NAME`；Open WebUI 模型下拉展示 |
| Open WebUI | Open WebUI | Chat UI | 开源网页界面（作唯一主标签） | 第三方 Chat 前端；保留英文专名 |
| Hermes | Hermes | Hermes Agent、Hermes API Server | 爱马仕（误译） | 外部 Agent Runtime；保留英文专名 |
| API Server | API Server | OpenAI 兼容 API | API 伺服器（作主标签） | Hermes 对 Open WebUI 暴露的 `/v1` 端点角色 |
| SSE | SSE | 流式（叙述） | 服务器推送事件（作唯一主标签） | Chat Completions streaming 传输 |

Protected terms（若未来任何 Lucy WebUI / 文档用户可见 DOM 提及本能力，须 `translate="no"` + `notranslate`）：`Agent Chat`、`lucy-data-agent`、`Open WebUI`、`Hermes`、`API Server`、`MCP`、`SSE`。

### 4.10 业务 Skill（Spec 144）

Skill 是与语义资产、业务 Wiki 并列的受治理上下文。导航与页面标题用「业务 Skill」；正文、URI、工具名保留英文 `Skill`。

| Canonical Term | UI 主术语 | 禁止文案 | 说明 |
|---|---|---|---|
| Business Skill | 业务 Skill | 技能中心、技巧库、Skill Hub（作导航或页标题） | 侧栏位于「业务上下文」；路由 `/skills` |
| Skill Status | 草稿 / 已发布 / 已停用 | 未上线、已下架（作状态 Tag） | 对应 `draft` / `published` / `deprecated`；Tag 旁可保留技术值 |
| Skill URI | Skill URI | 技能链接 | `lucy-skill://<domain>/<name>` |
| Read Skill | 查看 Skill | 调用技能、执行 Skill | 打开只读详情；不表示 Agent 在 Lucy 内执行脚本 |
| Create Skill | 新建 Skill | 新建技能、创建技巧 | Spec 147；写入 `skills/<domain>/<name>.md` |
| Save Skill | 保存 Skill | 发布技能（作保存按钮文案） | Spec 147；写回 frontmatter + Markdown；状态字段仍是 `status` |
| Delete Skill | 删除 Skill | 删除技能、移除技巧 | Spec 147；删除入口文件，不删共享 `references/` |
| Skill Governance Overview | Skill 治理总览 | Skill 首页、Skill Hub | Spec 153；`/skills` 默认主工作区，展示全部或领域范围内的治理摘要 |
| Skill Save Preflight | 保存 Skill 前预检 | 发布 Skill、直接保存 | Spec 153；写入前只读展示 Diff、校验与状态；按钮为「保存并预检」。Spec 170 起不再展示授权影响 |
| Markdown Source / Rendered Preview | Markdown 源码 / 渲染预览 | 原文框 / 效果区 | Spec 153；Skill 编辑态双栏标签 |
| Accessible Roles | 可访问角色 | 授权角色（辅助说明） | — | Skill `roles_allowed` / Wiki `allowed_roles` 的对象授权控件（2026-10-18 T05/T06 恢复）；默认无人可见；同一 Role 须同时具备对象授权与通道才可用 |
| All Roles Visible | 所有角色可见 | 全员可用、公开（作主标签） | 匿名公开、免登录 | 对应 `["*"]`：所有有效已分配 Role 可匹配，仍检查通道与 Skill 状态；需独立开关与二次确认 |
| No Roles Visible | 无人可见 | 私有（含义不明确） | — | 缺失或空数组；新建 Skill / Wiki 的默认状态，管理台受信任管理员仍可维护 |
| Skill Owner | 负责人 | 所有者、管理员、审批人 | L25-04；自由文本人员或团队治理标签，不是登录账户，不产生授权或通知 |
| Unassigned Skill Owner | 未指定 | 无负责人账户、负责人异常 | Skill 未设置负责人时的正常显示 |

Protected terms（DOM 须 `translate="no"` + `notranslate`）：`Skill`、`lucy-skill://`、`lucy_skill_read`、`domain`、`roles_allowed`、`owner`、`owner_invalid`、Skill 文件路径、`SKILL.md`。

### 4.11 OIDC 单点登录（L25-06）

OIDC 只承担 WebUI 认证；登录账户、所有者／运维职责与 MCP 数据面授权仍由 Lucy 既有合同决定。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| OIDC Single Sign-On | 单点登录 | OIDC 登录（技术叙述） | 免密登录、统一权限 | Authorization Code Flow；不代表自动授权或自动注册 |
| Identity Provider | 身份源 | 组织身份源 | 权限源 | 承担 OIDC 凭据认证、找回与客户侧 MFA |
| Local Login | 本地账户登录 | 本地登录 | 管理员后门 | 正式保留的降级与恢复路径；使用登录账户 id 与本地密码 |
| OIDC Identity Binding | OIDC 身份绑定 | 身份绑定（上下文明确时） | 邮箱绑定 | 唯一匹配键为 `(issuer, sub)`；email 不参与认证 |
| Login Method | 登录方式 | 认证方式（技术叙述） | 权限方式 | 本地账户登录或单点登录；不与 MCP Agent Token 混用 |
| Identity Provider Logout | 身份源退出 | IdP 退出（技术叙述） | 退出所有账户（指 Lucy 本地退出） | L25-06 不实现；退出 Lucy 后身份源会话可能仍有效 |

Protected terms（DOM 须 `translate="no"` + `notranslate`）：`OIDC`、`PKCE`、`IdP`、`issuer`、`sub`、URL、登录账户 id、配置文件名与路径。

### 4.11.1 登录账户页呈现（lucy-20261030-login-accounts）

页面路径是 `/admin/accounts`。`/admin/admins` 只作为 WebUI 里的替换入口，打开后地址栏变为 `/admin/accounts`。接口仍是 `/api/admin/admins`。侧栏和页头继续叫「登录账户」。账户接口、所有者底线和绑定语义仍以 L25-06 为准。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Current Login Mark | 当前登录 | — | 我、本人、当前用户 | 标在与当前会话登录账户 id 相同的那一行 |
| Create Login Account | 新建账户 | — | 新建用户、添加用户、用户管理、账户管理（作页头或侧栏） | 页头主操作和对话框标题。提交按钮仍是「创建账户」 |
| Manage Login Account | 管理 | — | 编辑用户、用户详情 | 所有者打开该登录账户抽屉的行内动作。运维不可见 |
| Delete Login Account Confirm | 删除登录账户 | — | 输入用户名确认 | 删除前必须输入该登录账户 id。确认按钮是「删除账户」 |
| Account Email | 邮箱 | — | 邮箱登录、邮箱绑定 | 登录账户上的可选联系地址。不参与本地登录或单点登录匹配，也不代替绑定里的联系邮箱。空格不合格；字母按小写保存；须含 `@` 与域名后缀（如 `.com`） |

用户可见的 `/admin/accounts` 与登录账户 id 使用 `translate="no"` 与 `notranslate`。

### 4.12 可选 SMTP 通知（L25-05）

邮件通知只承载部署方选择的通知，不改变登录账户、认证、恢复或审计事实源。`queued` 表示已加入通知队列，不表示 SMTP 已接受或收件箱已送达。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Email Notification | 邮件通知 | 通知邮件 | 邮箱登录、找回密码 | L25-05 首批仅审计健康提醒与测试邮件 |
| SMTP Configuration | SMTP 配置 | 发信配置 | 邮箱账户配置 | profile 与 Secret 文件分离；默认关闭 |
| Notification Queue | 通知队列 | 发信队列（技术叙述） | 已发送、已送达（指 queued） | 持久 outbox；不是审计账本 |
| Test Email | 测试邮件 | SMTP 测试 | 发送成功（指 202 queued） | 202 主文案为「测试邮件已加入发送队列」 |
| Audit Health Alert | 审计健康提醒 | 审计账本提醒 | 审计完整保证、全部系统告警 | 仅指账本不可用与对应恢复事件 |

Protected terms（DOM 须 `translate="no"` + `notranslate`）：`SMTP`、`TLS`、`STARTTLS`、`CA`、`Secret`、`queued`、`sending`、`sent`、`dead`、文件名、路径与 URL。

### 4.13 执行层重载（Spec 191）

执行层重载只重启 KTX 执行进程，使其重新读取最新的连接级配置；**不含**重启 Pod、容器或 WebUI。三个事实分别报告，不得合并成一个「成功」：进程是否完成重启、目标配置是否通过连接级验证、MCP 工具面是否可达。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Execution Runtime Reload | 执行层重载 | 重载执行层（作按钮文案） | 热更新连接、自动同步连接、无需重启 | 只重启 KTX 执行进程并重新读取最新连接配置；不重启 Pod / 容器 / WebUI。Spec 191 |
| Reload Required | 待重载 | 配置待重载 | 未生效（暗示配置写失败） | 配置已写入磁盘，但执行层尚未确认加载。Spec 191 |
| Config Verification | 配置验证 | 连接级验证（技术叙述） | 已生效（无证据时） | 以连接级证据确认执行层已加载目标配置；与「重新检测执行层」严格区分。Spec 191 |
| Execution Runtime Reload Outcome | 重载结果 | — | 成功（把三段事实合并成一个词） | `reloadStatus`（进程级）／`configVerification`（配置级）／`mcpReachable`（诊断）三段正交。Spec 191 |
| Recheck Execution Runtime | 重新检测执行层 | 检测 | 重载执行层 | 只读检测，**不**加载配置；与「重载执行层」并存且语义不同。Spec 191 |
| Execution Runtime Unavailable | 执行层不可用 | 问数进程不可用 | 待重载（指进程不可用） | 重载失败后如实报告，不伪报成功；不承诺旧 daemon 仍可用。Spec 191 |

Protected terms（DOM 须 `translate="no"` + `notranslate`）：`MCP`、`KTX`、`Runtime`、`Pod`、`daemon`、`ktx.yaml`、`digest`、`requestId`。

### 4.14 业务 Wiki 访问权限（Spec 193）

业务 Wiki 的对象授权仍只由文档 frontmatter `allowed_roles` 决定。管理面必须把「声明授权」与「通道效果」分开表达：声明授权是文档写了什么，通道效果是该 Role 是否开通 `wiki_search` / `wiki_read`。两者都成立才可以说 Agent 可用。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Manage Access | 管理访问权限 | — | 权限编辑、开放文档 | 独立修改单篇 Wiki `allowed_roles`；不改正文。Spec 193 |
| Manage Access in Bulk | 批量管理权限 | — | 目录授权、继承授权 | 对本次显式选中的多篇文档逐篇修改 ACL；只影响本次选择，不影响以后新增文档。Spec 193 |
| Add Roles | 添加角色 | — | 合并权限 | 对每篇当前 ACL 加入指定 Role；不接受 `["*"]`。Spec 193 |
| Replace Accessible Roles | 替换可访问角色 | — | 覆盖目录权限 | 把每篇文档 ACL 设为同一精确值。Spec 193 |
| Wiki Channel Missing | 缺少 Wiki 访问通道 | — | Agent 无权限 | 对象已声明 Role，但该 Role 缺 search/read 通道；与「无人可见」严格区分。Spec 193 |
| Access Authorization Anomaly | 授权异常 | — | 权限错误 | `allowed_roles` 声明损坏（非常数组、空元素、`*` 与 Role 混用）；运行时按拒绝处理。Spec 193 |
| Accessible Roles Count | N 个角色 | — | N 个用户、N 个人 | 声明的角色数量；不表示 Agent 数量。Spec 193 |
| Affected Agent Count | 受影响 Agent 数 | — | 可访问人数 | 实际绑定该正式 Role 的已启用 Agent 数量。Spec 193 |
| Adopt Uploaded Authorization | 采用文件内授权 | — | 同步文件权限 | 覆盖上传时显式采用上传文件里的 `allowed_roles`；默认不采用。Spec 193 |
| Keep Current Authorization | 保留现有授权 | — | 沿用旧权限 | 覆盖上传时默认行为：逐字保留当前持久化授权。Spec 193 |

上传预检的主按钮文案固定为：`上传并授权`、`上传并保持无人可见`、`上传并设为所有角色可见`；覆盖上传为 `覆盖并保留授权`、`覆盖并更新授权`。

Protected terms（DOM 须 `translate="no"` + `notranslate`）：`Agent`、`Role`、`Wiki`、`Markdown`、`allowed_roles`、`wiki_search`、`wiki_read`、Wiki 路径与文件名、`operation_id`、`plan_digest`。

### 4.15 语义发布整批恢复（L25-15）

整批恢复把一条内容发布退回到该批次写入前的语义文件。它生成一条新的发布记录。来源记录保持原状。纯手动重建索引没有内容写入，不提供这个动作。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Pre-release batch snapshot | 批次前快照 | — | recovery journal、完整备份、全库时间点 | 格式名 `semantic-release-snapshot/v1`。旧记录没有该快照时显示快照不可用，不从已发布反推 |
| Restore to before this release | 恢复到本批次发布前 | 整批恢复 | 撤销全部后续修改 | 确认按钮为「确认恢复」 |
| Batch restore preview | 恢复预检 | — | 恢复成功 | 预检、导出和 HTTP accepted 都不是恢复成功 |
| Snapshot unavailable | 快照不可用 | — | 可恢复 | 旧记录、已清理或损坏的快照 |
| Activation pending confirmation | 生效待确认 | — | 已发布、已生效 | `terminalAuditPending=true` 时所有公开出口使用这一文案 |
| Restore package | 恢复包 | 导出恢复包 | 上传恢复、导入恢复包 | 只读导出，没有上传入口 |
| Restore write set | 恢复写集 | 本次恢复目标 | 同步文件、待同步文件 | 本次恢复写入的文件与其一一对应的受控 ktx 视图目标。进恢复日志 |
| Mirror sync write set | 镜像同步写集 | 既有待同步变更 | 同步镜像、镜像同步 | 内容根与 ktx 视图之间已有的漂移。变化方向是镜像向内容根对齐，**不由本次恢复写入**，不进恢复日志 |
| Semantic deletion set | 语义删除集合 | 恢复后会从模型中消失的表 | 删除的文件 | 由恢复前后合并模型差异推导。删掉 Manifest 中一张表也算，即使文件本身仍是恢复目标 |
| Force rebuild | 强制重建 | 强制重建索引 | 清空索引、重建 | 语义删除集合非空时采用；沿用发布记录里的模式，重试与启动续跑不改判 |
| Readback expectation | 读回预期 | 删除方向的读回预期 | 整表消失 | 分两类：整表不可检索不可读取；业务扩展不可见但表结构仍然可见 |

Protected terms（DOM 须 `translate="no"` + `notranslate`）：`semantic-release-snapshot/v1`、`releaseId`、`snapshotId`、`planDigest`、`scopeDigest`、路径、digest 与恢复包 URL。

**「不修改无关文件」的两种方向不得合并表述**：内容根侧，恢复写集之外的文件内容与摘要完全不变；ktx 视图侧，允许变化的恰为「恢复写集的受控镜像目标 ∪ 已确认的镜像同步写集」两类。两类变化方向不同，分区展示、分别核对。

### 4.16 概念注册表（Concept Registry / P1-10）

内容根 `concepts/` 下的人机共读概念盘点层。历史一期以 CLI 定义共享数据模型，当前产品交付面为概念 Ops MCP，CLI 保留共享库／急救用途；不改查询执行语义，不把 Concept 当作第二公式源。概念只读／写与实例范围术语见 §4.17。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止文案 | 说明 |
|---|---|---|---|---|
| Concept | 业务概念 | 概念 | 知识图谱节点、指标平台指标 | 跨表／跨文件收敛的业务词（如收入、资产） |
| Concept Registry | 概念注册表 | 概念盘点 | 知识图谱、本体论平台、指标平台、元数据仓库 | 存放 Concept、Binding、权威状态的薄层资产 |
| Binding | 概念绑定 | 绑定 | 边、三元组 | Concept 与语义／Wiki 出现关系，含证据与角色 |
| Canonical Binding | 权威绑定 | 权威 | 把 `confidence` 写成权威 | 人指定的该 Concept 当前唯一权威出现；空＝尚未定权威 |
| Conflict | 概念冲突 | 冲突 | 图谱不一致 | 派生状态（多候选未定权威、权威悬空等），可计算 |

Protected terms（DOM 须 `translate="no"` + `notranslate`）：`conceptId`、`bindingId`、`canonical`、`confidence`、`needs_authority`、`broken_canonical`、路径与文件名。

### 4.17 站点角色、授权角色与 MCP 能力（2026-12-03 文档定稿）

事实源：[权限与 MCP 授权架构 v0.9](../../docs/design/design-2026-12-03-permission-and-mcp-grant-architecture.md)、[REQ-0170](../../docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)。本节冻结文档与实现主称。W-A（术语＋UI 文案）与 W-B（运行时门禁）及 W-C（模板／种子／帮助对外主称「全启用表」、required／open 诚实边界）按 REQ-0170 分波实施；浏览器／Docker UAT 仍 NOT RUN。不得据术语登记或实施笔记宣称整条功能已交付／UAT PASS；不改导航 IA 或 API／机器 ID。

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止混称 | 说明 |
|---|---|---|---|---|
| Site Role | 站点角色 | 成员档 | 授权角色、Agent 类型、裸称「角色」 | 所有者／运维／Explorer 三档；控制台登录枚举仍只有 `owner`／`operator`，旧 `admin` 归一化为 `operator` |
| Site Owner | 所有者 | Admin（站点角色） | `lucy_admin`、全启用表 | WebUI 全局治理与高危发权；无自动全局 MCP Token；账户页展示主称含 `Admin` |
| Site Operator | 运维 | Ops（站点角色） | 平台用量、控制面包 | 日常站点治理；不因登录身份自动获得 MCP 权限；账户页展示主称含 `Ops` |
| Site Explorer | Explorer（探索者） | Consumer（仅弃用别名说明） | 配置助手、Tableau Explorer | 通常无 WebUI 账户；默认仅显式数据面授权，可另获控制面且人的站点档不变；**≠** Tableau Explorer 创作能力 |
| Access Role | 授权角色 | Role；页面名沿用「角色权限」 | 裸称「角色」作身份与权限包的唯一说明；站点三档 | 给 Agent 的能力包；数据面按能力元组并集，控制面按逐目标完整 grant；不可用 Admin／Ops／Explorer 站点档代替勾选 |
| Asking Agent | 问数 Agent | 数据面能力称呼 | 第四站点角色、互斥 Agent 类型 | 表示问数能力；同一 Agent 还可获控制面授权；**不是**站点档 |
| Configuration Assistant | 配置助手 | 含控制面写的 Agent | 站点 Ops、第四档、授权角色本身 | 按有效控制面写能力展示；可同时问数。仅概念只读不算写权，也不单凭只读标为配置助手；**站点档 ≠ 能力称呼** |
| Ops Config Assistant | Ops 配置助手（历史用语） | 配置助手 | 与数据面授权角色混称、站点 Ops | Spec §11 历史用语；并入「配置助手」主称 |
| All Enabled Tables | 全启用表 | Platform Explorer／平台探索（兼容旧称） | 全实例所有连接、自动包含平台用量；Admin；第四站点角色；站点 Explorer | 当前全部业务已启用表，动态随启用范围变化；仍受 deny、行限制与对象 ACL 约束；所有者发权；**不是**站点角色 |
| Platform Usage | 平台用量 | 系统内置用量连接；运维问数连接（旧称） | 控制面、站点运维身份 | 显式授权的只读问数源；不吃全启用表通配 |
| Platform Usage Analysis | 平台用量分析 | 运维问数角色（旧称） | 配置助手、控制面写 | 表／源＋问数工具＋配套 Skill／Wiki 对象 ACL；配置成功与真实 MCP 验收分开 |
| Control Plane Pack | 控制面包 | 控制面用途 | 运维包（同时指身份、问数与写权限） | 分为连接配置、概念只读、概念写入；用途本身不参与运行时鉴权 |
| Connection Configuration | 控制面·连接配置 | 连接配置写 | 概念的连接范围 | Wave-1 两工具，精确连接授权 |
| Concept Read | 控制面·概念只读 | 概念只读 | 概念写入 | list／show／summary；实例级，不受所选业务连接限域，不计已有写权 |
| Concept Write | 控制面·概念写入 | 概念写入 | 选中连接内的概念、默认勾选的概念治理 | scan／set_canonical／reject；实例级，须单独显式授权，默认关 |
| First Control Plane Write Grant | 首次控制面写权 | 统一首次写权转换 | 每个工具族分别首次、改名即获权 | 全部有效控制面写能力从无到有；旧 Token 持久吊销后授予并显式重签。已有有效控制面写权后新增工具／范围须所有者复核；本次扩权不重复整钥吊销，原有效单钥在复核生效后继续可用 |

**披露与禁令（REQ-0170 SC-01）：**

- 帮助／向导主路径禁止裸用「角色」作唯一词；须写「站点角色」或「授权角色」。
- 须披露：Explorer ≠ Tableau Explorer；Consumer＝弃用别名；站点档 ≠ 问数 Agent／配置助手等能力称呼（获控面后站点档仍可为 Explorer）。
- 显示名／文案不得改 API role 枚举或稳定错误码（`owner`／`operator` 等机器值保持不变）。

用途模板称「问数／全启用表／控制面／自定义」，与站点档及 Agent 能力分轴。问数／全启用表用途硬拒绝控制面字段；同一 Agent 绑定不同用途的 Role 不构成混用。用途恢复须先预览将改写的字段。用途运行时门禁属后续波次，不由本节术语登记单独宣称已交付。

**兼容边界：** `lucy_admin`、`lucy_ops_reader`、`lucy-ops`、`allow.ops`、`lucy_config` 现有机器标识保留；`lucy_all_enabled`、`lucy_usage_analysis`、`lucy-usage` 仅为架构 D4 的迁移方向，须另获实施授权并完成别名窗及升级预检。W-C 首次出口后，模板／种子／帮助／Agent 绑定区对外主称统一「全启用表」，Platform Explorer／平台探索为兼容旧称；存量客户已落盘 formal Role 的 `description` 不由 ensure 静默改写。

Protected terms（DOM 须 `translate="no"` + `notranslate`）：`Admin`、`Ops`、`Explorer`、`Agent`、`Role`、`Token`、`Platform Explorer`、上述机器 ID、工具 ID、路径与 URL。

### 4.18 指标清单（Metric Catalog / REQ-0240, REQ-0241 & REQ-0242）

| 概念 / 英文 | 推荐中文（UI 可见） | 避免 / 禁用写法 | 说明 |
|---|---|---|---|
| Metric Catalog | 指标清单 | 指标库、指标中心、指标目录 | 侧栏「业务上下文」下的独立入口（`/metrics`） |
| Metric Governance Status (`draft` / `certified` / `deprecated`) | 草稿 / 已认证 / 已废弃 | 未审核、正式版、下线、已弃用（指标状态） | 指标治理生命周期状态；与绑表进度独立 |
| Metric Binding State (`unbound` / `partial` / `bound`) | 绑表进度：未绑表 / 部分绑定 / 已绑表 | 待绑定、无效绑定、未关联、已挂载、损坏 | 渐进式表绑定状态；引用断链由指标引用健康度披露，不另造 `invalid` 绑表状态 |
| Progressive Metric Form | 基础口径 / 表与语义绑定（可选） / Agent 避坑与校验（可选） | 基础定义 / 计算与口径 / 数据绑定（作为本表单三区标题） | 指标编辑抽屉的三个固定分区；基础口径默认展开，其余按需展开 |
| Excel Metric Template | Excel 指标模板 | Excel 自动认证、上传即发布 | 规范 `.xlsx` 工作簿；原生 Excel 导入与格式校验见 REQ-0241 功能合同，尚待实现 |
| Import Preflight | 导入预检 | 导入成功（尚未写盘时） | 写盘前核对工作表、表头映射、逐行问题与拟执行动作；预检不写盘 |
| Import Valid Rows Only | 仅导入有效行 | 自动忽略错误、默认丢弃错误行 | 用户查看行错误后显式选择的部分导入策略；原生导入合同要求，尚待实现 |
| Metric Link Health | 指标引用健康度 | 断链阻断、语义层校验失败 | 只读静态巡检指标软引用（源表/量度/过滤段/维度）与同义词冲突，仅输出非阻断告警 |
| Metric Sidecar Discovery | 指标旁路发现 | 指标执行引擎、强制口径路由 | 受 `LUCY_METRICS_MCP_ENABLED` 与既有 ACL 门控的只读 MCP 工具（`lucy_metric_search` / `lucy_metric_read`），仅服务已认证指标发现，不改查数主路径 |

- **Protected terms（保留英文原词，不做生硬直译）**：`metrics/`、`YAML`、`CSV`、`SQL`、`.xlsx`、工作表名、单元格地址、文件名、`measure_ref`、`binding`、`status`、`domain`、`name`、`dryRun`、`allowPartial`、`lucy_metric_search`、`lucy_metric_read`、`LUCY_METRICS_MCP_ENABLED`。

### 4.19 公开接入首页（REQ-0320，2026-12-28 登记）

| Canonical Term | UI 主术语 | 允许补充说法 | 禁止混称 | 说明 |
|---|---|---|---|---|
| Public MCP Start Page | 接入首页 | 公开接入入口（仅说明） | 引导页、落地页、欢迎页、营销页 | 免登录公开路由 `/start`，展示本实例 MCP Advertise 地址与占位配置；详细手册仍由 `/help` 承担；不替代登录或 Token 签发入口 |

- **Protected terms（DOM 须 `translate="no"` + `notranslate`）**：`MCP`、`MCP Endpoint`、`Token`、`<LUCY_AGENT_TOKEN>`、工具规范名、URL、环境变量名与 `llms.txt`（沿用全局及 §4.6 既有规则）。

## 5. 新术语登记流程

任何新功能 Spec 或 Plan 引入新的产品概念时，必须执行以下流程：

1. 先查本标准第 3 节全局术语表。
2. 如果已有术语，直接复用主术语。
3. 如果没有术语，在对应模块分区新增一行。
4. 如果该概念会跨模块使用，必须加入第 3 节全局固定术语表。
5. 在功能 Spec 中增加 `Terminology Compliance` 小节，说明是否新增术语。
6. 在开发测试中增加关键文案断言，防止回归。

功能 Spec 推荐模板：

```md
## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- Foo Bar: UI 主术语为“Foo Bar”，用于描述...

Forbidden terms:
- ...
```

如果没有新增术语：

```md
## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

No new product terms introduced.
```

## 6. 测试与审阅要求

### 6.1 Forbidden Terms 测试

前端测试应维护一组禁止文案，至少覆盖：

```ts
const forbiddenTerms = [
  "财政部舱单",
  "舱单",
  "替代测试",
  "上传报价包",
  "添加架构",
  "目标架构",
  "模式清单",
  "重新加载资产",
]
```

关键页面测试应断言页面中不出现这些词：

- `/connections`
- `/connections/whitelist`
- `/connections/test`
- 上传 YAML Drawer
- Catalog Reload 结果面板

### 6.2 术语静态检查

除 Vitest / Testing Library 页面断言外，建议增加轻量术语 linter，用正则扫描 `webui/src/**`、`webui/server/**` 和 `webui/docs/**` 中的硬编码用户可见字符串。

推荐落地位置：

- `npm test` 的前置或并行任务。
- Git commit hook，例如 Husky `pre-commit`。
- CI 的独立 job，例如 `npm run lint:terminology`。

建议扫描范围：

- `.tsx`
- `.ts`
- `.md`
- `.html`

建议规则：

- 禁止出现第 6.1 节 forbidden terms。
- 检查包含 `Schema`、`Manifest`、`Endpoint`、文件名、路径、数据库对象名的关键 JSX 节点是否具备 `translate="no"` 和 `notranslate`。
- 对文档中的 forbidden terms 允许只出现在“禁止文案 / Forbidden Terms / 反例”上下文中。

静态检查不替代人工审阅。它只负责拦截高确定性的禁用词和明显缺失的浏览器翻译防御。

### 6.3 Review Checklist

所有涉及 UI 文案的代码审阅必须检查：

- 是否复用全局固定术语。
- 是否把 `Schema` 错译为“架构 / 模式”。
- 是否把 `Manifest` 错译为“舱单 / 清单”。
- 是否把 `Package` 错译为“报价包”。
- 是否为专业英文术语、代码标识符、文件名、路径和 URL 添加 `translate="no"` 与 `notranslate`。
- 是否正确区分 `审阅 (Review)` 与 `审批 (Approval)`。
- 按钮文案是否是清晰动词短语。
- 状态 Tag 是否是稳定状态短语。
- Toast / Banner 是否避免技术噪声压过用户结论。

### 6.4 文档审阅

Spec、Plan、Runbook 中的新概念也必须遵守本标准。文档可以解释英文术语，但不得在标题、表头、状态名称中制造新译名。

## 7. 迁移优先级

### P0

- 把品牌区副标题从「语义维护工作台」替换为 `Data Agent Ops Control Plane` + `Data Agent 运维控制台`（M37 已完成；后续 brand term 调整才需再回到本节）。
- 删除所有机器翻译幻觉：
  - `财政部舱单`
  - `替代测试`
  - `上传报价包`
- 为专业英文术语、数据库对象名、文件名、路径、URL 的 DOM 节点补齐 `translate="no"` 和 `notranslate`。
- 修复上传 YAML Drawer 中非法中文 YAML placeholder。
- 修复用户可见的 `架构 / 模式` 混用，统一为 `Schema`。

### P1

- 将数据库接入模块中的 `Catalog Reload` 文案统一为 `刷新本地目录`。
- 将全量资产包导出从 `/connections` 页面迁出到系统级资产交付入口。
- 在前端测试中加入 forbidden terms guard。
- 增加轻量术语 linter，接入 `npm test`、pre-commit 或 CI。
- 在审阅与审核模块中明确区分 `审阅` 与 `审批` 的页面标题、按钮和状态。

### P2

- 对其他模块做术语巡检：
  - 语义层维护
  - 业务 Wiki
  - 审阅与审核
  - 质量评测
  - 系统概览
- 在每个新增 Spec 模板中固定 `Terminology Compliance` 小节。

## 8. 非目标

- 本标准不定义 API 字段名，除非字段值会直接展示给用户。
- 本标准不要求所有英文技术词强制翻译为中文。
- 本标准不替代设计系统、布局规范或交互规范。
- 本标准不改变 M14 / M17 的静态 Catalog 架构决议。
