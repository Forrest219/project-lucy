# 用例

| ID | 操作与期望 | Spec |
|---|---|---|
| ST-R0 | 隔离 Docker `lean` 候选就绪后，先核 `/help`、`/login`、既有纯 MCP Bearer 问数仍可用；记录对照墙钟。本条不得把原主路径改成必须先打开 `/start` | SC-10／SC-12 |
| ST-01 | 无会话前台 Chrome `1440×900` 打开 `/start`，确认不跳转登录；首屏、准备、能力、边界、场景、安全、接入、深入阅读均可见。记录导航至主内容可见的浏览器时间，并与 `GET /api/public/start` 耗时分列 | SC-01／SC-02 |
| ST-02 | 未带 Cookie 直调 `GET /api/public/start`，HTTP 200；响应含品牌与 MCP 状态，不含 Token、项目根、连接清单或 `/api/project` 字段。`POST` 同路径不得变成公开写入口 | SC-03／SC-04 |
| ST-03 | 在已配置 `LUCY_PUBLIC_MCP_URL` 的候选上，页面展示的地址与公开接口、`resolveMcpEndpoint()` 一致；禁止用浏览器地址栏推导 | SC-05 |
| ST-04 | 复制 JSON 与 Codex TOML 片段，内容含当前 Advertise 地址与 `<LUCY_AGENT_TOKEN>`，不含任何真实 Token。复制成功后才出现已复制反馈 | SC-06 |
| ST-05 | 未配置公开 MCP 地址时，页面标明 fallback，不把本机回环地址写成对外接入完成。地址非法时不提供可复制 URL，并给出可读原因 | SC-07 |
| ST-06 | 人为让公开接口失败后，静态介绍仍可读，接入区给出原因与重试；重试成功后地址恢复。页面不得改从 `/api/project` 取数 | SC-08 |
| ST-07 | 免登录点击深入阅读：`/help?section=mcp-technical-faq`、`/help?section=available-tools`、`/help/mcp-integration?section=mcp-python-java-integration`、`/api/help/llms.txt` 均可到达 | SC-09 |
| ST-08 | 登录页可进入 `/start` 且原「查看系统手册」仍在；`/help` 页头或等价位置可进入 `/start`。管理端侧栏无新增项 | SC-10／SC-11 |
| ST-09 | 页面能力名使用现行规范名（至少 `data_catalog_list`、`data_schema_get`、`data_query_run`、`data_query_explain`），并写明实际可用项以当次授权为准。`MCP`、工具名、URL、占位符带翻译防御 | SC-02／SC-06 |
| ST-10 | 已登录管理员打开 `/start` 仍可读，且不因此获得真实 Token。对照改造前后 `/admin/tokens` 签发与纯 MCP 调用，行为不变 | SC-10／SC-12 |

写操作、Token 签发、MCP 查询语义与问数性能不在本套件主张范围内。页面结论必须来自 ST-01、ST-04、ST-07、ST-08 的真实前台证据。
