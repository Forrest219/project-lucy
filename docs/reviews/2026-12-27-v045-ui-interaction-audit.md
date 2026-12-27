# Lucy 0.45 交互异常定点排查

2026-12-27 · [REQ-0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) · [页面反馈台账](../ui-ux-feedback/README.md)

**建议先修三处可能导致误操作的问题。** 另有六页的异常集中在读取失败、无数据和键盘操作，可按影响逐项处理。沿用现有视觉和导航，选稿与大幅调整留给 0.46。本次新增六条 Open，补证三条，未改变已有修复判定、开发授权或[发布条件](../releases/v0.45.0-scope.md)。

> 后续进度见[九页定点复测](../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。下文保留修复前的观察与原判。

## 优先处理的三处

### 业务 Wiki 切换文档后可能编辑错内容

[UX-WIKI-048](../ui-ux-feedback/pages/wiki.md)　先打开甲，经目录点乙。[正常对照](../ui-ux-feedback/assets/wiki/UX-WIKI-048-control.png)显示乙。仅让乙正文连续四次返回 500 后，地址和左侧选择都指向乙，[阅读区](../ui-ux-feedback/assets/wiki/UX-WIKI-048-read.png)和[编辑框](../ui-ux-feedback/assets/wiki/UX-WIKI-048-edit.png)仍是甲。浏览器捕获的自动预检以乙为目标、正文来自甲。预检在浏览器内拦截，未发到服务端，未验证实际覆盖。[首次直达失败](../ui-ux-feedback/assets/wiki/UX-WIKI-048-direct.png)还会出现空草稿引导。

[WikiEditor.tsx](../../webui/src/pages/WikiEditor.tsx) 286–300、344–348、381–401、765–789、849–860、1748–1800、1956–1964。新正文缺失时旧缓冲仍在，预检使用当前文档键。建议把正文、元数据和版本绑定到同一文档键。匹配前暂停预检、编辑和删除，失败可重试或返回。复测慢响应、快速切换、失败后重试、离开未保存草稿再取消，以及正常新建。

同页可单独修两处提示。[UX-WIKI-049 目录读取失败](../ui-ux-feedback/assets/wiki/UX-WIKI-049-list.png)与[筛选无匹配](../ui-ux-feedback/assets/wiki/UX-WIKI-049-filter.png)都被说成空目录，应分别提供重试和清除筛选。[UX-WIKI-047](../ui-ux-feedback/assets/wiki/UX-WIKI-047-directory.png) 未选任何项也提示已清空批选，本轮仅复现提示。见 WikiEditor 131–143、173–182 和 [WikiLibraryHome.tsx](../../webui/src/components/WikiLibraryHome.tsx) 71–77、104–109、207–214。

### 发布工作台读取失败仍建议同步

[UX-PUBLISH-WORKBENCH-011](../ui-ux-feedback/pages/publish-workbench.md)　`/api/diff` 连续四次失败。[同屏](../ui-ux-feedback/assets/publish-workbench/UX-PUBLISH-WORKBENCH-011-cta.png)同时显示「变更加载失败」「无待同步文件」，中间仍建议直接同步，「同步索引」可用。未点击，服务端执行结果未知。

[PublishWorkbench.tsx](../../webui/src/pages/publish/PublishWorkbench.tsx) 245–248、361–365、404–408、562–572、648–671、1090–1098。常规确认有禁用条件，空清单分支只检查同步是否进行中。清单未知时应撤下依赖空清单的引导和操作，提供重试。复测成功无变更时仍可直接同步，有变更时仍能查看详情并走原确认流程。

### Token 吊销前无法分辨同名凭据

[UX-ADMIN-TOKENS-001](../ui-ux-feedback/pages/admin-tokens.md)　[两个 Agent](../ui-ux-feedback/assets/admin-tokens/UX-ADMIN-TOKENS-001-list.png) 都有 `desk-07`，逐行打开的[确认一](../ui-ux-feedback/assets/admin-tokens/UX-ADMIN-TOKENS-001-a.png)和[确认二](../ui-ux-feedback/assets/admin-tokens/UX-ADMIN-TOKENS-001-b.png)画面相同。沿用[阶段 0 双视口对照](evidence/2026-12-27-v045-ui-interaction-audit/phase0-readouts.json)，均取消，未执行吊销。

[Tokens.tsx](../../webui/src/pages/admin/Tokens.tsx) 69–74、501–543。请求已带主体和标签。只需让确认框显示主体名称、ID、设备和完整标签，隐藏凭据明文。复测同名、长标签、取消与焦点返回。

## 其余六页的局部修复建议

| 页面与证据 | 观察与最小改动 | 源码位置 |
|---|---|---|
| 系统概览 [UX-OVERVIEW-020](../ui-ux-feedback/assets/overview/UX-OVERVIEW-020.png) | 上次确为零，刷新不完整后页头告警，局部仍显示绿色零待办。保留旧值并标明时间、本次未知及局部重试，其他入口照常可用。 | [Onboarding.tsx](../../webui/src/pages/Onboarding.tsx) 347–355、557–591、727–740 和 [AsyncRegion.tsx](../../webui/src/components/AsyncRegion.tsx) 60–69 |
| 评测用例 [UX-EVAL-011](../ui-ux-feedback/assets/eval/UX-EVAL-011.png) | 读取域失败却建议检查配置。失败可重试，成功无域才提示配置。 | [CaseList.tsx](../../webui/src/pages/eval/CaseList.tsx) 83–94、218–235 |
| 评测运行 UX-EVAL-007 [无域](../ui-ux-feedback/assets/eval/UX-EVAL-007-empty.png)与[失败](../ui-ux-feedback/assets/eval/UX-EVAL-007-failed.png) | 都引导点「启动评测」，实际按钮叫「服务器运行」，进去后「开始」禁用且无原因。对齐按钮名，说明原因和下一步，保留历史记录查阅。 | [RunList.tsx](../../webui/src/pages/eval/RunList.tsx) 63–67、131–170、218–225、263–273 |
| 趋势监控 [UX-EVAL-010](../ui-ux-feedback/assets/eval/UX-EVAL-010.png) | 无域时没有发起趋势请求，面板仍一直显示加载。为无域、读取失败和有域无样本分别提供结束状态。 | [Monitor.tsx](../../webui/src/pages/eval/Monitor.tsx) 216–246、390–405 |
| 登录账户 [UX-ADMIN-ACCOUNTS-002](../ui-ux-feedback/assets/admin-admins/UX-ADMIN-ACCOUNTS-002.png) 与 UX-ADMIN-ACCOUNTS-003 [新建](../ui-ux-feedback/assets/admin-admins/UX-ADMIN-ACCOUNTS-003-create.png)／[管理](../ui-ux-feedback/assets/admin-admins/UX-ADMIN-ACCOUNTS-003-manage.png) | 列表失败只剩表头，应就地提示并可重试。键盘打开两个浮层，焦点仍在背景，新建连续三次 Tab 都未进入，管理一次进入。未修改时两者 Esc 均无效。限定浮层焦点，退出后回焦，保留未保存和提交中保护。 | [AdminAccounts.tsx](../../webui/src/pages/admin/AdminAccounts.tsx) 230–235、450–466、629–639、877–900 |
| MCP 调试台 [UX-ADMIN-MCP-PLAYGROUND-007](../ui-ux-feedback/assets/admin-mcp-playground/UX-ADMIN-MCP-PLAYGROUND-007.png) | 平时有三个 Agent，读取失败后仅剩占位项。区分读取失败、无可用对象和未选择，重试后仍只列已授权对象。 | [McpPlayground.tsx](../../webui/src/pages/admin/McpPlayground.tsx) 126–132、193–194、324–346 |

评测三页共用一组复测条件，覆盖读取中、失败后重试、成功无域、有域无样本和正常可运行。现场提问已有原因和下一步说明，未把它纳入本批。其余页面只做初筛，不能据此关闭历史反馈。

## 复现基线与计时

- 远端 `main@efbd44c94`、检查分支 `911c39d40` 和演练镜像 `282c0aefb` 的 `webui/src` Git 树一致。镜像报告 0.44.2，服务端与主干有差异。此处只判定观察到的前端行为，0.45 候选包仍须独立验收。
- 隔离 SQLite lean 实例，临时所有者，Chrome 159 前台，DPR 1。1280×800 打开 28 个入口及帮助页，另做七组读取故障、七组交互和两组 1440×900 Wiki 对照。45 条采样均前台可见且聚焦。已关闭 Compose 项目，保留专用数据卷。
- 读取故障在浏览器内模拟。Wiki 对照用合成文档和模拟预检响应，仅记录目标与内容是否匹配。初筛拦截连接自动测试、目录埋点和自动校验，未验证这些操作的结果。未执行真实发布、保存、删除、吊销、权限变更或 MCP 调用，未覆盖其他身份。
- 见[观测记录和截图校验值](evidence/2026-12-27-v045-ui-interaction-audit/observations.json)。下表单位为毫秒。前台列从导航起算至指定采样点，含自动重试和脚本等待。API 列单列同一观测窗内最长的未替换请求，可能是后台请求。两列均不能据以判定页面就绪性能。

| 本轮样例，按列出次序 | 前台观察时点 | API |
|---|---:|---:|
| Wiki 读取乙正常、乙失败、失败后打开编辑 | 2370.4、8534.3、9154.0 | 159.5、41.1、41.1 |
| Wiki 直达失败、目录失败、目录筛选 | 7912.2、7708.0、713.5 | 81.6、57.3、136.5 |
| 发布工作台变更读取失败 | 7805.6 | 83.2 |
| 评测用例失败、评测运行无域、评测运行失败 | 7512.4、625.2、7772.4 | 29.4、18.4、22.6 |
| 登录账户列表失败、新建、管理 | 8494.0、1472.4、732.2 | 39.5、166.8、142.0 |
| MCP 调试台正常、失败 | 829.1、10222.3 | 65.3、44.9 |

Token、概览和趋势的详细对照沿用[阶段 0 原记录](evidence/2026-12-27-v045-ui-interaction-audit/phase0-readouts.json)。1280 宽时凭据表就绪 218.5 毫秒，概览再次失败 7081.5 毫秒，趋势观察至 8560.9 毫秒仍在等待。对应 API 记录为 58.0、13.7、4.0 毫秒，具体计时范围沿用原表。
