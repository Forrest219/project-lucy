# REQ-0119 自助帮助浏览器验证

- 路由 `/help`，打开 `/help?section=mcp-python-java-integration`。
- 视口 1440×900，前台 Chrome 158.0.8127.89，隔离 Docker demo。
- E1：通过。§4.6 完整指引链接在导航后 341 ms 可见，手册 API 为 16 ms。
- E2：通过。运维锚点可见，实际下载了 Python、Java 和两份 JSON 文件。
- E3：通过。点击完整指引后 2083 ms 显示 HTML 标题，样式已加载。
- E4：通过。代码、业务参数、分片参数和运维说明各有明确名称。点击运维链接后 146 ms 到达开通与排错段落。

[UAT 跑次与下载代码实跑](../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-self-service.md)
