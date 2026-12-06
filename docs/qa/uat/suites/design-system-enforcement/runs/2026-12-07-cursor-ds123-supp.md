# UAT 跑次 — REQ-0123 设计系统强制落地（前台计时补证）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0123 前台分列计时补证跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent（浏览器操作由 browser-use 子代理执行） |
| 委托人 | xingchen |
| 基于材料 | [suite.md](../suite.md)、[cases.md](../cases.md)；前次正式跑次 [2026-11-29-cursor-ds123-formal](2026-11-29-cursor-ds123-formal.md)（其前台记录只有「即时」等定性描述，本跑次补 SC-11 所需的实测毫秒与 API 分列） |
| 适用范围 | 测试台本套件结果；**≠** 功能合同收口重开；**≠** 可上线；**≠** scale |
| 输出位置 | `docs/qa/uat/suites/design-system-enforcement/runs/2026-12-07-cursor-ds123-supp.md` |

## 环境

| 项 | 值 |
|---|---|
| 档位 | **lean**（有数据页） |
| WebUI | http://127.0.0.1:55176（`compose-lucy-1` healthy） |
| 候选 | 镜像 `sha256:3962a78e2195…`；`gitSha=aa368ae0e2201c99366eb81c036748659aef607b`、`gitDirty=true`、`lucyVersion=0.40.0` |
| 浏览器 | 真实前台 Chrome，1920×1080；除注明外均经 SPA 侧栏真实点击进入 |
| 计时方法 | 页内助手 v2：点击事件 `event.timeStamp` → 登记条件（目标文案、`th[aria-sort=…]`、对话框节点等）首次达成的下一帧；API 取同窗口资源计时。浏览器与 API **分列** |
| 夹具 | RunList 原为 0 行；为 DS-06「禁止空态跳过」，临时向 demo 的 `eval_run` 表补 8 条 `demo_superstore` 成功 run（`triggered_by=uat-fixture`），**测后已按标记全部删除**（剩余 0 行，与取证前一致） |
| 写入 | 本跑次无 WebUI 写入：删除类确认框只开不确认，连接抽屉不提交 |
| 静态门禁 | 本地实跑：`webui` 下 `npm run lint:design-system` → `DS-R1=0 DS-R2=0 DS-R3=0 DS-R4=0 DS-R5=0` 通过；`npm run lint:terminology` → 通过（扫描 1334 文件） |

## 判定

| Spec／用例 | 结果 | 本跑次证据 |
|---|---|---|
| SC-01／02 · UAT-DS-01 | **PASS** | `lint:design-system` R1–R5＝0（本次实跑） |
| SC-03 · UAT-DS-03 | **PASS** | 五个列表页及连接概览 `[class*="border-border"]` 计数 0（发布记录页 1 处命中的是完整 token 类名 `border-border-default`，按精确类名 `border-border` 计数为 0）；静态已清零 |
| SC-04 · UAT-DS-04 | **PASS** | 评测用例「删除」→ 确认框含影响面「将删除 Case demo-ss-total-sales-001」；点「取消」后用例仍在（7 条） |
| SC-05 · UAT-DS-05 | **PASS** | Catalog／RunList／Tokens／Agents／发布记录（全部时间）均存在 `.pl-data-grid`；发布记录默认窗口为空态，无表格 |
| SC-06 · UAT-DS-06 | **PASS** | 五页 `thead` 为 `position: sticky; top: 0`；Catalog「表名」、RunList「Run ID」、发布记录「发布时间」真实点击后 `aria-sort` 升／降切换，首行随之变化；RunList 8 行夹具非空态，列头含「评测域」 |
| SC-07 · UAT-DS-07 | **PASS** | Catalog 搜索无命中空态：「没有匹配的语义资产／清空搜索或筛选条件后重试；如刚修改 YAML，可刷新本地 Catalog。」 |
| SC-08 · UAT-DS-08 | **PASS** | RunList 列「评测域」；`lint:terminology` 通过 |
| SC-09 · UAT-DS-09 | **PASS（部分面未测，见限制）** | 抽屉 z-index 50＝`--z-drawer`；ConfirmDialog z-index 60；命令面板 z-index 50 |
| SC-11 · UAT-DS-11 | **PASS** | 下表：全部行有实测浏览器毫秒与 API 分列；缓存影响已标注 |
| SC-10／SC-12 · UAT-DS-10／12 | **本跑次未重跑**（沿用 [2026-11-29 正式跑次](2026-11-29-cursor-ds123-formal.md) 的 PASS） | 本跑次只补前台计时；未重跑 demo:upgrade 构建、MCP `lucy_catalog` 冒烟；侧栏导航链接数本次复核为 27 |

**套件判定：PASS**（DS-R0／01／03–09／11 本跑次实测；DS-10／12 引用前次 PASS，未重跑）。

## 证据表（SC-11：浏览器耗时与 API 耗时分列）

| # | 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|---|
| 1 | Catalog 导航（点「语义资产」→ 首个表名出现） | 前台 | 14 ms | `/api/sources` 7 ms；`ui-usage/catalog-navigation-event` 5 ms；`ui-usage/page-view` 48 ms |
| 2 | Catalog「表名」排序 升序／降序 | 前台 | 8 ms／4 ms | 未发请求（前端排序） |
| 3 | Catalog 无命中空态（填入 `zzz-no-match-uat0123`） | 前台 | 11 ms（input 事件→文案；含工具往返的上界 1551 ms，不采用） | `catalog-navigation-event` 12 ms；无搜索请求（前端过滤） |
| 4 | RunList 导航（点「运行历史」→ tbody ≥ 8 行） | 前台 | 33 ms | `/api/eval/domains` 63 ms；`/api/eval/runs` 5 ms；`page-view` 9 ms |
| 5 | RunList「Run ID」排序 升序／降序 | 前台 | 5 ms／2 ms | 未发请求 |
| 6 | Tokens 导航（点「Token 凭据」→ 表头＋≥5 行） | 前台 | 14 ms（第 2 次有效测量；第 1 次 7 ms 因匹配到上一页残留行作废） | `/api/admin/tokens?page=1` 90 ms；`page-view` 179 ms |
| 7 | Agents 导航（点「Agent」→ 表头＋≥3 行） | 前台 | 14 ms（第 2 次；第 1 次 6 ms 作废） | `/api/admin/agents?range=30d&page=1` 104 ms；`/api/admin/policy-runtime` 7 ms；`page-view` 5 ms |
| 8 | 发布记录：进入（默认近 24 小时，0 条） | 前台 | 95 ms | `/api/semantic-assets/releases?limit=20&offset=0` 64 ms 与 61 ms；`page-view` 9 ms |
| 8b | 发布记录：切「全部时间」→ 5 行 | 前台 | 17 ms（change 事件） | `releases?limit=20&offset=0` 8 ms |
| 8c | 发布记录「发布时间」排序 升序／降序 | 前台 | 11 ms／6 ms | 未发请求 |
| 9 | ConfirmDialog 打开／取消 | 前台 | 11 ms／7 ms | 未发请求 |
| 10 | SideDrawer「新建连接」打开／取消 | 前台 | 308 ms／7 ms | 未发 `/api/` 请求（抽屉 JS 分包点击后 2–11 ms 内加载完；308 ms 的卡点未查清） |
| 11 | 命令面板打开／Escape 关闭 | 前台 | 19 ms／6 ms | 未发请求 |

### CONVENTIONS 汇总行

代表性里程碑：RunList 导航后 8 行夹具可见 33 ms；同窗 API 取该次导航中最慢的 `/api/eval/domains` 63 ms。其余各项明细见上方证据表。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 33 ms | 63 ms |

## 偏差与限制（如实披露）

- **缓存**：行 1、6、7、8b 受 react-query 缓存影响（首页硬加载已预取），**不代表冷启动耗时**；冷首访耗时未测。行 6、7 的第一次测量作废，已在表内标注。
- **`th` 与 `thead` 的 sticky**：五页 `thead` 的 computed `position` 为 `sticky`，但 `thead th` 为 `static`。用例与 Spec 的写法是「`thead` sticky」，据此判 PASS；若验收口径精确到 `th` 级，此处不满足，需委托人确认口径。
- **SC-09 未测面**：抽屉内再叠 ConfirmDialog／自定义下拉的 z 序（期望 60 压 50）**未测到**（连接抽屉内没有确认框，数据库类型为原生 select）。仅得单层数值：抽屉 50、确认框 60、命令面板 50。
- **行 3**：搜索框填写不触发 click 时间戳，已按 input 事件 `timeStamp` 起算（11 ms）；含工具往返的 1551 ms 仅作上界，不作为耗时。
- **行 8**：「全部时间」是 select 选项选择，不是点击；change 事件起算。
- **行 10 的 308 ms** 为本表最大值，期间无 API 请求，原因未查。
- **埋点请求**：`page-view`／`catalog-navigation-event` 为页面自动埋点，每次导航自动发出；资源计时无法区分 method，其余请求均为 GET 或前端无请求，未触发任何用户写入。
- **遗留**：Catalog 搜索框 URL 参数留有 `zzz-no-match-uat0123`（仅前端状态）。
- 本跑次不重开 REQ-0123 功能合同；不是 scale 证据；不代表可上线。
