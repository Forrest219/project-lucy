# UAT 跑次 — RP-BS 行权限呈现与向导（lean 补证）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0129／REQ-0130 行权限浏览器冒烟补证跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent（浏览器操作由 browser-use 子代理执行） |
| 委托人 | xingchen |
| 基于材料 | [suite.md](../suite.md)、[cases.md](../cases.md)；前次跑次 [2026-11-30-cursor-rp-bs](2026-11-30-cursor-rp-bs.md)（补其缺失的同窗 API 分列计时） |
| 适用范围 | 测试台本套件结果；**≠** 功能合同收口；**≠** 可上线；**≠** scale／target-3m |
| 输出位置 | `docs/qa/uat/suites/row-policy-ux-browser-smoke/runs/2026-12-07-cursor-rp-bs-lean.md` |

## 环境

| 项 | 值 |
|---|---|
| 档位 | **lean**（未主张 scale） |
| WebUI | http://127.0.0.1:55176（`compose-lucy-1` healthy） |
| 候选 | 镜像 `sha256:3962a78e2195…`（`project-lucy:demo`）；`/api/health`：`gitSha=aa368ae0e2201c99366eb81c036748659aef607b`、`gitDirty=true`、`lucyVersion=0.40.0`；工作树 HEAD `9a642974` 与镜像内 gitSha 不同，**本跑次只对该镜像负责** |
| 登录 | 管理员（凭据不入库，不入本报告） |
| 浏览器 | 真实前台 Cursor 内置 Chrome，视口 1920×1080 |
| 计时方法 | 页内助手 `uat-timer`：点击事件 `event.timeStamp` → 目标文案首次出现在 `body.innerText` 的下一帧；API 取同窗口资源计时（或页内 `fetch` 包装器）；两者**分列**；硬加载用 Navigation Timing（LCP 取不到，未记） |
| 写入 | **无**：未点「保存权限配置」，未提交向导，未点任何确认或删除类按钮 |

## 判定

| 用例 | 结果 | 要点 |
|---|---|---|
| UAT-RP-BS-R0 | **PASS** | health ok；管理员登录；lean |
| UAT-RP-BS-01（REQ-0129） | **PASS** | 标题「本角色对该表的行条件」可见；并集放宽警示可见（夹具满足） |
| UAT-RP-BS-02（REQ-0130） | **PASS** | CTA「配置行权限」可见；点击后向导出现；主导航 27 项无向导项 |
| UAT-RP-BS-03（可选） | **SKIPPED** | 可选臂，本跑次未执行 dryRun 确认面 |

**套件判定：PASS**（R0／01／02；03 SKIPPED）。

## 证据表（浏览器耗时与 API 耗时分列）

### UAT-RP-BS-01

对象：Role `demo_readonly`，连接 `demo-mysql`，表 `superstore_orders`，草稿条件 `customer_name 等于 UAT`（仅草稿，未保存）。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| 硬加载 `/admin/roles`（1920×1080） | 前台 | ttfb 6 ms／DOMContentLoaded 24 ms／load 25 ms／FCP 60 ms；LCP 未取到 | `roles?page=1` 65 ms（随后同接口 11／17／16 ms）；`auth/status` 20 ms；`branding` 40 ms；`ui-usage/page-view` 14 ms |
| 点 `demo_readonly`「编辑」→「行级」可见 | 前台 | 127 ms | `roles/demo_readonly` 27 ms；`connections` 8 ms；`authorization-summary/role/demo_readonly` 11 ms；`roles/demo_readonly/context-access` 97 ms；`page-view` 10 ms |
| 点「编辑 superstore_orders 行级策略」→「添加条件」可见 | 前台 | 99 ms | `roles/preview-row-policy` 127 ms；`sources/demo-mysql/dataforai/superstore_orders` 92 ms |
| 填条件后点「应用」 | 前台 | 目标文案落入折叠区，**不适用**（Tab 计数 0→1、「已配置 1 条条件」、底栏「您有未保存的修改」可见） | `preview-row-policy` 105 ms、104 ms |
| 展开「最终行约束预览」→ 标题「本角色对该表的行条件」、`customer_name`、「放宽为全部行」、「仅绑定本角色」 | 前台 | 四项均 **5 ms** | 未发请求 |

可见原文摘录：「本角色对该表的行条件／customer_name 等于 UAT／本角色配置了行条件；下列角色并集因存在全部行角色而放宽为全部行。仅绑定本角色的 Agent 仍按本角色条件生效。／最终行约束（角色并集）／来源角色：demo_readonly、lucy_admin／行权限：全部行」。

说明：并集警示出现的原因是来源角色里含 `lucy_admin`（全部行角色），即夹具满足「有条件且并集为全部行」，用例允许验并集警示。末尾点「放弃修改」后 Tab 回到 0，未保存底栏消失。

### UAT-RP-BS-02

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| 点侧栏「行权限视图」→「配置行权限」CTA 可见 | 前台 | 12 ms（URL 变为 `/admin/row-policies` 为 7 ms） | GET `views/tables?page=1` 85 ms／200；GET `views/filter-options` 84 ms／200；POST `ui-usage/page-view` 9 ms／200（页内 fetch 包装器口径） |
| 点 CTA「配置行权限」→ 向导首屏字段「谁（已有 Agent）」可见 | 前台 | 28 ms | GET `/api/admin/agents` 31 ms／200 与 72 ms／200；`views/filter-options` 88 ms；`views/tables?page=1` 88 ms |
| 点向导「关闭」→ 向导消失 | 前台 | 5 ms | 未发请求 |

可见原文：向导标题「配置行权限」（h2）、「关闭」、字段「谁（已有 Agent）」、下拉占位「请选择 Agent」、警示「将把该 Agent 的角色集合替换为仅新建的专用 Role」、「下一步」按钮禁用；Agent 下拉共 3 个可选项（未选择）。

主导航（`nav a`）共 **27 项**，无「向导」项：系统概览、调用监控、使用概况、运维步骤、连接概览、启用表范围、语义资产、业务 Wiki、业务 Skill、发布工作台、发布记录、评测用例、运行历史、趋势监控、现场提问、安全评测候选、Agent、Token 凭据、角色权限、行权限视图、访问关系图、访问日志、MCP 调试台、配置审计、品牌外观、登录账户、版本信息。

### CONVENTIONS 汇总行

代表性里程碑：REQ-0130 向导首屏字段「谁（已有 Agent）」点击后可见 28 ms；同窗 API 取该次点击的 `/api/admin/agents` 耗时 31 ms。其余各项明细见上方分项表。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 28 ms | 31 ms |

## 偏差与限制（如实披露）

- **向导形态**：向导是页内 `<section>`（插在页头和筛选栏之间），**不是** dialog 或 drawer；页面上**没有可见的「第 N 步」指示**，第一步表单字段是「谁（已有 Agent）」。用例期望写的是「向导抽屉／对话框出现，步骤指示或第一步表单可见」，第一步表单可见成立，据此判 PASS；若合同要求可见步骤指示，需另议。步骤顺序（who→table→values→confirm→done）取自读源码，非页面实测。
- **RP-BS-01 第一次测量作废**：设视口前的第一次硬加载作废；「行权限」文案点击后 1 ms 的命中是假阳性（左侧导航本来就有「行权限视图」），已作废，以「行级」文案的 127 ms 为准。
- **逐条 HTTP status** 在 RP-BS-01 取证时未记录，表内仅给耗时；RP-BS-02 的 status 取自 fetch 包装器（均为 200）。
- **自动重取**：进入行权限视图后页面在约 +4.0／+11.4／+12.6／+13.8 s 自行重复请求 `views/tables` 与 `views/filter-options`（非点击触发，原因未查，可能是窗口聚焦刷新）。
- **缓存**：react-query 缓存会让重复进入的页面耗时偏低，本表不代表冷启动耗时。
- **LCP** 未取到（所用取法在 Chromium 下无效），未记。
- **非本套件观察**：同一浏览器标签在 2026-12-07 约 00:36（UTC+8，SWH-06 失败态之后约 85–100 秒）对 `/api/sources/…`、`/api/branding` 出现数次 503 后自行恢复，时间上对应同日 SWH-06 取证后的取证栈容器重启（见 [SWH-06 补证跑次](../../source-write-honesty/runs/2026-12-07-cursor-swh06-supp.md)），与本套件无关。
- 本跑次**不**重开 REQ-0129／REQ-0130 功能合同；不是 scale 证据；不代表可上线。
