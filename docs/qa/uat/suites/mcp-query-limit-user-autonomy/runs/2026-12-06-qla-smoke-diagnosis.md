# REQ-0192 QLA — 全契约冒烟 6 项失败诊断（r2 后只读诊断＋冒烟断言最小修正）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0192 QLA 全契约冒烟 6 项失败诊断 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Cursor Agent（子会话） |
| 委托人 | xingchen |
| 基于材料 | [Spec](../../../../../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) v1.0；[Plan](../../../../../plans/lucy-20261205-mcp-query-limit-user-autonomy-plan.md)；[suite.md](../suite.md)；[qla-r2](2026-12-06-cursor-qla-r2.md)；`webui/docs/09-lucy-r1-mcp-tool-contract.md`；`webui/docs/07-mcp-auth-proxy-spec.md`；`webui/docs/98-access-control-p0-runtime-spec.md`；P1-60／P1-74／REQ-0122 相关 Spec；`scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`（HEAD `565e2dd9` 之后工作树）；`webui/server/proxy/{mcp-proxy,acl,question-experience}.ts`；`examples/docker-demo/project-template/webui/config/access.yaml` |
| 适用范围 | 为下一批 QLA 重跑提供归因、前置与裁定点；**不是跑次**，不改变套件结果（仍 **NOT PASS**） |
| 输出位置 | `docs/qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-06-qla-smoke-diagnosis.md` |

## 0. 结论摘要

- 6 项失败**均未发现真实产品回归（C）**。其中 2 项是冒烟断言过时（A，**已修**）：`forbiddenToolRejected`、`concurrencyGuardrail`。1 项是夹具缺工具（B，换夹具即可）：`freshness`。另 3 项 `toolSurface`、`toolSchemas`、`beginQuestion` 同时有夹具缺陷（B），也有「冒烟口径落后于后续已收口产品合同」（A）。后者会改变 R1「exact 工具面」的门禁定义，**未改，交主会话裁定**。
- 限制：本机**没有** r2 的证据 JSON。r2 报告引用的 `inbox/req0192-qla/` 在本机不存在，且 r2 命令路径是 `/Users/forrest/...`，不在本机。本诊断依据产品代码、Spec 与 r2 报告摘要做归因，逐项落证要等下一批重跑的 `checkDetails`。
- 即使换上 R1 exact 夹具、在默认配置下重跑，`toolSurface` 仍会因为产品注入 `lucy_continue_question` 而失败。如果当前口径注册表为 inactive，`toolSchemas` 和 `beginQuestion` 也会失败。因此只靠修冒烟和换夹具，**拿不到**套件要求的「双档全契约冒烟全绿」，必须先完成 §4 的裁定。

## 1. 套件对「全绿」的精确定义与合同归属

- 套件判定（[suite.md](../suite.md)「判定」第 3 条）：「双档全契约冒烟未全绿，或 QLA-03 无证 → 不得主张套件 PASS」。r2 的「套件判定」写明门槛是「双档全契约冒烟全绿**且** QLA-03 有证」。全绿的精确含义是：`lucy-r1-mcp-contract-smoke.mjs` 在 interactive（`--expected-max-limit 1000`）与 integration（`--expected-max-limit 10000`）两枚 Token 下**脚本 exit=0**，也就是 `REQUIRED_CHECKS` 全部 15 项为 `pass`；只有 `limitCapped` 通过不算。
- 本 REQ 合同（Spec SC-06／D3／D5）直接拥有：`limitCapped`（双档 cap、schema `maximum`、mid-tier 2500 透传）、`explainQuery` 中的 `maxLimit`／`defaultLimit` 一致性。Spec 09 §7 要求放宽 limit 时重跑安全回归，因此以下检查是**本 REQ 必须证明不退化**的既有安全臂：`forbiddenToolRejected`、`forbiddenTableRejected`、`rawSqlRejected`、`deniedToolsHidden`、`catalog`、`concurrencyGuardrail`（D4 明确并发池不放松）。
- 其他 REQ 的既有契约（与分档无关）：`toolSurface`、`toolSchemas`（Spec 09 §1／§6 R1 exact 工具面）、`freshness`（Spec 09 §5）、`beginQuestion`（Spec 09 §5＋P1-60）、`runtimeArgumentValidation`、`queryArgumentNormalization`（Spec 138）、`readSourceMetadata`、`lucyMetadata`。

## 2. 6 项失败逐项归因

| # | 检查项 | 归类 | 失败机理 | 依据（文件:行） | 处理 |
|---|---|---|---|---|---|
| 1 | `forbiddenToolRejected` | **A** 冒烟断言过时 | 产品对 `sql_execution` 返回 `Access denied: tool_absolute_deny:sql_execution`。旧冒烟有两处问题：①只接受 `tool_forbidden`／`tool_forbidden_global`；②`denialReason()` 正则不识别 `tool_absolute_deny:*`，所以 reason 提取为 `undefined`。产品先判代码基线 AbsoluteDeny，再判 YAML `deny_tools`，这是 AC-P0 合同 | `webui/server/proxy/acl.ts:135-143`（AbsoluteDeny 含 `sql_execution`）、`acl.ts:201-203`、`acl.ts:5599-5613`（先 AbsoluteDeny 后 `tool_forbidden_global`）；`webui/docs/07-mcp-auth-proxy-spec.md:538`（`tool_absolute_deny:<tool>` 入 `decision_reason` 枚举）；`webui/docs/98-access-control-p0-runtime-spec.md:396,418,552,565`（Q8：优先 `tool_absolute_deny`）；产品单测 `webui/server/__tests__/kx-acl.test.ts:525`、`tool-classification.test.ts:210`。Spec 09 `:297` 仍写「必须返回 `tool_forbidden` 或 `tool_forbidden_global`」，是**文档滞后** | **已修**（§3） |
| 2 | `concurrencyGuardrail` | **A** 冒烟断言过时（另有时序残余风险） | REQ-0122 已把 `lucy_query` 并发拒绝码统一为 `question_budget_concurrency_exceeded`。预算层用 JSON 文本信封 `{"reason":…}`，容量层用 `Access denied: …; active=…`。旧冒烟只认 `query_concurrency_exceeded`，正则也提取不到新码，所以 `denialCount=0` | `mcp-proxy.ts:8829-8832`（REQ-0122／UAT F3 注释＋取值）、`mcp-proxy.ts:7063-7071`（预算层 reject 信封）、`question-experience.ts:265-284`；`acl.ts:119`（`query_concurrency_exceeded`（历史））；`docs/specs/lucy-20261126-question-budget-analyst-workflow-revision-spec.md:232`（SC-03：第 9 次并发返回 `question_budget_concurrency_exceeded`）。Spec 09 `:134` 仍写旧码，是**文档滞后** | **已修**（§3）。残余风险：探针数＝`explain.maxConcurrentQueries+1`＝9（`mcp-proxy.ts:299,313-316`；默认 8）。如果 demo 上 9 个 `limit=1` 查询没有真正重叠，仍可能出现 `denialCount=0`，下一批要看 `checkDetails.concurrencyGuardrail.responses` |
| 3 | `freshness` | **B** 夹具缺工具 | `demo_readonly` 未授予 `lucy_freshness`，直调走 ACL 返回 `tool_forbidden`。产品 `lucy_freshness` 输出仍含 `mode: "metadata_only"`，与冒烟断言一致 | `examples/docker-demo/project-template/webui/config/access.yaml:2-25`（`demo_readonly.tools` 无 `lucy_freshness`）、`:114-122`（`demo_agent` → `demo_readonly`）；`mcp-proxy.ts:2466-2477`；`acl.ts:5658-5660` | 换 R1 夹具（§5） |
| 4 | `toolSurface` | **B＋A（未改）** | (B) `demo_readonly` 缺 `lucy_freshness`，且多授予 6 个非 R1 工具：`lucy_continue_question`、`wiki_search`、`wiki_read`、`connection_list`、`lucy_skill_read`、`lucy_skill_search`。Spec 09 §1 要求「R1 发布 token」只暴露 6 个 `lucy_*`，`demo_readonly` 本来就不是 R1 发布身份。(A) 即使换成 R1 exact 夹具：①预算默认开启时，产品对任何可见计费数据工具的身份注入 `lucy_continue_question`（P1-74 D7）→ `extraTools=["lucy_continue_question"]`；②口径参与态非 `active` 时，产品从 `tools/list` 隐藏 `lucy_begin_question`（P1-60 D1）→ `missingTools=["lucy_begin_question"]`。两者都是已收口（S5.func）产品合同，冒烟与 Spec 09 §1／§6 的 exact 口径没有跟进 | (B) `access.yaml:14-25`；`webui/docs/09-lucy-r1-mcp-tool-contract.md:14,291`。(A①) `mcp-proxy.ts:1652-1671`、`:5211-5212`、`:5277-5278`；`question-experience.ts:503-505`（`LUCY_QUESTION_BUDGET!=="off"` 即开）；`docs/specs/lucy-20261122-question-budget-mainpath-escape-spec.md:108`（D7 已冻结）。(A②) `mcp-proxy.ts:1630-1650`、`:5209-5210`、`:5275-5276`；`docs/specs/lucy-20261119-webui-publish-caliber-registry-repair-spec.md:46-47`（D1） | **未改，交裁定**（§4-1） |
| 5 | `toolSchemas` | **B＋A（条件性，未改）** | 冒烟要求 6 个 R1 工具都有 schema。(B) `lucy_freshness` 未授予 → `schemaMissing` 含它。(A) begin 被 P1-60 D1 隐藏时 → `schemaMissing` 含 `lucy_begin_question`。产品各 R1 schema 的 `required` 字段本身与冒烟 `TOOL_SCHEMA_REQUIREMENTS` 一致 | `mcp-proxy.ts:1322-1336`（read_source）、`:1402-1426`（query／explain）、`:1428-1442`（freshness）、`:1444-1466`（begin）；隐藏依据同第 4 行 | 夹具修 B；A 部分**交裁定**（§4-1） |
| 6 | `beginQuestion` | **A（条件性）或 B，待证据** | 两种可能：①口径参与态为 `inactive`（demo 无已发布口径绑定时常见）→ 直调返回 `isError` 加 `data.reason=begin_not_available`，文案「当前未启用问询上报…」，不返回 `turnId`，这是 P1-60 D2 合同；②如果运行态 Role 与模板不一致、确实没授予 begin → ACL `tool_forbidden`（B）。模板 `demo_readonly` **授予了** `lucy_begin_question`，而 r2 说身份「缺」begin，更符合①（列表被隐藏）。参与态为 `unknown` 时会返回 `caliber_binding_unresolved`，这不在可接受范围 | `mcp-proxy.ts:7650-7692`；`docs/specs/lucy-20261119-webui-publish-caliber-registry-repair-spec.md:47,57-59,75`；`webui/server/proxy/caliber-binding-registry.ts:843-859` | **未改，交裁定**（§4-1）；下一批用 `checkDetails.beginQuestion.response` 定性 |

另有两项观察（不属于 6 项失败）：

- **`runtimeArgumentValidation` 目前对未授予工具也能通过**：产品先做参数校验、后做 ACL（[REQ-0200](../../../../../backlog/entries/REQ-0200-mcp-tool-auth-guard-order-consistency.md)，S1 未授权）。REQ-0200 落地后，未授予 `lucy_freshness` 的身份做该探针会得到 `tool_forbidden`。这也是要求换 R1 exact 夹具的原因之一。
- **直接测试文件的既有漂移**：HEAD 上 `lucy-r1-mcp-contract-smoke.test.mjs` 的「passes against a contract-compatible proxy」已经失败（13 项中 12 通过 1 失败）。原因是 `565e2dd9` 给冒烟加了 explain `maxLimit` 与 schema `limit.maximum` 断言，但测试桩没有跟进。本批已补齐桩（§3）。

## 3. 本批改动（仅 2 个允许的文件）

| 文件 | 行（工作树） | 改动 | 依据 | 安全含义 |
|---|---|---|---|---|
| `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` | 22-23 | 把单值 `CONCURRENCY_DENIAL_REASON` 改为集合 `CONCURRENCY_DENIAL_REASONS = {query_concurrency_exceeded, question_budget_concurrency_exceeded}` | 第 2 行依据 | 仍要求**真实发生**至少 1 次并发拒绝；`meta_concurrency_exceeded` 等其他码不计入 |
| 同上 | 382 | `denialReason()` 正则增加 `question_budget_concurrency_exceeded`、`tool_absolute_deny:<tool>` | 同第 1、2 行 | 只扩展识别范围；`rawSqlRejected` 和 `runtimeArgumentValidation` 的判定模式未改 |
| 同上 | 386-390 | 新增 `isForbiddenToolDenial(reason, tool)`：接受 `tool_forbidden`、`tool_forbidden_global`，或**与探针工具同名**的 `tool_absolute_deny:${tool}` | Spec 07 §6.1.1、Spec 98 §10.2／Q8 | 仍断言该工具被拒；`tool_absolute_deny:sl_query` 这类与探针工具不一致的码判 fail |
| 同上 | 428、519 | `denialCount` 改用集合；`forbiddenToolRejected` 改用 `isForbiddenToolDenial` | 同上 | 同上 |
| `scripts/smoke/lucy-r1-mcp-contract-smoke.test.mjs` | 25-28、43-55、119-120、166-172、225 | 测试桩：explain 补 `defaultLimit`／`maxLimit`，`lucy_query`／`lucy_explain_query` schema 补 `limit.maximum=1000`（修复 HEAD 既有失败）；新增可配 `forbiddenToolReason`、`concurrencyReason`、`concurrencyEnvelope`（`access_denied`／`budget_json` 两种产品信封） | 产品信封见 `mcp-proxy.ts:6498-6507,7063-7071,8849-8866` | — |
| 同上 | 337-401 | 新增 3 个用例：两种信封下接受 `tool_absolute_deny:sql_execution`＋`question_budget_concurrency_exceeded`；`tool_absolute_deny:sl_query` 与探针 `sql_execution` 不一致时 fail closed | — | 加了反例，门禁没有放宽 |

`git diff --numstat`：冒烟 `+10/−4`，测试 `+81/−4`。未改产品运行代码、Spec、Plan、INDEX、需求池。

## 4. 需主会话／委托人裁定

1. **R1 exact 工具面与 P1-74 D7、P1-60 D1/D2 的冲突**（影响 `toolSurface`、`toolSchemas`、`beginQuestion`）。可选路径：
   - (a) **修订契约后改冒烟**：Spec 09 §1／§2／§6 补例外：预算开启时注入的 `lucy_continue_question` 可以作为唯一允许的额外工具；口径注册表可信 inactive 时，begin 可从列表隐藏，但直调必须返回 `begin_not_available`。随后冒烟单列 `productInjectedTools`，并要求「begin 隐藏 ⇔ 直调 D2」双向一致。需同步改 Spec 09 和下面第 2 项的验证器（不在本批授权范围）。
   - (b) **用环境达成 exact**：在 QLA 栈设 `LUCY_QUESTION_BUDGET=off`，并保证口径参与态为 `active`（至少一条已发布口径绑定），让 R1 exact 身份的 `tools/list` 恰为 6 个。代价是偏离默认配置，需要改 env 并重启栈；容量层并发拒绝码仍是 `question_budget_concurrency_exceeded`（本批已兼容）。
   - (c) **修订套件门槛**：把 `toolSurface`、`toolSchemas`、`beginQuestion` 记为其他 REQ 的契约漂移（另立条目），QLA「全绿」只覆盖本 REQ 合同和 §7 安全臂。需要改 suite.md。
2. **R1 发布证据验证器同样滞后**（本批不允许改）：`scripts/smoke/lucy-r1-readiness.mjs:1088-1090`（只认 `tool_forbidden`／`_global`）、`:1148-1151`（`deniedReasons` 必含 `query_concurrency_exceeded`）、`:1068-1069`（`extraTools` 必空）；`scripts/smoke/lucy-r1-release-bundle.mjs:246-247,596-603`。本批修正后的冒烟证据会通过冒烟本身，但会被 strict readiness 拒收。是否同步修改需要裁定。另外，这 4 个测试文件在 HEAD 上已有既有失败，与本批无关（见 §6）。
3. **Spec 09 文字滞后**：`09-lucy-r1-mcp-tool-contract.md:123,134,297`（拒绝码）和 `:14,291`（exact 6）需要文档 owner 回写；本批按红线未改。

## 5. 下一批重跑前置（身份／工具面）

- **R0 环境**：demo healthy，WebUI `http://127.0.0.1:55176`、MCP `http://127.0.0.1:57881/mcp`（以本次容器端口为准）。记录镜像 ID、`gitSha`、dirty 状态，以及容器 env `LUCY_QUESTION_BUDGET`、`LUCY_ENABLE_QUESTION_TOOL`、`LUCY_QUERY_MAX_INFLIGHT`、`QUESTION_BUDGET_MAX_INFLIGHT`。记录口径注册表是否有已发布绑定（判定 begin 是 inactive 还是 active）。
- **R1 exact 夹具**（UAT 自造，`uat_` 前缀，不改模板 `demo_readonly`）：新建 Role，例如 `uat_qla_r1_exact`，范围为 `demo-mysql`／`dataforai`／`superstore_orders` 等 superstore 表，`tools` **恰为** `lucy_catalog`、`lucy_read_source`、`lucy_query`、`lucy_explain_query`、`lucy_freshness`、`lucy_begin_question`。绑定两个 Agent：`workloadClass=interactive` 一枚，`workloadClass=integration` 一枚（可以复用 `uat_qla_0192_int` 并改绑该 Role）。签发短期 Token，明文只放 `inbox/`，`chmod 600`。
- **负样本**：`forbidden_source`／`forbidden_source.revenue` 必须对该 Role **不可见**；`sql_execution` 不得出现在 `tools/list`。
- **先完成 §4-1 裁定**，否则预期结果是：`forbiddenToolRejected`、`concurrencyGuardrail`、`freshness` 转绿；`toolSurface` 仍红（`extraTools=["lucy_continue_question"]`）；`toolSchemas`／`beginQuestion` 在 inactive 下仍红。

## 6. 建议重跑命令

```bash
# 定向单测（无需栈）
node --test scripts/smoke/lucy-r1-mcp-contract-smoke.test.mjs
(cd webui && npx vitest run server/__tests__/mcp-query-limit-user-autonomy.test.ts)

# 双档实跑（需栈；Token 为 §5 的 R1 exact 夹具）
for tier in interactive:1000 integration:10000; do
  name="${tier%%:*}"; max="${tier##*:}"
  TOKEN="$(tr -d '\r\n' < "inbox/req0192-qla/${name}-r1exact.token")"
  node scripts/smoke/lucy-r1-mcp-contract-smoke.mjs \
    --proxy-url http://127.0.0.1:57881/mcp \
    --connection demo-mysql --source superstore_orders \
    --measure superstore_orders.order_count --dimension superstore_orders.region \
    --forbid-tool sql_execution --forbid-source forbidden_source \
    --forbid-measure forbidden_source.revenue \
    --token "$TOKEN" --expected-max-limit "$max" --expected-default-limit 100 \
    --out "inbox/req0192-qla/${name}-r3-evidence.json"
  echo "${name} exit=$?"
done
```

取证时逐项保存 `checkDetails.toolSurface.{missingTools,extraTools}`、`forbiddenToolRejected.reason`、`concurrencyGuardrail.{deniedReasons,responses}`、`beginQuestion.response`，用来确认或推翻 §2 的条件性归因。

## 7. 本批验证记录

| 命令 | 结果 |
|---|---|
| `node --test scripts/smoke/lucy-r1-mcp-contract-smoke.test.mjs`（改前 HEAD 版） | 13 项中 12 通过 1 失败（既有：测试桩缺 explain `maxLimit`／schema `maximum`） |
| 同上（改后） | **16 项全部通过** |
| `cd webui && npx vitest run server/__tests__/mcp-query-limit-user-autonomy.test.ts` | **13 项全部通过** |
| `node --check scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` | ok |
| `lucy-r1-readiness`／`lucy-r1-release-bundle`／`lucy-r1-doris-smoke`／`lucy-r1-hermes-report` 的 `.test.mjs` | 改后分别为 30 中 27 通过、30 中 1 通过、4 中 3 通过、14 中 13 通过；把冒烟两文件临时还原为 HEAD 后**结果完全相同**。是既有失败，与本批无关，不在本批范围 |

未启动或停止任何 Docker 容器；未提交 commit。

## 8. 不可主张

- 不得把本诊断当作跑次或 PASS 证据；套件仍 **NOT PASS**，Spec 状态不变。
- 不得因为冒烟断言已修就主张「全契约冒烟全绿」；需要下一批实跑，并完成 §4 裁定。
