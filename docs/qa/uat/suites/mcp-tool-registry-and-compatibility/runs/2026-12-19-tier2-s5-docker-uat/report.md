# UAT 跑次报告：UAT-SUITE-MCP-TOOL-REGISTRY（REQ-0252）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-19 |
| 套件 | `UAT-SUITE-MCP-TOOL-REGISTRY`（`REQ-0252`） |
| 候选提交 | `ee7fb08f`（分支 `feat/v044-tier2-mcp-integration`，基线 `0b021208`） |
| 隔离镜像 | `project-lucy:v044-tier2-uat`（`linux/arm64`，`gitSha=3ea0ca24`，`lucyVersion=0.43.0`，`bundledKtxVersion=0.16.0`） |
| 环境档位 | Docker `lean` 隔离栈（无外部业务 DB，跑后已销毁并清理 `/tmp` 产物） |
| 判定 | **PASS WITH FINDINGS**（S5｜功能合同已收口；≠ 可上线；≠ 发布取证） |
| 收口记录 | [2026-12-19-tier2-mcp-suite-s5-closure-record.md](../../../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) |
| MIP 关联 | [UAT-MIP](../../../mcp-inquiry-performance/suite.md)（本轮 `lean` 无外部业务库容器仅做功能合同验证，未执行完整 UAT-MIP 性能基准，不主张问询暖态性能通过） |

## 实机验证摘要

1. **健康检查**：`/api/health` 返回 `status=ok`、`lucyVersion=0.43.0`、`bundledKtxVersion=0.16.0`、`ktxRuntime.ready=true`、`policy.healthy=true`。
2. **默认 `canonical` 与 `legacy` 双轨兼容**：
   - `initialize` 返回 `serverInfo.name="semantic-mcp-gateway"`；
   - 默认 `canonical` 会话 `tools/list` 含 0 个 `lucy_*` / `kx_*` 代号名；
   - `tools/call` 同时接受 canonical 工具名与 legacy 别名；
   - `X-MCP-Tool-Profile: bogus` 返回 HTTP 400 `INVALID_TOOL_PROFILE_HEADER`；同会话跨 Profile 切换返回 HTTP 400 `TOOL_PROFILE_MISMATCH`；显式 `X-MCP-Tool-Profile: legacy` 按旧面返回。
3. **实机发现并闭环缺陷**：`3ea0ca24` 修复 `role.allow.tools` 直接声明 canonical 工具名时 `allowedToolNames`、`capabilityDenyReason` 与 `resolveCapabilityForTable` 未展开匹配内部 handler 名的问题（`kx-acl.test.ts` 51/51、`req0252` Step A/B 12/12 通过）。
4. **WebUI 路由与 API 核验**：引导登录与角色 / Agent / Token CRUD 接口全通；`/admin/roles`、`/admin/roles/uat_tier2_full`、`/admin/roles/lucy_admin` 均返回 HTTP 200。

## 保留 Finding

- **真实前台浏览器 DOM 渲染受限**：本机 macOS 沙箱阻止 Chromium 创建 `ProcessSingleton` 套接字与访问 `Crashpad` 目录，未执行 Playwright 真实前台 DOM 渲染与浏览器计时；已以 HTTP 200 + 完整 CRUD API 实测替代并如实披露。
- **UAT-MIP 未在无库隔离栈执行**：完整问询热路径性能回归归属发版候选阶段的 [UAT-SUITE-MCP-INQUIRY-PERF](../../../mcp-inquiry-performance/suite.md)。
