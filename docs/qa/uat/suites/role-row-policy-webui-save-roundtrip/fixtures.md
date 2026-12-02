# Fixtures — UAT-SUITE-ROLE-ROW-POLICY-WEBUI-SAVE

| 项 | 要求 |
|---|---|
| 档位 | **scale**（Target-3M／规模基线；含 `uat_role_wide_3k`） |
| WebUI | `http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}` |
| Role | `uat_role_wide_3k`：`permission_model_version: 2`；至少一组 `row_access: scoped` 且 `names.length ≥ 33`（种子默认 200 表共用 `c0=1`） |
| 脏草稿触发 | `lucy-ops` 连接下启用表「全选」或勾选任意未授权表（仅用于触发保存，非根因） |
| 登录 | 管理员会话（demo 已登录态可复用） |
| 浏览器 | 真实前台 Chrome，桌面视口 1920×1080 |

## 计数口径

- 「同行策略组表数」＝同一 `connection`+`schema`+相同行策略键下的 `names` 个数。
- 不把「失效授权」条数计入 scoped 组（失效授权是独立校验）。

## 非夹具

- 不得为「跑通」把 scoped 表数降到 ≤32。
- 不得只用 lean 空库 Role 冒充本套件 PASS。
