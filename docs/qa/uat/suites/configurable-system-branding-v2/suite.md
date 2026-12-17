# UAT-SUITE-CONFIGURABLE-SYSTEM-BRANDING-V2 — 全链路可配置品牌外观（Branding v2）

REQ-0261 · v0.43.0 · [Spec](../../../../specs/lucy-20261212-configurable-system-branding-v2-spec.md) · [Plan](../../../../plans/lucy-20261212-configurable-system-branding-v2-plan.md) · **PASS WITH FINDINGS**（[2026-12-16 跑次](runs/2026-12-16-cursor-req0261-branding-v2.md)）

## 范围与环境

- 最低充分档：`lean`（[scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale)），单实例隔离 Docker Compose + 本地 SMTP 捕获夹具（`deploy/compose/docker-compose.smtp.yml`），复用已有 named volume，会话结束 `docker compose down` 保留卷。
- 验收面：`faces=[webui, api, mcp]`、`tier=strict`；WebUI 须真实前台浏览器（`1920×1080`）覆盖 `E1–E8` 并分列页面就绪耗时与 `/api/branding` API 耗时。
- MIP 分级：`mip exempt`（品牌文案、Logo 与邮件模板渲染不改 MCP 查询执行算法；若实施扩展至权限热路径或缓存并发控制，须按 `DEVELOPMENT.md`「MIP 分级验收」追加对应专项对照；SC-09 仍必做改名前后真实纯 MCP 协议与查询真值正反对照）。
- 与 `REQ-0260` 共用 `/help` 证据的严格条件：仅当**同一候选镜像 SHA／digest、同一 `branding.yaml` 读取状态（6 态之一）、同一访问身份（匿名／已登录）及断言条件完全一致**时，方可交叉引用 `/help` 跑次证据；其余品牌面（`<title>`／Favicon、SMTP、WebUI 配置片段、v1 兼容、写屏障）均须由本套件独立取证。

## 判定

按 [测试台约定](../../CONVENTIONS.md) 记录。SC-01–SC-10 及对应可执行用例（见 [cases.md](cases.md)）全部 PASS 且清理完成后方可判定 PASS；任一 FAIL／BLOCKED／缺证均不得 PASS。2026-12-16 跑次 **PASS WITH FINDINGS**：必做用例通过；`/help` 手册正文残留既有 `Lucy` 文案记为 Finding，合同断言为抬头。
