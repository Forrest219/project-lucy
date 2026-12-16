# Lucy 接入 Skill 与首次问数体验 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 产品功能合同 / v0.3.1-draft |
| 架构对齐 | MCP §2.2 · AR-04 · ADJ-003 |
| 稳定 ID | REQ-0254 |
| 日期 / 目标版本 | 2026-12-12 / v0.42.0 |
| 去代号止血计划版本 | v0.42.0（联动 [REQ-0260](lucy-20261212-codename-stop-bleeding-spec.md)；趁公共下载未发布前解除客户端目录名硬编码死锁并支持可配置 `serverName`） |
| 优先级 | P1（用户接入升级；同列车非核心跟踪） |
| 阶段 | S5 |
| 状态 | S5｜PASS WITH GAP。0.2.6 包完整性、A/B 多实例与身份隔离、行权限注入、真实 Claude Code 首问、401/403、撤销、卸载保留与规则更新通过；106 项工程测试通过；Codex 完整矩阵、TLS／重定向、升级回退与外部编辑器精确窗口为明列 gap；MIP 按委托人 2026-12-13 不作为强制执行项；SC-21 去代号解耦按 REQ-0260 后续实施。收口记录见 [2026-12-13-req0254-s5-closure-record.md](../reviews/2026-12-13-req0254-s5-closure-record.md)。 |
| 台账号 | 无 |
| 授权边界 | 委托人 2026-12-12 明确授权基于本套件落地开发并进行 CR；允许本机隔离自动化及独立目录包构建，已追加授权隔离 Docker 与 Claude Code 功能验证；不访问客户数据、不公开发布或修改日常客户端接入配置 |
| 需求正文 | [REQ-0254](../backlog/entries/REQ-0254-lucy-connect-skill-onboarding.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-lucy-connect-skill-onboarding-plan.md) |
| 测试台 | [UAT-SUITE-LUCY-CONNECT-SKILL-ONBOARDING](../qa/uat/suites/lucy-connect-skill-onboarding/suite.md)，**PASS WITH GAP**；[2026-12-13 S5 重建跑次](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/report.md) |
| 版本范围 | [v0.42.0](../releases/v0.42.0-scope.md) |
| 实施取证 | [修复 CR](../reviews/2026-12-12-req0254-remediation-cr.md) · [当前修复跑次](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-12-remediation/report.md)；[历史实施](../reviews/2026-12-12-req0254-implementation-cr.md)保留，不代替完整UAT |

## 闭口层级

- 层级：功能合同
- 本条承诺：有合法个人凭据的用户，把官方 Lucy 接入入口交给受支持的 Agent 后，能完成可恢复的接入，并在授权范围内得到第一条带来源的真实问数结果；既有纯 MCP 用户仍可直接使用 Lucy。
- 本条出口：SC-01–SC-20，包含本功能的真实 Agent 安装、宿主生效、首次问数和局部失败恢复。仅下载、生成配置或读取目录成功不能代替本条出口。
- 不在本条出口：整候选跨模块发布回归、任意第三方宿主／操作系统兼容、客户现场网络拓扑、账号体系重构和整库数据分析旅程；这些不替代本条自己的接入与首问验收。
- 上线关系：本条收口不表示可上线。

## 1. 用户任务与 Before／After

用户任务：在自己已使用的 Agent 客户端里连接公司的 Lucy，知道自己能问哪些数据，并完成第一次可核对的问答。问数方没有 WebUI 管理账号是正常部署实况。

| 接入环节 | 当前可观察行为 | 本条目标行为 |
|---|---|---|
| 获得入口 | 管理员给用户 MCP 地址、个人 Token 和对应客户端配置片段 | 管理员给出官方 `lucy-connect` 接入入口及实例地址；用户让自己的 Agent 执行接入 |
| 配置 | 用户辨认配置格式、文件位置与生效方式 | Agent 识别明确的目标宿主与范围，安全配置凭据、合并连接并说明生效状态 |
| 首次使用 | 用户自行判断配置是否生效，再尝试提问 | Agent 从宿主实际工具发现进入合法首问，分别报告连接、自检和问数结果 |
| 遇到故障 | 安装失败、认证失败、无授权数据容易混淆 | 指出失败所在阶段，给出同一客户端可执行的重试、重载、重新配置或手工 MCP 路径 |

示例意图：“安装 Lucy，连接公司的数据服务，并帮我验证可以问哪些数据。”用户只需提供尚未预置的实例地址和自己的凭据输入方式，不必先理解 JSON／TOML；已有明确授权的接入范围内不反复询问同一许可。多个宿主、多个实例或存在同名连接冲突时，先澄清具体目标。

## 2. 当前基础与能力边界

| 已有事实源 | 可复用基础 | 本条新增范围 |
|---|---|---|
| [`mcpEndpoint.ts`](../../webui/src/lib/mcpEndpoint.ts)、[`setupAssistant.ts`](../../webui/src/lib/setupAssistant.ts) | 现行 MCP 地址和客户端配置生成；地址来自项目配置，不从浏览器主机猜测 | 复用地址与配置语义、核对目标宿主的当前契约；不能照抄一种宿主的配置到其他宿主，CLI 不直接导入浏览器模块 |
| [`mcp-proxy.ts`](../../webui/server/proxy/mcp-proxy.ts)、[Proxy Spec §4.4](../../webui/docs/07-mcp-auth-proxy-spec.md#44-initialize-instructions-注入v13) | 主面 `/mcp`、认证、工具发现、按权限生成的运行指导与审计 | 接入工具遵守已有协议，不新增查询 API，不接管权限裁决 |
| [`data-qa-instructions.md`](../../webui/config/data-qa-instructions.md) | 服务端问数指导与动态工具发现约定 | Skill 只说明如何连接及消费服务端指导，不复制第二份问数规则 |
| [业务 Skill 入口合同](lucy-20261111-mcp-client-skill-endpoint-fix-spec.md) | 业务 SOP 经主面 `lucy_skill_search`／`lucy_skill_read` 按权限读取 | 安装的接入 Skill 与业务 Skill 分层；不重开 legacy `/mcp/skills` |
| [REQ-0180 作者工具包](lucy-20261203-customer-authoring-skills-spec.md) | 治理方生成配置资产的独立需求 | 本条只服务接入和问数，不生成语义／Wiki／Eval，不扩大该作者包范围 |

参考体验：[Readdy 官方 Skill 接入说明](https://docs.readdy.ai/integrations/readdy-website-builder)。仅借鉴“Agent 代安装、配置和验证”的体验，不依赖 Readdy 服务、复制其脚本或复用其密钥。2026-12-12 对官方文档指向的 [ClawHub 包](https://clawhub.ai/frankready2025/skills/readdy-website-builder)核验时，请求／发布版本为 `1.0.6`，内置 `_meta.json` 为 `1.0.5`；这是本条要求发布版本、包内版本与摘要记录一致的设计依据，不能只凭下载文件名推定版本。

客户端官方契约核验日期为 2026-12-12：[Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)、[Codex Skills](https://learn.chatgpt.com/docs/build-skills)、[Claude Code MCP 动态认证](https://code.claude.com/docs/en/mcp#use-dynamic-headers-for-custom-authentication)、[Claude Code Skills](https://code.claude.com/docs/en/skills)。Codex 现行 HTTP 配置提供 `bearer_token_env_var`／`http_headers`／`env_http_headers` 和本地 `http_headers_helper`；Claude Code 提供 `headersHelper`。仓库现有 Codex 生成器的 `type`／`headers` 片段须作为适配差距核对，不能直接宣称目标版本已认证。本条修正接入包自己的模板与共享契约，不顺带修改其他现网页面。

## 3. 交付形态与支持矩阵

### 3.1 官方接入包

提案名称为 `lucy-connect`，维护源建议落在 `client-skills/lucy-connect/`，与业务 SOP 的 `skills/`、配置作者工具的 `.cursor/skills/` 分开。包内至少包含 `SKILL.md`、接入帮助脚本、客户端适配说明、无密钥示例、故障恢复说明和发布清单。发布清单记录包版本、文件及依赖摘要、来源、最低运行依赖、支持的客户端／操作系统版本和兼容的 Lucy 产品版本范围。包版本独立编号，不由产品版本自动推导。

公开入口必须能由无 WebUI 管理账号的用户取得，也可由管理员转交同摘要的离线包。维护源为 `client-skills/lucy-connect/`，历史接入包为 `0.1.0`／`0.1.1`，当前修复候选为 `0.2.6`；本轮通过 `scripts/package.mjs build --out <独立目录>` 构建本机目录包，公开分发 URL 尚未发布，不能把本机产物写成已公开分发；该名称不是已发布 npm 包或域名。安装前校验受信来源、版本一致性、摘要和归档路径；错误包不执行安装钩子，不覆盖旧有效版本。禁止路径穿越、归档符号链接逃逸和未声明的可执行下载。

帮助脚本运行环境建议采用 Node.js 22 及以上，与仓库当前基线一致；依赖锁定并列入发布清单。用户端不需要克隆 Lucy 仓库、安装数据库驱动、取得供应方环境变量或安装 Readdy。无 shell／无文件写权限的宿主提供手工 MCP 指导，不尝试绕过宿主限制。

### 3.2 逐客户端认证

| 客户端 | 首版建议 | 认证必须证明的行为 |
|---|---|---|
| Codex | 首批必验 | Skill 可发现；使用该版本支持的 MCP 配置与凭据方式；重载后宿主实际发现工具并完成首问 |
| Claude Code | 首批必验 | 同上；配置作用域与命令／文件格式以认证版本为准，不默认与 Codex 相同 |
| Cursor | 候选适配 | 核对目标版本的 Skill、MCP、凭据和生效能力；完成同等证据前只提供手工 MCP 路径，不宣称自动接入认证 |
| 仅支持 MCP、无本机执行能力的宿主 | 保留手工 MCP | 按宿主允许的配置／管理界面接入，由真实宿主问数；无需安装接入 Skill |

macOS 是当前可执行认证基线，不代表所有用户被限制为 macOS。首版支持的操作系统集合及各宿主精确版本须在 OQ-02 冻结；Windows／Linux 原有纯 MCP 路径继续保留。认证记录区分“已认证自动接入”“手工 MCP 可用”“未验证”，不把 SDK 直连结果当作宿主兼容证明。

### 3.3 本轮实施决策

- 不直接编辑 TOML／客户端全量 JSON；使用 Codex／Claude Code 原生命令在用户范围登记 stdio 连接，所有其他配置由原生客户端保留。执行前须停止同一配置的并发编辑；原生命令不构成对任意外部写者的 CAS 保证，发现归属冲突时停止并保留现值。
- 桥接无额外 npm 依赖，每进程独立会话，转发当前 Lucy 的 JSON／有限 SSE 响应、session 和协商协议版本；不额外实现 GET 闲时订阅流，不声称任意 MCP 服务端兼容。不会自动重试业务工具调用。
- `doctor` 只进行独立 initialize 与 tools/list，输出诊断结果，不写入宿主 tools_ready／query_verified。真实首问仍由宿主的实际 Lucy 工具完成。
- 原生配置命令文法取本机 Codex `0.175.0`、Claude Code `2.1.317` 为基线；这里只证明适配文法与隔离配置行为，不能代替模型宿主真实问答认证。


### 3.4 已授权修复实施：系统凭据与结构化诊断

- 0.2.x自动接入认证目标为macOS，默认系统钥匙串；Token仅在helper私有输入/认证管道中传递，native配置与schema2 profile仅存实例/namespace绑定的opaque引用。旧schema1仍可供原bridge使用，明确install时迁移；失败保留旧有效连接，不自动降级为明文。private-file仅为用户显式选择的兼容模式，不宣称模型读取隔离；Linux/Windows未认证自动存储，既有手工MCP路径保持。
- 系统凭据写入前先保存仅含绑定引用的分配记录，读回与删除同时失败也保留归属。repair-credentials只删除有分配记录且未被当前/回滚profile引用的孤立项；不读取或输出密码。
- 键串引用按profile、state-root、endpoint与client namespace绑定；轮换最多保护一条最近恢复引用，其他旧引用的归属保存在分配记录中，可显式清理未引用项，明确移除连接时精确清理本工具绑定项。安装/原生登记/轮换/移除共用可显式修复的私有事务锁，内部写入复用锁，避免并发删除仍引用的凭据。仅卸载Skill保留独立runtime、凭据和连接。
- 同一用户可主动执行取密命令，系统存储不承诺抵抗任意同用户代码。支持边界为避免误读profile直接获得Token，以及受管理helper/宿主权限内的无泄漏接入；Agent仍禁止读取原输入文件、Keychain密码、原始日志或备份。原Token输入文件归用户管理，成功后提醒按个人凭据流程处置。
- doctor输出固定脱敏JSON，独立握手/目录成功仍hostVerified=false。凭据、认证、权限、TLS、网络、超时、初始化地址、会话、重定向分别受控分类，未知原因不猜；失败也保留stdout诊断且非零退出。初始化失败无工具时先运行明确profile的doctor；不能执行时给用户同一条安全命令，不要求原日志或秘密。
- Codex等受限环境可能阻止系统钥匙串IPC，不推定钥匙串锁定。可通过宿主标准单次命令审批执行同一个可信入口，或由用户本机终端执行；禁止关闭全局sandbox、自动改用private-file或反复试探取密命令。审批拒绝才停止必要操作，不把辅助检查拒绝与安装拒绝混为一谈。

### 3.5 v0.42.0 公开发布前去代号解耦抢救（2026-12-12）

趁公共下载入口尚未发布（见 OQ-01），为防止内部立项代号 `lucy` 作为不可迁移的客户端本机硬约束发放到用户电脑（联动 [REQ-0260](lucy-20261212-codename-stop-bleeding-spec.md)），在公开发布前增加以下两项解耦约束（不破坏已有 `0.2.6` 本机测试资产）：

1. **以包清单归属身份替代目录名硬编码死锁**：安装与升级不再要求目标 Skill 目录的 `basename` 必须硬编码等于 `'lucy-connect'`（移除 `path.basename(destination) !== 'lucy-connect'` 强锁）；改为校验受控安全路径（非根目录、非父目录、无路径穿越与符号链接逃逸）及目标已存在目录中归属本工具的 `release.json` 清单标识（`packageKind: "mcp-client-connect-skill"`）。`release.json` 本身不做密码学签名，完整性的信任锚是供应方经可信渠道外部转交的 `manifestSha256`（清单不自哈希）；使白标交付或未来正式商业品牌定名时可平滑使用中性或正式品牌目录名安装与原地升级，同时严防误删非本工具拥有的目录。
2. **宿主登记 `serverName` 参数化与品牌占位解耦**：`install` 支持显式 `--server-name <ascii-slug>`（或读取接入清单中的可选 `defaultBrandSlug`）决定登记到 Codex／Claude Code 的 MCP Server 键名；未显式传入时才回退默认占位 `lucy-<profile>`。私有 profile 与钥匙串绑定引用持久化记录实际登记的 `serverName`，确保重装、轮换、诊断与移除均精确命中同一名称，未来更换默认品牌占位名不破坏既有连接。
3. **本节授权边界**：本次仅更新 Spec／Plan 设计合同并新增 `SC-21`，未修改 `client-skills/lucy-connect/` 运行脚本；既有 `0.2.6` 实测状态（S4.1）保持如实记录。
4. **残留代号面登记（不在本条出口）**：包身份名 `lucy-connect`（`release.json` `name`）、`~/.config/lucy-connect` 私有状态目录与默认占位 `serverName` `lucy-<profile>` 本条保持不变；按架构 v0.7 §2.2 挂载层豁免，`serverName`（Namespace）允许承载项目名，品牌派生归 `v0.43.0` [REQ-0261](lucy-20261212-configurable-system-branding-v2-spec.md) SC-05；包身份名归 `v0.45.0` [REQ-0262](lucy-20261212-system-contracts-decodenaming-spec.md) Wave P0，状态目录归 REQ-0262 Wave P2，不得静默遗漏。

## 4. 接入流程与成功状态

### 4.1 正常流程

1. 取得官方包，校验来源、清单与运行依赖，识别目标宿主及安装范围。
2. 取得实例的明确 MCP URL。优先使用管理员提供的非敏感实例描述或现行 `mcpEndpoint.url`；不把当前页面地址、包下载域名或本机默认端口推定为用户的 Lucy 实例。
3. 用户以安全输入或明确指定的凭据文件提供个人 Lucy Token。已有凭据可复用；不申请管理员 Token，不自动建 Agent／Role 或扩权。
4. 读取目标配置，生成只涉及本连接的结构化差异，并以可恢复方式保存；告知当前安装范围、实例别名和是否需要重载。
5. 完成宿主所需的重载／新会话，在实际宿主中完成 MCP 握手、工具发现与目录读取；接收服务端动态指导。
6. 选择当前身份可见且足以回答的简单只读问题，在宿主里执行查询并核对结果和来源；报告可用范围及第一条结果。
7. 保存不含密钥、业务数据正文的接入诊断摘要；失败时保留阶段和下一步，成功后进入普通问数路径，不为每次业务提问重复跑安装或全目录自检。

### 4.2 状态语义

| 状态 | 工程事实 | 对用户的表述 |
|---|---|---|
| `registration_pending` | 私有凭据已保存，客户端登记尚未核实 | 连接登记待完成；命令失败不声称配置已提交 |
| `configured` | 私有凭据引用及目标配置已提交并可读回 | 配置已保存，尚未证明当前宿主加载 |
| `removal_requested` | 移除意图已记录，原生移除结果待核实；尚未清理系统凭据 | 重跑原移除命令核实，不声称连接仍在或已移除 |
| `removal_pending` | 原连接已移除，系统凭据清理未完成，profile保留清理引用 | 连接已移除、凭据待清理；重跑原移除命令，不提示重载 |
| `reload_pending` | 适配器确认需要重载或新会话，尚无当前宿主工具发现证据 | 给出该宿主的实际生效步骤；不得显示“已接通” |
| `tools_ready` | 当前目标宿主已握手并发现实际可见工具，授权目录可读 | 连接可用；首次业务查询尚未验证 |
| `query_verified` | 同一目标宿主、实例和凭据下完成授权只读查询，结果及来源可核对 | 首次问数已验证 |

Skill 的发现／加载和 MCP 配置的生效分别验证，不能因 Skill 已加载就跳过 MCP 重载检查。帮助脚本自己建立的独立 MCP 会话可用于诊断，不能抬升宿主状态。健康接口 200、包安装成功、配置生成成功、`tools/list` 或目录成功都不能替代 `query_verified`。无可见数据是明确状态，不编造样例结果；保留可达的申请授权或换用已授权实例路径。

## 5. 本机配置、凭据与失败恢复

### 5.1 个人凭据与实例绑定

- Token 通过隐藏输入或用户明确提供的文件路径读取，仅在进程内传递。原文件只读；不扫描无关凭据，不把原文件全文、Token 全值或任何前缀写入对话、终端日志、诊断包、历史记录、安装参数或公开样例。
- 优先采用认证宿主支持的私有凭据／环境变量引用机制；确需内联凭据的适配器只能写用户私有配置，不写仓库级配置，且须在支持矩阵明确该限制。Unix 私有目录 `0700`、凭据与含密钥配置 `0600`；其他系统使用等效仅当前用户可读的权限控制。
- 原生认证 helper 可以按宿主协议经专用受控管道返回认证 JSON；该管道只定向交给宿主认证组件，不交给模型、不并入普通 stdout／stderr 采集或诊断。禁止的是人类／Agent 可见普通输出中的泄漏，不妨碍正常认证传递。
- 安装子进程中的 `export` 不会使已运行的桌面宿主获得 Token。每个适配器必须证明原生私有引用、认证 helper、明确重启后的环境继承或用户私有配置之一真实生效；云端宿主不能被假设能读取用户本机文件。无法安全传入时走宿主自身的凭据配置入口。
- 每个本机 profile 绑定明确的实例 URL、宿主、配置作用域和不透明凭据引用。实例地址与凭据一起使用；不同实例、不同用户身份不复用会话或默认 Token。用户别名不从密钥片段生成，不把本机别名冒充服务端已核验身份。
- 同一实例同一身份重复执行接入是幂等的；同名但不同 URL／凭据不静默替换。切换实例需明确目标，旧 profile 保留可恢复状态。

### 5.2 合并与原子性

适配器使用认证版本的结构化读写机制，保留其他 MCP server、未知字段及宿主设置，不以全文件模板覆盖用户配置。配置路径、符号链接真实目标和作用域须在操作范围内，不能借接入改写任意文件。

读配置时记录原始内容摘要。优先采用宿主原生的事务化配置接口；直接写文件的适配器须在支持矩阵声明可验证的写入协调边界（例如宿主停止配置写入的窗口），再取得本机配置写锁并复核摘要。工具自己的锁不约束外部编辑器，不能用“复核摘要后 rename”宣称对任意并发编辑均安全。发现外部写者、协调窗口无法成立或摘要改变时停止自动提交，保留现值并提供手工合并／重试路径；不覆盖对方修改。权限不足、格式损坏或不支持的格式须给出文件位置与可执行修复步骤，错误文本脱敏。具体每宿主的协调及冲突恢复方法在 OQ-05 冻结。

多文件写采用暂存 profile／凭据、校验、最后原子切换宿主配置的顺序，宿主配置切换为提交点，并有私有恢复记录。提交前失败保留原配置与凭据引用；提交后中断可识别已提交状态，不创建第二连接或丢失旧配置。备份和恢复记录按含密钥文件管理，避免在仓库或 `inbox/` 落明文；后续清理只处理本工具明确拥有的暂存资产。

### 5.3 连接目标与传输

凭据请求限定到用户明确配置的 Lucy URL；路径保持主面 `/mcp`。同源前缀代理路径可按明确实例地址支持，不通过自动试探切换到 legacy `/mcp/skills`、KTX 直连或控制面端点。

不向包分发站、遥测站或第三方跳转发送 Lucy Token。带凭据请求不自动跟随跨 origin 重定向或 HTTPS 降级；应先无凭据解析目标并重新核对配置。TLS 失败不得用关闭证书校验兜底；提供修复证书或重新配置地址的步骤。Docker 本机 loopback HTTP 保持可用；远端明文 HTTP 的自动接入策略在 OQ-03 冻结，不能据此改变已有纯 MCP 服务端可用性。

目标保护覆盖本工具管理的网络请求、计划及配置提交；目标变化须先校验并重新绑定凭据。每个宿主分别记录其重定向行为与运行时 origin 绑定能力，原生行为未证明安全的认证方案不得通过 SC-19。把 Token 内联写入私有宿主配置，只能证明本次写入目标正确，不能据此宣称能够防止用户随后任意改写该安全配置、或宿主自身被控制后转发凭据；该外部改写不在本条防御承诺内。即使使用认证 helper，也不能未经验证就推定 helper 获知了宿主最终发送目标。

### 5.4 故障与恢复

| 场景 | 必须给出的下一步 | 禁止的成功主张／副作用 |
|---|---|---|
| 依赖缺失、宿主不能执行或不能安装 | 明确依赖；提供同宿主手工 MCP 配置与验证步骤 | 不绕过沙箱、不声称已安装 |
| 配置需重载 | 给出认证宿主的重载／新会话方法，随后重验工具和首问 | 不以帮助脚本成功冒充宿主已生效 |
| URL／DNS／网络／TLS 故障 | 指出所处阶段和非敏感实例位置；修正地址、网络或证书后重试 | 不把密钥发往自动猜测的备用服务 |
| 401、Token 过期或撤销 | 引导更换个人凭据后重验；原 Token 不进入诊断 | 不反复盲重试，不自动领取管理员 Token |
| 403、缺工具或无可见数据 | 说明当前身份授权不足；引用管理员可执行的授权申请信息或选择已授权实例 | 不扩大 Role、不绕过 `/mcp`，不把授权拒绝误报为数据库故障 |
| 查询失败或用户取消 | 保留工具原有可执行下一步，说明首问尚未验证；取消后不再发新查询 | 不把目录成功写成首次问数成功，不无限重试 |

## 6. 与服务端治理的职责分工

接入 Skill 的持久内容限于安装、配置、诊断、使用服务端指导的方法和产品边界。它可以提醒模型消费 `initialize` 指导及实际工具列表，但完整问数规则、角色／连接／数据目录、业务 SOP 正文以服务端为准。服务端规则更新后，新会话取得新指导，无需重新安装接入包；长会话按现行目录及权限复核机制工作。

权限由 Lucy Proxy 在每次工具调用裁决；本机 profile、客户端名称或 Skill 安装成功均不产生授权。验证使用当前身份已有的只读工具，遵守原预算、取消、超时和审计合同。首问不得写数据库、发布语义、修改连接、创建授权、安装作者工具或要求问数方进入 WebUI 管理面。

未安装、停用、损坏或卸载接入 Skill 时，既有 MCP 配置和服务端指导仍可独立工作。用户可以只卸载 Skill 而保留连接，也可明确移除本工具管理的连接；卸载清单只覆盖本工具拥有且未被用户修改的配置项、文件及引用。存在用户后续修改时保留并提示手工核对，不删除其他 server、业务 Skill 或业务资产，不自动吊销服务器 Token。

宿主连接引用的认证 helper、私有凭据和运行辅助文件须与 Skill 发现目录分开管理，或在保留连接时保留全部必要运行依赖，直到最后一处连接引用被明确解除。“仅卸载 Skill”只移除可发现的接入指导，不使保留连接的下次认证断路；关闭旧会话并重启宿主后仍须真查成功。包损坏场景也不能依赖损坏包内的 helper 才能保住已有连接，运行依赖须有独立完整性与恢复策略。

升级先核对支持矩阵、包版本与摘要，保留旧有效包和已验证连接；失败可回退本工具文件及其未被外部改动的配置，不能把产品版本、包版本、客户端版本视为同一个版本。兼容性未知时保留旧连接和纯 MCP 使用路径，不强制全员升级。

## 7. 核心流程（伪代码）

```text
connect(request):
  target = resolveExplicitClientAndInstance(request)
  verifyPackageManifestAndDigests()
  if unsupportedHostOrDependency: return actionableManualMcpPath(target)
  endpoint = validateExplicitMainMcpUrl(target.url)
  require canonicalClientNamespaceMatchesOwnedProfile()
  credential = reuseOwnedCredentialOrReadExplicitFileOrHiddenInput()
  runtime = installIndependentVerifiedRuntime()
  verifyOwnedNativeRegistrationOrAbsence()
  installOrUpgradeOwnedSkillGuidance()
  savePrivateProfile(state=registration_pending)
  try nativeAddOrReplaceAndReadBackRegistration()
  on upgradeFailure: restoreOldRegistrationAndProfileWithoutOverwritingExternalChanges()
  savePrivateProfile(state=reload_pending)
  return actualHostReloadAndFirstQuestionSteps()

# 以下由实际宿主工具完成，不由安装脚本宣称成功
hostVerification():
  require actualHostInitializeAndListTools()
  consumeServerInstructionsAndAuthorizedCatalog(); state = tools_ready
  receipt = actualHostPerformOneAllowedReadOnlyQuestion()
  require sameTargetAndIdentity + correctExpectedResult + sourceEvidence
  state = query_verified

bridge(request):
  readOnlyExplicitPrivateProfile()
  require pinnedOriginAndTransportPolicy()
  forwardInitializationInOrderAndBusinessRequestsConcurrently()
  preserveServerInstructionsSessionAndProtocol()
  neverRetryBusinessCallsAutomatically()

repairLock():
  require ownedPrivateRegularLockAndProvablyExitedOwnerPid()
  quarantineAndVerifyOldInode(); removeOnlyQuarantinedOldLock()

onFailureOrCancel(stage):
  stopNewWork; preserveActualCommittedStateAndOwnedRecoveryFiles()
  reportActualStageAndExecutableNextStepWithoutSecrets()
```

## 8. 验收矩阵

以下为功能验收要求；本轮本机自动化与 CR 不代替真实宿主及 Docker UAT，实际证据见实施评审记录。每项映射到 [UAT 剧本](../qa/uat/suites/lucy-connect-skill-onboarding/suite.md) 的同号用例。

| ID | 必须成立且可被证伪的行为 |
|---|---|
| SC-01 | 正常包来源、清单版本、包内版本和摘要一致；篡改文件、版本不一致、归档路径穿越或来源错误均在执行前拒绝，旧包仍可使用。 |
| SC-02 | 认证宿主可发现安装的 Skill 并取得完整依赖与生效说明，目标 MCP 配置字段符合认证版本的实际契约；缺 Node／执行能力／写权限有真实手工接入路径，不要求克隆仓库，不照抄过时生成器。 |
| SC-03 | 使用明确实例地址进入主面 `/mcp`，loopback HTTP Docker 可接通；地址错误、legacy 路径和自动猜测目标不接收个人凭据。 |
| SC-04 | 隐藏输入及显式文件均可接入；对话、真实进程参数、普通输出、日志、异常、诊断包、公开包及仓库中均无 Token 全值或前缀；私有文件权限符合宿主合同，认证 helper 仅经专用管道定向传递，不被输出采集。 |
| SC-05 | 新增 Lucy 连接保留其他配置与未知字段；在已认证的原生事务或写入协调边界内，并发修改、格式损坏、权限失败和提交前后中断不覆盖他人修改、不留下损坏或指向缺失凭据的生效配置；不合作的外部写者及复核后写入窗口须有拒绝自动提交／冲突恢复证据，不能只凭本工具锁承诺安全。 |
| SC-06 | 重复接入不增重复项；两个实例、同实例两个身份与同名 profile 冲突均明确隔离，不串 Token、session 或数据；明确切换后结果符合目标。 |
| SC-07 | 登记待完成及后续四层状态与实际宿主证据一致；Skill 加载、独立脚本成功或安装子进程设置环境变量均不冒充 MCP 生效；宿主尚未加载时保持 `reload_pending`，按给出的生效步骤后能继续验证。 |
| SC-08 | 目标宿主真实 MCP 握手、工具发现、动态指导及授权目录可用；会话信息按原协议保持；缺某工具不编造调用，不要求启用 legacy 通道。 |
| SC-09 | 真实宿主经新配置完成授权查询，结果与夹具真值一致并提供来源；仅安装／目录成功、错误实例结果和伪造工具调用均不能通过。 |
| SC-10 | 最小权限身份合法查询成交，同身份对未授权表／工具／对象的请求被服务端拒绝；接入不扩权，不索取管理员 Token，拒绝可恢复。 |
| SC-11 | 401、403、无可见数据、URL／网络／TLS 故障分别有准确阶段及可执行下一步；修正凭据、地址或授权后能在原宿主成交，不只验证拒绝。 |
| SC-12 | 无本机执行能力或未认证宿主按手工 MCP 步骤完成真实首问，无 WebUI 账号也可达；不能以“宿主不支持”掩盖声明支持路径不可用。 |
| SC-13 | 未安装、停用、损坏及卸载 Skill 四种情况下，既有纯 MCP 身份仍能在原客户端完成同题合法问数，权限拒绝仍生效。 |
| SC-14 | 服务端指导或可见目录更新后，新会话消费新值，无需重装 Skill；包中无完整问数规则、角色名单、业务 Skill 正文或静态数据目录副本。 |
| SC-15 | 包升级版本和兼容范围可核对；坏包、依赖不兼容或升级中断保持旧有效连接，并可回退本工具资产；不静默回滚用户后来编辑。 |
| SC-16 | “仅卸载 Skill”保留 MCP 连接及其仍被引用的认证运行依赖，关闭旧会话并重启宿主后仍能问数；明确删除连接时只移除本工具拥有且未被外部修改且无剩余引用的项，保留其他 server／用户变更／业务资产，不自动撤销 Token。 |
| SC-17 | 从配置、重载、工具就绪到首问分别记录可感知时延，API／工具耗时另列；原服务端审计可关联真实调用，诊断只含允许的非敏感字段。 |
| SC-18 | 每个声明支持的客户端／OS 精确版本都有同候选真实接入与首问证据；与同身份同题人工 MCP 基线对照，减少手工配置操作，既有日常问数无新增强制步骤；未验证组合如实披露。 |
| SC-19 | 在 §5.3 的受管理请求及配置变更范围内，可控接收端证明包分发站、跨 origin 重定向、HTTPS→HTTP 降级及未经认可的新目标收不到 Token；每个宿主认证方案均验证原生重定向行为，合法原目标在修复地址／证书后仍可接通；不以写入时校验冒充任意外部改写后的运行时保护。 |
| SC-20 | 首问和诊断全程不写业务数据库、不改 Lucy 配置／授权／业务资产；现行会话和审计的正常运行记录保持。取消后不再新增工作，真实在途请求按原取消合同收尾，不能以重复提交隐藏失败。 |
| SC-21 | `v0.42.0` 公开发布前去代号解耦：在合法受控的非 `lucy-connect` 目录名（如中性或客户品牌目录名）下安装与原地升级均凭 `release.json` 清单归属 `packageKind` 标识＋供应方外部转交 `manifestSha256` 校验成交，对非本工具拥有的既有非空目录拒绝覆盖；传入合法 `--server-name` 时按指定名完成宿主登记、诊断与精确移除，未传入时回退 `lucy-<profile>` 默认占位且既有 profile 与 `lucy-connect` 原目录升级保持兼容。 |

SC-18 的“减少手工操作”以首次取得官方入口到首问完成之间用户必须执行的技术配置操作数为直接指标，包括定位配置项、复制／拼接命令、转换格式或编辑配置文件；自动路径相对该宿主现行基线至少减少一次此类操作。文件编辑次数只在基线存在该步骤时作为子指标，不要求原本通过原生命令接入的用户凭空减少文件编辑。个人凭据输入和确有必要的宿主重载另列，不通过隐藏必要操作美化收益。同一认证组合的耗时基线和判据在 OQ-04 冻结，报告区分下载／用户输入／重载／模型等待／工具耗时，不用 API 速度替代全程体验。既有日常问数沿原请求路径，不能每问增强制自检或安装检查。

## 9. 受影响画像

| 画像 | 变更前 → 目标体验 | 判定 | 可核对依据与补偿 |
|---|---|---|---|
| P1 问数方 | 手工辨认配置及验证 → Agent 引导接通、真实首问与可执行恢复；报告面保持原路径 | 问数面 ↑／报告面 ＝ | SC-07／09／11／12／13／18；纯 MCP 和无 WebUI 身份均纳入必验，不强制安装 Skill |
| P2 治理方 | 逐用户解释客户端配置 → 提供统一入口和个人凭据；语义口径与授权仍用原模型 | ↑ | SC-04／10／14／20；不引入第二套 ACL 或作者工具流程 |
| P3 运维方 | 根据分散的配置和日志排障 → 按包版本、实例、阶段和脱敏诊断定位；部署与恢复路径保持 | ↑ | SC-01／05／11／15／17／19；Docker 为功能验证环境，不新增部署渠道 |
| P4 管理层 | 难以区分“配置完成”和“用户已可问数” → 能以真实首问与操作步数核对接入成效 | ↑ | SC-09／17／18；没有查询证据不声称接入价值已兑现 |

本草案不接受以减少操作为由降低安全或使旧用户失去入口；若后续裁决引入任何 `↓`，须先补同部署实况可达的补偿路径及对应 SC，再进入终稿确权。

## 10. 夹具、验证与证据

最低充分夹具档为 `lean`，优先复用已有 Docker named volume；仅自建最小独立身份、两实例及哨兵数据用于隔离和真值验证，不执行万表 seed。水位与复用规则只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续容器操作使用 `docker compose -f deploy/compose/<file>.yml -p <明确项目名>`；一次性容器 `run --rm`，会话结束 `down` 保留卷。

本条无 WebUI 页面改动，验收使用真实 Agent／MCP 入口并记录即时计时；无 shell 宿主也必须按其手工接入入口验证。本范围适用 2026-12-13 具名豁免，保留真实安装前后计时。后续改变 MCP 行为或代理时按[实际风险](../governance/DEVELOPMENT.md#mip-分级验收)重新定档。新增 WebUI 下载入口或按钮属于范围变化，须先修订交互合同并补前台浏览器＋页面／API 分列计时，不由本 Spec 顺带授权。

## 11. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 术语 | 本条含义及使用边界 |
|---|---|
| Lucy 接入 Skill／`lucy-connect` | 给 Agent 的安装、连接、验证与恢复能力包；与服务端“业务 Skill”、配置作者 Skill 分开表达 |
| 接入配置／profile | 本机实例、宿主与个人凭据引用的组合；用户文案优先用“接入配置”，不表示新授权身份或服务器角色 |
| 配置已保存／待生效／工具已就绪／首次问数已验证 | 对应 §4.2 的登记及生效状态；禁止混称“安装成功＝接入完成” |

上述新概念在本功能 Spec 中登记；后续写 WebUI／用户错误时先同步术语标准。标识、工具名、路径、URL 和专业英文进入 DOM 时按标准添加翻译防御。用户诊断使用可执行中文步骤，保留必要的状态码，不回显敏感配置。

## 12. Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- 本条交付接入包和文档，沿用现有客户端 MCP 入口，无新建或改版 WebUI 页面。
- 不新增、删除、改名或重排一级分组、二级菜单和页内分页 Tab。

### Exceptions (If Any)

- 无。CLI／宿主对话不冒充通过 WebUI 验证。

### Follow-up Needed

- 若另行提案 WebUI 入口，按新页面蓝图、现有 UI 原语和独立导航确认要求修订本套件后实施。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条无 WebUI 页面、路由或可见交互元素改动，接入发生在 Agent、客户端原有配置入口及本机帮助脚本。
- 不改变：现有页面、导航、表单、抽屉和分页 Tab；不把可能新增的 WebUI 下载按钮算入当前授权范围。

## 14. 待裁决与风险

下表是实现约束及验证边界；委托人已授权实施，公开分发与真实宿主认证仍按证据分别登记。

| 编号 | 待冻结事项 | 草案建议与证据要求 |
|---|---|---|
| OQ-01 | 维护源与包版本已固定；公开分发待发布 | `client-skills/lucy-connect/`、当前修复候选 `0.2.6`、独立 SHA-256 清单目录包；外部摘要作为来源校验锚，本轮不公开发布 |
| OQ-02 | 首版客户端精确版本及 OS 支持集合 | Codex、Claude Code 首批必验，macOS 为当前认证基线；Windows／Linux 自动适配及 Cursor 依据可执行能力和真实证据裁决，原纯 MCP 路径保持 |
| OQ-03 | 已固定：本地 stdio 桥接＋私有 profile | 原生客户端登记无密钥的 Node 命令；运行文件独立保存在私有状态目录，读取实例绑定凭据并连接 `/mcp`，不依赖环境继承；自动路径远端 HTTPS／loopback HTTP，旧纯 MCP 服务端路径不改 |
| OQ-04 | 用户操作步数、时延基线与每宿主体验判据 | 首次接入至少减少一次必须由用户执行的技术配置操作；文件编辑仅作适用时的子指标；按相同身份、题目、数据和候选对照并分列耗时；精确预算不凭空填写 |
| OQ-05 | 各适配器写入协调、运行依赖保留和冲突恢复 | 冻结原生事务／可验证停写窗口及不成立时的手工路径；认证 helper 与凭据按连接引用保留，包损坏／仅卸载后以新宿主会话真查验证 |

主要风险是宿主配置和重载机制漂移、密钥从失败日志泄漏、同名连接被覆盖、帮助脚本连通冒充宿主可用，以及安装包内指导与服务端规则分叉。对应约束和正反验收已分别落在 SC-01／04／05／07／14／18／19。终稿后若扩大写权限、页面或作者能力，须先回到独立需求与范围评审。

## 15. 落盘清单与修订记录

- 已包含独立身份、闭口层级、核心伪代码、受影响画像、术语、设计系统四段模板、交互合同豁免和 `lean` 复用策略。
- 需求、版本范围、Plan、测试台和端到端台账同步实施阶段；本机自动化与 CR 单列，Docker／真实宿主 UAT 仍为 NOT RUN。
- 2026-12-13 已重建隔离夹具并执行 Docker／真实宿主 UAT（Claude Code 首问、A/B 多实例、行权限、撤销、卸载保留、规则更新）；不发布公开包，Codex 完整矩阵／TLS／升级回退为 gap。

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.3.1-draft | 2026-12-12 | 联动 REQ-0260 套件审阅修订：§3.5／SC-21 信任锚更正为「`release.json` 清单归属 `packageKind` 标识＋供应方外部转交 `manifestSha256`」（清单不做密码学签名），并登记包身份名／状态目录／默认占位等残留代号面及其去向（REQ-0261 SC-05／REQ-0262 Wave P0）；仅文档修订，保持 S4.1 现值与既有实测记录不变 |
| v0.3-draft | 2026-12-12 | 承接委托人批准的 `v0.42.0` 去代号抢救方案（联动 REQ-0260）：趁公开发布前解除 `lucy-connect` 目录名硬编码强锁（改按受控路径＋签名清单归属校验），支持 `--server-name` 参数化（默认 `lucy-<profile>` 占位），增补 SC-21；仅文档更新，保持 S4.1 现值与既有实测记录不变 |
| v0.2 | 2026-12-12 | 委托人授权落地开发与 CR，固定独立 stdio 桥接／私有 profile／原生命令登记方案；本机自动化与 CR 单列，Docker 暂不执行 |
| v0.1-draft | 2026-12-12 | 依据委托人要求起草 Lucy 接入 Skill 套件，挂入 0.42；复用 MCP 与服务端治理，冻结 20 项验收方向，尚无实现与运行证据 |
