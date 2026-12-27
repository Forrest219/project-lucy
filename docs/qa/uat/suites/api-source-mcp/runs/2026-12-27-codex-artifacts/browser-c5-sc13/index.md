# REQ-0207 · SC-13 前台与同一 Agent 联合验收

隔离项目 lucy0207gov，候选 `4ae1484091553691f1517444022fc68aa295809b`。前台 Chrome 159.0.8154.113、1920×1080，关闭焦点模拟，Web 55237、MCP 57237、夹具 59237。只使用站点原所有者、专用合成角色与同名 Agent apiuifinal。初始只有 wiki_search，角色仅绑定这一主体。未连接外部模型。

## 最终验收

前台在连接页新建 load_4.daily_net，保存草稿，隔离试查，核对影响，确认发布。发布回执已生效且尚未授权。合成 Agent 在发布前建立唯一 MCP 会话，发布后仍不可见 data_api_run，直调被拒，业务请求增量为零。前台明确选择固定操作、华东、业务日和净销售额，最多 3 天。预览与提交负载中的授权一致，运行确认后读回摘要和资产绑定。

同一会话再次列出工具，发现可用目录、定义与 data_api_run。定义中的唯一范围及两个返回字段符合权限。MCP 请求获授范围内的两个业务日，独立校验两行日期范围内的净额、精确投影、华东口径和来源版本，返回核对版本 api-1。夹具计数差为隔离试查 1、业务请求 1、上游写入 0。仅保存断言和计数，不保存任何上游返回行或凭据。

前台复制源角色到 apiuicopy。真实预览和确认请求均不含 api_sources，接口确认 committed 且 runtimeAck 为真。完整重载后 GET 新角色仍保留 wiki_search，未授予 API，绑定 Agent 数为 0。再次 GET 确认原角色仍有 1 项 API 授权。

## 分项时间

前台时长采用单调时钟，从动作触发到目标状态出现并完成对应断言。同窗管理 API 取 Chrome 的 requestStart 至 responseEnd。独立读回和 MCP 时间包含 JSON 解码。手工录入、截图与等待下一操作的时间不并入前台窗口。每个窗口前后均保持前台可见且失焦次数为 0。

| 步骤 | 前台 ms | 同窗管理 API / ms | 独立 GET / ms | 截图 |
| --- | ---: | --- | --- | --- |
| 打开连接概览 | 841 | GET api-sources 17 | — | [查看](2026-12-27T06-03-34-572Z/01-connection.png) |
| 进入新建操作 | 815 | 无新请求 | — | [查看](2026-12-27T06-03-34-572Z/02-new.png) |
| 保存新草稿 | 57 | POST drafts 20、GET api-sources 8 | api-sources 17 | [查看](2026-12-27T06-03-34-572Z/03-save-draft.png) |
| 隔离试查 | 106 | POST validate 68 | — | [查看](2026-12-27T06-03-34-572Z/04-trial.png) |
| 发布影响预览 | 49 | POST preview 13 | — | [查看](2026-12-27T06-03-34-572Z/05-preview.png) |
| 确认发布 | 514 | POST commit 473、GET api-sources 12 | api-sources 8 | [查看](2026-12-27T06-03-34-572Z/06-publish.png) |
| 进入角色的工具页 | 839 | GET apiuifinal 19、GET api-sources 8、GET context-access 3 | — | [查看](2026-12-27T06-03-34-572Z/07-empty-grant.png) |
| 预览授权 | 122 | PATCH apiuifinal 69 | — | [查看](2026-12-27T06-03-34-572Z/08-grant-preview.png) |
| 保存授权且已生效 | 527 | PATCH apiuifinal 352、GET apiuifinal 23、GET context-access 22 | apiuifinal 15 | [查看](2026-12-27T06-03-34-572Z/09-granted.png) |
| 填写副本标识 | 871 | GET apiuifinal 6、GET context-access 4 | — | [查看](2026-12-27T06-03-34-572Z/10-copy.png) |
| 复制预览 | 66 | POST copy 14 | — | [查看](2026-12-27T06-03-34-572Z/11-copy-preview.png) |
| 提交复制并进入副本 | 243 | POST copy 151、GET apiuicopy 13、GET context-access 12 | — | [查看](2026-12-27T06-03-34-572Z/12-copy-committed.png) |
| 刷新副本 | 431 | GET apiuicopy 7、GET context-access 22 | apiuicopy 7、apiuifinal 6 | [查看](2026-12-27T06-03-34-572Z/13-copy-reload.png) |

| 同一会话 | 调用 | HTTP | 结果 | ms |
| --- | --- | ---: | --- | ---: |
| before | initialize | 200 | 通过 | 31 |
| before | notifications/initialized | 202 | 通过 | 25 |
| before | tools/list | 200 | 通过 | 99 |
| published-not-granted | tools/list | 200 | 通过 | 20 |
| published-not-granted | data_api_run | 200 | 预期拒绝，零业务出站 | 14 |
| same-agent-session | tools/list | 200 | 通过 | 53 |
| same-agent-session | data_catalog_list | 200 | 通过 | 25 |
| same-agent-session | data_schema_get | 200 | 通过 | 27 |
| same-agent-session | data_api_run | 200 | 通过 | 99 |

## 按时间保留的执行记录

- [2026-12-27T06-02-28-934Z · FAIL](2026-12-27T06-02-28-934Z/timings.json) · 脚本错将 fetch Response.status 当作函数，初始会话建立时停止，未改授权。
- [2026-12-27T06-02-51-482Z · FAIL](2026-12-27T06-02-51-482Z/timings.json) · 已发布第一份独占合成草稿 load_3。采证函数只读取 POST 请求体，解析 PATCH 预览时停止，未正式授权。该次试查计数差记录为 0，与下一轮开始前基线不一致，不作为成功计数依据。
- [2026-12-27T06-03-34-572Z · PASS](2026-12-27T06-03-34-572Z/timings.json) · 另用独占草稿 load_4 从头完成全部路径，采用独立 HTTP 连接核对夹具增量。

## 观测边界

最后一次的角色与 API 数据源管理请求全为 HTTP 200。时间线另留 26 次其他页面请求的 HTTP 503，属于拆分测试剖面未放行的品牌、统计、目录重载、内置运维库探测等路由，见候选 webui/server/index.ts 第 1120–1166 和 1204–1246 行。截图遮挡账号、配置差异原文、操作号、摘要等信息，部分折叠区的遮罩延伸到相邻区域。复制前置提示由脚本可见性断言核对，副本状态另有实际提交、刷新和独立读回。

[前台脚本](sc13.mjs)按隔离栈原始夹具就地读取登录及调用身份，预期初始角色已建立、专用连接和副本尚不存在。
