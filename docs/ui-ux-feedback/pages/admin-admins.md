# 登录账户

## UX-ADMIN-ACCOUNTS-001: 列表、新建表单和 OIDC 说明叠在同一页

Status: Open
Route: /admin/accounts
Feedback: 2026-10-30 走查。登录账户把列表、新建表单和 OIDC 说明纵向叠在一起。所有者那一行直接放着停用和删除。
Expected: 主任务先是账户列表。新建和身份源说明不要抢同一屏。停用和删除不要贴在所有者行的主信息上。
Browser Check: 发版走查打开 `/admin/accounts`。不新建、不停用、不删除。

## UX-ADMIN-ACCOUNTS-002 · 账户列表加载失败后只剩表头

Status: Verified
Route: `/admin/accounts`
Reported: 2026-12-27 · REQ-0214 交互排查 · `282c0aefb`

Feedback: 仅让账户清单返回 500。重试结束后仍有「新建账户」，账户表只有表头，没有错误或重试入口。页面上方的角色说明表仍可见。

Expected: 在账户表区域提示读取失败并提供重试，不能误认账户已清空。保留获准使用的其他操作。

Browser Check: 同一所有者先看本人所在行，再模拟读取失败，恢复后重试。区分无权限与请求失败，不创建、停用或删除账户。

Evidence: [只剩表头](../assets/admin-admins/UX-ADMIN-ACCOUNTS-002.png) · [复现条件及计时](../../reviews/2026-12-27-v045-ui-interaction-audit.md)

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。

## UX-ADMIN-ACCOUNTS-003 · 新建与管理浮层打开后焦点留在背景，Esc 无法退出

Status: Verified
Route: `/admin/accounts`
Reported: 2026-12-27 · REQ-0214 交互排查 · `282c0aefb`

Feedback: 键盘打开「新建账户」，焦点停留在触发器，连续三次 Tab 均在背景。管理抽屉也未主动移入焦点，第一次 Tab 才进入。两个浮层未改动时按 Esc 均未关闭。

Expected: 打开时聚焦浮层内安全控件，Tab 与反向 Tab 限于浮层，未改动时 Esc 可退回原触发器。保留未保存修改和提交中的保护。

Browser Check: 分别从新建、本人行管理打开，核对初始焦点、循环、Esc 和回焦。不提交修改。

Evidence: [新建](../assets/admin-admins/UX-ADMIN-ACCOUNTS-003-create.png) · [管理](../assets/admin-admins/UX-ADMIN-ACCOUNTS-003-manage.png) · [复现条件及计时](../../reviews/2026-12-27-v045-ui-interaction-audit.md)

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。
