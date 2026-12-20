# IQC 0.43 夹具、执行器与证据合同

| 元数据 | 内容 |
|---|---|
| 版本 / 日期 | v1.0 / 2026-12-12 |
| 归属 | REQ-0218；[suite](suite.md)；[Spec](../../../../specs/lucy-20261209-inquiry-question-capture-spec.md) 的原 SC-01–12 |
| 状态 | 开发交接设计＋2026-12-18 收口裁决（Q3/Q4/Q5/Q6，方案 A）＋Q4 宿主适配已合入 main（`2e9549c4`）＋live seed／live driver 已交付：测试基建一次性批量授权；夹具档 lean；候选统一 `v0.43.0` @ `f55b9b68` 真实镜像 digest（`sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`）、改前 Base 已冻结（`954e7d14`，`sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`，见[Q5 镜像冻结记录](../../../../reviews/2026-12-18-req0218-req0220-image-freeze.md)）；IQC-12 真实宿主固定本机 mcode cli 0.8.8（Base／候选同宿主同模型）；`iqc-host-capture.mjs` mcode 适配与单测已合入 main；live seed／live driver 已交付；IQC-v043 两轮隔离栈执行 BLOCKED（第二轮 IQC-R0／IQC-03 live PASS、其余 11 项 BLOCKED，见[第二轮报告](runs/2026-12-18-lucy-iqc-v043-second-round/report.md)） |
| 授权 | 本次仅补齐 Spec 套件；原运行开发授权保留；拟新增隔离测试基建按下表登记后取得对应实施/运行授权。**2026-12-18 委托人确认 Q3 方案 A**：一次性批量授权 REQ-0218＋REQ-0220 两份隔离测试基建清单（仅隔离 compose 项目／卷、显式项目名、故障默认关闭并有合法查询正控、结束 `down` 保卷） |
| 最低充分档 | 默认 lean，小批量专属身份/来源；复用既有 Docker named volume 的独立克隆；性能采用主 Plan 同档 A/B，不替代规模合同。选型唯一引用 [scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale) |

## 2026-12-18 收口裁决摘要（Q3–Q6）

- **Q3（授权）**：一次性批量授权 REQ-0218＋REQ-0220 隔离测试基建清单。
- **Q4（宿主）**：IQC-12 真实宿主固定本机 mcode cli 0.8.8（`/Users/zhangxingchen/.minimax-code/bin/mcode`）；Base／候选同宿主同模型；开工前先适配 manifest `host.invocation` 与 `iqc-host-capture.mjs` 日志解析并补单测。
- **Q5（候选）**：统一候选 `v0.43.0` @ `f55b9b68` 的真实镜像 digest `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`（arm64，`project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68`）；改前 Base 已冻结并登记为 `954e7d14`（pre-capture，`sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`，arm64，`project-lucy:uat-baseline-iqc-arm64-0.41.0-20261218-954e7d14`），详见[Q5 镜像冻结记录](../../../../reviews/2026-12-18-req0218-req0220-image-freeze.md)。
- **Q6（夹具档）**：REQ-0218 用 lean；REQ-0220 用 scale（`uat:scale-baseline`=0 且默认 7 天 `inferred_turns ≥ 10,000`），不抬 target-10k。
- 详见 [Q1–Q6 裁决记录](../../../../reviews/2026-12-18-req0218-req0220-closure-decisions.md)。

## 2026-12-19 夹具控制层补充

`scripts/uat/iqc-fixture-control.mjs` 新增 host-side 夹具控制层，只操作 manifest 指定的隔离栈：

- 访问配置：角色／用户 upsert、`defaults.deny_tools` 切换、启用／角色／workloadClass／eval_mark 变更；切换后统一走 `restartLucy` 并等待 health ready。
- 口径会话：按 `cb:<userId>|<tokenHashPrefix>:<sessionId>` 构造 committed／inactive 会话文件，覆盖 ID-A active、ID-F active→inactive 翻转与 K 的 `x-lucy-session-id` 作用域。
- 旅程文件：按 `sag:<identityKey>:<sessionId>` 读写 `journey-*.json`，供 IQC-02 校验 begin 原文落盘。
- 审计夹具：时间列回填与 legacy NULL base 行插入（best-effort；失败由 IQC-10 记为未证）。

seed 已补 ID-B／ID-N 的 legacy `allow` 直配（ID-B：`tables:["*"]`、`tools:[lucy_catalog,wiki_search]`；ID-N：无数据面工具）、ID-U 的损坏作用域会话；live cases 已补 ID-B／ID-N／ID-U／ID-A／ID-F／ID-D／ID-AD／K（`x-lucy-session-id`）与 J（begin 旅程）断言。真实发布 binding 采用 case 内一次性 `publishCaliberBindingAndRestart`／`removeCaliberBindingAndRestart`，避免全局 published 状态污染 ID-I inactive 矩阵。

2026-12-19 隔离栈 smoke：`IQC-R0`／`IQC-03` PASS；`IQC-01` BLOCKED（仅 ID-B 的 `wiki_search` 被产品 `legacyAllow` 隐藏，`lucy_catalog` 与真实 `activeBindingId` 已通过）、`IQC-02` BLOCKED（仅 privacy off／闸门 oracle 未交付）；其余用例仍按各自缺失夹具 BLOCKED，无 FAIL。该 smoke 不改变 `IQC-v043` 的 BLOCKED 判定。

### 2026-12-19 phase smoke

新增 `scripts/uat/iqc-phase-smoke.mjs`：停主栈 → 同 project／volume／ports 以单环境覆盖启 phase 栈 → 跑目标 begin 断言 → 停 phase 栈并恢复主栈。已实测：

- `privacy-off`（`LUCY_STORE_QUESTION_PREVIEW=false`）：PASS，`question_text=null`、`question_text_suppressed=1`、原始码点数正确。
- `budget-off`（`LUCY_QUESTION_BUDGET=off`）：PASS，仅登记 begin 成功且原文落库。
- `legacy`（`LUCY_QUESTION_BUDGET_SCOPE=legacy`）：PASS，begin 成功且原文落库。
- `budget-threshold`（stable，预置 `calls=57` + 固定 `x-lucy-turn-id`）：BLOCKED。首个查询仍把 `calls` 重置为 1（generation 2），说明预算轮次按查询执行 turn 重建；需产品侧 test hook 或 begin 后同窗查询夹具，不得据此记 PASS。

仍未交付、对应 case 继续 BLOCKED：ID-B 的 `wiki_search` 可见性（产品 `legacyAllow` 限制）、ID-F 的 Base 停止提示 oracle、K 的预算读取失败／active begin 插入失败（冻结镜像无专用故障点）、J 的闸门 oracle，以及 IQC-04 上游观测与行权限、IQC-05 预算阈值/续查凭证、IQC-08 Base 对照、IQC-11 性能、IQC-12 真实宿主。不得以本补充宣称 IQC-v043 PASS。

### 2026-12-19 IQC-04／08／11 补充

- IQC-04 行权限：新增 `ID-R` + `iqc_v043_row_policy`（`permission_model_version: 2`，`region='East'` scoped predicate）。`lucy_query` 可见行集合与直连 MySQL `superstore_orders WHERE region='East' AND is_deleted=0` 的 371 行完全一致；带 `question` 参数不改变行集。上游请求体观测（U）仍未交付，IQC-04 整体 BLOCKED。
- IQC-08 Base 对照：新增 `scripts/uat/iqc-base-compare.mjs`，启动冻结 Base 镜像（`project-lucy:uat-baseline-iqc-arm64-0.41.0-20261218-954e7d14`）于独立 project／端口，复制候选 `access.yaml` 后对比查询结果集。候选与 Base 均 4 行且完全一致，PASS。
- IQC-11 性能：同脚本各跑 100 次查询，候选 p95 `286.998917 ms`，Base p95 `288.733458 ms`，候选相对 Base `-0.60%`，满足“不劣于改前 5%”，PASS。
- IQC-12 真实宿主：已修复宿主驱动（禁止 `tool_search`／`bash` 替身、显式使用 `mcp__lucy__*` tool ref、`--max-steps 8`、进程组超时结算、stdout/stderr 文件重定向、`mcp_invoke` 解包）。候选与 Base 两臂均 PASS：候选 q1／q2 各 1 次工具调用，Base q1／q2 分别 3／2 次调用；证据见 `/private/tmp/lucy-uat-20261219/iqc/host-candidate-13/result.json` 与 `/private/tmp/lucy-uat-20261219/iqc/host-base/result.json`。

## 待交付文件与命令

以下是开发验收要求，文件尚未实现时命令必须在就绪检查中失败，不能把本节视为可直接运行的现有工具。

**现状（2026-12-18 第二轮后）**：`scripts/uat/iqc-fixtures.mjs` 的 `check`／`oracle`／`cleanup` 与 **live seed** 已实现（真写隔离 `access.yaml` 的 10 个 `iqc_v043_*` 身份与 2 角色、重启待策略编译生效、逐身份 init＋tools/list 验证、私有 token 文件 0600；`IQC_ALLOW_METADATA_ONLY_SEED=1` 仅用于元数据单测）；`scripts/uat/iqc-driver-lib.mjs` 与 `scripts/uat/iqc-live-cases.mjs` 已交付并接入 `scripts/uat/iqc-suite-runner.mjs`（live seed 后 R0／IQC-03 全部 live PASS；其余用例可 live 的断言实跑并记录，缺失夹具/基线/故障点记 BLOCKED）；`scripts/uat/iqc-host-capture.mjs` 的 mcode 适配已合入 main（`2e9549c4`），规则见下节「2026-12-18 Q4 宿主适配与只读 smoke」。`IQC-v043` 两轮均 BLOCKED，不得空跑 PASS。

### 2026-12-18 Q4 宿主适配与只读 smoke

- `iqc-host-capture.mjs`（已合入 main `2e9549c4`）新增 `mcode` 宿主分支：`host.kind`／`family`／`hostKind`／`name` 声明或二进制名为 `mcode` 时，调用 `mcode exec --cwd <workDir> --model <model> --output-format stream-json --no-ptc --output-last-message <file>`，追问（`isFollowUp` 且已有 session）追加 `--session <sessionId>`；manifest `host.invocation` 数组覆盖仍优先。
- 在 `host-work/.mcp.json` 写入项目级 MCP 声明 `{"mcpServers":{"lucy":{"type":"http","url":"<mcpUrl>","headers":{"Authorization":"Bearer ${LUCY_IQC_BEARER_TOKEN}"}}}}`，由环境变量插值注入 bearer token，不落盘明文；`.mcp.json` 路径与 `configDigest` 记入结果 `host` 证据。
- 日志解析按 mcode `stream-json` 事件适配：`item.type="tool_call"` 的多帧 `item.toolCall`（早期帧无 `input`、后帧补齐）按 `id` 合并为一次调用；`model` 对象规约为 `<providerId>/<modelId>`（实际为 `minimax/DeepSeek-Flash`，`variant=thinking`）；`sessionId` 记为 `threadId` 供追问续接。
- 单测：`node --test scripts/uat/__tests__/iqc-harness.test.mjs` 16/16 通过（新增 mcode 多帧合并解析、mcode 参数拼装、mcode 宿主端到端 `.mcp.json` 与 token 不落盘）。
- 真实宿主只读 smoke（/tmp 隔离 cwd，mock MCP server，未接触项目/生产环境）：`mcode exec` 版本 0.8.8，Base 身份 active 臂 2 题均 attempt 1 PASS，退出 0，`capturePath=begin`，q2 `followUp=true` 且 `--session` 续接成功；解析到的工具名含 `mcp__lucy__begin_question`、`mcp__lucy__query`、`tool_search`。正式 run manifest 的 `host` 须显式记录 `kind=mcode`、`model=minimax/DeepSeek-Flash`、`version=0.8.8`、`configDigest` 与 `instructionsDigest`。

| 待交付文件 | 必须提供的动作 | 边界 |
|---|---|---|
| `scripts/uat/iqc-fixtures.mjs` | `check`、`seed`、`oracle`、`cleanup`；必填 `--manifest <run-manifest.json>`、`--out <dir>` | check 只读且显式 `--phase prepare|resolved`；seed/cleanup 只修改 manifest 中已核对的隔离项目/卷/fixture 前缀；不接受默认 demo 作为写入目标 |
| `scripts/uat/iqc-suite-runner.mjs` | `--profile v043 --manifest <file> --expected <expected.json> --case all --strict --out <dir>`；可选指定 IQC 用例作 Day-0 | all 精确包含 IQC-R0、IQC-01–12；不能混入后继 SC-13–15；未知 case/缺必做/重复 ID 退出 2 |
| `scripts/uat/iqc-host-capture.mjs` | `--manifest <file> --arm base|candidate --identity active|inactive --out <dir>` | 驱动真实宿主并归档日志，不生成替身工具调用；模型名称、宿主版本和每题日志缺失即 BLOCKED |

退出码冻结：0＝所选必做均 PASS；1＝任一 FAIL；2＝NOT RUN/BLOCKED/SKIPPED、前置/授权/证据不全、非法参数。全量结果带 `profile=v043`、`caseSetDigest`、候选与 expected 清单摘要；seed/oracle接prepare，正式runner/host候选接resolved，Base host准备臂接prepare并输出Base附件；部分跑次只能输出子集结论，不得给全套 PASS。故障臂结束必须清除本次武装并重跑 IQC-08 普通合法查询，失败同样阻断。

## Run manifest 与 Base

采用三段输入/输出：`prepare-manifest.json` 在seed前锁定声明输入（源码、owner、隔离目标、身份配置、授权、Base来源、宿主/模型选择）；经build/seed/oracle/Base采样生成不可变 `run-manifest.resolved.json` 并引用prepare摘要，正式runner只接受resolved；候选样本和结果写追加式 `evidence-index.jsonl`，引用resolved摘要，不回写冻结文件。`check --phase prepare` 只校验准备所需字段，允许尚未生成的digest/fixture/Base附件；`check --phase resolved` 缺任一正式运行输入退出2。不得从被测 list/详情接口反推期望值。秘密只由本机私有环境/文件注入，manifest 记录标签或文件引用，禁止保存 Token/Cookie 明文。

| 字段（resolved阶段必填） | 必填事实/校验 |
|---|---|
| `runId/profile/caseSetDigest` | 唯一 runId；profile 固定 v043；精确用例集合与版本 |
| `candidate` | 实际 Git SHA、镜像 digest、KTX 版本、文档集 manifest 摘要；不得用产品版本号代替镜像身份 |
| `base` | 原合同改前镜像 digest/SHA、原样本与环境/夹具指纹、CSV 基线位置；开发起点已含采集/IO 时不能冒充改前 |
| `environment` | compose 文件/override 摘要、解析结果、项目、WebUI/MCP URL、数据库实例、实际可写卷名/内容根；均须与运行时 inspect 一致 |
| `fixture` | seedVersion、fixtureDigest、创建/清理清单、source/Role/Agent 标签及权限快照；重跑复用同一原始数据快照 |
| `identities` | 下表全部 ID 标签、参与度/workloadClass、stable/legacy、预算开关和自动逃生状态；运行时证实，不靠命名猜测 |
| `host` | 本轮按 2026-12-18 Q4 裁决固定本机 **mcode cli 0.8.8**（`/Users/zhangxingchen/.minimax-code/bin/mcode`）；执行前记录实际二进制版本/摘要、明确 model 字符串、配置摘要与 instructions 摘要；`host.invocation` 非交互参数适配与 `iqc-host-capture.mjs` 日志解析适配已在分支 `feat/iqc-host-capture-mcode` 完成并含单测（见「2026-12-18 Q4 宿主适配与只读 smoke」）；正式跑次前须合入并经复核。历史观测 `codex-cli 0.175.0` 仅作对照记录。Base/候选同宿主同模型，不允许 `default/latest` 代替模型身份 |
| `authorization` | 既有运行授权与新增测试基建的逐项证据引用、执行人/有效窗口；缺新增基建授权只阻断依赖该基建的用例，不能伪装整功能未授权 |

Base 分成两个用途并各自判定：原合同改前镜像用于 schema/预算/指纹/性能对照；0.42 冻结基线用于继承回归。二者若非同一 digest 必须分列。Base 与候选只更换镜像，其余数据、配置、宿主和机器限额保持可比；不可比即 BLOCKED，不能拿 0.41 窄套件或另一个模型的成绩补入。

## 身份种子与独立 oracle

seed 只作用于隔离配置副本，用既有配置/API 入口设置并等待当前策略生效。每次状态切换前后保存配置摘要与策略代次，记录具体调用参数和状态结果；所有 Token 仅按标签出现在证据里。

| 组 | 必须构造的种子 | case / 独立真值 |
|---|---|---|
| ID-A/I/U/B | active、inactive、unknown、仅浏览四身份；unknown 必须由真实配置不可解析产生 | IQC-01/02/08：预置工具许可/预算/口径绑定清单，对照 Base 同身份请求；不以候选 tools/list 生成 gold |
| ID-D/AD/N/F | begin deny、active+deny、有效令牌无 Agent、active 已开窗后切 inactive | IQC-01/02：保留原拒绝码、原预算五元组、同请求幂等与失败后合法查数 |
| ID-G/P | integration、满足现评测标记双条件的 probe | IQC-10：脚本从声明身份与请求特征独立计算 call 类别；从关联关系计算 inquiry 类别；另存 immutable base 期望 |
| B | stable/legacy × 自动逃生 on/off；距预算阈值三次；continue 和 new_question 两分支的返回凭证 | IQC-05：Base 取得凭证并保留卷升级；预设阈值与客户端调用清单是计数真值，不从候选预算读数生成期望 |
| S/K | 同/异身份、多会话、无会话、过期/删除键、冲突两个 session header、预算关闭与读取失败、active 插入失败 | IQC-01/02/06/07：预建归属有向图和请求 ID 清单；重启是否接受旧 session 如实记录；参数路径与合法下一步都需成交 |
| Q | Unicode/NFC、空白、换行、8,000/8,001 码点、合成凭据及邮箱手机号 | IQC-03/09：独立纯函数/人工 gold 按 Spec D12 预生成存储文本、码点长度、清洗命中、比较键等价组；不得 import 产品清洗/采集函数作 oracle |
| U/R | 上游请求只读观测、固定行权限谓词及可见主键集合 | IQC-04：成对请求去掉 rpc id 后规范 JSON 相等，结果集合与预置主键清单相等；观测文件可含合成原文，私有附件不进入公共日志 |
| J/T | 旅程预览 on/off、摘要与原话边界、时间回填364/366天 | IQC-02/09：独立读取隔离文件/库，与清理前清单对账；不改真实时钟，清理触发走同一产品入口，不直接删行冒充产品清理 |
| H/M | 固定真实宿主、同题提问/追问、工具测程 | IQC-11/12：保存工具调用原始时间戳、身份与任务；宿主未上报按原规则 FAIL，宿主不可用 BLOCKED；纯 MCP 不替代真实宿主 |

expected manifest 格式至少为 `{schemaVersion,runId,seedVersion,fixtureDigest,identities,inputs,expectedInquiries,expectedCalls,expectedVisibleRows,expectedBudgetSnapshots}`。每个对象有独立 `fixtureKey`；真实库 ID 由 seed 写入回执建立映射，不能从待测筛选/计数结果复制成员。

最小文本 gold：`营业额\n  按区域` 的存储值必须原样保留、原始码点数为9、truncated=false、scrubHits=0；`cafe\u0301` 与 `café` 的比较键同组，但各自存储文本不规范化；8,001 码点样本中第8,001码点后的来源名不得影响候选选表。凭据 gold 使用合成值，固定预期掩码与命中数后再发送，邮箱/手机号保留。

## 基建差集与就绪检查

| 能力 | 当前可复用事实 | 待交付与验收 |
|---|---|---|
| IOR 隔离故障控制面 | 已有投影/响应/终态写入、延迟、停点、暂停、mock 路由等；只在测试开关开启的隔离项目使用 | 复用现有鉴权和事件计数；缺控制能力时报 BLOCKED，不更换成成功桩 |
| IQC 预算读取失败 / active begin 插入失败 | 现有通用 IOR 控制面未证明覆盖这两点 | 新增测试专用一次性故障名、命中事件、次数上限与clear；默认关闭；每次都做关闭态合法查询正控；实施/运行授权逐项记录 |
| 参与度、deny、Agent停用、budget off切换 | 既有配置入口可用，专属身份场景仍需脚本 | 只改隔离副本；check 核对项目/卷和 fixture 前缀；切换后等待生效并记录代次；cleanup 仅删除本 run 资源 |
| 上游请求、旅程与时间回填 | suite 已规定 oracle；独立脚本未交付 | 输出请求规范化前后摘要、时间回填清单、旅程开关两臂；禁止把观测文件输出到产品日志 |
| 原文与预算 expected 生成器 | 仅有产品单测不能替代独立 oracle | 生成后写摘要并冻结，候选执行只消费；oracle 自检包含反例，复制产品函数视为不独立 |
| 宿主/性能采样 | 原合同阈值已冻结，尚无本批两臂实测 | tools/list 与 query 每工具每侧≥100成功；仅登记begin p95≤100ms；保留失败/未发样本，按主 Plan 判p95 |

check 必须先核：实际项目与可写卷互斥；目标 URL/容器/镜像一致；所需策略身份存在；脚本支持全部本次 case；故障开关默认关闭；授权证据齐备；Base/host/expected 摘要有效。任一缺失输出稳定原因码、case依赖清单并退出2；不能给空跑 PASS。

## 执行顺序、证据和恢复

1. 冻结prepare → check --phase prepare → seed → oracle → 冻结expected → Base普通请求/性能/宿主 → 生成resolved（含Base附件）→ check --phase resolved → 候选 Day-0（IQC-08、IQC-11兼容部分）→完整 IQC-01–12 →故障清除与合法问数复测。
2. 每case目录含 `request-list.jsonl`、`client-results.jsonl`、`oracle.json`、只读库/文件投影摘录、assertions、计时及 manifest 摘要；宿主case另有原始工具日志和每题调用次数差值。敏感的合成取值观测附私有文件引用，公共结论仅摘要，不存凭据。
3. 与 ATU 联调的 IQC-10 保存同一 readToken 下追加probe前后的期望类别/ID集合；清理或旧归属变更按0220返回失效，刷新最多一次，合法 query 不受影响。
4. 发生清理、重启或配置切换污染时恢复本 run 的隔离卷/配置快照，重跑 check 和 IQC-08/05合法逃生；回退镜像不能恢复已删除数据。禁止对0.42共享卷运行故障或恢复操作。
5. cleanup → compose down 保留 named volume；最终报告分别给子集和IQC-v043全量结论。后继P1-B不参与此profile，原历史runs不重写。
