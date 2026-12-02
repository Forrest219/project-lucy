# UAT-SUITE-ADMIN-LIST-FIRST-PAGE 跑次 — 2026-12-01 规模档

本记录摘录 2026-12-01 23:39（Asia/Shanghai）的既有回执 `inbox/alp-uat/receipts.json`、`run-evidence.json` 和 `verdict.json`。本机 Docker 规模档，seed 20261123，基线全项通过。Chrome 158.0.8127.37 前台，1920×1080。[功能合同收口记录](../../../../reviews/2026-12-01-req0145-admin-list-first-page-closure.md)

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 858.5 ms | 146.1 ms |

上表来自角色列表回执 `receipts.roles.browserReadyMs` 与 `receipts.roles.apiDurationMs`，API 值四舍五入到 0.1 ms。其他已有样本如下。

| 页面 | 浏览器就绪 | 列表 API | 首页行数 |
|---|---:|---:|---:|
| Agent 名册 | 18,333.2 ms | 16,063 ms | 50 |
| 凭据 | 1,663.7 ms | 657.5 ms | 50 |
| 角色 | 858.5 ms | 146.1 ms | 50 |
| 运维步骤 | 910.8 ms | 29.7 ms | 50 |

原判定器 `scripts/uat/admin-list-first-page.mjs judge` 记录 ALP-01–08 全部 **PASS**。Agent 名册和角色列表分别解码 52,790 B 和 35,605 B。授权 MCP 问数成功，详情与刷新入口可用。
