# 配置助手 C1b：语义发布 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置助手 C1b：语义发布 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.3 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 架构对齐 | MCP §5.3 · MCP ADR-01 · MCP ADR-04 · AUTH-06 · AUTH-08 · AUTH-09 · 治理面 §3.1 · AR-02 · AR-05 |
| 原 S2 文档授权 | 2026-12-25 v0.45.0 Batch 3 S2 终稿确权（纯文档定版；不发运行开发授权，不实施、不执行 UAT） |
| 评估补遗 | [2026-12-27 收口前评估](../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) · 本次仅修订设计与验收口径，保留历史阶段与证据，不新增运行授权 |
| 撰写日期 | 2026-12-03（定版 2026-12-25） |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [产品线 Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[L25-16 §3.3 W-B](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md)；L25-11 语义批量；[REQ-0251 v0.2 S2](lucy-20261212-ops-duty-separation-spec.md)；[REQ-0252 v1.0 S5](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)；[REQ-0262 v0.4 S5](lucy-20261212-system-contracts-decodenaming-spec.md) |
| 适用范围 | `lucy_ops_semantic_publish`（canonical 规范名 `gov_semantic_publish`，双轨别名按 `REQ-0252`）；S3 阻塞显式保留 |
| 输出位置 | docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | **S4.2** |
| 状态 | S4.2｜v0.3。开发授权已获得，[终审](../reviews/2026-12-25-req0176-s2-independent-review.md)。双名发布与[前台复验](../qa/uat/suites/ops-config-assistant-semantic-publish/runs/2026-12-27-owner/report.md)已完成，整套 FAIL，CASP-12 索引失败后手动同步未结清原操作 |
| 前置复核 | [2026-12-27 五组隔离验证](../reviews/2026-12-27-req0176-publish-prerequisites.md)。[§3 开发前置复核通过](../reviews/2026-12-27-req0176-publish-service-review.md)，双名发布已集成 |
| 关联需求 | [REQ-0176](../backlog/entries/REQ-0176-ops-config-assistant-semantic-publish.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md) |
| 产品线 | [REQ-0182 Program](lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 历史别名 | 承接归档 [REQ-030-004](../backlog/archive.md)（运维控制面 W-B）意图 |
| 测试台 | [UAT-SUITE-OPS-CA-SEMANTIC-PUBLISH](../qa/uat/suites/ops-config-assistant-semantic-publish/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：配置助手经 MCP 执行语义资产批量发布／索引（整批阻断），审计与批次交接符合 D8。
- 本条出口：SC-01–SC-10（原义保留）及本轮 SC-11–SC-14；已获开发授权，仍须满足技术前置后方可开发与验收。
- 不在本条出口：单表 `source_import`（已有）；Wiki；角色／Token；在阻塞未解时开工。
- 上线关系：本条收口不表示可上线。前置未满足时不得开工或宣称交付。

## 1. 工具合同

| 工具 | 合同 |
|---|---|
| `gov_semantic_publish`（兼容 `lucy_ops_semantic_publish`） | 等价 Catalog＋发布工作台；`asset_kinds` 含 `publish`／语义发布域（与 L25-16 登记表对齐）；**整批阻断**；执行集＝完整已确认影响集；控制面不外层抢发布锁 |
| 批次 | D8＝(b) 显式批次交接：建批与消费分授权、分审计；禁止伪装 actor |
| 预览提交 | `planDigest` CAS；缺失／不匹配拒绝 |

## 2. 与 W-A 边界

- `lucy_ops_source_import` 保持独立；本条不把它改造成发布。
- 问数在发布后装载新口径的行为引用既有发布／reload 合同（如 REQ-0148），本条负责 MCP 包装与授权。

## 3. 开发前置（Normative）

同时满足前 **不得** 进入实现：

1. 复用 [L25-11 现行已关闭功能合同](lucy-20261020-v2p5-semantic-batch-operations-spec.md) 的 FC-01–FC-32；其 G30 已收口为「校验只产报告，不产可发布计划」，**不打开 W-B**。旧审阅退回不是现值，不能据此重开已关闭的 L25-11；须另证明本 MCP 消费路径具备合法 staged 批次与计划，禁止从 check 报告虚构 `validationId`；
2. W-B 与 G31 及其发布消费边界仍按 L25-16 现行定义逐项提交关闭证据；L25-11 的 G30 收口不代替该检查，也不自动解锁 W-B；
3. D8 合同在发布消费路径可测；  
4. 本条终稿确权＋委托人开发授权。

前置未满足时：允许文档评审与依赖跟踪；**禁止**实现与「即将交付」叙事。

## 4. 成功标准（前置满足后）

| ID | 合同 |
|---|---|
| SC-01 | 授权助手可见且仅见已授发布工具；无 grant 拒绝 |
| SC-02 | 预览产出 plan／digest；提交整批成功或整批失败，无半发布 |
| SC-03 | D8：Agent 消费须独立授权；审计可分建批／消费 |
| SC-04 | 伪装 actor／错 instance 拒绝 |
| SC-05 | 发布锁不由控制面外层重复获取导致自死锁 |
| SC-06 | 审计非伪造 `ui_admin`（G15／W-B 归因） |
| SC-07 | 越权连接／未授权批次拒绝、无业务提升 |
| SC-08 | 发布后既有问数 Token 按合同可见新口径或诚实失败 |
| SC-09 | Admin 高危：签发本写权 Token |
| SC-10 | 不宣称完整配置助手；C1a 等他波独立 |

## 5. 核心流程（伪代码）

```text
grant 匹配 publish 域 → tools/list
预览 planDigest／影响集 → commit 整批阻断
D8：建批与消费分授权、分审计
发布后问数装载：对照既有 reload 合同
```

**伪代码豁免（复用段）：** 语义发布 preview→commit 的 plan／digest 复核、持久化、运行确认（含 `committed` 审计与幂等终态）及失败／重启恢复顺序，语义不变地复用 [L25-16 §4.1 preview→commit](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板)、[§6 核心流程](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#6-核心流程伪代码) 与 W-B 消费规则，以及 REQ-0148、D8 批次交接；本条不重写整批算法。写权转换与恢复围栏（若同波签发发布写权）以 [REQ-0161 §5.2](lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则)／[§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为准。

## 6. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：发布后装载依现网。报告面：未触碰 | 问数面：SC-08 保护。报告面：不变 | 问数面 ＝；报告面 ＝ | SC-08 | WebUI 发布路径（前置满足后仍可用） |
| P2 治理方 | 语义口径面：WebUI 发布工作台。权限授权面：发发布写权 | 语义口径面：授权后可纯 MCP 整批发布。权限授权面：Admin 发权不变 | 语义口径面 ↑；权限授权面 ＝ | SC-02、SC-09 | WebUI 发布工作台（交互合同豁免回归） |
| P3 运维方 | 交付／升级／恢复路径：本波不改交付契约。运行观察面：批次审计一般 | 交付／升级／恢复路径不变（＝）。运行观察面：批次与 MCP 来源可区分 | 交付路径 ＝；运行观察面 ↑ | SC-03、SC-06 | WebUI 发布运维路径保留 |
| P4 管理层 | 口径质量面：不变 | 不变 | 口径质量面 ＝ | 不改语义批次口径定义链（Catalog／发布工作台托管口径，非报表聚合出口） | — |

## 7. 导航 IA

不增删导航。不触发 IA 独立确认。

## 交互合同

- 路由：/admin/roles/new、/publish/workbench、/admin/accounts、/publish/history
- 基准页：/admin/agents
- 一件事：将一个已核对的语义批次交给指定助手发布并核实来源
- 状态：首访：显示原页面与交接控件；空：不适用：仅核对已有合法批次的交接增量；加载：不适用：复用原页面加载，不引入独立加载过程；错误：不适用：复用原有预演错误和重试，新增标识校验就地提示；0 条：不适用：原发布记录空结果保持不变；成功：记录可查且可复问；部分：不适用：整批提交不允许部分成交
- 主动作：各表单沿用唯一 primary，工作台交接只读，不做自动授权或自动签发
- 决定信息：核对批次及摘要、全量连接、受托助手、有效期和发布来源，问数可用性单独确认
- 术语：已登记的发布工作台、授权角色、配置助手、连接和发布记录
- 台账：无新台账
- 状态维度：受理、索引与问数装载逐项核对，同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles/new｜首访｜选定单一发布连接｜245 ms 进入新建表单
- E2｜/admin/roles/new｜成功｜选定单一发布连接｜核对发布连接 112 ms，确认 220 ms
- E3｜/admin/roles/new｜主动作｜选定单一发布连接｜由所有者预演及确认授权
- E4｜/admin/roles/new｜决定信息｜选定单一发布连接｜清空业务工具，仅保留 sqlite-demo 发布范围
- E5｜/publish/workbench｜首访｜完整批次交接｜172 ms 进入批次面板
- E6｜/publish/workbench｜成功｜完整批次交接｜31 ms 展开交接信息，无额外 API
- E7｜/publish/workbench｜主动作｜完整批次交接｜建批人核对交接标识
- E8｜/publish/workbench｜决定信息｜完整批次交接｜页面交接键与建批校验结果、完整连接清单相等
- E9｜/admin/accounts｜首访｜指定范围及有效期｜875 ms 到当前版本
- E10｜/admin/accounts｜成功｜指定范围及有效期｜120 ms 预演，109 ms 生效，后续撤回 109 ms
- E11｜/admin/accounts｜主动作｜指定范围及有效期｜只填计划号时就地提示且不能预演，补全后出现确认
- E12｜/admin/accounts｜决定信息｜指定范围及有效期｜确认框显示完整交接标识。仅另行指定的助手获得本次委托
- E13｜/publish/history｜首访｜按助手发布筛选｜99 ms 到发布记录
- E14｜/publish/history｜成功｜按助手发布筛选｜选择助手发布后 337 ms 在表中读到记录
- E15｜/publish/history｜主动作｜按助手发布筛选｜触发方式提交 mcp_publish 过滤
- E16｜/publish/history｜决定信息｜按助手发布筛选｜表格与同条件导出的 CSV 均显示助手发布

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 8. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（语义发布、配置助手、批次沿用既有术语；工具 ID、planDigest 做翻译防御）。


## 9. v0.45.0／P1-A 文档优化合同

### 9.1 四类核心用户与 Before／After

依据 [MCP 总纲 v0.10-draft §1.3–1.5／§3](../design/design-2026-12-11-mcp-capability-architecture-spec.md)。仅补齐一次业务规则变更的发布消费闭环，不把本条扩为自动建模、独立 reindex 或全量 OPS。

| 核心用户／场景 | Before：原设计差集 | After：可核对的承诺 |
|---|---|---|
| 数据部门 Ops 王五；OPS-02、STORY-03 | 原文把 L25-11 旧退回当当前阻塞，且只列发布工具步骤 | 读取现行依赖事实；针对一次变更列资产、责任、计划来源、持久终态、生效与复验，SC-11／12 |
| Explorer 赵六；EXP-03／04、STORY-02／07 | 文件落盘与新口径采用容易混成成功 | 原合法身份查到合同确认的新口径，或得到诚实失败与同入口重试；不以旧数冒充新口径，SC-13 |
| 系统运维李四；STORY-01／06 | 为排发布故障可能被要求取得业务写权 | 获授技术状态可定位持久化／索引／装载阶段，业务正文与高危动作仍分授；不新增宿主机操作，SC-12／14 |
| CIO 张三；CIO-03、STORY-04 | 建批／消费与高危发权责任容易被“助手”概念覆盖 | 所有者明确授发布范围；建批与消费独立归因，权限无拼接；SC-11／14 |

### 9.2 依赖现值与维护闭环

[L25-11 头部及 G30](lucy-20261020-v2p5-semantic-batch-operations-spec.md)现值为已关闭，出口 FC-01–FC-32；校验只产报告、不产可发布计划，且不打开 W-B。本条不恢复旧退回结论，不重开其已关闭功能。W-B、G31 与 D8 的合法消费证据和本条终稿／开发授权仍须独立齐备；G31 的具体结论以 L25-16 现行条目核对，不由本稿宣布已关闭。`check`／校验报告永远不是 staged plan，本条不自动新增“从报告造发布批次”的能力。

| 本次维护事实 | 责任人／权威依据 | 成功与失败的可核对结果 |
|---|---|---|
| 需要改什么 | 王五确认业务问题与必要语义／规程／验证题；业务责任人确认含义 | 只列实际关联资产与待确认项；影响未明时如实披露，不承诺自动找全全部依赖 |
| 发布什么 | 已合法创建的 staged 批次及完整确认影响集；D8 分授权消费 | 计划绑定 instance、batch、actor／consumer、完整影响集与内容／前像摘要；缺失／陈旧要求重新建立合法计划 |
| 谁能提交 | 服务端最新完整 grant 与 Owner 管理的高危授权；不以站点标签代替 Agent 权限 | 每目标完整 grant，建批者不能冒充消费者；授权不足无业务写入并给原合法入口下一步 |
| 哪一步已完成 | 既有发布协调器的持久终态、索引／装载确认 | 保存、发布、运行确认分列；整批失败沿既有回滚／待恢复合同，不假报已采用 |
| 如何验修复 | 原获授问数身份及独立参考结果，系统运维只承担获授技术诊断 | 新规则题与无关题分别核对；原权限边界和原查询主路径仍可用 |

```text
verify current L25-11/W-B/G31/D8 prerequisites and independent authorization
load staged batch/instance and complete confirmed plan; never convert check report to plan
preview: validate producer/consumer grants separately -> bind planDigest and before-image
commit under existing coordinator: re-read authority/plan/batch -> reject stale or forbidden
publish complete confirmed set without outer duplicate lock -> persist final/runtime outcome
if unconfirmed: report truthful pending/recovery; do not claim new caliber is adopted
recover/replay under existing idempotency -> verify original authorized query plus independent oracle
```

### 9.3 SC 增量与后续验证设计（本次不执行）

| ID | 可打假的判据 |
|---|---|
| SC-11 | L25-11 现行关闭证据不被改回退回；check 报告、伪造 validationId、错 instance／消费者与缺失 staged 计划均不能执行发布；合法批次经独立授权与 D8 交接能完成预演／提交 |
| SC-12 | 单次规则修改有完整资产／责任／预演／生效回执；在真实进程分别注入写入、索引、运行确认与回执丢失故障，阶段诚实披露、沿既有整批恢复合同处理，无半发布成功或重复提交效果 |
| SC-13 | 原身份纯 MCP 在发布确认后核对新规则及独立参考值；受影响暂不可用时有同入口恢复，恢复后原请求成交；无关合法问题同窗可用；维护人工步骤与确认点实记，不把 API 成功当答案正确 |
| SC-14 | 仅系统运维身份不能发布或读未授业务正文；明确获授发布的兼岗／Explorer 身份合法成交；跨 grant 拼接、提交前撤权拒绝且无业务提升；高危发权仍走所有者既有 WebUI |

最低充分档 **lean**，复用已有卷；专属小批量两表、一个业务规则改动、合法 staged 批次与独立消费者，既有卷不清空。水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续先 Day-0 计划负控／整批正控／失败恢复，再补全部 SC。现有范围为纯 MCP，默认不强制浏览器；若扩大用户可见 WebUI 先修合同与前台计时。发布 MCP 前置未齐不实现；本次不启动夹具、不执行 UAT，测试台保持 NOT RUN，已有合法治理入口继续保留。

## 10. `main @ 2a8feae9` 代码基线校准与上游 S2 对齐

1. **控制面现状与禁止提前占位**：`webui/server/ops/control-plane.ts` 该历史基线注册 15 个 `lucy_ops_*` 工具（`connection_tables`、`source_import`、5 个 `concept_*`、7 个只读探针与 `diagnose`），`lucy_ops_semantic_publish` 尚未注册；在 §3 全部 S3 前置关闭并获独立开发授权前，禁止在 `control-plane.ts` 做关闭态／feature-flag 占位注册。
2. **锁顺序与跨异步防自死锁锚点**：`webui/server/publish-coordinator.ts` 持有单一发布锁（`PUBLISH_COORDINATOR_LOCK_REL = ".ktx-ui/semantic-publish.lock"`），提供可重入的 `withPublishCoordinator`（异步上下文 `AsyncLocalStorage`）及跨异步重建索引的 `acquirePublishCoordinatorLock` / `releasePublishCoordinatorLock`；`webui/server/ops/ops-locks.ts` 固化控制面写锁顺序（`withKtxYamlWriteLock → withDisplayWriteBarrier → withPublishCoordinator`）并将 `PublishCoordinatorBusyError` 映射为 `ops_publish_window_busy`。按 SC-05，`gov_semantic_publish` / `lucy_ops_semantic_publish` 必须直接复用既有发布协调器入口，不得在调用批量发布服务前额外预抢外层锁、不得在 `AsyncLocalStorage` 链外重复调用 `acquirePublishCoordinatorLock`，且 D8 交接／故障恢复路径严禁逆序申请 `KtxYamlWriteLock` 或 `DisplayWriteBarrier`。
3. **上游合同对齐**：
   - **`REQ-0251` v0.2 S2（职责分离）**：发布者身份、建批者归因与 `duty_policy.digest` 绑定，且 `duty_policy.digest` 须在**执行提交时刻**二次复核（防止 stage→publish 窗口撤权逃逸）；系统运维探针角色不得跨面获得语义发布写权。
   - **`REQ-0252` v1.0 S5（双轨命名）**：`ToolRegistry` 下注册 canonical 名 `gov_semantic_publish`，并保留 `lucy_ops_semantic_publish` 为稳定 legacy 别名；两别名强制共享同一幂等键、D8 批次状态、锁包裹与鉴权内核，防止切换别名绕过整批阻断或引发双发。
   - **`REQ-0262` v0.4 S5（去代号，P2 后置）**：工具描述与对外反馈文案（含 `ops_publish_window_busy` 提示）统一使用领域中性表述（`"MCP 网关"` / `"服务端"`），不泄露内部项目代号或波次编号。
4. **S2 定稿与 S3 前置严格隔离**：本 Spec 完成 S2 终稿确权仅锁定功能与验收合同，**绝不**豁免 §3 的四项 S3 开工前置（L25-11 已关闭且 G30 只产校验报告不打开 W-B；合法 staged 计划、W-B/G31/D8 消费证据及委托人独立 S3 开发授权均须齐备后方可施工）。

## 11. 2026-12-27 评估补遗 · 一次业务口径修订（F07–F10）

1. **定位**　由数据治理人员取得业务责任人确认的口径、期间与独立期望，记录原问数身份的原题及无关对照。只列本次需改的语义、Wiki、指标和各自负责人。关联不明时标为待确认，不能自动断言全部依赖均已找到。
2. **交接**　语义整批只包含获准发布的语义资产。Wiki 按 0175 独立维护，指标按 0253 及当时可用的指标清单入口处理，各自持有版本、确认和回执。未取得 §3 合法批次、W-B/G31 证据、D8 消费授权及开发授权前，保留有权人员在 `/publish/workbench` 的既有路径，不开放发布 MCP。
3. **提交**　消费前和提交临界区核对建批人、受托消费者、实例、全部前像与影响集、发布授权及 §10 的 0251 策略摘要。缺少可核验策略或发生变更时不提交，指明须重建计划或重新授权。校验报告不能转换为计划，旧名与规范名不得重复发布。
4. **退出**　分别报告资产保存、语义发布、索引与执行层采用、原题复验。部分完成时标明仍在使用的已知口径，未知则待核验。按 `/publish/history` 或既有操作回执查回原批次，只续办未完成项。不得承诺跨 Wiki、指标和语义的全局回滚。SC-11–14 需证明原题、无关题、未授范围与恢复后同入口可用。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.3 | 2026-12-25 | v0.45.0 Batch 3 终稿确权（S2）：补充 `架构对齐` 头、`main @ 2a8feae9` 锁与控制面基线校准，吸收独立对抗评审 Minor 意见（跨异步锁边界、双轨别名强同源、执行期 `duty_policy.digest` 复核、禁止 S3 前占位注册），对齐 `REQ-0251`/`REQ-0252`/`REQ-0262` S2；独立评审 `PASS WITH MINOR`（零 Major）；S3 前置显式保留 |
| v0.2-draft | 2026-12-12 | v0.45.0／P1-A：按总纲 v0.4 优化职责、Before／After、精确授权及主路径／恢复验收设计；仅文档授权，阶段 S0、UAT BLOCKED，不实施、不执行 UAT |
| v0.1-draft | 2026-12-03 | 初稿；显式阻塞；暂不开发 |
