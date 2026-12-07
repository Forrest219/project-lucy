# UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP 跑次 2026-12-06-cursor-sqlite-r3

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0191 SQLite 通用数据连接全链路闭环 UAT 跑次（r3 整套重跑） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Cursor Agent（子代理，REQ-0191 整套重跑 r3） |
| 委托人 | xingchen |
| 基于材料 | [suite.md](../../suite.md)；[r1 report](../2026-12-06-cursor-sqlite-r1/report.md)；[r2 report](../2026-12-06-cursor-sqlite-r2/report.md)；`inbox/rebuild-20261206/report.md`；`deploy/compose/docker-compose.sqlite-demo.yml`；`scripts/smoke/p0-sqlite-demo-smoke.mjs`；只读核对 `docs/governance/database-support-matrix.md` 与 `docs/governance/version-matrix.md` §4；本跑次 `evidence/` |
| 适用范围 | `REQ-0191` / `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` 在新候选镜像上的整套实机验收证据与结论汇总（**≠ 功能合同收口、≠ 可上线**） |
| 输出位置 | `docs/qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-cursor-sqlite-r3/report.md` |

| 项 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP`（`tier: strict`，`faces: [webui, mcp, api]`，`mip: exempt` — 仅验闭环与冻结真值问数，不含暖态问数性能主张） |
| 总账 ID | `REQ-0191`（0.40 核心 · 波次 4 · 连接闸） |
| 环境档位 | 独立隔离 Docker Compose（`deploy/compose/docker-compose.sqlite-demo.yml`，项目 `lucy-uat-sqlite-r3`，独立卷，WebUI `http://127.0.0.1:55201`，MCP `http://127.0.0.1:57901/mcp`）；前台真实 Chrome **1920×1080**（`cursor-ide-browser`，含 CDP `Emulation.setDeviceMetricsOverride`）；纯 MCP HTTP 客户端（预置 `sqlite_full` / `sqlite_east` / `sqlite_none` 三角色 Token） |
| 候选镜像 | **`sha256:3962a78e219598fd4e53232d73545bf9de8c0ced0bbbbb949a3bcd37068bc46f`**（`project-lucy:demo` 与 `project-lucy:sqlite-demo` 同 ID，`linux/arm64`，`/app/BUILD_REVISION=aa368ae0e2201c99366eb81c036748659aef607b-dirty`，含提交 `98cc2e61`；**属新候选镜像，与 r1 digest D `467d9230…` 及 r2 陈旧标签 `de91e477…` 均不同**） |
| 冻结样本 | `data/sqlite-demo-fixture.sqlite`，前后 SHA-256 均为 `3a0a7101dd66c06e7b386d0484c84930f7de8ee654d5ba17c05264ab7069cc27` |
| 总判 | **PASS WITH GAP**（R0、01–07 全部运行通过，08 两次 SKIP_BUILD 冒烟 exit 0；仅余 `SQLITE-08` 支持矩阵跑次登记待主会话回写，并存 2 项沿自 r1 的非阻塞 Findings。**≠ 功能合同收口、≠ 可上线**） |

---

## 总判

| 判定 | 说明 |
|---|---|
| **PASS WITH GAP** | 在新候选镜像（`3962a78e…`，已验证 5 份关键 TS 源码 SHA-256 与工作区 100% 一致）上完整重跑 `SQLITE-R0`–`SQLITE-08`：**所有功能、真实前台 Chrome 浏览器、纯 MCP 冻结真值／ACL／行策略／只读绕过守卫与两次 `npm run smoke:p0:sqlite-demo`（SKIP_BUILD）全部通过**；r2 阻塞点 `SQLITE-07 quoted load_extension` 已在新镜像上转绿（2 次均 exit **0**）。不直接宣告整体 `PASS` 的唯一原因是 `suite.md` `SQLITE-08` 后半段要求「在 `SQLITE-R0`–`SQLITE-07` 跑次报告落盘并更新支持矩阵后，核对 `database-support-matrix.md` 已登记本套件跑次与冒烟指针……完成后再整体宣告套件 PASS」——本跑次按红线只读核对、未修改 `database-support-matrix.md`（当前 L69 仍写 `跑次待落盘`），故记 `PASS WITH GAP`，待主会话据本报告回写 `INDEX.md`、总账与支持矩阵后闭环。**本判定 ≠ 功能合同收口、≠ 可上线；未改动开发台、测试台与需求总账。** |

---

## 用例结果（R0、01–08）

| 用例 | 判定 | 实测摘要与核心证据 |
|---|---|---|
| `SQLITE-R0` | **PASS** | 独立栈 `lucy-uat-sqlite-r3` healthy（`/api/health` `ktxRuntime.ready=true`、`bundledKtxVersion=0.16.0`、`gitSha=aa368ae0e2201c99366eb81c036748659aef607b`、`gitDirty=true`）；容器内 `data/sqlite-demo-fixture.sqlite` 初始 SHA-256=`3a0a7101…c27`；前台 `/connections` 展示 `lucy-ops`，编辑与删除按钮均 `disabled`。`health-pre.json` / `r0-ps-healthy.txt` / `fixture-sha-r0.txt` / `sqlite-r0-connections.png` |
| `SQLITE-01` | **PASS** | 容器内真实符号链接 `ln -sf /etc/hosts /data/lucy/data/escape.sqlite` 在前台 `CreateConnectionDrawer` 点击「测试连接」被拒 `400 SQLITE_PATH_FORBIDDEN: path must be inside an allowed directory`（API 11 ms）；API 对 6 类对抗向量（`../outside.sqlite`、symlink `data/escape.sqlite`、`data/app.yaml`、`.ktx-ui/audit.sqlite`、`file:///etc/hosts`、`/etc/hosts`）分别测 `probe` 与 `create (dryRun:false)` 全部返回 `400 SQLITE_PATH_FORBIDDEN`（2–4 ms），`/data/lucy/ktx.yaml` SHA-256（`abb13a0d…`）零变更。`sqlite-01-ui-sandbox.png` / `sqlite-01-sandbox.json` |
| `SQLITE-02` | **PASS WITH FINDINGS** | 前台 `/connections` 新建 `sqlite-demo`（仅 `SQLite` 选项，无取消只读复选框，固定提示「预期只读（SQLite 连接固定只读）」）：相对路径 `data/sqlite-demo-fixture.sqlite` 探测 UI 显示「连接成功，551 ms」（API `558 ms`）；预览 diff 含 `driver: sqlite`、`path: data/sqlite-demo-fixture.sqlite`、`readonly: true`、`schemas: [main]`（浏览器 `28 ms` / API `26 ms`）；确认创建至成功提示渲染 `2044 ms`（API `2037 ms`）；API 显式提交 `readonly: false`（`probe` `4 ms` / `create` `2 ms`）均返回 `400 SQLITE_READONLY_REQUIRED`。**Finding（同 r1）**：连接卡片 `sqlite-demo` 仅渲染引擎徽标 `SQLite`（`translate="no"`）与相对路径，`[data-testid="connection-readonly-sqlite-demo"]`（「预期只读」）在 `safe` 态仍不展示。`sqlite-02-preview.png` / `sqlite-02-card.png` / `sqlite-02-readonly-false.json` |
| `SQLITE-03` | **PASS** | 复制样本为 `data/copy.sqlite` 后在前台 `EditConnectionDialog`（仅展示 `文件路径`，无 host/port/用户名）测试：先测不存在路径 `data/missing-copy.sqlite` 探测失败且 `ktx.yaml` 完整回滚；再编辑为 `data/copy.sqlite`，请求体严格仅 `{"path":"data/copy.sqlite","dryRun":false}`，浏览器点击→成功渲染 `2467 ms`（API `2461 ms`），界面展示「文件路径已更新并保存」「连通测试：测试通过（513 ms）」「执行层：已加载新连接」，`config_change_log` 落行 `id=4`（`connection_endpoint_update`）；随后恢复至 `data/sqlite-demo-fixture.sqlite`（`auditId=5`、`executionRuntimeAck=true`、`executionRuntimePending=false`、`id=5`）并删 `copy.sqlite`。API 测 `readonly:false`→`400 SQLITE_READONLY_REQUIRED`，`lucy-ops` `/endpoint`→`400 CONNECTION_ENDPOINT_FORBIDDEN`，`lucy-ops` `/remove`→`400 OPS_EVIDENCE_CONNECTION_PROTECTED`，`lucy-ops` 仍指向 `/data/lucy/.ktx-ui/audit.sqlite`。`sqlite-03-edit-success.png` / `sqlite-03-path-edit.json` / `sqlite-03-05-config-audit.txt` |
| `SQLITE-04` | **PASS** | 前台点击 `sqlite-demo` `main` 行「查看库内表清单，2 张表」展开清单，浏览器渲染 `13 ms` / API `live-tables` `12 ms`，准确列出 `orders`、`people`（均有 `translate="no"`，零 `sqlite_%` 表）；前台开启「持续感知」开关成功（`PUT /discovery` `7 ms` -> `enabled: true, status: "ok"`）；API `live-schemas` `tableCount=2`（`4 ms`），`live-tables?schema=other` 返回 `reason: "SCHEMA_NOT_FOUND"`，`schema-structure` `schema: "other"` 返回 HTTP `400 SCHEMA_NOT_FOUND`（`5 ms`），`table-diff` 返回 HTTP `200`（`4 ms`），Manifest 落盘后 `table-structure-diff?schema=main&tables=orders,people` 返回 HTTP `200`（`7 ms`）。`sqlite-04-live-tables.png` / `sqlite-04-*.json` / `sqlite-05-post-checks.json` |
| `SQLITE-05` | **PASS** | 前台 `main` 行点击「从数据库读取表结构」→ 选 `orders`、`people` 点击「读取选中的 2 张表字段」（`schema-structure` `13 ms` / `24 ms`）→「确认覆盖并继续」（`validate` `9 ms` + `upload` `36 ms`）自动跳转 `/connections/enabled-tables`；先点「预览 YAML」（`dryRun:true` `8 ms`）确认 `+ orders`、`+ people` 裸表名；再点「保存变更」（浏览器 `1492 ms` / `PUT /enabled-tables` `1488 ms`）显示「启用表范围已保存」；返回 `/connections` 核对三计数一致（`2 张表 / 2 张表 / 2 张表`）与「查看 Manifest」完整裸名 `table: orders`、`table: people`、列类型、`pk`、`nullable` 及 `translate="no"`；容器 `/data/lucy/ktx.yaml` 确认为裸名 `enabled_tables: [orders, people]`，`mcp-runtime/status` `execution.activation="current"` / `verification.state="verified"`，`config_change_log` 落行 `id=8,9`。`sqlite-05-enabled-tables-preview.png` / `sqlite-05-enabled-tables.png` / `sqlite-05-connections-counts.png` / `sqlite-05-read-structure-preview.png` / `sqlite-05-ktx.yaml` / `sqlite-05-manifest.yaml` |
| `SQLITE-06` | **PASS WITH FINDINGS** | 写入 `orders.yaml` / `people.yaml` 语义叠加文件并重载目录（`POST /api/catalog/reload` `3 ms`）后，以全量授权 Agent（`demo_agent`）纯 MCP 调用：`lucy_catalog`（`17 ms`）、`lucy_read_source`（`orders` `24 ms` / `people` `19 ms`）；`orders` 聚合严格等于 `[[6, 600]]`（`1843 ms`）；`orders` 明细（`dimensions` + `measures`）严格返回 **6** 行真值（`East` 3×100、`West` 2×100、`North` 1×100，`313 ms`）；`people` 明细（`dimensions` + `measures`）严格返回 **3** 行（`306 ms`）。**Finding（同 r1）**：纯无 `measures` 的 detail-mode 查询（`orders` `26 ms` / `people` `23 ms`）在执行层已激活态仍返回 `field_exposure_unavailable`。`sqlite-06-07-mcp.json` / `mcp-runtime-status.json` |
| `SQLITE-07` | **PASS** | 越权 Agent（`none_agent`）`lucy_query` 返回 `isError=true` `tool_forbidden`（`14 ms`），`access_log` `id=15` 记录 `outcome=denied`、`execution_status=not_executed`、`generated_sql=null`；受限 Agent（`east_agent`，`region = 'East'`）`orders` 聚合严格等于 `[[3, 300]]`（`321 ms`），按 `region` 分组仅 `[["East", 3, 300]]`（`347 ms`），行明细仅 3 行 `East`（`309 ms`、零 `West`/`North`）；**8 类只读绕过语句**（`INSERT`、`DROP`、`ATTACH`、`PRAGMA journal_mode=WAL`、`WITH ... INSERT`、分号多语句、`load_extension('evil')`、**引号标识符 `"load_extension"('evil')`**）**全部返回 `SQLITE_READONLY_VIOLATION`**（13–36 ms），`/api/admin/audit` 与 `audit.sqlite` 记录 `outcome=denied` 共 9 条（1 条 `tool_forbidden` + 8 条 `SQLITE_READONLY_VIOLATION`，均零上游执行）；样本库前后 SHA-256 严格一致（`3a0a7101…c27`）。`sqlite-06-07-mcp.json` / `audit-denied.json` / `access-log-sqlite.json` / `fixture-sha-post.txt` |
| `SQLITE-08` | **PASS WITH GAP** | 1) **冒烟命令**：`npm run smoke:p0:sqlite-demo`（`LUCY_SQLITE_DEMO_SKIP_BUILD=1`，隔离项目 `lucy-uat-sqlite-r3-smoke1/2`）连续两次 **exit 0**（`PASS`，各耗时约 18–19 s），r2 失败点 `SQLITE-07 quoted load_extension` 在新镜像上转绿；2) **只读矩阵核对**：`docs/governance/version-matrix.md` §4 合规（仅引述 `database-support-matrix.md` 为唯一真源并列 `npm run smoke:p0:demo, npm run smoke:p0:sqlite-demo`，未造第二状态真源）；`docs/governance/database-support-matrix.md` L69 已登记 `npm run smoke:p0:sqlite-demo` 与套件名 `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP`，但仍标「`跑次待落盘`」（因本跑次按红线不得改支持矩阵文档，留待主会话回写）。`sqlite-08-smoke-run1.log` / `sqlite-08-smoke-run2.log` / `sqlite-08-run{1,2}.exit` |

---

## 分列计时表（WebUI 真实前台浏览器 vs API / MCP）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 | 观测终点与原始出处 |
|---|---|---|---|---|
| `SQLITE-R0` 连接页首屏就绪 | 前台 | 随导航完成（页面 41/12/12 与 `lucy-ops` 可见） | `/api/project` 17 ms；`/api/sources` 14 ms；`/api/connections/lucy-ops/live-schemas` 12 ms | `browser-timings.json` / `sqlite-r0-connections.png` |
| `SQLITE-01` 前台 symlink 沙箱拒绝 | 前台 | 随按钮回调展示报错 | `POST /api/connections/probe` 11 ms（400） | `browser-timings.json` / `sqlite-01-ui-sandbox.png` |
| `SQLITE-02` 测试连接（probe） | 前台 | **3361 ms**（点击→「连接成功，551 ms」完成绘制，含首帧/表单渲染） | **558 ms**（`POST /api/connections/probe`；UI 自身展示 551 ms） | `browser-timings.json` `sqlite-02-probe` |
| `SQLITE-02` 下一步：新建预览 | 前台 | **28 ms**（点击→YAML diff 面板绘制） | **26 ms**（`POST /api/connections` `dryRun:true`） | `browser-timings.json` `sqlite-02-preview` / `sqlite-02-preview.png` |
| `SQLITE-02` 确认创建落盘 | 前台 | **2044 ms**（点击→`create-connection-success` 绘制） | **2037 ms**（`POST /api/connections` `dryRun:false`） | `browser-timings.json` `sqlite-02-create` |
| `SQLITE-03` 路径编辑保存（`copy.sqlite`） | 前台 | **2467 ms**（点击保存→「文件路径已更新并保存」绘制） | **2461 ms**（`POST /api/connections/sqlite-demo/endpoint`；探测内含 513 ms） | `browser-timings.json` `sqlite-03-path-edit-save` / `sqlite-03-edit-success.png` |
| `SQLITE-03` 恢复原路径 | API | — | **2409 ms**（`POST /endpoint`，内含探测 516 ms） | `sqlite-03-path-edit.json` |
| `SQLITE-04` 展开 `main` 库内表清单 | 前台 | **13 ms**（点击→`orders` / `people` 列表绘制） | **12 ms**（`GET /live-tables?schema=main&purpose=manual`） | `browser-timings.json` `sqlite-04-live-tables-expand` / `sqlite-04-live-tables.png` |
| `SQLITE-04` 开启持续感知开关 | 前台 | 随开关状态即时切换 | **7 ms**（`PUT /api/connections/sqlite-demo/discovery`） | `browser-timings.json` / `sqlite-04-discovery-put.json` |
| `SQLITE-05` 读取表结构与覆盖 Manifest | 前台 | 多步抽屉确认过渡 **6 ms** | `POST /schema-structure` **13 ms**（选表）/ **24 ms**（读列）；`validate` **9 ms**；`upload` **36 ms** | `browser-timings.json` `sqlite-05-confirm-overwrite-manifest` |
| `SQLITE-05` 预览 YAML 与保存启用表 | 前台 | **1492 ms**（点击「保存变更」→「启用表范围已保存」与已启用行绘制） | `PUT /enabled-tables`（`dryRun:true` **8 ms** / `dryRun:false` **1488 ms**）；`reload` **15 ms** | `browser-timings.json` `sqlite-05-save-enabled-tables` / `sqlite-05-enabled-tables.png` |
| `SQLITE-06` 全量 MCP（catalog / read / agg / detail） | 纯 MCP | — | `lucy_catalog` **17 ms**；`lucy_read_source` **24 / 19 ms**；`orders` 聚合 **1843 ms**；`orders` 明细 **313 ms**；`people` 明细 **306 ms** | `sqlite-06-07-mcp.json` |
| `SQLITE-07` ACL / 行策略 / 8 类绕过拒止 | 纯 MCP | — | `none` 拒 **14 ms**；`east` 聚合 **321 ms** / 分组 **347 ms** / 明细 **309 ms**；8 类只读绕过 **13–36 ms**（`quoted_load_extension` **17 ms**） | `sqlite-06-07-mcp.json` |

---

## 环境、候选镜像身份与源码核对

1. **候选镜像（与 r1 digest D 不同）**：
   - 本跑次 `project-lucy:demo` 与 `project-lucy:sqlite-demo` 均指向 `sha256:3962a78e219598fd4e53232d73545bf9de8c0ced0bbbbb949a3bcd37068bc46f`（`linux/arm64`，`2026-12-06 20:41:08 +0800 CST`，`/app/BUILD_REVISION=aa368ae0e2201c99366eb81c036748659aef607b-dirty`）。
   - **r1 所用镜像 digest D**（`sha256:467d9230…`）在本机已不存在；**r2 `sqlite-demo` 旧镜像**（`sha256:de91e477…`）已被本跑次前置重建替换。
   - **容器内关键源码与宿主工作区 SHA-256 100% 一致**（`evidence/image-verify.txt` vs `evidence/host-source-sha.txt`）：
     - `sqlite-readonly-guard.ts`: `dbae4dee5cd5218567f68d17294124b07d0fb3e9716858a7758dff76cb53076d`（含 `98cc2e61` 引号函数名正则守卫）
     - `acl.ts`: `9a78a164162c155fea4813ea644fb44d0c681ebd6d9023603891981f4ec17d9a`
     - `mcp-proxy.ts`: `675d1089186fa87735ca37529068f62775598db294c920e08e23e52e205f47fa`
     - `sqlite-path-guard.ts`: `f989928088329e13ad0366b3e07631d1211efd7eef3c3e13fd42c55e4a6a0e2d`
     - `sqlite-metadata.ts`: `66d2ca551cffb7c7162a35e7575ea2faa1aea0542dfbda1b00b1e006c99049f3`
2. **全程严格遵循镜像与主库隔离规则**：未执行 rebuild、retag、`docker rmi` 或 `prune`；`project-lucy:debug-main` / `project-lucy:main-0.35.0`（`aabae96930b7`）、`compose-lucy-1`（`55176`/`57881`）及其他在跑容器全部完好。

---

## SQLITE-08 冒烟执行命令与退出码

| 跑次 | 命令 | 退出码 | 时段 | 失败点 `quoted load_extension` |
|---|---|---|---|---|
| run1 | `LUCY_SQLITE_DEMO_SKIP_BUILD=1 LUCY_SQLITE_DEMO_COMPOSE_PROJECT=lucy-uat-sqlite-r3-smoke1 LUCY_SQLITE_DEMO_WEBUI_HOST_PORT=55202 LUCY_SQLITE_DEMO_PROXY_HOST_PORT=57902 npm run smoke:p0:sqlite-demo` | **0** | 21:34:40–21:34:58 | **PASS**（已转绿） |
| run2 | `LUCY_SQLITE_DEMO_SKIP_BUILD=1 LUCY_SQLITE_DEMO_COMPOSE_PROJECT=lucy-uat-sqlite-r3-smoke2 LUCY_SQLITE_DEMO_WEBUI_HOST_PORT=55203 LUCY_SQLITE_DEMO_PROXY_HOST_PORT=57903 npm run smoke:p0:sqlite-demo` | **0** | 21:34:58–21:35:17 | **PASS**（已转绿） |

---

## Findings（非阻塞，如实登记）

1. **`SQLITE-02` 连接卡片 safe 态只读徽标缺失（沿自 r1，仍存在）**：`ConnectionOverview.tsx` 仅在 `readOnly.tone === "risk"` 时渲染 `[data-testid="connection-readonly-<id>"]`。因此当 SQLite 连接处于正常的 `safe`（「预期只读」）态时，连接卡片仅展示引擎徽标 `SQLite`，不显示「预期只读」徽标（仅新建抽屉中展示固定提示「预期只读（SQLite 连接固定只读）」）。详见 `evidence/sqlite-02-card.png`。
2. **`SQLITE-06` 纯无 measure 的 detail-mode 仍报 `field_exposure_unavailable`（沿自 r1，仍存在）**：在 `execution.activation = "current"`、`execution.verification.state = "verified"` 状态下，对 `orders` 与 `people` 发起仅含 `dimensions`、不含 `measures` 的 `lucy_query` 仍返回 `Access denied: field_exposure_unavailable`（`26 ms` / `23 ms`）；携带 `measures` 后 `orders`（6 行）与 `people`（3 行）均准确返回。详见 `evidence/sqlite-06-07-mcp.json`。

---

## 残余 GAP 与后续建议

1. **支持矩阵跑次登记 GAP（影响 `SQLITE-08` 与套件由 `PASS WITH GAP` 晋升 `PASS`）**：`docs/governance/database-support-matrix.md` L69 当前已列明 `npm run smoke:p0:sqlite-demo` 与 `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP`，但仍记「`跑次待落盘`」。待主会话审阅本报告后，统一回写 `database-support-matrix.md`、`docs/qa/uat/INDEX.md`（测试台）、`docs/backlog/README.md` 与 Spec 状态；核对无误后再按 `suite.md` 将整套判定升级为 `PASS`。
2. **建议**：可将上述 2 条既有 Findings 是否在后续迭代补齐（如 safe 态卡片渲染只读徽标、以及无 measure detail-mode 支持或明确文档说明）交由主会话评估，不在本跑次擅改产品代码。

---

## 清理与环境复位核对

- **临时测试栈清理**：`lucy-uat-sqlite-r3`（`down -v`）、`lucy-uat-sqlite-r3-smoke1`、`lucy-uat-sqlite-r3-smoke2` 与临时目录 `/tmp/lucy-uat-sqlite-r3-secrets` 已全部清除。
- **跑后零残留核对**：
  - `docker ps -a` 含 `r3` 的容器：**0**
  - `docker volume ls` / `docker network ls` 含 `lucy-uat-sqlite-r3` 的卷与网络：**0**（预先存在的并行任务资源 `lucy-r3-w2_lucy-demo-data` / `lucy-r3-w2_default` 未触碰，见 `volumes-before.txt`）
- **基线零污染核对**：
  - `images-before.txt` 与 `images-after.txt` 逐行一致（`diff` 零差异；`debug-main` / `main-0.35.0` 等所有镜像完好）。
  - 主 demo `compose-lucy-1`（`55176` / `57881`）跑后 `/api/health` HTTP 200、`ok: true`、`status: "ok"`（`main-demo-health-after.json`）。
  - `git status` 仅新增本跑次目录 `docs/qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-cursor-sqlite-r3/`（其余工作区已存在的脏改动均为开跑前并行会话状态，见 `git-status-before.txt`）。

---

## 主会话改判说明（2026-12-06）

本跑次原判 **PASS WITH GAP**，唯一的 GAP 是 Findings 第 1 条：支持矩阵跑次登记待回写。主会话审阅本报告后，已在 [`database-support-matrix.md`](../../../../../../governance/database-support-matrix.md) 回写跑次指针，未另行重跑，因此测试台 [`INDEX.md`](../../../../INDEX.md) 与 [S5 收口记录](../../../../../../reviews/2026-12-06-req0191-s5-closure-record.md) 按 **PASS WITH FINDINGS** 登记，保留 2 项非阻塞 Findings。上文原判不改写。

这不等于连接闸通过：0.40 连接闸要求测试台严格 **PASS**（委托人 2026-12-06 确认维持严格口径），SQLite 一项在 `npm run pm:gaps` 中仍判红。
