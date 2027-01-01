# REQ-0376 · DI-11 区域追问的主干与候选复核

2027-01-01（上海） · [SC-11](../../../../../specs/lucy-20261231-self-identity-spec.md#L175) · [DI-11](../cases.md) · [UAT-MIP](../../mcp-inquiry-performance/suite.md) · [历史失败](2027-01-01-req0376.md)

**UAT FAIL，维持 S4.2。** 主干已能复现模型生成未声明排序短名。将该现象单列为 [REQ-0388](../../../../../backlog/entries/REQ-0388-region-followup-aggregate-sort-key.md) 跟进，尚无证据将这项输入错误定为自查功能引入的缺陷。候选的真实 Agent 必测旅程仍出现工具错误。仓库配对脚本对 MCP 和 Agent 均返回 `REGRESSION`，未进入可独立认定存量的 REVIEW_REQUIRED。

## 为什么存量观察不能直接转成通过

1. [功能计划](../../../../../plans/lucy-20261231-self-identity-plan.md#L84)及[套件](../suite.md)对共享认证与权限快照维持 linked。此次只核查发生错误的原问数追问。未改档、换题、替换身份或扩成整版 MIP。2027-01-01 主干新规不追溯改变在途合同。
2. [P1-78 归因补充](../../../../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md#L384)允许绝对达标且仅缺认可基线的 PR 档报告 SEED_ONLY。因此本机未获认可基线不单独阻断本条功能。前次将补基线列为本条必经下一步的说法在此更正。原始状态保留，GitHub 必检和版本门禁各按原合同执行。
3. [D21④](../../../../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md#L152)与[旅程判定器](../../../../../../scripts/e2e/lib/mcp-inquiry-performance-agent.mjs#L1886)把工具错误计入旅程失败。调用被正确拒绝与 Agent 生成了错误参数可同时成立。最终答案正确不抵消工具错误，也不能改标供应商瞬态失败。
4. [存量归因](../../../../../governance/spec-and-ledger-governance.md#mip-分级验收)要求核对主干、候选、反序、D6／D8、错误与真值。按[配对判定器](../../../../../../scripts/gates/mip-pair.mjs#L44)，候选错误增加判 REGRESSION，其他有错误的组合判 UNRESOLVED。只有无错误、满足双向同因越线等条件的 REVIEW_REQUIRED 才能由[独立审阅](../../../../../../scripts/gates/mip-review.mjs#L47)转成 EXISTING。其适用范围仅限对应普通修复，不能免除共享变更实测。[同错断言](../../../../../../scripts/gates/lucy-ci-workflow.test.mjs#L758)所在的 4 项测试本次全部通过。无独立批准或豁免。
5. 按[阶段准入](../../../../../governance/spec-and-ledger-governance.md#开发台漏斗阶段码)与[完成定义](../../../../../plans/lucy-20261231-self-identity-plan.md#L89)，必测失败不能写成可选缺口。继续处理问数参数生成问题，无依据修改自查授权、降低分组校验强度或对同候选反复重跑。

## 固定方案与结果

- A 为开跑时远端主干 `4b583cec190f653c38bd54a1a12a192da5b9b790`。B 为本条受测实现 `e02d01441fd220ace899efb4cf7f468dbd675d26`，含 0179 与 0376。A 至 B 有两项产品差异，不能仅凭两臂时延差断言 0376 因果。另用只含 0179 的 `3c036548f` 分离模型可见面的变化。
- 固定 [QB-FOLLOW-02](../../../../../../scripts/e2e/contracts/mcp-upgrade-journeys.yaml#L355) 和 [PR 样本](../../../../../../scripts/e2e/contracts/mcp-inquiry-performance.yaml#L92)。每窗 20 次确定性三轮问数、3 次独立 Claude Code 会话，每会话同一上下文三轮。使用原模型 DeepSeek-Flash、公共 MCP、原校准只读身份，该身份未获自查权限。保留全部样本，合并计数仅用于说明。按每窗判定，不拼接分位。
- 隔离 Compose 项目串行运行。各窗重启服务和相同初始化脚本的 MySQL，复用同一授权卷。每窗 SQL 回读与[之前 SQL](2027-01-01-req0376/checks.json)结果逐字节一致，题库由[独立夹具](../../../../../../scripts/e2e/lib/mcp-inquiry-performance-demo-oracle.mjs#L60)复算销售额和利润率。[环境指纹](2027-01-01-req0376-attribution/environment.json)含脚本、题库、预算与夹具摘要。Docker NanoCpus、Memory 均为 0，使用宿主共享资源，不主张独享机器。每窗运行前固定回放两个历史请求并逐个验证恢复。
- MCP 运行器的 candidateFingerprint 取自[运行器工作树](../../../../../../scripts/e2e/run-mcp-inquiry-performance.mjs#L1166) `6760eafe4`，反向两窗带 +dirty，只涉及验收文档与证据。保留原始字段，实际受测版本以各窗容器镜像和每次健康采样的 gitSha 交叉核对。该工作树中运行器、题库、预算及排序校验源码与两臂一致。原始文件摘要供核对，仓库只保留脱敏逐次提取。

| 窗口 | MCP 符合预期 | 首个正确结果 P95 ms | 旅程 P95 ms | Agent 全程成功 | 逐轮答案正确 | Agent 逐次墙钟 ms | 哨兵采样 / 事件循环峰值 ms |
|---|---:|---:|---:|---:|---:|---|---:|
| [A1](2027-01-01-req0376-attribution/A1.json) | 20/20 | 1148.35 | 2540.32 | 0/3 | 9/9 | 24683 / 28169 / 23600 | 23 / 261.882 |
| [B1](2027-01-01-req0376-attribution/B1.json) | 20/20 | 1030.44 | 2683.84 | 0/3 | 9/9 | 33954 / 28757 / 31425 | 26 / 159.908 |
| [B2](2027-01-01-req0376-attribution/B2.json) | 20/20 | 705.86 | 1457.29 | 0/3 | 9/9 | 29201 / 24876 / 28449 | 22 / 112.853 |
| [A2](2027-01-01-req0376-attribution/A2.json) | 20/20 | 409.65 | 1151.71 | 1/3 | 9/9 | 26552 / 26482 / 31198 | 22 / 109.052 |

四窗确定性 MCP 共 80/80 符合预期。每窗绝对值通过，原生相对判定均为 SEED_ONLY。按 D8 另算候选相对主干的配对增量，首个正确结果 P95 正序下降 117.91 ms（−10.27%），反序增加 296.21 ms（+72.31%）。三轮旅程 P95 正序增加 143.52 ms（+5.65%），反序增加 305.58 ms（+26.53%）。两项反序均同时超出 50 ms 和 20%。主干样本本身也明显波动，不能只报正序或将反序归为既有问题。

逐次记录的 rpcNames 与 rpcMs 一一对应，未测项保留 null。B2 与 A2 首个正确结果中位数为 393.3 和 384.8 ms，尾部差距明显。B2 第 1 次和 A2 第 5 次分别落在第 19 顺位，首条查询往返约 577 和 361 ms。两窗握手、目录和开题也存在耗时差异。缺少服务端分段，未能分离宿主负载、KTX、缓存与权限复核开销。由 REQ-0376 维护者跟进这一差异，在受控负载下对原场景关联服务端分段并复核正反序，保留 D8。此项不转入参数生成观察。

真实 Agent 共 36/36 轮答案符合独立真值。主干 6 次旅程中 5 次出错，候选 6 次中 6 次出错。正序 A1 与 B1 都失败 3 次，仅比较这两窗为 UNRESOLVED。反序 B2 失败 3 次，A2 失败 2 次，配对脚本据此判新增错误。主干共 5 次工具错误，候选共 7 次，其中 B2 第 2 次旅程先按 `region` 再按 `total_sales` 短名排序，两次均被拒。按旅程只计一次，按调用计两次。小样本显示本次差异，不能据此估计普遍发生率。

[确定性输入](2027-01-01-req0376-attribution/mcp-pair.json)与[计算结果](2027-01-01-req0376-attribution/mcp-result.json)以简单问数首个正确结果核对，另列端到端旅程。[Agent 输入](2027-01-01-req0376-attribution/agent-pair.json)与[计算结果](2027-01-01-req0376-attribution/agent-result.json)保留失败旅程墙钟与错误数。判定器先检查错误，未用失败耗时冒充正确答复耗时或据此计算 D8。每窗仅三次，无正式 Agent P95。

[哨兵](../../../../../../scripts/uat/stability-sentinel.mjs#L614)对 `status_degraded` 计数。B1、B2、A2 健康快照均显示全局策略未降级，KTX 就绪，仅[行权限负控](../../../../../../scripts/uat/seed-scale-compat-identities.mjs#L53) `uat_compat_row_scoped` 降级。[本题只读主体](../../../../../../scripts/uat/lib/p154-readonly.mjs#L49)为 `uat_compat_p154_readonly`。B2 单次 execution 为 unknown，保留该告警与逐项问数结果。A1 有哨兵逐条服务版本与降级标志，未另存该窗口的策略明细，不回填其他窗口的状态。

## 请求归因与后续

在计时后追加[三版单变量回放](2027-01-01-req0376-attribution/surface.json)。取历史两条与本次所有报错参数，按输入摘要去重后共 8 条。对每条保留筛选、维度、度量和排序方向，只将 `order_by.field` 换为已选择的完整标识。三个版本均拒绝原短名，完整标识均返回四区，顺序符合原方向，销售额合计 35850.1895。原题无需用户追加说明。此回放只证明参数差异对查询的影响，未替换原旅程。另跑 [REQ-0284 排序用例](../../../../../../webui/server/__tests__/order-by-alias.test.ts#L255)，17 项通过。

三版给受测身份的十项工具定义和查询工具定义摘要一致，均未列出自查，也未注入[实时核对指引](../../../../../../webui/server/proxy/mcp-proxy.ts#L5192)。主干无 Current Identity 段，另两版有。仅含 0179 的版本与候选的完整握手指引摘要也相同，未发现 0376 为本题新增模型可见指引。

[排序键校验](../../../../../../webui/server/proxy/order-by-alias.ts#L444)接受已声明分组键或度量结果键。实际生成的短名不在集合中，走[派发前拒绝](../../../../../../webui/server/proxy/mcp-proxy.ts#L12126)。[问数指引](../../../../../../webui/config/data-qa-instructions.md#L107)要求沿用已核实的字段，原题没有排序要求。首个已观察的不符在模型提交的参数。暂不能断言模型为什么增添了排序，也不能凭小样本证明失败概率相同。

问数代理维护者按 REQ-0388 核对客户端生成与工具说明。对应改动后，MIP 维护者回到 S4.1 原题重验，按 D6 核对确定性和真实 Agent，逐轮查验同会话真值、零意外工具错误及预算。保留错误排序的负控和修正后合法恢复。共享改动另按差异复核。结果满足 [SC-11](../cases.md) 后方可据测试台收口。正式发布、升级及 CI 均未在本轮执行。
