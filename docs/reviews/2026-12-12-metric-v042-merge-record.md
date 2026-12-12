# 指标基础代码合入 0.42 记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-12 |
| 授权 | 委托人明确要求「请合入 0.42」；随后明确「不创建账户，本轮只完成合入和无需登录的检查」 |
| 目标 | `lucy-v0.42`，合流前 `76d374832689bca3795f19d561f974990cb1973d` |
| 来源 | `origin/feat/v0.50-metric-catalog` @ `4405f6869a2c23fac8ab2bc7abf16fc52df16d97`（已 fetch 复核） |
| 方式 | 隔离工作树执行真实三方 merge；源分支四条提交纳入历史，保护当前工作区其他任务的未提交改动，不全量 stash、不把无关改动带入提交 |
| 进度 | REQ-0240／0241／0242 基础代码合流，保持 S3；原生 Excel 与其他合同差异未完成，不主张功能收口 |
| UAT | 前台因 Mac 锁屏不可用；用户不授权创建测试账户，本轮受保护功能不测试。整套指标 UAT 为 BLOCKED，未跑项保持 NOT RUN |

## 合入内容与冲突处理

- Wave 1 `817ff773`：指标共享 Schema、存储、管理 API、`/metrics` 清单、三区编辑抽屉、CSV 预检与导入及单测。
- Wave 2 `8b0917d4`：非阻断健康巡检、默认关闭的 MCP 指标只读发现工具及相关单测。
- `70697c43`／`4405f686`：源分支测试注册与手册补充。
- 两份冲突索引 `docs/backlog/README.md`、`docs/plans/README.md` 按本轮已经确立的 0.42／Spec v1.2 合同解决；保留 REQ-0243 的 0.50／S1 草案，不导入其运行功能。
- `mcp-proxy.ts` 使用三方合并的窄增量，保留 0.42 已有查询护栏、连接熔断、SQL Server／StarRocks 方言和 Hive 明细修复，没有用旧分支整文件覆盖。
- 按已获独立确认的 `/metrics` 清单同步路由、侧栏、图标、导航事实表、用量统计映射、术语和手册；一级分组不改名、不增其他导航或分页 Tab。

## 本轮必要修补

| 项目 | 处理与边界 |
|---|---|
| 同源授权 | 非 legacy 角色按同一来源能力元组裁决，不从连接数组与表数组拼出交叉授权；保留既有合法 legacy 直配语义与连接边界 |
| 纯文字投影 | 未绑表已认证指标按业务白名单返回；问法只保留 question，不透传残留绑定、AI 指令、expression／expected_sql 等技术字段 |
| 指标工具资格 | tools/list 与 tools/call 复用同一指标问答资格判定；仅业务只读角色可达，纯 Ops 不因通配或伪能力取得问答面资格 |
| 术语与统计 | 修正绑表双状态与已废弃标签；补 `UI_USAGE_MENUS`、页面目录和 `/metrics` 精确映射，复用导航／用量既有回归 |

上述为工程修补，不等于 MC-G05 已完成真实 MCP UAT。完整的合同差异仍见 [完整性审查](2026-12-12-metric-spec-suite-completeness-review.md)。

## 验证与限制

| 检查 | 结果 |
|---|---|
| 指标 Schema／存储／API／巡检／前端／导航／用量统计 | 7 个测试文件、51 项通过 |
| 指标 MCP 授权与投影 | 7 项通过，含交叉授权、legacy、纯文字 SQL 残留与 list/call 资格负控 |
| TypeScript | `npm run typecheck` 通过 |
| 前端构建 | Vite build 通过；108 个 JS/CSS 资源预压缩通过。初次 npm build 的 tsx CLI 因沙箱 IPC EPERM 受阻，随后以等价 `node --import tsx` 执行预压缩成功，未绕过 Git hooks |
| WebUI 规范 | design-system、terminology、ia-boundary、button-feedback、url-driven-input、copy-surfaces 全部通过 |
| 0.42 原合同回归 | 9 文件共 102 项通过：6 文件 85 项直接通过，另 3 文件 17 项在允许本机回环监听后通过。首例冷导入曾超过 fixture 预算并污染下例，修测试 setup 后默认 5 秒行为预算与全部断言不变，三文件复验全绿 |
| Docker 匿名检查 | 7 项通过：健康／版本／认证状态／页面 HTML 返回 200，指标列表／健康／绑定候选未登录返回 401；独立 lean Compose 已 down，无残留容器，named volume 保留。实际镜像／源码 overlay 及原始回执见跑次 |
| 前台浏览器 | BLOCKED：CUA 报 Mac 锁屏，无可用应用／浏览器。未用后台浏览器或 HTTP 冒充页面通过 |
| 受保护功能 | 未执行：首次创建本轮测试管理员被自动审批拒绝，因用户当时只授权代码合入；委托人随后明确选择不创建账户。本轮无管理员创建、登录或指标写入 |

Docker 局部证据：[2026-12-12-v042-merge-smoke](../qa/uat/suites/metric-catalog/runs/2026-12-12-v042-merge-smoke/report.md)。它是带源码 overlay 的开发冒烟，不是正式候选镜像验收；镜像与源码摘要分别记录。

原生 `.xlsx`、Excel 模板与新格式校验流程仍未实现（MC-G04）；YAML／字段往返、存储故障一致性、健康请求失败反馈及完整 MCP／性能验收等未完成项继续开放。代码合入不把这些项改成已完成，也不将 S3 推成 S5。
