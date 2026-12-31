# Changelog

Lucy follows `<major>.<minor>.<patch>`. The development version on `main` is `0.46.0`. Maintenance releases for 0.42.x are tracked on `release/0.42`.

> Conventions: `**Breaking**` = action required on upgrade; `**Deprecated**` = still works, will be removed; `**Added**` / `**Changed**` / `**Fixed**` are self-describing.

---

## 0.46.0

<!-- lucy:preview -->

预览开发中，尚未发布。

---

## 0.45.1

相较于 0.45.0 客户包 `20261229-r1`，本版改进了授权范围内的数据源发现、明细查询、语义配置恢复和索引切换期间的服务连续性。

### 查找数据和核对结果

- **按业务词找来源**。MCP 目录按当前身份筛选来源，支持游标分页。多个来源都匹配时，可根据简短用途说明选择候选，再读详细定义。已知来源时可直接查询。（REQ-0252、REQ-0357）
- **核对筛选条件和答案范围**。短名对应多个编码时可按需查询维度值。查询无结果时，问数指引提示核对当前可见的筛选字段。有结果时，也要核对目标组合、度量口径和时点，说明尚未覆盖的部分。（REQ-0359、REQ-0356、REQ-0358）
- **维护目录说明**。六项离线作者工具增加共同检索词、用途说明和详细定义的检查。作者套件需单独使用，业务口径仍由负责人确认。（REQ-0360）

### 查询和恢复修复

- **字段与筛选**。修复字段读取声明、授权分派和单源返回结果不一致的问题。统一指标绑定的来源名称，修正字符串过滤前缀和 `op=between` 的参数处理，保留上游错误信息供排查。（REQ-0282、REQ-0372）
- **分组排序**。修复财务分组聚合按维度别名排序时的错误，并在可恢复的错误中提供重试所需信息。（REQ-0284）
- **升级和语义恢复**。按来源检查语义资产完整性，改进装载失败后的恢复。升级或重启后，明细就绪状态反映执行端实际验证结果，便于定位受影响的来源。（REQ-0363、REQ-0286）
- **服务连续性**。改进大目录问数、并发管理和索引切换期间的请求处理。只读探测遇到短暂的 KTX 配置锁冲突时可有限重试。（REQ-0310）
- **审计列表**。筛选摘要连续两次冲突后，切回页面或网络重连时保留当前列表并暂停自动刷新。可手动刷新、更改筛选条件或返回原列表。

### 运行依赖

- Hive 驱动使用的 Apache Thrift 更新至 0.24.0，js-yaml 更新至 3.15.3。升级前请在隔离环境复核现用 Hive 连接与查询。

### 升级与使用限制

- 本批目标为隔离集成验证，`productionReady=false`。升级前备份数据卷、配置和数据库，保留原版镜像及匹配的 Chart，预留停机窗口并验证回滚。已有管理员的实例保留管理员状态。
- 宿主可能截短目录预览。需要完整结果时请继续翻页，核对来源定义和查询覆盖范围。作者到问数的同版联验、万表并发与正式 MCP 性能验收、连续 8 小时稳定性观察、多引擎同卷升级回退及客户现场验证仍需单独取证。
- 依赖 0.42.3 维护线特定 Hive 或代理行为的实例请保留 `20261215-r5`。客户包及校验值以客户交付仓经复验的批次为准。

---

## 0.45.0

相较于 0.44.2 客户包 `20261224-r3`，本版改进了配置变更期间的 MCP 会话恢复、访问日志查询和问询追踪。管理员可以按职责分配配置与指标维护权限，用户可从公开接入页查阅 MCP 配置说明。

### 新增能力

- **接入与帮助**。从 `/start` 查看 MCP 接入步骤，从 `/help` 直接打开系统手册章节。阅读公开说明无需登录，实际问数仍按身份授权。（REQ-0320、REQ-0326，#269、#284、#289）
- **配置与授权**。配置助手支持整批发布语义配置、管理角色与静态行策略、查看助手和凭据元数据。管理员可将指标维护等职责授予指定人员。凭据仍通过私有渠道交接。（REQ-0176 至 REQ-0178、REQ-0251、REQ-0253，#262）
- **备份与恢复**。单实例支持一致性备份和独立卷恢复，可在切换前核对权限与问数结果。（REQ-0174，#262）

### 改进与修复

- **MCP 会话**。多位管理员的配置变更可合并重载。重载期间提供重试时间提示，并改进会话恢复。读取不存在的来源时，工具明确提示来源不存在。（REQ-0319、REQ-0338，#241、#276、#288、#286）
- **访问日志**。新版日志查询在数据库中分页，移除原先的 5 万行上限。修复客户端提前断开时的审计漏记和跨时间窗口对账问题，当计数与列表反复冲突时，保留上一次可用的列表，允许手动刷新。（REQ-0314、REQ-0218 至 REQ-0220，#243、#244、#246、#303）
- **管理端响应**。隔离调用监控的长时间范围查询和发布工作台的大清单分析，调整 30 天问询追踪查询的超时预算，减少这些操作对其他请求的影响。（REQ-0328、REQ-0330、REQ-0333，#264、#265、#288）

### 升级与验证范围

- 从含数据加工功能的融合版迁移时，先备份配置。0.45.0 不含该版的加工工具和导航。请在配置副本中核对 `allow.tools` 下的 `data_modeling_status` 和 `data_modeling_preview`，以及 `allow.ops` 下的 `gov_staging_submit`。残留的未知工具可能导致整个角色请求返回 403。仅移除失效项，确认合法身份可列出工具并通过纯 MCP 问数，越权请求仍被拒绝。业务仍依赖加工调用时请保留融合版。（REQ-0342，#301）
- 依赖 0.42.3 维护线特定 Hive 或代理行为的实例请保留 `20261215-r5`。升级前确认备份可恢复，保留旧镜像、Chart 和配置，并在隔离环境演练回滚。
- 本版弃用基于 `70da7d2c` 的候选镜像 `project-lucy:customer-amd64-0.45.0-20261228-70da7d2c`。客户安装包、校验值与适用范围以客户交付仓经复验的批次为准。
- 当前交付目标为隔离集成验证，`productionReady=false`。正式 MCP 性能验收、长时间稳定性及客户现场验证仍需单独取证。治理统计查询的冷启动表现和跨代快照结果须在目标环境复核。

---

## 0.44.2

本补丁仅纳入 REQ-0310（S3），涉及周期问询与管理端并发下的服务连续性、进程退出取证和资源隔离。产品标签 `v0.44.2` 指向 `6f59e66d`，标签流水线失败。客户交付包 `20261224-r3` 基于 `002f3af4`，仅供集成验证，`productionReady=false`。功能 UAT（RS-00 至 RS-13）和版本门禁（RG-01 至 RG-07）均为 NOT RUN。

### Fixed

- REQ-0310（P0，PR #214 `4cde1889`）：进程监管在首次回收旧 PID 时保存真实 wait 状态并生成父子分离的代际退出证据，主动替换、启动超时、意外退出与实例停止分别留痕且不二次覆写；新增 `webui-exit-monitor` 最小同步异常记录；YAML 目录缓存按请求复用不可变解析、减少大目录重复解析；代理响应监听器与在途请求清理、查询护栏/诊断包/响应提交路径加固。
- REQ-0310（P0，PR #214 `ecc8211c`）：限制 Linux 语义目录事件突发，新增 `semantic-directory-watches` 有界目录监听并调整显示快照读取，避免文件监听风暴阻塞 WebUI 主事件循环；补充连续性、目录成本与同栈混合校准 UAT 脚本（RS-00 至 RS-13，均 NOT RUN）。

### Engineering

- 发布工具链（PR #211 `2d95d60b`）：`customer-amd64-native` 冒烟补充 `webui` 依赖安装与 `ktx.yaml` 物化，修复 v0.44.1 tag 跑批 p0-smoke 的 `vite not found`（exit 127）。
- 交付工具链（PR #212 `6fca241f`／`83a9b4e2`／`ab379c88`）：`scripts/release/delivery.py` 新增 `import` 晋升步骤与按修订号批准表；G0 仅拦截 `FROM --platform=$BUILDPLATFORM`；补齐测试与封包脚本，4 个 instance 示例版本绑定 `0.44.1`。
- 版本台账（PR #210 `edf97241`／`544d6548`，PR #213 `8d71d314`）：回填 v0.44.1 的 tag 跑批失败事实、GitHub Release 与交付包 `20261223-r1`，不改历史发布事实。

---

## 0.44.1

补丁列车：升级/重启明细就绪自检 v1.2 热修、审计增强读移出主线程、连接创建策略补编译、查询护栏前置校验、MySQL 明细受控选项兼容及执行层就绪刷新等稳定性修复。`VERSION` 已升为 `0.44.1`（独立版本提交）；tag `v0.44.1` 已切（scoped Git release，无客户交付包）；台账 `docs/releases/v0.44.1.json` 已回填 tag 指向（`commit=e8b531a4`）；本补丁 **≠ 可上线**；**≠ productionReady**。

### Added

- REQ-0301（PR #201 `707a0bf5`）：调用审计增强读（`traceSchema=1`）移出主线程至只读 Worker，默认窗口上限按 2C/2Gi 实测收敛 50,000；隔离 Docker `lean` UAT PASS，S5 已收口。
- REQ-0309（PR #204 `4b564c03`）：执行层重载成功同步刷新 `detailReadiness` 缓存；单源受阻计数与多原因 `recommendedAction` 优先级校准；`field_exposure_unavailable` 拒绝路径补齐 `mcp_tools_call` trace `detailExecution`；隔离 Docker `lean` UAT PASS，S5 已收口。

### Fixed

- REQ-0286 v1.2 热修（PR #197 `fc95e0cf`）：升级/重启明细主路径就绪自检冷态视觉降级、首页 `/overview` 信息层级下沉、`owner` 内联重载校验闭环与 `LUCY-041` 时间戳/状态防粘滞修复（SC-08–SC-10）；不改变 API 枚举兼容性、不放宽 fail-closed 契约；隔离 Docker lean UAT（URD-R0/01–10）全 PASS，S5 已收口。
- REQ-0302（PR #198 `d1e3c5f2`）：新建连接遇执行层重载 `503 EXECUTION_RUNTIME_NOT_LOADED` 后策略补编译与 `policySync` 观测；隔离 Docker `lean` Day-0 UAT PASS WITH GAP（SC-02 真实栈合并比经委托人裁决接受），S5 已收口。
- REQ-0294（PR #188 `93c28f0ef`）：角色保存超时语义澄清与停用 Agent 行策略预览放行；隔离 Docker `lean` + 前台 Chrome + 纯 MCP UAT PASS WITH GAP，S5 已收口。
- REQ-0299（PR #192 `b0d64674f`）：含未引用表达式列的明细原生直查放行与回退重复行折叠披露；隔离 Docker `lean` 纯 MCP UAT PASS，S5 已收口。
- REQ-0307（PR #202 `787ce537`）：查询护栏前置校验、`LUCY-037` 输入错误归类与 `explicit_table_required` 示例/维度修复；隔离 Docker `lean` 纯 MCP UAT PASS，S5 已收口。
- REQ-0308（PR #203 `a7b9841c`）：MySQL 原生明细直查受控选项诊断枚举、受控 IANA 时区兼容与 `FP17-03/05` 隔离夹具；隔离 Docker `lean` 纯 MCP UAT PASS，S5 已收口。

### Engineering

- REQ-0300（PR #192 `bb7a0605`）：语义发布状态测试隔离修复与角色相关测试停机/清理加固（纯测试侧）；S5 已收口。

---

## 0.44.0

MCP 协议规范化（老客户端无感兼容）、升级重启明细自检、查询前置护栏与报错诚实归类、对账四维闭环导出、Token 一键配置下载，以及 RLS 受控分析型查询（默认关闭，按需灰度）。`VERSION` 已升为 `0.44.0`，台账 `docs/releases/v0.44.0.json` 的 `commit` 仍为 `PENDING`，待 tag 后回填；本版为客户测试验证候选，**≠ 可上线**；**≠ productionReady**。

### Added

- REQ-0252：单一工具注册表与 MCP 协议无感去代号（统一 `data_*`/`metric_*`/`wiki_*`/`skill_*`/`gov_*`/`obs_*` 规范名，默认 `canonical` profile，保留 `tools/call` 旧别名兼容与 `X-MCP-Tool-Profile: legacy` 逃生头，`serverInfo.name` 中性化为 `semantic-mcp-gateway`）。
- REQ-0200：MCP 工具与多态子动作授权门禁前置一致性（未授权调用统一在参数校验与对象读取前拒绝）。
- REQ-0205：MCP 冻结 R1（`r1-frozen-v1`）与现行契约（`current-v*`）双 Profile 校验体系。
- REQ-0283：Token 签发成功页一键下载 MCP 客户端配置文件。
- REQ-0137：RLS 受保护表分析型查询形态受控扩展（四引擎白名单 AST `measures[].expr`、受控 `OR/AND` 过滤树、受控单向维度与双受保护表显式 `INNER JOIN`；4 把 Kill-Switch 与 4 把 Phase 0 标志均默认 `false`，支持管理员按需灰度开启）。
- REQ-0289（PR #174）：对账冷启动基线回退修复与 `pack=closure_v1` 四维证据包一键导出。
- REQ-0292（PR #173）：语义执行层卡死观测接口（`waitingDigest`/`waitingGeneration`/`releaseContext`）与标准恢复指引。
- REQ-0248 Wave 1（PR #189）：中性建模 SPI、`data_modeling` 开关与 `data_handoff_prepare`；完整 REQ-0248 仍挂 `v0.50.0`。
- REQ-0296 / REQ-0297（PR #191）：管理端审计查询护栏、配置审计失败态可见性、冷启动／编译防阻塞，以及进程黑匣子诊断包。

### Changed

- REQ-0212 / REQ-0286：升级/重启后纯明细主路径就绪自检、管理端零变更重索引代次确认与非误导性拒绝恢复指引。
- REQ-0291 / REQ-0284（PR #175）：查询前置过滤护栏（`filter_field_is_segment`、`invalid_filter_field`）与 `orderBy[].field` 维度别名支持。
- REQ-0266 / REQ-030-113 / REQ-030-114（PR #160）：授权配置缓存失效与宽角色写时延优化、查询参数推断归一化、查询结果附带治理口径与业务规程。
- REQ-0294（PR #188）：角色保存超时语义澄清与停用 Agent 行策略预览放行；代码已合入本候选，S5／UAT 收口随 `v0.44.1`。
- REQ-0295 / LUCY-040（PR #186）：`described`-only 清除 stale gate，以及 `mcp-runtime/reload` 回退热重载。

### Fixed

- LUCY-009（Wave 6）：`lucy-ops` 未激活/未知连接状态不再污染整体业务连接健康度汇总。
- LUCY-037（Wave 6）：修复过滤条件普通字符串被误判跨源、新增年份粒度错配与分组排序全空护栏，清晰区分字段不存在/语法不支持/权限不足三类报错并去除非权限拒绝中的全量连接清单噪声。
- REQ-0299（PR #192）：含未引用表达式列的明细原生直查放行，以及回退路径重复行显式披露；代码已合入本候选，S5／UAT 收口随 `v0.44.1`。

### Deferred to 0.44.1

- REQ-0300：语义发布测试隔离与角色测试清理加固（纯测试侧，代码已在 `main`）。
- REQ-0294 / REQ-0299 的 S5 功能合同收口与 UAT 取证。

### Deferred to 0.45.0

- REQ-0264（Schema Manifest 新增表追加与单表语义只读 MCP）与 REQ-0175（Wiki 正文 MCP）顺延至 `v0.45.0`。

---

## 0.43.0

Trace 与问询体验升级、元数据主路径修复。发布身份、门禁结果与残余缺口见 `docs/releases/v0.43.0.json`；本版无客户交付包；**≠ 可上线**；**≠ productionReady**。

### Added

- REQ-0218：问询原文与追问采集（覆盖真实宿主与纯 MCP；接入类别、归属与原文／未上报／隐私关闭／截断的诚实标注）。
- REQ-0219：完整 IO 留痕与超时自查（峰值、Base 实机全文哈希、保留／清理／淘汰一致披露）。
- REQ-0220：访问日志问询追踪升级（接入类别筛选、有限取值计数、四个结果形态快捷筛选、步骤时间线、深链接直达）。

### Changed

- REQ-0278：行权限受限源只读元数据主路径打通与拒绝文案修正（`lucy_read_source`／`lucy_freshness` 安全投影、递归白名单、`next_tools` 可判定门禁）。
- REQ-0282：`lucy_read_source` 已授权物理表名别名解析与多候选消歧修复（P0；`nameKind` 纯 MCP 逃生、五组件同代不可变快照束、候选级鉴权、`source_map_compile_failed` 脱敏）。
- REQ-0267：普通 MySQL 原始明细保留重复行修复（保留原 12 行真值）。
- REQ-0268：原生 MySQL 实查取证（暂缓，S0；待复现）。

### 同列车非核心

- REQ-0261（Branding v2）、REQ-0259（失败解释与恢复指引）、REQ-0133（清理修复）、REQ-030-057（span 关联回归）、REQ-0257（企业消费采集底座）、REQ-0273（行级策略自定义 SQL 条件）、REQ-0260（代号泄漏快速止血与未公开接口抢救）。

发布身份及验证边界见 `docs/releases/v0.43.0.json`。

---

## 0.42.2

补丁版本：G8 root 容器清理修复。无客户交付包；**≠ 可上线**；**≠ productionReady**。

### Fixed

- `customer-amd64-native` 的 G8 临时目录清理改为短命 root 容器删除 UID 10001 创建的嵌套文件，避免 tag 门禁在 G1–G8 通过后因 `Permission denied` 判红。
- cleanup 始终非致命，不再让清理失败掩盖 G8 门禁结果。

发布身份及验证边界见 `docs/releases/v0.42.2.json`。

---

## 0.42.1

补丁版本：REQ-0235 阶段镜像对齐 + G8/CI 工程修复。无客户交付包；**≠ 可上线**；**≠ productionReady**。

### Changed

- REQ-0235：语义执行世代观测与 `ops-evidence` 就绪态修复的阶段镜像从 S2 推进到 S4.1（仅文档/状态，不改运行时代码）。

### Fixed

- G8 临时目录清理改为非 sticky 权限并加 `trap` 兜底，避免 `customer-amd64-native` 在门禁通过后清理失败。
- 移除已合并的 `lucy-v0.42` 临时 push 触发，避免同一提交重复跑 push 与 PR 两套门禁。

发布身份及验证边界见 `docs/releases/v0.42.1.json`。

---

## 0.42.0

生产止血、多引擎稳定性与指标目录版本。发布身份、门禁结果与残余缺口见 `docs/releases/v0.42.0.json`；本版无客户交付包；**≠ 可上线**；**≠ productionReady**。

### Added

- REQ-0240／REQ-0241／REQ-0242：独立可选指标目录、`/metrics` 轻量清单与原生 Excel／CSV 导入、只读 MCP 指标检索（`metric_search`／`metric_get`）；Feature Flag 默认关闭，沿用既有 ACL。
- REQ-0254：Lucy 接入 Skill 与首次问数体验，保留手工与纯 MCP 主路径；限已验证宿主，不公开分发。
- REQ-0255／REQ-0256／REQ-0263：原始明细跨 Schema 与原生 Doris 来源路由修复、分区明细作者兼容维护、schema 前缀钉选字段引用修复。

### Changed

- REQ-0149：语义正式发布拦截 Manifest 内业务语义字段；`semantic_execution_stale` 提供只读根因诊断、重载验证后的联动重核与受控逃生恢复。
- REQ-0208：大表 `query_guard` 必选过滤列前置护栏；按数据连接隔离并发，并加入短期熔断退避。
- REQ-0246：SQL Server 两段名缺失 schema 段发布前拦截与运行时归因；StarRocks 真实方言元数据透出、中文列名反引号校验与语法报错自愈指引。
- REQ-0235：语义世代与 `ops-evidence` 就绪态对齐。
- REQ-0260：移除未公开代号；`/help` 与 MCP 运行时指令改为中性自称，规范主名为 `metric_search`／`metric_get`。

### Fixed

- 保留 Doris 单源明细重复行，避免技术聚合改变明细数量。
- 复用同一 Manifest 的语法解析，保持不同投影的类型隔离。

---

## 0.41.1

### Added

- REQ-0244：固定只读 ORC 视图分批取全，保留 NULL 与完全重复行；增加配置静态检查。

### Fixed

- Doris 普通单源明细查询保留原始重复行，避免技术聚合改变明细数量。
- 保持旧 Parquet 配置与跨镜像续取绑定兼容。
- 并发凭据和权限写保持有界等待，减少过早拒绝。
- 复用同一 Manifest 的语法解析，保留不同投影的类型隔离。

发布身份及验证边界见 `docs/releases/v0.41.1.json`。

---

## Unreleased — 0.40.0

产品线 `lucy-v0.40`／`VERSION=0.40.0` 开发中捕捉。上一已 tag 产品版本见 `## 0.35.0`／`docs/releases/v0.35.0.json`（scoped Git；无客户交付包）。本线切号后的条目在此累积；**未**开 `v0.40.0` 正式 tag；合入 ≠ 可上线。

---

## 0.35.0

Scoped Git release（tag `v0.35.0` @ `731bfa00`，PR #68 merge of `lucy-v0.35@5bae6101`；相对 tag `v0.30.0` @ `fd2074fd`）。对外叙事见 `docs/releases/v0.35.0-user-facing.md`；升级注意见 `docs/releases/drafts/0.35.0-upgrade-notes.md`；台账见 `docs/releases/v0.35.0.json`。**无**客户交付包；**≠** 可上线；**≠** `productionReady`。

### Breaking
- **REQ-0145 治理名单强制分页**：`GET /api/admin/agents|tokens|roles|row-policy/views/tables|ops-steps` 固定 `pageSize=50`；不传参只返回第 1 页；`pageSize≠50` → 400 带迁移指引。

### Added
- **REQ-0119 自助 Python／Java MCP 接入**：帮助中心／手册补齐数据接入路径。
- **REQ-0147／0148 语义发布问数面**：正式发布后问数面装载结算；`SEMANTIC_EXECUTION_STALE` 源级拦截；双芯片状态面（S5 收口）。
- **REQ-0142 敏感前缀／未范围元数据门闩**：取消硬编码敏感前缀，未范围元数据访问有硬门。
- **REQ-030-099 MCP 问询性能门禁**：PR／发版链路正式化 MCP 问询性能基准门。
- **REQ-0166／0167 Live tables 冷读与发现开关**：冷读路径与 WebUI discovery 开关。
- **REQ-0162 批量上表写入韧性**：大目录批量上表写路径硬化。

### Changed
- **管理面进入性能**：访问日志第一页（REQ-0153）、访问关系图进入（REQ-0154）、角色详情概览轻读（REQ-0151）、系统概览待办轻读（REQ-0150）、启用表范围进入（REQ-0158）、Wiki／Skill 进入（REQ-0160）、使用概况进入（REQ-0159）、发布内容扫描热路径（REQ-0156）等读路径收敛。
- **REQ-0141／P1-75 写窗与大目录降级读**：角色保存窗口治理读由 503 改为 200+`X-Lucy-Display-State`（`pending`／`stale`）；大目录页面降级读优先于白屏。
- **REQ-0143 授权写保活**：授权写路径保持响应；WebUI stall 可恢复（parent 监督 WebUI 替换）。
- **客户镜像瘦身**：交付镜像排除 `docs/qa` UAT 膨胀物。

### Fixed
- **REQ-0163 Role picker 分页**：正式角色选择器翻页收口到 S5。
- **react-router ≥7.18.7**：修复 GHSA high（SSR DoS／turbo-stream prototype pollution）以通过 Required `npm audit`。
- **entrypoint 契约**：与 `lucy_supervise_webui_and_ktx` 对齐，Required `k8s-static`／drain PID 归属测试跟随。

### Notes
- 范围单：`docs/releases/v0.35.0-scope.md`。继承阻断项（P0-6／P0-7／P0-B、P1-83 等）**不进**本版主张。
- Hotfix 只从 tag `v0.35.0` 切；后续产品线在 `lucy-v0.40`。

---

## 0.30.0

Scoped Git release（tag `v0.30.0` @ `fd2074fd`，PR #66）。对外叙事见 `docs/releases/v0.30.0-user-facing.md`；台账见 `docs/releases/v0.30.0.json`。**无**客户交付包；**≠** 可上线；**≠** 核心升级完成。

### Added
- **P0-1／REQ-030-027 问题类型口径绑定**：运维可发布「问题类型 → 唯一 source + 固定口径」绑定；命中后 `lucy_query`／`lucy_explain_query` 偏离由 Proxy 本机拒绝且零上游执行。
- **P0-2／REQ-030-023 Catalog 业务语义暴露**：可见表在 catalog 携带业务描述等语义资产；**首期排序仍为字母序**（清单理想「业务相关排序」已显式降级，见 Spec D7）。
- **P0-A／REQ-030-012 Source 级字段暴露裁剪**：按 source 裁剪 Agent 可见业务字段。
- **P0-3／REQ-030-024 表级歧义门闩**：多表命中不得静默成交；限定名错表可拦。
- **P0-4／REQ-030-022 答复可核对块**：纳入路径成功 `lucy_query` 强制带 `answer_verifiability`（来源／口径／截止期披露）；首期截止期可 `not_checked`。
- **P0-5／REQ-030-018 空结果下一步**：严格 0 行返回结构化 `next_step`。
- **P1-11／REQ-030-032 概念注册表 Lucy Ops 控制面**：`lucy_ops_concept_*` 扫描／人审写；本分支概念注册表**唯一产品交付面＝Ops MCP**（P1-10 CLI／WebUI 已结案不做）。
- **P1-12／REQ-030-033 问询预算默认阈值**：默认窗口放宽为 60 次／300s（续查仍 1 次）。
- **P1-13／REQ-030-034 发版性能基线门禁**：WebUI＋MCP 相对不回退 harness；发布取证出口证据齐（acceptance 代替实现 CR）。
- **P1-14／REQ-030-035 问询预算复盘审计字段**：`budgetSnapshot` 与 `calls.csv` 表尾支持运维复盘。

### Changed
- **连接创建／编辑 → 执行层重载（Spec 191）**：有 supervisor 时写路径统一走 supervisor；创建／编辑成功面诚实回报 `executionRuntimeAck`；live E2E（`E2E-CON-07`／`E2E-MCP-02`）与 UAT-01 已取证。

### Fixed
- **MCP 客户端 Skill 入口**：仓库默认 `.mcp.json` 改挂主面 `/mcp`（不再指向已关闭的 `/mcp/skills`），并加静态门禁与可选 CC 探针，避免 Claude Code／Codex 侧业务 Skill 假连通。
- **库内扫表读法**：外部目录列库／列表改直连 `SHOW`；普通 MySQL 准备表结构一次读 `information_schema.columns`（**不入 0.30 产品分母**，事故修复）。
- **访问关系图空桑基**：begin 后同会话触表写入 confirmed；无访问时画闲置骨干连通带（功能合同已收口）。

### Notes
- 用户叙事定稿：`docs/releases/v0.30.0-user-facing.md`；草稿：`docs/releases/drafts/0.30.0-user.md`（双层 RN 设计见 `docs/plans/lucy-20261107-dual-layer-release-notes-design.md`）。Skill／扫表／harness 类 Fixed／Changed 中，仅用户可观察项进定稿／草稿；工程接入项可不进。
- **P1-10／REQ-030-031**：委托人结案——本分支不做 CLI／WebUI／效果门；不得再写成「已交付 CLI」。
- P0-6／P0-7／P0-B 及未授权 P1／P2 **不进**本节主张（O 已闭合者仍待 R2-F／未授权实现）。

---

## 0.20.0

Correct the active Lucy product line from `0.2.0` to `0.20.0` on 2026-10-24, restoring numeric order relative to the earlier `0.17.0` release. The erroneous `2.0.0` cut is retired and remains only as release history. Customer-facing label is `v0.20.0`. Chart package version is `0.2.7`; bundled KTX stays `0.16.0`. Product versions and deployment artifacts are independently versioned, and every delivery path records its own support and gate status.

---

## 0.2.0

Short-lived product-version correction from `2.0.0` to `0.2.0` on 2026-10-24, superseded by `0.20.0` because `0.2.0` is numerically lower than the earlier `0.17.0`. The `v0.2.0` tag, Release, commit and gate evidence remain unchanged as historical fact.

---

## 2.0.0

Product line cut from `0.17.0` to `2.0.0` on 2026-10-19. Customer-facing label is `v2.0.0`. Bundled KTX stays `0.16.0`. Chart package version is `0.2.6`: `security.access` is `https` or intranet `http`. Customer delivery verifies archive config/manifest/index identities, includes private CA files, and provides one instance deployment entry with durable baseline backups and executable recovery instructions.

---

## 0.25.0

Formal annotated tag `v0.25.0` on 2026-11-06 at commit `e84c9ed4`（产品版本自 2026-11-01 对齐为 `0.25.0`）。Customer-facing label is `v0.25.0`. Chart package version stays `0.2.8`; bundled KTX stays `0.16.0`. GitHub Release 已创建；发版台账见 `docs/releases/v0.25.0.json`。本版**无**客户交付包／`productionReady`：main Required checks 通过，tag 跑批总体失败（含 `release/spec-and-webui` 与 `customer-amd64-native`），GitHub 客户放行链未完成。相对上一 tagged 客户版 `v0.20.0`。

### Added
- **执行层重载（Spec 191）**：WebUI 写 `ktx.yaml` 后，所有者可在 MCP 调试台点「重载执行层」，
  只重启 KTX 执行进程使其重新读取最新连接配置——**不重启 Pod、容器或 WebUI**。
  - 新增 `POST /api/admin/mcp-runtime/reload`（owner-only；open / bootstrap 模式返回 400
    `AUTH_NOT_CONFIGURED`，未登录 401，非 owner 403）。成功、失败、拒绝与超时路径均写审计
    （`changeType: execution_runtime_reload`）。
  - 新增 `GET /api/admin/mcp-runtime/status` 的三维状态：`activation`（配置生效状态）、
    `reload`（一次重载操作的状态）、`verification`（连接级证据状态），三者不合并为一个「成功」。
  - 新增重载通道能力握手：supervisor 发布 `ktx-reload.capability`（协议版本 + 心跳 + 在途状态），
    无有效 supervisor 时快速返回 `unsupported` 且不产生任何文件或进程副作用。
  - 新增写路径响应字段 `executionRuntimePending`：连接创建、启用表范围调整与 Schema
    增删在写入 `ktx.yaml` 后**自动尝试**重载执行层；成功则 `false`，失败／跳过则标
    pending 并由所有者确认重试。
  - 容器入口 `scripts/runtime/docker-entrypoint.sh` 引入 KTX supervisor：进程归属、信号转发、
    退出码、首次启动失败不退化、自发退出的有限退避重启与遗留进程清理全部显式定义。
- **运维问数连接（Spec 149）**：新增只读连接 `lucy-ops`，把审计热库的调用流水做成两张视图
  （`ops_calls`、`ops_call_tables`），授权后的 Agent 可追问「某张表上谁被拒绝、生成 SQL 是什么」
  「某个工具的失败是否集中在一个 Agent」。
  - 连接在**启动时**幂等建立：容器入口在 KTX daemon 启动**之前**完成视图、连接块、内容根资产
    与项目根镜像，并写下 `ktx.yaml` 摘要戳；已有卷第一次补上该连接时状态为「未就绪」，
    首次补齐后若写路径自动重载未成功，需所有者按 Spec 191 确认重试后才可查询。
  - 授权只认**显式列出**：只有 `allow.connections` 里写明 `lucy-ops` 的 Role 能看见并查询它；
    `*` 与 `catalog_bound`（含 `lucy_admin`）都不算。
  - 连接不可删除：删除接口在预览与写入时都返回 400 `OPS_EVIDENCE_CONNECTION_PROTECTED`，
    审计库与三类资产保持不动。
  - 本连接只回答**活跃 Agent**：不把 `token_label` 去重称为业务活跃 Token，不回答访问账户，
    `call_day` 是 UTC 日历日，生成 SQL 只在过滤后的明细里取。
  - Docker demo 模板新增演示运维问数 Agent `demo_ops` 与运维问数角色 `lucy_ops_reader`；
    `demo_readonly` 与 `lucy_admin` 的既有权限不变。
- **访问关系图（本波收口）**：usage-first 几何与 scope 重投影；闲置授权文案与边悬停；
  固定已确认关联；小时明细表；与访问日志口径对齐的故事线 Spec 与功能合同。
- **访问日志调用链故事线**：一笔问询可按调用链读完轮次／调用／尝试，不再只剩摘要碎片。
- **系统手册核心章节**：补齐导航与非导航路由章节、工具面与章节锚定门禁；修正过时事实并重排接入章。
- **客户默认系统正式 Role**：正式交付路径下默认系统 Role 功能合同收口（含存量 demo
  `lucy_admin` 补授 `lucy_continue_question`）。
- **lucy-ops Manifest 升级自愈**：存量卷升级时幂等补齐 ops 连接／资产，避免「升级后运维问数 silently 缺席」。
- **默认 asset_finance Skill**：四份财务规程（杜邦／收支桑基／经营利润桥／对照利润表）收为默认业务 Skill。
- **row-policy 强度 B 证据**：共享 RDS 真实审判包与 v025 harness 增量；对应验收与需求登记进
  `0.30` 池（本版主张「有强度 B 证据包」，不主张正式生产放行矩阵已闭合）。

### Changed
- **文档口径**：`ktx.yaml` 新连接或凭据的生效说明从「可能需要重启 KTX MCP daemon」改为
  「在 MCP 调试台点『重载执行层』」；`McpRuntimeStatusPanel` 的待确认提示不再指向人工重启。
- **用量统计口径统一（Spec 189）**：Agent／Token 的「业务活跃」与「业务调用量」不再把协议流量
  和评测探针算作业务使用。协议事件集合扩展为**完整集合**——握手（`initialize`、
  `notifications/initialized`、`tools/list`）＋探测（`ping`、`resources/list`、
  `resources/templates/list`、`prompts/list`、`notifications/cancelled`）＋ 任何 `server/*`
  方法。评测探针（Token 显式 `eval_mark` 为真**且**参数／连接名命中探针标记）退出默认用量
  指标，但仍保留在原始审计、导出、问询关联与真实表访问中。
  - **受影响页面**：使用概况（`/admin/usage` 数据访问视图）、Agent 管理（`/admin/agents`）、
    Agent 详情、Token 管理（`/admin/tokens`）、调用监控（`/ops/calls`）、访问日志
    （`/admin/audit` 默认视图）、评测现场（`/eval/monitor`）、访问关系图（`/admin/access-map`）、
    治理门禁与发布就绪证据包。
  - **⚠️ 存量数值会变化（下游看板／阈值请复核）**：
    - `businessCallsLast7d`（Agent API）**可能下降** —— 之前把协议流量算作业务调用。
    - `protocolCallsLast7d` **可能上升** —— 之前只识别 3 种握手方法。
    - 「近 N 业务活跃 Token」**可能下降** —— 之前仅按最近 MCP 访问判定（含协议流量）。
    - Access Governance Gate 的**高流量计数可能下降** —— 输入口径固定为 Raw Business
      （协议流量排除、真实评测业务调用仍计入），阈值（50）与 P1 `warn` 裁决**不变**。
    - 旧字段名与恒等式（`calls = business + protocol`）保持不变，但数值按新口径迁移；
      新增 `usageCallsLast7d`、`evalProbeCallsLast7d`、`usageActiveAgentCountLast7d`
      供新 UI 使用，旧客户端继续读取旧字段。
  - **不变量**：原始 `access_log` 不改写；「最近 MCP 访问」与「近 N 使用过的凭据」保持全量
    访问语义；审计库不可用时窗口指标为 `null`（渲染「—」），Token 前缀碰撞仍为 `partial`。
- **角色连接卡与新建默认业务问答**：治理台连接卡与默认问答路径收口，降低「先配 YAML 才能问」的摩擦。
- **0.30 需求池登记**：帮助中心重做、升级 E2E／候选验证、W-B 语义发布、SRR／OIDC／AccessMap SC
  等验收项明确进池，避免本版叙述越界。

### Fixed
- **筛选栏文本输入框的中文输入法**：在访问日志、配置审计、Token 管理、语义资产与发布历史页的
  筛选栏文本输入框中输入中文时，输入法组合不再被打断——候选窗不再逐键消失，拼音缓冲不再被
  追加成 `zhongzhongwen` 一类的拼接乱码，最终上屏为正常中文。键入的末尾空格会原样保留在
  输入框里，筛选结果不受影响。
- **启用表范围列宽与编辑连接字段标签对齐**。
- **访问关系图合流门禁**：修复 tip CI 上 AccessMap 重复键／URL 驱动输入、ops-questioning 资产路径与
  e2e-harness，使 `lucy-v0.25` Required checks 可绿。

### 已知限制
- 容器生命周期验收（首次启动失败、自发退出、SIGTERM 无遗留进程、退出码）需在镜像重建后
  执行 `scripts/verify/verify-ktx-reload-lifecycle.sh --container`；本次交付只完成了本地
  进程级实测（`--local`）。
- **无 GitHub 客户放行链**：仓库无 `lucy-protected` self-hosted runner，`real-e2e` →
  `customer-release-readiness` → `release-package` 链不可在 GitHub Actions 完成；本版不得宣称
  经自动化客户发布链验证的制品身份。
- **本版不主张**：帮助中心体验重做（L25-12）；客户升级 E2E 自动化／升级候选验证环境
  （L25-07／13）；运维控制面语义发布 W-B（L25-16）；正式生产放行（`productionReady`）在无 UX
  走查证据与无交付包身份时不得置真。
- **验收仍在 `0.30` 池**：SRR 正式验收矩阵、OIDC 验收矩阵、AccessMap SC 矩阵等；代码或证据包
  落地不等于对应正式验收已闭合。

---

## Unreleased — M31 / A2 — Configurable Content Root

> Target release: M31 (post-0.17.0). WebUI loads `semantic-layer/`, `wiki/`,
> `evals/`, `skills/` from a configurable root instead of treating them as
> siblings of `ktx.yaml`.

### Added
- **Resolver**: `webui/server/paths.ts` — `resolveContentPaths()`, `loadContentPaths()` (cached), `invalidateContentPathsCache()`, `ensureContentDirs()`. Reads `LUCY_CONTENT_ROOT` env first, then `ktx.yaml` `paths.content_root`, then defaults to `<projectRoot>/config/`.
- **`ktx.yaml` override**: top-level `paths.content_root` (string, relative or absolute).
- **Env override**: `LUCY_CONTENT_ROOT` — absolute or relative to project root.
- **Tests**: `webui/server/__tests__/paths.test.ts` (resolver unit), `webui/server/__tests__/fs-safe.config-root.test.ts` (dynamic ALLOW across both layouts).
- **E2E fixture**: `scripts/demo/init-e2e-fixture.sh` now seeds `config/{semantic-layer,wiki}/`; `webui/playwright.config.ts` webServer env adds `LUCY_CONTENT_ROOT=$PROJECT_DIR/config`.
- **Migration guide**: `docs/plans/M31-config-subdir-migration.md`.
- **Docker entrypoint**: `scripts/runtime/docker-entrypoint.sh` resolves `LUCY_CONTENT_ROOT`, seeds into the resolved root, and mirrors to `<projectRoot>/runtime/` so `@kaelio/ktx`'s sibling view keeps working.
- **Smoke**: `scripts/smoke/headless-config-smoke.mjs` honours `LUCY_CONTENT_ROOT` (default `./config`); CI can run legacy + new layout from one script.
- **`customer-config.example/` migrated**: 4 content dirs now under `customer-config.example/config/`.

### Changed
- **`fs-safe.ts` ALLOW list is dynamic**: split into `CONTENT_PREFIXES` (semantic-layer/evals/skills/wiki) resolved from the content root, and `ROOT_PREFIXES` (.ktx-ui/webui/config) at project root. No behaviour change for legacy layout.
- **Demo compose files** bind mounts target `<configRoot>/evals`:
  `deploy/compose/docker-compose.demo.yml`, `docker-compose.postgres-demo.yml`, `docker-compose.executive-poc.yml`. All three also export `LUCY_CONTENT_ROOT=${LUCY_CONTENT_ROOT:-/data/lucy/config}`.
- **`ktx.yaml.example`**: documents the `paths.content_root` override.

### **Breaking** for direct dev checkouts (M30 → M31)
- After upgrading, a project that still has `semantic-layer/`, `wiki/`, `evals/`, `skills/` as siblings of `ktx.yaml` will appear empty in the WebUI. Resolution: either `mv <dir> config/`, or set `LUCY_CONTENT_ROOT=.` (env) / `paths.content_root: .` (`ktx.yaml`).
- The `customer-config.example/` fixture tree changed shape: 4 content dirs now under `customer-config.example/config/`. Any script or doc that `cp -R`'d `customer-config.example/{semantic-layer,wiki,evals,skills}` into a deliverable needs updating — see `docs/plans/M31-config-subdir-migration.md` and the updated cp snippets in `docs/plans/wo-202608-07-customer-amd64-delivery.md`.

### Migration
- Recommended: `mkdir -p config && mv semantic-layer wiki evals skills config/` (or `git mv` if tracked) + restart Lucy.
- Legacy escape hatch: `export LUCY_CONTENT_ROOT=.` (env) or `paths.content_root: .` (ktx.yaml). Supported through at least M32 / M33.
- Full guide: `docs/plans/M31-config-subdir-migration.md`.

### Out of scope (this release)
- `@kaelio/ktx` itself is unchanged. The sibling view is preserved via the runtime mirror populated by `docker-entrypoint.sh`. Direct `ktx mcp start` outside Docker against a non-sibling layout will still complain — the mirror is a Docker-time concern.
- `webui/config/access.yaml`, `.ktx/secrets/`, `.ktx-ui/` remain at project root. Not part of the content root.
- The `webui/` directory tree (config code) is unchanged.

---

## 0.17.0

Pre-2.0.0 line. Content dirs are siblings of `ktx.yaml`. No `LUCY_CONTENT_ROOT` env, no `paths.content_root` in `ktx.yaml`, no resolver.
