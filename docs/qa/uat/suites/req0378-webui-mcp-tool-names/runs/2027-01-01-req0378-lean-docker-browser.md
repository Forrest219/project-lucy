# REQ-0378 隔离 Docker lean + 纯 MCP + 前台 Chrome UAT 跑次报告（2027-01-01）

| 项目 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-REQ0378-WEBUI-MCP-TOOL-NAMES` |
| 关联需求 / Spec / Plan | `REQ-0378` · [Spec v0.5](../../../../../specs/lucy-20270101-webui-mcp-tool-names-spec.md) · [Plan v0.5](../../../../../plans/lucy-20270101-webui-mcp-tool-names-plan.md) |
| 候选提交 / 镜像 | `b49260bc79fdd729c0c8887933155bea135d29a9`（分支 `feat/req0378-webui-mcp-names`，PR #368）· `project-lucy:lucy-req0378-uat`（`sha256:209a03b9e3e5cb4720d11d56a4d6edd08e152ecf9dd217d6a62add287bf969e2`，`0.46.0 Preview`，`gitDirty=false`，KTX `0.16.0`） |
| 环境档位与卷 | 隔离 Docker `lean`（`2C/4Gi`，叠加 `deploy/compose/docker-compose.customer-stability.yml`，实测 `NanoCpus=2000000000` / `Memory=4294967296`；显式项目名 `lucy-req0378-uat`；宿主机与容器关键源码 SHA-256 一致；Bringup 核心总耗时 `34.985 s`，真实 ready `13.63 s`；会话结束已执行 `docker compose ... down` 保留具名卷 `lucy-req0378-uat_lucy-demo-data`，`docker ps` 零残留） |
| 验收面 | Docker `lean`（`2C/4Gi`）、纯 MCP（default + `X-MCP-Tool-Profile: legacy`）、Admin/Ops API、真实前台 Chrome（`1440×900`）· `mip local` |
| 结论 | **PASS**（Day-0 全绿 + SC-01～SC-13 全量达标 + 14 条路由前台浏览器计时与截图完成；PR #368 待审阅合入，≠ 功能合同收口，≠ 可上线） |

## 1. 证据等级分列

- **隔离 Docker `lean`（`2C/4Gi`）实栈纯 MCP（无 WebUI Cookie）**：`demo_agent` 原凭据分别建立默认会话与 `X-MCP-Tool-Profile: legacy` 会话，执行真实 MySQL `superstore_orders` 问数与拒绝调用；Bringup 脚本中 `LUCY_MCP_COMPAT=0` 显式记为 `SKIPPED`（未以该开关充当通过），纯 MCP 兼容性由本次 Day-0 + SC-07 独立实测核验。
- **隔离 Docker `lean`（`2C/4Gi`）实栈 API + SQLite 夹具**：按独立清单写入 `SC-01`（181 / 43 / 45 = 269 历史行 + 窗外 + 他账号）、`SC-03`（新旧混合/多对一/未知/协议/非工具）、`SC-04`/`SC-12`/`SC-13`（多页 63 条 MCP + 4 条同名 REST + 3 条同窗 401 + 多调用问询 `turn-sc04-multi`）、`SC-05`（Top 10 合并跃升夹具）与隔离角色（`uat378_legacy_only` / `uat378_canonical_only` / `uat378_mixed` / 字面角色 ID `lucy_query` + Agent `uat378_agent_role_id`），验证全部 API 契约与真实容器 `restart` 持久化。
- **容器内隔离 SQLite 副本演练（SC-10 / SC-11）**：在容器内 `/tmp/req0378-sc10-sc11.sqlite` 副本执行旧库无 4 列 → 增列 → 新写 → 旧读写者回退 → 再升级摘要零漂移、同键幂等重放与重建元数据行 4 列全空验证。
- **真实前台 Chrome（`1440×900`，非无头）**：逐页覆盖 14 条路由（`E1–E126`），浏览器耗时与 API 耗时分列采集，并实抓 `RoleDetail` 保存 `PATCH` 请求载荷验证 SC-06 逐字节一致。

## 2. Day-0 与 SC-01～SC-13 实测明细

| 用例 ID | 对应 SC | 实测结果 | 耗时 | 判定 |
|---|---|---|---|---|
| `UAT-378-01` | SC-01 | 固定窗 `sim_monitor` 三组规范名与旧名各查 2 次（共 12 次）：`data_query_run`/`lucy_query` 均返回完全一致的 181 条 ID 集，`data_catalog_list`/`lucy_catalog` 均 43 条，`data_schema_get`/`lucy_read_source` 均 45 条，并集 269 唯一事件，窗外 5 条与他账号 5 条 0 混入 | 11–105 ms | PASS |
| `UAT-378-02` | SC-02 | 同查数分别以 `data_query_run` 与 `lucy_query` 实调，拒绝分别以 `gov_semantic_validate` 与 `sl_validate` 实调；列表与详情展示 `displayName`、`requestedName`、`recordedTool`，拒绝调用 `executionName=null`；`request` 模式对未采集历史返回 0 条；旧书签 `?tool=lucy_query` 回退 `record` 模式并回显 `explicitMode=false` | 4–16 ms | PASS |
| `UAT-378-03` | SC-03 | 新旧混库区分 `verified` / `legacy_mapped` / `unmapped` / `protocol` / `non_mcp`，旧行无伪造原名（`requestedName=null`、`requestedNameKnown=false`）；`data_schema_get` 多对一精准命中 `lucy_read_source` + `lucy_freshness`；未知值 `custom_unmapped_xyz` 在 `capability` 模式下精确回退 MCP 内记录值检索（`fallbackToRecordWithinMcp=true`） | 6–15 ms | PASS |
| `UAT-378-04` | SC-04 | 同问询 `turn-sc04-multi` 含 3 笔双别名成功/拒绝调用，`/api/admin/audit/turns` 去重为 1 条；跨 3 页调用（63/63）与 `outcome=denied`（7/7）精确一致；`/api/admin/audit/facets?traceSchema=1&view=calls&facet=tool` 输出 `data_query_run: 63`（MCP）与 `lucy_query: 4`（REST）分离计数；3 条同窗独立 401 全排除 | 6–18 ms | PASS |
| `UAT-378-05` | SC-05 | 构造 `lucy_read_source`（10）+ `lucy_freshness`（9）各落前十之外，`/api/ops/call-monitor?hours=24` 合并为 `data_schema_get`（合计 28 次，升至排行第 2 位，附 `recordedTools: ["lucy_freshness","lucy_read_source"]`）；前台 `/ops/calls` 慢标记说明展示 `data_query_run（兼容旧名 lucy_query）`，下钻链接带 `view=calls&range=24h&tool=...&toolMode=capability` | 254 ms | PASS |
| `UAT-378-06` | SC-06 | 隔离创建 `uat378_legacy_only`、`uat378_canonical_only`、`uat378_mixed`，新建未分类未知工具返回 `400 INVALID_ROLE` 拒绝；前台打开 `uat378_mixed?tab=tools` 按能力展示 `2 个能力 · 3 个配置项` 与 `部分已选 1/4`；`uat378_legacy_only` 开页/切 Tab 无误报脏草稿，仅改说明触发 `PATCH` 时实抓载荷 `patch.allow.tools` 仍为 `["lucy_query","lucy_read_source","lucy_catalog"]`（逐字节一致） | 1439 ms（浏览器交互） | PASS |
| `UAT-378-07` | SC-07 | 纯 MCP 默认会话（10 项规范名）与 `legacy` 会话（12 项旧名）使用原凭据 `demo_agent` 均完成 `tools/list`、目录、结构读取、4 行 MySQL 聚合查数（业务结果逐字节一致）与越权工具拒绝 | 20–935 ms | PASS |
| `UAT-378-08` | SC-08 | 未授权访问 `/api/admin/audit`、`/api/admin/audit/export`、`/api/ops/call-monitor` 均返回 `401`（零数据泄露）；`Audit.tsx` 能力回显守卫与并发竞态由组件测试 `req0378-audit-monitor-crosspage.test.tsx`（10/10）及 `trace_readtoken_mode_mismatch_rejected`（`400 AUDIT_READ_TOKEN_INVALID`）共同覆盖 | 4–17 ms | PASS |
| `UAT-378-09` | SC-09 | 真实前台 Chrome `1440×900` 逐页访问全部 14 条路由（`E1–E126`），零 `pageerror`；核对 `uat378_agent_role_id` 绑定的字面角色 ID `lucy_query` 在列表与详情页均保持原文不被改写；调用流水实时行展示 `data_query_run` + `实际请求 lucy_query` | 1245–1729 ms（前台首屏） | PASS |
| `UAT-378-10` | SC-10 | 旧库副本增列→新写→旧读写者回退→再升级历史行 SHA-256 摘要零漂移；真实容器 `docker compose restart lucy` 后 `9.1 s` 恢复 ready，SC-01 181 条与实时已验证记录（`requestedName=data_query_run`）完整保留 | 9104 ms（容器重启） | PASS |
| `UAT-378-11` | SC-11 | 同 `operation_id` 重放不覆盖首笔 `mcp_requested_name`；`ingress_kind='reconstructed'` 元数据行 4 MCP 列为 `NULL` 且后到同键不覆盖首笔；同步/工作线程与分派分支完整覆盖见 `req0378-audit-evidence-capture.test.ts`（8/8 PASS） | < 50 ms | PASS |
| `UAT-378-12` | SC-12 | 本地同窗混入 MCP（`mcp-http` / `NULL`）与 4–5 条同名 `data-api-http` REST 行 + 3 条 401 行：`record` 模式返回 67（63 MCP + 4 REST，0 401），`capability` 模式仅返回 63 MCP；Call Monitor `data_query_run` 计数 25 与 MCP 审计精确一致（严格排除 5 条近 24h REST 行） | 8–254 ms | PASS |
| `UAT-378-13` | SC-13 | 三模式交叉同名异通道、旧链接、3 页 `traceSchema=1` 分页（63/63）、同窗 401 排除、过滤 CSV 导出逐 ID 一致（63/63）及响应头 `X-MCP-Tool-Mode`/`X-MCP-Tool-Mapping-Version`；非法 `toolMode`、空 `tool`、`includeAuthFailures=1` 冲突及跨模式复用 `readToken` 均返回 `400` 拒绝 | 6–18 ms | PASS |

## 3. 前台浏览器实测计时（`1440×900`，Chrome 非无头）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 1608 ms | 159 ms |
| WebUI 证据 | 前台 | 1468 ms | 270 ms |
| WebUI 证据 | 前台 | 1574 ms | 25 ms |
| WebUI 证据 | 前台 | 1515 ms | 65 ms |

逐路由明细（14 条路由全部实测，零 `pageerror`）：

| 路由 | 对应元素 | 浏览器导航至可交互 | 同页 API 峰值 | 核验要点 |
|---|---|---:|---:|---|
| `/admin/audit?view=calls`（SC-01 / 旧书签 / 实时） | `E1–E9` | 1608–1721 ms | 159–219 ms | 能力横幅、分面合并计数、实时行 `data_query_run` + `实际请求 lucy_query`、旧书签 `记录值` 模式 |
| `/ops/calls` | `E10–E18` | 1468 ms | 270 ms | Top 10 合并排行 `data_schema_get`（28）、慢标记规范名文案、下钻带 `toolMode=capability`、最近失败证据 |
| `/admin/audit-reconciliation` | `E19–E27` | 1522 ms | 95 ms | 页面渲染正常（注：空态/既有对账状态返回 1 条业务 `409 Conflict` 响应，非崩溃） |
| `/admin/access-map` | `E28–E36` | 1683 ms | 502 ms | 关系图与对象抽屉正常渲染 |
| `/admin/roles` | `E37–E45` | 1582 ms | 58 ms | 列出全部隔离角色与字面角色 ID `lucy_query` |
| `/admin/roles/new?tab=tools` | `E46–E54` | 1660 ms | 30 ms | 新建角色工具选择器按域分组展示规范名 |
| `/admin/roles/:roleId`（混合 / 复制 / SC-06） | `E55–E63` | 1574–1713 ms | 20–50 ms | `2 个能力 · 3 个配置项`、`部分已选 1/4`、原键可见、保存 `PATCH` 载荷 `allow.tools` 逐字节一致 |
| `/admin/agents` | `E64–E72` | 1683 ms | 63 ms | `uat378_agent_role_id` 角色列保持字面 `lucy_query` |
| `/admin/agents/:userId` | `E73–E81` | 1515–1729 ms | 19–65 ms | 基本信息与权限预览均保持角色 ID `lucy_query` 不改写 |
| `/admin/mcp-playground` | `E82–E90` | 1553 ms | 61 ms | 调试台正常加载，规范名展示 |
| `/eval/security-candidates` | `E91–E99` | 1506 ms | 27 ms | 安全评测候选页正常加载 |
| `/start` | `E100–E108` | 1245 ms | 52 ms | 公开接入首页默认示例使用规范名 |
| `/help/mcp-tools` | `E109–E117` | 19 ms（API）/ 首访等待静态资源 | 19 ms | 帮助中心工具表与示例正常展示 |
| `/admin/accounts` | `E118–E126` | 1663 ms | 22 ms | 所有者职责面板正常加载 |

## 4. MCP 局部计时对照（`mip local`）

| 计时项 | 场景 | 对照耗时 | 候选耗时 |
| --- | --- | --- | --- |
| MCP 计时 | `tools/list`（`legacy` 会话 vs 默认会话） | 20 ms | 24 ms |
| MCP 计时 | 目录读取（`lucy_catalog` vs `data_catalog_list`） | 24 ms | 29 ms |
| MCP 计时 | 结构读取（`lucy_read_source` vs `data_schema_get`） | 87 ms | 102 ms |
| MCP 计时 | 语义查数 4 行真值（`lucy_query` vs `data_query_run`） | 828 ms | 935 ms |
| MCP 计时 | 越权工具拒绝（`sl_validate` vs `gov_semantic_validate`） | 32 ms | 40 ms |

## 5. 自动化回归与环境清场

- **本机与远端 CI 回归**：`req0378-tool-name-projection.test.ts`（20/20）、`req0378-audit-evidence-capture.test.ts`（8/8）、`req0378-audit-search-and-monitor.test.ts`（9/9）、`req0378-roles-agents-display.test.tsx`（13/13）、`req0378-audit-monitor-crosspage.test.tsx`（10/10）及 `role-tool-grants.test.tsx` 全部通过；PR #368 远端 CI Run `53093327865` 中 `vitest (1..4)`、`workflow-contracts`（含 `codename-freeze`）、`docker-smoke`、`k8s-upgrade-gate`、`mcp-inquiry-perf`、`webui-pr-smoke` 等 18/19 实际任务全绿（仅 `spec-checks` 因基线 `main` 前移重同步后复验）。
- **清场记录**：已执行 `docker compose -p lucy-req0378-uat -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml down`（不加 `-v`），确认 `lucy-req0378-uat-lucy-1`、`lucy-req0378-uat-demo-db-1`、`lucy-req0378-uat-lucy-data-init-1` 及网络均已移除，具名卷 `lucy-req0378-uat_lucy-demo-data` 保留。
