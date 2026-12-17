# MCP 工具授权门禁与参数校验顺序一致性 Spec

> 2026-12-12 架构对齐（REQ-0258）：共同入口为[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)；通用授权规则为[权限与授权总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) AUTH-01–12。原MCP职责正文已迁至权限总纲§3，MCP旧锚点保留跳转。本附记只补上位映射，不改变本Spec阶段、实施范围、批准状态或验收。

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（窄范围事故修复） |
| 稳定 ID | REQ-0200 |
| 版本 | v0.2-draft |
| 日期 | 2026-12-17 |
| 阶段 | S1 |
| 状态 | S1｜草案；2026-12-12 仅获套件文档优化授权；终稿未确权；未获本功能运行开发授权；UAT：NOT RUN |
| 目标版本 | v0.44.0（优化计划，不构成运行授权） |
| 本次优化计划版本 | v0.44.0 |
| 本次优化批次 | P0 |
| 台账号 | 无 |
| 授权边界 | 委托人批准 P0／P1 Spec 套件优化；本次只创建文档，不修改产品、配置或运行校验器，不启动环境、不执行 UAT |
| 需求正文 | [REQ-0200](../backlog/entries/REQ-0200-mcp-tool-auth-guard-order-consistency.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-mcp-tool-auth-guard-order-consistency-plan.md) |
| 上位设计 | [四核心用户总纲 v0.4](../design/design-2026-12-11-mcp-capability-architecture-spec.md) |
| 测试登记 | 本条独立套件／增量勾连待统一登记；本稿 SC 均未执行，不借既有 LCR 跑次主张通过 |

## 闭口层级

- 层级：功能合同
- 本条承诺：已登记但当前身份没有相应工具通道的 MCP 调用，在对象查找和业务参数诊断前按既有工具授权合同拒绝；合法通道的参数错误与既有安全裁决不变。
- 本条出口：SC-01–SC-09 的顺序、无对象访问、正反合法路径及真实进程局部故障检查；本次仅设计，不执行。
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

### D2 action 及对象授权与参数校验

有工具通道后，只做定位已登记 action/view 和对象引用所必需的**最小静态解析**，不得读取对象内容。固定 action 的旧别名不能被请求参数改写；不合法 action 按当前参数合同拒绝，不探查目标。

随后按该 action 的实际目标执行既有完整授权（数据能力元组、个人行限制、字段暴露、知识对象 ACL、同角色通道与完整 ops grant 等）；不会把工具可见误当任意对象可读写。参数有缺项，导致无法定位目标时，已获合法工具通道的调用仍返回原 `invalid_arguments:<tool>:…`，不伪装为缺工具权。可解析的越权对象沿原对象拒绝合同，不改成对象不存在或伪造 0。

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
entry = exact registered tool resolution
apply original AbsoluteDeny/unknown/global/authority-readiness precedence
channel = current tool-level permission without request-target lookup
if channel unavailable: return original retryable authority error
if channel denied: return original typed tool denial; audit refusal; stop
parse static action/view and minimum target references only
if required target argument missing: return original invalid_arguments; stop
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
| SC-06 | action-only 授权和固定 action 别名不能调用合入的其他 action；静态非法 action 不读目标；最小解析后的完整 grant 与提交／输出前撤权复核均不可绕过 |
| SC-07 | 数据与 ops 分轴、通配规则、合法兼岗及显式额外获授 Explorer 不因站点名称被误拦；REQ-0218 可登记例外、正常 begin／续查主路径按原合同可达 |
| SC-08 | 目标查询／校验 helper 局部注入故障时，无工具权调用仍在前置拒绝且不触发故障点；合法身份暴露真实可重试内部故障，恢复后原请求成交；不能靠 catch 全部改码通过 |
| SC-09 | 同候选记录拒绝及合法对照的真实 MCP 载体、层级与全尝试；预算／执行池不改变、拒绝不获取重票、合法一次计费、错误／取消按原租约结算；仅 HTTP smoke 或单测设计不得记产品 UAT PASS |

## 受影响画像

事实源：[四画像与子面判定](../governance/user-personas.md)。以下为合同实现后的预期，当前无运行证据。

| 画像 | 变更前／变更后体验 | 判定 | 依据与补偿 |
|---|---|---|---|
| P1 问数方 | 问数面无权错误误导补参，改为明确拒绝；合法缺参及范围内原任务仍可完成。报告面未触碰 | 问数面 ↑／报告面 ＝ | SC-01／04／05；相同纯 MCP 入口修正参数或合法授予后成交 |
| P2 治理方 | 语义口径面不变；权限排障从分裂形状变为分层原因 | 语义口径面 ＝／权限授权面 ↑ | SC-03／06／07；不修改 Role／授权模型或发权入口 |
| P3 运维方 | 运行观察能区分拒绝与参数／权威故障；部署恢复不变 | 运行观察面 ↑／交付运维面 ＝ | SC-02／03／08；未改部署制品或系统入口 |
| P4 管理层 | 错误归因更可核对，不新增业务统计或报表承诺 | 口径质量面 ＝／业务结果面 ＝ | SC-09；未改聚合报表或管理层数据出口 |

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
| v0.2-draft | 2026-12-17 | 按委托人确认将目标版本与优化计划标签自 `v0.45.0` 统一调整至 `v0.44.0`；维持 S1 草案，无实现或 UAT 授权 |
| v0.1-draft | 2026-12-12 | 承接 REQ-0200 与获批 Before／After，创建 P0 窄修合同及后续验收设计；仅文档，计划 v0.45.0，无实现／UAT |
