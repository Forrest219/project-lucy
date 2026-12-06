# UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP 跑次 2026-12-06-cursor-sqlite-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0191 SQLite 通用数据连接全链路闭环 UAT 跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Cursor Composer（Q-0191 Phase 3c） |
| Suite | `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` |
| 环境 | 独立 compose `deploy/compose/docker-compose.sqlite-demo.yml`；项目 `lucy-uat-sqlite-r1`；独立卷；WebUI `http://127.0.0.1:55190`；MCP `http://127.0.0.1:57890/mcp`；镜像 digest **D** `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c`（`project-lucy:demo` 同 ID 打标 `project-lucy:sqlite-demo`，**未 rebuild**）；冻结样本 SHA-256 `3a0a7101dd66c06e7b386d0484c84930f7de8ee654d5ba17c05264ab7069cc27`；sqlite-demo bootstrap `owner`（不复述密码）；真实前台 Chrome **1920×1080**；纯 MCP 3 Agent（full／east／none 预置 Token） |
| 结果 | **FAIL**（必做 `SQLITE-08`：`npm run smoke:p0:sqlite-demo` 两次 exit 1；其余必做臂有前台／MCP／API 绿证） |

## 总判

| 判定 | 说明 |
|---|---|
| **FAIL** | 前台新建／发现／读结构／启用、路径沙箱、路径编辑、`lucy-ops` 保护、冻结真值 MCP 全量聚合、East 行策略、越权与只读绕过均有实机证据。阻塞项为 **SQLITE-08**：现网 digest 上冒烟脚本对 East 明细使用 **string** `dimensions`，被门禁 `dimensions_items_must_be_objects` 拒绝→断言空行失败（同栈用 object `{field}` 形状 East 明细 PASS）。冒烟曾 PASS ≠ 本套 PASS。开发台仍 **S4**；≠ 功能合同收口；≠ 可上线。 |

## 用例结果

| 用例 | 判定 | 证据摘要 |
|---|---|---|
| `SQLITE-R0` | **PASS** | 栈 healthy（ktxRuntime ready）；fixture SHA `3a0a7101…c27`；`lucy-ops` 编辑／删除禁用；`fixture-sha-r0.txt`／`health-pre.json`／`sqlite-r0-connections.png` |
| `SQLITE-01` | **PASS** | `..`／`.yaml`／`.ktx-ui/audit.sqlite`／`file:///etc/hosts`／真实 symlink→`/etc/hosts` 均 `400 SQLITE_PATH_FORBIDDEN`；`sqlite-01-sandbox.json`／`sqlite-01-symlink.json` |
| `SQLITE-02` | **PASS WITH FINDINGS** | 前台新建：相对路径探测成功（UI「连接成功，720 ms」／API probe 748 ms）；预览 diff 含 `driver: sqlite`、`path: data/sqlite-demo-fixture.sqlite`、`readonly: true`、`schemas: [main]`；无取消只读勾选（固定「预期只读」）；API `readonly:false`→`SQLITE_READONLY_REQUIRED`。**Finding**：连接卡片仅在 risk 时渲染只读徽标，safe「预期只读」不展示（仅引擎徽标 `SQLite`）。`sqlite-02-preview.png`／`sqlite-02-readonly-false.json` |
| `SQLITE-03` | **PASS** | dryRun 预览→缺失路径 `CONNECTION_TEST_FAILED` 回滚→`readonly:false` 拒→合法 `data/copy.sqlite` 成功（auditId／test ok／presence ok／`executionRuntimePending:false`）→恢复原路径；`lucy-ops` 编辑 `CONNECTION_ENDPOINT_FORBIDDEN`、删除 `OPS_EVIDENCE_CONNECTION_PROTECTED`。`sqlite-03-path-edit.json` |
| `SQLITE-04` | **PASS** | 前台展开库内表清单见 `orders`／`people`；API live-schemas `tableCount=2`；非 `main`→`SCHEMA_NOT_FOUND`（live-tables reason＋schema-structure HTTP 400）；持续感知 PUT `enabled:true`；table-diff 200。`sqlite-04-*.json`／`sqlite-04-live-tables.png` |
| `SQLITE-05` | **PASS** | 前台「从数据库读取表结构」覆盖写入 Manifest；裸名 `table: orders`／`table: people`（无 `table: main.`）；启用表页 `orders`／`people` 已启用；`ktx.yaml` bare `enabled_tables`。`sqlite-05-manifest.yaml`／`sqlite-05-enabled-tables.png` |
| `SQLITE-06` | **PASS** | 全量 Agent：`lucy_catalog`／`lucy_read_source`／聚合 `[[6,600]]`；明细用 dimensions+measures 得 **6** 行 orders、**3** 行 people。纯无 measure 的 detail-mode 仍 `field_exposure_unavailable`（记 findings，不挡本臂合同聚合+明细行数）。`sqlite-06-07-mcp.json`／`sqlite-06-detail-retry2.json` |
| `SQLITE-07` | **PASS** | East 聚合 `[[3,300]]`；East 按 region 明细仅 East；none→`tool_forbidden`；8 类写绕过均 `SQLITE_READONLY_VIOLATION`；audit denied≥16；fixture SHA 不变。`sqlite-06-07-mcp.json` |
| `SQLITE-08` | **FAIL** | `npm run smoke:p0:sqlite-demo`（SKIP_BUILD，端口 55195／55196，项目 smoke-r1／r2）**exit 1**：`row policy leaked or missed rows: []`。根因：冒烟 East 明细传 string dimensions，现网拒 `dimensions_items_must_be_objects`。同 UAT 栈 object 形状 PASS。矩阵已登记本跑次与冒烟失败指针。`sqlite-08-smoke.log`／`sqlite-08-smoke-r2.log` |

## 分列计时（摘录）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| SQLITE-02 连通测试 | 前台 | UI 报 720 ms | probe 748 ms |
| SQLITE-02 创建落盘 | 前台 | 确认创建至成功回执 | create POST 2434 ms |
| SQLITE-04 live-schemas | API 佐证 | — | 6 ms |
| SQLITE-05 启用表保存 | API＋前台核对 | 启用表页可见 | PUT 1539 ms |
| SQLITE-06 全量聚合 | MCP | — | 427 ms |
| SQLITE-07 East 聚合／明细 | MCP | — | 444／443 ms |
| SQLITE-03 路径编辑成功 | API | — | 2603 ms |

## 阻塞项／Findings

1. **SQLITE-08 FAIL（阻塞套件 PASS）**：`scripts/smoke/p0-sqlite-demo-smoke.mjs` East 明细 `dimensions: ["orders.region"]` 与现网 object-only 门禁不兼容；移交 fixer 改冒烟为 `{field:"orders.region"}` 后重跑 exit 0。
2. **SQLITE-02 Finding**：卡片 safe 态不展示「预期只读」（`ConnectionOverview` 仅 `tone===risk` 渲染）；抽屉固定只读文案已验。
3. **Detail-mode Finding**：无 measure 的 grain 明细仍可能 `field_exposure_unavailable`；本套用 dimensions+measures 取得冻结真值行数。

## 污染与复位

- 独立卷 `lucy-uat-sqlite-r1_lucy-sqlite-demo-data`；未碰 Demo／Lane U／AWL。
- 冒烟临时项目 `lucy-p0-sqlite-smoke-r1/r2` 已 `down -v`。
- UAT 栈可保留供复验；需要时可 `docker compose -p lucy-uat-sqlite-r1 down -v`（仅本项目）。

## 产物

- `evidence/summary.json`／`env-meta.txt`／`image-digest.txt`／`health-pre.json`／`fixture-sha-r0.txt`
- API／MCP JSON：`sqlite-01-*` … `sqlite-08-smoke*.log`／`sqlite-06-07-mcp.json`
- 截图：`sqlite-r0-connections.png`／`sqlite-02-preview.png`／`sqlite-04-live-tables.png`／`sqlite-05-enabled-tables.png`

## 备注

- 未改产品运行代码；未授权 rebuild；未 git commit；开发台 **不升 S5**。
- 可与 0170 并行；端口避开 55176／55181／55193／57881／57886／57893／53306／53309／53393。
