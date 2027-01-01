# REQ-0375 · Lucy Ops MCP 自动调用配置作者 Skill · v0.6 交叉评审

2027-01-01 · Codex 独立复核 · [需求](../backlog/entries/REQ-0402-ops-authoring.md) · [Spec](../specs/lucy-20261231-ops-authoring-spec.md) · [Plan](../plans/lucy-20261231-ops-authoring-plan.md) · [UAT](../qa/uat/suites/req0375-ops-authoring/suite.md) · [收口跑次](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-close/report.md) · [版本范围](../backlog/ops-authoring-0461-scope.md)

## 1. 结论

**退回定点修订与补证。现有证据支持两端自动调用，不能支持全部必验项均通过的 S5 结论。** 建议暂停采信本条作为 v0.46.1 放行依据。保留原跑次与有效断言，本报告不改阶段、测试台、授权或代码。

治理人员能通过单个 MCP 连接看到作者实际执行。但按合同订单题，只把退款率的分子和分母调换，正确结果从 2.5% 变成 4000%，准备接口仍返回 `ready`，建议进入预览。撤去独立口径后，内置审查仍通过，离线作者要求待核。另有批内审计与实际交付结果不一致，以及实例归属和真实中断证据不足。未观察到本次反例引起配置提交或越权写入。

| 优先级 | 项目 | 复核判定 | 处置 |
|---|---|---|---|
| P1-01 | SC-02/03/04/13 · 已有候选口径 | 已复现误判 | 修复候选与独立口径的比对 |
| P1-02 | SC-07/12/13 · 缺独立依据 | 已复现误判及离线差异 | 保留原预览，撤销无依据的通过结论 |
| P1-03 | SC-06/13 · 关联草稿的审计 | 已复现响应与持久记录矛盾 | 按最终依赖结果落审计 |
| P1-04 | SC-11/13 · 实例与策略 | 标识不能区分同路径实例，逐条证据不足 | 分开验证操作隔离与审计归属 |
| P1-05 | SC-04/11/12 · 写者中断 | 真实进程中断未获证实 | 补一次原约定场景或提交原始记录 |
| P2-01～03 | SC-14 时限、SC-12 恢复条件、文档一致性 | 两项边界已复现，一项文档冲突 | 明确合同及复验边界，校正现值 |

P1 表示重签前应处理的功能问题或必验缺证。P2 列出边界和维护项。优先级仅适用于本评审，未调整需求池优先级。

## 2. 审阅基线与限制

- **选件依据。** 远端只读核对 `feat/req0375-ops-authoring` 与本地一致，HEAD 为 `888d8a634ceffa1312fa78e8f335acfe125bd981`。远端 main 为 `a6470e2c3`，共同祖先 `ebb37a749`，主干独有 20 个提交、功能分支独有 19 个。结论限功能分支，未做合并演练。与主干共同改动的文件包括 Dockerfile、CI、测试索引及 package.json。
- **同号冲突。** 本机另一分支 `chore-train-capacity-lightweight@4366df032` 的 `docs/backlog/entries/REQ-0375-metric-discovery-match-and-failure-hints.md:5–10` 将同号用于指标发现缺陷，明确 S0、无独立 Spec。此处审阅有配对套件的 Ops 需求。建议两线汇合前由需求台维护人统一编号，按路径核对所有回链，不将任一条的阶段或结论套给另一条。
- **合同口径。** 以 Spec:26–44、54–58、247–268，Plan:74–80、97–101，[用例](../qa/uat/suites/req0375-ops-authoring/cases.md):9–46 和套件:24–38 为准。按原承诺核对三条路径、六项作者及 14 个 SC。按[范围单](../backlog/ops-authoring-0461-scope.md):29–47 单列整版工作。需求台:132、Spec:14、Plan:13、测试台 INDEX:64、e2e-ledger:32、套件:3 记录 S5/PASS。下文区分原判和本次独立结论。
- **证据边界。** 使用本分支已有跑次和从 HEAD 导出的隔离副本，复用本机依赖。复测到执行器、prepare 处理器、直接预览作者工作线程及内存 SQLite。处理器沿用仓内合成角色和 authority 测试替身。未访问客户环境，未重跑 Docker、真实宿主、整版 MIP、发布或交付。没有将单测当成新 UAT。无 WebUI 改动，浏览器不适用。
- **引用约定。** 下文服务端短文件名位于 [webui/server/ops](../../webui/server/ops/)，测试位于其 `__tests__/`。[close](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-close/report.md) 和 [v06](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v06/report.md) 分别指本轮收口和前轮复验的归档目录。行号均指上述 HEAD，其他分支单独标注。

## 3. 发现列表

### P1-01 · 复核候选时，只要正确分母列出现在表达式中，写在分子也能通过

**承诺。** Spec:77、124–130、220–226 要求对照独立业务依据。SC-03 覆盖证据冲突，SC-04 覆盖只审不改。cases:11 的显式负控集中在缺分母、分元、占位和关联，漏了分子分母俱全但位置错误。

**复现。** 取 [authoring-engine.test.ts:20–46](../../webui/server/ops/__tests__/authoring-engine.test.ts#L20) 的订单材料和目标。先生成正确 YAML，再以有语义写权、无旧 overlay 的身份发起 `intent=review`。固定独立材料，只改候选。真实引擎接入 prepare 处理器，替身记录审计入参。另用 SQLite 按 [fixtures:38–40](../qa/uat/suites/req0375-ops-authoring/fixtures.md#L38) 的两行整数分独立计算，除法显式转实数。

| 仅改变候选 | 独立核算或期望 | 实得状态与下一步 |
|---|---|---|
| 原稿 | 400 元，1000 / 40000 = 2.5% | ready，preview |
| 交换退款率分子和分母，保留 NULLIF 与原说明 | 40000 / 1000 = 40，即 4000%，应指出矛盾 | ready，findings 为空，semantic_review passed，preview |
| 只删 refund_rate，保留 sales_amount 和 row_count | 显式要求的退款率未交付 | ready，findings 为空，preview |
| 只删销售额的 /100 | 单位错误 | needs_review，UNIT_MISMATCH，fix_candidate |
| 恢复原稿 | 2.5% | ready，preview |

**定位。** [authoring-engine.ts:4025–4032](../../webui/server/ops/authoring-engine.ts#L4025) 从候选已有度量开始遍历。[4114–4144](../../webui/server/ops/authoring-engine.ts#L4114) 只在材料没有显式表达式时编译预期，并用整条表达式的 `includes` 检查分母列。反转后该列还在。已有 [1490–1517 的反转回归](../../webui/server/ops/__tests__/authoring-engine.test.ts#L1490) 测的是 create 时两份材料相互矛盾，未走带 candidate 的 review。prepare 的 [1490–1497](../../webui/server/ops/authoring-prepare.ts#L1490) 将 ready 映射到原预览工具。

**关闭条件。** 在明确请求的度量范围内逐项核对存在性。对已支持的简单 SUM 比率按来源、分子、分母、系数及零值保护核验；无法判断时提示待核。把上表加入 SC-03/04，覆盖文本与结构化依据、已有候选和改正后再审。错误稿保持原字节、定位到度量、不可自动衔接预览。保留正确稿短路径。无需通用 SQL 等价判定。

### P1-02 · 无独立依据的成品在内置审查中仍被判为 ready

**交叉依据。** Spec:82、182、209、226 与 [REQ-0360 Spec:78](../specs/lucy-20261229-author-quality-spec.md#L78)、[离线审查规程:83](../../.cursor/skills/lucy-semantic-reviewer/SKILL.md#L83) 一致要求缺依据标待核。原合法直接预览允许继续走显式确认。

**实测。** 同一 887 字节订单 YAML，SHA-256 为 `f56812b7e4872a4a0b13a342578b6ff4ef2623a1a7a61af554a70da6ef6b698e`。去掉独立材料与原件后，离线 `review.py semantic/orders.yaml --mode project` 退出 1，报 REVIEW、NO_RULES 及 WEAK_DESCRIPTION。内置 `executeAuthoring` 和真实 worker 的 `runDirectAuthoringPreview` 均报 ready、空发现，预览审计入参也为 ready。换成倒置公式后两个内置入口结果不变。这里仅检查预览作者阶段，未发起写入。

**定位。** [authoring-engine.ts:3922–3932](../../webui/server/ops/authoring-engine.ts#L3922) 要求候选度量数为零才发 NO_RULES。即便忽略度量数，[807–814](../../webui/server/ops/authoring-engine.ts#L807) 也把任意非空 source 算作已有结构化定义，而[直接预览:568–578](../../webui/server/ops/authoring-preview.ts#L568) 填入固定的 `direct_preview`。离线 [review.py:138–141](../../.cursor/skills/lucy-semantic-reviewer/scripts/review.py#L138) 对缺少规则直接报待核。现有[对拍夹具:838–855](../../scripts/gates/authoring-parity.fixtures.mjs#L838) 用无度量 overlay，未覆盖完整成品。

**关闭条件。** 分开记录结构检查和独立业务依据。只有候选或路由标签时返回 needs_review 和 NO_RULES，仍返回原合法预览与确认路径。将有度量的完整 YAML 加入离线对拍及 SC-07/13，补相同候选带独立材料的正控。不得直接沿用客户端自报的核验状态。

### P1-03 · 前置目标审计失败后，依赖草稿已撤回，库中仍显示 ready

**复现。** Spec:82、210、232，cases:14、21、45。对 `[semantic(orders), procedure(subject=orders)]` 使用真实作者、真实 `writeAuthorAudit` 和 better-sqlite3 内存库。两项材料分别取上述订单和 [规程正例:617–631](../../webui/server/ops/__tests__/authoring-engine.test.ts#L617)。正常、只拒绝第 0 行 INSERT、恢复三轮的两项结果依次为 ready/ready、unavailable/unavailable、ready/ready。

故障轮中，规程的响应含 DEPENDENCY_BLOCKED，无候选，摘要为空。同一 request_id 下唯一持久行却是 target_index=1、status=ready、候选摘要以 `f855af33105c` 开头。未见候选外发。影响在于后续追溯会把已撤回结果计作成功。

**定位。** [authoring-prepare.ts:1946–1995](../../webui/server/ops/authoring-prepare.ts#L1946) 逐条插入，失败仅改当前项。[2441–2450](../../webui/server/ops/authoring-prepare.ts#L2441) 在写完后再传播依赖状态，[1805–1826](../../webui/server/ops/authoring-prepare.ts#L1805) 清除依赖项候选，已落库行没有随之更新。

**关闭条件。** 对同一依赖组先确定最终可交付结果，再一致持久化，或明确分列执行结果与交付状态。逐项核对返回状态、摘要、错误类别及重试指引。分别验证父项在前、在后、单行失败及故障解除，保留无关独立项。原单项全失败用例继续保留。

### P1-04 · 同路径实例的执行记录不可区分，收口材料也缺逐项目标的策略代次

**定位与实证。** Spec:120、212、232 和 cases:39 要求两条路径可逐项核对实例和策略。[authoring-context.ts:5–8](../../webui/server/ops/authoring-context.ts#L5) 仅对 projectRoot 求摘要作为实例标识。两套独立卷的容器均可使用 [Dockerfile:84](../../Dockerfile#L84) 默认的 `/data/lucy`。prepare:1963 和 [ops-tools.ts:1235](../../webui/server/ops/ops-tools.ts#L1235) 共用此来源。

复算 close/audit.jsonl 共 422 行，`instance_sha` 只有一个值，未包含 `policy_generation` 或可比对的代次字段。close/traces.jsonl:154 的 E 预览可联到 audit.jsonl:166，但其标识与另一个栈的 :272 一致。数据库列确实存在（[authoring-audit.ts:181–188](../../webui/server/ops/authoring-audit.ts#L181)），不能从脱敏文件推断源库全部为空。外实例计划实际报 ops_plan_not_found，支持该操作被隔离。没有跨实例写入证据。

**关闭条件。** 提供同路径不同实例可区分、同实例重启稳定的服务端身份依据。用两组同路径卷验证，保留策略代次的脱敏等值标记，逐项关联 prepare、预览、拒绝和恢复。若已有未归档来源，先补可复核对照。制品预检未执行的请求单列，禁止补造作者成功记录。

### P1-05 · 终态写入失败后重启，未覆盖约定的写者进程中断

[用例:32、38](../qa/uat/suites/req0375-ops-authoring/cases.md#L32) 明确要求已认领、未终态时中断写者进程，重启后先查原操作，再按原键续办。close/report.md:25、32 和 close/b0.md:9 复用 [v06/report.md:53](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v06/report.md#L53)。原记录为 SQLite 触发器阻断终态写入，原调用已返回 SQLITE_CONSTRAINT_TRIGGER，随后移除注入、重启，得到 recovery_required。v06/uat12-traces.jsonl:71、70 分别记录故障和同键调用，后者仅见握手、列工具和提交重试。

这组记录支持待恢复状态得到保留、原键未重复生效。现有材料无法确认写者在处理中被中断，也缺同一链上的重启后先查证据。故判该子断言**缺证**，不推断运行时重复写入。补原始时间线或仅补一笔隔离操作，关联认领、进程退出、重启、原操作查询、同键结果、作者记录增量及目标读回。保留原 SQLite 故障证据，不追加整库恢复。

### P2-01 · 五秒执行预算按目标重置

Spec:211 规定 prepare 单请求作者执行最多 5 秒、总预算 8 秒。Plan:47 与 cases:46 缺多目标累计时间的明确对照。[authoring-prepare.ts:2079、2216、2303–2345](../../webui/server/ops/authoring-prepare.ts#L2303) 逐项计算 `min(5000, 剩余总预算)`。[authoring-pool.ts:442–445](../../webui/server/ops/authoring-pool.ts#L442) 对单个作业计时。隔离处理器以遵守取消信号的延时替身模拟两个无排队作业，各 2653 ms，合计 5306 ms，仍为 ready/ready。这是预算逻辑复现，未测得生产负载下的性能退化。按冻结口径累计执行时间，补单项未超、合计刚超、总时限及超时后恢复对照。

### P2-02 · 启动即缺件与运行中临时缺件的恢复条件不同

[authoring-engine.ts:20–21、296–319](../../webui/server/ops/authoring-engine.ts#L296) 在首次加载时固定清单与摘要。仅在独立归档副本先移开清单、首次导入引擎、恢复原文件。[assertAuthorManifest](../../webui/server/ops/authoring-artifact.ts#L115) 已通过，同进程 revision、rulesDigest 仍为 unavailable，新进程恢复 `20261229.8`。[prepare:2110–2117](../../webui/server/ops/authoring-prepare.ts#L2110) 会继续判不可用。cases:44 只覆盖先有有效 v2 再临时失效。建议把冷启动所需的服务端恢复步骤和复验写清，不要求用户重装或改角色。若承诺原进程恢复，需连同工作线程验证。

### P2-03 · Plan 的现在时与收口报告矛盾，另有未并入的资源口径

- Plan:13、39 写已收口，[Plan:43](../plans/lucy-20261231-ops-authoring-plan.md#L43) 仍写历史恢复、中断续办与 MIP 尚未闭合。建议给历史段落加阶段和日期，当前结论统一回链逐断言判定。
- 另线 `docs/spec-uat-0375-1231@2e2b24df2` 的 fixtures:7–9 写入 2C/4Gi，未进入本次 HEAD。现行 fixtures:7、33 指定 lean 和同条件记录资源，[close/mip.md:7](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-close/mip.md#L7) 明写无额外资源限制。按 `origin/main@a6470e2c3:docs/qa/uat/scale-baseline.md:20` 对在途合同保留原判据。本次结果不可标作最低配置通过，不据此追溯否决全部历史跑次。
- fixtures:9 要求记录 Codex CLI 实际模型，close/report.md:9 只记录默认模型、具体标识未核实。按套件:22 区分已配置别名、实际返回标识和未披露项，补采可得值，避免把未核实视作已经锁定。

## 4. 未发现问题与可复用证据

| 范围 | 本次核到的事实 | 结论边界 |
|---|---|---|
| SC-01/02/03 | close/traces.jsonl:107、229 两端盲测均给出准备和预览，:108–109 的 B 先读取、待核后再准备并预览。v06/uat12-traces.jsonl:12、35 各自补答前后为 needs_input → ready | 支持自动路由与同会话补答，未用最小客户端替代真宿主 |
| SC-04/05/06 | v06/report.md:30–32、52 有两类历史预览及 Wiki 边界。uat12-traces.jsonl:16–20、39–43 保留两端单项、双项和组合任务，Codex 中间待核仍可见 | 沿用相应成功路径，组合审计失败另见 P1-03 |
| SC-07/08 | close/traces.jsonl:160、165 取消会话只至预览，:103、226 确认会话各有一次提交。close/checks.json 保留读回。ops-batch.ts:541–562 走 v2 计划与审计同事务，失败明示降级 | 准备和预览分离，原确认、旧请求兼容仍应保留 |
| SC-09/10 | [工具注册](../../webui/server/mcp/tool-registry.ts#L791)、[授权派生](../../webui/server/ops/ops-grants.ts#L717)和[投影](../../webui/server/proxy/acl.ts#L3171)可定位。close/report.md:30–31 有同身份恢复及双 profile 记录 | 未发现须另配业务 Skill 通道才能使用准备工具的依据 |
| SC-11/12 | ops-batch.ts:633–656、1056–1085 区分已认领恢复与新认领。已成交重放、失效制品和旧写者各有记录 | 不把已成交重放等同处理中断 |
| SC-13/14 | close/audit.jsonl 的 422 组 request_id、target_index 无重复，passed 且检查数不足的步骤为 0。748 个性能观测均符合各自预期 | 执行次数和耗时可核，不代表业务口径正确或正式发布门禁通过 |

## 5. 补充验证与重签顺序

1. **证据复算。** close 的 229 条轨迹共提取 293 个不同的作者请求号，289 个可关联审计。余 4 个位于 traces.jsonl:155、222、223，分别是制品预检两次和观察钩子失败两次，均 unavailable，未计成功。性能基线 352、候选 396，各含 44 次预期拒绝。去掉 warm0 后每侧 40 次，问数中位 575.51 → 578.12 ms，合法预览 32.195 → 36.175 ms。只支持该同栈对照。uat16 的引擎及测试文件 SHA-256 与 close/report.md:14 一致。
2. **既有检查。** Node 22.20.0。分支原检因未安装本地依赖找不到 TypeScript，隔离副本首轮缺 setup 和 src，补齐同一 HEAD 后重跑。通过临时解析本机 TypeScript 执行 `npm run lint:spec-suite`，strict 违规 0，legacy 告警 36，241 条勾连违规 0。隔离副本 `npm run lint:authoring-parity` 通过 36 例，11 条已登记差异。Vitest 对 authoring-engine、prepare、preview、pool、audit、stale 和 req0375-v05-batch 共 7 文件 145/145 通过。新增对照独立于该分母。
3. **最小复验。** 先按 P1-01/02 增加带成品、无依据、错公式和正确恢复的负控。沿用 authoring-prepare.test.ts:75–100、165–204 的合成环境，将 runAuthor 接真实 executeAuthoring。P1-03 在正常轮建表后，仅让内存库中 target_index=0 的新增审计失败，按同一请求号读回其余行。再做实例归属与单笔中断补证。上述复验均可用原 lean 订单夹具。
4. **重签。** 由维护者对照修订差异，按 suite.md:28–34 逐项决定复用和重测。两个干净宿主各复演受影响的复核、补问与合法预览，最小 MCP 核实缺依据标记、依赖故障和恢复。若改变共享池或授权投影，再复验相应 MIP 路径。保留原失败、未评与有效成功记录，完成独立复核后再按治理同步状态。整版候选、开线、合并及交付另行决定。
