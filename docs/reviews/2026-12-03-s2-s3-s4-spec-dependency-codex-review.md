# lucy-v0.40｜S2／S3／S4 Spec 依赖分析 Codex CLI 独立审阅

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 审阅人 | Codex CLI（独立审阅） |
| 审阅对象 | [S2／S3／S4 Spec 依赖关系综合评估](2026-12-03-s2-s3-s4-spec-dependency-analysis.md)＋其 §7 引用的热簇 Spec／Plan／需求池，以及相关配对 Plan、验收合同 |
| 审阅方式 | 本机 Codex CLI，`codex exec`，sandbox=workspace-write（仅允许写本审阅文件），未改运行代码 |
| 分支／HEAD | `lucy-v0.40`／`94435e474821de5342a5fc3224b9501a2075de8a`；以本轮当前工作区正文为审阅快照 |
| 结论 | **退回** |
| 阻塞项 | B1：同一“概念写→Wave-1 写”操作在 0161／0171 正文与 0170／LCR 验收中要求相反的凭据处理；分析报告未给出此直接反例 |
| 非阻塞项 | H1（高）：0165／0172 同文件抢改误判；H2（高）：0172／0173 撞号低估且缺具体路径；N1（中）：软依赖表述遗漏验收证据硬依赖；N2（低）：0120 的实现交集未披露。清单另有计数单位说明，无阶段漏列／错号发现 |
| 授权及证据 | 仅审阅并写入本文件；不修改其他文档或运行代码，不产生或撤销开发授权，不执行 commit／push，不形成 UAT PASS 或可上线结论 |


> **编号映射（2026-12-03／TB-N1／N2，后注）：** 客户作者 Skill 草稿 `REQ-0172-customer-authoring-skills` → **REQ-0180**；作者扩展兼容 `REQ-0173-authoring-skills-extended-compatibility` → **REQ-0181**；完整配置助手 `REQ-0174-ops-full-config-assistant-mcp` → **REQ-0182**。正式池／主列车 `REQ-0172`＝宽角色、`REQ-0173`＝运行去重不变；总计划 `REQ-0174` 仍＝整实例恢复指代／待入池。本审阅正文保留当时撞号证据；下列路径已指到改号后文件，不构成对新编号的既往确权。
## 1. 审阅限制

本结论针对分析报告能否作为依赖与排期依据。报告发现的悬空引用和 B-2 消费方向有正文支持，但“绕过吊销”的表述缺少运行证明，“0165 与 0172 改同一摘要实现”的断言又忽略了明确的前后端边界，故退回修订。**不是要求重开所有 Spec，也不是撤销总实施计划已经记载的四条开发授权。**

已打开分析报告 §7 的全部九项证据路径，核对相关正文，而非采信其 §8 总判；额外核对了 0161／0170／0171／0172／0173／概念／0165 的配对计划或验收条目。28 份清单作头部阶段扫描；P1-78／79、CAV、0120／0121 作相关依赖条款抽样，未对全部 28 份 Spec 做逐条功能终审。

开始时工作区已有已修改文档、未跟踪的 authoring／配置助手草稿及其他文件；全部保留，未将这些改动归于本次审阅。引用行号指本轮工作区，不把 HEAD、既往审阅结论、修订记录或需求正文中的“已补齐”叙述当作当前 Spec 正文。

已读开发治理与四画像规则。本次审阅文件不改变用户路径，四画像各子面均为 `＝`；热簇功能自身的画像判定不在本次全面终审范围。对 B1 同时检查安全与合法用户可用性：避免旧凭据非预期取得写权，也避免将已经合法取得写权的单钥再次强制吊销。

本轮仅执行只读检索、文件读取、阶段／路径核对与本文件写入。源码仅抽查 `webui/server/ops/control-plane.ts:50–135` 的工具元数据；未审查运行检测器实现，未运行构建、测试、lint、Docker、数据库、MCP、浏览器、性能采样或故障注入。下文“冲突”指文档要求冲突，不代表已经复现越权。

### 证据简写

下文 `简称:行号` 均指下列完整路径；Spec 章节同时用于辅助定位。

| 简称 | 路径 |
|---|---|
| 分析 | [docs/reviews/2026-12-03-s2-s3-s4-spec-dependency-analysis.md](2026-12-03-s2-s3-s4-spec-dependency-analysis.md) |
| S161 | [docs/specs/lucy-20261202-lucy-config-control-plane-role-spec.md](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md) |
| P161 | [docs/plans/lucy-20261202-lucy-config-control-plane-role-plan.md](../plans/lucy-20261202-lucy-config-control-plane-role-plan.md) |
| LCR | [docs/qa/uat/suites/lucy-config-control-plane-role/suite.md](../qa/uat/suites/lucy-config-control-plane-role/suite.md) |
| S170 | [docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md](../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) |
| P170 | [docs/plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md](../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md) |
| AOC | [docs/qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md](../qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md) |
| 概念 S | [docs/specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md](../specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md) |
| 概念 P | [docs/plans/lucy-20261109-concept-registry-lucy-ops-control-plane-plan.md](../plans/lucy-20261109-concept-registry-lucy-ops-control-plane-plan.md) |
| S171／P171 | [docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md](../specs/lucy-20261202-control-data-plane-decoupling-spec.md)／[docs/plans/lucy-20261202-control-data-plane-decoupling-plan.md](../plans/lucy-20261202-control-data-plane-decoupling-plan.md) |
| S172／P172 | [docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md)／[docs/plans/lucy-20261202-wide-role-cartesian-elimination-plan.md](../plans/lucy-20261202-wide-role-cartesian-elimination-plan.md) |
| S173／P173 | [docs/specs/lucy-20261202-runtime-work-deduplication-spec.md](../specs/lucy-20261202-runtime-work-deduplication-spec.md)／[docs/plans/lucy-20261202-runtime-work-deduplication-plan.md](../plans/lucy-20261202-runtime-work-deduplication-plan.md) |
| S165／P165 | [docs/specs/lucy-20261202-authorization-summary-ia-declutter-spec.md](../specs/lucy-20261202-authorization-summary-ia-declutter-spec.md)／[docs/plans/lucy-20261202-authorization-summary-ia-declutter-plan.md](../plans/lucy-20261202-authorization-summary-ia-declutter-plan.md) |
| 总计划 | [docs/plans/lucy-20261203-v040-architecture-integration-plan.md](../plans/lucy-20261203-v040-architecture-integration-plan.md) |
| 池 | [docs/backlog/README.md](../backlog/README.md) |

## 2. 对分析报告主张的逐项裁定

| # | 分析报告主张 | 裁定 | 正文证据与理由 |
|---|---|---|---|
| 1 | §1：S2／S3／S4 共 28 条 | **同意文件数，补充计数单位** | 扫描 `docs/specs/`、`webui/docs/` 的阶段格得到 S2=5、S3=13、S4=10。实际为 28 份 Spec／27 个稳定 ID；P1-75 主 Spec 与附件同属 REQ-030-096。附件头部见 `docs/specs/lucy-20261124-p175-degraded-read-ui-contract-spec.md:12–20`。未发现清单阶段错列或漏列，明细见 §3.4。 |
| 2 | §3.1／§7：0161 无 §5.2.1；W-A 为 Wave-1 两工具 | **同意，限定定义依据** | S161:100–107 从 §5.2 直接进入 §5.3，全文无 §5.2.1。W-A 在 §5.2 没有独立枚举定义；结合适用范围及 S161:58–71、92–105，指向 Wave-1 两工具，而非全工具表。分析不应把这个间接范围依据写成 §5.2 已有通用定义。 |
| 3 | §3.1：0170 v1.10 的“首次写”覆盖全部有效 `write:true`，并引用缺失小节 | **同意** | S170:105–112 区分连接写与实例级概念写；§3.4（124–130）明确全登记表聚合、概念只读不算写、旧 Token 持久吊销及扩权复核；126 确实引用 §5.2.1。工具元数据的两项连接写和三项概念写见 `webui/server/ops/control-plane.ts:50–135`。 |
| 4 | §3.1：概念 D24／§4.1.1 与 0170 同口径 | **同意** | 概念 S:80、139–144 以 S170 §3.4 为统一入口，不按工具族分别判首次，已有写权再增概念写不强制重复吊销，142 同样引用不存在的 §5.2.1。概念 S:275 的 SC-23 将首次概念写、扩权、共享 Role、并发和故障恢复纳入验收。 |
| 5 | §3.1：会“可能绕过先持久吊销再授写” | **部分同意风险，修正证明方式** | 0170 和概念正文已经明确禁止首次概念写绕过转换（S170:124–126；概念 S:141–142），不能说它们遗漏了这条要求。仅按旧 W-A 检测器实现会漏概念，是条件推断，非已确认漏洞。当前可直接证明的矛盾是“已有概念写→新增 Wave-1”要求吊销与禁止重复吊销相反，且已进入 LCR-07C，详见 B1。 |
| 6 | §4：0171 继承 0143，旧保护验收后退场 | **同意** | S171:61–67 明确不替代 0143 当前交付、故障注入通过前不撤旧保护；P171:73、86 将切源后 SC-04 重跑与退场放在 T10。总计划:21、54、100 保持此顺序。未发现 0143 必须等待 0171 完成的反向前置。 |
| 7 | §2／§4：0171 继承 0161 共同提交；两条可编排 | **同意依赖边，保留 B1** | S171:64、123–125、160、322 确实继承 §5.2 与 W-A；不是独立另订首次谓词。总计划:51、56 先合 171 共享接口，再合 0161 消费，非共享文件可并行；P171:91 允许缺正式身份时只阻塞相应用例，无“整套 0161 先完成才开工 171”的死环。新的通用谓词与验收必须显式对齐。 |
| 8 | §4：0172／0173 分区清楚，B-2 单向无环 | **同意，限定到任务级** | S172:39–42 将权限序列化／编译／预览／授权视图归 172；S173:43–47 将其余运行路径归 173，T01 消费 172 B-2。S172:128–132 定义权威证明和严格复算；S173:72–75 在 MCP 消费证明并逐请求鉴权。P173:27、36 不要求 171／172 整套完成才开工；总计划:52–53 允许 B-2 接口审查后交付。172 没有必须先取得 173 完整成果的反向门槛。 |
| 9 | §4：0173 沿用／回归 0156／0158／0162／0159，缺证分项 BLOCKED | **同意，不能解释为可跳过自身出口** | S173:45–47、53–55、77–81、140–147；P173:27–29、37–43 按路径保留写前重验、启用表回执、完整／排行分路与正式 Ops 身份。分项 BLOCKED 不阻止其他任务推进，但本条 SC-01–08 仍须齐全，不能据此宣称 173 整套通过。 |
| 10 | §3.2／§5／§6：0165 与 0172 改同一摘要实现，宜强制后排或补 IA-only 边界 | **不同意“同文件抢改”与新增硬排序** | S165:18、189–197、292、307–319 已钉死前端消费既有字段、不改 API／服务端契约；P165:32、36–40 只分配前端投影与断言。S172:58–60、144–146；P172:53 改服务端 `authorization-summary.ts` 的索引与双编译。共享的是端到端功能面，既有文档未要求互斥改同一实现；见 H1。 |
| 11 | §3.3：0172／0173 与 WIP 撞号，0174 也可能撞 | **同意事实，前两项升为高** | 池:25–26 已将 0172／0173 分配给宽角色／运行去重；作者包需求正文各自又在头部使用相同稳定 ID，见 H2 的具体路径。总计划:28 把 0174 用作整实例恢复，未跟踪伞形正文又用作完整配置助手；池当前未列 0174，故后者应记跨文档指代冲突／待核分配，不能说已有两条池记录。 |
| 12 | §2：总实施计划授权不含 0170 | **同意** | 总计划:9 明列 0161／0172／0173，并沿用 0171 授权；S170:18–19、P170:19、28 明确待开发授权。概念 S:9–10、概念 P:8–10 将新增 D24／SC-23 挂 0170 W-B，历史 R4 不覆盖该增量。互相引用不能扩授权。 |
| 13 | §4：0170→0161／概念仅“软依赖”且不吞独立 AC | **部分同意** | 不吞 AC 有 S170:30、107、112、248，P170:32、42 支持；但 AOC-06、AOC-18 明确要求同候选 LCR／概念独立结果指针（AOC:45、79；P170:55），不是可有可无的验收依赖。概念增补与 0170 同一 W-B 协作交付（概念 P:75、93），相互引用不自动构成环。见 N1。 |
| 14 | §4：单钥／双钥不再互相冲突 | **同意当前合同方向** | S170:49–52、75、91–103、132–136 明确允许 data+ops、互斥与拆钥远期；P170:42–45、55–58 不把远期用例作为本波出口。S161:50–51 的纯配置 demo 种子不是全系统混合 Agent 禁令，不能与单钥合同混读。凭据转换仍有 B1。 |
| 15 | §4：099 消费 100 题组，单向 | **同意抽样范围** | `docs/specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md:32、56` 明列 P1-79 owner，缺题／digest 不符使对应场景 BLOCKED；`docs/specs/lucy-20261123-long-followup-question-pack-spec.md:97–108` 定义只读消费、不拥有性能判定。共享协议引用不是必须互等整套收口。未核验题组运行产物。 |
| 16 | §4：CAV 四条无“必须先于”互否 | **同意有限结论，非彼此完全独立** | 探针 Spec `lucy-20261119-memory-probe-diagnostics-isolation-spec.md:32、80` 预留 drain 优先；关停 Spec `lucy-20261119-process-drain-lifecycle-spec.md:40–45` 复用探针及重任务许可；重载 Spec `lucy-20261120-runtime-reload-drain-spec.md:29–40、131` 保留整实例关停预算并测竞争。存在复用与顺序合同，本轮未见相互要求先完成整套的环。路径均在 `docs/specs/`。 |
| 17 | §4：0120／0121 基本独立 | **部分同意** | 未见它们成为主列车协议前置，但 0120 已列 `TableWhitelist`（`docs/specs/lucy-20261127-asset-list-zoom-ux-spec.md:223–231`），与 P173:39 的 T04 有实现交集，见 N2。0121 的非目标不依赖 REQ-0118 入库（`docs/specs/lucy-20261127-semantic-map-canvas-spec.md:194`），本轮不作其全量实现冲突保证。 |
| 18 | §5／§8：“主架构列车无前后矛盾”，仅外接 0170 需处理 | **部分同意无环，不同意绝对自洽** | 任务依赖未发现必然循环；但当前 LCR-07C 已是 0161 必做出口（LCR:39、48），与 S161／S171 的 W-A 首次规则直接冲突。问题已穿入本列车验收，不能仅列成未来 0170 的外部风险。 |

## 3. 分析报告漏判／误判

### 3.1 B1（阻塞）：遗漏反向扩权的直接合同冲突，且冲突已进入 0161 验收

**可重复的文档反例：** 一个 Agent 已有有效概念写授权，旧 Token 已在该首次授予时完成转换，现由所有者为它新增 Wave-1 连接写授权。保留同一枚当前有效 Token，是否允许成交？

| 依据 | 对同一操作的要求 |
|---|---|
| S161 §3／§4／§5.2（58、68–71、102–105）；S171:125 | 按现有 W-A＝Wave-1 范围，从无 W-A 到有 W-A；转换前已签发 Token 必须持久吊销，再显式签发。 |
| S170 §3.4（124–126）、SC-21（245）；P170:42 | 该 Agent 已有控制面写权，新增 Wave-1 是扩权；Admin 复核，原有效单钥继续合法调用，不重复吊销。 |
| **LCR-07C（39）及本套判定规则（48）** | **明确要求**概念写→Wave-1 后原 Token 可预览，未新增整钥吊销；新增用例属于本套 PASS 的必做范围。AOC-18（45）作同样要求。 |

这不是“概念业务工具是否纳入 Wave-1”的问题：同一个 Wave-1 获权操作已经有“必须吊销／保持原有效 Token”两种判据。按工具族分别判断首次，会误拒已经合法获写权的单钥；只改验收或局部旁路而不统一提交检测，又会使不同入口执行不同安全语义。此处符合委托的“安全语义分叉”阻塞尺度。

**报告判断的保留与纠正：** 分析:97–108 抓对了范围未对齐和悬空引用，但举“仅概念写可能绕过”只能说明沿用旧检测器的条件风险；S170 和概念正文恰好明确要求阻止这种绕过。应以本节同请求相反判据为直接证据，并将单纯悬空引用按“高”与安全语义冲突分开，不能把静态推断写成已复现漏洞。

还有一处会制造假闭合的镜像：`docs/backlog/entries/REQ-0161-lucy-config-control-plane-role.md:11` 已称 v0.6／§5.2.1 完成统一，且称待开发授权；同文件:26 又记运行改动已授权，而 S161:7、17–18、100–107 仍为 v0.4／S3／无该小节。**需求正文不能替代缺失的 Spec 正文，也不能用这句叙述把本项关闭。**

**闭合要求：** 在实际 S161 正文补协议复用／覆盖关系（可以采用 §5.2.1），明确 Wave-1 工具交付范围与通用写权转换谓词是两个维度；写清该通用规则何时替代旧 W-A 判定。让 S171 的事务校验及验收引用同一规则，同时核对 P161、LCR-07A／07B／07C、S170 SC-21、AOC-18 与概念 SC-23。至少冻结下列同一组预期：

1. 无写权／仅概念只读→任一有效写权：旧 Token 持久吊销后授予并重签。
2. 概念写→Wave-1、Wave-1→概念写：已有有效写权，所有者复核扩权，不重复整钥吊销。
3. 失去全部写权后重授、共享 Role 多 Agent、两种签发并发顺序及部分失败／重启：统一判定，未确认写权和受影响概念调用受同一恢复围栏约束。

上列是文档闭合与复审要求，不扩大本次写入授权，不把概念业务 AC 并入 0161 的两工具出口。B1 阻塞的是相互冲突规则的联合实施／验收；不据此停止所有非共享任务或撤销四条既有授权。

### 3.2 H1（高）：0165／0172 的“同文件抢改”误判会产生不必要的排期阻塞

分析:112–117、147、156 把同一功能面的关联写成“改同一摘要实现”，再建议增加“0165 只做 IA”的边界。这个边界已经存在：

- **0165**：S165:18、192、292、309–319；P165:32、36–40。前端 `AuthorizationSummary*` 投影和展示断言，既有 API／`rowSummary`／服务端闭口契约保持不变。
- **0172**：S172:144–146；P172:53。服务端 `authorization-summary.ts` 用 Map 与 memo 去除重复查找和双编译；S172:213、215 要求输出与授权语义等价。

本轮证据支持“共同维护既有摘要契约、集成时对照相同金样本”，不支持“必然争改同一文件”或“必须等 172 读模型完工才可做 165”。可按各自授权与文件归属并行准备，在同候选回归时核对字段、排序、计数、部分态、工具级能力与行边界；若后续实质改 API 或前后端契约，再登记新增依赖。**撤回强制后排建议。**

### 3.3 H2（高）：0172／0173 撞号已确认；0174 须区分计划指代与池级分配

分析:119–124 将编号污染定为“中”，未给可核验的冲突文件名。按本次尺度，已确认稳定 ID 撞号应为“高”。具体对应如下。

| ID | 已有归属 | 冲突使用及证据 | 裁定 |
|---|---|---|---|
| REQ-0172 | 池:26；S172:14–16，宽角色去笛卡尔 | `docs/backlog/entries/REQ-0180-customer-authoring-skills.md:1–12`；`docs/specs/lucy-20261203-customer-authoring-skills-spec.md:11、21`；配对作者 Plan:11 | **已确认撞号，高。** 作者包为另一 S1 合同，不能成为 S3 宽角色的镜像或验收归属。 |
| REQ-0173 | 池:25；S173:14–17，运行路径去重 | `docs/backlog/entries/REQ-0181-authoring-skills-extended-compatibility.md:1–12、33–35`；作者包 Spec:201、243–253 | **已确认撞号，高。** 不能因只是后续需求正文就允许复用。 |
| REQ-0174 | 总计划:28 称“整实例恢复” | `docs/backlog/entries/REQ-0182-ops-full-config-assistant-mcp.md:1–11` 及其 Program Spec:20 指向“完整配置助手” | **跨文档指代冲突已确认；池级双重分配未确认。** 当前活跃池、归档池均未检出 0174 行，需核定恢复项的实际登记后纠正计划引用或分配。 |

建议保护已入池 S3 的 0172／0173，先核定空闲稳定 ID，再同步草稿需求正文、Spec／Plan、UAT 和索引中的所有引用；不能只改文件名或误改主列车已有归属。本次不实施改号。

### 3.4 清单与其他非阻塞意见

**阶段核对：28 份文件，未发现漏列、错阶段或现有清单错号。** 分析 §1.2 显示 12 个 ID 行，其中 REQ-030-096 包含主 Spec 与一份 S3 附件，因此 S3 文件数为 13，全部稳定 ID 总数为 27。建议把“28 条”改成“28 份 Spec（27 个稳定 ID，含 1 份附件）”，并补附件文件名，避免误以为新增了独立需求。

| 阶段 | 头部核对结果（路径均在 `docs/specs/`，冒号后为阶段行） |
|---|---|
| S2（5） | REQ-0120 `lucy-20261127-asset-list-zoom-ux-spec.md:10`；REQ-0121 `lucy-20261127-semantic-map-canvas-spec.md:10`；REQ-0159 `lucy-20261202-admin-usage-enter-perf-spec.md:16`；REQ-0165 `lucy-20261202-authorization-summary-ia-declutter-spec.md:16`；REQ-0170 `lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md:18`。 |
| S3（13） | REQ-0153 `lucy-20261201-admin-audit-turns-first-page-spec.md:16`；REQ-0156 `lucy-20261202-publish-content-scan-hotpath-spec.md:16`；REQ-0158 `lucy-20261202-enabled-tables-enter-perf-spec.md:16`；REQ-0160 `lucy-20261202-wiki-skill-enter-perf-spec.md:16`；REQ-0161 `lucy-20261202-lucy-config-control-plane-role-spec.md:17`；REQ-0162 `lucy-20261202-bulk-table-onboard-write-resilience-spec.md:15`；REQ-0171 `lucy-20261202-control-data-plane-decoupling-spec.md:15`；REQ-0172 `lucy-20261202-wide-role-cartesian-elimination-spec.md:15`；REQ-0173 `lucy-20261202-runtime-work-deduplication-spec.md:16`；REQ-030-096 主 Spec `lucy-20261123-interactive-read-resilience-spec.md:9` 与附件 `lucy-20261124-p175-degraded-read-ui-contract-spec.md:18`；REQ-030-098 `lucy-20261123-default-business-context-adoption-spec.md:9`；REQ-030-100 `lucy-20261123-long-followup-question-pack-spec.md:9`。 |
| S4（10） | REQ-0143 `lucy-20261201-authorization-write-liveness-spec.md:15`；REQ-0146 `lucy-20261201-webui-page-trend-spec.md:16`；REQ-0151 `lucy-20261201-role-detail-overview-light-read-spec.md:16`；REQ-0154 `lucy-20261201-access-map-enter-perf-spec.md:16`；REQ-0167 `lucy-20261202-continuous-discovery-webui-switch-spec.md:16`；REQ-030-082 `lucy-20261119-memory-probe-diagnostics-isolation-spec.md:9`；REQ-030-083 `lucy-20261119-heavy-work-capacity-control-spec.md:9`；REQ-030-084 `lucy-20261119-process-drain-lifecycle-spec.md:9`；REQ-030-090 `lucy-20261120-runtime-reload-drain-spec.md:9`；REQ-030-099 `lucy-20261123-mcp-inquiry-performance-baseline-spec.md:9`。 |

| ID／等级 | 漏判或表述问题 | 修订建议与依据 |
|---|---|---|
| N1／中 | “0170 仅软依赖 0161＋概念”没有区分开工顺序与验收证据。 | 可以不等待上游整套完成才设计／开工，但 AOC-06／18 关闭必须有同候选独立证据；见 P170:32、42、55；AOC:45、79。不得靠“软”字跳过 LCR／SC-23，也不得反向要求 0161 整套等待 0170。 |
| N2／低 | 0120 基本独立只适用于语义前置，不等于实现文件互不相交。 | Zoom Spec:223–231 与 P173:39 同涉 `TableWhitelist`，后续若授权 0120，应登记页面／文件负责人和串行合入点；这不是新的安全冲突或必须后排整条的证据。 |

## 4. 最终判定与建议闭合顺序

**最终判定：退回。** 可保留“任务级未发现必然环依赖”“172 B-2→173 快路径单向消费”“0143 新保护验收后退场”“总计划不含 0170 授权”这些结论；应修正首次写权冲突的直接证据、撤回 0165 同文件抢改／强制后排结论，并落实具体撞号路径和等级。

1. **先核定文档基线并关闭 B1。** 核对 0161 的真实版本、缺失 §5.2.1 和误称已定稿的需求正文；在统一谓词、旧规则被替代的时点、双向扩权、恢复围栏与 LCR-07C 之间形成一致正文。协议边界修订按各条既有治理授权办理；本报告不代授权。
2. **并行清理编号与修订分析报告。** 保护池内 0172／0173 归属，核定 0174 指代；分析报告给出完整路径，将“文档事实／条件风险／未验证实现”分开，并明确 28 份文件的计数单位。草稿改号不应反过来阻塞已有主列车非共享任务。
3. **实施依任务接口接续，不按整条 ID 排成死串。** 保留总计划:51–56 的编排：171 共享提交／激活接口先行，0161 种子／模板等非共享部分可并行；共享写路径串行合入。172 提交／索引对接 171，先完成并审查 B-2，随后交给 173 T01 消费。173 严格重验及独立 T02–T06 不必等待前两条整套完成；分进程 Ops 正式取证须满足 171 写转发和 0161 正式身份。
4. **0165 依各自授权与稳定 API 组织前端任务。** 取消“必须排在 0172 之后”的新增硬前置；保留前后端同源契约、金样本和同候选回归。0170 与概念新增转换仍待其独立开发授权，验收时必须挂 LCR／概念独立结果。
5. **最后执行原有退场与独立验收。** 171 T10 切源、故障注入、完整 SC-04 与回退证明后再撤旧保护；各套件分别判定，缺证分项保留 BLOCKED／NOT RUN。此次静态审阅不改变任何 UAT 现值。

本次仅落盘本审阅文件；分析报告与所有源文档均未代修。复审应核对实际修订正文和验收预期，不能凭补上章节号、更新修订记录或既有终审链接判定关闭。
