# REQ-0397 改前对照

[套件](../suite.md) · [用例](../cases.md) · [夹具及独立真值](../fixtures.md)

**SC-02 改前 FAIL**。本轮仅用于复现，不代表开发候选的验收裁决。SC-01 正反对照成立，主动重查和失效阻断等新增能力未在改前运行。

- 主干 `551a4ee47155c247b8294913ec86c2c19721bc7a`，与 S2 文档提交 `61997d7e8` 的非文档差异为零。复用本机 `project-lucy:amev0400-base`，容器实测镜像 `sha256:edcc92d22ae6f67ca2f158597178ababceb39158d47ef636fba4901cc64adab8`，构建身份 `0.46.0 preview`、`gitDirty=false`。外接盘解包因 AppleDouble 元数据构建失败，另一次冷构建停于 npm 镜像切换，均未作为证据来源。
- 独立 Docker Compose 项目 `lucy-req0397-base`，`lean`，实测 `NanoCpus=2000000000`、`Memory=4294967296`。Owner 登录后分别为 API 与浏览器重置专属夹具。
- API 与真实前台 Chrome 均复现同一结果。24h 的 `data_query_run` 排行 105，实际三页并集及过滤 CSV 均为 107，缺失 0、重复 0、额外两行分别为 `397115`（生成排行后在原 until 同毫秒追加的高 ID 行）和 `397109`（有 eval_mark 的探针）。两次下钻均无独立鉴权失败行，默认调用流水仍显示同号调用和单列的独立失败 397105，点击失败未打开调用。API 对照组 `data_schema_get` 对应 397114、397113，`fixture397_unknown` 对应 397111，列表及 CSV 均逐条一致。
- 浏览器窗口 `2026-12-31T11:00:00.000Z` 至 `2027-01-01T10:54:36.149Z`。Chrome 1440×900，逐步从操作开始计至可见结果或下载触发。API 采用对应请求的 requestStart 到 responseEnd。各步页面可见且有焦点，HTTP 200，每页 Trace 响应包含 traceRead，未发生 pageerror。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---:|---:|
| WebUI 证据 | 前台 | 614.1 ms | 289.3 ms |
| WebUI 证据 | 前台 | 275.8 ms | 53.3 ms |

| 步骤 | 浏览器耗时 | API 耗时 |
|---|---:|---:|
| 调用监控排行 | 614.1 ms | 289.3 ms |
| 访问日志首屏 | 275.8 ms | 53.3 ms |
| 第二页 | 135.9 ms | 20.5 ms |
| 第三页 | 155.5 ms | 39.3 ms |
| 当前筛选导出 | 83.4 ms | 28.9 ms |
| 默认调用流水 | 121.0 ms | 29.3 ms |

本机临时取证目录 `inbox/req0397-uat/base-ui-1798800872922`，排行及首屏截图 SHA-256 分别为 `cefd110894c8298ebe81302dbc016f620f8e8694973de562bad5aae4a356c82b`、`b09957fdb32892215032fc0073219453925cdbbd55dfbbfbcea53aad71f12794`。

已执行 `docker compose -p lucy-req0397-base -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml down`，核实项目零残余容器，保留具名卷。
