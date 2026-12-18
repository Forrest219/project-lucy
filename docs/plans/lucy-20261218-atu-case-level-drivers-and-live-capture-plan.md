# ATU-v043 用例级驱动与 live capture 最小实现 Plan（REQ-0220 × REQ-0218｜G4／G7 补齐）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1 |
| 日期 | 2026-12-18 |
| 稳定 ID | REQ-0220 × REQ-0218（审计问询链路 UAT 的 G4／G7 夹具补齐；无 M 编号——M 编号属 `webui/docs/plans/` 的 WO 序列） |
| 关联主 Spec | [lucy-20261209-audit-inquiry-trace-upgrade-spec.md](../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md)（v1.3.2 冻结契约，本 Plan 不改） |
| 关联主 Plan | [lucy-20261209-audit-inquiry-trace-upgrade-plan.md](lucy-20261209-audit-inquiry-trace-upgrade-plan.md)（M61，冻结契约，本 Plan 不改） |
| 关联 UAT 套件 | [audit-inquiry-trace-upgrade/suite.md](../qa/uat/suites/audit-inquiry-trace-upgrade/suite.md)（v1.3.2，117 场景＝113 必做＋4 非出口 PERF 调试；caseIds 恰为 15 必做项，`deferredCases:["ATU-10"]`） |
| 依据 | [Q1–Q6 裁决记录](../reviews/2026-12-18-req0218-req0220-closure-decisions.md)（六项全部方案 A，含 Q3 隔离测试基建一次性授权）；[第三轮执行报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-third-round/report.md)（判定 **BLOCKED**，AUDIT_PASS 46/46≠UAT PASS，G1–G11 全部披露） |
| 架构对齐 | AUTH-06 · AUTH-10 · AUTH-11 |
| 架构对齐说明 | AUTH-06＝MCP 与 HTTP 多通道同策略；AUTH-10＝审计读权限边界；AUTH-11＝合法纯 MCP 主路径可达。本 Plan 不改产品授权逻辑，仅 host-side UAT 夹具 |
| 目标版本 | v0.43.0（验收槽 `ATU-v043`；冻结候选镜像 `project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68`，digest `sha256:2d1eb4bc…461d42`，commit `f55b9b68`） |
| 优先级 | P1（0.43 必做 15 项 UAT 由 BLOCKED 走向可判定的唯一路径；不入核心分母） |
| 状态 | S1｜v0.1 草案；仅获本计划文档起草与 host-side UAT 夹具／驱动实施授权；未改产品运行代码；未执行 G4／G7 实现 |
| 授权边界 | Q3 一次性授权范围：隔离 compose 项目／卷、显式项目名、结束 `down` 保卷、故障默认关闭且有合法查询正控；含 Wm 水位竞态夹具 A–N 独立写入口、Ff 故障点、Gap 副本、Exp 导出夹具、Em／Tr／Dl／Dto、规模档夹具扩展。**禁止**改产品运行代码、重打冻结镜像、改主 Plan／spec／suite 冻结合同；禁止伪造 expected／resolved／case-evidence；不得以 CR／单测／接口探针／粗步骤浏览器／12-17 非验收参考跑次冒充用例 PASS |
| 验收 | 本 Plan「验收与对抗矩阵」V1–V12；第三轮冻结链（prepare `6e478145…`／resolved `14be635e…`／expected `6f15727e…`／prewritten `566d0f33…`／object-bindings `97155070…`）作为基线；G4 补齐后 `real-seed-receipt.json` 不再把 45 个 live 场景按「未鉴权 MCP 401」记 blocked；G7 驱动产出的细节证据可被 `atu-suite-runner.mjs` 按 v1.3.2 口径消费；ATU-10 维持 deferred |

## 三个边界确认（本次已确认）

1. **Wm 写入口**：Q3 已一次性授权「Wm 水位竞态夹具 A–N 的独立写入口」，仅限隔离 compose 项目／卷。实现优先级：① 产品既有 `/api/admin/audit/test-faults{,/reconcile,/backfill}` 故障端点；② 真实鉴权 MCP／管理 API 写入；③ 以上均无产品路径时，按 suite 允许的 `writeVia: isolated retention helper` 形态写一个仅作用于隔离卷的 host-side helper（挂载 named 卷 + 私有脚本目录，不改产品运行代码、不改基础 compose、不触碰任何非隔离库）。每臂必须保存客户端时序／候选 SHA/digest／asOfNow／maxLedgerSeq／sopCursor／liveReadSeq／floor／成员代次摘要及独立 DB／registry 动作清单，**不得保存完整 readToken**。依赖产品故障钩子（G5）或 helper 而当前尚未具备的臂（C/D/E/F/I/K/L/N 等）必须记 `BLOCKED`，不得降级成粗探针 PASS。
2. **G5 开关**：`LUCY_AUDIT_TEST_FAULTS=1` 属产品既有能力（`deploy/compose/docker-compose.ior-uat.yml`、`scripts/uat/req0267/audit-faults-override.yml` 已有先例），**不是新代码**。仅允许在隔离 compose 项目上以 host-side override 文件在跑次窗口内启用；基础 compose 不改、默认关闭；跑次结束必须关闭并重跑 ATU-01 作为合法查询正控；故障点仅隔离栈可用。复用 `scripts/uat/req0267/run-windows.mjs` 的 GET／PUT／DELETE `/api/admin/audit/test-faults` 调用形状。
3. **是否落盘计划文档**：**是**。本文件即落盘计划：`docs/plans/lucy-20261218-atu-case-level-drivers-and-live-capture-plan.md`，并已在 [docs/plans/README.md](README.md) 登记索引。仓库级 `docs/plans/` 使用 `lucy-YYYYMMDD-<slug>-plan.md`，不使用 M 编号；本 Plan **不改**主 Plan／spec／suite（这三者参与第三轮冻结 contract 哈希），因此不破坏既有冻结链；一旦后续确需修改它们，必须整链重冻（prepare→seed→oracle→audit→runner→cleanup）。

## Non-negotiable boundaries

1. **只改 host-side UAT 夹具与文档**：新增／修改限定在 `scripts/uat/`（新增 `atu-*.mjs`、必要时扩展 `atu-seed.mjs`／`atu-fixtures.mjs`／`atu-suite-runner.mjs` 的 host 侧逻辑）、`docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/` 新跑次目录、`docs/plans/` 与配套文档；**禁止**修改 `webui/` 产品运行代码与 `server/` 运行时代码。
2. **不重打冻结镜像**：候选镜像 `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42` 与改前 Base `sha256:41db0ccc…` 均冻结，沿用原 digest；不修改冻结镜像内的任何文件。
3. **不伪造证据**：`expected.json`／`resolved-manifest.json`／`case-evidence.json`／`fixture-evidence/*.json`／`runner/case-results/*.json` 只能由真实驱动与真实库行／真实浏览器／真实 API 响应生成；不得手写 PASS、不得以 CR／单测／接口探针／粗步骤浏览器／12-17 非验收参考跑次冒充用例 PASS；缺证据必须让 runner 继续输出 `missing_case_execution_evidence` → BLOCKED。
4. **Wm 写入口仅限隔离栈**（见「三个边界确认」第 1 条）：不得改产品运行代码；helper 只挂隔离 named 卷 `lucy-atu-v043-iso-20261218_lucy-demo-data`；不得触碰用户真实数据或非隔离项目；每臂不得保存完整 readToken。
5. **G5 故障默认关闭**（见「三个边界确认」第 2 条）：`LUCY_AUDIT_TEST_FAULTS=1` 只在隔离 compose 项目的 host-side override 中、仅在跑次窗口内启用；基础 `docker-compose.demo.yml`／`docker-compose.customer-stability.yml` 不改；窗口结束立即关闭并重跑 ATU-01 合法查询正控；故障点不得出现在任何非隔离栈。
6. **不改冻结合同文件**：主 Spec `lucy-20261209-audit-inquiry-trace-upgrade-spec.md`、主 Plan `lucy-20261209-audit-inquiry-trace-upgrade-plan.md`、Suite `suite.md`（v1.3.2）三者参与 contract 三方哈希；本 Plan 阶段不得修改，避免触发整链重冻。
7. **不新增第二条步骤路径／不新增安全库 DDL 写／不做逐 token 缓存／不做无界扫描**（Dto 边界）：Dto 驱动复用既有 eventId 精确步骤与 turns 详情路径，只是夹具与断言层；不得为通过 Dto 用例而放宽安全库 schema 或进程内逐 token 缓存。
8. **不破坏既有粗探针与 runner 契约**：新增 `atu-browser-case-driver.mjs` 等驱动不得改写 `atu-browser-evidence.mjs` 的 4 粗步骤既有输出格式；runner 的 `manifestJson.outputSlots.caseEvidencePath`、`cases.<caseId>.{status,reason,evidenceRefs,browserTimingMs?,apiTimingMs?}`、`elements[]`、ATU-R0 活探针、ATU-E 派生口径均保持不变。
9. **ATU-10 维持 deferred**：`deferredCases:["ATU-10"]` 不改；4 个 PERF 场景保持 `caseIds:[]`／`exitScope:"non_043_debug"`／`deferredCaseRef:"ATU-10"`，调试结果不得计入 0.43 出口。
10. **敏感信息不外泄**：admin 口令、readToken、审计 reader 口令只存 `/private/tmp/lucy-uat-20261218/atu/`（目录 0700、文件 0600）；不写入 docs、manifest、回执、回复、可跟踪文件；manifest／回执不得含 `password/secret/token/key` 字段名。
11. **进程性授权边界**：Q3 授权不扩大产品运行代码或导航范围；导航提案仍须独立确认；0.45 后继 SC-14–SC-17 不纳入本批。
12. **commit 规范**：`test(uat):`（新增／修改 `scripts/uat/` 驱动与夹具）、`docs(plans):`（本计划与索引）、`docs(uat):`（跑次报告与 README）；按 Task 逐项提交，单任务单提交，不混入跨任务改动。

## 目标

在**不改产品运行代码、不重打冻结镜像、不改主 Plan／spec／suite 冻结合同**的前提下，把第三轮报告披露的 G4（`probeLiveStack` 探测口径错误导致 45 个 live 场景整体 blocked）与 G7（Wm／Dto／Tr／Browser 用例级驱动与 live capture 缺失，15 个必做 case 全 BLOCKED）补成**可产生 runner 可消费的用例级证据**的 host-side 最少实现，使下一轮隔离栈重跑中：

① G4 拆成四项可独立判定的探针/记录——webui health、MCP 端点可达（含未鉴权 401）、MCP 已鉴权（私有 token 注入）、故障钩子状态（仅 `LUCY_AUDIT_TEST_FAULTS=1` 且端点 200 才为 true）；`seedDatabase` 的 live 分支按真实前置原因写 `blockedBy`（`missing_identity_token`／`fault_hooks_disabled`／`live_driver_not_run`），不再把未执行写成可达；
② G7 按依赖顺序最小落地：公共驱动库与证据聚合器 → Dto 契约驱动（ATU-D）→ Wm 首批只读臂 → Browser Day-0（ATU-R0／ATU-01／ATU-04／ATU-05）→ live capture（READ 25／TOKEN 9／MISC 7 其中 FAULT-* 依赖 G5／PERF 4 调试非出口）→ Tr 整页翻译与保真断言（ATU-12）→ 其余 Browser 与 Wm 臂（依赖 Ff／Exp／Gap／Dl 夹具与 G5，缺失即如实 BLOCKED）；
③ 以整链重冻重跑（prepare→seed→oracle→audit→runner→cleanup）验证：第三轮冻结链保持可复现的基线口径，`real-seed-receipt.json` 不再出现「未鉴权 401 → 全体 blocked」；能产出真实证据的用例按 v1.3.2 口径逐项判定 PASS／FAIL／BLOCKED，**G4／G7 本身不产生任何 PASS**。

## 开工前置

1. **第三轮冻结链可复现**：`<docsWt>/docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-third-round/` 已存在（`report.md`、`README.md`、`prepare-manifest.json`、`oracle/resolved-manifest.json`、`audit/expected-resolved-audit.json`（46/46 AUDIT_PASS）、`expected.json`、`case-evidence.json`、`runner/result.json`（BLOCKED）、`fixture-output/`、`cleanup/`、`environment/`、`browser/`、`baseline/`、`logs/`、`compose/`）；冻结哈希如上表元数据。
2. **隔离栈与身份重注能力已实测**：`compose -p lucy-atu-v043-iso-20261218 -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml -f <run>/compose/docker-compose.image-override.yml up -d --no-build`；端口 `56120`（WebUI）／`58120`（MCP proxy）／`54120`（MySQL）；身份 5 类（adminCreation、auditReader、noAuditReader、interactiveMcp、integrationMcp、probeMcp）经 `/private/tmp/lucy-uat-20261218/atu/provision-access.cjs` 挂 named 卷注入后 `chown 10001:10001 /data/webui/config/access.yaml` 并重启 lucy 容器；重启后须等 `/api/health` 200 数秒再跑 verify（启动窗口内 MCP `initStatus=0`、审计 API 503）。
3. **私有资产就位**（不进入仓库）：`/private/tmp/lucy-uat-20261218/atu/` 下 `admin-password.txt`、`secrets/r3-*-token.txt`、`secrets/r3-audit-reader-password.txt`、`build-prepare-manifest.mjs`、`audit-expected-resolved.mjs`、`make-case-evidence.mjs`、`verify-identities.mjs`、`provision-access.cjs`、`clear-verify-rows.mjs`、`actual-cleanup.mjs`、`remove-r3-admin.mjs`、`gen-inferred-turns.mjs`、`predicted-object-bindings.json`；目录 0700、文件 0600。
4. **scale 档可重播**：`UAT_DEMO_DB_CONTAINER=lucy-atu-v043-iso-20261218-demo-db-1 UAT_LUCY_CONTAINER=lucy-atu-v043-iso-20261218-lucy-1 bash scripts/uat/seed-large-schema-fixtures.sh mysql`（0→1201 表）＋`node scripts/uat/check-uat-scale-baseline.mjs`（exit 0）。
5. **文档门禁全绿**：在 docs worktree 根 `npm run -s lint:spec-docs && npm run -s lint:spec && npm run -s lint:uat-verdict && npm run -s lint:e2e-ledger && npm run -s lint:inventory-stage && npm run -s lint:status-funnel && npm run -s lint:status-vocab && npm run -s lint:release-consistency` 全部 exit 0。
6. **产品侧先例已定位（只读）**：`deploy/compose/docker-compose.ior-uat.yml`（env `LUCY_AUDIT_TEST_FAULTS: "1"` ＋ `LUCY_UAT_LOG_REDACT_PREFIXES`）、`scripts/uat/req0267/audit-faults-override.yml`、`scripts/uat/req0267/run-windows.mjs`（GET／PUT／DELETE `/api/admin/audit/test-faults`）、`scripts/uat/ior-lib.mjs`（:463 处 test-faults 调用）。
7. **host-side 驱动范式已定位（只读）**：`scripts/uat/iqc-driver-lib.mjs`（`IqcMcpClient`、`sqliteQuery/batch/write`、`dockerExec/Inspect`、`readAccessYaml/writeAccessYaml`、`healthJson/waitHealthReady/restartLucy`、`loadIdentityTokens/resolveSecretsDir`）、`scripts/uat/iqc-live-cases.mjs`（990 行 live case driver 范式，Recorder `check/missingFixture/result`）、`scripts/uat/iqc-host-capture.mjs`、`scripts/uat/iqc-suite-runner.mjs`。
8. **单测现状**：`node --test scripts/uat/__tests__/atu-harness.test.mjs scripts/uat/__tests__/atu-seed.test.mjs scripts/uat/__tests__/iqc-harness.test.mjs` 25/25 通过，作为回归基线。

## Context for Developer

- **runner 只是聚合器（不改契约）**：`scripts/uat/atu-suite-runner.mjs` 读取 `manifestJson.outputSlots.caseEvidencePath` 指向的 `case-evidence.json`：`cases.<caseId>.{status,reason,evidenceRefs,browserTimingMs?,apiTimingMs?}`，缺证据 → `missing_case_execution_evidence` → BLOCKED；ATU-R0 走活探针；ATU-E 由 `elements[]` 经 `evaluateElementSummary` 派生。场景证据槽由 `scripts/uat/atu-expected-scenarios.mjs` 的 `evidenceSlotsFor`（:79）给出：`fixture-evidence/<scenarioId>.json` ＋ `runner/case-results/<caseId>.json`。G7 的驱动只需产出这些文件，**不要改 runner 判定口径**。
- **Browser 现状**：`scripts/uat/atu-browser-evidence.mjs` 的 `collectBrowserEvidence`（:56）只做 4 个粗步骤（initialLoad／turnsAllList／turnDrawerAndNoTableFlicker／callsTab），前台 Chrome `channel:"chrome", headless:false, args:["--window-size=1920,1080"]`；第三轮 `overallPass=true` 但非用例级（G6）。新驱动 `atu-browser-case-driver.mjs` 必须独立，不破坏此格式，计时分列 `browserTimingMs`／`apiTimingMs`。
- **G4 根因两处**：① `scripts/uat/atu-seed.mjs:120` `probeLiveStack` 以未鉴权 `POST /mcp ping` 探测，401 → `mcp=false`；② `scripts/uat/atu-seed.mjs:565-573` `seedDatabase` live 分支 `live += 0` 且 `probe.reachable` 假时把 READ／TOKEN／MISC／PERF 共 45 个加入 `blocked`。真实写库 CLI 在 `:677-700` 产出 `scenario-plan.json`、`live-probe.json`、`seed-receipt.json`、`real-seed-receipt.json`。
- **fixtures CLI**：`scripts/uat/atu-fixtures.mjs` 的 manifest 校验与 seed／oracle／check／cleanup 分支；真实写库分支先 `cleanupSeededRows(db)` 写 `removedBefore`；cleanup 分支只写 CLEANED 回执（G11），实际删行仍由 host 侧容器脚本完成。
- **场景分组与 Wm 臂**：`atu-expected-scenarios.mjs` 117 场景＝SRC 15／FU 6／SH 24／STEP 9／GAP 6／EXP 7／READ 25／TOKEN 9／PERF 4／DEEPLINK 5／MISC 7；Wm 臂 setupInputs 在 :643-811（READ 场景）。Wm 臂 A–N 中 A／B／G／H／J／M 的只读部分可用真实鉴权 MCP ＋ 隔离库只读；C／D／E／F／I／J／K／L／M／N 依赖产品 test-faults 开关（G5）或 suite 允许的 `writeVia: isolated retention helper`（隔离卷 helper）。
- **产品故障钩子**：`LUCY_AUDIT_TEST_FAULTS=1` 挂载 `/api/admin/audit/test-faults`、`/api/admin/audit/test-faults/reconcile`、`/api/admin/audit/test-faults/backfill` 及 `LUCY_UAT_LOG_REDACT_PREFIXES`；实现位于产品服务侧（`server/proxy/audit-test-faults.ts` 在本工作树不可见，仅 `scripts/uat/qcf-container-driver.mjs` 以 load 名引用），因此驱动一律走 HTTP 端点，不读取／修改产品源码。
- **第三轮审计 findings**：G1（`call_access_class` 播种为 NULL，`atu-seed` 写入的 `access_class` 列不存在）、G2（delivery／ledger 终态列 NULL）、G3（object-bindings 全 `planned`，无行级指针）、G4、G5、G6、G7、G8（Base legacy 行 `call_access_class` 默认 `interactive`）、G9（seed receipt 记容器内路径）、G10（seed 产物 `scenario-plan.json` 与预写 plan 字节不同，冻结契约为 `fixture/scenario-plan.prewritten.json`）、G11（cleanup CLI 仅写回执）。本 Plan 只补 G4 与 G7；G1／G2／G3／G8／G9／G10 维持披露，凡依赖它们的场景仍须按实际缺证据记 BLOCKED。
- **编码约定**：新增脚本保持零第三方依赖（仅 node 内置 ＋ 既有 `scripts/uat/` 工具）；私有 token／口令只从 0600 文件读取并经环境变量注入；驱动必须把宿主侧前置缺失写成结构化 `blockedBy` 而非粗抛错；输出 JSON 不得含 `password/secret/token/key` 字段名；不新增安全库 DDL 写、不做逐 token 缓存、不做无界扫描。

## Codex Direct Prompt

```text
你在 project-lucy 仓库（docs worktree 位于 .worktrees/docs-trace-closure-req0218-req0220，分支 docs/trace-closure-req0218-req0220；夹具代码在 main 仓库 scripts/uat/）按本 Plan 实施 REQ-0220 × REQ-0218 的 G4／G7 补齐。
必读：docs/plans/lucy-20261218-atu-case-level-drivers-and-live-capture-plan.md 的 Non-negotiable boundaries、三个边界确认、Context for Developer；docs/qa/uat/suites/audit-inquiry-trace-upgrade/suite.md（v1.3.2）；第三轮报告 runs/2026-12-18-lucy-atu-v043-third-round/report.md 与 audit/expected-resolved-audit.json。
硬约束：只改 host-side UAT 夹具（scripts/uat/ 新增驱动、atu-seed.mjs 的 G4 探针拆解）与文档；不改 webui/、server/ 产品运行代码；不重打冻结镜像；不改主 Spec／主 Plan／suite.md（冻结 contract）；不伪造 expected/resolved/case-evidence；故障开关 LUCY_AUDIT_TEST_FAULTS=1 仅经隔离 compose 项目 host-side override 在窗口内启用、结束关闭并重跑 ATU-01；Wm 写入口仅限隔离栈（优先产品 test-faults／真实 MCP/API，缺失产品路径时用只挂隔离卷的 host-side helper），每臂不保存完整 readToken；缺失前置的用例必须结构化记 BLOCKED。
执行顺序：Task G4-1→G4-4 → G7-0 →（可并行）G7-1／G7-2／G7-3 → G7-4 → G7-5 → G7-6 → G7-7；每个 Task 跑对应单测（node --test scripts/uat/__tests__/...）并单独提交（test(uat):／docs(plans):／docs(uat):）。
输出要求：逐 Task 汇报改动文件、测试命令与结果、仍 BLOCKED 的用例与原因；若某前置仍缺失，如实记 BLOCKED，不得降级为粗探针 PASS，不得宣称整套 UAT PASS。
```

## 文件面清单（Files）

| 类型 | 文件 | 涉及符号／区间 | 变更要点 |
|---|---|---|---|
| 新增 | `scripts/uat/atu-driver-lib.mjs` | 私有 secrets 读取、隔离 compose 项目/卷常量、`sqliteQuery` 封装、`IqcMcpClient` 复用、recorder（`check/missingFixture/result`） | G7-0 公共驱动库；零外部依赖；不写 token 到输出 |
| 新增 | `scripts/uat/atu-evidence-writer.mjs` | `writeScenarioEvidence`、`writeCaseResult`、`mergeCaseEvidence` | 写 `fixture-evidence/<scenarioId>.json`、`runner/case-results/<caseId>.json`、合并 `case-evidence.json`；不改 runner 口径 |
| 新增 | `scripts/uat/atu-dto-contract.mjs` | `runDtoCases`、schema／夹具工件断言、adapter 缺失 503 依赖 G5 | G7-1；复用既有 eventId 精确步骤与 turns 详情；不新增 IPC／DDL 写／逐 token 缓存 |
| 修改 | `scripts/uat/atu-seed.mjs` | `probeLiveStack`（:120）拆四项；`seedDatabase` live 分支（:565-573）写 `blockedBy`；CLI 输出（:677-700） | G4-1/G4-2；不改 expected 合同；`live` 语义改为「真实驱动已执行」 |
| 新增 | `scripts/uat/atu-wm-driver.mjs` | 屏障执行器、A/B/G/H/J/M 只读臂、其余臂按前置记 BLOCKED | G7-2/G7-6；每臂记录时序／摘要；不保存完整 readToken |
| 新增 | `scripts/uat/atu-browser-case-driver.mjs` | Playwright Chrome headed 1920×1080；ATU-R0／ATU-01／ATU-04／ATU-05 及后续用例；ATU-E 按 E1–E20 逐元素 | G7-3/G7-6；不破坏 `atu-browser-evidence.mjs` 4 粗步骤格式；计时分列 |
| 新增 | `scripts/uat/atu-live-driver.mjs` | READ 25／TOKEN 9／MISC 7（FAULT-* 依赖 G5）／PERF 4（调试非出口） | G7-4；缺前置结构化 BLOCKED |
| 新增 | `scripts/uat/atu-tr-driver.mjs` | 整页翻译正控（DOM 断言＋截图）；SQL／入参／表／列／工具／问询 ID／关联键／链路 ID 保真断言 | G7-5；对应 ATU-12 与 Tr 场景 |
| 新增 | `scripts/uat/__tests__/atu-driver-lib.test.mjs` | recorder／证据写入／blockedBy 结构化断言 | 单测回归；随各 Task 扩展 |
| 新增 | `docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/<新跑次>/` | 整链产物＋`report.md`＋`README.md` | G7-7 整链重冻重跑产物 |
| 修改 | `docs/plans/README.md` | 索引表新行 | 登记本 Plan |
| 新增 | `docs/plans/lucy-20261218-atu-case-level-drivers-and-live-capture-plan.md` | 本文件 | 计划落盘 |

## 实施任务拆分

### Task G4-1 —— 拆分 `probeLiveStack` 为四项可独立判定探针

- **Files**：`scripts/uat/atu-seed.mjs`（`probeLiveStack` :120 及 `environment` 透传）、`scripts/uat/__tests__/atu-seed.test.mjs`
- **Steps**：
  1. 把 `probeLiveStack` 拆成 `webuiHealth`（`GET /api/health` 200）、`mcpEndpointReachable`（未鉴权 `POST /mcp` 返回 401 即 true，语义为「端点存在且鉴权生效」）、`mcpAuthenticated`（用私有 token 调用 `initialize`／`tools/list` 成功才 true）、`faults`（仅当环境显式启用故障钩子且 `GET /api/admin/audit/test-faults` 200 才 true）。
  2. `live-probe.json` 同时记录四项布尔值与各自证据（HTTP 状态、耗时、端点），不记录 token 本体。
  3. 保留旧字段映射（`mcp` 不得再直接等于未鉴权 401 的结果）并在单测中固定四态笛卡尔关键分支。
- **Expected**：单测覆盖四探针各 true/false 分支，`mcpEndpointReachable=true` 时 `mcpAuthenticated` 可独立为 false；输出不含敏感字段名。
- **Commit**：`test(uat): 拆分 ATU live 探测为 health／MCP 可达／MCP 鉴权／故障钩子四态`

### Task G4-2 —— `seedDatabase` live 分支改为结构化 `blockedBy`

- **Files**：`scripts/uat/atu-seed.mjs`（:565-573 及相关常量）、`scripts/uat/__tests__/atu-seed.test.mjs`
- **Steps**：
  1. live 分支按前置判定写入 `blockedBy`：`missing_identity_token`（私有 token 文件缺失／未注入）、`fault_hooks_disabled`（G5 未开启或端点非 200）、`live_driver_not_run`（驱动尚未执行）；保留 `live` 计数但语义改为「真实驱动执行过的场景数」，不再以假值推高。
  2. 45 个 live 场景（READ／TOKEN／MISC／PERF）逐场景写 `blockedBy` 与 `status: blocked`，不再统一以「probe.reachable 为假」覆盖全部。
  3. 保持 `real-seed-receipt.json` 字段名不含 `token/password/secret/key`。
- **Expected**：单测验证三类 `blockedBy` 各自命中；在健康隔离栈下 `mcpAuthenticated=true` 时 READ／TOKEN／MISC 不再因 401 记 blocked，而必须有驱动证据或记 `live_driver_not_run`。
- **Commit**：`test(uat): ATU seed live 分支按前置写 blockedBy 并修正 live 计数语义`

### Task G4-3 —— 身份与故障时机注入（token 仅仓外 0600 目录环境变量）

- **Files**：`scripts/uat/atu-seed.mjs`（resolver 接入点）、`scripts/uat/__tests__/atu-seed.test.mjs`
- **Steps**：
  1. 按 `resolveSecretsDir` 语义解析 `/private/tmp/lucy-uat-20261218/atu/secrets` 只读注入环境变量（不落盘、不写回执）。
  2. 故障钩子探针仅在隔离 compose 项目 `lucy-atu-v043-iso-20261218` 上下文中启用；非隔离项目直接 `faults:false` 并记原因。
  3. 单测用临时目录构造 0600 文件；断言输出 JSON 不含敏感字段。
- **Expected**：单测通过；缺失目录／文件时返回 `missing_identity_token` 而非抛异常。
- **Commit**：`test(uat): ATU 身份 token 经仓外 0600 目录注入并在探针中校验隔离项目`

### Task G4-4 —— 审计脚本与单测同步 G4 口径

- **Files**：`scripts/uat/__tests__/atu-seed.test.mjs`（以及仓库内已跟踪的审计断言脚本如有）、第三轮 `audit/expected-resolved-audit.json` 的 `G4` finding 文案（仅下一轮重跑时由审计脚本按新值生成）
- **Steps**：
  1. 审计脚本的 G4 判定从「`live=0` 且 45 blocked」改为逐 `blockedBy` 分类计数，明确写出 `mcpEndpointReachable` 与 `mcpAuthenticated` 分列。
  2. 审计仍**不产生 UAT PASS**，只校验 expected／resolved／库行／回执一致。
- **Expected**：单测与既有 25 项回归全过；G4 finding 在下一轮重跑输出中如实反映新四态与 `blockedBy` 直方图。
- **Commit**：`test(uat): 审计脚本同步 ATU G4 四探针与 blockedBy 分类口径`

### Task G7-0 —— 公共驱动库与证据聚合器

- **Files**：新增 `scripts/uat/atu-driver-lib.mjs`、`scripts/uat/atu-evidence-writer.mjs`、`scripts/uat/__tests__/atu-driver-lib.test.mjs`
- **Steps**：
  1. 从 `iqc-driver-lib.mjs` 提炼可复用封装（`IqcMcpClient`、`sqliteQuery/batch/write`、`dockerExec/Inspect`、`healthJson/waitHealthReady/restartLucy`、`loadIdentityTokens/resolveSecretsDir`），统一隔离 compose 项目名／卷名／端口常量。
  2. 实现 Recorder（`check/missingFixture/result`）与证据写入：`fixture-evidence/<scenarioId>.json`、`runner/case-results/<caseId>.json`、合并 `case-evidence.json`（保留既有 `elements[]` 与已存在 cases）。
  3. 明确合并规则：只覆盖本次真实驱动的 caseId；未驱动 caseId 不得被写成 PASS；缺证据保持缺键以让 runner 输出 `missing_case_execution_evidence`。
- **Expected**：单测覆盖写入路径、合并幂等、缺证据保持缺键；生成 JSON 不含 `password/secret/token/key` 字段名。
- **Commit**：`test(uat): 新增 ATU 公共驱动库与证据聚合器`

### Task G7-1 —— Dto 契约驱动（ATU-D）

- **Files**：新增 `scripts/uat/atu-dto-contract.mjs`、`scripts/uat/__tests__/atu-dto-contract.test.mjs`
- **Steps**：
  1. schema／夹具工件：成功与错误、旧客户端／legacy、token 2048B／超长／伪造／主体／boot／filter／单调 TTL（只在夹具层构造，不新增 IPC／DDL 写／逐 token 缓存／无界扫描）。
  2. 断言四值 `evidence_tasks.status` 与结果哨兵；复用既有 eventId 精确步骤与 turns 详情路径，不造第二条步骤路径。
  3. 服务端 adapter 缺失 503 的负控依赖 G5 故障端点，G5 未启用时该子项记 `blockedBy: fault_hooks_disabled`。
- **Expected**：单测覆盖成功／错误／旧客户端分支；真实跑次产出 `fixture-evidence/dto-*.json` 供 ATU-D 消费。
- **Commit**：`test(uat): 新增 ATU Dto 契约驱动与夹具工件`

### Task G7-2 —— Wm 首批：屏障执行器与 A/B/G/H/J/M 只读臂

- **Files**：新增 `scripts/uat/atu-wm-driver.mjs`（首批段）、`scripts/uat/__tests__/atu-wm-driver.test.mjs`
- **Steps**：
  1. 实现屏障执行器：在列表响应与 facets 请求之间插入竞态臂，记录客户端时序快照。
  2. 实现 A／B／G／H／J／M 的只读部分：使用真实鉴权 MCP ＋ 隔离库只读；每臂保存候选 SHA/digest、`asOfNow`、`maxLedgerSeq`、`sopCursor`、`liveReadSeq`、`floor`、成员代次摘要及动作清单；不保存完整 readToken。
  3. 依赖 G1／G2／G5 或写入口的臂先按前置记 `blockedBy`（`missing_ledger_terminal_facts`／`missing_access_class`／`fault_hooks_disabled`／`write_entry_not_available`）。
- **Expected**：单测覆盖屏障时序快照与 `blockedBy` 结构化输出；真实跑次能产出只读臂证据。
- **Commit**：`test(uat): 新增 ATU Wm 屏障执行器与首批只读臂驱动`

### Task G7-3 —— Browser Day-0：新用例级驱动（ATU-R0／ATU-01／ATU-04／ATU-05）

- **Files**：新增 `scripts/uat/atu-browser-case-driver.mjs`、`scripts/uat/__tests__/atu-browser-case-driver.test.mjs`
- **Steps**：
  1. Playwright Chromium `channel:"chrome", headless:false, args:["--window-size=1920,1080"]`；独立文件，不复用也不改写 `atu-browser-evidence.mjs`。
  2. 先跑 ATU-R0（活探针基线）、ATU-01（列表首屏与合法查询正控）、ATU-04、ATU-05（依赖 Dto 结果，G7-1 未完成时记 `blockedBy: dto_driver_missing`）。
  3. 计时分列 `browserTimingMs` 与 `apiTimingMs`；ATU-E 按 E1–E20 逐元素产出 `elements[]` 供 runner 派生。
- **Expected**：单测覆盖证据形状；真实跑次在 1920×1080 Chrome 产出截图与逐用例断言证据。
- **Commit**：`test(uat): 新增 ATU 浏览器用例级驱动（Day-0 R0／01／04／05）`

### Task G7-4 —— live capture 驱动

- **Files**：新增 `scripts/uat/atu-live-driver.mjs`、`scripts/uat/__tests__/atu-live-driver.test.mjs`
- **Steps**：
  1. READ 25 走真实鉴权 MCP 查询与隔离库行断言；TOKEN 9 覆盖 token 行为；MISC 7 中 FAULT-* 依赖 G5（未开即 `blockedBy: fault_hooks_disabled`）；PERF 4 只做调试、`caseIds:[]`／`exitScope:"non_043_debug"`／`deferredCaseRef:"ATU-10"`。
  2. 每条 live 证据写入 `evidenceSlotsFor` 给出的 `fixture-evidence/<scenarioId>.json`；缺前置写 `blockedBy`，不得写 PASS。
  3. 与 G4-2 的 `blockedBy` 语义对齐。
- **Expected**：单测覆盖各分组缺前置分支；真实跑次产出证据与 `blockedBy` 直方图。
- **Commit**：`test(uat): 新增 ATU live capture 驱动（READ／TOKEN／MISC／PERF 调试）`

### Task G7-5 —— Tr 整页翻译驱动（ATU-12）

- **Files**：新增 `scripts/uat/atu-tr-driver.mjs`、`scripts/uat/__tests__/atu-tr-driver.test.mjs`
- **Steps**：
  1. 整页翻译正控：DOM 断言＋截图；对 SQL／入参／表／列／工具／问询 ID／关联键／链路 ID 做保真断言（不得被翻译改写）。
  2. 与 ATU-12 用例证据槽对齐；敏感值仅从私有目录注入。
- **Expected**：单测覆盖保真断言失败分支；真实跑次产出正控与保真证据。
- **Commit**：`test(uat): 新增 ATU 整页翻译与保真断言驱动`

### Task G7-6 —— Browser 其余用例与 Wm 其余臂

- **Files**：`scripts/uat/atu-browser-case-driver.mjs`（扩展 ATU-06／07／08／09／11／12／13）、`scripts/uat/atu-wm-driver.mjs`（扩展 C／D／E／F／I／K／L／N 臂）
- **Steps**：
  1. Browser 其余用例依赖 Ff／Exp／Gap／Dl 夹具与 G5；缺即逐项 `blockedBy`（`missing_ff_fixture`／`missing_exp_fixture`／`missing_gap_copy`／`fault_hooks_disabled`）。
  2. Wm 其余臂按「三个边界确认」第 1 条实现独立写入口（优先产品 test-faults 端点／真实 MCP/API；无产品路径时用只挂隔离卷的 host-side retention helper）。
  3. 所有依赖 G5 的臂在故障关闭窗口后不得留状态；跑次结束关闭故障并重跑 ATU-01。
- **Expected**：每臂产物含时序／摘要／动作清单；无法实现的臂如实 BLOCKED 并在报告逐一列出。
- **Commit**：`test(uat): 扩展 ATU 浏览器其余用例与 Wm 其余臂写入口`

### Task G7-7 —— 整链重冻重跑与报告更新

- **Files**：`docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/<新跑次>/`（prepare／seed／oracle／audit／runner／cleanup 产物、`report.md`、`README.md`）、`docs/qa/uat/suites/audit-inquiry-trace-upgrade/INDEX.md` 与相关文档（仅非 contract 项）
- **Steps**：
  1. 隔离栈重建（`up -d --no-build`，同项目／端口／镜像／override），身份 5 类重注入并 verify；scale 重播与基线检查。
  2. prepare→seed→oracle→preflight→独立审计→runner（`--case all --strict`）→cleanup；所有哈希写入新跑次 `report.md`。
  3. 审计 RAW 容器状态，必须在 `compose down`（无 `-v`，保 named 卷）之前完成；故障窗口关闭后重跑 ATU-01 正控并入报告。
  4. 更新报告与 README：如实写 PASS／FAIL／BLOCKED 与 G1–G11 现值；AUDIT_PASS 仍注明≠UAT PASS；不得宣称整套 PASS。
- **Expected**：新跑次哈希闭环；runner 判定与证据一致；`real-seed-receipt.json` 不再以未鉴权 401 记全体 blocked；文档 8 门禁与 25 项单测全过。
- **Commit**：`docs(uat): 新增 ATU-v043 G4／G7 补齐轮次报告与索引更新`

## 验收与对抗矩阵

| 编号 | 验收点 | 判定方式 | 对抗／反例 |
|---|---|---|---|
| V1 | G4 四态分立 | 单测固定 `webuiHealth`／`mcpEndpointReachable`／`mcpAuthenticated`／`faults` 分支；实跑 `live-probe.json` 四值可读 | 401 端点存在但 token 缺失 → `mcpEndpointReachable=true`、`mcpAuthenticated=false`；故障未开 → `faults=false` |
| V2 | `blockedBy` 结构化 | 单测 + 实跑 `real-seed-receipt.json` 逐场景带 `blockedBy` | 不得把「未执行」写成可达；`live` 计数只随真实驱动增长 |
| V3 | token 不外泄 | 输出文件字段名扫描（无 `password/secret/token/key`）；secrets 仅 0600 仓外目录 | 人为注入假 token 到测试输出即应被单测拦截 |
| V4 | 证据合并口径 | runner 读 `case-evidence.json` 后：有证据走判定，缺证据 `missing_case_execution_evidence` → BLOCKED | 驱动未运行的 caseId 不得被聚合器填成 PASS |
| V5 | Dto（ATU-D） | fixture-evidence 产出＋断言四值 `evidence_tasks.status` 与哨兵；无新增 DDL 写／缓存 | adapter 缺失 503 在 G5 关闭时记 `fault_hooks_disabled` |
| V6 | Wm 只读臂首批 | 每臂证据含时序／候选 SHA/digest／asOfNow／maxLedgerSeq／sopCursor／liveReadSeq／floor／成员代次摘要／动作清单；不含完整 readToken | 屏障时序不得靠人工 sleep 伪造；缺前置记 `blockedBy` |
| V7 | Browser Day-0 | 1920×1080 前台 Chrome 截图＋逐用例断言；`browserTimingMs` 与 `apiTimingMs` 分列；旧 4 粗步骤文件格式不变 | 粗步骤 `overallPass=true` 不得被当作 ATU-01／04／05 PASS |
| V8 | live capture | READ／TOKEN／MISC 分组证据落盘；FAULT-* 仅在 G5 开启且有正控时产出；PERF 4 不入出口 | G5 未开时 FAULT-* 必须 BLOCKED |
| V9 | Tr（ATU-12） | 整页翻译正控 DOM＋截图；SQL／入参／表／列／工具／问询 ID／关联键／链路 ID 保真断言 | 任一标识被翻译改写即 FAIL |
| V10 | G5 默认关闭 | 基础 compose 与默认运行环境 grep 不到 `LUCY_AUDIT_TEST_FAULTS=1` 生效；仅隔离 override 窗口内启用 | 跑次结束未关故障或未重跑 ATU-01 → 该轮不得结算 |
| V11 | 冻结合同未改 | `git diff` 无主 Spec／主 Plan／suite.md 改动；第三轮冻结哈希仍可复算 | 若确需修改合同 → 必须整链重冻并重写报告 |
| V12 | 文档与回归 | 8 个 docs 门禁 exit 0；`node --test` 25 项基线＋新增单测通过 | 新增文档须在 `docs/plans/README.md` 有链接，否则 `lint:spec-docs` index 违规 |

## 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| 修改主 Spec／主 Plan／suite 触发 contract 哈希变化 | 第三轮冻结链失效，需整链重冻 | 本 Plan 阶段不碰三者；如必须改，按 G7-7 整链重冻 |
| 产品侧未暴露足够的 Wm 写路径或 Dto adapter | 部分臂长期 BLOCKED | 优先产品 test-faults／真实 API；缺失即如实 BLOCKED 并在报告列出，不降级 |
| G5 故障钩子开启后遗留故障状态 | 污染合法查询正控与后续跑次 | 仅窗口内开启；结束即 DELETE／关闭并重跑 ATU-01；`compose down` 无 `-v` |
| 容器重启后启动窗口（MCP `initStatus=0`、审计 API 503） | 探针误判、证据偶发失败 | 探针等待 `/api/health` 200 后重试；verify 前必要时先 DELETE 残留 `atu_r3_audit_reader` 保持 adminCreation=200 |
| 证据写入与 runner 既有 case-evidence 结构不一致 | runner 回归 | G7-0 单测固定形状；G7-7 整链实跑验证；保留未驱动 caseId 缺键 |
| 写入 helper 触及非隔离库或敏感信息外泄 | 违反 Q3 边界 | helper 仅挂 `lucy-atu-v043-iso-20261218_lucy-demo-data`；secrets 0600；输出字段名扫描入单测 |
| 审计在容器 down 之后运行 | 审计失败（服务容器状态检查） | 按 G7-7 Step 3 排序：audit／runner 在 `compose down` 之前完成 |
| 误把 AUDIT_PASS／粗探针当作 UAT PASS | 错误结算 | README／报告固定注明 AUDIT_PASS≠UAT PASS；G4／G7 不产生 PASS；缺证据一律 BLOCKED |

## 完成定义

1. G4-1～G4-4 与 G7-0～G7-7 全部按任务提交（`test(uat):`／`docs(plans):`／`docs(uat):`），无跨任务混入；`git diff` 无产品运行代码与冻结镜像改动。
2. 新跑次目录完整：prepare→seed→oracle→preflight→独立审计→runner→cleanup 产物齐全，哈希闭环写入 `report.md`；`real-seed-receipt.json` 逐场景带 `blockedBy`，不再出现「未鉴权 401 → 45 场景全 blocked」。
3. 15 个必做 case 的最新判定按 v1.3.2 口径如实给出：有真实证据者 PASS／FAIL，前置缺失者 BLOCKED 并写明 `blockedBy`；ATU-10 维持 deferred；PERF 4 保持非出口调试。
4. 每臂证据不含完整 readToken；仓内无敏感值；secrets 仅 0600 仓外目录。
5. 8 个 docs 门禁 exit 0；`node --test scripts/uat/__tests__/atu-harness.test.mjs atu-seed.test.mjs iqc-harness.test.mjs` 25 项与新增单测全过。
6. 本 Plan 与 `docs/plans/README.md` 索引一致；主 Spec／主 Plan／suite.md 未被修改（若确需修改，已完成整链重冻）。

## Final Verification Checklist

- [ ] `git status --porcelain` 与 `git diff --stat` 显示仅 `scripts/uat/`、`docs/` 变更，无 `webui/`／`server/` 运行代码改动
- [ ] `grep -rn "LUCY_AUDIT_TEST_FAULTS" deploy/compose/docker-compose.demo.yml deploy/compose/docker-compose.customer-stability.yml` 无命中（基础 compose 未改）
- [ ] `node --test scripts/uat/__tests__/atu-harness.test.mjs scripts/uat/__tests__/atu-seed.test.mjs scripts/uat/__tests__/iqc-harness.test.mjs` 25/25 通过；新增 `scripts/uat/__tests__/atu-*.test.mjs` 通过
- [ ] 8 个 docs 门禁（`lint:spec-docs`／`lint:spec`／`lint:uat-verdict`／`lint:e2e-ledger`／`lint:inventory-stage`／`lint:status-funnel`／`lint:status-vocab`／`lint:release-consistency`）exit 0
- [ ] 新跑次 `report.md` 含哈希表、环境容器 ID、身份指纹、scale 数值、逐 case 判定与 `blockedBy` 直方图
- [ ] `runner/result.json` 与 `case-evidence.json` 一致；缺证据仍为 BLOCKED
- [ ] `compose down`（无 `-v`）后 named 卷保留、无残留容器；G5 故障状态已关闭且 ATU-01 正控已重跑
- [ ] 仓内无 `password/secret/token/key` 字段名回执或明文凭证

## Reviewer Checklist

- [ ] 三个边界（Wm 写入口／G5 开关／计划落盘）在实现中未被越界：无产品代码改动、故障默认关闭有正控、helper 仅挂隔离卷
- [ ] `probeLiveStack` 四态逻辑无「401 即假」的旧口径残留；`blockedBy` 枚举与单测一致
- [ ] 证据聚合器不把未驱动 caseId 写成 PASS；`elements[]` 与 `caseEvidencePath` 契约未变
- [ ] Wm 每臂记录字段完整（时序／候选 SHA/digest／asOfNow／maxLedgerSeq／sopCursor／liveReadSeq／floor／成员代次摘要／动作清单），且无完整 readToken
- [ ] Browser 新驱动与 `atu-browser-evidence.mjs` 粗探针隔离；计时分列；前台 Chrome 1920×1080
- [ ] 主 Spec／主 Plan／suite.md 无改动；如有改动则已整链重冻且报告哈希一致
- [ ] 报告不使用「全套 PASS」措辞；AUDIT_PASS 仍注明≠UAT PASS；G1–G11 现值如实保留
- [ ] 文档门禁与单测输出已附在交付说明中
