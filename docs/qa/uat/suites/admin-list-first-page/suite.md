# UAT-SUITE-ADMIN-LIST-FIRST-PAGE 治理列表第一页打开

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ADMIN-LIST-FIRST-PAGE |
| 文档类型 | Test Report |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| Suite ID | `UAT-SUITE-ADMIN-LIST-FIRST-PAGE` |
| 总账 | REQ-0145 |
| 关联 | [Spec](../../../../specs/lucy-20261201-admin-list-first-page-spec.md) · [Plan](../../../../plans/lucy-20261201-admin-list-first-page-plan.md) |
| 环境 | 本机 Docker **规模档**（至少 500 Agent、1500 Token、200 正式角色、2000 张授权表）。真实前台 Chrome 1920×1080。浏览器耗时与接口耗时分列。ALP-08 含一次已授权 MCP 问数。lean 与腾讯云小数据不能主张通过 |
| 测试台 | [INDEX](../../INDEX.md)。2026-12-01 跑次 PASS |
| 结果 | **PASS**（2026-12-01 规模档实跑 ALP-01–08 全 PASS；verdict PASS，8/8） |

## 判定

- 响应或画面里出现第 51 行，失败。
- 只验接口行数、不在前台确认表格与翻页，不得通过。
- 规模档上搜索不到默认排序第 51 条之后的对象，失败。
- 行权限打开打出第二份全表，或选项接口带出逐表行授予，失败。
- 运维步骤第一页在客户端接受 gzip 或 br 时仍是未压缩正文，失败。
- 直接打开 Agent 页时，名单请求起步晚于该页路由脚本结束，或首屏前同一名单 URL 打了两次，失败。
- 登记不等于执行。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| ALP-01 | SC-01 | 规模档 Agent 第一页 ≤50 行且解码 ≤64KiB。前台表格 ≤50 行，两种耗时分列 |
| ALP-02 | SC-02 | 搜索命中默认排序在第 51 条之后的 Agent，结果页能进入原详情 |
| ALP-03 | SC-03 | Token、角色第一页同样 ≤50 行。页头汇总数仍是筛选后的全集口径 |
| ALP-04 | SC-04 | 行权限一次表清单加一次选项。选项无逐表行授予。表清单 ≤50 行 |
| ALP-05 | SC-05 | 运维步骤历史 ≤50 行，压缩成立，截断原因仍可见 |
| ALP-06 | SC-06 | 直接打开 Agent 页的资源计时：名单请求与路由脚本重叠，且不重复 |
| ALP-07 | SC-07 | 侧栏进入五个页面，第一页请求在点击时已发出或与脚本重叠 |
| ALP-08 | SC-08 | 一次已授权问数成功。五个页面的详情或刷新入口仍可用 |

## 跑次

### 2026-12-01 kscc 规模档实跑（PASS）

- 环境：本机 Docker 规模档 compose-lucy-1（seed 20261123，基线全项 PASS）；真实前台 Chrome 158，1920×1080，headed
- 判定：`scripts/uat/admin-list-first-page.mjs judge` verdict **PASS**，ALP-01–08 全 PASS
- 关键证据：agents 第一页解码 52,790 B、roles 35,605 B（红线 65,536 B）；五页行数均 50；br 压缩成立；ALP-06/07 请求与路由并行且不重复；ALP-08 已授权 MCP 问数成功（lucy-demo-agent-token）
- 证据文件：`inbox/alp-uat/receipts.json`、`inbox/alp-uat/verdict.json`、`inbox/alp-uat/run-evidence.json`
- 收口记录：[closure](../../../../reviews/2026-12-01-req0145-admin-list-first-page-closure.md)
- 失败回路：首轮 7/8（采集口径＋MCP token 失效）修正后 8/8；判定器语义未改
