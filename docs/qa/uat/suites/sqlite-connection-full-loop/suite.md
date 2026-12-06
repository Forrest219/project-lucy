# UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP — SQLite 通用数据连接全链路闭环与 `verified` 认证

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` |
| 总账 ID | **REQ-0191**（0.40 核心·波次 4·连接闸，承接 `REQ-0190`） |
| 目标 | 在隔离 Docker 环境中基于冻结只读样本库验证独立通用 SQLite 数据连接从「安全新建／路径沙箱／符号链接对抗／路径编辑 → 库内发现 → 自动读取表结构生成裸表名 Manifest → 裸表名启用表 → ACL／行级策略 → 冻结真值 MCP 问数与只读绕过拦截」全链路闭环，产出 `verified` 实机证据 |
| 合同回链 | [Spec](../../../../specs/lucy-20261205-sqlite-connection-full-loop-spec.md) v0.3 SC-01–SC-12；[Plan](../../../../plans/lucy-20261205-sqlite-connection-full-loop-plan.md)；[数据库支持矩阵](../../../../governance/database-support-matrix.md) |
| 跑次 | [2026-12-06-cursor-sqlite-r1](runs/2026-12-06-cursor-sqlite-r1/report.md)｜**FAIL**（SQLITE-08 冒烟 exit 1：string dimensions；其余必做臂有前台／MCP 绿证。开发台仍 S4） |

## 必做环境与冻结样本真值

- 本机隔离 Docker（lean 档即可，须含真实 KTX `0.16.0` 执行进程与受控目录内独立只读 SQLite 样本库 `data/sqlite-demo-fixture.sqlite`）。
- **冻结样本库真值（测试启动前一次性生成，运行期严禁自插自查）**：
  - `orders`（6 行；`order_id INTEGER PRIMARY KEY`、`customer_id INTEGER NOT NULL`、`region TEXT NOT NULL`、`amount INTEGER NOT NULL`、`order_date TEXT NOT NULL`）：`East` 3 行（`amount` 100/100/100，小计 `300`）、`West` 2 行（`amount` 100/100，小计 `200`）、`North` 1 行（`amount` 100，小计 `100`）；全量期望 `row_count = 6`、`total_amount = 600`；`region = 'East'` 期望 `row_count = 3`、`total_amount = 300`。
  - `people`（3 行；`region TEXT PRIMARY KEY`、`manager TEXT NOT NULL`）：`East`/`West`/`North` 各 1 行。
- 真实前台 Chrome（`1920×1080`），记录浏览器就绪耗时与对应 API 耗时（分列）。
- 纯 MCP 客户端（至少 3 个独立测试 Agent／Token：全量授权角色、受限行策略角色 `region = 'East'`、越权无权角色）。
- **禁止**用内部审计库 `lucy-ops` 或本地 vitest mock 替代独立通用 SQLite 连接的实机验证。

## 必做用例

| ID | 覆盖面 | 必做断言 |
|---|---|---|
| `SQLITE-R0` | 前置与基线 | 隔离 Docker 栈 healthy；冻结样本 `data/sqlite-demo-fixture.sqlite` 位于受控白名单目录内并记录初始 SHA-256；`lucy-ops` 保护状态正常 |
| `SQLITE-01` | 路径沙箱与符号链接对抗 | 通过界面／API 尝试创建含 `..` 穿越、**真实符号链接逃逸**（`ln -s /etc/hosts data/escape.sqlite`）、非法扩展名（`.yaml`）、指向 `.ktx-ui/audit.sqlite` 与白名单外路径的 SQLite 连接，均返回 `400 SQLITE_PATH_FORBIDDEN`，零 `ktx.yaml` 落盘 |
| `SQLITE-02` | 前台新建（相对路径）与强制只读 | 前台 Chrome 在 `/connections` 使用相对路径 `data/sqlite-demo-fixture.sqlite` 新建 SQLite 连接：连通测试通过（临时探测绝不落空），预览 diff 含 `driver: sqlite`、`path: data/sqlite-demo-fixture.sqlite`、`readonly: true`、`schemas: [main]`，界面不提供取消只读勾选且卡片展示 `SQLite` 与「预期只读」；API 显式提交 `readonly: false` 返回 `400 SQLITE_READONLY_REQUIRED`（记录浏览器与 API 分列计时） |
| `SQLITE-03` | 路径编辑、失败回滚与 `lucy-ops` 保护 | 前台编辑该连接（请求体仅 `{ path, dryRun }`）指向另一合法副本路径成功并留审计；编辑指向不存在路径时探测失败且 `ktx.yaml` 完整回滚；`lucy-ops` 编辑与删除入口均禁用，API 删 `lucy-ops` 返回 `OPS_EVIDENCE_CONNECTION_PROTECTED`、改 `lucy-ops` 返回 `CONNECTION_ENDPOINT_FORBIDDEN`，且 `lucy-ops` 路径仍指向审计库 |
| `SQLITE-04` | 库内发现与持续感知 | 展开 `main` 行「库内表数」与库内表清单，准确显示 `orders` 与 `people`（无 `sqlite_%`）；非 `main` 请求返回 `SCHEMA_NOT_FOUND`（`live-tables` 为 `reason: "SCHEMA_NOT_FOUND"`，`schema-structure` 为 HTTP `400 SCHEMA_NOT_FOUND`）；开启持续感知与表清单 diff 正常返回 |
| `SQLITE-05` | 自动读取表结构与裸表名启用 | 前台点击 `main` 行「从数据库读取表结构」，预览显示完整列类型／主键／可空与**裸表名** `table: orders`／`table: people` YAML，保存 Manifest 并跳转 `/connections/enabled-tables` 启用裸表名 `orders`、`people`，核对 `ktx.yaml` `enabled_tables` 为裸名、三计数一致与执行层热重载确认 |
| `SQLITE-06` | 冻结真值 MCP 问数成交 | 全量授权 Agent 经纯 MCP 调用 `lucy_catalog`、`lucy_read_source`、`lucy_query`，`orders` 聚合严格等于 `row_count = 6`、`total_amount = 600`，明细返回确切 6 行；`people` 返回确切 3 行 |
| `SQLITE-07` | ACL、行策略与只读绕过守卫 | 越权 Agent 被拒绝且零上游执行、`access_log.outcome = denied`；受限 Agent（`region = 'East'`）查 `orders` 严格返回 `row_count = 3`、`total_amount = 300` 且零 `West`/`North` 行；尝试 `INSERT`、`DROP`、`ATTACH`、`PRAGMA journal_mode=WAL`、`WITH t AS (SELECT 1) INSERT ...`、分号多语句与 `load_extension(...)` 均返回 `SQLITE_READONLY_VIOLATION`、`access_log.outcome = denied`，样本库文件 SHA-256 与 `SQLITE-R0` 一致 |
| `SQLITE-08` | 可复跑冒烟与矩阵指针校验 | `npm run smoke:p0:sqlite-demo` 退出 0；在 `SQLITE-R0`–`SQLITE-07` 跑次报告落盘并更新支持矩阵后，核对 `database-support-matrix.md` 已登记本套件跑次与冒烟指针，且 `version-matrix.md` §4 仅更新命令指针未造第二状态真源（本项不以整套已 PASS 为前置，完成后再整体宣告套件 PASS） |

## 边界

- 登记 ≠ 执行；开发台现为 `S4`（实现已落地，待前台浏览器 UAT 跑次；测试台仍 `NOT RUN`）。
- 本套件 PASS 仅证明 SQLite 达成波次 4 单引擎 `verified` 条件，≠ 0.40 核心完成 ≠ 可上线。
