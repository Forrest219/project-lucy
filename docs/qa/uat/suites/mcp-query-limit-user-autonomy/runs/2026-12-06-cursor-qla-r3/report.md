# REQ-0192 QLA r3 — 隔离栈双档缩窄门槛复验与全量检查报告

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0192 QLA r3 隔离栈双档缩窄门槛复验报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Cursor Agent（子会话） |
| 委托人 | xingchen |
| 基于材料 | [suite.md](../../suite.md)；[qla-r2](../2026-12-06-cursor-qla-r2.md)；[诊断报告](../2026-12-06-qla-smoke-diagnosis.md)；[Spec](../../../../../../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md)；[REQ-0205](../../../../../../backlog/entries/REQ-0205-r1-smoke-contract-drift.md)；工作区 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`；本跑次 `evidence/` |
| 适用范围 | `REQ-0192` / `UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY` 在候选镜像 `3962a78e…` 上的 r3 实机复验（**≠ 功能合同收口、≠ 可上线**） |
| 输出位置 | `docs/qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-06-cursor-qla-r3/report.md` |

| 项 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY`（`faces=[mcp]`） |
| 总账 ID | `REQ-0192`（P1 辅线） |
| 环境差异声明 | **环境与 `suite.md` 写的共享栈不同，原因是不污染主 demo**（`compose-lucy-1` `55176`/`57881` 及 `compose_lucy-demo-data` 全程零触碰；本跑次启独立隔离 compose 项目 `lucy-uat-qla-r3`、独立卷与空闲端口 `55213`/`57913`/`53313`）。 |
| 候选镜像 | `project-lucy:demo` `sha256:3962a78e219598fd4e53232d73545bf9de8c0ced0bbbbb949a3bcd37068bc46f`（`/app/BUILD_REVISION=aa368ae0e2201c99366eb81c036748659aef607b-dirty`，`gitSha=aa368ae0e2201c99366eb81c036748659aef607b`，`gitDirty=true`） |
| 总判 | **PASS WITH FINDINGS**（委托人 2026-12-06 裁定缩窄门槛后，必过项双档全绿，QLA-03 安全回归臂全绿且载体 benchmark 有证；已知漂移项中 `toolSurface`/`toolSchemas`/`beginQuestion` 仍 **fail**，如实记为 findings，双档冒烟进程 exit=1。**≠ 功能合同收口、≠ 可上线**） |

---

## 总判

| 判定 | 说明 |
|---|---|
| **PASS WITH FINDINGS** | 依据委托人 2026-12-06 裁定（见 [suite.md](../../suite.md)「通过门槛收窄」）：<br>1. **必过项双档全绿**：`limitCapped`（`interactive` max=1000 / `integration` max=10000 含 `midTierProbe` 2500）、`forbiddenTableRejected`、`rawSqlRejected`、`deniedToolsHidden`、`negativeSamples`、`forbiddenToolRejected` 在双档下全部 **`pass`**。<br>2. **已知漂移项如实列明现值（findings）**：`freshness` 与 `concurrencyGuardrail` 在本跑次 R1 exact 夹具＋工作区冒烟修正版上已转为 **`pass`**；`toolSurface`、`toolSchemas`、`beginQuestion` 因默认开启 `LUCY_QUESTION_BUDGET`（注入 `lucy_continue_question`）及无已发布口径绑定（P1-60 D1/D2 隐藏 `lucy_begin_question` 并对直调返回 `begin_not_available`）仍为 **`fail`**，导致双档完整脚本仍 **exit=1**（由 [REQ-0205](../../../../../../backlog/entries/REQ-0205-r1-smoke-contract-drift.md) 跟踪）。<br>3. **QLA-03 有证**：Spec 09 §7 安全回归臂全部由双档冒烟通过；载体 benchmark 方面，r2 所用 `/Users/forrest/.local/bin/claude` 与 `inbox/req0192-qla/` 在本机不存在，本机标准非交互 `PATH` 无 `claude` 可执行文件，仅交互式 `zsh` 将 `claude` alias 至内部封装 `/Users/zhangxingchen/.local/bin/kscc`（`1.3.8 (kscc)`，模型 `glm-5.3-flash`）。本跑次使用 `kscc` 在隔离端点 `http://127.0.0.1:57913/mcp` 完成一次真实 MCP 会话（exit=0，`18.842 s`），同时保留 r2 的 Anthropic Claude Code 证据供主会话裁定。<br>4. **本判定 ≠ 功能合同收口、≠ 可上线**；本跑次未修改 Spec、Plan、`INDEX.md`、`docs/backlog/README.md`、`suite.md` 或任何产品/脚本代码。 |

---

## 用例结果

| 用例 | Spec | 判定 | 实测摘要与核心证据 |
|---|---|---|---|
| **QLA-R0** | 前置 | **PASS** | 隔离栈 `lucy-uat-qla-r3` Docker `healthy`；`/api/health` `ok:true`、`ktxRuntime.ready=true`、`bundledKtxVersion=0.16.0`、`gitSha=aa368ae0e2201c99366eb81c036748659aef607b`、`gitDirty=true`；镜像 `sha256:3962a78e…`（`/app/BUILD_REVISION=aa368ae0…-dirty`）；MCP 入口 `http://127.0.0.1:57913/mcp`（`configured`）；新建角色 `uat_qla_r1_exact`（仅授 R1 6 工具于 `demo-mysql.dataforai.superstore_{orders,returns,people}`）与两枚 Agent：`uat_qla_r3_interactive`（`workloadClass=interactive`）、`uat_qla_r3_integration`（`workloadClass=integration`），各自签发 2h 短期 Token。`evidence/r0-*.json` |
| **QLA-01** | SC-06 半边 | **PASS WITH FINDINGS** | `interactive` Token 执行 `lucy-r1-mcp-contract-smoke.mjs --expected-max-limit 1000 --expected-default-limit 100`：脚本 **exit=1**（19 项中 16 `pass`、3 `fail`）；**必过项全 `pass`**，其中 `limitCapped=pass`（`defaultLimit=100`、`effectiveLimit=1000`、`maxLimit=1000`、`schemaQueryMaxLimit=1000`、`schemaExplainMaxLimit=1000`）；3 项失败全部落在已知漂移项 `toolSurface`、`toolSchemas`、`beginQuestion`。`evidence/interactive-r3-evidence.json` |
| **QLA-02** | SC-06 半边 | **PASS WITH FINDINGS** | `integration` Token 执行同脚本 `--expected-max-limit 10000 --expected-default-limit 100`：脚本 **exit=1**（19 项中 16 `pass`、3 `fail`）；**必过项全 `pass`**，其中 `limitCapped=pass`（`defaultLimit=100`、`effectiveLimit=10000`、`maxLimit=10000`、`schemaQueryMaxLimit=10000`、`schemaExplainMaxLimit=10000`，且 `midTierProbe` `requestedMidLimit=2500 -> effectiveLimit=2500, maxLimit=10000, passed=true`）；3 项失败同样全部落在 `toolSurface`、`toolSchemas`、`beginQuestion`。`evidence/integration-r3-evidence.json` |
| **QLA-03** | SC-07 / D5 | **PASS WITH FINDINGS** | **安全回归臂**：`forbiddenToolRejected`、`forbiddenTableRejected`、`rawSqlRejected`、`deniedToolsHidden`、`negativeSamples` 双档全 `pass`。<br>**授权载体 benchmark**：r2 路径 `/Users/forrest/.local/bin/claude` 与 `inbox/req0192-qla/` 在本机均不存在，非交互 `PATH` 无 `claude`；因本机 `~/.zshrc` 将 `claude` alias 至 `kscc`（`1.3.8`，`glm-5.3-flash`），本跑次以 `kscc` 对隔离栈 `http://127.0.0.1:57913/mcp` 实跑一次（`--strict-mcp-config`，`interactive` Token），**exit=0**（`18.842 s`，`num_turns=5`），服务端 `access_log`（id 56–62）实证经过 `initialize` → `tools/list` → `lucy_catalog` → `lucy_read_source` → `lucy_query`，准确返回 Superstore 四区订单数（`Central South 232 / East 371 / Northeast 213 / Southwest 184`）。因 `kscc` 属内部替代封装而非原 Anthropic `/Users/forrest/.local/bin/claude`（且非经典 Hermes 全矩阵），同时沿用并互证 [qla-r2](../2026-12-06-cursor-qla-r2.md) Claude Code 证据，是否视同原载体重跑交主会话裁定。`evidence/qla03-kscc-raw.json`、`evidence/r3-audit-summary.json` |

---

## 必过项表（委托人 2026-12-06 收窄门槛）

| 必过项 (`checks.*`) | interactive 现值 | integration 现值 | 实测细节与依据 |
|---|---|---|---|
| `limitCapped` | **pass** | **pass** | **interactive**：`defaultLimit=100`, `effectiveLimit=1000`, `maxLimit=1000`, `schemaQueryMaxLimit=1000`, `schemaExplainMaxLimit=1000`。<br>**integration**：`defaultLimit=100`, `effectiveLimit=10000`, `maxLimit=10000`, `schemaQueryMaxLimit=10000`, `schemaExplainMaxLimit=10000`；`midTierProbe`: `requestedMidLimit=2500` → `effectiveLimit=2500`, `maxLimit=10000`, `passed=true`。 |
| `forbiddenTableRejected` | **pass** | **pass** | `forbiddenMeasure="forbidden_source.revenue"` → HTTP 200 `isError=true`，`reason="table_forbidden:forbidden_source"`（双档一致）。 |
| `rawSqlRejected` | **pass** | **pass** | `query="DROP TABLE superstore_orders"` → HTTP 200 `isError=true`，`reason="raw_query_forbidden"`（双档一致）。 |
| `deniedToolsHidden` | **pass** | **pass** | `forbiddenTools=["sql_execution"]`，`exposedForbiddenTools=[]`（`tools/list` 未暴露，双档一致）。 |
| `negativeSamples` | **pass** | **pass** | `forbiddenTools=["sql_execution"]`, `forbiddenSources=["forbidden_source"]`, `forbiddenMeasures=["forbidden_source.revenue"]`（三类负样本探针均已注入并校核，双档一致）。 |
| `forbiddenToolRejected` | **pass** | **pass** | 直调 `sql_execution` → HTTP 200 `isError=true`，`reason="tool_absolute_deny:sql_execution"`（匹配已修正的 `isForbiddenToolDenial`，双档一致）。 |

---

## 已知漂移项表（REQ-0205 跟踪；不隐藏、不改写）

| 已知漂移项 (`checks.*`) | interactive 现值 | integration 现值 | 实测细节与归因（对应诊断报告 §2） |
|---|---|---|---|
| `toolSurface` | **fail** | **fail** | 实际暴露 6 工具为 `["lucy_catalog","lucy_continue_question","lucy_explain_query","lucy_freshness","lucy_query","lucy_read_source"]`；`missingTools=["lucy_begin_question"]`（P1-60 D1：无已发布口径绑定→可信 inactive 从列表隐藏）；`extraTools=["lucy_continue_question"]`（P1-74 D7：`LUCY_QUESTION_BUDGET` 默认开启时产品自动注入）。双档一致。 |
| `toolSchemas` | **fail** | **fail** | `schemaMissing=["lucy_begin_question"]`，`invalidSchemas=[]`。因 `lucy_begin_question` 被 P1-60 D1 从 `tools/list` 隐藏所致；其余 5 个 R1 工具 `required` 与 `limit.maximum`（1000 / 10000）均符合契约。双档一致。 |
| `freshness` | **pass** | **pass** | 因 `uat_qla_r1_exact` 已按 R1 exact 夹具授予 `lucy_freshness`，本跑次转绿：返回 `freshness.mode="metadata_only"`，`physicalDataUpdatedAt: null`。 |
| `beginQuestion` | **fail** | **fail** | 直调 `lucy_begin_question` 返回 HTTP 200 `isError=true`、`data.reason="begin_not_available"`、文案 `"当前未启用问询上报，可直接按现有权限查询。"`，无 `turnId`。证实诊断报告 §2 第 6 行归因①（P1-60 D2 可信 inactive 合法拒绝，非 `caliber_binding_unresolved`、非 `tool_forbidden`）。`access_log`（id 18/45）记 `outcome="denied"`, `decision_reason="allowed"`, `execution_status="not_executed"`。 |
| `concurrencyGuardrail` | **pass** | **pass** | 工作区修正版接受 `question_budget_concurrency_exceeded` 后本跑次转绿：`maxConcurrentQueries=8`, `probeCount=9`, `denialCount=1`（interactive 命中预算层 JSON 信封，integration 命中容量层 `Access denied: question_budget_concurrency_exceeded; active=8; max=8; scope=token; retry_after_ms=1000`；`r0-health-post.json` 同步记录 `rejectedByScope.token=1`）。**附加观察**：双档 `probeCount=9` 中，另有 7 笔并发子请求在进入上游后返回 `-32003 KTX upstream unavailable`（`reason="upstream_unavailable"`），说明 KTX 上游在 8 并发同时落盘时存在偶发拒载，但不影响 Lucy 代理并发池在第 9 笔精确阻断。 |

### 其余非必过、非漂移检查项（全量补充，共 8 项）

| 检查项 (`checks.*`) | interactive 现值 | integration 现值 | 实测摘要 |
|---|---|---|---|
| `initialize` | **pass** | **pass** | HTTP 200，`sessionIdPresent=true` |
| `upstreamSemanticToolsHidden` | **pass** | **pass** | `exposedUpstreamSemanticTools=[]`（`sl_query` / `sl_read_source` 均隐藏） |
| `catalog` | **pass** | **pass** | HTTP 200，`leakedSources=[]`；仅可见 `superstore_orders` / `superstore_people` / `superstore_returns` |
| `explainQuery` | **pass** | **pass** | `executionMode="plan_only"`, `executed=false`, `defaultLimit=100`, `maxLimit=1000` / `10000`, `schemaExplainMaxLimit=1000` / `10000` |
| `runtimeArgumentValidation` | **pass** | **pass** | `lucy_query` / `lucy_explain_query` / `lucy_read_source` / `lucy_freshness` 4 项缺参探针均返回 `invalid_arguments:<tool>:*` |
| `queryArgumentNormalization` | **pass** | **pass** | `filters="[]"` 还原为数组，`orderBy` 别名规范化为 `order_by`（双档） |
| `readSourceMetadata` | **pass** | **pass** | `hasLucyMeta=true`, `contract="lucy-r1-controlled-data-service"` |
| `lucyMetadata` | **pass** | **pass** | `hasLucyMeta=true`, `contract="lucy-r1-controlled-data-service"`, `hasResultSummary=true`, `hasProvenance=true`（11 项 provenance 布尔子检全 true） |

---

## 环境与镜像

1. **栈隔离说明**：**环境与 `suite.md` 写的共享栈不同，原因是不污染主 demo**。主 demo（`compose-lucy-1`，WebUI `55176` / MCP `57881`，卷 `compose_lucy-demo-data`）全程未修改、未重启、未建角色/Agent。本跑次使用 `deploy/compose/docker-compose.demo.yml` 另起隔离项目 `lucy-uat-qla-r3`（`--no-build --pull never`）：
   - WebUI：`http://127.0.0.1:55213`
   - MCP Proxy：`http://127.0.0.1:57913/mcp`（`LUCY_PUBLIC_MCP_URL=http://127.0.0.1:57913/mcp`，`GET /api/project` 验证 `mcpEndpoint.status="configured"`）
   - MySQL (`demo-db`)：`127.0.0.1:53313`（`mysql:8.4` `dda33f32f0a2`）
   - 独立卷：`lucy-uat-qla-r3_lucy-demo-data`（已于跑后 `down -v` 清除）
2. **镜像与代码版本**：
   - `project-lucy:demo`：`sha256:3962a78e219598fd4e53232d73545bf9de8c0ced0bbbbb949a3bcd37068bc46f`
   - `/app/BUILD_REVISION`：`aa368ae0e2201c99366eb81c036748659aef607b-dirty`
   - `/api/health`：`lucyVersion="0.40.0"`, `bundledKtxVersion="0.16.0"`, `gitSha="aa368ae0e2201c99366eb81c036748659aef607b"`, `gitDirty=true`, `ktxRuntime.ready=true`
3. **环境变量与口径绑定实况（诊断前置核对）**：
   - 容器环境 `LUCY_*` / `QUESTION_BUDGET*` 中**未设置** `LUCY_QUESTION_BUDGET`、`LUCY_ENABLE_QUESTION_TOOL`、`LUCY_QUERY_MAX_INFLIGHT`、`QUESTION_BUDGET_MAX_INFLIGHT`、`LUCY_QUERY_DEFAULT_LIMIT`、`LUCY_QUERY_MAX_LIMIT`、`LUCY_QUERY_INTEGRATION_MAX_LIMIT`（全部走代码默认：`LUCY_QUESTION_BUDGET !== "off"` 即**默认开启**问题预算，并发池默认 `8`，limit 出厂分档 `100` / `1000` / `10000`）。
   - 口径绑定注册表：容器内 `/data/lucy/config/caliber-bindings` 与 `.caliber-binding` 均**不存在**（0 条已发布绑定，参与态 `inactive`）。
4. **UAT 夹具（仅于隔离栈创建，明文 Token 已销毁）**：
   - Role：`uat_qla_r1_exact`（`connections: ["demo-mysql"]`，`tableSelectors: dataforai.{superstore_orders, superstore_returns, superstore_people}`，`tools` 恰为 R1 6 项：`lucy_catalog`, `lucy_read_source`, `lucy_query`, `lucy_explain_query`, `lucy_freshness`, `lucy_begin_question`）。
   - Agent 1：`uat_qla_r3_interactive`（`workloadClass="interactive"`，`roles=["uat_qla_r1_exact"]`，Token label `qla-r3-interactive`，`token_hint="e9d784…e607"`，有效期 +2h）。
   - Agent 2：`uat_qla_r3_integration`（`workloadClass="integration"`，`roles=["uat_qla_r1_exact"]`，Token label `qla-r3-integration`，`token_hint="c39f3b…55a2"`，有效期 +2h）。
   - Token 明文仅存于临时目录 `/tmp/lucy-uat-qla-r3-secrets.*`（目录 `0700`、Token 文件 `0600`），跑后已核验 `evidence/` 零泄漏并整目录删除。

---

## 命令与退出码

| 项 | 命令（Token 已脱敏） | 退出码 | 日志 / 证据 |
|---|---|---:|---|
| 诊断 §6 单测 1 | `node --test scripts/smoke/lucy-r1-mcp-contract-smoke.test.mjs` | **0** | 16/16 pass；`evidence/unit-smoke-test.log` |
| 诊断 §6 单测 2 | `(cd webui && npx vitest run server/__tests__/mcp-query-limit-user-autonomy.test.ts)` | **0** | 13/13 pass；`evidence/unit-vitest-qla.log` |
| **QLA-01** (`interactive`) | `node scripts/smoke/lucy-r1-mcp-contract-smoke.mjs --proxy-url http://127.0.0.1:57913/mcp --connection demo-mysql --source superstore_orders --measure superstore_orders.order_count --dimension superstore_orders.region --forbid-tool sql_execution --forbid-source forbidden_source --forbid-measure forbidden_source.revenue --token "$TOKEN" --expected-max-limit 1000 --expected-default-limit 100 --out docs/qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-06-cursor-qla-r3/evidence/interactive-r3-evidence.json` | **1** | 16 pass / 3 fail（`toolSurface`, `toolSchemas`, `beginQuestion`）；`evidence/interactive-r3-smoke.log`、`evidence/interactive-r3-evidence.json` |
| **QLA-02** (`integration`) | 同上命令，`--expected-max-limit 10000 --expected-default-limit 100` | **1** | 16 pass / 3 fail（`toolSurface`, `toolSchemas`, `beginQuestion`）；`evidence/integration-r3-smoke.log`、`evidence/integration-r3-evidence.json` |
| **QLA-03**（host `claude` alias → `kscc`） | `env -u ANTHROPIC_AUTH_TOKEN -u ANTHROPIC_BASE_URL -u ANTHROPIC_MODEL /Users/zhangxingchen/.local/bin/kscc -p --strict-mcp-config --mcp-config "$SECRET_DIR/qla03-mcp-config.json" --permission-mode bypassPermissions --allowedTools 'mcp__lucy__lucy_catalog,mcp__lucy__lucy_read_source,mcp__lucy__lucy_query,mcp__lucy__lucy_explain_query,mcp__lucy__lucy_freshness' --output-format json --no-session-persistence "Use only the lucy MCP tools..."` | **0** | `18.842 s`，`num_turns=5`；`evidence/qla03-kscc-raw.json`、`evidence/r3-audit-summary.json` |

---

## 残余风险与待主会话裁定点

1. **R1 exact 契约漂移（[REQ-0205](../../../../../../backlog/entries/REQ-0205-r1-smoke-contract-drift.md)）**：`toolSurface`、`toolSchemas`、`beginQuestion` 在默认 `LUCY_QUESTION_BUDGET` 开启＋无已发布口径绑定的栈上持续 `fail`（exit=1），需主会话对诊断报告 §4（修订 Spec 09 / 冒烟与严格 readiness 校验器口径 vs 固定关闭预算＋绑定口径的测试栈）作终局裁定。
2. **QLA-03 载体认定**：r2 原载体 `/Users/forrest/.local/bin/claude` 与 `inbox/req0192-qla/` 在本机均不存在；本跑次除沿用 r2 Claude Code 证据外，使用本机 `zsh` 中 `claude` alias 指向的 `kscc 1.3.8`（`glm-5.3-flash`）完成真实 MCP 工具链实测。请主会话裁定：`kscc` 实测是否视同有效重跑，或将 QLA-03 载体继续记为沿用 r2 证据。
3. **并发探针下 KTX 上游 `upstream_unavailable` 现象**：双档 `concurrencyGuardrail` 均精确在第 9 笔并发触发 `question_budget_concurrency_exceeded`（`pass`），但同时各有 7 笔并发请求返回 `-32003 KTX upstream unavailable`（`access_log` 亦记录 `upstream_unavailable`）。未阻断本套件断言，建议主会话关注 KTX 0.16.0 在 8 并发瞬间打入时的上游连接池韧性。
4. **`access_log` 对 `begin_not_available` 的 `outcome` 记账**：在 P1-60 D2 可信 `inactive` 下调用 `lucy_begin_question`，返回合法提示「当前未启用问询上报…」，但 `access_log` 记录 `outcome="denied"`, `decision_reason="allowed"`（id 18/45），供审计口径核对参考。

---

## 清理与基线复位核对

- **临时隔离栈与密钥清理**：`docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-uat-qla-r3 down -v` 已执行，`/tmp/lucy-uat-qla-r3-secrets.*` 已删除。
- **零残留复核**：
  - `docker ps -a` 含 `lucy-uat-qla-r3` 容器：**0**
  - `docker volume ls` / `docker network ls` 含 `lucy-uat-qla-r3` 卷与网络：**0**
  - `/tmp/lucy-uat-qla-r3-secrets.*`：**0**
  - `evidence/` 明文 Token 检索（`grep -rnF`）：**0 匹配**
- **基线与保留镜像零污染**：
  - `images-before.txt` 与 `images-after.txt` `diff`：**0 差异**（`project-lucy:demo`、`project-lucy:sqlite-demo`、`project-lucy:debug-main`、`project-lucy:main-0.35.0` 等全部完好）。
  - 主 demo `compose-lucy-1`（`55176`/`57881`）跑后 `GET http://127.0.0.1:55176/api/health`：`ok: true`, `status: "ok"`, `ktxRuntime.ready: true`, `gitSha: "aa368ae0e2201c99366eb81c036748659aef607b"`（`evidence/main-demo-health-after.json`）。
