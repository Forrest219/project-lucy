# REQ-0376 补充实测与 0179 联验补证 · 2026-12-31

**BLOCKED · S4.1**（仅余 `mip: linked` 相对基线门禁）。本报告补充 [首轮双栈与前台验收](2026-12-31-codex-di.md)，在最新分支 HEAD `e02d01441`（以及 `2d3d9e56c` 与 `0.45.1` 基线 `ebb37a749` 同卷升级对照）上补齐了 DI-01（Superstore 双客户端）、DI-04（品牌覆写与复位）、DI-05（unrestricted 完整对照）、DI-06（短期 A3 吊销）、DI-07（仅 `connection_list` 通道 `not_granted`）、DI-09（`support_summary` 4 键白名单）、DI-10（`0.45.1 → 0.46.0` 原地升级）、DI-11（20 样本配对 A/B）以及 DI-12（与已 S5 收口的 [REQ-0179](../../mcp-initialize-current-identity/runs/2026-12-31-req0179-lean-uat.md) 完整 2×2 联验矩阵）。

**仍维持 `BLOCKED` 的唯一原因**：`UAT-SUITE-SELF-IDENTITY` 在 `suite-faces.json` 中登记为 `mip: linked`。本机 arm64 执行 [UAT-MIP](../../mcp-inquiry-performance/suite.md) 仅能产出 `SEED_ONLY`（[baselines/README.md](../../mcp-inquiry-performance/baselines/README.md) 规定 `pr/LATEST.json` 仅限 GitHub Ubuntu 24.04 x64 PR 轻量档，正式档根目录无已具名接受的 `LATEST.json`）。按治理规则 `SEED_ONLY` 不得替代 `PASS`，亦不得见红后改档规避；待在 x64 CI / 正式基线完成受影响 MIP 相对判定（或委托人基于 diff 复核裁定按「同文件的局部分支」降档）后再推进 S5。

## 1. 被测版本与隔离环境

| 项目 | 值 |
|---|---|
| 执行时间 | 2026-12-31 23:38–2027-01-01 00:03（Asia/Shanghai） |
| 候选镜像（HEAD） | `lucy-376:retest`（arm64，`d8d58296a7cb`，`gitSha=e02d01441fd220ace899efb4cf7f468dbd675d26`，`dirty=false`，`0.46.0 Preview`） |
| 候选镜像（升级/双栈/客户端） | `project-lucy:req0179-req0376-cand`（arm64，`ff9b12cbb280`，`gitSha=2d3d9e56c1268ff88a93c5dd249a25587dd21823`，`dirty=false`，`0.46.0 Preview`） |
| 对照基线镜像 | `lucy-375-base:uat6`（arm64，`d869796a7c7b`，`gitSha=ebb37a74901cc9ffb4c069472bf9666a1d33ad6a`，`dirty=false`，`0.45.1 Preview`） |
| 隔离 Compose 栈 | `lucy-uat-id-mono`（单体）、`lucy-uat-id-upgrade`（`0.45.1 → 0.46.0` 同卷升级 + 配对 A/B + 注入开关）、`lucy-uat-id-split`（Split+WAL）、`lucy-uat-0179-head`（HEAD `e02d01441` 复验）；所有栈已 `down -v` 清理 |
| 自动化测试（HEAD `e02d01441`） | `req0179-initialize-current-identity.test.ts` 23/23 + `req0376-self-identity.test.ts` 20/20 = **43/43 PASS**（9.77s） |

## 2. 补齐的功能与联验观测

| 用例 | 本轮补证范围 | 结果 | 实测摘要（已脱敏，零明文凭据） |
|---|---|---|---|
| DI-01 | 干净临时目录真实双客户端（无工具名提示） | **PASS** | **Claude Code**（Token A1 `办公电脑`，`19,314 ms`）调用 `["mcp__lucy__self_identity_get","mcp__lucy__data_catalog_list","mcp__lucy__data_schema_get","mcp__lucy__data_query_run"]`，明确说明 `agent.created_at` 与 `token_hint` 为 `null`（无法确认），返回 East 行策略受限 `total_sales = 550,670.8159`；**Codex CLI**（Token A2 `家庭电脑`，`95,932 ms`）调用 `self_identity_get` + 问数同样返回 `550,670.8159` 并准确区分各自 Token 标签与到期日。 |
| DI-02 | 前台 Chrome 1920×1080 独立复测 E1–E18 | **PASS** | `/admin/roles/new`（E1–E9）与 `/admin/roles/:roleId`（E10–E18）全部 **18/18 PASS**，新建与编辑均经预览抽屉真实保存并完成 API + UI 刷新回读；详见下表。 |
| DI-03 | 并行多凭据 A1/A2/B 交错调用（单体 + Split+WAL + HEAD） | **PASS** | 三路并行互不串话，`token_hint: null`、`expiry_state: "dated"`、`remaining_seconds > 0`，`created_at` 与 `created_date` 不并存。 |
| DI-04 | 品牌覆写/清空复位、`created_at=null`、空显示名回退、`limits` 双档 | **PASS** | 品牌覆写为 `银河经营分析环境` 时 `instance_label === "银河经营分析环境"`；清空品牌后恢复 `null`（未落回 `"Lucy WebUI"`）；`agent.created_at === null`；空显示名回退 `uat_agent_c`；`limits` 为 interactive `{row_limit: 1000, timeout_ms: null}`、integration `{row_limit: 10000, timeout_ms: null}`。 |
| DI-05 | 完整 `allowed+restricted` / `denied+unknown` / `allowed+unrestricted` 三态 | **PASS** | `uat_agent_a` 返回 `superstore_orders`（`allowed/restricted`）与 `superstore_people`（`denied/unknown`），不含未授权 `superstore_returns`；`uat_agent_b` 返回 `superstore_returns`（`allowed/unrestricted`）；单体与 Split+WAL 一致。 |
| DI-06 | 短期 Token A3 签发→成功→`DELETE` 吊销→401 + 未知 Token 401 | **PASS** | `临时密钥` A3 签发后自查成功，吊销后立即 HTTP `401` 且响应不含 `uat_agent_a`；未知 Bearer 返回 HTTP `401`。 |
| DI-07 | 无目录（`r_self_only`）与仅 `connection_list`（`r_conn_only`）均判 `not_granted` | **PASS** | `uat_agent_c` 与 `uat_agent_conn` 均返回 `scope_state: "not_granted"`、`sources: []`，未泄露连接下任何表名。 |
| DI-08 | T0 握手=工具 → T1 撤 `r_sales` → T2 工具更新+查询拒 → 重连一致 → 恢复 | **PASS** | 单体、Split+WAL 与 HEAD `e02d01441` 均通过。 |
| DI-09 | `support_summary` 精确 4 键白名单 + 审计库金丝雀零泄露 | **PASS** | `Object.keys(support_summary).sort()` 严格等于 `["agent_id","as_of","instance_label","support_ref"]`；`GET /api/admin/audit?limit=30` 不含合成非法参数金丝雀与明文 Token。 |
| DI-10 | `0.45.1`（`ebb37a749`）→ `0.46.0`（`2d3d9e56c`）同卷原地升级 + 双 Profile | **PASS** | 升级后 `lucy_admin`（36 个工具）与存量 `r_mip_pair` 均未自动授予 `self_identity_get`，运行时不列、直调拒绝、合法 `data_query_run` 成交；`canonical` 与 `legacy` Profile 均暴露同名 `self_identity_get`。 |
| DI-12 | 与已 S5 收口的 REQ-0179 完整 2×2 矩阵（HEAD `e02d01441`） | **PASS** | 注入开×自查授、注入开×自查未授、注入关×自查授、注入关×自查未授四象限全部通过。 |

## 3. WebUI 前台 Chrome 复核证据（1920×1080）

与 [首轮前台逐项记录](../../../../../reviews/2026-12-31-req0376-role-tools-browser.md) 互补，本轮在 `lucy-uat-id-mono` 上以真实前台 Chrome（`document.visibilityState === "visible"`）独立复跑 E1–E18，全部 **18/18 PASS**：

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 83 ms | 5.2 ms |
| `/admin/roles/new` E1/E7/E8/E9（首访、单选、主动作、名称/翻译防御） | 前台 | 129、58、67、129 ms | `GET /api/admin/mcp-tools` 5.2 ms（草稿操作未发写请求） |
| `/admin/roles/new` E2/E3/E4/E5（空选择、加载、500 错误、0 可授项） | 前台 | 1270、125、8077、191 ms | 路由拦截注入响应 |
| `/admin/roles/new` E6（真实新建 `r_browser_new_6182` 保存 + 回读） | 前台 | 2285 ms | `GET /api/admin/roles/r_browser_new_6182` 26.8 ms |
| `/admin/roles/:roleId` E10/E16/E17/E18（首访/只读模板、单选、主动作、名称） | 前台 | 68、26、100、68 ms | `POST /api/admin/roles` 预置 110.4 ms |
| `/admin/roles/:roleId` E11/E12/E13/E14（空选择、加载、500 错误、0 可授项） | 前台 | 1352、165、7584、180 ms | 路由拦截注入响应 |
| `/admin/roles/:roleId` E15（真实编辑 `r_browser_edit_83550` 保存 + 回读） | 前台 | 1449 ms | `GET /api/admin/roles/r_browser_edit_83550` 19.1 ms |

## 4. DI-11 同卷 20 样本配对 A/B 对照（诊断级，不替代受影响 MIP 相对基线）

在 `lucy-uat-id-upgrade` 同一隔离卷与同一身份（`uat_mip_agent` / `r_mip_pair`）上，先在 `0.45.1` 基线镜像采样 20 轮，原地升级至 `0.46.0` 候选镜像后再采样 20 轮（0 错误）：

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | `data_catalog_list`（20 样本 p50） | 11.6 ms | 11.7 ms |
| MCP 计时 | `data_catalog_list`（20 样本 p95） | 18.7 ms | 18.8 ms |
| MCP 计时 | `data_query_run`（20 样本 p50） | 347.0 ms | 360.8 ms |
| MCP 计时 | `data_query_run`（20 样本 p95） | 456.0 ms | 435.4 ms |

候选附加自查延迟（同轮 20 样本命中 + 10 样本未授权拒绝，0 异常）：
- `self_identity_get`（已授权命中）：p50 `16.2 ms`、p95 `30.1 ms`、max `42.1 ms`。
- `self_identity_get`（未授权拒绝）：p50 `6.9 ms`、p95 `8.9 ms`、max `8.9 ms`。

## 5. 唯一剩余收口条件

- 所有功能合同、双栈（单体 + Split+WAL）、真实双客户端 DI-01（含 `e02d01441` 明确复核修订）、前台浏览器 E1–E18、旧卷升级 DI-10 与 REQ-0179 2×2 联验均已绿。
- 唯一剩余 S5 门禁：`UAT-SUITE-SELF-IDENTITY`（`mip: linked`）需取得有效的 [UAT-MIP](../../mcp-inquiry-performance/suite.md) 相对基线判定（在 GitHub Ubuntu 24.04 x64 CI 跑 PR 轻量档对照 `pr/LATEST.json`，或待正式 MIP 基线接受后复跑；或者由委托人基于实际 diff 复核授权按治理规则「同文件的局部分支」降档为 `mip: local`）。在此之前维持 **S4.1 / BLOCKED**。
