# REQ-0295（LUCY-040 P-01 + P-03）S5 功能合同收口记录

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0295`（`LUCY-040` P-01；P-03 同步纳入） |
| 标题 | described-only 结算清门禁与 MCP 重载 unsupported 回退 |
| 目标版本 | `v0.44.0`（Track A 最小修复；不入既有核心分母） |
| 日期 | 2026-12-21 |
| 闭口层级 | 功能合同（S5；≠ 可上线；≠ 发布取证；≠ 替代 Release Gate） |
| 最终判定 | **PASS** |
| 候选提交 | 工作区 HEAD `dfc0c8c41559505a5959de71425580fa3f5de9ed`（`gitDirty=true`；REQ-0295 修复随工作区入镜像，见 F-01） |
| 候选镜像 | `project-lucy:req0295-uat`（`sha256:c6870505aff277449634d0a8fa670813a0f3ec749bcebc0848aceb738f59e323`，`LUCY_GIT_SHA=dfc0c8c4…`、`LUCY_GIT_DIRTY=1`，KTX `0.16.0`） |
| 关联 | [正文](../backlog/entries/REQ-0295-lucy040-described-gate-clear-and-reload-fallback.md) · [代码与单测审阅／S4.1 推进](2026-12-21-req0295-review-and-s4-handoff.md) · 无独立 Spec／Plan（Track A 最小修复） |
| UAT 证据 | [UAT-SUITE-REQ0295-LUCY040-GATE-CLEAR-RELOAD-FALLBACK](../qa/uat/suites/req0295-lucy040-gate-clear-reload-fallback/suite.md) · [2026-12-21 跑次报告](../qa/uat/suites/req0295-lucy040-gate-clear-reload-fallback/runs/2026-12-21-mcode-req0295-lean-docker/report.md) · [INDEX](../qa/uat/INDEX.md) |
| 环境 | 隔离 Docker `lean`（Compose 项目 `lucy-req0295-uat`，WebUI `55395`／MCP `57995`，保留 named volume）＋真实 HTTP 管理 API（Owner 会话）＋纯 MCP；无 WebUI 必做臂 |

## 1. 覆盖承诺与验收逐项核对

| 承诺 | 范围 | 证据来源 | 结果 |
|---|---|---|---|
| P-01 约束生效 | 故障缝武装（`readback_mismatch`，`sources=[orders,returns]`）后发布：结算 `failed`、`changedSources` 含两源；`staleCount=2`；纯 MCP 两源拒绝 `semantic_execution_stale`，未受影响源正常 | U-01（validate 1971 ms／publish 1782 ms；release `rel_20261221_160652_792_0a2ae742`；MCP 拒绝 29 ms／30 ms，健康源 441 ms） | PASS |
| P-01 负向保护 | S_A 仍 stale 时仅改根级 `descriptions`（`changed:[]`、`described:[S_A]`）再命中故障缝：结算 `failed`，`staleCount` 保持 2，两源仍指向旧 release，纯 MCP 仍拒绝 | U-02（validate 1519 ms／publish 1302 ms；release `rel_20261221_161043_415_29406be8`；MCP 拒绝 26 ms／23 ms；健康源 771 ms） | PASS |
| P-01 主路径恢复 | 移除故障缝后对 S_A 做 described-only 发布并结算 `confirmed`：仅 S_A 门禁清除（`staleCount=1`），纯 MCP 恢复；未在本轮 `described` 的 S_B 仍 stale 且拒绝 | U-03（validate 1550 ms／publish 1559 ms；release `rel_20261221_161102_135_383c99dc`；MCP 恢复 416 ms、S_B 拒绝 30 ms、健康源 425 ms） | PASS |
| P-03 回退重载＋状态持久化＋D3 联动 | 无 supervisor 通道夹具下 Owner 调用 `POST /api/admin/mcp-runtime/reload`：`succeeded`／`verified`／`reachable`／`cli-*`／`requestedDigest=actualDigest`／`semanticExecutionLinkage.triggered=true`；`GET /api/admin/mcp-runtime/status` 为 `current`／`succeeded`／`verified`；审计 id 19（reload succeeded committed）与 id 20（retry confirmed committed）；联动结算 `staleCount=0` | U-04（reload HTTP 200 1072 ms，`durationMs=1063`；status 17 ms；MCP returns 414 ms／people 290 ms） | PASS |
| P-03 负向对照 | `LUCY_KTX_MCP_RELOAD=0` 下 reload 返回 `unsupported`、`detail=LUCY_KTX_MCP_RELOAD=0`、无 `semanticExecutionLinkage`；审计 id 21（unsupported committed）；状态未被误改；MCP 仍可用 | U-05（reload HTTP 200 4 ms，`durationMs=1`；status 6 ms；MCP returns 314 ms；容器环境变量实测为 `0`） | PASS |
| 环境与指纹 | 容器 healthy、Owner 会话、纯 MCP Token、三源就绪 | R0（health 15 ms；login 62 ms；token 32 ms；initialize 53 ms；合法问数 1517 ms） | PASS |

## 2. 单测与类型检查证据

- `cd webui && npx vitest run server/__tests__/semantic-execution-settle-spx05.test.ts`：**4/4 PASS**（P-01 described-only 失败保锁／成功清锁／多源隔离）。
- `cd webui && npx vitest run server/__tests__/mcp-runtime-reload.test.ts -t "REQ-0295"`：**4 passed / 28 skipped**（P-03 `reloaded` 摘要补齐与状态持久化、`failed` 持久化与审计、`skipped` 保持 `unsupported`、抛异常兜底审计）。
- `cd webui && npx tsc --noEmit`：**exit 0**。

## 3. Docker UAT 证据指针

- 跑次报告：[report.md](../qa/uat/suites/req0295-lucy040-gate-clear-reload-fallback/runs/2026-12-21-mcode-req0295-lean-docker/report.md)（含 R0、U-01～U-05 请求／响应脱敏摘要、真实耗时、MCP 计时 `mip local` 对照表、U-04 夹具与首次失败尝试、orders 夹具信息项）。
- 本机证据 JSON（未入仓）：`/tmp/req0295-evidence/{r0,step-baseline,u01,u02,u03,u04,u04-attempt1-supervised-foreground,u05}.json`。
- 套件判定：**PASS**（6/6 必做全绿；无 FAIL／BLOCKED）；套件面 `faces=[api,mcp]`、`tier=strict`、`mip local`。
- 清理：`docker compose -p lucy-req0295-uat … down` 保留 named volume `lucy-req0295-uat_lucy-demo-data`。

## 4. 保留边界与 Finding（不影响 S5）

- **F-01 `gitDirty=true` 镜像**：候选镜像基于未提交工作区构建（`LUCY_GIT_SHA=dfc0c8c4…`、`LUCY_GIT_DIRTY=1`）；发布候选须在提交后重建干净镜像复核，本收口不主张干净镜像已验。
- **F-02 U-04 “无 supervisor 通道”为隔离夹具**：通过冻结 supervisor、移除 `ktx-reload.capability` 与 CLI 托管 daemon 构造，不等同真实生产部署形态；首次受 supervisor 托管 `--foreground` 尝试返回 `failed` 并真实留证（`activation=reload_required/reload=failed/verification=unverified`，审计 id 18），作为失败持久化与审计不丢失的补充证据。
- **F-03 `superstore_orders` 夹具遗留**：U-01 改写将其固化为 standalone shadow overlay，后续 `ktx sl validate superstore_orders` exit 1；U-04 门禁清除后 orders 查询返回通用 trace 错误（信息项，非 U-04 必做断言，已从 `requiredChecks` 分离）。生产不涉及该夹具。
- **F-04 U-05 `failed` 分支未独立实跑**：由 U-04 首次尝试（审计 id 18）与 `mcp-runtime-reload.test.ts -t "REQ-0295"` 覆盖；不虚称已完成独立 `failed` 跑次。
- **F-05 无 WebUI 必做臂、无 `UAT-MIP`**：本项为普通 MCP／局部正确性修复，套件登记 `mip local`，跑次提供同身份局部计时对照；不主张问数性能通过、生产已上线或替代 Release Gate。

## 5. 收口结论

`REQ-0295` 的两条承诺（P-01 described-only 结算清门禁、P-03 `mcp-runtime/reload` `unsupported` 回退）已完成代码与单测独立审阅、隔离 Docker `lean` Day-0 UAT 实跑并落盘 `runs/` 证据；`UAT-SUITE-REQ0295-LUCY040-GATE-CLEAR-RELOAD-FALLBACK` 判定 **PASS**。据此执行漏斗推进 `S4.1 → S5｜`，并同步 `docs/backlog/README.md`、`docs/releases/v0.44.0-scope.md` 与 `docs/governance/e2e-ledger.md`。本记录不构成上线批准，不替代 Release Gate。

## 6. 收口门禁复核（2026-12-21）

| 门禁 | 退出码 | 结果与说明 |
|---|---|---|
| `npm run lint:e2e-ledger` | 0 | 勾连行 192；违规 0 |
| `npm run lint:inventory-stage` | 0 | 需求池阶段与阶段码校验通过 |
| `npm run lint:spec-docs` | 0 | 951 files scanned，1034 baseline exemptions |
| `git diff --check`（全仓） | 2 | 命中无关在途文件 `docs/reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cr-and-verify.md:113: new blank line at EOF`（改于 2026-12-22 00:18，非本次改动）；本次 5 个已跟踪改动文件 `git diff --check -- <files>` exit 0，4 个新增文件 `git diff --no-index --check /dev/null <file>` 无空白告警。按收口边界未改该无关文件 |
| `npm run lint:uat-verdict`（补充·已知阻塞） | 1 | 3 项 `missing-faces-declaration` 均属无关在途套件（`UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF`／`UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE`／`UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`：工作区 INDEX 已登记但 `suite-faces.json` 未登记）；以 `HEAD` 版 `INDEX.md`＋`suite-faces.json` 复核为 157 行／0 违规，确认违规由其他在途需求引入；本次 `UAT-SUITE-REQ0295-LUCY040-GATE-CLEAR-RELOAD-FALLBACK` 零违规（`mip local` 计时行与跑次链接校验通过）；按边界未改无关需求登记 |
| `npm run lint:spec-suite`（补充·已知阻塞） | 1 | `lint:spec-docs` 段通过；失败仅源于上述 `lint:uat-verdict` 的 3 项无关既有违规 |

### 已知阻塞（`lint:uat-verdict`／`lint:spec-suite`；不影响 REQ-0295 S5 判定）

- **阻塞现象**：`npm run lint:uat-verdict` 退出码 1（套件行 161；strict 违规 3；legacy 告警 37），`npm run lint:spec-suite` 退出码 1（`lint:spec-docs` 段通过，失败仅来自同源 3 项违规）。
- **根因**：与 `REQ-0295` 无关的三个在途套件已在工作区 `docs/qa/uat/INDEX.md` 登记，但未在 `docs/qa/uat/suite-faces.json` 登记验收面，触发 `missing-faces-declaration`：
  1. `UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF`（dir=`admin-audit-guardrails-compile-relief`，REQ-0296）；
  2. `UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE`（dir=`runtime-blackbox-diagnostics-bundle`，REQ-0297）；
  3. `UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`（dir=`role-save-disabled-agent-preview`，REQ-0294）。
- **归属与解除条件**：由对应在途需求各自在 `suite-faces.json` 补齐 `dir`／`faces`／`tier`／`mip` 登记后即可解除；不属 `REQ-0295` 改动范围。
- **边界与复核**：按收口边界不得修改无关在途需求，本项记为**已知阻塞**保留，不虚标门禁通过，也不改变 `REQ-0295` 的 **S5｜PASS** 判定。复核证据：以 `HEAD` 版 `INDEX.md`＋`suite-faces.json` 运行门禁为套件行 157／strict 违规 0（通过）；在临时副本补齐上述 3 项占位登记后运行门禁为套件行 161／strict 违规 0（通过），本次 `UAT-SUITE-REQ0295-LUCY040-GATE-CLEAR-RELOAD-FALLBACK` 全程零违规（`mip local` 计时行与跑次链接校验通过）。
