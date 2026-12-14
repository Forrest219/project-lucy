# REQ-0259 失败出口接线与工程覆盖

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Engineering Coverage / v1.0 |
| 日期 / 需求 | 2026-12-12 / REQ-0259 |
| 合同 | [Spec](../specs/lucy-20261212-inquiry-failure-feedback-spec.md) · [代码审查](2026-12-12-req0259-code-review.md) |
| 实施位置 | `/private/tmp/lucy-v043-inquiry-feedback`；`feat/v043-inquiry-feedback`；基线 `802a6346`＋本条未提交 diff |
| 证据性质 | 静态出口盘点＋本机工程回归；不代替 Docker/真实宿主 UAT；测试台 NOT RUN |

## 统一规则

纯模块 `webui/server/proxy/inquiry-feedback.ts` 负责分类、恢复投影、唯一 feedback、中文文本、来源清洗和异常兜底。`stringifyInquiryResponse` 无 IO。生产者分别声明可信本地原因、上游原文、最终本地恢复事实；不从上游任意字符串推断权限或治理根因。

主代理 `renderFailureBody` / `finalizeDecodedFailure` 只接既有序列化/发送出口，成功不投影。上游正文先清洗，再补 Lucy 自产的恢复/方言字段；本地领域回执保留原结构化修复、已授权候选与续查凭据。中文文本与 feedback 同源，最终字节在原发送门禁前计算长度，不新增 ServerResponse 包装、正常路径 IO、工具调用或重放。

下表测试文件均位于 `webui/server/`。文件表示实际运行的工程覆盖集合；不是逐个 UAT case 已执行的主张。

## 出口覆盖

| 生产位置 / 入口 | 可信理由或失败判定 / 分类 | 承载及传输 / 保留项 | 工程覆盖依据 |
|---|---|---|---|
| `proxy/admission.ts`：`writeJson`、`rpcError`、`admitRequest` | 缺失/无效/失效 Token→authentication；禁用、Origin、身份拒绝→authorization；角色解析→governance；参数/路由/方法→input；审计不可用→availability | 原 HTTP、RPC 码、id/null、鉴权/Allow 头；RPC `error.data.feedback` 或非RPC顶层；detail机器码保留 | `__tests__/inquiry-feedback-entrypoints.test.ts`、`mcp-admission-all-methods.test.ts`、`mcp-disabled-agent-all-methods.test.ts` |
| `proxy/authorization-barrier.ts`：`deniedBody`、`policyScopeUnverifiedBody` | authorization_revoked→authorization；当前不可验证范围→availability，保留原 retryable:true | 原403、数字码、null id与发送屏障；中文错误、原reason | `inquiry-feedback-entrypoints`、`mcp-revocation-stream`、`audit-release-barrier` |
| `security/response-commit.ts`：`errorBody` | AUDIT_UNAVAILABLE/RESPONSE_TIMEOUT→availability；RESPONSE_TOO_LARGE→unsupported；撤权→authorization | 原持久化/释放顺序、数字码、data.code；UTF-8 | `inquiry-feedback-entrypoints`、`audit-release-barrier` |
| `mcp-proxy.ts`：`pipeResponse`、`UpstreamBodyLimitError` 分支 | response_too_large→unsupported；memory_pressure→capacity；retryable:false | 原数字码、data/_meta.lucy reason、HTTP；已发头则沿用断流，不补写字节 | `upstream-body-limit.test.ts`、`upstream-body-limit-audit.test.ts` |
| `respondInvalidArguments`、治理过滤器校验 | 精确 detail_reason：no_grain/row_identity_unproven/definition_invalid/definition_or_generation_unavailable→governance；grain_not_exposed等ACL→authorization；真实引用/形态/过滤缺失→input | result中文＋data.feedback；原 detail_reason/recovery/next_step及允许修复；动态私密理由后缀仅审计，原治理失败不冒充无权 | `mcp-proxy-ux-resilience`、`mcp-proxy-acl` |
| ACL拒绝、unknownTool、行列/工具授权 | 本地授权裁决→authorization；未知工具→input；语义生效未就绪→governance | 保留经身份过滤的 nextTools/sources/connections/availableTools；删除任意未知工具回显和原始诊断前缀；审计原原因不变 | `mcp-proxy-acl`、`mcp-proxy-ux-resilience`、预算拒绝回归 |
| 口径/表级歧义/内部目录状态 | caliber_binding_unresolved、治理快照/目录不可读→governance；可由调用方选定的真实歧义→input | 原领域denial payload、合法候选和固定修复提示；无运行导航变更 | `mcp-proxy-ux-resilience`、`mcp-proxy-acl`、`mcp-proxy-instructions` |
| 预算 stop/reject/continuation/begin | 额度与硬停止→budget；并发→capacity；question_budget_unavailable/persist_failed→availability；续查参数错→input | 原token/next_step/硬停止、可解析JSON文本；无isError的既有预算停止以assumeFailure投影，不新加isError；不重开预算 | `question-budget.test.ts`、`question-budget-continuation`、`question-budget-auto-escape`、`question-budget-inflight-roundtrip`、`question-budget-closure`、`question-budget-settlement`、`question-budget-failed-cap`、`question-budget-tiering`、`inquiry-feedback-projection` |
| begin_not_available | 本地“不启用上报”事实→unsupported的固定特例 | 明确“无需先启用上报，按现有授权继续原问询”，不要求调整业务范围/启用管理功能 | `inquiry-feedback-projection`、`mcp-proxy-instructions` |
| query guard、连接熔断、workload/slot、catalog busy | 缺必须过滤→input；source_circuit_open→availability；并发/负载/目录忙→capacity | 原 retryable、retryAfterMs/max_inflight、capacityScope/sourceConnectionId、guard hints及next_step；审计/预算不改 | 核心反馈/入口测试、`mcp-proxy-instructions`、`question-budget-inflight-roundtrip` |
| `upstreamErrorResponse`、`writeUpstreamFailureResponse`、传输catch | 本地识别会话/连接/超时→availability；未知原因→unknown | 原HTTP/RPC/id、upstreamStatus、session诊断和Lucy自产最终recovery；unknown执行如实说明 | `mcp-proxy-upstream-failure`、`mcp-proxy-ux-resilience` |
| `writeLucySemanticResponse`：query/read_source | JSON/SSE实际失败及HTTP失败；未知上游→unknown；本地裁剪/可核对装配→governance；原始坏协议→unknown；过滤下推→input | 最后一次领域恢复/适配后投影；保留已授权修复/方言数据；整个上游失败包清洗；长度/CL-TE/原状态 | `mcp-proxy-ux-resilience`新增整包JSON/SSE/HTTP无isError反例、`mcp-proxy-sse-early-headers`、`mcp-proxy-upstream-dialect`、`upstream-dialect` |
| 方言分类 | 已有SQL Server治理handoff / StarRocks fix_input等Lucy可信分类，不据外部Access denied归因 | 原result.data.ok=false/retryable/recovery和根部 `_meta.lucy.retryable/recovery.hint`；先清洗上游，再重建本地产生字段，保留第三次治理收敛语义 | `mcp-proxy-upstream-dialect`、`upstream-dialect` |
| `readPublishedDorisDetail`、取全 `handleFrozenDetailCall` | raw_detail_execution_unavailable→availability；取全无效参数→input；incomplete按unsupported/budget/authorization_changed/view_changed等精确分类 | 完成与正常续取不当失败；原structuredContent、rows、batch/count/resumeToken保留；incomplete不新增原本不存在的isError；异常不假称未执行 | `mcp-proxy-ux-resilience`取全反例、`proxy/detail-fetch-session.test.ts`、`detail-fetch-audit.test.ts`、`detail-fetch-frozen-view.test.ts`、`detail-fetch-doris.test.ts` |
| `maybeWriteHiveDivertedResponse` | 固定Hive理由码精确表；超时→availability，配置→governance，参数→input，授权→authorization；表外unknown | JDBC detail不公开；保留stage/jdbcInvokeCount/upstreamMayHaveExecuted/dialect；可能已执行则反馈unknown影响；本地AV失败再定稿 | `mcp-proxy-ux-resilience`Hive合成驱动诊断反例、`p1-hive-pipeline`、`p1-hive-compile-bridge`；未声称实连Hive UAT |
| `compileDeniedToolsListEnvelope`、`writeToolsListResponse` | 角色/source map编译→governance；上游失败→unknown；本地过滤→governance | 保留403/-32003/id、完整审计原因与合法列表；无新增空列表逃避编译失败 | `spec-178-tools-list-compile-denial`、`mcp-proxy-instructions` |
| `writeInitializeResponse` | 解码后的上游错误/HTTP失败→unknown；坏JSON固定安全协议失败 | 成功指引/既有本地握手回退继续可用；JSON/SSE错误与null id兼容；已无可用协议的坏包不再透传原文 | `mcp-proxy-instructions`、`mcp-admission-all-methods` |
| Wiki/Skill/context及metric工具、certified route | 对象不可见/不存在共用authorization；缺正式role→governance；参数→input；配置→governance；未知执行→unknown | `rpcErrorResponse`/`jsonRpcToolResult`统一兜底；原角色过滤清单和授权逃生数据；不推荐未授权解释工具，不复制上下文规则到CLAUDE.md | `mcp-proxy-acl`、`mcp-proxy-ux-resilience`、`question-budget-closure`；逐对象完整UAT仍待执行 |
| 通用有限tools/call上游出口 | JSON/SSE result.isError、RPC error、HTTP失败；坏JSON/null固定unknown | 原HTTP、数字码/id/isError；成功业务error/空结果/预览不按文本猜失败；无新无界缓冲 | 核心投影负例、`mcp-proxy-ux-resilience`、`mcp-proxy-sse-early-headers` |
| `buildProxy`提前拒绝/兜底 | ACCESS_RECOVERY_REQUIRED→governance；drain/reload→availability；BodyTooLarge→unsupported；未知代理故障→availability | 非RPC顶层feedback；原detail稳定码、HTTP413/502/503与审计；不回显异常正文 | `mcp-proxy-acl`、`inquiry-feedback-entrypoints`、原入口回归 |
| staticCoreRuleLines / config基础指导 | 最终用用户语言解释原因/影响/下一步；原recovery/next_step优先，保留已授权部分和unknown状态 | 同义双源；无新增工具/Skill/WebUI前置、CLAUDE.md不变 | `data-qa-instructions-contract`、`mcp-proxy-instructions` |

## 盘点方法与排除

先以TypeScript AST盘点对象字面量失败序列化（原36处），再复核变量载荷/通用helper，补齐取全与Hive、方言最终元数据、Wiki/Skill等间接出口。剩余 `JSON.stringify({error:...})` 为4处metric内部文本载荷（外层已统一投影）和5处独立host确认端点错误；不把AST计数当全部正确的证明。

排除：`handleSourceAmbiguityHostConfirm` 是独立宿主/WebUI确认端点，不是本Spec主 `/mcp` 合同；`/mcp/skills*` legacy透传、健康检查/后台内部请求不是主面新反馈合同。GET长驻订阅、通知无响应、已发字节、已断开连接和按原规则不可解码持续流不补写；保留原关闭/断流行为。已缓冲JSON坏包/可解码SSE及可判HTTP失败已处理，不能把它们放入长流排除。

## 后续必做

本表不覆盖正式Docker真值、恢复后同身份成交和真实Claude Code三臂消费证据。所有IFF-R0/01–16及其必做子臂仍挂原UAT套件，NOT RUN；SC-16产品出口须连同这些证据判定，不以本表或单测代填PASS。
