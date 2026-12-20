# MCP 工具授权门禁与参数校验顺序一致性 Spec

> 2026-12-12 架构对齐（REQ-0258）：共同入口为[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)；通用授权规则为[权限与授权总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) AUTH-01–12。原MCP职责正文已迁至权限总纲§3，MCP旧锚点保留跳转。本附记只补上位映射，不改变本Spec阶段、实施范围、批准状态或验收。

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（窄范围事故修复） |
| 架构对齐 | MCP §6.3 · MCP ADR-03 · AUTH-06 · AUTH-12 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 稳定 ID | REQ-0200 |
| 版本 | v1.0 |
| 日期 | 2026-12-19 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（2026-12-19 委托人批准 S5 结项）；Wave 1 实现（`68e209a6` / `4716b9f3`）及 Wave 4 隔离 Docker arm64 实机 HTTP E2E 全通；≠ 可上线；≠ 发布取证 |
| 目标版本 | v0.44.0（计划标签） |
| 本次优化计划版本 | v0.44.0 |
| 本次优化批次 | P0 |
| 台账号 | 无 |
| 授权边界 | 2026-12-18 委托人批准定稿并依次推进 Wave 1–4 落地至 S5；2026-12-19 委托人确认 Wave 4 UAT 证据并批准 S5 收口（详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)）；`VERSION` 维持 `0.43.0`，不构成发版放行 |
| 需求正文 | [REQ-0200](../backlog/entries/REQ-0200-mcp-tool-auth-guard-order-consistency.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-mcp-tool-auth-guard-order-consistency-plan.md) |
| 测试台 | [UAT-SUITE-MCP-TOOL-AUTH-GUARD-ORDER](../qa/uat/suites/mcp-tool-auth-guard-order/suite.md)（PASS；详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)） |
| 上位设计 | [MCP 能力体系总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [单一工具注册表 REQ-0252](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [排序别名与错误信封 REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) · [明细索引引导 REQ-0212](lucy-20261218-detail-query-sync-index-guidance-spec.md) · [升级重启明细自检 REQ-0286](lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) |
| 测试登记 | 已登记于 `docs/qa/uat/INDEX.md`、`suite-faces.json` 与 `e2e-ledger.md`；2026-12-19 隔离 Docker 实机验证 PASS（详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)） |

## 闭口层级

- 层级：功能合同
- 本条承诺：已登记但当前身份没有相应工具通道的 MCP 调用，在对象查找和业务参数诊断前按既有工具授权合同拒绝；合法通道的参数错误与既有安全裁决不变。
- 本条出口：SC-01–SC-09 的顺序、无对象访问、正反合法路径及真实进程局部故障检查；本次仅设计，不执行。
- 串行集成顺序（对齐 `v0.44.0-scope.md`）：本条与 `REQ-0205` 属第一波先行合入（在 `mcp-proxy.ts` 中将工具及静态子动作通道判定前置至 `validateLucyToolArgs` 之前），随后依次推进 `REQ-0252` Step A 与 Step B。
- 不在本条出口：工具改名／合并、全注册表改造、扩大权限、变更全局错误信封或整候选发布取证。
- 上线关系：本条收口不表示可上线。

## 1. 证据与范围

需求正文记录 2026-12-06 WAL 权威候选 `750f43bc` 的 LCR 取证：同一无权身份直调已登记 `lucy_query` 空参数得到 `invalid_arguments:lucy_query:connection_required`，而部分其他工具返回工具级拒绝。该历史观察不是本稿新增跑次，也不推断全部现行工具都已实证同类缺陷。

范围为 Lucy Proxy 的 `tools/call`：数据工具、知识读取及控制面工具按各自现有授权通道执行统一顺序。目标客户端包括无 WebUI 账号的纯 MCP；不改 KTX、不新增工具、不要求调用者先打开控制台。认证、JSON-RPC 必需协议解析、AbsoluteDeny、未登记工具、全局禁用／身份停用／权威策略不可用等原有规则保持，不把所有错误统一包装成 `tool_forbidden`。

## 2. 四核心用户与 Before／After

| 核心用户／总纲场景 | Before | After 与可核对收益 |
|---|---|---|
| CIO；CIO-01／03 | 无权工具返回“缺连接”，像是在教调用者补参数，权限责任不清 | 无工具通道明确拒绝，既有拒绝归因可查；无对象、SQL 或目标存在性泄露；SC-01／02 |
| 系统运维；STORY-01／06 | 缺参／权限形状分裂，排障可能误导为业务配置问题 | 按层区分认证、工具授权、参数、对象授权与执行错误；不为诊断授业务范围；SC-03／06 |
| 数据部门 Ops；OPS-03、STORY-03／04 | 无权身份反复补参，合法身份又可能被简单工具名单误挡 | 无权不进入对象路径；合法缺参仍能按参数指引修正，明确获授的兼岗／Explorer 仍成交；SC-04／07 |
| Explorer；EXP-02／04、STORY-02／07 | “补全参数也许能用”的假下一步增加尝试 | 合法参数错误有可执行修正；真正缺权给明确授予责任，不猜技术问法；原合法纯 MCP 查询继续成功；SC-04／05 |

## 3. 规范行为合同

### D1 最小协议解析与工具通道前置

1. 仅先做安全处理 JSON-RPC 请求所必需的结构解析，取得方法与工具名，并沿用原凭据认证／会话与停用检查。无合法协议方法／工具名的请求仍走原协议错误，不能凭本条改变匿名与未知方法语义。
2. 对已登记工具，执行**不依赖请求目标的工具通道判定**：读取当前已确认身份、已提交策略及该工具的已注册元数据。数据／知识工具复用现有工具授予规则；控制面工具只先判断有无对应工具通道，不因参数缺失提前查连接、Wiki key、表、概念或持久计划。
3. 无工具通道按原工具类型返回 `tool_forbidden` 或 `ops_not_granted:<tool>` 等对应既有原因；保留既有 MCP／JSON-RPC 载体、脱敏与访问审计，不新增“HTTP 成功即业务成功”的解释。不得先访问对象再把其错误改包成工具拒绝。
4. 通道判定需要的身份／策略读取不是业务对象查找；不得为查工具 grant 扫描目标目录或执行全量 source 编译。若权威策略本身不可用，沿原失败关闭／可重试错误，不能伪装成确定无权或回退广权。
5. 已有受控例外必须按原合同判定。例如 REQ-0218 的 begin 可登记路径不能仅因 `allow.tools` 未显式列名被本条误杀；数据与控制面授权仍分轴，站点 Admin／Ops／Explorer、职责包名均不能代替实际通道。

### D2 静态子动作通道前置、对象授权与参数校验

有工具级通道后，只做定位已登记 `action`/`view`（或聚合探针 `sections`/`asset_kinds`、`scope`）和对象引用所必需的**最小静态解析**，不得读取对象内容。固定 `action`/`view` 的旧别名不能被请求参数改写；不在枚举内的非法 `action`/`view` 按参数合同拒绝，不探查目标。

**多态合并工具的静态子动作鉴权前置不变量（对齐 `REQ-0252` 与 `ADJ-005`）**：对于合并了多个独立授权子动作／子视图的工具（如 `gov_concept_binding_apply` 的 `set_canonical` vs `reject`、`obs_status_get` 的 `runtime`/`publish`/`connection`、`obs_inventory_list` 的 `semantic`/`skill`、`data_catalog_list` 的 `connections` vs `sources`）：
- 若调用者显式传入了某个合法枚举子动作／section，必须在校验该子动作专属必填目标参数前，**先执行该身份对该静态子动作的通道权限判定**——无该子动作通道权时立即返回 `ops_not_granted` 或 `tool_forbidden`，严禁先报该未授子动作的 `invalid_arguments`（防止通过合并外壳重新引入参数诊断侧信道）；
- 若调用的是聚合只读探针（`obs_status_get`、`obs_inventory_list`）且**未传筛选参数（空参）**，仅当权威策略可读且调用者持有至少一个子视图的合法 `allow.ops` grant 时，按 ADR-03 仅返回已获授子视图并在 ODC `coverage_status` 标注 `ungranted_omitted`，不误报整批 403 或缺参错误；若权威策略处于不可读／降级态，必须沿原可重试权威错误 fail-closed；若有效已授子视图集合为空（0 个子视图），必须直接返回 `ops_not_granted`，**严禁返回空结果加 `ungranted_omitted`**。

随后按该 `action` 的实际目标执行既有完整授权（数据能力元组、个人行限制、字段暴露、知识对象 ACL、同角色通道与完整 `ops` grant 等）；不会把工具可见误当任意对象可读写。参数有缺项导致无法定位目标时，已获合法工具及对应静态子动作通道的调用仍返回原 `invalid_arguments:<called_tool>:…`（回执与恢复指引内引用的工具名与当前会话 `canonical`/`legacy` profile 保持同源一致），不伪装为缺工具权。可解析的越权对象沿原对象拒绝合同，不改成对象不存在或伪造 0。

**与同车 P0 合同的前置顺序对齐**：与 `REQ-0284 v0.6-draft` §2.1.2 阶段 1 严格一致——工具级与静态子动作通道鉴权必须严格先于 `orderBy`/`order_by` 别名冲突、维度／指标别名规范化及任何业务参数诊断，无通道时零目录读取、零对象查找；与 `REQ-0212 v0.3-draft` 及 `REQ-0286 v0.1-draft` 一致，明细未就绪／同步引导诊断仅在工具通道与目标对象授权通过后方可执行。

参数、对象授权的后续相对顺序继续遵守各工具现有契约；本条只新增“明确无工具通道不得进对象路径”的不变量。输入规范化仍用既有 helper，不增加任意 SQL 或路径解析能力。

### D3 不改变的拒绝与副作用边界

- AbsoluteDeny 原名／已确定别名仍按原 code baseline 拒绝，不受角色通配解除；未知或未登记工具保持 `tool_unclassified:<tool>` 等原语义，不能全部改报 `tool_forbidden`。
- 全局禁用、身份停用、准备中／降级等原先更高优先级的稳定拒绝保持。工具通道前置不是将这些状态改名的授权。
- 无工具通道的拒绝不得执行目标 lookup、业务校验器、上游调用、预演、业务写或重查询容量获取；允许协议层防滥用、既有访问／拒绝审计，必须与业务副作用分别归因。
- 通道允许后仍在实际输出／提交边界复核最新权威；预检后的撤权不能继续取数或写入。幂等重放沿当前授权及原查回合同，不能在授权前拿回敏感回执。
- 不改变 query／metadata／none 预算与 workload／执行池合同；合法调用仍只在原唯一入口计费。无工具权不能通过参数诊断打开计费或执行旁路。

## 核心流程（伪代码）

```text
parse protocol-required shape/method/tool-name or return original protocol error
identity = original authentication/session/disabled checks
entry = exact registered tool/alias resolution (preserving session canonical/legacy profile)
apply original AbsoluteDeny/unknown/global/authority-readiness precedence
channel = current tool-level permission without request-target lookup
if channel unavailable: return original retryable authority error
if channel denied: return original typed tool denial; audit refusal; stop
parse static locked-or-requested action/view/sections enum only (no object read)
if static action/view enum invalid or conflicts with alias locked action: return invalid_arguments; stop
if explicit static action/section requested and caller lacks static sub-action channel:
  return original typed tool/ops denial (before target required-arg check); audit refusal; stop
if aggregated read probe with empty filter args:
  granted = resolve caller's granted sub-channels (authority unreadable -> return original retryable authority error)
  if granted is empty: return original typed ops_not_granted denial; audit refusal; stop
  narrow effective sections to granted (ODC coverage_status = ungranted_omitted)
if required target argument missing: return profile-aware invalid_arguments; stop
apply existing complete action/object/row/context/ops authorization and validation
before actual output/commit: recheck authority and original replay rules
execute through original budget/capacity/handler path; settle as original contract
```

工具授权纯判定须从现有权威模块提取或复用，不复制第二套 ACL。REQ-0252 尚未实现时也须可用现有已登记元数据完成该窄修；不以“先完成整注册表”为隐藏开发前置。

## 4. 验收与后续 UAT 设计

| ID | 可打假的判据（本次未执行） |
|---|---|
| SC-01 | 已登记但未获工具通道的 query／read_source／知识／ops 代表调用，分别用空参、格式正确参数及不存在哨兵目标，均返回各自既有工具级拒绝，不返回参数／对象诊断 |
| SC-02 | 通过独立 spy／计数与真实进程局部观测证明 SC-01 的目标 lookup、上游、预演／业务写与重查询容量获取为零；标准访问审计单独归因，不以一段错误文案自证顺序 |
| SC-03 | AbsoluteDeny、未登记工具、全局禁用、停用身份及权威不可用分别保持原原因／载体；不误包成同一种工具拒绝，错误不含敏感目标、SQL、路径或凭据 |
| SC-04 | 有效工具通道缺 connection／source 等必填仍得对应 invalid_arguments；按回执补正确参数后同身份纯 MCP 合法成交，不需 WebUI 账号 |
| SC-05 | 工具通道合法而目标越权仍按原对象／行／字段／知识合同拒绝；授权目标返回独立真值，空数据不与失败混同 |
| SC-06 | `action`-only 授权（如仅持 `set_canonical` 或仅持 `publish` 状态探针）显式请求未获授子动作／section 且故意缺必填目标参数时，必须先返回工具／ops 权限拒绝而非未授子动作的 `invalid_arguments`；固定 `action` 旧别名不可被参数覆盖；聚合只读探针空参调用仅在策略可读且至少有一个已授子视图时按已授裁剪返回并标 `ungranted_omitted`（已授集为空直接报 `ops_not_granted`，策略不可读报原可重试权威错误，绝不返回空体）；最小解析后的完整 grant 与提交／输出前撤权复核均不可绕过 |
| SC-07 | 数据与 ops 分轴、通配规则、合法兼岗及显式额外获授 Explorer 不因站点名称被误拦；REQ-0218 可登记例外、正常 begin／续查主路径按原合同可达 |
| SC-08 | 目标查询／校验 helper 局部注入故障时，无工具权调用仍在前置拒绝且不触发故障点；合法身份暴露真实可重试内部故障，恢复后原请求成交；不能靠 catch 全部改码通过 |
| SC-09 | 同候选记录拒绝及合法对照的真实 MCP 载体、层级与全尝试；预算／执行池不改变、拒绝不获取重票、合法一次计费、错误／取消按原租约结算；仅 HTTP smoke 或单测设计不得记产品 UAT PASS |

## 受影响画像

> 事实源：[四画像与子面判定](../governance/user-personas.md)。部署实况含纯 MCP 客户端（无 WebUI 账号）与 Docker compose 单机环境；以下为合同实现后的预期，当前无运行证据。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：调用无权工具空参时返回“缺连接”类参数错误，误导 Agent 反复猜参重试；报告面：使用独立报告会话 | 问数面：无工具或子动作通道时首步即明确返回权限拒绝并给出与当前会话 profile 一致的下一步，合法通道缺参仍获精准参数修正提示并在纯 MCP 成交；报告面：未触碰 Live Report 路径 | 问数面 ↑／报告面 ＝ | SC-01、SC-04、SC-05；未触碰 `webui/server/routes/reports` 路径 | — |
| P2 治理方 | 语义口径面：维护语义与知识文件；权限授权面：测试角色隔离时工具级无权与缺参报错形状分裂，合并工具存在子动作侧信道风险 | 语义口径面：未触碰语义层与 Wiki 编辑路径；权限授权面：认证、工具／子动作通道、参数校验与对象级拒绝严格分层可核对 | 语义口径面 ＝／权限授权面 ↑ | SC-03、SC-06、SC-07；未触碰语义文件读写逻辑 | — |
| P3 运维方 | 运行观察面：日志中参数错误与未授权调用混杂，聚合探针空参易与越权混淆；交付运维面：常规容器部署 | 运行观察面：无权调用零目标 lookup、零上游开销，聚合探针空参裁剪与显式越权拒绝清晰分离；交付运维面：未改变部署制品或配置格式 | 运行观察面 ↑／交付运维面 ＝ | SC-02、SC-03、SC-06、SC-08；未触碰 `deploy/` 部署面 | — |
| P4 管理层 | 口径质量面：消费平台审计与安全合规摘要；业务结果面：查看经营指标结论 | 口径质量面：未改变业务口径覆盖率统计公式（安全拒绝归因更准由运维与治理面承接）；业务结果面：未改变经营报表与管理层数据出口 | 口径质量面 ＝／业务结果面 ＝ | SC-09；未改审计聚合报表公式或业务输出 | — |

## 夹具与验证边界

最低充分档 **lean**；复用已有 Docker named volume，小批量自建允许／未授工具／工具通道有权但对象无权／action-only 身份、一个合法来源与哨兵目标。水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，不要求规模重 seed。后续获授权先 Day-0 验原事故空参拒绝与合法补参成交，再补知识／ops／action／故障矩阵。

环境与执行均为后续设计：Docker Compose 显式项目名，一次性容器 `run --rm`，结束 `down` 保留卷。纯 MCP／后端默认不强制浏览器；若扩大用户可见 WebUI，先修范围与前台计时合同。本次仅文档严格校验，不启动环境、不运行产品测试或 UAT，不生成跑次或 PASS。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: None（工具授权、参数错误、Agent、Token、完整 grant 沿既有主称；本条不新增用户角色）。错误沿既有结构化信封与稳定原因；不得把权限问题写成“Schema 不可判定”或“暂无数据”。未来技术标识进入 DOM 时沿用翻译防御。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；仅修 MCP 后端授权顺序与既有错误载体的一致性。
- 不改变：页面、导航、表单、分页 Tab、按钮及控制台授权入口；纯 MCP 下一步按原合法入口提供。

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-12-19 | 委托人批准正式终稿确权（**S2**）；经 R1/R2 两轮源码对照对抗性评审清零全部缺口，回链评审与确权记录；UAT 仍为 `NOT RUN` |
| v0.5-draft | 2026-12-19 | 闭环阶梯 2 对抗性评审 R1：在 D2、核心流程伪代码及 SC-06 补齐聚合只读探针在权威策略不可读或有效已授子视图为空时的 fail-closed 护栏（绝不返回空体加 `ungranted_omitted`），并在闭口层级明示与 `REQ-0205`／`REQ-0252` Step A／Step B 的三波串行合入顺序；维持 S1 草案 |
| v0.4-draft | 2026-12-18 | 同步 `REQ-0284 v0.6-draft` §2.1.2 阶段 1 工具通道前置顺序（严格先于别名／参数诊断且零目录与对象读取）及 `REQ-0212 v0.3-draft`／`REQ-0286 v0.1-draft` 明细引导前置依赖，补齐头部 `测试台` 链接；维持 S1 草案 |
| v0.3-draft | 2026-12-17 | 按委托人确认的架构审阅裁决（`ADJ-004`／`ADJ-005`）补齐合并多态工具的「静态子动作通道鉴权先于子动作参数校验」与聚合只读探针空参按已授裁剪规则（D2／SC-06），补齐头部「架构对齐」字段与标准六列四画像子面判定；维持 S1 草案，无实现或 UAT 授权 |
| v0.2-draft | 2026-12-17 | 按委托人确认将目标版本与优化计划标签自 `v0.45.0` 统一调整至 `v0.44.0`；维持 S1 草案，无实现或 UAT 授权 |
| v0.1-draft | 2026-12-12 | 承接 REQ-0200 与获批 Before／After，创建 P0 窄修合同及后续验收设计；仅文档，计划 v0.45.0，无实现／UAT |
