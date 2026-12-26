# 配置助手 C1a：Wiki 正文 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置助手 C1a：Wiki 正文 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.5 |
| 本次优化计划版本 | v0.45.0（2026-12-21 委托人批准自 v0.44.0 迁回 v0.45.0；2026-12-25 批准升入活跃主表并推进 S2 定稿） |
| 本次优化批次 | 0.45-完整配置助手（原 P1-A） |
| 原 S2 文档授权 | 2026-12-25 委托人批准清理 v0.44.0 残留注记、对齐 REQ-0251／REQ-0252 并推进 S2 终稿确权；仅文档维护，不发运行开发授权，不实施、不执行 UAT |
| 评估补遗 | [2026-12-27 收口前评估](../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) · 本次仅修订设计与验收口径，保留历史阶段与证据，不新增运行授权 |
| 撰写日期 | 2026-12-03（v0.5 修订 2026-12-25） |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §1.6 · MCP §4.5 · MCP §6.1 · MCP §6.3 · MCP Phase 0 · AUTH-02 · AUTH-06 · 治理面 §2 · AR-01 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 基于材料 | [产品线 Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[设计](../design/design-2026-12-03-ops-full-config-assistant-mcp.md)；[REQ-0251 职责分授](lucy-20261212-ops-duty-separation-spec.md)；既有 `/api/wiki/upload/*`、`PUT /api/wiki/:key`、restore |
| 适用范围 | 纯 MCP Wiki 正文写入；同波纳入访问授权 |
| 输出位置 | docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（v0.5，2026-12-25 隔离 Docker `lean` 15/16 PASS WITH FINDINGS，历史跑次 `CAW-11/16` 记 PASS，覆盖缺口见评估 F06，`CAW-09` 保留 FINDING（FAIL）；见[收口记录](../reviews/2026-12-25-req0175-s5-closure-record.md)）；≠ 可上线 |
| 关联需求 | [REQ-0175](../backlog/entries/REQ-0175-ops-config-assistant-wiki-content.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md) |
| 产品线 | [REQ-0182 Program](lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 测试台 | [UAT-SUITE-OPS-CA-WIKI](../qa/uat/suites/ops-config-assistant-wiki-content/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：配置助手经 MCP 对授权范围内 Wiki 做正文上传／创建／更新／版本恢复；同波纳入 Wiki 对象 ACL 批量。
- 本条出口：SC-01–SC-12（原义保留）及本轮 SC-13–SC-17（见 §10）；历史结果见头部，补验按评估补遗执行。
- 不在本条出口：语义发布、授权角色 tableSelectors、Token 签发、目录树大规模重构 UX、客户交付。
- 上线关系：本条收口不表示可上线。≠ 完整配置助手就绪；C1b 阻塞时不得借本条宣称。

## 1. 背景与目标

原流程须回 WebUI。现已登记 Wiki 正文和访问授权两个控制面工具。首次配置与维护后的业务复验仍须分别举证。

## 2. 工具合同

### 2.1 `gov_wiki_content_apply`（新建，直接采用 MCP 总纲 v0.8 规范名；原草案名 `lucy_ops_wiki_content_apply` 不再落地）

| 项 | 合同 |
|---|---|
| 规范名与归属 | `gov_wiki_content_apply`；能力域 `Governance`；`asset_kinds`: `["wiki"]`；全量入参 `snake_case`（同步登记至 `REQ-0252` 单一工具注册表 `webui/server/mcp/tool-registry.ts:766-774` `CANONICAL_CONTROL_PLANE_TOOLS` 与 `webui/server/ops/control-plane.ts:55` `CONTROL_PLANE_TOOLS` 按集合路由，不依赖 `lucy_ops_` 前缀） |
| 范围（`OpsGrant` 扩展） | 在 `webui/server/ops/ops-grants.ts`（`OpsGrant`）显式扩展 Wiki 目标范围字段（`wiki_keys` 精确 key 集合或按目录段匹配的 `wiki_path_prefixes` 目录前缀集合，见 §10.2）；缺省无授权，禁止 `*`、空前缀或隐式实例级放行 |
| 子操作 | upload（对齐 `/api/wiki/upload/preview|commit`）；单篇 create／update（对齐 `PUT /api/wiki/:key`）；指定版本 restore |
| 写语义 | preview → commit；幂等与审计键分层沿用 L25-16 |
| 并发 | 沿用 `expected`／content hash；冲突返回既有业务码，无静默覆盖 |
| 访问 | **本工具不改对象 ACL**；缺 ACL 时行为与 WebUI 上传合同一致（含 `wiki_upload_access_required` 类拒绝） |

### 2.2 `gov_wiki_access_apply`（同波纳入；原草案名 `lucy_ops_wiki_access_apply`）

> 2026-12-25 已决定同波交付正文及访问授权，SC-05、SC-06 和 SC-14 的分授判据全部保留。

| 项 | 合同 |
|---|---|
| 等价 | `/api/wiki/access/batch/preview|commit` |
| 分授 | 与正文工具分列 grant；仅有 access 不得写正文，仅有正文不得改 ACL |
| 匹配 | 对象 ACL 与工具通道须**同一授权角色**满足（架构 D3）；目标 key／path 与工具、`wiki` 资产种类须由同一完整 grant 覆盖；禁止跨角色或跨 grant 拼接 |

### 2.3 授权与身份

- 仅持有效 `allow.ops` 且覆盖本工具＋`wiki` 的配置助手可调用；与 [REQ-0251](lucy-20261212-ops-duty-separation-spec.md) 职责隔离合同严格对齐：站点 `duty_policy / duty_grants` 不自动向 Agent 派发或拼接 `allow.ops`，系统运维职责包默认不含 Wiki 正文读写权限，包名仅作配置模板而不作运行时放行字段。
- 创建／变更携带本工具的 Role、以及为绑定该写权的 Agent 签发 Token：沿用 REQ-0170／0161 与 `REQ-0251` 的 **Owner／Admin 高危发权门禁**（控制面写）。
- 已授权调用不要求控制台 Admin 会话。
- **写权转换（REQ-0161 §5.2.1）：** 首次／扩权／失权重授一律按 Agent **完整有效写权集合**判定，非按「首次获得本工具」判定。无写权首次获写及失权重授须先持久吊销旧 Token 后重签；已有有效写权新增 Wiki 工具属扩权，须所有者复核，**原有效单钥继续可用且不重复整钥吊销**。

## 3. 问数与发现保护

- Wiki 正文变更不得导致无关问数 Agent 的数据面查询失败。
- 若上传要求配套 ACL：预览须披露将写入的对象与角色；部分失败可恢复，不得把「正文已写」宣传为「完整规程授权成功」。

## 4. 种子／模板（开发授权后）

- 可在 `template_config_operator`（兼容期别名 `lucy_config`，见 [REQ-0262](lucy-20261212-system-contracts-decodenaming-spec.md) §2.3）扩包或新增「配置助手·Wiki」参考模板；本条评审不强制改 Wave-1 种子文件。
- Demo 验收用独立 Agent／Token；证据不落明文。

## 5. 核心流程（伪代码）

```text
grant 匹配 wiki 范围 → tools/list 可见性
upload／PUT／restore：preview → commit（沿用 /api/wiki/* 与 L25-16 幂等）
同波 access：分授；跨角色拼接拒绝
问数保护：变更后对照 Agent 复读查询
Token／Role 写权：重读 ACL → §5.2.1 区分首次／扩权／失权重授
```

**伪代码豁免（复用段）：** Wiki 上传 preview→commit 的提交复核、持久化、运行确认与失败／重启恢复顺序，语义不变地复用 [L25-16 §4.1 preview→commit](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板) 与 [§6 核心流程](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#6-核心流程伪代码) 通用门禁，以及既有 `/api/wiki/*` 并发 `expected`／hash 合同；不重写算法。Token／Role 写权转换、共同提交与部分失败／重启恢复以 [REQ-0161 §5.2](lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则)／[§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为唯一权威。

## 6. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 授权配置助手 `tools/list` 可见正文工具；无 grant 不可见且直调拒绝 |
| SC-02 | 预览＋提交上传／更新至少一篇 Wiki；磁盘与运行态一致；审计可区分 MCP |
| SC-03 | 版本恢复成交；冲突／缺 expected 拒绝且无静默覆盖 |
| SC-04 | 越权 path／未授权范围：目标级拒绝，无业务写入 |
| SC-05 | 批量 ACL preview／commit；与正文分授 |
| SC-06 | 跨角色拼接工具×ACL 拒绝 |
| SC-07 | 运维站点角色不能自行签发本写权 Token（Admin 门禁） |
| SC-08 | 纯 MCP 端到端：无 WebUI 会话完成一次正文更新并复读 |
| SC-09 | 对照问数 Agent 在变更前后合法查询仍可用 |
| SC-10 | 写权转换：验**首次获写**（无完整有效控制面写→须先吊销旧 Token）与**扩权**（已有写权增 Wiki→所有者复核、原单钥仍可用）两类及失权重授；谓词以 [0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为准 |
| SC-11 | WebUI Wiki 上传／编辑主路径回归仍可用 |
| SC-12 | 术语与翻译防御；不把本条宣传为完整配置助手 |

## 7. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：Wiki 变更不挡合法查询。报告面：未触碰 | 问数面：仍可用。报告面：不变 | 问数面 ＝／报告面 ＝ | SC-09 | 对照 Agent 失败则 SC-09 不通过 |
| P2 治理方 | 语义口径面：WebUI 上传 Wiki。权限授权面：发 Wiki 写权 Token | 语义口径面：可纯 MCP 写正文。权限授权面：高危发权不变 | 语义口径面 ↑；权限授权面 ＝ | SC-02、SC-07、SC-10 | Admin 既有 WebUI 上传与发权（SC-11） |
| P3 运维方 | 交付／升级／恢复路径：本波不改客户交付契约。运行观察面：审计可区分性一般 | 交付／升级／恢复路径不变（＝）。运行观察面：MCP 写操作来源可区分 | 交付路径 ＝；运行观察面 ↑ | SC-02 | WebUI Wiki 主路径回归（SC-11） |
| P4 管理层 | 口径质量面：Wiki 规程托管方式不变 | 不变 | 口径质量面 ＝ | 不改语义层指标定义与报表聚合口径（`webui/server/semantic-layer.ts` 聚合出口未触碰） | — |

## 8. 导航 IA

不增删一级／二级／Tab。**不触发**导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；新建 MCP 工具包装既有 Wiki 上传 API；SC-11 为既有页回归。
- 不改变：Wiki 管理页、上传向导、版本恢复入口的控件与文案。

## 9. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（Wiki、配置助手、授权角色、path／key 沿用术语标准 §4.17；工具 ID、Agent id 做翻译防御）。


## 10. v0.45.0／P1-A 文档优化合同

### 10.1 四类核心用户与 Before／After

依据 [MCP 总纲 v0.10-draft §1.3–1.5／§3](../design/design-2026-12-11-mcp-capability-architecture-spec.md)。本条服务一次业务规则维护，不要求每张表齐备全部资产；已有强制业务上下文与对象 ACL 合同保持。

| 核心用户／场景 | Before：原设计差集 | After：可核对的承诺 |
|---|---|---|
| 数据部门 Ops 王五；OPS-02／04、STORY-03 | Wiki 范围仍是实例级或前缀二选一，维护正文与授予访问易混淆 | 一次规则变更列明本次 key、正文差异、当前／候选授权与复读身份；只改必要材料，正文与 ACL 分授；SC-13–15 |
| Explorer 赵六；EXP-03／04、STORY-07 | 管理员看见新正文不能证明问数者可用 | 获授消费者读到本次版本及规则，未授正文仍不可见；无关事实题继续成交；SC-16 |
| 系统运维李四；STORY-01／06 | 有技术诊断权限可能被误认为可读／改业务规程 | 未授 Wiki 正文与动作时不可读写；写失败诚实披露并恢复，不需交出业务权限给 IT；SC-13／15 |
| CIO 张三；CIO-03、STORY-04 | 普通维护与高危发权的责任不够直观 | 所有者仅授明确 key／path 能力并复核高危写权；包名不代替 grant，同人兼岗不扩大范围；SC-14／17 |

### 10.2 精确目标、分授与状态顺序

1. 本轮选择**精确 key／目录 path 前缀**模型，不默认实例级。目标使用既有 `normalizeWikiKey`／`normalizeWikiDirectoryPath` 规范化结果（统一 Unicode NFC、显式拒绝 `..`、`%2e%2e`、`\`、`//`、根 `/`、`./`、`*`、NUL 字节、纯空白前缀及上传包内符号链接／zip-slip 越界项），不另造第二套文件寻址。路径围栏、编码非法、穿越及符号链接按既有安全读写网关拒绝；不得先按原始字符串匹配再改写为另一目标；**反枚举拒绝**：越界 `wiki_keys` 拒绝回执不得暴露目标是否存在或回显实例完整 Wiki 列表。
2. Wiki grant 的目标约束须显式包含 key 集合或目录前缀集合；前缀按规范目录段匹配，`finance/` 只能覆盖该目录的后代，不能覆盖 `finance-old/`。缺目标集、空前缀、`*`／正则不产生全实例权限。上传包先展开完整规范 key 清单，**落盘前全量校验（all-or-nothing 预检）**：任意单条越界、路径非法或哈希冲突即整批 fail-closed 拒绝、零部分写入。每个目标由**同一条完整 grant**同时覆盖工具、`wiki` 和目标（多角色按单角色 `(tool, scope)` 原子绑定后再合并，禁止跨角色／跨 grant 笛卡尔拼接）。
3. 正文工具不得变更已存在文档的 ACL，新建初始读者见 §10.4。访问授权同波独立授予。**ACL 提权上限与并发锁**：ACL 提交除校验目标 key／path 外，还须受限于可变更的目标角色集合上限（禁止未经 Owner／Admin 高危门禁将受限 `private` 文档扩权为 `public` 或授给未授权角色），并强制 `expected` ACL 版本／hash 乐观并发校验与原子批提交；写权转换（`REQ-0161 §5.2.1`）对 `gov_wiki_content_apply` 与 `gov_wiki_access_apply` 按完整有效写权全集联合核算。Wiki 正文读取继续执行原对象 ACL／同角色通道合同。
4. 预演无业务写入，产出目标、内容 hash／expected、操作及 ACL 差异（适用时），确认摘要绑定这些字段。**提交临界区并发与新建／恢复合同**：提交必须在同一原子写锁临界区内重读权威 grant、目标、expected 与角色状态，过期／冲突返回确定性冲突码（如 `409`）且零部分写入；新建不存在的 Wiki key 须显式传入 `expected: null`（或 `must_not_exist` 哨兵）防并发静默覆盖；`restore` 须对*当前*规范化目标 key 重验 `OpsGrant`（拒绝历史路径／frontmatter 逃逸）、重跑内容与 frontmatter 校验并执行乐观并发检查。调用请求自报 Ops／Admin 不参与授权。
5. 沿用 L25-16 和 Wiki 服务的持久化／运行确认／幂等终态。回包丢失以同键同参重放核对原回执，不重复写入／造版本；同键异参拒绝。若底层批处理不是整包事务，按真实目标结果列已写、失败、待恢复，不能保证不存在的全包回滚；已有原子边界不得降格。持久化／运行确认失败不返回完整成功；恢复后从同一 MCP 入口重新预演或安全重放。

```text
normalize complete wiki target set with existing helpers
for each target: require one full tool+wiki+key/path grant; check existing object contract
create: require exact owner-approved initial readership at preview and locked commit (§10.4)
preview: read expected/hash and ACL facts -> bind plan digest -> no business write
commit: acquire existing lock -> reload authority/targets/expected -> compare plan
if forbidden/conflict: reject without business write, give authorized next step
invoke existing wiki write service -> persist truthful per-target/runtime outcome
same key+same parameters: replay original outcome; failure recovery preserves revocations
```

### 10.3 SC 增量与后续验证设计（本次不执行）

| ID | 可打假的判据 |
|---|---|
| SC-13 | 精确 key、目录后代合法上传／更新／恢复成交；相邻同名前缀、编码穿越、空范围及跨 grant 拼接拒绝，无越界读取／写入；拒绝后在合法目标重新预演成交 |
| SC-14 | 仅正文 grant 不能改 ACL，仅 ACL grant 不能改正文；未获范围／目标角色授权不可自扩权；单篇及批量新建按 §10.4 核对初始读者，替换及恢复保留当前 ACL |
| SC-15 | 撤权／expected 改变使提交拒绝且可重新预演；真实进程写故障、运行确认失败、回包丢失／重启分别留下诚实终态；同键重放不重复写、同键异参拒绝；恢复后纯 MCP 成交 |
| SC-16 | 独立消费者按原对象 ACL 搜索并读取修后正文，以业务规则题核对采用；未授权正文仍拒绝，无关事实题与既有 WebUI Wiki 主路径可用；记录维护步骤与人工确认点，不以文件保存代替使用证明 |
| SC-17 | 按完整有效写权集合验首次／扩权／失权重授与合法兼岗；系统运维包不自动获得 Wiki，额外获授的 Explorer 不因称呼被拒；不改变既有单钥合同 |

最低充分档 **lean**，复用既有 named volume；小批量创建两个目录及相邻同名前缀、独立正文／ACL／拒绝消费者身份，测后清理专属夹具。最低水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，不做万表造数。后续先 Day-0 正反成交与故障恢复，再补完整矩阵；SC-11／16 的 WebUI 回归须真实前台浏览器＋即时计时，与 API 分列。原跑次证据按评估 F06 分项归档，补遗未实测。

### 10.4 2026-12-27 评估补遗 · 第一次写作与可见范围（F01、F03、F06）

历史版本已实现正文和访问工具。下列初始读者限制为补验目标，尚未证明运行端满足。现有 `wiki-adapter.ts` 要求新文档声明读者，正文授权与改读者授权的作用不同。不得仅凭提交者勾选确认，推断其有权自行决定首版读者。

1. **准备**　所有者核对正式授权角色、受托 Agent、正文工具与目录，另查访问工具及可授角色上限。当前角色页的配置运维复制仅提供固定工具，摘要未列目录和角色上限。目标设计中仅所有者可在正文授权范围内维护、换版或撤回路径对应的初始读者预设，由同一授权权威持久记录版本和变更人。预设撤回或换版使旧预演失效，不改变已存在文档的读者。尚无预设维护能力或没有预设时，由有权管理员在既有 Wiki 页面建立受限文档，再由获授作者更新。验收夹具通过管理 API 配置不能替代客户自助准备证据。该路径保留 `legacy` 实例可用性，不把 0251 的受托发权机制加给普通正文编辑。
2. **首次创建**　单篇创建与上传中新建项均要求同一完整正文授权覆盖路径，并由所有者事先批准该目标唯一初始读者集和版本。规范化后逐项精确匹配，缺失、歧义、过期或不符均整批预检拒绝，提示授权人预建或重审。空集合须显式预设并确认，公开须所有者批准全体读者并显式确认。预演向获授权者说明初始读者及其影响，摘要绑定预设版本与读者集合，写锁内复核。不得从上传内容、其他授权或旧版本自行推导上限。
3. **已有文档**　替换、更新、恢复均保留当前读者。变更可见范围独立走访问工具及角色上限，预演展示变更前后差异。正文成功、可见性生效、消费者完成业务题三项分列。冲突保留草稿，重新预演未完成项。SC-02–06、SC-13–16 按此补验。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.5 | 2026-12-25 | 清理残留 `v0.44.0` 版本注记并归口至 `v0.45.0`；对齐 `REQ-0251` 职责隔离、`REQ-0252` 单一工具注册表代码锚点与 `REQ-0262` `template_config_operator` 模板别名；升级架构对齐至 MCP `v0.10-draft`／`ADJ-004`／`ADJ-005`；经独立终审闭合 3 项 Major（路径/压缩包越界与反枚举、提交临界区 TOCTOU/新建与 `restore` 合同、可选 ACL 工具提权上限与并发锁）并经独立复核明确 `gov_wiki_access_apply` S3 默认聚焦正文/显式勾选边界后推进至 **S2 终稿确权**（未获 S3 开发授权） |
| v0.4-draft | 2026-12-17 | 委托人批准自 `v0.43.0` 推迟至 `v0.44.0` 发布，同步目标版本与主干开发规范（REQ-0275）；阶段保持 S0，终稿未确权，未获开发授权，UAT NOT RUN |
| v0.3-draft | 2026-12-13 | 提档至 `v0.43.0`（P0 无头运维先行）：直接采用 MCP 总纲 v0.8 规范名 `gov_wiki_content_apply`／`gov_wiki_access_apply` 并明确 `OpsGrant` 扩展字段合同；仅文档优化，阶段保持 S0、UAT NOT RUN，不实施、不执行 UAT |
| v0.2-draft | 2026-12-12 | v0.45.0／P1-A：按总纲 v0.4 优化职责、Before／After、精确授权及主路径／恢复验收设计；仅文档授权，阶段 S0、UAT NOT RUN，不实施、不执行 UAT |
| v0.1-draft | 2026-12-03 | 初稿供评审；暂不开发 |
