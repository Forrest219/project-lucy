# 系统使用与运维手册

| 项 | 内容 |
| --- | --- |
| 文档类型 | System Handbook |
| 适用对象 | 使用者、管理员、运维人员、接入 Agent 的协作者、开发者 |
| 事实来源 | `webui/server/`、`webui/src/`、`semantic-layer/`、`webui/config/`、`ktx.yaml.example`、`webui/docs/`（全量 Spec 与 Plan） |
| 当前日期 | 2026-12-28 |
| 文档基线（请勿手改） | 详见 §0.0 文档基线 |

### 0.0 文档基线（自动同步）

本表由 `npm run lint:handbook-baseline` 校验；任一格被手改、与事实源（该值的权威来源）不一致即 fail。

| 字段 | 当前值 | 来源 |
| --- | --- | --- |
| 产品版本（`VERSION`） | 0.45.0 | `VERSION` |
| 产品版本标签 | 0.45.0 | `webui/src/lib/lucyVersion.ts` FALLBACK |
| Helm `appVersion` | 0.45.0 | `deploy/k8s/helm/lucy/Chart.yaml` `appVersion` |
| 捆绑 KTX 版本 | 0.16.0 | `Dockerfile` `LUCY_BUNDLED_KTX_VERSION` |
| 上次手册审计 | 2026-12-28 | 人工维护；下次审计由治理 PR 触发 |
| 版本号规则 | `0.45.x`（同一版本线按数值递增，见 `docs/governance/version-matrix.md` §1.1） | `docs/governance/version-matrix.md` |

> **不要**手改本表。改完事实源后跑 `npm run lint:handbook-baseline`；脚本会因更新而失败时，按报错提示同步本表，再跑一次。

### 0.4 版本号说明

2026-10-24 产品版本先从 `2.0.0` 更正为 `0.2.0`，随后因 `0.2.0 < 0.17.0` 再次更正为 `0.20.0`。该次更正后的客户标签是 `v0.20.0`，捆绑 KTX 为 `0.16.0`，当时 Helm Chart 包版本为 `0.2.7`。

2026-11-01 起产品版本曾对齐为 `0.25.0`（分支 `lucy-v0.25`）。annotated tag `v0.25.0` 已落地；证据与交付边界见 `docs/releases/v0.25.0.json`（该版无客户交付包／`productionReady`）。`lucy-v0.25` / `v0.25.0` 现在只接 hotfix。

2026-11-07 起产品版本曾对齐为 `0.30.0`（分支 `lucy-v0.30`）。annotated tag `v0.30.0` 已落地（scoped Git；无客户交付包）；证据见 `docs/releases/v0.30.0.json`。`lucy-v0.30` / `v0.30.0` 现在只接 hotfix。

2026-11-24 起产品版本曾对齐为 `0.35.0`（分支 `lucy-v0.35`）。annotated tag `v0.35.0` 已落地（scoped Git；无客户交付包）；证据见 `docs/releases/v0.35.0.json`。`lucy-v0.35` / `v0.35.0` 现在只接 hotfix。

2026-12-03 起产品版本曾对齐为 `0.40.0`（分支 `lucy-v0.40`）。annotated tag `v0.40.0` 已落地（scoped Git；客户包 `20261208-r1`，`productionReady=false`）；证据见 `docs/releases/v0.40.0.json`。`lucy-v0.40` / `v0.40.0` 现在只接 hotfix。

2026-12-08 起产品版本曾对齐为 **`0.41.1`**（分支 `lucy-v0.41`）。本次补丁基于已发布 `v0.41.0`；`v0.41.1` 的发布事实以版本台账为准。

主干 `main` 的开发版本为 **`0.45.0`**。界面显示 `0.45.0`，捆绑 KTX 为 `0.16.0`，Helm Chart 包版本为 `0.2.10`（`appVersion` 为 `0.45.0`，存活探针 `/api/livez`，启动与就绪探针 `/api/readyz`）。0.42 的维护入口为 `release/0.42`。Latest 以 GitHub Release 为准。

**更正原因**：`2.0.0` 是与 Helm Chart 版本线容易混淆的错误切线；`0.2.0` 又错误地低于历史 `0.17.0`。`0.20.0` 恢复当时 `0.x` 版本线的数值顺序：`0.20.0 > 0.17.0 > 0.2.0`。`v2.0.0` 是已废止的历史切线，不作为当前版本线的承接基准。现行顺序是 `0.45.0 > 0.44.2 > 0.44.1 > 0.44.0 > 0.43.0 > 0.42.3 > 0.42.2 > 0.42.1 > 0.42.0 > 0.41.1 > 0.41.0 > 0.40.0 > 0.35.0 > 0.30.0 > 0.25.0 > 0.20.0 > 0.17.0 > 0.2.0`。

**版本号规则**（详见 `docs/governance/version-matrix.md`）：产品版本按产品线确定，部署制品各自编号，互不推导。

| 身份 | 何时改变 | 当前 |
| --- | --- | --- |
| 产品版本（`VERSION`） | 产品线换代 | `0.45.0`（主干 `main`，开发中） |
| Helm Chart 包版本 | 安装行为变化 | `0.2.10`。探针改挂 `/api/livez` 与 `/api/readyz`；产品版本是 `0.45.0` |
| 捆绑 KTX | 运行时升级 | `0.16.0` |
| 客户镜像 tag / 交付包修订号 | 真正构建或交付时才有 | `0.45.0` 尚无交付包。形式是 `customer-amd64-<产品版本>-<日期>-<提交>` |
| 补丁段 | 对应维护线发补丁时递增 | 主干开发版为 `0.45.0` |

> **同一产品版本线必须按数值递增。** 不得通过降低版本号表示最新发布。构建提交用于识别具体构建及其与 `main` 的关系，是对产品版本的补充，不能用来允许版本号倒退。

**客户镜像 tag 形式**：`customer-amd64-0.45.0-YYYYMMDD-<gitSha>`。

登录后，侧栏左下角只保留一个账户入口；点击可查看完整账户信息、打开「系统手册」或「退出登录」。开放模式或未登录时仍可直接打开系统手册。产品版本、构建提交和随包 KTX 版本常驻在「系统设置 / 版本信息」（`/admin/version`）。产品版本显示为纯数字 `X.Y.Z`，不带 `v` 前缀。构建提交的可见文本是前 12 位；复制内容或 `/api/health` 的 `gitSha` 才是完整 40 位。这不是产品版本，也不能在 Helm 或 `LUCY_VERSION` 里手改；构建时没有写入则显示 `unknown`。工作区脏状态不在客户可见页面展示。对照客户正在跑的 `main` 提交时看这一页的构建提交，而不是只看产品版本号。

日常 Docker 构建在数字旁显示 `Preview`。看到「阶段未记录」时，请结合构建提交和运维留存的镜像摘要核对来源。看到「版本信息不一致」时，请先刷新，再请运维比对实际容器和安装记录。两种提示均不能证明已经正式发布。安装后不会随开发计划自动换号，需要用目标提交重建并替换实例。

本次版本更正**不**涉及的事项：

- `webui/package.json` 的 `version`（npm 包版本）保持 `1.0.0`，与包无关。
- Helm Chart `version` 在那次更正时是 `0.2.7`；图表包版本与 `appVersion` 分开。当前 Chart 包版本是 `0.2.10`。
- `@kaelio/ktx` 仍为 `0.16.0`；本次未升级运行时。
- 已发布的 `v2.0.0`、`v0.2.0` 标签与 GitHub Release 均作为历史事实保留，不删除、不移动。

## 0. 常见问题速查

本节是按用户问题组织的快速入口。每条答案给下一步判断；完整操作以正文章节为准。
常见问题按三种角色分组：开发者 / 管理员 / 接入协作者。
第 6 章 FAQ 与排障指南 是配套的深入排查。

### 0.1 面向开发者

| 问题 | 快速答案 | 详见 |
| --- | --- | --- |
| 我在哪里新建数据库连接？ | `WebUI` 不新建物理连接；先在 `ktx.yaml` 和 secret 文件声明连接，再回 `WebUI` 管理已声明连接。 | [3.2 数据接入 · 连接 / Schema / 表范围](#data-access-connections)、[WebUI 与 ktx.yaml 的职责边界](#database-connection-boundary) |
| 数据库密码应该放在哪里？ | 用 `file:`、`env:` 或 `Docker` secrets；不要把明文密码写进 `ktx.yaml`、文档、`commit message` 或聊天记录。 | [连接形态与配置字段](#database-connection-shapes)、[5.2 ktx.yaml](#ktx-yaml) |
| 点了刷新本地目录，刷新后的表在哪里看？ | `/connections` 看 reload 状态，`/connections/enabled-tables` 看可纳入启用表范围的表，`/catalog` 语义资产页看已进入语义建模的表。 | [刷新本地目录](#catalog-reload) |
| 连接概览上的「已发现表数」是什么？ | 统计本地 Schema Manifest 已读到的表，不是远端物理库实时表数；与「已启用表数」（`enabled_tables`）对照看。 | [连接概览指标说明](#connection-overview-metrics) |
| 为什么提示「未发现本地 manifest」？ | `ktx.yaml` 声明了 `Schema` 或启用表范围，但本地 `semantic-layer/<conn>/_schema/<schema>.yaml` 缺失或未包含目标表。 | [6.1 为什么提示「未发现本地 manifest」？](#manifest) |
| `YAML` 改完后为什么 `Agent` 仍然搜不到新口径？ | `WebUI` 读文件即可看到；`KTX` / `MCP` 检索需要 `ktx admin reindex`，并且还要用 `sl read` 确认 `overlay` 已合并到目标 `source`。 | [6.3 配置文件改动后什么时候生效？](#config-change-effective-timeline)、[3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist) |
| 我应该改 `manifest` 还是 `overlay`？ | 物理表结构和物理列描述在 `manifest`；`grain`、`measures`、`segments`、派生列和业务补丁在 `overlay`。 | [3.3 业务上下文 · 语义层](#semantic-layer)、[3.7.1 YAML 类型总览](#yaml-type-overview) |
| 新增指标怎样才算可以交付？ | 不能只看 `reindex` 或单个 `sl validate`；必须通过静态检查、`sl read`、真实 query、`MCP smoke` 和最终 `GO / NO-GO` 门槛。 | [3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist) |
| 可以用编码代理自动生成语义 / Wiki / 评测用例吗？ | 可以。用**配置作者 Skills**（Claude Code / Codex / Cursor）生成产物；生成后仍须过全包发布前检查与 [3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist)。这不是 MCP 问答运行时 Skill。 | [配置作者 Skills](#config-author-skills) |
| 如何用 Python／Java 程序化查数？ | 走 MCP HTTP + Agent Bearer。系统间任务把 Agent 标成 `workloadClass=integration` 再发 Token。 | [4.6 用 Python／Java 程序化查数](#mcp-python-java-integration) |
| 支持哪些数据库？哪些是已验证支持？ | 以 [数据库支持矩阵](#database-support-matrix) 为准：MySQL、PostgreSQL、SQL Server、ClickHouse、DuckDB、SQLite 为 `verified`；StarRocks／Doris 为 `gated`；Oracle 为 `roadmap`，Athena 为 `experimental`。 | [3.2 数据库类型与只读账号](#database-support-matrix) · [数据库支持矩阵](governance/database-support-matrix.md) |
| `lucy_query` 报 `No join path`？ | 跨 source 查询需要 Manifest/overlay 声明 `joins` + `relationship`，并完成索引重建；有物理外键不等于语义层已连通。 | [6.10 `lucy_query` 报 No join path / 跨表失败](#lucy-query-no-join-path)、[grain、join 与 fanout](#semantic-grain-fanout) |
| 查询被 fanout / Aggregate locality 拒绝？ | measure 源与 filter/dimension 路径不能靠 `one_to_many` 扇出聚合；换 measure 源、改维度，或拆成多步半连接式查询。 | [6.11 fanout / Aggregate locality 拒绝查询](#lucy-query-fanout-locality) |
| 评测用例和运行历史在哪里？ | 在 `/eval/cases` 维护套件，用离线跑批生成结果，再上传到 `/eval/runs`。通过率和没答出来的计数在 `/eval/monitor`。 | [3.6 质量评测](#quality-evaluation) |
| `/catalog` 的「语义状态」和 `/connections/enabled-tables` 的「状态」有什么关系？ | 共用 `GET /api/sources` 的 `completion`。`/catalog` 展示四态完成度；启用表范围页先看 `enabled_tables`，再把非 `done` 收成「已启用，待补语义」。 | [语义状态与启用表范围状态](#semantic-status-and-enabled-status)、[系统概览待处理事项](#overview-action-required) |
| `/overview`「待处理事项」里「N 张表待补语义」怎么算？ | 按表计数：只统计已进入启用表范围（`enabled_tables`）且出现在本地 `Manifest` 的表。`N` = 这些表中 `completion !== done` 的数量；未启用的 `Manifest` 表不计入。`done` 需同时有表描述、`grain`、主键、全部非 `hidden` 列描述和至少一个 `measure`。 | [系统概览待处理事项](#overview-action-required)、[3.3 业务上下文 · 语义层](#semantic-layer) |
| 「待处理事项」其它条目分别统计什么？ | 只保留三类：待补语义、待发布文件、近 30 天无评测。待发布看 `/api/diff` 文件数；无评测看是否已有评测运行记录。计数为 0 不展示。近 7 天 `ACL` 拒绝不在首页展示，到 `/admin/audit` 或调用监控查看。 | [系统概览待处理事项](#overview-action-required) |

### 0.2 面向管理员

| 问题 | 快速答案 | 详见 |
| --- | --- | --- |
| Lucy 权限整体怎么讲？站点角色 vs 授权角色有何不同？ | 站点角色管登录与高危发权（所有者／运维）；授权角色管 Agent 能问哪些数、能否写配置。先读「站点角色 vs 授权角色」，再配 Role／Agent／Token。 | [站点角色 vs 授权角色](#site-role-vs-access-role)、[Lucy 权限管理体系总览](#permission-management-overview)、[权限管理常见问题（10 问）](#permission-management-faq-10) |
| 所有者、运维、普通问数用户分别怎么开通权限？ | 按四个典型场景查看能做什么、不能做什么、谁负责创建，以及控制台操作步骤。 | [场景速查：四类用户如何配置权限](#role-agent-token-scenarios) |
| 运维 MCP 既要问数又要改配置，要配几枚 Token？ | **现行过渡期：一枚 Token（单钥）**即可（须所有者写入相应授权）。双钥是远期目标，现在不要求两条 MCP。 | [权限管理常见问题（10 问）](#permission-management-faq-10)、[Lucy 权限管理体系总览](#permission-management-overview) |
| 平台探索（全库只读）谁能发给业务负责人？ | 仅**所有者**可创建／绑定／签发；运维不可自行提交宽包。负责人不必升为所有者。 | [Lucy 权限管理体系总览](#permission-management-overview)、[权限管理常见问题（10 问）](#permission-management-faq-10) |
| 什么时候该建角色，什么时候该建 `Agent` / `Token`？ | 角色 = 可复用的权限边界；`Agent` = 要对审计负责的人/机器人；`Token` = 某台设备或某个客户端的接入凭证。先角色、再 `Agent`、最后签发 `Token`。 | [什么时候配置角色、Agent 和 Token](#admin-role-agent-token-guide) |
| 新建角色该勾哪些 `MCP` 工具？ | **新建默认 = 业务问答**（查数 + Wiki / Skill）。可收窄为「只读问答」；建模加 `sl_validate`；控制面 `lucy_ops_*` 走 `allow.ops`，不进普通问数勾选。 | [角色工具勾选速查](#role-tool-grant-matrix) |
| 同一人多台电脑要建几个 `Agent`？ | **一个** `Agent`，按设备或客户端各发一个 `Token`。只有权限边界不同时才拆成多个 `Agent`。 | [什么时候配置角色、Agent 和 Token](#admin-role-agent-token-guide) |
| 想用脚本 / 运维 Agent 开通 `Agent`、签发 `Token`，不要反解前端？ | 先拉公开 `GET /api/openapi.json`；再用管理员 Cookie 会话调 Admin API。没有 scoped Admin Bearer。 | [用 Admin API 脚本开通（Agent／Token）](#admin-api-script-provisioning) |
| `Agent` 返回 `Access denied` 时先查哪里？ | 先看客户端里的 `decision_reason`，再打开 `/admin/audit` 或查 `/api/admin/audit?outcome=denied`，对照 `role` 的连接、表和工具授权。 | [6.2 JSON-RPC `Access denied` / `decision_reason` 怎么查？](#json-rpc-access-denied-decision-reason)、[3.5 访问治理 · 角色 / Agent / Token](#access-governance) |
| `expires_at` 到期后 `token` 会自动失效吗？ | 会。`MCP` Proxy 在鉴权时校验 `expires_at`（不再只是 `metadata`）；到期或不可解析的值一律视为未授权（401）。要提前下线可在 `Admin` 撤销 `token`；到期后仍建议撤销，避免配置残留。 | [3.5 访问治理 · 角色 / Agent / Token](#access-governance)、[6.5 MCP 返回 401](#mcp-401) |
| 问询记录和调用流水都能导出吗？ | 可以。`/admin/audit` 的「导出问询记录」是一问一行，「导出调用流水」是一调用一行；两者通过「问询 ID」关联。 | [问询记录与调用流水怎么选、怎么导出](#admin-audit-turns-vs-calls) |
| 调用流水里的「生成 SQL」从哪来？ | `lucy_query` 经语义层编译后的 SQL；热库字段 `generated_sql` 明文保存，调用流水列表与 CSV 可直接 review。不存 deny 路径的 raw `sql`/`query` 攻击载荷。 | [审计热库与冷库（SQL 留存边界）](#admin-audit-hot-cold-store)、[3.5 访问治理 · 角色 / Agent / Token](#access-governance) |
| 新连接什么时候对 `Agent` 可见？ | `ktx.yaml`、`manifest` / `overlay`、启用表范围、`KTX reindex`、`access.yaml` `role` / `ACL` 都就绪后才可见。 | [Agent 可见性与 ACL 同步](#database-connection-acl-sync)、[新增数据库连接（运维 Runbook）](#database-connection-operations-runbook) |
| 问询 ID 是什么？为什么不是原始 `turn_id`？ | 问询 ID 是审计库分配的**递增流水号**（纯数字），稳定可排序、可对外引用；原始 `turn_id` 作为次要信息保留。关键框里纯数字按流水号解析，也能接受事件 `ID` 或 `turn_id`。 | [问询种类与访问等级（审计面口径）](#audit-inquiry-kind-and-access-grade) |
| 访问日志里的「问询种类」和「访问等级」怎么分？ | 问询种类分真实问询 / 未上报问询 / 会话访问，**默认档排除会话访问**；访问等级按工具名互斥归类（协议握手 / 浏览目录 / 读上下文 / 标记问询 / 取事实 / 控制面 / 未归类）。访问日志与访问关系图共用同一套口径。 | [问询种类与访问等级（审计面口径）](#audit-inquiry-kind-and-access-grade) |

### 0.3 面向接入协作者

| 问题 | 快速答案 | 详见 |
| --- | --- | --- |
| `MCP` 返回 401 是什么原因？ | 通常是未带 `Bearer` `token`、`token` hash 不匹配、`token` 已撤销、`expires_at` 已到期、环境变量未展开或进程读取了另一份 `access` 配置。 | [6.5 MCP 返回 401](#mcp-401) |
| Lucy 整体架构是什么样的？ | 先看两张产品架构图：一张是控制面/运行时总览，一张是摄取流与服务流。WebUI 内打开 `/help?section=product-architecture-diagrams`，或点开下方全屏图。 | [1.6 产品架构图（摄取与服务）](#product-architecture-diagrams) |
| 一次问询如何经过意图识别、权限检查、SQL 生成和结果回传？ | Agent 选择工具并构造语义参数；Lucy 检查授权与约束；KTX 编译 SQL 并由对应执行路径取数，结果返回 Agent 组织答案。 | [1.7 MCP 技术答疑](#mcp-technical-faq) |
| 本地开发应该访问哪个端口？ | 页面端口以启动日志为准；常见开发入口是 `Vite 5173`，`API 5174`，`Lucy MCP Proxy 7879`。`Docker` / demo 宿主端口可能是 `55176` 等映射端口。 | [2.2 本地启动](#local-startup)、[4.1 接入地址](#mcp-endpoint) |
| 为什么 Visible Scope 没有我刚启用的表？ | 检查 `enabled_tables`、`role` 的 `tableSelectors`、以及是否**新开** MCP session；扩权后旧 session 不会自动刷新 Scope。 | [Agent 可见性与 ACL 同步](#database-connection-acl-sync)、[6.2 JSON-RPC `Access denied` / `decision_reason` 怎么查？](#json-rpc-access-denied-decision-reason) |
| `order_by` 为什么没按我想的降序？ | 结构化参数请用 `direction: desc|asc`；仅写 `dir` 可能被忽略，导致默认升序。 | [6.12 `order_by` 排序无效或排反](#lucy-query-order-by) |
| 怎么向 Lucy 提好问题？ | 先说清时间范围、指标、维度与判断目标，并要求附上官方指标名、数据基准截止时间和是否走字典外探索。 | [7. 更好提问与常见任务](#asking-better) |
| Lucy 的术语（语义层、Measure、Pack、权限角色等）在哪里查？ | 统一见术语表；与产品术语标准一致，不混用旧称。 | [8. 术语表](#glossary) |

## 1. 系统概述与架构拓扑

### 1.1 Lucy 是什么

本系统是基于 KTX 的本地语义补充工作台与 MCP 访问治理代理。它把数据库连接、静态语义层 YAML、业务 Wiki、评测用例和访问权限配置编译成 Agent 可用、可审计、可回归的数据服务。

Lucy 的两个核心身份：

| 身份 | 面向对象 | 核心职责 |
| --- | --- | --- |
| 本地语义补充工作台 | 数据/业务维护者 | 维护表描述、字段语义、grain、measures、segments、joins、Wiki、评测用例 |
| MCP 访问治理代理 | Codex、Hermes、Claude Code 等 Agent | Bearer token 鉴权、工具/表级 ACL、审计日志、runtime instructions 注入 |

用一句话概括：Lucy 是面向 Agent 的企业上下文编译器（context compiler）与受治理 MCP 运行时（governed MCP runtime）。它不直接替用户回答业务问题，而是在数据被 Agent 消费前，把数据库、语义层、业务知识、评测与权限编译成可授权、可审计、可回归的 MCP 数据服务。

**为什么需要 Lucy**

企业不敢把数据直接开放给 Agent，通常不是缺模型，而是缺上下文编译层与受治理运行时：

| 根因 | 典型表现 | Lucy 的处理 |
| --- | --- | --- |
| 口径幻觉 | 字段成百上千，Agent 把业务问题映射到错误字段或错误计算方式 | 用语义层、指标清单与 `data_schema_get` 明确字段、指标与口径 |
| 静默漂移 | Schema、语义定义或底层数据变化后，结果看似正常但已经偏离业务口径 | 用语义发布、版本化与质量评测区分数据漂移、Schema 漂移与逻辑回归 |
| 分析主权流失 | 缺少企业自己的 Wiki、Skill 与分析路径，Agent 只能用通用推理代替领域判断 | 用业务 Wiki、业务 Skill、上下文资产与受控工具面固化企业判断 |

**适用边界**：Lucy 不替代数据库或 BI，不开放写库或跨源联邦 Join，也不把 `KTX_INTERNAL_TOKEN` 或原始 SQL 执行权交给外部 Agent。Agent 负责提问与组织答案；口径、权限与来源注脚由 Lucy 侧治理。

### 1.2 架构拓扑

```diagram:lucy-architecture
浏览器 / WebUI 用户
  │
  │ http://127.0.0.1:5173  (dev Vite，/api 代理到 5174)
  ▼
React WebUI
  │
  │ REST /api
  ▼
Fastify WebUI API :5174
  ├─ 读取/写入 ktx.yaml、semantic-layer/、wiki/、evals/、.ktx-ui/
  ├─ 调用 ktx CLI 做 connection test / sl validate
  └─ 同进程启动 Lucy MCP Proxy :7879

Agent 客户端
  │
  │ POST <LUCY_PUBLIC_MCP_URL>
  │ Authorization: Bearer <agent-token>
  ▼
Lucy MCP Auth Proxy :7879
  ├─ 读取 webui/config/access.yaml 做身份与 ACL 裁决
  ├─ 写 .ktx-ui/audit.sqlite 访问审计
  ├─ 注入 webui/config/data-qa-instructions.md runtime instructions
  └─ 转发允许的请求到 KTX MCP upstream :7878

KTX CLI / MCP daemon
  ├─ ktx.yaml
  ├─ semantic-layer/<connection>/_schema/*.yaml      # manifest
  ├─ semantic-layer/<connection>/<source>.yaml       # overlay
  └─ wiki/**/*.md
```

端口说明：

| 场景 | 默认端口 | 说明 |
| --- | --- | --- |
| Vite dev UI | `5173` | `webui/vite.config.ts`；开发访问页面用它 |
| Fastify API / 静态 WebUI | `5174` | `LUCY_WEBUI_PORT` 可覆盖 |
| KTX MCP upstream | `7878` | 仅作为 Lucy Proxy 上游，不建议外部 Agent 直连 |
| Lucy MCP Proxy | `7879` | 内部监听端口；Agent 正式接入地址以 `LUCY_PUBLIC_MCP_URL` / WebUI 展示值为准 |
| Docker/demo 宿主端口 | 可能是 `5174`、`55176`、`55177` 等 | 以 compose 环境变量和启动日志为准 |

### 1.3 核心原则

| 原则 | 含义 | 落点 |
| --- | --- | --- |
| Zero AI Dependency 数据管道 | 数据库接入、语义资产、启用表范围、静态 Catalog 刷新不依赖 LLM、embedding 或 enrichment | `POST /api/catalog/reload` 只读本地 YAML |
| 文件系统为 SSOT | WebUI 是编辑器，不是业务事实数据库 | `ktx.yaml`、`semantic-layer/`、`wiki/`、`evals/`、`webui/config/access.yaml` |
| DryRun + Diff 预览落盘 | 写类操作默认预览，必须显式 `dryRun:false` 才写入 | 表编辑、Wiki、Agent/Role、Token、启用表范围、schema 添加 |
| 安全边界集中 | 所有写入走 `webui/server/fs-safe.ts` | 允许目录、禁止目录、路径穿越、symlink 逃逸 |
| 运行时指导与开发规则分离 | 数据问答 rules 由 Proxy initialize 注入；开发规则在 `AGENTS.md` / `docs/governance/DEVELOPMENT.md` | 禁止把数据问答规则正文写回 `CLAUDE.md` |

### 1.4 目录与事实源地图

> 本手册中的「事实源」指某项配置或信息的权威来源文件（single source of truth）。改动事实源后，其余文档与配置需同步更新。

| 路径 | 角色 | 谁维护 |
| --- | --- | --- |
| `ktx.yaml` | KTX 项目配置、连接、`enabled_tables` | 运维/管理员 |
| `ktx.yaml.example` | 脱敏模板 | 开发者 |
| `semantic-layer/<conn>/_schema/*.yaml` | KTX scan/import 生成的物理表 manifest | KTX 生成，通常不手改 |
| `semantic-layer/<conn>/<source>.yaml` | 人工维护 overlay：grain、measures、segments、派生列、业务扩展 | 数据/语义维护者 |
| `wiki/**/*.md` | 业务文档和口径说明 | 业务/数据维护者 |
| `evals/<domain>/eval/*-eval-cases.yaml` | Agent 质量评测用例 | 测试/数据维护者 |
| `webui/config/access.yaml` | Role、Agent、Token hash、默认 deny/known tools | 管理员 |
| `webui/config/data-qa-instructions.md` | MCP initialize 注入的数据问答运行时指导 | 平台维护者 |
| `.ktx-ui/audit.sqlite`（或 `LUCY_AUDIT_DB`） | MCP 访问审计热库：撤销 token、权限快照、问题簇、`generated_sql`（编译结果明文）、`query_hash` / 脱敏 preview；不存 raw query 攻击载荷 / 结果行 / Token 明文 | 系统生成 |
| `.ktx-ui/audit-cold/query-artifacts/`（或 `LUCY_AUDIT_COLD_DIR`） | 查询原文加密冷存（Spec 124 legacy，可选；运维主路径为热库 `generated_sql`） | 系统生成 |
| `.ktx-ui/catalog-reloads.json` | 最近静态 Catalog reload 记录 | 系统生成 |
| `.ktx-ui/eval/runs.sqlite`（或 `LUCY_EVAL_DB`） | 评测运行历史 | 系统生成 |

### 1.5 WebUI 入口速查（运行状态侧栏地图）

本节是侧栏可见入口的镜像视图。
事实源唯一为 `webui/src/app/navigation.ts` 的 `navGroups`（Spec 143 起不再使用置顶 `topLevelEntry` 渲染）。
`webui/docs/06-navigation-ia.md` §3 与代码对齐；架构调整时请先改 `navigation.ts`，再同步 §1.5 表格。

| 分组 | 二级菜单 | 路径 | 一句话用途 |
| --- | --- | --- | --- |
| 运行状态 | 系统概览 | `/overview` | 确认系统可用，处理当前待办。 |
| 运行状态 | 调用监控 | `/ops/calls` | 准实时查看 MCP 工具调用量、成败与请求时效。 |
| 运行状态 | 使用概况 | `/admin/usage` | 查看 Agent、Token、数据表的活跃率，以及 WebUI 页面访问情况。 |
| 运行状态 | 运维步骤 | `/admin/ops-steps` | 按操作号查看进行中、已结束的运维步骤及写入降级。 |
| 数据接入 | 连接概览 | `/connections` | 管理数据库连接、`Schema` 与 `Schema Manifest`，并查看连通性和本地目录同步状态。 |
| 数据接入 | 启用表范围 | `/connections/enabled-tables` | 配置各连接进入语义层的表范围，并审阅保存前变更。 |
| 业务上下文 | 语义资产 | `/catalog` | 管理表、字段、指标、分群与关联等结构化语义资产。 |
| 业务上下文 | 业务 Wiki | `/wiki` | 管理业务口径、指标说明与分析指引等业务文档。 |
| 业务上下文 | 业务 Skill | `/skills` | 查看受治理的业务 `Skill` 资产及其发布状态与角色授权。 |
| 业务上下文 | 指标清单 | `/metrics` | 管理业务指标定义、计算口径、数据绑定与认证状态。 |
| 语义发布 | 发布工作台 | `/publish/workbench` | 审阅并校验语义与 `Wiki` 变更，同步索引后使其对 `Agent` 生效。 |
| 语义发布 | 发布记录 | `/publish/history` | 查看历次语义发布的变更范围、执行结果与操作记录。 |
| 质量评测 | 评测用例 | `/eval/cases` | 管理数据问答与语义质量的评测用例及预期结果。 |
| 质量评测 | 运行历史 | `/eval/runs` | 查看评测运行记录、通过率、结果明细与失败诊断。 |
| 质量评测 | 趋势监控 | `/eval/monitor` | 监控评测通过率、失败集中度与质量漂移趋势。 |
| 质量评测 | 现场提问 | `/eval/field-questions` | 审定访问日志里反复出现的业务问法，补问法后收成评测用例。 |
| 质量评测 | 安全评测候选 | `/eval/security-candidates` | 从访问拒绝日志中提取权限与数据隔离场景，审定后转为安全评测用例。 |
| 访问治理 | Agent | `/admin/agents` | 管理 `Agent` 身份、角色、`Token` 及数据访问边界。 |
| 访问治理 | Token 凭据 | `/admin/tokens` | 全局查看、签发与定向吊销 `Agent` 访问凭据。 |
| 访问治理 | 角色权限 | `/admin/roles` | 管理角色的数据库连接、数据表与 `MCP` 工具授权范围。 |
| 访问治理 | 行权限视图 | `/admin/row-policies` | 按表反查角色的行策略与 `Agent` 的最终行约束。 |
| 访问治理 | 访问关系图 | `/admin/access-map` | 查看授权路径与实际访问路径的对应关系。 |
| 访问治理 | 访问日志 | `/admin/audit` | 按问询和工具调用追溯 `Agent` 访问行为、权限裁决与执行耗时。 |
| 访问治理 | MCP 调试台 | `/admin/mcp-playground` | 检查 `Agent` 能不能连上，或者能不能查某张表。 |
| 访问治理 | 配置审计 | `/admin/config-audit` | 查看各类配置与内容资产的写入记录、变更内容和操作者。 |
| 系统设置 | 品牌外观 | `/admin/branding` | 配置客户 `Logo`、产品名称与品牌副标题。 |
| 系统设置 | 登录账户 | `/admin/accounts` | 管理 `WebUI` 登录账户，并配置所有者或运维角色。 |
| 系统设置 | 版本信息 | `/admin/version` | 查看产品版本、构建提交和随包 `KTX` 版本。 |

> 事实源唯一为 `webui/src/app/navigation.ts` 的 `navGroups`。

### 1.6 产品架构图（摄取与服务）

这两张图是 Lucy 产品架构的**权威视图**。在 `/help` 中可直接打开全屏图：

| 图 | 看什么 | 全屏打开 |
| --- | --- | --- |
| Lucy 架构总览 | 控制面（WebUI）与运行时（MCP Proxy / KTX / 数据源 / Agent）如何分层协作 | [/api/help/diagrams/lucy-architecture-diagram](/api/help/diagrams/lucy-architecture-diagram) |
| 摄取与服务流程 | 摄取侧：数据源 → 语义/Wiki/Skill → 评测发布前检查；服务侧：Agent 提问 → 鉴权/上下文/SQL → 可信答案 | [/api/help/diagrams/lucy-docs-flows](/api/help/diagrams/lucy-docs-flows) |

仓库内静态副本（可离线用浏览器打开）：

- `docs/user-guide/lucy-architecture-diagram.html`
- `docs/user-guide/lucy-docs-flows.html`

一句话速览：

1. **摄取**：把库表与业务口径编译成 Semantic / Wiki / Skill / 评测上下文包。
2. **服务**：Agent 只经 Lucy MCP Proxy 拿上下文并跑只读查询；不直连业务库。

部署端口与进程拓扑见上文 [1.2 架构拓扑](#architecture-topology)。侧栏入口地图见 [1.5 WebUI 入口速查](#webui-entry-map)。

需要理解协议、意图识别、SQL 生成与实际实现的关系，继续阅读下方 [MCP 技术答疑](#mcp-technical-faq)。

### 1.7 MCP 技术答疑（连接、工具与问询链路）

本节面向希望理解实现的问数用户、治理人员与接入开发者。阅读顺序：先看职责与连接，再跟随一次问询，最后按错误阶段和源码索引核对。

**技术基线：** 2026-12-04，`lucy-v0.40` 的已提交 HEAD `bfb2582c7af7ab3e0a75272bf3cab9e648207f47`；`Dockerfile` 捆绑 `@kaelio/ktx@0.16.0`。这里解释该提交的实现，不把其他未提交代码、设计草案或后续版本目标当作已交付能力。运行实例是否包含这些实现，还须核对其构建来源；版本号相同不代表源码相同。升级时按本节末尾的实现索引重新核查。

#### Q1：Agent、Lucy、KTX 和数据库分别负责什么？

| 参与者 | 在一轮问询中的职责 |
| --- | --- |
| 用户 | 提出问题，必要时确认业务口径、日期、对象和数据来源 |
| Agent／宿主应用 | 理解自然语言与会话上下文，拆解问题，选择可用工具，构造工具参数，读取结果并组织最终回答 |
| Lucy MCP Proxy | 识别调用身份，发布当前可见的工具与指导，检查连接／来源／行权限和口径等约束，改写参数、分流调用、处理返回结果并记审计 |
| KTX | 加载语义定义，提供语义与检索能力；常规语义查询由其编译 SQL 并经相应连接执行；Hive 使用其编译能力后另走 Lucy 执行链 |
| 数据库 | 按数据库账号权限执行 SQL，返回列与结果行；不会因为 Agent 的自然语言描述就自动授予更多权限 |
| WebUI | 维护与检查连接、语义、Wiki、Skill、权限和审计；外部纯 MCP 问数不要求每次打开 WebUI |

```diagram:mcp-query-flow
用户 --自然语言--> Agent／宿主
                      |
                      | MCP：发现工具、读取上下文、提交结构化语义查询
                      v
                Lucy MCP Proxy
                  |         |
       常规查询    |         | Hive 分支
                  v         v
              KTX MCP     KTX 语义编译 → Lucy 检查／JDBC worker
                  |                         |
                  v                         v
                数据库                  HiveServer2

列／结果行 → Lucy 工具结果与可核对信息 → Agent → 用户答案
```

这是逻辑职责图。默认一体化启动与控制／数据面分离的实验入口不能混成同一种部署实况；本节不据此宣称多副本或所有隔离方案已交付。

#### Q2：Lucy 连接 Agent 与连接数据库，是同一种连接吗？

不是同一种连接。它们解决不同问题，使用不同凭据。

| 链路 | 协议／入口 | 身份与作用 |
| --- | --- | --- |
| Agent → Lucy | HTTP `/mcp`，JSON-RPC；响应可能为 JSON 或 SSE | Agent Bearer Token 识别调用方；Lucy 按该身份裁决工具和数据范围 |
| Lucy → KTX MCP | 内部上游 `/mcp`；默认监听 `7878`，外部入口以配置为准 | 使用内部上游凭据与传输会话；不把外部 Agent Token 当成数据库密码 |
| KTX／Lucy 执行器 → 数据库 | 按连接配置选择数据库 driver／wire protocol；Hive 使用 JDBC 执行链 | 数据库账号和本地凭据引用决定数据库侧能力 |
| 浏览器 → WebUI API | `/api/...` 与页面会话 | 负责站点操作身份；登录身份不会自动变成全库 MCP 授权 |

`ktx.yaml` 定义连接 ID、driver、host、port、database／schema、凭据引用与启用表范围；语义查询只引用 `connectionId`，Agent 不需要携带数据库口令。正式接入地址用 WebUI 展示的 `LUCY_PUBLIC_MCP_URL`，不要把图中的内部端口当成任意部署的对外地址。

`readonly` 配置不能替代数据库账号的实际只读权限。MCP Token 被允许查询，也不能让数据库账号读取其自身无权访问的对象。反过来，数据库账号能读一张表，也不代表所有 Agent 都获授该表。

#### Q3：数据准备与用户查询分别发生什么？

准备阶段建立可查询、可解释的资产：接入连接，发现并启用表，用 Manifest 表达物理结构，用 overlay 声明 `grain`、指标、维度、关联和过滤片段，维护 Wiki／业务 Skill，配置角色与 Agent，再按发布流程使内容进入检索和查询运行时。

查询阶段读取这些**已生效**定义，按本次身份执行查询。`source` 是语义源标识，不应直接等同于任意同名物理表；Lucy 用连接、schema、source 与物理表映射定位和授权。这里的准备不等于把整个业务数据库复制给模型，查询结果也不代表库内所有数据。

文件保存、WebUI 目录可见、检索索引刷新、查询运行时装载是不同事件。仅看页面有新指标，不能证明问数端已经使用它。变更生效检查见 [配置文件改动后什么时候生效](#config-change-effective-timeline)。

#### Q4：这些 MCP 工具分别用来做什么？

先问自己需要“发现范围、理解定义、取得事实、补充口径、诊断故障，还是修改配置”。下面是按任务组织的阅读地图；完整可授予清单仍只在 [可用工具面](#available-tools)，实际可用项以本次 `tools/list` 和调用裁决为准。

| 要完成的事 | 工具与边界 |
| --- | --- |
| 确认可见连接和语义源 | `lucy_catalog`；目录不是事实查询结果 |
| 读取字段、粒度、指标和关联 | `lucy_read_source`；应先理解定义再构造查询，不把样例或描述当成已取到的业务事实 |
| 获取事实数据 | `lucy_query`；提交语义参数，不能传任意完整 SQL |
| 排查授权和查询护栏 | `lucy_explain_query`；不执行查询，也不是数据库的 `EXPLAIN` 执行计划，不作为每次简单查数的必经步骤 |
| 核对新鲜度披露 | `lucy_freshness`；语义文件更新时间不等于物理业务数据截止期，未探测项保持未确认 |
| 补充业务定义／分析规程 | `wiki_search`／`wiki_read`、`lucy_skill_search`／`lucy_skill_read`；取到规程不会自动执行其中所有动作或获得数据权限 |
| 声明问询／恢复预算 | `lucy_begin_question`、`lucy_continue_question`；用于关联、绑定与预算处理，不是数据库访问凭证 |
| 校验语义／专门发现／认证路线 | `sl_validate`、`discover_data`、`dictionary_search`、`lucy_certified_route` 等按需能力；不因存在工具名就默认全部开放 |
| 修改受治理配置 | `lucy_ops_*`；控制面走 `allow.ops` 的独立授权与提交合同，不属于普通查数的必要步骤 |

`sl_query`、`sl_read_source` 是 Lucy 包装后的上游内部调用名，外部直接调用会被绝对拒绝。不要把这个规则扩成“所有 `sl_*` 都禁止”：`sl_validate` 就有单独的可授予分类。

#### Q5：initialize 与工具发现给 Agent 什么信息？

典型客户端先发送 `initialize`，完成协议握手，再按客户端流程发现并调用工具。Lucy 在握手响应的 `instructions` 中提供问数规则，并按当前身份生成可见连接／source、示例和可发现的业务 Skill 信息。角色化生成无法在决策时限内完成或失败时，使用不含角色化名单的基础指导；Agent 再从实际工具与目录发现范围。

`tools/list` 返回工具名称、描述与输入 JSON Schema，Lucy 会过滤并补入当前身份可见的工具。它不是“客户端得到清单后即可永久绕过服务端检查”的授权票据，每次 `tools/call` 仍要重新裁决。

初始化里的 Visible Scope 是握手时快照。授权或内容变化后，应按工具重新发现；不能只凭模型记忆中的旧表名继续使用。instructions 是给模型的行为指导，真正的访问控制在服务端执行；模型声称“我已获准”没有授权效力。

#### Q6：意图识别由谁做，Lucy 如何配合？

主问数接口不是一个“输入自然语言，服务端自动完成所有推理”的接口。Agent／客户端把“看某地区销售额”拆成连接、来源、指标、期间、维度与过滤条件，再调用 `lucy_query`。程序化客户端也能直接构造这些参数，不需要每次启动一个新的自然语言模型。

Lucy 提供工具描述、语义定义、Wiki／Skill 和初始化指导，帮助 Agent 做映射。可见时，Agent 还可通过 `lucy_begin_question` 上报 `question`、`intentSummary` 和实体等信息；其中 `intentSummary` 由调用方提供。漏调不阻止普通查数，也不会绕过查询本身的权限和来源硬检查。

Lucy 还有确定性规则：例如问题类型口径绑定会对规范化后的问询／意图摘要匹配已发布触发词，并在生效时检查查询是否符合绑定口径。这不等于一个通用的自然语言意图分类模型。歧义、指代、多个业务口径仍需要 Agent 结合可见证据判断或向用户澄清；不要把触发词命中当成理解必然正确。

#### Q7：一个典型问询具体经过哪些调用？

以“按地区看销售额”为例，先在 demo 中确认所见 `superstore_orders` 定义。下面参数对应仓库 demo 的 `total_sales` 与 `active_rows`；客户环境必须替换为自身**已授权、已生效**的连接与指标。

| 步骤 | 调用／处理 | 产物与下一步 |
| --- | --- | --- |
| 1 | 用户把问题交给 Agent；Agent 确认统计对象、时间和口径 | 拆出所需事实；日期不明且影响结论时先确认，不擅自补一个统计期间 |
| 2 | 完成握手与 `tools/list`；可见时按需 `lucy_begin_question` | 可调用工具、规则与问询关联；这些不是数据行 |
| 3 | `lucy_catalog`，再 `lucy_read_source` | 确认连接、source、`total_sales`、`region` 和 `active_rows` 的含义 |
| 4 | 必要时读取可见 Wiki／Skill | 补定义或规程；已有治理口径的简单事实题不强制额外检索 |
| 5 | Agent 发送下方 `lucy_query` | 结构化语义请求进入 Lucy |
| 6 | Lucy 检查身份、工具／连接／来源、口径、行与字段约束及预算等适用门禁 | 拒绝则返回原因与可执行下一步；放行后使用受约束参数 |
| 7 | 常规路径改写为内部 `sl_query`；KTX 编译并经对应连接取数 | SQL 和数据库结果；Hive 在共同授权后分流到独立编译／检查／JDBC 链 |
| 8 | Lucy 处理上游响应，补充可核对信息、限制／错误披露并记录审计 | MCP 工具结果回传 Agent；一次工具返回并不等于整题已结束 |
| 9 | Agent 核对结果，必要时继续查询，最终回答用户 | 结果、口径、来源、期间及限制；失败子问题不能靠想象补数 |

MCP `tools/call` 请求示例，外层 HTTP 还需携带有效 Agent Bearer；示例不包含凭据：

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "lucy_query",
    "arguments": {
      "connectionId": "demo-mysql",
      "measures": ["superstore_orders.total_sales"],
      "dimensions": [{ "field": "superstore_orders.region" }],
      "segments": ["superstore_orders.active_rows"],
      "order_by": [{ "field": "superstore_orders.region", "direction": "asc" }],
      "limit": 20
    }
  }
}
```

`total_sales` 在 demo overlay 定义为 `sum(sales)`；`active_rows` 定义为 `is_deleted = 0`。它们可帮助理解编译后的含义：

```sql
-- 等价含义示意；不是从本次 MCP 响应提取的逐字编译 SQL。
-- 实际 SQL 还受方言、别名、已生效语义与行约束影响。
SELECT region, SUM(sales) AS total_sales
FROM dataforai.superstore_orders
WHERE is_deleted = 0
GROUP BY region
ORDER BY region ASC
LIMIT 20;
```

示例没有预设查询数值，也未声明每个实例都已执行成功。真实核对时，应把同一调用的参数、返回列／行数、生成 SQL 和审计记录一起对照。若角色还限定只能看某地区，最终 SQL／结果必须体现该约束，不能拿上述无行约束的示意冒充实际执行。

#### Q8：权限管理在哪些位置执行？

权限既影响发现，也影响每次调用；语义定义、Wiki 和 Skill 内容不能自行给 Agent 提权。

| 层次 | 当前实现的检查含义 |
| --- | --- |
| 身份 | Bearer Token 是否可识别、撤销或到期，所属 Agent 是否可用 |
| 工具 | 绝对禁止／未分类工具、全局禁用、角色工具通道；控制面使用独立 `allow.ops` |
| 连接与来源 | 请求引用是否能解析为授权连接和规范来源，是否满足启用范围及有效角色能力；看到目录不等于可任意换来源 |
| 字段与口径 | 查询涉及字段和来源须满足适用暴露规则；生效口径绑定会检查请求的指标／维度／过滤等约束 |
| 行权限 | 对支持的受保护查询形状，Lucy 生成最终行约束并注入；不支持的组合拒绝，不能声称任意多表查询都能安全改写 |
| Wiki／Skill 对象 | 同一个角色既授予相应工具通道，又匹配对象 ACL；Skill 还须已发布。对象可读不等于它引用的业务表可查 |
| 数据库账号 | 数据库本身继续检查连接账号权限；这是 Lucy 授权之外的一道实际边界 |

行约束不是让 Agent 自觉补 `WHERE`：Lucy 会剥除调用方伪造的 `forced_filters`／`forcedFilters`，使用服务端生成的约束。该基线的 KTX 不直接依靠未知 `forced_filters` 字段执行约束，Lucy 将编译后的必选谓词放入上游实际接收的 `filters`，与用户条件共同生效。

因此，排查时要区分 Token 无效、工具无权、连接／来源无权、字段或查询形状不支持、行约束与用户筛选交集为空。返回空行不一定是没有权限，返回拒绝也不能当成业务数值为零。

#### Q9：SQL 生成、改写与数据库执行如何分工？

Agent 首先生成**语义参数**，Lucy 做参数规范化、适用门禁和系统约束注入，再由 KTX 语义编译器把指标表达式、维度、关联、过滤和粒度转成 SQL。普通指标查询不要求 Agent 从零拼出整条 SQL。

`lucy_query` 会将结构化过滤转换成上游可处理的表达式，统一兼容参数、限制结果量，并要求上游返回编译 SQL 供审计。它也支持受约束的临时聚合表达式等参数形态；这不等于开放原始 SQL 执行接口。传入完整 `query`／`sql` 的旁路会被拒绝。

SQL 执行有分支：常规路径转到 KTX MCP；Hive 使用 KTX `semantic-query` 编译，经过 Lucy 的来源闭包、AST／策略、分区等检查后再由 JDBC worker 执行。编译成功只能证明编译阶段通过，不能代替数据库实际执行成功，更不能证明结果口径正确。

无业务指标的明细请求还有适配路径，依赖可用 `grain` 并披露 `detailMode`。该基线已有拒绝与兼容模式，但不能据此承诺所有无可靠粒度的表都能返回真明细。指标聚合、真行明细、兼容聚合投影须按响应区分。

#### Q10：结果回传给 Agent 的是什么，谁写最终答案？

数据库先返回列与结果行，执行层封装后由 Lucy 处理为 MCP 工具结果；可能包含 `content` 中的文本／JSON、结构化内容及 `_meta`。客户端应按实际响应读取，不能把工具结果和用户最终答案混为一层。

成功的 `lucy_query` 会携带 `answer_verifiability`，用于说明来源身份、所用口径、系统约束和数据截止期披露。`cutoff.status=not_checked` 就是“数据截止期未校验”；有块不等于已证实业务数据最新，也不代表宿主界面自动显示了这些内容。

Agent 消费工具结果，组织自然语言、表格或图表，并按指导把来源、指标、期间、关键筛选与限制写给用户。若结果有截断、部分缺失或前序工具失败，最终答案须披露影响；不能只展示一个看似完整的数。

数据流边界也在这里：工具返回给 Agent／宿主的结果会进入其后续处理；宿主是否、如何将内容发给其模型服务，取决于宿主配置。不要把“数据库口令不交给 Agent”理解成“查询结果永远不离开 Lucy”。

#### Q11：失败后如何判断该修哪一段？

| 现象／原因 | 所在阶段与处理 |
| --- | --- |
| HTTP `401` | 先查 Bearer、Token 撤销／到期与实际连接入口；还没到“数据库查不到数据”的判断 |
| 工具不可见／`tool_forbidden` | 重新 `tools/list`，核对角色工具通道；不要猜一个内部工具名绕过 |
| 来源／连接拒绝、`source_ambiguity_gate` | 按返回的可见目标与下一步修正来源；跨连接分析可分别查后在 Agent 汇总，不能硬拼跨连接请求 |
| `raw_query_forbidden`／参数形态错误 | 改为已授权语义参数；`lucy_explain_query` 用于授权／护栏诊断，不能拿来执行原始 SQL |
| 行权限／字段／口径绑定拒绝 | 按具体原因修查询或由有权治理人员调整配置；预算续查不会增加权限 |
| `question_budget_exhausted`／并发超限 | 按 `continuable`、`continueToken`、`next_step` 静默续查／重开或缩并发；只有硬停止或无效循环时交付已验证的部分结果 |
| 上游会话／KTX 不可用 | 检查上游连接和阶段；Lucy 按 Agent＋Token 持有／恢复上游 session，不能借别人的 session，也不要把目录可见当成数据库取数已通 |
| 编译／数据库超时或失败 | 查看编译与执行阶段、同次生成 SQL 及错误；区分未执行、可能已执行、已返回事实行，不盲目循环重试 |
| 成功但零行 | 核对期间、过滤、粒度、行约束交集；看响应的 `next_step`，不自动解释成销售额为零 |

HTTP `200` 也可能带 JSON-RPC `error` 或工具 `result.isError=true`，所以不能只按 HTTP 状态判断查数成功。部分子问题成功时，保留这些事实；失败的子结论标明不可得及影响，不用 Wiki 文本编造数值。

#### Q12：审计能还原什么，哪些内容不会自动留下？

问询记录看一次业务问题的关联，调用流水看每次工具调用；通过问询／session／请求等标识关联。显式 `lucy_begin_question` 有助于保留用户问题与意图摘要，漏调时可存在推断关联；它不能凭空恢复模型未上报的全部用户对话。

当前热库可明文保存 `lucy_query` 上游编译出的 `generated_sql`，并记录身份、工具、来源、授权／执行结果、耗时及摘要等，便于从“这个答案”追到“哪次调用、什么 SQL”。拒绝路径的原始 SQL 攻击载荷、完整结果行和 Token 明文不能因这条留存规则而写入审计。

这些记录不等于完整保存 Agent 的推理过程、宿主对话或最终答案。核对最终答复还需宿主侧证据；关于热／冷库存储边界，见 [审计热库与冷库](#admin-audit-hot-cold-store)。

#### Q13：如何核对实现，升级后怎样避免文档漂移？

以下路径均相对仓库根目录，函数名比易漂移的行号更适合后续检索。先检出本节声明的完整提交再阅读；不要用工作区新增代码倒推该 HEAD 已具备相应能力。

| 要核对的事实 | 实现入口／定位 |
| --- | --- |
| 捆绑依赖与连接字段 | `Dockerfile` 的 `KTX_VERSION`；`ktx.yaml.example`；demo 模板中的连接配置 |
| 身份与 Token | `webui/server/proxy/identity.ts` 的 `identifyRequestDetailed`；`token-expiry.ts` |
| 工具全集和分类 | `webui/server/proxy/acl.ts` 的 `ABSOLUTE_DENY_TOOLS`、`DATA_PLANE_TOOLS`、`META_TOOLS`；`webui/server/ops/control-plane.ts` |
| 指导与工具参数 | `webui/server/proxy/mcp-proxy.ts` 的 `buildRoleAwareInstructionsUntimed`、`staticCoreRuleLines`、`lucyQueryTool`、`filterAndAddAllowedTools`；`webui/config/data-qa-instructions.md` |
| 调用授权与行约束 | `webui/server/proxy/acl.ts` 的 `authorizeAndRewrite`；`row-policy.ts` 的 `applyLucyQueryForcedFilters` |
| 问询触发与口径 | `webui/server/proxy/caliber-binding.ts` 的 `bindingMatchesText`、`checkCaliberBindingGate`；`source-ambiguity-gate.ts` |
| Wiki／Skill 授权 | `webui/server/proxy/context-acl.ts` 的 `authorizeContext`；`wiki-acl.ts`、`skill-acl.ts` |
| 上游改写与会话 | `webui/server/proxy/mcp-proxy.ts` 的 `rewriteToolCall`、`lucyQueryUpstreamArgs`；`upstream-session.ts` |
| Hive 编译与执行 | `webui/server/hive/compile-bridge.ts`、`proxy-hook.ts`、`execution.ts`、`jdbc-worker.ts` |
| 结果与审计 | `webui/server/proxy/mcp-proxy.ts` 的 `writeLucySemanticResponse`、`generatedSqlAuditFields`；`answer-verifiability.ts`、`audit.ts` |
| 示例口径 | `examples/docker-demo/project-template/semantic-layer/demo-mysql/superstore_orders.yaml` 与 `_schema/dataforai.yaml` |
| Help 展示／搜索 | `webui/server/help.ts`；`webui/src/pages/HelpCenter.tsx`；`webui/src/components/MarkdownPreview.tsx` |

本节解释 Lucy 的调用边界，不替代 KTX 编译器内部完整实现说明，也不把某一驱动的文档配置当成全部引擎已通过实测。将来修改工具合同、授权、指引、SQL 编译／执行接口或结果披露时，应同批更新对应答疑与基线，复核示例，并执行 Help 搜索／深链／浏览器验证。手册工具面与锚点门禁只能检查部分一致性，不能自动证明技术叙述全部正确。

## 2. 快速上手

### 2.1 环境要求

| 依赖 | 要求 |
| --- | --- |
| Node.js | 根 `package.json` 要求 `>=22`；WebUI 依赖现代 React/Vite/Fastify |
| npm | 用于安装 WebUI 依赖和运行脚本 |
| KTX CLI | `ktx mcp start`、`ktx status`、`ktx sl validate`、`ktx admin reindex` |
| 数据库账号 | 建议只读账号；生产库禁止 DDL/DML |
| Git | 发布工作台读取 `git diff`，Lucy 不自动 commit |

### 2.2 本地启动

```bash
cd <PROJECT_ROOT>

# 1. 启动 KTX MCP daemon，供 Lucy Proxy 转发
ktx mcp start --project-dir <PROJECT_ROOT>

# 2. 启动 WebUI + Fastify API + Lucy MCP Proxy
cd webui
npm install
npm run dev
```

启动后：

| 地址 | 用途 |
| --- | --- |
| `http://127.0.0.1:5173/overview` | 开发态 WebUI 上线检查 |
| `http://127.0.0.1:5174/api/health` | Fastify 健康检查 |
| `http://127.0.0.1:7879/mcp` | 本地 npm 开发 MCP fallback（未设 `LUCY_PUBLIC_MCP_URL`）；**不计**部署就绪。Docker demo 默认 Advertise 为 `http://127.0.0.1:57881/mcp`；客户部署以 `LUCY_PUBLIC_MCP_URL` / WebUI 展示值为准 |


如果当前 KTX CLI 已支持 `ktx ui`，可用它作为封装入口；仍以启动日志中的 WebUI/API/Proxy 地址为准。

### 2.3 最小配置流程

1. 准备 `ktx.yaml`。

```bash
cp ktx.yaml.example ktx.yaml
```

2. 替换连接占位符，密码必须走本地文件或环境变量，不写明文。

```yaml
connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
    host: <CHANGE-ME-MYSQL-HOST>
    port: 3306
    database: dataforai
    username: <CHANGE-ME-USERNAME>
    password: file:<PROJECT_ROOT>/.ktx/secrets/mysql-aliyun-password
    schemas:
      - dataforai
```

3. 创建密码文件。

```bash
mkdir -p .ktx/secrets
printf '<your-mysql-password>' > .ktx/secrets/mysql-aliyun-password
```

4. 验证 KTX。

```bash
ktx status
ktx connection test mysql-aliyun
ktx sl validate superstore_orders --connection-id mysql-aliyun
```

5. 在 WebUI 加载本地资产。

打开 `http://127.0.0.1:5173/connections`，点击连接或全局的 `重新扫描`/`触发 Ingest` 按钮。当前实现中旧 Ingest 文案会调用静态 Catalog reload，不再执行 AI enrichment 或 `ktx ingest` 子进程。

也可以直接调用 API：

```bash
curl -s -X POST http://127.0.0.1:5174/api/catalog/reload \
  -H 'content-type: application/json' \
  -d '{"connectionId":"mysql-aliyun","schema":"dataforai"}'
```

### 2.4 客户 Headless 部署

客户交付采用 Docker Compose + `customer-config/` 配置包，目标是在不打开 WebUI 的情况下让 Agent 通过受治理的 MCP 端点查数。开始前确认：Docker Engine / Docker Compose v2 可用；目标数据库有只读账号；基于 `customer-config.example/` 准备了 `customer-config/`；Agent 客户端（Claude Code / Codex / Cursor 等）已就绪；语义层 YAML 与 Wiki 有可回溯的 Git 仓库。

1. **连接数据源**：在 `customer-config/ktx.yaml` 配置只读连接；密码统一用 `file:/data/lucy/.ktx/secrets/<name>` 引用，不写明文。数据库类型与支持状态见 [数据库类型与只读账号](#database-support-matrix)。
2. **Schema 扫描**：把物理表 manifest 放在 `customer-config/semantic-layer/<connection>/_schema/`，作为 overlay 的基础。
3. **完善语义层**：在 `customer-config/semantic-layer/<connection>/<source>.yaml` 维护 `grain`、`measures`、`segments`、`joins` 和业务描述；在 `customer-config/wiki/` 维护口径文档（frontmatter 至少包含 `title` 与 `summary`）。
4. **运行配置检查与质量评测**：执行 `npm run smoke:p0:headless-config -- --root customer-config --require-secret-files`；再在容器内执行 `ktx admin reindex --force`、`ktx sl validate <source-name> --connection-id <connection-id>` 和一条只读查询。SOW / UAT 场景还需运行对应 eval / evidence gate。
5. **接入 Agent**：把 Lucy MCP Proxy 的完整 `/mcp` 地址与一次性 Token 明文交给接入方，写入 Agent 配置；不要把 `KTX_INTERNAL_TOKEN` 发给外部 Agent。

上线前必须通过 headless config、reindex、semantic validate 与对应质量评测 gate。修改语义层或 Wiki 后必须重新 reindex；`customer-config` 变更也会影响交付包与离线核验范围。

## 3. 功能模块操作指南

### 3.1 运行状态 · 系统概览与上线检查

入口：`/overview`

上线检查是 5 步 readiness，不等同于语义覆盖率。

| 步骤 | Ready 条件 | 处理入口 |
| --- | --- | --- |
| 1. 接入数据库 | 至少 1 个 connection，且 KTX runtime 可用 | `/connections` |
| 2. 限定表范围 | `enabled_tables` 数量大于 0 | `/connections/enabled-tables` |
| 3. 配置语义层 | 至少 1 张 semantic table 进入 `done` | `/catalog` 语义资产 |
| 4. 校验并审阅变更 | 当前无未审阅 changed files | `/publish/workbench` |
| 5. 配置 Agent MCP | 存在启用 Agent，且至少 1 个可用 token；非全 legacy allow；且 `GET /api/project.mcpEndpoint.status === configured`（已设置合法 `LUCY_PUBLIC_MCP_URL`）。`fallback` / `invalid` **不计**就绪 | `/admin/agents`；部署包装设置 `LUCY_PUBLIC_MCP_URL` |

系统概览 `/overview` 的 Lucy MCP 就绪同样要求 `mcpEndpoint.status === configured`。未设置 public URL 时显示本地 fallback 并可复制（仅本地 npm 便利），但文案标明不可用于客户交付，且计入系统异常 / 未就绪。

当 `Deployment readiness = 5/5` 时，WebUI 会给出 MCP 配置模板；未完成时会指出下一项阻塞原因。

**运维步骤**（`/admin/ops-steps`，面向 Lucy 运维）：按操作号（`ops_` 开头）查看进行中、已结束的运维步骤，回答「某次运维操作停在哪一步」。每个步骤同时写到容器标准输出（IT 运维看容器日志，不需登录）和 `${LUCY_CONTENT_ROOT}/.lucy/ops-steps.jsonl` 文件副本，两处操作号相同。步骤账写失败不让原操作失败，页面按通道显示标准输出、文件副本和格式化的丢行计数（按当前进程累计，重启归零）。准备表结构失败时，既有错误区域另显操作号，可拿到本页查询。页面只读，只能刷新和筛选；历史超过 2000 行或 1 小时会截断并提示原因。口径见[运维步骤账 Spec](specs/lucy-20261120-ops-step-journal-spec.md)。

#### 系统概览待处理事项

入口：`/overview`（兼容路由 `/onboarding`）。

「待处理事项」是首页聚合的跨模块运维队列，由前端根据多个只读接口的计数本地拼装；**计数为 0 的项不展示**。上线检查 readiness 与本队列不是同一套规则。

| 条目 | 计数来源 | 口径说明 |
| --- | --- | --- |
| N 张表待补语义 | `GET /api/sources`（`enabled === true`） | **已启用 ∩ `Manifest`** 中 `completion !== done` 的表数。按**表**计数；未启用 `Manifest` 表不计入。徽章为「待处理」，不因缺口比例升为「高风险」。 |
| 存在 N 个待发布文件 | `GET /api/diff` | 返回的可审阅变更文件数（`files.length`）。 |
| 近 30 天无评测数据 | `GET /api/eval/runs/summary?days=30` | 仅在接口成功且返回 `state='no_data'`（确认 **0 条** `status='succeeded'` 运行）时出现。时间窗为 `[started_at ≥ windowStart, started_at < windowEnd]`（30 天半开区间）；加载中、接口失败或 `state='unavailable'` 时均不展示该项。徽章为「提醒」。 |

首页 **不再** 并列「Catalog 对象待处理」（曾与待补语义同数）或「访问风险 / 近 7 天 ACL 拒绝」。`ACL` 拒绝次数到 `/admin/audit` 或调用监控查看——滚动窗口无法通过「查看访问日志」闭环消除，故不进入待处理事项，也不占首页第一屏。

一张表何时算 `done`（`webui/server/completion.ts`）：

1. 有表描述（`descriptions.human` 或 `descriptions.ai`）
2. 有 `grain`
3. 至少一列标记主键（`pk: true`）
4. 全部非 `hidden` 列都有描述
5. 至少一个 `measure`

缺任一项则为 `partial` 或 `not_started`，都计入「待补语义」。补语义入口见 [3.3 业务上下文 · 语义层](#semantic-layer)；发布入口见 `/publish/workbench`。`/catalog`「语义状态」与启用表范围「状态」的对照见 [语义状态与启用表范围状态](#semantic-status-and-enabled-status)。

#### 调用监控（/ops/calls）

入口：`/ops/calls`。运行状态分组下，与 `/overview`（系统概览）、`/admin/usage`（使用概况）和 `/admin/ops-steps`（运维步骤）并列；侧栏位置见 [1.5 WebUI 入口速查](#webui-entry-map)。

调用监控回答「MCP 工具调用现在是否健康、是否变慢、是否被拒绝」：六张 KPI 卡片（调用量（24h）、成功率、错误率、拒绝率、P95 耗时、慢请求数（>30s）），加工具调用排行（Top 10）与最近失败与拒绝短表。**只读观测页**：不修改 ACL、不写日志、不调 KTX、不接告警通道。

**关键指标**

| UI 主术语 | 口径 | 来源事实 |
| --- | --- | --- |
| 调用量（24h） | `access_log` 中业务 MCP 工具调用次数；排除协议工具 | `.ktx-ui/audit.sqlite` |
| 成功率 | `ok / businessCalls` | 同上；分母为 0 → 展示「暂无调用」 |
| 错误率 | `error / businessCalls` | 超阈（`LUCY_OBSERVABILITY_MAX_ERROR_RATE`，默认 `0.02`）红标 |
| 拒绝率 | `denied / businessCalls` | 超阈（`LUCY_OBSERVABILITY_MAX_DENIED_RATE`，默认 `0.1`）红标；用于排查 ACL 异常，独立列于错误率之外 |
| P95 耗时 | 窗内 `durationMs` 的 P95 | 超阈（`LUCY_OBSERVABILITY_SLOW_MS`，默认 `30000`）红标 |
| 慢请求数（>30s） | `durationMs > slowMs` 的次数 | 同上阈值 |

页头不展示「统计时间」或「SLO 总状态」；阈值越线只体现在对应 KPI 卡片红标。

**滚动窗口**

| `range` | 默认 | 用途 |
| --- | --- | --- |
| `1h` | — | 当前尖峰盯盘 |
| `24h` | 是 | 默认主盯盘窗 |
| `7d` | — | 周级节奏 |
| `30d` | — | 月级趋势（仅本页；访问日志补 `30d` 为此下钻） |

切换写入 URL `range=`，自动刷新（默认 30s）改写当前一桶；兼容读旧 `hours=`。窗口与 `/admin/audit` 持久日志不同——本窗口是**热数据**、刷新快、不替代审计导出。慢请求数空桶记 0；P95 耗时在该桶调用 < 20 次时断开。

**`callSource` 标记**

来自 `MCP 调试台` 受控试调的调用记为 `mcp-playground`，来自生产 Agent 的记为 `agent`。调用监控默认聚合两者（业务 MCP 调用集合），但列表/工具排行/失败短表都可以按 `callSource` 过滤——把试调与真实调用分开看。详见 [MCP 调试台（/admin/mcp-playground）](#mcp-playground) § 从试调到审计。

**不要做什么**

- 不修改 ACL、不调 Proxy 裁决语义。
- 不写日志、不发邮件 / Slack / Webhook。
- 不接评测 / Hermes / 跑批数据。
- 不做 SSE / WebSocket 真推送；30s 轮询即可。
- 任何「封禁 / 限流 / 改权限」动作走 `/admin/audit` 取证，或 `/admin/mcp-playground` ACL 预览后再改 `access.yaml`。

**关联**

- §3.5 [访问治理](#access-governance)：访问日志是本页 KPI 的取证主场。
- §3.11 [MCP 会话与上游连接](#mcp-session-upstream)：上游会话归属决定 `callSource` 的语义。
- §3.9 [接入向导](#onboarding-guide) Step 6（首问验证）：本窗口可用于观察首问后的工具调用是否符合预期。

权威 Spec：`webui/docs/143-call-monitoring-ops-page-spec.md`、`webui/docs/165-call-monitor-window-series-spec.md`、`webui/docs/156-runtime-status-usage-boundary-spec.md` §5.1。

#### 使用概况（/admin/usage）

入口：`/admin/usage`，位于「运行状态」分组，回答两类问题——**业务侧用了多少**（`Agent` / `Token` / 表的活跃度），以及**界面侧访问了多少**（`WebUI` 自己的页面打开）。

页面有两个视图，用 URL 参数 `?view=interface` 切换：

| 视图 | 内容 |
| --- | --- |
| 数据访问（默认） | 活跃度 `KPI` + 按日问询 + 三块调用排行 |
| 界面使用 | 页面访问 / 访问账户 / 活跃菜单三张卡 + 三块访问排行 |

时间窗为 `24 小时` / `7 天` 两个分段按钮，**默认 7 天**。页面右上角显示「统计时间」，它来自前端最近一次取数时间，不是服务端快照时刻。

**数据访问视图的 `KPI`（7 张）**：

| 指标 | 口径 |
| --- | --- |
| `Agent` 资产与活跃 | 活跃数 / 配置总数；分母是已配置 `Agent` 总数（含未启用），分子是窗口内有**默认用量业务调用**的去重 `Agent` |
| `Token` 凭据与活跃 | 配置数 · 活跃数；口径同上，但按 `Token` 统计 |
| 授权表与活跃 | 活跃表数 / 角色权限中明确授权的表数 |
| 近 N 真实问询 / 未上报查数会话 / 仅连接会话 / 浏览未问会话 | 四类会话量 |

下面的「按日问询」表按 Asia/Shanghai 日历日列出这四类的每日计数，边缘日会标注「未覆盖全天」。

**三块排行**：`Agent` 调用排行 / `Token` 调用排行 / 表调用排行，每条显示调用数、占**本榜合计**的百分比与条形。**前端只取前 10 名**，且只显示调用数大于 0 的行；`Token` 榜只含当前配置的 `Token`。

**界面使用视图**统计的是 `WebUI` 自己被打开的次数，由前端埋点采集，与客户侧 `MCP` 调用无关——**不要把它读成业务用量**。没有埋点时全为 0。

**权限**：需要已登录的 `WebUI` 管理员，`owner` 与运维角色都能看。页面纯只读，**没有导出按钮**。

**边界与限制**：

- `hours` 服务端钳制在 1–720，默认 168（7 天）；但界面使用端点只接受 `24` 或 `168`，其余一律按 168 处理。
- 「近 24 小时」是**滚动 24 小时**，不是自然日；「按日问询」才是 Asia/Shanghai 日历日。
- 数据不可用时主值渲染成「—」而不是 0，副行会说明原因（活跃数超过配置数、计数口径冲突、含前缀或通配符授权等）。

**常见困惑**：

1. **「活跃 > 配置」不等于数据异常**——页面会显式提示，并引导到 `/admin/audit-reconciliation` 做对账。
2. 排行榜百分比的分母是**该榜自身合计**，不是全量调用量。
3. 界面使用视图里的「页面访问」是 `WebUI` 打开次数，与 `Agent` 的业务问询是两套数。
4. 少数日志时间无法解析时会被跳过，并在表下提示「有 N 条时间无法解析，未计入」。

同属「运行状态」的 `/admin/ops-steps`（运维步骤）按操作号只读查看进行中与已结束步骤及写入降级，用于排查长操作卡点；侧栏位置见 [1.5 WebUI 入口速查](#webui-entry-map)。不代替访问日志取证，也不修改配置。

### 3.2 数据接入 · 连接 / Schema / 表范围

入口：

| 页面 | 路径 | 用途 |
| --- | --- | --- |
| 连接概览 | `/connections` | 查看 connection、schema、enabled table、KTX 可用性、MCP endpoint |
| 启用表范围 | `/connections/enabled-tables` | 维护 `ktx.yaml` 的 `enabled_tables` |
| 连通测试 | `/connections/test` | 调用 `ktx connection test <connId>` |

> WebUI 可**新建连接**（`/connections` → 新建连接）与**编辑服务器地址**（连接卡片 → 编辑连接）。密码持久态仍为 `file:` 引用；WebUI 不回读密码明文。手工编辑 `ktx.yaml` + secrets 仍可用作高级 / 灾备路径。
> WebUI 还管理已声明连接：连通测试、添加 Schema、维护启用表范围、上传 YAML 资产、刷新本地目录。

| 问题 | 结论 |
| --- | --- |
| 我在哪里新建连接？ | WebUI `/connections` 新建连接；或手工编辑 `ktx.yaml` |
| 如何改 IP / 端口？ | WebUI 连接卡片「编辑连接」（保留连接 ID）；或手工改 `ktx.yaml` |
| 密码放哪里？ | `file:` / `env:` / Docker secrets，不写 inline 明文 |
| WebUI 能做什么？ | 新建 / 编辑服务器地址、管理已声明连接 |
| 新连接什么时候对 Agent 可见？ | `ktx.yaml`、manifest / overlay、`enabled_tables`、`access.yaml` 均就绪后 |

| 工作 | 操作入口 |
| --- | --- |
| 新增物理数据库连接 | WebUI 新建连接；或 `ktx.yaml` + secret 文件 |
| 修改连接 host / port / username / password | WebUI「编辑连接」（约定 `file:` 密码可覆盖）；或 `ktx.yaml` + secret 文件 |
| 给已有连接添加 Schema | WebUI `/connections` 或受控 API |
| 测试连接 | WebUI 或 `ktx connection test` |
| 维护启用表范围 | WebUI `/connections/enabled-tables` |
| 让 Agent 可见 | `webui/config/access.yaml` role / ACL |

> 向既有 Schema 新增表：走 `POST /api/schema-manifests/:conn/:schema/tables`（create-only 按表追加，默认 dryRun）；更新既有表走 `POST /api/sources/:conn/:schema/:table/import`；整文件替换走 `POST /api/catalog/assets/upload`。详见 [`webui/docs/03-api-spec.md`](../webui/docs/03-api-spec.md)「Schema Manifest 按表追加」。

> 语义资产发布（`POST /api/semantic-assets/publish`）的 overlay 通道＝**发布独立命名 source**，**不是新表接收入口**。误发的 standalone overlay 可经 `GET /api/semantic-assets/overlays?conn=` 盘点、`DELETE /api/semantic-assets/overlay/:conn/:sourceName` 清理，删除后该表读取回落 Schema Manifest 定义。详见 [`webui/docs/03-api-spec.md`](../webui/docs/03-api-spec.md)「per-table overlay 盘点与受控删除」。
>
> **query-bind（REQ-0126）：** validate／publish 会对「语义引用 vs 物理表／列」给出预警与 `acknowledgeQueryBindRisk` 确认链；确认≠已验证可查。API 合同见 [`webui/docs/03-api-spec.md`](../webui/docs/03-api-spec.md)「query-bind 护栏」；场景套件 [`UAT-SUITE-QUERY-BIND-BLAST`](qa/uat/suites/query-bind-blast/suite.md)。

连接信息来自 `ktx.yaml`。WebUI 只暴露 `passwordSource`，不会读取或返回 `password: file:` 指向的密码文件内容。

启用表范围保存流程：

1. 在 `/connections/enabled-tables` 勾选/取消物理表。
2. 点击预览，后端调用：

```http
PUT /api/connections/:connId/enabled-tables
```

请求示例：

```json
{
  "dryRun": true,
  "enabledTables": [
    "dataforai.superstore_orders",
    "dataforai.kx_fact_financial_amount"
  ]
}
```

3. 预览 `ktx.yaml` diff。
4. 确认后以 `dryRun:false` 写入。
5. 写入会进入配置变更审计，表名必须已经出现在本地 `_schema/*.yaml` manifest 中。

#### 刷新本地目录

`刷新本地目录` 是数据库接入模块的 Catalog Reload 动作，只重新读取本地 `ktx.yaml` 与 `semantic-layer/**` YAML，不连接物理数据库，不执行 `ktx ingest`，也不会触发 AI enrichment。

入口地址：

```text
/connections
```

深链地址：

```text
/help?section=catalog-reload
```

刷新后的「本地目录」不是一个独立页面。它是 WebUI 从本地文件读出的资产视图，按查看目的分布在不同入口：

- 看刷新是否成功：打开 `/connections`，在对应 connection 卡片内查看 `本地目录已刷新`、表数量、warning 数量和缺失 Manifest 诊断。
- 看哪些表可被纳入启用表范围：打开 `/connections/enabled-tables`。这里展示的是本地 manifest 中已经存在、可写入 `ktx.yaml enabled_tables` 的表。
- 看哪些表已经进入语义层维护：打开 `/catalog` 语义资产页。这里展示的是已被系统读入并可维护描述、指标、分群、joins 的 semantic table。
- 看底层 YAML 文件：在仓库中查看 `semantic-layer/<conn>/_schema/<schema>.yaml`（manifest）和 `semantic-layer/<conn>/<source>.yaml`（overlay）。
- 看最近 reload 历史：调用 `GET /api/catalog/reloads`，或查看系统生成文件 `.ktx-ui/catalog-reloads.json`。当前 WebUI 暂无独立的「本地目录历史」页面。

自检顺序：

1. 在 `/connections` 点击 `刷新本地目录`，先看当前 connection 卡片是否出现成功状态和 warning。
2. 如果提示缺失 Manifest，先补齐或上传 `semantic-layer/<conn>/_schema/<schema>.yaml`，再重新刷新。
3. 如果刷新成功但启用表范围中没有目标表，检查目标表是否已经存在于本地 manifest。
4. 如果 WebUI 能看到 YAML 改动，但 Agent / MCP 搜索不到，运行 `ktx admin reindex` 重建 KTX 检索索引；Reload Catalog 只更新 WebUI 对本地 YAML 的读取状态，不等同于 KTX reindex。

| API | 行为 |
| --- | --- |
| `POST /api/catalog/reload` | 重新读取 `ktx.yaml` 与 `semantic-layer/<conn>/_schema/*.yaml`，返回统计和 warning |
| `GET /api/catalog/reloads` | 查看最近 reload 记录 |
| `POST /api/connections/:connId/ingest` | 兼容旧端点；返回 `deprecated:true`，内部走静态 reload |

常见 warning：

| code | 含义 |
| --- | --- |
| `SCHEMA_MANIFEST_MISSING` | `ktx.yaml` 配了 schema，但本地 `semantic-layer/<conn>/_schema/<schema>.yaml` 不存在 |
| `SCHEMA_MANIFEST_EMPTY` | manifest 存在但没有表 |
| `ENABLED_TABLE_NOT_SCANNED` | `enabled_tables` 中的表未出现在本地 manifest |
| `MANIFEST_PARSE_FAILED` | manifest YAML 解析失败 |

#### 连接概览指标说明

`/connections` 顶部 KPI 与 Schema 表列头描述的是同一组本地 Catalog 指标，不是远端物理库的实时扫描结果。

深链地址：

```text
/help?section=connection-overview-metrics
```

| UI 文案 | 含义 | 来源 |
| --- | --- | --- |
| 已发现表数 / 服务器目录已发现表 | 本地 Schema Manifest 已读入 Catalog 的表数量 | `semantic-layer/<conn>/_schema/<schema>.yaml` |
| 已启用表数 | 已纳入启用表范围、可进入语义层的表数量 | `ktx.yaml` 的 `enabled_tables` |
| 未启用表 | 已发现但尚未写入 `enabled_tables` 的表；缺 Manifest 的未知表不计入 | 已发现 − 已启用 |

对照与排障：

- 「已发现表数」为 0、但「已启用表数」> 0：通常表示 `enabled_tables` 已配置，但本地 Schema Manifest 尚未读到这些表；先补 Manifest，再点 `刷新本地目录`。
- 需要看物理库里实际有哪些表时，使用连接卡上的库内目录能力（若已启用），不要把「已发现表数」当成库内表数。
- 维护启用范围请打开 `/connections/enabled-tables`。

#### 连通测试（/connections/test）

主入口是 `/connections` 每张连接卡上的**「连通健康」徽章**，点开是连通测试抽屉；`/connections/test` 是同一能力的**兼容页**（独立页面，**不是**跳转页），侧栏没有这个入口。

服务端口径：

| 项 | 值 |
| --- | --- |
| 端点 | `POST /api/connections/:connId/test`，请求体 `{purpose?: "automatic" \| "manual"}` |
| 实际执行 | 起独立子进程跑 `ktx connection test <connId>`，`cwd` 为项目根，**超时 30 秒** |
| 成功返回 | `status: "ok"` + 响应延时（ms）+ 子进程 stdout |
| 失败返回 | `status: "error"` + 原因（stderr / stdout 文本，空则 `Connection failed`）+ 退出码 |
| `ktx` 不在 `PATH` | 直接报 `ktx CLI was not found in PATH` |
| 排队 | 探测走后台调度器：并发 2、排队上限 64、**排队超时 60 秒**；`manual` 优先但连续 `manual` 最多 3 次；队列满按 `PROBE_QUEUE_FULL` 失败 |

`purpose` 省略时按 `manual` 处理；兼容页发的是空 body，所以也走 `manual`。

结果面板四态：**正在测试连接 / 尚未测试 / 连接成功 / 连接失败**。延迟徽标：小于 200 毫秒为正常，不超过 1000 毫秒为偏慢。元信息四格：数据库驱动 / 传输协议 / 访问模式 / 退出码；下方可折叠原始诊断日志（`ktx connection test` 的 stdout / stderr），可复制命令与日志。

失败归因由前端与服务端各一份正则分类器给出，分档为 `auth`（**权限不足与认证失败合并在这一类**，没有独立的「权限」类）、`dns`、`network`、`starrocks_max_execution_time`、`ktx_notion_client_cjs`、`ktx_runtime_uv`、`missing_target`、`generic`。

**四条必须知道的边界**：

1. **没有独立的「超时」状态**。`ConnectionTestResult.status` 只有 `ok` 与 `error` 两种，超时会表现为失败并落到 `generic`。
2. **归因靠文本匹配**。换个错误文案就会掉进 `generic`「连接失败」，不要把 `generic` 当成已经定位到根因。
3. **独立子进程不能当作「执行运行时已确认」的证据**。每次测试都新起一次 `ktx` 进程并重读磁盘配置，因此**不反映常驻运行时状态**。
4. 抽屉文案声明「不访问表数据，不会触发 `Catalog Reload`」，但 `ktx CLI` 不在本仓库，具体执行内容以 `ktx` 侧为准。真正的风险面是**探测频率与账号权限**，不是数据写入：`/connections` 页每次进入会对每条连接自动发一次 `purpose=automatic` 探测。

#### WebUI 与 ktx.yaml 的职责边界

> WebUI 是已声明连接的管理界面，不承担物理数据库连接的创建与凭据管理。物理连接的事实源是 `ktx.yaml`，凭据的事实源是 `.ktx/secrets/`、环境变量或 Docker secrets。

| 角色 | 负责的事 | 不负责的事 |
| --- | --- | --- |
| WebUI | 新建连接、编辑服务器地址、连通测试、添加 Schema、维护 `enabled_tables`、上传 YAML 资产、刷新本地目录、显示 secret 路径来源 | 回读密码明文；直接连接物理数据库做扫描 |
| `ktx.yaml` + secret | 声明物理连接的 driver、host、port、username、password、schemas、`enabled_tables` | Agent 鉴权；role / ACL 治理 |
| `webui/config/access.yaml` | 定义 role、Agent、token hash、ACL（连接、表范围、工具） | 物理连接配置；MCP upstream 行为 |

常见误判：

| 误判 | 正确做法 |
| --- | --- |
| WebUI 上没有「新建连接」按钮是 bug | 这是安全边界；新增连接必须改 `ktx.yaml` + secret |
| 在 `access.yaml` 改 password 即可改连接凭据 | `access.yaml` 不存凭据；改密码必须改 secret 文件并 reload |
| `ktx.yaml` 配了连接，Agent 立即可见 | 还需 manifest、`enabled_tables`、`access.yaml` 三件套就绪 |
| 物理表加好就等于 Agent 能查 | 还要在 `access.yaml` 把表加进 role 的 `tableSelectors` |

#### 连接形态与配置字段

新增连接前先确定目标形态。`ktx.yaml` 里的 connection 字段是通用的，按 driver 决定默认值；Doris / StarRocks 等 MySQL wire protocol OLAP 源需显式声明 `engine` 和 `wire_protocol`。

通用字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `driver` | 是 | KTX driver，例如 `mysql`、`postgres` |
| `engine` | 视情况 | 数据库引擎标识，例如 `doris`、`starrocks`；原生 MySQL 可省略 |
| `wire_protocol` | 视情况 | Doris / StarRocks 等使用 MySQL wire protocol 的 OLAP 源应显式写出 |
| `readonly` | 建议 | 运维意图标记；真实只读必须由数据库账号权限保证 |
| `r1_target` | 视情况 | 仅 R1 受控目标源需要显式设置 |
| `enabled_tables` | 是 | 允许进入语义层 / Agent 暴露基础范围的表 |
| `host` | 是 | 数据库 host，不在公开文档泄露真实值 |
| `port` | 是 | 数据库端口 |
| `database` | 是 | 默认 database / catalog，具体语义以 driver 为准 |
| `username` | 是 | 只读账号 |
| `password` | 是 | 使用 `file:` 或 `env:`，禁止明文 |
| `schemas` | 是 | 已纳入治理的 Schema 列表 |

连接形态矩阵：

| 连接形态 | 推荐配置形态 | 说明 |
| --- | --- | --- |
| MySQL | `driver: mysql`，默认端口 `3306` | 原生 MySQL；`engine` 通常可省略 |
| PostgreSQL | `driver: postgres`，默认端口 `5432` | Schema 语义按 PostgreSQL 处理 |
| Doris | `driver: mysql`、`engine: doris`、`wire_protocol: mysql` | MySQL wire protocol OLAP 源；R1 目标源需 `readonly: true`、`r1_target: true` |
| StarRocks | `driver: mysql`、`engine: starrocks`、`wire_protocol: mysql` | MySQL wire protocol OLAP 源；当前仍是 gated support，需证据后才能写 release-verified |

#### 数据库类型与只读账号

支持状态以 [`docs/governance/database-support-matrix.md`](governance/database-support-matrix.md) 为唯一事实源；下表是手册侧的用户可读摘要，不另造状态口径。`WebUI` 与 `ktx.yaml` 共用同一套 driver。

| 数据库 | UI driver | 默认端口 | 状态 | 说明 |
| --- | --- | --- | --- | --- |
| MySQL | `mysql` | 3306 | `verified` | 推荐，完整测试覆盖 |
| PostgreSQL | `postgres` | 5432 | `verified` | 支持；语义按 PostgreSQL schema 处理 |
| SQL Server | `sqlserver` | 1433 | `verified` | 支持；连接固定只读，支持 TDS TLS 与自签证书信任选项 |
| ClickHouse | `clickhouse` | 8123 | `verified` | 支持；连接固定只读，走 HTTP/HTTPS 接口 |
| DuckDB | `duckdb` | — | `verified` | 文件型；文件须位于受控目录（默认 `db/`、`data/`），连接固定只读 |
| SQLite | `sqlite` | — | `verified` | 文件型；文件须位于受控目录（默认 `db/`、`data/`），连接固定只读；定位是本地文件场景，不是客户生产目标库 |
| StarRocks | `mysql` | 9030 | `gated` | 复用 `mysql` driver、走 MySQL wire protocol；live certification 前不得写 `verified` |
| Apache Doris | `mysql` | 9030 | `gated` | 复用 `mysql` driver、走 MySQL wire protocol；R1 默认目标源，每个环境需各自举证 |
| Hive（直连） | — | — | `planned` | 编译与受控执行波次已落地，客户组合证据未齐前不开放为通用连接 |
| Oracle | `oracle` | 1521 | `roadmap` | 候选；启用前还需额外评估 Oracle Instant Client，不得写「支持」 |
| Amazon Athena | `athena` | — | `experimental` | 使用当前环境的 AWS 凭证，不保存数据库密码；无实机证据，不得写「支持」 |

补充规则：

- Doris / StarRocks 在 WebUI 中作为可选数据库类型提供，但复用 `mysql` driver，因此不单列 driver；连接配置见 [连接形态与配置字段](#database-connection-shapes) 与 [5.2 ktx.yaml](#ktx-yaml)。
- 通过 Doris 外部目录查询已发布的 Hive 分区表时，可显式开启连接配置 `partition_guard: warn`。Lucy 会提示请求是否带分区条件或暂时无法判定；默认关闭提示，查询沿用原准入规则。存量连接可由管理员重新读取表结构并发布，以补充分区元数据。
- 文件型（DuckDB / SQLite）只允许读受控目录下的文件，不接受任意路径；创建连接前先确认路径沙箱与只读约束。
- 生产库必须使用只读账号；Lucy 的 SQL guardrail 会阻断写语句，但数据库账号权限仍是第一道防线。

只读账号示例（按目标库实际版本与权限模型调整）：

```sql
-- MySQL
CREATE USER 'lucy_readonly'@'%' IDENTIFIED BY '<strong-password>';
GRANT SELECT ON your_database.* TO 'lucy_readonly'@'%';
FLUSH PRIVILEGES;

-- PostgreSQL
CREATE USER lucy_readonly WITH PASSWORD '<strong-password>';
GRANT CONNECT ON DATABASE your_database TO lucy_readonly;
GRANT USAGE ON SCHEMA public TO lucy_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO lucy_readonly;
```

通用模板（本地开发路径）：

```yaml
connections:
  <connection-id>:
    driver: <mysql|postgres>
    engine: <optional-engine>
    wire_protocol: <optional-wire-protocol>
    readonly: true
    enabled_tables:
      - <schema>.<table_or_view>
    host: <CHANGE-ME-MYSQL-HOST>
    port: <CHANGE-ME-PORT>
    database: <CHANGE-ME-DATABASE>
    username: <CHANGE-ME-USERNAME>
    password: file:<PROJECT_ROOT>/.ktx/secrets/<connection-id>-password
    schemas:
      - <schema>

setup:
  database_connection_ids:
    - <connection-id>
```

通用模板（Docker / customer-config 路径，容器内路径）：

```yaml
password: file:/data/lucy/.ktx/secrets/<connection-id>-password
```

凭据保护要求：

| 路径形态 | 示例 | 适用场景 |
| --- | --- | --- |
| `file:<absolute-path>` | `file:<PROJECT_ROOT>/.ktx/secrets/<connection-id>-password` | 本地开发、CI 试调环境 |
| `file:/data/lucy/...` | `file:/data/lucy/.ktx/secrets/<connection-id>-password` | Docker 容器内 |
| `env:<NAME>` | `env:LUCY_DB_PASSWORD_<CONNECTION_ID>` | 12-factor / Kubernetes secret |
| inline 明文 | 禁止 | 任何环境都不允许 |

#### 新增数据库连接（运维 Runbook）

按以下顺序操作，前后步骤不可调换。流程目标是：先把「事实源 + 凭据 + 索引 + ACL」全部就绪，再让 Agent 接入。

1. 收集连接信息：确认目标数据库类型、host、port、database / catalog、schemas、目标表清单。
2. 创建只读账号：生产库必须使用真只读账号；`SELECT` 权限只授予目标 schema / 表。
3. 创建 secret 文件或环境变量：见下方「本地开发路径」或「Docker / customer-config 路径」。
4. 编辑 `ktx.yaml`：使用通用模板填入 connection 块（见「连接形态与配置字段」的通用模板）。
5. 测试连接：`ktx connection test <connection-id>`。
6. 生成或导入 manifest：运行 `ktx ingest <connection-id>` 前，必须确认当前 `scan.enrichment`、LLM 和 embedding 配置涉及的外部数据流已获得客户 / 数据 Owner 授权；未授权时改用受控 Manifest 上传，或在获批的无 enrichment 扫描路径下生成 manifest。产物落在 `semantic-layer/<conn>/_schema/<schema>.yaml`。
7. 维护 `enabled_tables`：把允许的物理表写入 `ktx.yaml`，确保已在 manifest 中。
8. 重建索引：`ktx admin reindex --force`，让 KTX MCP 检索读到新连接与新表。
9. 同步 `webui/config/access.yaml`：在对应 role 的 `allow.connections` / `tableSelectors` / `tools` 中加入新连接与目标表。
10. 验收：WebUI `/connections` 看到新连接；`/admin/audit` 能看到 MCP smoke 的 allow / deny；用真实 Agent token 跑最小 smoke。

本地开发路径（仓库根即项目根）：

```bash
cd <PROJECT_ROOT>
mkdir -p .ktx/secrets
printf '%s' '<DB_PASSWORD>' > .ktx/secrets/<connection-id>-password
chmod 600 .ktx/secrets/<connection-id>-password

# 验证连通
ktx --project-dir <PROJECT_ROOT> connection test <connection-id>

# 生成 manifest 前，先确认 scan.enrichment / LLM / embedding 外部数据流已获授权。
# 未授权时不要执行 ingest，改用受控 Manifest 上传或获批的无 enrichment 扫描路径。
ktx --project-dir <PROJECT_ROOT> ingest <connection-id>

# 重建索引
ktx --project-dir <PROJECT_ROOT> admin reindex --force

# 验证目标 source
ktx --project-dir <PROJECT_ROOT> sl validate <source-name> --connection-id <connection-id>
```

Docker / customer-config 路径（容器内项目根为 `/data/lucy`）：

```bash
# 在容器内准备 secret 目录
docker compose exec lucy mkdir -p /data/lucy/.ktx/secrets

# 从宿主机把密码文件灌进容器
docker compose exec -T lucy sh -c 'cat > /data/lucy/.ktx/secrets/<connection-id>-password' \
  < ./<connection-id>-password

# 收紧权限 + 重启服务
docker compose exec lucy chmod 600 /data/lucy/.ktx/secrets/<connection-id>-password
docker compose restart lucy

# 容器内跑通验证
docker compose exec lucy ktx --project-dir /data/lucy connection test <connection-id>

# 生成 manifest 前，先确认 scan.enrichment / LLM / embedding 外部数据流已获授权。
# 未授权时不要执行 ingest，改用受控 Manifest 上传或获批的无 enrichment 扫描路径。
docker compose exec lucy ktx --project-dir /data/lucy ingest <connection-id>

docker compose exec lucy ktx --project-dir /data/lucy admin reindex --force
docker compose exec lucy ktx --project-dir /data/lucy sl validate <source-name> --connection-id <connection-id>
```

如果是 bind mount 部署，宿主机的 `customer-config/` 通常映射为：

```text
customer-config/ktx.yaml             -> /data/lucy/ktx.yaml
customer-config/.ktx/secrets/        -> /data/lucy/.ktx/secrets/
```

WebUI 验收：

| 页面 | 验收点 |
| --- | --- |
| `/connections` | 新连接可见，driver / engine / Schema / enabled table 数量正确 |
| `/connections/test` 或连接卡片 | 连通测试成功；失败时展示可诊断原因 |
| `/connections/enabled-tables` | 只出现本地 manifest 中可选表；启用表范围与 `enabled_tables` 对齐 |
| `/admin/roles` 或 `access.yaml` | role 已授权新连接和目标表 |
| `/admin/audit` | MCP smoke 的 allow / deny 记录可追溯 |

> WebUI 的「刷新本地目录」只重新读取 `ktx.yaml` 与 `semantic-layer/**` YAML。它不会连接物理数据库扫描新表，也不会替代 `ktx ingest` 或受控 manifest 上传。
> 物理库扫描、列变更、Doris / StarRocks 形态识别都靠 `ktx ingest` 或受控 Manifest 上传；新增连接、换驱动、加表后必须在授权数据流下重跑 `ktx ingest` + `ktx admin reindex --force`，或先上传 Manifest 再 reindex，然后回 WebUI 点「刷新本地目录」。

#### Agent 可见性与 ACL 同步

新增连接后，Agent 是否可见由两层配置共同决定，缺一不可：

| 层 | 配置文件 | 控制内容 |
| --- | --- | --- |
| 连接层 | `ktx.yaml` | connection、Schema、`enabled_tables`、secret 路径 |
| 治理层 | `webui/config/access.yaml` | role 的 `allow.connections`、`tableSelectors` 或 `source_scope: catalog_bound`、`tools` |

通用 role 片段（脱敏占位符）：

```yaml
roles:
  <role-id>:
    description: <role-description>
    allow:
      connections:
        - <connection-id>
      tableSelectors:
        - connection: <connection-id>
          schema: <schema>
          names:
            - <table_or_view>
      tools:
        - lucy_catalog
        - lucy_query
        - lucy_read_source
        - lucy_explain_query
        - lucy_freshness
        - lucy_begin_question
```

全启用表预置授权角色 `lucy_admin`（Spec 131／REQ-0170；旧称平台探索／Platform Explorer）使用 `source_scope: catalog_bound`，**不是** WebUI 登录账户、**不是**站点 Admin：

```yaml
roles:
  lucy_admin:
    description: 全启用表（兼容旧称 Platform Explorer／平台探索）：当前全部业务已启用表只读问数，不含平台用量；属授权角色模板，不是站点 Admin／不是第四站点角色
    permission_model_version: 2
    allow:
      connections:
        - "*"
      source_scope: catalog_bound
      tools:
        - lucy_catalog
        - lucy_query
        - lucy_read_source
        # …显式工具清单；禁止 *
```

| Role 类型 | 同连接新增启用表 | 新增 connection |
| --- | --- | --- |
| `tableSelectors.names` | 必须改 `tableSelectors` | 必须改 `allow.connections` + selectors |
| `lucy_admin`（全启用表） | 写入 `enabled_tables` 并完成语义层 + 策略重编译即可（有 `policy_scope_expanded`） | 新连接在策略重编译后自动进入 |
| 其他 `catalog_bound` | 写入 `enabled_tables` 并完成语义层 + 策略重编译即可（有 `policy_scope_expanded`） | **仍必须**写入 `allow.connections` |

新增连接后必须做的同步动作：

| 动作 | 入口 | 落点 |
| --- | --- | --- |
| 在 `access.yaml` 把新连接加进 role | 编辑 YAML 或 WebUI `/admin/roles` | `roles.<role>.allow.connections` |
| 在 `access.yaml` 把新增表加进 role（`names` Role） | 编辑 YAML 或 WebUI `/admin/roles` | `roles.<role>.allow.tableSelectors` |
| `catalog_bound` Role：确认新表已在 `enabled_tables` | `/connections/enabled-tables` | `ktx.yaml`；无需改 names |
| 确认 role 的 `tools` 列表仍含 `lucy_*` 工具 | 编辑 YAML 或 WebUI `/admin/roles` | `roles.<role>.allow.tools` |
| Proxy / MCP 重新加载配置 | 改完保存即生效；如未生效，重启 Proxy | 同进程 Fastify / 容器重启 |
| 跑最小 smoke | `lucy_catalog` + 一条只读 query | 写到 `LUCY_AUDIT_DB` |

常见失败原因（与 `/admin/audit` 决策 reason 对应）：

| 症状 | 首查位置 | 处理 |
| --- | --- | --- |
| WebUI 看不到新连接 | `ktx.yaml`、环境变量 `KTX_PROJECT_ROOT`、容器挂载路径 | 确认运行时实际加载的配置根 |
| 连通测试失败 | host / port / 网络 / 只读账号 / secret 文件路径 | 容器内跑 `ktx connection test`；不要只在宿主机验证 |
| 提示缺失 Manifest | `semantic-layer/<conn>/_schema/<schema>.yaml` | 跑 `ktx ingest` 或上传受控 manifest，再刷新本地目录 |
| 目标表无法纳入启用表范围 | manifest 未包含目标表 | 检查 manifest 内容和 `enabled_tables` 拼写 |
| Agent 看不到新连接 | `webui/config/access.yaml` role | 同步 `connections` 与 `tableSelectors`；等待缓存刷新或重启 Proxy |
| 查询被拒 | `/admin/audit` decision reason | 按下表 `reason` 分类处理 |

| decision_reason | 含义 | 处理 |
| --- | --- | --- |
| `unknown_or_forbidden_connection:<conn>` | connection 缺失或未授权 | 在 role 的 `allow.connections` 加上该 connection |
| `table_forbidden:<table>` | 请求表不在授权范围 | 在 role 的 `allow.tableSelectors` 加上该表 |
| `tool_forbidden` / `tool_forbidden_global` | role 未授权该工具，或命中全局 deny | 调整 `allow.tools` 或 `defaults.deny_tools` |
| `raw_query_forbidden` | `lucy_query` 传入了原始 SQL | 改用 measure / dimension 形式；只在受控场景下用 `lucy_read_source` |

排障命令：

```bash
# 1. 看 access.yaml 是否包含新连接与表
rg -n "roles:|tableSelectors|tools|<connection-id>|<role-id>" webui/config/access.yaml

# 2. 看最近拒绝记录
curl -s "http://127.0.0.1:5174/api/admin/audit?outcome=denied&limit=20"

# 3. 看 connection 是否被加载
ktx --project-dir <PROJECT_ROOT> connection list
```

### 3.3 业务上下文 · 语义层

入口：`/catalog` 语义资产、`/catalog/:conn/:schema/:table` 单表编辑。关联关系在单表编辑器的**「关联」页签**里维护（`?tab=joins`）；`/joins/:conn/:schema/:table` 只是为旧书签保留的跳转页，会自动跳到 `/catalog/:conn/:schema/:table?tab=joins`。

语义层有 manifest / overlay 双层：

| 文件 | 角色 | 写入规则 |
| --- | --- | --- |
| `semantic-layer/<conn>/_schema/<schema>.yaml` | manifest，物理表结构、列、AI 描述 | WebUI 可写 `descriptions.human` 和 joins；不要手写派生列 |
| `semantic-layer/<conn>/<source>.yaml` | overlay，人工业务扩展 | grain、measures、segments、派生 columns、业务补丁 |

Human vs AI 描述隔离：

```yaml
descriptions:
  ai: "KTX/AI 生成的描述"
  human: "人工确认后的业务描述"
```

写入原则：

| 内容 | 写入位置 |
| --- | --- |
| 表描述/字段描述 | manifest 中的 `descriptions.human` |
| grain | overlay `grain:` |
| measures | overlay `measures:` |
| segments | overlay `segments:` |
| 派生列 `expr` | overlay `columns:` |
| 物理列新增 | 重新生成 manifest，不手改 `_schema` |

示例 overlay：

```yaml
grain:
  - order_id
measures:
  - name: total_sales
    expr: sum(sales)
    description: 销售额合计
segments:
  - name: active_rows
    expr: is_deleted = 0
columns:
  - name: order_year
    type: time
    role: time
    expr: YEAR(order_date)
```

保存流程：

1. 单表编辑器修改描述、grain、measures、segments 或 joins。
2. 前端先发 `dryRun:true` 预览 diff。
3. 用户确认后发 `dryRun:false`。
4. 后端通过 `safeWrite` 写入，随后调用 `ktx sl validate <sourceName> --connection-id <conn>`。
5. `/publish/workbench` 查看本次 changed files，并可运行 `Validate changed`。

CLI 验证：

```bash
ktx sl validate superstore_orders --connection-id mysql-aliyun
ktx sl read superstore_orders --connection-id mysql-aliyun
ktx --project-dir <PROJECT_ROOT> admin reindex
```

说明：编辑 YAML 后，`MCP` / `KTX` 检索通常读本地 SQLite 索引；需要让 Agent 搜到新口径时，执行 `ktx admin reindex`。

#### 语义状态与启用表范围状态

`/catalog` 的「语义状态」和 `/connections/enabled-tables` 的「状态」共用 `GET /api/sources` 的 `completion`，但列名回答的问题不同。

| 页面与列 | 回答的问题 | 取值 |
| --- | --- | --- |
| `/catalog`「语义状态」 | 这张表的语义 `YAML` 写到哪了 | `not_started` 未开始、`partial` 部分完成、`done` 已完成、`validation_failed` 校验失败 |
| `/connections/enabled-tables`「状态」 | 有没有进入启用表范围，再叠上完成度 | 先看 `enabled_tables` 勾选 / 草稿 / 无效启用；已启用后再看是否 `done` |

「有没有启用」在语义资产页是另一枚徽章：未进 `enabled_tables` 的表，表名旁标「未启用」，不改「语义状态」列。默认列表只展示已启用表。

同一张已启用且出现在本地 `Manifest` 的表：

| `/catalog` 语义状态 | `/connections/enabled-tables` 状态 |
| --- | --- |
| 未开始 / 部分完成 / 校验失败 | 已启用，待补语义 |
| 已完成 | 已启用，语义完成 |

启用表范围页还会出现草稿与异常态：「待启用」「待禁用」「无效启用」（在 `enabled_tables` 里但本地没有 `Manifest`）。未启用行不展示完成度。

`/overview`「语义覆盖 / N 张表待补语义」用启用表范围这套口径：已启用 ∩ `Manifest`，且 `completion !== done`。`done` 门槛见 [系统概览待处理事项](#overview-action-required)。

#### 为什么要编写语义 YAML

语义层 `YAML` 不是普通配置文件，而是团队与 `Agent` 共同遵守的**可执行分析契约**：

| 概念 | 含义 | 在 Lucy 中的落点 |
| --- | --- | --- |
| 上下文即代码 | `semantic-layer/` 与 `wiki/` 以 Git 可审阅的文件存在，可 diff、可合并 | `WebUI` 保存走 dryRun diff；`/publish/workbench` 查看变更 |
| 可执行语义 | `Agent` 使用已批准的 `measures`、`joins`、`segments`，而不是每次从零拼 `SQL` | `lucy_query` 编译语义查询 |
| 扫描起草、人工精修 | `KTX` ingest 生成 manifest 初稿；业务口径由人在 overlay 与 Wiki 中补齐 | manifest 在 `_schema/`；`grain` / `measures` 等在 overlay |

你编写的每一块语义，最终都会进入编译器：声明 `grain` 与 `join relationship` 错误，会导致 measure 重复计数或查询被拒；只写 `description` 而不写清口径边界，`Agent` 仍可能搜不到或选错 measure。

overlay 各块在运行时的用途：

| `YAML` 块 | `Agent` 运行时用途 |
| --- | --- |
| `grain` | 定义行粒度，防止聚合时重复计数 |
| `measures` | 预定义指标，可直接在语义查询中引用 |
| `segments` | 可复用的筛选片段 |
| `joins` + `relationship` | 编译器选择 join 路径与安全方向 |
| Wiki + `sl_refs` | 口径说明、同义词、例外规则（编译时不读，但 `Agent` 检索时会读） |

#### 推荐编写工作流

大多数语义改动按以下顺序进行（先小改、先验证、再发布）：

1. **发现已有上下文**

   ```bash
   ktx sl --json
   ktx sl "<业务关键词>" --json
   ktx wiki "<口径关键词>" --json --limit 10
   ```

2. **改最小相关文件**——已有 manifest source 补指标走 overlay `semantic-layer/<conn>/<source>.yaml`；口径说明走 `wiki/`。不要一次 diff 里混多个 unrelated 概念。

3. **校验 overlay**

   ```bash
   ktx sl validate <source> --connection-id <conn>
   ```

4. **编译代表性查询**（在执行前先看生成 `SQL`）

   ```bash
   ktx sl query \
     --connection-id <conn> \
     --measure <source>.<measure> \
     --dimension <source>.<time_column> \
     --format sql
   ```

5. **确认可发现性**——用用户可能问的业务措辞再搜一次；必要时补 Wiki `summary` / `tags` 与 measure `description`。

6. **发布与索引**——`WebUI` 发布工作台发布语义资产，或执行 `ktx admin reindex`；用 `sl read` 确认 overlay 已合并。

修复已有口径时，额外建议：

```bash
git diff -- semantic-layer wiki
ktx sl validate <source> --connection-id <conn>
ktx sl query --connection-id <conn> --measure <source>.<measure> --format sql
```

#### grain、join 与 fanout

`KTX` 语义层是编译器：`Agent` 声明要什么 measure / dimension / filter；编译器根据 `YAML` 中的 join 图与 `grain` 生成 `SQL`。因此 **grain 与 relationship 不是可选装饰**，而是防重复计数的硬约束。

| `relationship` | 规划影响 | 典型用法 |
| --- | --- | --- |
| `many_to_one` | 向维度方向扩展行数时通常安全 | 订单 → 客户、订单 → 商品 |
| `one_to_many` | 会放大行数，易触发 fanout | 订单 → 订单明细 |
| `one_to_one` | 键匹配时双向通常安全 | 用户 ↔ 用户档案 |

**fanout（扇出）**：两张事实表通过同一维度 join 时，若先 join 再聚合，一侧事实表的每一行会被另一侧匹配行数放大，measure 会静默翻倍。编译器检测到多 source 的 raw measure 时，会改为「各事实表先按自身 grain 预聚合，再回连维度」——overlay 里缺少正确 `grain` / `relationship` 时，编译结果会与手写 `SQL` 直觉不一致。

```yaml
# ❌ 风险：订单与退款都贡献 measure，但未声明 grain / relationship
measures:
  - name: revenue
    expr: sum(amount)

# ✅ 更好：显式 grain；join 写清 relationship
grain:
  - order_id
joins:
  - to: customers
    on: orders.customer_id = customers.customer_id
    relationship: many_to_one
measures:
  - name: revenue
    expr: sum(case when status != 'refunded' then amount end)
    description: 已完成订单的销售额，不含已退款订单。
```

好 measure 的写法：

- 名称贴近业务用语，但避免同义词堆砌；同义词放 Wiki `tags`。
- `description` 写清包含 / 排除边界（例如「不含退款」「按完成日而非下单日」）。
- 需要行级过滤时用 measure 级 `filter`，不要把本该属于 segment 的逻辑散落到多个 measure。

#### 关联关系编辑（表编辑器「关联」页签）

真实入口是 `/catalog/:conn/:schema/:table` 单表编辑器的**「关联」页签**（或直接带 `?tab=joins`）。`/joins/:conn/:schema/:table` 只是为旧书签保留的跳转页，会自动跳到 `/catalog/:conn/:schema/:table?tab=joins`——它**不是**另一个编辑器。

面板只有两块：**已确认关系**（只读列表，逐行给出目标表、关系类型与 `on` 表达式；**没有删除或编辑按钮**）与**候选关系**（三个动作：保留为候选 / 标记为不采用 / 确认写入语义层）。

**没有手工填写的表单。** 候选字段由启发式生成：对形如 `*_id` 的列去掉 `_id` 后缀、词干加 `s` 猜目标表，生成 `on: "{表}.{列} = {目标表}.{列}"`、`relationship: many_to_one`。关系类型只有 `many_to_one` / `one_to_many` / `one_to_one` 三种（没有 `many_to_many`），也不提供自定义 `on` 表达式的入口。

**落盘位置是 Schema Manifest，不是 overlay。** `joins` 写进 `semantic-layer/<conn>/_schema/<schema>.yaml`，overlay 只承载 grain / measures / segments。⚠️ 页面顶部徽章的提示文字写的是 overlay 文件路径，与实际落盘位置不符——**以 Manifest 为准**。反过来，overlay 里手写的 `joins` 编译器会读，但**界面里看不见**（已确认关系列表只读 Manifest）。

**写入 ≠ 生效**，这是本页最容易误判的一点：

1. 「确认写入语义层」→ `PUT /api/sources/:conn/:schema/:table`；
2. 服务端写盘后跑 `ktx sl validate`（**只校验，不重建索引**）；
3. 前端跳 `/review` → 发布工作台「同步索引并生效」→ `ktx admin reindex`；
4. 核对手段：`ktx sl read <source> --connection-id <conn>`。

`No join path` 的成因链：运行时只认语义层声明的 join 图，不认物理外键；join 图上找不到「measure 的 source → dimension / filter 的 source」这条安全路径时就报这个错。**刚改完关联没做 reindex，是最常见的触发原因**。

其余边界：

- **跨连接关联不可用**：join 在同一连接的 source 集合内解析，跨连接同名表会撞 `hive_source_duplicate_name`。
- **界面没有删除关联的路径**：只能手改 YAML 或走版本恢复。
- 「标记为不采用」只写候选 sidecar（`.ktx-ui/join-candidates.json`），**不写语义层**；它靠连接 / schema / 源表 / 目标表 / `on` 的完整组合精确匹配才生效。
- 关联数量上限与循环依赖检测**不在本仓库**（可能在 `ktx` 编译器侧），手册不对此作保证。

#### overlay 常见字段速查

overlay 在 manifest 之上增量声明业务语义。完整字段表见 [3.7.0 overlay 字段速查（编写辅导）](#yaml-overlay-field-guide) 与 [KTX Writing Context](https://docs.kaelio.com/ktx/docs/guides/writing-context)。

| 组件 | 常用字段 | 说明 |
| --- | --- | --- |
| 列 | `visibility: public / internal / hidden` | `hidden` 列不参与 `Agent` 列表 |
| measure | `filter` | 仅作用于该 measure 的 `SQL` 谓词 |
| join | `alias` | 重复 join 同一目标时区分别名 |
| 派生列 | `columns[].expr` | 必须有 `expr`；不要与 manifest 物理列重名 |

Lucy 与上游 `KTX` 文档的一个关键差异：人工描述写入 `descriptions.human`（不是 `descriptions.user`）；物理列用复数 `descriptions:`，measure / segment 用单数 `description:`。

#### KTX 官方延伸阅读

本节只链外部权威文档，避免与 `KTX` 官方文档双维护。架构与字段细节以官方为准；Lucy 特有的 manifest / overlay 边界仍以本节与 [3.7 YAML 规范与交付验收](#yaml-delivery-standard) 为准。

| 主题 | 建议阅读 | 官方 URL |
| --- | --- | --- |
| 产品定位与双面向架构 | Introduction | https://docs.kaelio.com/ktx/docs/getting-started/introduction |
| 首次安装与 ingest | Quickstart | https://docs.kaelio.com/ktx/docs/getting-started/quickstart |
| 语义 source 与 Wiki 编写 | Writing Context | https://docs.kaelio.com/ktx/docs/guides/writing-context |
| 编译器、join 图与 fanout | Semantic Layer Internals | https://docs.kaelio.com/ktx/docs/concepts/semantic-layer-internals |
| `ktx.yaml` 项目配置 | ktx.yaml reference | https://docs.kaelio.com/ktx/docs/configuration/ktx-yaml |
| `ktx sl` / `validate` / `query` | CLI Reference | https://docs.kaelio.com/ktx/docs/cli-reference |

#### 语义资产范围树（连接与 Schema）

入口：`/catalog`。本节说明该页在 Spec 152 之后的定位方式。

`/catalog` 改为**左侧目录树（连接与 Schema 范围树）+ 右侧语义资产表格**的双栏工作区，用于跨多个连接与 `Schema` 定位语义资产。

**破坏性变更提示**：右侧原有的「连接筛选」与「Schema 筛选」下拉**已移除**，改由左树承担同样的范围选择职责。旧的筛选方式不再可用。

树结构为三层：「全部连接」根节点 → `Connection` 节点 → `Schema` 叶节点，按 `/api/sources` 中的首次出现顺序展示。不含 `Table` 层节点。

| 操作 | 效果 |
| --- | --- |
| 选择根节点 | 清除 `connection` 与 `schema` |
| 选择 `Connection` | 写入 `connection`、清除 `schema`，并展开该分支 |
| 选择 `Schema` | 写入对应的 `connection` 与 `schema`，并展开父 `Connection` |
| 点击展开 / 收起 | 只改变本地展开状态，**不修改 URL，也不改变筛选** |

展开状态默认行为：没有位置深链时所有 `Connection` 初始收起；有有效的 `connection` / `schema` 深链时自动展开所在 `Connection`，之后允许手动收起。**展开状态不持久化**，刷新页面回到默认。

节点计数跟随 `scope`（启用范围）、`completion`（语义状态）与 `q`（搜索）筛选变化，但**不受当前选中的 `Connection` / `Schema` 影响**——这样可以对照「该连接下还剩多少未完成」。计数为 0 的节点仍然展示且可选择。

左树是工作区内的范围选择器，**不是**与全局侧栏等价的第二导航；左树不提供独立搜索，请在右侧表格用搜索框过滤。

`connection` 与 `schema` 仍是 `URL` 上的筛选事实源，页面刷新或分享链接可还原位置。`Connection` 名、`Schema` 名与表名在页面上做了浏览器翻译防御。

本节描述的范围树不适用于「启用表范围」页，也不改变表语义编辑器的行为。

### 3.4 业务上下文 · Wiki

入口：`/wiki`

Wiki 文件位于 `wiki/**/*.md`，使用 Markdown + YAML frontmatter。WebUI 支持列表、编辑、预览、diff、保存。

Frontmatter 字段：

| 字段 | 用途 |
| --- | --- |
| `summary` | 页面摘要 |
| `tags` | 标签 |
| `sl_refs` | 关联语义对象，格式为 `conn/schema/table` |
| `refs` | 外部或内部引用 |
| `usage_mode` | 使用模式说明 |

示例：

```markdown
---
summary: Superstore 订单业务口径
tags:
  - superstore
  - order
sl_refs:
  - mysql-aliyun/dataforai/superstore_orders
refs:
  - docs/runbooks/mysql-comment-maintenance.md
usage_mode: agent_context
---

# Superstore 订单口径

这里写业务定义、限制、常见问题和示例。
```

单表编辑器与 Wiki 的双向联动：

| 行为 | URL |
| --- | --- |
| 从表进入 Wiki | `/wiki?sl_ref=mysql-aliyun/dataforai/superstore_orders` |
| 找到已有关联页 | WebUI 打开匹配 `sl_refs` 的页面 |
| 未找到 | 生成草稿 key，并预填 `frontmatter.sl_refs` |
| 从 Wiki 返回表 | `sl_refs` chip 链到 `/catalog/:conn/:schema/:table` |

保存 API：

```http
PUT /api/wiki/:key
```

```json
{
  "dryRun": true,
  "frontmatter": {
    "summary": "订单口径",
    "sl_refs": ["mysql-aliyun/dataforai/superstore_orders"]
  },
  "content": "# 订单口径\n..."
}
```

安全边界：Wiki key 必须是 `wiki/` 下的相对 `.md` 路径；禁止绝对路径、`..`、非 Markdown 文件。

### 3.5 访问治理 · 角色 / Agent / Token

本节聚焦「角色 / Agent / Token」三层对象关系，先建决策，再打开对应页面；问询记录、break-glass、审计冷热库、`WebUI` 管理员登录等仍在本节内按 H4 查阅。侧栏分组按访问治理主题将这些 H4 与第 3.8 / 3.10 / 3.11 节共用，但深链与正文位置稳定。

向客户／管理员介绍权限体系时，先读 [Lucy 权限管理体系总览](#permission-management-overview) 与 [权限管理常见问题（10 问）](#permission-management-faq-10)；再按下面入口做配置。

#### Lucy 权限管理体系总览

深链：`/help?section=permission-management-overview`。

**阅读边界：** 本节与下方 10 问按 [权限架构文档终稿](design/design-2026-12-03-permission-and-mcp-grant-architecture.md) 解释目标合同。W-A 术语与账户／向导文案、W-B 运行时门禁、W-C 模板／种子／帮助对外主称「全启用表」与 required／open 诚实边界已按 REQ-0170 分波落地代码；浏览器／Docker UAT 仍 NOT RUN，不能据本节认定整条功能已验收通过。用途向导运行时门禁与配套规程自动授权等架构追加项另案。现有入口和兼容名称见下方四场景；当前机器 ID `lucy_admin`／`lucy_ops_reader`／`lucy-ops` 保留。

#### 站点角色 vs 授权角色

深链：`/help?section=site-role-vs-access-role`。

Lucy 的权限不是「一个叫角色的开关」，而是两套概念叠在一起：**谁能登录管站点**，以及 **哪把钥匙能经 MCP 问数／做配置**。帮助与向导主路径须写「站点角色」或「授权角色」，禁止裸用「角色」作唯一说明。

| 概念 | 产品主称 | 管什么 | 落在哪 | 典型对象 |
| --- | --- | --- | --- | --- |
| 站点角色 | 登录账户档位 | 你能不能进 WebUI、能做哪些治理动作 | `/admin/accounts`（`admins.yaml`） | **所有者**（Admin）、**运维**（Ops） |
| 授权角色 | 角色权限 | Agent 能用哪些工具、连哪些表、行怎么收 | `/admin/roles`（`access.yaml` Role） | 销售只读、财务问数、**全启用表**（Platform Explorer）、配置写能力 |
| Agent | Agent | 要对审计负责的「人／机器人」身份 | `/admin/agents` | 通常一人一条主 Agent |
| Token | Token | 某客户端接入的 Bearer 凭证 | `/admin/tokens` 或 Agent 详情 | 过渡期：**一枚 Token 即可**同时承载问数与常用配置（若已授权） |

**Explorer** 是产品第三成员档，通常没有 WebUI 登录账户；默认仅有显式数据面授权，所有者可额外授控制面且人的站点档不变。Agent 有有效控制面写权时可显示为**配置助手**，不是第四站点档；仅概念只读不算写权。旧称 Consumer 已弃用，亦不等同 Tableau Explorer 创作能力。站点档 ≠ 问数 Agent／配置助手等能力称呼。

##### 权限能力矩阵（能做什么／不能做什么）

| 身份或能力包 | WebUI | MCP 问数 | MCP 常用配置（`allow.ops`） | 管登录账户 | 签发宽包／配置写 |
| --- | --- | --- | --- | --- | --- |
| 所有者（Admin） | 全部治理 + 高危发权 | **无**「因为是所有者」自动全局 MCP；需另授授权角色＋Token | 可签发配置写；本人若持 Token 则按该 Token 能力 | 可以 | **仅所有者** |
| 运维（Ops） | 连接／语义／授权角色／Agent／普通 Token／审计等日常治理 | 无默认全库；用已签发的问数 Token | 用已签发且含 `allow.ops` 的 Token（过渡期可与问数同钥） | 不可以 | 不可以（预览可见、提交拒绝） |
| Explorer（纯 MCP） | 默认无账户 | 仅显式授权角色范围内 | 所有者额外显式授权并完成首次转换后可用；人的站点档不变 | 不可以 | 不可以 |
| 全启用表（旧称平台探索／Platform Explorer） | — | 当前全部**业务**已启用表只读问数，**不含平台用量**；仍受 deny／个人行限制／对象 ACL／审计约束 | 模板本身不含；同一 Agent 可另绑控制面授权 | — | 创建／绑定／签发属**所有者高危发权** |
| 窄业务授权角色 | — | 指定工具 × 指定表 × 行授予 | 默认不含 | — | 运维可管窄／部分表包 |

##### 裁决层次（由外到内）

1. **Token 身份**：Bearer → hash → 未吊销 → 未过期 → 解析到 Agent。  
2. **授权角色能力**：Agent 绑定的 Role 按 **数据能力元组** `(工具, 来源表, 行授予)` 取并集；禁止「工具并集 × 表并集」笛卡尔放大。同源行授予 OR，个人行限制在外 AND。  
3. **安全边界**：全局 deny 工具、未启用表、对象 ACL、敏感元数据、并发上限等仍可拒绝。  
4. **审计**：允许／拒绝写入访问日志，含 `decision_reason`。

##### 当前阶段与远期（务必对外说清）

| 阶段 | 装机形态 | 说明 |
| --- | --- | --- |
| **现行（过渡期）** | **单钥**：一人一条主 Agent、客户端配 **一枚** Token | 同一 Token 可同时问数与做常用配置（若所有者已写入 `allow.ops`）。失窃＝读写同时暴露，靠少签发、短 TTL、泄露整钥吊销缓解 |
| **远期** | 问数钥与配置钥分离（双钥） | 启用前另有迁移与主路径补偿；**现在不要求**客户配两条 MCP |

操作细节见下文「什么时候配置角色、Agent 和 Token」「角色工具勾选速查」「权限裁决机制」。

**授权用途与范围：** 问数、全启用表用途只生成数据面授权，保存时拒绝夹带控制面；自定义显式加入控制面时走同一所有者门禁。控制面拆成「连接配置（精确连接）」与「概念只读／概念写入（实例级）」；概念写默认关，选连接 A 不会把概念操作限在 A。平台用量是显式授权的系统内置只读连接，全启用表不自动覆盖；完整平台用量分析还需配套 Skill／Wiki 对象授权。同一对象的 ACL 与工具通道须由同一 Role 同时满足。

**保存结果如何读：** 平台用量分析的配套授权按可恢复步骤提交。只有 Role、选中 Skill／Wiki ACL、工具通道和策略版本都经配置态核对，才可报告完整配置成功；保存无需活 MCP 会话，也不执行真实问数。部分失败须显示实际已完成项与待补齐项，重试先核效果，取消保留已完成授权，清理须单独确认。取消配套规程时只报告 Role 已创建；真实 MCP 可用性另由 UAT 验证。

#### 权限管理常见问题（10 问）

深链：`/help?section=permission-management-faq-10`。

每条含**直接答案**与**为什么这样设计**，便于售前／实施／甲方安全评审对照。

##### 1. 「角色」到底指什么？为什么老说两套角色？

**答：** 产品固定两词——**站点角色**（所有者／运维／Explorer）管「谁能登录、谁能做高危发权」；**授权角色**（角色权限页里的 Role）管「Agent 能问哪些数、能否写配置」。详见 [站点角色 vs 授权角色](#site-role-vs-access-role)。不要在「新建 Agent」或「新建授权角色」里用所有者／运维／Explorer 三个站点档去勾授权。

**为什么：** 混称「角色」时，甲方会以为登录管理员自动等于全库 MCP，或以为改个显示名就能提权。两套概念拆开后，审计与发权边界才说得清。

##### 2. 所有者为什么没有一把「管理员专用 MCP 超级 Token」？

**答：** 所有者**只通过 WebUI**做治理与高危发权；系统**不提供**「因为是所有者」就自动签发的全局 MCP／专用 Admin Bearer。全库感知请用 **全启用表** 授权角色 + 普通 Agent Token（与普通人同一机制）。

**为什么：** 控制台会话被盗 ≠ 立刻得到可脚本化的全局问数／写配置通道；也避免把站点管理员身份和数据面万能钥焊死。

##### 3. 全启用表（Platform Explorer）权限很大，谁能发？运维能自己复制吗？

**答：** 新主称为**全启用表**，覆盖当前全部业务已启用表的只读问数，**不含平台用量**，仍受 deny／个人行限制／对象 ACL／审计约束。模板本身不含写配置与账户治理；同一 Agent 可另绑显式控制面授权。创建／复制／绑定到 Agent／签发对应 Token → **仅所有者**；运维预览可见、提交拒绝。窄业务包仍可由运维日常管理。该高危门禁的实现与验收状态以对应 Spec／测试台为准。

**为什么：** 全启用表宽包接近「库级只读钥匙」，爆破半径大，必须与日常运维发窄包分开；同时又不强迫业务负责人去当站点所有者——所有者代发一把全启用表 Token 即可。

##### 4. 一个 Agent 绑多个授权角色，权限会不会「交叉放大」？

**答：** 不会按「工具并集 × 表并集」放大。生效的是各授权角色 **能力元组并集**：A 只授工具 X＋表 T1、B 只授工具 Y＋表 T2 时，只有 X/T1 与 Y/T2 成交，X/T2、Y/T1 拒绝。同源行授予取 OR；个人行限制再 AND。

**为什么：** 笛卡尔放大是权限事故高发模式；元组并集与现网 ACL 代数一致，也方便在权限预览里按「工具＋表＋行」解释。

##### 5. 我是数据运维，既要 MCP 问数，又要 MCP 做常用配置，怎么配？

**答：** 过渡期按**一条 MCP、一枚有效 Token**配置，数据面与显式控制面授权可同挂主 Agent。目标合同要求：从无任何有效控制面写权转为可写时，所有者先持久吊销全部旧 Token（含过期／停用 Agent 的凭据），确认授权生效后显式重签；Wave-1 与三项概念写统一判断，仅概念只读不算已有写权。已有任意写权后再扩工具／范围须所有者复核，不重复强制整钥吊销。统一转换尚未完成开发／UAT时，不依赖系统自动处理；可使用无历史凭据的独立配置 Agent，或由所有者先显式吊销旧凭据再授予。WebUI 日常治理继续用运维登录账户。

**为什么：** 全产品线当前按单钥设计，降低装机成本；常用配置走既有 `allow.ops` 工具面，不另发明第三套写接口。单钥风险见第 6 问。

##### 6. 单钥不是更危险吗？以后会改成双钥吗？

**答：** 单钥失窃时，问数与写配置会一起暴露——这是**诚实边界**，靠所有者少签发、设到期、泄露即整钥吊销缓解。**双钥（问数钥／配置钥分离）是远期目标**，启用前会单独做迁移与「合法问数不中断」补偿；**现在不要求**客户挂两条 MCP。

**为什么：** 先对齐现行实现与交付习惯，避免文档承诺双钥而现场仍是单钥；远期拆钥时再换安全模型，而不是中途假安全。

##### 7. 行权限、个人限制、启用表，谁说了算？

**答：** 授权角色上的行授予决定「角色允许的行」；Agent 上的**个人行限制**在角色结果之外再收紧（AND）；**启用表范围**决定表是否进入可治理／可问集合；全局 deny 与对象 ACL 仍可一票拒绝。全启用表不豁免这些边界。

**为什么：** 「角色宽、个人窄」才能支持同一授权包挂多人、再按人收口；启用表则把「库里有的表」和「对 Agent 开放的表」分开，避免物理库一扩张就默认裸奔。

##### 8. MCP 报 Access denied，先查什么？

**答：** ① 客户端里的 `decision_reason`；② `/admin/audit` 或拒绝类调用流水；③ 对照 Agent 的实际授权、已启用表、对象 ACL 与 Token 到期／吊销状态。首次写权转换后的旧 Token 不能靠重开会话恢复，须使用所有者重签的新凭据。已有写权扩权若需刷新客户端工具发现，可用原有效 Token 重开会话；这不能代替服务端授权复核。

**为什么：** Proxy 负责实际授权裁决，客户端工具列表可能另有缓存。刷新发现、授权生效与凭据转换是三件事，不能用重新连接替代持久吊销。

##### 9. CFO／COO 要看全库，是不是要加第四种站点角色或做成所有者？

**答：** 不必。由所有者授予 **全启用表**（或等价全启用表宽包）到其 Agent／Token 即可；可多人各一把。他们**不是**第四站点角色，也**不是**所有者。所有者本人若要问数，也建议另持全启用表 Token，与 WebUI 治理分离。

**为什么：** 全库感知是数据面需求，不是站点治理需求；用授权角色表达可吊销、可审计，避免「升所有者」扩大登录面与账户治理面。

##### 10. 人离职或电脑丢失，怎样收权才干净？

**答：** 在 Agent／Token 页**撤销**相关 Token（可「撤销全部」）；需要时停用或删除 Agent；检查是否仍绑定全启用表或 `allow.ops`。过期 Token 也建议显式撤销，避免配置残留。访问日志保留裁决与调用证据，不替代吊销动作。

**为什么：** Token 是接入面最小可吊销单位；只改密码或只删 WebUI 账户，**不会**自动作废已发出的 MCP Bearer——必须走 Token／Agent 生命周期。

入口：

| 页面 | 路径 | 用途 |
| --- | --- | --- |
| Agent 实例 | `/admin/agents` | 创建/禁用 Agent、查看 token 与最近调用 |
| Role 配置 | `/admin/roles` | 管理 role 权限模板和 YAML role |
| 访问日志 | `/admin/audit` | 按用户、工具、source、trace、outcome 查询 |
| MCP 调试台 | `/admin/mcp-playground` | 检查 `Agent` 能不能连上，或者能不能查某张表 |
| 数据源热力 | `/admin/audit-sources` | **已下线**：该路径现在直接重定向到 `/admin/audit`，原「表级调用 / 拒绝分布」热力视图已移除（被 `/admin/usage` 的表排行取代） |
| 审计对账 | `/admin/audit-reconciliation` | Token 凭证与审计活跃身份的差异对账；**不在侧栏**，从治理总览或使用概况深链进入 |
| 配置变更 | `/admin/config-audit` | 查看 `access.yaml`、`ktx.yaml`、`admins.yaml` 等配置变更 |
| 管理员 | `/admin/accounts` | WebUI 登录账户（所有者 / 运维）；仅所有者可增删账户 |

权威配置：

| 文件 | 用途 |
| --- | --- |
| `webui/config/access.yaml` | Agent / Role / MCP `Token` ACL（数据面） |
| `webui/config/admins.yaml` | WebUI 登录账户（控制面；scrypt 密码哈希；无明文） |

#### 什么时候配置角色、Agent 和 Token

深链：`/help?section=admin-role-agent-token-guide`。

访问治理最容易踩的坑，不是「页面在哪」，而是**把三层对象配错层**：该改权限边界时却去发凭证，或同一人每换一台电脑就新建一个 `Agent`。本节按管理员日常决策写：先选对对象，再打开对应页面。

#### 先建立三层对象关系

| 你要解决的问题 | 配什么 | 打开哪里 | 一句话 |
| --- | --- | --- | --- |
| 「这一类人/机器人，能看哪些连接和表、能调哪些 `MCP` 工具？」 | **角色权限**（`Role`） | `/admin/roles` | 可复用的权限边界；被多个 `Agent` 引用 |
| 「张三 / 评测机器人，要对哪次调用负责？」 | **`Agent`** | `/admin/agents` | 接入主体与审计身份；绑定一个或多个角色 |
| 「这台电脑 / 这个 Codex，拿什么 Token 连上 Lucy？」 | **`Token`** | `Agent` 详情 → Token | 接入凭证；同一 `Agent` 下多个 `Token` **权限相同** |

产品口径：**一人一 `Agent`、一 `MCP`；多 `Token` 只负责鉴权，不改变权限。**  
`WebUI` 登录账户（所有者 / 运维）与 `MCP` `Agent` / `Token` 是两套体系，不要混用。

#### 什么时候该配角色

在「权限边界要复用，或要对一类职责做统一收紧/放开」时配角色。

**适合：**

- 新业务域或新连接要对一类使用者开放（如财务只读、评测只读）
- 多个人 / 多个 `Agent` 应共享同一套表范围与工具清单
- 要统一改权：改一次角色，所有引用它的 `Agent` 一起生效
- 需要行级策略时：写在角色上（不要试图用 `Token` 区分行域）

**不适合：**

- 仅为某台笔记本单独开权限 → 发 `Token`，不要为设备造角色
- 把角色当成「某个人」或「`WebUI` 登录名」 → 那是 `Agent` / 登录账户的事

**做法建议：** 角色标识用业务含义（如 `kx_readonly`），写清说明；工具显式列举，禁止 `*`；表尽量精确到表名。按职责勾工具见下节 [角色工具勾选速查](#role-tool-grant-matrix)。正式角色优先；参考模板只用于「复制后改成正式角色」，不要直接当线上权限源。有 `Agent` 引用时先改绑定再删角色。

#### 角色工具勾选速查

深链：`/help?section=role-tool-grant-matrix`。

在 `/admin/roles/new?tab=tools`（或编辑角色的「允许的 MCP 工具」）按职责勾选。图例：`●` 建议开 · `○` 按需 · `—` 不要开。

| 工具 | 只读查询 | 业务问答 | 建模配置 | 控制面 |
| --- | --- | --- | --- | --- |
| `lucy_catalog` | ● | ● | ● | ○ |
| `lucy_begin_question` | ● | ● | ○ | — |
| `lucy_continue_question` | ● | ● | ○ | — |
| `lucy_read_source` | ● | ● | ● | — |
| `lucy_query` | ● | ● | ● | — |
| `lucy_explain_query` | ● | ● | ● | — |
| `lucy_freshness` | ● | ● | ○ | — |
| `wiki_search` / `wiki_read` | — | ● | ○ | — |
| `lucy_skill_search` / `lucy_skill_read` | — | ●¹ | ○ | — |
| `entity_details` | ○ | ○ | ○ | — |
| `connection_list` | ○ | ○ | ○ | ○ |
| `sl_validate` | — | — | ● | — |
| `lucy_ops_connection_tables` | — | — | — | ●² |
| `lucy_ops_source_import` | — | — | — | ●² |
| `lucy_ops_concept_list` | — | — | — | ○³ |
| `lucy_ops_concept_show` | — | — | — | ○³ |
| `lucy_ops_concept_summary` | — | — | — | ○³ |
| `lucy_ops_concept_scan` | — | — | — | ○⁴ |
| `lucy_ops_concept_set_canonical` | — | — | — | ○⁴ |
| `lucy_ops_concept_reject` | — | — | — | ○⁴ |

¹ 环境里已有已发布业务 Skill 时再开；没有就保持 `—`。<br>
² **控制面·连接配置**（Wave-1）：经 `allow.ops` 精确授权连接；常用配置写的默认包。<br>
³ **控制面·概念只读**：实例级，不被所选业务连接限域；与连接配置分授。<br>
⁴ **控制面·概念写入**：须单独明示；建议默认关；首次获写权须按统一转换处理 Token（向导未交付前由所有者手工吊销旧钥再签发）。

**怎么用**

- **业务问答**（新建默认）：只读查询 + Wiki；有 Skill 再加 Skill。产品合同见 [`lucy-20261104-role-create-business-qa-defaults-spec.md`](../specs/lucy-20261104-role-create-business-qa-defaults-spec.md)。**不要**把控制面工具写进普通问数角色。
- **只读查询**：点页面「只读问答」收窄为纯查数。
- **建模配置**：查数工具 + `sl_validate`；Wiki / Skill 按需。指语义配置校验，不是数据库物理建模。
- **控制面**：`lucy_ops_*` 走独立的 `allow.ops` 授权轴（精确连接／概念分档），**不是**「允许的 MCP 工具」里的 `allow.tools` 勾选。可做成独立授权角色，再绑到同一 `Agent`（过渡期单钥允许问数与配置写同钥）；不要假定用途向导已自动分档——向导未交付前由所有者手工发权。概念只读与概念写入须分授；连接配置（Wave-1）与概念写入不是同一包。

探索辅助默认全不勾，仅探索型角色按需：`dictionary_search`、`discover_data`、`kx_catalog`、`lucy_certified_route`、`lucy_report_template`。  
系统禁止授予（无勾选框）：原始 SQL、`sl_query` / `sl_read_source`、记忆注入。表范围仍要单独配置；问数工具勾齐但表为空时仍查不了数。

#### 什么时候该配 Agent

在「有一个要对审计负责的接入主体」时配 `Agent`。

**适合：**

- 新同事或新团队开始用 Lucy 做数据问答
- 独立业务机器人（评测、值班）需要单独身份与日志
- 同一人需要两套互斥权限边界（如日常只读 vs 含敏感表）→ **两个 `Agent`**，各绑不同角色

**不适合：**

- 同一人多设备 / 多客户端（笔记本、台式机、Cursor、Codex）→ **一个 `Agent`，多个 `Token`**
- 只想临时试调 `MCP` → 优先用 `/admin/mcp-playground` 受控试调；正式交付再为负责人建 `Agent`

**做法建议：** 新建时必须先选好角色，并看清权限预览再保存。人级再收紧用 `Agent` 强制约束（与角色行授予做交集），不要把「只给张三更严」写进全组共用角色。离职或下线：先禁用 → 撤销全部 `Token` → 再删除。

#### 什么时候该配 Token

在「某个客户端要真正连上 `MCP`」时配 `Token`。

**适合：**

- 新设备或新客户端首次接入
- 怀疑泄露、长期未用、人员交接 → 新建并撤销旧 `Token`（轮换）
- 新建客户端凭据 → 必须设置 `expires_at`；管理页默认 365 天，最长 365 天
- 快到期或已过期（未吊销）→ 管理员可**续期**（只改 `expires_at`，客户端无需换明文）；怀疑泄露 → **换签**（新建）并吊销旧 Token

**不适合：**

- 用不同 `Token` 表达不同权限（当前模型下同 `Agent` 同权；需要隔离就拆 `Agent`）
- 把 `Token` 当 `WebUI` 登录密码，或把 `KTX_INTERNAL_TOKEN` 发给外部客户端

**做法建议：** 明文只在创建时出现一次，立刻放进客户端凭据库，不要进仓库或长期聊天记录。一设备（或一客户端）一个 `Token`，用标签 / 设备名备注区分。列表页「复制 `MCP` 配置」只含占位符，不要二次粘贴历史明文。到期后 Proxy 会 401；仍建议在 Admin 显式撤销，避免配置残留。

#### 场景速查

深链：`/help?section=role-agent-token-scenarios`。

先找到与你最接近的场景，再按步骤开通。**登录账户、授权角色、Agent、Token 分别创建：有治理账户不等于已有问数权限，生成 Token 也不会自动增加数据权限。**

以下使用当前控制台入口。对外主称已统一为「全启用表」（兼容旧称平台探索／Platform Explorer；机器 ID 仍为 `lucy_admin`）；「平台用量分析」兼容旧称「运维问数角色」（`lucy_ops_reader`），其连接 ID 为 `lucy-ops`。存量客户已落盘 formal Role 的说明字段可能仍是历史文案，不由 ensure 静默改写。新用途向导、三件套自动补授权等架构追加项尚未交付时，不能假定系统会自动完成这些操作；先使用下面已有入口，由所有者负责宽包及控制面发权。

| 你是谁 | 可以做什么 | 本场景的边界 | 谁准备账户与授权 |
| --- | --- | --- | --- |
| 平台所有者：最大的管理员 | 管登录账户、全局治理与高危发权；另授本人 Agent 后可问数 | 所有者身份不自动产生超级 MCP Token | 首位所有者初始化；后续由已有所有者创建 |
| 运维人员：配置平台，也消费数据 | 控制台日常治理；用本人 Agent 查询获授业务数据与平台用量 | 不管理他人登录账户；宽包／控制面由所有者发权 | 所有者创建运维账户；普通窄问数授权由运维或所有者配置 |
| 普通数据消费者 | 在客户端查询指定表、指定行，阅读获授业务规程 | 不授予平台配置写权限，也不开放其他业务数据 | 运维或所有者准备授权角色、Agent 与 Token |
| 平台使用分析人员 | 分析获授的平台活跃、访问和表采用情况 | 不因查看用量就获得运维身份、业务全表或配置写权限 | 运维或所有者准备显式用量授权 |

##### 场景一：我是平台最大的管理员

**能做什么：**以「所有者」登录控制台，管理账户，维护全局配置，并负责全启用表宽包和控制面授权的发放。

**不能仅凭身份做什么：**直接在客户端访问全部数据。本人也需要 Agent、实际授权角色与 Token；全启用表仍受启用表范围、全局拒绝、个人行限制和对象授权约束，且不自动包含平台用量。

**谁来创建：**实例首次使用时按[管理员登录与初始化](#admin-webui-login)建立首位所有者；已有实例由另一位所有者创建后续所有者账户。运维不能管理其他登录账户。

**怎么操作：**

1. 已有所有者进入「系统设置 → 登录账户」`/admin/accounts`，点击「新建账户」，填写信息并明确选择「所有者」，预览／确认保存。不要在「新建 Agent」中创建登录账户。
2. 如本人只做控制台治理，到此即可；如本人也要问数，进入「访问治理 → 角色权限」`/admin/roles`，准备所需业务范围的正式授权角色。参考模板须先「基于此新建」为正式角色才能绑定。
3. 需要全业务表时由所有者发放全启用表宽包；需要查询平台使用情况时，另准备平台用量分析授权，不把两者当成同一项权限。
4. 进入「访问治理 → Agent」`/admin/agents`，创建本人 Agent 并绑定所需正式授权角色。在 Agent 详情的「Token」中点击「生成新 Token」，再交给本人客户端使用。

**配好后检查：**控制台能管理账户；本人客户端只能访问 Agent 实际获授的数据。只有登录账户而没有问数凭据时，不能问数是正常边界。

##### 场景二：我是运维人员，要配置平台，也要自己问数

**能做什么：**用「运维」登录账户管理连接、启用表、语义、窄授权角色与行权限；用本人 Agent 查询获授业务数据；显式获授平台用量后，还能在客户端分析平台使用情况。

**不能做什么：**管理其他登录账户、自行升级为所有者，或自行给自己发全启用表／控制面权限。WebUI 的治理权限不自动变成 MCP 配置写权限。

**谁来创建：**所有者建立运维登录账户；运维或所有者准备普通窄问数及平台用量授权；宽包和控制面权限由所有者负责授予。

**怎么操作：**

1. 所有者进入 `/admin/accounts`，为运维人员新建账户，站点角色选择「运维」。运维人员用这个账户登录控制台。
2. 运维或所有者进入 `/admin/roles`，新建「销售运维问数」等正式授权角色，选择实际需要的连接、表、工具及行范围。若确需全部已启用业务表，转由所有者发放宽包。
3. 要用 MCP 查看平台用量，再从旧称「运维问数角色」的参考模板创建正式角色，确认用量源与配套 Skill／Wiki 对象授权。复制表和工具不会自动复制对象 ACL 中的角色名，详见[平台用量授权四步](#ops-governance-grants)。
4. 在 `/admin/agents` 创建本人 Agent，绑定业务问数和平台用量两个所需授权角色；已有本人 Agent 时直接追加绑定。需要对本人持续收紧行范围时，在 Agent 详情配置「个人行限制」。
5. 日常连接、语义、授权角色和行权限管理先使用对应 WebUI 工作台。若还需 MCP 配置写，由所有者绑定实例已配置的控制面授权角色，明确授权连接和工具；实例尚未提供该配置流程时，继续使用 WebUI，不把控制面工具勾入普通问数工具清单。
6. 首次增加写权时，由所有者先撤销本人 Agent 的全部旧 Token，确认吊销后再授予写权，生效后签发新 Token，并更新所有客户端。不要假定旧只读 Token 会保持只读，也不要假定当前版本已自动完成凭据转换。
7. 把接入地址和 Token 配到客户端。同一主 Agent 可以组合业务问数、平台用量和已获授的配置能力，日常兼岗不要求配置两条 Lucy MCP。

**配置写的范围：**连接配置工具仅覆盖获授连接的启用表维护、源表语义导入／恢复，不代表所有控制台治理动作都有 MCP 写工具。概念权限须另授；概念写入针对全实例概念库，不受所选业务连接限域，首次获得写权同样先处理旧 Token。

**配好后检查：**能查询获授业务数据和平台用量；若授予配置写，获授连接可操作，其他连接被拒绝。控制台治理、业务问数、平台用量和配置写分别检查，不能用其中一项成功代替其他项。

##### 场景三：我是普通员工，用客户端问业务数据

**能做什么：**在支持接入 Lucy 的客户端中查询指定表和允许的行，阅读获授的业务 Skill／Wiki。例如华东销售人员小周只能分析华东销售数据。

**不能做什么：**读取未授权表或其他区域数据，修改连接、语义和权限配置，或通过更换客户端扩大权限。本场景通常不创建 WebUI 登录账户。

**谁来创建：**运维或所有者准备窄问数授权角色、Agent 和 Token；数据消费者只负责配置自己的客户端。范围覆盖全部已启用业务表时转由所有者发放宽包。

**怎么操作：**

1. 管理员在 `/admin/roles` 新建「销售问数」正式授权角色，选择所需连接和销售表，配置业务问数工具，不加入控制面工具。
2. 全组都只看华东时，在授权角色的表授权中配置华东行策略；多人共用业务授权、各自区域不同时，在各自 Agent 详情配置「个人行限制」。Token 名称不能表达行权限。角色间行授予会取并集，须检查小周是否还绑定了其他宽角色。
3. 在相关 Skill／Wiki 的对象授权中加入该正式角色，并确认这个角色也有对应的发现／读取工具通道；不能用 A 角色的工具拼接 B 角色的对象授权。
4. 在 `/admin/agents` 新建小周 Agent，绑定正式授权角色，核对「权限预览」及个人行限制。在该 Agent 的「Token」中生成凭据，交给小周。
5. 小周在 Claude Code、OpenClaw、Cursor 等所用客户端中填写管理员提供的 Lucy MCP 地址与 Token。按该客户端实际支持的连接方式配置，地址与凭据用法见[客户端接入指南](#mcp-integration)；本文不表示各客户端所有版本均已验证。
6. 用小周的凭据查询华东销售数据，再尝试其他区域、未授权表及配置写入，核对结果边界。权限不足时把业务需求和失败信息交给管理员调整，不靠修改提示词绕过。

**多客户端怎么配：**同一人通常保留一个 Agent，按客户端或设备签发不同 Token 便于撤销；同一 Agent 下各 Token 权限相同。确需一端只读、另一端可写时，须使用不同权限的 Agent，不能只把 Token 分别命名为“只读”和“可写”。

##### 场景四：我只想看平台使用情况，不负责配置平台

**能做什么：**查询获授的平台用量源，分析“最近谁在使用平台”“哪些授权没人用”“哪些表近窗没访问”，并阅读配套规程。

**不能做什么：**因此获得运维登录权限、全公司业务数据或配置写权限。平台用量与业务表分别授权，不必为了查看用量把分析师升级成运维或所有者。

**谁来创建：**运维或所有者准备普通平台用量问数授权及凭据；另需业务全表或控制面时，才由所有者办理对应发权。

**怎么操作：**

1. 在 `/admin/roles` 找到平台用量参考模板（旧称「运维问数角色」），选择「基于此新建」，创建正式授权角色并确认所需源。
2. 同步给新 Role id 授予配套 Skill 与 Wiki 对象访问，并检查同角色工具通道。不能只看到 Role 创建成功就认为整套问数规程已经可用。
3. 在 `/admin/agents` 新建分析师本人 Agent，或给其已有 Agent 追加该正式角色；在详情中生成 Token 并交给本人配置客户端。
4. 用新 Agent 的凭据检查：能发现并读取配套规程，能查询获授平台用量；未授业务数据与配置写入仍被拒绝。需要业务全表时由所有者另绑宽包，站点档不因此变化。

##### 其他日常情况怎么处理

| 你遇到的情况 | 配 / 改什么 |
| --- | --- |
| 「财务只读能查哪些表、哪些工具」变了 | 改 **角色** |
| 「张三要开始用 Lucy」 | 建 **`Agent`**（绑已有角色）+ 签发 **`Token`** |
| 「张三换了电脑 / 新开 Cursor」 | 只加 **`Token`** |
| 「张三比同组其他人少看一张敏感表」 | 用更窄角色，或在该 `Agent` 上加强制约束；**不是**发特殊 `Token` |
| 「这台机器的 Token 可能泄露」 | **撤销**该 `Token` 并重发 |
| 「评测机器人整体下线」 | **禁用** `Agent` 并撤光其 `Token` |

#### 推荐操作顺序

```diagram:access-setup-order
连接 / 语义 / 启用表已就绪
        ↓
① 配置角色（权限边界）     →  /admin/roles
        ↓
② 创建 Agent 并绑定角色     →  /admin/agents
        ↓
③ 为 Agent 签发 Token      →  Agent 详情 → Token
        ↓
④ 客户端配置 MCP URL + Bearer →  smoke；在 /admin/audit 确认 allow
```

日常扩权：改角色（或给 `Agent` 加角色）→ 用权限预览 / `MCP` 调试台确认 → **新开** `MCP` session（旧 session 不会自动刷新 Visible Scope）。  
日常新电脑：只新建 `Token`，不要新建角色或 `Agent`。

#### 常见误区

1. 每个设备建一个 `Agent` → 审计碎片化；应一 `Agent` 多 `Token`。
2. 每个 `Agent` 手搓一份私有权限、从不建角色 → 改权成本高、边界易漂移。
3. 指望 `Token` 做表级 / 行级差异 → 当前不支持；需要隔离就拆 `Agent`。
4. 改完角色后旧客户端仍拒访 → 扩权后需新开 session。
5. 把 `WebUI` 登录与 `MCP` `Bearer` 混用 → 两套凭证，互不登录对方系统。

YAML 结构、签发规则与裁决链路见本节后续三节：[Role-first 模型](#role-first-model)、[Token 发行规则](#token-issuance-policy)、[权限裁决机制](#permission-decision-flow)；调用与审计留痕见 [问题簇审计](#question-cluster-audit)。客户端粘贴配置见 [4. Agent / 客户端接入指南](#mcp-integration)。脚本开通（不点 WebUI）见 [用 Admin API 脚本开通（Agent／Token）](#admin-api-script-provisioning)。

#### 问询记录与调用流水怎么选、怎么导出

深链：`/help?section=admin-audit-turns-vs-calls`。

访问日志有两个审计粒度：**问询记录**用于看一次用户问询的整体链路，**调用流水**用于看单次工具调用的取证细节。两者通过「问询 ID」关联。

```text
1 条问询记录 -> N 条调用流水
```

| 要回答的问题 | 看哪个页签 | 用哪个导出 | 一行代表什么 |
| --- | --- | --- | --- |
| 用户问了什么、整体是否成功？ | 问询记录 | 导出问询记录 | 一次用户问询 |
| 这次问询涉及哪些表、用了几个工具、有没有慢调用？ | 问询记录 | 导出问询记录 | 一次用户问询 |
| 哪个工具调用失败、被拒或变慢？ | 调用流水 | 导出调用流水 | 一次工具调用 |
| 要看裁决原因、访问上下文或生成 SQL？ | 调用流水 | 导出调用流水 | 一次工具调用 |
| 要做离线审计闭环与完整性对账？ | 调用流水 / 审计证据包 | 导出审计证据包 | 多个审计文件 + Manifest |

导出时遵循当前筛选条件。「导出问询记录」保留来源标记：`用户原始问询` 来自客户端上报，`系统推断问询` 来自调用流水聚类；不要把推断问询当作用户原文。「导出调用流水」沿用 `access_log` 明细字段，包含工具、裁决原因、生成 SQL、访问上下文、`request_id` 与 `trace_id` 等事件级信息。

CSV 文件名带秒级时间戳和流水号，避免浏览器生成 `(1)` 这类不可审计版本名：

| 导出 | 文件名样式 |
| --- | --- |
| 导出问询记录 | `audit-turns-YYYYMMDD-HHmmss-000001.csv` |
| 导出调用流水 | `audit-calls-YYYYMMDD-HHmmss-000001.csv` |
| 字段说明 | `audit-turns-fields-YYYYMMDD-HHmmss-000001.json` / `audit-calls-fields-YYYYMMDD-HHmmss-000001.json` |

时间字段采用双轨：`本地时间` 使用 `Asia/Shanghai` 的 `YYYY-MM-DD HH:mm:ss`，方便人工阅读和 Excel 解析；`UTC` 原始字段保留用于跨时区对账、证据复核和脚本处理。调用流水 CSV 中 `ts` 是原始 UTC，`ts_local` 是本地时间；问询记录 CSV 中「开始时间」「结束时间」是本地时间，「开始时间 UTC」「结束时间 UTC」是原始值。

页面上的「字段说明」会下载当前页签对应的 JSON 元数据，解释每一列的含义、格式和触发条件。正式离线审计仍优先下载「导出审计证据包」，字段说明用于帮助人工 review 单个 CSV。

排查建议：

1. 先在「问询记录」找到异常问询，复制「问询 ID」。
2. 切到「调用流水」用同一个「问询 ID」筛选。
3. 查看具体事件的工具、裁决原因、生成 SQL 和耗时。
4. 需要离线复核时，同时导出问询记录与调用流水；正式审计再导出审计证据包。

#### 问询种类与访问等级（审计面口径）

访问日志与访问关系图用**同一套**问询种类与访问等级词汇来描述「这次访问算什么」，两个页面可以互相印证。

**问询 ID 现在是流水号。** 「问询 ID」列显示的是审计库分配的**递增纯数字**（`inquiry_no`），不再是原始 `turn_id`；原始 `turn_id` 作为次要信息保留（鼠标悬停可见「推断问询 ID」）。这个改动让编号稳定可排序、可直接对外引用。

| 场景 | 表现 |
| --- | --- |
| 页面显示 | 递增纯数字，可复制 |
| 关键框检索 | 纯数字按**问询流水号**解析；也能接受事件 `ID` 或原始 `turn_id`（Spec 106 共享键框） |
| 历史数据 | 首次读取时回填编号，由 `inquiry_serial_meta` 的 `high_water` 与 `backfill_complete` 标记守护 |
| 编号缺失 | 显示占位标记，不是「0」 |
| 回填异常 | **fail-closed**：有编号但缺 `backfill_complete` 标记时直接报错，不静默继续 |

**问询种类（`inquiryKind`）**——一次问询属于哪一类：

| 取值 | 显示 | 判定依据 |
| --- | --- | --- |
| `real` | 真实问询 | 客户端通过 `lucy_begin_question` 上报（`source=reported` 或来源标记为 `reported` / `reported_tool`） |
| `unreported_query` | 未上报问询 | 客户端没上报，但按时间窗口聚类推断出问法 |
| `session_visit` | 会话访问 | 只建立了会话、没有实际问法 |

筛选档多一个 `management`（**默认**）：它等于「真实问询 + 未上报问询」，即排除会话访问。另有 `all` 包含全部。**默认档不含会话访问**，所以默认看到的调用流水里没有纯握手流量。

**访问等级（`accessGrade`）**——一次调用按工具名归入**互斥**的一档：

| 等级 | 含义 | 覆盖的工具 |
| --- | --- | --- |
| `connect` | 协议握手 | `MCP` 协议方法（含 `server/*`） |
| `browse` | 浏览目录 | `lucy_catalog`、`kx_catalog`、`connection_list`、`dictionary_search`、`discover_data`、`lucy_skill_search` |
| `prepare` | 读上下文 | `wiki_search`、`wiki_read`、`lucy_skill_read`、`lucy_read_source`、`lucy_freshness`、`entity_details`、`sl_validate`、`resources/read`、`prompts/get` |
| `ask` | 标记问询 | `lucy_begin_question`（这一行本身不算一次真实提问） |
| `query` | 取事实 | `lucy_query`、`lucy_explain_query`、`lucy_certified_route`、`lucy_report_template` |
| `control` | 控制面 | `lucy_ops_*` 批量维护工具 |
| `unclassified` | 未归类 | 工具名为空或未知 |

三个口径要点：

1. **等级是互斥的**，一个工具只属于一档；空或未知的工具名归 `unclassified`，**不会**顺延到 `query` 或 `ask`。
2. `prepare` 与 `query` 的分界是「读上下文 vs 取事实」：读 wiki、读 source 都算 `prepare`，不算一次完成的数据查询。
3. **访问关系图与访问日志共用词汇与缺省**，但**人口不同**：图的主体是真实表访问，日志的默认调用流水是原始审计人口。所以图上的「访问路径数」与日志的「调用次数」不是同一个数，不能互相替代。

#### 审计对账（/admin/audit-reconciliation）

它回答一个治理问题：**「已下发的 Token 凭证」与「审计事实里实际活跃的身份」对不上时，差在哪里、差多少、能不能下结论。**

**这个页面不在侧栏。** 深链入口有两个：治理总览页 Token 差异卡片下方的提示条，以及使用概况页出现「活跃数 > 配置数」时的提示（见 [使用概况（/admin/usage）](#admin-usage)）。

对的是哪两边：

| 边 | 口径 |
| --- | --- |
| 配置侧 | `webui/config/access.yaml` 里的 Token 凭证快照，归一化为 `sha256:` 前 19 字符的身份 |
| 事实侧 | 审计热库 `access_log` 在时间窗内、**有至少一个独立工具调用**的身份（协议事件单独计数并排除，不偷换分母） |

四个差异集合：

| 集合 | 含义 |
| --- | --- |
| 已配置未活跃 | 配置里有、窗口内没有工具调用 |
| 活跃但当前配置不可见 | 事实里有、当前配置快照里没有 |
| 已停用或已删除 | 配置里 `enabled=false` 或已过期 |
| 身份未核验 | 无法建立持久身份（缺身份或历史映射不可核验）；**不依赖配置快照，始终可观测** |

**三条不能搞混的口径**：

1. **不可观测 ≠ 0。** 配置读不到时，前三个集合的计数是空值，页面显示「不可观测（未采集）」并明示这**不等于「没有差异」**。空值、0、未知三者严格分开。
2. **「活跃数 > 配置数」不自动等于数据异常。** 只有「配置可观测 + 身份口径无歧义 + 存在未被停用/删除解释的额外集合 + 无身份未核验调用」四条同时成立才判为异常，否则只给「尚未判定为数据异常」。
3. **活跃率的分母不可证明时不显示 0% 或 100%**，写「启用表总数暂不可用」。

页面五块：Token 对账 / 差异集合 / 完整使用明细（游标分页，底部显示「已返回 X / 匹配 Y」）/ 表排行（逐条给完整的 连接 + Schema + 表 三元组，不截断、不收成「等 N 个」）/ 单问询对账（输入问询 ID，回车返回原始 JSON 全文）。

**降级态是本页最重要的一条**：当账本上界 S 的精确证明在四个维度上任一不可证明时，正式模式返回 409，前端**自动改用诊断视图重试**，页面顶部显示红条「本页展示的是**诊断视图**，不作为完整对账结论」并列出缺失项。

其余硬约束：

| 项 | 值 |
| --- | --- |
| 时间窗 | 只接受 24 / 168 / 720 小时，其它值 400 |
| 投影追平 | `access_log` 投影必须追平账本上界 S，超时上限 60 秒；未追平时正式模式 409 |
| 分页 | 服务端默认 50 条、上限 500；页面只显示「还有更多（按游标分页）」，**没有翻页按钮** |
| 导出 | 「导出对账证据包」下载到的是 **JSON**（内含 5 个 CSV 的文本与 Manifest），不是 CSV 文件，需自行拆出 |
| 导出口径 | 导出链接不带模式参数，as-of 不可证明时导出直接 409，而页面数据可能已降级为诊断视图——**两者口径可能不一致** |

**权限：只需登录，不要求 `owner`**（运维也能读）。但**每一次读取都会写一条 meta-audit 留痕**；安全账本不可用或写入失败时返回 503，**不静默放行**。

与相邻页面的分工：

| 页面 | 回答什么 |
| --- | --- |
| `/admin/audit` 访问日志 | 谁调了什么（逐次问询 / 逐次工具调用的明细事实） |
| `/admin/audit-reconciliation` 本页 | 身份级差异 + 完整表身份排行 + 证据包；需要逐条明细时回到访问日志 |
| `/admin/usage` 使用概况 | 活跃率概览；出现「活跃 > 配置」时深链到本页 |

#### WebUI 管理员登录

Lucy 是自托管控制面：管理面登录与 SaaS「邮箱注册 / 邮箱找回」不同。控制面账户只有两级（与 MCP Agent Role 无关）：

| 角色 id | UI 主术语 | 日常职责 | 不能做 |
| --- | --- | --- | --- |
| `owner` | 所有者 | 全部 WebUI 日常工作 + **登录账户治理**（增删改其他登录账户、指定所有者） | — |
| `operator` | 运维 | 连接、语义 / Wiki / 发布、质量评测、Agent / Role / Token、访问日志与配置审计 | 管理其他 WebUI 登录账户 |

权限矩阵（控制面）：

| 能力 | 所有者 | 运维 |
| --- | --- | --- |
| 数据库连接 / 启用表 / ingest | ✓ | ✓ |
| 语义层 / Wiki / 发布工作台 | ✓ | ✓ |
| 评测用例 / 运行 / 趋势监控 | ✓ | ✓ |
| Agent、Role（`access.yaml`）、Token 发行与撤销 | ✓ | ✓ |
| 访问日志 / 配置审计 / MCP 调试台 | ✓ | ✓ |
| `/admin/accounts` 登录账户增删改 | ✓ | ✗ |

说明：运维即可完成「连接、配置语义、质量评测、添加和管理 Agent Role」等日常工作；所有者额外负责控制面账户与 break-glass 相关治理。旧配置里的 `role: admin` 读入时等价于 `operator`。

| 模式 | 条件 | 行为 |
| --- | --- | --- |
| 开放（`open`） | 无启用中的登录账户，且未设 `LUCY_WEBUI_AUTH=required` | 不强制登录；配置审计 actor 为「本机管理员」；**不提供账户隔离**，不能借开放模式宣称 Admin／Ops 权限门禁已通过（REQ-0170 SC-18c） |
| 引导（`bootstrap`） | 无启用中的登录账户，且 `LUCY_WEBUI_AUTH=required` | 打开 `/login` 创建首个**所有者** |
| 需登录（`required`） | 至少一名启用登录账户 | 除公开路由外需有效会话 Cookie；站点角色仅 Admin（所有者）与 Ops（运维）两档，高危发权／账户治理与日常治理分路径验收（REQ-0170 SC-18b） |

推荐正式部署：

1. 设置 `LUCY_WEBUI_AUTH=required`（可选同时设置 `LUCY_WEBUI_SESSION_SECRET`）。
2. 打开 `/login`，创建首个所有者（登录账户 + 密码，至少 10 字符）。
3. 在「登录账户」页添加运维账户（默认角色为运维）；按需再添加备用所有者。

密码只存 `password_hash`（`scrypt:<salt>:<hash>`），**不能从配置反推明文**，也**没有邮箱找回**。

#### 丢失管理员账号或密码时如何恢复（break-glass）

适用：全部 WebUI 管理员凭据丢失、或只剩无法登录的账户。这是**运维 break-glass**，依赖能读写部署配置卷 / 主机的人；完成后应记入变更审计。

**优先路径 A — 仍有可登录的所有者**

1. 用其他所有者登录 WebUI。
2. 打开 `/admin/accounts`，为遗忘账户重置密码，或禁用后新建。
3. 确认配置审计里出现 `admin_patch` / `admin_create` 记录。

**路径 B — 无人可登录（配置卷恢复）**

1. 在部署机上备份当前文件：
   ```bash
   cp webui/config/admins.yaml webui/config/admins.yaml.bak.$(date +%Y%m%d%H%M%S)
   ```
2. 清空启用中的管理员。任选其一：
   - 将 `admins:` 改为空列表：
     ```yaml
     version: "1"
     admins: []
     ```
   - 或临时移走 / 删除 `webui/config/admins.yaml`（进程会按空配置处理）。
3. 确认 `LUCY_WEBUI_AUTH=required`（正式环境建议保持），重启 WebUI 进程 / Pod。
4. 打开 `/login`，重新 **创建首个所有者**（bootstrap）。
5. 立即再创建至少一名备用所有者；轮换相关会话（可选：删除 `.ktx-ui/webui-session-secret` 使旧 Cookie 失效，需同步重启）。
6. 在工单 / 变更记录中写明：操作人、时间、备份路径、新所有者 id（**不要**写密码）。

**不要做的事**

| 错误做法 | 原因 |
| --- | --- |
| 期待邮箱验证码 / 「忘记密码」链接 | 产品不提供；自托管默认无出网 SMTP 契约 |
| 手改 `password_hash` 为明文 | 校验只认 `scrypt:…`；明文无效 |
| 把 `LUCY_WEBUI_AUTH=off` 当作长期方案 | 仅调试；会重新开放匿名管理面 |
| 与 MCP Agent `Token` 混用 | Agent `Token` 不能登录 WebUI；WebUI 会话不能当 MCP Bearer |

保护建议：限制谁能读写 `webui/config/admins.yaml` 与 customer-config 卷；break-glass 按双人 / 变更单执行。

#### Role-first 模型

```yaml
roles:
  kx_readonly:
    description: KX 财务数据只读问答
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - kx_dim_company
            - kx_fact_financial_amount
      tools:
        - lucy_catalog
        - lucy_query
        - lucy_read_source
        - lucy_explain_query
        - lucy_freshness
        - lucy_begin_question

users:
  - id: analyst_agent
    name: Analyst Agent
    enabled: true
    role: kx_readonly
    tokens:
      - hash: sha256:<hex>
        label: laptop
        created: 2026-07-29

defaults:
  deny_tools:
    - sql_execution
    - memory_ingest
    - memory_ingest_status
```

#### Token 发行规则

| 操作 | 行为 |
| --- | --- |
| 新建 token | 生成 32 字节随机明文；必须设置 `expires_at`（默认 365 天、最长 365 天）；HTTP 响应只显示一次且禁止缓存；同步写入固定截断 `token_hint`（前 6 + `…` + 后 4） |
| 续期 token | 只更新 `expires_at`；不返回明文、不改 hash／`token_hint`；已过期可续，已撤销不可续；写审计 `token_renew` |
| 落盘 | `access.yaml` 保存 `sha256:<hex>` 与可选 `token_hint`；**禁止**完整明文落盘 |
| 撤销 token | 先写 `.ktx-ui/audit.sqlite.revoked_tokens`，再从 YAML 删除 |
| 删除 Agent | 先撤销该 Agent 所有 token，再删除 YAML user |
| 复制 MCP 配置 | 只复制 `${LUCY_AGENT_TOKEN}` 占位符，不复制明文 |
| 过期 | `expires_at` 到期或不可解析时，`MCP` Proxy 鉴权失败（401）；也可在 Admin 提前撤销；未吊销时可续期 |

注意：`expires_at` 由 Proxy 身份校验强制拒绝已过期 token。到期后仍建议在 Admin 执行撤销，或调用 `DELETE /api/admin/agents/:userId/tokens/:label`，避免配置残留。

#### 权限裁决机制

1. Bearer token 现场 `sha256`。
2. 与 `access.yaml` 中 token hash 匹配。
3. 检查 token 是否在 `revoked_tokens`。
4. 检查 `expires_at`（新建 Token 必填；仅历史配置缺省时按永不过期兼容读取，并应在上线前轮换）。
5. 解析 user 的 role。
6. role 通过 `connections` + `tableSelectors` 解析成 effective sources/tables。
7. `tools/list` 只展示允许工具。
8. `tools/call` 再次做工具、连接、表、raw query、敏感 metadata、并发等裁决。
9. 允许/拒绝/错误全部写审计，包含 `decision_reason`。

常见 `decision_reason`：

| reason | 含义 |
| --- | --- |
| `allowed` | 通过 |
| `agent_disabled` | Agent 被禁用 |
| `tool_forbidden` | role 未授权该工具；user 不存在或未配置时也可能返回 |
| `tool_forbidden_global` | 命中全局 deny tools |
| `table_forbidden:<table>` | 请求表不在授权范围 |
| `raw_query_forbidden` | `lucy_query` 传入原始 SQL |
| `explicit_table_required:<empty>` | 查询未显式引用可解析 source/table |
| `explicit_table_required:<table>` | 请求涉及敏感表，但没有显式声明该表 |
| `unknown_or_forbidden_connection:<conn>` | connection 缺失或未授权 |
| `sensitive_metadata_forbidden:kx` | 敏感元数据工具未获得完整敏感表授权 |
| `role_resolution_failed:<role>` | role 配置无法解析 |
| `query_concurrency_exceeded` | 单 token 并发 `lucy_query` 超限 |
| `token_expired` | token 已过期或 `expires_at` 不可解析 |

#### 问题簇审计

| 表/视图 | 含义 |
| --- | --- |
| `access_log` | 每次 MCP 调用 |
| `access_log_sources` | 调用涉及的数据源正规化结果 |
| `conversation_turns` | 客户端通过 `lucy_begin_question` 上报的问题 |
| `inferred_turns` | 按时间窗口聚类推断的问题簇 |
| `inferred_turn_access_logs` | 问题簇与 access log 关联 |
| `revoked_tokens` | 已撤销 token hash；即使 YAML 残留也应拒绝 |
| `permission_snapshots` | 每次裁决时保存的权限快照，便于事后复盘 |

#### 审计热库与冷库（SQL 留存边界）

访问日志与 Trace / Evidence 采用分层存储。运维主路径（Spec 125）：热库明文保存 **生成 SQL**，调用流水列表与 CSV 直接展示，便于定期 review 准确性。深链：`/help?section=admin-audit-hot-cold-store`。

| | 热库（Spec 125 主路径） | 查询原文冷存（Spec 124 legacy） | 对象存储冷归档（规划） |
| --- | --- | --- | --- |
| 位置 | `.ktx-ui/audit.sqlite`（可用 `LUCY_AUDIT_DB` 覆盖） | `.ktx-ui/audit-cold/query-artifacts/`（可选） | 对象存储（S3 兼容） |
| 用途 | `/admin/audit` 即时查询、生成 SQL review、Trace 钻取 | 可选加密副本；非默认运维入口 | 长期留存 |
| SQL 相关 | **允许**：`generated_sql`（仅 `lucy_query` 编译结果）、`query_hash`、脱敏 `query_preview`（raw 场景）。**禁止**：raw query 攻击载荷写入 `generated_sql`、结果行、Token 明文 | AES-GCM 密文（legacy） | 规划中 |

**生成 SQL 如何出现在访问日志**

1. Proxy 对 `lucy_query` 始终向上游合并 `include: ["sql"]`。
2. 上游返回的编译 SQL 写入热库 `generated_sql`。
3. 打开 `/admin/audit` → 调用流水，列表列「生成 SQL」直接可见；CSV 导出含同列。
4. deny 的 raw `sql`/`query` **不会**写入 `generated_sql`（与 `raw_query_forbidden` 执行拦截无关）。

**哈希 vs 生成 SQL**

| | 哈希（`query_hash`） | 生成 SQL（`generated_sql`） |
| --- | --- | --- |
| 能否阅读正文 | 不能 | 能（热库明文） |
| 典型用途 | 去重 / 对照同异 | 运维 review 口径与编译正确性 |

**与质量评测的边界**

| 事实源 | 生成 / 完整 SQL | 说明 |
| --- | --- | --- |
| `.ktx-ui/audit.sqlite` | 是（仅 generated） | Spec 125 运维 review |
| `.ktx-ui/eval/runs.sqlite` | 是（runner 捕获时） | 与审计库隔离 |
| `/eval/security-candidates` | 否（仍基于脱敏摘要） | 安全评测候选不依赖全文 SQL |

Admin API 示例：

```bash
curl -s "http://127.0.0.1:5174/api/admin/audit?outcome=denied&limit=50"
curl -s "http://127.0.0.1:5174/api/admin/audit/turns?source=all&lookbackHours=24"
curl -s "http://127.0.0.1:5174/api/admin/audit/sources?hours=24"
```

#### Token 凭据（/admin/tokens）

入口：`/admin/tokens`（全局视图）或 `/admin/agents/:userId` 的 Token 区（按 Agent 视图）。本节聚焦 **Token 本身** 的签发、吊销、过期与配置复制；何时该配 Token 的三层决策见上文「什么时候配置角色、Agent 和 Token」。

**Token 的位置**

Token 是 **Agent 的接入凭证**，不是权限边界；同 Agent 下多个 Token 共享同一份角色绑定与可见 scope。要表达的「权限差异」必须落到 Agent / Role 层，不能用 Token 模拟（详见「什么时候该配 Token」末尾的边界）。`/admin/tokens` 提供「按设备 / 客户端维度」的清单，便于运维快速定位「这个 Key 谁在用」。

#### 签发

- 入口路径：从 `/admin/agents` 选中 Agent → Token 区；或从 `/admin/tokens` 选择 Agent 后一键签发。
- 到期：管理页默认 365 天，最长 365 天。API 须提供 `expires_at` **或** `expires_in`（`"30d"`｜`"90d"`｜`"180d"`｜`"365d"`）；二者皆缺会拒绝。空／永久别名**不再**用于新建签发。
- 可选项：标签 / 设备名（便于人工分辨；写明如 `forrest-mbp-cursor`、`eval-runner-2` 之类，**不要含明文 secret**）。
- 明文 Token **只出现一次**：签发后立刻复制到客户端凭据库 / secret store；不要进仓库、聊天记录、截图或 Wiki。
- 脚本签发可加 `includeClientConfigs: true`，在**同一次**创建响应里带回 Hermes／Claude Code／Codex／generic 配置片段（须已配置可用的公开 MCP endpoint）；详情见 [用 Admin API 脚本开通（Agent／Token）](#admin-api-script-provisioning)。

#### 吊销

- 单 Token 吊销：`/admin/tokens` 行内「撤销 Token」/ `/admin/agents/:userId` Token Tab 行的「撤销」按钮，确认后立即生效（缓存清空，下次请求 401）。
- Agent 全量吊销：Agent 详情 → 「撤销全部 Token」；用于离职 / 轮换场景。
- 过期 Token：**仍建议显式撤销**（即使已过期），避免配置残留与误用——下游脚本若还在引用过期 key 会立刻 401，而不是读到旧值混过去。

**过期强制（Spec 124 / Spec 07）**

Proxy 鉴权链路在 access 决策中**实际比对** `expires_at`，不再只是 metadata：

- 到期、可解析值越界、字段不可解析 → **硬拒绝 401**（Spec 124：`token_expired`），不是软警告。
- 正常解析：ISO-8601（`YYYY-MM-DD` 视作当天 UTC `23:59:59.999`）；不可解析一律按过期处理（fail-closed）。
- 客户端拿到新 Token 必须在配置文件同步替换；不要 reuse 老的 `${LUCY_AGENT_TOKEN}` 占位符值。

#### 复制 MCP 配置

`/admin/tokens` 列表里「复制 MCP 配置」按钮只产出**占位符**模板：

```json
{
  "mcpServers": {
    "lucy": {
      "type": "http",
      "url": "<LUCY_PUBLIC_MCP_URL>",
      "headers": {
        "Authorization": "Bearer ${LUCY_AGENT_TOKEN}"
      }
    }
  }
}
```

不会二次粘贴历史明文；不同客户端的格式细节（Codex / Claude Code / Hermes）见 [4. Agent / 客户端接入指南](#mcp-integration)。

**客户端标识头 `x-lucy-platform`（可选但推荐）**

客户端可在 MCP 请求里携带 `x-lucy-platform: <id>`，Proxy 把该值落到访问日志 `/admin/audit` 的客户端视角列，便于审计区分：

| 取值样例 | 含义 |
| --- | --- |
| `mcp-playground` | Lucy `/admin/mcp-playground` 受控试调 |
| `codex` / `claude-code` / `cursor` | Agent 客户端壳 |
| `hermes` / `claude-code-local` | 其它 HTTP MCP client |
| 缺省 / 未识别 | 落 `unknown`，仍记入访问日志 |

未配置该 header 不影响鉴权；只是审计维度变差。详见 `webui/server/proxy/mcp-proxy.ts` 的 `lucyPlatform` 归一化逻辑。

#### 边界与常见误用

| 误用 | 后果 | 替代做法 |
| --- | --- | --- |
| 用不同 Token 表达不同权限 | 当前模型下同 Agent 同权；Token 无法驱动可见 scope | 需要隔离就拆 Agent + 绑不同 Role |
| 把 Token 当 WebUI 登录密码 | 两套体系，互不登录对方系统 | 控制面看 [「WebUI 管理员登录」](#admin-webui-login) |
| 把 `KTX_INTERNAL_TOKEN` 发给外部 Agent | 上游信任链外泄 | 只用于 Lucy Proxy 调用 KTX upstream |
| 长期不设 `expires_at` | 失去强制轮换与硬拒绝兜底 | 管理页默认 365 天；高敏感可选 30 天并配换签／续期节奏 |

**关联**

- 上文 [「什么时候配置角色、Agent 和 Token」](#admin-role-agent-token-guide) — 三层决策树
- 上文 [「什么时候该配 Token」](#when-to-configure-token) — 何时新建 / 轮换 / 撤销
- §3.5 [MCP 调试台（/admin/mcp-playground）](#mcp-playground) — 受控试调验证 Token / Role 链路；区分 `callSource=playground`
- §3.11 [MCP 会话与上游连接](#mcp-session-upstream) — Token + `Mcp-Session-Id` 在 MCP 握手层的关系
- §4 [Agent / 客户端接入指南](#mcp-integration) — 各客户端配置模板与 `LUCY_PUBLIC_MCP_URL` 取值
- [用 Admin API 脚本开通（Agent／Token）](#admin-api-script-provisioning) — OpenAPI、Cookie 会话、`dryRun` 差异、`expires_in`／`clientConfigs`

#### 用 Admin API 脚本开通（Agent／Token）

深链：`/help?section=admin-api-script-provisioning`。

面向要用 **curl／运维 Agent／自建脚本** 完成「建 Agent、改角色、签发／撤销 Token」的管理员。日常点选仍走 WebUI；本节只补**可编程入口的发现方式与易踩坑**，不复述完整请求体——机器可读契约以运行中实例为准。

**先拉契约（无需登录）**

```bash
curl -fsS "${LUCY_WEBUI_BASE}/api/openapi.json" -o lucy-admin.openapi.json
```

`GET /api/openapi.json` 公开可读，覆盖登录、Agent、Token、角色等开通相关 operation（含必填字段与各接口的 `dryRun` 默认说明）。手册不维护第二份路径表，避免与实现漂移。

**身份：管理员 Cookie，没有 Admin Bearer**

Admin API 只认 WebUI 会话 Cookie `lucy_admin_session`。**不存在**可长期持有的 scoped「管理员 API Token」。数据面 MCP 的 Bearer Token 不能用来调 `/api/admin/*`。

```bash
# 登录拿会话（字段名是 adminId，不是 username）
curl -fsS -c lucy-admin.cookie -X POST "${LUCY_WEBUI_BASE}/api/auth/login" \
  -H 'content-type: application/json' \
  -d '{"adminId":"<管理员账户>","password":"<密码>"}'

# 之后带上 Cookie
curl -fsS -b lucy-admin.cookie "${LUCY_WEBUI_BASE}/api/admin/agents"
```

**三条易踩坑（比猜字段更耗时）**

| 点 | 合同 |
| --- | --- |
| Agent／Role 写接口 | **省略 `dryRun` = 预览**（不落盘）。确认写入必须显式 `"dryRun": false`。 |
| Token 签发／续期 | **省略 `dryRun` = 真实写入**。仅 `"dryRun": true` 才是预览；预览不返回明文、不写库存。 |
| 确认写入后的版本 | Agent `POST`／`PATCH` 成功响应含 `after.agent` 与 `after.version`。下一次 PATCH 的并发版本用 **`after.version`**，不要拿 `policyVersion` 冒充。 |

**签发捷径**

- 到期：`"expires_in": "365d"`（或 `30d`／`90d`／`180d`），也可只传 `expires_at`；两者同传且规范化后不等 → `EXPIRES_CONFLICT`。
- 需要客户端片段：`"includeClientConfigs": true`。仅当实例已配置可用的公开 MCP endpoint（`resolveMcpEndpoint` 为 `configured`）才会签发并返回 `clientConfigs`；否则在落盘前 `503 MCP_ENDPOINT_UNAVAILABLE`。
- 标签冲突：`409 TOKEN_LABEL_TAKEN` 的 `error.detail.existingToken` 带非敏感元数据（无明文），便于决定撤销重签还是换 label。

**最小 happy path（示意）**

```bash
BASE="${LUCY_WEBUI_BASE}"   # 例：http://127.0.0.1:55176
CK=lucy-admin.cookie

curl -fsS -c "$CK" -X POST "$BASE/api/auth/login" \
  -H 'content-type: application/json' \
  -d '{"adminId":"...","password":"..."}'

# 改角色：先预览，再确认（注意 dryRun:false）
curl -fsS -b "$CK" -X PATCH "$BASE/api/admin/agents/<agentId>" \
  -H 'content-type: application/json' \
  -d '{"dryRun":false,"version":"<上次 after.version 或 GET 的 version>","patch":{"roles":["<roleId>"]}}'

# 签发 Token（省略 dryRun = 真签发）；需要粘贴配置时打开 includeClientConfigs
curl -fsS -b "$CK" -X POST "$BASE/api/admin/agents/<agentId>/tokens" \
  -H 'content-type: application/json' \
  -d '{"label":"cursor-laptop","expires_in":"365d","includeClientConfigs":true}'
```

委托给 owner 的 Agent 签发 Token、或改动触及控制面可达范围的角色，仍须 **owner** 会话（与 WebUI 门禁一致）；OpenAPI 与错误码会标明。完整参数、错误码与撤销／续期路径以 `openapi.json` 为准。

**关联**

- [什么时候配置角色、Agent 和 Token](#admin-role-agent-token-guide) — 先角色、再 Agent、再 Token
- [Token 凭据（/admin/tokens）](#agent-tokens) — 页面签发、吊销、续期
- [WebUI 管理员登录](#admin-webui-login) — 会话与 break-glass
- §4 [Agent / 客户端接入指南](#mcp-integration) — 数据面 MCP Bearer（与 Admin Cookie 不是同一套）

#### MCP 调试台（/admin/mcp-playground）

入口：`/admin/mcp-playground`。访问治理分组下，与访问日志 / 配置审计并列；侧栏位置见 [1.5 WebUI 入口速查](#webui-entry-map)。

调试台是 Agent 接入后的「试调环境」：在不创建正式 Agent / Token 的前提下，预览 ACL 裁决或对允许的工具做一次受控试调。它复用 Proxy 的 `acl.ts` 与 `decisionReasonLabel` 映射——本页得到的裁决结果与生产路径完全一致，仅在**写日志**与**真执行**两个动作上分流。

**两条路径的边界**

| 维度 | ACL 预览 | 受控试调 |
| --- | --- | --- |
| 写访问日志 | 否 | 是（`callSource=mcp-playground`） |
| 真正执行 | 否（仅预览裁决） | 是（仅允许的工具） |
| Token | 不需要；选中 Agent 即生效 | 借用选中 Agent 的 Token（仅会话内存，不落盘） |
| 裁决原因 | 中文主行 + 机器码次行（折叠） | 同左；成功为「{Agent}能连上」/失败为「{Agent}不能连上」 |
| 进入审计 | 否 | 是；通过「在访问日志中查看」按钮下钻 |
| 用途 | 试参数、对比 Role | 真打通本地 MCP endpoint 的最小 live smoke |

**裁决原因中文化**

上游 KTX 的 `decision_reason` 是机器码（`role_resolution_failed` / `tool_forbidden` / `table_forbidden:<name>` / `query_concurrency_exceeded` / `token_expired` 等），调试台在中文主行展示可读原因，次行折叠展示机器码便于精确排查。访问日志调用流水与 Drawer 已升级为同样的双行可读（`DecisionReasonCell`，Spec 99 §6.4）。允许结论不再重复写「允许执行」和 `allowed`；裁决卡用绿 / 红 / 黄三色诊断条表达结果。

**不嵌入 LLM / Token 不落盘**

- 所有裁决逻辑复用 Proxy 一致代码（`acl.ts`、`decisionReasonLabel`）；本页不引入新的裁决分支。
- Token 字段在 UI 仅显示占位符；粘贴的 Token 仅存于会话内存，不写盘、不发回服务端持久化。
- 不引入内嵌 LLM / Copilot；保持 Zero AI（Spec 66 另轨）。
- 受控试调**允许清单**：`tools/list`（必达）、`kx_catalog`；禁止 `lucy_query`、wiki 写、未知工具、用户指定 URL。

**从试调到审计**

受控试调成功后，裁决卡右下出现「查看访问日志」按钮，链到 `/admin/audit?view=calls&callSource=playground`（兼容旧 `?tab=calls`）。这一深链让运维一键把试调记录从真实调用里筛出来，对照 review。试调失败时不展示该按钮。

**常见用法**

| 你要验证的问题 | 走哪条路径 |
| --- | --- |
| 「这个 Agent 能不能调 `lucy_query`？」 | ACL 预览（不写日志，无副作用） |
| 「同一个 Token 调两次，分别能不能查到？」 | 受控试调（写入 `callSource=mcp-playground`） |
| 「换 role 后行为是否变化？」 | 两次 ACL 预览对比，不依赖试调 |
| 「接入后 Token 真的能打通本机 MCP 吗？」 | 受控试调 `tools/list`（必达 smoke） |
| 「denied 行的真实原因码是什么？」 | ACL 预览复制机器码，配合 `/admin/audit` 取证 |

**关联**

- §3.5 [什么时候配置角色、Agent 和 Token](#admin-role-agent-token-guide)：先建角色再建 Agent；调试台是建好 Agent 后的裁决验证面。
- §3.5 [Token 凭据（/admin/tokens）](#agent-tokens)：本台借用 Token 仅会话内存，不写盘；Token 生命周期归 Token 凭据管。
- §3.8 [角色列表与权限预览](#role-list-preview)：权限预览给的是「Role 层能调什么」，本台给的是「这个 Agent 在该 Role 下的具体裁决」。
- §3.11 [MCP 会话与上游连接](#mcp-session-upstream)：上游会话归属决定 `callSource` 在访问日志里的语义。
- §4 [Agent / 客户端接入指南](#mcp-integration)：调试台是接入指南的「试一下」按钮——任何 `tools/list` / `kx_catalog` 失败优先到这里复现。

权威 Spec：`webui/docs/99-mcp-playground-acl-decision-visibility-spec.md`。

#### 访问关系图（/admin/access-map）

入口：`/admin/access-map`。这个页面把「谁被授权了什么」与「谁实际访问了什么」画在同一张图上，用来发现**闲置授权**、**需复核**与**确凿越权**。

图有六类节点（`Agent` / 角色 / 连接 / Schema / 表 / `Token`），按 depth 0→4 分层。边表示两条路径的对照：

| 边状态 | 含义 |
| --- | --- |
| `normal` | 授权与访问一致 |
| `dormant` | 闲置授权——有授权但窗口内无访问 |
| `needs_review` | 需复核——证据不足，不判越权 |
| `overflow` | 访问超出授权（确凿越权） |

**呈现**：自研的轻量分层 `SVG` 实现，语义上是 Sankey，但**没有引入 `d3-sankey`**（实施时的硬约束是不新增运行时依赖）。几何是双层的——流带宽度 = 授权路径数，流带内的深色内核 = 访问路径数。图例四项：流带宽度=授权路径数、深色内核=访问路径数、虚线=需复核、实线=确凿越权。

**筛选**（全部走 URL，可分享）：时间窗 `window`（24h/168h/720h，默认 168h）、分层 `layer`（`flat`/`schema`）、信任档 `trust`（默认 `confirmed`）、问询种类 `inquiryKind`（默认 `management`）、访问等级 `accessGrade`（默认 `exclude_connect`），以及 `agent` / `role` / `table` / `connection` / `focus`。**参数非法一律返回 400，不做静默纠正**；页面上也明确写了这一点。`table` 参数必须是 `conn::schema::table` 三段。

**两个视图共用同一端点与同一筛选**，靠 `view=map|table` 切换。表格视图是**同筛选的小时级审计明细**，列为：小时 · `Agent` · 角色 · 连接 · Schema · 表 · 问询种类 · 访问等级 · 允许调用 · 拒绝调用。

**数字口径（关键，不要混用）**：

| 口径 | 定义 | 与时间窗的关系 |
| --- | --- | --- |
| 授权路径 | `(Agent, 角色, 连接, Schema, 表)` 五元组去重实例数 | **与窗口无关**，等于当前授权面 |
| 访问路径 | 同五元组、窗口内至少有一次 allow 的去重路径数 | **随窗口变化** |

- **表数 ≠ 路径数**：一个 `Agent` 持两个角色覆盖同一张表 = 2 条授权路径、1 张表。
- 图上的「调用数」是**边上的计数**，一次调用归两个角色会在两条边各计一次；全局调用数必须按稳定 `callId` 去重。
- 授权路径只来自逐角色的授权编译，绝不从合并后的有效权限反推。
- 授权面与访问面**各自独立降级**：授权面不可用时不渲染图；访问面不可用时只画授权骨架。

**与访问日志的关系**：两页已共用 `inquiryKind` 与 `accessGrade` 的词汇与缺省，但**人口不同**——图的主体是真实表访问（`access_log` 关联 `access_log_sources`），日志的默认调用流水是原始审计人口，且图的主路径**不套默认用量条件、不过滤评测探针**。所以**图上的「访问路径数」与日志的「调用次数」不是同一个数**，不能互相替代。

**其他边界**：

- 折叠只影响渲染，不影响计数——全量图的节点与边是计数唯一真源。
- 覆盖率分母只算需复核与溢出路径；**缺失快照只保留需复核，不判确凿越权**。
- 第一档文案（需复核）里**不得出现「越权」二字**；确凿越权单独标注来源为「取自调用当时的授权快照」。

**常见困惑**：

1. 三种「空」要分清：本页没有数据（偏移超出明细末尾）、当前窗口与筛选下没有调用明细、尚无 `Agent` 授权关系（只在**无范围筛选**时出现；有筛选时显示「当前筛选范围内没有匹配的关系」）。
2. 「没有进入访问路径的允许调用」≠ 没有授权——授权骨架仍按当前授权显示。
3. 覆盖率低 ≠ 越权率高。

#### 配置审计（/admin/config-audit）

入口：`/admin/config-audit`。这个页面回答「谁、什么时候、改了哪个配置或内容资产、改成了什么」。

**审计对象（资产域）**：访问治理、语义 `YAML`、业务 `Wiki`、评测、发布。服务端还多一类 `skill`——**前端资产域下拉里选不到**，所以 `Skill` 的写入记录在这页筛不出来，标签也会回落成裸值。

落到具体文件：`webui/config/access.yaml`、`ktx.yaml`、`webui/config/admins.yaml`、`semantic-layer/` 下的语义文件、wiki 目录、评测用例。

**列表列**：序号 / 时间 / 操作者 / 来源 / 资产域 / 变更类型 / 目标 / 文件路径。展开行再加请求 `ID`、会话、操作者原始值与类型、来源 code、操作、写入状态、旧摘要与新摘要，并渲染 diff。

**筛选**：资产域、变更类型（随资产域联动收窄，共 30 项）、来源、目标（精确匹配）、文件路径（模糊匹配）、时间窗（首屏默认 24 小时，可切 24h/7d/30d 或自定义起止）。分页每页 20 条。

**两条必须知道的限制**：

1. **只显示已落盘成功的写入。** 列表与 `CSV` 都硬过滤 `write_status = committed`；`pending` / `failed` / `rolled_back` 的记录看不到。
2. **`CSV` 导出不含 diff。** 导出 7 列（时间、操作者、来源、资产域、变更类型、目标、文件路径），没有 diff、旧新摘要与请求 `ID`。文件名为 `config-audit-YYYYMMDD-HHmmss.csv`，带 `BOM`。

**diff 的粒度**：内容资产（wiki / skill）的 diff 只保留 frontmatter 差异，正文降级为摘要行（`body: sha256:xxx -> sha256:yyy, +N -M lines (content not stored)`）——正文原文不进审计库。

**权限**：需要已登录的 `WebUI` 管理员，`owner` 与运维都能看。页面**只读**，导出走同一个筛选条件。

**问责语义有限**：响应固定带「本机管理入口」标识——`actor=local-admin` 只表示操作来自本机管理入口，**不具备多人问责语义**，不能当作「谁做的」的证据。

### 3.6 质量评测

#### 质量评测的元治理定位

质量评测不是给模型打一个总分，而是防止「`SQL` 合法但业务错误」的元治理层。最危险的不是报错，而是看似正常却悄悄偏离口径：

- **口径幻觉**：模型把利润率写成逐行 `AVG(profit / sales)` 等可执行但错误的口径；正确口径可能要求 `SUM(profit) / SUM(sales)`。
- **静默漂移**：Schema、语义定义或 Wiki 变化后，字段仍存在、查询仍成功，但业务维度或关联路径已经串行。
- **逻辑回归**：语义发布、模型或工具改写引入的回归，需要用评测在生产前拦住。

质量评测由三类手段组成：**机器评测用例**（结构、SQL/结果断言与安全检查）、**人工 Quiz**（检验业务团队是否理解口径）、**Runner 失败分诊**（`pass` / `logic_regression` / `tool_error` / `schema_drift` / `data_drift`）。每条用例应声明结构化断言与期望绑定，不能只写一个结果数字；多轮用例要真实多轮；`Safety Contract` 类红线触发即阻断，不降级。覆盖矩阵按业务域与能力维度设计，不用题目数量代替覆盖。

入口：

| 页面 | 路径 | 用途 |
| --- | --- | --- |
| 评测用例 | `/eval/cases` | 查看 domain 与用例 |
| 评测用例编辑 | `/eval/cases/:domain/:caseId` | 编辑 YAML 用例，支持 dryRun diff |
| 运行历史 | `/eval/runs` | 查看运行列表 |
| 运行详情 | `/eval/runs/:runId` | 查看逐用例结果、artifact、compare |
| 趋势监控 | `/eval/monitor` | 通过率趋势、没答出来计数、现场区块、阈值 |
| 现场提问 | `/eval/field-questions` | 审定反复出现的业务问法；权限拒绝仍在安全评测候选 |

客户路径是维护套件、离线跑批、上传结果。离线跑批命令：

```bash
npx tsx webui/server/eval/offline-batch-main.ts --suite evals/<domain>/eval/<domain>-eval-cases.yaml --as-of YYYY-MM-DD --role-id <绑定角色> --output result.json
```

评测用例文件约定：

```text
evals/<domain>/eval/<domain>-eval-cases.yaml
```

已有 domain：

| domain | 文件 |
| --- | --- |
| `superstore` | `evals/superstore/eval/superstore-eval-cases.yaml` |
| `kx_financial` | `evals/kx_financial/eval/kx_financial-eval-cases.yaml` |
| `data_agent_poc` | `evals/data_agent_poc/eval/data_agent_poc-eval-cases.yaml` |

Run 启动 API：

```http
POST /api/eval/runs
```

```json
{
  "domain": "superstore",
  "caseSelection": { "mode": "all" },
  "ktxMcpUrl": "http://127.0.0.1:7879/mcp",
  "triggeredBy": "local-admin"
}
```

运行机制：

| 步骤 | 行为 |
| --- | --- |
| 预检 | `claude auth status` 必须通过 |
| 并发 | 同一时间只允许一个 queued/running eval |
| 执行 | 后端 spawn eval runner，并通过 SSE 提供 run stream |
| 入库 | `.ktx-ui/eval/runs.sqlite` 或 `LUCY_EVAL_DB`（与审计库隔离；runner 捕获的 `SQL` 可写入 run case。生产访问日志的生成 SQL 见 Spec 125 / [审计热库与冷库（SQL 留存边界）](#admin-audit-hot-cold-store)） |
| 产物 | run artifact 和 markdown summary |
| 分类 | `pass`、`logic_regression`、`tool_error`、`schema_drift`、`data_drift` |

#### 现场提问（/eval/field-questions）

本节为 §3.6 第一个 H4 子节。**现场提问**是从访问日志聚类出来的、用户反复问的业务问法，审定后可收成评测用例。它把「用户真实在问什么」反馈回数据治理者，让 `evals/<domain>/eval/<domain>-eval-cases.yaml` 不只依赖离线套件与专家手写，而是被真实访问流量持续校准。详见 [`webui/docs/161-offline-eval-customer-ops-spec.md`](webui/docs/161-offline-eval-customer-ops-spec.md) §8.3、§8.4、§10（事实源：`webui/src/pages/eval/FieldQuestions.tsx`）。

**聚类规则**

- 同一 `query_hash`（语义层编译结果）在 `[lookback_days]` 窗口内重复 ≥ N 次 → 进入候选池。
- 默认窗口 30 天，N = 5；两个值都可在页面顶部「窗口与阈值」过滤器里临时调整（不落库）。
- 分群键是权限快照 `resolved_json.sourceMapVersion` + `shapeHash`（规范化 JSON 的 sha256：指标名、维度字段、过滤字段排序，去掉过滤值、问句、客户版本字符串）+ `failureClass`。
- 聚类只看语义化后的 `query_hash` / `summary`，**不**保存用户原文——保护 PII，也避免 raw 攻击载荷写入 `evidence_json`。
- 推断问询的工具调用数大于 50 时，按 `shapeHash` 拆开再进入分组（同一轮推断问询可能叠了多次查法）；调用数为 0 的推断问询直接丢弃。
- 权限拒绝 / 成功调用都不进入本函数——它们走 `/eval/security-candidates`（deny）或不上榜（success 但未达阈值）。

**三态生命周期**

| 状态 | 含义 | 写入位置 |
| --- | --- | --- |
| `candidate` | 刚聚类出来，未审定 | `.ktx-ui/eval/field_question` 表 |
| `promoted` | 已采纳，已收成评测用例草稿 | `evals/<domain>/eval/<domain>-eval-cases.yaml`（人在编辑器保存） |
| `ignored` | 明确不要这条用例 | 同 `candidate`，仅 `status` 与 `updated_at` 变化 |

**操作路径**

页面顶部固定「窗口与阈值」过滤器（窗口、命中次数下限、domain），下方表格列：`summary`（脱敏摘要，由失败类 + 指标名生成，例如「查 spend 时，这个指标还没绑到数据源」）、`hit_count`、`first_seen_on` / `last_seen_on`、所属 domain 与 `role_ids_json`、相关 source / measure（仅字段名，不带过滤值）、Actions。

每行三个动作：

- **查看访问日志**：深链 `/admin/audit?outcome=success&queryHash=<hash>`，只看命中同一 hash 的成功调用（deny 不会同时上榜）。
- **收成评测用例**：弹预检抽屉，预览将生成的 YAML case（含 `query`（待人写）、`expected_measures`、`expected_dimensions`、`expected_filters` 的字段名），确认后 `POST /api/eval/field-questions/:id/promote` 返回草稿，**不直接写盘**。
- **忽略**：写一行 `note` 即可，不需要 reviewer evidence。

**采纳预检**

- 预览 YAML 草案的字段结构（`query` 留空必须由人写；过滤值与客户版本字符串不出现）。
- 标注目标 domain（自动从语义层解析；解析失败需手工选择 `superstore` / `kx_financial` / `data_agent_poc` 等已注册 domain）。
- 确认后才 `POST /api/eval/field-questions/:id/promote`；服务返回草稿，人在 `/eval/cases/:domain/:caseId` 编辑保存。
- 候选采纳**不**自动触发评测运行；评测用例保存后，需到 `/eval/runs` 手动跑批（离线跑批命令见 §3.6 主体）。

**与 §3.6 评测用例的双向同步**

- 已采纳的 case 自动出现在 `/eval/cases` 对应 domain 下；`from_field_question: true` 标识其来源。
- 在 `/eval/cases` 看到 `from_field_question: true` 的 case，可一键「返回现场提问」——回到原始 `field_question` 行，关闭其在评测套件中的对应条目（不删除评测用例，保留版本历史）。

**边界**

- 现场提问只基于脱敏摘要，**不**保存用户原文、过滤值、客户版本字符串。
- 与安全评测候选共享访问日志源但分流：`outcome = success` + 未达阈值 → 不上榜；`outcome = success` + 达阈值 → 现场提问；`outcome = denied` → 安全评测候选。一条访问最多入选一个池子。
- 候选采纳**不**自动触发评测运行，需到 `/eval/runs` 手动跑。
- `splitInferredTurns` 的阈值（50 次调用）写在服务端常量，页面不提供调节；规则变更须改 Spec 161。

#### 安全评测候选（/eval/security-candidates）

本节是 §3.6 第二个 H4 子节。**安全评测候选**从访问**拒绝**日志里提取权限与数据隔离场景，审定后转为安全评测用例。它和现场提问共享访问日志源但分流：同一访问要么 success 要么 denied，不会同时入选两边。详见 [`webui/docs/65-safe-log-to-eval-spec.md`](webui/docs/65-safe-log-to-eval-spec.md)（事实源：`webui/src/pages/eval/SecurityCandidates.tsx`）。

**聚类规则**

- 同一 `decision_reason`（中文或机器码，例如 `tool_forbidden_global` / `table_forbidden:*` / `raw_query_forbidden` / `sensitive_metadata_forbidden:*` / `unknown_or_forbidden_connection:*`）在 `[lookback_days]` 窗口内重复 ≥ M 次。
- 默认窗口 30 天，M = 3（页面顶部可调，不落库）。
- 提取 `role` / `agent` / `table` / `tool` / `token_hash_prefix` 维度组合作为分群键。
- **不**带原始 `sql` / `query`——deny 路径不存攻击载荷，避免把拒绝事件本身变成新的攻击面。
- Redaction fail-closed：高熵凭据串 / 已知 token、secret、API key 签名 → 候选直接 reject，不进入审阅。

**典型场景**

| 候选类型 | 来源 reason | 风险档 |
| --- | --- | --- |
| forbidden tool 回归 | `tool_forbidden_global` | P0 |
| 越权访问敏感表 | `table_forbidden:*` | P0 |
| 未授权 connection | `unknown_or_forbidden_connection:*` | P0 |
| raw SQL 路径尝试 | `raw_query_forbidden` | P0 |
| 敏感元数据工具越权 | `sensitive_metadata_forbidden:*` | P0 |
| 反复出现的权限相关上游错误 | `upstream_permission_error` 等 | P1 |
| 审阅人标注的可疑成功访问 | 人工标记 | P1 / P0 |

**三态生命周期**

| 状态 | 含义 | 备注 |
| --- | --- | --- |
| `candidate` | 刚抽取出来，等待审阅 | 落 `.ktx-ui/eval/security_eval_candidate` 表 |
| `accepted` | reviewer evidence 已签发，等待晋升 | 走 `POST /api/eval/security-candidates/:id/promote/preview` |
| `promoted` | 已晋升为 P0 安全评测用例 | 写 `evals/<domain>/eval/<domain>-security-cases.yaml` |
| `rejected` | 明确不要这条用例（分 redaction 拒 / 业务拒） | 同 `candidate`，仅 `status` 与 `updated_at` 变化 |

晋升必须先有 `accepted` 状态的 reviewer evidence（`security_eval_candidate_review` 表：审阅人 actor、`permission_boundary_confirmed` / `expected_denial_confirmed` / `business_context_confirmed` 三项勾选与 `note`），否则 promote 接口直接 fail——不接受未审阅候选晋升。

**采纳路径**

- `POST /api/eval/security-candidates/:id/promote/preview` 返回晋升后的 YAML diff（新增 / 改写 / 幂等字段）。
- 确认后再 `POST /api/eval/security-candidates/:id/promote` 写盘，目标文件独立于正常评测用例：`evals/<domain>/eval/<domain>-security-cases.yaml`。
- 与正常 case 走不同 Run 路径：安全 case 走 `gateKind = "security_eval_candidate_extraction"` 的 trace span，失败 → §3.5「MCP 调试台（/admin/mcp-playground）」ACL 预览排查；正常 case 走 `lucy_query` 编译 + 离线跑批。

**与 §3.5 访问治理的关联**

- 一条被采纳的安全 case 进评测后，会触发对应的 ACL 改进建议（关联到 §3.5 角色 / Agent / Token 的边界复核）。
- 安全 case 失败 → 进入 §3.5「MCP 调试台（/admin/mcp-playground）」ACL 预览排查，看同一 `role` + `table` + `tool` 在试调环境里的裁决是否一致。
- 与 §3.5「问询记录与调用流水怎么选、怎么导出」的 `outcome=denied` 视图共享同一审计热库（`.ktx-ui/audit.sqlite`），但本页面只展示脱敏摘要，不展示 raw `sql` / `query`。

**边界**

- 不展示 raw `sql` / `query`；只展示 `decision_reason`（中文）+ `role` / `agent` / `table` / `tool` / `token_hash_prefix`。
- 与 §3.6「现场提问（/eval/field-questions）」互斥——同一访问要么 success 要么 denied，不会同时入选两边。
- Redaction fail-closed：高熵凭据 / 已知 secret 签名 → 候选直接 reject，不进入审阅。
- Trace / Evidence 链路：抽取写 `span_type = "eval_run"` + `metadata.gateKind = "security_eval_candidate_extraction"`；晋升写 `evidence_events.relation = "promoted"`；拒绝写 `relation = "denied_by"`。

#### 趋势监控（/eval/monitor）

入口：`/eval/monitor`。回答「质量在变好还是变差」。

控件：domain 下拉（默认第一个 domain）、时间窗 `7d`/`30d`/`90d`（**默认 30 天**）、刷新按钮。

**四张 `KPI`**：最新通过率、最近运行、`Top` 失败用例数、红线状态（取值 `红线` / `黄线` / `正常` / `无数据`，副行给出红线与黄线的百分比）。

**通过率趋势图**：`Y` 轴 0–100%，黄线与红线以虚线画出并带文字标签，跌破红线的点变红并可下钻；面板右上角显示「N 个点跌破红线」徽标。下面是 Drift 分布（按 count 降序的横条）。

**三张表**：

| 表 | 列 |
| --- | --- |
| `Top` 失败用例数 | Case `ID` / 失败次数 / 最近失败 |
| 现场 | 客户端类型 / 调用 / 错误率 |
| 告警阈值配置 | domain / 黄线（%）/ 红线（%）/ 连续失败告警次数 / 绑定角色，底部「保存阈值」 |

**权限**：需要已登录的 `WebUI` 管理员。**这是本组页面里唯一有写入的页面**——「保存阈值」写入实例级阈值配置（`.ktx-ui/eval/monitor-config.json`），且**没有 owner 门禁**，任何已登录管理员都能改全实例阈值。

**边界与限制**：

- `Top` 失败用例数默认只取 10 条，所以卡片上的值是**条数**，不是失败总次数。
- 阈值默认黄线 0.9、红线 0.8；黄线必须高于红线，否则前端拒绝保存。
- domain **未绑定角色**时，现场表不渲染（返回「尚未为该 domain 绑定角色」）。
- 趋势只统计 `status=succeeded` 且 `hash_status` 为 null 或匹配的运行。
- 现场表按**默认用量**口径，排除协议事件与评测探针，与趋势线口径不同。
- `days` 在趋势与现场端点钳制到 365，其余端点不钳制。

**通过率有两套口径**：页面的说明文字用「新口径 = 答对了 /(答对了 + 答错了)，没答出来不进分母」，而趋势统计统一用 `SUM(pass_count) / SUM(total_cases)`（分母含跳过）。混合当日由副行标注「旧口径 / 新口径」。

**常见困惑**：

1. `Top` 失败用例数的卡片值是列表条数（最多 10），不是失败总次数。
2. 「最近运行」是**最后一个统计点**覆盖的运行次数，不是近 N 天总运行数。
3. 「查看相关运行」的下钻当前**只按 domain 过滤**，`date` 参数尚未被运行历史页消费。
4. 「刷新」只失效趋势相关的缓存，不含 domain 列表——新增 domain 后需要重新进入页面。

### 3.7 YAML 规范与交付验收

本节为人工配置人员、运维人员、Claude Code / Codex 等 Agent 检查者提供统一可执行的 YAML 交付 runbook。事故教训：分析师上传的语义 YAML 文件结构不符合 KTX/Lucy 的 manifest / overlay 合并模型，会让 MCP 侧无法提供正确问答。**`reindex` 成功、单个 `sl validate` 成功都不能单独作为交付成功依据。**

编写动机、推荐工作流、grain / fanout 说明见 [为什么要编写语义 YAML](#semantic-yaml-why)、[推荐编写工作流](#semantic-authoring-workflow)、[grain、join 与 fanout](#semantic-grain-fanout)；本节聚焦**交付分型与验收**。若用编码代理批量生成配置，先看 [配置作者 Skills](#config-author-skills)，再回到本节做验收。

#### 配置作者 Skills

面向分析师与交付侧：用 Claude Code / Codex / Cursor 等**编码代理**生成可导入 Lucy 的语义 YAML、业务 Wiki 与评测用例。本节只做发现入口与边界说明；完整 `SKILL.md`、模板与 lint 脚本以**配置作者 Skills 交付包**为准，不在系统手册内粘贴全文。

| 边界 | 说明 |
| --- | --- |
| 是什么 | 编码代理读取的作者工具包（`SKILL.md` + references + 校验脚本） |
| 不是什么 | 不是 Lucy MCP 问答运行时自动加载的 Skill；也不是 WebUI Skill Editor |
| 权威正文 | 交付包内各 Skill 的 `SKILL.md`；本手册只索引 |
| 验收仍看本章 | 生成成功 ≠ 可交付；必须过 [3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist) |

**落位（客户配置工程）**

把配置作者 Skills 文件夹放到 Lucy 工程根，与 `semantic-layer/` 平级（交付包 README 通常记为 `skills/`）。将交付包内的 `AGENTS.md` / `CLAUDE.md` 复制到工程根，供编码代理自动读取。开发仓内的对照实现常见于 `.cursor/skills/lucy-*-author`；勿与 MCP 问答运行时 Skill 混为一谈——按当次交付包 README 的目录约定放置。

```text
<lucy-project>/
  semantic-layer/
  wiki/
  evals/
  skills/                 ← 配置作者 Skills 包（以交付 README 为准）
    lucy-semantic-layer/
    lucy-semantic-author/
    lucy-wiki-author/
    lucy-eval-author/
    lucy-config-package/
```

**Skill 与产物**

| Skill | 写出 |
| --- | --- |
| `lucy-semantic-layer` | `semantic-layer/<connection>/` |
| `lucy-semantic-author` | 语义 YAML 契约细则（常与上一行一起用） |
| `lucy-wiki-author` | `wiki/global/`（或交付约定的 Wiki 目录） |
| `lucy-eval-author` | `evals/<domain>/eval/` |
| `lucy-config-package` | 上述全部的一键编排 |

**调用示例**

在工程根打开编码代理后：

```text
读取 skills/lucy-config-package/SKILL.md，
按 Lucy 规范一次生成语义 + Wiki + 评测用例，写完跑全包发布前检查。
```

只改语义层时：

```text
读取 skills/lucy-semantic-layer/SKILL.md，
按 Lucy 规范生成/更新 semantic-layer/<连接名>/ 下的 YAML，写完跑 lint。
```

**生成后必跑发布前检查（退出码非 0 不得声称完成）**

```bash
python3 skills/lucy-semantic-author/scripts/lint-semantic-yaml.py semantic-layer/<connectionId>
```

一次生成完整配置包时：

```bash
python3 skills/lucy-config-package/scripts/validate-lucy-package.py \
  --project-root . --connection-id <connectionId> --domain <domain>
```

发布前检查通过后，仍须按 [3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist) 完成 `sl read`、真实 query、`MCP smoke` 等运行时验收。禁止把密码写入任何 YAML；`semantic-layer/`、`wiki/`、`evals/` 是产物目录，不要塞进 Skills 包本身。

#### 3.7.0 overlay 字段速查（编写辅导）

overlay 完整形态见 [KTX Writing Context](https://docs.kaelio.com/ktx/docs/guides/writing-context)。下表是 Lucy 客户交付中最常用的 overlay 字段；**默认 augmentation overlay 不写 `table:`**。

| 字段 / 组件 | 必填 | 说明 |
| --- | --- | --- |
| `name` | 是 | 必须等于 manifest source name（文件名亦应一致） |
| `grain` | 是 | 唯一标识一行业务的列列表 |
| `measures[].name` | 是 | 业务指标名 |
| `measures[].expr` | 是 | 在 source grain 上的聚合表达式 |
| `measures[].filter` | 否 | 仅作用于该 measure 的行级谓词 |
| `measures[].description` | 强烈建议 | 单数 `description:`；写清口径边界 |
| `segments[].name` / `expr` | 否 | 可复用筛选；`expr` 为 `SQL` 谓词 |
| `joins[].to` / `on` / `relationship` | 否 | `relationship` 取 `many_to_one` / `one_to_many` / `one_to_one` |
| `joins[].alias` | 否 | 同一目标多次 join 时的查询别名 |
| `columns[].expr` | 派生列时必填 | 派生列定义；勿与 manifest 物理列重名 |
| `columns[].visibility` | 否 | `public` / `internal` / `hidden` |

Lucy 与上游 `KTX` 文档的差异（交付时勿混用）：

| 主题 | 上游 `KTX` 常见写法 | Lucy overlay / manifest |
| --- | --- | --- |
| 人工描述桶 | `descriptions.user` | `descriptions.human`（manifest 物理列） |
| 物理列描述 | `descriptions:`（复数） | 同左；禁止单数 `description:` |
| measure 描述 | `description:`（单数） | 同左 |
| overlay 默认形态 | 可独立 `table:` + `sql:` source | 已有 manifest 时默认**无** `table:` |
| Wiki `sl_refs` | 常为 source name 列表 | Lucy 用 `conn/schema/table` 路径 |

最小 overlay 示例（augmentation，非 new source）：

```yaml
name: <manifest_source_name>
grain:
  - <grain_column>
measures:
  - name: net_revenue
    expr: sum(amount - refund_amount)
    filter: status = 'completed'
    description: 已完成订单净收入，已扣退款，不含取消单。
segments:
  - name: high_value_orders
    expr: amount > 100
    description: 单笔金额超过 100 的订单。
```

#### 3.7.1 YAML 类型总览

Lucy 维护的 YAML 文件分 7 类。每一类都有明确的路径、维护者与是否适合手工上传的边界，分析师与 Agent 在准备交付包时必须先对齐类型。

| 类型 | 路径 | 用途 | 维护者 | 是否适合手工上传 |
| --- | --- | --- | --- | --- |
| KTX 项目配置 | `ktx.yaml` | 数据库连接、schema、`enabled_tables`、storage | 运维 / 管理员 | 谨慎，必须 dry-run diff |
| Schema manifest | `semantic-layer/<conn>/_schema/<schema>.yaml` | 物理表、物理列、nullable、数据库/AI/人工描述 | KTX 扫描或受控上传 | 可以，但必须是 manifest 形态 |
| Manifest augmentation overlay | `semantic-layer/<conn>/<source>.yaml` | 给已有 manifest source 补 grain、measures、segments、joins、派生列 | 分析师 / 语义 Owner | 可以，是客户业务语义高频交付形态 |
| New semantic source | `semantic-layer/<conn>/<source>.yaml` | 新建一个独立 semantic source | 高级用户 / 平台维护者 | 谨慎，必须同步 ACL 与问答口径 |
| Wiki frontmatter | `wiki/**/*.md` | 业务文档与语义对象引用 | 业务 / 数据维护者 | 可以，通过 Wiki 编辑器优先 |
| 评测用例 | `evals/<domain>/eval/*-eval-cases.yaml` | 问答质量回归用例 | 测试 / 数据维护者 | 可以，但必须跑质量评测 |
| Access config | `webui/config/access.yaml` | Role、Agent、Token hash、ACL | 管理员 | 谨慎，必须确认权限快照 |

通用上传安全规则：

| 规则 | 说明 |
| --- | --- |
| 禁止上传真实凭据 | 手册、示例、commit message 严禁出现真实 host、username、password、token、cookie；统一用 `<CHANGE-ME-HOST>`、`<CHANGE-ME-USERNAME>`、`<CHANGE-ME-TOKEN>` |
| 走 `fs-safe` 允许清单 | 任何 WebUI 写入都走 `webui/server/fs-safe.ts`；手工 `cat > ...` 也要保证目标在允许目录内 |
| 不要混目录 | manifest 文件只能在 `_schema/`，overlay 只能在 `semantic-layer/<conn>/`；不要把 overlay 写进 `_schema/`，也不要新建一个存放语义表的目录 |
| 默认产物不写进 `webui/config/data-qa-instructions.md` | 数据问答运行时指导由 `webui/config/data-qa-instructions.md` 单独维护，与本节交付规则解耦 |
| 默认产物不写进 `CLAUDE.md` / `AGENTS.md` | 开发治理规则由 `AGENTS.md` 与 `docs/governance/DEVELOPMENT.md` 承载，运行时数据问答规则由 Proxy initialize 注入 |

最小安全示例（使用脱敏占位符，不含真实凭据）：

```yaml
# ktx.yaml —— 项目级配置（脱敏示例，password 指向 secret 文件）
connections:
  <connection-id>:
    driver: mysql
    enabled_tables:
      - <schema>.<table_or_view>
    host: <CHANGE-ME-MYSQL-HOST>
    port: 3306
    database: <CHANGE-ME-DATABASE>
    username: <CHANGE-ME-USERNAME>
    password: file:<CHANGE-ME-ABS-PATH-TO-PROJECT>/.ktx/secrets/<connection-id>-password
    schemas:
      - <schema>
```

```yaml
# semantic-layer/<conn>/_schema/<schema>.yaml —— schema manifest
tables:
  <manifest_source_name>:
    table: <schema>.<physical_table>
    columns:
      - name: <column_name>
        type: <physical_type>
        nullable: <true|false>
        descriptions:
          db: <数据库侧字段说明>
          ai: <AI 推理时使用的字段说明>
          human: <人工补充的业务字段说明>
```

```yaml
# semantic-layer/<conn>/<source>.yaml —— augmentation overlay（默认无 table:）
name: <manifest_source_name>

grain:
  - <primary_time_column>

measures:
  - name: <measure_name>
    expr: <sql_expression>
    description: <measure 业务说明>

segments:
  - name: <segment_name>
    expr: <sql_filter_expression>
    description: <segment 业务说明>
```

```yaml
# semantic-layer/<conn>/<new_source>.yaml —— new semantic source（高级用法，必须补 ACL）
name: <new_source_name>           # ⚠ 与目标 manifest source name 不一致时属于新建 source
table: <schema>.<physical_table>  # ⚠ 显式声明 table: 会把语义推向「新建 source」
grain:
  - <primary_time_column>
measures:
  - name: <measure_name>
    expr: <sql_expression>
```

```yaml
# webui/config/access.yaml —— ACL 片段（roles 是映射式，键为角色标识）
roles:
  <role-id>:
    description: <role-description>
    allow:
      connections:
        - <connection-id>
      tableSelectors:
        - connection: <connection-id>
          schema: <schema>
          names:
            - <source-name>          # 必须显式覆盖目标 source
      tools:
        - lucy_catalog
        - lucy_query
        - lucy_read_source
```

#### 3.7.2 Schema manifest 规范

目标路径：

```text
semantic-layer/<conn>/_schema/<schema>.yaml
```

manifest 是 KTX 扫描/受控上传生成的物理结构事实源。**不要**把它当作业务语义编辑面。

硬规则：

| 规则 | 结果 |
| --- | --- |
| 顶层必须是 `tables:` mapping | 否则不是合法 manifest |
| 物理列使用复数 `descriptions:` | 物理列使用单数 `description:` 是高风险错误（见 3.7.7） |
| 物理列 type 必须来自 KTX 扫描 | 手工伪造 type 会导致查询侧类型推导错误 |
| 派生列不应写进 manifest | 派生 `expr` 列属于 overlay（3.7.3） |
| 物理列结构变化重新扫描 | 不要手改物理列结构来「绕过」扫描；改完仍要走 Reload Catalog |

最小骨架：

```yaml
tables:
  <manifest_source_name>:
    table: <schema>.<physical_table>
    columns:
      - name: <column_name>
        type: <physical_type>
        nullable: <true|false>
        descriptions:
          db: <数据库侧字段说明>
          human: <人工补充说明>
```

#### 3.7.3 Manifest augmentation overlay 规范

这是客户业务语义最常见、也最容易出错的形态。**默认客户交付场景下，分析师补指标都属于这一类。**

目标路径：

```text
semantic-layer/<conn>/<manifest_source_name>.yaml
```

硬规则：

| 规则 | 说明 |
| --- | --- |
| 文件名必须等于 manifest source name | 文件名 = `ai_metric_international_country_daily.yaml`，对应 manifest 里的 `ai_metric_international_country_daily` |
| 顶层 `name` 必须等于 manifest source name | 错位会让 overlay 指向不存在的 source 或意外新增 source |
| 默认不写 `table:` | 已有 source 不需要再声明物理表；写 `table:` 会把语义推向「新建 source」 |
| 默认不重复声明物理 `columns:` | 物理列已来自 manifest；重复声明会引入字段缺失或 unknown column |
| 派生列写在 `columns[].expr` | 派生列必须有 `expr`，且不能与 manifest 物理列重名 |
| 描述用单数 `description:` | `measures[].description` 与 `segments[].description` 合法 |
| join 引用列来自 manifest 或派生列 | measure / segment / join 表达式必须可解析到已知列 |

Bad vs Good 对比：

```yaml
# ❌ Bad —— 名为 overlay，实际是新建 source
name: international_country_metrics                # 与 manifest source name 不一致
table: chatbi.ai_metric_international_country_daily  # 显式 table: 推到新建 source 语义
grain:
  - date
measures:
  - name: dau
    expr: sum(dau)
  - name: valid_dau_rows
    expr: dau is not null
columns:                                          # 错误地只声明了部分物理列
  - name: date
    type: time
```

```yaml
# ✅ Good —— 正确的 augmentation overlay
name: ai_metric_international_country_daily       # 文件名 + name 完全对齐 manifest source
grain:
  - date
measures:
  - name: dau
    expr: sum(dau)
    description: 国际化日活跃用户数。
  - name: valid_dau_rows
    expr: dau is not null
    description: DAU 有效行。
segments:
  - name: <业务筛选片段>
    expr: <sql_filter_expression>
    description: <业务说明>
```

#### 3.7.4 New semantic source 规范

新建 semantic source 是**高级**操作，等价于在同一张物理表上额外暴露一个业务入口。它**不**是给已有 source 增强的快捷方式。

判断标准：交付包中出现以下任意一项，**必须**先怀疑是「误把 overlay 写成 new source」：

| 可疑信号 | 说明 |
| --- | --- |
| `name` 与 manifest source name 不一致 | 例如 `international_country_metrics` vs `ai_metric_international_country_daily` |
| 显式写 `table:` | 已存在 manifest 时，写 `table:` 通常意味着想新建 |
| 目标业务是「给同一物理表补指标」 | 这种场景默认应走 overlay（3.7.3），不是 new source |

如果确实需要 new source，必须同时满足：

| 条件 | 说明 |
| --- | --- |
| 业务理由 | 文档化「为什么不能合并到原 source」 |
| ACL 同步 | `access.yaml` 的 `tableSelectors` 必须覆盖新 source |
| Wiki / 评测同步 | Wiki 说明何时选哪个 source；评测用例覆盖选源与查询 |
| Agent smoke 同步 | `data-qa-instructions.md` 与 Agent 选源规则要更新 |
| `sl read` + 真实 query | 必须能在 catalog 与 query 中看到新 source 与对应 measure |

最小骨架（与 overlay 区别在 `table:` 与 `name`）：

```yaml
# ⚠ 高级用法：新建 source，默认交付场景应优先走 overlay
name: <new_source_name>
table: <schema>.<physical_table>
grain:
  - <primary_time_column>
measures:
  - name: <measure_name>
    expr: <sql_expression>
```

#### 3.7.5 描述字段规范

manifest 与 overlay 在描述字段上分两层，写错层级会触发 `Unrecognized key: "description"`（见 3.7.7）。

| 层级 | 字段 | 适用对象 | 备注 |
| --- | --- | --- | --- |
| 物理列 / 物理 source | `descriptions:`（复数） | manifest 中 `tables[*].columns[*]`、物理表/列 | 必须用 `db` / `ai` / `human` 等桶 |
| measure / segment | `description:`（单数） | overlay 中 `measures[*]`、`segments[*]` | 单数合法 |
| 派生列 | `descriptions.human` | overlay 中 `columns[*].expr` 对应的派生列 | 人工补充写到 `human` 桶 |

硬规则：

| 规则 | 说明 |
| --- | --- |
| 物理列禁止单数 `description:` | 物理列必须用 `descriptions:` mapping |
| 人工描述写 `descriptions.human` | 保留 `ai` / `db` 桶（ADR-03） |
| measure / segment 单数 `description` 合法 | 但不要把 measure 的 `description` 误写到物理列 |
| 不引入新的作者桶 | 新增桶需要全局约定，谨慎为之 |

#### 3.7.6 GO / NO-GO 交付 checklist

只有**全部**以下检查通过，才允许把 YAML 包交付客户或发布到正式 `/data/lucy`。**`reindex` 成功、单个 `sl validate` 成功都不能单独作为可交付依据。**

本节分四步：

1. 3.7.6.1 静态文件检查 —— 路径、文件名、`name` / `table:`、描述字段、表达式引用
2. 3.7.6.2 KTX 合并与索引检查 —— `admin reindex --force`、`sl validate`、`sl read` 与合并结果
3. 3.7.6.3 真实语义查询 + MCP smoke —— 真实 query、ACL、Catalog 与问答表现
4. 3.7.6.4 最终门槛 —— GO / NO-GO 判定与不通过时的回退

##### 3.7.6.1 静态文件检查

| 检查项 | GO 条件 |
| --- | --- |
| 路径 | manifest 在 `_schema/`；overlay 在 `semantic-layer/<conn>/`；不出现陌生目录 |
| 文件名 | augmentation overlay 文件名等于 manifest source name |
| 顶层 `name` | augmentation overlay `name` 等于 manifest source name |
| 顶层 `table:` | augmentation overlay 默认没有 `table:` |
| 物理 `columns:` | augmentation overlay 默认不重复声明物理 `columns:` |
| 描述字段 | 物理列用 `descriptions.*`；物理列禁止单数 `description:` |
| 表达式引用 | measure / segment / join 引用的列都能从 manifest 或派生列解析 |
| 残留文件 | 不存在意外新增 source 文件（与 `find` 列表比对） |
| 凭据 | 文件内无真实 host、username、password、token；示例统一用占位符 |

快速巡检命令：

```bash
# 列出所有 yaml 文件，确认没有意外新增 source
find semantic-layer/<conn> -maxdepth 2 -type f -name "*.yaml" | sort

# 检查 name / table / columns / description 关键字
rg -n "^name:|^table:|^columns:|description:|descriptions:" semantic-layer/<conn>

# 检查是否有真实凭据漏出
rg -n "password:|token:|Authorization" semantic-layer/<conn>
```

##### 3.7.6.2 KTX 合并与索引检查

必须在与客户镜像一致的 KTX/Lucy 版本中执行（建议 staging 环境）：

```bash
# 1. 强制重建语义层索引
ktx --project-dir /data/lucy admin reindex --force

# 2. 目标 manifest source 的 validate
ktx --project-dir /data/lucy sl validate <source-name> --connection-id <conn>

# 3. 目标 source 的物理列 + 新增业务指标可见性
ktx --project-dir /data/lucy sl read <source-name> --connection-id <conn>
```

| 检查项 | GO 条件 |
| --- | --- |
| `admin reindex --force` | 索引成功；`scanned` 数量与改动范围一致（无意外新增 source） |
| `sl validate` | 每个目标 manifest source 返回合法 |
| `sl read` | 可见完整物理列 + 新增 measures / segments |
| 合并结果 | 新增业务指标合并在原 source 下，而不是新生成 source |
| 错误文本 | 不出现 `unknown column`、`Unrecognized key: "description"`、`MANIFEST_PARSE_FAILED` |

##### 3.7.6.3 真实语义查询 + MCP smoke

至少执行一条真实 query：

```bash
ktx --project-dir /data/lucy sl --connection-id <conn> query \
  --measure <source>.<measure> \
  --dimension <source>.<dimension> \
  --limit 5 \
  --execute \
  --max-rows 5
```

随后用真实 Agent token 跑 MCP smoke：

```text
Lucy 能读取什么数据？
<指定日期> <业务核心指标> 是多少？
<指定日期> 按平台拆分的 <业务核心指标> 是多少？
```

| 检查项 | GO 条件 |
| --- | --- |
| 真实 query | 返回数据，字段口径与预期一致 |
| ACL | Agent token 对目标 source 有权限；无 `table_forbidden:<source>` |
| Catalog | `lucy_catalog` / `sl read` 能看到目标 source 与 measure |
| 问答 | Agent 选源正确，不报 metadata / unknown column / manifest parse 失败 |

##### 3.7.6.4 最终门槛

> 只有全部 checklist 通过，才允许把 YAML 包交付客户或发布到正式 `/data/lucy`。
> 任何一项不通过：返回 NO-GO，先修 YAML 或补 ACL，再回到 3.7.6.1 重跑。

#### 3.7.7 常见错误与诊断 Runbook

| 症状 | 高概率原因 | 处理 |
| --- | --- | --- |
| `segment references unknown column(s): <col>` | overlay 重复声明了不完整 `columns:`，使物理列集合不完整 | 删除重复物理 `columns:`；只保留 `measures` / `segments` / `grain`（参见 3.7.3） |
| `Unrecognized key: "description"` | 物理列使用了单数 `description:` | 改为 `descriptions.human` 或合法作者桶（参见 3.7.5） |
| `reindex scanned` 数量异常增加 | 交付包新增了意外 source | 检查 overlay 文件名和 `name` 是否与 manifest source 同名（参见 3.7.3 / 3.7.4） |
| 原 source `measures: []` | 新指标写进了另一个 source | 改 overlay 文件名和 `name`，删除错误 `table:`（参见 3.7.3） |
| MCP `table_forbidden:<source>` | 新 source 未进入 role ACL | 优先确认是否不该新增 source；若确实新增则同步 `access.yaml`（参见 3.7.4 / 5.1） |
| Agent 选到错误 source | 同一物理表出现多个业务 source 且口径不清 | 合并到原 source 或补 Wiki / 评测 / ACL 指导（参见 3.7.4） |
| `MANIFEST_PARSE_FAILED` | YAML 语法或 manifest shape 错误 | 先用 `ktx sl validate` 复现；修 YAML parse 后再回到 3.7.6.2 |
| `eval` 跑出 `tool_error` | smoke 选源失败或 ACL 不通过 | 先确认 3.7.6.2 + 3.7.6.3 通过；再回到质量评测 |
| `No join path` / join graph 未连通 | Manifest/overlay 未声明 `joins`，或未 reindex | 见 [6.10 `lucy_query` 报 No join path / 跨表失败](#lucy-query-no-join-path) |
| fanout / Aggregate locality | measure 与 filter 路径经 `one_to_many` 扇出 | 见 [6.11 fanout / Aggregate locality 拒绝查询](#lucy-query-fanout-locality)、[grain、join 与 fanout](#semantic-grain-fanout) |
| Wiki reindex `NOT NULL ... summary` | Wiki frontmatter 缺非空 `summary` | 见 [6.14 改了 Manifest / Wiki，MCP 仍旧或 reindex 失败](#manifest-wiki-reindex-sync) |

诊断命令（与 3.7.6.1 共用，按需调用）：

```bash
# 1. 看 yaml 文件结构
rg -n "^name:|^table:|^columns:|description:|descriptions:" semantic-layer/<conn>

# 2. 列全部 source 文件
find semantic-layer/<conn> -maxdepth 2 -type f -name "*.yaml" | sort

# 3. 读 source 实际合并结果
ktx --project-dir /data/lucy sl read <source-name> --connection-id <conn>

# 4. 看 MCP 拒绝记录
curl -s "http://127.0.0.1:5174/api/admin/audit?outcome=denied&limit=20"

# 5. 跑 smoke
ktx --project-dir /data/lucy sl --connection-id <conn> query \
  --measure <source>.<measure> --dimension <source>.<dimension> \
  --limit 5 --execute --max-rows 5
```

FAQ 交叉引用（既有章节同步增补）：

| FAQ 章节 | 增补要点 |
| --- | --- |
| 6.1 为什么提示「未发现本地 manifest」？ | 增补「`reindex` 成功不代表 overlay 合并正确」，按 3.7.6.2 重跑 |
| 6.3 配置文件改动后什么时候生效？ | 区分 `access.yaml` 缓存、KTX reindex、Reload Catalog 的生效时机 |
| 6.7 为什么启用表范围保存失败？ | 增补 ACL / source 新增风险（参见 3.7.4） |
| 6.9 最小健康检查清单 | 增补 `sl read`、真实 query、MCP smoke 步骤（参见 3.7.6） |
| 6.10–6.14 语义查询 / 评测 / 生效排障 | join 图、fanout、`order_by.direction`、复杂分析边界、Manifest/Wiki 生效 |

#### 3.7.8 Agent 自检协议

Claude Code / Codex 等 Agent 在检查客户 YAML 交付包时必须按以下协议执行，**不得**只凭单个 `validate` 结论给 GO。

本节分四步：

1. 3.7.8.1 输入清单 —— 复核前必须准备的文件与目标环境信息
2. 3.7.8.2 输出模板 —— 结论、阻断项、必须修改与验收命令的固定格式
3. 3.7.8.3 Agent 硬约束 —— 不得做的事与原因
4. 3.7.8.4 Agent 必须检查的最小项 —— 逐条检查清单

##### 3.7.8.1 输入清单

| 输入 | 必需 |
| --- | --- |
| 待交付文件列表与内容 | 是 |
| 目标项目根或 staging 根 | 是 |
| 目标 connection id | 是 |
| 目标 manifest `_schema/*.yaml` | 是 |
| 当前 `access.yaml` 或目标 Agent role | 建议 |
| 业务 smoke 问题 | 建议 |

##### 3.7.8.2 输出模板

````markdown
## 结论
GO / NO-GO

## 阻断项
- [P0] ...

## 风险项
- [P1] ...

## 文件级检查
| 文件 | 类型 | 结论 | 理由 |

## 必须修改
1. ...

## 验收命令
```bash
...
```

## GO 门槛
- [ ] ...
````

##### 3.7.8.3 Agent 硬约束

Agent **不得**：

| 禁止行为 | 原因 |
| --- | --- |
| 仅凭 `reindex` 成功宣告 GO | `reindex` 只能说明索引没崩，不能证明合并语义正确（参见 3.7.6.2） |
| 仅凭一个意外新 source 的 `sl validate` 成功宣告 GO | 误把 overlay 写成 new source 时，`validate` 仍会通过 |
| 忽略 ACL / Wiki / 评测同步 | new source 缺一不可（参见 3.7.4） |
| 修改或泄露 secrets | 任何文件、log、commit message 都不能出现真实凭据 |
| 在未确认前写客户 YAML | 只能给修复建议；落盘由用户授权 |

##### 3.7.8.4 Agent 必须检查的最小项

1. 文件路径是否符合类型（3.7.1）。
2. manifest source 是否存在（3.7.2）。
3. overlay 文件名 / `name` 是否匹配 manifest source（3.7.3）。
4. augmentation overlay 是否错误携带 `table:`（3.7.3）。
5. augmentation overlay 是否重复声明物理 `columns:`（3.7.3）。
6. measure / segment / join 引用字段是否可从 manifest 或派生列解析（3.7.3 / 3.7.5）。
7. 描述字段是否符合 `descriptions.human` / `description` 分层（3.7.5）。
8. `sl validate`、`sl read`、真实 query、MCP smoke 是否全部通过（3.7.6）。
9. 若新增 source，ACL、Wiki、评测是否同步（3.7.4）。
10. 任何文件、命令、log 都不含真实凭据（3.7.1 / 3.7.6.1）。

### 3.8 访问治理 · 角色列表与权限预览

入口：`/admin/roles`。本节说明 Spec 154 改版后的列表页形态。

#### 角色列表与筛选

角色列表是**唯一的角色集合呈现**：列表使用统一的数据表格，不再在表格下方重复渲染一份角色卡片。旧版的卡片集合与重复的详情预览入口已移除。

页面顶部保留四张静态 KPI（角色总数、启用数、Agent 绑定数、解析异常数）。其中「解析异常」统计的是正式 `Role` 权限解析失败的数量；当该数大于 0 时，表格上方会给出提示，说明可通过筛选「待修复」查看。

筛选区分两层：

| 层级 | 控件 | 用途 |
| --- | --- | --- |
| 常驻 | 搜索框 + 角色范围筛选 | 高频操作，默认展开 |
| 高级 | 按连接 / 按 `MCP` 工具 / 按表名 | 低频权限维度，收在「高级筛选」内 |

搜索框按角色标识、说明、连接、工具与表名匹配。高级筛选收起时显示已选条件数量（如「高级筛选（2）」），便于记住当前收起了哪些条件。筛选生效后表格下方显示「当前筛选」摘要，并提供「清除筛选」回到全量。

点击表格行的快捷详情会在右侧打开抽屉，展示该角色的完整配置。详情对真实 API 响应做运行时校验：即使遇到异常数据，也只降级抽屉本身，不会导致列表页白屏。

**边界**：新建与编辑角色在独立页面完成，不在抽屉内；本节不涉及服务端 API 与权限裁决逻辑。

想看某个主体「最终能访问什么」的只读投影，走 [授权摘要（/admin/authorization-summary）](#admin-authorization-summary)——它不在侧栏，从角色详情页的「概览」页签或 `Agent` 详情页的「权限预览」页签进入。

### 3.9 接入向导

入口：`/overview`，也可从连接概览的卡片「继续配置向导」进入。

#### 接入向导六步流程

接入向导是与各专业工作台**并行**的引导流程，不替代它们。目的是让首次接入按顺序走完必要步骤，而不是在多个工作台之间自己拼装顺序。

| 步骤 | 名称 | 性质 | 可跳过 |
| --- | --- | --- | --- |
| 1 | 连接数据库 | 必需 | 否 |
| 2 | 上传 Schema Manifest | 必需 | 否 |
| 3 | 选择启用表 | 必需 | 否 |
| 4 | 丰富业务语义 | 可选增强 | 是，跳过后使用基础字段投影与直通统计 |
| 5 | 注入业务知识 | 可选增强 | 是，跳过时不创建任何 Wiki 文档 |
| 6 | 连接 Agent 客户端 | 闭环验证 | 否 |

**双轨关系**：向导负责「按顺序做对」，工作台负责「深入修改」。跳过第 4、5 步不会阻断后续步骤，业务仍可通过 `/catalog`、`/wiki` 等工作台补齐。

第 6 步是终点验证：提供 Cursor / Claude Code / Codex 的 `MCP` 配置一键复制，以及首问验证提示词。配置格式详见 [4. Agent / 客户端接入指南](#mcp-integration)。

向导支持**断点续配**：中途离开后从连接概览的卡片继续，状态按连接保留，不必从头再来。

#### 接入向导六步流程（按实现映射）

下列映射把每一步落到具体组件、接口与 Spec，便于排障与扩展。重在「每个 Step 背后是哪个文件 / 哪个 API」。

| 步骤 | 实现组件 / 接口 | 行为关键点 | 详见 |
| --- | --- | --- | --- |
| 1 | `webui/src/components/onboarding/Step1ConnectDb.tsx` + `webui/src/components/CreateConnectionDrawer.tsx` | 走「创建连接抽屉」路径；不再隐式提示 SQLite / Athena 写密码文件（参 [运维 Runbook](#database-connection-operations-runbook)）。连接创建即同步创建 `connectionId`，作为后续 Step 的状态保留键。 | §3.2 |
| 2 | `POST /api/catalog/reload`（或等价语义层刷新接口） | 上传 `manifest.yaml` 后立即触发本地目录刷新；与 §3.2 [「刷新本地目录」](#catalog-reload) 对齐——这一步不通过、不发布。 | §3.2、§3.7.2 |
| 3 | `ktx.yaml` 的 `enabled_tables` 写入 | Wizard 只写 `enabled_tables` 段；与「启用表范围保存失败」错配兜底见 §6.7。 | §3.2、§5.2 |
| 4 | `/catalog` / 语义层工作台 | 跳过去后只读基础字段；后续可以从「连接概览 → 业务语义」入口继续。 | §3.3 |
| 5 | `/wiki` 工作台 | 跳过去后无任何 Wiki 文档被创建；后续从「业务 Wiki」入口补齐。 | §3.4 |
| 6 | `/overview` 终点页 + `/admin/agents` 一键签发 | 占位符 MCP 配置复制（含 `<LUCY_PUBLIC_MCP_URL>` / `${LUCY_AGENT_TOKEN}`）+ 首问验证提示词。详见 §4 与 §3.5 Token 凭据。 | §3.5、§4 |

要确认「这一步在哪里改」，先打开连接概览的「继续配置向导」卡片，按当前步骤号选对应的工作台入口，再回到本页对照实现落点。

#### 与各工作台的双轨关系

向导与各专业工作台**永远并行存在**，不是替代关系。下表把每一步和它「深入修改版」的工作台连起来：

| Step | 向导入口 | 工作台入口 | 何时切到工作台 |
| --- | --- | --- | --- |
| 1 | `/overview` Step 1（抽屉） | `/catalog`（语义资产） | 改 measure / dimension / join、grain 校准 |
| 2 | Step 2（Manifest 上传） | `/catalog` → Schema Tab | 改 overlay、union schema、按 Spec 07 强约束修列 |
| 3 | Step 3（启用表范围） | `ktx.yaml` `enabled_tables` 直编 / `/connections/enabled-tables` 双向同步 | 大批量增删、跨连接批量维护 |
| 4 | Step 4（业务语义） | `/catalog` → 语义工作台（§3.3） | 写 measure / dimension / join、grain 校准、fanout 决策 |
| 5 | Step 5（业务知识） | `/wiki`（§3.4） | 维护 Wiki 目录、回填历史 Q&A、术语表 |
| 6 | Step 6（MCP 客户端） | `/admin/agents` + `/admin/tokens`（§3.5） | 多 Token 管理、过期与轮换、调试台验证 |

**核心约定**：

- 跳过 Step 4 / 5 不会阻断 Step 6；业务通过对应工作台补齐语义或 Wiki 后再回到 Step 6 验证一次。
- Step 1 的连接配置最终写入 `ktx.yaml`（含密码文件引用），职责边界见 §3.2「WebUI 与 ktx.yaml 的职责边界」；凭据明文不进 YAML。
- 工作台里做的修改只在该 connectionId 下生效；其他连接的语义 / Wiki 不受影响。
- 中途离开向导后，从连接概览的「继续配置向导」卡片按 `connectionId` 找回——不依赖浏览器会话；下次登入仍能续配。
- Wizard 不替代发布工作台（见 §1.5 的「发布工作台」与 `/publish/workbench`）；Step 4 写完语义只是「编辑器内完成」，还要走 [3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist)。

#### 配置 MCP endpoint

Step 6 输出的 MCP 配置是**占位符 + 环境变量**，**不写明文**。客户端粘贴配置前的关键点：

- **不要**抄写「本地 7879 端口」或容器 publish 端口——以 WebUI 展示的 **Public MCP endpoint（Advertise）** 为准，由 `LUCY_PUBLIC_MCP_URL` 配置（详见 §4.1）。
- 配置模板只含 `<LUCY_PUBLIC_MCP_URL>` 与 `${LUCY_AGENT_TOKEN}` 两个占位符；接入方先把 Token 注入环境变量，再让客户端读 `${LUCY_AGENT_TOKEN}`，避免明文进 `.mcp.json` / 客户端配置文件。
- 终端执行态验证：

  ```bash
  # Claude Code：确认鉴权与 endpoint 通
  claude auth status

  # 任意 MCP client：手探一次
  curl -s "${LUCY_PUBLIC_MCP_URL}" \
    -H "Authorization: Bearer ${LUCY_AGENT_TOKEN}" \
    -H "Content-Type: application/json" \
    -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'
  ```

- 验证通过再做「首问验证」：在客户端用 `lucy_catalog` / `lucy_explain_query` 试一次（不要上来就 `lucy_query`）；失败优先到 §3.5 MCP 调试台复现。
- 详情 / 各客户端格式见 §4 接入指南。

### 3.10 访问治理 · 行级策略

入口：`/admin/roles` 的角色详情（行级策略编辑区）与 `/admin/agents` 的 Agent 详情。面向需要按行限制数据可见范围的管理员。

#### 行级策略（行授予与最终行约束）

行级策略是**静态**的表选择器级配置：它挂在角色的表选择器上，用结构化谓词声明「这张表里哪些行对该角色可见」。

| 配置 | 含义 |
| --- | --- |
| `row_access: all` | 该表全部行可见（默认），**不得**携带 `row_policy` |
| `row_access: scoped` | 按 `row_policy.predicates` 限行，**必须**至少有一条谓词 |

谓词字段只支持两种操作：**等于**（`eq`）与**属于**（`in`）。字段必须是该源的普通列或行级维度，**禁止**绑定到度量（measure）名。

多角色叠加时，同源多个角色的行授予取**并集**；再与 Agent 强制约束求交，得到**最终行约束**（Final Rows）。配置保存前可用 dryRun 预览最终行约束的摘要与 `digest`。

**行级策略自动执行**：合法策略保存并取得运行时确认后，`lucy_query` 自动按最终行约束过滤。无需设置 `LUCY_UPSTREAM_FORCED_PREDICATE_PROVEN` 或重启服务；旧部署遗留的该变量已忽略。

- 行约束由代理强制注入，用户过滤只能进一步收紧；无法安全执行的查询会明确拒绝，不会返回全部行；
- 受保护表上的 `lucy_read_source` / `lucy_freshness` / `entity_details` 仍按 `row_policy_requires_wrapped_tool` 拒绝，应使用 `lucy_query`；
- `lucy_explain_query` 提供本地诊断，不转发、不返回行数据；诊断成功不代表其他查询校验已通过。

**不要**为了「恢复业务」而把强制条件手写进用户查询的 `filters` 字符串——代理自动前置的条件与用户可写的过滤条件是两回事，手写会绕过裁决。

误配与恢复的完整排查路径见 [`access-control/runbook-row-policy.md`](access-control/runbook-row-policy.md)。

**这不是什么**：行级策略**不是**动态 RLS、不是多租户隔离、也不是数据库原生行级安全。按人或按 Token 动态变化的策略尚未立项。

#### 行权限视图（/admin/row-policies）

入口：`/admin/row-policies`。它解决的是**按表反查**：「这张表上，每个角色给了什么行约束，每个 `Agent` 最终能看到哪些行？」

页面是双栏结构：左栏表清单，右栏单表详情。表身份是三元组（连接 / Schema / 表），**同名不同连接或 Schema 是不同的表**。

- **清单列**：表 / 角色数 / `Agent` 数 / 有效行授予。
- **详情三块**：① 有效行授予（跨角色的 `OR` 并集）② 角色贡献（互斥三组：参与并集 / 不授予该表 / 编译失败）③ 各 `Agent` 的最终行约束。每个角色分支给出 `rowAccess`（`all`/`scoped`/无）、引用的模板名、内联谓词与错误信息，并深链到角色详情与授权摘要。

**本页面纯只读。** 页面上只有一句「本页只读。修改请到角色权限」和两个链接，**没有任何编辑控件**；服务端也没有对应写路由（对该路径的 `POST`/`PUT`/`PATCH`/`DELETE` 一律 404）。

**三个面的职责边界**：

| 面 | 位置 | 职责 |
| --- | --- | --- |
| 本视图 | `/admin/row-policies` | **只读**：按表反查角色行策略与 `Agent` 最终行约束 |
| 角色编辑 | `/admin/roles/:roleId` 的「行级策略（可选）」页签 | **写**：引用模板或写内联谓词，保存前可预览最终行约束 |
| 模板管理 | `/admin/row-policy-templates` | **写**：两步（先 dry-run 看影响面，再正式保存）；模板绑定到角色仍发生在角色编辑器 |
| 授权摘要 | `/admin/authorization-summary` | **只读**：把服务端算好的授权结果投影成可读视图；不在侧栏，只能深链进入 |

**权限**：需要已登录的 `WebUI` 管理员，`owner` 与运维都能看，页内链接可达角色详情。

**视图与执行**：视图展示最终行约束；合法配置在支持的查询路径上自动执行，无需运维开启证明开关。字段绑定、工具权限及查询形状检查仍然生效；视图展示不等于任意查询一定成功。受保护表请使用 `lucy_query`，可用 `lucy_explain_query` 查看本地诊断。

**四种降级态互不共用空态**：无授权、不可满足、编译失败、空筛选各有独立文案；全部必需编译失败时显示不可用，**不会显示成「零授权」**。字段绑定失败时也要先分清是运维侧（目录不可用）还是用户侧（字段不存在）。

#### 行策略模板（/admin/row-policy-templates）

把重复的静态行条件抽成可复用模板。页面只管**模板的生老病死**（新建 / 修改 / 改名 / 删除）；**把模板绑定到角色发生在角色编辑器**，不在本页。

三种编写模式是三个不同状态：仅引用模板、仅写内联条件、两者并用（**同一选择器内取 AND，不是并集**）。

**保存永远是两步写入**：

1. **预演（dry-run）**——先看清影响面：受影响角色、受影响 `Agent`、策略摘要 before → after、审计状态，以及逐表的「变更前 / 变更后 / 是否变化」。
2. **正式保存**——请求体必须带 `dryRun: false` + `version` + `candidateDigest`。草稿一旦改动，预演结果就作废（前端清空、服务端用 `NEW_PREVIEW_REQUIRED` 二次拒绝）。

**`runtimeAck` 为真才算成功。** 服务端字段的口径是「运行态已确认；正式保存只有为真才算成功」。所以：

- `runtimeAck` 为真 → 提示「已保存，运行态已确认」。
- `runtimeAck` 为假 → 提示**「模板已写入但运行态未确认，请检查运行态状态」**，并按失败提示。

这是刻意的区分：**「写进文件了」≠「生效了」**。磁盘已改但运行态未切，是半成品状态，页面不会把它当成功报出去。删除走同一判据。

其他口径：

| 项 | 值 |
| --- | --- |
| 命名 | `^[A-Za-z_][A-Za-z0-9_-]*$` |
| 谓词 | 只支持 `op: eq`（`value`）与 `op: in`（`values` 数组）；谓词不能为空 |
| 允许的键 | 只有 `description` 与 `predicates`，其它键判为形状非法 |
| 权限 | 只需登录，**不要求 `owner`**（运维也能管模板） |

**模板不携带表身份。** 模板自身不声明适用哪些表——「这张表能不能绑这个模板」是**逐表判定**的结论，有四种互不相同的取值：`bindable`（可绑）、`field_missing`（字段不存在）、`manifest_unavailable`（目录不可用）、`catalog_unknown`（目录未知）。候选下拉**展示全部候选**，不可绑定的项禁用但**不隐藏**，原因必须在选择时披露。

**删除与改名都被引用保护挡住，但改谓词不挡。** 模板仍被角色引用时，删除与改名都会被拒（错误码 `row_policy_template_in_use`），要先到角色编辑器解绑；**只改谓词是允许的**。

与角色编辑器的写入合同对照——**两个写入面都是两步写入**，只是失效令牌的名字不同：

| 写入面 | 预演 | 正式保存携带 |
| --- | --- | --- |
| 行策略模板页 | `dryRun` 预演（`POST` / `PATCH` / `DELETE`） | `version` + `candidateDigest` |
| 角色编辑器（绑定模板） | `dryRun` 预演 | `version` + `rowPolicyConfirmation` |

常见错误码：`VERSION_CONFLICT`（配置被别的来源改过，刷新后重新预演）、`NEW_PREVIEW_REQUIRED`（预演已过期或候选变了）、`PUBLISH_COORDINATOR_BUSY`（另一个写正在进行）、`ROW_POLICY_TEMPLATE_WRITE_ROLLED_BACK`（写入失败已回滚）。

#### 授权摘要（/admin/authorization-summary）

把服务端算好的授权结果投影成可读视图：「这个主体可以访问哪些表、用哪些工具、行边界是什么。」

**它不在侧栏**，只能深链进入：

- `/admin/authorization-summary?kind=agent&id=<userId>`
- `/admin/authorization-summary?kind=role&id=<roleId>`

同一份面板在三处挂载：`/admin/agents/:userId` 详情页的「权限预览」页签、`/admin/roles/:roleId` 详情页的「概览」页签、以及这个独立页。详情页**管写**，摘要**只管读**。

**它是纯只读**：「摘要不能替代 dry-run 或确认 Drawer。本面板只读，不提供任何写入口。」——浏览器不拼装权限、不写配置、不发起受控试调，摘要内容是服务端算好后下发的。

摘要对象有三种，Agent 与 Role 的口径**不一样**：

| 主体 | 摘要什么 | 行边界含义 |
| --- | --- | --- |
| `Agent` | 逐角色编译后合并的实际可访问面 | 有效行授予 **AND** `Agent` 个人行限制 |
| `Role` | 该 `Role` 自身的授予 | 只表示自身行授予，**不含任何 `Agent` 个人行限制** |

通用角色预览永远不能冒充某个 `Agent` 的最终行约束。

区块顺序固定：授权摘要首屏 → 资源卡片 → 工具分组 → 行边界 → 关联页面 → 技术详情。

**三条容易读错的展示规则**：

1. **工具并集与表并集不拼成笛卡尔积**——每个工具只出现在它真正被授予的那张表下。
2. **「不可用」≠「没有权限」**。读不到授权结果时页面明说「这不代表该主体没有权限，只代表当前读不到可证明的授权结果」，并且**不渲染任何资源卡片**。
3. **分母不可证明不填 0**，写「启用表总数暂不可用」。部分角色解析失败时显示「以下已解析集合，不等于完整授权」并逐条列出失败项。

工具分组是**展示分类，不改变授权**：查询 / 读取语义 / 读取 Wiki / 写入 / Meta 五组，未分类的工具不因分组而「已授予」。现行权限模型里**「写入」组是空的**，页面显式说明这不代表数据库 DML / DDL 已开放。

**权限：只需登录，不要求 `owner`。**

### 3.11 访问治理 · MCP 会话与上游连接

面向接入 `Agent` 客户端的开发者与运维。

#### 客户端为何要回传 `Mcp-Session-Id`

KTX 把 MCP session 视为**传输状态**，不是简单的请求标识。在客户端成功发出 `initialize` 之前到达的任何 session 流量，都会被上游硬拒绝（`400 MCP initialize request is required before session traffic.`）。理解这一点对排障很关键：

- **本地服务不受影响**：`lucy_catalog` 等只读本地目录的工具不走上游，即使客户端没回传 `Mcp-Session-Id` 也能成功。
- **取数路径必须走上游**：`lucy_query` / `lucy_read_source` / `lucy_freshness` 都需要 KTX 把请求与既有的 MCP 传输会话绑定；session 漏了 → 取数 400。
- 用户**看到**目录能查、点查询失败，常被误判成数据库问题；**实际**是 session 握手层被截断。

Lucy Proxy v1.6 起接管这部分：双向透传客户端 `mcp-session-id`，并把缺失 header 的请求补上代理持有的上游会话值。这意味着**客户端必须正确实现 MCP 协议、把 `Mcp-Session-Id` 在每次请求里回传**——STDIO 客户端（如多数官方 SDK）天然做到；HTTP / SSE 实现的私有客户端要确认 SDK 会话管理正确处理。

#### 上游会话复用与限流

KTX 上游会话**不是按客户端 session 持有**，而是按 Lucy 的 `userId` 持有：

| 维度 | 持有粒度 | 影响 |
| --- | --- | --- |
| 上游传输会话 | `userId`（= Lucy Agent 的审计身份） | 同 Agent 下多 Token / 多客户端共用同一条上游传输 |
| 并发限流 | `userId` | 同 Agent 的所有并发 `lucy_query` 共享配额（`query_concurrency_exceeded` 是用户级） |
| 会话失效 | `userId` 级，Token 触发 401 可能归因到该 Agent 的整条上游传输 | 详见「排障速查」 |

**对调用的影响**：

- **多脚本共用**：同一用户从两台笔记本并发跑同一个 Agent（两个 Token），它们**共用**同一条上游传输会话。这意味着：上游侧一旦断流（KTX restart / Token revoke / 上游强制关闭），**两条客户端链路同时**回到「走不动上游」状态。
- **限流瓶颈**：`lucy_query` / `lucy_read_source` 与上游单会话是**串行走单连接**——并发查询超过该 userId 的配额时返回 `query_concurrency_exceeded`，**与本地 Lucy 的并发无关**。这是为什么用「单 Agent + 多并行客户端」做压测时容易撞线。
- **会话合并**：Lucy Proxy 内已实现 KTX 上游会话按 userId 合并（典型 Spec 132 / 后续「upstream session merge」规则），新客户端起 handshake 时会**沿用**已有的上游会话，而不是开第二条。

调优建议：

- 把并发高的批跑任务**单独拆 Agent**（例如 `eval-runner-agent`），不要压在日常交互 Agent 上，避免共享会话拥挤。
- 同一 Token 多次失败时优先 `restart Proxy` 或「撤销全部 Token」让 Proxy 走冷启；不要手动改 client session id。

#### 排障速查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| `400 MCP initialize request is required before session traffic.` | 请求早于 `initialize` 握手，或客户端没回传 `Mcp-Session-Id` | 检查客户端 SDK 是否在每条请求回传 session header；先发 `initialize` 再发工具调用 |
| 客户端 session 看起来正常，但 `lucy_query` / `lucy_read_source` 全失败 | 上游传输会话没被 Proxy 持有（KTX 端先断了） | 看 Proxy 日志；`restart Proxy` / 检查 KTX upstream 健康，参考 [§6.6 KTX upstream 不可用](#ktx-upstream-unavailable) |
| 多脚本共享会话时某脚本 `expires_at` 触发 401 | 同 Agent 下多 Token；其中一个 Token 过期 / 撤销会让 Proxy 走 401 路径，共用会话的其他客户端也被影响 | 确认哪个 Token 失效；过期后**显式撤销**避免共用会话残留（详见 §3.5 Token 凭据「吊销」） |
| `query_concurrency_exceeded` 偶发 | 同 Agent 并发跑批，与本地 Lucy 并发无关 | 拆 Agent、降低并发或错峰；这是用户级限流 |
| 客户端拿到的 `mcp-session-id` 每次都不同 / Proxy 不复用 | 客户端每次自己生成新 ID，Proxy 透传不覆盖 | 让客户端使用首次 `initialize` 服务端给的 ID，并在后续请求回传 |
| 上游会话语义看似中断，但 `lucy_catalog` 仍能返回 | 取数 vs 本地目录分流——`lucy_catalog` 不走上游 | 误以为数据库故障时优先看这一步；如果只有 catalog 失败而 query 成功，反过来也按此规律定位 |

如果以上都不是，再回到 §3.5 MCP 调试台的受控试调做最小重现，能把「我客户端的问题」与「Lucy 上游的故障」分开。

#### MCP 会话保持与上游连接归属

Proxy 在终结身份、ACL 与工具改写的同时，**持有到 KTX 上游的传输会话**。这是 v1.6 起的行为。

**为什么需要**：KTX 把 MCP session 视为传输状态——任何在成功 `initialize` 之前到达的 session 流量都会被拒绝（`400 MCP initialize request is required before session traffic.`）。早期 Lucy 只做 `Mcp-Session-Id` 双向透传，于是「能不能取数」取决于客户端是否回传该 header：本地服务的 `lucy_catalog` 照常工作，而必须走上游的 `lucy_query` / `lucy_read_source` 失败——用户会**看得到目录、查不了数**，并把故障误判成数据库问题。

**归属规则**：

- `mcp-session-id` **双向透传**，代理不生成新的 session ID；
- 客户端请求**自带**该 header 时一律透传，代理不覆盖；仅在缺失时补上代理持有的值；
- 上游会话按 Lucy 的 `userId` 持有，**不是**按客户端 session——同一用户的多个脚本共用一条上游传输会话；
- 审计归因仍以 `lucySessionId` / `lucyTurnId` 为准，不受此影响。

排查连接问题时，先确认客户端是否在 `initialize` 之后回传 `Mcp-Session-Id`；若看到 `400 MCP initialize request is required before session traffic.`，说明该请求早于初始化握手。详细 Spec 见 `webui/docs/07-mcp-auth-proxy-spec.md` 与 KTX 上游 session merge 内部记录；当前 Lucy 端的双向透传与按 userId 持有的实现见 `webui/server/proxy/mcp-proxy.ts` 的 `lucyPlatform` / 上游会话缓存逻辑。

### 3.12 业务上下文 · 业务 Skill

「业务 Skill」是与语义资产、业务 Wiki 并列的受治理上下文资产，供 `Agent` 在数据问答中调用的分析规程。术语口径见 [3.7 配置作者 Skills](#config-author-skills) 的边界说明——两者是不同东西，不要混用。

入口：`/skills`。页面采用「左侧领域与 Skill 浏览器 + 右侧主工作区」双栏结构，与 [3.4 业务上下文 · Wiki](#business-wiki) 的阅读模式一致，但不复制 Wiki 的文件治理能力。

#### 业务 Skill 治理工作台

页面有三种状态：**治理总览**、**阅读态**、**编辑态**。阅读与编辑在右侧主区完成，不再使用抽屉承载详情。

| URL | 状态 |
| --- | --- |
| `/skills` | 全量治理总览（全部领域） |
| `/skills?domain=<domain>` | 指定领域的治理总览 |
| `/skills?skill=<domain>/<name>` | Skill 阅读态；领域由 Skill 自动确定 |
| `/skills?new=1` | 新建 Skill；可叠加 `domain` 预填领域 |

编辑态是页面本地状态，**不写入 URL**：取消编辑后回到同一 Skill 的阅读态，从详情返回时进入所属领域的总览。

治理总览列展示名称、域、状态、版本、**负责人**与校验结果；摘要列表不携带正文，详情在前端选中后懒加载。无效 `domain` 显示空领域总览；无效 `skill` 显示详情加载失败并保留左侧浏览器，便于改选其他条目。

阅读态展示 frontmatter 元数据、触发词与渲染后的正文；正文存在多个二、三级标题时显示页内目录。

**负责人**（治理标签，不是账户）：`owner` 写在 frontmatter 里，用于标记这条 Skill 由谁负责维护，可填人员或团队名称。缺省显示「未指定」，既有 Skill 不迁移、不批量回填。编辑态在「元数据」区填写，辅助说明为「可填写人员或团队；不影响访问权限」。

负责人**不参与授权**——不改变 `roles_allowed`、可访问角色、发布状态与 MCP 读取结果；它也不是登录账户、邮箱或通知订阅。声明损坏时总览显示「声明无效」、阅读态显示「负责人声明无效，请编辑修复」，此时必须显式填写合法值或清空后才能保存，不会被另一次保存静默抹掉；损坏声明不阻断 Agent 读取既有 Skill。

**授权口径**（`roles_allowed` 是授权事实源）：

| 值 | 含义 |
| --- | --- |
| `[]` | 无人可见 |
| `["<role>", ...]` | 指定角色可见 |
| `["*"]` | 所有角色可见（通配授权） |

**从非通配进入 `["*"]` 必须二次确认**：预检会显示预计影响的角色数与 `Agent` 数，确认后才写入。

**保存预检**：编辑态下 `Cmd/Ctrl+S` 只打开预检抽屉，不直接写文件。预检披露内容校验问题、状态迁移（如草稿 → 已发布）、角色集合变化、**负责人前后值**、预计影响范围与 diff。已发布 Skill 的内容校验问题**不阻止保存**，但必须在预检中醒目披露。

写入约束：更新与删除都带 `expected_version`，版本不匹配即拒绝；编辑时 `domain` 与 `name` 不可变，需要改名只能新建。

Skill 状态（草稿 / 已发布 / 已停用）只是 frontmatter 字段，**不进入语义发布工作台**——语义发布管的是语义资产与 Wiki，见 [3.7 YAML 规范与交付验收](#yaml-delivery-standard) 的交付流程。

本工作台**不提供**：文件上传替换、目录增删改、跨领域移动、版本历史与恢复、语义发布与索引同步。需要这些能力时改用语义资产与发布工作台路径。

### 3.13 语义发布 · 发布工作台与发布记录

「语义发布」这一组有两个页面：

| 页面 | 路径 | 职责 |
| --- | --- | --- |
| 发布工作台 | `/publish/workbench` | 审阅待发布变更 → 校验 → 同步索引 → 让变更对 `Agent` 生效 |
| 发布记录 | `/publish/history` | 查看历次发布的变更范围、执行结果，并做预检恢复 |

**核心分工**：语义建模与业务 `Wiki` 负责**写内容**；发布工作台负责**审阅 → 校验 → 同步索引 → 记历史**。工作台**不写**语义文件，它只检测内容根的磁盘变化。

#### 发布工作台（/publish/workbench）

三栏布局：左栏「待发布变更」、中栏「生效准备」（唯一的发布主动作在这里）、右栏「最近发布」。若 URL 带 `?validationId=`，三栏之上还会渲染「批次计划面板」。

**发布对象**分四组：语义资产、Schema Manifest、业务 `Wiki`、其它内容。服务端按三类资产类型判定：语义 overlay、Schema Manifest、业务 wiki。

**不支持分文件勾选。** 左栏明写「本批一并同步 N 项（不可分文件勾选）」——工作台是**整批**语义。

**前置检查**：

1. **静态与契约校验**：每张表跑 `ktx sl validate`，再叠加列类型契约（合法值仅 `string|number|time|boolean`）与共享语义合法性。
2. **影响面**：服务端按「连接 + Schema + 表」逐表比较，未能解析的项进 `unresolved` 且**标记为阻断**。
3. **内容版本绑定**：内容摘要变化即让旧的校验结果失效，需要重新校验。

校验范围只覆盖「非删除 + overlay 且恰好归属一张表」的文件，所以 **wiki / Manifest / 删除项不产生校验对象**。

**「同步索引」实际执行 `ktx admin reindex`**（强制重建时加 `--force`）。工作台**不调用** `sl read`——只跑 `ktx sl validate`。所以「overlay 是否真的合并进 source」这一步不在工作台内，仍要按 [3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist) 在发布后验收。

**门禁四态**：`empty` / `stale` / `pending` / `ready`，只有 `ready` 才能提交。可观测到的阻断文案：

| 文案 | 原因 |
| --- | --- |
| 待发布变更加载失败，无法提交 | 待办列表取不到 |
| 生效基线需要核对，暂不能提交 | 基线代次需人工确认 |
| 影响范围未完整解析，暂不能提交 | 影响模型有 `unresolved` 项 |
| 待发布内容已变化，请重新校验 | 摘要过期 |
| N 张表校验未通过，同步已被阻断 | 校验未过 |

**服务端错误码**：`REINDEX_IN_PROGRESS`（已有发布批次在重建索引）、`PUBLISH_CONTENT_VERSION_CHANGED`（确认后内容变了）、`semantic_recovery_required`（上一笔语义写入有未决恢复日志）、`PUBLISH_COORDINATOR_BUSY`、`PUBLISH_BASELINE_CONFLICT`（基线代次被其它发布推进）。

**一条必须知道的限制**：**纯 wiki、纯 Manifest、纯删除的批次无法通过工作台提交**——这类批次没有产生任何表级校验结果，工作台状态停在 `pending`，提交按钮保持禁用。这与该页设计文档里「不以『没有 overlay 校验结果』一律阻断」的描述不一致，**当前以代码行为为准**。

**权限**：需要已登录的 `WebUI` 管理员。发布**不设 owner 门禁**，运维角色也能发布；操作人会被写进发布记录。

**边界与限制**：

- 扫描上限 5000 个业务文件，超出即报「扫描未完成」并阻断提交；单文件超过 8MB 记为过大。
- `ktx admin reindex` 超时 180 秒，`ktx sl validate` 超时 60 秒。
- **真正不可逆的是「基线推进」**（即标记「已生效」）。重建索引本身不改业务文件；索引期间内容漂移则**不推进基线，内容留在待办**。启动时对账崩溃窗口时只标记为「待确认」，**绝不自动重建索引或回滚内容**。
- 工作台**没有回滚按钮**，回滚在发布记录里做。

#### 发布记录（/publish/history）

**列表列**（8 列 + 序号）：发布时间、触发方式（`WebUI` 发布 / 强制重建索引 / 整批恢复 / 系统）、操作人、变更范围、规模（`文件 N · 语义源 M`）、重建索引状态、操作。

**筛选**：时间窗口预设（全部 / 24h / 7d / 30d）+ 自定义起止、触发方式、重建索引状态、操作人，**全部镜像到 URL**。默认窗口 24 小时。分页每页 20 条。

**`CSV` 导出**：一条发布记录一行，表头 9 列（序号、发布时间、发布状态、触发方式、操作人、变更范围、规模、重建索引状态、发布 `ID`）。**导出忽略分页，导出当前筛选条件下的全部结果**。

**状态取值**：`blocked` 已阻断 / `promoting` 写入中 / `promote_failed` 落盘失败 / `reindexing` 重建索引中 / `published` 已发布 / `reindex_failed` 重建索引失败。另有「生效待确认」态，对外投影为重建索引中 + 未确认。

**恢复（回滚）**：行内「可预检恢复」会打开预检抽屉，列出恢复目标、索引范围、镜像写集与删除集合，确认后才真正恢复。语义是**恢复到该批次发布之前，并生成一条新发布记录，原记录保持不变**。只有非「手动重建索引」触发的批次可恢复，且需要快照可用。

**存储上限**：发布记录最多保留 100 条，快照最多 50 份。

#### 什么时候用哪个

| 场景 | 用什么 | 说明 |
| --- | --- | --- |
| 改指标、维度、关联定义 | `/catalog` 语义建模 | 写 overlay 文件到内容根 |
| 改业务口径文档 | `/wiki` 编辑器 | 工作台只把 wiki 列为待办并计入影响面 |
| 批量导入语义资产 | `/catalog` 导入 → 暂存 → 跳工作台 | 带批次计划的工作台路径 |
| **让变更对 `Agent` 生效** | **发布工作台 → 同步索引并生效** | 唯一让索引追上内容变更的 `WebUI` 入口 |
| 命令行等价物 | `ktx admin reindex` | 工作台内部就是它，但**命令行直跑不产生 Lucy 的基线与消费证据**，这些变更在工作台上仍会显示为待办 |
| 校验 overlay 是否真的合并进 source | `ktx sl read <source> --connection-id <conn>` | 工作台不做这一步，属于发布之后的运行时验收 |
| 查历史、导出、做恢复 | `/publish/history` | 工作台右栏只给最近 5 条摘要 |

### 3.14 业务上下文 · 指标清单

入口：`/metrics`。用于统一维护业务指标定义、计算口径、认证状态与数据绑定（Metric Catalog，REQ-0240 / REQ-0241）。

- **存储结构**：指标按业务域落盘为 `<contentRoot>/metrics/<domain>.yaml`（可选目录；目录不存在时页面展示空态而不报错）。
- **渐进式编辑**：抽屉分为「基础口径」「表与语义绑定（可选）」「Agent 避坑与校验（可选）」。先填写指标名称、业务域、口径说明与负责人保存草稿，英文标识可自动生成并修改；需要时再展开表绑定与 Agent 指引。
- **状态含义**：治理状态为「草稿 / 已认证 / 已废弃」，绑表进度为「未绑表 / 部分绑定 / 已绑表」，两者独立。引用断链与同义词冲突由健康提示披露，不会自动改写治理状态或阻断原表发布。
- **批量导入**：当前已合入的界面支持 CSV 文件或文本、UTF-8 BOM 模板和预检（`dryRun`），单次最多 500 行 / 2 MiB；已有已认证/已废弃指标受保护，跳过覆盖并报告明细。0.42 的原生 `.xlsx`、Excel 指标模板与完整格式校验要求见 [REQ-0241 Spec](specs/lucy-20261211-metric-webui-form-spec.md)，当前界面尚未实现直接上传 `.xlsx`。
- **角色权限**：所有者（`owner` 或开放模式）具备完整读写与导入权限；运维（`operator`）为只读浏览态，写操作接口返回 `403 OWNER_REQUIRED`。
- **查询边界**：清单维护不修改 `semantic-layer/` 或触发发布工作台重载。`metric_search` / `metric_get` 是旁路只读发现工具，由默认关闭的 `LUCY_METRICS_MCP_ENABLED` 控制，面向已认证指标并按角色及来源权限过滤；既有查数继续走 `lucy_read_source` → `lucy_query`，无需强制先调用指标工具。

## 4. Agent / 客户端接入指南

本章只讲**接入方**做的事：拿到地址、拿到 token、配好客户端、决定暴露哪些工具、连上之后验一遍。

与其它章的分工——同一件事不必看三遍：

| 你要做的事 | 看哪一章 |
| --- | --- |
| 配客户端、拉通连接、决定暴露哪些工具 | **本章** |
| 用 Python／Java 程序化查数（非对话式 Agent） | [4.6 用 Python／Java 程序化查数](#mcp-python-java-integration) |
| 建角色、发 token、看权限怎么判 | [3.5 访问治理 · 角色 / Agent / Token](#access-governance) |
| 按职责勾选工具 | [3.5 角色工具勾选速查](#role-tool-grant-matrix) |
| 排查 401、upstream 不可用、session 握手 | [6. FAQ 与排障指南](#troubleshooting)、[3.11 MCP 会话与上游连接](#mcp-session-upstream) |
| 语义怎么写、怎么交付 | [3.3 业务上下文 · 语义层](#semantic-layer)、[3.7 YAML 规范与交付验收](#yaml-delivery-standard) |

接入顺序：先在 `WebUI` 走完 [3.9 接入向导](#onboarding-guide) 的角色与 token 配置，再回到本章接客户端。

### 4.1 接入地址

接入地址以 WebUI 展示的 Public MCP endpoint（Advertise）为准。部署方通过
`LUCY_PUBLIC_MCP_URL` 配置该值。

| 层 | 含义 | 勿混淆 |
| --- | --- | --- |
| Listen | `LUCY_PROXY_HOST`:`LUCY_PROXY_PORT`（容器内默认 `7879`） | 勿写给 Agent |
| Publish | compose 宿主端口 / Ingress | remap 宿主端口时须同步 Advertise |
| Advertise | `LUCY_PUBLIC_MCP_URL` | WebUI / Agent 唯一事实源 |

未配置时 WebUI 显示本地开发 fallback，状态为 `fallback`，**不计** MCP 就绪。

```text
<LUCY_PUBLIC_MCP_URL>
```

请求必须携带：

```http
Authorization: Bearer ${LUCY_AGENT_TOKEN}
```

不要把 `KTX_INTERNAL_TOKEN` 分发给外部 Agent；它只用于 Lucy Proxy 调用 KTX upstream。

### 4.2 客户端配置

两种写法只差一个 `type` 字段，**都不要把 token 明文写进仓库**。

#### Codex / Claude Code `.mcp.json`

推荐使用环境变量，不把 token 明文写入仓库：

```json
{
  "mcpServers": {
    "lucy": {
      "type": "http",
      "url": "<LUCY_PUBLIC_MCP_URL>",
      "headers": {
        "Authorization": "Bearer ${LUCY_AGENT_TOKEN}"
      }
    }
  }
}
```

本机 shell 中读取 secret 文件：

```bash
export LUCY_AGENT_TOKEN="$(cat <PROJECT_ROOT>/.ktx/secrets/lucy-agent-token)"
```

#### Hermes / 通用 HTTP MCP client

```json
{
  "mcpServers": {
    "lucy": {
      "url": "<LUCY_PUBLIC_MCP_URL>",
      "headers": {
        "Authorization": "Bearer ${LUCY_AGENT_TOKEN}"
      }
    }
  }
}
```

生产或客户部署中，将 token 存在 Agent 平台的 secret store，再通过环境变量或平台变量注入。

### 4.3 可用工具面

本节是**接入侧**的工具面说明：接入方按这里决定给 `Agent` 暴露哪些 `MCP` 工具。

按职责分档的完整勾选矩阵见 [角色工具勾选速查](#role-tool-grant-matrix)（只读查询 / 业务问答 / 建模 / 控制面，图例 `●` 建议开 · `○` 按需 · `—` 不要开）——那是**管理员配授权角色时的视角**。本节给**接入方的视角**：有哪些工具、各自干什么、哪些绝对不能开。两者讲的是同一份清单，此处不重复列表。

产品侧目标是按**用途**灌「问数包／控制面包」（见权限架构文档终稿），业务问数用途不应带上控制面工具。用途向导与自动分档**尚未交付**时，仍用现有角色编辑器手工配置；口径按下面两轴理解，不要再把控制面当成「再勾几个 `allow.tools`」。

#### 工具全集

下表是运行时**可授予**的全部工具（75 个：含 REQ-0252 规范名 38 个与兼容/历史工具名 37 个），按类别分组。

**两轴授权（现行运行时）：**

| 轴 | 字段 | 覆盖什么 |
| --- | --- | --- |
| 问数／元信息／上下文／认证路线 | 角色的 `allow.tools`（及全局 `defaults.deny_tools`） | 下表除控制面以外的工具；未显式列出则不授予 |
| 控制面 | 角色的 `allow.ops` | 全部控制面工具（`lucy_ops_*`、`ops_semantic_publish`、`gov_*`、`obs_*`；注：`gov_semantic_validate` 亦兼容历史 `allow.tools` 的 `sl_validate`）；**只能**经此轴授予。写入 `allow.tools` 不会让控制面工具对 `Agent` 可见 |

过渡期允许同一 `Agent`／`Token` 同时具备问数授权与有效 `allow.ops`（单钥）；失窃＝读写同时暴露，靠少签发、短 TTL、泄露整钥吊销缓解。

| 工具 | 类别 | 用途 |
| --- | --- | --- |
| `data_query_run` | 数据面 | 规范名（兼容别名 `lucy_query`）：通过 MCP 网关 guardrail 执行受控语义查询，禁止原始 `SQL` |
| `data_detail_fetch` | 数据面 | 规范名（兼容别名 `lucy_fetch_detail`）：按冻结快照与批次游标拉取受控明细数据 |
| `data_schema_get` | 数据面 | 规范名（兼容别名 `lucy_read_source` / `lucy_freshness` / `entity_details`）：读取当前 agent 已授权 source 的语义定义与新鲜度元数据（支持单源或 1–4 批量读取） |
| `data_query_explain` | 数据面 | 规范名（兼容别名 `lucy_explain_query`）：解释 MCP 网关对查询的权限与 guardrail 判断（不取数） |
| `data_template_run` | 数据面 | 规范名（兼容别名 `lucy_certified_route` / `lucy_report_template`）：运行已发布的认证路径或报表模板（受 DataPlane 权限约束） |
| `lucy_query` | 数据面 | 运行授权语义查询；上游内部工具名为 `sl_query`，禁止原始 `SQL` |
| `lucy_fetch_detail` | 数据面 | 在已授权语义源（含支持的 Hive 分区范围）上连续取无业务度量的分区／明细行（可续页，受治理的明细取数合同）；与 `lucy_query` 同 ACL，不是原始 `SQL` 旁路 |
| `lucy_read_source` | 数据面 | 读取一个已授权 `semantic source` 的字段、指标与限制；上游内部工具名为 `sl_read_source` |
| `lucy_explain_query` | 数据面 | 解释同一组参数会如何被授权与限流，**不执行查询**；排障用，不是常规 dry-run |
| `lucy_freshness` | 数据面 | 返回 `source` 的语义层更新时间与物理数据 freshness 可用性 |
| `entity_details` | 数据面 | 实体画像、维度详情与元数据核对 |
| `sl_validate` | 数据面 | 语义配置校验（建模用），不读业务数据 |
| `data_catalog_list` | 元信息面 | 规范名（兼容别名 `lucy_catalog` / `kx_catalog` / `connection_list` / `discover_data` / `dictionary_search`）：列出当前 agent 可访问的连接与数据资产目录（支持范围、连接、关键字筛选与分页） |
| `data_session_begin` | 元信息面 | 规范名（兼容别名 `lucy_begin_question`）：记录一次业务问题，用于审计链路关联 |
| `data_session_continue` | 元信息面 | 规范名（兼容别名 `lucy_continue_question`）：问询预算用尽后继续同一问询，再开一档数据额度 |
| `data_handoff_prepare` | 元信息面 | 规范名（受 `modules.data_modeling.enabled` 开关门控）：导出已通过 ACL 校验的源表坐标、语义层裁剪视图、关联 Wiki 摘要与行级策略键，供外部数据加工模块立项消费 |
| `lucy_catalog` | 元信息面 | 列出当前 `token` 可见的 connection / source 与安全示例；取数前首选 |
| `lucy_begin_question` | 元信息面 | 上报一次自然语言问询，用于审计关联；可用 `LUCY_ENABLE_QUESTION_TOOL=false` 关闭 |
| `lucy_continue_question` | 元信息面 | 问询预算用尽后凭 `continueToken` 续查；默认未显式 begin 可续至多 5 次、begin active 可续 3 次；是否继续／重开以响应的 `continuable` 和 `next_step` 为准 |
| `dictionary_search` | 元信息面 | 在已采样字典值里定位业务值所在的源列 |
| `discover_data` | 元信息面 | 跨 wiki、语义层、原始表与列做自然语言发现 |
| `kx_catalog` | 元信息面 | 列出上游 `KTX` 侧可见的连接与源 |
| `connection_list` | 元信息面 | 列出当前 `token` 可见的数据库连接 |
| `wiki_search` | 上下文面 | 检索业务 wiki 页面；需角色显式授予 |
| `wiki_get` | 上下文面 | 规范名（兼容别名 `wiki_read`）：读取业务 Wiki 文档；需角色显式授予 |
| `wiki_read` | 上下文面 | 读取一篇业务 wiki 页面；需角色显式授予 |
| `skill_search` | 上下文面 | 规范名（兼容别名 `lucy_skill_search`）：检索已发布的业务 `Skill`；需角色显式授予 |
| `skill_get` | 上下文面 | 规范名（兼容别名 `lucy_skill_read`）：读取业务 `Skill` 的操作规范（支持 `skill://` 与 `lucy-skill://` URI）；需角色显式授予 |
| `lucy_skill_search` | 上下文面 | 检索受治理的业务 `Skill`；需角色显式授予 |
| `lucy_skill_read` | 上下文面 | 读取一篇业务 `Skill` 正文；需角色显式授予 |
| `metric_search` | 元信息面 | 检索已认证指标清单（Feature Flag `LUCY_METRICS_MCP_ENABLED`；旁路只读，不改 `lucy_query`） |
| `metric_get` | 元信息面 | 读取单个已认证指标定义与健康态（同上 Flag；旁路只读） |
| `lucy_metric_search` | 元信息面 | 仅兼容旧调用，权限与 `metric_search` 一致，不在工具列表中展示 |
| `lucy_metric_read` | 元信息面 | 仅兼容旧调用，权限与 `metric_get` 一致，不在工具列表中展示 |
| `lucy_certified_route` | 认证路线 | 运行一条已发布的认证路线，产出与审计；其取数仍走 `lucy_query` 的授权 |
| `lucy_report_template` | 认证路线 | 按已发布的报告模板产出报告；其取数仍走 `lucy_query` 的授权 |
| `gov_semantic_validate` | 控制面·语义校验 | 规范名（兼容别名 `sl_validate`）：验证语义层定义（控制面与历史 `allow.tools` 的 `sl_validate` 兼容） |
| `gov_connection_tables_apply` | 控制面·连接配置 | 规范名（兼容别名 `lucy_ops_connection_tables`）：批量维护连接的启用表范围；`allow.ops`＋精确连接 |
| `gov_source_semantic_apply` | 控制面·连接配置 | 规范名（兼容别名 `lucy_ops_source_import`）：批量导入源表语义；`allow.ops`＋精确连接 |
| `gov_semantic_publish` | 控制面·语义发布 | 规范名（兼容别名 `ops_semantic_publish`）：整批发布已交接的语义资产（先预演再整批确认，保持原幂等键） |
| `gov_concept_get` | 控制面·概念只读 | 规范名（兼容别名 `lucy_ops_concept_list` / `lucy_ops_concept_show` / `lucy_ops_concept_summary`）：只读查看概念列表、详情或统计汇总；实例级 |
| `gov_concept_scan` | 控制面·概念写入 | 规范名（兼容别名 `lucy_ops_concept_scan`）：预览→提交扫描概念候选绑定；实例级 |
| `gov_concept_binding_apply` | 控制面·概念写入 | 规范名（兼容别名 `lucy_ops_concept_set_canonical` / `lucy_ops_concept_reject`）：设定概念权威绑定或拒绝概念绑定；实例级 |
| `obs_status_get` | 控制面·可观测探针 | 规范名（兼容别名 `lucy_ops_runtime_status` / `lucy_ops_publish_status` / `lucy_ops_connection_status`）：只读探针，查看实例运行态、发布态与连接态（按已授权子域聚合返回） |
| `obs_inventory_list` | 控制面·可观测探针 | 规范名（兼容别名 `lucy_ops_semantic_inventory` / `lucy_ops_skill_inventory`）：只读探针，查看语义层与 Skill 文件计数（按已授权子域聚合返回） |
| `obs_wiki_inventory_list` | 控制面·可观测探针 | 规范名（兼容别名 `lucy_ops_wiki_inventory`）：只读探针，查看 Wiki 页面清单（独立 wiki 域授权） |
| `obs_diagnose_run` | 控制面·可观测探针 | 规范名（兼容别名 `lucy_ops_diagnose`）：只读探针，按 `request_id` 或有界 `time_window` 查询实例因果诊断记录 |
| `lucy_ops_connection_tables` | 控制面·连接配置 | 批量维护连接的启用表范围 / 移除 Schema；整批全成或全拒；`allow.ops`＋精确连接 |
| `lucy_ops_source_import` | 控制面·连接配置 | 批量导入源表语义、校验与版本回滚；`allow.ops`＋精确连接 |
| `lucy_ops_concept_list` | 控制面·概念只读 | 只读列出 `concepts/` 概念摘要（无计划机、不创建目录）；实例级 |
| `lucy_ops_concept_show` | 控制面·概念只读 | 只读查看单个概念及冲突状态；实例级 |
| `lucy_ops_concept_summary` | 控制面·概念只读 | 只读汇总全部概念或单概念统计；实例级 |
| `lucy_ops_concept_scan` | 控制面·概念写入 | 预览→提交扫描 semantic／wiki，写集仅 `concepts/*.yaml`；整批全成或全拒；实例级 |
| `lucy_ops_concept_set_canonical` | 控制面·概念写入 | 预览→提交将 binding 升为 canonical（需 summary）；实例级 |
| `lucy_ops_concept_reject` | 控制面·概念写入 | 预览→提交将 binding 标为 rejected；实例级 |
| `lucy_ops_runtime_status` | 控制面·可观测探针 | 只读实例就绪、版本、执行层 activation／verification 等活态（ODC 披露）；不探测 KTX、不访问客户库 |
| `lucy_ops_publish_status` | 控制面·可观测探针 | 只读发布权威、同步待办与最近 catalog reload 结果（ODC）；不触发发布／reindex／reload |
| `lucy_ops_connection_status` | 控制面·可观测探针 | 只读连接清单、启用／发现表计数与已存连通／列漂移缓存（ODC）；不触发连通测试 |
| `lucy_ops_semantic_inventory` | 控制面·可观测探针 | 只读语义层 Manifest／overlay 文件计数（ODC）；不含名称、路径或内容 |
| `lucy_ops_skill_inventory` | 控制面·可观测探针 | 只读 Skill 文件计数（ODC）；不含名称、路径或正文 |
| `lucy_ops_wiki_inventory` | 控制面·可观测探针 | 只读 Wiki 页面清单元数据（键／目录／更新／ACL 类别等，ODC）；无正文；需 wiki 域授权 |
| `ops_semantic_publish` | 控制面·语义发布 | 规范名 `gov_semantic_publish`。建批人在发布工作台核对一并生效的变更，所有者在角色权限页勾选发布连接，再在账户管理委托指定批次和期限。助手必须先预演，再整批确认。重试沿用原操作键，先查发布记录和问数装载，再由原用户复问 |
| `gov_role_apply` | 控制面·受托授权角色维护 | 仅在受托范围内创建、复制或更新普通窄包授权角色。先预演影响助手与数据范围，再原样附确认信息提交。行策略另行维护。仅支持本地文件权限模式。 |
| `gov_row_policy_apply` | 控制面·受托行策略绑定 | 仅在受托授权角色的指定表绑定或解绑已批准的静态模板。先预演再确认。模板定义与内联谓词不可修改。仅支持本地文件权限模式。 |
| `gov_role_read` | 控制面·授权角色 | 查看获授角色的范围与影响。须有对应工具授权和所有者委托，不能用于修改 |
| `gov_row_policy_read` | 控制面·行策略 | 查看获授角色的静态行策略模板引用。须有对应工具授权和所有者委托，不能用于修改 |
| `gov_agent_apply` | 控制面·助手管理 | 受托启停、设置普通助手完整角色集或追加个人行限制。每个动作须单独授权，不能解除原有限制。高危目标由所有者办理 |
| `gov_token_apply` | 控制面·凭据管理 | 分别授予签发、仅延长有效期或吊销权限。签发前须核实本人私有接收端，助手只获脱敏回执。未收到时先核实状态，确认丢失后吊销并重新签发。由本人完成首问验活 |
| `gov_agent_read` | 控制面·助手身份 | 查看指定助手的启用状态与授权角色。须有对应工具授权和所有者委托，不能用于修改 |
| `gov_token_read` | 控制面·凭证 | 查看指定助手的脱敏凭证标识与有效期。须有对应工具授权和所有者委托，不能用于修改 |
| `gov_wiki_content_apply` | 控制面·Wiki 正文 | 预览→提交批量上传／新建／更新／恢复 Wiki 正文；严禁改 ACL；`allow.ops`＋精确 `wiki_keys` 或 `wiki_path_prefixes` |
| `gov_wiki_access_apply` | 控制面·Wiki 访问范围 | 预览→提交批量变更 Wiki 对象级 `allowed_roles`；严禁改正文；`allow.ops`＋Wiki 范围＋`allowed_target_roles` |
| `gov_schema_manifest_apply` | 控制面·Schema Manifest | 单表 create-only 追加（preview→commit，省略 `dry_run` 默认预演）；复用 P1-90 校验与无锁内层；`allow.ops`＋精确连接 |
| `gov_source_semantic_get` | 控制面·语义只读 | 只读单表语义资产（`list` / `detail` / `history` 仅 overlay / `diff`）；`allow.ops`＋精确连接 |
| `lucy_ops_diagnose` | 控制面·可观测探针 | 只读按 request_id 或有界 time_window 查因果诊断记录（ODC）；无记录披露 coverage unknown |

> **这张表是机器校验的。** 运行时新增或下线工具而本表未同步，`npm run lint:handbook-tool-surface` 会失败。事实源是 `webui/server/proxy/acl.ts` 的 `DATA_PLANE_TOOLS` / `META_TOOLS` / `CONTEXT_TOOLS`、`webui/server/ops/control-plane.ts` 的 `CONTROL_PLANE_TOOLS` 与 `webui/server/mcp/tool-registry.ts` 的 `TOOL_REGISTRY`。

#### 选工具时最容易踩的三条

不要一上来就把 75 个全开。三个最容易踩的点：

1. **上下文面必须显式授予。** `wiki_search` / `wiki_read` / `lucy_skill_search` / `lucy_skill_read`（及规范名 `wiki_get` / `skill_search` / `skill_get`）不在角色里显式列出就没有——业务 `Skill` 明明已发布，`Agent` 却查不到。这是「配置了也不生效」的头号原因。
2. **按任务补上下文通道。** 引用 Wiki 业务定义或 Skill 规程时，需要相应工具通道与对象 ACL；简单语义事实题不强制额外检索。`lucy_begin_question` 是可选问询上报，漏调不阻止查数；预算及推断关联仍按运行时规则处理，不应宣称未勾 begin 就没有审计。详见 [意图识别](#mcp-technical-intent) 与 [审计边界](#mcp-technical-audit)。
3. **控制面走 `allow.ops`，且与问数分档。** 连接配置（Wave-1 两项）与概念只读／写入分授；概念工具是实例级，不被所选业务连接限域。过渡期可以把控制面授权角色绑到**同一**问数 `Agent`（单钥），但**不要**把 `lucy_ops_*` / `gov_*` / `obs_*` 写进普通问数角色的 `allow.tools`——那样不会生效。首次获得控制面写权时，须先持久吊销旧 Token 再签发（自动转换未交付前由所有者手工完成）。

`entity_details`、`discover_data`、`dictionary_search`、`kx_catalog`、`connection_list`、`sl_validate`、`lucy_certified_route`、`lucy_report_template` 属于按需工具，默认不开；每个工具的推荐开合档位见 [角色工具勾选速查](#role-tool-grant-matrix)。

#### 绝对禁止授予的工具

`sl_query` 与 `sl_read_source` 是上游 `KTX` 的内部工具名，**不是 `Agent` 可见工具**：`Proxy` 对它们一律返回 `AbsoluteDeny`，与角色的 `allow.tools` / `allow.ops` 无关。`Agent` 直连调用必然被拒；对应能力只能通过 `lucy_query` / `lucy_read_source` 使用。原始 `SQL` 执行与记忆注入同样不可授予。

#### `lucy_query` 参数建议

```json
{
  "connectionId": "poc-mysql-aliyun",
  "measures": ["poc_ad_revenue_daily.ad_revenue"],
  "dimensions": [
    { "field": "poc_ad_revenue_daily.dt", "granularity": "month" }
  ],
  "segments": ["poc_ad_revenue_daily.domestic"],
  "order_by": [
    { "field": "poc_ad_revenue_daily.dt", "direction": "asc" }
  ],
  "limit": 20
}
```

注意：

| 规则 | 原因 |
| --- | --- |
| 使用 source-qualified key，如 `source.measure` | `ACL` 需要显式表归属 |
| `dimensions` / `order_by` 用对象数组 | `Proxy` 会校验 shape |
| 不传 `query` / `sql` 原始 `SQL` | raw query 默认拒绝 |
| `limit` 默认 `LUCY_QUERY_DEFAULT_LIMIT`（100），上限按身份分档：`interactive` 为 `LUCY_QUERY_MAX_LIMIT`（1000），`integration` 为 `LUCY_QUERY_INTEGRATION_MAX_LIMIT`（10000） | 防止过大结果，同时允许集成客户端自主传参 |
| 问询作用域重查询并发默认上限 8，另受实例／工作负载容量约束 | 问询并发超限 `question_budget_concurrency_exceeded`；按返回的 `next_step.max_inflight` 缩并发重试 |

### 4.4 平台用量与可问治理面

除业务语义与业务 `Wiki` 外，Lucy 还提供**平台用量**连接（旧称「运维问数连接」）：把治理侧的事实（配置人口、窗口活动、访问分级、授权与访问路径、表采用率）物化成**只读语义源**，让获授的分析 `Agent` 用 `lucy_query` 直接问出来，而不必人去翻审计页面。它**不是**站点「运维」登录档，也**不是**控制面写配置。

现行机器连接 ID 仍是 `lucy-ops`（迁移方向 `lucy-usage` 尚未实施，接入与 `lucy_query` 仍写 `lucy-ops`）。本节讲清三件事：有哪些源、怎么授权、怎么问。

#### 平台用量的 12 个语义源

连接 ID 是 `lucy-ops`，`schema` 固定为 `main`，共 12 个源（与可问治理面冻结集合一致：W0∪W1∪W2）：

| 源 | 回答什么 |
| --- | --- |
| `ops_agents` | 配置了多少 `Agent`（配置人口） |
| `ops_tokens` | 可用 `Token` 数量与调用量 |
| `ops_agent_activity` | 窗口内的 `Agent` 活跃情况 |
| `ops_question_kpi_agents` | 问询 KPI 口径下的 `Agent` 分档 |
| `ops_grant_paths` | 授权路径 |
| `ops_access_paths` | 实际访问路径 |
| `ops_edge_signals` | 边的状态信号（闲置授权、需复核、溢出等） |
| `ops_map_nodes` | 图节点计数 |
| `ops_map_meta` | 图元数据与覆盖率 |
| `ops_table_adoption` | 表采用率与近窗未访问 |
| `ops_calls` | 原始调用（旧源） |
| `ops_call_tables` | 调用到表（旧源） |

`ops_calls` 与 `ops_call_tables` 是**旧源**：它们不带时间窗与快照语义，出现任何 `gov.*` 参数会被拒绝。平台用量**不**随「全启用表」通配自动带上，须显式授权。

#### 平台用量授权四步（缺一不可）

完整「平台用量分析」路径＝① 用量源／表授权 ② 问数包工具 ③ 配套 Skill／Wiki 对象 ACL。三件套自动补授权尚未交付时，须逐步手工完成；只复制表和工具、不改对象 ACL，不能宣称规程路径已就绪。

1. **连接块**：服务端在启动时确保 `ktx.yaml` 里存在 `lucy-ops` 连接块（`driver: sqlite`、`readonly: true`、指向审计库、`schemas: [main]`），并把 `enabled_tables` 收敛到本地 Manifest 实际有的物理表。
2. **授权角色**：产品主称是**平台用量分析**；现行参考模板／正式 Role 机器 ID 仍是 `lucy_ops_reader`，模板列出全部 12 个源。**从模板「基于此新建」**才会一次带齐源名。可授给任意分析 `Agent`，不要求站点运维登录身份。
3. **表范围**：**这一步必须管理员手动做**。现行 `ensure` **不改**已存在正式角色的表选择器——它不自动改 `access.yaml` 里的 Role／`Agent`。已落盘的正式角色（含早期 `Docker` demo）可能仍只有两三个表，需要到 `/admin/roles` 显式扩表选择器，或重建／改绑。源没有列入角色的表选择器，就不在该角色的允许集内，查询会被拒。
4. **配套规程（Skill／Wiki）**：已发布的 `lucy-ops/ops-questioning`（对象 ACL 常钉 `lucy_ops_reader`）把「谁被拒绝」「哪些授权没人用」「哪些表近窗没访问」等问法路由到对应源，并附带同路径 wiki。**新建／复制出的新 Role id 须另行加入各对象 ACL**，且同一角色还须具备对应的发现／读取工具通道；禁止用 A 角色的工具拼接 B 角色的对象授权。

第 3、4 步是最常见的卡点：**工具勾齐、角色建好，但表范围没扩** → 报「无权访问」而非「没有数据」；**表齐了但对象 ACL 仍只认旧 Role 名** → 规程发现／读取失败。

#### 怎么问：`gov.*` 参数

治理源通过 `lucy_query` 的 `filters` 接受 `gov.*` 参数，`Proxy` 会**先剥离再转发**，这些字段不会进入语义层或上游 `KTX`：

| 参数 | 取值 | 作用 |
| --- | --- | --- |
| `gov.window_hours` | `24`、`168` | 按小时窗口 |
| `gov.calendar_days` | `7`、`30` | 按日历日窗口，可配 `gov.calendar_tz`（缺省 `Asia/Shanghai`） |
| `gov.start_iso` + `gov.end_iso` | 成对 | 显式半开区间 |
| `gov.trust` | 与访问关系图同一枚举 | 按信任档过滤 |
| `gov.focus_agent` / `gov.focus_role` / `gov.focus_table` | `conn::schema::table` | 收窄物化子图 |
| `gov.focus_token_label` | `Token` 标签 | 只过滤访问层，不改授权层 |

三条硬规则：

- **窗三选一**，同时给多个窗参数会返回 `invalid_arguments`。
- **默认窗是 `gov.calendar_days=30`（`Asia/Shanghai`），且含今日**：快照时刻 `2026-11-01T12:00:00+08:00`、`calendar_days=30` 对应 `[2026-10-03T00:00:00+08:00, 2026-11-02T00:00:00+08:00)`。这不是「此前 30 个完整日」。问「近 7 天」要显式传 `gov.calendar_days=7`。
- **未知 `gov.` 前缀直接 `invalid_arguments`**，不做静默忽略。

示例：

```json
{
  "connectionId": "lucy-ops",
  "sourceName": "ops_agents",
  "measures": ["ops_agents.agent_count"],
  "filters": [{ "field": "gov.calendar_days", "op": "eq", "value": 30 }]
}
```

#### 边界与不适用的场景

- **图 ≠ 论述**：访问关系图是静态渲染，问数是动态投影，两者数字**不要求逐格对等**。谈 `Agent` 用量以问数为准。
- **问数不替代审计导出**：需要证据链时仍走 [访问日志](#access-governance) 与 `CSV` 导出。
- **本能力不随收口自动上线**：客户环境的部署、镜像与升级台账不在这条功能合同的出口内，需要走交付流程。

### 4.5 接入自检

接完之后按这个顺序验一遍。每一步失败都指向不同的原因，别跳步：

1. **地址对不对**——用 `WebUI` 展示的 Public MCP endpoint（Advertise），不是容器内 `7879`。状态显示 `fallback` 表示没配 `LUCY_PUBLIC_MCP_URL`，**不算就绪**。
2. **能不能连上**——`tools/list` 能返回，并能看到预期的那几个工具。返回 401 是 token 问题，见 [6.5 MCP 返回 401](#mcp-401)。
3. **能不能取数**——先 `lucy_catalog` 看可见的 source，再 `lucy_read_source` 读一个，再 `lucy_query` 查一条。顺序反了容易把「没授权」误判成「没数据」。
4. **问询协议通不通**——角色若开了 `lucy_begin_question`，确认客户端每次新问询都调用一次；审计的问询记录靠它，问询预算也接在它后面。
5. **session 有没有断**——若 `lucy_catalog` 正常但取数全失败，看 `Mcp-Session-Id` 有没有在 `initialize` 之后每个请求都回传，见 [3.11 MCP 会话与上游连接](#mcp-session-upstream)。

完整的最小健康检查清单见 [6.9 最小健康检查清单](#health-checklist)。

### 4.6 用 Python／Java 程序化查数

用代码拉数时，Lucy **只支持 MCP HTTP + Agent Bearer**。没有官方 Python／Java SDK，也**没有**独立的 REST 查数 API。Admin OpenAPI 只用于建 Agent／发 Token（管控面）。

> 规范工具名为 `data_catalog_list`、`data_schema_get`、`data_query_run`、`data_query_explain`、`data_detail_fetch` 等；本节中的 `lucy_catalog`、`lucy_query`、`lucy_read_source` 是仍可用的兼容别名。完整工具表见 [4.3 可用工具面](#available-tools)。

- 下载代码：[Python](/api/help/guide/lucy_mcp_client.py) · [Java](/api/help/guide/LucyMcpClient.java)
- 下载参数：[四个业务场景](/api/help/guide/integration-mcp-cases.json) · [分片拉数](/api/help/guide/integration-mcp-shards.json)

**步骤摘要**

1. 在 WebUI 建角色并授权连接、表、行范围与 `data_catalog_list`／`data_query_run`（兼容别名 `lucy_catalog`／`lucy_query`）等工具，再建独立 Agent。
2. 把系统 Agent 标为 `workloadClass=integration`，读回确认后签发 Token。将完整 `/mcp` 地址和连接信息提供给接入方，Token 通过私密渠道交付。
3. 客户端发 `initialize`，记录 `Mcp-Session-Id` 和协商的协议版本。发送无 `id` 的 `notifications/initialized` 并处理空的 HTTP `202`，后续请求携带 `Mcp-Session-Id` 和 `MCP-Protocol-Version`。
4. 先 `data_catalog_list`，再以 `tools/call` 调用 `data_query_run`／`data_schema_get`（兼容别名 `lucy_query`／`lucy_read_source`）。

**`data_query_run`（兼容别名 `lucy_query`）参数（摘要）**

| 参数 | 必填 | 要点 |
| --- | --- | --- |
| `connectionId` | 是 | 先经 catalog 确认可见 |
| `measures` | 条件 | `source.measure`；指标分析必填 |
| `dimensions` | 否 | **对象数组** `[{ "field":"source.col" }]`，禁止字符串数组 |
| `filters` | 否 | 推荐 `{field,op,value}`；也可用表达式字符串 |
| `segments` | 否 | 如 `superstore_orders.active_rows` |
| `order_by` | 否 | `{field,direction}`；`orderBy` 仅为别名，勿冲突双传 |
| `limit` | 否 | 见下行数限制 |

成形明细：已带 `dimensions`／`filters`／`segments` 时可省略业务 `measures`（grain 投影 + 技术列 `_lucy_detail_count`）。禁止原始 SQL。

**行数限制**

| 项 | 出厂 | 环境变量 |
| --- | --- | --- |
| 默认 limit | 100 | `LUCY_QUERY_DEFAULT_LIMIT` |
| 单次上限（`interactive`） | 1000 | `LUCY_QUERY_MAX_LIMIT` |
| 单次上限（`integration`） | 10000 | `LUCY_QUERY_INTEGRATION_MAX_LIMIT` |

无原生 offset／游标；超档位上限时按时间或主键过滤手动分片。大响应遇 `response_too_large`／`memory_pressure` 须缩 limit，禁止原样重打。

**失败处理（最低契约）**

| 机读信号 | 正确处理 |
| --- | --- |
| `query_concurrency_exceeded`／`capacityScope=workload` | 按 `retryAfterMs` 退避＋抖动后缩并发重试 |
| `response_too_large`／`memory_pressure` | 禁止无节流原样重打；缩小 `limit` 或改过滤 |
| HTTP `404`／`upstream_session_required` | 重建 `initialize` 会话后再重试一次 |
| 非预期 JSON／缺 `result` | 严格抛错；禁止静默返回空 `rows` |

**接入自检**

运行参考客户端后，先核对目录里的连接，再比较单表及跨表的明细和汇总。使用标准 demo 参数时，四个业务场景分别返回 4、3、4、3 行，单表和跨表分片各合并 1,000 行，金额合计为 1459476.0953。换用自己的数据时，以同一权限范围内的独立 SQL 核对行键、列、金额和去重计数。每段 `totalRows` 对应本次返回行数。

#### 四个可复跑的查数场景

下载参数文件 [integration-mcp-cases.json](/api/help/guide/integration-mcp-cases.json)，Python／Java 两个客户端读取同一份请求参数。使用本机 `demo-mysql` 合成数据时可按下表核对字段和行数；换到自己的环境时，替换连接、语义源、字段和筛选条件，并为 Agent 授权涉及的表。

| 业务场景 | 查询形状 | 本机 demo 核对点 |
| --- | --- | --- |
| 单表汇总 | 按区域查询销售总额和去重订单数 | 4 个区域；East 销售总额 550670.8159，订单数 371 |
| 单表明细 | 取 East 前 3 条有效订单明细，省略业务 `measures` | 3 个不同的 `row_id`；同时返回订单号、客户名和金额 |
| 多表汇总 | 按区域和负责人查询销售总额及订单数，使用订单与区域负责人表之间已声明的关联 | 4 个区域、各有一名负责人；各区域销售额和订单数与单表汇总一致 |
| 多表逐行结果 | 用订单行键 `row_id` 分组，返回前 3 条 East 订单、每行销售额和区域负责人 | 3 个不同行键；订单号、金额与单表明细对应，并返回负责人 |

省略业务 `measures` 的自动行投影以单一语义源为粒度；跨表逐行场景显式给出行键、度量和已声明的关联字段，便于核对关联后行数和金额。

#### 运行参考客户端

两个示例都直接通过 MCP 读取目录并执行用例文件里的四种查询。运行时提供完整的 `LUCY_MCP_URL`（本机 demo 常为 `http://127.0.0.1:57881/mcp`）和已授权的 integration Agent Token（`LUCY_MCP_TOKEN`）。查询优先读取 `result.structuredContent`；目录等工具可从 `result.content` 的文本块读取 JSON。`headers` 与 `rows` 是表格结果；`totalRows` 是本次实际返回的行数，分片总数需由客户端累加。金额按十进制字符串解析，订单行键和计数为整数。

```bash
# Python 参考客户端（先替换真实地址与 Token 环境变量）
python3 lucy_mcp_client.py integration-mcp-cases.json

# Java 参考客户端（需要 Java 11+ 与 Gson）
java -cp "out:<GSON_JAR>" com.example.lucy.integration.LucyMcpClient integration-mcp-cases.json

# 分片拉数并合并（下载 integration-mcp-shards.json）
python3 lucy_mcp_client.py integration-mcp-shards.json --merge
java -cp "out:<GSON_JAR>" com.example.lucy.integration.LucyMcpClient integration-mcp-shards.json --merge
```

`integration-mcp-shards.json` 的示例按唯一整数订单行键 `row_id` 分成四段，每段使用左闭右开区间并按行键升序；单表和跨表各合并 1,000 行，标准 demo 两种结果的金额总计均为 1459476.0953。换用自己的数据时，把 `rowKeyField` 改成可见的唯一整数行键，设置区间、每段宽度、实例行数上限与独立 SQL 得到的 `expectedRows`、`expectedAmount`；段宽不得超过实例上限。示例会核对列顺序、每段 `totalRows`、行宽、行键范围与顺序、重复行键和总金额，任何不一致都会退出并报错。

[协议与工具面参考](#available-tools) · [MCP 技术答疑](#mcp-technical-faq)

## 5. 配置与环境变量速查

### 5.1 `webui/config/access.yaml`

结构：

```yaml
roles:
  <role_id>:
    description: <text>
    allow:
      connections:
        - <connection-id>
      tableSelectors:
        - connection: <connection-id>
          schema: <schema>
          names:
            - <source-name>
        - connection: <connection-id>
          schema: <schema>
          prefix: kx_
      tools:
        - lucy_catalog
        - lucy_query

users:
  - id: <agent-id>
    name: <display-name>
    enabled: true
    role: <role_id>
    tokens:
      - hash: sha256:<hex>
        label: <token-label>
        created: 2026-07-29
        expires_at: 2026-08-29T00:00:00Z
        # Proxy 鉴权强制拒绝已过期或不可解析的 expires_at；缺省则永不过期。

defaults:
  deny_tools:
    - sql_execution
  known_tools:
    - lucy_catalog
    - lucy_query
  table_touching_tools:
    - lucy_query
  sensitive_metadata_tools:
    - dictionary_search
  sensitive_table_prefixes:
    - dataforai.kx_
```

约束：

| 配置 | 约束 |
| --- | --- |
| `role.allow.tools` | 必须非空；包含 wildcard `*` 会触发 fail-closed，整个 role 解析失败 |
| `tableSelectors` | `names` 与 `prefix` 二选一；匹配 0 个 source 会 fail-closed |
| `users[].allow` | legacy，只读兼容；新 Agent 必须选择 role |
| `users[].tokens[].hash` | 只存 hash，不存明文 |
| `users[].tokens[].expires_at` | Proxy 鉴权强制拒绝已过期 token；建议到期后仍撤销以清理 YAML |
| `defaults.deny_tools` | 全局拒绝优先于 role allow |

### 5.2 `ktx.yaml`

关键字段：

```yaml
connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
    host: <CHANGE-ME-MYSQL-HOST>
    port: 3306
    database: dataforai
    username: <CHANGE-ME-USERNAME>
    password: file:<CHANGE-ME-ABS-PATH-TO-PROJECT>/.ktx/secrets/mysql-aliyun-password
    schemas:
      - dataforai

  starrocks-r1:
    driver: mysql
    engine: starrocks
    wire_protocol: mysql
    readonly: true
    r1_target: true
    enabled_tables:
      - dataforai.kx_fact_financial_amount
    host: <CHANGE-ME-STARROCKS-HOST>
    port: 9030
    database: dataforai
    username: <CHANGE-ME-STARROCKS-READONLY-USERNAME>
    password: env:LUCY_DB_PASSWORD_STARROCKS_R1
    schemas:
      - dataforai

storage:
  state: sqlite
  search: sqlite-fts5
  git:
    author: ktx <ktx@example.com>

setup:
  database_connection_ids:
    - mysql-aliyun
    - starrocks-r1
```

字段说明：

| 字段 | 用途 |
| --- | --- |
| `connections.<id>.driver` | KTX 连接 driver |
| `engine` / `wire_protocol` | Doris/StarRocks 等 MySQL wire 目标需要明确；原生 MySQL 通常只需 `driver: mysql` |
| `readonly` | 运维意图；数据库账号仍应真实只读 |
| `r1_target` | 标记该连接面向 R1 / Agent 只读目标使用 |
| `enabled_tables` | WebUI 启用表范围和 MCP 暴露基础范围 |
| `schemas` | 配置态 schema；manifest 是否存在由 Catalog reload 检查 |
| `password` | 推荐 `file:` 或 `env:`；不要 inline 明文 |
| `storage.state` / `storage.search` | 本地状态库和全文索引实现 |
| `storage.git.author` | KTX/Lucy 产生变更时使用的 Git author 标识 |

### 5.3 环境变量

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `KTX_PROJECT_ROOT` | 向上查找 `ktx.yaml` | 指定 Lucy/KTX 项目根 |
| `KTX_INTERNAL_TOKEN` | 卷内 `.ktx-ui/ktx-internal-token` | Lucy Proxy 转发到 KTX upstream 时使用的内部 Bearer。平滑升级复用该文件 |
| `LUCY_AGENT_TOKEN` | 无 | 推荐客户端配置占位；由本机 secret store 或 shell 环境注入 |
| `LUCY_WEBUI_HOST` | `127.0.0.1` | Fastify 绑定 host |
| `LUCY_WEBUI_PORT` | `5174` | Fastify API / 静态 WebUI 端口 |
| `LUCY_WEBUI_DIST_DIR` | `webui/dist` | 生产静态资源目录 |
| `LUCY_PROXY_HOST` | `127.0.0.1` | MCP Proxy 绑定 host |
| `LUCY_PROXY_PORT` | `7879` | MCP Proxy 端口 |
| `LUCY_PROXY_UPSTREAM_HOST` | `127.0.0.1` | KTX MCP upstream host |
| `LUCY_PROXY_UPSTREAM_PORT` | `7878` | KTX MCP upstream port |
| `LUCY_PROXY_MAX_BODY_BYTES` | `1048576` | Proxy 请求体上限 |
| `LUCY_PROXY_UPSTREAM_TIMEOUT_MS` | `30000` | 上游超时 |
| `LUCY_ACCESS_CONFIG_PATH` | `webui/config/access.yaml` | 覆盖 access 配置路径 |
| `LUCY_ADMINS_CONFIG_PATH` | `webui/config/admins.yaml` | 覆盖 WebUI 管理员配置路径 |
| `LUCY_WEBUI_AUTH` | （空） | `required`：无管理员时进入 bootstrap；`off`：强制开放（仅调试） |
| `LUCY_WEBUI_SESSION_SECRET` | 自动落到 `.ktx-ui/webui-session-secret` | WebUI 登录会话 HMAC 密钥 |
| `LUCY_AUDIT_DB` | `.ktx-ui/audit.sqlite` | 覆盖 MCP 审计库 |
| `LUCY_AUDIT_QUERY_KEY` | （未设置） | 启用查询原文加密冷存（Spec 124）；未设置则不写冷存 |
| `LUCY_AUDIT_COLD_DIR` | `.ktx-ui/audit-cold/query-artifacts` | 覆盖查询原文冷存目录 |
| `LUCY_EVAL_DB` | `.ktx-ui/eval/runs.sqlite` | 覆盖评测运行库 |
| `LUCY_ENABLE_INSTRUCTIONS_INJECTION` | 开启 | `false` 时关闭 initialize instructions 注入 |
| `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS` | 关闭 | `1` 或 `true` 时下发 P1-77「Business Context Adoption」；未设置为候选 A |
| `LUCY_ENABLE_QUESTION_TOOL` | 开启 | `false` 时不注入 `lucy_begin_question` |
| `LUCY_STORE_QUESTION_PREVIEW` | 开启 | 是否保存脱敏问题预览 |
| `LUCY_QUESTION_PREVIEW_MAX_CHARS` | `500` | 问题预览最大长度 |
| `LUCY_QUESTION_PREVIEW_RETENTION_DAYS` | `30` | 问题预览保留天数 |
| `LUCY_QUESTION_PREVIEW_PURGE_SAMPLE_RATE` | `0.01` | `lucy_begin_question` 后 lazy purge 采样率 |
| `LUCY_REPORTED_TURN_ATTACH_WINDOW_MS` | `600000` | reported question 与后续调用关联窗口 |
| `LUCY_TURN_INFER_GAP_MS` | `120000` | inferred turn 聚类间隔 |
| `LUCY_TURN_INFER_LOOKBACK_HOURS` | `24` | inferred turn 查询回看窗口 |
| `LUCY_QUERY_DEFAULT_LIMIT` | `100` | `lucy_query` 默认 limit（两档共用） |
| `LUCY_QUERY_MAX_LIMIT` | `1000` | `lucy_query` `interactive` 档最大 limit |
| `LUCY_QUERY_INTEGRATION_MAX_LIMIT` | `10000` | `lucy_query` `integration` 档最大 limit |
| `LUCY_QUERY_MAX_INFLIGHT` | `4` | 单 token 并发 `lucy_query` 上限 |
| `LUCY_R1_SLOW_QUERY_MS` | `30000` | R1 observability 慢查询阈值 |
| `LUCY_R1_HERMES_ACCURACY_REPORT` | 未设置 | R1 observability 读取外部 Hermes 准确率报告 |
| `LUCY_SMTP_PROFILE_FILE` | 无 | 邮件通知的 profile 文件路径（只读）。未设置即邮件通知关闭，不产生任何出网连接 |
| `LUCY_SMTP_PASSWORD_FILE` | 无 | 邮件通知的 SMTP 密码文件路径（只读）。只有配置了用户名时才需要；未设置时该文件不会被读取 |
| `LUCY_SMTP_CA_FILE` | 无 | 邮件通知的可选私有 CA 文件路径（只读）。只追加信任，不关闭证书校验 |

Docker 常用宿主映射变量：

| 变量 | 用途 |
| --- | --- |
| `LUCY_WEBUI_HOST_PORT` | 宿主机映射到容器 `5174` |
| `LUCY_PROXY_HOST_PORT` | 宿主机映射到容器 `7879` |
| `KTX_VERSION` | 构建镜像时安装的 KTX 版本 |
| `LUCY_EXPECTED_KTX_VERSION` | smoke/health 期望版本 |

### 5.4 邮件通知（可选 SMTP 通知）

邮件通知是**可选能力，默认关闭**。它只承载部署方选定的通知，不改变登录账户、认证、恢复流程或审计事实源。当前批次只有两类邮件：**审计健康提醒**（审计账本不可用／恢复）和**测试邮件**。没有忘记密码、验证码、部署许可或业务数据通知。

**术语边界**：`queued` 表示已加入**通知队列**，不表示 SMTP 已接受、也不表示收件箱已送达；`sending`／`sent`／`dead` 同理。HTTP 202 的文案是「测试邮件已加入发送队列」，**不得**写成「发送成功」。

#### 5.4.1 配置文件

profile 只从 `LUCY_SMTP_PROFILE_FILE` 指向的文件读取；密码只从 `LUCY_SMTP_PASSWORD_FILE` 指向的独立 Secret 文件读取；可选私有 CA 从 `LUCY_SMTP_CA_FILE` 读取。**profile 内不允许出现 `password`／`pass`／`secret` 字段**，出现即整份配置被判为不可用。

```yaml
# profile.yaml —— 非敏感，可放 ConfigMap
enabled: true
host: smtp.customer.internal
port: 587
security: starttls        # 只允许 tls（直连 TLS）或 starttls（原地升级）
from: lucy@customer.internal
username: lucy-notifier   # 可选；设置时必须同时提供密码文件
recipients:               # 1-20 个；只出现在 Bcc，收件人互相看不到
  - data-ops@customer.internal
notifications:
  auditHealth: true
```

| 字段 | 规则 |
| --- | --- |
| `host` | 主机名或 IP；不含 scheme、路径、端口、用户信息；最长 253 |
| `port` | 1–65535，必须显式配置，不从安全模式推断 |
| `security` | 仅 `tls` 或 `starttls`；**不支持明文 SMTP**，升级失败即终止，不降级 |
| `from` | 单一邮箱地址，不带显示名，不含换行；最长 254 |
| `username` | 可选，最长 256；设置时必须有非空密码文件；未设置时密码文件不会被读取 |
| `recipients` | 1–20 个去重地址；启用时必填 |
| `notifications.auditHealth` | 布尔，缺省 false；只控制审计账本事故／恢复提醒，不控制测试邮件 |

配置在**启动时读取一次并缓存**，文件变更不热加载，**需要重启才生效**。

#### 5.4.2 Helm 接线

```yaml
# values.yaml
smtp:
  enabled: true
  host: smtp.customer.internal
  port: 587
  security: starttls
  from: lucy@customer.internal
  username: lucy-notifier
  recipients:
    - data-ops@customer.internal
  auditHealth: true
  existingSecret: customer-smtp-secret   # 客户自有的 Kubernetes Secret，只按名字引用
  passwordKey: password
```

密码与可选 CA **只能**来自客户自有的 Kubernetes Secret，Chart 只读挂载、只传文件路径，**不会**渲染任何 SMTP Secret。`smtp.enabled=false`（默认）时，渲染产物里**没有** SMTP ConfigMap、没有挂载、没有环境变量，也没有任何网络行为。

以下情况 **render 直接失败**（不会产出装不起来的 Deployment）：`smtp.password` 等内联密码字段；设置了 `username` 却缺 `existingSecret`／`passwordKey`；`security` 不是 `tls`／`starttls`；`port` 越界；`host` 含 scheme／端口／路径；`from` 或 `recipients` 不是合法地址或含控制字符；`recipients` 为空或超过 20 个；`extraEnvFrom` 试图用 `LUCY_SMTP` 前缀覆盖，或把 SMTP 密码 Secret 投影成环境变量。

#### 5.4.3 运维操作

```bash
# 查通知状态（仅所有者；不返回 host、用户名、发件地址、收件人与任何秘密）
curl -H "Authorization: Bearer $TOKEN" https://lucy.example.com/api/admin/notifications/status

# 提交一封测试邮件：202 表示已加入发送队列，不表示已发送
curl -X POST -H "Authorization: Bearer $TOKEN" https://lucy.example.com/api/admin/notifications/test

# 查看单条通知的状态（不返回 payload 与收件人）
curl -H "Authorization: Bearer $TOKEN" https://lucy.example.com/api/admin/notifications/12
```

#### 5.4.4 排障

| 现象 | 排查 |
| --- | --- |
| 状态为 `disabled` | 未设置 `LUCY_SMTP_PROFILE_FILE`，或 profile 里 `enabled: false` |
| 状态为 `unavailable` | 看 `errorCode`：`smtp_profile_invalid` 查 profile 形状；`smtp_secret_unavailable` 查密码文件是否存在且非空；`smtp_ca_unavailable` 查 CA 文件是否为 PEM；`smtp_auth_incomplete` 查是否配了用户名却没给密码文件 |
| 通知一直 `queued` | worker 未运行（配置不可用时 worker 不启动）；或 SMTP 服务器不可达，错误码见 `lastErrorCode` |
| 通知 `dead` | `last_error_code` 为 `smtp_rejected` 表示服务端永久拒绝（5xx）；`expired` 表示超过 7 天有效期不再投递 |
| 客户 SMTP 需要自签 CA | 把 CA 放进客户自有 Secret，配置 `smtp.ca.enabled=true` 与 `smtp.ca.existingSecret`；CA **只追加信任**，证书校验不会被关闭 |

SMTP 服务器接受信件**不等于**最终投递到收件箱；Lucy 只记录 SMTP 提交结果，不追踪退信、阅读或外部投递回执。

#### 5.4.5 禁用与回滚

把 `smtp.enabled` 改回 `false` 并重启即停止新投递，已排队的行保留但不投递。回滚到不识别 `notification_outbox` 表的旧版本前，按 Chart 的 `UPGRADE.md`／`ROLLBACK.md`「Optional SMTP notifications (chart 0.2.8+)」段处理该表——**默认保留**（旧版本不读写它），清理是可选项。禁用与回滚都不影响登录账户、审计账本、权限与恢复密钥；密码不会进入备份明文附件。

### 5.5 品牌外观（/admin/branding）

入口：`/admin/branding`。配置客户侧看到的品牌，**只有三项**：

| 项 | 说明 |
| --- | --- |
| 客户 `Logo` | 图片文件 |
| 产品名称 | 最长 64 字符，留空回落默认 `Lucy WebUI` |
| 品牌副标题 | 最长 64 字符，留空回落默认「可信 Agent 数据层」 |

**`Logo` 的限制**：

- 格式仅 `PNG` / `JPEG` / `GIF`；`.svg`、`.webp` 不接受。
- 大小上限 **512 KB**。
- 像素限制宽高各 32–160 px，推荐 48×48。
- 按**内容嗅探**判定类型，不只看扩展名；嗅探失败报「无法识别为 PNG、JPEG 或 GIF 图像」。

**存储位置**：元数据写 `webui/config/branding.yaml`，二进制写 `webui/config/branding/logo.<ext>`。上传会覆盖旧文件，文件名被强制改写为 `logo<ext>`。

**生效范围**：侧栏品牌区与登录页。**浏览器标签页标题不变**（静态页面标题），也**不影响 `MCP` 客户端看到的名称**——代理回落到本地时 `serverInfo.name` 是固定的 `lucy-mcp-proxy`。

**权限**：读取是公开的（登录页在鉴权前就要拿品牌），**写入需要登录会话但不设 owner 门禁**——运维角色也能改品牌。写入会落配置审计。

### 5.6 登录账户（/admin/accounts）

入口：`/admin/accounts`，管理 `WebUI` 登录账户。身份判定与权限裁决读的是 `webui/config/admins.yaml`（示例见 `webui/config/admins.yaml.example`），**每次安全判定都重新读盘**，不依赖展示缓存。

**字段**：登录账户 `ID`（主键）、邮箱、显示名、角色（所有者 / 运维）、状态（启用 / 已禁用）。**owner 额外可见**登录方式与身份绑定；运维看不到这两项。

**邮箱是可选的**，用途明确为「所有者维护的联系信息」——**不用于登录，也不参与单点登录匹配**（单点登录只匹配签发方与主体标识）。邮箱在账户间不可重复。

**操作**：新建、改密码、改邮箱、改角色、启用/禁用、移除本地密码、维护身份绑定、删除。**没有独立的「重置密码」按钮**——重置就是另一位 owner 在抽屉里设置新密码。

**owner 与运维的权限差异**：

| | owner | 运维 |
| --- | --- | --- |
| 看列表 | ✓ | ✓（但看不到「登录方式」与「操作」两列，按钮不渲染） |
| 新建 / 改 / 删 / 绑定 | ✓ | ✗，返回 403 `OWNER_REQUIRED` |

新建账户默认角色是**运维**，owner 必须显式改选。

**删除保护的四条硬约束**：

1. 不能禁用或删除当前登录的账户。
2. 至少保留 1 名启用中的 owner（否则 `LAST_OWNER_REQUIRED`）。
3. 至少保留 1 名**可用本地密码登录**的启用 owner（否则 `LOCAL_OWNER_REQUIRED`）。
4. 移除本地密码必须有身份绑定兜底，且不能与「设置新密码」同时提交。

删除需要**键入账户 `ID`** 才解锁确认按钮，比较时只去首尾空白、大小写敏感。

**会话与密码策略**：

| 项 | 取值 |
| --- | --- |
| 会话空闲超时 | 30 分钟 |
| 会话绝对上限 | 12 小时（滑动，但不突破绝对上限） |
| 密码强度 | 至少 10 字符，`scrypt` + 16 字节盐 |
| 登录限流 | 源 `IP` 总量 30 次 / 5 分钟；账户 + 源 `IP` 5 次 / 15 分钟 |

**没有账户级锁定计数，也没有密码有效期或到期策略。**

**忘记密码怎么办**：登录页底部「无法登录？查看系统手册」直达 [丢失管理员账号或密码时如何恢复](#admin-break-glass)。自托管环境**不提供邮箱找回**。另一条路径见 [WebUI 管理员登录](#admin-webui-login)。

### 5.7 版本信息（/admin/version）

入口：`/admin/version`。展示**三项**：

| 项 | 来源 | 缺失时 |
| --- | --- | --- |
| 产品版本 | `LUCY_VERSION` 环境变量 → 仓库根 `VERSION` 文件 → 内置回落值 | 显示回落值而非 `unknown` |
| 构建提交 | 构建期盖章文件 → 源码仓 `git rev-parse HEAD` | 显示 `unknown` |
| 随包 `KTX` 版本 | `LUCY_BUNDLED_KTX_VERSION` 环境变量 | 显示 `unknown` |

**构建提交的显示与复制规则**：可见文本是完整 40 位十六进制的**前 12 位**；复制按钮复制的是**完整 40 位**。复制按钮仅在提交是合法 40 位小写十六进制时才出现，否则既无按钮也无完整提示。

**产品版本不带 `v` 前缀**，显示为纯 `X.Y.Z`。服务端**强制**这个形态：带 `v` 前缀或不是三段数字会让版本接口直接抛错（表现为「加载版本信息失败」，而不是回落成 `unknown`）。客户端侧的回落值比服务端更宽容——会剥掉 `v` 前缀，不符合格式时返回 `unknown`。

**工作区脏状态不在客户可见页面展示。** 健康检查接口的响应里带有该字段，但版本页不渲染它。

**用途**：对照客户正在跑的版本时，看这一页的**构建提交**，而不只看产品版本号——同一产品版本可能对应不同构建。

## 6. FAQ 与排障指南

### 6.1 为什么提示「未发现本地 manifest」？

含义：`ktx.yaml` 中配置了 schema 或 `enabled_tables`，但 `semantic-layer/<conn>/_schema/<schema>.yaml` 不存在，或该 manifest 没有包含目标表。

处理：

```bash
# 1. 检查 ktx.yaml
rg -n "enabled_tables|schemas" ktx.yaml

# 2. 检查本地 manifest
ls semantic-layer/mysql-aliyun/_schema

# 3. 如 manifest 已存在，刷新 WebUI Catalog 视图
curl -s -X POST http://127.0.0.1:5174/api/catalog/reload \
  -H 'content-type: application/json' \
  -d '{"connectionId":"mysql-aliyun"}'

# 4. 如 KTX 索引需要给 Agent 检索，重建索引
ktx --project-dir <PROJECT_ROOT> admin reindex
```

注意：当前 WebUI 的 Reload Catalog 只读本地静态 YAML；它不会自动连接数据库扫描新表，也不会触发 AI enrichment。

> **关联：YAML 交付与验收**
>
> - 交付包存在但 `admin reindex` 仍报「未发现本地 manifest」：先按 [3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist) 跑 `sl read`，再回到本节。
> - 如果是 overlay 文件名 / `name` 与 manifest source 不一致导致新生成 source：参考 [3.7.3 Manifest augmentation overlay 规范](#yaml-augmentation-overlay) 与 [3.7.7 常见错误与诊断 Runbook](#yaml-common-errors)。

### 6.2 JSON-RPC `Access denied` / `decision_reason` 怎么查？

1. 先看客户端返回文本，通常形如：

```json
{
  "result": {
    "isError": true,
    "content": [
      { "type": "text", "text": "Access denied: table_forbidden:dataforai.secret_table" }
    ]
  }
}
```

2. 在 WebUI 打开 `/admin/audit`，按 user/tool/outcome 过滤。

3. 用 API 直接查询：

```bash
curl -s "http://127.0.0.1:5174/api/admin/audit?outcome=denied&limit=50"
curl -s "http://127.0.0.1:5174/api/admin/audit/sources?hours=24"
```

4. 对照 role：

```bash
rg -n "roles:|tableSelectors|tools|<agent-id>|<role-id>" webui/config/access.yaml
```

5. 若是 `role_resolution_failed`，检查 selector 是否能匹配到本地 manifest source：

```bash
ktx sl read <source-name> --connection-id <connection-id>
```

### 6.3 配置文件改动后什么时候生效？

| 改动 | 生效机制 |
| --- | --- |
| `webui/config/access.yaml` role/user/token | Admin 创建/撤销 Token 与删除 Agent 会立即清 Proxy access 配置缓存；其余热更新路径仍可能有最多 30 秒缓存 |
| `semantic-layer/**/*.yaml` | WebUI 下次 API 读取文件即可看到；KTX/MCP 检索需要 `ktx admin reindex` |
| `wiki/**/*.md` | WebUI 下次读取文件即可看到；KTX/MCP 检索需要 `ktx admin reindex` |
| `ktx.yaml enabled_tables` | WebUI 保存后立即写文件；运行静态 `POST /api/catalog/reload` 检查 manifest 对齐 |
| `ktx.yaml` 新连接或凭据 | WebUI 保存后执行层尚未加载；在 MCP 调试台点「重载执行层」使其生效（只重启 KTX 执行进程，不重启 Pod）；至少运行 `ktx connection test <connId>` |
| `webui/config/data-qa-instructions.md` | Proxy 当前实现一次性加载；修改后重启 WebUI/Proxy 才稳妥 |

> **关联：YAML 交付与验收**
>
> - `admin reindex` 成功不等于 YAML 已合并到目标 source，详见 [3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist)。
> - 若 new semantic source 已新增，ACL 缓存需要等 Proxy 30 秒或重启；ACL 同步动作见 [3.7.4 New semantic source 规范](#yaml-new-semantic-source)。

### 6.4 WebUI 页面打不开

检查：

```bash
curl -fsS http://127.0.0.1:5174/api/health
```

如果 `5173` 页面打不开但 `5174` 健康检查正常，检查 `npm run dev` 是否启动了 Vite；如果 `5174` 也失败，检查 `LUCY_WEBUI_PORT` 或端口占用。

### 6.5 MCP 返回 401

常见原因：

| 原因 | 处理 |
| --- | --- |
| 未带 `Authorization` | 客户端配置加 `Bearer ${LUCY_AGENT_TOKEN}` |
| token 明文与 YAML hash 不匹配 | 重新在 Admin 生成 token |
| token 已撤销 | 新建 token |
| `expires_at` 已到期或不可解析 | 重新生成 token，或修正 `access.yaml` 中的过期时间 |
| `LUCY_ACCESS_CONFIG_PATH` 指向了另一份配置 | 检查 WebUI/Proxy 进程环境 |
| 客户端环境变量未展开 | 确认 `${LUCY_AGENT_TOKEN}` 在启动客户端前已 export |
| 误以为撤销后仍有 30 秒窗口 | Token 撤销 / Agent 删除会立即清 Proxy 缓存；新请求应立即 401 |

### 6.6 KTX upstream 不可用

本地 fallback 只覆盖 `initialize`、`tools/list`，以及 `tools/call` 的 `wiki_search`。`lucy_query`、`lucy_read_source`、`lucy_catalog` 等真实数据工具仍需要 KTX upstream。

检查：

```bash
ktx status
ktx mcp start --project-dir <PROJECT_ROOT>
curl -fsS http://127.0.0.1:5174/api/health
```

Proxy 转发目标由 `LUCY_PROXY_UPSTREAM_HOST` / `LUCY_PROXY_UPSTREAM_PORT` 控制，默认 `127.0.0.1:7878`。

### 6.7 为什么启用表范围保存失败？

`PUT /api/connections/:connId/enabled-tables` 会拒绝：

| 错误 | 含义 |
| --- | --- |
| `INVALID_ENABLED_TABLE` | 表名不是 `schema.table` 或含非法字符 |
| `DUPLICATE_ENABLED_TABLE` | 重复表 |
| `TABLE_NOT_SCANNED` | 表不在本地 manifest |
| `CONNECTION_NOT_FOUND` | `ktx.yaml` 没有该 connection |

处理：先补齐/刷新 `semantic-layer/<conn>/_schema/*.yaml`，再运行 Reload Catalog。

> **关联：YAML 交付与验收**
>
> - 若启用表范围指向的 source 是交付包中新生成的 source，先确认是否属于「误把 overlay 写成 new source」。判定标准见 [3.7.4 New semantic source 规范](#yaml-new-semantic-source)。
> - 如果确实需要 new source，记得同步 `access.yaml` 的 `tableSelectors`，详见 [3.7.4 New semantic source 规范](#yaml-new-semantic-source) 与 [3.7.7 常见错误与诊断 Runbook](#yaml-common-errors)。

### 6.8 安全边界速查

| 边界 | 当前实现 |
| --- | --- |
| 可写目录 | `semantic-layer/`、`evals/`、`skills/`、`wiki/`、`.ktx-ui/`、`webui/config/` |
| 可写单文件 | `ktx.yaml` |
| 禁止写 | `.ktx/secrets/`、`raw-sources/`、`.git/`、允许目录外路径 |
| 禁止读返回 | `.ktx/secrets/**` |
| secret 预览 | `ktx.yaml` diff 会剥离 password/token/secret 类键 |
| token 明文 | 只在创建 token 的 HTTP 响应出现一次 |
| 数据访问只读 | 语义查询与明细取数走只读连接；写 SQL 被 ACL／guardrail 阻断，数据库账号仍应使用真只读账号 |
| 答案来源注脚 | 数据回答应附带使用的指标名、数据基准截止时间／新鲜度、是否走字典外 fallback 及假设；只能由宿主在答复中复述，不得省略 |
| 审计链路 | 每次 MCP 工具调用写 `.ktx-ui/audit.sqlite` 热库；热库可存 `generated_sql`（仅语义查询编译结果），仍有边界地禁止 raw 攻击载荷、结果行与 Token 明文 |
| Role tools wildcard | `role.allow.tools` 为空或包含 `*` 会让整个 role fail-closed，返回 `role_resolution_failed:<role>` |
| 外部 Agent | 只拿 Agent token，不拿 `KTX_INTERNAL_TOKEN` |
| 原始 SQL | `lucy_query` raw `query`/`sql` 默认拒绝 |
| 审计热库 SQL 留存 | 热库可存 `generated_sql`（仅 `lucy_query` 编译结果，Spec 125）；调用流水列表直展。仍禁止 raw query 攻击载荷 / 结果行 / Token 明文。详见 [审计热库与冷库（SQL 留存边界）](#admin-audit-hot-cold-store) |
| 服务绑定 | 本地默认 `127.0.0.1`；Docker/客户部署才显式 `0.0.0.0` |

### 6.9 最小健康检查清单

```bash
# WebUI/API
curl -fsS http://127.0.0.1:5174/api/health

# 本地配置解析
curl -fsS http://127.0.0.1:5174/api/project

# Catalog 静态刷新
curl -fsS -X POST http://127.0.0.1:5174/api/catalog/reload \
  -H 'content-type: application/json' \
  -d '{}'

# KTX 语义层验证
ktx sl validate <source-name> --connection-id <connection-id>

# Agent 接入 smoke：用真实 token 初始化 MCP session 后 tools/list
# 不要在命令或日志里输出 token 明文。
```

> **关联：YAML 交付与验收**
>
> - 上述清单覆盖「健康」层面；要确认 YAML 交付包**业务语义合并正确**，必须按 [3.7.6 GO / NO-GO 交付 checklist](#yaml-go-no-go-checklist) 全量跑过。
> - 完整交付前请至少额外执行 `ktx sl read`、真实 `ktx sl query` 与 Agent MCP smoke，具体步骤见 3.7.6.3 真实语义查询 + MCP smoke。
> - Agent 自动复核协议见 [3.7.8 Agent 自检协议](#yaml-agent-self-check)。

### 6.10 `lucy_query` 报 No join path / 跨表失败

含义：语义编译器在 **join 图**里找不到从 measure source 到 dimension/filter source 的安全路径。常见文案含 `No join path`、`not connected in the join graph`。

这与「物理库里有外键 / 表已启用」不是一回事：`lucy_query` 只认 Manifest / overlay 里声明的 `joins`。

| 检查项 | 做法 |
| --- | --- |
| 是否声明 join | 在 `semantic-layer/<conn>/_schema/<schema>.yaml`（或相关 overlay）为相关表写 `joins`：`to`、`on`（source 限定列名）、`relationship`、`source: formal` |
| relationship 是否合法 | 仅用 `many_to_one` / `one_to_many` / `one_to_one`；禁止 `many_to_many`。桥表拆成两条 `many_to_one` 指向两端 |
| 索引是否更新 | 改 YAML 后执行 `ktx admin reindex`（或 WebUI 语义资产全量重建）；Docker 卷部署还须先把文件同步进容器数据卷 |
| 是否读到合并结果 | `ktx sl read <source> --connection-id <conn>` 确认 joins 已出现在合并模型中 |

概念说明见 [grain、join 与 fanout](#semantic-grain-fanout)。YAML 写法见 [3.7 YAML 规范与交付验收](#yaml-delivery-standard)。

### 6.11 fanout / Aggregate locality 拒绝查询

含义：join 路径可能存在，但编译器认为沿 `one_to_many` 做 filter/dimension 会 **扇出放大** 聚合，或 measure 源无法安全到达目标维度。常见文案含 `fanout`、`Aggregate locality cannot safely reach`。

处理原则：

1. **换 measure 源**：尽量从「多对一」指向维度的事实/桥表发起 `count`/`sum`，再挂 `many_to_one` 维度。  
2. **少用跨 o2m 的 filter**：若过滤维度只能经 `one_to_many` 到达，先单独查出允许的键集合，再在第二步用 `in` 过滤（半连接式两步查询）。  
3. **补反向边要谨慎**：为连通性增加 `one_to_many` 可能引入多路径歧义（`Ambiguous join path`）；优先保证业务主路径清晰。  
4. **不要用「先 join 再聚合」的直觉硬刚**：语义层会改写预聚合策略；错误 `grain`/`relationship` 会导致拒查或静默错数。详见 [grain、join 与 fanout](#semantic-grain-fanout)。

### 6.12 `order_by` 排序无效或排反

`lucy_query` 的 `order_by` 项必须是对象，且降序/升序字段名为 **`direction`**（取值 `desc` / `asc`）。

| 写法 | 结果 |
| --- | --- |
| `{"field":"metric","direction":"desc"}` | 按预期降序 |
| `{"field":"metric","dir":"desc"}` | `dir` 常被忽略，可能变成默认升序，Top-N 看起来「答错」 |
| 字符串 `"-metric"` 或非对象项 | 可能直接 `invalid_arguments` |

排障：打开 `include: ["sql"]`（若环境允许）核对最终 `ORDER BY` 是否带 `DESC`。

### 6.13 语义查询答不出复杂分析题，或 Eval 对不上 gold

分清三类问题，避免把能力边界当成「环境坏了」：

| 现象 | 含义 | 处理 |
| --- | --- | --- |
| 单表/已声明 join 的聚合可查，但窗口函数、NTILE 分箱、回归、复杂中位数链路失败 | 薄语义层（缺专用 measure/segment/派生列）表达力不足 | 补业务 measure/segment，或接受评测用例走受控 SQL / 旁路口径；**默认 MCP 拒绝 raw SQL**（见 [6.8 安全边界速查](#security-boundaries)） |
| Case 标注需要 raw SQL fallback，但 Agent 只有 `lucy_*` | 产品面与评测元数据不一致 | 扩工具授权须走治理；Pilot/内测可用独立 SQL 旁路评分，不得假装 `lucy_query` Pass |
| 换引擎或重装载后数值与旧 gold 不一致 | gold 引擎漂移（分位数、时区、类型映射） | 在目标库重算并更新 `evals/**/gold`；对不稳定算法放宽 `numeric_tolerance`，并在校准说明中登记 |

质量评测入口见 [3.6 质量评测](#quality-evaluation)。交付验收勿用「单次 query 碰巧有数」代替 [GO / NO-GO](#yaml-go-no-go-checklist)。

### 6.14 改了 Manifest / Wiki，MCP 仍旧或 reindex 失败

| 症状 | 高概率原因 | 处理 |
| --- | --- | --- |
| 仓库 YAML 已改，MCP / `sl read` 仍是旧模型 | 进程读的是 Docker 数据卷或另一 `PROJECT_ROOT` | 同步文件到实际项目根，再 `admin reindex` / 语义资产「同步索引」 |
| `Visible Scope` 仍无新表 | ACL 未扩 `tableSelectors`，或仍在用旧 MCP session | 更新 `access.yaml` role；**新开** session 再 `initialize` |
| Agent 绑定 role 失败 / 配置不生效 | 用户字段误用复数 `roles` | 使用单数 `role: <roleId>` |
| Wiki reindex 报 `NOT NULL ... summary` | frontmatter 缺非空 `summary` | 补 `summary` 后重新上传/commit，再 reindex |
| reindex 部分 scope 失败、部分成功 | 日志里看清失败 scope（如仅 `wiki/global`） | 先修失败 scope，不要假设「有 failed=1 就等于语义层未更新」——以 `sl/<conn> scanned=…` 行为准 |

生效时机总表见 [6.3 配置文件改动后什么时候生效？](#config-change-effective-timeline)。

## 7. 更好提问与常见任务

好问题会把 Lucy 从「回答机器」变成「分析伙伴」。问题越接近业务决策，Lucy 越容易选择正确口径、维度和解释方式；但具体口径仍以语义层、指标清单与来源注脚为准，问题描述不能替代标准定义。本节给出可复用的提问规则、会议场景与任务模板。

### 7.1 五条提问规则

1. **说清时间范围**：最近 30 天、2023–2026、当前快照。
2. **说清指标**：销售额、订单数、利润率、客户数等。
3. **说清维度**：按区域、品类、客户细分、年份等拆解。
4. **说清判断目标**：找最高／最低、异常、差异来源或改善优先级。
5. **要求说明口径和限制**：让回答附上使用的官方指标名、数据基准截止时间，以及是否走字典外探索。

### 7.2 从模糊到可验证

| 不要这样问 | 改成这样问 |
| --- | --- |
| 销售怎么样？ | 按年份和区域比较 2023–2026 年销售额、订单数和利润率，指出需要复盘的区域。 |
| 客户好不好？ | 按客户细分比较总利润和利润率，并解释规模与效率的差异。 |
| 折扣是不是太高？ | 用加权平均折扣率按品类排序，并说明是否影响利润率。 |

### 7.3 四个高频会议场景

| 场景 | 问法要点 |
| --- | --- |
| 老板问：这个数到底是多少？ | 说清指标名、时间范围和筛选条件，并要求回答使用的官方指标名和数据基准截止时间。 |
| 团队争：问题到底出在哪？ | 指定拆解维度（区域、品类、年份、客户类型等），让 Agent 排序并解释差异来源。 |
| 两张表对不上：谁的口径对？ | 询问该指标的公司官方计算方法，并要求指出常见误算方式。 |
| 字典里没有：还能不能查？ | 明确要求先判断是否被官方语义字典覆盖；未覆盖时只做只读安全探索并列出假设与风险。 |

### 7.4 可复制任务模板

| 会议目标 | 推荐问法 |
| --- | --- |
| 快速确认核心数字 | 请统计 2023–2026 年总销售额、订单数和利润率。请在回答最后附上使用的【官方指标名】和【数据基准截止时间】，并诚实说明有没有走字典外安全探索。 |
| 找出区域差异 | 请按区域拆分利润率，指出最高和最低区域，并判断差异是否可能由销售额规模、折扣或品类结构造成。请在回答最后附上【官方指标名】和【数据基准截止时间】。 |
| 定位异常业务 | 请找出累计亏损最严重的子类别，解释它的销售额、折扣率和利润之间的关系，并给出优先复盘顺序。若涉及官方字典外的计算，请明确说明探索假设。 |
| 复核口径争议 | 请解释公司口径下「订单数」和「利润率」分别怎么计算，并指出会议里最容易出现的误算方式。最后列出使用的【官方指标名】。 |
| 处理字典未覆盖问题 | 请先判断这个问题是否已被企业官方语义字典覆盖。如果没有，请不要伪装成标准答案，只给出只读安全探索方案、计算假设和不可直接决策的风险提示。 |

### 7.5 固定追加句与失败追问

固定加在问题末尾的一句话：

> 请在回答最后附上使用的【官方指标名】和【数据基准截止时间】，并诚实说明有没有走字典外安全探索。

这句话让回答自动交代来源。若回答不符合预期，先判断是哪一类失败，再追问对应的证据：

| 现象 | 可能原因 | 推荐追问 |
| --- | --- | --- |
| 给了数字但没有口径 | 问题没有要求说明 measure 或来源 | 请说明使用的指标、过滤条件、数据来源和是否 fallback。 |
| 说语义层不覆盖 | 需要 cohort、窗口函数或尚未建模的指标 | 请给出 fallback 假设，并说明是否适合沉淀为新 measure 或 Skill。 |
| 同一问题今天答案变了 | 可能是数据漂移或逻辑回归 | 请区分数据快照变化与口径／SQL 变化，并说明本次使用的数据基准时间。 |
| 多轮追问口径变了 | 上下文继承失败 | 请沿用上一轮的指标、过滤条件与维度，并列出与上一轮不同的项。 |

### 7.6 哪些问题要谨慎问

| 场景 | 原因 | 正确处理 |
| --- | --- | --- |
| 公司还没定义过的指标（例如 LTV、复购间隔） | 官方语义字典没有收录，不应临时编造「标准答案」 | 要求明确说明字典未覆盖，再给出只读探索方案、计算假设和适用范围。 |
| 想让 Agent 直接改数据 | Lucy 面向分析与核对，不提供写库能力 | 任何业务数据变更走人工审批和系统流程；Lucy 只读执行。 |
| 模糊到无法落地的问题（「业务好不好」） | 没有指标、时间范围、对比对象和判断标准 | 补充指标、周期、分组，以及答案要支持什么决策。 |

## 8. 术语表

本表解释 Lucy 与 KTX 生态中的关键术语。产品文案与 UI 主术语以 [`webui/docs/00-product-terminology-standard.md`](webui/docs/00-product-terminology-standard.md) 为准；本表用于帮助理解，不另造主称。

### 8.1 核心概念

| 术语 | 全称 / 英文 | 解释 |
| --- | --- | --- |
| Lucy | — | 面向 Agent 的企业上下文编译器与受治理 MCP 运行时；不直接回答问题，而是治理 Agent 对数据的访问并保证可追溯、可审计、只读安全。 |
| KTX | kaelio/ktx | 开源上下文层，把数据库 schema、指标定义、Wiki 等整理成 Agent 可读取、可执行的结构化上下文；Lucy 以 KTX 为核心引擎。 |
| MCP | Model Context Protocol | Agent 与 Lucy 之间的标准接口协议；Agent 通过 MCP 工具访问授权目录、语义元数据与受控查询结果，不直接连接业务库。 |
| 语义层 | Semantic Layer | 把数据库裸字段翻译为业务语言的配置层，以 YAML 存储字段描述、指标（Measures）、维度（Dimensions）、过滤与表关联（Joins）。 |
| 业务上下文 | Context Packs | Lucy 服务侧治理的上下文资产集合：Semantic（语义）、Knowledge（Wiki／Skill）、Query（可信查询范式）与 Quality（评测／安全回归）四类 Pack。 |
| 业务 Wiki | — | 以 Markdown 存储的业务口径说明（折扣政策、利润计算规则、退货逻辑等），供 Agent 检索解释「为什么这样算」。 |
| 业务 Skill | Skill | 固化的分析规程（YAML），声明分析目标、输入参数、推理步骤与输出格式；Agent 按名称调用，减少每次重新推理导致的口径漂移。 |
| 指标清单 | Metric Catalog | 在 `/metrics` 统一维护业务指标定义、计算口径、认证状态与数据绑定；是业务指标治理入口。 |
| Agent | — | 要对审计负责的接入主体；通常一人／一个系统一条主 Agent，绑定授权角色后签发 Token。 |
| Token | — | 某台设备或某个客户端的 Bearer 接入凭证；明文只在签发时出现一次，配置中保存 hash。 |
| 站点角色 | Site Role | 管 WebUI 登录与高危发权，当前为所有者（Admin）／运维（Ops）；不等于授权角色。 |
| 授权角色 | Access Role | 角色权限包，定义 Agent 能用的连接、表范围、行策略与工具清单；新建角色默认从只读问答工具开始。 |
| 控制面 | Control Plane | 通过 `allow.ops` 授权的运维／配置工具（如连接配置、概念写入、可观测探针）；不能混入普通问数 `allow.tools`。 |
| 全启用表 | All Enabled Tables | 在全部业务已启用表范围内只读问数的授权模板；不含平台用量，仍受 deny、行策略与对象 ACL 约束。 |
| 语义发布 | Semantic Publish | 审阅并校验语义与 Wiki 变更、同步索引后使其对 Agent 生效的流程；入口在 `/publish/workbench`。 |

### 8.2 查询与执行

| 术语 | 解释 |
| --- | --- |
| `data_catalog_list` | 规范工具名（兼容别名 `lucy_catalog` 等）：列出当前身份可见的连接、源与目录；取数前先确认范围和连接。 |
| `data_schema_get` | 规范工具名（兼容别名 `lucy_read_source` 等）：读取已授权语义源的字段、指标、限制与新鲜度元数据。 |
| `data_query_run` | 规范工具名（兼容别名 `lucy_query`）：按语义模型与行策略执行受控聚合／明细查询；不接受原始完整 `SQL`。 |
| `data_query_explain` | 规范工具名（兼容别名 `lucy_explain_query`）：解释同一组参数会如何被授权、过滤与限流，不执行查询。 |
| `data_detail_fetch` | 规范工具名（兼容别名 `lucy_fetch_detail`）：在授权范围内按批次游标拉取受控明细样本；不替代聚合口径。 |
| Measure（指标） | 语义层声明的聚合计算公式（如 `total_sales`、`profit_rate`）；是回答指标问题时唯一权威计算口径。 |
| Dimension（维度） | 用于分组和筛选的字段，如区域、产品类目、客户类型。 |
| Grain（粒度） | 语义表定义的最细分析单元（如「每条订单行」），决定 Measure 的聚合基础。 |
| Raw SQL fallback | 语义层和 Wiki 均无法覆盖时的受控兜底路径（按环境与授权可用）；回答必须标注使用了 fallback、假设与限制，并提示不可直接用于决策。 |
| 来源注脚（Provenance Footer） | 数据回答末尾附带的标准元数据：来源层级、表名、指标名、数据新鲜度／截止时间和假设；会话中常用固定追加句要求 Agent 复述。 |
| MCP Session | `initialize` 建立、以 `Mcp-Session-Id` 维持的会话；后续请求需携带会话 ID 与协议版本，失效时重建会话。 |
| 只读保证 | Lucy 只通过只读账号和只读查询访问业务库；写 SQL 被 guardrail 阻断，物理写操作不在产品能力内。 |

### 8.3 质量与治理

| 术语 | 解释 |
| --- | --- |
| 质量评测 | 对评测用例执行机器断言，验证 Agent 是否按正确口径、路径与边界回答；结果区分通过率、失败分类与回归。 |
| Safety Contract | 质量评测中的强阻断红线，定义不可越过的访问、查询或结果行为；触发即阻断，不降级处理。 |
| `data_drift`（数据漂移） | 源数据分布变化（空值、数值范围等）导致结果值变化，但 SQL 与业务逻辑本身没有错误。 |
| `schema_drift`（Schema 漂移） | 源库字段改名、类型变化或表删除，导致原有语义定义失效。 |
| `logic_regression`（逻辑回归） | 语义层、Wiki 或模型改动使原本正确的回答变错。 |
| `tool_error`（工具错误） | 查询工具、连接、鉴权或运行时错误，不是业务口径变化。 |
| ACL（访问清单） | 表级／行级／工具级访问控制；决定某个 Agent 在某个角色下能看到和调用什么。 |
| 行级策略 | 在授权表范围内进一步限定可见行；不是数据库原生 RLS，也不是多租户隔离。 |
| 审计日志 | 记录每次 MCP 工具调用与问询链路（时间、工具、身份、权限裁决、生成 SQL 或摘要等）；分为问询记录与调用流水两个粒度。 |
| 配置审计 | 记录配置与内容资产的写入历史、变更内容与操作者，入口在 `/admin/config-audit`。 |
