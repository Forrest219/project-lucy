# REQ-0207 · UAT-API-13 前台观测

隔离 Compose 主端口 55207。04 时段候选 15035f4d3，05 时段数据库复验及拆分端口 55237 的恢复观测均使用候选 8bfab388d。前台 Chrome 159.0.8154.113 使用真实 Owner 与 Operator 会话。默认视口 1920×1080，另查 1440×900 和 1280×800。未将此观测外推为整套 UAT 通过。

每项 ui_ms 表示导航或动作开始到指定内容可见且满足断言的时长。同窗 API 记录浏览器请求开始到响应结束的分项耗时，独立管理重放见 browser.json 的 replay。未发请求仅指该采样窗没有触发新 API，等待上一窗口请求返回的动作须与上个窗口成对读。E3、E12、E16 暂留真实请求以验证加载、预览和展示待刷新，均未伪造响应，也未把延迟窗口当作性能基线。

首轮 TLS 证书名称重复导致试查被拒。重签后用同一草稿重试，发布及真实 Agent 查询通过。旧库 apiui_db 已写入，但创建接口返回 503，页面显示运行重载未就绪。该失败单独保留。换代修复后首次复查连接可达，执行状态 unknown，也保留为失败。C4 新建 apiui_db2 的页面耗时 2832 ms，管理 POST 接口耗时 2730 ms，创建回执同时确认了策略和执行层。其后分别从两个新会话读取新旧连接，均可连通且运行状态为 ok。失焦验证前两轮受焦点模拟影响，禁用焦点模拟后后台状态可核对。低权第一轮截图保护将未填密码框识别为凭据，修正判据后通过。

授权保存返回 committed 且 runtimeAck 为真。E16 服务端确认后保留展示刷新请求，观测展示待刷新和刷新后范围。拆分实例首次 E16 观测在真实响应 committed 后故意断开响应。角色正式写入 1 次，PATCH 261 ms，页面 344 ms 显示原操作号和待核对状态。放行状态读取后 61 ms 收到同号确认，独立 GET 回执 5 ms。该次服务端 runtimeAck 为真。第二轮在真实 WAL 提交后暂停代理 6.5 秒，未拦截请求或响应。PATCH 3179 ms，页面 3250 ms 显示已保存待确认，策略版本 79，runtimeAck 为假。原操作号经过 5 次读取后 5346 ms 恢复，版本仍为 79，runtimeAck 为真，复查限制缩为两天。暂停期间额外产生 2 次 /api/branding 503，保留在原始时间线，未阻塞授权读回。停用和撤权只做到预览与取消，使用独立确认框，未破坏后续用例所需的资产和角色。

## 执行序列

| UTC | 身份 | 动作族 | 结果 | 记录 |
| --- | --- | --- | --- | --- |
| 2026-12-27T04:54:04.445Z | owner | empty | PASS | [原始计时](2026-12-27T04-54-04-440Z-empty/browser.json) |
| 2026-12-27T04:54:24.197Z | owner | publish | FAIL · E08-trial TimeoutError | [原始计时](2026-12-27T04-54-24-193Z-publish/browser.json) · [截图](2026-12-27T04-54-24-193Z-publish/failure.png) |
| 2026-12-27T04:55:02.144Z | owner | publish | PASS | [原始计时](2026-12-27T04-55-02-144Z-publish/browser.json) |
| 2026-12-27T04:55:13.044Z | owner | grant | PASS | [原始计时](2026-12-27T04-55-13-043Z-grant/browser.json) |
| 2026-12-27T04:56:04.396Z | owner | db | FAIL · E01-db-created TimeoutError | [原始计时](2026-12-27T04-56-04-395Z-db/browser.json) · [截图](2026-12-27T04-56-04-395Z-db/failure.png) |
| 2026-12-27T04:57:20.637Z | owner | inspect | FAIL · E15-refreshed TimeoutError | [原始计时](2026-12-27T04-57-20-636Z-inspect/browser.json) · [截图](2026-12-27T04-57-20-636Z-inspect/failure.png) |
| 2026-12-27T04:57:48.911Z | owner | inspect | FAIL · E15-refreshed did-not-leave-tab | [原始计时](2026-12-27T04-57-48-911Z-inspect/browser.json) · [截图](2026-12-27T04-57-48-911Z-inspect/failure.png) |
| 2026-12-27T04:58:03.446Z | owner | inspect | PASS | [原始计时](2026-12-27T04-58-03-446Z-inspect/browser.json) |
| 2026-12-27T04:58:16.155Z | owner | desktop | PASS | [原始计时](2026-12-27T04-58-16-154Z-desktop/browser.json) |
| 2026-12-27T04:58:25.960Z | operator | ops | FAIL · operator-new credentials-visible | [原始计时](2026-12-27T04-58-25-960Z-ops/browser.json) |
| 2026-12-27T04:58:36.541Z | operator | ops | PASS | [原始计时](2026-12-27T04-58-36-540Z-ops/browser.json) |
| 2026-12-27T05:11:42.658Z | owner | dbcheck | FAIL · E01-db-health execution-not-ready | [原始计时](2026-12-27T05-11-42-658Z-dbcheck/browser.json) · [截图](2026-12-27T05-11-42-658Z-dbcheck/failure.png) |
| 2026-12-27T05:11:53.358Z | owner | db | PASS | [原始计时](2026-12-27T05-11-53-357Z-db/browser.json) |
| 2026-12-27T05:12:04.296Z | owner | dbcheck | PASS | [原始计时](2026-12-27T05-12-04-295Z-dbcheck/browser.json) |
| 2026-12-27T05:12:15.758Z | owner | dbcheck | PASS | [原始计时](2026-12-27T05-12-15-757Z-dbcheck/browser.json) |
| 2026-12-27T05:12:58.194Z | owner | recover | PASS | [原始计时](2026-12-27T05-12-58-194Z-recover/browser.json) |
| 2026-12-27T05:15:11.324Z | owner | pending | PASS | [原始计时](2026-12-27T05-15-11-324Z-pending/browser.json) |

## 逐项观测

| 元素 | 视口 | 页面与动作 | 前台 | 体感 | 同窗 API 毫秒 | 截图 |
| --- | --- | --- | --- | --- | --- | --- |
| E2 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 307 ms | GET api-sources 25 | [E02-no-sources](2026-12-27T04-54-04-440Z-empty/E02-no-sources.png) |
| E11 | 1920×1080 | /admin/roles/apiuitest 导航至关键内容可见 | 前台 | 244 ms | GET apiuitest 34、GET connections 4、GET api-sources 6 | [E11-no-grants](2026-12-27T04-54-04-440Z-empty/E11-no-grants.png) |
| 导航 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 248 ms | GET api-sources 69 | [connections-ready](2026-12-27T04-54-24-193Z-publish/connections-ready.png) |
| E1 | 1920×1080 | /connections 从数据库默认入口切换至 API 数据源，核对手工和导入操作 | 前台 | 848 ms | POST page-view 7 | [E01-entry](2026-12-27T04-54-24-193Z-publish/E01-entry.png) |
| E3 | 1920×1080 | /connections 仅延迟首个真实上传请求，核对解析中的重复提交保护 | 前台 | 17 ms | POST import 75 | [E03-busy](2026-12-27T04-54-24-193Z-publish/E03-busy.png) |
| E7 | 1920×1080 | /connections 放行真实请求，确认未导入项及原因 | 前台 | 27 ms | 未发请求 | [E07-partial](2026-12-27T04-54-24-193Z-publish/E07-partial.png) |
| E4 | 1920×1080 | /connections 拒绝不合规路径，保留输入并可定位修正 | 前台 | 82 ms | POST drafts 27 | [E04-invalid-path](2026-12-27T04-54-24-193Z-publish/E04-invalid-path.png) |
| E8 | 1920×1080 | /connections 更正路径并仅保存草稿 | 前台 | 109 ms | POST drafts 31、GET api-sources 13 | [E08-draft](2026-12-27T04-54-24-193Z-publish/E08-draft.png) |
| E8 | 1920×1080 | /connections 离线校验不生成试查证明 | 前台 | 107 ms | POST validate 29 | [E08-offline](2026-12-27T04-54-24-193Z-publish/E08-offline.png) |
| 导航 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 440 ms | GET api-sources 66 | [connections-ready](2026-12-27T04-55-02-144Z-publish/connections-ready.png) |
| E8 | 1920×1080 | /connections 离线校验不生成试查证明 | 前台 | 108 ms | POST validate 53 | [E08-offline](2026-12-27T04-55-02-144Z-publish/E08-offline.png) |
| E8 | 1920×1080 | /connections 取得本次发布的隔离试查证明 | 前台 | 305 ms | POST validate 264 | [E08-trial](2026-12-27T04-55-02-144Z-publish/E08-trial.png) |
| E9 | 1920×1080 | /connections 核对只读依据、版本、字段、参数来源和受影响主体 | 前台 | 116 ms | POST preview 71 | [E09-impact](2026-12-27T04-55-02-144Z-publish/E09-impact.png) |
| E8 | 1920×1080 | /connections 明确确认并显示真实操作号 | 前台 | 1324 ms | POST commit 866、GET api-sources 17 | [E08-commit](2026-12-27T04-55-02-144Z-publish/E08-commit.png) |
| E6,E7 | 1920×1080 | /connections 按操作号核对运行生效与待授权，确认角色入口 | 前台 | 35 ms | 未发请求 | [E06-receipt](2026-12-27T04-55-02-144Z-publish/E06-receipt.png) |
| E10 | 1920×1080 | /admin/roles/apiuitest 导航至关键内容可见 | 前台 | 240 ms | GET apiuitest 35、GET connections 5、GET api-sources 24 | [E10-available](2026-12-27T04-55-13-043Z-grant/E10-available.png) |
| E13 | 1920×1080 | /admin/roles/apiuitest 拒绝超过合同的日期范围，显示可收窄范围 | 前台 | 9 ms | 未发请求 | [E13-domain](2026-12-27T04-55-13-043Z-grant/E13-domain.png) |
| E14 | 1920×1080 | /admin/roles/apiuitest 筛选未命中保留选择 | 前台 | 5 ms | 未发请求 | [E14-filter](2026-12-27T04-55-13-043Z-grant/E14-filter.png) |
| E14 | 1920×1080 | /admin/roles/apiuitest 清空条件后已选择的范围和参数仍在 | 前台 | 40 ms | 未发请求 | [E14-clear](2026-12-27T04-55-13-043Z-grant/E14-clear.png) |
| E12 | 1920×1080 | /admin/roles/apiuitest 仅延迟预览请求，保留选择，阻止重复提交 | 前台 | 62 ms | PATCH apiuitest 158 | [E12-checking](2026-12-27T04-55-13-043Z-grant/E12-checking.png) |
| E17,E18 | 1920×1080 | /admin/roles/apiuitest 放行预览，核对模式、版本、有效范围、受影响主体和约束 | 前台 | 127 ms | 未发请求 | [E18-preview](2026-12-27T04-55-13-043Z-grant/E18-preview.png) |
| E16 | 1920×1080 | /admin/roles/apiuitest 提交后延迟状态读取，按真实回执区分运行待确认和展示待刷新 | 前台 | 334 ms | PATCH apiuitest 267、GET apiuitest 141、GET apiuitest 22 | [E16-confirmation](2026-12-27T04-55-13-043Z-grant/E16-confirmation.png) |
| E15 | 1920×1080 | /admin/roles/apiuitest 状态同步完成后核对授权和运行回执 | 前台 | 96 ms | 未发请求 | [E15-active](2026-12-27T04-55-13-043Z-grant/E15-active.png) |
| 导航 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 238 ms | GET api-sources 86 | [connections-sqlite](2026-12-27T04-56-04-395Z-db/connections-sqlite.png) |
| E1 | 1920×1080 | /connections 旧库创建路径的数据库连接预览 | 前台 | 111 ms | POST connections 26 | [E01-db-preview](2026-12-27T04-56-04-395Z-db/E01-db-preview.png) |
| E10,E15 | 1920×1080 | /admin/roles/apiuitest 导航至关键内容可见 | 前台 | 267 ms | GET apiuitest 70、GET connections 6、GET api-sources 14 | [E15-refreshed](2026-12-27T04-58-03-446Z-inspect/E15-refreshed.png) |
| E15 | 1920×1080 | /admin/roles/apiuitest 切换至另一标签页再返回，授权范围一致 | 前台 | 38 ms | POST page-view 5 | [E15-refocused](2026-12-27T04-58-03-446Z-inspect/E15-refocused.png) |
| E17 | 1920×1080 | /admin/roles/apiuitest 预览撤权，核对移除项后取消 | 前台 | 250 ms | PATCH apiuitest 118 | [E17-removal](2026-12-27T04-58-03-446Z-inspect/E17-removal.png) |
| E17 | 1920×1080 | /admin/roles/apiuitest 导航至关键内容可见 | 前台 | 687 ms | GET apiuitest 42、GET connections 8、GET apiuitest 24 | [E17-copy](2026-12-27T04-58-03-446Z-inspect/E17-copy.png) |
| 导航 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 268 ms | GET api-sources 46、POST test 未完成 | [connections-revisit](2026-12-27T04-58-03-446Z-inspect/connections-revisit.png) |
| E5 | 1920×1080 | /connections 操作筛选未命中，提供清空操作 | 前台 | 13 ms | 未发请求 | [E05-empty-filter](2026-12-27T04-58-03-446Z-inspect/E05-empty-filter.png) |
| E9 | 1920×1080 | /connections 预览停用后核对受影响角色和主体 | 前台 | 319 ms | POST preview 252 | [E09-disable-preview](2026-12-27T04-58-03-446Z-inspect/E09-disable-preview.png) |
| E8 | 1920×1080 | /connections 停用必须二次确认，取消后继续可用 | 前台 | 28 ms | 未发请求 | [E08-danger](2026-12-27T04-58-03-446Z-inspect/E08-danger.png) |
| 导航 | 1440×900 | /connections 导航至关键内容可见 | 前台 | 289 ms | GET api-sources 56、POST test 未完成 | [connections-1440](2026-12-27T04-58-16-154Z-desktop/connections-1440.png) |
| E1 | 1440×900 | /connections 桌面抽屉焦点和键盘入口 | 前台 | 853 ms | POST page-view 41 | [E01-focus-1440](2026-12-27T04-58-16-154Z-desktop/E01-focus-1440.png) |
| E4 | 1440×900 | /connections 拒绝不合规路径，保留输入并可定位修正 | 前台 | 71 ms | POST drafts 22 | [E04-error-1440](2026-12-27T04-58-16-154Z-desktop/E04-error-1440.png) |
| E4 | 1440×900 | /connections 更正字段可见且无横向裁切 | 前台 | 39 ms | 未发请求 | [E04-recovered-1440](2026-12-27T04-58-16-154Z-desktop/E04-recovered-1440.png) |
| E10 | 1440×900 | /admin/roles/apiuitest 导航至关键内容可见 | 前台 | 263 ms | GET apiuitest 87、GET connections 29、GET api-sources 16 | [E10-tools-1440](2026-12-27T04-58-16-154Z-desktop/E10-tools-1440.png) |
| E13 | 1440×900 | /admin/roles/apiuitest 桌面权限区域宽度与无效范围提示 | 前台 | 32 ms | 未发请求 | [E13-domain-1440](2026-12-27T04-58-16-154Z-desktop/E13-domain-1440.png) |
| 导航 | 1280×800 | /connections 导航至关键内容可见 | 前台 | 154 ms | GET api-sources 31、POST test 316 | [connections-1280](2026-12-27T04-58-16-154Z-desktop/connections-1280.png) |
| E1 | 1280×800 | /connections 桌面抽屉焦点和键盘入口 | 前台 | 243 ms | POST page-view 6 | [E01-focus-1280](2026-12-27T04-58-16-154Z-desktop/E01-focus-1280.png) |
| E4 | 1280×800 | /connections 拒绝不合规路径，保留输入并可定位修正 | 前台 | 111 ms | POST drafts 52 | [E04-error-1280](2026-12-27T04-58-16-154Z-desktop/E04-error-1280.png) |
| E4 | 1280×800 | /connections 更正字段可见且无横向裁切 | 前台 | 32 ms | 未发请求 | [E04-recovered-1280](2026-12-27T04-58-16-154Z-desktop/E04-recovered-1280.png) |
| E10 | 1280×800 | /admin/roles/apiuitest 导航至关键内容可见 | 前台 | 304 ms | GET apiuitest 108、GET connections 9、GET api-sources 10 | [E10-tools-1280](2026-12-27T04-58-16-154Z-desktop/E10-tools-1280.png) |
| E13 | 1280×800 | /admin/roles/apiuitest 桌面权限区域宽度与无效范围提示 | 前台 | 15 ms | 未发请求 | [E13-domain-1280](2026-12-27T04-58-16-154Z-desktop/E13-domain-1280.png) |
| 导航 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 205 ms | POST test 未完成 | [operator-connections](2026-12-27T04-58-36-540Z-ops/operator-connections.png) |
| E1 | 1920×1080 | /connections 低权身份仅可查看数据库创建路径 | 前台 | 811 ms | POST page-view 15 | [operator-new](2026-12-27T04-58-36-540Z-ops/operator-new.png) |
| E10 | 1920×1080 | /admin/roles/apiuitest 导航至关键内容可见 | 前台 | 338 ms | GET apiuitest 53、GET connections 5 | [operator-tools](2026-12-27T04-58-36-540Z-ops/operator-tools.png) |
| E1 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 282 ms | GET api-sources 24、POST test 1341 | [E01-db-refreshed](2026-12-27T05-11-42-658Z-dbcheck/E01-db-refreshed.png) |
| E1 | 1920×1080 | /connections 复查已有连接的实际探测结果，无需重复创建 | 前台 | 1318 ms | POST page-view 20 | [E01-db-health](2026-12-27T05-11-42-658Z-dbcheck/E01-db-health.png) |
| 导航 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 159 ms | GET api-sources 41、POST test 1849 | [connections-sqlite](2026-12-27T05-11-53-357Z-db/connections-sqlite.png) |
| E1 | 1920×1080 | /connections 旧库创建路径的数据库连接预览 | 前台 | 73 ms | POST connections 26 | [E01-db-preview](2026-12-27T05-11-53-357Z-db/E01-db-preview.png) |
| E1 | 1920×1080 | /connections 隔离环境新建数据库连接并核对回执 | 前台 | 2832 ms | POST connections 2730、POST test 未完成、POST test 未完成 | [E01-db-created](2026-12-27T05-11-53-357Z-db/E01-db-created.png) |
| E1 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 216 ms | GET api-sources 62、POST test 2000、POST test 2072 | [E01-db-refreshed](2026-12-27T05-12-04-295Z-dbcheck/E01-db-refreshed.png) |
| E1 | 1920×1080 | /connections 复查已有连接的实际探测结果，无需重复创建 | 前台 | 2333 ms | POST page-view 21 | [E01-db-health](2026-12-27T05-12-04-295Z-dbcheck/E01-db-health.png) |
| E1 | 1920×1080 | /connections 导航至关键内容可见 | 前台 | 178 ms | GET api-sources 35、POST test 1772、POST test 1769 | [E01-db-refreshed](2026-12-27T05-12-15-757Z-dbcheck/E01-db-refreshed.png) |
| E1 | 1920×1080 | /connections 复查已有连接的实际探测结果，无需重复创建 | 前台 | 1823 ms | POST page-view 3 | [E01-db-health](2026-12-27T05-12-15-757Z-dbcheck/E01-db-health.png) |
| E10 | 1920×1080 | /admin/roles/apiuitest 导航至关键内容可见 | 前台 | 847 ms | GET apiuitest 24、GET connections 10、GET api-sources 6 | [E10-split-role](2026-12-27T05-12-58-194Z-recover/E10-split-role.png) |
| E18 | 1920×1080 | /admin/roles/apiuitest 拆分实例预览授权 | 前台 | 114 ms | PATCH apiuitest 24 | [E18-split-preview](2026-12-27T05-12-58-194Z-recover/E18-split-preview.png) |
| E16 | 1920×1080 | /admin/roles/apiuitest 真实写入后断开响应，保留操作号，禁止提前显示成功 | 前台 | 344 ms | PATCH 261（断开回执） | [E16-write-unknown](2026-12-27T05-12-58-194Z-recover/E16-write-unknown.png) |
| E16,E15 | 1920×1080 | /admin/roles/apiuitest 按同一操作号核对后恢复，核对生效范围 | 前台 | 61 ms | GET apiuitest 9、GET apiuitest 17、GET api-sources 20 | [E16-write-recovered](2026-12-27T05-12-58-194Z-recover/E16-write-recovered.png) |
| E10 | 1920×1080 | /admin/roles/apiuitest 导航至关键内容可见 | 前台 | 888 ms | GET apiuitest 31、GET connections 12、GET api-sources 40 | [E10-before-narrowing](2026-12-27T05-15-11-324Z-pending/E10-before-narrowing.png) |
| E18 | 1920×1080 | /admin/roles/apiuitest 单独预览参数收窄 | 前台 | 817 ms | PATCH apiuitest 360 | [E18-narrowing](2026-12-27T05-15-11-324Z-pending/E18-narrowing.png) |
| E16 | 1920×1080 | /admin/roles/apiuitest 运行确认尚未到达，显示已保存和原操作号 | 前台 | 3250 ms | PATCH apiuitest 3179 | [E16-saved-not-active](2026-12-27T05-15-11-324Z-pending/E16-saved-not-active.png) |
| E16,E15 | 1920×1080 | /admin/roles/apiuitest 真实运行恢复，同版本确认后显示授权范围 | 前台 | 5346 ms | GET 529f248f-8b93-4655-aa48-cc132c345b34 7、GET 529f248f-8b93-4655-aa48-cc132c345b34 11、GET 529f248f-8b93-4655-aa48-cc132c345b34 6、GET 529f248f-8b93-4655-aa48-cc132c345b34 3、GET 529f248f-8b93-4655-aa48-cc132c345b34 2、GET apiuitest 81、GET apiuitest 64 | [E16-runtime-confirmed](2026-12-27T05-15-11-324Z-pending/E16-runtime-confirmed.png) |

## Agent 核对

授权后由同一 apiuiagent 通过 data_api_run 读取 load_5.daily_net。MCP 往返 2428 ms，华东 2026-12-01 到 02 共两行，day 和 net_amount 字段、精确值与 api-1 证明均符合预期。[核对记录](2026-12-27T04-55-13-043Z-grant/mcp.json)
