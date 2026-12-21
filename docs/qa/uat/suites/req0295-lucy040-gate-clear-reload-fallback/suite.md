# UAT-SUITE-REQ0295-LUCY040-GATE-CLEAR-RELOAD-FALLBACK — described-only 结算清门禁与 MCP 重载 unsupported 回退

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-REQ0295-LUCY040-GATE-CLEAR-RELOAD-FALLBACK` |
| 总账 | **REQ-0295**（`LUCY-040` P-01 + P-03；Track A 最小修复；不入既有核心分母） |
| 合同版本 | 入池正文（无独立 Spec／Plan）· S5｜UAT PASS 已收口 |
| 关联 | [正文](../../../../backlog/entries/REQ-0295-lucy040-described-gate-clear-and-reload-fallback.md) · [审阅与 S4.1 推进](../../../../reviews/2026-12-21-req0295-review-and-s4-handoff.md) · [S5 收口记录](../../../../reviews/2026-12-21-req0295-s5-closure-record.md) |
| 环境 | 本机 Docker `lean`（隔离栈 `lucy-req0295-uat`，保留 named volume）；真实 HTTP 管理 API（Owner 会话）；纯 MCP 问数（无浏览器必做臂） |
| 验收面 | `suite-faces.json`：`faces=[api,mcp]`、`tier=strict`、`mip local`（局部对照，不触发独立 `UAT-MIP`） |
| 结果 | **PASS**（S5｜2026-12-21 [跑次](runs/2026-12-21-mcode-req0295-lean-docker/report.md)。R0、U-01～U-05 必做实测全绿，单测与 `tsc` 复验通过。≠ 可上线；≠ 替代 Release Gate） |

## 夹具与执行前置

| 代号 | 定义 | 缺失时 |
|---|---|---|
| D | 候选 Docker 镜像含 REQ-0295 P-01／P-03 修复，记录镜像 ID、`gitSha`、`gitDirty`、WebUI／MCP 地址 | 整套 BLOCKED |
| A | Owner 管理员会话可调用 `POST /api/admin/mcp-runtime/reload` 与 `GET /api/admin/mcp-runtime/status`；可创建语义资产 overlay 校验（`validate`＋`publish`） | API 臂 BLOCKED |
| M | 已授权纯 MCP 问数身份（Token 签发后仅存本机 0600 文件，不写入文档），可见 S_A／S_B／S_C 三源 | U-01～U-05 MCP 断言 BLOCKED |
| F | 可在容器内写入／删除 `.ktx-ui/semantic-settle-fault.json` 故障缝（`readback_mismatch`、按 `sources` 限定范围、`consume:false`） | U-01／U-02 BLOCKED |
| S | 源映射：`S_A=demo-mysql/superstore_returns`（described-only 目标与恢复源）、`S_B=demo-mysql/superstore_orders`（对比 stale 源与 U-04 待恢复源）、`S_C=demo-mysql/superstore_people`（未受影响正常对照源） | U-01～U-04 断言 BLOCKED |
| N | 可在目标容器内构造“无 supervisor 通道”夹具（冻结 supervisor、移除 `ktx-reload.capability`、以 CLI 托管 daemon 承接重载）；或等价地设置 `LUCY_KTX_MCP_RELOAD=0` | U-04／U-05 BLOCKED |

## 必做用例

| 用例 | 承诺 | 判据摘要 |
|---|---|---|
| R0 | 环境与指纹 | 记录镜像 ID、`gitSha`、`gitDirty`、Lucy／KTX 版本、WebUI／MCP 地址与端口；容器 healthy；Owner 会话可登录；纯 MCP 身份可合法问数且至少两张源表可用 |
| U-01 | P-01 约束生效 | 故障缝武装 `readback_mismatch`（`sources=[S_A,S_B]`、`consume:false`）后执行发布：结算 `semanticExecutionStatus=failed`，`changedSources` 含两源；`GET /api/admin/semantic-execution/status` 报告 `staleCount=2`；纯 MCP 查询 S_A／S_B 均拒绝 `semantic_execution_stale`，未受影响源 S_C 正常成功 |
| U-02 | P-01 负向保护（described-only 失败不误清） | 在 S_A／S_B 仍 stale 时，仅改 S_A 根级 `descriptions`（`changed:[]`、`described:[S_A]`）且再次命中故障缝：结算 `failed`，`staleCount` 保持 2，两源仍指向旧 release（fail-closed），纯 MCP 仍拒绝 S_A 与 S_B，S_C 正常 |
| U-03 | P-01 主路径恢复与多源隔离 | 移除故障缝，再对 S_A 做仅 `described` 发布并结算 `confirmed`：S_A 门禁自动清除，`staleCount=1`；纯 MCP 查询 S_A 恢复成功（记录真实耗时）；未包含在本轮 `described` 的 S_B 仍 stale 且纯 MCP 仍拒绝 |
| U-04 | P-03 无 supervisor 通道回退重载＋状态持久化＋D3 联动 | 无 supervisor 通道夹具下 Owner 调用 `POST /api/admin/mcp-runtime/reload`：HTTP 200，`reloadStatus=succeeded`、`configVerification=verified`、`mcpReachable=reachable`、`requestId` 为 `cli-*`、`requestedDigest=actualDigest` 且非空、`semanticExecutionLinkage.triggered=true`；紧随 `GET /api/admin/mcp-runtime/status` 为 `activation=current`／`reload.state=succeeded`／`verification.state=verified`；`config_change_log` 落盘 `execution_runtime_reload / operation=succeeded / write_status=committed` 且联动重核写入 `semantic_execution_settlement / semantic_execution_retry`，S_B 恢复 `confirmed`、`staleCount=0` |
| U-05 | P-03 负向对照（回退禁用） | `LUCY_KTX_MCP_RELOAD=0` 容器实测：Owner 调用 `POST /api/admin/mcp-runtime/reload` 返回 HTTP 200、`reloadStatus=unsupported`、`configVerification=unverified`、`detail` 含 `LUCY_KTX_MCP_RELOAD=0`、`requestId` 为 `cli-*`、`requestedDigest` 非空、`mcpReachable=null`、无 `semanticExecutionLinkage`；审计落盘 `operation=unsupported / write_status=committed`；MCP 仍可用；`failed` 持久化由 U-04 首次尝试留证与单测补充 |

## 执行顺序（Day-0 优先）

1. Step 1 单测与类型检查复验（`semantic-execution-settle-spx05.test.ts`、`mcp-runtime-reload.test.ts -t "REQ-0295"`、`npx tsc --noEmit`）。
2. R0 → 基线对照（overlay validate＋publish＋三源纯 MCP 合法基线）→ U-01 → U-02 → U-03。
3. U-04（含无 supervisor 通道夹具）→ U-05（重建容器注入 `LUCY_KTX_MCP_RELOAD=0`）。
4. 长周期／组合回归默认第二梯队，不在本 Day-0 套件内。

## 判定纪律

- 单测全绿 ≠ 套件 PASS；必须有隔离 Docker 中真实管理 HTTP API 与纯 MCP 入口实测并落盘 `runs/` 报告。
- 任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP；若修改代码须补单测并重建镜像复验。
- 本套件不覆盖 WebUI 可见面（无页面选择器）；不以 API smoke 或 Code Review 冒充浏览器或 UAT 证据。
- 凭据脱敏：不写入明文 Token／密码／Secret／Cookie；`requestId`、digest、审计 actor 为可公开标识。
- ≠ 可上线；≠ 替代 Release Gate；不主张生产环境已部署。

## 跑次

- [2026-12-21-mcode-req0295-lean-docker](runs/2026-12-21-mcode-req0295-lean-docker/report.md)：**PASS**（R0、U-01～U-05 全绿；镜像 `project-lucy:req0295-uat`；`gitDirty=true`）。
