# 夹具与执行边界

- 夹具档：**lean**。复用已有 named volume，不抬到 `scale`／`target-3m`／`target-10k`，不重灌规模数据。
- 使用隔离 Compose 项目名，例如 `lucy-req0320-uat`。启停一律 `docker compose -f deploy/compose/<file>.yml` 并显式项目名。一次性任务 `run --rm`。会话结束 `down` 并保留 named volume。
- 准备两套只读对照：① 已设置合法 `LUCY_PUBLIC_MCP_URL`；② 未设置该变量以观察 fallback。非法地址只在隔离副本验证，不改共享 demo。
- 前台 Chrome 桌面 `1440×900`。默认不做移动窄屏。
- 记录候选 Git SHA、镜像 ID、容器端口、页面与主机文件一致性、浏览器墙钟与 API 耗时。默认本机入口以当次映射为准，常见为 WebUI `http://127.0.0.1:55176`、MCP `http://127.0.0.1:57881/mcp`。
- 不读取、不输出真实 Token、数据库口令或登录密码。配置片段只允许占位符。
- MIP：免独立专项。本套件不主张问数暖态性能。
