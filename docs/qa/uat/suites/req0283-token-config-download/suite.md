# UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD — Token 签发成功页下载 MCP 配置文件

REQ-0283 · v0.44.0 · [Spec](../../../../specs/lucy-20261214-token-mcp-config-download-spec.md) · [Plan](../../../../plans/lucy-20261214-token-mcp-config-download-plan.md) · **PASS WITH FINDINGS**（[2026-12-18 跑次](runs/2026-12-18-mavis-req0283-token-config-download.md)）

## 范围与环境

- 最低充分档：`lean`（[scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale)）；单实例隔离 Docker Compose（`deploy/compose/docker-compose.demo.yml` ＋ gitignored 覆盖 `inbox/compose-req0283-override.yml`），独立项目 `lucy-req0283-lean`，宿主端口 WebUI `55183`／MCP Proxy `57883`；named volume `lucy-req0283-lean_lucy-demo-data` 保留，会话结束 `docker compose ... down`（不 `down -v`）。
- 验收面：`faces=[webui]`、`tier=strict`；WebUI 须真实前台浏览器（`1440×900`）覆盖 `E1–E12` 并分列页面里程碑时延与同窗口 `/api/*` API 耗时；组件／工具单测作为 SC-01–SC-04 的合同证据。
- MIP 分级：`mip exempt`（REQ-0283 仅为 Token 签发成功页的浏览器端 Blob 下载 UX，不触碰 MCP 查询执行算法、权限面或响应提交；不主张问询性能预算）。
- 范围边界：仅覆盖 `/admin/agents/:userId/tokens/new` 与 `/admin/tokens/new` 的下载按钮、文件名／正文合同与复制主路径回归；不含 Onboarding／Connections 下载、ZIP 多客户端打包、加密附件、IM／邮件直达、Token API 变更、导航 IA 变更。
- 本套件为 2026-12-18 S5 收口而登记（轻量 strict 套件），复用同候选 `3adb0ae9`（镜像 `project-lucy:req0283-lean`）的真实前台冒烟证据；见[收口记录](../../../../reviews/2026-12-18-req0283-s5-closure-record.md)。

## 判定

按 [测试台约定](../../CONVENTIONS.md) 记录。SC-01–SC-06 及对应可执行用例（见 [cases.md](cases.md)）全部 PASS 且清理完成后方可判定 PASS；任一 FAIL／BLOCKED／缺证均不得 PASS。2026-12-18 跑次 **PASS WITH FINDINGS**：必做用例通过；保留 Finding（`created` 日期粒度导致文件名时间段 `YYYYMMDD-080000`、`runtimeAck=false` 由 Playwright 改写响应模拟、E9 失败 Toast 截图复用 E3 行为）见跑次报告与收口记录。
