# REQ-0207 · E7 跨刷新续提交互

隔离项目 lucy0207gov，C5 `4ae1484091553691f1517444022fc68aa295809b`，Web 端口 55237。使用拆分栈原所有者合成账号和仅为本次验证预留的未授权草稿。关闭浏览器焦点模拟，操作期间不切换标签。未提供模拟响应，未重放上游业务请求。证据隐藏账号和操作号，只保留操作号摘要以核对一致性。

前台 Chrome 1920×1080 使用单调时钟测量动作开始至目标状态出现并核对。API 耗时来自同窗浏览器请求的 requestStart 至 responseEnd。独立 GET 耗时包含 JSON 解码。暂停和恢复的等待窗口不并入界面计时。以下数据只用于检查功能。

## 运行记录

### 2026-12-27T05-47-26-062Z · PASS

Chrome 159.0.8154.113 · [请求与焦点记录](2026-12-27T05-47-26-062Z/timings.json)

原页面发布后显示运行待确认。完整重载后先查看进度，按原号恢复同一预览，确认原变更为发布。发送端恢复后单独读取回执仍为待处理，用户明确继续后同一操作生效。原提交与恢复提交共用预览和幂等键，资产版本仅增加一次。

| 步骤 | 前台 ms | 同窗管理 API / ms | 截图 |
| --- | ---: | --- | --- |
| 01-connection | 1059 | GET api-sources 200 / 180 | [查看](2026-12-27T05-47-26-062Z/01-connection.png) |
| 02-open | 858 | 无新请求 | [查看](2026-12-27T05-47-26-062Z/02-open.png) |
| 03-trial | 383 | POST validate 200 / 248 | [查看](2026-12-27T05-47-26-062Z/03-trial.png) |
| 04-preview | 85 | POST preview 200 / 38 | [查看](2026-12-27T05-47-26-062Z/04-preview.png) |
| 05-pending | 2238 | POST commit 200 / 2032、GET api-sources 200 / 108 | [查看](2026-12-27T05-47-26-062Z/05-pending.png) |
| 06-reload | 3170 | GET api-sources 200 / 590 | [查看](2026-12-27T05-47-26-062Z/06-reload.png) |
| 07-reopen | 857 | 无新请求 | [查看](2026-12-27T05-47-26-062Z/07-reopen.png) |
| 08-read-status | 174 | GET [id] 200 / 125、GET api-sources 200 / 38 | [查看](2026-12-27T05-47-26-062Z/08-read-status.png) |
| 09-resume | 2467 | POST commit 200 / 2392、GET api-sources 200 / 134 | [查看](2026-12-27T05-47-26-062Z/09-resume.png) |

| 回执位置 | 状态 | 操作号摘要 | 操作版本 |
| --- | --- | --- | --- |
| initial-commit | pending | f45f30888d168c9c | — |
| read-after-refresh | pending | f45f30888d168c9c | — |
| sender-restored | pending | f45f30888d168c9c | — |
| resume-same-operation | active | f45f30888d168c9c | 1 |
| final-read | active | f45f30888d168c9c | 1 |

独立读取 · login api-sources 229 ms、RELOAD_WAIT [id] 85 ms、09-resume [id] 167 ms、09-resume [id] 458 ms

## 观测边界

该场景首次执行即通过，无失败重试。完整时间线仍保留页面其他接口的 45 次 HTTP 503，包含品牌、页面统计、目录重载、内置运维库探测等。其中 27 次发生在脚本收到暂停信号之前。此类请求不在拆分测试剖面的允许路由内，见 C5 webui/server/index.ts 1120–1166 及 1204–1246 行。API 数据源管理请求均返回 200。此处通过仅证明 E7 发布恢复分支。

截图截取目标状态出现的时刻，个别页脚仍在完成列表刷新。08 已出现继续原提交入口，09 经用户点击该入口后显示已生效。等待区间的人工信号记录在 events，底层发送端时间以独立运行日志为准。
