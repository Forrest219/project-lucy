# UAT 跑次 — ETL 启用表范围三态（补证）

| 元数据 | 内容 |
|---|---|
| 文档名称 | P1-80／REQ-030-101 前台三态补证跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent（浏览器操作由 browser-use 子代理执行） |
| 委托人 | xingchen |
| 基于材料 | [suite.md](../suite.md)、[cases.md](../cases.md)；前次跑次 [2026-11-23-cursor-p180-load-state](2026-11-23-cursor-p180-load-state.md)（补其缺失的 API 耗时与零请求证据） |
| 适用范围 | 测试台本套件结果；**≠** 功能合同收口重开；**≠** 可上线；**≠** scale |
| 输出位置 | `docs/qa/uat/suites/enabled-tables-load-state/runs/2026-12-07-cursor-etl-supp.md` |

## 环境

| 项 | 值 |
|---|---|
| 档位 | **lean** |
| WebUI | http://127.0.0.1:55176（`compose-lucy-1` healthy） |
| 候选 | 镜像 `sha256:3962a78e2195…`；`/api/health`：`gitSha=aa368ae0e2201c99366eb81c036748659aef607b`、`gitDirty=true`、`lucyVersion=0.40.0` |
| 登录 | 管理员（凭据不入库） |
| 浏览器 | 真实前台 Chrome，1920×1080 |
| 注入方式 | 页内改写 `window.fetch`，**仅**拦截 `GET /api/connections/<id>/tables`：`pending`＝永不 resolve；`error`＝HTTP 500 `{ok:false,error:{code:"INJECTED"}}`；`empty`＝HTTP 200 `{ok:true,data:{tables:[],physicalNames:{}}}`。每次命中写入 `window.__etlLog`。因 React Query 缓存会遮住 SPA 回访的重取，每个模式均为「硬加载 `/connections` → 注入并设置模式 → 真实点击侧栏『启用表范围』」 |
| 写入 | **无**：未点「移出无效启用」，未点「刷新本地目录」，未保存启用表，未改磁盘 Manifest |

## 判定

| 用例 | 结果 | 要点 |
|---|---|---|
| UAT-ETL-R0 | **与期望有偏差（见发现 F1）** | health ok、可登录；但健康基线含 4 行「无效启用 / 本地无 Manifest」，不满足「无无效启用」 |
| UAT-ETL-01 pending | **PASS** | 「正在读取表清单…」；无「缺少 Manifest」「无效启用」；无移出按钮 |
| UAT-ETL-02 error | **PASS** | 「表清单读取失败，请重试。」＋「重试」；无假阳性；无移出按钮 |
| UAT-ETL-03 empty | **PASS** | 注入 `tables:[]` 后出现「缺少 Manifest」与 24 行「无效启用」，移出按钮可见（**未点**） |
| UAT-ETL-04 恢复 | **PASS（对照实际基线）** | 硬加载后恢复为解除注入前的同一基线（见 F1），非 R0 理想基线 |
| UAT-ETL-05 术语 | **PASS** | pending／error 两态主区无「加载中／同步中」，也未用「缺少 Manifest」冒充 |

**套件判定：PASS WITH FINDINGS**（F1：环境基线含 4 条陈旧启用项，其余用例全绿）。不是严格 PASS。

## 发现

| ID | 发现 | 归属 | 处置 |
|---|---|---|---|
| F1 | R0 基线不是「无无效启用」：启用表范围页「已选 20/20 张表」且有 4 行「无效启用 / 本地无 Manifest」。连接概览上 dataforai 显示启用 12、发现 8。4 条陈旧项为 `dataforai.uat_fresh_day_sales_cutoff`、`dataforai.uat_fresh_day_sales_snapshot`、`dataforai.uat_fresh_hour_sales_cutoff`、`dataforai.uat_fresh_hour_sales_snapshot`（其他 UAT 套件遗留的夹具启用项）。2026-11-23 跑次的 R0 为 15/15、无无效启用 | 环境夹具，**不是**本套件所验功能的缺陷 | 未点「移出无效启用」（会改动其他套件夹具，且用例禁止）。需要严格 PASS 时，须先由委托人决定是否清理这 4 条再复跑 R0／04 |

## 证据表（浏览器耗时与 API 耗时分列）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| R0 硬加载 `/connections/enabled-tables` | 前台 | ttfb 8 ms／DOMContentLoaded 20 ms／load 20 ms／FCP 44 ms；LCP 未取到 | demo-mysql `/tables` 13 ms；lucy-ops `/tables` 31 ms；`connections` 41 ms；`sources` 41 ms |
| ETL-01 pending：点击「启用表范围」→「正在读取表清单…」 | 前台 | 85 ms | `/tables` 被注入拦截，**未发真实网络请求**（注入日志命中，耗时 0） |
| ETL-02 error：点击→pending 文案 | 前台 | 19 ms | `/tables` 被注入拦截（每个连接 4 次：点击后 +16／+1017／+3019／+7021 ms，即 1 次加 3 次退避重试） |
| ETL-02 error：点击→「表清单读取失败，请重试。」 | 前台 | 7022 ms（含 3 次退避重试，属产品设计的重试窗口） | 同上，注入返回 500，无真实请求 |
| ETL-03 empty：点击→「缺少 Manifest」「无效启用」 | 前台 | 25 ms | `/tables` 被注入拦截，无真实请求 |
| ETL-04 恢复：硬加载 | 前台 | ttfb 11 ms／DOMContentLoaded 24 ms／load 24 ms／FCP 48 ms；LCP 未取到 | demo-mysql `/tables` 29 ms；lucy-ops `/tables` 58 ms（真实请求） |

可见原文：
- pending：「连接 demo-mysql：正在读取表清单…」「连接 lucy-ops：正在读取表清单…」；「已选 0/0 张表」。
- error：「连接 demo-mysql：表清单读取失败，请重试。重试」（lucy-ops 相同），两个「重试」按钮可用。
- empty：「2 个 Schema 缺少 Manifest，暂不可配置表范围。」「去连接概览上传 Manifest ↗」；24 行「无效启用」。
- 恢复后：「已选 20/20 张表」，同样 4 行「无效启用」，无「缺少 Manifest」。

## 偏差与限制（如实披露）

- **逐条 HTTP status** 在各注入场景的取证时未记录；注入场景下 `/tables` 无真实网络请求，该列写「被注入拦截」。仅 ETL-04 硬加载为真实请求。
- **作废的测量**：R0 助手是在页面渲染后才装上的，其 notSeen 作废，改用 `innerText` 探针判断；SPA 往返的 pending 测量因 React Query 缓存使 `isPending=false` 而作废；SPA 往返恢复（11 ms，仍显示注入的空表结果）作废，恢复以硬加载为准。
- **ETL-02 的 7022 ms** 是产品对读取失败的退避重试窗口，不是渲染慢。
- **连接概览**「连通健康」显示 1124 ms 为页面自动连通性探测，不是本套件操作，其 API 明细未记录。
- LCP 未取到；缓存会使重复进入偏低，本表不代表冷启动耗时。
- 本跑次不重开 P1-80／REQ-030-101 功能合同；不是 scale 证据；不代表可上线。
