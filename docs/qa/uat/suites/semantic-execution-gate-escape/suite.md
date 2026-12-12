# UAT-SUITE-SEMANTIC-EXECUTION-GATE-ESCAPE — 语义执行门禁逃生与 Manifest 度量边界

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-SEMANTIC-EXECUTION-GATE-ESCAPE` |
| 总账 | **REQ-0149** |
| 合同版本 | Spec／Plan v1.0（S5｜UAT PASS 已收口） |
| 关联 | [Spec](../../../../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md) · [Plan](../../../../plans/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-plan.md) · [正文](../../../../backlog/entries/REQ-0149-manifest-measures-execution-boundary.md) · [终稿确权评审](../../../../reviews/2026-12-11-req0149-req0208-final-review.md) |
| 环境 | 本机 Docker `lean`（隔离栈，保留 named volume）；真实 HTTP 管理 API；纯 MCP 问数；无浏览器必做臂 |
| 验收面 | `suite-faces.json`：`faces=[api,mcp]`、`tier=strict`、`mip exempt` |
| 结果 | **PASS**（S5｜2026-12-12 [跑次](runs/2026-12-12-ksxc-uat/report.md)。SEG-R0／01／02／03／04／05／06 全绿；修复 `force_clear` 空源 fail-open。≠ 可上线） |

## 夹具与执行前置

| 代号 | 定义 | 缺失时 |
|---|---|---|
| D | 候选 Docker 镜像含 REQ-0149 修复；记录镜像 ID、`gitSha`、dirty 标记、WebUI／MCP 地址 | 整套 BLOCKED |
| A | Owner 会话可调用 `POST /api/admin/mcp-runtime/reload` 与 `POST /api/admin/semantic-execution/recover` | API 臂 BLOCKED |
| M | 已授权纯 MCP 问数身份，至少可见一张正常源表与一张可构造 stale 的源表 | SEG-03／SEG-06 BLOCKED |
| B | 可构造 `_schema/<schema>.yaml`：顶层与 `tables[*]` 条目分别含 `measures`／`segments`／`grain` 的变更 | SEG-01 BLOCKED |
| C | 可构造损坏／不可读的 `.ktx-ui/semantic-execution-stale.json` | SEG-02 的降级臂 BLOCKED |
| R | 可构造一条 `semanticExecutionStatus=failed` 的 release 记录（含 `changedSources`／`lastAttemptAt`／`detail`） | SEG-03／SEG-04 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| SEG-R0 | 前置 | 记录镜像 ID、`gitSha`、KTX 版本、WebUI／MCP 地址；Docker healthy；确认 `lean` 档与是否复用卷 |
| SEG-01 | SC-01 | 顶层与 `tables[*]` 条目分别写入 `measures`／`segments`／`grain`，正式发布校验与上传校验均返回 `OVERLAY_FIELD_IN_MANIFEST`，错误体含命中表名与 overlay 路径；合法 overlay 放行；两路径同输入同码 |
| SEG-02 | SC-02 | 构造 7 种 stale 现场，`GET /api/admin/semantic-execution/status` 按固定优先级返回对应 `reasonCode`；门禁文件损坏返回 `stale_store_unreadable` 且 `summary.degraded=true`，不得报告 0 条；请求前后磁盘文件字节不变 |
| SEG-03 | SC-03 | `reloadStatus=succeeded`＋`configVerification=verified`＋`actualDigest=requestedDigest` 时，按 release 去重联动重核并移出 stale；任一条件不满足时 stale 不清除，reload 自身结果不被掩盖 |
| SEG-04 | SC-04 | `POST /api/admin/semantic-execution/recover`（`mode=reverify`）按 release 去重；已就绪源解除 stale，未就绪源保持 fail-closed 并更新 release 的 `lastRetryError`；不存在 release 返回可诊断结果 |
| SEG-05 | SC-05 | 非 Owner 403；空 `sources`／过短 `reason` 400；合法 `force_clear` 先写 `config_change_log` 再清除；未点名源不受影响；审计写失败拒绝清除；清除失败补写 `outcome=failed` |
| SEG-06 | SC-06 | 既有 REQ-0148 发布重载与 `lucy_query` 正常路径 vitest 全绿；定向回归无新增失败 |

## 执行顺序（Day-0 优先）

1. SEG-R0 → SEG-06（单测门禁）→ SEG-01 → SEG-02。
2. SEG-03 → SEG-04 → SEG-05。
3. 长周期／组合回归默认第二梯队，Day-0 绿后再排。

## 判定纪律

- 单测全绿 ≠ 套件 PASS；必须有隔离 Docker／API（及 SEG-06 的 MCP 正常路径）跑次落盘。
- 任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP。
- 不得把静态评审、Code Review 或仅 API smoke 写成 UAT PASS。
- 本套件不覆盖 WebUI 可见面；若实施新增页面，须另立导航 IA 确认与浏览器＋计时验证。

## 跑次

- [2026-12-12-ksxc-uat](runs/2026-12-12-ksxc-uat/report.md)：**PASS**。
