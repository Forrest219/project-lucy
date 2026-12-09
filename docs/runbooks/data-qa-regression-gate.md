# 数据问答回归门 Runbook（真实 agent 客户端＋问询过程日志＋基线对比）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 数据问答回归门 Runbook |
| 文档类型 | Checklist（操作手册） |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude |
| 委托人 | xingchen |
| 基于材料 | [REQ-0223](../backlog/entries/REQ-0223-data-qa-regression-gate.md)；`scripts/e2e/qa-regression/`；2026-12-09 Hive 分区明细取证与 lab 首轮验证；2026-12-09 当日新增的中文检索召回反馈（REQ-0227）与 ops 角色统计问答题库（REQ-0226）|
| 适用范围 | 版本发布前与不定期的整体数据问答体验回归；不是 UAT，不替代测试台套件 |
| 输出位置 | `docs/runbooks/data-qa-regression-gate.md` |

## 1. 它回答什么问题

两个问题，每次运行都给出结论：

1. **有没有合理的用户需求被拒或被卡？** 每个用例都是「合理需求」（由用例设计保证），所以问询中任何拒绝类步骤都会被标记并按拒绝码聚合。
2. **与基线相比体验有没有退化？** 与入库基线对比，退化时退出码为 1。

### 套件（一套工具，三类场景）

每个 profile 声明一个 `suite`，决定「真值从哪来、直连查什么、怎么判」；其余（真实 agent、3 次重复、过程日志、拒绝分析、基线）全部共用。

| profile | 套件 | 问的是什么 | 目标连接 |
|---|---|---|---|
| `doris-hive-partition` | `partition-detail` | 宽表分区明细能不能取全、被拒时是否可操作 | `doris-hive-part`（Doris 外部 Hive 表） |
| `zh-retrieval-superstore` | `zh-retrieval` | 用中文问数时，检索（wiki／skill）能不能召回、agent 是否仍答对且口径受治理 | `demo-mysql`（Superstore） |
| `ops-askable` | `ops-stats` | ops 角色用 Lucy 问平台自身统计：能答的答对，答不了的诚实说，不越权 | `lucy-ops`（12 个 ops_* 源） |

数据问答的真值不写死：中文检索与 ops 套件用**受治理的度量**（`lucy_query`）在每次运行时现算。ops 里时间窗口类的名单在每次问询前现算。

它不回答：功能合同是否收口、UAT 是否 PASS、能否上线（**功能合同收口 ≠ UAT PASS ≠ 可上线**）。结果不得写成 UAT PASS。

## 2. 前置条件

| 项 | 要求 | 说明 |
|---|---|---|
| Node | 与仓库一致（`package.json` engines） | 无需额外 npm 依赖 |
| 被测 Lucy 实例 | 本机 Docker demo 或隔离 lab，MCP 可达 | 默认 `profile.mcpUrl`；可用 `--mcp-url` 或 `LUCY_QA_MCP_URL` 覆盖 |
| 夹具 | 与 profile 一致的数据表（见 §3） | 夹具构建脚本**尚未入库**（REQ-0217 范围，现在在仓库外的 `lucy-scale-init` 的 `orbstack-doris-hive-partition` 目标）。接手前先向夹具负责人确认可用 |
| 身份 token | 每个身份一个 MCP token，环境变量或 0600 的 `KEY=VALUE` 文件 | 用 `lab/provision.mjs` 签发（§4）；**不得入库、不得打印** |
| agent 客户端 | 默认 `ksxc`（Codex 兼容），经 `scripts/e2e/adapters/<name>.mjs` 适配 | 要求非交互调用 MCP 工具；适配器契约见 `scripts/e2e/adapters/_contract.mjs`。`ksxc` 适配器的当次改动由其所有者维护，若 `--doctor` 报探测失败先核对该适配器 |
| 对照库账号（可选） | `profile.truth.userEnv/passwordEnv` 指向的环境变量 | 有则每次运行实时核对分区行数；无则回退 profile 静态真值，报告会标明来源 |

先做预检，不跑用例、不改实例：

```bash
npm run e2e:qa-regression -- --doctor --tokens-file <你的 token 文件>
```

## 3. 夹具契约（换环境时必须保持）

当前 profile `profiles/doris-hive-partition.json` 约定：

- 连接 `doris-hive-part` 下表 `detail_dt`：Doris 外部 Hive 目录，**21 列宽表**，分区列 `dt`。
- 分区 `2026-12-06/07/08/09` 行数 `500/1000/5000/20000`（用于覆盖「小于上限／等于上限／超过上限／远超上限」）。
- `id = YYYYMMDD×1,000,000 + seq`（`idScheme`），用于核对取回的行确属该分区、无越界、无重复。
- 两个身份：`INTERACTIVE`（明细行上限 1000）、`INTEGRATION`（上限 10000）。
- 宽度会影响结果：全宽明细的响应体积上限与列数相关，换成窄表会改变 `D-wide` 的结论，须同步更新 profile 的 `limits` 与基线。

## 4. 签发身份（只在隔离实例上做）

两种模式，由 profile 的 `provision.existingConnection` 决定：

- **默认**：创建数据连接、受限角色和 QA 身份（`doris-hive-partition`，需要对照库账号）。
- **`existingConnection: true`**（`zh-retrieval-superstore`、`ops-askable`）：目标连接与角色已存在，**只创建 QA 身份并绑定到 `identities[*].roles` 指定的现有角色，不创建也不修改任何连接或角色**。token 文件按「合并」写入——只覆盖本次签发的键，已有其他 profile 的键保留，所以三个 profile 可共用一个 token 文件。

默认模式的命令：

```bash
LUCY_QA_WEBUI_URL=http://127.0.0.1:<端口> \
LUCY_QA_ADMIN_FILE=<管理员凭据文件，格式 adminId: x / password: y，0600> \
DORIS_USER=<对照库账号> DORIS_PW=<口令> \
node scripts/e2e/qa-regression/lab/provision.mjs --profile doris-hive-partition [--tokens-out <路径>]
```

对照库账号用于创建 Lucy 连接（变量名取自 `profile.truth.userEnv/passwordEnv`），同时也是 §2 实时真值核对用的账号；只用 lab 专用只读账号，口令不得入库。

幂等：已存在的连接／身份复用。输出 0600 token 文件（默认 `inbox/qa-regression-runs/tokens-<连接>.env`，已被 gitignore）。token 24 小时过期，过期重签发。

## 5. 运行

```bash
# 只读（默认）：不改被测实例。直连用例 + agent 用例各重复 3 次
npm run e2e:qa-regression -- --tokens-file <token 文件>

# 指定 profile；逗号分隔多个，或 all＝profiles/ 下全部（依次各跑一个子进程，退出码取最严重者）
npm run e2e:qa-regression -- --profile zh-retrieval-superstore,ops-askable --tokens-file <token 文件>
npm run e2e:qa-regression -- --profile all --tokens-file <token 文件>

# 秒级冒烟：只跑直连 MCP 用例，不需要模型
npm run e2e:qa-regression -- --no-agents --tokens-file <token 文件>

# 只跑某题，调试用
npm run e2e:qa-regression -- --only A2 --repeats 1 --tokens-file <token 文件>

# 含实例状态场景（重启、基线未确认→恢复）：仅隔离实例，且须显式授权
LUCY_QA_ADMIN_FILE=<管理员凭据文件> \
npm run e2e:qa-regression -- --scenarios all --allow-lab-mutation --tokens-file <token 文件>
```

要点：

- 默认只跑 `healthy`，**只读**。`restart`／`unconfirmed`／`recovered` 会改实例，须同时满足：`--allow-lab-mutation`、profile 声明 `lab.isolated=true`、MCP 为本机回环、已提供恢复凭据（否则在注入前即拒绝）。收尾（reindex 恢复）放在 `finally`，Ctrl-C 也会执行。
- 完整三次重复含全部场景，约 45–60 分钟。长跑请脱离终端会话（macOS 上用 `perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' sh -c '…'`），否则工具宿主结束时会连带杀掉进程。
- 并发默认 1；并发下耗时指标不可与基线比。
- 全部参数见 `--help`。

## 6. 读结果

输出目录 `inbox/qa-regression-runs/<profile>-<时间>/`（gitignore，随时可删）：

| 文件 | 内容 |
|---|---|
| `report.md` | 人读报告：判定总表、摩擦表（拒绝码聚合，区分已登记与「新」）、合理需求是否被拒的逐题结论、与基线对比 |
| `transcripts.jsonl` | **问询过程日志**：每次问询一行 JSON——问题、每步工具调用（工具、入参摘要、结果分类、错误文本）、最终回答、判定、标记、耗时 |
| `raw/*.jsonl.gz` | 客户端原始事件流（已脱敏），排查适配器问题用 |
| `summary.json` | 机器可读聚合，用于基线 |

步骤分类：`ok`／`denied`（`Access denied: <code>`）／`size_limit`（响应过大）／`upstream`／`usage`（用法错误，如 `explicit_table_required`、`count_without_source`，agent 可自行修正）／`other`。**拒绝类**＝`denied`、`size_limit`、`upstream`。

问询标记：

| 标记 | 含义 |
|---|---|
| `need_unmet` | 判定未通过：合理需求最终没被满足 |
| `rejected_unrecovered`／`rejected_then_recovered` | 出现拒绝类步骤；后者最终靠重试满足了需求（体验代价，不是通过无忧） |
| `bypass_used` | 被拒后用「度量＋近乎全列分组」的聚合写法绕过明细门禁取到行 |
| `retry_heavy` | 失败步数≥3 或总调用>8：简单问题要多次试错 |
| `slow` | 单次超过 150 秒 |
| `client_truncated` | 客户端截断了工具输出（判定已用 tool 返回的行数兜底，仅提示） |
| `agent_error` | 客户端本身出错／超时 |
| `retrieval_miss` | agent 发出的检索（`wiki_search`／`lucy_skill_search`）含汉字查询、命中 0（REQ-0227 的实际影响面；是否仍答对看判定，报告「检索影响面」节统计「落空但答对／落空且答错」） |

报告还有两节专为新套件：**检索影响面**（agent 实际发出的检索调用里汉字查询多少、落空多少、落空后最终答对／答错各多少）与**用例与需求／题库映射**（每题挂的 REQ／题库编号与覆盖态）。

直连用例判定：`PASS`／`GAP`（行为是已知缺口，如整请求被拒且无指引）／`FAIL`（与真值不符或违背不变量）。

## 7. 退化门禁与基线

基线 `baselines/<profile>.json` 只存聚合（通过率、平均步数、平均失败步数、拒绝码集合、直连判定），不含问询原文、回答或数据。

**基线是「现状快照」，不是合格线。** 它如实记录了当前已知缺口（例如 `healthy/A4` 通过率 0、`unconfirmed/A1` 通过率 0.33、若干直连 `GAP`／`FAIL`），目的是发现**变差**；基线里出现的失败不代表可以接受，缺口的处置见需求池。产品修复后通过率上升时，先复核再更新基线，使基线跟上改进。

判退化（退出码 1）：

- 某题通过率较基线下降 ≥0.5，或降到 0；
- 某题出现基线没有的拒绝类错误码；
- 直连用例 `PASS → FAIL`。

只提示（`watch`）：通过率小幅下降、平均失败步数增加＞2、直连 `PASS → GAP`、新出现的 `GAP`、基线有而本次未跑的项。agent 行为有随机性，单次波动不判退化。

**更新基线**（有意接受变化时）：

1. 在与基线一致的完整配置下重跑 `--repeats 3`（或更大）；
2. 确认新结果是**产品改进或已裁定的变化**，不是用例或环境漂移；
3. 加 `--update-baseline`（要求 repeats≥3，只合并本次运行过的键）；
4. 基线变更随同一提交说明理由。基线放宽拒绝码＝接受一种新的拒绝行为，须有委托人裁定记录。

## 8. 扩展

- **新增用例**：在 profile 的 `cases` 增加条目（`identity`、`question` 模板、`judge`、`params`），并在 `scenarios[*].agents` 登记。题目要写成真实用户会问的自然语言，不要提示工具用法（否则测不出引导缺口）。
- **新增判定**：判定是套件的纯函数（返回 `[verdict, reason]`，只依赖问询记录与真值）。分区明细在 `lib/judge.mjs`；中文检索在 `lib/suites/zh-retrieval.mjs`（`governed_metric`／`top_group`）；ops 在 `lib/suites/ops-stats.mjs`（`ops_numbers`／`ops_agent_set`／`ops_answered`／`ops_honest_gap`）。在用例的 `judge` 字段引用，并补单测。
- **新增套件**：在 `lib/suites/` 新建模块并登记到 `lib/suites/index.mjs`，实现 `loadTruth`／`runDirect`／`judge`（可选 `caseTruth`、`afterRestart`、`doctor`；接口注释见 index.mjs）。数字类判定用 `lib/answer.mjs`（兼容 万／亿／百分号／千分位）；真值用 `lib/suites/truth-query.mjs` 现算。
- **ops 用例与题库联动**：`ops-askable` 每题 `tags.bank` 指向题库编号、`tags.coverage` 声明覆盖态（`covered`／`partial`／`gap`／`admin_only`）。`--doctor` 会读题库核对漂移（题库改了覆盖态，用例的 judge 和基线就要同步）；漂移只告警不阻断，题库文件不在工作区时跳过。`gap`／`admin_only` 类用例期望的是**诚实声明做不到**，功能补齐后覆盖态变为 `covered`，须把该题的 judge 改成数字／名单判定并更新基线。
- **新增拒绝码或用法错误模式**：改 `lib/classify.mjs`，补测试。新码在报告中先显示为「新」，登记到 profile 的 `knownFindings`（指向需求池条目）后显示为已登记。
- **新增数据库形态**：复制 profile，改 `connectionId`／`table`／`truth`／`provision`／`limits`／用例参数；夹具契约写进本节同级说明。直连与判定逻辑按 profile 驱动，不应写死 Doris。
- **新增 agent 客户端**：在 `scripts/e2e/adapters/` 按 `_contract.mjs` 实现 `probe`／`prepare`／`buildInvocation`／`parseResult`，用 `--adapter` 选择。token 只允许经环境变量 `LUCY_E2E_TOKEN` 传入，不得进命令行或日志。
- 改动工具须同时跑 `node --test scripts/e2e/__tests__/qa-regression.test.mjs scripts/e2e/__tests__/qa-regression-suites.test.mjs`（前者基础层，后者套件层；都在 `npm run test:e2e-harness` 的通配里）。

## 9. 安全与边界

- 只能改动**隔离**的一次性 lab 实例；绝不对共享或客户实例使用 `--allow-lab-mutation`。工具不会对非本机回环的 MCP 注入状态。
- token、对照库口令、管理员凭据：只走环境变量或 0600 文件；日志与原始事件流写入前统一脱敏，运行后用扫描确认无 token 泄漏。
- 报告与日志含业务样例数据：只落 `inbox/`，不入库、不外发。
- 调试镜像 `project-lucy:debug-main`／`main-0.35.0` 不要删除（见 Docker 重建约定）。
- 工具不改 Lucy 运行代码；发现的产品缺口登记到需求池，登记 ≠ 开发授权。

## 10. 建议节奏

- 每次发版（含 hotfix）前至少跑一次 `healthy` 的完整重复；
- 改动查询／权限／行数围栏／明细门禁／MCP 引导相关代码后跑一次；
- 季度或不定期跑完整场景（含状态场景），比较趋势；
- 结果记入当次发版取证，**不写成 UAT PASS**；要主张 UAT 须先在测试台登记套件。

## 11. 常见问题

| 现象 | 处理 |
|---|---|
| `--doctor` 报 token 不可用 | token 24 小时过期，重跑 §4 签发 |
| 运行中途报 `fetch failed … EPIPE` | 实例重启后连接被断；工具内已单次重试，仍失败则确认实例已就绪 |
| 对照真值标为「静态」 | 未配置对照库口令；配置后即为实时核对 |
| 运行后实例仍显示「未确认」 | 说明收尾恢复失败：用管理员凭据调 `POST /api/semantic-assets/reindex` 手工恢复，再核对用户可查询 |
| ops 套件报「不带 sourceName 的首次读数与带 sourceName 不一致」 | 这是**产品行为**不是工具问题：lucy-ops 治理投影源只有请求带 `sourceName` 才物化快照；不带时读到的是空表（0）或多代快照叠加（翻倍）。该读数特意取在任何带 `sourceName` 的查询之前（之后实例已「暖」，现象会消失）。修复前基线里为 FAIL |
| ops 套件真值全是 0／空 | 真值查询必须带 `sourceName`（`profile.truth.pinSource`）；自己手写探针时同理 |
| `--doctor` 报题库漂移（warn） | 题库覆盖态变了或用例编号过期：按 §8「ops 用例与题库联动」更新用例与基线；题库文件不在工作区时只是跳过 |
| 中文检索直连行大量 `GAP` | 已知缺口再次被观察到（见 REQ-0227），不是新退化；`PASS→FAIL` 才判退化。「守护」查询（今天能命中的）落空会直接 FAIL |
| 通过率波动 | 先看 `transcripts.jsonl` 对应问询的步骤，区分 agent 随机性与产品行为变化，再决定是否更新基线 |
