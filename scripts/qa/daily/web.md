# REQ-0327 E 前台和审计小窗

仅供受审控制器在单次授权、固定目标和稳定代次下调用。导入 `web.mjs` 不启动浏览器、不读凭据、不调度。禁止把此模块当成独立升级命令或生产故障注入入口。离线自测用 `node --test scripts/qa/daily/web.test.mjs`。

## 调用

受信代码在内存中调用 `await runWeb({runId,attempt,sha,generation,credentials,oracle,guard,signal,chromium})`。不接受任意站点、路径模板、代理、持久登录态或恢复旧浏览器的参数。固定 8443 HTTPS，Playwright 默认来自 webui 的 @playwright/test，允许受信测试替身。实际巡检需要已安装的 Chromium、桌面前台、关闭敏感调试输出和可信网络隔离。浏览器路由拦截不能代替主机出口限制。不要在无人值守的开放桌面上输入凭据。

- runId 是短标识，attempt 为正整数，sha 为完整小写 40 位，generation 为 1–80 位字母数字、下划线或短横线。
- guard 为无副作用的本地状态读取，返回 `{authorized:true,healthy:true,sha,generation}`。控制器应在外部监控失效、切换代次、撤销授权或达到总预算时同步中断 signal。生命周期内保持探针、进程及日志独立采集。此模块只核实前台、健康响应、审计小窗和权限，不验证镜像、5174、宿主、日志或 CI。
- credentials.owner 和 credentials.operator 分别提供不同的专用 `{adminId,password}`。前者走页面登录并核对 /api/auth/me，后者用独立上下文核对权限拒绝。仅注销自建测试会话。控制器须核对 cleanupFailed，并接管失联会话。不得把凭据或 oracle 写入报告。
- oracle 来自独立、离线核准的同身份固定水位真值，包含 runId、attempt、sha、generation、ownerId、web-policy.mjs 导出的 manifestHash、until（UTC 毫秒和 Z），以及下述字段。不得先读取被测端点再自填预期。控制器对来源、执行时效及签批负责。
  - windows 的六个键为 `13:interactive`、`13:all`、`24:interactive`、`24:all`、`168:interactive`、`168:all`，各项为 `{total,ids}`，ids 是按顺序的前 50 个可见 ID 或不足 50 时的全部。全空阻断。13h 的 hours 统计参考窗为 24，实际范围按 since 和 until 精确相差 46,800 秒。
  - details 按 /admin/roles、/admin/agents、/catalog 给出已有合成详情相对路径。前两者为一段 ID，后者为连接、schema、表三段。点击真实链接，不创建数据。
  - calibratedNonAudit 默认关闭。只有已独立核准的非审计统计读取可启用，限关系图 window=720h、Agent 14/30d、调用监控 30d 和评测 30/90d 的既定统计接口。不授权审计 720h、任意查询或压力测试。未校准时遇到相应请求即阻断且不缩减分母。

## 判定

`web-manifest.json` 是预先冻结的 REQ-0323 页面与 page-trend 导航、详情和 Tab 清单，不从跑次结果推导。包含 30 直达、28 菜单、28 回访、3 详情和 35 个计时 Tab，9 个延期 Tab 不在分母。56 个 away 转场保留首败和计时。必要 API 记录于每页数组的首屏选择器之后。连接另按非 Hive 对象逐个核实 test、live-schemas、table-diff，允许后两者在同一上下文复用已验证结果。没有预登记的长期流，本清单任何在途 API 均阻止就绪。焦点、页面错误、关键控件和必要请求独立检查，每场上限 20 秒，失败即停。原始请求 URL、令牌、正文及连接 ID 不进入摘要。

`checks` 中页面项为 id、focus、routeOK、visible、ready、error、visibleMs、readyMs、elapsedMs、pending、apis。每笔接口有 key、status、ok、ms，失败时可能缺字段。前台真实 trace 列表与汇总、同列表令牌的 facet 分开记录。拒绝自动回退并保留首败。额外 6 条 trace 项串行，记录 id、hours、since、until、traceSchema、accessClass、status、ok、rows、total、ms。失败前的部分记录继续保留。仅 PASS 且覆盖完整才可作为 E 的这一部分证据。离线测试不签发现场通过，720h trace/legacy、并发和压力另在授权隔离环境复现。
