# UAT 跑次 — ROW-POLICY-UX-BROWSER-SMOKE（lean）

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE` v0.1 |
| 撰写日期 | 2026-11-30（Asia/Shanghai） |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 授权 | 委托人明示「直接开跑」浏览器维 lean 冒烟 |
| 适用范围 | 测试台本套件浏览器维结果；**不重开** REQ-0129／0130 原 S5 功能合同；≠ 可上线 |
| 输出位置 | `docs/qa/uat/suites/row-policy-ux-browser-smoke/runs/2026-11-30-cursor-rp-bs.md` |

## 环境

| 项 | 值 |
|---|---|
| 档位 | **lean**（`npm run demo:upgrade` 平滑升级，保留 volume；未主张 scale） |
| WebUI | http://127.0.0.1:55176 |
| MCP Proxy | http://127.0.0.1:57881 |
| 容器 | `compose-lucy-1` **healthy**（health API `status=degraded`：语义重复来源／policy 影响查数 Agent；**管理 UI 可用**） |
| `gitSha` | `701d6f7076c75f3ec7e4c6fae4cdb13126d563fe`（`gitDirty=true`） |
| 登录 | 本机 demo 管理员（桌面凭据；已登录；密码不入库） |
| 视口 | 真实前台 Chrome（约 1920×1080）；cursor-ide-browser |
| 方法 | 真实导航／pointer／fill／select；CDP 辅助读 DOM；禁止 vitest／CR 冒充 |

## 计时（前端即时 与 API 分列）

| 步骤 | 前端即时 | API（同窗观察） | 结果 |
|---|---|---|---|
| R0：登录 → 管理页可达 | 提交后数秒内进入会话 | `/api/auth/*` 未单独 HAR | PASS |
| 01：打开 `demo_readonly` 行级策略 → 编辑 → 应用草稿条件 →「本角色对该表的行条件」可见 | 对话框打开即时；字段选择／填值／应用后标题即时出现 | Role 面板已有数据；应用为前端草稿（本臂未点「保存权限配置」写盘） | PASS |
| 02：`/admin/row-policies` CTA「配置行权限」可见 | 页就绪后 CTA 即时可见 | 列表页资源毫秒～秒级（大 Agent 下拉 561 项） | PASS |
| 02：点击 CTA → 向导标题「配置行权限」＋「请选择 Agent」＋「下一步」 | 点击后向导主界面即时可见（约 ≤5s 量级；复测指针即时） | 无额外阻塞 API | PASS |

## 结果总表

| ID | 结果 | 证据要点 |
|---|---|---|
| UAT-RP-BS-R0 | **PASS** | lean；容器 healthy；管理员登录成功；`gitSha=701d6f70…` |
| UAT-RP-BS-01 | **PASS** | Role `demo_readonly`／表 `superstore_orders`；草稿条件 `customer_name 等于 UAT` 后可见 **「本角色对该表的行条件」**＋条件列表；并集≠全部行 → 「放宽为全部行」子断言 **SKIPPED**（夹具不具备，按 fixtures 注明） |
| UAT-RP-BS-02 | **PASS** | `/admin/row-policies` CTA **配置行权限**可见可点；向导标题／Agent 选择／下一步可见；主导航无「行权限向导」新项（仅既有「行权限视图」） |
| UAT-RP-BS-03 | **SKIPPED** | 可选臂；本跑默认不强制 dryRun／成交 |

**套件判定：PASS**（必做 R0／01／02；03 SKIPPED）。

## 夹具说明

- 开跑时 demo 无预置行条件呈现夹具；01 经 Role 行级策略对话框「添加条件」→「应用」形成**未保存草稿**以验证呈现文案（符合 cases「缺空面板不得 PASS」；本臂未点「保存权限配置」，默认不写盘）。
- `lucy_admin` 等 catalog_bound 角色无法配行条件；选用 `demo_readonly`。

## 边界

- ≠ 原 REQ-0129／0130 S5 功能合同重开（出口仍为组件／接口测史实）。
- ≠ scale／target-3m／压力维；≠ 可上线。
- health `degraded`（重复来源）不阻断本套件管理 UX 冒烟。
