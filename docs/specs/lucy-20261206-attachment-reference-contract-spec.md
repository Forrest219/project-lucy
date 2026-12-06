# 单据附件引用数据合同（Attachment Reference Contract）Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 单据附件引用数据合同（Attachment Reference Contract）Spec |
| 文档类型 / 版本 | 产品功能合同（数据合同与三方分工，配置型，不含运行时代码）／**v0.3-draft** |
| 日期 / 目标版本 | 2026-12-06／`—`（不入 `0.40.0` 核心分母；是否拉入某列车待委托人裁定，见 §6 Q7） |
| 功能编号 / 优先级 | **REQ-0201**／**P1（时间敏感：CEO 审批 Bot 项目 2026-12-08 节点；预期成为通用「数据穿透到原始单据附件」标准诉求；不入既有核心分母）** |
| 阶段 | S1 |
| 状态 | S1｜v0.3-draft。草案；终稿未确权；未获开发授权；测试台 `NOT RUN`（`UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT` 已登记）；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Other（Cursor Auto / Antigravity 交叉审阅修订） |
| 委托人 | zhangxingchen |
| 需求来源 | CEO 审批 Bot 项目（OA／每刻／SRM 统一只读接入，Bot 为 OpenClaw／Hermes 等自主 Agent）要求 Agent 能取得单据附件；委托人 2026-12-06 裁定分工：**Lucy 经 MCP 只暴露附件引用（元数据＋取件路径），由对方 Agent 经受控取件工具凭独立凭证取件并解析，Lucy MCP 保持聚焦数据**；同日补充：查阅每刻、见知公开 API 是为了提前了解主流标准接口能力——**Lucy 只保证能适配绝大多数标准 API，非标系统由对方二开向本合同对齐**；在未取得真实系统 API 前，先以模拟文件与模拟 URL 验证标准合同能力 |
| 基于材料 | 项目工作区 `CEO审批bot/`（原始需求、接口需求说明、1201 需求对齐会议纪要、乙方 `交付详细设计_V1.0` 00／01／03／04、每刻 UAT 取数脚本与样本）；每刻公开开发文档（`openapi-ng.maycur.com`、`openapi-doc.maycur.com`）；见知银企通 NexBank 公开文档（`go.nexbankapi.com/docs/v2`）；[`api-staging-admission-spec.md`](api-staging-admission-spec.md)（Lucy 不原生支持 HTTP 接口）；`webui/server/proxy/mcp-proxy.ts` 本地工具现状（工具结果仅 `text` 内容）；[`lucy-20261107-semantic-source-field-exposure-spec.md`](lucy-20261107-semantic-source-field-exposure-spec.md)；[`docs/governance/user-personas.md`](../governance/user-personas.md) |
| 适用范围 | Lucy 治理人员、数据提供方（如审批网关、SaaS 适配网关、ETL 交付团队）、Agent／Bot 开发方（OpenClaw／Hermes／Claude Code 等自主 Agent 及 Skill 作者）；用于冻结「附件引用」的标准字段合同、穿透链、凭证与鉴权边界、审计关联与验收口径 |
| 输出位置 | `docs/specs/lucy-20261206-attachment-reference-contract-spec.md` |
| 实施计划 | [Plan](../plans/lucy-20261206-attachment-reference-contract-plan.md) |
| 测试台 | [UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT](../qa/uat/suites/attachment-reference-contract/suite.md) |
| 需求正文 | [REQ-0201](../backlog/entries/REQ-0201-attachment-reference-contract.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.3-draft | 2026-12-06 依交叉审阅与委托人裁定修订：① 明确产品定位：**Lucy 定义面向绝大多数标准 API 的附件引用合同，非标能力由提供方二开向本合同对齐**，§3A 升级为「标准适配边界 vs 提供方二开边界」（每刻、见知保留为非规范参照）；② 解决行级隔离与列集冲突（裁定方案 A）：引用视图允许包含 1 个隐藏的 RLS 隔离键列（如 `principal_id`）供 Lucy 行策略过滤，语义层对外暴露列集严格等于 §2 的 16 列；③ 收紧 `fetch_url` 安全合同：仅允许相对路径（禁止绝对 URL、`..`、`?`、`#`），适配 OpenClaw／Hermes／Claude Code 等自主 Agent，要求通过窄接口受控取件 Skill／脚本持钉选的 `provider_base_url` 与隔离凭证取件，严禁裸凭证进 LLM 上下文、严禁带认证头跟随重定向；④ 修正 D6／SC-09 两段审计口径为按 `doc_id`（有过滤时）＋时间窗口关联；⑤ 补齐多源 `doc_id` 命名空间防碰撞、同单重名附件 `attachment_id` 防碰撞、禁列值级扫描、`content_digest` 小写 hex 与校验失败 fail-closed、同步与网关共享单飞令牌续期、删除传播与 404 响应体一致、`owner_kind` 增补 `OTHER`；⑥ 新增 `SC-14`（自主 Agent 窄工具取件与防文件名幻觉实测，可用 Claude Code 等价验证）。 |
| v0.2-draft | 2026-12-06 依委托人补充（SaaS 提供方、标准诉求）修订：① 父单据标识由 `workflow_id` 泛化为 `doc_id`（审批域取值即流程编号），新增 `owner_kind`／`owner_id` 表达明细行与发票级附件；② `content_sha256` 改为 `content_digest`＋`digest_algo`；③ 新增 §1.5 穿透链；④ 新增 D9／D10；⑤ 新增 §3A SaaS 适配指引；⑥ 第二类夹具改为资金域「银行流水→电子回单」形态；新增 SC-13；⑦ 开放问题增至 Q8。 |
| v0.1-draft | 2026-12-06 初稿落盘。冻结「Lucy 暴露引用、网关管取件、Bot 管解析」三方分工；定义附件引用最小字段、禁列、取件鉴权与审计关联；给出 SC-01–SC-12 与对乙方 V1.0 设计包的修订清单。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：授权 Agent（含 OpenClaw／Hermes／Claude Code 等自主 Agent）可经 Lucy 既有 MCP 数据查询路径（`lucy_catalog`→`lucy_read_source`→`lucy_query`）从业务数据穿透到原始单据，查到其有权访问的单据（或原始记录）的附件引用（稳定标识、文件元数据与无凭证、无时效的相对取件路径 `fetch_url`），且引用中不含源系统裸链、预签名链接、凭证、正文或解析文本；取件由 Agent 侧受控取件 Skill／脚本凭独立的数据提供方凭证向钉选的提供方网关完成，权限在取件时由提供方重新判定，SaaS 源系统凭证只存在于提供方网关；Lucy 不新增工具、不发起取件请求、不存储或转发附件内容，也不因查询引用而调用 SaaS 接口。
- 本条出口：SC-01–SC-14，覆盖隔离 Docker 中基于模拟文件与模拟 URL 的引用视图字段合同与值级禁列扫描、语义层登记与隐藏 RLS 列隔离、行级隔离、取件凭证分离与窄工具防 SSRF／重定向泄密、引用无时效、两段审计关联、Lucy 零扩面（工具表与出站请求）、纯 MCP 主路径零退化、第二类提供方的无代码接入、「数据行→`doc_id`→附件引用」穿透链，以及自主 Agent（Claude Code／OpenClaw／Hermes 等价）端到端取件与防幻觉验证。
- 不在本条出口：附件正文读取、文本抽取、OCR、压缩包解压与格式转换（由自主 Agent 本地工具或提供方可选文本端点承接）；原件转发到钉钉／邮件（归 Agent 编排）；Lucy 新增附件读取类 MCP 工具、HTTP connector 或出站取件（见 §1.4）；语义层「穿透关系」标注、`lucy_catalog` 披露与 Lucy 运行时指导（见 §1.5 后续演进）；外部系统非标接口的二开适配实现（归提供方）；真实每刻、见知、OA、SRM 数据正确性；WebUI 变更；客户环境出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。本条不改任何 Lucy 运行代码与 WebUI，画像判定针对「采用本合同接入附件引用」前后的体验。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | Agent 只能拿到数据或附件文件名，无法从一条业务数据继续走到原始单据的附件；读不到正文，无从预审 | Agent 经原有问数路径，由数据行取得 `doc_id`，再得到每个附件的元数据与相对取件路径，经受控取件 Skill 读取并解析；合法路径不变，不多出新工具 | P1·问数面 ↑ | `SC-03`、`SC-11`、`SC-13`、`SC-14` | — |
| P2 治理方 | 想让 Agent 读附件只能二选一：在 Lucy 内开发出站取件，或绕开 Lucy 让 Agent 直连 SaaS（授权与审计断开，且 SaaS 凭证落到 Agent） | 附件引用走与其他数据同一套表级授权、隐藏列行级隔离与审计；取件授权与 SaaS 凭证留在提供方；新增标准提供方只改配置，非标系统由对方二开对齐合同 | P2·权限授权面 ↑／P2·语义口径面 ＝ | `SC-02`、`SC-04`、`SC-09`、`SC-12` | — |
| P3 运维方 | Lucy 若新增取件能力需承担出站网络、SSRF、体积上限与 SaaS 限流（每刻有 429 与登录封禁）风险 | Lucy 零扩面：无新增工具、无出站取件、查询不触发 SaaS 调用；取件的超时、限流、体积上限归提供方网关 | P3·交付运维面 ＝／P3·运行观察面 ↑ | `SC-09`、`SC-10` | — |
| P4 管理层 | 难以说明「谁看过哪张单的哪个附件」 | 两段审计可按 `doc_id`（有过滤时）＋时间窗口关联，能回答「谁查过哪张单的引用、谁取过哪个原件」 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-09` | — |

无 `↓` 项。

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。仅新增普通数据 source；既有 `lucy_query` 路径、工具表与权限语义不变（`SC-10`、`SC-11`）。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。取件被拒（404／413／429／502）或摘要校验失败时，引用侧仍可见 `is_readable` 与 `unreadable_reason`，Agent 可如实告知「附件未读取」并指引用户回源系统查看原件；该路径纳入 `SC-06`、`SC-08`、`SC-14`。 |
| 3 | 验收是否同时覆盖「约束生效」与「合法路径成交」？ | 是。`SC-01`、`SC-04`、`SC-05`、`SC-06` 验禁列／值级泄漏、他人单据与无凭证／篡改路径取件被拒；`SC-03`、`SC-05`、`SC-07`、`SC-13`、`SC-14` 验合法引用查询、取件、穿透与 Agent 解析成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。必做臂使用 Lucy 方自带的参考提供方夹具（模拟文件、冻结样本库、独立模拟网关桩、受控取件 Skill）全真执行，不依赖外部真实 API；真实提供方联调另列为联调臂，缺席记 `NOT RUN`，不拖累必做臂。 |

## 1. 关键设计裁决（D1–D10）

### 1.1 背景

附件对 Agent 有两种消费方式：**读内容**（需要文本）与**转原件**（只要文件字节）。无论哪种，附件字节都不是「数据查询」的结果。Lucy 的 MCP 面向数据：工具结果只有 `text` 内容（`jsonRpcToolResult`），Lucy 不原生支持 HTTP 接口（[API Staging 准入 Spec](api-staging-admission-spec.md)），没有文档解析能力。与此同时，目标消费端是 **OpenClaw／Hermes／Claude Code 等通用自主 Agent**，天然具备 MCP 调用、Skill／脚本执行与本地文档解析能力。因此：**Lucy 负责「按标准合同暴露附件在哪、是什么」，提供方负责「按标准合同同步引用、鉴权并流式给字节（非标接口由对方二开对齐）」，Agent 侧负责「经受控窄工具取件、本地解析或转发」。**

### 1.2 三方分工（本合同核心）

| 角色 | 职责 | 明确不做 |
|---|---|---|
| **数据提供方**（审批网关、SaaS 适配网关、ETL 交付团队等） | 同步源系统的附件元数据（含删除／撤回传播）；发布受控引用视图（含隐藏 RLS 隔离列）；提供相对路径取件端点并在每次取件时实时重验权；持有并单飞续期 SaaS 凭证；刷新上游时效签名并流式返回字节；写取件审计；负责将非标源系统二开对齐本合同 | 不把源系统裸链、预签名链接、SaaS 凭证放进引用视图；不对取件端点返回跳转到外域的 `302` 重定向 |
| **Lucy** | 把引用视图当作普通受治理数据源：表级授权、基于隐藏隔离列的行级策略（RLS）、字段暴露、问数审计 | 不取件、不转发、不解析、不存正文、不新增附件工具、不发起对 `fetch_url` 或 SaaS 的出站请求；不为单一非标 SaaS 修改核心合同 |
| **自主 Agent／Bot**（OpenClaw／Hermes／Claude Code 等） | 经 Lucy MCP 查数据与引用；通过**受控窄接口取件 Skill／脚本**（内部钉选 `provider_base_url` 与隔离的 `provider_bearer`）按相对路径 `fetch_url` 取件、校验摘要并落盘；本地解析正文或转发原件；失败时如实披露 | 不把 `provider_bearer` 暴露给 LLM 上下文或让 LLM 自由拼接 `curl`；不用 Lucy 的 MCP token 取件；不持有 SaaS 凭证；不带 `Authorization` 头跟随重定向；不凭文件名推测正文 |

### 1.3 裁决表

| 编号 | 裁决 | 理由 |
|---|---|---|
| D1 | 引用只含**稳定相对路径**，不含协议头、域名、凭证、查询参数与时效签名 | 源系统下载链接通常有时效（如每刻 7 天）；透传绝对 URL 会绕过鉴权与审计，并在自主 Agent 场景下引入 SSRF 与凭证外泄；签名由提供方在取件时刷新 |
| D2 | **列出授权与取件授权分离**：引用可见 ≠ 可取 | 同步滞后或撤权后引用可能暂时仍在；取件必须实时重验；所有拒绝原因统一返回完全一致的 `404` 响应体 |
| D3 | 取件凭证与 Lucy token **互不可换**，且**严禁进入 LLM 上下文** | 避免一把钥匙开两道门；凭证不进视图、Wiki、Skill 文本或语义层描述；自主 Agent 须经受控窄工具隔离凭证，防间接提示词注入窃取 |
| D4 | 引用视图通过**隐藏 RLS 隔离列**（方案 A）支持多主体行级隔离，附件行须经父单据授权联查 | 单 DB 只读连接下，视图允许带 1 个约定的隔离键列（如 `principal_id`）供 Lucy 行策略过滤，但在语义层隐藏不对外暴露；防止附件行因独立查询泄漏他人文件名 |
| D5 | 禁列清单在**视图层、语义层与值级扫描三处**生效 | 视图不物理含禁列；语义层不登记禁列；契约验收另做值级正则与长度扫描，防把裸链或 token 塞入合法列（如 `source_category`） |
| D6 | 审计两段独立，按 **`doc_id`（有过滤时）＋时间窗口**关联 | Lucy `access_log` 只记录查询工具、source、参数摘要与行数，不记录结果行中的 `attachment_id`；不假设跨系统 `requestId` 或结果行回写 |
| D7 | 可读性在引用侧显式表达：`is_readable`／`unreadable_reason` | 让 Agent 在取件前就知道不可读（超限、格式不支持、源缺失），不靠取件失败才发现；`is_readable=false` 时 `unreadable_reason` 必填 |
| D8 | **标准契约优先，非标对方二开**：合同不绑定审批域或单一 SaaS，**第二类标准提供方只改配置** | Lucy 聚焦适配绝大多数主流标准 API 形态；不适配的外部系统由对方二开向本合同对齐，不反向污染 Lucy |
| D9 | **引用走同步，取件走实时**：引用视图由提供方同步元数据生成；Lucy 查询引用绝不触发外部 API 调用 | 避免 Agent 重试放大为上游限流（如每刻 429 与登录 1 小时封禁）；同步任务须负责删除／撤回传播并满足撤权最大滞后 SLA |
| D10 | **源系统凭证只存在于提供方网关**，同步任务与网关共享单飞令牌续期 | 解决全量 SaaS 凭证越权问题，同时防止同步任务与多并发取件同时触发源系统登录频控封禁 |

### 1.4 为什么不在 Lucy 内做取件工具（及为何不由 Lucy 代签一次性票据）

- **不在 `mcp-proxy.ts` 新增 `lucy_read_attachment`**：① 违背「Lucy MCP 聚焦数据」的分工；② 需引入出站 HTTP、SSRF 白名单、超时与体积上限、文本分页，且没有现成文档解析依赖；③ 取件授权仍须提供方判定，Lucy 无法替代；④ SaaS 凭证若进入 Lucy 会扩大凭证面；⑤ `mcp-proxy.ts` 已逾万行，不宜为非核心能力继续扩张。
- **不由 Lucy 查询期向网关换取一次性短期票据**：若 Lucy 在 `lucy_query` 时实时调用网关签发票据，会直接违背 D1（无时效引用）、D3（Lucy 持有提供方凭证）、D9（查询放大外部请求）与 SC-10（Lucy 零出站）。相比之下，**相对路径 `fetch_url`＋Agent 侧受控窄取件工具＋网关实时重验权**代价更小且安全边界更清晰。

### 1.5 标准模式：数据穿透到原始单据附件

本合同定义一条固定的**穿透链**，与具体业务域或 SaaS 无关：

```mermaid
flowchart LR
  F["业务数据行<br/>（聚合或明细）"] -->|"穿透键 doc_id"| D["原始单据／记录<br/>（审批单、报销单、合同、银行流水…）"]
  D -->|"doc_id 联查"| R["附件引用行<br/>attachment_id · 相对路径 fetch_url"]
  R -->|"Agent 窄工具凭隔离凭证取件"| B["原件字节<br/>提供方网关"]
```

- 链上前三段都在 Lucy 内（普通数据查询）；最后一段在 Lucy 外（Agent 受控窄工具 ⇄ 提供方网关）。
- **穿透键约束：** 业务数据 source 若要支持穿透，必须把 `doc_id` 作为可读字段暴露（明细行）；聚合问数先下钻到明细行再取 `doc_id`。`doc_id` 必须与引用 source 的 `doc_id` 同值同义。**多源聚合视图中，`doc_id` 必须携带来源系统命名空间前缀**（如 `maycur:<formCode>`、`oa:<workflowId>`、`srm:<billNo>`），严禁跨系统裸编号混用导致碰撞。
- **两种取法：** ① **两步取**（必做）：Agent 先查业务数据得到 `doc_id`，再以 `doc_id` 过滤查引用 source；② **同连接联查**（可选）：当业务 source 与引用 source 位于同一连接且语义层已声明 join，一次 `lucy_query` 完成。Lucy 不做跨连接联查，因此跨连接场景只能两步取。
- **明细行级附件：** 引用行带 `owner_kind`（`DOCUMENT`／`LINE`／`INVOICE`／`OTHER`）与 `owner_id`。单据级附件 `owner_id` 等于 `doc_id`。
- **后续演进（不在本条，须另立条目）：** 语义层为 source 标注穿透关系并由 `lucy_catalog` 披露、`data-qa-instructions.md` 增加「引用只用于取件，不推测正文」指导。二者都是 Lucy 运行时变更，本条不含（本条先在 Agent 取件 Skill 中写入防幻觉指令）。

## 2. 附件引用最小字段合同

### 2.1 对外暴露列集（16 列）

Lucy 语义层 source（示例名 `<域>_attachment_ref`）对外暴露给 `lucy_catalog`／`lucy_read_source`／`lucy_query` 的列集**必须严格等于下表 16 列**：

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| `attachment_id` | string | 是 | 对外稳定附件标识；同一附件重复同步保持不变。源系统有稳定附件编码时优先沿用；无源编码时由提供方按「`doc_id`＋来源字段＋序号（或摘要前缀）」确定性派生，**禁止仅用文件名派生**（防同单重名文件碰撞） |
| `doc_id` | string | 是 | 父单据（或原始记录）标识，即穿透键；多源聚合视图须带系统命名空间前缀（如 `maycur:<formCode>`）；与业务数据 source 的同名字段同值同义 |
| `owner_kind` | string(enum) | 是 | 附件挂载层级：`DOCUMENT`（单据级，含合同正文/签署件）、`LINE`（明细行级，如费用）、`INVOICE`（发票级）、`OTHER`（其他层级，如审批意见附件，配合 `source_category` 说明） |
| `owner_id` | string | 是 | 挂载对象标识；`DOCUMENT` 时等于 `doc_id`，`LINE`／`INVOICE`／`OTHER` 时为源系统对应对象编码 |
| `file_name` | string | 是 | 原始文件名（展示用；≤256 字节；DOM 须按术语标准做浏览器翻译防御） |
| `file_ext` | string | 是 | 小写扩展名，不含点（≤32 字节） |
| `mime_type` | string | 否 | 真实 MIME，未知为空 |
| `file_size_bytes` | integer | 否 | 字节数，未知为空 |
| `fetch_url` | string | 是 | 提供方网关的**稳定相对路径**，必须匹配 `^/[a-zA-Z0-9._:/-]+$` 且不含 `..`、`?`、`#`、协议头（`http://`/`https://`）、签名、令牌或过期参数 |
| `fetch_auth` | string(enum) | 是 | 取件所需凭证类型，首期仅 `provider_bearer` |
| `is_readable` | boolean | 是 | 提供方判断当前能否取件（格式、体积、源可用性） |
| `unreadable_reason` | string | 否 | `is_readable=false` 时**必填**的原因码（≤64 字节），如 `TOO_LARGE`、`UNSUPPORTED_TYPE`、`SOURCE_MISSING`；`is_readable=true` 时必须为空 |
| `content_digest` | string | 否 | 原件摘要的**小写十六进制字符串**，供取件后校验；未知或源系统仅提供非标准分片 ETag 时必须置空 |
| `digest_algo` | string(enum) | 否 | `content_digest` 的算法，取值 `md5`、`sha256`；`content_digest` 非空时必填。不得将 `md5` 冒充 `sha256` |
| `source_category` | string | 否 | 附件在源单据中的归类（≤128 字节），供展示 |
| `as_of` | datetime | 是 | 引用同步基准时间（含时区），供 Agent 披露新鲜度 |

### 2.2 物理引用视图与隐藏 RLS 隔离列（方案 A）

- 提供方物理引用视图（示例名 `v_<域>_allowed_attachments`）的列集为：**上述 16 列 + 可选 1 个隐藏 RLS 隔离键列**（约定名 `principal_id` 或 `visibility_scope`）。
- 当同一连接服务多个 Lucy 角色／主体时，物理视图提供该隔离键列，由 Lucy 语义层将其绑定为行级策略（RLS）过滤条件，但**不得暴露在语义层可读列集中**（`lucy_catalog`／`lucy_read_source` 不可见，`lucy_query` 不可直接选取）。

### 2.3 禁列清单与值级扫描约束

- **禁列**（物理视图与语义层均不得出现，大小写不敏感，按含义判定而非仅按列名）：源系统裸链、预签名 URL、SaaS 令牌／密钥／Cookie／`appSecret`、附件二进制或 base64、解析文本或摘要、银行账号等敏感表单字段。
- **值级扫描约束**：任何合法字符串列（`fetch_url`、`file_name`、`source_category`、`unreadable_reason`、`owner_id`）的值均不得匹配外链或凭证特征（如 `https?://`、`Signature=`、`OSSAccessKeyId`、`X-Amz-`、`Bearer `、`eyJ`、`data:.*;base64`）。
- **`fetch_url` 路径约束**：形如 `/<域前缀>/{doc_id}/attachments/{attachment_id}`（审批域示例 `/v1/workflows/{doc_id}/attachments/{attachment_id}`）；路径中的 `doc_id` 与 `attachment_id` 必须经 URL 安全编码且与同行字段一致（防跨单拼接；取件端仍须自行校验，不信任调用方）。

## 3. 取件与鉴权合同（提供方／Agent 侧，本条定义、夹具验证）

### 3.1 提供方网关合同

1. 取件请求必须携带提供方凭证（`Authorization: Bearer`）；缺失、无效、已吊销 → `401`。
2. 提供方以凭证绑定的主体、父单据授权与附件归属**实时**判定；他人单据、被排除类型、不存在或归属不匹配 → 统一 `404`，且**四类拒绝必须返回完全一致的静态响应体与错误码**（防枚举与响应体侧信道）。
3. 体积超限 → `413`；上游取件失败或签名刷新失败 → `502`；调用频率超限 → `429` 并带 `Retry-After`。这些状态码与 `unreadable_reason` 相互补充，不互相替代。
4. 成功响应为原文件字节流，`Content-Type` 为真实 MIME，附 `X-Content-Type-Options: nosniff`；**禁止返回跳转到外域或对象存储的 `301/302` 重定向**（防 Agent 误携 `Authorization` 头外泄凭证）。
5. 提供方写取件审计：时间、调用主体、`doc_id`、`attachment_id`、结果、字节数；日志不含凭证与正文。
6. 提供方对上游 SaaS 的认证与令牌续期由网关侧统一管理；**同步任务与取件网关必须共享令牌缓存并实现单飞（single-flight）提前续期**，禁止每次取件重新登录。
7. 同步任务必须支持**删除／撤回／撤权传播**（全量对账或软删过滤，已删附件不得长期滞留视图），并与业务方约定撤权同步最大滞后 SLA（推荐 ≤15 分钟）。
8. 可选扩展：提供方可另行提供文本端点（如 `.../text`）供不具备本地解析能力的消费端使用；该端点不进入引用视图必填字段，不属本条必做验收。

### 3.2 自主 Agent 侧受控取件合同（OpenClaw／Hermes／Claude Code 等价）

鉴于 OpenClaw／Hermes／Claude Code 等自主 Agent 会把 `lucy_query` 结果与附件正文直接带入 LLM 上下文，为防间接提示词注入窃取凭证或 SSRF，Agent 侧取件必须通过**窄接口受控取件 Skill／脚本**完成：

1. **凭证隔离**：`provider_base_url` 与 `provider_bearer` 仅由取件脚本从受限环境变量或本地配置文件读取，**严禁进入 LLM Prompt、Skill 正文、工具回显或日志**；多提供方场景下由 `provider` 标识映射静态配置的 `(base_url, token)`，严禁按 URL 猜测凭证。
2. **路径强校验**：脚本仅接收相对路径 `fetch_url`（或 `(provider, doc_id, attachment_id)`），强校验不含协议头、`..`、`?`、`#` 后，再与钉选的 `provider_base_url` 拼接。
3. **禁止带凭证重定向**：HTTP 客户端关闭自动重定向（`redirect: manual` / `allow_redirects=False`）；若收到 `3xx`，直接 fail-closed 报错，绝不向跳转目标发送 `Authorization` 头。
4. **摘要校验 fail-closed**：当 `content_digest` 非空时按 `digest_algo` 计算小写 hex 摘要比对；**不一致时必须丢弃文件并报错**（如「附件可能已更新或传输异常，请回源系统查看」），不得继续解析或转发。
5. **防文件名幻觉**：取件 Skill 指令必须明确声明——`is_readable=false`、取件失败或摘要校验失败时，**严禁根据 `file_name` 或 `source_category` 推测附件正文内容**。

## 3A. 标准契约适配边界与提供方二开边界（非规范参照）

> **产品核心原则**：Lucy 本合同旨在覆盖**绝大多数标准 API／网关**的共性能力；外部系统若存在非标接口形态，由**提供方二开向本合同对齐**，Lucy 不为单一系统破例。下表列出标准适配边界，并以每刻、见知公开文档作为非规范参照（不构成真实 API 承诺，也不阻塞模拟测试）。

### 3A.1 标准适配 vs 对方二开边界

| 维度 | 本合同原生适配的标准形态 | 非标形态（由提供方二开抹平） |
|---|---|---|
| 元数据同步 | 支持按单据或分页拉取附件清单、可定期同步落库 | 附件分散在多处自定义 JSON 字段（如合同 `customObject`）、需递归提取或异步任务轮询 |
| 附件标识 | 源系统提供稳定附件 ID（如 `attachmentCode`） | 无稳定 ID、或存在同单重名文件（提供方二开按 `doc_id`＋字段＋序号派生稳定 `attachment_id`） |
| 下载地址 | 源系统提供可流式代理的下载接口或可刷新预签名链 | 链接短时效（如 7 天 OSS 预签名）、需登录态 Cookie、或按批次异步打包下载 |
| 鉴权与限频 | 标准静态密钥或可续期 Token | 严格登录频控（如频繁登录禁用 1 小时）、多级签名、沙盒/生产异构端点 |
| 摘要校验 | 提供标准 `md5` 或 `sha256`（小写 hex） | 仅提供 OSS 分片 ETag 或无摘要（提供方置空 `content_digest`，或流式计算后回填） |

### 3A.2 公开文档参照（非规范，仅用于提前了解主流 SaaS 形态）

- **每刻（报销／合同）**：公开文档显示其存在 `entCode`＋`tokenId` 30 分钟短期令牌（频繁登录禁用 1 小时、有 429）、报销单附件分页 V2（含 `attachmentCode`）、7 天有效下载链、旧版异步附件查询（含 `md5`/`size`/`mimeType`，1 小时缓存），以及合同自定义文件字段。**落位**：令牌单飞续期、多字段提取、链接实时刷新全部归提供方网关二开，对外只暴露本合同 §2 视图与 §3 取件端点。
- **见知银企通 NexBank（资金流水→电子回单）**：公开文档显示静态头鉴权（`x-app-id`/`x-app-secret`）、流水 `POST /api/v2/bs/list`（含 `uniqueNumber`）、签约后异步同步最近 30 天流水、沙盒限频；电子回单接口细节未在公开页完整披露。**落位**：流水键映射 `doc_id`、回单查询与同步状态映射 `as_of` 全部归提供方二开，模拟夹具按资金域形态构造即可验证本合同的跨业务域通用性。

## 核心流程（伪代码）

### 3.1 穿透与引用查询（Lucy 路径）

```text
Agent → lucy_catalog / lucy_read_source(<业务数据 source>, <域>_attachment_ref)
        # 仅看到 §2 的 16 列，不含隐藏 RLS 列与禁列
Agent → lucy_query(source=<业务数据 source>, dimensions=[doc_id, ...], filters=[...])
        # 明细行取得穿透键 doc_id（聚合问数先下钻到明细）
Agent → lucy_query(source=<域>_attachment_ref, filters=[doc_id = X])
        # 同连接且语义层已声明 join 时，可合并为一次联查；跨连接只能两步

每次 lucy_query：
  1. Lucy 校验 token → 角色 → 表级授权（连接、source）
       拒绝 → 返回拒绝，access_log.outcome = denied，不触达数据源
  2. Lucy 基于隐藏 RLS 隔离列（principal_id / visibility_scope）注入行级过滤条件
  3. 执行只读查询（引用视图是提供方同步的物理对象，已联查父单据授权并过滤已删/排除类型）
  4. 返回行：仅含 §2 的 16 列（不含隐藏 RLS 列与禁列）
  5. Lucy 记录问数审计（工具、source、参数摘要、结果行数）；全程零外部出站调用
```

### 3.2 取件（Agent 受控窄工具 ⇄ 提供方，不经 Lucy）

```text
Agent 侧受控取件 Skill / 脚本（provider_base_url 与 provider_bearer 仅在脚本侧隔离读取）：
  def fetch_attachment(provider, fetch_url, expected_digest=None, digest_algo=None):
    assert re.fullmatch(r"/[a-zA-Z0-9._:/-]+", fetch_url) and ".." not in fetch_url
    base_url, token = load_pinned_provider_config(provider)   # 严禁回显到 stdout/stderr
    resp = http_get(base_url + fetch_url,
                    headers={"Authorization": f"Bearer {token}"},
                    allow_redirects=False)
    switch resp.status:
      200:
        bytes = resp.body
        if expected_digest:
          if digest_hex_lower(digest_algo, bytes) != expected_digest.lower():
            return ERROR("DIGEST_MISMATCH: 附件可能已更新或传输异常，请回源系统查看")
        path = write_temp_file(bytes)
        return OK(local_path=path, mime_type=resp.headers["Content-Type"], size=len(bytes))
      3xx: return ERROR("REDIRECT_BLOCKED: 网关禁止重定向，拒绝外泄凭证")
      401: return ERROR("AUTH_FAILED: 提供方凭证无效，停止重试")
      404: return ERROR("NOT_FOUND: 未找到可访问的附件")
      413: return ERROR("TOO_LARGE: 附件过大，请回源系统查看")
      429: bounded_retry_after(resp.headers["Retry-After"])
      502: retry_once_or_error("UPSTREAM_ERROR: 附件暂不可读")

Agent（OpenClaw / Hermes / Claude Code）：
  - 对 is_readable=true 的引用，调用上述受控取件工具取得 local_path，再用本地工具解析或转发
  - 对 is_readable=false 或取件返回 ERROR 的引用，如实披露原因，严禁凭 file_name 推测正文

提供方网关（每次取件）：
  1. 校验凭证 → 绑定主体（401）；限流（429 + Retry-After）
  2. 校验 (主体, doc_id) 授权，且 attachment 归属该 doc_id（否则返回统一静态 404 响应体）
  3. 体积与类型检查（413）
  4. 复用共享单飞缓存的上游令牌；必要时实时刷新下载地址；流式代理返回字节（禁止 302；失败 502）
  5. 写取件审计（时间、主体、doc_id、attachment_id、结果、字节数）；返回字节
```

### 3.3 分支顺序要点

- 引用查询的拒绝发生在数据源之前（表级授权先于查询）；行级过滤通过隐藏 RLS 列在查询层生效。
- 取件的鉴权与归属校验先于任何上游请求；上游请求只来自提供方，不来自 Lucy。
- `is_readable=false` 的引用不触发取件；取件结果不回写 Lucy。
- 摘要校验失败或遇到 `3xx` 重定向时一律 fail-closed，不得继续解析或泄露凭证。

## 4. 合同与验收（SC）

| SC | 验收 |
|---|---|
| SC-01 | **视图字段合同与值级扫描**：参考提供方夹具的引用视图对外暴露列集恰为 §2 的 16 列（物理视图允许额外包含 1 个约定的隐藏 RLS 列）；向视图注入禁列（裸链、预签名 URL、令牌、正文）、`content_digest` 非空但 `digest_algo` 为空、`is_readable=false` 但 `unreadable_reason` 为空、以及向合法字符串列注入伪造预签名 URL／Bearer 令牌的负控夹具均被契约核对脚本判失败 |
| SC-02 | **语义层登记与字段暴露**：`lucy_catalog`／`lucy_read_source` 对授权 Agent 暴露 `<域>_attachment_ref`，列集严格为 §2 的 16 列；基表中物理存在的 `source_file_ref` 类禁列与物理视图中的隐藏 RLS 列在语义层均不可见、不可被 `lucy_query` 选取（越权取列返回拒绝或不存在） |
| SC-03 | **引用可查与防碰撞**：授权 Agent 经纯 MCP `lucy_query` 以 `doc_id` 过滤，返回该单全部附件引用（含 `owner_kind`／`owner_id` 及同单重名附件各自不同的 `attachment_id`），字段值与冻结真值一致，`fetch_url` 为合规相对路径且不含协议头、`..`、签名／令牌／查询参数 |
| SC-04 | **多角色行级隔离**：同一引用 source 上，授权角色、受限角色（仅见部分单据）通过隐藏 RLS 列各自仅见授权行；他人单据、被排除类型单据的附件引用在清单与 `doc_id` 直查中均返回 0 行且不泄漏文件名；越权无权 Agent 被拒且 `access_log.outcome = denied` |
| SC-05 | **取件凭证分离与窄工具防护**：受控取件脚本以提供方凭证按相对 `fetch_url` 取件成功，字节小写 hex 摘要等于 `content_digest` 真值；用 Lucy MCP token 访问取件端点 → `401`；无凭证 → `401`；传入绝对 URL、`../` 路径穿越、网关返回 `302` 跳转外域时脚本 fail-closed 拦截且外域收到 0 次带凭证请求；文件字节与 `content_digest` 不符时 fail-closed 报错；脚本输出、环境与日志不泄露 `provider_bearer` 与 SaaS 凭证 |
| SC-06 | **引用可见≠可取与防枚举**：撤权或改派后，即使引用仍短暂可见，取件返回 `404`；`doc_id` 与他单 `attachment_id` 拼接取件 → `404`；「他人单据／不存在单据／跨单拼接／被排除类型」四类拒绝的 `404` 响应体与错误码逐字节一致 |
| SC-07 | **引用无时效**：模拟上游资源签名过期后，用同一 `fetch_url` 取件仍 `200`（网关桩内部刷新），引用行无需重新同步 |
| SC-08 | **可读性与失败语义**：超限附件 `is_readable=false` 且 `unreadable_reason='TOO_LARGE'`，取件返回 `413`；不支持类型、上游故障、限频分别得到对应 `unreadable_reason`、`502`、`429`（含 `Retry-After` 且有界退避重试）；取件脚本对四类失败均返回结构化错误 |
| SC-09 | **两段审计关联**：一次按 `doc_id` 过滤的「查引用→取件」后，Lucy `access_log` 有对应问数记录（工具、source、`doc_id` 过滤摘要），提供方审计有对应取件记录（主体、`doc_id`、`attachment_id`、结果、字节数）；两边可经 `doc_id`＋时间窗口关联；两边日志均不含凭证与附件正文 |
| SC-10 | **Lucy 零扩面**：夹具启用前后 `tools/list` 逐项一致（无新增工具）；所有 `lucy_query` 执行完毕、取件脚本启动之前，模拟网关桩与 SaaS 桩总请求计数增量严格为 `0`；全跑次中无来自 Lucy 容器 IP 的请求 |
| SC-11 | **主路径零退化**：合法 Agent 仍可完成「`lucy_catalog`→`lucy_query` 查单据→查附件引用」；既有 demo 问数用例回归通过；纯 MCP 部署实况下不依赖任何 WebUI 操作 |
| SC-12 | **通用性与无代码复用**：以第二类模拟提供方夹具（资金域「银行流水→电子回单」形态，独立模拟 PDF 文件与相对 URL）仅通过新增连接、语义层 source 与角色配置完成接入，Lucy 代码零改动，SC-02／SC-03／SC-04 在其上同样成立 |
| SC-13 | **穿透链**：授权 Agent 从业务数据明细行取得 `doc_id`，两步取到该单附件引用（必做）；业务 source 与引用 source 同连接且已声明 join 的夹具上，一次联查得到相同结果（可选臂，仅在已建 join 夹具且附平台能力限制报错证据时才允许记 `NOT SUPPORTED`，不得静默跳过）；聚合问数不带 `doc_id` 时不返回附件引用；他人单据的 `doc_id` 穿透返回 0 行 |
| SC-14 | **自主 Agent 端到端实测（Claude Code／OpenClaw／Hermes 等价）**：真实自主 Agent（测试可用 Claude Code）通过 Lucy MCP 查单据并穿透到附件引用，调用受控取件 Skill 下载模拟 PDF／XLSX 文件并准确回答文件中预埋的冻结事实；遇到 `is_readable=false`（`TOO_LARGE`）附件时如实披露不可读原因且不凭文件名推测正文；对话输出与工具日志不含 `provider_bearer` |

## 5. 对乙方 `交付详细设计_V1.0` 的修订清单

> 以下为本合同对乙方设计包的修订建议，需甲乙双方确认后回写乙方文档；V1.1 的 `.docx` 版本本稿未逐字核对。外部系统若与本合同存在差异，按 §3A 原则由乙方二开对齐。

| 位置 | 现状 | 修订 |
|---|---|---|
| 03 §3.1 路线 A（`read_attachment` MCP 工具转发 REST） | 假设 Lucy 可挂自定义 HTTP 工具 | **不做**：Lucy 不原生支持 HTTP 接口，也不新增取件工具（§1.4） |
| 03 §3.2 路线 B（受控视图） | 备选降级 | **升为主路线**；改为 Agent 经受控窄工具凭相对 `fetch_url` 直连网关 |
| 03 §3.3 PoC 清单 | 以工具转发为前提 | 改为：`lucy_query` 查引用视图正例／反例、值级禁列扫描、受控取件与凭证分离、两段审计关联、穿透链 |
| 01／03 `v_ceo_allowed_attachments` | 列集未定 | 按 §2 冻结 16 列＋可选隐藏 RLS 隔离列；**不含** `source_file_ref` 等禁列；多源 `doc_id` 加系统前缀且与单据视图同值 |
| 02 `attachment_ref.source_file_ref` | 存 OSS 预签名或 OA 文件 ID | 保留在基表，**不进视图**，不进语义层 |
| 02 附件元数据 | 记录文件名、扩展名、大小、签名过期时间 | 补充 `owner_kind`／`owner_id`、`content_digest`（小写 hex）／`digest_algo`；补齐删除／撤回传播；同单重名文件防 `attachment_id` 碰撞 |
| 03 §2.3 取件端点 | 已有受控流式读取 | 沿用流式读取（禁 302 跳转外链）；补统一静态 `404` 响应体、`429`＋`Retry-After`、共享单飞令牌续期、审计字段 `doc_id`＋`attachment_id` |
| 00 §2.2 Out-of-Scope | 文本提取由「下游 Bot 侧按需承接」 | 明确：OpenClaw／Hermes 等自主 Agent 本地解析原件，首期不强制提供方做文本端点 |
| 00 RACI | 含「Lucy MCP PoC 与工具挂载」 | 改为「Lucy 数据源接入与配置」，去掉工具挂载 |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条为数据合同与配置型分工，不新增 WebUI 页面、导航或前端行为，非 WebUI，默认不做浏览器测试。
- 不改变：WebUI 所有页面、导航、表单、按钮、Toast、Drawer、Modal 及既有前端 API 响应结构；Lucy MCP 工具表与既有工具语义。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- **附件引用（Attachment Reference）**：受治理数据中描述一个附件「是什么、在哪取」的一行记录，不含附件内容；不得写成「附件内容」「附件正文」。
- **穿透键（Drill-through Key，`doc_id`）**：把业务数据行连到原始单据及其附件引用的稳定标识；多源场景带系统命名空间前缀。
- **取件路径（`fetch_url`）**：提供方网关上稳定、无凭证、无时效的相对路径；区别于源系统裸链与预签名链接。
- **数据提供方（Provider）**：发布引用视图并负责取件授权、源系统凭证与审计的外部系统或团队；非标接口由其二开向本合同对齐；不是 Lucy 的组成部分。
- **取件凭证（Provider Credential）**：访问提供方取件端点所需的凭证，独立于 Lucy MCP token，也不是源系统凭证；在自主 Agent 侧仅由受控取件工具隔离持有。

以上术语在首次产生用户可见文案前须同步补录至 `webui/docs/00-product-terminology-standard.md`；本条当前不新增用户可见文案。`fetch_url`、`attachment_id`、`doc_id`、`provider_bearer` 等技术标识如进入 WebUI，须带 `translate="no"` 与 `notranslate`。

## 6. 开放问题（须委托人／各方确认）

| # | 问题 | 当前状态 / 影响 |
|---|---|---|
| Q1 | Agent 要**读内容**还是**转原件**，还是两者 | 已基本明确（OpenClaw／Hermes 均可承接，读内容为主、转原件为辅）；不阻塞模拟测试 |
| Q2 | Bot 是否具备 PDF／Word／Excel／图片 OCR 解析能力 | 已基本明确（OpenClaw／Hermes／Claude Code 具备本地工具解析能力，首期不要求网关提供文本端点）；不阻塞模拟测试 |
| Q3 | 真实联调时取件网关是否对 Agent 网络可达，凭证如何签发与轮换 | 仅影响真实联调臂（T6），不阻塞本地模拟测试（T4／T5） |
| Q4 | 本条仅含契约、配置与隔离测试资产、不改 Lucy 运行代码——是否仍适用「波次 1 转绿前禁向非核心条目发开发授权」纪律 | **开工前置必答**：决定何时可授权落盘 T3／T4／T5 配置与模拟夹具 |
| Q5 | 是否在后续版本为 `data-qa-instructions.md` 增加「附件引用只用于取件，不推测正文」的运行指导 | 属 Lucy 运行时指导变更，不在本条（本条先写入 Agent 取件 Skill） |
| Q6 | 见知银企通电子回单的真实接口路径与 `uniqueNumber` 稳定性 | 非阻塞参考项（外部系统差异归提供方二开）；模拟夹具先行 |
| Q7 | 「数据穿透到原始单据附件」是否拉入后续版本列车（如 0.45）并另立「语义层穿透关系标注」条目 | 决定后续 Lucy 运行时演进节奏，不阻塞本条 |
| Q8 | 每刻合同附件在真实租户的取数接口路径 | 非阻塞参考项（归乙方提供方在真实联调前二开对齐）；不阻塞模拟测试 |
