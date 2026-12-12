# 物理新鲜度合同 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能设计草案 / **v0.4-draft** |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-B |
| 本次优化授权边界 | 2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。 |
| 日期 / 目标版本 | 2026-11-09（v0.3-draft 修订 2026-12-06）/ 拟挂 `v0.40.0` **同列车非核心跟踪**（不进 0.40 核心五道闸分母；锁仓未完自动滑入 `0.45`） |
| 台账号 | 无（常青需求池 `REQ-030-028`） |
| 功能编号 / 优先级 | 清单 **P0-B**；需求池 **REQ-030-028** / **P0 伴生（同车非核心）** |
| 状态 | S1｜**v0.4-draft；O1–O3 已闭合（2026-11-13）＝建议包 F；2026-12-06 审阅修订闭合执行通道行策略注入、Hive 分区门禁无死锁边界、SC-11 解耦与 4 画像规范；待 R2-F；终稿未确权；未授权实现**。**准入硬门禁**：0.40 波次 1 四条底座测试台全绿前不发开发授权。**不是** R2-F，**不是** R4，**不可功能合同收口**。本条不表示可上线 |
| 阶段 | S1 |
| 授权边界 | 本文件**不授权改代码**。须满足：① 0.40 波次 1 核心底座（`REQ-0171/0161/0172/0173`）UAT 转绿；② 本 Spec 获终稿确权（S2 / R2-F）；③ 委托人另发开发授权（S3 / R4）。不修改 P0-4 已收口（v0.4）的 `answer_verifiability.cutoff`（成功块一律 `not_checked`）；不透出外部执行 SQL；不修改 `@kaelio/ktx` 上游源码 |
| 决策来源 | 2026-11-08 能力盘点：呈现闸需要截止期真源；2026-11-09 委托人要求把 P0-B 的 Spec／Plan 往前推；2026-12-06 审阅拍板排期门禁与技术返修 |
| 需求来源 | [需求池 REQ-030-028](../plans/lucy-20261102-lucy-0-30-0-requirement-pool-plan.md)；[功能清单池 P0-B](../plans/lucy-20261107-lucy-0-30-feature-inventory-pool.md)；[P0-4 可核对 Spec](lucy-20261107-answer-verifiability-spec.md) §4.4 |
| 实施主体 | Lucy：`lucy_freshness` 的策略合同与受控水位读取（`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/freshness-policy.ts`）。不改 KTX；不改 WebUI 页面 |
| 配套 Plan | [lucy-20261109-physical-freshness-contract-plan.md](../plans/lucy-20261109-physical-freshness-contract-plan.md)（v0.4-draft；旧范围及授权边界保留） |
| 评审记录 | [2026-11-09 过程推进记录](../reviews/2026-11-09-p0-6-p0-7-p0-b-spec-advance.md)（过程修订，**不是** R2-F）；[2026-11-13 O1–O3 决策纸](../reviews/2026-11-13-p0-b-o1-o3-decision-package.md)（**R3：O1–O3 已闭合 2026-11-13＝建议包 F**；**不是** R2-F／R4） |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「Spec 落位规则」「功能闭口与发布取证」「伪代码」 |
| 与既有 Spec 的关系 | **串联，不改写 P0-4，不破坏 Hive 分区门禁。** P0-4 负责可核对块里诚实的「未校验」。本条负责 `lucy_freshness` 返回已激活语义快照上的策略结果，并且禁止用语义文件 mtime 冒充物理水位 |

## v0.45.0 P1-B 优化设计（2026-12-12）

- 计划版本：**v0.45.0**；批次：**P1-B**；文档版本：**v0.4-draft**。2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。
- 现值与历史边界：阶段保持 S1，O1–O3 裁定、原终稿／开发准入与 SC-01–SC-11 原义保留；旧 Plan v0.2-draft 同步增至 v0.4-draft。本差集未实现或执行 UAT。
- 设计依据：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5、§3。既有四画像定义不变，下表是故事／异议与本条差集的映射，不表示新增角色权限。

### 四类核心用户与故事／异议

| 核心用户 | 总纲场景 | 本条收益与边界 | 增量验收 |
|---|---|---|---|
| CIO | STORY-02／CIO-02 | 仅核验当前身份范围水位，语义时间不冒充业务截止。 | SC-12／SC-14 |
| 系统运维 | STORY-01／STORY-06／SYS-04 | 主动成本／失败可识别，普通问数不被隐式扫描拖住。 | SC-13／SC-14 |
| 数据部门 Ops | STORY-03／OPS-03 | 按业务需要配置水位，不新加每表每日人工巡检。 | SC-12／SC-14 |
| Explorer | STORY-07／EXP-03／EXP-04 | 时点是否核验可知，探测失败仍取得已验证业务结果。 | SC-12–SC-14 |

### Before／After 与工具边界

| 维度 | Before：原设计 | After：本次拟优化设计 |
|---|---|---|
| 任务与成本 | 现网静态 freshness 只报语义 mtime，原草案另定义每次主动实时 MAX；若为少工具并入 schema／回执，普通结构读取和 query 可能多出业务库扫描。 | 静态语义时间随 schema／回执诚实披露，主动物理水位是可识别、可选择的独立能力与成本。MAX 保留独立短超时、同源行权和 Hive 零全表扫，失败明确未知而普通查询继续；本版不缓存，不改 answer_verifiability.cutoff=not_checked。 |
| 工具与协议 | 保留本文件原工具、参数及历史实现范围。 | 规范工具名／独立注册在精确工具映射确权时裁定，不用改名混淆静态与主动；普通 data_schema_get／data_query_run 不隐式 MAX。主动新旧入口共用原权限／成本判定，重试不绕独立截止及容量。 |

### 独立 SC 差集（SC-12–SC-14，仅设计、未执行）

顺延本 Spec 未占用编号；原编号、波次、出口和历史判定不变。本增量是拟新增出口，须终稿确权及另行开发／测试授权后实施；本次不改测试台、不用旧通过代填新差集。

| 编号 | 拟新增验收承诺 | 证据设计 |
|---|---|---|
| SC-12 | 静态 schema／普通 query 不触发主动 MAX；更新语义 mtime 不改变物理水位或将 cutoff 标已核验。静态时间、主动状态和 checkedAt 可辨。 | 静态／主动／回执对照 |
| SC-13 | 仅显式主动请求按已激活策略与同源 ACL／Row Policy 执行 MAX，独立记录耗时和次数；静态披露不额外扣普通 query 次数，主动沿原独立截止及准入合同，不偷占普通查询资源。 | 主动准入及成本归因 |
| SC-14 | 超时、无可见行、非法策略及 Hive 无安全捷径返回原状态和空水位，普通合法查询同窗成交；cutoff 始终 not_checked，下一步不建议无界全表扫。 | 失败／合法主路径对照 |

### 增量流程（设计伪代码）

```text
识别静态读取或显式主动请求 → 静态只回语义时间／未核验状态 → 主动按已激活 policy 和行权判定 → Hive 不安全零扫描 unavailable，否则独立短超时 MAX → 诚实返回，不写 cutoff、不连坐 query。
```

### 计划／验收设计与最低充分夹具

- 配对 [Plan](../plans/lucy-20261109-physical-freshness-contract-plan.md) 承接差集；先冻结静态／主动边界及成本观测，再核对总纲工具映射和 Moz 独立增量；未来获授权后先政策／Hive 零扫表单测，再纯 MCP 核对探测失败时普通查询成交。水位写 cutoff 的后继工作不夹入本条。
- 最低充分档与复用：lean；复用 Docker named volume，少量日期哨兵覆盖受限／无可见行／mtime 变化。Hive 安全分支沿原 SC-11 方言／分区夹具，不反向要求未完工连接器或规模数据；不重灌、不强制浏览器。 水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。未来 Compose 须显式项目名，一次性容器 `run --rm`，结束 `down` 保留可复用卷。本批不启容器、不生成运行证据。
- 本轮只做文档形态与差集映射校验。既有术语、交互合同／豁免、设计系统和画像小节继续适用，新增公开字段／文案在实现前复核。

文档修订记录：2026-12-12，v0.3-draft → v0.4-draft，新增 v0.45.0 P1-B 设计与独立 SC 差集；阶段、旧授权及证据边界保留。


## 变更记录

| 版本 | 说明 |
|---|---|
| v0.1-draft | 首立。冻结「未配置即可见、mtime 不得冒充、失败不编造时间、不改 P0-4 cutoff」。O1–O3 给出建议包，**未闭合** |
| v0.1-draft（O 闭合） | **R3（2026-11-13）**：委托人会话批准整包采纳建议包 F；§4 O1–O3 已闭合。**待 R2-F**；冻结落地；未授权实现。**不改 P0-4 cutoff**。**不构成 R2-F／R4** |
| v0.2-draft | **2026-12-06 增量初稿**：拟挂 `v0.40.0` 同列车非核心跟踪，补充 D10/D11 与 SC-11 |
| v0.3-draft | **2026-12-06 对抗审阅返修**：① 明确 `maxOfField` 执行通道与同源 Row Policy（`forced_filters`）强制注入契约（F028-01）；② 闭合与 `REQ-0197` Hive 分区谓词门禁死锁——Hive 表仅在角色无行级受限且 `dateField` 为首级分区键 `p1` 时允许从只读分区元数据取最大分区值，其余无分区边界 Hive 表一律安全返回 `unavailable` 且 `jdbcInvokeCount === 0`（F028-02）；③ 解耦 `SC-11` 避免反向阻塞于波次 4 未完工连接器，统一闭口层级与 §7 为 `SC-01–SC-11`（F028-03）；④ 对齐 `REQ-0171` 只读已发布激活态语义快照并更新代码行号锚点 `:2437-2479`（F028-04）；⑤ 按 `user-personas.md` 重写 4 画像 8 子面表；⑥ 写入波次 1 转绿准入硬门禁与锁仓自动滑入 `0.45` 纪律 |

## 闭口层级

- 层级：功能合同
- 本条承诺：调用方可见的 source 上，`lucy_freshness` 基于已激活语义快照返回一份策略结果：显式未配置、受同源 ACL 与 Row Policy 约束的业务日期水位已校验，或失败/不可用诚实可见；语义文件 mtime 只能出现在元数据字段，不能填进物理水位。
- 本条出口：SC-01–SC-11。纯函数与受控执行通道单测；`lint:spec-docs` 通过。
- 不在本条出口：全库 CDC、新统计表、WebUI 新鲜度页、把水位写进 `answer_verifiability.cutoff`、向外部响应透出实际执行 SQL、Eval 日跑断言（`0.45 REQ-030-025`）、镜像／上线。
- 上线关系：本条收口不表示可上线

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- Physical Freshness：中文主称「物理新鲜度」。业务数据本身的水位，不是语义文件的修改时间。
- Freshness Policy：中文主称「新鲜度策略」。某个 source 上声明的水位算法，或显式「未配置」。
- Business Date Watermark：中文主称「业务日期水位」。按声明的日期字段取最大值得到的截止观察。
- Unconfigured Freshness：中文主称「未配置新鲜度」。策略缺失或写明未配置。必须可见，不能伪装成已校验。

Forbidden:

- 把语义层文件 mtime、查询时刻、发布业务日写成业务截止期或物理水位。
- 把 `lucy_freshness` 调用成功写成「数据截止期已校验」。
- 在本条把 `answer_verifiability.cutoff.status` 改成已校验。

落位：本条术语属 **问数／可核对**相邻分区。实现前补术语标准条目。用户可见说明用中文主称。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/00-product-terminology-standard.md`
- `lucy-20261107-answer-verifiability-spec.md`

### What This Change Follows

- [ ] 本条不新增页面、路由或文案面。
- [ ] 工具结果里的说明句用中文，区分「语义文件时间」和「业务水位」。

### Exceptions (If Any)

- 无 WebUI。水位只出现在 `lucy_freshness` 工具结果。

### Follow-up Needed

- 把已校验水位投影进可核对块，以及在 `0.45` 独立安全评审后提供脱敏执行 SQL 可核对透出（对标 AtScale `get_outbound_queries`）：另立 `0.45` 增量 Spec，不在本条出口。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像 8 子面逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：`lucy_freshness`（`webui/server/proxy/mcp-proxy.ts:2437-2479`）固定返回 `mode: "metadata_only"` 与 `physicalDataUpdatedAt: null`，无法确认业务数据真实截止日；**报告面**：未触碰 Live Report 固定 URL 渲染路径 | **问数面**：配置策略后可查到经同源 ACL 与 Row Policy 过滤后的真实业务日期水位，未配置或不可用显式诚实返回、不误导；**报告面**：未触碰 Live Report 渲染路径 | P1·问数面 ↑／P1·报告面 ＝ | `SC-01`、`SC-04`、`SC-05`、`SC-07`；未改报告服务面 | — |
| P2 治理方 | **语义口径面**：缺少在 source overlay 中声明业务日期水位字段的标准契约；**权限授权面**：`access.yaml`／SQLite 角色与 Row Policy 配置模型未变 | **语义口径面**：可在 source overlay 顶层 `freshness` 声明 `business_date_max` 与已暴露日期维度，非法声明在零上游执行下明确报 `policy_invalid`；**权限授权面**：复用既有 Role ACL 与 Row Policy，无需重复配置权限 | P2·语义口径面 ↑／P2·权限授权面 ＝ | `SC-04`、`SC-06`、`SC-07`；未改 `webui/server/proxy/acl.ts` 授权配置模型 | — |
| P3 运维方 | **交付运维面**：无新增容器、依赖或部署步骤变更；**运行观察面**：物理水位与语义文件 mtime 易被外部调用方混读，且无独立超时与多引擎边界保护 | **交付运维面**：部署与升级步骤保持不变；**运行观察面**：`semanticLayerUpdatedAt` 与 `physicalDataUpdatedAt` 严格分字段、独立超时且对 Hive 分区表强制零全表扫描（无安全边界返 `unavailable`） | P3·交付运维面 ＝／P3·运行观察面 ↑ | `SC-02`、`SC-05`、`SC-11`；未改 `Dockerfile` 与 `deploy/` | — |
| P4 管理层 | **口径质量面**：问数结果无法提供经校验的数据源物理截止期真源；**业务结果面**：概览看板与对外审计报表页面未触碰 | **口径质量面**：关键业务表具备可声明、防伪造的业务日期水位真源，支撑 `0.45` 飞轮新鲜度判定；**业务结果面**：未触碰 WebUI 概览与审计统计页面路径 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-02`、`SC-04`、`SC-08`；未改 `webui/src/pages/` 任何页面 | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。未配置、Hive 无安全分区捷径或探测超时时均返回诚实状态，绝不阻断 `lucy_query` 正常问数 |
| 2 | 拒绝／门禁是否有同部署逃生？ | 是。策略非法仅标记该次水位结果为 `policy_invalid`，不影响既有查询；独立短超时防拖死数据面主路径 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。覆盖 `unconfigured`、`policy_invalid`、`unavailable`（含行权限无可见行、Hive 禁止全表扫）与合法 `checked` |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。纯工具合同、方言构建单测与当前已 `verified` 引擎夹具即可独立验证闭口，不反向挂起于未完工外部连接 |

## 1. 背景与取证

P0-4 已落地的成功查数块把截止期固定为 `not_checked`。现网 `lucy_freshness` 只报告语义文件 mtime，`physicalDataUpdatedAt` 恒为 null，说明句承认物理水位不可用。缺的是一份可声明的策略：未配置必须看得出来，配置了就必须按声明的字段与调用方权限取水位，失败或不可安全执行时不得编造时间。

| # | 事实 | 证据 |
|---|---|---|
| E1 | `lucyFreshness` 在目录可见后只 `stat` overlay 与 schema 文件，成功体 `mode:"metadata_only"`，`physicalDataUpdatedAt:null` | `webui/server/proxy/mcp-proxy.ts` `lucyFreshness`（`:2437-2479`，2026-12-06 复核） |
| E2 | 目录中找不到的 source 返回 `status:"forbidden_or_unknown"` 且 `freshness:null`，不读文件 | 同函数 `:2445-2452` |
| E3 | P0-4 成功块 `cutoff.status` 唯一合法值是 `not_checked`；O2＝A 禁止本阶段接入探测 | [可核对 Spec](lucy-20261107-answer-verifiability-spec.md) §5.1.2、O2 |

## 2. 目标

1. 每个可见 source 都有新鲜度策略结果，缺失声明与「未配置」一样可见。
2. 唯一能产生物理水位的本版算法是业务日期水位：在调用方生效 ACL 与 Row Policy 范围内对声明的日期字段取最大值。
3. 语义文件 mtime 继续可报告，但与物理水位分字段，禁止互相填入。
4. 查询失败、无可见行、字段不合法或触发大表分区门禁限制时返回失败/不可用可见，水位为空。
5. 不改 P0-4 可核对块，不改 KTX 上游源码。

## 3. 非目标

| 不做 | 原因 |
|---|---|
| CDC、binlog、实时湖仓 | REQ 明文不做 |
| 新的新鲜度表或定时全库扫描 | 按调用读取声明范围内的单点水位 |
| WebUI 页面 | 本条是工具合同 |
| 改 `answer_verifiability.cutoff` 或透出外部执行 SQL | P0-4 O2＝A 已冻结；跨方言 SQL 脱敏透出归 `0.45` |
| 用 mtime 充当水位 | 这是本条要关掉的缺口 |
| 第二套 MCP 工具 | 仍走 `lucy_freshness` |

## 4. 设计决策

| 编号 | 决策 | 状态 |
|---|---|---|
| **D1** | 无声明，或声明 `policy: unconfigured`，结果都是未配置：`physicalDataUpdatedAt` 与 `asOf` 为 null。说明句不得暗示已校验 | **冻结** |
| **D2** | `semanticLayerUpdatedAt` 只表示已激活语义快照的元数据时间。禁止把它、`Date.now()`、发布业务日写入 `physicalDataUpdatedAt` 或 `asOf` | **冻结** |
| **D3** | 调用方目录中不存在的 source 保持 `forbidden_or_unknown` + `freshness:null`。不得为不可见 source 读取文件或打业务库 | **冻结** |
| **D4** | 本版唯一可校验算法是 `business_date_max`。其他 policy 名 → `policy_invalid`，不打业务库 | **冻结** |
| **D5** | `status:"checked"` 必须同时带 `asOf`、`checkedAt`、`basis:"business_date_max"`、`dateField`。`physicalDataUpdatedAt` 等于 `asOf`。`checkedAt` 是观察时刻，不是业务截止日 | **冻结** |
| **D6** | 聚合失败、超时、最大值为空或因分区安全门禁不可执行 → `status:"unavailable"`，水位字段为 null，不编造时间 | **冻结** |
| **D7** | `dateField` 必须是该 source 已暴露（未被字段暴露裁剪排除）的日期或日期时间维度。否则 `policy_invalid`，零上游执行 | **冻结** |
| **D8** | 即使本工具返回 `checked`，`answer_verifiability.cutoff.status` 仍必须是 `not_checked` | **冻结** |
| **D9** | 不建表、不做 CDC、不改页面；在 `REQ-0171` 三进程隔离下，`readDeclaredPolicy` 仅读取当前数据面已激活的发布态语义层快照（严禁热读控制面未发布草稿） | **冻结（v0.3 对齐 0171）** |
| **D10** | **受控执行通道、同源 Row Policy 注入与多引擎/Hive 安全边界**：① **KTX 连接**：不依赖 overlay 预先手写 `max` measure，由 Proxy 经共享 Policy Runtime 解析当前身份对该 source 的生效 Row Policy（`forced_filters` DNF 谓词），生成参数受控的单表只读聚合 `SELECT MAX(<quotedCol>) AS max_val FROM <qualifiedTable> [WHERE <compiledRowPolicyDnf>]` 经内部受控只读通道（独立短超时，默认 5s）执行；标识符引用按引擎方言严格转义（MySQL `` ` `` / PG & SQLite & DuckDB & ClickHouse `"` / SQL Server `[]`）；若该角色启用了 Row Policy 但当前连接驱动尚未通过 `row-policy-capability` `proven` 认证，直接 fail-closed 返回 `unavailable`（零上游执行）；② **Hive 连接防死锁特化（对齐 `REQ-0197` D5）**：严禁对 Hive 分区表发起无 `p1` 边界的全表 `SELECT MAX(...)` 扫描！当目标为 Hive 分区表时，**仅当**当前角色对该表无行策略限制（unrestricted）且 `dateField` 恰好等于首级分区键 `p1` 时，允许通过受管 HS2 Worker 只读获取分区名列表计算最大 `p1` 值；其余任何含行策略限制、`dateField != p1`、`unpartitioned` 大表或 `partitionStatus == unknown` 的 Hive 场景，一律零全表扫描安全返回 `status: "unavailable"`（`jdbcInvokeCount === 0`） | **修订（v0.3-draft）** |
| **D11** | **面向 0.45 飞轮的非破坏性响应确定性**：`freshness` 响应对象保持纯 JSON 确定性结构，便于 `0.45 P1-1` Certified Query 与 `0.50 P2-2` 确定性缓存在未来按 `(asOf, semanticLayerUpdatedAt)` 校验新鲜度；本条不在 `0.40` 新增任何缓存或审计表物理列 | **修订（v0.3-draft）** |
| **O1** | 策略声明落点：source overlay 顶层 `freshness`（不设 connection 级默认） | **已闭合（2026-11-13）＝建议包 F** |
| **O2** | 水位聚合：服务端内部受控单列 `max`，强制复用同源 ACL 与 Row Policy；不新增 MCP | **已闭合（2026-11-13）＝建议包 F** |
| **O3** | 水位缓存：本版不缓存，每次实时读取 | **已闭合（2026-11-13）＝建议包 F** |

> **开放决策与排期守卫**：O1–O3 已闭合（R3），但在 ① 波次 1 四条底座测试台全绿、② R2-F 终稿确权、③ R4 开发授权 全部满足之前不得修改运行代码。

### 4.1 裁定（已闭合：建议包 F，2026-11-13）

委托人 2026-11-13 会话批准整包采纳建议包 F。决策纸见 [2026-11-13-p0-b-o1-o3-decision-package.md](../reviews/2026-11-13-p0-b-o1-o3-decision-package.md)。

| 项 | 建议 |
|---|---|
| O1 | 声明写在该 source 的 overlay 顶层 `freshness`。本版不设 connection 级默认；缺键即未配置。manifest 里出现 `freshness` 视为声明位置错误，按 `policy_invalid`，不打业务库 |
| O2 | 服务端内部聚合，固定形状为该字段的 `max`，强制复用该 source 的 ACL 与行权限。不新增 MCP 工具，不由模型拼 SQL。超时与用户 `lucy_query` 分开计 |
| O3 | 本版不缓存。每次 `lucy_freshness` 按策略实时读取；缓存留到后续版本 |

## 5. 结果形状（Normative）

目录不可见：

```text
{ sourceName, connectionId, status: "forbidden_or_unknown", freshness: null }
```

目录可见时，外层含连接与源定位信息，水位只出现在 `freshness`：

```text
freshness: {
  mode: "policy",
  policy: "unconfigured" | "business_date_max" | "policy_invalid",
  status: "unconfigured" | "checked" | "unavailable" | "policy_invalid",
  semanticLayerUpdatedAt: string | null,
  physicalDataUpdatedAt: string | null,
  asOf: string | null,
  checkedAt: string | null,
  basis: "business_date_max" | null,
  dateField: string | null,
  note: string
}
```

固定说明句：

- 未配置：`物理新鲜度未配置，不能当作业务截止期。`
- 已校验：说明句必须含「业务日期水位」，并点名字段名。
- 不可用：`物理新鲜度暂时不可用。`
- 策略非法：`新鲜度策略无效，未读取业务数据。`

`mode:"metadata_only"` 退出成功路径。旧客户端若把 `semanticLayerUpdatedAt` 当成业务截止期，属于调用方误读；本工具的说明句不得鼓励这种读法。

## 6. 核心流程（伪代码）

```text
lucyFreshness(identity, connectionId, sourceName):
  snap := currentActivatedPolicyAndSemanticSnapshot()             # D9 对齐 REQ-0171
  source := visibleCatalog(snap, identity).find(connectionId, sourceName)
  if source is missing:
    return forbidden_or_unknown                                   # D3；不读文件，不打业务库

  metaTime := activatedSemanticMtime(snap, source)                # 只进入 semanticLayerUpdatedAt
  policy := readDeclaredOverlayPolicy(snap, source)               # O1：仅读已激活 overlay 顶层 freshness
  if hasManifestFreshnessKey(snap, source):
    return freshness(status=policy_invalid, physical=null, semanticLayerUpdatedAt=metaTime)

  if policy is missing or policy.id == "unconfigured":
    return freshness(status=unconfigured, physical=null, asOf=null,
                     semanticLayerUpdatedAt=metaTime)             # D1 D2

  if policy.id != "business_date_max" or not exposedDateDimension(snap, source, policy.dateField):
    return freshness(status=policy_invalid, physical=null,
                     semanticLayerUpdatedAt=metaTime)             # D4 D7；零上游

  rowPolicy := resolveEffectiveRowPolicy(snap, identity, source)  # O2 同源行策略
  if rowPolicy.hasPolicy and not isRowPolicyCapabilityProven(source.driver):
    return freshness(status=unavailable, physical=null, semanticLayerUpdatedAt=metaTime)

  # Hive 特化防死锁分支（D10-②：严禁触发无分区谓词全表扫描）
  if source.origin == "hive":
    if not rowPolicy.hasPolicy and source.partitionStatus == "partitioned" and source.partitionKeys[0].name == policy.dateField:
      maxPart := readHivePartitionMetadataMax(source.connectionId, source.physicalTable, timeout=5s)
      if maxPart.ok and maxPart.value != null:
        return freshness(status=checked, asOf=maxPart.value, physicalDataUpdatedAt=maxPart.value,
                         checkedAt=now(), basis="business_date_max", dateField=policy.dateField,
                         semanticLayerUpdatedAt=metaTime)
    return freshness(status=unavailable, physical=null, semanticLayerUpdatedAt=metaTime) # JDBC 扫描次数 = 0

  # KTX 受控单列 MAX 分支（D10-①：注入同源 forced_filters DNF）
  sql := buildDialectMaxDateSql(source.driver, source.physicalTable, policy.dateField, rowPolicy.compiledDnf)
  result := runInternalReadonlyMaxProbe(source.connectionId, sql, timeout=5s)
  if result.failed or result.max is null:
    return freshness(status=unavailable, physical=null, semanticLayerUpdatedAt=metaTime) # D6

  return freshness(status=checked, asOf=result.max,
                   physicalDataUpdatedAt=result.max,
                   checkedAt=now(), basis="business_date_max",
                   dateField=policy.dateField,
                   semanticLayerUpdatedAt=metaTime)               # D5

# 本函数不写 answer_verifiability。P0-4 装配器继续固定 not_checked（D8）
```

## 7. 验收（SC-01–SC-11）

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | 无声明与 `unconfigured` 都返回未配置，水位字段为 null，说明句为固定未配置文案 | 单测 |
| SC-02 | 语义文件 mtime 只出现在 `semanticLayerUpdatedAt`；注入一个很新的 mtime 后 `physicalDataUpdatedAt` 仍为 null | 单测 |
| SC-03 | 目录不可见的 source 返回 `forbidden_or_unknown`，且不读取该 source 的文件、不打业务库 | 单测 |
| SC-04 | `business_date_max` 在最大值存在时返回 `checked`，`asOf` 等于该最大值，`physicalDataUpdatedAt` 等于 `asOf`，`basis` 与 `dateField` 齐全 | 单测 |
| SC-05 | 聚合失败、独立超时（5s）或最大值为空 → `unavailable`，水位为 null | 单测 |
| SC-06 | 未知 policy、manifest 误写 `freshness`、或日期字段不是已暴露的日期维度（含被字段暴露排除） → `policy_invalid`，零上游 | 单测 |
| SC-07 | 同源 Row Policy `forced_filters` 被注入 `MAX` 查询：当行权限过滤后可见行为空或仅能看见较早日期时，严格返回 `unavailable` 或受限范围内的最大日期，绝不越权泄露全局最大日期 | 单测 |
| SC-08 | 同一次进程里 freshness 已是 `checked` 时，成功 `lucy_query` 的 `answer_verifiability.cutoff.status` 仍是 `not_checked` | 单测 |
| SC-09 | 成功路径不再返回 `mode:"metadata_only"` | 单测 |
| SC-10 | `lint:spec-docs` 对本 Spec／Plan 退出码 0 | 门禁 |
| SC-11 | 方言 SQL 生成器与 Hive 安全边界单测（零外部未完工连接器阻塞）：① 覆盖 MySQL / PG / SQLite / ClickHouse / DuckDB / SQL Server 标识符安全引用与 `forced_filters` 拼接；② 验证 Hive 表在含行策略、`dateField != p1` 或 `unknown` 状态下零 HS2 表扫描（`jdbcInvokeCount === 0`）并返回 `unavailable`，仅在无行策略且 `dateField == p1` 时从分区元数据读取最大水位 | 单测 |

全部 SC **未执行**。本条收口不表示可上线。**本版不是 R2-F，不是 R4；波次 1 绿灯、R2-F 确权与 R4 授权前不可实现或闭口。**

## 8. 风险

| 风险 | 缓解 |
|---|---|
| 实现时顺手改 P0-4 cutoff | D8／SC-08；本条授权文本写明不改 |
| 绕过 KTX 拼 `MAX` 时漏掉行策略导致越权泄露最新业务日期 | D10-①／SC-07 强制注入同源 `forced_filters` DNF，未获 `proven` 驱动直接 fail-closed |
| Hive 大表 `MAX` 与分区谓词门禁死锁或触发全表扫描 | D10-②／SC-11 严禁全表扫 Hive，仅放行无行策略 `p1` 分区元数据读取，其余一律返 `unavailable` |
| 非核心增量抢占 0.40 波次 1 带宽或反向被波次 4 阻塞 | 设立波次 1 转绿准入门禁；`SC-11` 采用纯函数/夹具解耦；锁仓未完自动滑入 `0.45` |

## 9. 关联

- 清单：P0-B；强化 P0-4（`REQ-030-022`），但不在本版改写 P0-4 v0.4 合同；外部脱敏执行 SQL 透出留归 `0.45`
- Plan：[`docs/plans/lucy-20261109-physical-freshness-contract-plan.md`](../plans/lucy-20261109-physical-freshness-contract-plan.md)
- 演进路线图：[`docs/roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md`](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本条只改 `lucy_freshness` 的结果合同。
- 不改变：页面、路由、页头动作、空态、错误态、确认面、用户可见 WebUI 文案。
