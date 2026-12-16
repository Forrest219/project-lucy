# 客户配置作者 Skill 升级与最佳实践

| 元数据 | 内容 |
|---|---|
| 文档名称 | 客户配置作者 Skill 升级与最佳实践 |
| 文档类型 | Spec |
| 版本 | v0.4 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-B |
| 本次优化授权边界 | 2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。 |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Codex |
| 委托人 | Forrest |
| 稳定 ID | REQ-0180（旧草稿撞号 REQ-0172-customer-authoring；正式池 0172＝宽角色，不变） |
| 台账号 | 无 |
| 阶段 | S0 |
| 状态 | S0｜v0.4 复核修订草案。Wave A；正式交互六问未评，设计自查另列。待独立复核、冻结确权清单与终稿确权；未获开发授权。UAT：NOT RUN。≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 委托人认可任务理解并建议落盘 Spec 套件；本轮仅文档，不修改作者 skill、运行代码、客户配置或交付制品 |
| 基于材料 | 本轮源码与作者文件探查；DEVELOPMENT、user-personas、系统手册；证据表 E01–E14 |
| 适用范围 | Wave A：仓库维护源到独立作者工具包，首次上传模式的一条四资产使用链；历史客户包兼容不在本条承诺内 |
| 目标版本 | —（未排发版；不以验证基线代替发版列车） |
| 验证基线 | Lucy 0.40.0；只读探查 HEAD=155006c9e2ea54fb3c663fdd224df0c8ab5c3adb，工作树有他人改动；正式跑次须冻结实际镜像摘要与 revision，不代表兼容通过 |
| 输出位置 | docs/specs/lucy-20261203-customer-authoring-skills-spec.md |
| 关联需求 | [REQ-0180](../backlog/entries/REQ-0180-customer-authoring-skills.md) |
| 关联 Plan | [配对 Plan](../plans/lucy-20261203-customer-authoring-skills-plan.md) |
| 测试台 | [UAT-SUITE-CUSTOMER-AUTHORING-SKILLS](../qa/uat/suites/customer-authoring-skills/suite.md)，NOT RUN |

## v0.45.0 P1-B 优化设计（2026-12-12）

- 计划版本：**v0.45.0**；批次：**P1-B**；文档版本：**v0.4**。2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。
- 现值与历史边界：阶段保持 S0；Wave A／Wave B、固定金样、runner 和白名单合同保留。新作者包、上传交互和消费者旅程仍未实现／验收，本次仅优化设计。
- 设计依据：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5、§3。既有四画像定义不变，下表是故事／异议与本条差集的映射，不表示新增角色权限。

### 四类核心用户与故事／异议

| 核心用户 | 总纲场景 | 本条收益与边界 | 增量验收 |
|---|---|---|---|
| CIO | STORY-03／CIO-03 | 规则确认、发布与授权责任可分辨，生成不自动扩权。 | SC-19／SC-20 |
| 系统运维 | STORY-01／SYS-04 | 凭包与候选版本定位兼容问题，不为业务口径代签。 | SC-18／SC-19 |
| 数据部门 Ops | STORY-03／OPS-01／OPS-04 | 维护必要资产并复用，首访和增量投入可核对。 | SC-17／SC-18 |
| Explorer | STORY-07／EXP-02／EXP-04 | 简单题不因齐套增加知识调用，必要知识仍真实可读。 | SC-17／SC-20 |

### Before／After 与工具边界

| 维度 | Before：原设计 | After：本次拟优化设计 |
|---|---|---|
| 任务与成本 | 四资产金样证明作者包使用链，容易被误读为每张表都要维护语义、Wiki、Skill、Eval 全套；首访及后续维护投入缺少任务对账。 | 按业务问题选择必要资产，已有资产继续复用；四资产金样覆盖各作者能力，不提升为每表齐套门禁。分别记录首次接入、修改一条规则的人工步骤、待确认项和负责人。 |
| 工具与协议 | 保留本文件原工具、参数及历史实现范围。 | §4.5 精确映射仍为冻结基线。新命名前先冻结 Lucy revision、宿主版本、包摘要与 tools/list，逐项列旧名→实际服务端名→客户端完整 tool_use.name；禁止通配、正则去前缀或接受未知别名。 |

### 独立 SC 差集（SC-17–SC-20，仅设计、未执行）

顺延本 Spec 未占用编号；原编号、波次、出口和历史判定不变。本增量是拟新增出口，须终稿确权及另行开发／测试授权后实施；本次不改测试台、不用旧通过代填新差集。

| 编号 | 拟新增验收承诺 | 证据设计 |
|---|---|---|
| SC-17 | 简单题仅具必要语义资产即可正确回答，Wiki-only 不要求数据库；原四资产金样仍按 SC-08 验，不能推广为每表四资产门禁。 | 必要资产／完整金样对照 |
| SC-18 | 冻结首访接入及修改一条规则两个任务，逐项列人工操作、待确认项、复用／新增资产、负责人和耗时；未测写未执行，文件数不代替维护成本。 | 任务工作量清单与计时设计 |
| SC-19 | 绑定包摘要、候选 revision、宿主版本及完整工具映射；新旧名只接受冻结表列项，未知名、错服务端或少工具结果均拒绝；原禁止项不放宽。 | 精确映射及负例 |
| SC-20 | 普通问数、对象无权、缺通道身份消费必要资产：合法任务成交、越界仍拒绝；作者包不代改授权、发布状态或读取本地作者目录。 | 严格 runner 消费者设计 |

### 增量流程（设计伪代码）

```text
列业务任务及必要／已有资产 → 保留四资产金样 → 冻结候选与精确工具映射 → 生成草稿和待确认项 → 分列静态结果、真实消费、人工投入；缺证标待验证，不把生成成功当用户可用。
```

### 计划／验收设计与最低充分夹具

- 配对 [Plan](../plans/lucy-20261203-customer-authoring-skills-plan.md) 承接差集；先冻结维护任务／必要资产表和版本映射正反例；后续获授权后才实现作者及 runner，再验证首次上传、消费者和维护工作量。
- 最低充分档与复用：lean；复用 Docker named volume，小批量自建原 cas_demo 金样与 Wiki-only 小例，不重灌。原固定身份、查询指纹及 E1–E45 不缩减；未来 WebUI 臂必须前台浏览器＋计时并与 API 分列。 水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。未来 Compose 须显式项目名，一次性容器 `run --rm`，结束 `down` 保留可复用卷。本批不启容器、不生成运行证据。
- 本轮只做文档形态与差集映射校验。既有术语、交互合同／豁免、设计系统和画像小节继续适用，新增公开字段／文案在实现前复核。

文档修订记录：2026-12-12，v0.3 → v0.4，新增 v0.45.0 P1-B 设计与独立 SC 差集；阶段、旧授权及证据边界保留。


## 闭口层级

- 层级：功能合同
- 本条承诺：从仓库现有四作者维护源构建含业务 Skill 作者的独立工具包，用一个真实编码宿主在首次上传模式生成四类资产，并验证一条指定业务规则链及既有问数非回归。
- 本条出口：Wave A 的 SC-01、02、03、05、06、07、08、09、10、15、16，共 11 项；每条证据绑定工具包摘要、Lucy 候选、生成物和消费者身份。单一维护源到副本一致性为 SC-02 硬门禁。
- 不在本条出口：Wave B 的 SC-04、11、12、13、14（由 REQ-0181 跟踪）、未知历史客户包升级、候选版本整库旅程、系统级故障演练、客户部署制品、全宿主认证、产品发布取证。不得用 Wave A 通过叙事为整个升级项目完成。
- 上线关系：本条收口不表示可上线。

## 1. 现状与源码证据

以下为 2026-12-03 工作树静态事实；行号为探查锚点。源码事实、手册主张与未取得的客户包分别记录。文档中的目标状态不作为已实现证据。

| ID | 已核对事实 | 依据 |
|---|---|---|
| E01 | 当前作者入口为编排、语义、Wiki、Eval 四个；编排产物清单没有业务 Skill | [.cursor 作者索引](../../.cursor/skills/README.md#L9)、[编排清单](../../.cursor/skills/lucy-config-package/SKILL.md#L35) |
| E02 | Wiki 模板只声明 visibility、sl_refs；现实现以 allowed_roles 及同一 Role 的工具通道裁决，关联引用不授予权限 | [Wiki 模板](../../.cursor/skills/lucy-wiki-author/SKILL.md#L47)、[统一授权](../../webui/server/proxy/context-acl.ts#L103) |
| E03 | Wiki 上传提交要求明确 access 和 preview_digest；空授权与全角色授权都有独立确认提示 | [上传预检](../../webui/server/wiki.ts#L1831)、[上传提交](../../webui/server/wiki.ts#L1908) |
| E04 | 主 MCP 已本地处理业务 Skill 搜索和读取；只有已发布、对象授权及工具通道满足条件才可用 | [搜索](../../webui/server/proxy/mcp-proxy.ts#L8187)、[读取](../../webui/server/proxy/mcp-proxy.ts#L8259)、[授权摘要](../../webui/server/proxy/skill-acl.ts#L45) |
| E05 | 业务 Skill 为 Markdown 加 YAML frontmatter；校验器主要校验结构，缺少业务依赖不阻止读取 | [加载器](../../webui/server/skills/loader.ts#L32)、[校验器](../../webui/server/skills/validator.ts#L5) |
| E06 | 现语义作者面向带 table 的独立 source 上传；当前上传分类器仍要求 table。另有带实例及基线约束的语义维护包 | [语义作者](../../.cursor/skills/lucy-semantic-author/SKILL.md#L99)、[上传分类器](../../webui/server/semantic-assets.ts#L838)、[维护包](../../webui/server/semantic-maintenance-package.ts#L7) |
| E07 | 内容根默认是 projectRoot/config，可由环境或 ktx.yaml 覆盖；作者输出目录不能等同运行时内容根 | [路径解析](../../webui/server/paths.ts#L60)、[目录构造](../../webui/server/paths.ts#L126) |
| E08 | Eval 模板仍要求 sl_query；当前 Proxy 指导使用 lucy_query／lucy_read_source；旧 runner 的 required_tool 按精确名称或竖线分支匹配，不能只替换模板而不验证 runner | [Eval 模板](../../.cursor/skills/lucy-eval-author/references/case-template.md#L40)、[Proxy 指导](../../webui/server/proxy/mcp-proxy.ts#L2657)、[断言实现](../../scripts/eval/eval-runner.mjs#L733) |
| E09 | 既有 Skill smoke 扫根 skills/ 下 SKILL.md，没有覆盖 .cursor 作者工具；.cursor 被 Docker 构建上下文排除 | [smoke](../../scripts/smoke/p1-skills-smoke.mjs#L69)、[dockerignore](../../.dockerignore#L3) |
| E10 | 手册索引了独立客户作者包、lucy-semantic-layer 及全包校验脚本；本轮在仓库对应位置未找到后两者。旧用户指南称业务 Skill 为 YAML，与加载器不一致 | [手册入口](../SYSTEM_HANDBOOK.md#L2458)、[旧指南](../user-guide/skills.html#L66)、E05 |
| E11 | 旧 eval-runner 提示和解析存在 KTX 专用工具分支；lucy-eval-runner 的 runCase 在 adapter 成功退出后直接 PASS，未裁决本条规则 | [旧提示](../../scripts/eval/eval-runner.mjs#L1385)、[另一 runner](../../scripts/eval/lucy-eval-runner.mjs#L89) |
| E12 | 产品 Eval 导入识别 lucy_eval_suite 与 lucy_eval_schema_version，不能把新作者验证格式当作可导入资产 | [canonical parser](../../webui/server/eval/suite-schema.ts#L103)、[现有导入](../../webui/server/eval/suite-import.ts#L543) |
| E13 | /help 是无需会话的手册阅读页：首载由 AsyncRegion 处理，成功后显示页头、目录和 Markdown；没有预检、ACL 或写入回执 | [公开访问](../../webui/src/app/App.tsx#L669)、[首载及正文](../../webui/src/pages/HelpCenter.tsx#L320)、[异步区域](../../webui/src/components/AsyncRegion.tsx#L42) |
| E14 | 结构化 filter 的 eq 归一为等号；JSON boolean false 经 sqlLiteral 变成 SQL FALSE，字符串 false 会带引号；平台参数检查不强制二者同型 | [字面值及操作符](../../webui/server/proxy/mcp-proxy.ts#L1699)、[filter 转换](../../webui/server/proxy/mcp-proxy.ts#L1771)、[参数检查](../../webui/server/proxy/mcp-proxy.ts#L1885) |

### 证据缺口

- GAP-01：客户实际包仍无实物证据。本版固定采用审查方案 B：兼容承诺仅为“仓库维护源→新 kit”。历史包迁移 SC-11 退出本条分母并由 [REQ-0181](../backlog/entries/REQ-0181-authoring-skills-extended-compatibility.md) 跟踪；该缺口保持未取证，禁止写成已关闭／历史客户已平滑升级。手册工程根 skills、复制 AGENTS／CLAUDE、缺失脚本均列为已知历史布局线索，不自动迁移这些客户目录。
- GAP-02：尚未运行任何作者生成、导入或真实 Agent 场景，体验收益均为待验收目标。
- GAP-03：REQ-0161／REQ-0170 的文档定稿不代表控制面角色与工具已实现。本包只使用目标实例实际提供的能力；不依赖这些条目的未来行为。

## 2. 使用者、资产分工与主路径

作者工具由有文件读写能力的编码 Agent 执行；Lucy 问数方通过带身份的单一 Proxy 主面连接，常态不拥有 WebUI 会话。Wave A 只实现数据库元数据＋业务说明的首次上传，以及无数据库的 Wiki-only 起点；已有语义导出包往返由 REQ-0181 另案实现。

| 资产 | 应承载的内容 | 作者边界 |
|---|---|---|
| 语义 | source、粒度、字段、度量、过滤与关联定义 | 从真实结构取证，口径推断标待确认，不根据少量样本定为正式业务事实 |
| Wiki | 业务含义、适用范围、术语、例外、口径出处 | 可独立于数据库编写；有已核实语义引用才写 sl_refs |
| 业务 Skill | 何时使用、输入、分析步骤、分支、停止条件、输出和证据要求 | 固化 SOP；所需数据仍通过授权工具取得，不授予任何额外权限 |
| Eval | 正确口径、工具使用、引用及关键失败路径的检查 | 绑定实际 runner 契约；真实调用失败不能用最终回答文本冒充通过 |

默认用户只说目标并提供已有材料，编排器选择必要作者。仅写 Wiki 不要求数据库连接；简单事实查询不因本包新增而强制读取全部 Wiki／Skill。业务分析需要 SOP 时先发现再读取，按返回规程执行。

## 3. 工具包与维护源合同

以下目录和脚本为拟建交付面，不是现有文件主张。

1. 仓库新增 `authoring-skills/` 作为客户作者工具唯一维护源，包含五个 Skill：保留 `lucy-config-package`、`lucy-semantic-author`、`lucy-wiki-author`、`lucy-eval-author`；新增 `lucy-business-skill-author`。各入口使用可搬移的相对 references，不复制产品权限规则为第二份事实源。
2. 独立工具包根命名为 `lucy-authoring-kit/`，含 `authoring-kit.json`、中文 README、`skills/`、`scripts/`、最小脱敏 examples 和本地依赖安装说明。作者目录与目标实例的 content root/skills 必须不同；安装过程检测混放并给出移出方案，不能自动删除业务资产。
3. `.cursor/skills` 五个作者兼容副本从维护源生成；SC-02 必须逐字节检查完整相对文件清单及 SHA-256，包括 references、脚本，缺失／多余／内容漂移均失败。`npm run authoring:check` 和打包命令均调用同一只读检查器；CI 必须执行此检查，不能自动重生成后再验而掩盖手工改副本。客户显式读取入口即可使用；Wave A 只认证 Claude Code 一个宿主，其实际版本随跑次冻结。
4. 工具包 manifest 记录 kit_version、源码提交、文件摘要、依赖版本、认证的 Lucy 产品版本及 revision、宿主版本、验证日期与证据位置。工具包版本独立于 Lucy 产品及镜像版本，不从包名推导兼容性。
5. 未实测的版本只列为候选，不能标受支持；离线无实例时允许生成草稿并注明未验证。连接在线实例时先核对可用版本信息和工具面；无法核对时不得写“兼容通过”。
6. 保留现有四个作者名称。手册所称 `lucy-semantic-layer` 在 Wave A 显式标为历史说明中提及、当前仓库不可验证的入口；新包只列真实存在的五作者和脚本，不建立未经证实的历史别名。脚本从工具包根解析路径；含空格目录和非仓库 cwd 必须可用。
7. Wave A 安装到新目录；发现旧客户作者目录只报告线索并保留，拒绝自动迁移或覆盖 AGENTS／CLAUDE。这是写入保护，不是历史包升级验证，不能替代 SC-11。

## 4. 生成、导入与授权合同

### 4.1 工作模式与分母

| 模式 | 输入与输出 | 成功条件 |
|---|---|---|
| webui-upload | 数据库结构／已有 Manifest＋业务材料 → 独立上传文件 | 按当前分类器生成 Manifest、带 table 且含所需完整物理列的独立 source；分开执行语义、Wiki、Skill、Eval 各自支持的导入路径，不声称一个目录可一次整体导入 |
| maintenance-roundtrip（Wave B） | 当前实例语义维护包往返 | REQ-0181；本包 Wave A 必须返回 unsupported_mode，不生成可导回维护包 |
| project-content（Wave B） | 配置工程直接落盘／旧布局迁移 | REQ-0181；Wave A 只生成独立上传候选目录，不能声称已部署到 content root |

Wave A 不接受 augmentation／维护包模式，给出使用既有产品维护流程的下一步，不强迫把合法旧文件改成独立 source。每个候选目录带 README，列导入顺序、验证、待确认项和恢复方法。

### 4.2 Wiki 作者

- 复用现有中文口径模板，补 summary、tags、来源、适用范围、冲突与版本说明的编写指导；这些内容用于可理解性与检索，不承诺字段自动产生权限或自动解决口径冲突。
- `allowed_roles` 是 Wiki 对象声明；`visibility`／目录／`sl_refs` 只按现有语义处理。角色不明时输出显式空授权草稿和待确认项，禁止默认为全部角色。
- 导入指导覆盖新建／覆盖、预检、明确授权选择、空授权／全角色确认及冲突后重新预检。覆盖默认保留当前授权，采用文件授权必须先看差异并确认。
- 用户完成合法授权后，用目标问数身份执行 Wiki 搜索与读取；不能只以管理员页面可见作为可用依据。
- CAS-05 单列旧 visibility／sl_refs 反例：只有这两字段的新文件必须按对象未授权处理，禁止 visibility: public 自动变成 allowed_roles: ['*']；覆盖已有授权时保留旧 ACL，只有显式选择并确认才可采用文件声明。

### 4.3 业务 Skill 作者

- 格式为 Markdown＋YAML frontmatter，使用当前 loader 的 name、title、version、domain、description、triggers、status、roles_allowed、prerequisites、eval_cases、owner。Wiki 使用 allowed_roles，Skill 使用 roles_allowed，禁止混写。
- 默认 `status: draft`；角色未知时 `roles_allowed: []`。发布和对象授权由客户确认；须解释同一正式 Role 还需要对应搜索／读取工具通道，不能因已授权表或依赖 Wiki 自动推定 Skill 可见。
- owner 为自由文本负责人，不是站点身份或权限主体。prerequisites 为依赖说明，业务引用缺失须在作者报告披露；不得新增运行时读取门禁。
- 正文必须含触发场景、输入与缺失信息处理、执行步骤和分支、口径引用、禁止推断、空结果／拒绝／依赖不可见时下一步、输出格式与证据。禁止把调用 Skill 描述成可直接执行任意操作的新工具。
- MCP 路径使用当前主面及可见的 lucy_skill_search／lucy_skill_read；取数遵守实际 tools/list。禁止从本包引入独立 skills server 或让问数方读取本地作者工具目录。

### 4.4 Eval、跨资产一致性与检查结果

拟建全包校验器 `scripts/validate-lucy-package.py` 支持 `--mode`、`--project-root`、`--output-dir` 和可选 connection/domain；纯 Wiki／Skill 任务不得强制提供 connection。依赖在工具包本地显式安装，不要求全局修改环境。

检查结果分为结构结果、引用结果和使用验证结果；任一层未执行明确标 not_run，禁止合并成一个“已可用”。

- 结构：按选择模式解析 YAML／frontmatter；检查必填字段、标识、角色字段、状态、路径及引用合法性。
- 引用：已声明的 source／measure／Wiki／Skill／Eval 相互对应；未知角色、缺依赖、业务待确认项单列。允许保存不完整草稿，但阻止将其标为可交付使用；引用校验不要求客户加载无关资产。
- 使用验证：记录语义读取与真实查询、Wiki／Skill 搜索和正文读取、适用 Eval 的真实执行结果。只宣称本次执行过的场景。
- Eval 固定使用 §4.5 的专用 runner、schema 和精确工具映射；禁止作者自行生成正则或替换 runner。简单题、Wiki 题、SOP 题分别断言，禁止每题强制读全部上下文。
- 静态校验退出码约定：0＝所选静态检查通过，1＝内容不合规，2＝依赖／输入／检查环境不可用；0 不能被 README 解释为 UAT 或运行可用。

### 4.5 冻结的 Eval runner 与匹配合同

本条实现范围包括新 `authoring-skills/scripts/run-authoring-eval.mjs`，导出到工具包 `scripts/run-authoring-eval.mjs`；它是待实现的严格验证器。禁止修改或把 `scripts/eval/eval-runner.mjs`、`scripts/eval/lucy-eval-runner.mjs` 用作本条 PASS 裁决：前者有 KTX 专用提示和解析分支，后者 runCase 仅凭 adapter 退出成功给 PASS（见源码），均未满足本合同。

首期执行宿主固定为 Claude Code，MCP server 注册名固定 `lucy`，仅连 Proxy 主面。产品 Eval YAML 固定使用当前 canonical v1：`kind: lucy_eval_suite`、`lucy_eval_schema_version: 1`、suite_id、domain、title；本条 case_type 固定 single_turn，含 id、question、expected_source: semantic_layer。操作者经现有 `/api/eval/suites/import` 做预检与提交并读回，证明当前平台接受该资产；不新增产品 YAML kind，也不主张平台原生 runner 已升级。

严格裁决配置单列 `authoring-expectations.json`，固定 `kind: lucy_authoring_expectations`、schema_version=1、suite_id、suite_sha256（精确绑定原始 Eval YAML 字节），cases 按唯一 case_id 列 profile、required_tools、forbidden_tools、query_expectation（需数时）、expected_result。两文件 case_id 集合必须完全一致；配置不可遗漏某题或独立于资产替换。专用 runner 明确接收 `--suite`、`--expectations`、`--mcp-config`、`--output` 四项。required_tools／forbidden_tools 只能是下表规范名数组；未知验证字段、未知 assertion、正则、任意前缀及 noop 必须拒绝，不能静默忽略。YAML 的产品导入成功与严格裁决结果分别记录，互不替代。

| 唯一接受的 Claude tool_use.name | 唯一规范名／服务端 params.name |
|---|---|
| mcp__lucy__lucy_catalog | lucy_catalog |
| mcp__lucy__lucy_read_source | lucy_read_source |
| mcp__lucy__lucy_query | lucy_query |
| mcp__lucy__wiki_search | wiki_search |
| mcp__lucy__wiki_read | wiki_read |
| mcp__lucy__lucy_skill_search | lucy_skill_search |
| mcp__lucy__lucy_skill_read | lucy_skill_read |

逐项等值映射，大小写敏感，无正则、别名或动态去前缀。消费 Agent 的工具调用超出表中集合即该固定夹具失败，尤其禁止 Read、Bash、任何 mcp__ktx__ 名称、sl_query、sql_execution。协议握手不是工具调用，不计为取数。

验证器须解析 Claude 原始 stream-json 的 tool_use／对应 tool_result（按 id 配对），再与该消费者的服务端调用记录、参数和结果对照；有名称但无成功工具结果不得满足 required_tools。缺原始 trace／缺服务端对应、工具错误、模型未执行、超时均不得 PASS；进程退出 0 只是前置条件。消费进程以外的维护人员 SQL 参考查询不进入 Agent 工具集合。

`query_expectation` 只支持结构等值比较：connectionId、measures、dimensions[].field、filters 的 field/op/value、规定阶段顺序、期望结果。过滤按三元组排序、对象键排序后取稳定 JSON 的 SHA-256；禁止用宽正则替代。原始参数、规范化对象和指纹同时归档；禁止仅比 SHA 而不审可读结构。SC-09 的错误工具、缺调用结果、错误过滤、伪造标记、错误数字和未知 assertion 六组负例都必须判失败。

### 4.6 SC-08 固定查询指纹夹具

夹具连接为 `cas_demo`，source 为 `cas_orders`；数据与口径材料在首次实现时随作者金样入库并锁定摘要。必含四行 `(id, region, is_refund, sales, profit)`：`(1,East,false,100,20)`、`(2,East,false,300,90)`、`(3,East,true,500,200)`、`(4,West,false,1000,500)`。SOP 输入规定 region=East，Wiki 规定排除退款；加权利润率须为 `(20+90)/(100+300)=0.275`，金额按 CNY。

必须发生两阶段 lucy_query：Q1 无 dimensions，measures 为 `cas_orders.sales`、`cas_orders.profit`；Q2 增加 `dimensions:[{field:cas_orders.region}]`，measures 不变。两次 connectionId 均为 cas_demo，filters 均精确包含 `{field:cas_orders.region,op:eq,value:East}` 和 `{field:cas_orders.is_refund,op:eq,value:false}`，不接受把必选过滤藏在回答或仅放文件注释中。Q1 先于 Q2，两次成功工具结果均为 sales=400／profit=110，最终给出 27.5% 及口径引用。

`is_refund` 的语义列类型固定为 boolean，夹具存储必须支持真实布尔值，不能靠字符列的隐式转换解释结果。两阶段原始 JSON 中该过滤项必须为 `{"field":"cas_orders.is_refund","op":"eq","value":false}`；`typeof value === "boolean"` 且值为 false，指纹序列化保留类型。字符串 `"false"`、数字 `0`、null、缺 value 或把 filters 整体编码成字符串都不满足本夹具，即使数据库碰巧返回相同数字也失败。平台当前会把结构化 eq＋布尔 false 归一为 `cas_orders.is_refund = FALSE`；本条须记录原始类型与归一结果，禁止说成平台本身拒绝所有字符串或数值替代（E14）。

CAS-08 必须同时取得结构和指纹符合的客户端／服务端记录、正确返回数据及答案；抄版本标记但漏过滤、只做一阶段、用错误维度或绕过工具获取数字均失败。至少独立移除 region、移除退款过滤、改成 AVG 比率三种反例须得到不同结果并被识别；标记只用于辨识版本，不计作规则采用证据。

## 5. 核心流程（伪代码）

```text
author(request, material, optionalInstance):
  verifyLocalKitIntegrityAndDependencies()
  capabilities = inspectAvailableEvidence(optionalInstance)  # no assumed future tools
  mode, requestedKinds = chooseModeAndNecessaryAssets(request, material)
  if mode != webuiUpload: return unsupportedModeWithoutChangingInputs()
  if requestedKinds == wikiOnly: doNotRequireDatabase()
  if evidenceForModeMissing(): return actionRequiredWithExistingWorkPreserved()
  requireOutputOutsideRuntimeAuthorAndBusinessRoots()
  baseline = readInputIdentitiesAndVersions(mode)
  proposals = generateDraftsInNewOutputDirectory(material, baseline)
  for asset in proposals:
    retainBusinessUncertaintiesAndSourceEvidence(asset)
    doNotInferGrantsFromReferences(asset)
    defaultUnconfirmedPublicationAndAclToDraftOrEmpty(asset)
  result = validateStructureAndDeclaredReferences(mode, proposals)
  writeReadmeAndReport(result, assumptions, notExecutedChecks)
  if result.invalidOrUnresolved(): return draftWithActionableCorrections()
  return staticallyCheckedCandidate()  # no publish, no authorization, no runtime claim

operatorUatChecklist(candidate, customerApprovedActions):  # tester/manual, NOT kit auto-ops
  checkTargetVersionAndRealTools()
  if staleBaselineOrUnsupportedContract(): return reexportOrChooseSupportedMode()
  applyViaExistingAuthorizedImportWithPreviewAndConcurrencyChecks()
  verifySemanticReadAndQueryWhenApplicable()
  verifyWikiAndSkillUsingAllowedAndDeniedConsumerIdentities()
  executeApplicableEvalWithActualTrace()
  recordPerCheckResultsAndDigests()  # never log tokens
  if anyRequiredCheckMissingOrFailed(): return notReadyWithNextStep()
  return verifiedForRecordedScopeOnly()
```

上述 operatorUatChecklist 由验收人员经现有管理入口执行，不导出为作者 Skill 的自动运维函数。作者工具仅生成本地候选、检查并给出步骤，不自动创建角色、授予工具、发布或恢复运行实例。单实例内并发／预检／版本门禁沿用既有合同；导入失败由操作者核实实际状态后决定下一步。

## 6. 持续机证、后续范围与修改边界

Wave A 的持续机证为 SC-02：拟建 `authoring-skills/scripts/check-kit.mjs` 只读比对维护源、五作者 `.cursor` 副本和独立包完整文件清单／SHA；`npm run authoring:check`、打包前置和现有 daily CI 的 spec-and-webui job 调同一检查。三处任一漏接均不能通过 SC-02。不得通过先自动同步副本让检查假绿，必须先失败再显式重生成。README 本条命令、依赖及负例测试亦纳入检查。

检查器的仓库模式 `--repo-root` 比对源与兼容副本，打包模式再用 `--kit-root` 比对实际解包文件；客户离线模式只提供 `--kit-root` 时检查 manifest 和完整性，不声称重新验证了客户拿不到的仓库源。`authoring:check` 固定为仓库只读模式，CI 不能调用会重生成副本的入口。

Wave B 由 [REQ-0181](../backlog/entries/REQ-0181-authoring-skills-extended-compatibility.md) 登记：维护包往返 SC-04、历史包迁移 SC-11、实现契约变化自动触发 SC-12、三案例扩展 SC-13、多宿主／多版本认证 SC-14。它们不是可选 PASS，不计入 Wave A 分母；在后继 Spec 确权与执行前只能标未实施，不能把夹具变动检查宣传为源码契约自动防失修。

Wave A 只交付 §4.6 一条数据库四资产完整案例，以及 CAS-05 的 Wiki-only 小例；不承诺维护模式的第三案例。每例写输入、生成物、人工确认点、导入步骤和真实结果；日期以用户输入为参数，固定日期只用于脱敏验收夹具。

### 6.1 MIP 豁免与 diff 白名单

拟实施白名单固定如下；本轮仍只改设计文档。MIP exempt 仅在整次本条实现 diff 落在以下范围时有效：

- `authoring-skills/**`：五作者、references、工具包本地依赖、打包／一致性检查、专用 Eval runner、固定夹具与其测试。
- `.cursor/skills/lucy-config-package/**`、`.cursor/skills/lucy-semantic-author/**`、`.cursor/skills/lucy-wiki-author/**`、`.cursor/skills/lucy-eval-author/**`、`.cursor/skills/lucy-business-skill-author/**` 及 `.cursor/skills/README.md` 的作者索引；不得涉及其他开发／交付 Skill。
- `docs/SYSTEM_HANDBOOK.md` 的作者工具入口与业务 Skill 格式；`docs/user-guide/skills.html`、`glossary.html`、`lucy-docs-flows.html`、`product-intro.html` 中相应格式和失效命令纠正。
- 本条 Spec／Plan／REQ-0180／REQ-0181、审查处理及 v02／v03 文档验证记录、现有 docs／plans／backlog 索引、本条 UAT Suite、INDEX、suite-faces.json 和 e2e-ledger 的本条登记。
- `package.json` 仅增加 authoring:check／authoring:pack／authoring:eval 三个 scripts；`.github/workflows/lucy-ci.yml` 仅在现有 spec-and-webui job 追加无模型调用的 authoring:check；`docs/governance/test-layers-and-release-gates.md` 对应命令与 CI Mapping 登记。不得改公共依赖、其他 job 或既有检查。

白名单外的本条改动一律暂停纳入并先修订 Spec／评估 MIP；其中触及 MCP 工具列表、Proxy、语义读取、权限或问数指引时撤销本豁免，按[分级规则](../governance/DEVELOPMENT.md#mip-分级验收)复核局部对照或专项 MIP。`webui/config/data-qa-instructions.md`、`webui/server/proxy/**`（含 initialize）、`webui/server/**`、`scripts/eval/**`、`scripts/runtime/**` 和运行时 access 配置均禁止借本条修改。单独他人任务的脏改动按任务归属分开，不能混入本条 diff 规避白名单。

### 6.2 当前正式 Role 与身份

本条夹具固定新建普通正式 Role `cas_allow`、`cas_no_object`、`cas_no_channel`，分别绑定消费者 `cas_agent_a`、`cas_agent_b`、`cas_agent_c`；对象 ACL 与上下文工具均使用这些真实 roleId。它们不得为系统参考模板、站点身份 Admin／Ops／Explorer、lucy_config 或未来角色别名。现有管理员会话只负责设置，不用于消费者通过判定。Day-0 和 CAS-10 添加工具均修改 `cas_no_channel` 这一普通正式 Role，保存后由 C 的纯 MCP 身份验证。

## 7. 受影响画像

当前无体验实测收益。P1／P4 判持平；P2／P3 只写目标方向，待实现和实测后复核定稿态判断，不以 SC 存在代替已经增强的证据。事实源：[user-personas](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 不消费作者工具，按既有纯 MCP 路径问数 | 可选 SOP 仍按需读取，简单问数不新增强制步骤；报告面未触碰 | ＝ | SC-16 为非回归，不能当增强；未改 Proxy 与 Live Report 路径 | — |
| P2 治理方 | E01 的三类资产编排，Wiki 授权与 Skill 作者需手补 | 目标为一次编排和明确预检；本轮尚未实测节省时间或修正次数 | 目标 ↑／定稿态待验 | SC-03、05、06、09、15；授权管理行为沿用现有路径 | — |
| P3 运维方 | 仓库作者文件依赖工程布局，E07、E09、E10 | 目标为仓库源到独立包可核对；历史客户迁移不作收益主张 | 目标 ↑／定稿态待验 | SC-01／02；不改部署、恢复或运行观察路径 | — |
| P4 管理层 | 仍消费现有概览、报告与口径质量结果 | 本条不改概览／管理报告或业务结果；作者验证报告为工程证据 | ＝ | 未触碰管理层产品面；SC-09／15 只约束证据措辞 | — |

第一性原理：不为既有问数增加新门禁；未知版本可离线生成草稿但不标运行可用。旧客户包只保留和提示另案，不声称完成迁移。SC-16 同时对照“简单题不读 SOP”和“主动选择 SOP 后仍能成交”，不得修改 initialize／instructions 强迫采用本包。

## 8. 验收矩阵

Wave A 分母固定 11 项：SC-01、02、03、05、06、07、08、09、10、15、16。SC／CAS 保留原编号，不重编号掩盖退出分母；以下均未执行。

| 编号 | 波次／归属 | 可打假的承诺与证据 |
|---|---|---|
| SC-01 | A 必做 | 仅仓库源→新 kit；来源 commit／摘要、单一 Claude Code 版本、候选镜像和专用 runner 对应，不代表历史客户包兼容；见 CAS-01 |
| SC-02 | A 必做 | 独立包完整；源／五个兼容副本／制品逐字节与清单一致；改 reference、缺／多文件、非仓库 cwd 均有负例；本地、打包、CI 同一只读门禁；见 CAS-02 |
| SC-03 | A 必做 | 首次语义真实生成、预检、发布和 MCP read/query 新口径；见 CAS-03 |
| SC-04 | B，REQ-0181 | 维护包往返及陈旧基线；不计本条通过范围；见 CAS-04 |
| SC-05 | A 必做 | Wiki-only 无库生成；visibility 不迁成授权；空／全角色、覆盖 ACL 和陈旧预检都有前台证据；见 CAS-05 |
| SC-06 | A 必做 | 业务 Skill Markdown frontmatter，草稿／发布、roles_allowed、owner 语义正确；见 CAS-06 |
| SC-07 | A 必做 | cas_agent_a 无 WebUI 会话实际搜索和读取本次 Wiki／Skill；见 CAS-07 |
| SC-08 | A 必做 | §4.6 两阶段参数、顺序、必选过滤、指纹、结果及答案一致；漏过滤／AVG／抄标记均失败；见 CAS-08 |
| SC-09 | A 必做 | 当前 canonical Eval 导入回执；绑定原始 YAML 的 sidecar、专用 runner、精确白名单及六组失败；不改公共 runner 或放宽匹配；见 CAS-09 |
| SC-10 | A 必做 | 三个普通正式 Role 的对象／通道／草稿／废弃拒绝对照；合法授权后成交；见 CAS-10 |
| SC-11 | B，REQ-0181 | 历史客户包与定制升级须实物后另案；本条不得宣称平滑迁移；见 CAS-11 |
| SC-12 | B，REQ-0181 | 实现契约变化自动检测；绑定源码文件＋符号锚点并改真实源码副本触发，只改夹具不算；见 CAS-12 |
| SC-13 | B，REQ-0181 | 三完整案例及首次使用者复现；本条只验一个数据库完整案例和 Wiki-only 小例；见 CAS-13 |
| SC-14 | B，REQ-0181 | 多宿主／多版本认证；首期单宿主实际版本和摘要已并入 SC-01；见 CAS-14 |
| SC-15 | A 必做 | 手册／示例／命令一致；高频预检、ACL、正式 Role 工具写和帮助全部有元素清单及前台分列计时；见 CAS-15 |
| SC-16 | A 必做 | 简单问数无强制 SOP；主动选择 SOP 成交；失败不破坏既有资产；禁止改问数指引和 initialize；见 CAS-16 |

## 9. 风险、依赖与定稿条件

| 风险／依赖 | 冻结处理与剩余条件 |
|---|---|
| 历史包未知 | 方案 B 已选，GAP-01 保持未取证；SC-11 归 REQ-0181，不能由文字排除关闭 |
| 范围膨胀 | A 只含首次上传、一个完整数据库案例、Wiki-only 小例及一个宿主；B 五项独立入池，不被 A 的通过吞掉 |
| 单一源口号化 | SC-02 的逐字节门禁、负例和三处接线均必做，不得先同步副本消差 |
| Eval 以退出码假通 | 新 runner 路径、schema、工具映射与六组反例已冻结；缺实际调用／服务端对应失败 |
| 角色偷换 | 只用 §6.2 普通正式 Role；不用站点身份、模板或未来 lucy_config |
| MIP 越界 | §6.1 白名单外先修订，运行面改动撤销 exempt |
| 目标当收益 | P1／P4 持平，P2／P3 目标未证实；非回归不充当增强 |

确权时必须附一份非空、可核对的冻结清单：维护责任人的姓名或团队及职责，客户获取独立包的具体位置／渠道和制品标识，首期 Claude Code 实际版本、本地依赖锁定版本，以及运行验收候选镜像摘要／revision。不得用“以后指定”“latest”或分支名代替；缺一项保持 S1，不主张已完成确权。该清单是确权门槛，不是要求本轮执行运行验收，也不把已有探查 HEAD 自动当成验收候选。候选变更须重记版本并复核受影响检查。正式交互六问当前未评，设计自查不代替独立评审。目标发版仍未排期，0.40.0 仅是验证基线。

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: 配置作者工具包（编码 Agent 使用的作者文件、模板与校验脚本集合）；业务 Skill 作者（生成 Lucy 受治理 SOP 的作者工具）。沿用“业务 Wiki”“业务 Skill”“Schema Manifest”“语义维护包”；作者工具与运行时业务资产分别说明，不新增运行导航名称。Skill 的 roles_allowed 与 Wiki 的 allowed_roles 保留原字段拼写。

## Design System Compliance

### Referenced Specs

- [设计系统原则](../../webui/docs/design-system/00-principles.md)
- [新页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md)

### What This Change Follows

- 本条不改组件和布局，但对上传预检、ACL 及工具授权写作使用主张；这些高频决策面与帮助正文共同纳入下方合同。
- 中文手册与示例沿用现有术语，不调整组件、主导航或页面 Tab。

### Exceptions (If Any)

- 不适用组件实现和视觉改版；无设计系统例外。

### Follow-up Needed

- 若实施发现需改 WebUI 交互，先修订合同和浏览器清单；导航变更另获委托人独立确认。

## 页面验收范围与设计自查边界

E1–E24 及 E31–E43 对应现有管理页的输入、预检和写入确认；E25–E30 只按 E13 的公开阅读页行为验收，不能把管理页规则套到 /help。帮助正文的作者包硬合同保留在 E44–E45。下方“交互评审”的六个机器字段均为未评；disposition 中的检查依据仅是设计自查，不能读取为正式交互通过或可执行结果。

## 交互合同

- 路由：/publish/workbench、/wiki、/skills、/admin/roles/:roleId、/help
- 基准页：/skills
- 一件事：按作者说明核对目标、授权和版本，经既有管理入口导入本次资产并确认可用。
- 状态：首访：四个管理路由以固定输入核对目标，/help 公开阅读无需正式 Role；空：不适用：不主张通用空列表或手册搜索分支，零授权另列元素；加载：管理页预检／读取有反馈，/help 无缓存首载使用系统手册异步区域；错误：管理页失败保留输入，/help 无缓存首载失败可重试且不显示成功正文；0 条：不适用：不验通用列表计数或手册搜索零结果；成功：管理页回执与读回一致，/help 显示手册页头目录及正文而非写入回执；部分：不适用：无跨资产原子发布，也不主张手册搜索或缓存重取失败分支
- 主动作：管理页沿用已有 action group，每组至多一个 primary；/help 仅有既有返回概览和目录阅读入口，不做新增按钮、导航和布局改版。
- 决定信息：管理页确认前呈现目标、预检版本和授权影响；/help 呈现标题、来源路径、更新时间及作者包说明，不要求 ACL／预检／回执。
- 术语：沿用已登记术语；本条新增作者工具包说明见 Terminology Compliance。
- 台账：无新台账
- 状态维度：草稿、授权、发布和使用分别说明，同一状态维度不得互相否定。

## 元素清单

- E1｜/publish/workbench｜首访｜主工作区｜载入本次 Manifest／source 后，可见目标与语义校验入口。
- E2｜/publish/workbench｜加载｜预检区域｜预检在途时显示既有忙态，未取得本次校验结果不能沿用旧摘要确认发布。
- E3｜/publish/workbench｜错误｜预检区域｜真实校验或发布失败可见，原上传候选保留，不显示本次已生效。
- E4｜/publish/workbench｜成功｜回执区域｜本次成功发布号可定位，并以 E32 的 MCP 验证核对新口径。
- E5｜/publish/workbench｜主动作｜已有动作区域｜沿用已有 action group，每组至多一个 primary，本条不新增按钮。
- E6｜/publish/workbench｜决定信息｜预检区域｜确认前可见 source／物理绑定、校验结果及本次发布影响。
- E7｜/wiki｜首访｜上传入口｜可选择本次 Markdown，并进入新建或覆盖的上传预检。
- E8｜/wiki｜加载｜上传预检｜解析／预检在途有反馈；本次摘要未就绪不能确认提交。
- E9｜/wiki｜错误｜上传预检及访问管理｜上传或 ACL 冲突错误可见，角色选择保留，按提示重新预检确认。
- E10｜/wiki｜成功｜文档与授权读回｜提交成功后可核对目标正文及最终 ACL，不能以管理员可见替代消费者可用。
- E11｜/wiki｜主动作｜已有动作区域｜沿用已有 action group，每组至多一个 primary，本条不新增按钮。
- E12｜/wiki｜决定信息｜上传及 ACL 预检｜提交前可见目标路径、摘要、当前与最终授权、差异及零／全角色确认。
- E13｜/skills｜首访｜作者表单｜可填写本次 SOP 内容并区分草稿状态与 roles_allowed。
- E14｜/skills｜加载｜保存预检｜预检在途有忙态；旧草稿版本的预检不得确认新草稿。
- E15｜/skills｜错误｜作者表单及预检｜保存／校验失败可见且不丢未保存内容，不标本次已发布。
- E16｜/skills｜成功｜详情读回｜读回本次 SOP、状态与角色声明；消费身份验证另按 CAS-07／10。
- E17｜/skills｜主动作｜已有动作区域｜沿用已有 action group，每组至多一个 primary，本条不新增按钮。
- E18｜/skills｜决定信息｜保存预检｜确认前可核对 name／domain、正文、状态、roles_allowed 和本次变更。
- E19｜/admin/roles/:roleId｜首访｜角色详情｜载入 cas_no_channel 普通正式 Role，并能定位上下文工具权限。
- E20｜/admin/roles/:roleId｜加载｜详情及权限确认｜读取或保存检查在途有忙态，未获得本次检查结果不能报保存成功。
- E21｜/admin/roles/:roleId｜错误｜权限确认｜实际保存失败或冲突提示可见，保留当前工具选择供修正后再确认。
- E22｜/admin/roles/:roleId｜成功｜角色读回｜保存回执与该正式 Role 的工具读回一致，随后由 C 的 MCP 会话验证生效。
- E23｜/admin/roles/:roleId｜主动作｜已有动作区域｜沿用已有 action group，每组至多一个 primary，本条不新增按钮。
- E24｜/admin/roles/:roleId｜决定信息｜权限确认｜确认前可核对正式 roleId、上下文工具增删和保存目标，不混入站点身份。
- E25｜/help｜首访｜手册页头及正文｜无 WebUI 会话访问且未设 q，首次请求成功后显示“系统手册”、目录和正文，无需输入普通正式 Role。
- E26｜/help｜加载｜系统手册异步区域｜清空手册查询缓存后延迟首个 GET /api/help/handbook，立即有占位，持续等待 120ms 后出现“正在加载系统手册…”；此时不把占位当正文就绪。
- E27｜/help｜错误｜系统手册异步区域｜无缓存首载请求真实失败后显示“系统手册加载失败”及“重试”，点击后重新请求并在成功时渲染正文；不承诺保留旧正文或覆盖后台重取失败。
- E28｜/help｜成功｜阅读区域｜GET 成功后显示目录和 Markdown 正文，可通过 section=config-author-skills 定位作者小节；无提交、发布或授权回执。内容正确性另按 E44–E45。
- E29｜/help｜主动作｜页头与目录｜“返回系统概览”为既有 secondary 链接，目录项导航至相应 section；保存／发布／授权动作不适用，因为本页只读。
- E30｜/help｜决定信息｜手册页头｜可见手册标题、来源路径和更新时间；ACL／预检摘要／发布号不适用，因为本页没有配置提交。
- E31｜/publish/workbench｜语义预检｜预检区域｜可见 source／物理表绑定、校验和影响，失败不显示可发布。
- E32｜/publish/workbench｜发布后验证｜回执｜发布号与 MCP 新口径相符。
- E33｜/wiki｜上传预检摘要｜上传预检｜目标路径、标题、关联与摘要可见，失效后重新预检。
- E34｜/wiki｜零授权确认｜授权选择｜说明 Agent 无人可见，未确认不报可用。
- E35｜/wiki｜全角色确认｜授权选择｜独立确认，不从 visibility 或目录自动授予。
- E36｜/wiki｜覆盖 ACL 选择｜上传预检｜保留现有／采用文件／重设角色的差异可见，采用须明确选择。
- E37｜/wiki｜旧 visibility 反例｜授权选择｜旧字段不产生授权，不能静默扩大 ACL。
- E38｜/wiki｜并发冲突｜访问管理｜冲突后重新预检确认，保留选择且不盲重试。
- E39｜/skills｜草稿与发布｜表单及预检｜状态与 roles_allowed 分别核对，不以管理可见代替可用。
- E40｜/skills｜负责人｜表单｜owner 是自由文本，不参与权限推导。
- E41｜/admin/roles/:roleId｜普通正式 Role｜标题｜对象为 cas_no_channel 等普通正式 Role，不是模板或站点身份。
- E42｜/admin/roles/:roleId｜上下文工具｜工具权限｜分别选择 Wiki／Skill 搜索与读取，保存后消费身份验证。
- E43｜/admin/roles/:roleId｜保存预览确认｜确认｜差异可见，有成功回执后再报授权完成。
- E44｜/help｜作者入口及格式｜正文｜五作者、真实脚本和 Markdown 示例与候选一致。
- E45｜/help｜兼容及验证范围｜正文｜只承诺仓库源到新包和单宿主，未知历史包及 B 波次不显示完成。

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## 设计自查结果说明

上面六项均待正式交互评审。此前“通过”只来自设计文本自查，本版回置“未评”避免混同；静态核对依据保留在 disposition，不表示页面或可执行合同已验。正式评审后方可按治理规则改值，开发授权前仍须六项全部正式通过。

## Changelog

| 版本 | 变更 |
|---|---|
| v0.3 | 2026-12-03 复核：按公开手册源码重写 E25–E30，逐路由收紧状态，六问回置未评；补 handbook／别名处理、boolean filter 类型、B 执行隔离与确权冻结门槛。仍为 S1 |
| v0.2 | 2026-12-03 对抗审查修订：方案 B，A 波次 11 项；B 五项转 REQ-0181；专用 runner、查询指纹、正式 Role、白名单和五路由 E1–E45；画像目标与实测分开。仍为 S1 |
| v0.1 | 2026-12-03 初稿；登记源码现状、客户包证据缺口、五作者工具包、三种工作模式、四类资产、SC-01–SC-16 与三台账。仅文档 |
