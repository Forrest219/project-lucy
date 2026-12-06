# 单据附件引用数据合同（Attachment Reference Contract）Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 单据附件引用数据合同（Attachment Reference Contract）Spec |
| 文档类型 / 版本 | 产品功能合同（数据合同与三方分工，配置型，不含运行时代码）／**v0.5-draft** |
| 日期 / 目标版本 | 2026-12-06／`—`（冷门专项能力，不入 `0.40.0` 核心分母；不默认向通用问数实例开放） |
| 功能编号 / 优先级 | **REQ-0201**／**P1（专项场景，暂缓放行；不入既有核心分母）** |
| 阶段 | S1 |
| 状态 | S1｜v0.5-draft。草案（暂不放行，持续优化 ICP 与架构设计，将对普通 MCP 用户的影响降至最低）；终稿未确权；未获开发授权（2026-12-07 委托人依[交叉审阅](../reviews/2026-12-07-req0201-cross-review.md)裁定暂不放行并回调 `S1`；禁止改运行代码，且重新放行前禁止向共享／生产实例落地配置）。历史 `v0.3-draft` 隔离跑次（`2026-12-06` compat／strict-a）已留档为 GAP 证据，不代表 `v0.5-draft` 已验；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 撰写日期 | 2026-12-06（2026-12-07 修订 v0.5-draft） |
| 撰写人 | Other（Cursor Auto / Antigravity 交叉审阅修订） |
| 委托人 | zhangxingchen |
| 需求来源 | CEO 审批 Bot 项目（OA／每刻／SRM 统一只读接入，Bot 为 OpenClaw／Hermes 等自主 Agent）要求 Agent 能取得单据附件；委托人 2026-12-06 裁定分工：**Lucy 经 MCP 只暴露附件引用（元数据＋取件路径），由对方 Agent 经受控取件工具凭独立凭证取件并解析，Lucy MCP 保持聚焦数据**；2026-12-07 委托人进一步拍板：**本需求属冷门专项场景，不得成为普通 MCP 用户问数体验与系统稳定性的阻碍，暂不放行，持续优化 ICP 与架构设计直至影响降至最低** |
| 基于材料 | 项目工作区 `CEO审批bot/`（原始需求、接口需求说明、1201 需求对齐会议纪要、乙方 `交付详细设计_V1.0` 00／01／03／04、每刻 UAT 取数脚本与样本）；每刻公开开发文档（`openapi-ng.maycur.com`、`openapi-doc.maycur.com`）；见知银企通 NexBank 公开文档（`go.nexbankapi.com/docs/v2`）；[`api-staging-admission-spec.md`](api-staging-admission-spec.md)；`webui/server/proxy/mcp-proxy.ts`；`webui/server/proxy/field-exposure.ts`；`webui/server/proxy/acl.ts`；`webui/server/proxy/row-policy.ts`；`webui/server/proxy/detail-grain.ts`；[`lucy-20261114-field-exposure-ledger-landing-fix-spec.md`](lucy-20261114-field-exposure-ledger-landing-fix-spec.md)；[`2026-12-07-req0201-cross-review.md`](../reviews/2026-12-07-req0201-cross-review.md)；[`docs/governance/user-personas.md`](../governance/user-personas.md) |
| 适用范围 | 符合 §0 ICP 边界的专项客户交付（Lucy 治理人员、数据提供方、自主 Agent／Bot 开发方）；**不适用**于普通 BI／常规 MCP 数据问询客户实例 |
| 输出位置 | `docs/specs/lucy-20261206-attachment-reference-contract-spec.md` |
| 实施计划 | [Plan](../plans/lucy-20261206-attachment-reference-contract-plan.md) |
| 交叉审阅 | [2026-12-07 审阅记录](../reviews/2026-12-07-req0201-cross-review.md) |
| 测试台 | [UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT](../qa/uat/suites/attachment-reference-contract/suite.md) |
| 需求正文 | [REQ-0201](../backlog/entries/REQ-0201-attachment-reference-contract.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.5-draft | 2026-12-07 依独立交叉审阅与委托人「暂不放行，优化 ICP 与架构设计直至影响降至最低」裁决修订：① 阶段由工作区误标的 `S3` 回调至 `S1`（终稿未确权，未获开发授权，不放行生产/共享配置落地）；② 新增 **§0 ICP 适用边界与普通 MCP 零侵入四重红线**，明确本功能为冷门专项能力、绝不拖累普通 MCP 问数主路径；③ **彻底废止旧方案 A（物理视图带 `principal_id` + `_exposure` 隐藏列）**——实测与源码审阅证实 `_exposure` 不仅在现行 KTX `0.16.0` 下打挂整连接，即便 `P1-26` 修复后全实例存在任意 `trimmed` 表仍会因 `snapshotHasAnyTrimmed` 连带阻断 `dictionary_search`/`discover_data`；改立 **新方案 B（零 `_exposure`、物理视图严格等于 16 列，按提供方主体/角色独立视图或独立连接隔离）**，与 `P1-26` 彻底解耦；④ 新增 **D11（标准治理配置通道，禁止生产绕过发布台 `docker exec` 写盘）** 与 **D12（客户端取件包迁出 Lucy 服务端 `skills/` 目录、单实例独立并发与预算上限、流式体积中止）**；⑤ 升级 `SC-02`（增零 `_exposure`/全局元数据工具零连带拦截/服务端 Skill 零暴露断言）、`SC-04`（单据视图与引用视图双向隔离）、`SC-11`（升级为共享栈**普通业务 MCP 角色零退化硬门禁**）；⑥ 同步修正受影响画像（分列普通问数面 vs 专项 Bot 面，诚实补充治理方 `grain` 配置补偿路径）与 §6 开放问题。 |
| v0.4 | 2026-12-07 曾拟推进 `S3`（已由 2026-12-07 交叉审阅与委托人裁定回调，不再作为现值）。 |
| v0.3-draft | 2026-12-06 依交叉审阅与委托人裁定修订：明确标准适配边界 vs 提供方二开边界；曾采用隐藏 RLS 列方案 A（已在 v0.5-draft 证伪并废止）；收紧相对路径 `fetch_url` 与自主 Agent 窄工具取件合同；补齐两段审计、值级扫描与 `SC-14`。 |
| v0.2-draft | 2026-12-06 依委托人补充修订：`workflow_id`→`doc_id`；`owner_kind`/`owner_id`；`content_digest`+`digest_algo`；新增 §1.5 穿透链、D9/D10、§3A SaaS 适配指引与 SC-13。 |
| v0.1-draft | 2026-12-06 初稿落盘。冻结「Lucy 暴露引用、网关管取件、Bot 管解析」三方分工与 SC-01–SC-12。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在**零侵入普通 MCP 用户问数主路径**（独立连接、独立专用 Role、零 `_exposure` 台账、零服务端 Skill 混放、零新增 MCP 工具、零出站取件）的前提下，符合 §0 ICP 的授权自主 Agent（OpenClaw／Hermes／Claude Code 等）可经 Lucy 既有 MCP 查询路径（`lucy_catalog`→`lucy_read_source`→`lucy_query`）从业务数据穿透到原始单据，查到其有权访问的单据附件引用（严格 16 列，不含隐藏列、源系统裸链、预签名链接、凭证、正文或解析文本）；取件由 Agent 侧独立分发的受控窄接口工具凭独立提供方凭证向钉选网关完成，权限在取件时由提供方实时重验，源系统凭证仅存于提供方网关。
- 本条出口：SC-01–SC-14，覆盖隔离 Docker 共享栈（同时含普通业务 MCP 角色与专项审批 Bot 角色）上的严格 16 列物理视图与值级禁列扫描、零 `_exposure` 台账与全局元数据工具零连带阻断、单据与引用双向多主体隔离、凭证分离与窄工具防 SSRF／重定向／流式超限／摘要篡改、引用无时效、两段审计关联、Lucy 零扩面、**普通业务 MCP 角色主路径 100% 零退化**、标准配置发布通道合规、第二类标准提供方无代码复用、穿透链与自主 Agent 端到端防幻觉实测。
- 不在本条出口：附件正文读取、文本抽取、OCR、压缩包解压与格式转换；原件转发到钉钉／邮件；Lucy 新增附件读取类 MCP 工具、HTTP connector 或出站取件；`P1-26` 字段暴露台账落点修复与全实例 `trimmed` 副作用治理；语义层「穿透关系」标注与 `data-qa-instructions.md` 运行时指导变更；外部系统非标接口二开实现；真实每刻、见知、OA、SRM 数据正确性；WebUI 变更；客户环境出包。
- 上线关系：本条收口不表示可上线。

## 0. 产品定位与 ICP 适用边界（冷门专项能力零侵入原则）

> **核心原则（委托人 2026-12-07 拍板）**：单据附件引用属于**冷门专项能力**，**绝不允许**为了支持本能力而降低普通 MCP 用户的数据问询体验、可用性或运维稳定性。

### 0.1 ICP（适用客群与启用门槛）

| 维度 | 纳入 ICP（允许按本合同接入） | 非 ICP（明确不做、不启用） |
|---|---|---|
| **目标消费端** | 具备 MCP 调用 + 本地脚本执行 + 文档解析能力的**自主 Agent／审批 Bot**（OpenClaw／Hermes／Claude Code 等） | 仅使用标准 MCP 进行常规 BI／经营分析问数的普通用户（无本机取件脚本与提供方凭证） |
| **提供方前提** | 已有（或愿意按 §3A 二开）独立只读数据视图与独立流式取件网关，能承担取件实时鉴权与上游 SaaS 凭证管理 | 期望 Lucy 直连 SaaS API、代持 SaaS 凭证、代做文件代理下载或文档 OCR/解析的客户 |
| **部署形态** | 与普通问数路径逻辑与配置完全隔离（独立只读连接、独立专用 Role、独立 Agent 并发预算）；**高敏感或高频 Bot 场景优先推荐独立 Lucy 实例** | 试图把附件表塞进普通业务共享连接、混入普通用户通配 Role，或在共享实例上启用 `_exposure` 字段裁剪 |

### 0.2 保护普通 MCP 用户的四重架构红线（违反任一条即禁止放行）

1. **红线 1 — 零 `_exposure`（严禁触发 `trimmed` 态）**：本合同**禁止**发布任何 `fieldExposure`（`_exposure`）台账。原因经源码与实测双重确认：
   - 现行分支（`lucy-v0.40` + KTX `0.16.0`）发布 `_exposure/*.yaml` 必触发 `composeOverlay` 导致 `reindex_failed` 并打挂同连接所有普通用户的 `lucy_query`（见 `runs/2026-12-06-att-strict-a.md`）；
   - 即使未来 `P1-26` 修复落点冲突，[field-exposure.ts](../../webui/server/proxy/field-exposure.ts#L1518-L1560) 中全实例只要存在任一 `trimmed` 表（`snapshotHasAnyTrimmed=true`），就会连带使 `dictionary_search`／`discover_data`（及未指明单表的 `entity_details`／`sl_validate`）对**全实例所有用户**返回 `field_exposure_unavailable`。
2. **红线 2 — 独立连接 + 独立专用 Role（零 Catalog / 歧义污染）**：附件引用视图与对应单据视图必须挂在**独立只读数据库连接**上，仅授权给**专用 Bot Role**，严禁挂入普通业务连接，严禁授予普通问数 Role 或通配 `tableSelectors`，确保普通用户的 `lucy_catalog` 零新增表、`source_ambiguity_gate` 零新增误命中、连接级刷新零波及普通业务表。
3. **红线 3 — 客户端取件包彻底迁出 Lucy 服务端 `skills/`**：受控取件 Skill（`attachment-fetch`）是自主 Agent 本机执行的客户端工具包，**不得**存放于 Lucy 服务端受治理的仓库根 `skills/` 目录，也不得经 Lucy `lucy_skill_search`／`lucy_skill_read` 暴露给普通 MCP 用户。
4. **红线 4 — 单实例资源与发布通道护栏**：在单实例单副本边界下，若专项 Bot 与普通用户共享同一 Lucy 实例，必须为 Bot Agent 配置独立并发/预算上限；且配置落地必须走标准治理通道（禁止生产环境依赖 `docker exec` 绕过发布台写盘或频繁触发全实例 `reindex force` 引发 `STOP_ADMISSION` 停服窗）。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。本条不改任何 Lucy 运行代码与 WebUI，画像判定针对「按 §0 隔离红线采用本合同接入附件引用」前后的体验。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **普通问数面**：常规 MCP 用户正常查业务数据；**专项 Bot 面**：审批 Bot 只能拿到单据或文件名，无法穿透获取合同／发票正文 | **普通问数面**：`tools/list`、`lucy_catalog`、业务查询与元数据工具 100% 不变，完全不可见附件表与取件 Skill，零 `_exposure` 拦截；**专项 Bot 面**：可经原问数路径按 `doc_id` 查得严格 16 列附件引用并用独立客户端窄工具取件解析 | P1·普通问数面 ＝／P1·专项 Bot 问数面 ↑／P1·报告面 ＝ | `SC-02`、`SC-03`、`SC-10`、`SC-11`、`SC-13`、`SC-14`；未触碰 Live Report 路径（`webui/server/reports/` 未改） | —（通过 §0 四重红线封死普通问数面 `↓` 风险，并以 `SC-11`/`ATT-11` 共享栈实测把关） |
| P2 治理方 | 想支持审批 Bot 读附件只能修改 Lucy 增加出站取件，或让 Bot 绕开 Lucy 直连 SaaS（审计与凭证失控）；若按旧方案 A 配 `_exposure` 会导致发布失败与连带停服 | **权限授权面**：独立连接 + 独立专用 Role 表级绑定提供方受控视图，零 `_exposure` 风险，新增标准提供方只改配置；**语义口径面**：明细查询须在 `schema_manifest` 按标准治理通道声明 `grain`（有轻微一次性接入配置步骤，见 D11 Runbook） | P2·权限授权面 ↑／P2·语义口径面 ＝ | `SC-02`、`SC-04`、`SC-09`、`SC-12`；标准 `schema_manifest` 上传通道（`webui/server/proxy/detail-grain.ts`） | —（以 D11 标准配置 Runbook 固化 `grain` 登记步骤，禁止绕过发布台手工写盘） |
| P3 运维方 | 若在 Lucy 内做取件需承担出站网络、SSRF、体积与 SaaS 限流风险；旧方案 A 的 `_exposure` 与 `docker exec` 绕过写盘还会导致发布中断与状态漂移 | **交付运维面**：零运行代码改动、零 `_exposure` 台账、零 `docker exec` 旁路、独立连接变更不波及业务连接；**运行观察面**：Lucy 零扩面且两段审计按 `doc_id`＋时间窗关联，专项 Bot 配独立并发配额 | P3·交付运维面 ＝／P3·运行观察面 ↑ | `SC-02`、`SC-09`、`SC-10`、`SC-11`；未改部署契约与 `Dockerfile` | — |
| P4 管理层 | 难以回答「审批 Bot 查过哪张单的引用、取过哪个原件」 | 两段审计可按 `doc_id`（有过滤时）＋时间窗口关联，且专项能力不会拖累公司主力 BI／问数 MCP 服务 SLA | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-09`、`SC-11`；未改管理层指标/概览路径 | — |

无 `↓` 项（若后续评估发现任一部署形态仍需启用 `_exposure` 或会触碰普通问数面，须立即改判 `P1·普通问数面 ↓` 并触发 `user-personas.md` §4.4 产品级复核与委托人显式批准）。

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP 普通问数用户）原先能完成的主任务是否仍能完成？ | 是。不仅零新增工具、零运行代码改动，更在 v0.5-draft 通过四重红线彻底禁用 `_exposure`、强制独立连接与独立专用 Role、将客户端取件包迁出服务端 `skills/`，并在 `SC-11`/`ATT-11` 用共享栈普通业务 MCP 角色实测回归（`SC-02`、`SC-10`、`SC-11`）。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。取件被拒（404／413／429／502）或摘要校验失败时，引用侧仍可见 `is_readable` 与 `unreadable_reason`，Agent 可如实告知「附件未读取」并指引用户回源系统查看原件；该路径纳入 `SC-06`、`SC-08`、`SC-14`。 |
| 3 | 验收是否同时覆盖「约束生效」与「合法路径成交」？ | 是。`SC-01`、`SC-02`、`SC-04`、`SC-05`、`SC-06` 验禁列／值级泄漏、零 `_exposure`、他人单据与无凭证／篡改路径拦截；`SC-03`、`SC-05`、`SC-07`、`SC-11`、`SC-13`、`SC-14` 验普通 MCP 业务问数零退化与合法附件引用查询、取件、穿透、解析成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。必做臂使用 Lucy 方自带的参考提供方夹具（模拟文件、冻结样本库、独立模拟网关桩、独立客户端取件包）全真执行，不依赖外部真实 API；真实提供方联调另列为联调臂，缺席记 `NOT RUN`，不拖累必做臂。 |

## 1. 关键设计裁决（D1–D12）

### 1.1 背景

附件对 Agent 有两种消费方式：**读内容**（需要文本）与**转原件**（只要文件字节）。无论哪种，附件字节都不是「数据查询」的结果。Lucy 的 MCP 面向数据：工具结果只有 `text` 内容，Lucy 不原生支持 HTTP 接口（[API Staging 准入 Spec](api-staging-admission-spec.md)），没有文档解析能力。与此同时，目标消费端是 **OpenClaw／Hermes／Claude Code 等自主 Agent**，天然具备 MCP 调用、本地脚本执行与文档解析能力。因此：**Lucy 聚焦按标准合同隔离暴露附件引用，提供方负责同步引用、视角隔离、实时重验权并流式给字节（非标接口由对方二开对齐），Agent 侧负责经独立分发的受控窄工具取件并本地解析或转发。**

### 1.2 三方分工（本合同核心）

| 角色 | 职责 | 明确不做 |
|---|---|---|
| **数据提供方**（审批网关、SaaS 适配网关、ETL 交付团队等） | 同步源系统附件元数据（含删除／撤回传播）；按 §2 发布**严格 16 列的受控只读引用视图**（按消费主体/角色视图隔离，不向 Lucy 塞入隐藏列）；提供相对路径取件端点并在每次取件时实时重验权；持有并单飞续期 SaaS 凭证；刷新上游时效签名并流式返回字节；写取件审计；将非标源系统二开对齐本合同 | 不把源系统裸链、预签名链接、SaaS 凭证放进引用视图；不要求 Lucy 用 `_exposure` 裁剪列；不对取件端点返回跳转到外域的 `302` 重定向 |
| **Lucy** | 在**独立只读连接**上把提供方受控视图当作普通只读数据源，以**独立专用 Role**做表级授权、问数审计与独立并发配额控制 | 不取件、不转发、不解析、不存正文、不新增附件工具、不发起出站请求；**不启用 `_exposure` 字段暴露台账**；不把附件表挂进普通业务连接或普通用户 Role；不把客户端取件脚本放进服务端 `skills/`；不为单一非标 SaaS 修改核心合同 |
| **自主 Agent／Bot**（OpenClaw／Hermes／Claude Code 等） | 经 Lucy MCP 查数据与引用；通过**客户端独立分发的窄接口受控取件工具**（内部钉选 `provider_base_url` 与隔离的 `provider_bearer`）按相对路径 `fetch_url` 流式取件、校验体积与摘要并落盘；本地解析正文或转发原件；失败时如实披露 | 不把 `provider_bearer` 暴露给 LLM 上下文或自由拼接 `curl`；不用 Lucy MCP token 取件；不持有 SaaS 凭证；不带 `Authorization` 头跟随重定向；不凭文件名推测正文 |

### 1.3 裁决表

| 编号 | 裁决 | 理由 |
|---|---|---|
| D1 | 引用只含**稳定相对路径**，不含协议头、域名、凭证、查询参数与时效签名 | 源系统下载链接通常有时效；透传绝对 URL 会绕过鉴权与审计，并在自主 Agent 场景下引入 SSRF 与凭证外泄；签名由提供方在取件时刷新 |
| D2 | **列出授权与取件授权分离**：引用可见 ≠ 可取 | 同步滞后或撤权后引用可能暂时仍在；取件必须实时重验；所有拒绝原因统一返回完全一致的静态 `404` 响应体 |
| D3 | 取件凭证与 Lucy token **互不可换**，且**严禁进入 LLM 上下文** | 避免一把钥匙开两道门；凭证不进视图、Wiki、Skill 文本或语义层描述；自主 Agent 须经受控窄工具隔离凭证，防间接提示词注入窃取 |
| D4 | **零 `_exposure` 隔离架构（方案 B，废止旧方案 A）**：物理引用视图列集严格等于 §2 的 16 列，**严禁**依赖 Lucy `_exposure` 隐藏列；首选 **B1（提供方按主体/角色发布独立只读视图＋Lucy 专用 Role 表级一对一绑定）**，仅在超多主体时可选 **B2（单视图显式无 PII `scope_key`＋全员强制 `row_access: scoped` 且禁 `row_access: all`）** | 彻底规避 KTX `0.16.0` `composeOverlay` 整连接崩溃与 `snapshotHasAnyTrimmed` 连带阻断全实例 `dictionary_search`/`discover_data` 的二阶风险；同时消除按 `principal_id` 行展开视图被 `row_access: all` 误配导致的越权与翻倍行风险；与 `P1-26` 彻底解耦 |
| D5 | 禁列清单在**视图层、语义层与值级扫描三处**生效 | 物理视图不含禁列；语义层不登记禁列；契约验收另做值级正则与长度扫描，防把裸链或 token 塞入合法字符串列 |
| D6 | 审计两段独立，按 **`doc_id`（有过滤时）＋时间窗口**关联 | Lucy `access_log` 只记录查询工具、source、参数摘要与行数，不记录结果行中的 `attachment_id`；不假设跨系统 `requestId` 或结果行回写 |
| D7 | 可读性在引用侧显式表达：`is_readable`／`unreadable_reason` | 让 Agent 在取件前就知道不可读（超限、格式不支持、源缺失），不靠取件失败才发现；`is_readable=false` 时 `unreadable_reason` 必填 |
| D8 | **标准契约优先，非标对方二开**：合同不绑定审批域或单一 SaaS，**第二类标准提供方只改配置** | Lucy 聚焦适配绝大多数主流标准 API 形态；不适配的外部系统由对方二开向本合同对齐，不反向污染 Lucy |
| D9 | **引用走同步，取件走实时**：引用视图由提供方同步元数据生成；Lucy 查询引用绝不触发外部 API 调用 | 避免 Agent 重试放大为上游限流；同步任务须负责删除／撤回传播并满足撤权最大滞后 SLA |
| D10 | **源系统凭证只存在于提供方网关**，同步任务与网关共享单飞令牌续期 | 解决全量 SaaS 凭证越权问题，同时防止同步任务与多并发取件同时触发源系统登录频控封禁 |
| D11 | **标准治理配置通道与独立连接隔离**：附件与对应单据视图必须落入**独立只读连接**并仅绑定**专用 Role**；明细查询所需的 `grain` 通过标准 `schema_manifest` 校验上传通道声明，**禁止**引入与 `ktx sl validate` 冲突的薄 overlay，**禁止**生产环境通过 `docker exec` 绕过发布台写盘 | 实测表明绕过发布台写盘＋频繁全实例 `reindex force` 会破坏事务边界并制造 `STOP_ADMISSION` 停服窗；独立连接＋标准通道可把运维风险压到最低 |
| D12 | **客户端取件包迁出服务端 `skills/`＋单实例并发配额＋流式体积上限**：客户端取件包归入独立分发目录（不放仓库根 `skills/`）；Bot 专用 Agent 配置独立并发与预算上限；取件脚本改为流式读响应体并按字节上限即时中止 | 防止客户端脚本被 Lucy 服务端扫描或误发布给普通 MCP 用户；防止高频自主 Bot 在单实例下挤占普通 MCP 用户事件循环；防止无 `Content-Length` 超大文件撑爆客户端内存 |

### 1.4 为什么不在 Lucy 内做取件工具（及为何不由 Lucy 代签一次性票据）

- **不在 `mcp-proxy.ts` 新增 `lucy_read_attachment`**：① 违背「Lucy MCP 聚焦数据」的分工；② 需引入出站 HTTP、SSRF 白名单、超时与体积上限、文本分页，且没有现成文档解析依赖；③ 取件授权仍须提供方判定，Lucy 无法替代；④ SaaS 凭证若进入 Lucy 会扩大凭证面；⑤ `mcp-proxy.ts` 已逾万行，不应为冷门专项能力继续扩张维护面与回归风险。
- **不由 Lucy 查询期向网关换取一次性短期票据**：会直接违背 D1（无时效引用）、D3（Lucy 不持有提供方凭证）、D9（查询不放大外部请求）与 SC-10（Lucy 零出站）。

### 1.5 标准模式：数据穿透到原始单据附件

```mermaid
flowchart LR
  F["业务数据行<br/>（专用隔离单据视图）"] -->|"穿透键 doc_id"| D["原始单据／记录<br/>（审批单、报销单、合同、银行流水…）"]
  D -->|"两步取：doc_id 过滤"| R["附件引用视图（严格 16 列）<br/>attachment_id · 相对路径 fetch_url"]
  R -->|"独立客户端窄工具凭隔离凭证取件"| B["原件字节<br/>提供方网关"]
```

- 链上前三段都在 Lucy 独立只读连接内（普通数据查询）；最后一段在 Lucy 外（Agent 独立客户端窄工具 ⇄ 提供方网关）。
- **穿透键约束**：业务数据 source 若要支持穿透，必须把 `doc_id` 作为可读字段暴露（明细行）；聚合问数先下钻到明细行再取 `doc_id`；**多源聚合视图中，`doc_id` 必须携带来源系统命名空间前缀**（如 `maycur:<formCode>`、`oa:<workflowId>`、`srm:<billNo>`）。
- **取法裁定**：**两步取为唯一必做通用模式**（Agent 先查单据视图得到 `doc_id`，再以 `doc_id` 过滤查附件引用视图）。同连接联查受 KTX `one_to_many` fanout 守门及 Lucy 多 `scoped` source 联查约束（`row_policy_query_shape_forbidden`），本合同**不承诺**单次联查，仅在无 fanout 冲突时作为可选参考。
- **明细行级附件**：引用行带 `owner_kind`（`DOCUMENT`／`LINE`／`INVOICE`／`OTHER`）与 `owner_id`。单据级附件 `owner_id` 等于 `doc_id`。
- **后续演进（不在本条，须另立条目）**：语义层穿透关系标注与 `data-qa-instructions.md` 运行时指导变更均涉及 Lucy 运行态，不在本条范围（防幻觉指令仅落入客户端取件包）。

## 2. 附件引用最小字段合同

### 2.1 物理视图与对外暴露列集（严格 16 列，零隐藏列）

采用首选方案 B1 时，提供方发布的受控物理引用视图（示例名 `v_<主体或角色>_attachment_ref`）与 Lucy 语义层对外暴露给 `lucy_catalog`／`lucy_read_source`／`lucy_query` 的列集**完全一致，严格等于下表 16 列**（不依赖 `_exposure` 裁剪，不存在任何隐藏列）：

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| `attachment_id` | string | 是 | 对外稳定附件标识；同一附件重复同步保持不变。源系统有稳定附件编码时优先沿用；无源编码时由提供方按「`doc_id`＋来源字段＋序号（或摘要前缀）」确定性派生，**禁止仅用文件名派生**（防同单重名文件碰撞） |
| `doc_id` | string | 是 | 父单据（或原始记录）标识，即穿透键；多源聚合视图须带系统命名空间前缀（如 `maycur:<formCode>`）；与同隔离连接下单据视图的同名字段同值同义 |
| `owner_kind` | string(enum) | 是 | 附件挂载层级：`DOCUMENT`（单据级，含合同正文/签署件）、`LINE`（明细行级）、`INVOICE`（发票级）、`OTHER`（其他层级，配合 `source_category` 说明） |
| `owner_id` | string | 是 | 挂载对象标识；`DOCUMENT` 时等于 `doc_id`，`LINE`／`INVOICE`／`OTHER` 时为源系统对应对象编码 |
| `file_name` | string | 是 | 原始文件名（展示用；≤256 字节；如进入 WebUI 须做浏览器翻译防御） |
| `file_ext` | string | 是 | 小写扩展名，不含点（≤32 字节） |
| `mime_type` | string | 否 | 真实 MIME，未知为空 |
| `file_size_bytes` | integer | 否 | 字节数，未知为空 |
| `fetch_url` | string | 是 | 提供方网关的**稳定相对路径**，必须匹配 `^/[a-zA-Z0-9._:%/-]+$` 且不含 `..`、`//`、`?`、`#`、协议头（`http://`/`https://`）、签名、令牌或过期参数；路径段中若含 `:`，甲乙双方须在 T0 书面约定统一采用 `%3A` 编码或网关显式兼容裸 `:` |
| `fetch_auth` | string(enum) | 是 | 取件所需凭证类型，首期仅 `provider_bearer` |
| `is_readable` | boolean（跨库兼容 `0/1`） | 是 | 提供方判断当前能否取件（格式、体积、源可用性）；MySQL `TINYINT(1)`／SQLite `INTEGER(0/1)` 均按真值语义解析，Agent 取件工具须兼容 `true/1` 与 `false/0` |
| `unreadable_reason` | string | 否 | `is_readable=false` 时**必填**的原因码（≤64 字节），如 `TOO_LARGE`、`UNSUPPORTED_TYPE`、`SOURCE_MISSING`；`is_readable=true` 时必须为空 |
| `content_digest` | string | 否 | 原件摘要的**小写十六进制字符串**，供取件后校验；未知或源系统仅提供非标准分片 ETag 时必须置空 |
| `digest_algo` | string(enum) | 否 | `content_digest` 的算法，取值 `md5`、`sha256`；`content_digest` 非空时必填。不得将 `md5` 冒充 `sha256` |
| `source_category` | string | 否 | 附件在源单据中的归类（≤128 字节），供展示 |
| `as_of` | datetime(ISO-8601 含时区字符串) | 是 | 引用同步基准时间（含时区），供 Agent 披露新鲜度 |

### 2.2 多主体隔离策略（方案 B，彻底替代旧方案 A）

- **B1（首选，推荐用于 CEO 审批 Bot 及中小主体数场景）**：
  - 提供方在视图层直接完成主体授权过滤，为每个消费角色/主体发布独立只读视图（如 `v_ceo_docs` + `v_ceo_attachment_ref`、`v_restricted_docs` + `v_restricted_attachment_ref`），每张引用视图严格 16 列、不含任何主体隔离键列、无跨主体行展开。
  - Lucy 侧用**独立只读连接 + 独立专用 Role 表级授权**一对一绑定对应视图。**完全不需要** `row_policy` 隐藏列，也**完全不触发** `_exposure` 字段裁剪。
- **B2（备选，仅用于超多主体无法按主体建视图的场景）**：
  - 允许视图追加第 17 列非 PII 技术隔离键 `scope_key`（如不透明主体哈希，严禁含姓名/工号/邮箱），在 Lucy Role 上对单据视图与引用视图**同时强制配置 `row_access: scoped`**，并明确**不启用 `_exposure` 隐藏该列**（对外披露为 16+1 技术隔离键，接受在 `lucy_read_source` 可见但不含敏感信息）；且严禁任何 Role 对该视图配置 `row_access: all`（防越权与行翻倍）。
- **绝对禁令**：无论是 B1 还是 B2，**严禁**为隐藏列而发布 `semantic-layer/<conn>/_exposure/*.yaml` 台账。

### 2.3 禁列清单与值级扫描约束

- **禁列**（物理视图与语义层均不得出现，大小写不敏感，按含义判定而非仅按列名）：源系统裸链、预签名 URL、SaaS 令牌／密钥／Cookie／`appSecret`、附件二进制或 base64、解析文本或摘要、银行账号等敏感表单字段。
- **值级扫描约束**：任何合法字符串列（`fetch_url`、`file_name`、`source_category`、`unreadable_reason`、`owner_id`）的值均不得匹配外链或凭证特征（如 `https?://`、`Signature=`、`OSSAccessKeyId`、`X-Amz-`、`Bearer `、`eyJ`、`data:.*;base64`）。
- **`fetch_url` 路径约束**：形如 `/<域前缀>/{doc_id}/attachments/{attachment_id}`；路径中的 `doc_id` 与 `attachment_id` 必须与同行字段解码后一致（防跨单拼接；取件端仍须自行校验，不信任调用方）。

## 3. 取件与鉴权合同（提供方／Agent 侧，本条定义、夹具验证）

### 3.1 提供方网关合同

1. 取件请求必须携带提供方凭证（`Authorization: Bearer`）；缺失、无效、已吊销 → `401`。
2. 提供方以凭证绑定的主体、父单据授权与附件归属**实时**判定；他人单据、被排除类型、不存在或归属不匹配 → 统一 `404`，且**四类拒绝必须返回完全一致的静态响应体与错误码**（防枚举与响应体侧信道）。
3. 体积超限 → `413`；上游取件失败或签名刷新失败 → `502`；调用频率超限 → `429` 并带 `Retry-After`。
4. 成功响应为原文件字节流，`Content-Type` 为真实 MIME，附 `X-Content-Type-Options: nosniff`；**禁止返回跳转到外域或对象存储的 `301/302` 重定向**。
5. 提供方写取件审计：时间、调用主体、`doc_id`、`attachment_id`、结果、字节数；日志不含凭证与正文。
6. 提供方对上游 SaaS 的认证与令牌续期由网关侧统一管理；**同步任务与取件网关必须共享令牌缓存并实现单飞（single-flight）提前续期**。
7. 同步任务必须支持**删除／撤回／撤权传播**，并与业务方约定撤权同步最大滞后 SLA（推荐 ≤15 分钟）。
8. 可选扩展：提供方可另行提供文本端点（如 `.../text`），不属本条必做验收。

### 3.2 自主 Agent 侧受控取件合同（独立客户端分发包）

1. **分发边界隔离**：取件 Skill 与脚本作为**独立客户端分发包**随 Agent 侧安装，**不得**置于 Lucy 服务端 `skills/` 目录或经 Lucy MCP 暴露给普通用户。
2. **凭证隔离**：`provider_base_url` 与 `provider_bearer` 仅由取件脚本从受限环境变量或 `0600/0400` 本地配置文件读取，**严禁进入 LLM Prompt、Skill 正文、工具回显或日志**。
3. **路径强校验**：仅接收相对路径 `fetch_url`，强校验不含协议头、`..`、`//`、`?`、`#` 后再与钉选的 `provider_base_url` 拼接。
4. **禁止带凭证重定向**：HTTP 客户端关闭自动重定向（`redirect: manual`）；遇到 `3xx` 一律 fail-closed 报错。
5. **流式体积双闸 + 摘要校验 fail-closed**：先检查 `Content-Length`，读取响应流时**逐块累计字节数**，超过客户端安全上限（默认 50 MiB）立即中断流并报错（不得先整包读入内存）；`content_digest` 非空时按 `digest_algo` 计算小写 hex 比对，不一致必须丢弃文件并报错。
6. **防文件名幻觉**：Skill 指令必须明确声明——`is_readable=false`、取件失败或摘要校验失败时，**严禁根据 `file_name` 或 `source_category` 推测附件正文内容**。

## 3A. 标准契约适配边界与提供方二开边界（非规范参照）

> **产品核心原则**：Lucy 本合同旨在覆盖**绝大多数标准 API／网关**的共性能力；外部系统若存在非标接口形态，由**提供方二开向本合同对齐**，Lucy 不为单一系统破例。

### 3A.1 标准适配 vs 对方二开边界

| 维度 | 本合同原生适配的标准形态 | 非标形态（由提供方二开抹平） |
|---|---|---|
| 元数据同步与视图隔离 | 按主体/角色输出严格 16 列受控只读视图，支持定期同步与删除传播 | 附件分散在多处自定义 JSON 字段、需递归提取或异步轮询 |
| 附件标识 | 源系统提供稳定附件 ID（如 `attachmentCode`） | 无稳定 ID、或存在同单重名文件（提供方按 `doc_id`＋字段＋序号派生稳定 `attachment_id`） |
| 下载地址 | 可流式代理的下载接口或可刷新预签名链 | 链接短时效（如 7 天 OSS 预签名）、需登录态 Cookie、或异步打包下载 |
| 鉴权与限频 | 标准静态密钥或可续期 Token | 严格登录频控（如频繁登录禁用 1 小时）、多级签名、沙盒/生产异构端点 |
| 摘要校验 | 提供标准 `md5` 或 `sha256`（小写 hex） | 仅提供 OSS 分片 ETag 或无摘要（提供方置空 `content_digest`，或流式计算后回填） |

### 3A.2 公开文档参照（非规范，仅作形态参考）

- **每刻（报销／合同）**：令牌单飞续期、多字段提取、链接实时刷新归提供方网关二开，对外只暴露本合同 §2 严格 16 列视图与 §3 取件端点。
- **见知银企通 NexBank（资金流水→电子回单）**：流水键映射 `doc_id`、回单查询与同步状态映射 `as_of` 归提供方二开，模拟夹具按资金域形态构造即可验证跨业务域通用性。

## 核心流程（伪代码）

### 3.1 穿透与引用查询（Lucy 独立连接路径，零 `_exposure`）

```text
# 共享实例隔离前置：
#   - 普通业务 Role：仅授权业务连接（如 demo-biz），不可见 att-* 连接、不可见附件视图、不可见客户端取件包
#   - 专项 Bot Role：仅授权独立只读连接（如 att-approval），表级一对一绑定该主体对应的严格 16 列视图（B1）
#   - 全实例零 fieldExposure(_exposure) 台账，snapshotHasAnyTrimmed 保持 false

Agent(专项 Bot) → lucy_catalog(connectionId=att-approval) / lucy_read_source(<主体单据视图>, <主体附件引用视图>)
                  # 仅看到严格 16 列，零隐藏列、零禁列
Agent(专项 Bot) → lucy_query(connectionId=att-approval, source=<主体单据视图>, dimensions=[doc_id, ...], filters=[...])
                  # 第一跳：仅返回该主体有权访问的单据明细行，取得穿透键 doc_id
Agent(专项 Bot) → lucy_query(connectionId=att-approval, source=<主体附件引用视图>, filters=[doc_id = X])
                  # 第二跳（必做）：返回该单附件引用 16 列

每次 lucy_query：
  1. Lucy 校验 token → 专用 Role → 独立连接与表级授权（单据视图与引用视图双向隔离）
       越权 / 普通用户误触 → 返回拒绝，access_log.outcome = denied，不触达数据源
  2. 执行只读查询（无 _exposure 裁剪开销与连带副作用；明细行经标准 schema_manifest grain 放行）
  3. 返回严格 16 列结果行；全程零外部出站调用
  4. Lucy 记录问数审计（工具、source、参数摘要、结果行数）
```

### 3.2 取件（Agent 独立客户端窄工具 ⇄ 提供方网关，不经 Lucy）

```text
Agent 侧独立客户端取件脚本（不在 Lucy 服务端 skills/ 目录；凭证仅从环境或 0600 配置文件加载）：
  def fetch_attachment(provider, fetch_url, expected_digest=None, digest_algo=None):
    assert re.fullmatch(r"/[a-zA-Z0-9._:%/-]+", fetch_url)
    assert ".." not in fetch_url and "//" not in fetch_url
    base_url, token = load_pinned_provider_config(provider)   # 严禁回显到 stdout/stderr
    resp = http_get(base_url + fetch_url,
                    headers={"Authorization": f"Bearer {token}"},
                    redirect="manual")
    switch resp.status:
      200:
        if resp.content_length and resp.content_length > MAX_BYTES:
          return ERROR("TOO_LARGE: 超出客户端安全体积上限")
        bytes = read_stream_with_limit(resp.body, MAX_BYTES)  # 超限即时中止流，不先整包入内存
        if expected_digest:
          if digest_hex_lower(digest_algo, bytes) != expected_digest.lower():
            return ERROR("DIGEST_MISMATCH: 附件可能已更新或传输异常，请回源系统查看")
        path = write_temp_file_0600(bytes)
        return OK(local_path=path, mime_type=resp.headers["Content-Type"], size=len(bytes))
      3xx: return ERROR("REDIRECT_BLOCKED: 网关禁止重定向，拒绝外泄凭证")
      401: return ERROR("AUTH_FAILED: 提供方凭证无效，停止重试")
      404: return ERROR("NOT_FOUND: 未找到可访问的附件")
      413: return ERROR("TOO_LARGE: 附件过大，请回源系统查看")
      429: bounded_retry_after(resp.headers["Retry-After"])
      502: retry_once_or_error("UPSTREAM_ERROR: 附件暂不可读")
```

### 3.3 分支顺序要点

- **隔离先于执行**：普通业务 Role 与专项 Bot Role 在连接层、表级授权层、并发配额层与 Skill 分发层四重隔离；全实例禁止发布 `_exposure` 台账。
- **拒绝先于数据源**：引用查询的表级拒绝发生在触达数据源之前；单据视图与引用视图同步按主体隔离。
- **鉴权先于上游**：取件的凭证与归属校验先于任何上游请求；上游请求只来自提供方，不来自 Lucy。
- **fail-closed 边界**：`is_readable=false` 不触发取件；`3xx`、流式体积超限、摘要失配一律 fail-closed 丢弃并如实披露。

## 4. 合同与验收（SC）

| SC | 验收 |
|---|---|
| SC-01 | **严格 16 列物理视图与值级扫描**：参考提供方夹具的引用视图（方案 B1）物理列集与对外列集**严格等于 §2 的 16 列**（无隐藏列、无禁列）；四类负控视图（禁列、`content_digest` 缺 `digest_algo`、`is_readable=false` 缺 `unreadable_reason`、合法列值级夹带预签名 URL／Bearer 令牌）均被契约核对脚本判失败 |
| SC-02 | **零 `_exposure` 暴露安全与全局元数据无损**：`lucy_catalog`／`lucy_read_source` 对专项授权 Agent 暴露严格 16 列，基表禁列 `source_file_ref` 不可见且点选被拒；**全实例不发布任何 `_exposure` 台账**；普通／全库元数据工具（`dictionary_search`／`discover_data`，若已授给测试角色）不触发 `field_exposure_unavailable`；Lucy 服务端 `lucy_skill_search` 不暴露 `attachment-fetch` |
| SC-03 | **引用可查与防碰撞**：授权 Agent 经纯 MCP `lucy_query` 以 `doc_id` 过滤，返回该单全部附件引用（含 `owner_kind`／`owner_id` 及同单重名附件各自不同的 `attachment_id`），字段值与冻结真值一致，`fetch_url` 为合规相对路径 |
| SC-04 | **单据与引用双向多主体隔离**：授权角色、受限角色各自仅见其授权的**业务单据行**与**附件引用行**（方案 B1 独立主体视图＋独立 Role 绑定，不存在受限角色在单据第一跳看到他人单据的问题）；他人单据与被排除类型单据在清单与 `doc_id` 直查中均返回 0 行且不泄漏标题与文件名；越权无权 Agent 被拒且 `access_log.outcome = denied` |
| SC-05 | **取件凭证分离与窄工具防护**：独立客户端取件脚本以提供方凭证按相对 `fetch_url` 取件成功，小写 hex 摘要等于真值；Lucy MCP token 或无凭证访问网关桩均 `401`；绝对 URL、`../`、`?`、`302` 跳转外域、流式无 `Content-Length` 超限响应、字节篡改摘要失配均 fail-closed 拦截且外域探针收到 `0` 次带凭证请求；输出与日志零凭证泄漏 |
| SC-06 | **引用可见≠可取与防枚举**：撤权后即使引用短暂可见，取件返回 `404`；四类拒绝（「已撤权／不存在单据／跨单拼接／被排除类型」）返回逐字节一致的静态 `404` 响应体 |
| SC-07 | **引用无时效**：模拟上游资源签名过期后，用同一 `fetch_url` 取件仍 `200`（网关桩内部刷新），引用行 `as_of` 未变 |
| SC-08 | **可读性与失败语义**：超限附件 `is_readable=false` 且 `unreadable_reason='TOO_LARGE'`，取件返回 `413`；不支持类型、上游故障、限频分别得到对应 `unreadable_reason`、`502`、`429`（含 `Retry-After` 有界退避重试）与结构化错误 |
| SC-09 | **两段审计关联**：一次按 `doc_id` 过滤的「查引用→取件」后，Lucy `access_log` 与提供方审计可经 `doc_id`＋时间窗口关联；两边日志均不含凭证与附件正文 |
| SC-10 | **Lucy 零扩面与标准配置通道**：夹具启用前后 `tools/list` 逐项一致；所有 `lucy_query` 完毕且取件启动前，网关桩与 SaaS 桩请求计数增量严格为 `0`；全跑次无来自 Lucy 容器 IP 的请求；**配置落地全程走标准 Admin API（`connections` + `schema_manifest` validate/upload + `enabled-tables`），零 `docker exec` 旁路写盘** |
| SC-11 | **普通 MCP 用户主路径 100% 零退化（硬门禁）**：在同一隔离共享 Lucy 实例中同时挂载「普通业务连接 + 普通业务 MCP 角色（无附件权限）」与「独立附件连接 + 专用 Bot 角色」；验证接入附件配置前后，普通业务 MCP 角色的 `tools/list` 逐项不变、`lucy_catalog` 零附件表与零取件 Skill、常规业务聚合与明细 `lucy_query` 100% 成交且无 `source_ambiguity_gate` 误拦或 `field_exposure_unavailable`；同时专项 Bot 主路径成交且全程无 WebUI 依赖 |
| SC-12 | **通用性与无代码复用**：第二类模拟提供方夹具（资金域「银行流水→电子回单」，`md5` 摘要）仅通过新增独立连接、严格 16 列视图与专用角色配置完成接入，Lucy 代码零改动，SC-02／SC-03／SC-04／SC-11 同样成立 |
| SC-13 | **两步穿透链**：授权 Agent 从本主体业务单据明细行取得 `doc_id`，两步取到该单附件引用（必做）；聚合问数不带 `doc_id` 时不返回附件引用行字段；他人单据的 `doc_id` 穿透返回 0 行（单据视图与引用视图均 0 行） |
| SC-14 | **自主 Agent 端到端实测（Claude Code／OpenClaw／Hermes 等价）**：真实自主 Agent 通过 Lucy MCP 查单据并两步穿透到附件引用，调用独立客户端取件包下载模拟 PDF 并准确回答冻结事实；遇到 `is_readable=false`（`TOO_LARGE`）附件如实披露原因且不凭文件名推测正文；对话与工具日志不含 `provider_bearer` |

## 5. 对乙方 `交付详细设计_V1.0` 的修订清单

> 以下为本合同对乙方设计包的修订建议，需甲乙双方确认后回写乙方文档；外部系统若与本合同存在差异，按 §3A 原则由乙方二开对齐。

| 位置 | 现状 | 修订 |
|---|---|---|
| 03 §3.1 路线 A（`read_attachment` MCP 工具转发 REST） | 假设 Lucy 可挂自定义 HTTP 工具 | **不做**：Lucy 不原生支持 HTTP 接口，也不新增取件工具（§1.4） |
| 03 §3.2 路线 B（受控视图） | 备选降级 | **升为主路线**；改为 Agent 经独立客户端窄工具凭相对 `fetch_url` 直连网关 |
| 03 §3.3 PoC 清单 | 以工具转发为前提 | 改为：独立连接接入、严格 16 列视图与值级禁列扫描、普通 MCP 用户零退化回归、受控取件与凭证分离、两段审计关联、两步穿透链 |
| 01／03 `v_ceo_allowed_attachments` | 列集未定 | 按 §2 冻结**严格 16 列**（方案 B1：单主体/按角色独立只读视图，不含隐藏列，不含 `source_file_ref` 等禁列；单据视图同样按主体过滤；多源 `doc_id` 加系统前缀且与单据视图同值） |
| 02 `attachment_ref.source_file_ref` | 存 OSS 预签名或 OA 文件 ID | 保留在基表，**不进视图**，不进语义层 |
| 02 附件元数据 | 记录文件名、扩展名、大小、签名过期时间 | 补充 `owner_kind`／`owner_id`、`content_digest`（小写 hex）／`digest_algo`；补齐删除／撤回传播；同单重名文件防 `attachment_id` 碰撞 |
| 03 §2.3 取件端点 | 已有受控流式读取 | 沿用流式读取（禁 302 跳转外链）；补统一静态 `404` 响应体、`429`＋`Retry-After`、共享单飞令牌续期、审计字段 `doc_id`＋`attachment_id`、冻结 `:` 路径编码规则 |
| 00 §2.2 Out-of-Scope | 文本提取由「下游 Bot 侧按需承接」 | 明确：OpenClaw／Hermes 等自主 Agent 本地解析原件，首期不强制提供方做文本端点 |
| 00 RACI | 含「Lucy MCP PoC 与工具挂载」 | 改为「Lucy 独立数据源接入与配置」，去掉工具挂载 |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条为数据合同与配置型分工，不新增 WebUI 页面、导航或前端行为，非 WebUI，默认不做浏览器测试。
- 不改变：WebUI 所有页面、导航、表单、按钮、Toast、Drawer、Modal 及既有前端 API 响应结构；Lucy MCP 工具表与既有工具语义；普通 MCP 用户的 `lucy_catalog`、业务查询与服务端受治理 Skill 列表。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- **附件引用（Attachment Reference）**：受治理数据中描述一个附件「是什么、在哪取」的一行记录，不含附件内容；不得写成「附件内容」「附件正文」。
- **穿透键（Drill-through Key，`doc_id`）**：把业务数据行连到原始单据及其附件引用的稳定标识；多源场景带系统命名空间前缀。
- **取件路径（`fetch_url`）**：提供方网关上稳定、无凭证、无时效的相对路径；区别于源系统裸链与预签名链接。
- **数据提供方（Provider）**：发布严格 16 列受控只读视图并负责取件授权、源系统凭证与审计的外部系统或团队；非标接口由其二开向本合同对齐；不是 Lucy 的组成部分。
- **取件凭证（Provider Credential）**：访问提供方取件端点所需的凭证，独立于 Lucy MCP token，也不是源系统凭证；在自主 Agent 侧仅由独立分发的受控取件工具隔离持有。

以上术语在首次产生用户可见文案前须同步补录至 `webui/docs/00-product-terminology-standard.md`；本条当前不新增用户可见文案。`fetch_url`、`attachment_id`、`doc_id`、`provider_bearer` 等技术标识如进入 WebUI，须带 `translate="no"` 与 `notranslate`。

## 6. 开放问题（须在重新申请放行前确认）

| # | 问题 | 当前状态 / 影响 |
|---|---|---|
| Q1 | 专项客户交付形态：是**独立 Lucy 实例**部署审批 Bot，还是与普通问数用户**共享同一 Lucy 实例** | **架构放行必答**：独立实例可物理隔绝全部资源争用与 `reindex` 窗口；若必须共享实例，须落实 §0.2 四重红线并通过共享栈 `ATT-11` 零退化门禁 |
| Q2 | 多主体隔离方案确认：采用 **B1（提供方按主体/角色发布独立 16 列视图，零 RLS 隐藏列、零 `_exposure`）** 是否满足目标客户主体数量 | **架构放行必答**：决定是否彻底无须碰 `row_policy` 隐藏列与 `P1-26` |
| Q3 | 真实联调时取件网关是否对 Agent 网络可达，凭证如何签发与轮换，`fetch_url` 中 `doc_id` 含 `:` 时是否统一编码为 `%3A` | 影响真实联调臂（T6），不阻塞本地模拟验证 |
| Q4 | 2026-12-06 已入库的隔离测试夹具与 `skills/attachment-fetch/` 的处置：后续获授权改造时是否将 `skills/attachment-fetch/` 迁入 `examples/attachment-ref-demo/client-skill/` | **待委托人拍板**：迁出可彻底消除服务端 `skills/` 混放与 `p1-skills-smoke` warning |
| Q5 | 审批 Bot 共享实例时的并发上限与问询预算档位建议值 | 共享实例部署时需在 Role/Agent 层固化配额，防挤占普通 MCP 用户 |
| Q6 | 见知银企通／每刻真实接口路径差异 | 非阻塞参考项（归提供方二开对齐本合同） |
| Q7 | 「数据穿透到原始单据附件」是否作为后续独立可选扩展包，而非通用主线功能 | 决定后续演进定位；当前保持冷门专项、不入 `0.40.0` 核心分母 |
