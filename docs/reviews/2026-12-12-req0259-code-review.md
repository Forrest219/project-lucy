# REQ-0259 代码审查

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Code Review / v1.0 |
| 日期 | 2026-12-12 |
| 实施 / 审查 | Claude Code（含执行Codex审阅修正补丁）/ 主 Codex |
| 合同 | [Spec](../specs/lucy-20261212-inquiry-failure-feedback-spec.md) · [Plan](../plans/lucy-20261212-inquiry-failure-feedback-plan.md) |
| 当前结论 | 工程范围代码审查通过；已发现P1/P2修正并实测复核，无未解决高优发现；代码交付进入S4.1待UAT，正式Docker/真实宿主UAT仍为NOT RUN |
| 执行限制 | 委托人授权开工、暂不做 Docker 重建；本轮仅本机工程验证和代码审查，Docker/真实宿主 UAT 未执行 |

## 首轮发现

以下为实施过程历史快照，现值以头部及末节最终复核为准。

以下以阶段一 `inquiry-feedback.ts` 为审阅对象，关键问题通过纯模块实际调用复现。问题修正前不得据阶段一单测通过主张符合 Spec 或接线完成。

| 优先级 / 编号 | 位置与问题 | 必须修正与验证 |
|---|---|---|
| P1 / CR-01 | `projectInquiryFeedback` 仅增补 feedback，保留原 `content.text`、`error.message` 与任意 data 诊断；公开回包仍含合成私密 canary | 中文文本与反馈同源；按可信来源清洗整个公开失败载荷，测试不能只检查 feedback 子树 |
| P1 / CR-02 | `resolveCategory` 将所有未知上游失败归为 availability | 缺可靠本地归因时保留 unknown，不编造服务不可用；可信传输故障可独立分类 |
| P1 / CR-03 | `nextStepClass` 用子串匹配，未准确覆盖现有 `lucy_continue_question`；hard_budget_stop 转成人工处理后重试 | 精确匹配实际预算动作，硬停止交付已验证部分并停止重试，不擅自缩小问题或重开预算 |
| P1 / CR-04 | `retryable:false` 可被 next_step 重试建议覆盖；`retryable:true` 与合法 handoff 被误当冲突 | 区分立即重试与修复后可重试，使用保守投影处理真实矛盾，保留原机器字段 |
| P1 / CR-05 | `executionStatus:unknown` 会覆盖原 retry_same_request，新增人工确认前置 | 如实披露结果未确认，同时尊重既有允许恢复动作，不自行增加阻断 |
| P1 / CR-06 | 投影异常回退原载荷，无法保证固定中文兜底及原文不泄漏 | 安全最小失败回退，保留可取得的包形状/码/id，不放行或回显失败原文 |
| P2 / CR-07 | 影响文案多写整题无数据；sanitize API 允许外部原文文本；memory_pressure 被解释为请求不支持 | 限定当前调用/受影响部分、明确反馈只从可信模板生成，按真实容量含义映射；补负例 |

首轮工程测试的通过结果来自实现者报告，主 Codex 的反例能证伪其中“注入清洗已完成”等主张；因此保留原报告作为阶段历史，不修改成通过结论。过程复现与修正工作包位于 `inbox/req0259/`，后续正式审查记录以实测差异和证据补充。

## 分批处理与未执行项

阶段二先修正上述问题，并接入 admission、授权屏障的固定失败生成器、response-commit 的固定错误体；随后完成主代理全部域内出口、JSON/SSE 与合法主路径回归。所有阶段均由 Claude Code 实施、主 Codex 审查，不以批次完成冒充整条完成。

实际 Docker Day-0、具名 Docker UAT 及真实 Claude Code 问询三臂尚未执行；按委托人约束不重建 Docker，不改测试台 NOT RUN。正式 UAT 缺口不由工程测试或本代码审查抵消。

## 增量复核（工程过程）

已由主 Codex 实际执行：反馈核心3文件129项通过；初始6项语义反例与追加5项续查/元数据反例转绿；新增入场/屏障/固定错误体12项通过。真实本机进程回归首轮47项通过、20项仅因旧英文回包断言失败，断言已交实现者按“中文＋原码＋原拒绝边界”对齐，待复跑。以上均为工程验证，不是Docker/真实宿主UAT。

主代理接线进行中的新增必修点（尚未复审通过）：

- `respondInvalidArguments` 不能沿用“带data即授权拒绝”的旧启发式。定义/世代/粒度未就绪应按可信detail_reason及既有recovery分类，不能把内部治理缺口变成用户无权。
- `visiblePrefix` 不得把完整原始 `text` / `visibleDenial` 重新拼回中文前。只能保留明确批准的固定公开提示和已授权修复信息；机器原因码独立安全承载，不保留任意私密后缀或原始异常。
- 原有本地授权逃生载荷（nextTools/sources/connections）、护栏提示和域元数据须保留；不允许通用清洗删掉纯MCP合法逃生路径。可信本地载荷与上游原文的边界由生产处声明。
- 上游未验证的traceId也属于任意诊断原文，不能仅因字符形状合法而公开；主Codex已用合成canary复现该字段外泄。应使用Lucy当前可信关联号，不能用上游任意文本冒充。

## 第二轮过程复验（尚非最终结论）

- 核心与入口4文件145项通过（`feedback-current.log`）；真实进程禁用Agent10项、准入与审计屏障57项通过（`disabled-smoke-current.log`、`entrypoint-process-current.log`）。
- 中间一次组合运行因重复 `isPlainRecord` 声明导致模块启动失败及后续清理级联错误，共65失败；重复声明消除后，上述67项实际复跑通过。保留失败日志，不将其归为文案差异。
- UX、上游故障、SSE早发头和撤权流4文件首轮55通过、2失败：一项旧英文断言须按新协议更新并保留机器字段；一项撤权流夹具删除遇异步写入 `ENOTEMPTY`，需独立复跑确认，不能直接写通过。
- 新增CR-08（P2）：异常兜底限制字符串RPC id为ASCII且≤128字符，丢弃合法中文/长字符串关联值。交Claude Code移除该限制并补getter异常回归。

主代理仍有域内失败出口未接线，现阶段不具备S4.1工程交付条件。

## 最终工程复核（2026-12-12）

**结论：工程范围CR通过，进入S4.1待测。** 代码位于 `feat/v043-inquiry-feedback`、基线 `802a6346`＋本条diff，未合入0.42。见[出口覆盖](2026-12-12-req0259-failure-exit-coverage.md)。Claude Code实际产生反馈模块/入口接线/测试，并执行后续经Codex审阅且dry-run通过的精确修正；本报告由主Codex基于实际diff和实测签发。

首轮CR-01–07及CR-08均已修正。增量复核修正了：带data误归权限、原始可见前缀回灌、任意上游traceId、未授权解释工具推荐、取全typed incomplete漏接线、Hive驱动detail外泄、原生JSON文本理由提取遗漏、上报未启用错误引导、HTTP错误无isError漏判、坏包透传以及方言字段错位/丢失。安全字段与恢复事实由生产者归属决定，未以调整预期掩盖实际元数据回归。

### 实际验证

- 33文件最终498项相关用例通过（按批次复验）：首次广回归497项中492通过/5失败；恢复真实丢失字段并更新3项旧英文断言后，受影响6文件96项全通过，其中增加1项HTTP失败无isError负控，其余27文件402项此前已通过且不受后续修正影响。不得误读为某一次命令输出498。过程日志 `inbox/req0259/final-impacted-tests.log` / `final-wire-tests.log`。
- `npm --prefix webui run typecheck` 最终通过（`final-wire-typecheck.log`）；`git diff --check`通过。Spec/Plan严格单文件、lint:spec、术语、IA、inventory-stage、e2e-ledger、uat-verdict均通过，状态同步后再次机检。
- 覆盖实际本机HTTP代理、准入/撤权/审计、JSON/SSE/UTF-8头、合法查询与无上游执行负控、预算续查/硬停止/结算、方言机器字段、取全回执及Hive适配。新增金丝雀检查整个公开回包，不只检查feedback子树；Hive为合成适配边界注入，不声明真实JDBC已验证。
- 撤权测试的ENOTEMPTY在未接本条运行代码的原工作区也复现；仅为两处测试teardown增加Node rm的有界重试，不改撤权/运行写入语义。最终对应测试通过，旧失败日志保留。
- 未运行全仓完整测试/发布门禁。实现阶段报告记录的既有 `lint:button-feedback` B4（`server/admin/roles.ts:4990`）未由本条修改，不能把本条工程通过扩成全仓门禁通过。

### 未执行与交付边界

按委托人限制未重建Docker，未发布/部署/切换日常实例。Docker Day-0、IFF全套正式UAT与真实Claude Code宿主三臂均未执行，测试台NOT RUN；本轮调用Claude Code编写/执行代码不计作宿主数据问询UAT。CR通过不等于功能合同收口或可上线；目标仍为v0.43.0。

正式脱敏工程附件：[验证清单与代码哈希](evidence/2026-12-12-req0259/engineering/verification.json) · [附件说明](evidence/2026-12-12-req0259/engineering/README.md)。过程性CLI日志/精确补丁留在inbox，不是UAT证据。
