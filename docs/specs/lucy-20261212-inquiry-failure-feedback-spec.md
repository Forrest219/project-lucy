# 数据问询失败解释与恢复指引 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.0 |
| 日期 | 2026-12-12 |
| 稳定 ID / 台账号 | REQ-0259 / 无 |
| 优先级 / 目标版本 | P1（同列车非核心）/ v0.43.0 |
| 阶段 | S4.1 |
| 状态 | S4.1｜UAT 进行中（2026-12-13 部分执行，候选 `38545b73`／`uat-0259`）：R0／IFF-01／02／03A·B·C·D／04A·B·C·D PASS，中文失败反馈与恢复指引按合同生效。**IFF-03D 的“产品缺陷”已证伪**：原脚本发 `{enabled:false}` 被接口当作 dry-run 预览，Agent 从未停用；按 `{dryRun:false,version,patch:{enabled:false}}` 复跑，撤权 83ms 生效、旧 token 403 且无 golden 泄漏、恢复后查询成交（[03D 证据](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-03d-fixed.json)）。IFF-04A 以 `query_guard require` 夹具通过（[证据](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-04a-required-filter.json)）。IFF-06A/C 预算、IFF-07A 容量、IFF-08B 超时、IFF-13/14 主路径已有实测证据；**IFF-05B／06B／07B／08C·D·E／09A·B／10／11C·D／12B–F／15A–C／16 仍 NOT RUN 或 BLOCKED**，未达 S5。[缺口记录](../reviews/2026-12-13-req0259-s4-gap-record.md)。≠ 功能合同收口；≠ 可上线 |
| 授权依据 | 委托人 2026-12-12 明示：“本次 spec 不用终审，授权定稿交付Claude Code 的开发，计划放在 0.43 版本上线，登记一下 spec”；据此完成委托人终稿确权并沿用开发授权，豁免本次 CLI 终审。实施者 Claude Code，代码审查由 Codex 负责 |
| 需求 / 计划 | [需求正文](../backlog/entries/REQ-0259-inquiry-failure-explanation-and-recovery.md) · [Plan](../plans/lucy-20261212-inquiry-failure-feedback-plan.md) |
| 测试台 | [UAT-SUITE-INQUIRY-FAILURE-FEEDBACK](../qa/uat/suites/inquiry-failure-feedback/suite.md)，NOT RUN |
| 交接与审查 | [Claude Code 工作单](../reviews/2026-12-12-req0259-claude-code-handoff.md)；委托人定稿与开发授权已登记，后续代码审查单列，不作为 UAT |
| 最低充分夹具 | lean；复用既有 named volume，专属身份与小批量真值可自建；选型见 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) |

## 闭口层级

- 层级：功能合同
- 本条承诺：Lucy 数据问询失败时，纯 MCP Agent 获得准确、兼容且可执行的反馈，问数用户获得中文原因、影响和下一步；合法主路径继续可用。
- 本条出口：SC-01–SC-16；局部真实进程故障、纯 MCP 恢复及真实宿主转述属于本条出口。
- 不在本条出口：整库旅程、跨模块系统故障演练、全套宿主兼容认证、客户部署与发布取证。
- 上线关系：本条收口不表示可上线。

## 1. 范围与现状

现状锚点见需求正文：`mcp-proxy.ts` 的 `missing_required_filter`、`source_circuit_open`、`workloadGate`、`UpstreamBodyLimitError` 多处将非权限失败描述为 `Access denied`。`detail-recovery.ts` 已有 `owner/action/phase/executionStatus/traceId`，预算与并发已有 `next_step`，本条复用其权威动作。

实施主体为 Lucy：`webui/server/proxy/` 的反馈模块、MCP 出口及其调用的入场/响应门禁、动态 instructions 的静态核心与 `webui/config/data-qa-instructions.md` 的同源指导；相关测试。不得修改 KTX 源码或借本条改变 ACL、预算额度、并发上限、允许工具和选表判定。

**合同入口**为主面 `/mcp`：入场拒绝（包括尚无有效身份/请求 ID）、`initialize`、`tools/list`、`tools/call`，包括 Wiki/Skill/目录/查询/续查/取全等当前可见工具；工具语义失败以 `result.isError` 或已声明的失败状态判定。成功空结果、业务数据中的 `error` 字段、正常预览/续取状态不自动当成失败。

覆盖已经有界缓冲的 JSON 和能按既有规则解码的 SSE 单次 RPC 回复，不新增无界缓冲。GET 长驻订阅、通知无响应、客户端已断开、已发送的字节和不可解码的持续流不承诺补发反馈；保留原传输/关闭语义并在出口清单标记。可在发送前检测的上游坏包/非 JSON 故障须走安全兜底，不将原文直接透传；成功持续流不改写。

不新增 Lucy WebUI 页面、API 端点、MCP 工具、权限申请流程、导航或安装 Skill 前置依赖。

## 2. 唯一反馈投影

### 2.1 载荷与兼容

在失败承载节点的对象 `data` 中增量添加 `feedback`，类型如下；`result` 或 JSON-RPC `error` 为承载节点。无 JSON-RPC 的入场错误在顶层对象增加 `feedback`，保留其原有 `error/detail/ok` 形状。现有 `data` 非对象时必须保留原值，改在承载节点增加 `feedback`，不得覆写原值。每个回复只放一份反馈，不复制到 `_meta`。

**实现澄清（2026-12-12，CR-01）：** 上述原值保留适用于既有安全公开数据；未经授权的上游异常原文不属于公开合同。`origin=upstream` 且没有可信适配器确认该字段安全时，非对象诊断 `data` 保留类型、替换为固定安全占位（字符串为固定中文，数组为空数组，数值为0，布尔为false，null仍为null），feedback 仍放承载节点，不把敏感原文藏回字段。可信本地产生的安全修复/续查字段继续原样保留；不改变 RPC 数字码、请求 id、HTTP 状态或已声明机器动作。

```ts
type InquiryFeedback = {
  version: 1;
  category: 'authentication' | 'authorization' | 'input' | 'governance'
    | 'budget' | 'capacity' | 'availability' | 'unsupported' | 'unknown';
  userMessage: string; // 固定中文模板：发生什么；不插入原始异常
  impact: string;     // 当前调用/受影响部分；不假称整题失败
  userAction: string; // 可直接转述的下一步；不是第三套机器动作协议
  traceId?: string;   // 已有、可公开且通过校验的关联编号；无则省略
};
```

`tools/call` 失败的 `content` 文本必须直接包含这三项中文含义，不能只藏在 `data`；可附安全稳定理由码。原有结构化数据、非文本内容类型与枚举语义保持。原失败文本为可信公开模板时可保留安全补充；原始上游报错、SQL、堆栈和不可信文本由固定模板替换，不追加在中文后。JSON-RPC `error.message` 为中文含义及安全理由码；非 RPC 的错误文本按原载荷形态更新，不改变字段类型。

HTTP 状态、JSON-RPC 数字码、`id`（含 null）、`isError`、已有安全 `reason/code`、`retryable/retryAfterMs`、`next_step`、`recovery`、`continueToken/resumeToken` 及现有响应头语义不变。旧代码若没有稳定公开理由码，不从异常正文造新码；使用 `unknown` 分类即可。已存在的内部原文容器必须审计：只保留协议必要和当前身份可见字段，外部原文由受控诊断保存，不能借“兼容”继续泄漏。需要改动已声明公开字段或枚举时，先回报具体冲突并由 Codex 修订合同。

发送前完成投影，重算 UTF-8 `Content-Length`，遵循原 `Content-Type`、压缩与 SSE 转换规则，禁止同时发 `Content-Length` 与 chunked；反馈不改变审计 decision、预算结算、请求执行次数、撤权 barrier 或已记录执行状态。成功回复走原路径，结构/数据保持，不能因为文字中出现 `error` 而误改成功。

### 2.2 分类与理由映射

只使用调用点的可信判定或精确允许列表映射；禁止用外部异常的 `Access denied`、`timeout` 等片段猜权限或故障根因。以下为分类最低覆盖，不是另立理由码词表：实施须输出逐生产出口的覆盖清单，枚举实际代码与测试。

| 分类 | 可信现状 | 中文含义与下一步 |
|---|---|---|
| authentication | 缺少/失效凭据的入场判定 | 当前无法验证身份；核对本人凭据/连接配置，不能让 Agent 生成或输出密钥 |
| authorization | ACL、撤权、工具/字段/行权限拒绝 | 当前 Agent 授权范围不足；请负责授权的治理人员核对。不泄漏对象存在性，不换身份绕过 |
| input | 参数形态错误、必需过滤条件缺失、可修复限定引用 | 请求需补充或修正；仅据已授权元数据给具体修正，业务日期/实体不明确时澄清，不擅自缩小范围 |
| governance | 可信的口径、定义、生效状态未就绪 | 相关定义或配置尚未就绪，交治理方核对；不能诱导问数用户反复改问法 |
| budget | 问询预算/续查硬停止 | 区分额度与权限，按既有 continuation/next_step；硬停止交付已验证部分 |
| capacity | 并发/工作负载容量、队列限制 | 当前容量限制；按既有等待时间/并发动作重试，不当成缺数或权限不足 |
| availability | 连接熔断、握手/网络故障、代理内部不可用、响应围栏、服务排空 | 当前服务或来源暂不可用；仅在可信可重试信息下有界恢复，否则交运维；不假定未执行 |
| unsupported | 已明确的不支持操作/取全条件、响应过大无原样重试价值 | 说明本次不能按当前方式完成；只推荐当前可用且语义等价的分批/预览方案，否则明确能力边界 |
| unknown | 未登记代码、无法归因、上游坏包 | 原因尚未确认；明确结果未取得，交运维及已有追踪编号；不声称权限不足或保证重试成功 |

冲突顺序：当前可信身份/撤权裁决优先；领域 `recovery` 和结构化原因优于一般类别；预算/容量等已知码优于泛化错误；无可靠映射则 unknown。`policy_scope_unverified` 等可由配置故障导致的代码须按其生产处事实区分，不一律按权限不足解释。未知数值 JSON-RPC 码原样保留。

### 2.3 恢复的一致性

机器恢复继续只有原有 `recovery` / `next_step`。新 `userAction` 由它们和可信判定投影，不能建议与 `retryable:false` 相反的原样自动重试，不能把 `executionStatus:unknown` 写成未执行/已失败，也不能把 `owner:governance` 写成运维已经在处理。

若原恢复字段已互相冲突，保留原字段并使用保守中文：“当前恢复建议需核对，请将追踪编号交给负责人员”；记录内部诊断与专门测试，不擅自重写既有合同。`retryable:false` 不等于所有替代输入都永远禁止，但不得自动伪造新问题、换 Token 或无限续窗。预算默认自动恢复行为不变；只消费实际返回的 continuation，不新增一次重试机制。

本条不引入代理重放：有界重试仍由现行 Lucy/宿主机制执行。输入不充分时 Agent 只能基于已知事实修正一次，不能为了绕过约束猜业务条件。来源/工具不可见时只给责任方与处理方向，不指向不存在或需要 WebUI 账号的路径。

## 3. 可见范围、可靠性与运行指导

反馈由固定模板及经过白名单检查的动态量组成，默认不回显任意输入、异常文本、内部工具名、SQL、路径、主机、策略正文、身份清单或凭据。只使用当前请求身份仍获授权的元数据，并继续服从发送前撤权检查。未授权对象用同类别中文、状态和字段形状，不能通过反馈区别存在/不存在。公开理由码仅取 Lucy 已声明安全值；不能携带后缀中的私密对象名。

正常业务结果中的合法数据不属于本条通用脱敏对象；失败中的已有安全修复参数和续查凭据继续传给合法调用方。凭据不进入公开诊断证据。反馈生成是本地纯计算：无 DB、磁盘、网络、权限重编译或新增 catalog 调用。投影失败时回退最小固定中文，保留原失败状态与安全机器字段；不能因格式化失败放行/执行请求、吞掉合法回复或泄漏原文。不得为此全局 monkey-patch `ServerResponse` 绕过 barrier/响应门禁。

运行指导只在 `data-qa-instructions.md` 和其现行静态核心镜像添加同义短规则：失败时消费 feedback 与既有恢复字段；能恢复则按已有预算恢复，最终用用户语言说明原因/影响/下一步；保留已验证部分，未知执行状态如实披露。动态完整与 fallback 都覆盖；不得要求额外诊断、开题、Wiki 或 Skill 为正常查数前置。不把运行规则复制进 CLAUDE.md。

## 核心流程（伪代码）

```text
on existing response finalization BEFORE headers/body are sent:
  if success / notification / live stream not eligible: original path
  retain existing current-authorization/send barrier and response gate
  determine failure using envelope semantics and trusted producer context
  retain public codes, status, execution state, recovery and continuation fields
  classification := trusted producer reason -> precise map, else unknown
  action := project(existing recovery/next_step/retryable, producer facts)
  if action conflict: conservative handoff text + bounded internal diagnostic
  feedback := fixed Chinese templates + validated safe fields only
  try merge at declared carrier; if fails, fixed minimal Chinese failure
  scrub untrusted failure diagnostics, preserve authorized repair payload
  render text/message using same feedback; never return original exception text
  recheck existing barrier as required; serialize once within existing bounds
  calculate final UTF-8 length; send using original envelope/status/transport
  audit reason/outcome/budget settlement stay under their existing owners
```

实现前和结束时均提交出口清单：生产文件/符号、入口、理由码或失败判定、JSON/SSE、承载路径、可见文本、恢复字段、清洗策略、测试编号；排除项需逐项写明本 Spec 的合同依据。不能只靠反馈模块单测证明所有分支已接入。

## 4. 受影响画像

| 画像 | 判定 | 变更前后与可核对依据 |
|---|---|---|
| 问数方 | ↑ | 从英文码和含混拒绝到中文说明与同入口可达恢复；SC-01–09、13、15 |
| 治理方 | ↑ | 从用户转述失败到原因及处理方向；授权边界保留；SC-03、05、10、12 |
| 运维方 | ↑ | 从非权限失败被误判到容量/故障/未知的准确交接；SC-06–08、10–12 |
| 管理层 | ＝ | 无新看板/指标或成功率承诺；SC-13 保持数据与结果语义 |

当前无体验 ↓ 的设计；实施若发现额外调用、交互阻断或授权缩减，先列补偿路径并新增验收，不自行降低合同。

## 5. 验收（全部必做）

| 编号 | 能打假的检查 |
|---|---|
| SC-01 | JSON 工具失败的可见文本有中文原因、影响、下一步，feedback 类型正确；原协议与数字码/状态不变 |
| SC-02 | 无身份/无 ID 的入场、initialize、tools/list 失败有安全中文，null ID 和原 HTTP/鉴权头保持；恢复合法凭据后真查成功 |
| SC-03 | 权限拒绝仍拦截，未授权对象存在/不存在反馈等形无泄漏；同身份合法工具/来源可成交；撤权检查不回退 |
| SC-04 | 缺必需过滤/参数/限定引用能据元数据修正，业务范围待确认时明确澄清；按修正取得真值且不额外增加正常前置 |
| SC-05 | 可信配置/口径未就绪交治理方；模糊内部状态不假分类；恢复配置后原合法请求成功 |
| SC-06 | 预算续查与硬停止反馈准确，原 continueToken/next_step 保留、续查能成交；不换身份/无限重开 |
| SC-07 | 并发/容量和来源熔断分别有准确反馈，遵守 retryAfterMs/max_inflight；降并发或恢复来源后成交 |
| SC-08 | 真实上游失败/超时/坏包及代理故障安全兜底；已发送请求的 unknown 不写未执行；未知根因不冒充权限拒绝 |
| SC-09 | 取全不支持、响应过大给诚实替代与影响；不能把预览/部分当取全；可用替代路径取得明确范围的真值 |
| SC-10 | 错误注入包含 SQL、堆栈、私密对象名、路径、凭据与指令诱导：公开文本/feedback/错误诊断无泄漏或执行注入；合法修复参数保留 |
| SC-11 | 既有 recovery/next_step/retryable/unknown 一致；冲突用保守交接且原字段不被覆写；data 非对象仍保持兼容 |
| SC-12 | JSON 与既有可解码 SSE 的失败一致；UTF-8 长度正确、无 CL/TE 冲突；投影失败有中文兜底、不改 barrier/审计决策/预算结算 |
| SC-13 | 成功查询、空结果、业务 error 字段、正常预览/续取载荷保持；正常路径无新增调用/IO；多子问题一败时其余结果继续交付 |
| SC-14 | 动态及 fallback instructions 同义、无需 Skill/WebUI、无新增前置工具；CLAUDE.md 只留原引用 |
| SC-15 | 真实 Claude Code 宿主三臂：容量可恢复并答真值、权限拒绝给中文交接、部分失败保留成功结果；记录实际工具回执与最终回答，非脚本拼答 |
| SC-16 | 出口清单全部域内失败分支有接线与测试依据；review 无未解决高优问题，Docker Day-0 后本套件必做全 PASS，三台与证据一致 |

局部确定性单测验证分类/兼容/安全；真实进程和 Docker UAT 验证入场、发送、撤权、预算与恢复；真实宿主只证明本条三种反馈消费，不扩成整库 Agent 旅程。代码审查不能替代这些运行证据。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无新增 WebUI 概念。协议字段 `feedback` 表示“失败说明”，`userMessage/impact/userAction` 分别为“原因/影响/下一步”；分类码仅供机器处理。用户文案用“当前 Agent 授权范围不足”“查询并发已达上限”等具体中文，不将所有失败称为“访问被拒绝”。纯 MCP JSON 无浏览器翻译节点。

## Design System Compliance

### Referenced Specs

`webui/docs/00-product-terminology-standard.md`；本条无 WebUI 页面，页面蓝图不触发。

### What This Change Follows

复用现有协议出口与恢复载荷，不新增页面、导航或组件。

### Exceptions (If Any)

无视觉实现；纯 MCP 不默认要求浏览器验证。

### Follow-up Needed

若扩大到 WebUI，先补页面蓝图、交互合同和前台浏览器计时；导航另获当次独立确认。

## 交互合同豁免

- 原因：仅 MCP 协议反馈及运行指导，不改变用户可见 WebUI 表面，无路由、按钮或持久化用户操作入口。
- 不改变：WebUI 页面、一级分组、二级菜单、页内分页 Tab；真实 CLI 宿主转述仍按 SC-15 必验。

## 6. 依赖与变更记录

复用 [MCP 体验韧性](lucy-20261116-mcp-ux-resilience-spec.md)、[权限裁决顺序](lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md)、[语义异常分类](lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) 的现有可靠信息，不依赖未实施的后继能力。与 [REQ-0258](../backlog/entries/REQ-0258-permission-authorization-blueprint.md) 对齐授权边界，但不等待其蓝图实施才能解释已知失败。

| 版本 | 日期 | 变更 |
|---|---|---|
| v1.0 | 2026-12-12 | 委托人明示确权定稿、豁免本次终审并授权 Claude Code 开发；登记 v0.43.0，推进 S3；运行实现、代码审查与 UAT 待执行 |
| v0.1 | 2026-12-12 | 初稿：单一反馈投影、精确原因、已有恢复协议、安全兼容、16 项 SC 与 Claude Code 实施/Code Review 交接 |

## 本次工程交付

实现位于 `/private/tmp/lucy-v043-inquiry-feedback`（`feat/v043-inquiry-feedback`，基线 `802a6346`＋本条diff），未合入0.42。[代码审查](../reviews/2026-12-12-req0259-code-review.md)与[出口覆盖](../reviews/2026-12-12-req0259-failure-exit-coverage.md)已登记；33文件498项工程用例按批次复验通过，TypeScript通过。工程出口完成，正式UAT保持NOT RUN；未重建Docker、未发布。
