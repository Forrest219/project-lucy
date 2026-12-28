# REQ-0320 公开 MCP 接入首页（`/start`）UAT 报告

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0320 公开 MCP 接入首页（`/start`）UAT 报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | KSXC |
| 委托人 | Zhang Xingchen |
| 基于材料 | 候选提交 `7a3691e675f5bee19ce1031d91cc2d3c77f8018a`（PR #284 合并提交）；本跑次 13 项主检查与 4 项对照检查；[主结果](evidence-main.json) · [对照结果](evidence-variants.json) |
| 适用范围 | REQ-0320 v0.2 功能合同收口与 S5 推进；不构成上线、发布或客户环境取证 |
| 输出位置 | `docs/qa/uat/suites/req0320-public-mcp-start-intro/runs/2026-12-28-7a3691e67/report.md` |

**PASS**。在候选 `7a3691e675f5bee19ce1031d91cc2d3c77f8018a` 上完成 `ST-R0`、`ST-01`–`ST-10` 的真实前台 Chrome 与公开 API／纯 MCP 对照，全部通过；另在隔离的 fallback 与 invalid 栈验证 `ST-05`，在 open 模式对照栈验证 `HC-12` 页面上报与 `HC-11` 开放模式帮助按钮。

## 栈与环境

- 候选：Git `7a3691e675f5bee19ce1031d91cc2d3c77f8018a`（PR #284 合并提交），镜像 `project-lucy:req0326-s5`，镜像 ID `sha256:ab9eb90ea21729dfb74f27850f7256b6da294cc0bce7f11f77ecac6c1794b51e`，`linux/arm64`，`preview`。
- 主栈：隔离 Docker Compose `lean` 项目 `lucy-req0326-s5`，新卷；WebUI `127.0.0.1:55276`，MCP `127.0.0.1:57981/mcp`，MySQL `127.0.0.1:53406`。`LUCY_PUBLIC_MCP_URL=http://127.0.0.1:57981/mcp`。
- ST-05 对照栈：`lucy-req0320-fallback`（WebUI `55277`，MCP `57982`，`LUCY_PUBLIC_MCP_URL=""`，`development` + `LUCY_WEBUI_AUTH=off`）与 `lucy-req0320-invalid`（WebUI `55278`，MCP `57983`，`LUCY_PUBLIC_MCP_URL=ftp://invalid.example/mcp`）。两栈均使用同一镜像、独立卷，不修改主栈夹具。
- 浏览器：真实前台 Chrome `159.0.8154.113`，主视口 `1440×900`；补验 `1280×800`。MIP `exempt`（只新增公开首页与只读 Advertise 展示，不改问询执行路径）。

## 计时证据

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 107 ms | 4.9 ms |
| 1280 首页 | 前台 | 81 ms | 3.5 ms |

注：`WebUI 证据` 为 1440×900 下 `/start` 从导航至页面可操作；同次接入数据就绪 110 ms。API 列为同窗 `GET /api/public/start` 资源计时。`ST-R0` 对照为 `/help` 90 ms、`/login` 66 ms、纯 MCP 合法 `data_query_run` 330 ms。原始结果见 [evidence-main.json](evidence-main.json) 与 [evidence-variants.json](evidence-variants.json)。

## 用例结果

| 用例 | 结果 | 证据摘要 |
|---|---|---|
| ST-R0 | 通过 | `/help`（90 ms）、`/login`（66 ms）与既有纯 MCP Bearer 问数（330 ms）均可用；不要求先打开 `/start`。 |
| ST-01 | 通过 | 无会话 Chrome 打开 `/start`，不跳登录；`hero`、`prepare`、`capabilities`、`boundaries`、`scenarios`、`security`、`connect`、`docs` 八段可见；页面 107 ms、API 4.9 ms。截图：[1440x900-start.png](1440x900-start.png)。 |
| ST-02 | 通过 | 匿名 `GET /api/public/start` 200，仅返回白名单 `brand` 5 字段与 `mcp` 6 字段；无真实 Token、项目根、连接清单或 `/api/project` 字段；`POST` 返回 405 且只允许 `GET/HEAD`。 |
| ST-03 | 通过 | API、页面地址与默认片段均为 `http://127.0.0.1:57981/mcp`，接收自服务端 `resolveMcpEndpoint()`，不使用浏览器地址栏推断。 |
| ST-04 | 通过 | JSON 与 Codex TOML 片段均含现行地址与 `<LUCY_AGENT_TOKEN>`，无真实 Token；复制成功后显示「已复制配置」；阻塞剪贴板时显示 `复制失败` 错误且不出现已复制反馈。 |
| ST-05 | 通过 | fallback 栈 API 返回 `status=fallback`、回环回退地址，页面标明「本地开发回退」与生产接入未完成提示；invalid 栈 API 返回 `status=invalid`、`url=null`，页面标明「地址不可用」、隐藏配置片段并禁用复制。截图：[start-fallback.png](start-fallback.png)、[start-invalid.png](start-invalid.png)。 |
| ST-06 | 通过 | 阻断 `GET /api/public/start` 时静态八段仍可读，接入区显示原因与重试；取消阻断后点击重试恢复「已配置」；全程无 `/api/project` 请求。 |
| ST-07 | 通过 | 匿名点击深入阅读的四条入口：`/help?section=mcp-technical-faq`、`/help?section=available-tools`、`/help/mcp-integration?section=mcp-python-java-integration` 与 `/api/help/llms.txt` 均可达，无登录回跳。 |
| ST-08 | 通过 | 登录页保留「查看系统手册」（`/help?section=admin-break-glass`，新标签）并新增「接入首页」入口；`/help` 顶栏含 `help-start-link` 指向 `/start`；管理侧栏无 `/start` 入口。 |
| ST-09 | 通过 | 能力区含现行规范名 `data_catalog_list`、`data_schema_get`、`data_query_run`、`data_query_explain`，并写明实际可用项以当次授权与 `tools/list` 为准；工具名、MCP、URL、占位符均有 `translate="no"` / `notranslate` 防御。 |
| ST-10 | 通过 | 已登录 owner 可读 `/start`（无管理侧栏、无真实 Token 泄漏）；`/admin/tokens` 正常加载；通过 `/api/admin/agents/demo_agent/tokens` 签发临时 Token 后纯 MCP 查询成功并已撤销；owner bootstrap 后匿名 `/start` 仍公开。 |
| E1–E7 | 通过 | 按 Spec 元素映射：E1/ST-01、E2 延迟 API（页面保持八段并显示读取中）、E3/ST-06 与 invalid、E4/E6/ST-03–04、E5/ST-05、E7/ST-03/09 均覆盖。 |

## 边界与清场

- 本报告证明当前候选的功能合同；不证明客户环境、外部客户端全版本、MIP 问询性能或正式发布。
- 运行后执行三个隔离项目的 `docker compose down`，保留命名卷；不触碰共享 demo 或客户配置。
