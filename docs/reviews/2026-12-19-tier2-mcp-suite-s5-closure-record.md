# 梯队 2 MCP 套件（REQ-0200 / REQ-0205 / REQ-0252）S5 功能合同收口记录

| 项目 | 内容 |
|---|---|
| 日期 | 2026-12-19 |
| 覆盖需求 | `REQ-0200` · `REQ-0205` · `REQ-0252`（目标列车 `v0.44.0`，`VERSION` 维持 `0.43.0`） |
| 集成分支 | `feat/v044-tier2-mcp-integration`（基线 `0b021208`） |
| 收口状态 | **S5｜功能合同已收口**（2026-12-19 委托人确认 Wave 4 实机验证证据并批准 S5 结项；≠ 可上线；≠ 发布取证） |
| 红线核对 | `VERSION` 保持 `0.43.0`；`REQ-0212` 与 `REQ-0286` 零变更；隔离容器与 `/tmp` 临时产物已清理 |

## 1. 提交栈（自 `0b021208` 起）

1. `99ff9d92` — `feat(req0205): add dual-profile MCP contract manifests and unified smoke/readiness/release-bundle gate`
2. `68e209a6` — `feat(req0200): enforce pre-argument tool and static sub-action channel guard order`
3. `4716b9f3` — `merge(wave1): REQ-0200 pre-argument tool auth guard order`
4. `97d2707d` — `merge(wave1): REQ-0205 dual-profile MCP contract validation`
5. `9cac3e3a` — `feat(mcp): REQ-0252 Step A declarative ToolRegistry and 5-consumer migration`
6. `29bcfc18` — `feat(mcp): REQ-0252 Step B canonical default cutover, profile validation, and codename-freeze zeroing`
7. `f823cd9d` — `fix(mcp): Wave 4 proxy regression fixes and canonical test alignment`
8. `3ea0ca24` — `fix(acl): expand canonical role tool grants for tools/list and capability matching`
9. `ee7fb08f` — `fix(smoke): parse structured result.data.reason for forbiddenToolRejected`

## 2. Wave 4 实机验证与缺陷闭环

- **静态与构建门禁**：`tsc --noEmit`（0 错误）、`npm run build`（113 份产物）、`lint:design-system`（`DS-R1..R5=0`）、`node scripts/gates/lint-codename-freeze.mjs --base 0b021208`（`codename-freeze: pass`）。
- **单元与集成测试**：全量 `webui` Vitest（`f823cd9d`，3,038 文件 / 10,846 用例，0 失败）；修复后定向 `kx-acl`（51/51）、`req0252-tool-registry-step-a`（6/6）、`req0252-canonical-cutover-step-b`（6/6）、`tool-classification`（5/5）及 `lucy-r1-mcp-contract-smoke` + `manifests`（20/20）全部通过。
- **隔离 Docker arm64 实机验证（`project-lucy:v044-tier2-uat` / `gitSha=3ea0ca24`）**：
  - `/api/health`：`status=ok`、`lucyVersion=0.43.0`、`bundledKtxVersion=0.16.0`、`ktxRuntime.ready=true`、`policy.healthy=true`。
  - `REQ-0252`：`serverInfo.name="semantic-mcp-gateway"`，默认 canonical `tools/list` 含 0 个 `lucy_*`/`kx_*`，canonical 与 legacy 别名 `tools/call` 均成功，`X-MCP-Tool-Profile: bogus` 返回 400 `INVALID_TOOL_PROFILE_HEADER`，会话内切换返回 400 `TOOL_PROFILE_MISMATCH`，显式 `legacy` 会话按旧面返回。
  - `REQ-0200`：未授权 canonical/legacy/ops 缺参调用均先返回 `feedback.category="authorization"`，已授权 `data_query_run({})` 返回 `feedback.category="input"`。
  - `REQ-0205`：`current-v1` C01（含默认开启问数预算/未激活口径下的 `data_session_continue` + `data_session_begin`）、C06 legacy、C08 `obs_status_get({})` fail-closed，以及 `lucy-r1-mcp-contract-smoke.mjs` CLI 的 `initialize` / `upstreamSemanticToolsHidden` / `deniedToolsHidden` / `forbiddenToolRejected` / `forbiddenTableRejected` / `catalog` / `rawSqlRejected` 全部通过。
- **实机 UAT 捕获并闭环的 2 项真实缺陷**：
  1. `3ea0ca24`：修复角色在 `role.allow.tools` 直接声明 canonical 工具名时 `allowedToolNames`、`capabilityDenyReason` 与 `resolveCapabilityForTable` 未展开/未匹配内部 handler 名的问题，并补齐含行策略的回归用例。
  2. `ee7fb08f`：修复 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 的 `denialReason()` 未读取结构化拒绝返回中 `result.data.reason`（`tool_absolute_deny`）的问题。

## 3. 如实披露的受限项（PASS WITH FINDINGS）

1. **无头浏览器 DOM 渲染受限**：本机运行沙箱阻止 Chromium 创建 `ProcessSingleton` 套接字与访问 `Crashpad` 目录，未能在当前沙箱内执行 Playwright 真实浏览器 DOM 渲染；`/admin/roles`、`/admin/roles/uat_tier2_full`、`/admin/roles/lucy_admin` 三个 SPA 路由均通过 200 OK 检查，引导登录与角色/Agent/Token CRUD 接口全部实测通过。
2. **精简无业务库容器范围**：隔离 Docker 容器未挂载外部业务数据库，Smoke CLI 中依赖真实业务表数据的查询类子项（`explainQuery`、`readSourceMetadata` 等）未跳过或伪造通过，留待后续带业务库环境的发版候选验证覆盖。
