# REQ-0192 S5 收口执行计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | S5 收口执行计划 / **v1.1** |
| 日期 / 功能编号 | 2026-12-08／**REQ-0192**（P1 辅线，不入核心分母） |
| 状态 | S5｜收口登记已完成（2026-12-08。检查点 A＝改跑 r4；检查点 B＝接受 kscc。证据 [r4](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/report.md)） |
| 授权边界 | 委托人授权按本计划执行收口文书。不改 `webui/server/**`、不改 `@kaelio/ktx`、不改 WebUI、不放宽 Spec 09 §7 安全回归臂与 REQ-0119 SC-06 字节背压。步骤 0 的提交须另有一句「可以提交」。检查点 A、B 未同意前不得把 Spec／INDEX／池改成 S5。收口 ≠ 可上线 ≠ 0.40 核心完成 |
| 验收 | Spec `SC-01`–`SC-09` 逐条有证据位置；SC-06 正文已改成 2026-12-06 收窄门槛；S5 收口记录写明检查点 A、B 的原话；状态镜像与 lint／`pm:gaps:sync` 当场退出码全 0 |
| 关联 | [Spec](../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) · [实施 Plan](lucy-20261205-mcp-query-limit-user-autonomy-plan.md) · [正文](../backlog/entries/REQ-0192-mcp-query-limit-user-autonomy.md) · [Suite](../qa/uat/suites/mcp-query-limit-user-autonomy/suite.md) · [r3 报告](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-06-cursor-qla-r3/report.md) · [REQ-0205](../backlog/entries/REQ-0205-r1-smoke-contract-drift.md) · [0162 收口样例](../reviews/2026-12-07-req0162-s5-closure-record.md) |

## 目标

在证据充分时把 `REQ-0192` 从 S4 收口到 S5。证据或裁定不足则停在 S4，并写明缺哪一条。不改运行代码。

## 开工前置

开炮前先重跑下面三条，把结果写进收口记录。v1.0 写过的 `dd28cea5`／65 个提交已经过期，不得再引用。

```bash
git rev-parse --short HEAD
git rev-list --count aa368ae0..HEAD
git diff --stat aa368ae0..HEAD -- \
  webui/server/proxy/query-limit-policy.ts \
  webui/server/runtime/workload-class.ts \
  webui/server/proxy/identity.ts \
  webui/server/admin/tokens.ts
```

冻结时（2026-12-08，`lucy-v0.40` @ `d24b6c2f`）的对照值与收口后复核（`c4eb60b2`）：

| 项 | 冻结值（`d24b6c2f`） | 收口后复核（`c4eb60b2`） |
|---|---|---|
| `aa368ae0..HEAD` | **71** 个提交（其中 39 个触及 `webui/server/**`） | **73** 个提交（其中 39 个仍触及 `webui/server/**`；新增 2 个提交均不触 `webui/server/**`）。`aa368ae0..dd28cea5` 的 65 只作废锚，不写入收口记录 |
| `query-limit-policy.ts`、`workload-class.ts` | 零 diff | 零 diff |
| `identity.ts` | +5 | +5 |
| `tokens.ts` | +56／−23 | +56／−23 |

若 HEAD 已离开 `d24b6c2f`，或上表任一格变了，先改本计划的冻结表，再进入步骤 2。`query-limit-policy.ts` 或 `workload-class.ts` 出现 diff 时，选项 A 失效，只剩选项 B。收口后新增的 `34580a18`（步骤 0 冒烟脚本与 r3/r4 证据入库）、`c4eb60b2`（文档链接修复）均不改合同执行面。

镜像哈希以开炮时的 `docker run … shasum` 为准。v1.0 记载过镜像内 server 文件＝`aa368ae0`、镜像内冒烟脚本＝工作区修正版；本版没有重跑，收口记录不得照抄那句。

## 已核实事实

| 事实 | 证据 |
|---|---|
| r3 候选镜像 `sha256:3962a78e…`，`BUILD_REVISION=aa368ae0…-dirty` | [r3 报告](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-06-cursor-qla-r3/report.md) |
| `workloadClass` 在 `aa368ae0..HEAD` 的文本差异是 Hive `maxRows` 一行的行尾逗号（diff 里表现为删一行、加一行） | `git diff -U1 aa368ae0..HEAD -- webui/server` |
| 同一调用点旁边新增了 `signal: clientGone.signal` 与 `beforeExecution` 准入。`maxRows` 表达式只多了逗号。另一处 `resolveQueryLimitPolicy(identity.workloadClass).maxLimit` 无 diff | 同上 |
| 工作区冒烟修正尚未提交：`.mjs` +14／−若干，`.test.mjs` 约 +85。改的是并发拒绝码集合（纳入 `question_budget_concurrency_exceeded`）和 `forbiddenToolRejected`（纳入 `tool_absolute_deny:<tool>`）。没有改 `limitCapped` | `git diff -- scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` |
| 步骤 0 的 7 个路径都还在工作区（4 个已修改、3 个未跟踪） | `git status --short`（2026-12-08） |
| Spec `SC-06` 仍写「冒烟实跑通过」，状态行仍写「仍缺全绿双档冒烟」。套件已按 2026-12-06 裁定收窄必过项。两处口径还没对齐 | Spec §3 与 [suite.md](../qa/uat/suites/mcp-query-limit-user-autonomy/suite.md) |
| Spec 头部「目标版本」仍是「待定」；需求正文已挂 `v0.40.0` | Spec 元数据表与 [REQ-0192 正文](../backlog/entries/REQ-0192-mcp-query-limit-user-autonomy.md) |
| `docs/README.md` 有两条 REQ-0192（一条较短、一条带 r2 NOT PASS） | 文档地图中的两条同名 Spec 链接 |

SC-08 的五份文档是否仍含 `integration=10000`，开炮时用 `rg` 再确认一次，不沿用 v1.0 的检索结论。SC-09 的 lint／`tsc` 必须在步骤 4 当场重跑。

## 步骤分解

下一句只需要两段裁定，然后才能做步骤 4：

- 检查点 A：`接受 r3` 或 `改跑 r4`
- 检查点 B：`接受 kscc` 或 `不接受 kscc`

### 步骤 0：证据链落盘

先消除两件事：已提交的 suite 与工作区 INDEX 不一致，以及 r3 证据还不可复现。

须入库的路径：

1. `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`
2. `scripts/smoke/lucy-r1-mcp-contract-smoke.test.mjs`
3. `docs/qa/uat/suites/mcp-query-limit-user-autonomy/suite.md`
4. `docs/qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-06-cursor-qla-r3/`（报告与 `evidence/`）
5. `docs/qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-06-qla-smoke-diagnosis.md`
6. `docs/backlog/entries/REQ-0205-r1-smoke-contract-drift.md`
7. `docs/backlog/entries/REQ-0192-mcp-query-limit-user-autonomy.md`（只含本步已有的目标版本改动；S5 阶段码留到步骤 4）

提交范围就是这 7 项。工作区里还有大量无关改动，不要求全库干净。未听到「可以提交」则停在本步。

选项 A 和选项 B 都要先完成这一步。r4 使用的冒烟脚本必须是这次提交后的版本。若当场改了脚本又未提交，跑次里要写下宿主脚本的 `shasum -a 256`，并在收口记录标明证据依赖该哈希。

### 步骤 1：SC 证据表（只读）

| SC | 证据 | 不得当成证据的东西 |
|---|---|---|
| SC-01–SC-03 | `webui/server/__tests__/mcp-query-limit-user-autonomy.test.ts` 13/13（r3 `evidence/unit-vitest-qla.log`）。SC-01／SC-02 另加 r3 双档 `limitCapped`、schema、guardrails | 邻套绿、单测代替缺掉的实机臂 |
| SC-04 | 同上单测里的审计 `rowCap` 断言。收口记录点出断言名；单测没覆盖 `rowCap=2500` 且非误判 `truncated` 时，本条标缺证 | 只用 `limitCapped` 冒烟顶替审计断言 |
| SC-05 | 单测中的字节背压用例，加上 r3 双档安全臂全 pass：`forbiddenTableRejected`、`rawSqlRejected`、`deniedToolsHidden`、`negativeSamples`、`forbiddenToolRejected` | 四区订单数 |
| SC-06 | 按套件收窄门槛判 **PASS WITH FINDINGS**。必过项全 pass。`toolSurface`、`toolSchemas`、`beginQuestion` 仍 fail，归 REQ-0205。脚本 `exit=1` 原样保留。Spec 正文同步见步骤 4 | 把整脚本写成 PASS，或隐瞒 `exit=1` |
| SC-07 | 安全无退化＝上一行的双档安全臂。载体 benchmark 等检查点 B。四区订单数 `232/371/213/184` 只证明问数结果与 r2 相同，不证明安全无退化 | 用这四个数代替安全臂；在检查点 B 之前把 kscc 写成已通过 |
| SC-08 | 开炮时 `rg` 确认 `docs/SYSTEM_HANDBOOK.md`、`docs/user-guide/integration-mcp-python-java.html`、`docs/user-guide/integration-mcp-python-java.md`、`docs/user-guide/mcp-reference.html`、`webui/docs/09-lucy-r1-mcp-tool-contract.md` 含 `integration=10000` | v1.0 的旧检索 |
| SC-09 | 步骤 4 当场的 lint、`tsc --noEmit`、定向 vitest 退出码 | 2026-12-07 的「基线已绿」 |

缺一行就标缺证，不进入步骤 4。

### 步骤 2：检查点 A（候选人裁定）

问题是：REQ-0192 的合同执行面与当前 HEAD 是否等价。不是问 `webui/server/**` 是否与 HEAD 逐字节相同。

收口记录里的等价论证只写开炮时复核仍成立的句子：

1. `query-limit-policy.ts` 在 `aa368ae0`、HEAD、镜像三处哈希一致。
2. `maxRows` 表达式只多了行尾逗号。
3. `workload-class.ts` 零 diff。
4. 镜像内 server 文件等于 `aa368ae0`；镜像内冒烟脚本等于步骤 0 提交后的版本。docs 不进镜像。
5. 残余风险照写：`identity.ts`、`tokens.ts` 在候选之后改过，虽未改 `workloadClass` 字面，但同在 Token／身份路径上。Hive 调用点新增的 `signal` 与 `beforeExecution` 也写进残余风险。

- **选项 A「接受 r3」**：上面 5 条加上残余风险写入收口记录，采信 r3。
- **选项 B「改跑 r4」**：从当时 HEAD 的干净 worktree 构建镜像（`gitDirty=false`），冒烟脚本用步骤 0 已提交的版本，配方沿用 r3 的 QLA-R0–QLA-03。

未收到选项 A 或 B，不进入步骤 4。

### 步骤 3：检查点 B（载体裁定）

| 项 | 套件授权 | r2 | r3 |
|---|---|---|---|
| 载体 | Claude Code | Claude Code（`/Users/forrest/.local/bin/claude`，本机已不存在） | kscc 1.3.8（本机 `claude` 的 zsh alias，模型 `glm-5.3-flash`） |
| 候选 | — | `ea4e8da5`／`sha256:467d9230…` | `aa368ae0-dirty`／`sha256:3962a78e…` |
| 退出码 | — | 0（约 268 s） | 0（18.842 s，`num_turns=5`） |
| 问数结果 | — | 232／371／213／184 | 相同 |

- **接受 kscc**：QLA-03 载体臂记 PASS，并写明它是本机 alias 的实测，不是原路径上的 Claude Code，也不是经典 Hermes。
- **不接受 kscc**：载体臂保持待裁定，不升 S5。

r2 与 r3 不是同一候选。r2 的 Claude Code 记录只作历史补充，不能写成 r3 的同候选重跑。

### 步骤 4：S5 登记

检查点 A、B 都同意，且步骤 1 无缺证之后才做。

**a. 新建** `docs/reviews/2026-12-07-req0192-s5-closure-record.md`（沿用 0162 样例的元数据表）：

- 判定表覆盖 QLA-R0／01／02／03 和 SC-01–SC-09。
- SC-06 写 PASS WITH FINDINGS，保留 `exit=1` 和三项 fail。
- SC-07 分成三列：安全臂、载体裁定原话、问数结果对照。问数结果对照不叫「安全无退化」。
- 单独一节「已知漂移（REQ-0205）」：`toolSurface`、`toolSchemas`、`beginQuestion`。
- 单独一节「候选论证」：步骤 2 的 5 条加残余风险，加上委托人选项 A 或 B 的原话。选 B 时改为 r4 的镜像摘要与 `gitDirty=false`。
- 边界：≠ 可上线；≠ 0.40 核心完成；漂移继续由 REQ-0205 跟踪。
- `concurrencyGuardrail` 里 7 笔并发子请求出现 `-32003 KTX upstream unavailable`：单独列为 Finding，建议另入池。它不并入 REQ-0205，也不挡住本条 S5。

**b. Spec 先改合同，再改状态。** `docs/specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md`：

- 版本 v1.0 → v1.1。Changelog 写明：SC-06 改为套件必过项（`limitCapped` 双档、`forbiddenTableRejected`、`rawSqlRejected`、`deniedToolsHidden`、`negativeSamples`、`forbiddenToolRejected`）；其余三项 fail 与 `exit=1` 归 REQ-0205，不改写成整脚本 PASS。
- 「日期 / 目标版本」从「待定」改为 `v0.40.0`。
- 状态行改为 S5，删掉「仍缺全绿双档冒烟」和「≠ 功能合同收口」。保留「≠ 可上线」。测试台链接改到 r3（选 B 则改到 r4），判定写 PASS WITH FINDINGS。

**c. 其余镜像一次改齐。** 按条目找，不按行号。

| 文件 | 改什么 |
|---|---|
| `docs/plans/lucy-20261205-mcp-query-limit-user-autonomy-plan.md` | 头部状态改为 S5 镜像 |
| `docs/plans/lucy-20261207-req0192-s5-closure-plan.md` | 本文件状态改为「S5｜收口登记已完成」 |
| `docs/backlog/entries/REQ-0192-mcp-query-limit-user-autonomy.md` | 阶段与授权边界改为 S5 |
| `docs/backlog/README.md` | REQ-0192 行阶段码 `S4｜` → `S5｜` |
| `docs/README.md` | 两条 REQ-0192 并成一条，写 S5 与 PASS WITH FINDINGS |
| `docs/plans/README.md` | 实施 Plan 行与本收口计划行都改为 S5 |
| `docs/qa/uat/INDEX.md` | `UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY` 行改为 PASS WITH FINDINGS，链到采用的跑次 |
| `docs/qa/uat/suites/mcp-query-limit-user-autonomy/suite.md` | 结果行与跑次表补上采用的跑次 |
| `docs/governance/e2e-ledger.md` | REQ-0192 行改为 PASS WITH FINDINGS，并加一条变更记录 |
| `docs/roadmap/lucy-20261206-v040-s5-batch-plan.md` | 批 0、§4 的 REQ-0192 行、文末关于 r3 未提交的注释：移出在途。在途计数按改完后的表重算，不手写「22→21」 |
| `docs/releases/v0.40.0-scope.md` | 「0.40 期新增 S4 条目仅复测」组：已收口的条目点名移出待复测。以各 Spec 头部为准，不把仍是 S4 的 `REQ-0183`／`REQ-0170` 写成已收口 |

**d. 当场跑并记下退出码：**

```bash
npm run pm:gaps:sync
npm run lint:spec-docs
npm run lint:inventory-stage
npm run lint:terminology
node scripts/uat/check-e2e-ledger.mjs
npx tsc --noEmit --pretty false -p webui/tsconfig.json
```

`tsc` 的工程路径以仓库现用命令为准；与上面不一致时，收口记录写实际命令。本条相关命令任一非 0 先修再重跑；`pm:gaps:check` 的 `REQ-0213` 卫生项与本条无关，单列（该命令不在步骤 4d 清单内）。定向 vitest：`webui/server/__tests__/mcp-query-limit-user-autonomy.test.ts`。

### 步骤 5：交付

列出改动文件、每条命令的退出码、以及尚未提交的路径。提交仍等委托人另说「可以提交」。

## 验收

- 步骤 1 的表每一行都有证据位置，SC-04 的审计断言名写得出来。
- 收口记录里的 HEAD、提交数、镜像哈希是开炮当天的命令输出。
- Spec v1.1 的 SC-06 正文与套件必过项一致，目标版本是 `v0.40.0`。
- INDEX、Spec、实施 Plan、本计划、需求池、e2e-ledger 对 REQ-0192 的阶段与判定用的是同一句 PASS WITH FINDINGS。
- 步骤 4 的门禁退出码全是 0（2026-12-08 收口复核：`check-e2e-ledger` 亦为 0）。

## 完成定义

两条出口只取其一：

- S5：收口记录已落盘，检查点 A、B 的原话在记录里，镜像表全部改完，验收小节全部满足。
- 停在 S4：写明是候选未同意、载体未接受，还是哪一条 SC 缺证。不改 Spec 阶段码，不改 INDEX 判定。

## 风险

- 选项 A 接受的是 dirty 候选和身份路径上的后续改动。残余风险必须出现在收口记录里。记录写「调用点文本一致」而不提 `signal`／`beforeExecution`，视为论证不成立。
- 冒烟脚本放宽了拒绝码匹配。它不改行数上限断言，但必须随步骤 0 入库，否则 r3 的 `forbiddenToolRejected`／`concurrencyGuardrail` 转绿无法复现。
- 在 Spec SC-06 仍要求整脚本通过时就删「≠ 功能合同收口」，会让合同和记录不一致。顺序是先改 SC-06 正文，再改状态。
- 不把 PASS WITH FINDINGS 写成 PASS。不隐藏三个 fail。不用 r2、邻套或四个订单数代替本次证据。不改写已有 r3 结论；补充只加新说明或新跑次。
- 不宣称可上线，不宣称 0.40 核心完成。
- 不 `docker rmi` 带 `lucy.retain` 的镜像。不碰主 demo（`compose-lucy-1`，55176／57881）。选 B 时用隔离栈。
