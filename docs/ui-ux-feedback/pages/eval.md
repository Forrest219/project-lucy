# Eval Module Feedback

本页记录质量评测模块（`/eval/*`）相关 UI/UX 反馈。

## UX-EVAL-001: 运行历史 PageHeader 冗余条数 badge

Status: Fixed
Route: `/eval/runs`
Area: PageHeader badges
Severity: P1
Reported: 2026-08-05

### Feedback
右上角 `N / total 条` 与表格空态/行数重复。

### Expected
删除 PageHeader count badge；根容器改 `pl-page-stack`。

### Browser Check
1. Open `/eval/runs`.
2. Verify no count badge in PageHeader; empty state still shows when no runs.

### Notes
Spec 91 / `wo-202608-24` 已落地（本轮不做浏览器验证，待复核后升 Verified）。

## UX-EVAL-002: 评测用例 PageHeader 冗余 case 数 badge

Status: Fixed
Route: `/eval/cases`
Area: PageHeader badges
Severity: P2
Reported: 2026-08-05

### Feedback
Header `N 个 case` 与表尾 `共 N 个 case` 重复；Run 通过率摘要 badge 有独立价值可保留。

### Expected
删除 case 数 badge，保留 `case-list-coverage` Run 摘要；根容器改 `pl-page-stack`。

### Browser Check
1. Open `/eval/cases` with cases loaded.
2. Verify Header has no `N 个 case` badge; table footer count may remain.

### Notes
Spec 91 / `wo-202608-24` 已落地（本轮不做浏览器验证，待复核后升 Verified）。

## UX-EVAL-003: 安全候选页容器与按钮体系分裂

Status: Fixed
Route: `/eval/security-candidates`
Area: Page root container / PageHeader / primary button
Severity: P2
Reported: 2026-08-05

### Feedback
根容器用 `p-6` 而非 `pl-page-stack`；一级页仍传 breadcrumbs；主按钮未走 `pl-btn` 体系。

### Expected
`pl-page-stack`；无 breadcrumbs；「抽取候选」为 `pl-btn pl-btn--primary`。

### Browser Check
1. Open `/eval/security-candidates`.
2. Verify no breadcrumb nav; extract button uses design-system button classes.

### Notes
Spec 91 / `wo-202608-24` 已落地（本轮不做浏览器验证，待复核后升 Verified）。

## UX-EVAL-004: 评测用例域名切换误用 primary 表示选中

Status: Pending
Route: `/eval/cases`
Area: Domain filter / selection control
Severity: P1
Reported: 2026-08-05

### Feedback
域名 Tab 使用 `pl-btn--primary` 表示当前选中、`pl-btn--ghost` 表示未选中，把「选中态」做成了「主按钮」，违反 Design System 按钮层级，并与 Attu segmented 选中分离模式冲突。

### Expected
域名切换改为 `pl-segmented-control` + `--active`；禁止用 primary 表达选中。「新建 Case」保持独立动作按钮。主题：`selection-control not primary`。

### Browser Check
1. Open `/eval/cases` with multiple domains.
2. Verify domain switcher uses segmented control; active item is not `pl-btn--primary`.
3. Switch domain; list filters accordingly.
4. Verify 「新建 Case」 remains a distinct action button.

### Notes
Spec 101 / `wo-202608-34` Phase 2（Draft，待实现）。

## UX-EVAL-005: 评测用例 KPI 缺 ⓘ 且标题层级偏离 Connections

Status: Fixed
Route: `/eval/cases`
Area: Coverage metric grid
Severity: P2
Reported: 2026-08-05

### Feedback
三卡使用裸 16px 标题、无 ⓘ，与 Connections KPI 模板不一致。

### Expected
采用共享 MetricCard：标题行 + ⓘ + 主值 + 副文；保留 `pl-metric-grid--three`。

### Browser Check
1. Open `/eval/cases`.
2. Verify three KPI cards each expose help ⓘ.
3. Verify grid remains three columns on desktop.

### Notes
Spec 103 / `wo-202608-36` 已落地（本轮不做浏览器验证，结束后只做 code review）。

## UX-EVAL-006: 趋势监控 KPI 缺 ⓘ 且健康态整卡 success 染色

Status: Fixed
Route: `/eval/monitor`
Area: Top metric grid / tone
Severity: P2
Reported: 2026-08-05

### Feedback
四卡无 ⓘ；「失败 case=0 / 正常」使用整卡 success 绿底；并挂载未定义 `--default`。

### Expected
共享 MetricCard + ⓘ；健康态无 tone；失败集中用 warning（只染主值）；禁止 `--default`。

### Browser Check
1. Open `/eval/monitor` with empty and with failing data.
2. Verify help ⓘ on all four cards.
3. Verify zero-fail / 正常 path has no green card shell.

### Notes
Spec 103 / `wo-202608-36` 已落地（本轮不做浏览器验证，结束后只做 code review）。

## UX-EVAL-007: 运行历史空态只有一行字

Status: Verified
Route: /eval/runs
Feedback: 2026-10-30 走查。运行历史几乎只有一行空文案，看不出原因和下一步。
Expected: 空态在面板内，写出没有运行记录的原因，并指向可以做的下一步。
Browser Check: 发版走查打开 `/eval/runs`。对照 UX-R06。

**2026-12-27 定点复核**　空态已有说明，但引导点击「启动评测」，实际按钮叫「服务器运行」。[确实无域](../assets/eval/UX-EVAL-007-empty.png)和[读取失败](../assets/eval/UX-EVAL-007-failed.png)均只有占位选项且「开始」禁用。需说明原因和下一步，保留历史记录查阅。仍为 Open，详见[排查记录](../../reviews/2026-12-27-v045-ui-interaction-audit.md)。

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。

## UX-EVAL-008: 现场提问空态只有一行字

Status: Open
Route: /eval/field-questions
Feedback: 2026-10-30 走查。现场提问几乎只有一行空文案。
Expected: 空态在面板内，写出没有现场提问的原因，并指向下一步。
Browser Check: 发版走查打开 `/eval/field-questions`。对照 UX-R06。

## UX-EVAL-009: 安全评测候选面板没有撑满，主按钮使用 Diff

Status: Open
Route: /eval/security-candidates
Feedback: 2026-10-30 走查。左右面板没有撑满高度。主操作写成「生成 Diff」。
Expected: 面板在工作区内对齐。主按钮使用「差异」，不用 Diff 当主标签。
Browser Check: 发版走查打开 `/eval/security-candidates`。对照 UX-R05、UX-R09。

## UX-EVAL-010 · 未配置评测域时趋势一直显示加载

Status: Verified
Route: `/eval/monitor`
Reported: 2026-12-27 · REQ-0322 阶段 0 · `282c0aefb`

### Feedback

隔离 SQLite demo 的域列表成功返回零项，未发出趋势请求。三个桌面视口在页头出现 8.5 秒后仍显示“正在加载趋势…”，旁边的最近运行、Top 失败用例数已显示 0。另在浏览器端令域查询失败，趋势区仍为忙碌。与 UX-EVAL-006 的卡片造型范围分开。

### Expected

分开表达正在读取、暂无评测域、域读取失败、已选域无样本和已有结果。未取得数据的卡片不展示确定的零值。可恢复的状态指向允许的下一步。

### Browser Check

用无域夹具检查忙碌结束、说明与下一步。再对照域查询失败、选定域无样本和有曲线，记录域数、趋势请求数、终态可见时间与同窗 API。不得把等待超时记作就绪。

### Evidence

[无域实测](../assets/eval/UX-EVAL-010.png) · [复现范围及计时](../../reviews/evidence/2026-12-27-v045-ui-interaction-audit/phase0-readouts.json)

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。

## UX-EVAL-011 · 评测域读取失败被解释为缺少配置文件

Status: Verified
Route: `/eval/cases`
Reported: 2026-12-27 · REQ-0214 交互排查 · `282c0aefb`

Feedback: 仅让评测域接口返回 500。自动重试结束后仍显示「未找到评测域」，建议检查文件，与成功读取空清单时相同。

Expected: 失败时明确读取失败并提供重试，只有成功返回空清单才提示配置评测域。

Browser Check: 分别检查读取失败、成功无域、存在域但无用例、有用例，确认重试可恢复。关联 UX-EVAL-007 和 UX-EVAL-010。

Evidence: [域读取失败](../assets/eval/UX-EVAL-011.png) · [复现条件及计时](../../reviews/2026-12-27-v045-ui-interaction-audit.md)

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。
