# UAT 跑次 — REQ-0123 正式浏览器（DS123）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0123 正式 UAT（D1-A／D2-A／SC-03–12） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-11-29（Asia/Shanghai） |
| 撰写人 | Cursor Agent（DS123 席／tester） |
| 委托人 | xingchen |
| 授权 | [2026-11-29-c-d-scale-uat-authorization.md](../../../../reviews/2026-11-29-c-d-scale-uat-authorization.md) D1-A／D2-A／D5-A |
| 适用范围 | 测试台本套件结果；功能合同收口见 [收口记录](../../../../reviews/2026-11-29-req0123-s5-closure-record.md)；≠ 可上线 |
| 输出位置 | `docs/qa/uat/suites/design-system-enforcement/runs/2026-11-29-cursor-ds123-formal.md` |

## 环境

| 项 | 值 |
|---|---|
| 档位 | **lean**（共享 demo；有数据页；未占 P1-75 高压栈） |
| WebUI | http://127.0.0.1:55176 |
| MCP Proxy | http://127.0.0.1:57881 |
| 容器 | `compose-lucy-1` healthy（`npm run demo:upgrade` 平滑升级，保留 volume） |
| `gitSha` | `86f905d95e8ec9b9c342f7aec1a1b3868d97260c`（`gitDirty=true`；含 D1-A 文案） |
| 登录 | 本机 demo 管理员（凭据不入库；已登录） |
| 视口 | 真实前台浏览器（约 1920×1080） |
| 方法 | cursor-ide-browser 真实 pointer／fill；同步 CDP 读结果（禁止 awaitPromise 挂死） |

## 计时（前端即时 与 API 分列）

| 步骤 | 前端 | API | 结果 |
|---|---|---|---|
| 登录 → overview／catalog 可达 | 数秒内（提交中→会话） | `/api/auth/*` 未单独 HAR | PASS |
| Catalog 表头排序（升／降） | pointer 即时；首行 `ai_intl…`→`v_sleep_200` | Catalog 列表已缓存 | PASS |
| RunList 导航＋8 行可见 | 页面就绪即时 | `/api/eval/domains` ~29 ms；`/api/eval/runs` ~6 ms | PASS |
| RunList Run ID 升／降 | pointer 即时；`#1`↔`#8`；`aria-sort=descending` | 无额外 API | PASS |
| Tokens 列表 | 就绪；1550 行 | `/api/admin/tokens` ~821 ms | PASS |
| Tokens「过期时间」排序 | pointer；`aria-sort=ascending` | 无 | PASS |
| Agents 列表 | 就绪；550 行 | roster ~133 ms；statistics ~591 ms | PASS |
| Agents「业务调用量」排序 | pointer；`aria-sort=ascending` | 无 | PASS |
| PublishHistory（全部时间） | 就绪；20 行 | 资源加载毫秒级 | PASS |
| PublishHistory「发布时间」排序 | pointer 即时 | 无 | PASS |
| ConfirmDialog 打开／取消 | 即时；z=60 | 无 | PASS |
| SideDrawer「新建连接」 | 即时；z=50 | 无 | PASS |
| Catalog 无命中空态 | 搜索即时；引导文案可见 | 无 | PASS |
| 命令面板打开 | 即时 | 无 | PASS |
| MCP `lucy_catalog` | — | MCP 工具成功；6 sources | PASS |

## 结果总表（SC）

| Spec | 用例 | 结果 | 证据要点 |
|---|---|---|---|
| SC-01 | UAT-DS-01 | **PASS** | vitest `lint-design-system.test.ts` 10/10；负向规则覆盖 |
| SC-02 | UAT-DS-01 | **PASS** | baseline 只减不增单测；现场 `DS-R1=R2=R3=R4=R5=0` |
| SC-03 | UAT-DS-03 | **PASS** | 静态清零；eval／连接页边框色可见（非失效类） |
| SC-04 | UAT-DS-04 | **PASS** | 「确认删除 Case」＋影响面；取消关闭；未删 |
| SC-05 | UAT-DS-05 | **PASS** | Catalog／RunList／Tokens／Agents／PublishHistory 均 `.pl-data-grid` |
| SC-06 | UAT-DS-06 | **PASS** | 五页 sticky；Catalog／RunList／Tokens／Agents／PublishHistory 真实 pointer＋`aria-sort`；RunList 8 行夹具 |
| SC-07 | UAT-DS-07 | **PASS** | Catalog `q=zzz-no-match…` 空态引导「清空搜索或筛选…」 |
| SC-08 | UAT-DS-08 | **PASS** | RunList 列「评测域 Domain」、筛「全部评测域」；`lint:terminology` 绿 |
| SC-09 | UAT-DS-09 | **PASS** | Drawer z=50＝`--z-drawer`；Modal z=60＝`--z-modal` |
| SC-10 | UAT-DS-10 | **PASS** | demo:upgrade Vite build 成功；CSS z token 存在；lint 绿 |
| SC-11 | UAT-DS-11 | **PASS** | 上表分列计时；真实前台浏览器（≠ 抽检冒充） |
| SC-12 | UAT-DS-12 | **PASS** | 侧栏导航链 27；MCP catalog 6 sources 成交 |

**套件判定：PASS**（R0／01／03–12；SC-01–12 全绿）。

## D1-A／D2-A

| 项 | 结果 |
|---|---|
| D1-A Domain→评测域 | **已改**（eval RunList／Monitor／RunDetail／CaseEditor／CaseList help）；Protected Domain 旁注；lint:terminology PASS |
| D2-A 有数据排序 | **PASS**：Catalog pointer；RunList 8 行＋pointer（禁止空态跳过） |

## 边界

≠ 可上线；镜像 `gitDirty=true`；抽检笔记不得冒充本跑次。
