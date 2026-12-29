# v0.45.1 自主问数专题独立终审

| 项目 | 记录 |
|---|---|
| 日期与对象 | 2026-12-29 · [专题方案](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md) · REQ-0356～0359 |
| 基线 | docs/agent-inquiry-design-20261229 · S1 提交 `062d3e46a` · 对照主干 `21e5b9b0a` |
| 方法 | 文档作者负责修订。独立终审使用 Codex CLI 无历史会话、只读模式，分轮核对需求、代码合同、Plan 与套件。冻结前由作者另行复算[原始证据](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#offline)，复审读取脱敏结果。 |
| 授权 | 委托人要求专题级终审及 S2，继续暂缓开发。v0.45.1 是发布目标。无开发、运行验收、合并或上线授权。 |

## 逐项结论

| 需求 | 合同与计划 | 用例 | 独立裁定 |
|---|---|---|---|
| [REQ-0356](../backlog/entries/REQ-0356-empty-result-field-guidance.md) | [Spec](../specs/lucy-20261229-empty-result-field-guidance-spec.md) · [Plan](../plans/lucy-20261229-empty-result-field-guidance-plan.md) | [SC-01～09](../qa/uat/suites/req0356-empty-result-field-guidance/cases.md) | READY · S2 · v1.0 |
| [REQ-0357](../backlog/entries/REQ-0357-business-source-discovery.md) | [Spec](../specs/lucy-20261229-business-source-discovery-spec.md) · [Plan](../plans/lucy-20261229-business-source-discovery-plan.md) | [SC-01～09](../qa/uat/suites/req0357-business-source-discovery/cases.md) | READY · S2 · v1.0 |
| [REQ-0358](../backlog/entries/REQ-0358-nonempty-result-coverage.md) | [Spec](../specs/lucy-20261229-nonempty-result-coverage-spec.md) · [Plan](../plans/lucy-20261229-nonempty-result-coverage-plan.md) | [SC-01～09](../qa/uat/suites/req0358-nonempty-result-coverage/cases.md) | READY · S2 · v1.0 |
| [REQ-0359](../backlog/entries/REQ-0359-dimension-value-discovery.md) | [Spec](../specs/lucy-20261229-dimension-value-discovery-spec.md) · [Plan](../plans/lucy-20261229-dimension-value-discovery-plan.md) | [SC-01～09](../qa/uat/suites/req0359-dimension-value-discovery/cases.md) | READY · S2 · v1.0 |

## 首轮退回与复核

首轮均为 BLOCKED。四个编号对应不同决策点，保留独立合同。下表以首轮意见编号追踪修订。

| 编号 | 反例与风险 | 修订后可核对的边界 | 复核入口 |
|---|---|---|---|
| B1 | 单凭两案无法证明各项独立提效，原稿又要求终审前证明收益 | 对照留存回包、定义和实际参数，限定可证事实。未证实的节省、自动推断、新服务均不进入承诺。配置或宿主可解决时停止平台扩展 | [专题 §7](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#offline)、各需求决定和 Plan 评审依据 |
| B2 | 角色切换无法构造同源同版的字段暴露差异 | 来源、行权限用角色，列差异用发布快照或视图。撤权前后分测，对尚未释放的敏感内容复验授权。已发出的字节无法撤回 | [字段暴露](../specs/lucy-20261107-semantic-source-field-exposure-spec.md) D6、D9，四套夹具和 SC-06 |
| B3 | 仅夹具页声明环境档位 | Spec、Plan 和套件统一 lean，复用隔离具名卷，小批量自建，当前不启栈 | 配对文档验收夹具栏 |
| B356-1 | 字符串、第九项和行策略列均可能误导字段建议 | [装配](../../webui/server/proxy/mcp-proxy.ts)只用可核对的用户列。替代列来自宿主本轮已读的可见定义，缺证降级 | [去值摘要](../../webui/server/proxy/audit-privacy.ts)与 0356 SC-01、06、08 |
| B356-2 | 固定“公司、产品线”在无关来源复现错误 | 无依据用中性三条建议，保留范围冲突、无工具与保真跳过。盲测重复错误与人工换列分开 | [原建议](../../webui/server/proxy/question-experience.ts)与 0356 SC-02～05、07、09 |
| B357-1 | 声明不接受 query，缓存键不能证明过滤，offset 不能证明 cursor | [0252](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) 负责兑现同身份声明、实际命中、游标。未满足时阻断定向路径，保留空参与直查 | [工具投影](../../webui/server/mcp/tool-profile.ts)、[缓存](../../webui/server/proxy/catalog-cache.ts)与 0357 SC-02、04、05、09 |
| B357-2 | 换输入顺序可能被重排抵消，去掉非代表项会漏页 | 核对最终排序变化，截断前匹配，仅分配原页内描述，成员、顺序和游标保持不变 | [描述分配](../../webui/server/proxy/source-descriptions.ts)与 0357 SC-01、03、04、08 |
| B357-3 | 甲的读取权与乙的查询权混用，合法描述原文误判为泄露 | 区分发现、读定义与执行。只对装配引入的隐藏对象判泄露，原文引用另交治理 | [目录 D4b](../specs/lucy-20261107-catalog-business-semantics-spec.md)与 0357 SC-06、09 |
| B358-1 | 相同去值摘要可对应不同目标 | Lucy 披露当前可核事实，宿主核对跨轮组合。留痕问句不进入执行，禁止用改写前摘要证明生效值 | [核对块](../../webui/server/proxy/answer-verifiability.ts)、[0218](../specs/lucy-20261209-inquiry-question-capture-spec.md)与 0358 SC-01、05、08 |
| B358-2 | 聚合 NULL、空列计数与明细有行无值混淆，遗漏时段仍断言全天有效 | 独立判断存在、值、用途和时点，截断不排除目标，充分证据可直接作答 | [既有实验](2026-12-16-req0247-rowperm-capability-gap-experiments.md)与 0358 SC-02～04、09 |
| B359-1 | 相同请求无法据参数判断要候选还是明细 | 两次原始行相同，宿主仅在找值时按可见原值组合展示。精确名称和非完整短名分测 | 0359 SC-01、03～05、08 |
| B359-2 | 行键缺失、已合并或只取部分时虚构六行 | [已发布粒度](../../webui/server/proxy/detail-grain.ts)与独立行键作正控。无可靠明细时沿用拒绝或合并披露，不自动分组 | [明细投影](../../webui/server/proxy/detail-result-projection.ts)与 0359 SC-02、04、06、09 |

## 依赖与可行性

已知来源可绕过 0357，已知准确值可绕过 0359。0356 只在成功且严格零行时提供建议，不代查值。0358 可用固定非空回包独立验收。候选结果同样受覆盖范围约束。拒绝、断连和行数未知都不作业务否定。

三套查询类合同复用既有查询与初始化指导。0357 的定向部分有硬前置，当前缺少同会话可用性证据，不能承诺已具备交付条件。四套 SC-07 均区分工具、宿主、最终答案及首败后的恢复，按真实环境记录本地 MCP 对照。若涉及共享缓存、调度、执行、权限热路径或跨请求放大则升级专项 MIP。

## 架构与画像复核

核对[架构框架 §1、§4](../roadmap/lucy-20261212-product-architecture-framework.md)、[架构裁定](../governance/arch-decisions.md)和[愿景](../governance/vision.md) §1、§5、§6。MCP 总纲 v0.10-draft 整体仍为草稿，按已决 ADR-01～04、ADJ-004／005 保留默认规范名、历史别名、明细双轨及现有问题入口。权限总纲 v1.0 的 AUTH-02～06、08 约束完整授权分支、知识隔离和发送前重验。治理面 v1.1 的资源边界不变，无新增工具、持久操作或协议授权。现行依据与本轮范围无未决冲突。

按[画像 §6.1](../governance/user-personas.md)逐问核对。

1. P1 问数面由目录、查询与指导触达。P2 语义和授权面由已发布定义与权限交接触达。P3 运行观察面核对审计。P4 口径质量与业务结果面依赖可证范围。依据见上表代码入口和 SC-06、07。
2. P1 从自行猜测转为得到有依据的提示与限定结论，预期 ↑。P2 继续维护同一套定义与授权、P3 沿用现有审计、P4 保留正式口径，均为 ＝。正向变化待实测。
3. 未判 ↓。指定来源、准确值直查、普通空查恢复及完整明细路径均保留，任何一项受阻须按相应 SC 退回。
4. 同一画像受影响子面无方向冲突，未触发最差口径下调或强制产品级复核。
5. 无遗漏画像。未改变 P1 报告入口、P3 交付运维面、WebUI 或导航，无交互合同和浏览器验收增量。

## 终审结论及验证边界

独立 R2 复核 R1 的 3 项共同阻断和 9 项专项阻断，四项均为 READY，剩余设计阻断 0。审阅范围为基于 `062d3e46a` 修订的 25 份文档及相关代码合同。复审提出两项非阻断建议，定稿时已采纳。0356 SC-08 补充摘要字段或操作符被省略，正控使用合规标识。0357 SC-02 补充空参目录按原顺序截断，定向页明确标注对 030-023 D6 的限定扩展。

四项 v1.0 终稿确权至 S2，待另行开发授权。文档复核包括八份单文件严格检查、Spec 套件、阶段镜像、测试台及三台账勾连。四套各 9 条用例，测试台均为 NOT RUN。设计确权不改变 REQ-0252 的状态，不等于 UAT 通过、已合入主干或已发布。
