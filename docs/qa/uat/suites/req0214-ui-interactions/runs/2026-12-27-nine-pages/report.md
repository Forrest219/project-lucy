# 0.45 九页交互定点复测 · 2026-12-27

**PASS**　[九项交互用例](../../suite.md)覆盖原排查 12 条反馈和复测新增的 UX-WIKI-050。最终构建的 46 个观察点全部在前台、可见且有焦点，未捕获页面脚本异常或整页横向溢出。[改前排查](../../../../../../reviews/2026-12-27-v045-ui-interaction-audit.md)保留原现象。判定仅限此次 WebUI 缺陷，未变更伞形阶段或发版门槛。

## 结果与证据

| 用例 | 实测 |
|---|---|
| UI01 | 文档乙连读四次失败后[可重试](screens/wiki-missing-B.png)，没有沿用甲的正文或预检。重试后[乙可编辑](screens/wiki-edit-B.png)。延迟 1050 ms 后返回的乙未覆盖重新选择的甲，直达[读取失败](screens/wiki-deeplink.png)不显示草稿。[目录读取失败](screens/wiki-list-error.png)、真空目录与[筛选无匹配](screens/wiki-filter.png)分别验证，清除筛选可恢复。打开文档未出现误提示。 |
| UI01 补测 | 点击新建文档再进入[新建目录](screens/wiki-directory.png)，输入后取消，重开[新建文档](screens/wiki-new.png)并实际点击创建草稿。编辑后[取消离开仍保留输入](screens/wiki-cancel.png)。删除弹窗也只点击取消。 |
| UI02 | [加载失败](screens/publish-error.png)或[基线待核对](screens/publish-incomplete.png)时直接同步禁用。刷新至[成功空清单](screens/publish-recovered.png)恢复可用，有文件时详情显示目标文件。存在缓存的刷新与失败后确认提交保护另由组件测试覆盖。 |
| UI03 | 同名标签 `desk-07` 的[甲确认框](screens/token-1.png)和[乙确认框](screens/token-2.png)可核对不同主体、ID、设备和后果。长标签完整且无弹窗横向溢出，Esc 和取消回到触发器。未登录跳到登录页。临时运维账户的确认主体与可见行一致，未展示凭据摘要字段。 |
| UI04 | 初读不完整仍保留接入区，重试至可信零项。再次[刷新失败](screens/overview-stale.png)显示上次时间和旧值，当前数未知，局部重试恢复为[一项待办、三份文件](screens/overview-retry.png)。演练环境只有本机接入地址，未验公网接入。 |
| UI05–07 | 三页分别对照读取失败、恢复为空和可用域。[用例页](screens/eval-cases-error.png)不再误报配置缺失。[运行历史](screens/eval-runs-empty.png)可查，恢复有效域后可打开「服务器运行」并选中域，「开始」可用。[无域的趋势页](screens/eval-monitor-empty.png)结束等待，有域无样本和有曲线分别显示空态和图表。 |
| UI08 | [账户读取失败](screens/accounts-error.png)可重试，恢复后核对本人行。键盘打开[新建](screens/accounts-create.png)和[管理](screens/accounts-manage.png)后焦点进入，反向 Tab 与连续 12 次 Tab 留在浮层内，空表单 Esc 退出并回焦。填入内容再按 Esc 不丢输入。运维身份看不到新建或管理控件。 |
| UI09 | [Agent 名册读取失败](screens/agents-failed.png)可局部重试，恢复后可选择对象并显示角色，无可用对象单独提示。未发起真实 MCP 请求。 |

## 环境与边界

- 主干 `efbd44c94` 上的未提交修复，生产模式构建。隔离 Compose `lucy-045-fix-f83c`，SQLite lean，2C/4Gi。服务端沿用 0.44.2 `282c0aefb`，镜像 `sha256:2a03ea5d3115292d1b0abbc0df07c22a2a20a6f58586000bd387226812316959`。本轮前端只读挂载于 `/ui-045`，三组都验证了服务端返回的入口脚本和本地产物 SHA-256 相同，脚本名为 `index-KCVG7UP8.js`。服务端版本接口仅表示镜像基线。
- 真实前台 Chrome 159，DPR 1。1440×900 复现 Wiki 两文档故障，其余 1280×800。原始记录见[九页主流程](handoff.json)、[定向补测](target.json)、[运维身份](role.json)和[文件校验值](SHA256SUMS)。校验路径相对于修复工作树根，构建目录由本地生成。
- 路由、会话、权限入口和页面交互使用真实应用。浏览器定点注入 500 或替换双文档、发布清单与校验、同名凭据、概览摘要、评测域与样本、空名册等响应。Wiki 仅捕获预检，保存内容匹配标记，不记录请求正文。未实际保存文档、发布、吊销、执行评测或变更业务权限。仅在新卷内建立测试身份，核对角色后清理临时运维账户。已关闭专用 Compose 栈，保留卷，清理临时凭据文件。
- [反馈复现](../../../../../../ui-ux-feedback/README.md)与修复前后采用相同演练镜像及桌面条件。18 个文件共 428 项 Vitest 通过，另通过类型检查、WebUI pretest（含设计系统）和构建。未执行全仓 CI、全量旅程或 0.45 候选包发布验收。

## 计时

业务 Wiki 从选择乙到出现可重试错误的前台时间及同一页面内最长未替换 API 耗时如下。故障时间包含客户端自动重试。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 7374.7 ms | 32.6 ms |

以下均为毫秒。浏览器从导航或最近一次动作起算至断言成立，组合操作含焦点等待、输入和脚本观察时间。API 列取同页导航起截至观察点的最长未替换请求，可能为后台读取。合成响应单列，具体路径见原始记录的 `slowestAPI` 与 `slowestFixture`。接口故障组通常经历四次请求和约 7 秒等待，不能据此推断服务端响应耗时。

| 观察点 | 前台 | API | 合成响应 |
|---|---:|---:|---:|
| wiki-A | 270.4 | 32.6 | 8.3 |
| wiki-missing-B | 7374.7 | 32.6 | 8.3 |
| wiki-retry-B | 63.3 | 32.6 | 8.3 |
| wiki-edit-B | 653 | 32.6 | 8.3 |
| publish-error | 7401.4 | 37.9 | 12.8 |
| publish-recovered | 37 | 37.9 | 12.8 |
| tokens-list | 312.9 | 86.4 | 59.1 |
| token-1 | 12.6 | 86.4 | 59.1 |
| token-2 | 18.8 | 86.4 | 59.1 |
| overview-first-error | 7390.9 | 24.5 | 5.5 |
| overview-zero | 37.2 | 24.5 | 5.5 |
| overview-stale | 7387.7 | 29.6 | 5.5 |
| overview-retry | 60 | 29.6 | 5.5 |
| eval-cases-error | 7373.7 | 14.9 | 1.2 |
| eval-cases-empty | 65 | 14.9 | 4.5 |
| eval-cases-valid | 108 | 7.4 | 1.2 |
| eval-runs-error | 7390 | 13.5 | 2.1 |
| eval-runs-empty | 60.8 | 13.5 | 5 |
| eval-runs-valid | 108.7 | 12.1 | 1.6 |
| eval-monitor-error | 7379.1 | 11.5 | 2.7 |
| eval-monitor-empty | 45.9 | 11.5 | 3.9 |
| eval-monitor-valid | 94.4 | 13.1 | 3.2 |
| accounts-error | 7907.9 | 11.5 | 3 |
| accounts-retry | 29.5 | 11.5 | 7.1 |
| accounts-create | 126 | 11.5 | 7.1 |
| accounts-manage | 111.4 | 11.5 | 7.1 |
| agents-failed | 855.2 | 20.5 | 4.9 |
| agents-recovered | 62.6 | 20.5 | 6.4 |
| agents-empty | 150.2 | 21.4 | 1.8 |
| wiki-list-error | 7558.8 | 67.3 | 6 |
| wiki-list-retry | 143.9 | 67.3 | 35 |
| wiki-filter | 185.3 | 67.3 | 35 |
| wiki-deeplink | 7470.3 | 26.6 | 28.8 |
| wiki-wait | 824.2 | 39.3 | 5.5 |
| wiki-late | 2170.8 | 39.3 | 1056.5 |
| wiki-directory | 149.7 | 39.3 | 1056.5 |
| wiki-new | 34.3 | 39.3 | 1056.5 |
| wiki-cancel | 217.4 | 39.3 | 1056.5 |
| publish-incomplete | 171 | 21.2 | 2.3 |
| publish-detail | 172.4 | 18.5 | 2.4 |
| monitor-chart | 853.2 | 13.8 | 2.7 |
| wiki-zero | 166.5 | 21.5 | 2.3 |
| token-long | 166.8 | 37.8 | 19.7 |
| token-unauthenticated | 108.5 | 39.4 | — |
| operator-roster | 143.1 | 10.7 | — |
| operator-tokens | 254.7 | 60.8 | — |

## 中途失败与纠正

- 初版批选状态引用早于初始化，已调整初始化顺序。随后原有用例暴露出快捷键、初始新建入口、趋势时间切换、开放模式表头和刷新期间清单计数回归，已修复并重跑。新增测试中正文标题和运行历史重试终点的选择错误已校正。未跳过原测试或放宽超时。首次构建的本地进程通信被沙箱拒绝，获准后完整构建通过。
- 复测时[首次新建草稿失败](first-block.json)，[截图](../../../../../../ui-ux-feedback/assets/wiki/UX-WIKI-050.png)显示遮罩高于内容。新建目录和文档共用的内容层已改用与遮罩一致的弹窗层级。旧跑次停止于该步，修复后重新运行九页和补充对照。未用强制点击绕过遮罩。
